import { clip, included, type Animation, type Limb, type Project } from "./model.js";
import { Raster, rgba, type Palette } from "./pixels.js";
import { travel } from "./timing.js";
import { footPixels, rolledFoot, soleOffset, tipPixels, type FootPose } from "./feet.js";
import { articulationAt, handPixels, handPose } from "./hands.js";
import { limbDepth, solveDepth, spatialFlex, type DepthState } from "./depth.js";
import { bodyVolumes, segments, type BodyState } from "./collision.js";
import { solve3, target3, type SpatialPose } from "./ik3.js";
export { soleOffset, tipPixels } from "./feet.js";

import {
  activeCurves,
  clamp,
  rad,
  rounded,
  sample,
  skeletonPose,
  transform,
  transform3,
  type Point,
  type Transform,
} from "./bones.js";
type Chain = Pick<Limb, "upper" | "lower" | "bend" | "swing" | "flex" | "softness" | "humanFacing"> & {
  spatial?: DepthState;
};
export type JointPose = {
  root: Point;
  socketRoot?: Point;
  joint: Point;
  end: Point;
  angle: number;
  miss: number;
  limited?: boolean;
  locked?: Point;
  fk?: boolean;
  parentAngle?: number;
  requested?: Point;
  foot?: FootPose;
  hand?: { name: string; angle: number };
  projection?: { upper: number; lower: number; adjusted?: boolean };
  depth?: DepthState & { flex: number };
  drawnZ?: [number, number, number];
  space?: SpatialPose;
};
export function track(a: Animation, name: string, frame: number) {
  const values = a.tracks[name];
  return values?.[frame % values.length] ?? [0, 0];
}

export function forward(root: Point, [swing, flex, angle = 0]: number[], def: Chain, parent = 0): JointPose {
  const upper = clamp(swing, def.swing),
    bend = clamp(flex, def.flex ?? [0, 180]);
  const a = (parent + upper) * rad,
    b = a + (def.bend === "right" ? 1 : -1) * bend * rad;
  const j: Point = [root[0] - def.upper * Math.sin(a), root[1] + def.upper * Math.cos(a)];
  const end = rounded([j[0] - def.lower * Math.sin(b), j[1] + def.lower * Math.cos(b)]);
  return {
    root,
    joint: rounded(j),
    end,
    angle,
    miss: 0,
    ...(def.spatial ? { depth: { ...def.spatial, flex: spatialFlex(def.spatial.tilt, bend) } } : {}),
    limited: !!def.spatial?.conflict || Math.abs(upper - swing) > 1e-6 || Math.abs(bend - flex) > 1e-6,
    fk: true,
  };
}

// Solve in continuous space first, including bend limits. Only then snap to pixel centers.
export function solve(root: Point, target: number[], def: Chain, parent = 0, exact = false): JointPose {
  const [x, y] = root,
    [tx, ty, angle = 0] = target;
  const { upper: u, lower: v } = def;
  const distance = Math.hypot(tx - x, ty - y);
  const ax = distance ? (tx - x) / distance : 0,
    ay = distance ? (ty - y) / distance : 1;
  const maximum = u + v,
    minimum = Math.abs(u - v);
  const hard = Math.min(maximum, Math.max(minimum, distance));
  const soft = exact ? 0 : Math.min(def.softness ?? 0, maximum - minimum);
  // Quadratic ease with unit slope at max-soft and zero slope at max+soft.
  // Only actual reach violations count as misses, not intentional easing.
  const reach =
    soft && distance > maximum - soft
      ? maximum - Math.max(0, maximum + soft - distance) ** 2 / (4 * soft)
      : hard;
  // Keep the control even beyond the ease zone. Saving an already fully
  // extended pose as a target at the reach limit would apply softness twice.
  const original = soft && distance > maximum - soft ? { requested: [tx, ty] as Point } : {};
  const along = reach ? (u * u - v * v + reach * reach) / (2 * reach) : 0;
  const offset = Math.sqrt(Math.max(0, u * u - along * along)) * (def.bend === "right" ? 1 : -1);
  const jx = ax * along + ay * offset,
    jy = ay * along - ax * offset,
    miss = Math.abs(hard - distance);
  let depth: JointPose["depth"];
  if (def.swing || def.flex || def.spatial) {
    // A segment exactly facing the camera can project to one point.
    // Its planar bend is then arbitrary. Keep the visible segment on target.
    const flex =
      u * v > 1e-10
        ? Math.acos(Math.max(-1, Math.min(1, (reach * reach - u * u - v * v) / (2 * u * v)))) / rad
        : (def.flex?.[0] ?? 0);
    const raw =
      u > 1e-10
        ? Math.atan2(-jx, jy) / rad - parent
        : v > 1e-10
          ? Math.atan2(-ax, ay) / rad - parent - (def.bend === "right" ? flex : -flex)
          : clamp(0, def.swing);
    const wrapped = ((((raw + 180) % 360) + 360) % 360) - 180;
    const swing = wrapped === -180 && def.humanFacing === "left" && def.swing?.[1] === 180 ? 180 : wrapped;
    const result = forward(root, [swing, flex, angle], def, parent);
    if (result.limited) return { ...result, fk: false, miss, ...original };
    depth = result.depth;
  }
  return {
    root,
    joint: rounded([x + jx, y + jy]),
    end: rounded([x + ax * reach, y + ay * reach]),
    angle,
    miss,
    ...(depth ? { depth } : {}),
    ...original,
  };
}

