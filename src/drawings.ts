import { z } from "zod";
import { commands, id, index, name, palette, point, size } from "./fields.js";
import type { Project } from "./model.js";
import { paint, Raster } from "./pixels.js";

const drawing = z.strictObject({
  width: size,
  height: size,
  ops: commands,
  palette: palette
    .optional()
    .describe("Independent palette page. Omit to use the defining project's palette."),
});
export const drawings = z.record(name, drawing);
const placement = z.strictObject({
  id: name,
  layer: name,
  drawing: z
    .union([
      name,
      z
        .array(z.union([name, z.literal(false)]))
        .min(1)
        .max(180),
    ])
    .describe("Name or repeating sequence starting at start, false for a blank frame."),
  source: id.optional().describe("Optional other project with the named drawings. Remains linked."),
  at: point.optional().describe("Top left on layer, in source pixels before the layer moves."),
  flip: z.boolean().optional(),
  animation: name.optional().describe("Limit to one clip. Omit for all clips including base."),
  start: index.optional(),
  end: index.optional(),
  hold: z.int().min(1).max(180).optional().describe("Frames per sequence entry. Default 1."),
});
export const placements = z.array(placement).max(256);
type Placement = z.infer<typeof placement>;
type Drawing = z.infer<typeof drawing>;
type Load = (id: string) => Project;
const list = z.array(name).min(1).max(256);
export const drawingOptions = z.strictObject({
  define: drawings
    .optional()
    .describe("Named reusable drawings. Supply complete width, height, ops and optional palette."),
  place: placements.optional().describe("Upsert entire placements by id. Later placements are on top."),
  detach: list
    .optional()
    .describe("Copy the current drawings and colors for just these placement IDs into this project."),
  remove: list.optional().describe("Delete placements by ID."),
  drop: list.optional().describe("Delete unused local definitions by name."),
});
const sequence = (item: Placement) => (typeof item.drawing === "string" ? [item.drawing] : item.drawing);
function resolveDrawing(p: Project, key: string) {
  const d = p.drawings?.[key];
  if (!d) throw Error("Missing drawing " + p.id + "/" + key);
  return d;
}
function bitmap(p: Project, d: Drawing) {
  return paint(new Raster(d.width, d.height), d.palette ?? p.palette, d.ops);
}
function unique(ids: string[]) {
  if (new Set(ids).size !== ids.length) throw Error("Duplicate placement id");
}

export function editDrawings(p: Project, opts: z.infer<typeof drawingOptions>, load: Load) {
  const { define, place = [], remove = [], detach = [], drop = [] } = opts;
  if (!Object.keys(define ?? {}).length && !place.length && !remove.length && !detach.length && !drop.length)
    throw Error("Supply define, place, detach, remove or drop");
  unique([...place.map((o) => o.id), ...remove]);
  unique(detach);
  const defs = { ...p.drawings, ...define },
    items = new Map(p.placements?.map((o) => [o.id, o]));
  for (const key of remove) if (!items.delete(key)) throw Error("Unknown placement " + key);
  for (const item of place) items.set(item.id, structuredClone(item));
  const detached: Record<string, string[]> = {};
  for (const key of detach) {
    const item = items.get(key);
    if (!item) throw Error("Unknown placement " + key);
    const origin = item.source ? load(item.source) : { ...p, drawings: defs };
    const copies = new Map<string, string>();
    const snapshot = (from: string) => {
      const existing = copies.get(from);
      if (existing) return existing;
      const d = resolveDrawing(origin, from);
      let i = 1,
        to: string;
      do {
        to = key.slice(0, 32) + "_copy" + i++;
      } while (defs[to] || origin.drawings?.[to]);
      defs[to] = structuredClone({ ...d, palette: d.palette ?? origin.palette });
      copies.set(from, to);
      return to;
    };
    item.drawing =
      typeof item.drawing === "string" ? snapshot(item.drawing) : item.drawing.map((d) => d && snapshot(d));
    delete item.source;
    detached[key] = [...copies.values()];
  }
  for (const key of drop) {
    if (!defs[key]) throw Error("Unknown drawing " + key);
    delete defs[key];
  }
  if (Object.keys(defs).length) p.drawings = defs;
  else delete p.drawings;
  if (items.size) p.placements = [...items.values()];
  else delete p.placements;
  return { drawings: Object.keys(defs), placements: [...items.keys()], detached };
}

