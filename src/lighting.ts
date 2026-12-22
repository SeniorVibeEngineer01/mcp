import { z } from "zod";
import { index, name, point } from "./fields.js";
import { rgba, type Raster } from "./pixels.js";
import type { Animation, Effect, Project } from "./model.js";
import type { Point } from "./bones.js";

const ramp = z.string().regex(/^[A-Za-z0-9]{2,62}$/);
const unit = z.number().min(0).max(1);
export const materials = z.record(
  name,
  z.strictObject({
    ramp: ramp.describe(
      "Existing palette letters in shadow-to-highlight order. Only pixels with these colors respond.",
    ),
    lit: ramp.optional().describe("Optional equally long warm or cool palette for illuminated steps."),
    layers: z
      .array(name)
      .min(1)
      .max(64)
      .optional()
      .describe("Optional layer mask. Defaults to all sprite layers."),
    response: z
      .number()
      .min(0)
      .max(3)
      .optional()
      .describe("Multiply light strength, e.g. 0.6 cloth, 1.4 metal."),
    rim: unit
      .optional()
      .describe("Fraction limited to edges facing the light. 0 matte, 1 highlights only the rim."),
  }),
);
const light = z.strictObject({
  at: point.optional().describe("Light position in canvas pixels. With effect, a local offset."),
  effect: name
    .optional()
    .describe("Follow an effect's origin and visible interval, e.g. a torch on a moving hand."),
  radius: z.int().min(1).max(2048),
  steps: z.number().min(-62).max(62).describe("Peak ramp shift in palette steps, negative casts shade."),
  start: index.optional(),
  end: index.optional(),
  flicker: unit.optional().describe("Loop-safe modulation depth. 0 steady, 1 can go dark."),
  cycles: z.int().min(1).max(64).optional(),
  only: z
    .array(name)
    .min(1)
    .max(64)
    .optional()
    .describe("Optional material names, including those on scene actors."),
});
export const lights = z.array(light).max(16);
export const lightingOptions = z.strictObject({
  materials: materials
    .optional()
    .describe(
      "Upsert named materials across this project, e.g. {coat:{ramp:'ABC',lit:'DEF',layers:['jacket']}}.",
    ),
  remove: z.array(name).min(1).max(64).optional(),
  animation: name.optional().describe("Clip receiving the lights. Defaults to base."),
  lights: lights.optional().describe("Replace all lights in that clip. [] turns them off."),
});
type Material = z.infer<typeof materials>[string];
export type Emitter = { x: number; y: number; radius: number; amount: number; only?: string[] };

export function setLighting(p: Project, input: z.infer<typeof lightingOptions>) {
  const key = input.animation ?? "base",
    a = p.animations[key];
  if (!a) throw Error("Unknown clip " + key);
  if (!input.lights && !input.remove && !Object.keys(input.materials ?? {}).length)
    throw Error("Provide materials, lights or remove");
  const map = { ...p.materials, ...input.materials };
  for (const name of input.remove ?? []) {
    if (!map[name]) throw Error("Unknown material " + name);
    delete map[name];
  }
  if (Object.keys(map).length) p.materials = map;
  else delete p.materials;
  if (input.lights?.length) a.lights = input.lights;
  else if (input.lights) delete a.lights;
  return { materials: Object.keys(map), animation: key, lights: a.lights ?? [] };
}

