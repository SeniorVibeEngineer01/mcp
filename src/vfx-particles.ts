import type { Effect } from "./model.js";
import type { Point } from "./bones.js";
import { rgba, type Palette, type Raster } from "./pixels.js";
import { screenPoint, type CameraFrame } from "./camera.js";

// Nominal cycle in milliseconds (0 means one burst), particle count, dark-to-light ramp.
const presets: Record<Effect["kind"], [number, number, ...string[]]> = {
  rain: [700, 38, "49668a", "729ac0", "a6d9e8", "e4faff"],
  snow: [3400, 27, "849cb9", "b6cee0", "def2ff", "ffffff"],
  leaves: [2900, 10, "8b5334", "bd6831", "ea953f", "ffcc63"],
  fog: [6800, 12, "637c92", "89a5b3", "acc4ca", "d9e2d9"],
  fireflies: [3800, 10, "5b883b", "b3ca43", "f2ef67", "ffffbf"],
  fire: [540, 7, "b63229", "eb5727", "ff9d38", "ffdb52", "fff5b4"],
  smoke: [1900, 6, "565565", "797786", "aaa59e", "c6c0b1"],
  sparks: [850, 9, "b73c20", "ed7128", "ffb639", "fff2a1"],
  splash: [0, 12, "31749b", "4baada", "91dcf1", "eafcff"],
  ripple: [0, 2, "326998", "489fc2", "82d2e7", "dbfcff"],
  dust: [0, 9, "805243", "ab7959", "ceb184", "edd49d"],
  impact: [0, 9, "bd452b", "f97627", "ffcb44", "fff8c6"],
  magic: [0, 14, "7052b5", "b589ee", "74e2ef", "ecffff"],
};

export const isBurst = (kind: Effect["kind"]) => presets[kind][0] === 0;
const TAU = Math.PI * 2;
const threshold = [0.125, 0.625, 0.875, 0.375];
const wrap = (x: number) => x - Math.floor(x);
const clamp = (x: number) => Math.max(0, Math.min(1, x));

// Address random values by particle and property, so hiding one doesn't move the others.
function noise(seed: number, id: number, lane = 0) {
  let x = seed ^ Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(lane + 1, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function brush(img: Raster, origin: Point, ramp: number[], view?: CameraFrame) {
  const [cx, cy] = screenPoint(view, origin),
    size = view?.zoom ?? 1;
  // Effects may enter and leave through the canvas border. Clip analytically so
  // intended weather doesn't trigger the diagnostics for cropped sprite artwork.
  const dot = (x: number, y: number, light: number) => {
    const u = cx + size * Math.round(x),
      v = cy + size * Math.round(y);
    if (u >= img.w || v >= img.h || u + size <= 0 || v + size <= 0) return;
    const color = ramp[Math.round(clamp(light) * (ramp.length - 1))];
    if (size === 1) img.set(u, v, color);
    else
      for (let j = Math.max(v, 0); j < Math.min(img.h, v + size); j++)
        for (let i = Math.max(u, 0); i < Math.min(img.w, u + size); i++) img.set(i, j, color);
  };
  function streak(x: number, y: number, dx: number, dy: number, light: number) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
    for (let i = steps; i >= 0; i--) {
      const t = i / steps;
      dot(x + t * dx, y + t * dy, light - 0.45 * t);
    }
  }
  function star(x: number, y: number, light: number) {
    if (light > 0.72)
      for (const d of [-1, 1]) {
        dot(x + d, y, light - 0.42);
        dot(x, y + d, light - 0.42);
        if (light > 0.95) dot(x, y + 2 * d, light - 0.64);
      }
    dot(x, y, light);
  }
  // An opaque, shaded cluster with ordered dithering instead of partial alpha.
  function puff(x: number, y: number, rx: number, ry: number, light: number, coverage: number) {
    rx = Math.max(0.7, rx);
    ry = Math.max(0.7, ry);
    const cx = Math.round(x),
      cy = Math.round(y);
    for (let j = -Math.floor(ry); j <= ry; j++) {
      const width = Math.floor(rx * Math.sqrt(Math.max(0, 1 - (j / ry) ** 2)));
      for (let i = -width; i <= width; i++) {
        const dither = threshold[(i & 1) + 2 * (j & 1)];
        if (dither <= coverage) dot(cx + i, cy + j, light - (0.14 * i) / rx - (0.22 * j) / ry);
      }
    }
  }
  function ring(radius: number, aspect: number, light: number, broken: number, dx = 0) {
    const steps = Math.ceil(TAU * Math.max(1, radius));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * TAU;
      if (Math.cos(a * 6 + 0.35) < broken * 2 - 1) continue;
      dot(dx + Math.cos(a) * radius, Math.sin(a) * radius * aspect, light + Math.sin(a) * 0.16);
    }
  }
  return { dot, star, streak, puff, ring };
}

