import type { Raster } from "./pixels.js";
import { clip, type Project } from "./model.js";
import { Renderer } from "./render.js";

export function pixelDifference(left: Raster, right: Raster) {
  if (left.w !== right.w || left.h !== right.h) throw Error("Compare canvases of the same size");
  let changed = 0;
  for (let i = 0; i < left.data.length; i++) if (left.data[i] !== right.data[i]) changed++;
  return changed;
}

// Scan frame pairs one at a time. Report timing even when all pixels are identical.
export function compareClips(
  load: (id: string) => Project,
  before: Project,
  oldKey: string,
  after: Project,
  key: string,
  loadBefore: (id: string) => Project = load,
) {
  const old = clip(before, oldKey).durations,
    current = clip(after, key).durations;
  const r1 = new Renderer(loadBefore),
    r2 = new Renderer(load);
  const changes: {
    frame: number;
    pixels: number;
    timing?: [number | null, number | null];
    clipped?: [number, number];
  }[] = [];
  let changedPixels = 0;
  for (let i = 0; i < Math.max(old.length, current.length); i++) {
    const a = old[i] !== undefined ? r1.frame(before, oldKey, i) : undefined;
    const b = current[i] !== undefined ? r2.frame(after, key, i) : undefined;
    const pixels = a && b ? pixelDifference(a, b) : (a ?? b)!.data.length;
    const left = a?.clipped ?? 0,
      right = b?.clipped ?? 0;
    changedPixels += pixels;
    if (pixels || left !== right || old[i] !== current[i])
      changes.push({
        frame: i,
        pixels,
        ...(old[i] !== current[i]
          ? { timing: [old[i] ?? null, current[i] ?? null] as [number | null, number | null] }
          : {}),
        ...(left !== right ? { clipped: [left, right] as [number, number] } : {}),
      });
  }
  return {
    identical: !changes.length,
    frames: current.length,
    previousFrames: old.length,
    changedPixels,
    changedFrames: changes.length,
    timingChanges: changes.filter((c) => c.timing).length,
    firstDifference: changes[0]?.frame ?? null,
    changes,
  };
}