export function lockedTarget(a: Animation, k: string, frame: number, def: Limb): Point | undefined {
  const n = a.durations.length;
  for (const { start, end, x } of a.keys?.locks?.[k] ?? []) {
    const delta = (frame - start + n) % n;
    if (delta <= (end - start + n) % n) {
      const pitch = a.keys?.roll?.[k]?.[frame];
      const foot = pitch === undefined ? undefined : rolledFoot(def, pitch);
      return [
        x + (foot?.shift ?? 0) - travel(a.ground!.advanceX ?? 0, start, start + delta, n),
        a.ground!.y - (foot?.down ?? soleOffset(def)),
      ];
    }
  }
}

export function activeLimbs(p: Project, a: Animation) {
  const names = new Set([
    ...Object.keys(a.targets ?? {}),
    ...Object.keys(a.keys?.ik ?? {}),
    ...Object.keys(a.keys?.ik3 ?? {}),
    ...Object.keys(a.keys?.fk ?? {}),
  ]);
  if (a.keys)
    for (const k of Object.keys(p.rig ?? {})) {
      if (a.keys.locks?.[k]?.length || (p.animations.base.targets?.[k] && !a.tracks[k])) names.add(k);
    }
  return names;
}

export type Anchors = Map<string, Point>;

// Side-view drawing defaults, mirrored around local down. Preserve custom
// constraints and the unrestricted range of rigs without an explicit profile.
export function armDefinition(def: Limb, bend = def.bend): Limb {
  if (!def.humanFacing) return bend === def.bend ? def : { ...def, bend };
  return {
    ...def,
    bend,
    swing: def.swing ?? (def.humanFacing === "right" ? [-180, 75] : [-75, 180]),
    flex: def.flex ?? [0, 155],
  };
}

// Elevate when reaching up and protract only near the outside of the reach.
// Evaluate in the torso's frame so a lean is not mistaken for a shrug.
function shoulderRoot(root: Point, goal: number[], angle: number, reach: number, amount: number): Point {
  const c = Math.cos(angle * rad),
    s = Math.sin(angle * rad);
  const dx = (goal[0] - root[0]) / reach,
    dy = (goal[1] - root[1]) / reach;
  const side = c * dx + s * dy,
    up = s * dx - c * dy;
  const ramp = (v: number) => {
    const t = Math.min(1, Math.max(0, v));
    return t * t * (3 - 2 * t);
  };
  const max = Math.min(amount, reach / 6);
  const x = max * Math.sign(side) * ramp((Math.abs(side) - 0.55) / 0.45);
  const y = -max * ramp((up + 0.1) / 0.85);
  return rounded([root[0] + c * x - s * y, root[1] + s * x + c * y]);
}

