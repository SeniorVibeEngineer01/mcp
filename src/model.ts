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
export const bones = z.record(
  name,
  z.strictObject({
    pivot: point,
    parent: name.optional(),
    layers: z.array(name).max(64).optional(),
    limit: point.optional(),
    lag: z.int().min(0).max(179).optional(),
    drag: z.number().min(-20).max(20).optional(),
  }),
);
const curves = z.record(name, z.array(z.array(coord).min(3).max(4)).min(1).max(180));
export const keys = z.strictObject({
  bones: curves.optional(),
  ik: curves.optional(),
  fk: curves.optional(),
  locks: z.record(name, z.array(z.strictObject({ start: index, end: index, x: coord })).max(90)).optional(),
  interpolation: z.enum(["linear", "smooth", "step"]).optional(),
});
const channels = z.record(name, z.array(coord).min(2).max(3));
const savedPose = z.strictObject({ bones: channels, ik: channels, fk: channels, ends: channels.optional() });
const art = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[A-Za-z0-9.]+(\/[A-Za-z0-9.]+)*$/);
const shades = z.string().regex(/^[A-Za-z0-9]{4}$/);
const thickness = z.int().min(2).max(20);
const segmentStyle = z.strictObject({
  width: thickness.optional(),
  colors: shades.optional(),
  grid: art
    .optional()
    .describe("Draw down from the joint, rows stretch to segment length. Dots are transparent."),
});
const style = {
  upperArt: segmentStyle.optional(),
  lowerArt: segmentStyle.optional(),
  tip: art.optional(),
  tipPivot: point
    .optional()
    .describe("Pixel on the glove or shoe attached to the wrist or ankle. Defaults to center."),
};
export const limb = z.strictObject({
  parent: name,
  kind: z.enum(["arm", "leg"]),
  root: point,
  upper: size,
  lower: size,
  bend: z.enum(["left", "right"]),
  width: thickness,
  colors: shades,
  ...style,
  variants: z
    .record(name, z.strictObject(style))
    .optional()
    .describe(
      "Named hand, shoe and segment drawings. Select via animate looks. Reserve default for the original.",
    ),
  held: name.optional(),
  socket: name.optional(),
  swing: point.optional(),
  flex: point.optional(),
});
export const rig = z.record(name, limb);
export const targets = z.record(name, z.array(z.array(coord).min(2).max(3)).min(1).max(180));
export const speed = z.number().min(-2048).max(2048);
export const ground = z.strictObject({
  y: z.int().min(0).max(511),
  advanceX: speed.optional(),
  stepsX: z
    .array(coord)
    .min(1)
    .max(180)
    .optional()
    .describe(
      "For changing speed, signed integer movement i to i+1, including wrap. Use instead of advanceX.",
    ),
});
const frameKey = z.string().regex(/^(0|[1-9]\d?)$|^1[0-7]\d$/);
export const cels = z.record(frameKey, commands);
export const orders = z
  .record(frameKey, z.array(name).max(64))
  .describe("Frame to bottom-to-top order of the listed layers. Holds until next key, [] restores original.");
export const looks = z
  .record(name, z.record(frameKey, name))
  .describe("Limb to frame to variant name, held until next key. Use default to reset.");
