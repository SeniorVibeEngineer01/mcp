import { core } from "./core.js";
import type { Animation, Keys, Project, Segment } from "./model.js";
import { axes, rotate, type Basis, type Vec } from "./space.js";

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

export function skeletonPose(p: Project, a: Animation, frame: number) {
  const bones = new Map<string, BonePose>(),
    layers = new Map<string, BonePose>();
  if (!a.keys || !p.bones) return { bones, layers };
  const memo = new Map<string, BonePose>(),
    visiting = new Set<string>();
  const n = a.durations.length;
  function resolve(k: string, i: number): BonePose {
    const id = k + "/" + i;
    const cached = memo.get(id);
    if (cached) return cached;
    const def = p.bones![k];
    if (!def || visiting.has(k)) throw Error("Invalid bone hierarchy at " + k);
    visiting.add(k);
    const path = a.keys?.bones?.[k];
    const local = path
      ? sample(a.durations, i, path, a.keys?.interpolation, false, activeCurves(a)?.bones?.[k])
      : [0, 0, 0];
    const pivot = def.pivot;
    const deltaZ = depthSample(a, i, a.keys?.boneZ?.[k])?.[0];
    const turn = boneTurn(a, i, k);
    let parentPose: BonePose | undefined;
    let z = def.z !== undefined || deltaZ !== undefined ? (def.z ?? 0) + (deltaZ ?? 0) : undefined;
    let origin: Point = [pivot[0] + local[0], pivot[1] + local[1]],
      inherited = 0,
      sway = 0;
    if (def.parent) {
      const parent = resolve(def.parent, i);
      parentPose = parent;
      if (parent.basis) {
        const [x, y, d] = transform3(parent, [...origin, z ?? 0]);
        origin = [x, y];
        z = d;
      } else {
        if (parent.z !== undefined) z = parent.z + (z ?? 0);
        origin = transform(parent, origin);
      }
      inherited = parent.angle;
      if (def.lag || def.drag) {
        const prior = resolve(def.parent, (i + n - ((def.lag ?? 1) % n)) % n);
        const old = transform(prior, [pivot[0] + local[0], pivot[1] + local[1]]);
        // The attachment never lags. Only the free end swings behind its parent.
        sway = shortest(prior.angle - parent.angle) + (origin[0] - old[0]) * (def.drag ?? 0);
      }
    }
    const asked = local[2] + sway,
      angle = clamp(asked, def.limit);
    const basis =
      turn || parentPose?.basis
        ? axes(
            angle,
            turn?.[0] ?? 0,
            turn?.[1] ?? 0,
            parentPose?.basis ?? (parentPose ? axes(parentPose.angle, 0, 0) : undefined),
          )
        : undefined;
    const pose: BonePose = {
      origin,
      pivot,
      angle: inherited + angle,
      local,
      limited: asked !== angle,
      ...(basis ? { basis, z: z ?? 0 } : z === undefined ? {} : { z }),
    };
    visiting.delete(k);
    memo.set(id, pose);
    return pose;
  }
  for (const [k, b] of Object.entries(p.bones)) {
    const pose = resolve(k, frame);
    bones.set(k, pose);
    for (const layer of b.layers ?? []) layers.set(layer, pose);
  }
  return { bones, layers };
}
