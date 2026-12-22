import { z } from "zod";

export const RATE = 48000;
export const styles = ["cozy", "adventure", "chip"] as const;
export const parts = ["melody", "harmony", "bass", "drums", "accents"] as const;
export const voices = [
  "harp",
  "piano",
  "strumstick",
  "marimba",
  "bell",
  "ocarina",
  "pulse",
  "triangle",
  "pad",
  "bass",
  "kick",
  "cajon",
  "shaker",
  "snare",
] as const;
export const keys = {
  C: 60,
  D: 62,
  E: 64,
  F: 65,
  G: 55,
  A: 57,
  Bb: 58,
  Am: 57,
  Bm: 59,
  Dm: 62,
  Em: 64,
  Gm: 55,
};
export const projectName = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,47}$/)
  .refine((s) => !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(s), "Reserved name");
const seed = z.int().min(0).max(4294967295);
const ms = z.int().min(0).max(180000);
const duration = ms.min(2000).describe("Exact duration in milliseconds, 2000 to 180000.");
const sceneIds = ["world", "terrain", "camp", "jump", "swim"] as const;
export const marker = z.strictObject({
  atMs: ms,
  kind: z.enum([...sceneIds, "title", "hit", "lift", "resolve", "cut"]),
  label: z.string().max(80).optional(),
  actionDelayMs: ms.optional().describe("Delay the jump or swim action relative to the scene cut."),
});
export type Cue = z.infer<typeof marker>;
export type Part = (typeof parts)[number];
export type Voice = (typeof voices)[number];

const note = z.strictObject({
  atMs: ms,
  midi: z.int().min(24).max(100).describe("MIDI pitch, C4=60. Ignored for percussion."),
  lengthMs: z.int().min(20).max(5000),
  velocity: z.number().min(0.01).max(1).optional(),
  voice: z.enum(voices),
  pan: z.number().min(-1).max(1).optional(),
});
const channelMap = <S extends z.ZodType>(s: S) =>
  z.strictObject({
    melody: s.optional(),
    harmony: s.optional(),
    bass: s.optional(),
    drums: s.optional(),
    accents: s.optional(),
  });
const extras = {
  overrides: channelMap(z.array(note).max(512).nullable())
    .describe("Replace all notes of listed tracks. [] mutes, null restores generation.")
    .optional(),
  levels: channelMap(z.number().min(-60).max(9))
    .describe("Track gain in dB. 0 unchanged, -6 quieter, +3 louder, -60 mutes.")
    .optional(),
  duck: z
    .array(z.strictObject({ fromMs: ms, toMs: ms, db: z.number().min(-24).max(0).optional() }))
    .max(80)
    .describe("Lower the mix during speech or game sounds, default -7 dB.")
    .optional(),
};
const scoreFields = {
  style: z
    .enum(styles)
    .describe(
      "cozy: folk harp and ocarina, adventure: minor and driving drums, chip: retro pulse and triangle.",
    ),
  seed: seed.describe("Same seed, settings and engine reproduce the music."),
  key: z.enum(Object.keys(keys) as [keyof typeof keys, ...(keyof typeof keys)[]]),
  bpm: z
    .number()
    .min(60)
    .max(180)
    .describe("Quarter notes per minute. Auto-fit if omitted. Devlog default 120."),
  ending: z
    .enum(["resolve", "loop"])
    .describe("Resolve the last phrase or wrap tails seamlessly across a whole number of bars."),
  energy: z.number().min(0).max(1).describe("From spacious 0 to busy 1."),
  voiceover: z.boolean().describe("Sparser melody and softer backing under narration."),
  motif: z
    .array(z.int().min(-4).max(12))
    .min(3)
    .max(12)
    .describe("Scale degrees relative to tonic, 0-based. E.g. [0,2,4,5,4].")
    .optional(),
  progression: z
    .array(z.int().min(1).max(7))
    .min(1)
    .max(32)
    .describe("One diatonic chord per bar, e.g. [1,5,6,4].")
    .optional(),
  cues: z
    .array(marker)
    .max(100)
    .describe(
      "Absolute musical hits and scene changes. jump or swim marks the action itself on a custom timeline.",
    ),
  ...extras,
};

export const settings = z.strictObject(scoreFields).partial();
export const spec = z.strictObject({
  ...scoreFields,
  durationMs: duration,
  source: z.enum(["custom", "social", "classic"]),
  title: z.string().max(120),
});
export type Score = z.infer<typeof spec>;
export type Settings = z.infer<typeof settings>;

// The editor keeps capture, voice, font and repository metadata alongside music.
// Consume only the fields needed for the score. Never open paths found in the document.
export const devlog = z.looseObject({
  title: z.string().optional(),
  style: z.enum(["social", "classic"]).optional(),
  music_style: z.enum([...styles, "off"]).optional(),
  music_seed: seed.optional(),
  voice_enabled: z.boolean().optional(),
  hook: z.string().optional(),
  cta: z.string().optional(),
  text_style: z.string().optional(),
  scenes: z
    .array(
      z.looseObject({
        id: z.enum(sceneIds),
        text: z.string().optional(),
        seconds: z.int().min(3).max(30),
        subtitles: z.array(z.unknown()).optional(),
      }),
    )
    .min(1)
    .max(60),
});
export type Devlog = z.infer<typeof devlog>;
export const farmDemo: Devlog = {
  title: "FarmingGame",
  style: "social",
  music_style: "cozy",
  music_seed: 20261219,
  scenes: [
    { id: "swim", seconds: 4 },
    { id: "jump", seconds: 3 },
    { id: "camp", seconds: 4 },
    { id: "world", seconds: 3 },
  ],
};

