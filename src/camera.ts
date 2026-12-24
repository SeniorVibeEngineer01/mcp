import { z } from "zod";
import type { Animation, Project } from "./model.js";
import type { Point } from "./bones.js";
import { index, name } from "./fields.js";
import { Raster } from "./pixels.js";

const offset = z.number().min(-2048).max(2048);
const factor = z.number().min(0).max(4);
export const camera = z.strictObject({
  keys: z
    .array(
      z.strictObject({
        frame: index,
        x: offset,
        y: offset,
        zoom: z.int().min(1).max(8).optional(),
      }),
    )
    .min(1)
    .max(180)
    .describe(
      "Increasing camera keyframes. x,y are the world coordinates at the viewport top left. Positive pan moves artwork left/up. Integer zoom 1..8 persists when omitted.",
    ),
  interpolation: z
    .enum(["linear", "smooth", "step"])
    .optional()
    .describe("Pan and zoom by elapsed time, default linear. Zoom snaps to whole pixel multiples."),
  layers: z
    .record(name, factor)
    .optional()
    .describe("Parallax pan factor per layer, default 1, distant 0.25, stationary 0."),
  actors: z
    .record(z.string().regex(/^(?:[0-9]|1[0-5])$/), factor)
    .optional()
    .describe("Parallax pan factor by zero-based actor index."),
  tile: z
    .record(name, z.enum(["x", "y", "both"]))
    .optional()
    .describe("Repeat full layer along one or both axes for seamless camera travel."),
});
export function validateCamera(p: Project, a: Animation) {
  const view = a.camera;
  if (!view) return;
  let previous = -1;
  for (const key of view.keys) {
    if (key.frame <= previous || key.frame >= a.durations.length)
      throw Error("Camera keys must increase within the clip");
    previous = key.frame;
  }
  for (const key of [...Object.keys(view.layers ?? {}), ...Object.keys(view.tile ?? {})]) {
    if (!p.layers.some((l) => l.name === key)) throw Error("Unknown camera layer " + key);
  }
  for (const key of Object.keys(view.actors ?? {})) {
    if (!a.actors?.[Number(key)]) throw Error("Unknown camera actor " + key);
  }
  // Keep the hierarchy in one coordinate system. Separate characters can
  // still be placed at any depth as actors of a scene.
  const attached = new Set<string>();
  if (a.keys || a.targets) {
    for (const [layer, limb] of Object.entries(p.rig ?? {})) {
      attached.add(layer);
      attached.add(limb.parent);
      if (limb.held) attached.add(limb.held);
    }
    if (a.keys)
      for (const b of Object.values(p.bones ?? {})) for (const layer of b.layers ?? []) attached.add(layer);
  }
  for (const layer of attached)
    if ((view.layers?.[layer] ?? 1) !== 1 || view.tile?.[layer])
      throw Error("Keep rig layers together. Use camera.actors for character parallax: " + layer);
}

export type CameraFrame = { x: number; y: number; zoom: number };
export function cameraFrame(a: Animation, i: number): CameraFrame | undefined {
  const view = a.camera;
  if (!view) return;
  if (!Number.isInteger(i) || i < 0 || i >= a.durations.length) throw Error("Frame outside camera timeline");
  let left = view.keys[0];
  let zoom = left.zoom ?? 1;
  for (let k = 1; k < view.keys.length; k++) {
    const key = view.keys[k];
    if (i < key.frame) {
      if (i <= left.frame || view.interpolation === "step") break;
      let total = 0,
        elapsed = 0;
      for (let j = left.frame; j < key.frame; j++) {
        total += a.durations[j];
        if (j < i) elapsed += a.durations[j];
      }
      const t = elapsed / total;
      const f = view.interpolation === "smooth" ? t * t * (3 - 2 * t) : t;
      return {
        x: left.x + f * (key.x - left.x),
        y: left.y + f * (key.y - left.y),
        zoom: Math.round(zoom + f * ((key.zoom ?? zoom) - zoom)),
      };
    }
    left = key;
    zoom = key.zoom ?? zoom;
  }
  return { x: left.x, y: left.y, zoom };
}

