import { clamp, depthSample, rad, rounded, shortest, type Point } from "./bones.js";
import { closest, pair, penetration, points, radiusOf, type Capsule } from "./collision.js";
import { planarRange, spatialFlex } from "./depth.js";
import type { JointPose } from "./limbs.js";
import type { Animation, Limb } from "./model.js";
import {
  add,
  axes,
  cross,
  dot,
  length,
  mul,
  perpendicular,
  rotate,
  sub,
  unit,
  type Basis,
  type Vec,
} from "./space.js";

export type SpatialPose = {
  target: Vec;
  points: [Vec, Vec, Vec];
  avoided?: string[];
  depthAdjusted?: boolean;
};
type Setup = {
  def: Limb;
  root: Vec;
  size: Point;
  parent: number;
  basis?: Basis;
  target: Vec;
  angle: number;
  exact: boolean;
  obstacles: Capsule[];
  prior?: JointPose | null;
  path?: [Vec, Vec];
};

export function target3(a: Animation, k: string, i: number) {
  const curve = a.keys?.ik3?.[k];
  if (!curve?.length) return;
  const [x, y, z, angle = 0] = depthSample(a, i, curve, 3)!;
  let path: [Vec, Vec] | undefined;
  if (curve.length > 1 && a.keys?.interpolation !== "step" && !curve.some((v) => v[0] === i)) {
    const after = curve.findIndex((v) => v[0] > i);
    const position = (row: number[]): Vec => [row[1], row[2], row[3]];
    const from = position(curve.at(after < 0 ? -1 : after - 1)!);
    const to = position(curve[Math.max(after, 0)]);
    // Repeated wrist coordinates specify a hold, even if the grip angle changes.
    // Report contact during the hold instead of kicking the wrist out and back.
    if (length(sub(from, to)) > 1e-8) path = [from, to];
  }
  return { target: [x, y, z] as Vec, angle, path };
}

function side(normal: Vec, pole: Vec): Vec {
  const fallback = Math.abs(normal[0]) < 0.8 ? ([1, 0, 0] as Vec) : ([0, 1, 0] as Vec);
  return unit(perpendicular(normal, pole), unit(perpendicular(normal, fallback)));
}

// Bend the in-between path around a capsule, leaving explicit keys and
// contacts untouched. Use a single side throughout a crossing, including
// the case where the chord passes directly through the axis.
function detour(target: Vec, path: [Vec, Vec], body: Capsule, r: number, pole: Vec, root: Vec): Vec {
  const total = r + body.radius;
  const current = sub(target, closest(body.a, body.b, target));
  if (length(current) >= total + 0.25) return target;
  const [p, q] = pair(...path, body.a, body.b);
  const delta = sub(p, q),
    tangent = unit(sub(path[1], path[0]));
  const normal = cross(tangent, sub(body.b, body.a));
  const towardRoot = sub(root, q);
  let fallback = side(tangent, length(perpendicular(tangent, towardRoot)) > 1e-6 ? towardRoot : pole);
  if (length(normal) > 1e-6) {
    // At a head-on crossing the normal flips when playing backwards.
    // Choose a side in body space with a deterministic tie break.
    const sign =
      [towardRoot, pole, [1, 0, 0], [0, 1, 0], [0, 0, 1]]
        .map((v) => dot(normal, v as Vec))
        .find((v) => Math.abs(v) > 1e-7) ?? 1;
    fallback = mul(unit(normal), sign < 0 ? -1 : 1);
  }
  const direction = unit(delta, fallback);
  const test = (offset: number) => add(target, mul(direction, offset));
  const inside = (at: Vec) => length(sub(at, closest(body.a, body.b, at))) < total + 0.25;
  let lo = 0,
    hi = 2 * (total + 0.25);
  if (inside(test(hi))) return target;
  for (let i = 0; i < 15; i++) {
    const mid = (lo + hi) / 2;
    if (inside(test(mid))) lo = mid;
    else hi = mid;
  }
  return test(hi);
}

