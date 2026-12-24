import type { JointPose } from "./limbs.js";
import type { Limb, Project } from "./model.js";
import { transform3, type BonePose } from "./bones.js";
import { add, dot, length, mix, mul, sub, type Vec } from "./space.js";

export type Capsule = {
  name: string;
  a: Vec;
  b: Vec;
  radius: number;
  exclude?: string[];
  owner?: string;
  part?: "upper" | "lower";
};
export function bodyVolumes(p: Project, bones: Map<string, BonePose>): Capsule[] {
  return Object.entries(p.volumes ?? {}).map(([name, v]) => {
    const t = v.bone ? bones.get(v.bone) : undefined;
    const world = (at: Vec) => (t ? transform3(t, at) : at);
    return { name, a: world(v.a), b: world(v.b ?? v.a), radius: v.radius, exclude: v.exclude };
  });
}

const clamp = (t: number) => Math.max(0, Math.min(1, t));
export function closest(a: Vec, b: Vec, q: Vec) {
  const axis = sub(b, a),
    den = dot(axis, axis);
  return den ? add(a, mul(axis, clamp(dot(axis, sub(q, a)) / den))) : a;
}
// Closest pair on two finite segments, including point and parallel cases.
export function pair(a: Vec, b: Vec, c: Vec, d: Vec): [Vec, Vec] {
  const u = sub(b, a),
    v = sub(d, c),
    w = sub(a, c);
  const uu = dot(u, u),
    uv = dot(u, v),
    vv = dot(v, v),
    uw = dot(u, w),
    vw = dot(v, w);
  if (uu < 1e-10) return [a, closest(c, d, a)];
  if (vv < 1e-10) return [closest(a, b, c), c];
  const den = uu * vv - uv * uv;
  let s = den > 1e-10 ? clamp((uv * vw - uw * vv) / den) : 0;
  const t = clamp((uv * s + vw) / vv);
  s = clamp((uv * t - uw) / uu);
  return [mix(a, b, s), mix(c, d, t)];
}

export const radiusOf = (limb: Limb) => limb.collisionRadius ?? limb.width / 2;
export function points(pose: JointPose): [Vec, Vec, Vec] {
  const z = pose.depth?.z ?? [0, 0, 0];
  return (
    pose.space?.points ?? [
      [...pose.root, z[0]],
      [...pose.joint, z[1]],
      [...pose.end, z[2]],
    ]
  );
}

export function segments(k: string, def: Limb, pose: JointPose): Capsule[] {
  const radius = radiusOf(def);
  if (!radius) return [];
  const [root, joint, end] = points(pose);
  return [
    { name: k, owner: k, part: "upper", a: root, b: joint, radius },
    { name: k, owner: k, part: "lower", a: joint, b: end, radius },
  ];
}

export function penetration(a: Vec, b: Vec, r: number, part: "upper" | "lower", other: Capsule) {
  if (!r) return 0;
  // Shoulders and hips can start inside the body. Permit the attachment
  // when the upper segment exits outwards, never a path through the core.
  const sum = other.radius + r;
  if (part === "upper") {
    const normal = sub(a, closest(other.a, other.b, a));
    const initial = length(normal);
    if (initial <= sum + 1e-6 && dot(normal, sub(b, a)) >= -1e-7) {
      return Math.max(0, sum - length(sub(b, closest(other.a, other.b, b))));
    }
  }
  const [x, y] = pair(a, b, other.a, other.b);
  return Math.max(0, sum - length(sub(x, y)));
}

export type Contact = {
  limb: string;
  part: "upper" | "lower";
  other: string;
  otherPart?: "upper" | "lower";
  penetration: number;
  swept?: boolean;
};
export type BodyState = { limbs: Map<string, JointPose | null>; volumes: Capsule[] };

// For two translating segments squared distance is convex in time. Its derivative
// has the sign of the closest-point gap dotted with the relative velocity.
// Find the minimum even if the entire contact fits between two sample times.
function slideTime(arm: Capsule, body: Capsule, velocity: Vec) {
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 32; i++) {
    const t = (lo + hi) / 2;
    const offset = mul(velocity, t);
    const [x, y] = pair(add(arm.a, offset), add(arm.b, offset), body.a, body.b);
    const gap = sub(x, y);
    const slope = dot(gap, velocity);
    // The projected gap is a lower bound throughout the remaining interval.
    if (
      slope === 0 ||
      dot(gap, gap) - (Math.abs(slope) * (hi - lo)) / 2 >= (arm.radius + body.radius) * length(gap)
    )
      return t;
    if (slope > 0) hi = t;
    else lo = t;
  }
  return (lo + hi) / 2;
}

export function contacts(p: Project, state: BodyState, prev?: BodyState): Contact[] {
  const out: Contact[] = [];
  // Check authored volumes for every driver. Limb-to-limb checks are
  // opt-in via volumes or 3D IK, avoiding 2D silhouette false positives.
  if (!state.volumes.length && ![...state.limbs.values()].some((pose) => pose?.space)) return out;
  const others = [...state.volumes],
    prior = [...(prev?.volumes ?? [])];
  for (const [k, pose] of state.limbs) {
    if (!pose) continue;
    const def = p.rig![k],
      chain = segments(k, def, pose);
    const old = prev?.limbs.get(k),
      previous = old ? segments(k, def, old) : [];
    for (const [i, s] of chain.entries()) {
      for (const [j, o] of others.entries()) {
        if (o.exclude?.includes(k)) continue;
        const test = (seg: Capsule, obstacle: Capsule) =>
          penetration(seg.a, seg.b, s.radius, s.part!, obstacle);
        const overlap = test(s, o);
        let hit = overlap;
        const before = previous[i],
          obstacle = prior[j];
        if (hit < 1e-5 && before && obstacle && test(before, obstacle) < 1e-5) {
          // Swept motion relative to a moving collider. Subdivide by
          // travel in radii. Also test the endpoint trajectory analytically.
          const step =
            Math.max(length(sub(s.a, before.a)), length(sub(s.b, before.b))) +
            Math.max(length(sub(o.a, obstacle.a)), length(sub(o.b, obstacle.b)));
          const n = Math.min(32, Math.max(2, Math.ceil((step / (s.radius + o.radius)) * 2)));
          const at = (a: Capsule, b: Capsule, t: number) => ({
            ...a,
            a: mix(a.a, b.a, t),
            b: mix(a.b, b.b, t),
          });
          if (step > 1e-6) {
            const bodyMove = sub(o.a, obstacle.a);
            if (length(sub(bodyMove, sub(o.b, obstacle.b))) < 1e-6) {
              const [x, y] = pair(add(before.b, bodyMove), s.b, o.a, o.b);
              hit = Math.max(hit, s.radius + o.radius - length(sub(x, y)));
              const armMove = sub(s.a, before.a);
              if (length(sub(armMove, sub(s.b, before.b))) < 1e-6) {
                const t = slideTime(before, obstacle, sub(armMove, bodyMove));
                hit = Math.max(hit, test(at(before, s, t), at(obstacle, o, t)));
              }
            }
            for (let u = 1; u < n; u++)
              hit = Math.max(hit, test(at(before, s, u / n), at(obstacle, o, u / n)));
          }
        }
        if (hit > 1e-5)
          out.push({
            limb: k,
            part: s.part!,
            other: o.name,
            otherPart: o.part,
            penetration: Math.ceil(hit * 100) / 100,
            ...(overlap < 1e-5 ? { swept: true } : {}),
          });
      }
    }
    others.push(...chain);
    for (const [i] of chain.entries()) prior.push(previous[i]);
  }
  return out;
}
