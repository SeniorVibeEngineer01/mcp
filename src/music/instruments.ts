import { readFileSync } from "node:fs";
import { RATE, type Voice } from "./project.js";
import { random, type Note } from "./score.js";

type Sample = { midi: number; data: Float32Array; gain: number };
type Entry = { voice: Voice; midi: number; cents: number; start: number; samples: number };
const bank = new Map<Voice, Sample[]>();
function loadBank() {
  const root = new URL("../../../assets/music/", import.meta.url);
  const pcm = readFileSync(new URL("bank.pcm", root));
  const entries: Entry[] = JSON.parse(readFileSync(new URL("bank.json", root), "utf8"));
  for (const { voice, midi, cents, start, samples } of entries) {
    const data = new Float32Array(samples),
      limit = Math.min(samples, 4080);
    let energy = 0;
    for (let i = 0; i < samples; i++) {
      data[i] = pcm.readInt16LE(2 * (start + i)) / 32768;
      if (i < limit) energy += data[i] ** 2;
    }
    const variants = bank.get(voice) ?? [];
    // Match the perceived attack of adjacent sampled notes before transposition.
    variants.push({ midi: midi + cents / 100, data, gain: Math.min(1.6, 0.245 / Math.sqrt(energy / limit)) });
    bank.set(voice, variants);
  }
}
const tau = 2 * Math.PI;
const gain: Record<Voice, number> = {
  harp: 0.87,
  strumstick: 0.65,
  marimba: 0.78,
  ocarina: 0.73,
  piano: 0.87,
  bell: 0.57,
  bass: 0.7,
  pulse: 0.47,
  triangle: 0.51,
  pad: 0.41,
  kick: 0.94,
  cajon: 0.58,
  shaker: 0.48,
  snare: 0.39,
};
const square = (x: number) => x * x;
export function play(
  n: Note,
  left: Float32Array,
  right: Float32Array,
  level: number,
  loop: boolean,
  seed: number,
) {
  if (!bank.size) loadBank();
  const { midi, voice, start, velocity, pan } = n;
  const rand = random((seed ^ Math.imul(start, 31) ^ midi) >>> 0);
  const pitched = voice !== "shaker" && voice !== "cajon";
  const sources = bank.get(voice);
  const sample =
    sources &&
    (pitched
      ? sources.reduce((a, b) => (Math.abs(a.midi - midi) <= Math.abs(b.midi - midi) ? a : b))
      : sources[midi % sources.length]);
  const step = sample?.data
    ? (24000 / RATE) * (pitched ? 2 ** ((midi - sample.midi) / 12) : 0.94 + rand() * 0.12)
    : 0;
  const a = sample?.data;
  const amplitude = level * velocity * gain[voice] * (sample?.gain ?? 1);
  const l = amplitude * Math.sqrt(0.5 - 0.5 * pan),
    r = amplitude * Math.sqrt(0.5 + 0.5 * pan);
  const release = Math.round(
    RATE * (voice === "pad" ? 0.32 : voice === "ocarina" ? 0.05 : sample && pitched ? 0.175 : 0.026),
  );
  const attack = RATE * (voice === "pad" ? 0.13 : voice === "ocarina" ? 0.018 : sample ? 0.0012 : 0.004);
  const count = Math.min(
    n.length + release,
    a ? Math.floor((a.length - 1) / step) : Infinity,
    loop ? Infinity : left.length - start,
  );
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  const phase = (tau * frequency) / RATE;
  const cutoff = Math.min(
    1,
    (voice === "strumstick" ? 0.35 : voice === "harp" ? 0.48 : 0.68) + velocity * 0.28,
  );
  let last = 0,
    noise = 0;
  for (let i = 0; i < count; i++) {
    const j = (i + start) % left.length;
    const t = i / RATE,
      angle = i * phase;
    let v = 0;
    if (a) {
      const offset = i * step,
        k = Math.floor(offset);
      v = a[k] + (a[k + 1] - a[k]) * (offset - k);
      if (voice === "ocarina") v *= 1 - 0.14 * t;
    } else if (voice === "pulse") {
      // A small band-limited pulse, with the highest partial always below Nyquist.
      v =
        (Math.sin(angle) +
          0.28 * Math.sin(2 * angle) +
          0.29 * Math.sin(3 * angle) +
          0.136 * Math.sin(5 * angle)) *
        Math.exp(-t * 3) *
        0.65;
    } else if (voice === "triangle") {
      v =
        (Math.sin(angle) - 0.11 * Math.sin(3 * angle) + 0.04 * Math.sin(5 * angle)) *
        Math.exp(-t * 2.7) *
        0.78;
    } else if (voice === "pad") {
      v =
        0.28 * Math.sin(angle) +
        0.22 * Math.sin(angle * 1.003) +
        0.16 * Math.sin(angle * 0.996) +
        0.07 * Math.sin(angle * 2.002);
    } else if (voice === "bass") {
      v =
        (0.72 * Math.sin(angle) +
          0.38 * Math.sin(2 * angle) * Math.exp(-t * 3) +
          0.21 * Math.sin(3 * angle) * Math.exp(-t * 8)) *
        Math.exp(-t * 2.25);
    } else if (voice === "kick") {
      v = Math.sin(tau * (53 * t + 2.35 * (1 - Math.exp(-t * 42)))) * Math.exp(-t * 16);
    } else {
      const s = rand() * 2 - 1;
      v = ((s - noise) * 0.58 + 0.28 * Math.sin(tau * 196 * t)) * Math.exp(-t * 19);
      noise = s;
    }
    last += cutoff * (v - last);
    const en = Math.min(1, i / attack) * square(Math.min(1, (count - i - 1) / release));
    left[j] += l * last * en;
    right[j] += r * last * en;
  }
}
