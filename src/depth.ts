import { clamp, depthSample, rad, type Point } from "./bones.js";
import type { Animation, Limb } from "./model.js";
import type { JointPose } from "./limbs.js";

export type Depths = [number, number, number];
export type DepthState = {
  z: Depths;
  tilt: Point;
  clamped?: boolean;
  conflict?: boolean;
  adjusted?: boolean;
};
export type Projected = Limb & { spatial: DepthState };

export function limbDepth(a: Animation, k: string, frame: number, def: Limb): Depths | undefined {
  const values = depthSample(a, frame, a.keys?.depth?.[k]);
  return values ? [values[0], values[1], values[2]] : def.z;
}

const acos = (x: number) => Math.acos(Math.max(-1, Math.min(1, x))) / rad;

// Dot product of two unit segments tilted out of the picture plane.
function factors([u, v]: Point) {
  return [Math.sin(u * rad) * Math.sin(v * rad), Math.cos(u * rad) * Math.cos(v * rad)] as const;
}

export function spatialFlex(tilt: Point, angle: number) {
  const [offset, scale] = factors(tilt);
  return acos(offset + scale * Math.cos(angle * rad));
}

// Translate 3D flex bounds into a range for the existing planar IK/FK solver.
// The dot product is monotone in planar flex over the interval 0..180.
export function planarRange(def: Limb, tilt: Point): Point | undefined {
  const bounds = def.depthLimits?.flex;
  const [lo, hi] = def.flex ?? [0, 180];
  if (!bounds) return [lo, hi];
  const [offset, scale] = factors(tilt);
  if (spatialFlex(tilt, lo) > bounds[1] + 1e-6 || spatialFlex(tilt, hi) < bounds[0] - 1e-6) return;
  if (scale < 1e-10) return [lo, hi];
  const angle = (limit: number) => acos((Math.cos(limit * rad) - offset) / scale);
  const min = Math.max(lo, angle(bounds[0])),
    max = Math.min(hi, angle(bounds[1]));
  return [Math.min(min, max), max];
}

// Orthographic projection. Keep fractional segment lengths until the IK/FK
// solver snaps the final joints. The three inputs are offsets, not angles.
function project(def: Limb, local: Depths, origin: number, lengths: Point, fraction: number): Projected {
  const [upper, lower] = lengths;
  const limits = def.depthLimits;
  const angle = (delta: number, length: number, range?: Point) =>
    clamp(Math.asin(clamp(delta / length, [-1, 1])) / rad, range);
  const du = (local[1] - local[0]) * fraction,
    dv = (local[2] - local[1]) * fraction;
  const tilt: Point = [angle(du, upper, limits?.upper), angle(dv, lower, limits?.lower)];
  const rise = upper * Math.sin(tilt[0] * rad),
    reach = lower * Math.sin(tilt[1] * rad);
  const root = origin + local[0];
  const flex = planarRange(def, tilt);
  const spatial: DepthState = {
    z: [root, root + rise, root + rise + reach],
    tilt,
    ...(Math.abs(du - rise) > 1e-6 || Math.abs(dv - reach) > 1e-6 ? { clamped: true } : {}),
    ...(!flex ? { conflict: true } : {}),
  };
  return {
    ...def,
    spatial,
    flex: flex ?? def.flex,
    upper: Math.sqrt(Math.max(0, upper * upper - rise * rise)),
    lower: Math.sqrt(Math.max(0, lower * lower - reach * reach)),
  };
}

// Prioritize an actual contact over the requested depth. Contract the Z
// differences together to retain the gesture. A temporary manual shortening
// is relaxed only if the nominal lengths cannot make contact either.
export function solveDepth(
  def: Limb,
  local: Depths,
  origin: number,
  lengths: Point,
  exact: boolean,
  evaluate: (chain: Projected) => JointPose,
): JointPose {
  const attempt = (fraction: number, lengths: Point) => {
    const chain = project(def, local, origin, lengths, fraction);
    const pose = evaluate(chain);
    pose.projection = { upper: chain.upper, lower: chain.lower };
    return pose;
  };
  const initial = attempt(1, lengths);
  const valid = (pose: JointPose) =>
    !pose.depth!.conflict && (!exact || (!pose.limited && pose.miss <= 1e-6));
  if (valid(initial)) return initial;
  const full: Point = [def.upper, def.lower];
  const candidates =
    exact && (lengths[0] !== full[0] || lengths[1] !== full[1]) ? [lengths, full] : [lengths];
  for (const size of candidates) {
    // Minimum reach can also exclude a target. Check interior intervals
    // before bisection instead of assuming that zero depth always works.
    for (let i = size === lengths ? 15 : 16; i >= 0; i--) {
      let low = i / 16,
        high = Math.min(1, low + 1 / 16);
      let best = attempt(low, size);
      if (!valid(best)) continue;
      for (let j = 0; j < 18 && low < high; j++) {
        const mid = (low + high) / 2,
          pose = attempt(mid, size);
        if (valid(pose)) {
          best = pose;
          low = mid;
        } else high = mid;
      }
      best.projection!.adjusted = true;
      best.depth!.adjusted = true;
      return best;
    }
  }
  // An impossible combination remains visible to analyze/review.
  return initial;
}
