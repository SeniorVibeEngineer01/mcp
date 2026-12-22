import { RATE } from "../music/project.js";
import { random } from "../music/score.js";

const backgrounds = ["rain", "wind", "stream", "fire", "forest", "birds", "crickets"] as const;
export const kinds = [
  "step_grass",
  "step_wood",
  "step_stone",
  "step_dirt",
  "jump",
  "land",
  "splash",
  "swim",
  "ripple",
  "chop",
  "harvest",
  "coin",
  "click",
  "whoosh",
  "hit",
  "magic",
  "thunder",
  ...backgrounds,
] as const;
export type Kind = (typeof kinds)[number];
export const ambiences: readonly Kind[] = backgrounds;

const lengths = {
  step_grass: 330,
  step_wood: 270,
  step_stone: 230,
  step_dirt: 300,
  jump: 360,
  land: 440,
  splash: 920,
  swim: 720,
  ripple: 640,
  chop: 460,
  harvest: 560,
  coin: 630,
  click: 130,
  whoosh: 480,
  hit: 340,
  magic: 1240,
  thunder: 4100,
};
export function defaultDuration(kind: Kind) {
  return Object.hasOwn(lengths, kind) ? lengths[kind as keyof typeof lengths] : 8000;
}

const tau = 2 * Math.PI;
const frames = (ms: number) => Math.round((ms * RATE) / 1000);
const hz = (f: number) => Math.max(16, Math.min(17500, f));