const screen = (v: Vec) => rounded([v[0], v[1]]);
const tilt = (v: Vec) => Math.atan2(v[2], Math.hypot(v[0], v[1])) / rad;
const azimuth = (v: Vec) => Math.atan2(-v[0], v[1]) / rad;
const excess = (value: number, bounds?: Point) => Math.abs(value - clamp(value, bounds));

// Elbows lie on the intersection circle of two spheres. Use the projected
// pole and previous bend as seeds, then test alternatives on the same circle.
// All alternatives preserve both lengths and the endpoint.
export function solve3(o: Setup): JointPose {
  const { def, root, parent, prior, obstacles, target } = o;
  const limits = def.depthLimits;
  const basis = o.basis ?? axes(parent, 0, 0);
  const sign = def.bend === "right" ? 1 : -1;
  const ray = sub(target, root);
  const pole = def.pole ? rotate(basis, def.pole) : mul(unit([ray[1], -ray[0], 0], [0, 1, 0]), sign);
  const radius = radiusOf(def);
  let goal = target;
  const avoided: string[] = [];
  if (!o.exact && o.path && radius)
    for (const obstacle of obstacles) {
      const next = detour(goal, o.path, obstacle, radius, pole, root);
      if (next !== goal) avoided.push(obstacle.name);
      goal = next;
    }
  let [u, v] = o.size;
  const flex = limits?.flex ?? [0, 180];
  const reach = (angle: number) => Math.sqrt(Math.max(0, u * u + v * v + 2 * u * v * Math.cos(angle * rad)));
  const xy = Math.hypot(goal[0] - root[0], goal[1] - root[1]);
  if (o.exact && xy > reach(flex[0]) + 1e-6) {
    u = def.upper;
    v = def.lower;
  }
  const min = reach(flex[1]),
    max = reach(flex[0]);
  let depthAdjusted = false;
  if (o.exact && xy <= max + 1e-6) {
    const dz = goal[2] - root[2];
    const amount = clamp(Math.abs(dz), [
      Math.sqrt(Math.max(0, min * min - xy * xy)),
      Math.sqrt(Math.max(0, max * max - xy * xy)),
    ]);
    if (Math.abs(Math.abs(dz) - amount) > 1e-6) {
      depthAdjusted = true;
      goal = [goal[0], goal[1], root[2] + (dz < 0 ? -amount : amount)];
    }
  }
  const diff = sub(goal, root),
    distance = length(diff),
    hard = clamp(distance, [min, max]);
  const soft = o.exact ? 0 : Math.min(def.softness ?? 0, max - min);
  const d = soft && distance > max - soft ? max - Math.max(0, max + soft - distance) ** 2 / (4 * soft) : hard;
  const previous = prior ? points(prior) : undefined;
  const axis = unit(diff, previous ? unit(sub(previous[2], previous[0])) : [0, 1, 0]);
  let end = add(root, mul(axis, d));
  const along = d > 1e-8 ? (u * u - v * v + d * d) / (2 * d) : 0;
  const height = Math.sqrt(Math.max(0, u * u - along * along));
  const center = add(root, mul(axis, along));
  const old = previous ? sub(previous[1], previous[0]) : undefined;
  const preferred = side(axis, pole);
  const normal = cross(axis, preferred);
  const continuity = old && length(perpendicular(axis, old)) > 0.1 ? side(axis, old) : undefined;
  const poleWeight = continuity ? Math.min(1, 3 * length(perpendicular(axis, unit(pole)))) : 1;
  let best: Vec = center,
    score = Infinity,
    violation = Infinity;
  function candidate(dir: Vec) {
    const elbow = add(center, mul(dir, height));
    const a = sub(elbow, root),
      b = sub(end, elbow);
    const swing = shortest(azimuth(a) - parent);
    const bend = Math.abs(shortest(azimuth(b) - azimuth(a)));
    const invalid =
      excess(tilt(a), limits?.upper) +
      excess(tilt(b), limits?.lower) +
      excess(swing, def.swing) +
      excess(bend, def.flex);
    let cost = poleWeight * (1 - dot(dir, preferred)) + (continuity ? 0.65 * (1 - dot(dir, continuity)) : 0);
    for (const obstacle of obstacles) {
      const upper = penetration(root, elbow, radius, "upper", obstacle);
      const lower = penetration(elbow, end, radius, "lower", obstacle);
      if (upper > 1e-6 || lower > 1e-6) cost += 10 + 50 * (upper * upper + lower * lower);
    }
    if (invalid < violation - 1e-6 || (invalid <= violation + 1e-6 && cost < score)) {
      best = elbow;
      score = cost;
      violation = invalid;
    }
  }
  candidate(preferred);
  if (height > 1e-7 && (score > 1e-7 || violation > 1e-6)) {
    if (continuity) {
      candidate(continuity);
      candidate(unit(add(mul(preferred, poleWeight), mul(continuity, 0.65)), continuity));
    }
    // Sample the exact intersection with each tilt boundary as well. A
    // narrow or fixed tilt may fall between every angular grid sample.
    const amplitude = Math.hypot(preferred[2], normal[2]) * height;
    if (amplitude > 1e-8) {
      const phase = Math.atan2(normal[2], preferred[2]);
      for (const z of [
        ...(limits?.upper ?? []).map((t) => root[2] + u * Math.sin(t * rad)),
        ...(limits?.lower ?? []).map((t) => end[2] - v * Math.sin(t * rad)),
      ]) {
        const offset = Math.acos(clamp((z - center[2]) / amplitude, [-1, 1]));
        for (const t of [phase - offset, phase + offset])
          candidate(add(mul(preferred, Math.cos(t)), mul(normal, Math.sin(t))));
      }
    }
    for (let i = 1; i < 36; i++) {
      const angle = (i * Math.PI) / 18;
      candidate(add(mul(preferred, Math.cos(angle)), mul(normal, Math.sin(angle))));
    }
  }
  let a = sub(best, root),
    b = sub(end, best);
  const angles: Point = [tilt(a), tilt(b)];
  const constrained = violation > 1e-5;
  let conflict = false;
  let bend = shortest(azimuth(b) - azimuth(a));
  if (constrained) {
    // No bend on the circle can attain the exact goal. Preserve lengths
    // and angle bounds and expose the remaining distance to the author.
    angles[0] = clamp(angles[0], limits?.upper);
    angles[1] = clamp(angles[1], limits?.lower);
    const bounds = planarRange(def, angles);
    conflict = !bounds;
    const swing = parent + clamp(shortest(azimuth(a) - parent), def.swing);
    bend = (Math.sign(bend) || sign) * clamp(Math.abs(bend), bounds ?? def.flex);
    const vector = (az: number, el: number, len: number): Vec => [
      -Math.sin(az * rad) * Math.cos(el * rad) * len,
      Math.cos(az * rad) * Math.cos(el * rad) * len,
      Math.sin(el * rad) * len,
    ];
    a = vector(swing, angles[0], u);
    b = vector(swing + bend, angles[1], v);
    best = add(root, a);
    end = add(best, b);
  }
  const actualFlex = spatialFlex(angles, bend);
  const limited =
    constrained || (Math.abs(hard - distance) > 1e-6 && distance <= u + v && distance >= Math.abs(u - v));
  return {
    root: screen(root),
    joint: screen(best),
    end: screen(end),
    angle: o.angle,
    miss: constrained ? length(sub(end, goal)) : Math.abs(hard - distance),
    limited,
    depth: {
      z: [root[2], best[2], end[2]],
      tilt: angles,
      flex: actualFlex,
      ...(constrained ? { clamped: true } : {}),
      ...(depthAdjusted ? { adjusted: true } : {}),
      ...(conflict ? { conflict: true } : {}),
    },
    projection: {
      upper: Math.hypot(a[0], a[1]),
      lower: Math.hypot(b[0], b[1]),
      ...(depthAdjusted ? { adjusted: true } : {}),
    },
    space: {
      target,
      points: [root, best, end],
      ...(avoided.length ? { avoided } : {}),
      ...(depthAdjusted ? { depthAdjusted: true } : {}),
    },
  };
}
