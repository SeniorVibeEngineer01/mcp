import { core } from "./core.js";
import type { Limb } from "./model.js";

type Dot = { x: number; y: number; color: string };
export type FootPose = {
  angle: number;
  pivot: "heel" | "flat" | "ball" | "toe";
  pivotX: number;
  // Ankle displacement from the same footprint with a flat sole.
  shift: number;
  down: number;
  side: number;
};

const tips = new Map<string, Dot[]>();
export function tipPixels(tip: string): Dot[] {
  const cached = tips.get(tip);
  if (cached) return cached;
  const pixels = core.tipPixels(tip);
  if (tips.size >= 128) tips.clear();
  tips.set(tip, pixels);
  return pixels;
}

export function tipRadius(def: Limb) {
  return Math.floor((def.taper?.[2] ?? def.width) / 2);
}

export function soleOffset(def: Limb) {
  return Math.max(tipRadius(def), ...tipPixels(def.tip ?? "X").map((c) => c.y));
}

function poseBoot(def: Limb, angle: number) {
  return core.poseBoot(def.tip ?? "", def.colors, tipRadius(def), def.bend === "right", angle);
}

// The pose resolver, renderer, skeleton preview and analysis request the same
// geometry. Cache by definition, invalidating when editing a rig in memory.
type Boot = ReturnType<typeof poseBoot>;
const boots = new WeakMap<Limb, { style: string; poses: Map<number, Boot> }>();
function boot(def: Limb, angle: number) {
  let state = boots.get(def);
  const style = [tipRadius(def), def.colors, def.bend, def.tip].join(":");
  if (!state || style !== state.style) {
    state = { style, poses: new Map() };
    boots.set(def, state);
  }
  let value = state.poses.get(angle);
  if (!value) {
    value = poseBoot(def, angle);
    if (state.poses.size >= 32) state.poses.clear();
    state.poses.set(angle, value);
  }
  return value;
}
export const rolledFoot = (def: Limb, degrees: number) => boot(def, degrees).foot;
export const footPixels = (def: Limb, pose: FootPose) => boot(def, pose.angle).pixels;

export const rollCycle = core.rollCycle;
