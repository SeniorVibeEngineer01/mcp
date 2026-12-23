import { z } from "zod";
import { joinSubpixel } from "./subpixel.js";
import { rolledFoot } from "./feet.js";
import { animate, clip, index, name, type Animation, type Project, type Keys } from "./model.js";
import { joints, soleOffset, track } from "./limbs.js";
import { activeCurves, boneTurn, depthSample, sample, shortest } from "./bones.js";
import { spatialEndpoint } from "./library.js";
import { limbDepth } from "./depth.js";
import { times, timing } from "./timing.js";
import { articulationAt, blendControl, fullControl } from "./hands.js";

export const transitionOptions = {
  from: name,
  to: name,
  fromFrame: index.optional().describe("Last frame used from the first clip (default last)"),
  toFrame: index.optional().describe("First frame used from the second clip (default 0)"),
  ...timing,
  loop: z.boolean().optional().describe("Also bridge back to the start, default true for joined clips"),
  bridgeOnly: z.boolean().optional().describe("Only the two cut poses and their in-betweens"),
  easing: z.enum(["linear", "smooth"]).optional(),
  replace: z.boolean().optional(),
};
const schema = z.strictObject(transitionOptions);
type Options = z.infer<typeof schema>;

function pose(p: Project, key: string, i: number) {
  const a = clip(p, key);
  return { key, a, i, state: joints(p, key, i) };
}
type Pose = ReturnType<typeof pose>;
type Moment = { left: Pose; right: Pose; t: number; ms: number };

const mix = (x: number, y: number, t: number, angle = false) =>
  Math.round(x + t * (angle ? shortest(y - x) : y - x));
function interpolate(a: number[], b: number[], t: number, fk = false) {
  return [mix(a[0], b[0], t, fk), mix(a[1], b[1], t), mix(a[2] ?? 0, b[2] ?? 0, t, true)];
}

// An IK hand crossing its shoulder on a straight path would collapse the elbow.
// Only detour for these crossings. Work relative to the moving shoulder.
function wrist(left: Pose, right: Pose, k: string, t: number, reach: number) {
  const a = left.state.limbs.get(k)!,
    b = right.state.limbs.get(k)!;
  const x = a.end[0] - a.root[0],
    y = a.end[1] - a.root[1];
  const dx = b.end[0] - b.root[0] - x,
    dy = b.end[1] - b.root[1] - y;
  const closest = -(x * dx + y * dy) / (dx * dx + dy * dy);
  if (!(closest > 0 && closest < 1) || Math.hypot(x + dx * closest, y + dy * closest) >= reach * 0.25) return;
  const start = Math.atan2(y, x);
  let turn = Math.atan2(x * dy - y * dx, x * (x + dx) + y * (y + dy));
  // For antipodal poses take the lower arc in both directions.
  if (Math.abs(turn) === Math.PI) turn = x < 0 ? -Math.PI : Math.PI;
  const radius = Math.min(
    Math.max(0, reach - Math.SQRT1_2),
    (1 - t) * Math.hypot(x, y) + t * Math.hypot(x + dx, y + dy),
  );
  return [
    mix(a.root[0], b.root[0], t) + Math.round(radius * Math.cos(start + t * turn)),
    mix(a.root[1], b.root[1], t) + Math.round(radius * Math.sin(start + t * turn)),
    mix(a.angle, b.angle, t, true),
  ];
}