export function validateMaterials(p: Project, names: Set<string>) {
  if (Object.keys(p.materials ?? {}).length > 64) throw Error("At most 64 materials");
  const masks = new Set<string>();
  for (const [id, m] of Object.entries(p.materials ?? {})) {
    if (m.lit && m.lit.length !== m.ramp.length) throw Error("Lit ramp must have same length as " + id);
    for (const c of m.ramp + (m.lit ?? ""))
      if (!p.palette[c]) throw Error("Unknown material color " + c + " on " + id);
    for (const layer of m.layers ?? names) {
      if (!names.has(layer)) throw Error("Unknown material layer " + layer);
      for (const token of m.ramp) {
        const code = layer + " " + rgba(p.palette[token]);
        if (masks.has(code)) throw Error("Overlapping material ramps for " + token + " on " + layer);
        masks.add(code);
      }
    }
  }
}
export function validateLights(a: Animation) {
  for (const l of a.lights ?? []) {
    if (l.effect && !a.effects?.some((e) => e.id === l.effect))
      throw Error("Missing light effect " + l.effect);
    if (!l.effect && !l.at) throw Error("Light needs at or effect");
    const start = l.start ?? 0,
      end = l.end ?? a.durations.length - 1;
    if (start > end || end >= a.durations.length) throw Error("Light outside clip");
  }
}

export function emitters(a: Animation, i: number, locate: (effect: Effect) => Point | undefined) {
  const visible: Emitter[] = [];
  for (const l of a.lights ?? []) {
    const fx = l.effect ? a.effects?.find((e) => e.id === l.effect) : undefined;
    const start = Math.max(l.start ?? 0, fx?.start ?? 0),
      end = Math.min(l.end ?? a.durations.length - 1, fx?.end ?? Infinity);
    if (i < start || i > end) continue;
    const pos = fx ? locate(fx) : [0, 0];
    if (!pos) continue;
    const [dx, dy] = l.at ?? [0, 0];
    let amount = l.steps;
    if (l.flicker) {
      const time = (to: number) => a.durations.slice(start, to).reduce((s, n) => s + n, 0);
      const phase = ((2 * Math.PI * time(i)) / time(end + 1)) * (l.cycles ?? 1);
      amount *= 1 - l.flicker * (0.5 - 0.35 * Math.cos(phase) - 0.15 * Math.sin(3 * phase));
    }
    visible.push({ x: pos[0] + dx, y: pos[1] + dy, radius: l.radius, amount, only: l.only });
  }
  return visible;
}

// Shift the original index once, after accumulating all lights. Preserve alpha,
// ink outside a material mask and exact authored colors, even at grazing angles.
export function illuminate(image: Raster, p: Project, layer: string, sources: Emitter[]) {
  const masks = new Map<
    number,
    { material: Material; base: number[]; lit: number[]; index: number; lights: Emitter[] }
  >();
  const colors = (s: string) => Array.from(s, (c) => rgba(p.palette[c]));
  for (const [id, material] of Object.entries(p.materials ?? {})) {
    if (material.layers && !material.layers.includes(layer)) continue;
    const lights = sources.filter((l) => !l.only || l.only.includes(id));
    if (!lights.length) continue;
    const base = colors(material.ramp),
      lit = material.lit ? colors(material.lit) : base;
    base.forEach((value, index) => masks.set(value, { material, base, lit, index, lights }));
  }
  if (!masks.size) return image;
  for (let i = 0; i < image.data.length; i++) {
    const entry = masks.get(image.data[i]);
    if (!entry) continue;
    const { index, base, lit, material, lights } = entry;
    const x = i % image.w,
      y = Math.floor(i / image.w),
      rim = material.rim ?? 0;
    let shift = 0;
    for (const l of lights) {
      const dx = l.x - x,
        dy = l.y - y,
        distance = Math.hypot(dx, dy);
      if (distance >= l.radius) continue;
      let contribution = l.amount * (1 - distance / l.radius);
      if (rim) {
        const edgeX = image.get(x + Math.sign(dx), y) ? 0 : Math.abs(dx);
        const edgeY = image.get(x, y + Math.sign(dy)) ? 0 : Math.abs(dy);
        contribution *= 1 - rim + rim * (distance ? Math.hypot(edgeX, edgeY) / distance : 0);
      }
      shift += contribution;
    }
    const change = Math.sign(shift) * Math.round(Math.abs(shift) * (material.response ?? 1));
    if (change)
      image.data[i] = (change > 0 ? lit : base)[Math.max(0, Math.min(base.length - 1, index + change))];
  }
  return image;
}
