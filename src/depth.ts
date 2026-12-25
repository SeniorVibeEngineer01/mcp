import { core } from "./core.js";
import { depthSample, type Point } from "./bones.js";
import type { Animation, Limb } from "./model.js";

export type Depths = [number, number, number];
export type DepthState = {
  z: Depths;
  tilt: Point;
  clamped?: boolean;
  conflict?: boolean;
  adjusted?: boolean;
};

export function limbDepth(a: Animation, k: string, frame: number, def: Limb): Depths | undefined {
  const values = depthSample(a, frame, a.keys?.depth?.[k]);
  return values ? [values[0], values[1], values[2]] : def.z;
}

export function spatialFlex(tilt: Point, angle: number) {
  return core.spatialFlex(...tilt, angle);
}

export function planarRange(def: Limb, tilt: Point): Point | undefined {
  const flex = def.flex ?? ([0, 180] as Point);
  const limits = def.depthLimits?.flex;
  return limits ? (core.planarRange(...tilt, ...flex, ...limits) ?? undefined) : flex;
}