// An artist may shorten both segments on screen, but the support point of
// a planted shoe or a grip takes priority. Restore only the missing reach.
function protectTarget(
  root: Point,
  goal: number[],
  def: Limb,
  projected: Chain,
  parent: number,
  current: JointPose,
) {
  let { upper, lower } = projected;
  if (current.miss > 1e-6) {
    const d = Math.hypot(goal[0] - root[0], goal[1] - root[1]);
    if (d > upper + lower) {
      const t = Math.min(1, (d - upper - lower) / (def.upper - upper + (def.lower - lower)));
      upper += (def.upper - upper) * t;
      lower += (def.lower - lower) * t;
    } else if (upper > lower) lower = Math.min(def.lower, upper - d);
    else upper = Math.min(def.upper, lower - d);
  }
  let pose = solve(root, goal, { ...def, upper, lower }, parent, true);
  if (pose.limited) {
    const full = solve(root, goal, def, parent, true);
    if (!full.limited && full.miss <= 1e-6) {
      pose = full;
      upper = def.upper;
      lower = def.lower;
    }
  }
  pose.projection = { upper, lower, adjusted: upper !== projected.upper || lower !== projected.lower };
  return pose;
}

function resolveJoints(
  p: Project,
  animation: string,
  frame: number,
  anchors?: Anchors,
  previous?: BodyState,
) {
  const a = clip(p, animation),
    state = skeletonPose(p, a, frame);
  const limbs = new Map<string, JointPose | null>();
  const props = new Map<string, JointPose | null>();
  const volumes = bodyVolumes(p, state.bones);
  const keys = [...activeLimbs(p, a)];
  // Solve the movable chains last so they can yield to planted feet and authored poses.
  if (a.keys?.ik3) {
    const rank = (k: string) =>
      !a.keys?.ik3?.[k]
        ? 0
        : anchors?.has(k) || lockedTarget(a, k, frame, p.rig![k]) || p.rig![k].held
          ? 1
          : 2;
    keys.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  }
  for (const key of keys) {
    const base = p.rig?.[key];
    if (!base) throw Error("Missing limb " + key);
    const control = a.articulation?.[key] ? articulationAt(a, key, frame) : undefined;
    const def = armDefinition(base, control?.bend ?? base.bend);
    const parent = p.layers.find((l) => l.name === def.parent);
    if (!parent) throw Error("Missing parent " + def.parent);
    const pose = track(a, parent.name, frame);
    let joint: JointPose | null = null;
    const layer = p.layers.find((l) => l.name === key);
    if (
      pose &&
      parent.visible !== false &&
      included(parent, animation, a, frame) &&
      layer &&
      layer.visible !== false &&
      included(layer, animation, a, frame)
    ) {
      const [dx, dy, degrees = 0] = pose;
      const pivot: Point = parent.pivot ?? [p.width >> 1, p.height >> 1];
      const t: Transform = (def.socket && a.keys
        ? state.bones.get(def.socket)
        : state.layers.get(parent.name)) ?? { pivot, origin: [pivot[0] + dx, pivot[1] + dy], angle: degrees };
      const local = limbDepth(a, key, frame, def);
      const [rx, ry, rz] = transform3(t, [...def.root, local?.[0] ?? 0]);
      const socketRoot = rounded([rx, ry]);
      let root = socketRoot;
      const pitch = a.keys?.roll?.[key]?.[frame];
      const foot = pitch === undefined ? undefined : rolledFoot(def, pitch);
      const lock = anchors?.get(key) ?? lockedTarget(a, key, frame, def);
      const upper = def.upper * (control?.upper ?? 1),
        lower = def.lower * (control?.lower ?? 1);
      const chain = upper !== def.upper || lower !== def.lower ? { ...def, upper, lower } : def;
      const spatial = local !== undefined || t.z !== undefined || !!def.depthLimits;
      const project = (exact: boolean, run: (chain: Chain) => JointPose) =>
        spatial
          ? solveDepth(def, local ?? [0, 0, 0], rz - (local?.[0] ?? 0), [upper, lower], exact, run)
          : run(chain);
      const fk = a.keys?.fk?.[key],
        ik = a.keys?.ik?.[key],
        targets = a.targets?.[key];
      const spatialTarget = target3(a, key, frame);
      if (spatialTarget) {
        const { target, angle, path } = spatialTarget;
        const goal = lock ?? target;
        if (control?.shoulder && !lock && def.kind === "arm")
          root = shoulderRoot(socketRoot, goal, t.angle, def.upper + def.lower, control.shoulder);
        const exact =
          !!lock ||
          !!(
            def.held &&
            p.layers.some(
              (l) => l.name === def.held && l.visible !== false && included(l, animation, a, frame),
            )
          ) ||
          !!(def.kind === "leg" && a.ground && goal[1] + (foot?.down ?? soleOffset(def)) >= a.ground.y);
        const obstacles = volumes.filter((v) => !v.exclude?.includes(key));
        for (const [k, pose] of limbs) if (pose) obstacles.push(...segments(k, p.rig![k], pose));
        // A clip-wide elbow reversal also flips an explicit pole.
        joint = solve3({
          def:
            def.pole && def.bend !== base.bend
              ? { ...def, pole: [-def.pole[0], -def.pole[1], -def.pole[2]] }
              : def,
          root: [rx + root[0] - socketRoot[0], ry + root[1] - socketRoot[1], rz],
          size: [upper, lower],
          parent: t.angle,
          basis: t.basis,
          target: lock ? [...lock, target[2]] : target,
          angle,
          path,
          exact,
          obstacles,
          prior: previous?.limbs.get(key),
        });
        if (lock) joint.locked = lock;
      } else if (fk && !lock) {
        const angles = sample(
          a.durations,
          frame,
          fk,
          a.keys?.interpolation,
          true,
          activeCurves(a)?.fk?.[key],
        );
        joint = project(false, (projected) => forward(root, angles, projected, t.angle));
      } else {
        const rest = p.animations.base.targets?.[key]?.[0];
        const target = ik
          ? sample(a.durations, frame, ik, a.keys?.interpolation, false, activeCurves(a)?.ik?.[key])
          : (targets?.[frame % targets.length] ??
            (rest ? rounded(transform(t, [rest[0], rest[1]])) : undefined));
        if (!lock && !target) throw Error("Missing rest or targets for " + key);
        const goal = lock ?? target!;
        if (control?.shoulder && !lock && def.kind === "arm")
          root = shoulderRoot(socketRoot, goal, t.angle, def.upper + def.lower, control.shoulder);
        // A pinned ankle and a hand holding a prop must reach the requested point.
        // Unlocked but intentionally grounded IK samples get the same protection.
        const exact =
          !!lock ||
          ((def.softness || chain !== def || spatial) &&
            ((def.kind === "leg" && a.ground && goal[1] + (foot?.down ?? soleOffset(def)) >= a.ground.y) ||
              (def.held &&
                p.layers.some(
                  (l) => l.name === def.held && l.visible !== false && included(l, animation, a, frame),
                ))));
        joint = project(!!exact, (projected) => solve(root, goal, projected, t.angle, !!exact));
        if (!spatial && exact && chain !== def && (joint.miss > 1e-6 || joint.limited))
          joint = protectTarget(root, goal, def, chain, t.angle, joint);
        if (lock) joint.locked = lock;
      }
      if (root !== socketRoot) joint.socketRoot = socketRoot;
      if (joint.depth && layer.z) {
        const [u, v, w] = joint.depth.z;
        joint.drawnZ = [u + layer.z, v + layer.z, w + layer.z];
      }
      if (chain !== def && !joint.projection) joint.projection = { upper, lower };
      if (def.hand || control?.hand) joint.hand = handPose(def, joint, control);
      if (foot) joint.foot = foot;
      joint.parentAngle = t.angle;
    }
    limbs.set(key, joint);
    if (def.held) props.set(def.held, joint);
  }
  return { limbs, props, volumes, ...state };
}