// Bake controls, not raster images. Local bones follow their parents and IK endpoints
// are resolved in sprite space. Source clips and shared project artwork stay intact.
export function transition(p: Project, key: string, options: Options) {
  const opts = schema.parse(options);
  const from = clip(p, opts.from),
    to = clip(p, opts.to);
  if ([opts.from, opts.to, "base"].includes(key) || (p.animations[key] && !opts.replace))
    throw Error("Choose a new transition name separate from both source clips");
  if (from.actors?.length || to.actors?.length)
    throw Error("Transition between sprite clips, then place the result in a scene");
  const end = opts.fromFrame ?? from.durations.length - 1,
    start = opts.toFrame ?? 0;
  if (end >= from.durations.length || start >= to.durations.length)
    throw Error("Transition cut outside source clip");
  const bridge = times(opts, p) ?? [80, 80, 80, 80];
  const loop = opts.loop ?? !opts.bridgeOnly;
  const original = (name: string, first: number, last: number) =>
    Array.from({ length: last - first + 1 }, (_, i) => pose(p, name, i + first));
  const a = original(opts.from, opts.bridgeOnly ? end : 0, end),
    b = original(opts.to, start, opts.bridgeOnly ? start : to.durations.length - 1);
  const length = a.length + b.length + bridge.length * (loop ? 2 : 1);
  if (length > 180 || length * p.width * p.height > 18_000_000)
    throw Error("Transition exceeds clip budget. Use shorter cuts, fewer in-betweens, or bridgeOnly.");
  const timeline: Moment[] = [];
  function append(poses: Pose[], next?: Pose) {
    for (const v of poses) timeline.push({ left: v, right: v, t: 0, ms: v.a.durations[v.i] });
    if (!next) return;
    const last = poses.at(-1)!;
    let time = last.a.durations[last.i];
    const total = bridge.reduce((s, n) => s + n, time);
    for (const ms of bridge) {
      const u = time / total,
        t = opts.easing === "linear" ? u : u * u * (3 - 2 * u);
      timeline.push({ left: last, right: next, t, ms });
      time += ms;
    }
  }
  append(a, b[0]);
  append(b, loop ? a[0] : undefined);
  const durations = timeline.map((m) => m.ms);
  const out: Animation = { durations, tracks: {}, cels: {} };
  const shade = joinSubpixel(timeline);
  if (shade) out.subpixel = shade;
  const keyed = !!(from.keys || to.keys);
  const keys: Keys = {};
  if (keyed) out.keys = keys;
  const blendDepth = (get: (v: Pose) => number[]) =>
    timeline.map(({ left, right, t }, frame) => {
      const a = get(left),
        b = get(right);
      return [frame, ...a.map((z, i) => z + t * (b[i] - z))];
    });
  const nearest = ({ left, right, t }: Moment) => (t < 0.5 ? left : right);
  if (p.placements?.length)
    out.drawingFrames = timeline.map((m) => {
      const v = nearest(m);
      return v.a.drawingFrames?.[v.i] ?? v.i;
    });
  if (p.placements?.length || p.layers.some((l) => l.onlyIn?.length))
    out.layerSources = timeline.map((m) => {
      const v = nearest(m);
      return v.a.layerSources?.[v.i] ?? v.key;
    });
  const trackNames = new Set([...Object.keys(from.tracks), ...Object.keys(to.tracks)]);
  for (const k of trackNames) {
    out.tracks[k] = timeline.map(({ left, right, t }) => {
      const x = track(left.a, k, left.i),
        y = track(right.a, k, right.i);
      return x && y ? interpolate(x, y, t) : t < 0.5 ? x : y;
    });
  }
  // Hand-authored cels are discrete events, never smear them over an entire blend.
  for (const [i, m] of timeline.entries()) {
    if (m.left !== m.right) continue;
    const { a, i: frame } = m.left;
    if (a.cels[frame]) out.cels[i] = [...a.cels[frame]];
    for (const [k, patch] of Object.entries(a.layerCels ?? {}))
      if (patch[frame]) ((out.layerCels ??= {})[k] ??= {})[i] = [...patch[frame]];
  }
  if (keyed)
    for (const k of Object.keys(p.bones ?? {})) {
      if (from.keys?.turn?.[k] || to.keys?.turn?.[k]) {
        (keys.turn ??= {})[k] = timeline.map(({ left, right, t }, i) => {
          const x = boneTurn(left.a, left.i, k) ?? [0, 0],
            y = boneTurn(right.a, right.i, k) ?? [0, 0];
          return [i, ...x.map((v, j) => (t ? shortest(v + t * shortest(y[j] - v)) : v))];
        });
      }
      if (from.keys?.boneZ?.[k] || to.keys?.boneZ?.[k])
        (keys.boneZ ??= {})[k] = blendDepth((v) => depthSample(v.a, v.i, v.a.keys?.boneZ?.[k]) ?? [0]);
      const control = (v: Pose) => v.state.bones.get(k)?.local ?? [0, 0, 0];
      (keys.bones ??= {})[k] = timeline.map(({ left, right, t }, i) => [
        i,
        ...interpolate(control(left), control(right), t),
      ]);
    }
  if (from.ground && to.ground && from.ground.y === to.ground.y) {
    out.ground = { y: from.ground.y };
    if (from.ground.advanceX === 0 && to.ground.advanceX === 0) out.ground.advanceX = 0;
  }
  const limbs = new Set([...a[0].state.limbs.keys(), ...b[0].state.limbs.keys()]);
  const legs = [...limbs].filter((k) => p.rig![k].kind === "leg");
  for (const k of limbs) {
    const def = p.rig![k];
    const spatial = from.keys?.ik3?.[k] || to.keys?.ik3?.[k];
    if (!spatial && (from.keys?.depth?.[k] || to.keys?.depth?.[k]))
      (keys.depth ??= {})[k] = blendDepth((v) => limbDepth(v.a, k, v.i, def) ?? [0, 0, 0]);
    if (from.articulation?.[k] || to.articulation?.[k]) {
      const state = (v: Pose) => fullControl(def, articulationAt(v.a, k, v.i));
      (out.articulation ??= {})[k] = timeline.map(({ left, right, t }, frame) => ({
        frame,
        ...(t ? blendControl(state(left), state(right), t) : state(left)),
      }));
    }
    if (from.keys?.roll?.[k] || to.keys?.roll?.[k]) {
      const angle = (v: Pose) => v.a.keys?.roll?.[k]?.[v.i] ?? 0;
      (keys.roll ??= {})[k] = timeline.map(({ left, right, t }) => mix(angle(left), angle(right), t));
    }
    if (spatial) {
      const target = (v: Pose) => {
        const joint = v.state.limbs.get(k);
        if (!joint) throw Error("Both clips need a visible matching limb: " + k);
        return spatialEndpoint(joint);
      };
      (keys.ik3 ??= {})[k] = timeline.map(({ left, right, t }, i) => {
        const x = target(left),
          y = target(right);
        return [i, ...x.map((v, j) => (j === 3 ? v + t * shortest(y[j] - v) : v + t * (y[j] - v)))];
      });
      continue;
    }
    const fk = [...a, ...b].every((v) => v.state.limbs.get(k)?.fk && v.a.keys?.fk?.[k]);
    const control = (v: Pose) => {
      const joint = v.state.limbs.get(k);
      if (!joint) throw Error("Both clips need a visible matching limb: " + k);
      return fk
        ? sample(
            v.a.durations,
            v.i,
            v.a.keys!.fk![k],
            v.a.keys!.interpolation,
            true,
            activeCurves(v.a)?.fk?.[k],
          )
        : [...(joint.requested ?? joint.end), joint.angle];
    };
    const path = timeline.map(({ left, right, t }, i) => {
      const x = control(left),
        y = control(right);
      if (t && !fk && def.kind === "arm") {
        const mark = out.articulation?.[k]?.[i];
        const reach = def.upper * (mark?.upper ?? 1) + def.lower * (mark?.lower ?? 1);
        const arc = wrist(left, right, k, t, reach);
        if (arc) return arc;
      }
      // A grounded foot changes stance by lifting and stepping. Stagger the legs.
      if (
        t &&
        !fk &&
        out.ground &&
        def.kind === "leg" &&
        x[0] !== y[0] &&
        x[1] === y[1] &&
        x[1] + soleOffset(def) === out.ground.y
      ) {
        const stride =
          legs.length > 1 && bridge.length > 1 ? Math.max(0, Math.min(1, 2 * t - (legs.indexOf(k) % 2))) : t;
        const step = interpolate(x, y, stride);
        if (stride > 0 && stride < 1)
          step[1] -= Math.max(
            1,
            Math.round(
              Math.sin(Math.PI * stride) * Math.min(Math.abs(x[0] - y[0]), (def.upper + def.lower) * 0.3),
            ),
          );
        return step;
      }
      return interpolate(x, y, t, fk);
    });
    const roll = keys.roll?.[k];
    if (roll && out.ground && !fk) {
      // Reorienting a shoe can lower the toe even when the ankle moves up.
      // Only constrain in-betweens, leaving every original drawing intact.
      for (const [i, m] of timeline.entries())
        if (m.t) {
          const floor = out.ground.y - rolledFoot(def, roll[i]).down;
          path[i][1] = Math.min(floor, path[i][1]);
        }
    }
    if (!keyed) (out.targets ??= {})[k] = path;
    else (keys[fk ? "fk" : "ik"] ??= {})[k] = path.map((v, i) => [i, ...v]);
  }
  animate(p, key, out, true);
  return {
    frames: timeline.length,
    firstBlend: a.length,
    secondClip: a.length + bridge.length,
    returnBlend: loop ? a.length + bridge.length + b.length : undefined,
    durationMs: durations.reduce((s, n) => s + n),
  };
}
