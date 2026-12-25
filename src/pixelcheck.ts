import { core } from "./core.js";
import type { Raster } from "./pixels.js";
import type { Point } from "./bones.js";

const priorities = [
  "flicker",
  "gap",
  "stairs",
  "thickness",
  "banding",
  "shade",
  "isolated",
  "cluster",
] as const;
type Kind = (typeof priorities)[number];
export type PixelIssue = { kind: Kind; frame: number; at: Point };
export function scanPixels(frames: Raster[], limit: number) {
  const report = core.scanPixels(frames, limit);
  const counts = Object.fromEntries(priorities.map((kind, i) => [kind, report.counts[i]])) as Record<
    Kind,
    number
  >;
  const findings = report.findings.map(([id, frame, x, y]): PixelIssue => ({
    kind: priorities[id],
    frame,
    at: [x, y],
  }));
  return { counts, findings };
}
