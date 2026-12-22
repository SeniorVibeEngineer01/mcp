import type { joints, JointPose } from "./limbs.js";
import type { Project } from "./model.js";
import type { Raster } from "./pixels.js";
import { projectLabels } from "./detail-track.js";

type State = ReturnType<typeof joints>;

// Fixed across frames and actors so moving the hand doesn't recolor the torso.
// Neutral white, cooler with negative Z, warmer with positive Z.
export function depthColor(z: number) {
  const t = Math.tanh(z / 6),
    amount = Math.abs(t);
  const red = 255 - Math.round(211 * Math.max(0, -t));
  const green = 255 - Math.round((t > 0 ? 141 : 103) * amount);
  const blue = 255 - Math.round(205 * Math.max(0, t));
  return (0xff000000 | (blue << 16) | (green << 8) | red) >>> 0;
}

// A depth buffer spans the character, not the backdrop or overlays. Ordinary
// layers between the two outermost participating layers lie at Z=0.
export function depthBuffer(p: Project, state: State, diagnostic = false) {
  const members = new Set<string>();
  for (const [k, limb] of state.limbs)
    if (limb?.depth) {
      const def = p.rig![k];
      members.add(k);
      members.add(def.parent);
      if (def.held) members.add(def.held);
    }
  for (const l of p.layers)
    if (l.z !== undefined || state.layers.get(l.name)?.z !== undefined) members.add(l.name);
  if (!members.size) return;
  // Bound torso, head, clothes and the other driven limbs all belong to
  // the same drawing stack even if they have no depth keys of their own.
  for (const k of state.layers.keys()) members.add(k);
  for (const [k, limb] of state.limbs)
    if (limb) {
      members.add(k);
      const def = p.rig![k];
      members.add(def.parent);
      if (def.held) members.add(def.held);
    }
  const active = p.layers.flatMap((l, i) => (members.has(l.name) ? [i] : []));
  const first = active[0],
    last = active[active.length - 1];
  const buffer = new Float64Array(p.width * p.height).fill(-Infinity);
  return {
    contains: (index: number) => index >= first && index <= last,
    blit(img: Raster, layer: Raster, base: number, values?: Float64Array, labels?: Raster) {
      for (let i = 0; i < layer.data.length; i++) {
        const color = layer.data[i];
        if (!color) continue;
        const source = labels ? labels.data[i] - 1 : i;
        const z = base + (values?.[source] ?? 0);
        // Equal depths (including small trig errors) keep authored order.
        if (z < buffer[i] - 1e-8) continue;
        buffer[i] = z;
        img.set(i % p.width, Math.floor(i / p.width), diagnostic ? depthColor(z) : color);
      }
      img.clipped += layer.clipped;
    },
  };
}

// A source label follows any cel deformation or rotation through the exact
// same raster pipeline as the ink. Most limb layers need no remapping.
export function depthLabels(layer: Raster, project: (v: Raster) => Raster, transformed: boolean) {
  return transformed ? projectLabels(layer, project) : undefined;
}

export function depthPixels(p: Project, limb?: JointPose | null) {
  // Newly painted corrective pixels outside the contour start on the joint.
  return limb?.depth ? new Float64Array(p.width * p.height).fill(limb.depth.z[1]) : undefined;
}
