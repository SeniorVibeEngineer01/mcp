import { z } from "zod";
import { clip, included, index, name, type Project } from "./model.js";
import { joints, track } from "./limbs.js";
import { rad, rounded, type Point } from "./bones.js";
import { line, Raster, rgba } from "./pixels.js";
import { png } from "./export.js";
import type { Renderer } from "./render.js";
import { viewFor, screenPoint } from "./camera.js";

const point = z.enum(["root", "joint", "end"]);
export const trailOptions = {
  limbs: z
    .array(name)
    .min(1)
    .max(8)
    .optional()
    .describe("Rigged limbs to trace. Select limbs or bones, up to 8 paths total."),
  points: z
    .array(point)
    .min(1)
    .max(3)
    .optional()
    .describe(
      "Choose once for all limbs. end (default) is wrist/ankle, joint is elbow/knee, root is shoulder/hip.",
    ),
  bones: z.array(name).min(1).max(8).optional().describe("Bone origins to trace."),
  actor: z
    .int()
    .min(0)
    .max(15)
    .optional()
    .describe("Zero-based scene actor index. Required for multiple actors."),
  space: z
    .enum(["scene", "torso", "parent"])
    .optional()
    .describe(
      "Default scene canvas. Torso cancels body motion and rotation. Parent subtracts the preceding joint.",
    ),
  torso: name
    .optional()
    .describe("Bone or layer for torso space. Defaults to the first limb's parent or skeleton root."),
  frame: index.optional().describe("Backdrop and reference pose for drawing the whole path. Default 0."),
};
const schema = z.strictObject(trailOptions);
type Options = z.infer<typeof schema>;
type Mark = z.infer<typeof point> | "origin";
type Basis = { origin: Point; angle: number };
type Sample = { position: Point; basis: Basis };
const colors = ["#69f0dc", "#ffba62", "#e399ff", "#ff739b", "#c7f775", "#71b9ff", "#f9f1b3", "#b9a5ff"];
const zero: Basis = { origin: [0, 0], angle: 0 };

function rotate([x, y]: Point, angle: number): Point {
  const c = Math.cos(angle * rad),
    s = Math.sin(angle * rad);
  return [c * x - s * y, s * x + c * y];
}
const precise = (n: number) => Math.round(n * 100) / 100 || 0;
function summarize(xy: (Point | null)[], times: number[]) {
  let maxStep = 0,
    fastest = 0,
    peakStart: number | null = null,
    maxStart: number | null = null;
  for (let i = 0; i < xy.length - 1; i++) {
    const a = xy[i],
      b = xy[i + 1];
    if (!a || !b) continue;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const v = (1000 * d) / times[i];
    if (maxStart === null || d > maxStep) {
      maxStep = d;
      maxStart = i;
    }
    if (peakStart === null || v > fastest) {
      fastest = v;
      peakStart = i;
    }
  }
  const last = xy.at(-1),
    first = xy[0];
  return {
    maxStep: maxStart === null ? null : { from: maxStart, pixels: precise(maxStep) },
    fastest: peakStart === null ? null : { from: peakStart, pixelsPerSecond: precise(fastest) },
    loopPixels: last && first ? precise(Math.hypot(last[0] - first[0], last[1] - first[1])) : null,
  };
}

