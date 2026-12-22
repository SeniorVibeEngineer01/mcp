import { z } from "zod";
import { id, name, index } from "../model.js";
import { devlog, create as musicTimeline, farmDemo, type Devlog } from "../music/project.js";
import { kinds, ambiences, defaultDuration, type Kind } from "./synth.js";

const ms = z.int().min(0).max(180000);
const length = ms.min(20);
const seed = z.int().min(0).max(4294967295);
const db = z.number().min(-60).max(12).describe("Gain in dB. 0 unchanged, -6 quieter, -60 mutes.");
const eventId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,95}$/);
export const isBed = (kind: Kind) => ambiences.includes(kind);
export const sound = z.strictObject({
  id: eventId.optional().describe("Stable cue name. Omit for an automatic ID."),
  kind: z.enum(kinds),
  atMs: ms.optional().describe("Absolute time. Default 0. Use frame instead to follow clip edits."),
  frame: index.optional().describe("Zero-based frame of a linked pixelart clip."),
  durationMs: length
    .optional()
    .describe("Default natural length for actions, remaining timeline for ambience."),
  gainDb: db.optional(),
  pan: z.number().min(-1).max(1).optional().describe("Left -1 to right 1."),
  pitch: z.number().min(-24).max(24).optional().describe("Semitones"),
  seed: seed.optional(),
});
export const link = z.strictObject({
  project: id,
  animation: name,
  surface: z
    .enum(["grass", "wood", "dirt", "stone", "off"])
    .optional()
    .describe("Automatic foot contacts. Default grass. Set off to disable."),
  effects: z.boolean().optional().describe("Automatically score visible effect windows. Default true."),
});
const controls = {
  title: z.string().min(1).max(120).optional(),
  seed: seed.optional(),
  loop: z
    .boolean()
    .optional()
    .describe(
      "Wrap action tails and create seamless ambience. Default on for clips and individual ambiences.",
    ),
  ambienceDb: db.optional(),
  actionsDb: db.optional(),
  cueDb: z
    .record(eventId, db)
    .optional()
    .describe("Additional dB per cue ID, including live automatic cues. Replaces the map. {} clears."),
  duck: z
    .array(z.strictObject({ fromMs: ms, toMs: ms, db: db.max(0).optional() }))
    .max(80)
    .optional()
    .describe("Speech or music dips, default -7 dB."),
};
export const inputs = {
  ...controls,
  durationMs: length.optional(),
  kind: z.enum(kinds).optional().describe("Single reusable sound, optionally with durationMs."),
  variants: z
    .int()
    .min(1)
    .max(12)
    .optional()
    .describe(
      "With kind: sequence different performances for auditioning. durationMs then sets each take. Use export individual=true for separate WAVs.",
    ),
  events: z.array(sound).max(512).optional(),
  preset: z
    .literal("farminggame")
    .optional()
    .describe("14 seconds synced to FarmingGame's standard social clip."),
  devlog: devlog.optional().describe("Inline FarmingGame Devlog Studio JSON."),
  clip: link
    .optional()
    .describe(
      "Live pixelart clip reference. Reads drawn effects and actual ground contacts on every render.",
    ),
};
const changes = z.strictObject({
  ...controls,
  events: z
    .array(sound)
    .max(512)
    .optional()
    .describe("Upsert entire cues by ID. An automatic cue with the same ID is overridden."),
  remove: z.array(eventId).max(512).optional().describe("Remove manual cues or overrides by ID."),
  mute: z
    .array(eventId)
    .max(512)
    .optional()
    .describe("Complete list of muted cue IDs, including automatic cues. [] clears."),
  clip: link.optional().describe("Replace the pixelart link and follow its new timing."),
});
export const edits = changes.shape;
export const spec = z.strictObject({
  ...controls,
  title: z.string().min(1).max(120),
  seed,
  loop: z.boolean(),
  durationMs: length.optional(),
  clip: link.optional(),
  mute: z.array(eventId).max(512).optional(),
  events: z.array(sound.extend({ id: eventId })).max(512),
});
export type Sound = z.infer<typeof sound>;
export type Cue = Sound & { id: string };
export type Project = z.infer<typeof spec>;
export type Link = z.infer<typeof link>;
export type Event = Required<Omit<Cue, "frame">> & { frame?: number; bed: boolean; automatic: boolean };
const request = z.strictObject(inputs);

function devlogSounds(d: Devlog) {
  // Music and effects follow the same cut, even when the studio's music switch is off.
  const timing = musicTimeline({ devlog: d, settings: { style: "cozy" } });
  const events: Cue[] = [];
  const add = (id: string, kind: Kind, atMs: number, gainDb = 0, durationMs?: number, pan = 0) =>
    events.push({ id, kind, atMs, durationMs, gainDb, pan });
  let i = 0;
  let time = d.style === "social" ? 0 : 2000;
  for (const s of d.scenes) {
    const tag = "scene" + ++i + "-";
    const cue = timing.cues.find((c) => c.atMs === time)!;
    const action = time + (cue.actionDelayMs ?? (d.style === "social" ? 0 : 400));
    const duration = s.seconds * 1000;
    switch (s.id) {
      case "swim":
        add(tag + "water", "stream", time, -4, duration);
        add(tag + "splash", "splash", action, -1, undefined, -0.24);
        add(tag + "stroke", "swim", action + 1100, -3, undefined, 0.17);
        add(tag + "stroke2", "swim", action + 1950, -5, undefined, 0.36);
        break;
      case "jump":
        add(tag + "lift", "jump", action);
        add(tag + "land", "land", action + 690);
        add(tag + "meadow", "forest", time, -6, duration);
        break;
      case "camp":
        add(tag + "fire", "fire", time, -2, duration, -0.21);
        add(tag + "birds", "birds", time, -4, duration, 0.2);
        break;
      default:
        add(tag + "air", "wind", time, -4, duration);
        add(tag + "reveal", "whoosh", time, -5);
    }
    time += duration;
  }
  const closing = timing.cues.find((c) => c.kind === "resolve");
  if (closing) add("outro", "coin", closing.atMs, -6);
  return { durationMs: timing.durationMs, events };
}

