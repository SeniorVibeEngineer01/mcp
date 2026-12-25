import { core } from "./core.js";
import type { Raster } from "./pixels.js";
import { rad, type Point } from "./bones.js";
import { jointAngles } from "./correctives.js";
import { projectLabels } from "./detail-track.js";
import type { Anchors, JointPose } from "./limbs.js";
import type { Project } from "./model.js";

import type { Renderer } from "./render.js";
import { worldProject } from "./camera.js";

// A dark enclosed dot is only a candidate, never a semantic identification.
// Use an explicit layer.eyes for a face drawn into another layer or larger eyes.
const candidates = core.eyeCandidates;

type Marks = { points: Point[]; estimated: boolean };
type Sample = { high: number; flex: number; face: number; eye: number; clipped: number };
type Poses = Map<string, JointPose | null>[];
type InspectFrame = (frame: number, owners: Uint8Array, layer: (name: string) => Raster) => void;
const spans = (indices: number[]) => {
  const ranges: Point[] = [];
  for (const i of indices) {
    const last = ranges.at(-1);
    if (last && i === last[1] + 1) last[1] = i;
    else ranges.push([i, i]);
  }
  return { count: indices.length, ranges };
};

// Reuse the ownership pass needed for hand visibility. Only pixels that an
// arm actually covers in the final composite count, including on rotated faces.
export function armReview(
  r: Renderer,
  p: Project,
  key: string,
  poses: Poses,
  playback?: { frame: number; anchors?: Anchors }[],
  inspect?: InspectFrame,
) {
  p = worldProject(p, key);
  const names = [...poses[0].keys()].filter((k) => p.rig![k].kind === "arm");
  const needed = new Set<string>();
  if (inspect)
    for (const k of poses[0].keys()) {
      const def = p.rig![k];
      needed.add(k);
      needed.add(def.parent);
      if (def.held) needed.add(def.held);
    }
  const empty = new Uint8Array();
  // Keep the masks and any isolated rasters only for the current frame.
  // Transformed or excluded layers can always use the full solo renderer.
  function visit(i: number, ids: Uint8Array, painted = new Map<string, Raster>()) {
    if (!inspect) return ids;
    inspect(i, ids, (name) => {
      let layer = painted.get(name);
      if (!layer) {
        layer = r.frame(p, key, i, name);
        painted.set(name, layer);
      }
      return layer;
    });
    return empty;
  }
  if (!names.length) return { owners: poses.map((_, i) => visit(i, r.layerIds(p, key, i))) };
  const faces = new Set(
    p.layers
      .filter((l) =>
        l.eyes ? l.eyes.length : /^(head|face|kopf|gesicht|eyes|augen)(?:$|[_-]|\d)/i.test(l.name),
      )
      .map((l) => l.name),
  );
  const marks = new Map<string, Marks>();
  const samples = new Map(names.map((k) => [k, [] as Sample[]]));
  const overlap: number[] = [];
  const seen = new Map<number, number>();
  const owners = poses.map((limbs, i) => {
    const frame = playback?.[i].frame ?? i,
      anchors = playback?.[i].anchors;
    // Mirroring and translation do not change self-occlusion. Reuse an
    // unpinned sprite frame when the same pose repeats on the scene clock.
    if (playback && !anchors) {
      const previous = seen.get(frame);
      if (previous !== undefined) {
        for (const rows of samples.values()) rows.push(rows[previous]);
        if (overlap.includes(previous)) overlap.push(i);
        return empty;
      }
      seen.set(frame, i);
    }
    const masks: { mask: Raster; eyes: Point[] }[] = [];
    const occupied = names.length > 1 ? new Uint8Array(p.width * p.height) : undefined;
    let crossing = false;
    for (const k of names) {
      const pose = limbs.get(k);
      const entry = { high: 0, flex: 0, face: 0, eye: 0, clipped: 0 };
      samples.get(k)!.push(entry);
      if (!pose) continue;
      const a = (pose.parentAngle ?? 0) * rad;
      const above = ([x, y]: Point) => (y - pose.joint[1]) * Math.cos(a) - (x - pose.joint[0]) * Math.sin(a);
      // Reaching overhead is intentional in many gestures. Flag a raised
      // elbow only if it also clears the wrist, allowing pixel rounding.
      const rise = Math.min(above(pose.root), above(pose.end));
      if (rise >= Math.max(1.5, (pose.projection?.upper ?? p.rig![k].upper) * 0.15)) entry.high = rise;
      const { flex } = jointAngles(pose);
      const bend = pose.depth?.flex ?? flex;
      if (bend > 160) entry.flex = bend;
    }
    const painted = inspect ? new Map<string, Raster>() : undefined;
    const ids = r.layerIds(
      p,
      key,
      frame,
      (l, source, project, placed) => {
        const moved = placed.angle || placed.x || placed.y || p.animations[key].action;
        if (painted && needed.has(l.name) && !moved && !l.plane && !placed.view) painted.set(l.name, source);
        if (faces.has(l.name) && !limbs.has(l.name)) {
          if (!marks.has(l.name))
            marks.set(l.name, { points: l.eyes ?? candidates(source), estimated: !l.eyes });
          masks.push({ mask: projectLabels(source, project), eyes: marks.get(l.name)!.points });
        }
        const row = samples.get(l.name)?.[i];
        if (!row || !limbs.get(l.name)) return;
        const layer = moved ? project(source) : source;
        if (!l.plane && !placed.view) painted?.set(l.name, layer);
        row.clipped = layer.clipped;
        if (!occupied || crossing) return;
        crossing = core.overlapMask(layer, occupied);
      },
      anchors,
    );
    if (crossing) overlap.push(i);
    for (const { mask, eyes } of masks) {
      for (const [owner, face, eye] of core.faceCoverage(mask, ids, eyes)) {
        const row = samples.get(p.layers[owner - 1]?.name)?.[i];
        if (row) {
          row.eye += eye;
          row.face += face;
        }
      }
    }
    return playback ? empty : visit(i, ids, painted);
  });
  const severity = new Map<number, number>();
  const byArm = Object.fromEntries(
    names.map((k) => {
      const rows = samples.get(k)!;
      const issue = (field: keyof Sample) => spans(rows.flatMap((s, i) => (s[field] ? [i] : [])));
      rows.forEach((s, i) => {
        const weight = (s.eye ? 1000 : 0) + s.face * 3 + s.high + (s.flex ? 5 : 0) + s.clipped;
        if (weight) severity.set(i, Math.max(weight, severity.get(i) ?? 0));
      });
      return [
        k,
        {
          highElbow: issue("high"),
          deepFlex: issue("flex"),
          face: issue("face"),
          eye: issue("eye"),
          clipped: issue("clipped"),
        },
      ] as const;
    }),
  );
  const focus: number[] = [];
  for (const [frame] of [...severity].sort((a, b) => b[1] - a[1])) {
    if (focus.every((j) => Math.abs(frame - j) > Math.max(1, Math.floor(poses.length / 10))))
      focus.push(frame);
    if (focus.length >= 4) break;
  }
  const ik = names.filter((k) => !p.animations[key].keys?.fk?.[k]);
  const report = {
    byArm,
    faces: Object.fromEntries(marks),
    overlap: spans(overlap),
    focus,
    ...(focus.length
      ? {
          advice: ik.length
            ? "Check the highlighted frames. For unintended poses compare clip-wide IK alternatives with balance_arms."
            : "Check the highlighted FK poses and adjust authored angles if needed.",
        }
      : {}),
  };
  return { owners, report };
}