// Muted reference image and paths share one scale even for points outside the canvas.
function diagram(background: Raster, paths: (Point | null)[][]) {
  const coords = paths.flat().filter((v): v is Point => !!v);
  const x = coords.map((v) => v[0]),
    y = coords.map((v) => v[1]);
  const x0 = Math.min(0, ...x),
    y0 = Math.min(0, ...y);
  const w = Math.max(background.w - 1, ...x) - x0 + 1,
    h = Math.max(background.h - 1, ...y) - y0 + 1;
  const scale = Math.min(12, 1152 / Math.max(w, h)),
    pad = 6;
  const out = new Raster(Math.ceil(w * scale) + 2 * pad, Math.ceil(h * scale) + 2 * pad);
  const ink = rgba("141925");
  out.data.fill(ink);
  for (let j = pad; j < out.h - pad; j++)
    for (let i = pad; i < out.w - pad; i++) {
      const col = background.get(Math.floor((i - pad) / scale + x0), Math.floor((j - pad) / scale + y0));
      if (col) {
        const v = 38 + Math.floor(((col & 255) + ((col >>> 8) & 255) + ((col >>> 16) & 255)) / 11);
        out.set(i, j, 0xff000000 + v * 0x010101);
      }
    }
  const screen = ([u, v]: Point): Point =>
    rounded([pad + (u - x0 + 0.5) * scale, pad + (v - y0 + 0.5) * scale]);
  paths.forEach((path, k) => {
    const color = rgba(colors[k]);
    const points = path.map((v) => v && screen(v));
    // No implicit line across a cut, missing pose or loop reset.
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (a && b) line(out, color, ...a, ...b);
    }
    for (const pt of points)
      if (pt) {
        const [u, v] = pt;
        for (let j = -1; j <= 1; j++) line(out, color, u - 1, v + j, u + 1, v + j);
      }
    const start = points[0],
      end = points.at(-1);
    if (start) {
      const [u, v] = start;
      for (const d of [-4, 4]) {
        line(out, color, u + d, v - 4, u + d, v + 4);
        line(out, color, u - 4, v + d, u + 4, v + d);
      }
    }
    if (end) {
      const [u, v] = end;
      line(out, color, u - 3, v - 3, u + 3, v + 3);
      line(out, color, u - 3, v + 3, u + 3, v - 3);
    }
  });
  return png(out, "preview");
}