function merge(old: Cue[], items: Sound[], remove: string[] = []) {
  const map = new Map(old.map((e) => [e.id, e]));
  for (const key of remove) if (!map.delete(key)) throw Error("Unknown manual cue " + key);
  const names = items.flatMap((item) => (item.id ? [item.id] : []));
  if (new Set(names).size !== names.length) throw Error("Duplicate cue ID");
  let next = 1;
  for (const item of items) {
    let id = item.id;
    while (!id) {
      const key = "cue" + next++;
      if (!map.has(key) && !names.includes(key)) id = key;
    }
    map.set(id, { ...item, id });
  }
  return [...map.values()];
}
export function create(project: string, input: z.infer<typeof request>): Project {
  const { kind, preset, devlog, clip, durationMs, events, variants = 1, ...opts } = request.parse(input);
  const d = preset ? farmDemo : devlog;
  if (
    [preset, devlog, clip].filter(Boolean).length > 1 ||
    ((d || clip) && (kind || durationMs !== undefined))
  )
    throw Error("Use one of clip, devlog, preset, or a standalone sound/timeline with kind or durationMs");
  const farm = d && devlogSounds(d);
  if (variants > 1 && !kind) throw Error("Variants require a sound kind");
  const take = durationMs ?? (kind ? defaultDuration(kind) : 0);
  const length = farm?.durationMs ?? (take ? take * variants + 150 * (variants - 1) : undefined);
  if (!length && !clip) throw Error("Choose kind, durationMs, preset, devlog or clip");
  const base: Cue[] =
    farm?.events ??
    (kind
      ? Array.from({ length: variants }, (_, i) => ({
          id: variants === 1 ? "main" : "take" + (i + 1),
          kind,
          atMs: i * (take + 150),
          durationMs: take,
          pitch: i ? (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.34 : 0,
        }))
      : []);
  return spec.parse({
    ...opts,
    title: opts.title ?? (d?.title?.trim() || project),
    seed: opts.seed ?? d?.music_seed ?? 42,
    loop: opts.loop ?? (!!clip || !!(kind && isBed(kind) && variants === 1)),
    durationMs: length,
    clip,
    events: merge(base, events ?? []),
  });
}
export function edit(old: Project, changeset: z.infer<typeof changes>): Project {
  const { events, remove, ...patch } = changes.parse(changeset);
  return spec.parse({
    ...old,
    ...patch,
    ...(patch.clip ? { durationMs: undefined } : {}),
    events: merge(old.events, events ?? [], remove),
  });
}

// A cue keeps its voice when other layers move or new cues are added.
export function variation(seed: number, id: string) {
  for (const letter of id) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619);
  return seed >>> 0;
}
export function resolve(p: Project, auto: Cue[] = [], frames?: number[]) {
  if (!!p.clip !== !!frames || !!frames === (p.durationMs !== undefined))
    throw Error("Expected one duration source");
  let elapsed = 0;
  const times = frames?.map((dt) => {
    const t = elapsed;
    elapsed += dt;
    return t;
  });
  const durationMs = length.parse(p.durationMs ?? elapsed);
  for (const d of p.duck ?? [])
    if (d.fromMs >= d.toMs || d.toMs > durationMs) throw Error("Invalid speech window");
  const cues = new Map(auto.map((e) => [e.id, e]));
  if (cues.size !== auto.length || new Set(p.events.map((e) => e.id)).size !== p.events.length)
    throw Error("Duplicate cue ID");
  const manual = new Set(p.events.map((e) => e.id));
  for (const e of p.events) cues.set(e.id, e);
  const events: Event[] = [];
  const warnings: string[] = [];
  const muted = new Set(p.mute);
  for (const key of Object.keys(p.cueDb ?? {}))
    if (!cues.has(key)) warnings.push("Gain refers to absent cue: " + key);
  for (const key of muted) if (!cues.has(key)) warnings.push("Muted cue no longer present: " + key);
  let cost = 0;
  for (const e of cues.values()) {
    const { id, kind, frame } = e;
    if (frame !== undefined && (!times || frame >= times.length || e.atMs !== undefined))
      throw Error("Use a valid linked frame or atMs for " + id);
    const atMs = frame !== undefined ? times![frame] : (e.atMs ?? 0);
    if (atMs >= durationMs) throw Error("Cue outside timeline: " + id);
    if (muted.has(id)) continue;
    const bed = isBed(kind);
    const requested = e.durationMs ?? (bed ? durationMs - atMs : defaultDuration(kind));
    const len = Math.min(requested, p.loop ? durationMs : durationMs - atMs);
    if (requested !== len && !bed && !p.loop) warnings.push(id + " tail fades at end of clip");
    cost += len;
    events.push({
      id,
      kind,
      bed,
      atMs,
      frame,
      durationMs: len,
      pan: e.pan ?? 0,
      pitch: e.pitch ?? 0,
      gainDb: e.gainDb ?? 0,
      seed: e.seed ?? variation(p.seed, id),
      automatic: !manual.has(id),
    });
  }
  if (events.length > 512 || cost > 1_800_000)
    throw Error("Reduce to 512 cues and 30 minutes of combined audio");
  if (!events.length) throw Error("No sounds. Add events, visible effects or grounded animated legs.");
  events.sort((a, b) => a.atMs - b.atMs);
  return { durationMs, events, warnings };
}
export type Timeline = ReturnType<typeof resolve>;
