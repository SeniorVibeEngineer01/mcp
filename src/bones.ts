import { core } from "./core.js";
import type { Animation, Keys, Project, Segment } from "./model.js";
import { rotate, type Basis, type Vec } from "./space.js";

export type Point = [number, number];
export type Transform = { origin: Point; angle: number; pivot: Point; z?: number; basis?: Basis };
export type BonePose = Transform & { local: number[]; limited: boolean };
export const rad = Math.PI / 180;
export const clamp = (angle: number, range?: Point) =>
  range ? Math.min(range[1], Math.max(range[0], angle)) : angle;
export const shortest = (delta: number) => ((((delta + 180) % 360) + 360) % 360) - 180;

// Stepped pose planning temporarily suspends channel overrides. Keep the
// original curves intact so a new tween restores the animator's timing.
export function activeCurves(a: Animation) {
  return a.posePlan && a.posePlan.stage !== "tween" ? undefined : a.keys?.curves;
}

// Reuse the same cyclic time domain as XY keys. Depth is continuous and
// none of its channels (including the third) wraps like a rotation.
export function depthSample(a: Animation, frame: number, path?: number[][], angleFrom = Infinity) {
  if (!path?.length) return;
  return core.sample(a.durations, frame, path, a.keys?.interpolation ?? "linear", false, angleFrom);
}

export function boneTurn(a: Animation, frame: number, k: string): Point | undefined {
  const angles = depthSample(a, frame, a.keys?.turn?.[k], 0);
  return angles ? [angles[0], angles[1] ?? 0] : undefined;
}

export function transform3(t: Transform, [x, y, z]: Vec): Vec {
  if (!t.basis) return [...transform(t, [x, y]), (t.z ?? 0) + z];
  const d = rotate(t.basis, [x - t.pivot[0], y - t.pivot[1], z]);
  return [t.origin[0] + d[0], t.origin[1] + d[1], (t.z ?? 0) + d[2]];
}

// Spatial control points are independent of timing, including across the loop seam.
export function sample(
  durations: number[],
  frame: number,
  path: number[][],
  mode: Keys["interpolation"] = "linear",
  fk = false,
  shapes?: Segment[],
) {
  return core.sample(durations, frame, path, mode, fk, undefined, shapes && JSON.stringify(shapes));
}

// Keep subpixel precision throughout the hierarchy. Rasterization rounds only once.
export function transform(t: Transform, [x, y]: Point): Point {
  if (t.basis) {
    const [u, v] = transform3(t, [x, y, 0]);
    return [u, v];
  }
  const c = Math.cos(t.angle * rad),
    s = Math.sin(t.angle * rad);
  const dx = x - t.pivot[0],
    dy = y - t.pivot[1];
  return [t.origin[0] + c * dx - s * dy, t.origin[1] + s * dx + c * dy];
}
export const rounded = ([x, y]: Point): Point => [Math.round(x), Math.round(y)];

// Share one fully evaluated hierarchy between clips that only change the
// limb targets. Include authored channels and timing in the cache key so
// editing a project in memory cannot leave a stale bone transform.
const skeletons = new WeakMap<
  NonNullable<Project["bones"]>,
  { version: string; tracks: Record<string, BonePose[]> }
>();
export function skeletonPose(p: Project, a: Animation, frame: number) {
  const bones = new Map<string, BonePose>(),
    layers = new Map<string, BonePose>();
  if (!a.keys || !p.bones) return { bones, layers };
  if (!Number.isInteger(frame) || frame < 0 || frame >= a.durations.length)
    throw Error("Frame out of bounds");
  const version = JSON.stringify({
    bones: p.bones,
    durations: a.durations,
    mode: a.keys.interpolation ?? "linear",
    tracks: a.keys.bones ?? {},
    depth: a.keys.boneZ ?? {},
    turn: a.keys.turn ?? {},
    curves: activeCurves(a)?.bones ?? {},
  });
  let memo = skeletons.get(p.bones);
  if (!memo || memo.version !== version) {
    memo = { version, tracks: JSON.parse(core.skeleton(version)) };
    skeletons.set(p.bones, memo);
  }
  for (const [key, def] of Object.entries(p.bones)) {
    const pose = memo.tracks[key][frame];
    bones.set(key, pose);
    for (const layer of def.layers ?? []) layers.set(layer, pose);
  }
  return { bones, layers };
}