export function motionTrails(r: Renderer, p: Project, key: string, input: Options) {
  const o = schema.parse(input);
  const a = clip(p, key),
    space = o.space ?? "scene",
    frame = o.frame ?? 0;
  if (frame >= a.durations.length) throw Error("Reference frame outside " + key);
  if (o.torso && space !== "torso") throw Error("Set space=torso to select a torso");
  if (o.points && !o.limbs) throw Error("points require limbs");
  const specs: { name: string; point: Mark }[] = [];
  for (const name of o.limbs ?? []) for (const point of o.points ?? ["end"]) specs.push({ name, point });
  for (const name of o.bones ?? []) specs.push({ name, point: "origin" });
  if (!specs.length || specs.length > 8) throw Error("Choose 1 to 8 paths with limbs and/or bones");
  if (new Set(specs.map((t) => t.name + "." + t.point)).size !== specs.length)
    throw Error("Duplicate motion path");
  const actorIndex = o.actor ?? (a.actors?.length === 1 ? 0 : undefined);
  if (a.actors?.length && actorIndex === undefined) throw Error("Choose actor index for this scene");
  const actor = actorIndex === undefined ? undefined : a.actors?.[actorIndex];
  if (actorIndex !== undefined && !actor) throw Error("Invalid actor index on " + key);
  const play = actor && r.playback(a, actor);
  const sprite = play?.sprite ?? p,
    anim = actor?.animation ?? key;
  const source = clip(sprite, anim);
  for (const spec of specs) {
    if (spec.point === "origin") {
      if (!sprite.bones?.[spec.name] || !source.keys) throw Error("Inactive or unknown bone " + spec.name);
    } else if (!sprite.rig?.[spec.name]) throw Error("Unknown limb " + spec.name);
  }
  const torso =
    space === "torso"
      ? (o.torso ??
        (o.limbs ? sprite.rig![o.limbs[0]].parent : undefined) ??
        Object.keys(sprite.bones ?? {}).find((k) => !sprite.bones![k].parent))
      : undefined;
  if (space === "torso" && !torso) throw Error("Specify a torso bone or layer");
  const paths = specs.map(() => [] as (Sample | null)[]);
  const sign = actor?.flip ? -1 : 1;
  for (let i = 0; i < a.durations.length; i++) {
    const sample = play?.samples[i],
      j = sample?.frame ?? i;
    const state = joints(sprite, anim, j, sample?.anchors);
    const world = ([x, y]: Point): Point => [
      (sample?.x ?? 0) + (actor?.flip ? sprite.width - 1 - x : x),
      (sample?.y ?? 0) + y,
    ];
    const basisFor = (id: string, layerOnly = false): Basis | null => {
      const joint = !layerOnly && state.bones.get(id);
      if (joint) return { origin: world(rounded(joint.origin)), angle: sign * joint.angle };
      const layer = sprite.layers.find((l) => l.name === id);
      if (!layer) throw Error("Inactive or unknown torso " + id);
      if (layer.visible === false || !included(layer, anim, source, j)) return null;
      const bone = state.layers.get(id);
      if (bone) return { origin: world(rounded(bone.origin)), angle: sign * bone.angle };
      const pivot = layer.pivot ?? [sprite.width >> 1, sprite.height >> 1];
      const pose = track(source, id, j);
      if (!pose) return null;
      return { origin: world([pivot[0] + pose[0], pivot[1] + pose[1]]), angle: sign * (pose[2] ?? 0) };
    };
    const body = torso ? basisFor(torso, !o.torso && !!o.limbs) : zero;
    if (!body) {
      for (const path of paths) path.push(null);
      continue;
    }
    for (const [k, { name, point }] of specs.entries()) {
      let absolute: Point,
        basis = body;
      if (point === "origin") {
        absolute = world(rounded(state.bones.get(name)!.origin));
        if (space === "parent") {
          const bone = sprite.bones![name];
          basis = bone.parent
            ? { origin: world(rounded(state.bones.get(bone.parent)!.origin)), angle: 0 }
            : { origin: world(bone.pivot), angle: 0 };
        }
      } else {
        const l = state.limbs.get(name);
        if (!l) {
          paths[k].push(null);
          continue;
        }
        absolute = world(l[point]);
        if (space === "parent") {
          const def = sprite.rig![name];
          const origin =
            point === "end"
              ? world(l.joint)
              : point === "joint"
                ? world(l.root)
                : def.socket && source.keys
                  ? world(rounded(state.bones.get(def.socket)!.origin))
                  : basisFor(def.parent, true)!.origin;
          basis = { origin, angle: 0 };
        }
      }
      const position = rotate([absolute[0] - basis.origin[0], absolute[1] - basis.origin[1]], -basis.angle);
      paths[k].push({ position, basis });
    }
  }
  const guides: (Point | null)[][] = [];
  const trails = paths.map((path, k) => {
    const reference = path[frame] ?? path.find((s) => s);
    if (!reference) throw Error("No active visible poses for " + specs[k].name);
    const { origin, angle } = reference.basis;
    guides.push(
      path.map((s, i) => {
        if (!s) return null;
        const [x, y] = rotate(s.position, angle);
        const view = viewFor(a, space === "scene" ? i : frame, actorIndex);
        const [u, v] = screenPoint(view, [origin[0] + x, origin[1] + y]);
        const half = ((view?.zoom ?? 1) - 1) / 2;
        return [u + half, v + half];
      }),
    );
    const xy = path.map((s) => s && s.position);
    return {
      ...specs[k],
      color: colors[k],
      ...summarize(xy, a.durations),
      xy: xy.map((v) => v && v.map(precise)),
    };
  });
  return {
    data: {
      animation: key,
      actor: actorIndex,
      sourceAnimation: anim,
      space,
      torso,
      frame,
      durations: a.durations,
      sourceFrames: play?.samples.map((s) => s.frame),
      trails,
      legend:
        "XY in pixels by frame. Square starts, cross ends. Null is hidden. Loop step measured separately.",
    },
    images: [diagram(r.frame(p, key, frame), guides)],
  };
}