export const layerCels = z.record(name, cels);
export const actor = z.strictObject({
  project: id,
  animation: name,
  x: coord,
  y: coord,
  flip: z.boolean().optional(),
  focus: z
    .array(name)
    .max(8)
    .optional()
    .describe("Important sprite layers to check for occlusion and contrast after all actors and overlays."),
  cycles: z
    .union([z.int().min(1).max(180), z.literal("fit")])
    .optional()
    .describe(
      "Fit complete sprite cycles into the scene. fit chooses nearest whole cycle count. Omit for native speed.",
    ),
  groundY: z.int().min(0).max(511).optional().describe("Sole row in scene pixels"),
  plantFeet: z
    .boolean()
    .optional()
    .describe("Pin grounded feet in scene space during each stance. Check scene analysis for reach."),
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
export const keyEdit = z.strictObject({
  channel: z.enum(["bones", "ik", "fk", "targets", "tracks"]),
  name,
  frame: index,
  value: z
    .union([z.array(coord).min(2).max(3), z.literal(false), z.null()])
    .describe("Values without frame. null deletes a sparse key, false hides a tracked layer."),
});

export const joinFields = {
  from: name,
  to: name,
  fromFrame: index.optional().describe("Last frame used from the first clip (default last)"),
  toFrame: index.optional().describe("First frame used from the second clip (default 0)"),
  syncPhase: z
    .boolean()
    .optional()
    .describe(
      "For moving cycles rotate the second full clip to match feet, default true. Explicit toFrame overrides.",
    ),
  fromRepeats: z.int().min(1).max(16).optional(),
  toRepeats: z.int().min(1).max(16).optional(),
  loop: z.boolean().optional().describe("Also bridge back to the start, default true for joined clips"),
  bridgeOnly: z.boolean().optional().describe("Only the two cut poses and their in-betweens"),
  easing: z.enum(["linear", "smooth"]).optional(),
};
export const mixFields = {
  base: name,
  overlay: name,
  bones: z
    .array(name)
    .max(96)
    .optional()
    .describe("Explicit local bone channels to copy. Unlisted bones keep their own curves."),
  limbs: z
    .array(name)
    .max(64)
    .optional()
    .describe("Limb channels to overlay, e.g. both arms. Unselected legs retain stance and timing."),
  start: index.optional(),
  end: index.optional(),
  fade: z.int().min(0).max(90).optional().describe("Frames to fade in and out inside the selected range."),
};
const recipe = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("transition"),
    ...joinFields,
    durations: z.array(duration).min(1).max(180),
  }),
  z.strictObject({ type: z.literal("mix"), ...mixFields }),
]);
const link = z.strictObject({ recipe, edits: z.array(keyEdit).max(2048).optional(), length: count });
const animation = z.strictObject({
  sourceByLayer: z.record(name, z.array(name).min(1).max(180)).optional(),
  durations: z.array(duration).min(1).max(180),
  orders: orders.optional(),
  looks: looks.optional(),
  cuts: z.array(index).max(180).optional(),
  layerSources: z.array(name).min(1).max(180).optional(),
  tracks,
  cels,
  layerCels: layerCels.optional(),
  actors: z.array(actor).max(16).optional(),
  targets: targets.optional(),
  ground: ground.optional(),
  keys: keys.optional(),
});
export const projectSchema = z.strictObject({
  version: z.literal(1),
  id,
  width: size,
  height: size,
  palette,
  layers: z.array(layer).max(64),
  rig: rig.optional(),
  bones: bones.optional(),
  poses: z.record(name, savedPose).optional(),
  animations: z.record(name, animation),
  links: z.record(name, link).optional(),
});
export type Project = z.infer<typeof projectSchema>;
export type Animation = z.infer<typeof animation>;
export type Actor = z.infer<typeof actor>;
export type Layer = z.infer<typeof layer>;
export type Limb = z.infer<typeof limb>;
export type Keys = z.infer<typeof keys>;
export type SavedPose = z.infer<typeof savedPose>;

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

export function included(layer: Layer, key: string, a?: Animation, i = 0) {
  return (
    !layer.onlyIn?.length ||
    layer.onlyIn.includes(key) ||
    layer.onlyIn.includes(a?.sourceByLayer?.[layer.name]?.[i] ?? a?.layerSources?.[i] ?? key)
  );
}