// Each voice is built in milliseconds. Tuning changes the spectrum independently
// of the event time so that variants still hit the same animation frame.
export function synth(kind: Kind, durationMs: number, seed: number, pitch = 0, loop = false) {
  if (!kinds.includes(kind)) throw Error("Unknown sound: " + kind);
  if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 180000)
    throw Error("Invalid SFX duration");
  if (!Number.isSafeInteger(seed) || !Number.isFinite(pitch) || Math.abs(pitch) > 24)
    throw Error("Invalid sound seed or pitch");

  const rng = random(seed);
  const between = (lo: number, hi: number) => lo + (hi - lo) * rng();
  const ambient = ambiences.includes(kind);
  const n = frames(durationMs);
  const overlap = loop && ambient ? Math.min(Math.floor(n / 3), frames(360)) : 0;
  const search = Math.min(overlap, frames(4));
  const total = n + overlap + search;
  const left = new Float32Array(total),
    right = new Float32Array(total);
  const ratio = 2 ** (pitch / 12);
  const stretch = ambient ? 1 : Math.min(3, durationMs / defaultDuration(kind));
  const span = (ms: number) => Math.max(2, frames(ms * stretch));
  const totalMs = (total * 1000) / RATE;
  const detune = between(0.953, 1.049);
  const pan = () => between(-0.85, 0.85);

  // Damped modes of a struck object or a swept oscillator. Integrate the
  // instantaneous frequency to keep phase continuous through glides.
  function tone(
    at: number,
    ms: number,
    from: number,
    to: number,
    gain: number,
    attack = 1,
    decay = 5,
    x = 0,
    vibrato = 0,
  ) {
    const first = frames(at * stretch),
      length = span(ms),
      last = Math.min(total, first + length);
    const start = (hz(from * ratio) * tau) / RATE,
      delta = (hz(to * ratio) * tau) / RATE - start;
    const rise = 1 / span(attack),
      release = Math.max(1, length * 0.13);
    const l = gain * Math.sqrt(1 - x),
      r = gain * Math.sqrt(1 + x);
    let phase = 0,
      level = 1;
    const fall = Math.exp(-decay / length);
    for (let i = first; i < last; i++) {
      const j = i - first;
      const y = Math.sin(phase) * level * Math.min(1, j * rise, (length - j - 1) / release);
      left[i] += y * l;
      right[i] += y * r;
      phase +=
        start + delta * (j / length) + (vibrato ? start * vibrato * Math.sin((j * tau * 32) / RATE) : 0);
      level *= fall;
    }
  }

  // Two low-pass poles tame the high end. Subtract the slower follower to
  // remove DC and low rumble. Each layer has its own noise stream.
  function noise(
    at: number,
    ms: number,
    low: number,
    high: number,
    gain: number,
    attack = 1,
    decay = 5,
    x = 0,
    gust = 0,
  ) {
    const first = frames(at * stretch),
      length = span(ms),
      last = Math.min(total, first + length);
    const source = random(Math.floor(rng() * 4294967296));
    const a = 1 - Math.exp((-tau * hz(high * ratio)) / RATE),
      b = 1 - Math.exp((-tau * hz(low * ratio)) / RATE);
    const scale = (gain * Math.sqrt((2 - a) / a)) / (1 - b);
    const l = scale * Math.sqrt(1 - x),
      r = scale * Math.sqrt(1 + x);
    const rise = 1 / span(attack),
      release = Math.max(1, length * 0.16);
    let lp = 0,
      smooth = 0,
      base = 0,
      level = 1,
      step = 0,
      next = 0;
    const fall = Math.exp(-decay / length);
    for (let i = first; i < last; i++) {
      lp += a * (source() * 2 - 1 - lp);
      smooth += a * (lp - smooth);
      base += b * (smooth - base);
      const j = i - first;
      if (gust && i === next) {
        const segment = frames(gust * (0.45 + source()));
        step = (0.45 + source() * 0.92 - level) / segment;
        next += segment;
      }
      const y = (smooth - base) * level * (gust ? 1 : Math.min(1, j * rise, (length - j - 1) / release));
      left[i] += y * l;
      right[i] += y * r;
      level = level * fall + step;
    }
  }

  function air(low: number, high: number, gain: number, gustMs: number) {
    for (const side of [-0.78, 0.78]) noise(0, totalMs, low, high, gain, 0, 0, side, gustMs);
  }

  // Wind whistling through small openings. A resonant band-pass picks out
  // partials of a gust without turning the wind into a steady sine tone.
  function whistle(at: number, ms: number, f: number, gain: number, side: number) {
    const first = frames(at),
      length = frames(ms),
      last = Math.min(total, first + length);
    const omega = (hz(f * ratio) * tau) / RATE,
      alpha = Math.sin(omega) / (2 * between(8, 26));
    const a = (2 * Math.cos(omega)) / (1 + alpha),
      b = (alpha - 1) / (1 + alpha);
    const scale = Math.sqrt(alpha / (1 + alpha)) * gain;
    const l = scale * Math.sqrt(1 - side),
      r = scale * Math.sqrt(1 + side);
    const source = random(Math.floor(rng() * 4294967296));
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    for (let i = first; i < last; i++) {
      const x = source() * 2 - 1;
      const y = x - x2 + a * y1 + b * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      const t = (i - first) / length;
      const level = y * 4 * t * (1 - t);
      left[i] += level * l;
      right[i] += level * r;
    }
  }
  function scatter(at: number, ms: number, count: number, high: number, gain: number) {
    for (let i = 0; i < count; i++) {
      const pos = rng();
      noise(
        at + pos * ms,
        between(6, 46),
        high * 0.12,
        high * between(0.6, 1.32),
        gain * (1 - pos * 0.7),
        0.7,
        4,
        pan() * 0.65,
      );
    }
  }
  function drop(at: number, base: number, gain: number, side: number) {
    const len = between(27, 95);
    tone(at, len, base, base * between(1.2, 1.8), gain, 1.7, 5, side);
    noise(at, len * 0.7, 900, 5700, gain * 0.8, 0.5, 6, side);
  }
  function thump(at: number, gain: number, side = 0) {
    const f = detune * 150;
    tone(at, 109, f, f * 0.28, 0.43 * gain, 1.3, 4, side);
    noise(at, 174, 42, 255, gain, 1, 6, side);
    noise(at, 112, 150, 1080, 0.48 * gain, 0.5, 7, side);
  }
  function wood(at: number, gain: number, side: number) {
    for (const [f, v] of [
      [152, 0.45],
      [273, 0.25],
      [519, 0.18],
      [947, 0.08],
    ])
      tone(at, 230, f * detune, f * detune * 0.97, gain * v, 0.75, between(5, 13), side);
    noise(at, 63, 760, 3700, 0.6 * gain, 0.4, 6, side);
  }
  function bell(at: number, ms: number, f: number, gain: number, side: number) {
    for (const [multiple, v, decay] of [
      [1, 1, 5],
      [2.013, 0.42, 8],
      [3.78, 0.23, 12],
      [5.16, 0.09, 15],
    ]) {
      const partial = f * multiple;
      if (partial * ratio < 17000) tone(at, ms, partial, partial, gain * v, 2, decay, side);
    }
  }
  function song(at: number, f: number, gain: number, side: number) {
    const count = Math.floor(between(2, 6));
    const motif = rng() < 0.5 ? [1, 1.28, 1.16, 0.9, 1.06] : [1, 0.76, 1.04, 1.2, 0.82];
    for (let j = 0; j < count; j++) {
      const base = f * motif[j] * between(0.98, 1.02),
        ms = between(73, 154);
      const end = base * (j % 2 ? between(0.56, 0.82) : between(1.14, 1.48));
      tone(at, ms, base, end, gain, ms * 0.27, 1.45, side, 0.024);
      tone(at, ms, base * 2, end * 2, gain * 0.14, ms * 0.14, 2.1, side, 0.024);
      tone(at + 71, ms, base, end, gain * 0.14, ms * 0.28, 1.6, -side, 0.024);
      at += ms * between(1.05, 1.57);
    }
  }

  switch (kind) {
    case "step_grass":
      thump(0, 0.72);
      noise(0, 133, 387, 3950, 0.24, 21, 3);
      scatter(4, 101, 19, 5410, 0.128);
      noise(91, 205, 215, 2600, 0.31, 16, 4, 0.27);
      scatter(102, 149, 15, 4380, 0.107);
      break;
    case "step_dirt":
    case "step_stone": {
      const stone = kind === "step_stone";
      thump(0, 0.95);
      noise(0, stone ? 54 : 157, 285, stone ? 6400 : 1750, 0.75, 0.6, 4);
      if (stone) {
        tone(0, 93, detune * 1483, detune * 1483, 0.22, 0.5, 8);
        tone(0, 154, detune * 651, detune * 651, 0.21, 0.6, 8);
      }
      scatter(4, stone ? 92 : 164, stone ? 9 : 27, stone ? 5100 : 2490, 0.198);
      thump(between(54, 79), 0.32, 0.1);
      break;
    }
    case "step_wood":
      thump(0, 0.7);
      wood(0, 1.04, -0.08);
      wood(between(39, 77), 0.43, 0.17);
      break;
    case "jump":
      thump(0, 0.28);
      noise(0, 303, 240, 2140, 0.4, 55, 3.8);
      tone(0, 274, 248 * detune, 937 * detune, 0.56, 22, 3.1);
      tone(0, 252, 496 * detune, 1850 * detune, 0.16, 15, 4);
      break;
    case "land":
      thump(0, 1, -0.15);
      thump(between(22, 51), 0.83, 0.21);
      noise(0, 416, 46, 158, 0.43, 10);
      scatter(28, 220, 38, 3430, 0.17);
      break;
    case "ripple": {
      // Small concentric waves after an impact, without a second broad splash.
      noise(0, 615, 156, 620, 0.27, 55, 2.7);
      for (let i = 0; i < 5; i++) {
        const x = pan() * 0.45;
        const at = i * 96 + between(0, 34);
        const f = between(375, 765);
        tone(at, between(35, 91), f, f * 1.52, 0.11 - i * 0.013, 4, 3.8, x);
        noise(at, 127, 460, 2600, 0.061 - i * 0.009, 14, 4, x);
      }
      break;
    }
    case "splash":
    case "swim": {
      const splash = kind === "splash";
      noise(0, 355, 90, 759, 0.98, splash ? 3 : 80, 4, -0.23);
      noise(0, 565, 480, 5000, splash ? 0.83 : 0.47, splash ? 15 : 153, 3, 0.17);
      noise(splash ? 60 : 190, 433, 350, 2400, 0.43, 64, 3, 0.62);
      for (let j = 0; j < (splash ? 75 : 33); j++) {
        const t = rng();
        drop(
          12 + t * (splash ? 815 : 534),
          between(370, 1880),
          between(0.055, 0.21) * (1 - 0.72 * t),
          splash ? pan() : t * 1.8 - 0.9,
        );
      }
      break;
    }
    case "chop":
      wood(0, 1.35, -0.12);
      thump(0, 0.62);
      noise(0, 92, 1180, 7370, 1.12, 0.6, 5);
      noise(11, 197, 380, 1480, 0.56, 14, 4, 0.1);
      scatter(28, 275, 26, 3370, 0.25);
      wood(86, 0.23, 0.55);
      break;
    case "harvest":
      noise(0, 227, 630, 5100, 0.33, 24, 3);
      scatter(0, 276, 35, 6410, 0.19);
      tone(74, 132, 611 * detune, 192 * detune, 0.62, 2, 4);
      bell(133, 345, 987.77, 0.25, 0.23);
      bell(211, 342, 1318.51, 0.19, -0.2);
      break;
    case "coin":
      bell(0, 249, 987.77, 0.8, pan() * 0.22);
      bell(77, 536, 1318.51, 0.96, pan() * 0.22);
      noise(0, 20, 1800, 7410, 0.25);
      break;
    case "click":
      tone(0, 88, 1030 * detune, 579 * detune, 0.6, 0.87, 6);
      noise(0, 41, 1340, 6680, 0.71);
      tone(37, 76, 632 * detune, 541 * detune, 0.31, 0.52, 6);
      break;
    case "whoosh":
      for (let i = 0; i < 13; i++) {
        const t = i / 12,
          volume = Math.sin(t * Math.PI);
        noise(t * 294, 177, 150 + 440 * t, 790 + 2750 * volume, 0.53 * volume + 0.02, 40, 2.2, t * 1.8 - 0.9);
      }
      tone(105, 304, 231 * detune, 45 * detune, 0.23, 69, 2);
      break;
    case "hit":
      thump(0, 1);
      tone(0, 112, 260 * detune, 61 * detune, 0.69, 1, 4);
      noise(0, 71, 870, 5250, 0.95, 0.43);
      noise(14, 230, 260, 1240, 0.55, 2, 4);
      break;
    case "magic":
      noise(0, 1160, 1110, 5740, 0.16, 204, 3);
      for (const [i, f] of [523.25, 659.26, 783.99, 1174.66, 1318.51, 1567.98, 2093].entries()) {
        const x = pan(),
          gain = 0.54 - 0.045 * i;
        bell(i * 68, 763, f, gain, x);
        bell(i * 68 + 123, 663, f, gain * 0.24, -x);
      }
      break;
    case "thunder":
      noise(0, 440, 280, 5340, 0.65, 2, 6);
      noise(0, 3920, 36, 149, 0.88, 40, 4);
      for (let i = 0; i < 17; i++) {
        const t = rng();
        noise(
          2300 * t * t,
          between(370, 1640),
          34,
          between(92, 732) * (1 - t * 0.58),
          0.56 * (1 - t * 0.66),
          between(4, 98),
          5,
          pan(),
        );
      }
      break;
    case "rain":
      air(105, 745, 0.081, 1370);
      air(505, 6250, 0.061, 651);
      for (let t = 0; t < totalMs; t += between(1, 21)) {
        const side = pan();
        const gain = between(0.042, 0.31);
        noise(t, between(11, 74), 1030, between(3800, 10900), gain, 0.75, 4, side);
        const f = between(510, 2120);
        tone(t, between(8, 24), f, f * 1.14, gain * 0.43, 0.5, 4, side);
        if (rng() < 0.07) drop(t, between(820, 1890), 0.068, side);
      }
      break;
    case "wind":
    case "forest":
    case "birds": {
      const wind = kind === "wind",
        birds = kind === "birds";
      air(wind ? 43 : 91, wind ? 355 : 635, wind ? 0.105 : birds ? 0.029 : 0.059, 1510);
      air(738, wind ? 1950 : 4520, birds ? 0.018 : 0.024, 831);
      if (!birds) {
        for (let t = 0; t < totalMs; t += between(340, 1590)) {
          const low = between(128, 393);
          if (wind) whistle(t, between(1030, 2740), low, 0.099, pan());
          else {
            noise(t, between(1140, 2580), low, low * 1.7, 0.07, 564, 2, pan());
            scatter(t, 379, 35, 4270, 0.064);
          }
        }
      }
      if (!wind) {
        for (let t = 17; t < totalMs; t += birds ? between(535, 1610) : between(1370, 3810))
          song(t, between(1390, 2950), birds ? 0.36 : 0.197, pan());
      }
      break;
    }
    case "stream":
      air(135, 1050, 0.134, 535);
      air(920, 4270, 0.052, 370);
      for (let t = 0; t < totalMs; t += between(2, 32))
        drop(t, between(293, 1270), between(0.045, 0.137), pan());
      break;
    case "fire":
      air(44, 268, 0.17, 508);
      air(380, 3100, 0.053, 340);
      for (let t = 0; t < totalMs; t += between(19, 281)) {
        const side = pan(),
          gain = between(0.12, 0.56);
        noise(t, between(14, 74), 840, 6570, gain, 0.5, 6, side);
        noise(t, between(37, 128), 91, 634, gain * 0.65, 0.8, 6, side);
        if (rng() < 0.37) scatter(t, 124, 9, 4830, gain * 0.41);
      }
      break;
    case "crickets":
      air(442, 3370, 0.022, 520);
      for (const side of [-0.65, 0.17, 0.81]) {
        const f = between(3430, 4860);
        for (let t = between(0, 279); t < totalMs; t += between(260, 685)) {
          const count = between(2, 6),
            base = f * between(0.97, 1.03),
            gap = between(18, 34);
          for (let j = 0; j < count; j++)
            tone(
              t + gap * j,
              gap * 0.84,
              base,
              base * 1.053,
              side === 0.17 ? 0.16 : 0.051,
              4,
              0.78,
              side,
              0.007,
            );
        }
      }
      break;
  }

  // Place the seam on a shallow slope in both channels. The search only
  // moves a continuous background, never a timed action.
  let first = 0,
    best = Infinity;
  for (let offset = 0; offset < search; offset++) {
    const i = n + offset;
    const slope = Math.max(Math.abs(left[i] - left[i - 1]), Math.abs(right[i] - right[i - 1]));
    if (slope < best) {
      first = offset;
      best = slope;
    }
  }
  // Continue the scene past the wrap point. Blend that continuation into
  // the head with an equal-power crossfade, preserving the noise floor.
  for (let i = 0; i < overlap; i++) {
    const j = i + first;
    const angle = (Math.PI * 0.5 * i) / overlap;
    const a = Math.sin(angle),
      b = Math.cos(angle);
    left[j] = a * left[j] + b * left[n + j];
    right[j] = a * right[j] + b * right[n + j];
  }
  const end = first + n;
  const fadeIn = Math.min(n / 4, frames(ambient ? 54 : 0.5)),
    fadeOut = Math.min(n / 3, frames(ambient ? 112 : 15));
  let peak = 0,
    power = 0;
  for (let i = first; i < end; i++) {
    const level = overlap ? 1 : Math.min(1, i / fadeIn, (n - 1 - i) / fadeOut);
    left[i] *= level;
    right[i] *= level;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    power += left[i] * left[i] + right[i] * right[i];
  }
  const rms = Math.sqrt(power / (2 * n));
  const gain = Math.min(0.84 / Math.max(1e-8, peak), 0.128 / Math.max(1e-8, rms));
  for (let i = first; i < end; i++) {
    left[i] *= gain;
    right[i] *= gain;
  }
  return { left: left.subarray(first, end), right: right.subarray(first, end) };
}
