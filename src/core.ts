import { createRequire } from "node:module";
import type { Raster } from "./pixels.js";

// Synchronous calls borrow typed arrays only for their duration. Never pass
// shared buffers, getters, or overlapping source and destination views.
interface Core {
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
