import { core } from "./core.js";
import { Raster } from "./pixels.js";
import type { Point } from "./bones.js";

export class StableRotation {
  private readonly plan;
  constructor(angles: number[]) {
    this.plan = new core.RotationPlan(angles);
  }
  rotate(src: Raster, frame: number, pivot: Point, dx = 0, dy = 0, protect: Point[] = []) {
    const out = new Raster(src.w, src.h);
    out.clipped = src.clipped + this.plan.rotate(out, src, frame, [...pivot, dx, dy], protect.flat());
    return out;
  }
}
