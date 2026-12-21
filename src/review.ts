import { createHash } from "node:crypto";
import { clip, type Project } from "./model.js";
import { analyze, type Renderer } from "./render.js";
import { motion } from "./motion.js";
import { sceneAnalysis } from "./scene.js";
import { readability } from "./readability.js";
import { previewFrames } from "./timing.js";
import { activeLimbs, joints } from "./limbs.js";
import type { Rect } from "./pixels.js";
import { Raster } from "./pixels.js";

type Evidence = { preview?: string; skeleton?: string; analysis?: string };
export type Check = keyof Evidence;

// Fingerprint the rendered result, not the revision number. Unrelated edits and
// pixel-identical conversions do not invalidate a visual inspection.
export function inspectClip(r: Renderer, p: Project, key: string, includeAnalysis = true) {
  const a = clip(p, key);
  const pixels = createHash("sha256").update(JSON.stringify([p.width, p.height, a.durations]));
  const guides = r.hasSkeleton(p, key) ? createHash("sha256") : undefined;
  const frames: Raster[] = [];
  for (let i = 0; i < a.durations.length; i++) {
    const f = r.frame(p, key, i);
    pixels.update(Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength));
    if (guides) {
      const overlay = r.overlay(new Raster(p.width, p.height), p, key, i);
      guides.update(Buffer.from(overlay.data.buffer, overlay.data.byteOffset, overlay.data.byteLength));
    }
    if (includeAnalysis) frames.push(f);
  }
  const preview = pixels.digest("hex");
  const active = activeLimbs(p, a);
  const inactiveLimbs = Object.keys(p.rig ?? {}).filter((k) => !active.has(k));
  const data = includeAnalysis
    ? {
        ...analyze(frames),
        articulation: {
          status: active.size ? (inactiveLimbs.length ? "partial" : "checked") : "unknown",
          inactiveLimbs,
          ...(!active.size
            ? { reason: a.actors?.length ? "see scene actors" : "no active limb chains" }
            : {}),
        },
        motion: motion(r, p, key),
        scene: sceneAnalysis(r, p, key),
        readability: readability(r, p, key, frames),
      }
    : undefined;
  const signatures: Evidence = { preview };
  if (guides) signatures.skeleton = preview + guides.digest("hex");
  if (data)
    signatures.analysis = createHash("sha256").update(preview).update(JSON.stringify(data)).digest("hex");
  return { id: p.id + "/" + key, signatures, data };
}

type Inspection = ReturnType<typeof inspectClip>;
// Proof of tool use in this MCP session. A returned image is not a judgment of quality.
export class Reviews {
  private entries = new Map<string, Evidence>();
  record(item: Inspection, only?: Check) {
    const evidence = this.entries.get(item.id) ?? {};
    if (only) evidence[only] = item.signatures[only];
    else Object.assign(evidence, item.signatures);
    this.entries.set(item.id, evidence);
  }
  missing(item: Inspection) {
    const evidence = this.entries.get(item.id);
    return (Object.keys(item.signatures) as Check[]).filter((k) => evidence?.[k] !== item.signatures[k]);
  }
}

