import { keys, parts, RATE, type Cue, type Part, type Score, type Voice } from "./project.js";

export type Note = {
  part: Part;
  voice: Voice;
  start: number;
  length: number;
  midi: number;
  velocity: number;
  pan: number;
};
export const frame = (ms: number) => Math.round((ms * RATE) / 1000);
export function random(seed: number) {
  let x = seed | 0;
  return () => {
    x = (x + 0x6d2b79f5) | 0;
    let v = Math.imul(x ^ (x >>> 15), 1 | x);
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

const hooks = [
  [2, 4, 5, 4, 2, 1],
  [0, 2, 4, 5, 4, 2],
  [4, 2, 1, 0, 1, 2],
  [2, 1, 0, 4, 5, 4],
  [4, 5, 7, 5, 4, 2],
  [0, 4, 2, 3, 2, 1],
];
const progressions = [
  [1, 5, 6, 4, 1, 2, 4, 5],
  [1, 4, 6, 5, 3, 4, 2, 5],
  [1, 6, 4, 5, 1, 4, 6, 5],
  [1, 3, 4, 1, 6, 2, 4, 5],
];
const minorProgressions = [
  [1, 6, 3, 7, 1, 4, 6, 7],
  [1, 7, 6, 3, 4, 1, 6, 7],
  [1, 3, 7, 4, 6, 3, 4, 7],
];
const grooves = [
  [0, 0.5, 1, 1.75, 2.5, 3],
  [0, 0.75, 1, 2, 2.5, 3.5],
  [0, 0.5, 1.5, 2, 2.75, 3],
  [0, 1, 1.5, 2.25, 2.5, 3.5],
];
const range = (note: number, low: number, high: number) => {
  while (note > high) note -= 12;
  while (note < low) note += 12;
  return note;
};
const mod = (n: number, d: number) => ((n % d) + d) % d;

export function compose(p: Score) {
  const rand = random(p.seed),
    pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];
  const minor = p.key.endsWith("m"),
    scale = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const tonic = keys[p.key],
    pitch = (n: number) => tonic + scale[mod(n, 7)] + 12 * Math.floor(n / 7);
  const baseHook = pick(hooks),
    progression = pick(minor ? minorProgressions : progressions),
    groove = pick(grooves);
  const motif = p.motif ?? baseHook,
    chords = p.progression ?? progression;
  const beat = 60000 / p.bpm,
    bar = 4 * beat,
    total = p.durationMs;
  const chip = p.style === "chip",
    adventure = p.style === "adventure",
    loop = p.ending === "loop";
  const recent = [...p.cues].reverse();
  const ending = loop
    ? total
    : (recent.find((c) => c.kind === "resolve" && c.atMs >= total - 2400)?.atMs ??
      total - Math.min(total * 0.32, beat * 2));
  const notes: Note[] = [];
  const cueAt = (ms: number) =>
    recent.find((c) => c.atMs <= ms && ["swim", "camp", "jump", "terrain", "world", "title"].includes(c.kind))
      ?.kind;
  const harmony = (ms: number) => {
    const b = Math.floor(ms / bar + 1e-8);
    if (!loop && ms >= ending) return 0;
    if (!loop && !p.progression && b > 0 && ms >= ending - bar * 0.5) return minor ? 6 : 4;
    return chords[b % chords.length] - 1;
  };
  const gain: Record<Part, number> = {
    melody: p.voiceover ? 0.49 : 1,
    harmony: p.voiceover ? 0.8 : 1,
    bass: 1,
    drums: p.voiceover ? 0.82 : 1,
    accents: p.voiceover ? 0.7 : 1,
  };
  function add(
    part: Part,
    voice: Voice,
    t: number,
    midi: number,
    duration: number,
    velocity: number,
    pan = 0,
    humanize = 0,
  ) {
    const start = frame(Math.max(0, t + rand() * humanize));
    if (start >= frame(total) || duration <= 0) return;
    notes.push({
      part,
      voice,
      start,
      length: Math.max(1, frame(duration)),
      midi,
      pan,
      velocity: velocity * gain[part] * (0.94 + rand() * 0.1),
    });
  }
  function leadVoice(scene: Cue["kind"] | undefined, b: number): Voice {
    if (chip) return "pulse";
    if (scene === "swim") return b % 2 ? "ocarina" : "harp";
    if (scene === "camp") return "strumstick";
    if (scene === "world" || scene === "terrain") return "ocarina";
    return adventure ? (b % 2 ? "piano" : "strumstick") : b % 4 === 2 ? "ocarina" : "harp";
  }
  // Use the nearest inversion to keep the middle voices close while the bass moves.
  let previous = [55, 60, 64];
  const bars = Math.ceil(total / bar - 1e-9);
  const voicings: number[][] = [];
  let lastLead = 74;
  for (let b = 0; b < bars; b++) {
    const start = b * bar,
      degree = harmony(start);
    const chord = [0, 2, 4].map((d) => pitch(degree + d));
    const options = chord.map((n) =>
      chord.map((m) => range(m, range(n, 49, 60), range(n, 49, 60) + 11)).sort((a, b) => a - b),
    );
    const distance = (v: number[]) => v.reduce((sum, n, i) => sum + Math.abs(n - previous[i]), 0);
    previous = options.sort((a, b) => distance(a) - distance(b))[0];
    voicings.push(previous);
    if (start >= ending) break;
    const scene = cueAt(start);
    const energy = Math.min(
      1,
      Math.max(
        0,
        p.energy +
          (scene === "jump" ? 0.15 : scene === "camp" ? 0.1 : scene === "swim" ? -0.1 : 0) +
          (b % 4 === 3 ? 0.06 : 0),
      ),
    );
    const full = (b % 8 !== 4 || energy > 0.62) && !p.voiceover;
    const pad = (!chip && energy < 0.85) || b % 4 === 0;
    if (pad)
      previous.forEach((v, i) =>
        add(
          "harmony",
          "pad",
          start,
          v,
          Math.min(bar * 1.04, ending - start),
          chip ? 0.065 : 0.13,
          (i - 1) * 0.52,
        ),
      );
    const walk = chip
      ? [0, 1, 2, 1, 3, 2, 1, 2]
      : b % 2
        ? [0, 2, 1, 3, 2, 1, 0, 1]
        : [0, 1, 2, 3, 1, 2, 0, 2];
    for (let j = 0; j < 8; j++) {
      const t = start + beat * (j / 2 + (j % 2 && p.style === "cozy" ? 0.042 : 0));
      if (t >= ending) break;
      const pos = walk[j],
        bass = range(pitch(degree), 33, 44);
      const note = pos === 3 ? previous[0] + 12 : previous[pos];
      if (j % 2 === 0 || energy > 0.38 || j === 3) {
        const voice = chip ? "triangle" : adventure ? "strumstick" : scene === "camp" ? "piano" : "harp";
        add(
          "harmony",
          voice,
          t,
          note,
          beat * (chip ? 0.36 : 1.55),
          (0.24 + 0.09 * energy) * (j % 2 ? 0.82 : 1),
          j % 2 ? -0.32 : -0.19,
          j % 2 ? 12 : 5,
        );
      }
      if (j === 0 || j === 4 || (energy > 0.66 && j === 7) || (adventure && j === 3)) {
        const bassNote = j === 7 ? range(pitch(degree + 4), 35, 47) : j === 4 && b % 2 ? bass + 7 : bass;
        add(
          "bass",
          chip ? "triangle" : "bass",
          t,
          bassNote,
          beat * (j % 2 ? 0.42 : 1.55),
          j % 2 ? 0.32 : 0.54,
          0,
        );
      }
      if (j === 0 || j === 4 || (energy > 0.74 && j === 7)) {
        add("drums", "kick", t, 36, 200, (j % 2 ? 0.24 : 0.43) * (0.65 + 0.45 * energy));
      }
      if ((j === 2 || j === 6) && energy > 0.22) {
        add(
          "drums",
          chip || adventure ? "snare" : "cajon",
          t,
          j === 2 ? 38 : 39,
          165,
          0.23 + 0.17 * energy,
          0.12,
          7,
        );
      }
      if ((j % 2 === 1 && energy > 0.13) || (energy > 0.8 && full)) {
        add("drums", "shaker", t, 42 + (j % 4 === 1 ? 0 : 1), 105, 0.1 + 0.08 * energy, 0.35, 8);
      }
      if (!chip && (j === 2 || j === 6) && energy > 0.36) {
        for (const [i, n] of previous.entries())
          add(
            "harmony",
            adventure ? "piano" : "strumstick",
            t + i * 13,
            n,
            beat * 0.68,
            0.105 + energy * 0.05,
            0.29,
          );
      }
    }
    // Present a short hook, answer it, then vary its rhythm and contour.
    const phrase = b % 4;
    const rhythm = phrase === 2 ? grooves[(grooves.indexOf(groove) + 1) % grooves.length] : groove;
    const count = phrase === 3 ? 4 : rhythm.length;
    for (let j = 0; j < count; j++) {
      const t = start + rhythm[j] * beat;
      if (t >= ending - beat * 0.18) continue;
      if (j !== 0 && ((!full && j % 2 === 1) || (energy < 0.31 && j === 3))) continue;
      const scene = cueAt(t);
      const voice = leadVoice(scene, b),
        next = j === count - 1 ? 4 : rhythm[j + 1];
      let d = motif[(p.motif ? b * 6 + j : j) % motif.length];
      if (!p.motif) {
        if (phrase === 1 && j >= 3) d = motif[motif.length - 1 - j] + (j === 5 ? -1 : 0);
        if (phrase === 2) d = motif[(j + 2) % motif.length] + 1;
        if (phrase === 3) d = [4, 3, 2, 1][j];
        if (b >= 8 && Math.floor(b / 8) % 2 && j > 1) d = 6 - d;
        if (j === 0 || rhythm[j] === 2) {
          const root = harmony(t);
          d = [root, root + 2, root + 4, root - 3, root - 5, root - 7].sort(
            (a, b) => Math.abs(a - d) - Math.abs(b - d),
          )[0];
        }
      }
      // Choose a register for the line, not a hard octave boundary within the hook.
      const desired = pitch(d) + (tonic < 63 ? 12 : 0);
      const cost = (note: number) => Math.abs(note - desired) + 0.79 * Math.abs(note - lastLead);
      const midi = [desired, desired + 12, desired - 12, desired + 24, desired - 24]
        .filter((n) => n >= (voice === "ocarina" ? 65 : 60) && n <= 86)
        .sort((a, b) => cost(a) - cost(b))[0];
      lastLead = midi;
      const sustain = voice === "ocarina" ? 0.91 : chip ? 0.71 : 1.14;
      const len = Math.min((next - rhythm[j]) * beat * sustain, beat * 1.58, ending - t);
      add("melody", voice, t, midi, len, j === 0 ? 0.73 : j % 2 ? 0.47 : 0.58, 0.08, j ? 7 : 0);
      if (!chip && j === 0 && phrase % 2 === 0 && full)
        add("melody", "marimba", t, midi - 12, beat * 0.65, 0.22, 0.21);
    }
  }
  const hits: { atMs: number; sample: number; kind: string }[] = [];
  const hit = (t: number, label: string, voice: Voice, midi: number, l: number, v: number, pan = 0) => {
    if (t >= total) return;
    hits.push({ atMs: t, sample: frame(t), kind: label });
    add("accents", voice, t, midi, l, v, pan);
  };
  for (const cue of p.cues) {
    const t = cue.atMs,
      d = harmony(t);
    const bell = chip ? "pulse" : "bell";
    if (cue.kind === "resolve" && t === ending) continue;
    const base = range(pitch(d), 60, 71);
    const fifth = pitch(d + 4) - pitch(d);
    hit(
      t,
      cue.kind,
      chip ? "triangle" : cue.kind === "camp" ? "strumstick" : "marimba",
      base + fifth,
      280,
      0.4,
    );
    // Classic exports keep the game's 400 ms lead-in. Normal social clips trim it.
    const action = t + (cue.actionDelayMs ?? (p.source === "classic" ? 400 : 0));
    if (cue.kind === "jump" || cue.kind === "lift") {
      const launch = cue.kind === "jump" ? action : t;
      for (const [i, delay] of [0, 100, 250, 390].entries())
        hit(
          launch + delay,
          "rise",
          chip ? "pulse" : "harp",
          base + pitch(d + [0, 2, 4, 7][i]) - pitch(d),
          220,
          0.47,
          -0.28 + 0.18 * i,
        );
      if (cue.kind === "jump") hit(launch + 690, "land", "kick", 36, 200, 0.55);
    }
    if (cue.kind === "swim") {
      for (const [i, delay] of [0, 145, 355].entries())
        hit(
          action + delay,
          "ripple",
          chip ? "triangle" : "marimba",
          base + [12, fifth, 12][i],
          220,
          0.37 - i * 0.07,
          0.45 - i * 0.4,
        );
    }
    if (["world", "hit", "title", "resolve"].includes(cue.kind))
      hit(t, cue.kind, bell, base + fifth + 12, 580, 0.27, -0.15);
  }
  if (!loop) {
    const root = range(tonic, 56, 67);
    add(
      "bass",
      chip ? "triangle" : "bass",
      ending,
      range(tonic, 33, 44),
      Math.min(1100, total - ending),
      0.5,
    );
    [0, 2, 4].forEach((d, i) =>
      add(
        "harmony",
        chip ? "triangle" : "piano",
        ending + i * 20,
        root + pitch(d) - tonic,
        Math.min(1550, total - ending),
        0.35,
        -0.3 + 0.3 * i,
      ),
    );
    hit(ending, "resolve", chip ? "pulse" : "harp", root + 12, Math.min(1100, total - ending), 0.84);
    if (total - ending > 650)
      hit(ending + Math.min(beat * 0.5, 300), "sparkle", chip ? "pulse" : "bell", root + 19, 670, 0.18, 0.22);
  }
  const score = notes.filter((n) => !p.overrides?.[n.part]);
  for (const part of parts)
    for (const e of p.overrides?.[part] ?? []) {
      score.push({
        part,
        voice: e.voice,
        start: frame(e.atMs),
        midi: e.midi,
        length: frame(e.lengthMs),
        velocity: e.velocity ?? 0.65,
        pan: e.pan ?? 0,
      });
    }
  score.sort((a, b) => a.start - b.start);
  return {
    motif,
    chords,
    voicings,
    notes: score,
    hits: p.overrides?.accents ? [] : hits.sort((a, b) => a.sample - b.sample),
  };
}
export type Composition = ReturnType<typeof compose>;