type Frame = ReturnType<typeof resolveJoints>;
const spatialFrames = new WeakMap<Animation, { signature: string; frames: Frame[] }>();
export function joints(p: Project, animation: string, frame: number, anchors?: Anchors): Frame {
  const a = clip(p, animation);
  if (!a.keys?.ik3 || !Object.keys(a.keys.ik3).length) return resolveJoints(p, animation, frame, anchors);
  if (!Number.isInteger(frame) || frame < 0 || frame >= a.durations.length)
    throw Error("Frame out of bounds");
  const frames = jointSequence(p, animation);
  return anchors?.size ? resolveJoints(p, animation, frame, anchors, frames.at(frame - 1)) : frames[frame];
}

// Batch callers need only one cache check per path, including during optimization.
export function jointSequence(p: Project, animation: string): Frame[] {
  const a = clip(p, animation);
  if (!a.keys?.ik3 || !Object.keys(a.keys.ik3).length)
    return a.durations.map((_, i) => resolveJoints(p, animation, i));
  const signature = JSON.stringify([
    animation,
    p.width,
    p.height,
    p.rig,
    p.bones,
    p.volumes,
    p.animations.base.targets,
    p.layers.map((l) => [l.name, l.pivot, l.visible, l.onlyIn, l.z]),
    a.durations,
    a.layerSources,
    a.targets,
    a.tracks,
    a.articulation,
    a.posePlan,
    a.ground,
    a.keys,
  ]);
  let cached = spatialFrames.get(a);
  if (cached?.signature !== signature) {
    // Warm up one loop so frame zero sees the last bend even during random seeks.
    let previous: Frame | undefined;
    const cycle = () =>
      a.durations.map((_, i) => (previous = resolveJoints(p, animation, i, undefined, previous)));
    cycle();
    cached = { signature, frames: cycle() };
    spatialFrames.set(a, cached);
  }
  return cached.frames;
}

