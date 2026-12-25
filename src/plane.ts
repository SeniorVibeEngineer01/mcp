import { core } from "./core.js";
import type { BonePose } from "./bones.js";
import { Raster } from "./pixels.js";

// A flat piece of art bound to a turning bone. Inverse mapping fills
// diagonal interiors. The forward pass also preserves thin contours at
// edge-on angles, keeping the nearest texel when several collapse.
export function projectPlane(source: Raster, bone: BonePose, depth?: Float64Array) {
  const [x, y] = bone.basis!;
  const out = new Raster(source.w, source.h);
  out.clipped =
    source.clipped +
    core.projectPlane(out, source, depth ?? new Float64Array(source.data.length), [
      ...bone.pivot,
      ...bone.origin,
      ...x,
      ...y,
    ]);
  return out;
}
