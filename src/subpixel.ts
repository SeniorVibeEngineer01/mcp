import { z } from "zod";
import type { Animation, Project } from "./model.js";
import { rgba, type Palette, type Raster } from "./pixels.js";

const pixel = z.int().min(0).max(511);
export const subpixel = z
  .array(
    z.strictObject({
      layer: z.string().min(1).max(48),
      pixels: z
        .array(
          z
            .array(pixel)
            .length(2)
            .pipe(z.tuple([pixel, pixel])),
        )
        .min(1)
        .max(256)
        .describe("Source [x,y] pairs on this layer. Only opaque pixels are shaded, before rotation."),
      ramp: z
        .string()
        .regex(/^[A-Za-z0-9]{2,62}$/)
        .describe("Palette letters from dark to light."),
      keys: z
        .array(
          z
            .array(z.int().min(-1).max(179))
            .length(2)
            .pipe(z.tuple([z.int().min(0).max(179), z.int().min(-1).max(61)])),
        )
        .min(1)
        .max(180)
        .describe("[frame, zero-based ramp index]. In step mode -1 leaves the original paint."),
      mode: z
        .enum(["linear", "step"])
        .optional()
        .describe("Default linear interpolates by elapsed time, including the loop."),
    }),
  )
  .max(128)
  .describe("Optional animated palette shifts (e.g. breathing). Replaces the list. [] clears it.");

type Shade = z.infer<typeof subpixel>[number];

function shadeIndex(s: Shade, durations: number[], frame: number) {
  const next = s.keys.findIndex((k) => k[0] > frame);
  const a = s.keys.at(next < 0 ? -1 : next - 1)!;
  const b = s.keys[Math.max(0, next)];
  if (a[0] >= durations.length || b[0] >= durations.length || frame < 0 || frame >= durations.length)
    throw Error("Subpixel key outside timeline");
  if (s.mode === "step" || a === b || a[0] === frame) return a[1];
  const elapsed = (end: number) => {
    let ms = 0;
    for (let i = a[0]; i !== end; i = (i + 1) % durations.length) ms += durations[i];
    return ms;
  };
  return Math.round(a[1] + (elapsed(frame) / elapsed(b[0])) * (b[1] - a[1]));
}

export function validateSubpixel(p: Project, a: Animation) {
  if (!a.subpixel?.length) return;
  const used = new Map<string, bigint>();
  for (const s of a.subpixel) {
    if (!p.layers.some((l) => l.name === s.layer)) throw Error("Unknown subpixel layer " + s.layer);
    for (const c of s.ramp) if (!p.palette[c]) throw Error("Unknown subpixel color " + c);
    let last = -1;
    for (const [i, level] of s.keys) {
      if (i <= last || i >= a.durations.length) throw Error("Subpixel keys must increase within the clip");
      if (level >= s.ramp.length || (level < 0 && s.mode !== "step"))
        throw Error("Subpixel key outside ramp " + s.ramp);
      last = i;
    }
    // Disjoint time spans can share a pixel, e.g. two clips with different ramps.
    let active = 0n;
    for (let i = 0; i < a.durations.length; i++)
      if (shadeIndex(s, a.durations, i) >= 0) active |= 1n << BigInt(i);
    for (const [x, y] of s.pixels) {
      if (x < 0 || y < 0 || x >= p.width || y >= p.height)
        throw Error("Subpixel point outside layer " + s.layer);
      const key = s.layer + "/" + x + "/" + y,
        occupied = used.get(key) ?? 0n;
      if (active & occupied) throw Error("Overlapping subpixel controls at " + key);
      used.set(key, active | occupied);
    }
  }
}

export function applySubpixel(layer: Raster, palette: Palette, a: Animation, frame: number, name: string) {
  for (const s of a.subpixel ?? []) {
    if (s.layer !== name) continue;
    const level = shadeIndex(s, a.durations, frame);
    if (level < 0) continue;
    const color = rgba(palette[s.ramp[level]]);
    for (const [x, y] of s.pixels) if (layer.get(x, y)) layer.set(x, y, color);
  }
}

type Source = { a: Animation; i: number };

// Preserve the original timing when cutting or joining clips. Matching ramps
// interpolate over the bridge. Different paint switches at the nearest pose.
export function joinSubpixel(timeline: { left: Source; right: Source; t: number }[]) {
  const sources = new Set(timeline.flatMap((m) => [m.left.a, m.right.a]));
  const groups = new Map<string, Map<Animation, Shade[]>>();
  for (const source of sources)
    for (const s of source.subpixel ?? []) {
      const key = JSON.stringify([s.layer, s.pixels, s.ramp]);
      let group = groups.get(key);
      if (!group) {
        group = new Map();
        groups.set(key, group);
      }
      const tracks = group.get(source) ?? [];
      tracks.push(s);
      group.set(source, tracks);
    }
  if (!groups.size) return;
  const result: Shade[] = [];
  for (const group of groups.values()) {
    const sample = ({ a, i }: Source) => {
      for (const track of group.get(a) ?? []) {
        const index = shadeIndex(track, a.durations, i);
        if (index !== -1) return index;
      }
      return -1;
    };
    const keys: Shade["keys"] = [];
    for (const [frame, m] of timeline.entries()) {
      const l = sample(m.left),
        r = sample(m.right);
      const value = l >= 0 && r >= 0 ? Math.round(l + (r - l) * m.t) : m.t < 0.5 ? l : r;
      if (value !== keys.at(-1)?.[1]) keys.push([frame, value]);
    }
    if (keys.some((k) => k[1] >= 0)) {
      const { layer, pixels, ramp } = group.values().next().value![0];
      result.push({ layer, pixels: structuredClone(pixels), ramp, keys, mode: "step" });
    }
  }
  return result.length ? result : undefined;
}