export function viewFor(a: Animation, i: number, layerOrActor?: string | number, frame = cameraFrame(a, i)) {
  if (!frame) return;
  const scale =
    typeof layerOrActor === "number"
      ? a.camera?.actors?.[layerOrActor]
      : layerOrActor === undefined
        ? 1
        : a.camera?.layers?.[layerOrActor];
  if (scale === undefined || scale === 1) return frame;
  return { x: frame.x * scale, y: frame.y * scale, zoom: frame.zoom };
}
export function screenPoint(view: CameraFrame | undefined, [x, y]: Point): Point {
  return view
    ? [x * view.zoom - Math.round(view.x * view.zoom), y * view.zoom - Math.round(view.y * view.zoom)]
    : [x, y];
}
export function worldPoint(view: CameraFrame | undefined, [x, y]: Point): Point {
  if (!view) return [x, y];
  const [dx, dy] = screenPoint(view, [0, 0]);
  return [Math.floor((x - dx) / view.zoom), Math.floor((y - dy) / view.zoom)];
}

// Camera cropping is intentional. Preserve clipping from the original sprite
// and its drawing commands, without turning every zoom into a clipping warning.
type Tiling = "x" | "y" | "both";
export function cameraBlit(
  out: Raster,
  src: Raster,
  view: CameraFrame,
  x = 0,
  y = 0,
  flip = false,
  tile?: Tiling,
  depth?: { src: Float64Array; out: Float64Array },
) {
  const [dx, dy] = screenPoint(view, [x, y]);
  const z = view.zoom;
  const tileX = tile === "x" || tile === "both",
    tileY = tile === "y" || tile === "both";
  const left = tileX ? 0 : Math.max(0, dx),
    right = tileX ? out.w : Math.min(out.w, dx + src.w * z);
  const top = tileY ? 0 : Math.max(0, dy),
    bottom = tileY ? out.h : Math.min(out.h, dy + src.h * z);
  for (let j = top; j < bottom; j++) {
    const row = Math.floor((j - dy) / z);
    const v = (tileY ? ((row % src.h) + src.h) % src.h : row) * src.w;
    for (let i = left; i < right; i++) {
      const col = Math.floor((i - dx) / z);
      const u = tileX ? ((col % src.w) + src.w) % src.w : col;
      const k = v + (flip ? src.w - 1 - u : u);
      if (!src.data[k]) continue;
      out.set(i, j, src.data[k]);
      if (depth) depth.out[j * out.w + i] = depth.src[k];
    }
  }
  out.clipped += src.clipped;
}

// Move the world-space crop before rotation and clipping. A layer translated
// beyond the original canvas can enter the view again during a pan.
export function layerWindow(view: CameraFrame, tile: Tiling | undefined, x: number, y: number) {
  const [u, v] = worldPoint(view, [0, 0]);
  const ox = tile === "both" || tile === "x" ? x : u;
  const oy = tile === "both" || tile === "y" ? y : v;
  const partial = { x: view.x - ox, y: view.y - oy, zoom: view.zoom };
  return {
    ox,
    oy,
    project(raster: Raster, surface?: Float64Array) {
      if (!tile && view.zoom === 1) return raster;
      const out = new Raster(raster.w, raster.h);
      cameraBlit(
        out,
        raster,
        partial,
        0,
        0,
        false,
        tile,
        surface ? { src: surface.slice(), out: surface } : undefined,
      );
      return out;
    },
  };
}

// Motion constraints, grips and self-occlusion are measured before camera cropping.
export function worldProject(p: Project, key: string): Project {
  const clip = p.animations[key];
  if (!clip?.camera) return p;
  return { ...p, animations: { ...p.animations, [key]: { ...clip, camera: undefined } } };
}
