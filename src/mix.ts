import { z } from "zod";
import { clip, heldValue, mixFields, type Project, type Animation } from "./model.js";
import { joints } from "./limbs.js";
import { sample, shortest, rad } from "./bones.js";

export const mixOptions = { ...mixFields, replace: z.boolean().optional(), linked: z.boolean().optional() };
const schema = z.strictObject(mixOptions);
const sum = (values: number[]) => values.reduce((s, n) => s + n, 0);
function between(x: number[], y: number[], weight: number, angle = false) {
  return [0, 1, 2].map((j) => {
    const a = x[j] ?? 0,
      b = y[j] ?? 0;
    return Math.round(a + weight * (j === 2 || (angle && j === 0) ? shortest(b - a) : b - a));
  });
}
function origin(a: Animation, name: string, k: string, i: number) {
  return a.sourceByLayer?.[k]?.[i] ?? a.layerSources?.[i] ?? name;
}

// Bake only explicitly selected channels. Keep all other curves, locks and the
// clock of the base clip. A moving shoulder needs its own local hand offsets.
export function mixClips(p: Project, key: string, options: z.infer<typeof schema>) {
  const o = schema.parse(options);
  const base = clip(p, o.base),
    overlay = clip(p, o.overlay);
  if (["base", o.base, o.overlay].includes(key) || (p.animations[key] && !o.replace))
    throw Error("Choose a separate output clip name");
  if (base.actors?.length || overlay.actors?.length)
    throw Error("Mix sprite clips before composing the scene");
  const bones = new Set(o.bones),
    limbs = new Set(o.limbs);
  if (!bones.size && !limbs.size) throw Error("Select at least one bone or limb");
  const n = base.durations.length,
    start = o.start ?? 0,
    end = o.end ?? n - 1,
    fade = o.fade ?? 0;
  if (end >= n || start > end || 2 * fade > end - start) throw Error("Invalid mix range or fade");
  const total = sum(base.durations.slice(start, end + 1)),
    period = sum(overlay.durations);
  let t = 0,
    j = 0,
    cursor = 0;
  const plan = base.durations.map((ms, i) => {
    const active = i >= start && i <= end;
    if (active) {
      while (j + 1 < overlay.durations.length && (cursor + overlay.durations[j]) * total <= t * period)
        cursor += overlay.durations[j++];
      t += ms;
    }
    return { i, j, w: active ? Math.min(1, (i - start + 1) / (fade + 1), (end - i + 1) / (fade + 1)) : 0 };
  });
  const out = structuredClone(base);
  const overrideLayers = new Set<string>();
  const draft = { ...p, animations: { ...p.animations, [key]: out } };
  out.layerSources ??= Array(n).fill(o.base);
  if (bones.size && (!base.keys || !overlay.keys)) throw Error("Bone masks need keyed clips");
  for (const k of bones) {
    if (!p.bones?.[k]) throw Error("Unknown bone " + k);
    for (const name of p.bones[k].layers ?? []) overrideLayers.add(name);
    const local = (a: Animation, i: number) => {
      const path = a.keys?.bones?.[k];
      return path ? sample(a.durations, i, path, a.keys?.interpolation) : [0, 0, 0];
    };
    (out.keys!.bones ??= {})[k] = plan.map(({ i, j, w }) => [
      i,
      ...between(local(base, i), local(overlay, j), w),
    ]);
  }
  for (const k of limbs) {
    const def = p.rig?.[k];
    if (!def) throw Error("Unknown limb " + k);
    if (base.keys?.locks?.[k]?.length) throw Error("Cannot replace locked base limb " + k);
    overrideLayers.add(k);
    if (def.held) overrideLayers.add(def.held);
    const fk = !!(base.keys?.fk?.[k] && overlay.keys?.fk?.[k] && !overlay.keys?.locks?.[k]?.length);
    const vals = plan.map(({ i, j, w }) => {
      if (fk)
        return between(
          sample(base.durations, i, base.keys!.fk![k], base.keys?.interpolation, true),
          sample(overlay.durations, j, overlay.keys!.fk![k], overlay.keys?.interpolation, true),
          w,
          true,
        );
      const a = joints(p, o.base, i).limbs.get(k),
        b = joints(p, o.overlay, j).limbs.get(k),
        anchor = joints(draft, key, i).limbs.get(k);
      if (!a || !anchor || (w && !b)) throw Error("Need active visible limb in both clips: " + k);
      const x = [...a.end, a.angle];
      if (!b || !w) return x;
      const angle = ((anchor.parentAngle ?? 0) - (b.parentAngle ?? 0)) * rad;
      const u = b.end[0] - b.root[0],
        v = b.end[1] - b.root[1];
      return between(
        x,
        [
          anchor.root[0] + u * Math.cos(angle) - v * Math.sin(angle),
          anchor.root[1] + u * Math.sin(angle) + v * Math.cos(angle),
          b.angle,
        ],
        w,
      );
    });
    if (out.targets) delete out.targets[k];
    if (out.keys) {
      if (out.keys.ik) delete out.keys.ik[k];
      if (out.keys.fk) delete out.keys.fk[k];
      (out.keys[fk ? "fk" : "ik"] ??= {})[k] = vals.map((v, i) => [i, ...v]);
    } else (out.targets ??= {})[k] = vals;
    if (base.looks?.[k] || overlay.looks?.[k]) {
      const path: Record<string, string> = {};
      for (const { i, j, w } of plan) {
        const look =
          (w >= 0.5 ? heldValue(overlay.looks?.[k], j) : heldValue(base.looks?.[k], i)) ?? "default";
        if (look !== (heldValue(path, i - 1) ?? "default")) path[i] = look;
      }
      (out.looks ??= {})[k] = path;
    }
  }
  for (const k of overrideLayers) {
    if (p.layers.find((l) => l.name === k)?.onlyIn?.length)
      (out.sourceByLayer ??= {})[k] = plan.map(({ i, j, w }) =>
        w >= 0.5 ? origin(overlay, o.overlay, k, j) : origin(base, o.base, k, i),
      );
    for (const { i, j, w } of plan)
      if (w >= 0.5) {
        const patch = overlay.layerCels?.[k]?.[j];
        if (patch) ((out.layerCels ??= {})[k] ??= {})[i] = [...patch];
        else if (out.layerCels?.[k]) delete out.layerCels[k][i];
      }
  }
  // Reject accidental root/hip edits when the user chose an upper-body mask.
  for (const { i } of plan) {
    const before = joints(p, o.base, i),
      after = joints(draft, key, i);
    for (const [k, v] of before.limbs)
      if (v && !limbs.has(k) && p.rig![k].kind === "leg") {
        const actual = after.limbs.get(k);
        if (!actual || JSON.stringify(actual) !== JSON.stringify(v))
          throw Error(
            "Mask also moves leg " + k + ". Choose a child bone above the hips or select arms only.",
          );
      }
  }
  out.cuts = [...new Set([...(out.cuts ?? []), start, end])];
  p.animations[key] = out;
  if (o.linked !== false)
    (p.links ??= {})[key] = { length: n, recipe: { type: "mix", ...z.object(mixFields).parse(o) } };
  else if (p.links) delete p.links[key];
}