export function heldValue<T>(path: Record<string, T> | undefined, i: number): T | undefined {
  if (path) for (let j = i; j >= 0; j--) if (Object.hasOwn(path, j)) return path[j];
}
export function appearance(def: Limb, a: Animation, k: string, i: number): Limb {
  const which = heldValue(a.looks?.[k], i);
  if (!which || which === "default") return def;
  const variant = def.variants?.[which];
  if (!variant) throw Error("Unknown variant " + k + "/" + which);
  return { ...def, ...variant, ...(variant.tip ? { tipPivot: variant.tipPivot } : {}) };
}
export function layerOrder(p: Project, a: Animation, i: number) {
  const order = heldValue(a.orders, i);
  const ids = p.layers.map((_, j) => j);
  if (!order?.length) return ids;
  const wanted = order.map((n) => p.layers.findIndex((l) => l.name === n));
  let j = 0;
  return ids.map((id) => (wanted.includes(id) ? wanted[j++] : id));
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
  if (p.links?.[key]) {
    if (!replace)
      throw Error("Linked clip. Edit its sources or use edit_keys. Detach with edit first for free edits.");
    delete p.links[key];
  }
  const prev = replace ? undefined : p.animations[key];
  const durations = patch.durations ?? prev?.durations;
  if (!durations) throw Error("Set frame count or durations for a new animation");
  const cuts = patch.cuts ?? prev?.cuts;
  const actors = patch.actors ?? prev?.actors;
  const layerSources = patch.layerSources ?? prev?.layerSources;
  const sourceByLayer = patch.sourceByLayer ?? prev?.sourceByLayer;
  const ground = patch.ground ?? prev?.ground;
  const targets = { ...prev?.targets, ...patch.targets };
  const keyed = prev?.keys || patch.keys ? mergeKeys(prev?.keys, patch.keys) : undefined;
  for (const k of Object.keys(patch.targets ?? {})) {
    if (patch.keys?.ik?.[k] || patch.keys?.fk?.[k]) throw Error("Choose one of targets, ik or fk for " + k);
    if (keyed?.ik) delete keyed.ik[k];
    if (keyed?.fk) delete keyed.fk[k];
  }
  for (const k of [...Object.keys(patch.keys?.ik ?? {}), ...Object.keys(patch.keys?.fk ?? {})])
    delete targets[k];
  const patches = { ...prev?.layerCels };
  for (const [layer, frames] of Object.entries(patch.layerCels ?? {})) {
    patches[layer] = { ...patches[layer], ...frames };
  }
  const looks = { ...prev?.looks };
  for (const [k, v] of Object.entries(patch.looks ?? {})) looks[k] = { ...looks[k], ...v };
  p.animations[key] = {
    ...(prev?.orders || patch.orders ? { orders: { ...prev?.orders, ...patch.orders } } : {}),
    ...(Object.keys(looks).length ? { looks } : {}),
    durations,
    tracks: { ...prev?.tracks, ...patch.tracks },
    cels: { ...prev?.cels, ...patch.cels },
    ...(actors ? { actors } : {}),
    ...(cuts ? { cuts } : {}),
    ...(layerSources ? { layerSources } : {}),
    ...(sourceByLayer ? { sourceByLayer } : {}),
    ...(ground ? { ground } : {}),
    ...(keyed ? { keys: keyed } : {}),
    ...(Object.keys(targets).length ? { targets } : {}),
    ...(Object.keys(patches).length ? { layerCels: patches } : {}),
  };
}

// A channel update replaces its full curve. Other bones and limbs stay untouched.
function mergeKeys(prev?: Keys, patch?: Keys): Keys {
  const result: Keys = structuredClone({ ...prev, ...patch });
  for (const channel of ["bones", "ik", "fk", "locks"] as const) {
    if (prev?.[channel] && patch?.[channel])
      Object.assign(result, { [channel]: { ...prev[channel], ...patch[channel] } });
  }
  for (const k of Object.keys(patch?.ik ?? {})) {
    if (patch?.fk?.[k]) throw Error("Choose ik or fk for " + k);
    if (result.fk) {
      result.fk = { ...result.fk };
      delete result.fk[k];
    }
  }
  for (const k of Object.keys(patch?.fk ?? {}))
    if (result.ik) {
      result.ik = { ...result.ik };
      delete result.ik[k];
    }
  return result;
}

