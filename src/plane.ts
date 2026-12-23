import type { BonePose } from "./bones.js";
import { Raster } from "./pixels.js";

// A flat piece of art bound to a turning bone. Inverse mapping fills
// diagonal interiors. The forward pass also preserves thin contours at
// edge-on angles, keeping the nearest texel when several collapse.
export function projectPlane(source: Raster, bone: BonePose, depth?: Float64Array) {
  const [x, y] = bone.basis!;
  const [px, py] = bone.pivot,
    [ox, oy] = bone.origin;
  const det = x[0] * y[1] - x[1] * y[0];
  const out = new Raster(source.w, source.h);
  out.clipped = source.clipped;
  const z = depth ?? new Float64Array(source.data.length);
  z.fill(-Infinity);
  function put(u: number, v: number, i: number, j: number) {
    const color = source.get(u, v);
    if (!color) return;
    if (i < 0 || j < 0 || i >= source.w || j >= source.h) {
      out.clipped++;
      return;
    }
    const at = j * source.w + i;
    const d = (u - px) * x[2] + (v - py) * y[2];
    if (d < z[at]) return;
    z[at] = d;
    out.data[at] = color;
  }
  let minX = source.w,
    minY = source.h,
    maxX = -1,
    maxY = -1;
  for (let k = 0; k < source.data.length; k++) {
    if (!source.data[k]) continue;
    const u = k % source.w,
      v = Math.floor(k / source.w);
    const i = Math.round(ox + (u - px) * x[0] + (v - py) * y[0]);
    const j = Math.round(oy + (u - px) * x[1] + (v - py) * y[1]);
    minX = Math.min(minX, i);
    maxX = Math.max(maxX, i);
    minY = Math.min(minY, j);
    maxY = Math.max(maxY, j);
    put(u, v, i, j);
  }
  if (Math.abs(det) > 1e-8) {
    for (let j = Math.max(0, minY); j <= Math.min(maxY, out.h - 1); j++)
      for (let i = Math.max(0, minX); i <= Math.min(maxX, out.w - 1); i++) {
        if (out.get(i, j)) continue;
        const u = px + ((i - ox) * y[1] - (j - oy) * y[0]) / det;
        const v = py + ((j - oy) * x[0] - (i - ox) * x[1]) / det;
        put(Math.round(u), Math.round(v), i, j);
      }
  }
  return out;
}