export function validateDrawings(p: Project, load: Load, names: Set<string>) {
  const defs = Object.values(p.drawings ?? {});
  if (defs.length > 256 || defs.reduce((n, d) => n + d.width * d.height, 0) > 8_000_000)
    throw Error("At most 256 drawings and 8 million drawing pixels");
  for (const d of defs) bitmap(p, d);
  const sources = new Map<string, Project>();
  const items = p.placements ?? [];
  unique(items.map((o) => o.id));
  let work = 0;
  for (const item of items) {
    if (!names.has(item.layer)) throw Error("Missing placement layer " + item.layer);
    if (item.source === p.id) throw Error("Omit source for this project's own drawings");
    if (!item.animation && (item.start !== undefined || item.end !== undefined))
      throw Error("Frame windows require a named animation");
    const clip = item.animation ? p.animations[item.animation] : undefined;
    if (item.animation && !clip) throw Error("Missing placement animation " + item.animation);
    if (
      clip &&
      ((item.start ?? 0) > (item.end ?? clip.durations.length - 1) ||
        (item.end ?? 0) >= clip.durations.length)
    )
      throw Error("Placement outside timeline " + item.id);
    const origin = item.source ? (sources.get(item.source) ?? load(item.source)) : p;
    if (item.source) sources.set(item.source, origin);
    const keys = sequence(item).filter((k): k is string => !!k);
    if (!keys.length) throw Error("A sequence needs at least one drawing");
    work += Math.max(
      ...keys.map((k) => {
        const d = resolveDrawing(origin, k);
        return d.width * d.height;
      }),
    );
    if (work > 8_000_000) throw Error("Too many large placements");
  }
}

// References resolve only to raw definitions, never to another composed frame.
export class DrawingCache {
  private cache = new WeakMap<Drawing, Raster>();
  private sources = new Map<string, Project>();
  private pixels = 0;
  constructor(private load: Load) {}
  stamp(p: Project, key: string, layer: string, i: number, img: Raster) {
    let out = img;
    // Keep an exposure on its source frame across a cut or a change in clip length.
    const a = p.animations[key];
    const sourceFrame = a.drawingFrames?.[i];
    for (const item of p.placements ?? []) {
      if (item.layer !== layer) continue;
      const local = item.animation === key;
      if (item.animation && !local && (sourceFrame === undefined || item.animation !== a.layerSources?.[i]))
        continue;
      const at = local ? i : (sourceFrame ?? i);
      const f = at - (item.start ?? 0);
      if (f < 0 || at > (item.end ?? Infinity)) continue;
      const seq = sequence(item),
        k = seq[Math.floor(f / (item.hold ?? 1)) % seq.length];
      if (!k) continue;
      const origin = item.source ? (this.sources.get(item.source) ?? this.load(item.source)) : p;
      if (item.source) this.sources.set(item.source, origin);
      const d = resolveDrawing(origin, k);
      let sprite = this.cache.get(d);
      if (!sprite) {
        sprite = bitmap(origin, d);
        if (this.pixels + sprite.data.length <= 8_000_000) {
          this.cache.set(d, sprite);
          this.pixels += sprite.data.length;
        }
      }
      if (out === img) {
        out = img.copy();
        out.clipped = img.clipped;
      }
      const [x, y] = item.at ?? [0, 0];
      out.blit(sprite, x, y, item.flip);
    }
    return out;
  }
}