function range(bounds: number[] | undefined, k: string, min = -180, max = 180) {
  if (bounds && (bounds[0] > bounds[1] || bounds[0] < min || bounds[1] > max))
    throw Error("Invalid angle range: " + k);
}

function validateBones(p: Project, names: Set<string>, driven: Set<string>) {
  const bound = new Set<string>(),
    bones = p.bones ?? {};
  if (Object.keys(bones).length > 96) throw Error("At most 96 bones");
  for (const [key, b] of Object.entries(bones)) {
    const seen = new Set<string>();
    for (let k: string | undefined = key; k; k = bones[k].parent) {
      if (!Object.hasOwn(bones, k)) throw Error("Unknown bone " + k);
      if (seen.has(k)) throw Error("Bone cycle at " + k);
      seen.add(k);
    }
    if (b.pivot[0] < 0 || b.pivot[0] >= p.width || b.pivot[1] < 0 || b.pivot[1] >= p.height)
      throw Error("Bone pivot outside canvas: " + key);
    range(b.limit, key);
    if ((b.drag || b.lag) && !b.parent) throw Error("Secondary motion requires parent: " + key);
    for (const l of b.layers ?? []) {
      if (!names.has(l) || driven.has(l) || bound.has(l))
        throw Error("Bone layer must exist and have exactly one driver: " + l);
      bound.add(l);
    }
  }
  for (const [k, l] of Object.entries(p.rig ?? {})) {
    range(l.swing, k);
    range(l.flex, k, 0);
    if (l.socket && !bones[l.socket]) throw Error("Unknown socket bone: " + l.socket);
  }
  if (Object.keys(p.poses ?? {}).length > 128) throw Error("At most 128 saved poses");
  for (const pose of Object.values(p.poses ?? {}))
    for (const group of ["bones", "ik", "fk", "ends"] as const)
      for (const k of Object.keys(pose[group] ?? {}))
        if (!(group === "bones" ? p.bones : p.rig)?.[k]) throw Error("Unknown pose channel " + k);
  return bound;
}

