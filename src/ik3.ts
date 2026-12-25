import { core } from "./core.js";
import { depthSample, rounded, type Point } from "./bones.js";
import { points, radiusOf, type Capsule } from "./collision.js";
import { spatialFlex } from "./depth.js";
import type { JointPose } from "./limbs.js";
import type { Animation, Limb } from "./model.js";
import { axes, length, rotate, sub, type Basis, type Vec } from "./space.js";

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

const screen = (v: Vec) => rounded([v[0], v[1]]);
export function solve3(o: Setup): JointPose {
  const { def, root, parent, prior, obstacles, target } = o;
  const result = core.spatial(
    JSON.stringify({
      setup: {
        root,
        size: o.size,
        parent,
        pole: def.pole && rotate(o.basis ?? axes(parent, 0, 0), def.pole),
        sign: def.bend === "right" ? 1 : -1,
        softness: def.softness ?? 0,
        swing: def.swing,
        flex: def.flex,
        depthLimits: def.depthLimits,
        held: o.exact,
      },
      target,
      path: o.path,
      nominal: [def.upper, def.lower],
      radius: radiusOf(def),
      prior: prior && points(prior),
      obstacles,
    }),
  );
  const {
    joint: best,
    end,
    tilt,
    limited,
    miss,
    projection,
    constrained,
    conflict,
    adjusted: depthAdjusted,
  } = result;
  const avoided = result.avoided.map((i) => obstacles[i].name);
  return {
    root: screen(root),
    joint: screen(best),
    end: screen(end),
    angle: o.angle,
    miss,
    limited,
    depth: {
      z: [root[2], best[2], end[2]],
      tilt,
      flex: spatialFlex(tilt, result.bend),
      ...(constrained ? { clamped: true } : {}),
      ...(depthAdjusted ? { adjusted: true } : {}),
      ...(conflict ? { conflict: true } : {}),
    },
    projection: { upper: projection[0], lower: projection[1], ...(depthAdjusted ? { adjusted: true } : {}) },
    space: {
      target,
      points: [root, best, end],
      ...(avoided.length ? { avoided } : {}),
      ...(depthAdjusted ? { depthAdjusted: true } : {}),
    },
  };
}