// Shade the union of the two segments, keeping one continuous contour at the joint.
export function drawLimb(img: Raster, palette: Palette, def: Limb, pose: JointPose, depths?: Float64Array) {
  const colors = Array.from(def.colors, (c) => rgba(palette[c]));
  const samples = new Map<number, { x: number; y: number; d: number; light: number; radius: number }>();
  function segment([ax, ay]: Point, [bx, by]: Point, wa: number, wb: number, part: 0 | 1) {
    const collapsed = ax === bx && ay === by;
    // Even widths are centered between pixels. Interpolate both the offsets
    // and radii so the two tapered pieces share the exact same joint.
    const sa = wa % 2 ? 0 : 0.5,
      sb = wb % 2 ? 0 : 0.5;
    ax += sa;
    ay += sa;
    bx += sb;
    by += sb;
    const vx = bx - ax,
      vy = by - ay;
    const den = vx * vx + vy * vy || 1;
    const pad = Math.max(wa, wb) / 2;
    const right = Math.max(ax, bx) + pad,
      bottom = Math.max(ay, by) + pad;
    for (let y = Math.ceil(Math.min(ay, by) - pad); y <= bottom; y++)
      for (let x = Math.ceil(Math.min(ax, bx) - pad); x <= right; x++) {
        const dx = x - ax,
          dy = y - ay;
        const t = Math.max(0, Math.min(1, (dx * vx + dy * vy) / den));
        const radius = (wa + t * (wb - wa)) / 2;
        const rx = dx - vx * t,
          ry = dy - vy * t;
        const d = Math.hypot(rx, ry);
        if (d > radius) continue;
        const key = y * 16384 + x;
        const old = samples.get(key);
        // Shading follows the continuous silhouette. If both segments cover
        // this pixel the nearest surface must still win, even on an axial limb.
        if (depths && pose.depth && x >= 0 && x < img.w && y >= 0 && y < img.h) {
          const z = pose.depth.z,
            i = y * img.w + x;
          const value = collapsed ? Math.max(z[part], z[part + 1]) : z[part] + t * (z[part + 1] - z[part]);
          depths[i] = old ? Math.max(depths[i], value) : value;
        }
        if (!old || (radius === old.radius ? d < old.d : d - radius < old.d - old.radius))
          samples.set(key, { x, y, d, radius, light: -(rx + ry) / radius });
      }
  }
  const [base, middle, tip] = def.taper ?? [def.width, def.width, def.width];
  segment(pose.root, pose.joint, base, middle, 0);
  segment(pose.joint, pose.end, middle, tip, 1);
  for (const { x, y, d, light, radius } of samples.values()) {
    // Narrow the outline between a 3 px sleeve and a 2 px wrist, preserving
    // its inner fill even with an even-to-odd center shift.
    const rim = Math.min(0.8, (radius - 1) * 1.6);
    const shade = d > radius - rim ? 0 : light > 0.38 ? 3 : light < -0.15 ? 1 : 2;
    img.set(x, y, colors[shade]);
  }
  const hand = pose.hand ?? (def.hand ? handPose(def, pose) : undefined);
  const dots = hand
    ? handPixels(def, hand)
    : pose.foot
      ? footPixels(def, pose.foot)
      : def.tip
        ? tipPixels(def.tip)
        : [];
  for (const { x, y, color } of dots) {
    const tx = pose.end[0] + x,
      ty = pose.end[1] + y;
    img.set(tx, ty, rgba(palette[color]));
    if (depths && pose.depth && tx >= 0 && tx < img.w && ty >= 0 && ty < img.h)
      depths[ty * img.w + tx] = pose.depth.z[2];
  }
  return img;
}