function validateKeys(p: Project, a: Animation, bound: Set<string>) {
  const keys = a.keys;
  if (!keys) return;
  const n = a.durations.length;
  for (const l of bound) if (a.tracks[l]) throw Error("Use bone keys instead of tracks on bound layer " + l);
  for (const group of ["bones", "ik", "fk"] as const)
    for (const [k, path] of Object.entries(keys[group] ?? {})) {
      if (!(group === "bones" ? p.bones : p.rig)?.[k]) throw Error("Unknown " + group + " channel: " + k);
      if (group !== "bones" && (a.targets?.[k] || (keys.ik?.[k] && keys.fk?.[k])))
        throw Error("Multiple limb drivers: " + k);
      let last = -1;
      for (const [frame] of path) {
        if (frame <= last || frame >= n) throw Error("Keyframes must increase within the clip: " + k);
        last = frame;
      }
    }
  for (const [k, locks] of Object.entries(keys.locks ?? {})) {
    if (!locks.length) continue;
    if (!a.ground || p.rig?.[k]?.kind !== "leg") throw Error("Foot locks require a leg and ground: " + k);
    if (!a.targets?.[k] && !keys.ik?.[k] && !keys.fk?.[k] && !p.animations.base.targets?.[k])
      throw Error("Foot locks require rest or targets: " + k);
    const used = new Set<number>();
    for (const lock of locks) {
      if (lock.start >= n || lock.end >= n) throw Error("Foot lock outside clip: " + k);
      for (let i = lock.start; ; i = (i + 1) % n) {
        if (used.has(i)) throw Error("Overlapping foot locks: " + k);
        used.add(i);
        if (i === lock.end) break;
      }
    }
  }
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
    if (def.variants?.default || Object.keys(def.variants ?? {}).length > 32)
      throw Error("Up to 32 variants, default is reserved");
    for (const style of [def, ...Object.values(def.variants ?? {})]) {
      const tip = style.tip ?? def.tip;
      const pivot = style.tipPivot;
      if (
        pivot &&
        (!tip ||
          pivot[0] < 0 ||
          pivot[1] < 0 ||
          pivot[0] >= Math.max(...tip.split("/").map((r) => r.length)) ||
          pivot[1] >= tip.split("/").length)
      )
        throw Error("Tip pivot outside drawing: " + key);
      for (const grid of [style.tip, style.upperArt?.grid, style.lowerArt?.grid])
        if (grid) {
          const rows = grid.split("/");
          if (rows.length > 31 || rows.some((row) => row.length > 31))
            throw Error("Max tip size 31x31, also for segment art");
          if (!/[a-zA-Z0-9]/.test(grid)) throw Error("Empty limb art");
        }
      for (const colors of [
        def.colors,
        style.tip,
        style.upperArt?.colors,
        style.lowerArt?.colors,
        style.upperArt?.grid,
        style.lowerArt?.grid,
      ])
        for (const c of colors ?? "")
          if (c !== "." && c !== "/" && !p.palette[c]) throw Error("Unknown limb color " + c);
    }
  }
  for (const def of Object.values(p.rig ?? {}))
    if (driven.has(def.parent)) throw Error("Parent must be an independent layer: " + def.parent);
  const bound = validateBones(p, names, driven);
  for (const l of p.layers) paint(new Raster(p.width, p.height), p.palette, l.ops);
  for (const a of Object.values(p.animations)) {
    const n = a.durations.length;
    for (const [k, v] of Object.entries(a.sourceByLayer ?? {}))
      if (!names.has(k) || v.length !== n) throw Error("Invalid per-layer clip source: " + k);
    if (a.cuts?.some((i) => i >= n)) throw Error("Keep the transition length or regenerate it");
    if (a.layerSources && a.layerSources.length !== n)
      throw Error("Keep the transition length or regenerate it");
    if (a.ground?.stepsX && (a.ground.advanceX !== undefined || a.ground.stepsX.length !== n))
      throw Error("Use one stepsX movement per frame instead of advanceX");
    if (a.ground && a.ground.y >= p.height) throw Error("Ground must be inside the canvas");
    for (const [frame, order] of Object.entries(a.orders ?? {}))
      if (+frame >= n || new Set(order).size !== order.length || order.some((k) => !names.has(k)))
        throw Error("Invalid order at frame " + frame);
    for (const [k, path] of Object.entries(a.looks ?? {})) {
      if (!p.rig?.[k]) throw Error("Unknown limb for looks: " + k);
      for (const [i, v] of Object.entries(path))
        if (+i >= n || (v !== "default" && !p.rig[k].variants?.[v]))
          throw Error("Invalid look " + k + "/" + v + " at frame " + i);
    }
    validateKeys(p, a, bound);
    const active = new Set([
      ...Object.keys(a.targets ?? {}),
      ...Object.keys(a.keys?.ik ?? {}),
      ...Object.keys(a.keys?.fk ?? {}),
      ...Object.keys(a.keys?.locks ?? {}).filter((k) => a.keys!.locks![k].length),
      ...(a.keys ? Object.keys(p.animations.base.targets ?? {}).filter((k) => !a.tracks[k]) : []),
    ]);
    for (const k of active) {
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
      if (actor.groundY !== undefined && actor.groundY >= p.height)
        throw Error("Actor groundY outside scene");
      const sprite = load(actor.project);
      for (const k of actor.focus ?? [])
        if (!sprite.layers.some((l) => l.name === k)) throw Error("Unknown focus layer " + k);
      if (actor.project === p.id || clip(sprite, actor.animation).actors?.length)
        throw Error("Actors must reference a separate sprite, not a scene");
      let last = -1;
      for (const [i] of actor.path ?? []) {
        if (i <= last || i >= n) throw Error("Actor path needs increasing frame numbers within timeline");
        last = i;
      }
    }
  }
}
