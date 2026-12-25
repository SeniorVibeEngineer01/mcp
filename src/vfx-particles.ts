import { core } from "./core.js";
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
  const [x, y] = screenPoint(view, origin);
  core.particles(img, ramp, {
    ...e,
    period,
    density: baseCount,
    x,
    y,
    zoom: view?.zoom ?? 1,
    elapsed,
    span,
    frames,
    local: e.radius !== undefined || e.actor !== undefined || !!e.bone || !!e.limb,
  });
}
