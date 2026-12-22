import { RATE } from "../music/project.js";
import type { Stereo } from "../music/audio.js";
import { synth } from "./synth.js";
import type { Project, Timeline } from "./project.js";

const gain = (db: number) => (db <= -60 ? 0 : 10 ** (db / 20));
const db = (n: number) => Math.round(200 * Math.log10(Math.max(1e-6, n))) / 10;
const perMs = RATE / 1000;

// Keep speech windows in wall time, with an 80 ms lead-in and a gentler release.
function fader(p: Project, durationMs: number) {
  const levels = new Float32Array(durationMs + 1).fill(1);
  for (const d of p.duck ?? []) {
    for (let ms = d.fromMs - 80; ms <= d.toMs + 190; ms++) {
      const i = p.loop ? ((ms % durationMs) + durationMs) % durationMs : ms;
      if (i < 0 || i > durationMs) continue;
      const weight = Math.min(1, (ms - d.fromMs + 80) / 80, (d.toMs + 190 - ms) / 190);
      levels[i] = Math.min(levels[i], 1 - (1 - gain(d.db ?? -7)) * weight);
    }
  }
  if (p.loop) levels[durationMs] = levels[0];
  return levels;
}
export function mix(p: Project, { durationMs, events }: Timeline) {
  const frames = durationMs * perMs;
  const stereo = (): Stereo => ({ left: new Float32Array(frames), right: new Float32Array(frames) });
  const actions = stereo(),
    ambience = stereo(),
    master = stereo();
  const levels = fader(p, durationMs);
  for (const e of events) {
    const target = e.bed ? ambience : actions;
    const bus = e.bed ? p.ambienceDb : p.actionsDb;
    const volume = gain(e.gainDb) * gain(p.cueDb?.[e.id] ?? 0) * gain(bus ?? 0) * (e.bed ? 0.46 : 0.83);
    if (!volume) continue;
    const seamless = p.loop && e.bed && e.durationMs === durationMs;
    const sound = synth(e.kind, e.durationMs, e.seed, e.pitch, seamless);
    const l = volume * Math.sqrt(1 - e.pan),
      r = volume * Math.sqrt(1 + e.pan);
    const start = e.atMs * perMs;
    for (let i = 0; i < sound.left.length; i++) {
      const j = (i + start) % frames;
      target.left[j] += l * sound.left[i];
      target.right[j] += r * sound.right[i];
    }
  }
  // One gain for both stems. The limiter only attenuates and never undoes quiet settings.
  let peak = 0;
  for (let i = 0; i < frames; i++)
    for (const ch of ["left", "right"] as const) {
      const a = actions[ch][i],
        b = ambience[ch][i];
      peak = Math.max(peak, Math.abs(a), Math.abs(b), Math.abs(a + b));
    }
  if (!Number.isFinite(peak) || peak === 0)
    throw Error("Silent mix. Check muted tracks, gain and event lengths.");
  const factor = Math.min(1, 0.86 / peak);
  let mx = 0,
    squares = 0,
    mono = 0,
    clipped = 0;
  for (let i = 0; i < frames; i++) {
    const ms = Math.floor(i / perMs);
    const scale = factor * (levels[ms] + (levels[ms + 1] - levels[ms]) * (i / perMs - ms));
    for (const ch of ["left", "right"] as const) {
      const a = (actions[ch][i] *= scale);
      const b = (ambience[ch][i] *= scale);
      const value = (master[ch][i] = a + b);
      mx = Math.max(mx, Math.abs(value));
      squares += value * value;
      if (Math.abs(value) >= 1) clipped++;
    }
    mono += (master.left[i] + master.right[i]) ** 2;
  }
  if (!squares || clipped) throw Error("Empty or clipped output. Check mix and speech windows.");
  const seam = Math.max(...[master.left, master.right].map((a) => Math.abs(a[0] - a[frames - 1])));
  const stats = {
    durationMs,
    frames,
    sampleRate: RATE,
    channels: 2,
    clipped,
    peakDbfs: db(mx),
    rmsDbfs: db(Math.sqrt(squares / (2 * frames))),
    monoLossDb: db(Math.sqrt(mono / (2 * squares))),
    seamDbfs: db(seam),
    masterGainDb: db(factor),
  };
  return { master, actions, ambience, stats };
}
