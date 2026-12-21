import { z } from "zod";
import { paint, Raster } from "./pixels.js";

export const name = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/)
  .refine((s) => !(s in Object.prototype) && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s), "Reserved name");
export const id = name.refine((s) => s === s.toLowerCase(), "Use lowercase project IDs");
export const coord = z.int().min(-2048).max(2048);
export const size = z.int().min(1).max(512);
// Publish numeric array items as well as a length. Some clients drop prefixItems for tuples.
export const point = z
  .array(coord)
  .length(2)
  .pipe(z.tuple([coord, coord]));
export const palette = z.record(z.string().regex(/^[a-zA-Z0-9]$/), z.string().regex(/^#?[0-9a-fA-F]{6}$/));
export const commands = z.array(z.string().min(1).max(8192)).max(2048);
export const layer = z.strictObject({
  name,
  pivot: point.optional(),
  ops: commands,
  visible: z.boolean().optional(),
  onlyIn: z.array(name).max(32).optional(),
});
export const count = z.int().min(1).max(180);
export const index = z.int().min(0).max(179);
export const duration = z.int().min(20).max(5000).multipleOf(10);
const pose = z.union([z.array(coord).min(2).max(3), z.literal(false)]);
export const tracks = z.record(name, z.array(pose).min(1).max(180));
export const limb = z.strictObject({
  parent: name,
  kind: z.enum(["arm", "leg"]),
  root: point,
  upper: size,
  lower: size,
  bend: z.enum(["left", "right"]),
  width: z.int().min(2).max(20),
  colors: z.string().regex(/^[A-Za-z0-9]{4}$/),
  tip: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^[A-Za-z0-9.]+(\/[A-Za-z0-9.]+)*$/)
    .optional(),
  held: name.optional(),
});
export const rig = z.record(name, limb);
export const targets = z.record(name, z.array(z.array(coord).min(2).max(3)).min(1).max(180));
export const ground = z.strictObject({ y: z.int().min(0).max(511), advanceX: coord.optional() });
export const cels = z.record(z.string().regex(/^(0|[1-9]\d?)$|^1[0-7]\d$/), commands);
export const layerCels = z.record(name, cels);
export const actor = z.strictObject({
  project: id,
  animation: name,
  x: coord,
  y: coord,
  flip: z.boolean().optional(),
  offsetMs: z.int().min(0).max(1_000_000).optional(),
  path: z
    .array(
      z
        .array(coord)
        .length(3)
        .pipe(z.tuple([index, coord, coord])),
    )
    .max(180)
    .optional(),
});
const animation = z.strictObject({
  durations: z.array(duration).min(1).max(180),
  tracks,
  cels,
  layerCels: layerCels.optional(),
  actors: z.array(actor).max(16).optional(),
  targets: targets.optional(),
  ground: ground.optional(),
});
export const projectSchema = z.strictObject({
  version: z.literal(1),
  id,
  width: size,
  height: size,
  palette,
  layers: z.array(layer).max(64),
  rig: rig.optional(),
  animations: z.record(name, animation),
});
export type Project = z.infer<typeof projectSchema>;
export type Animation = z.infer<typeof animation>;
export type Actor = z.infer<typeof actor>;
export type Layer = z.infer<typeof layer>;
export type Limb = z.infer<typeof limb>;

export function newProject(
  input: Pick<Project, "id" | "width" | "height" | "palette"> & { layers?: Layer[] },
): Project {
  return projectSchema.parse({
    ...input,
    version: 1,
    layers: input.layers ?? [],
    animations: {
      base: { durations: [100], tracks: {}, cels: {} },
    },
  });
}

export function clip(p: Project, key: string) {
  const a = p.animations[key];
  if (!a || !Object.hasOwn(p.animations, key)) throw Error("Unknown animation " + key + " in " + p.id);
  return a;
}

export function included(layer: Layer, key: string) {
  return !layer.onlyIn?.length || layer.onlyIn.includes(key);
}

export function setLayers(p: Project, layers: Layer[], replace = false) {
  for (const patch of layers) {
    const current = p.layers.find((l) => l.name === patch.name);
    if (!current) p.layers.push(structuredClone(patch));
    else {
      const ops = replace ? patch.ops : current.ops.concat(patch.ops);
      Object.assign(current, patch, { ops });
    }
  }
}

export function animate(p: Project, key: string, patch: Partial<Animation>, replace = false) {
  if (key === "base") throw Error("base is reserved for the unanimated drawing");
  const prev = replace ? undefined : p.animations[key];
  const durations = patch.durations ?? prev?.durations;
  if (!durations) throw Error("Set frame count or durations for a new animation");
  const actors = patch.actors ?? prev?.actors;
  const ground = patch.ground ?? prev?.ground;
  const targets = { ...prev?.targets, ...patch.targets };
  const patches = { ...prev?.layerCels };
  for (const [layer, frames] of Object.entries(patch.layerCels ?? {})) {
    patches[layer] = { ...patches[layer], ...frames };
  }
  p.animations[key] = {
    durations,
    tracks: { ...prev?.tracks, ...patch.tracks },
    cels: { ...prev?.cels, ...patch.cels },
    ...(actors ? { actors } : {}),
    ...(ground ? { ground } : {}),
    ...(Object.keys(targets).length ? { targets } : {}),
    ...(Object.keys(patches).length ? { layerCels: patches } : {}),
  };
}

export function validate(p: Project, load: (id: string) => Project) {
  const names = new Set(p.layers.map((l) => l.name));
  if (names.size !== p.layers.length) throw Error("Duplicate layer name");
  if (Object.keys(p.animations).length > 32 || !p.animations.base)
    throw Error("Expected base and at most 32 animations");
  if (p.layers.length * p.width * p.height > 8_000_000) throw Error("Too many large layers");
  const driven = new Set(Object.keys(p.rig ?? {}));
  for (const [key, def] of Object.entries(p.rig ?? {})) {
    if (!names.has(key) || !names.has(def.parent)) throw Error("Unknown limb or parent layer: " + key);
    if (def.root[0] < 0 || def.root[0] >= p.width || def.root[1] < 0 || def.root[1] >= p.height)
      throw Error("Root outside project: " + key);
    if (def.held) {
      if (driven.has(def.held) || !p.layers.find((l) => l.name === def.held)?.pivot)
        throw Error("Held layer needs its own grip pivot and only one owner: " + def.held);
      driven.add(def.held);
    }
    if (def.tip) {
      const rows = def.tip.split("/");
      if (rows.length > 31 || rows.some((row) => row.length > 31)) throw Error("Max tip size 31x31");
    }
    for (const c of def.colors + (def.tip ?? ""))
      if (c !== "." && c !== "/" && !p.palette[c]) throw Error("Unknown limb color " + c);
  }
  for (const def of Object.values(p.rig ?? {}))
    if (driven.has(def.parent)) throw Error("Parent must be an independent layer: " + def.parent);
  for (const l of p.layers) paint(new Raster(p.width, p.height), p.palette, l.ops);
  for (const a of Object.values(p.animations)) {
    const n = a.durations.length;
    if (a.ground && a.ground.y >= p.height) throw Error("Ground must be inside the canvas");
    for (const k of Object.keys(a.targets ?? {})) {
      const def = p.rig?.[k];
      if (!def) throw Error("Define the limb with rig before setting targets: " + k);
      if (a.tracks[k] || (def.held && a.tracks[def.held]))
        throw Error("Targets replace motion tracks for limb and held item: " + k);
    }
    if (p.width * p.height * n > 18_000_000) throw Error("Clip exceeds 18 million pixels");
    for (const k of [...Object.keys(a.tracks), ...Object.keys(a.layerCels ?? {})])
      if (!names.has(k)) throw Error("Unknown layer " + k);
    for (const patch of [a.cels, ...Object.values(a.layerCels ?? {})]) {
      for (const [k, v] of Object.entries(patch)) {
        if (+k >= n) throw Error("Cel outside timeline: " + k);
        paint(new Raster(p.width, p.height), p.palette, v);
      }
    }
    for (const actor of a.actors ?? []) {
      if (actor.project === p.id || clip(load(actor.project), actor.animation).actors?.length)
        throw Error("Actors must reference a separate sprite, not a scene");
      let last = -1;
      for (const [i] of actor.path ?? []) {
        if (i <= last || i >= n) throw Error("Actor path needs increasing frame numbers within timeline");
        last = i;
      }
    }
  }
}