export function paintParticles(
  img: Raster,
  palette: Palette,
  e: Effect,
  origin: Point,
  elapsed: number,
  span: number,
  frames: number,
  view?: CameraFrame,
) {
  const [period, baseCount, ...colors] = presets[e.kind];
  const ramp = (e.colors ? [...e.colors].map((c) => palette[c]) : colors).map(rgba);
  const { dot, star, streak, puff, ring } = brush(img, origin, ramp, view);
  const cycles =
    e.cycles ?? (period ? Math.max(1, Math.min(Math.floor(frames / 4), Math.round(span / period))) : 1);
  // Integer time modulo gives exactly the same raster on repeated beats.
  const t = ((elapsed * cycles) % span) / span,
    angle = TAU * t;
  const seed = e.seed ?? [...e.id].reduce((s, c) => (Math.imul(s, 31) + c.charCodeAt(0)) | 0, 0);
  const random = (i: number, lane = 0) => noise(seed, i, lane);
  const kind = e.kind;
  const radius =
    e.radius ??
    Math.max(5, Math.min(24, Math.round(Math.min(img.w, img.h) * (kind === "smoke" ? 0.32 : 0.2))));
  const wind = e.wind ?? 0;
  let count = e.count ?? baseCount;

  if (kind === "rain" || kind === "snow" || kind === "leaves" || kind === "fog" || kind === "fireflies") {
    const local = e.radius !== undefined || e.actor !== undefined || e.bone || e.limb;
    const w = local ? 2 * radius + 1 : img.w,
      h = local ? 2 * radius + 1 : img.h;
    if (e.count === undefined)
      count = Math.max(3, Math.min(256, Math.round((baseCount * Math.sqrt(w * h)) / 64)));
    for (let i = 0; i < count; i++) {
      const age = wrap(t + (i + random(i, 1)) / count),
        phase = TAU * age;
      const depth = random(i, 2),
        offset = random(i, 3) * TAU;
      const x0 = random(i) * w - (w >> 1);
      const arc = Math.sin(phase + offset);
      if (kind === "fireflies") {
        const x = x0 + arc * (w * 0.045) + wind * Math.sin(angle) * 0.5;
        const y = (random(i, 4) - 0.5) * h * 0.9 + Math.cos(phase * 2 + offset) * h * 0.055;
        const light = 0.16 + 0.84 * (0.5 + 0.5 * Math.cos(phase * 2 + offset)) ** 2;
        star(x, y, light);
        continue;
      }
      if (kind === "fog") {
        // Keep wisps on related horizontal bands, with longer, thinner tails.
        const size = Math.max(2, Math.min(24, w * (0.11 + depth * 0.13)));
        const drift = e.wind ?? Math.ceil(w / 4);
        const x = x0 + Math.sin(phase) * drift * 0.5;
        const lanes = Math.max(1, Math.round(count / 3));
        const y = (((i % lanes) + 0.5) / lanes - 0.5) * h * 0.66 + Math.cos(phase + offset) * 2;
        const light = 0.16 + 0.4 * depth;
        puff(x, y, size, 1 + depth * 1.6, light, 0.36 + 0.17 * arc);
        puff(x + size * 0.48, y - 1, size * 0.54, 0.8, light + 0.22, 0.64);
        streak(x, y + 1, -size * 1.35, 0, light + 0.22);
        continue;
      }
      const dx = e.wind ?? (kind === "rain" ? -Math.round(h * 0.19) : 0);
      const x = wrap((x0 + (w >> 1) + dx * (age - 0.5)) / w) * w - (w >> 1);
      const length = kind === "rain" ? Math.max(1, Math.round(1 + depth * 3)) : 2;
      const y = age * (h + length + 2) - (h >> 1) - 1;
      if (kind === "rain") {
        streak(x, y, (-dx * length) / (h + length + 2), -length, 0.44 + depth * 0.5);
      } else if (kind === "snow") {
        star(x + arc * 2, y, 0.39 + depth * 0.47 + 0.1 * Math.sin(phase * 3));
      } else {
        const u = x + arc * Math.min(6, w * 0.14),
          v = y + Math.cos(phase * 2 + offset);
        const tilt = Math.round(Math.sin(phase * 3 + offset));
        dot(u - 1, v + tilt, 0.05);
        dot(u, v, 0.65 + 0.25 * arc);
        dot(u + 1, v - tilt, 0.9);
        if (tilt) dot(u, v + 1, 0.28);
      }
    }
    return;
  }
  if (kind === "fire") {
    // Three overlapping, tapering tongues share the same expanding base.
    for (const side of [-1, 1, 0]) {
      const phase = angle + random(side + 1) * TAU;
      const height = Math.round(radius * (side ? 0.53 : 0.87) * (1 + 0.16 * Math.sin(phase)));
      for (let j = height; j >= 0; j--) {
        const q = j / Math.max(1, height);
        const center =
          side * radius * (0.2 - 0.12 * q) + wind * q * q + radius * 0.13 * q * Math.sin(phase - 6 * q);
        const half =
          radius * (side ? 0.14 : 0.23) * (1 - q * q) * (0.88 + 0.12 * Math.sin(phase * 2 + 5 * q));
        for (let x = -Math.round(half); x <= Math.round(half); x++) {
          const edge = Math.abs(x) / (half + 0.6);
          dot(center + x, -j, 0.98 - 0.63 * q - 0.52 * edge - (side ? 0.25 : 0));
        }
      }
    }
  }
  if (kind === "fire" || kind === "sparks" || kind === "smoke") {
    for (let i = 0; i < count; i++) {
      const age = wrap(t + (i + random(i)) / count);
      const amplitude = random(i, 1) - 0.5,
        depth = random(i, 2);
      const drift = wind * age + Math.sin(age * 7 + random(i, 3) * TAU) * radius * 0.09;
      if (kind === "smoke") {
        const size = Math.min(6, radius * (0.08 + age * 0.16));
        puff(
          drift + amplitude * age * radius * 0.4,
          -age * radius,
          size,
          size * 0.86,
          0.24 + age * 0.5,
          1 - age * age,
        );
      } else {
        const fire = kind === "fire";
        const x = drift + amplitude * radius * (fire ? 0.6 : 1.55) * Math.sqrt(age);
        const y =
          -radius * (fire ? 0.4 + age * (0.55 + depth * 0.42) : age * (1.9 + depth) - age * age * 1.6);
        if (fire) dot(x, y, 0.9 - age * 0.85);
        else streak(x, y, -x * 0.11, (0.57 - age) * 3, 1 - age * 0.9);
      }
    }
    return;
  }

  // Bursts start on the contact frame. Keep the impulse visible even on short clips.
  const spread = t * (2 - t),
    shift = wind * t;
  if (kind === "ripple" || kind === "splash") {
    const waves = kind === "ripple" ? count : 2;
    for (let i = 0; i < waves; i++) {
      const phase = t - (i / waves) * 0.48;
      if (phase < 0) break;
      const r = 1 + (radius - 1) * phase * (2 - phase);
      ring(r, 0.32, 0.93 - 0.62 * phase, 0.1 + 0.8 * phase * phase, shift);
    }
    if (kind === "ripple") return;
    // A solid crown opens and falls away before the airborne droplets land.
    if (t < 0.44) {
      const u = (t + 0.08) / 0.52;
      const height = Math.round(radius * 2.15 * u * (1 - u));
      for (const side of [-1, 1]) {
        for (let y = 0; y <= height; y++) {
          const v = y / Math.max(1, height);
          const x = shift + side * radius * (0.1 + 0.23 * u + v * v * 0.19);
          streak(x, -y, -side * radius * 0.13 * (1 - v), 0, 0.65 + 0.34 * v);
        }
      }
    }
  }
  if (kind === "impact" || kind === "magic") {
    if (t < 0.24) star(shift, 0, 1);
    if (kind === "magic") ring(1 + spread * radius * 0.75, 1, 0.85 - t * 0.65, 0.04 + t * 0.83, shift);
  }
  for (let i = 0; i < count; i++) {
    const depth = random(i, 1),
      side = i % 2 ? -1 : 1;
    const a = (TAU * (i + random(i) * 0.7)) / count;
    if (kind === "splash") {
      const u = (t + 0.05) * (1 + depth * 0.55);
      if (u >= 1) continue;
      const x = shift + side * radius * (0.14 + random(i, 3) * 0.81) * u;
      const y = -4 * radius * (0.3 + random(i, 4) * 0.6) * u * (1 - u);
      streak(x, y, -side * 0.5, (0.5 - u) * 3, 1 - 0.5 * u);
    } else if (kind === "dust") {
      const x = shift + side * radius * (0.15 + depth * 0.7) * (0.07 + spread);
      const y = -radius * (0.1 + random(i) * 0.36) * Math.sin(t * 2.35);
      const size = Math.min(7, radius * (0.06 + 0.17 * Math.sin(Math.PI * t)));
      puff(x, y, size, size * (0.57 + random(i, 2) * 0.36), 0.38 + depth * 0.4, 1 - t * t);
    } else {
      const theta = a + (kind === "magic" ? t * 2.5 : 0);
      const dx = Math.cos(theta),
        dy = Math.sin(theta);
      const r = radius * (0.62 + 0.38 * depth) * (0.14 + 0.86 * spread);
      const x = shift + dx * r,
        y = dy * r;
      if (kind === "magic") {
        star(x, y, 0.5 + 0.5 * Math.cos(angle * 2 + a));
      } else {
        const len = radius * (0.26 + depth * 0.21) * (1 - t);
        streak(x, y, dx * len, dy * len, 1 - t * 0.75);
      }
    }
  }
}