function timeline(d: Devlog) {
  const social = d.style === "social";
  let offset = social ? 0 : 2000;
  const cues: Cue[] = social ? [] : [{ atMs: 0, kind: "title" }];
  for (const s of d.scenes) {
    const cue: Cue = { kind: s.id, atMs: offset, label: s.text?.trim().slice(0, 80) || undefined };
    // encode_clip trims the 24-frame wait, except at the 30 s capture limit.
    if (social && s.seconds === 30 && (s.id === "jump" || s.id === "swim")) cue.actionDelayMs = 400;
    cues.push(cue);
    offset += s.seconds * 1000;
  }
  if (social && (d.cta ?? "CTA").trim() && !d.scenes.some((s) => s.subtitles?.length)) {
    const end = d.scenes.at(-1)!.seconds;
    const slot = d.scenes.length === 1 && (d.hook ?? "hook").trim() ? end / 3 : end * 0.6;
    const seconds = d.text_style === "static" ? Math.min(2.2, slot) : Math.min(2, Math.floor(slot * 2) / 2);
    cues.push({
      atMs: Math.round(offset - seconds * 1000),
      kind: "resolve",
      label: d.cta?.trim().slice(0, 80) || "CTA",
    });
  }
  return { durationMs: offset, cues };
}

export const request = z.strictObject({
  preset: z
    .literal("farminggame")
    .optional()
    .describe("14 s Devlog Studio example. Swim, jump, camp, world."),
  durationMs: duration.optional(),
  devlog: devlog.optional().describe("Full FarmingGame Devlog Studio project JSON, inline. No file paths."),
  title: z.string().max(120).optional(),
  settings: settings.optional(),
});
export type Request = z.infer<typeof request>;
export function create(input: Request): Score {
  const { preset, devlog: source, durationMs, settings: raw = {}, title } = request.parse(input);
  if ([preset, source, durationMs].filter((x) => x !== undefined).length !== 1)
    throw Error("Choose exactly one of durationMs, preset or devlog");
  const d = preset ? farmDemo : source;
  if (d?.music_style === "off" && !raw.style)
    throw Error("Music is off in this project. Select a style to enable it.");
  const times = d ? timeline(d) : { durationMs: durationMs!, cues: [] };
  const style = raw.style ?? (d?.music_style === "off" ? undefined : d?.music_style) ?? "cozy";
  const seed = raw.seed ?? d?.music_seed ?? (d ? 0 : 20261219);
  const target = d ? 120 : { cozy: 96, adventure: 128, chip: 132 }[style];
  const bars = Math.max(1, Math.round((times.durationMs * target) / 240000));
  const bpm = raw.bpm ?? (d && raw.ending !== "loop" ? 120 : (bars * 240000) / times.durationMs);
  const key = (style === "adventure" ? ["Am", "Dm", "Em", "Gm"] : ["D", "G", "C", "F"])[seed % 4];
  return validate({
    ...times,
    title: (title ?? d?.title ?? "FarmingGame").slice(0, 120),
    source: d ? (d.style ?? "classic") : "custom",
    style,
    key,
    seed,
    bpm,
    ending: "resolve",
    energy: style === "cozy" ? 0.52 : 0.75,
    voiceover: d?.voice_enabled ?? false,
    ...raw,
  });
}
export function change(old: Score, patch: Settings): Score {
  const update = settings.parse(patch);
  return validate({
    ...old,
    ...update,
    levels: { ...old.levels, ...update.levels },
    overrides: { ...old.overrides, ...update.overrides },
  });
}
export function validate(data: unknown): Score {
  const p = spec.parse(data);
  const bars = (p.durationMs * p.bpm) / 240000;
  if (p.ending === "loop" && Math.abs(bars - Math.round(bars)) > 0.000001)
    throw Error(
      "A loop must fit complete 4/4 bars. Omit bpm at creation or use " +
        (Math.max(1, Math.round(bars)) * 240000) / p.durationMs,
    );
  const times = new Set<number>();
  for (const c of p.cues) {
    if (c.atMs >= p.durationMs || times.has(c.atMs))
      throw Error("Cue times must be distinct and inside the clip");
    if (
      c.actionDelayMs !== undefined &&
      (!(c.kind === "swim" || c.kind === "jump") || c.atMs + c.actionDelayMs >= p.durationMs)
    )
      throw Error("Only swim and jump cues accept an action delay, and the action must be inside the clip");
    times.add(c.atMs);
  }
  p.cues.sort((a, b) => a.atMs - b.atMs);
  for (const d of p.duck ?? [])
    if (d.fromMs >= d.toMs || d.toMs > p.durationMs) throw Error("Invalid speech window");
  for (const part of parts)
    for (const n of p.overrides?.[part] ?? [])
      if (n.atMs >= p.durationMs) throw Error("Note starts outside clip");
  return p;
}
