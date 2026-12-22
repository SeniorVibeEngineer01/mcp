import { rad } from "./bones.js";
import type { Limb } from "./model.js";

type Dot = { x: number; y: number; color: string };
export type FootPose = {
  angle: number;
  pivot: "heel" | "flat" | "ball" | "toe";
  pivotX: number;
  // Ankle displacement from the same footprint with a flat sole.
  shift: number;
  down: number;
  side: number;
};

export function tipPixels(tip: string): Dot[] {
  const rows = tip.split("/"),
    x0 = Math.max(...rows.map((r) => r.length)) >> 1,
    y0 = rows.length >> 1;
  return rows.flatMap((row, j) =>
    Array.from(row, (color, i) => ({ x: i - x0, y: j - y0, color })).filter((c) => c.color !== "."),
  );
}

export function tipRadius(def: Limb) {
  return Math.floor((def.taper?.[2] ?? def.width) / 2);
}

export function soleOffset(def: Limb) {
  return Math.max(tipRadius(def), ...tipPixels(def.tip ?? "X").map((c) => c.y));
}

// When no boot was drawn, provide a small foot with a toe only for rolled clips.
function shoe(def: Limb, direction: number): Dot[] {
  const dots = def.tip ? tipPixels(def.tip) : [];
  if (dots.length && dots.some((p) => p.x !== dots[0].x)) return dots;
  const size = tipRadius(def);
  const base: Dot[] = [];
  for (let x = -size; x <= size + 1; x++)
    for (let y = 0; y <= size; y++)
      base.push({ x: x * direction, y, color: def.colors[y === size || x === size + 1 ? 0 : 2] });
  return base.concat(dots);
}

// Work in forward coordinates with the flat ankle at the origin. On heel strike
// the whole boot pivots. On push-off the forefoot stays planted while the ankle
// rises, then the forefoot itself rolls around the toes. Round only after both
// rotations so that a supporting pixel stays exactly on the same world column.
function poseBoot(def: Limb, angle: number) {
  const direction = def.bend === "right" ? 1 : -1;
  const dots = shoe(def, direction);
  const pad = tipRadius(def);
  const bottom = Math.max(...dots.map((p) => p.y));
  const sole = dots.filter((p) => p.y === bottom).map((p) => p.x * direction);
  const heel = Math.min(...sole);
  const toe = Math.max(...sole);
  const ball = toe - Math.round((toe - heel) / 3);
  const pitch = angle * direction;
  const pivot = pitch < 0 ? "heel" : pitch === 0 ? "flat" : pitch <= 26 ? "ball" : "toe";
  const floor = Math.max(pad, bottom);
  const lift = Math.min(pitch, 26) * rad;
  const push = Math.max(0, pitch - 26) * rad;
  const center = pitch < 0 ? heel : ball;
  function move(x: number, y: number) {
    const u = x * direction;
    const t = pitch > 0 && u > ball ? 0 : lift;
    const a = center + Math.cos(t) * (u - center) - Math.sin(t) * (y - floor) - toe;
    const b = Math.sin(t) * (u - center) + Math.cos(t) * (y - floor);
    return {
      x: toe + Math.cos(push) * a - Math.sin(push) * b,
      y: floor + Math.sin(push) * a + Math.cos(push) * b,
      turn: t + push,
    };
  }
  const ankle = move(0, 0);
  const shift = direction * Math.round(ankle.x),
    down = Math.max(pad, floor - Math.round(ankle.y));
  const pixels = new Map<number, Dot>();
  for (const p of dots) {
    const q = move(p.x, p.y + floor - bottom);
    // Test the four closest destination centers against the rotated texel.
    // Center-only forward rounding can leave pinholes in an otherwise solid boot.
    const c = Math.cos(q.turn),
      s = Math.sin(q.turn);
    let hits = 0;
    function stamp(x: number, y: number) {
      const pixel = { x: direction * x - shift, y: Math.min(floor, y) - floor + down, color: p.color };
      pixels.set(pixel.y * 4096 + pixel.x, pixel);
      hits++;
    }
    for (let x = Math.floor(q.x); x <= Math.ceil(q.x); x++)
      for (let y = Math.floor(q.y); y <= Math.ceil(q.y); y++) {
        const dx = x - q.x,
          dy = y - q.y;
        if (Math.abs(c * dx + s * dy) <= 0.5 && Math.abs(c * dy - s * dx) <= 0.5) stamp(x, y);
      }
    if (!hits) stamp(Math.round(q.x), Math.round(q.y));
  }
  // A rounded boot or a custom tip with holes may have no pixel at the exact
  // fulcrum. Use an actual point of the supporting edge, never a floating pin.
  const support = Array.from(pixels.values()).filter((v) => v.y === down);
  const desired = direction * (pitch < 0 ? heel : pitch > 26 ? toe : pitch > 0 ? ball : 0) - shift;
  const pivotX = support.length
    ? support.reduce((best, dot) => (Math.abs(dot.x - desired) < Math.abs(best.x - desired) ? dot : best)).x
    : 0;
  const foot: FootPose = {
    angle,
    pivot,
    pivotX,
    shift,
    down,
    side: Math.max(pad, ...Array.from(pixels.values(), (v) => Math.abs(v.x))),
  };
  return { foot, pixels: Array.from(pixels.values()) };
}

// The pose resolver, renderer, skeleton preview and analysis request the same
// geometry. Cache by definition, invalidating when editing a rig in memory.
type Boot = ReturnType<typeof poseBoot>;
const boots = new WeakMap<Limb, { style: string; poses: Map<number, Boot> }>();
function boot(def: Limb, angle: number) {
  let state = boots.get(def);
  const style = [tipRadius(def), def.colors, def.bend, def.tip].join(":");
  if (!state || style !== state.style) {
    state = { style, poses: new Map() };
    boots.set(def, state);
  }
  let value = state.poses.get(angle);
  if (!value) {
    value = poseBoot(def, angle);
    if (state.poses.size >= 32) state.poses.clear();
    state.poses.set(angle, value);
  }
  return value;
}
export const rolledFoot = (def: Limb, degrees: number) => boot(def, degrees).foot;
export const footPixels = (def: Limb, pose: FootPose) => boot(def, pose.angle).pixels;

export function rollCycle(phase: number, n: number, stance: number, running: boolean, direction: number) {
  const strike = running ? -11 : -20,
    release = running ? 54 : 42;
  if (phase < stance) {
    const t = phase / (stance - 1);
    const degrees = t < 0.2 ? strike * (1 - t / 0.2) : t < 0.55 ? 0 : release * ((t - 0.55) / 0.45);
    return direction * Math.round(degrees);
  }
  const t = (phase - stance + 1) / (n - stance + 1);
  // Keep the toes trailing briefly after take-off, lead with the heel on return.
  const degrees = release + (strike - release) * t * t * (3 - 2 * t) + 14 * Math.sin(2 * Math.PI * t);
  return direction * Math.round(degrees);
}
