import { core } from "./core.js";
import type { JointPose } from "./limbs.js";
import type { Limb, Project } from "./model.js";
import { transform3, type BonePose } from "./bones.js";
import { type Vec } from "./space.js";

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

export function closest(a: Vec, b: Vec, q: Vec) {
  return pair(a, b, q, q)[0];
}
export function pair(a: Vec, b: Vec, c: Vec, d: Vec): [Vec, Vec] {
  return core.closestPair([...a, ...b, ...c, ...d]);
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
  return core.penetration(JSON.stringify([{ a, b, radius: r }, other]), part === "upper");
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

export function contacts(p: Project, state: BodyState, prev?: BodyState): Contact[] {
  if (!state.volumes.length && ![...state.limbs.values()].some((pose) => pose?.space)) return [];
  const shapes = [...state.volumes],
    prior: (Capsule | undefined)[] = state.volumes.map((_, j) => prev?.volumes[j]);
  for (const [k, pose] of state.limbs) {
    if (!pose) continue;
    const def = p.rig![k],
      chain = segments(k, def, pose);
    const old = prev?.limbs.get(k),
      previous = old ? segments(k, def, old) : [];
    shapes.push(...chain);
    for (const [i] of chain.entries()) prior.push(previous[i]);
  }
  return JSON.parse(core.contacts(JSON.stringify({ shapes, prior, volumes: state.volumes.length })));
}
