import { play } from "./instruments.js";
import { RATE, type Part, type Score } from "./project.js";
import { frame, type Composition } from "./score.js";

export type Stereo = { left: Float32Array; right: Float32Array };
const db = (x: number) => Math.round(200 * Math.log10(Math.max(1e-6, x))) / 10;
const gain = (level: number) => 10 ** (level / 20);
function measure({ left: l, right: r }: Stereo) {
  let peak = 0,
    sum = 0,
    mono = 0,
    clipped = 0;
  for (let i = 0; i < l.length; i++) {
    const a = l[i],
      b = r[i],
      top = Math.max(Math.abs(a), Math.abs(b));
    peak = Math.max(peak, top);
    if (top >= 1) clipped++;
    sum += a * a + b * b;
    mono += (a + b) ** 2;
  }
  const rms = Math.sqrt(sum / (l.length * 2));
  return { peak, rms, clipped, monoLossDb: sum ? db(Math.sqrt(mono / (2 * sum))) : 0 };
}

// Short asymmetric early reflections, followed by two tempo-related echoes.
// Only read dry samples. The look-back wraps around for a loop, including frame zero.
function space({ left, right }: Stereo, p: Score) {
  const beat = 60000 / p.bpm;
  const taps = [
    [23, 0.08, 0.02],
    [37, 0.036, 0.087],
    [59, 0.061, 0.037],
    [89, 0.04, 0.063],
    [118, 0.035, 0.02],
    [beat * 0.375, 0.047, 0.075],
    [beat * 0.75, 0.04, 0.024],
  ];
  const size = Math.max(...taps.map(([ms]) => frame(ms)));
  const tailL = left.slice(-size),
    tailR = right.slice(-size);
  for (let i = left.length - 1; i >= 0; i--) {
    let a = left[i],
      b = right[i];
    for (const [ms, x, y] of taps) {
      const j = i - frame(ms);
      if (j < 0 && p.ending !== "loop") continue;
      a += (j < 0 ? tailR[size + j] : right[j]) * x;
      b += (j < 0 ? tailL[size + j] : left[j]) * y;
    }
    left[i] = a;
    right[i] = b;
  }
}

function fader(p: Score) {
  const levels = new Float32Array(p.durationMs + 1).fill(1);
  for (const d of p.duck ?? []) {
    const reduction = 1 - gain(d.db ?? -7);
    for (let ms = d.fromMs - 80; ms <= d.toMs + 190; ms++) {
      const i = p.ending === "loop" ? (ms + p.durationMs) % p.durationMs : ms;
      if (i < 0 || i > p.durationMs) continue;
      const w = Math.min(1, (ms - d.fromMs + 80) / 80, (d.toMs + 190 - ms) / 190);
      levels[i] = Math.min(levels[i], 1 - w * reduction);
    }
  }
  if (p.ending === "loop") levels[p.durationMs] = levels[0];
  return levels;
}

export function render(p: Score, score: Composition, stem?: { part: Part; masterGain: number }) {
  const size = frame(p.durationMs),
    left = new Float32Array(size),
    right = new Float32Array(size);
  const mix = { left, right },
    loop = p.ending === "loop";
  for (const n of score.notes) {
    if (stem && stem.part !== n.part) continue;
    const level = p.levels?.[n.part] ?? 0;
    if (level > -60) play(n, left, right, gain(level), loop, p.seed);
  }
  space(mix, p);
  const src = measure(mix);
  if (!stem && (!Number.isFinite(src.rms) || src.rms === 0))
    throw Error("Empty mix. Check notes and muted tracks.");
  // Normalize before speech automation to keep intentional dips intact.
  const masterGain = stem?.masterGain ?? Math.min(0.824 / src.peak, (p.voiceover ? 0.113 : 0.166) / src.rms);
  const curve = fader(p),
    samplesPerMs = RATE / 1000;
  for (let i = 0; i < size; i++) {
    const ms = Math.floor(i / samplesPerMs),
      frac = i / samplesPerMs - ms;
    const fade = loop ? 1 : Math.min(1, i / frame(6), (size - 1 - i) / frame(145));
    const factor = masterGain * fade * (curve[ms] + (curve[ms + 1] - curve[ms]) * frac);
    left[i] *= factor;
    right[i] *= factor;
  }
  const { peak, rms, clipped, monoLossDb } = measure(mix);
  if (!Number.isFinite(rms) || clipped) throw Error("Mix exceeds PCM range. Reduce track levels.");
  const seam = Math.max(Math.abs(left[0] - left[size - 1]), Math.abs(right[0] - right[size - 1]));
  const stats = {
    frames: size,
    sampleRate: RATE,
    channels: 2,
    durationMs: p.durationMs,
    peakDbfs: db(peak),
    rmsDbfs: db(rms),
    monoLossDb,
    clipped,
    seamDbfs: db(seam),
  };
  return { ...mix, masterGain, stats };
}

export function wav({ left, right }: Stereo) {
  const n = left.length,
    out = Buffer.alloc(44 + 4 * n);
  out.write("RIFF", 0);
  out.writeUInt32LE(out.length - 8, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(2, 22);
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(RATE * 4, 28);
  out.writeUInt16LE(4, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    out.writeInt16LE(Math.round(left[i] * 32767), 44 + i * 4);
    out.writeInt16LE(Math.round(right[i] * 32767), 46 + i * 4);
  }
  return out;
}

export function waveform({ left, right }: Stereo, bins = 480) {
  return Array.from({ length: bins }, (_, i) => {
    const start = Math.floor((left.length * i) / bins),
      end = Math.floor((left.length * (i + 1)) / bins);
    let peak = 0;
    for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(left[j]), Math.abs(right[j]));
    return Math.round(peak * 1000) / 1000;
  });
}
