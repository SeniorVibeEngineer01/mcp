import { createRequire } from "node:module";
import type { Raster } from "./pixels.js";

type Dot = { x: number; y: number; color: string };

// Synchronous calls borrow typed arrays only for their duration. Never pass
// shared buffers, getters, or overlapping source and destination views.
interface Core {
  motionCost(
    track: Float64Array,
    base: Float64Array | undefined,
    times: number[],
    weights: number[],
    seam: number,
    speed: number,
  ): { total: number; rough: [number, number, number][] };
  bridgeTimes(hold: number, durations: number[], linear: boolean): number[];
  blendTrack(mode: string, weights: number[], a: number[][], b: number[][], context: number[][]): number[][];
  accents(img: Raster): { at: [number, number]; score: number }[];
  markPixels(out: Raster, source?: Raster, color?: number): void;
  labelHits(img: Raster, labels: number[]): [number, number][][];
  overlapMask(img: Raster, occupied: Uint8Array): boolean;
  faceCoverage(mask: Raster, ids: Uint8Array, eyes: number[][]): [number, number, number][];
  tileBounds(img: Raster): [number, number, number, number, number];
  sheetCell(out: Raster, src: Raster, placement: number[], guides: number[], silhouette: boolean): void;
  cameraTrack(durations: number[], keys: number[][], mode: string): { x: number; y: number; zoom: number }[];
  actorPath(n: number, x: number, y: number, path: number[][]): [number, number][];
  sceneClock(
    scene: number[],
    source: number[],
    offset: number,
    cycles?: number,
  ): { frames: number[]; continued: number; fit: number; cycles?: number };
  footSlip(
    rows: number[][],
    ground: number,
  ): { contacts: number; slip: number[]; maxSlip: number; vertical: number[]; lockMiss: number[] };
  gait(input: string): string;
  hipShift(frame: number, legs: number[][]): number;
  skeleton(input: string): string;
  compact(path: number[][], durations: number[]): number[][];
  closestPair(data: number[]): [[number, number, number], [number, number, number]];
  penetration(input: string, upper: boolean): number;
  contacts(input: string): string;
  jumps(
    input: string,
    durations: number[],
    upper: number,
    lower: number,
    leg: boolean,
    ratio: number,
  ): string;
  spring(
    guide: number[][],
    durations: number[],
    options: number[],
    repeat: boolean,
  ): { angles: number[]; stops: number; residual: number };
  particles(
    img: Raster,
    ramp: number[],
    options: import("./model.js").Effect & {
      period: number;
      density: number;
      x: number;
      y: number;
      zoom: number;
      elapsed: number;
      span: number;
      frames: number;
      local: boolean;
    },
  ): void;
  illuminate(
    img: Raster,
    materials: {
      base: number[];
      lit: number[];
      lights: import("./lighting.js").Emitter[];
      rim: number;
      response: number;
    }[],
  ): void;
  deform(out: Raster, layer: Raster, pose: number[], anchor: number[] | undefined, pins: number[]): number;
  smear(img: Raster, path: number[], colors: number[], width: number): number;
  planTiming(
    width: number,
    height: number,
    ms: number,
    gait: boolean,
    wanted?: number,
    fps?: number,
  ): {
    frames: number;
    durationMs: number;
    fps: number;
    minFrames: number;
    maxFrames: number;
    durations: number[];
  };
  travel(speed: number, from: number, to: number, n: number): number;
  sample(
    durations: number[],
    frame: number,
    path: number[][],
    mode: string,
    fk: boolean,
    depthAngle?: number,
    curves?: string,
  ): number[];
  simulate(input: string): string;
  FrameBank: new (limit: number) => {
    release(): void;
    save(key: string, img: Raster, clipped: number, sources: string[]): void;
    load(key: string, img: Raster): { clipped: number; sources: string[] } | null;
  };
  projectChain(
    values: number[],
    fk: boolean,
    left: boolean,
    exact: boolean,
    upper: number,
    lower: number,
    spatial?: number[],
  ): {
    pose: ReturnType<Core["planar"]>;
    projection?: { upper: number; lower: number; adjusted?: boolean };
    depth?: import("./depth.js").DepthState & { flex: number };
  };
  spatialFlex(u: number, v: number, angle: number): number;
  planarRange(
    u: number,
    v: number,
    lo: number,
    hi: number,
    min: number,
    max: number,
  ): [number, number] | null;
  planar(
    values: number[],
    fk: boolean,
    left: boolean,
    conflict: boolean,
    projected: boolean,
  ): {
    joint: [number, number];
    end: [number, number];
    miss: number;
    bend: number;
    limited: boolean;
    eased: boolean;
  };
  shoulder(
    x: number,
    y: number,
    tx: number,
    ty: number,
    angle: number,
    reach: number,
    amount: number,
  ): [number, number];
  spatial(input: string): {
    joint: [number, number, number];
    end: [number, number, number];
    miss: number;
    limited: boolean;
    conflict: boolean;
    avoided: number[];
    adjusted: boolean;
    constrained: boolean;
    tilt: [number, number];
    bend: number;
    projection: [number, number];
  };
  RotationPlan: new (angles: number[]) => {
    rotate(out: Raster, src: Raster, frame: number, placement: number[], protect: number[]): number;
  };
  drawLimb(
    img: Raster,
    chain: number[],
    colors: number[],
    dots: number[],
    depths?: Float64Array,
    z?: number[],
  ): number;
  tipPixels(grid: string): Dot[];
  handPixels(grid: string, ox: number, oy: number, angle: number): Dot[];
  poseBoot(
    tip: string,
    colors: string,
    pad: number,
    right: boolean,
    angle: number,
  ): { foot: import("./feet.js").FootPose; pixels: Dot[] };
  rollCycle(phase: number, n: number, stance: number, running: boolean, direction: number): number;
  analyze(frames: Raster[]): {
    colors: number;
    empty: number[];
    duplicates: number[];
    jumps: number[];
    rare: number[];
    changes: number[];
  };
  areas(
    image: Raster,
    x: number,
    y: number,
    w: number,
    h: number,
    colors: number[],
  ): { n: number; sx: number; sy: number; left: number; top: number; right: number; bottom: number }[];
  connected(img: Raster, chain: number[], hand?: number[]): boolean;
  footContact(
    img: Raster,
    x: number,
    y: number,
    floor: number,
    side: number,
    down: number,
    pivot?: number,
  ): { sole: number; contact: boolean };
  eyeCandidates(img: Raster): [number, number][];
  scanPixels(
    frames: Raster[],
    limit: number,
  ): { counts: number[]; findings: [number, number, number, number][] };
  previewCell(
    out: Raster,
    img: Raster,
    cell: {
      x: number;
      y: number;
      w: number;
      h: number;
      dx: number;
      dy: number;
      scale: number;
      border: number;
    },
    prev?: Raster,
    next?: Raster,
  ): void;
  cameraBlit(
    out: Raster,
    src: Raster,
    view: { dx: number; dy: number; flip: boolean; zoom: number; tileX: boolean; tileY: boolean },
    srcDepth?: Float64Array,
    depth?: Float64Array,
  ): void;
  depthColor(z: number): number;
  depthBlit(
    out: Raster,
    src: Raster,
    z: Float64Array,
    base: number,
    diagnostic: boolean,
    values?: Float64Array,
    labels?: Raster,
  ): void;
  projectPlane(out: Raster, src: Raster, z: Float64Array, transform: number[]): number;
  png(img: Raster, preview: boolean): Buffer;
  gif(frames: { image: Raster; delay: number; dispose: number }[]): Buffer;
  pixelAbi(): number;
  motionAbi(): number;
  searchMotion(input: string): string;
  paint(out: Raster, keys: string, colors: number[], commands: string[]): number;
  drawLine(out: Raster, color: number, x: number, y: number, u: number, v: number): number;
  blit(out: Raster, src: Raster, x: number, y: number, flip: boolean): number;
  crop(out: Raster, src: Raster, x: number, y: number): void;
  rotate(out: Raster, src: Raster, degrees: number, px: number, py: number, x: number, y: number): number;
  pixelDifference(a: Raster, b: Raster): number;
}

function loadCore(): Core {
  const require = createRequire(import.meta.url);
  try {
    const version: string = require("../native/current.json");
    if (!/^[a-f0-9]{24}$/.test(version)) throw Error("Invalid native build manifest");
    const core: Core = require("../native/" + version + "/pixelart-motion.node");
    if (core.pixelAbi() !== 1 || core.motionAbi() !== 1) throw Error("Incompatible pixelart ABI");
    return core;
  } catch (cause) {
    throw Error("Cannot load pixelart. Run npm run build with Rust and Cargo installed.", { cause });
  }
}
export const core = loadCore();