type Report = NonNullable<ReturnType<typeof inspectClip>["data"]>;
// One representative per consecutive run before neighbors and ordinary samples.
// Round-robin across criteria so repeated checks on a single limb cannot fill the sheet.
export function reviewFrames(data: Report, cuts: number[] = []) {
  const n = data.frames;
  const groups: { reason: string; starts: number[]; priority: number }[] = [];
  const mark = (reason: string, values: number[], priority = 1) => {
    const starts = values.filter((i, j) => i >= 0 && i < n && (!j || values[j - 1] + 1 !== i));
    if (starts.length) groups.push({ reason, starts, priority });
  };
  mark("clipped", data.clipped, 0);
  mark("empty", data.empty, 0);
  mark("jumps", data.jumps);
  if (cuts.length) mark("cut", cuts, 1);
  for (const [k, l] of Object.entries(data.motion?.limbs ?? {})) {
    for (const [field, values] of Object.entries(l))
      if (field !== "contacts") mark(k + "." + field, values, field === "occluded" ? 1 : 0);
    mark(k + ".contact", l.contacts, 2);
  }
  for (const [k, b] of Object.entries(data.motion?.bones ?? {})) mark(k + ".jitter", b.jitter, 0);
  for (const [k, v] of Object.entries(data.motion?.boneLimits ?? {})) mark(k + ".limit", v, 0);
  for (const a of data.scene ?? [])
    for (const [k, f] of Object.entries(a.feet)) {
      for (const name of ["slip", "vertical", "lockMiss"] as const)
        mark(a.index + "." + k + "." + name, f[name], 0);
    }
  for (const a of data.readability ?? []) {
    for (const [k, part] of [["sprite", a] as const, ...Object.entries(a.layers)]) {
      mark(a.index + "." + k + ".occluded", part.occluded);
      mark(a.index + "." + k + ".contrast", part.lowContrast);
    }
  }
  groups.sort((a, b) => a.priority - b.priority);
  const chosen = new Set([0, n - 1]);
  const add = (i: number, limit = 16) => {
    if (chosen.size < limit && i >= 0 && i < n) chosen.add(i);
  };
  for (let round = 0; round < n && groups.some((g) => g.starts.length > round); round++)
    for (const g of groups) add(g.starts[round], 13);
  const alerts = [...chosen].filter((i) => groups.some((g) => g.starts.includes(i)));
  for (const i of alerts) {
    add(i - 1, 14);
    add(i + 1, 14);
  }
  if (!groups.length || n <= 16) for (const i of previewFrames("review", n).frames) add(i);
  // Fill remaining slots by repeatedly bisecting the largest uncovered interval.
  while (chosen.size < Math.min(n, 16)) {
    const sorted = [...chosen].sort((a, b) => a - b);
    let biggest = 0,
      mid = 0;
    for (let j = 1; j < sorted.length; j++)
      if (sorted[j] - sorted[j - 1] > biggest) {
        biggest = sorted[j] - sorted[j - 1];
        mid = sorted[j - 1] + Math.floor(biggest / 2);
      }
    add(mid);
  }
  return {
    frames: [...chosen].sort((a, b) => a - b),
    focus: groups.map(({ reason, starts }) => ({
      reason,
      shown: starts.filter((i) => chosen.has(i)),
      omitted: starts.filter((i) => !chosen.has(i)),
    })),
  };
}

// Show the exact pixels and neighbors around a few representative joints without
// changing the full-canvas evidence used to approve export.
export function detailFrames(p: Project, key: string, focus: ReturnType<typeof reviewFrames>["focus"]) {
  const n = clip(p, key).durations.length;
  const crops: { reason: string; frames: number[]; region: Rect }[] = [];
  if (n <= 16 || Math.max(p.width, p.height) < 24) return crops;
  const seen = new Set<number>();
  for (const { reason, shown } of focus) {
    const [k, issue] = reason.split(".");
    if (!p.rig?.[k] || !issue || issue === "contact" || issue === "hidden") continue;
    for (const i of shown) {
      if (seen.has(i)) continue;
      const frames = [(i + n - 1) % n, i, (i + 1) % n];
      const poses = frames.map((f) => joints(p, key, f).limbs.get(k));
      const points = poses.flatMap((v) =>
        v
          ? issue === "occluded" || issue === "slip" || issue === "grip"
            ? [v.end]
            : [v.root, v.joint, v.end]
          : [],
      );
      if (!points.length) continue;
      const axis = (d: 0 | 1, size: number) => {
        const coords = points.map((pt) => pt[d]);
        const lo = Math.min(...coords),
          hi = Math.max(...coords);
        const w = Math.min(size, Math.max(20, hi - lo + 13));
        return [Math.max(0, Math.min(size - w, Math.floor((lo + hi - w) / 2))), w];
      };
      const [x, w] = axis(0, p.width),
        [y, h] = axis(1, p.height);
      crops.push({ reason, frames, region: [x, y, w, h] });
      seen.add(i);
      if (crops.length === 2) return crops;
    }
  }
  return crops;
}
