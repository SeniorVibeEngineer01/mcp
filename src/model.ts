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
});
export const count = z.int().min(1).max(180);
export const index = z.int().min(0).max(179);
export const duration = z.int().min(20).max(5000).multipleOf(10);
const pose = z.union([z.array(coord).min(2).max(3), z.literal(false)]);
export const tracks = z.record(name, z.array(pose).min(1).max(180));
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
});
export const projectSchema = z.strictObject({
  version: z.literal(1),
  id,
  width: size,
  height: size,
  palette,
  layers: z.array(layer).max(64),
  animations: z.record(name, animation),
});
export type Project = z.infer<typeof projectSchema>;
export type Animation = z.infer<typeof animation>;
export type Actor = z.infer<typeof actor>;
export type Layer = z.infer<typeof layer>;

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
  const patches = { ...prev?.layerCels };
  for (const [layer, frames] of Object.entries(patch.layerCels ?? {})) {
    patches[layer] = { ...patches[layer], ...frames };
  }
  p.animations[key] = {
    durations,
    tracks: { ...prev?.tracks, ...patch.tracks },
    cels: { ...prev?.cels, ...patch.cels },
    ...(actors ? { actors } : {}),
    ...(Object.keys(patches).length ? { layerCels: patches } : {}),
  };
}

export function validate(p: Project, load: (id: string) => Project) {
  const names = new Set(p.layers.map((l) => l.name));
  if (names.size !== p.layers.length) throw Error("Duplicate layer name");
  if (Object.keys(p.animations).length > 32 || !p.animations.base)
    throw Error("Expected base and at most 32 animations");
  if (p.layers.length * p.width * p.height > 8_000_000) throw Error("Too many large layers");
  for (const l of p.layers) paint(new Raster(p.width, p.height), p.palette, l.ops);
  for (const a of Object.values(p.animations)) {
    const n = a.durations.length;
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
