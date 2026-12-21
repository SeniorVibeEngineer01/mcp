import type { Animation, Keys, Project } from "./model.js";

export type Point = [number, number];
export type Transform = { origin: Point; angle: number; pivot: Point };
export type BonePose = Transform & { local: number[]; limited: boolean };
export const rad = Math.PI / 180;
export const clamp = (angle: number, range?: Point) =>
  range ? Math.min(range[1], Math.max(range[0], angle)) : angle;
export const shortest = (delta: number) => ((((delta + 180) % 360) + 360) % 360) - 180;

// The distance along an arc depends on elapsed milliseconds, including across the loop seam.
export function sample(
  durations: number[],
  frame: number,
  path: number[][],
  mode: Keys["interpolation"] = "linear",
  fk = false,
) {
  const n = durations.length;
  const next = path.findIndex((k) => k[0] > frame);
  const a = path.at(next < 0 ? -1 : next - 1)!,
    b = path[Math.max(0, next)];
  const elapsed = (start: number, end: number) => {
    let ms = 0;
    for (let i = start; i !== end; i = (i + 1) % n) ms += durations[i];
    return ms;
  };
  if (!Number.isInteger(frame) || frame < 0 || frame >= n || a[0] < 0 || b[0] < 0 || b[0] >= n || a[0] >= n)
    throw Error("Keyframe out of bounds");
  const t = a === b || mode === "step" ? 0 : elapsed(a[0], frame) / elapsed(a[0], b[0]);
  const u = mode === "smooth" ? t * t * (3 - 2 * t) : t;
  return [1, 2, 3].map((i) => {
    const from = a[i] ?? 0,
      delta = (b[i] ?? 0) - from;
    const value = from + u * (i === 3 || (fk && i === 1) ? shortest(delta) : delta);
    return fk || i === 3 ? value : Math.round(value);
  });
}

// Keep subpixel precision throughout the hierarchy. Rasterization rounds only once.
export function transform(t: Transform, [x, y]: Point): Point {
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
    const local = path ? sample(a.durations, i, path, a.keys?.interpolation) : [0, 0, 0];
    const pivot = def.pivot;
    let origin: Point = [pivot[0] + local[0], pivot[1] + local[1]],
      inherited = 0,
      sway = 0;
    if (def.parent) {
      const parent = resolve(def.parent, i);
      origin = transform(parent, origin);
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
    const pose = { origin, pivot, angle: inherited + angle, local, limited: asked !== angle };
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
