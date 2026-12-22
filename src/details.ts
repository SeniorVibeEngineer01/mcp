import { z } from "zod";
import { clip, index, name, point, type Project } from "./model.js";
import type { Point } from "./bones.js";
import type { Renderer } from "./render.js";
import { Raster, rgba } from "./pixels.js";
import { png } from "./export.js";
import { detailTargets, trackDetails, type Sample } from "./detail-track.js";
import { scanPixels, type PixelIssue } from "./pixelcheck.js";

export const detailOptions = {
  details: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(64),
        layer: name,
        at: point.describe(
          "A source pixel [x,y] on the layer before deformation, rotation and scene placement.",
        ),
        actor: z
          .int()
          .min(0)
          .max(15)
          .optional()
          .describe("Zero-based scene actor. Omit for a layer in the project."),
        ignore: z
          .array(index)
          .max(180)
          .optional()
          .describe("Expected absence, e.g. closed eyelids, in zero-based clip frames."),
      }),
    )
    .max(16)
    .optional(),
  auto: z
    .boolean()
    .optional()
    .describe("Include protected pixels and rare high-contrast marks. Default on when details is empty."),
  layer: name
    .optional()
    .describe("Check clusters on this project layer alone. Named details still use the full composite."),
  limit: z.int().min(1).max(12).optional().describe("Max examples with crops, default 6."),
  crops: z
    .boolean()
    .optional()
    .describe(
      "One sheet with enlarged before, first affected and after frames in finding order. Default true.",
    ),
};
const options = z.object(detailOptions);
type Options = z.infer<typeof options>;
type Rows = ReturnType<typeof trackDetails>["rows"];
type Problem = {
  kind: "occluded" | "lost" | "erased" | "missing" | "clipped";
  frame: number;
  end: number;
  at: Point;
  detail: string;
  by?: string;
};
type Issue = Problem | PixelIssue;

function summarize(rows: Rows) {
  const issues: Problem[] = [];
  const details = rows.map(({ target, samples }) => {
    const counts: Partial<Record<Sample["state"], number>> = {};
    const spans: { state: Sample["state"]; start: number; end: number; by?: string }[] = [];
    for (let i = 0; i < samples.length;) {
      const { state, by, at } = samples[i];
      let end = i;
      while (end + 1 < samples.length && samples[end + 1].state === state && samples[end + 1].by === by)
        end++;
      counts[state] = (counts[state] ?? 0) + end + 1 - i;
      if (state !== "visible") {
        spans.push({ state, start: i, end, by });
        if (state !== "hidden" && state !== "ignored" && at)
          issues.push({ kind: state, frame: i, end, detail: target.name, at, by });
      }
      i = end + 1;
    }
    const { ignore, ...source } = target;
    return { ...source, counts, spans: spans.slice(0, 8), omittedSpans: Math.max(0, spans.length - 8) };
  });
  return { details, issues };
}

// Prefer different causes before showing repeated gaps on the same feature.
function examples(issues: Problem[], pixels: PixelIssue[], limit: number) {
  const used = new Set<string>();
  const first: Problem[] = [],
    rest: Problem[] = [];
  for (const item of issues) {
    const key = JSON.stringify([item.detail, item.kind, item.by]);
    (used.has(key) ? rest : first).push(item);
    used.add(key);
  }
  return [...first, ...pixels, ...rest].slice(0, limit);
}

function evidence(findings: Issue[], rows: Rows, composite: Raster[], art: Raster[]) {
  const radius = 6,
    scale = 7,
    gap = 5,
    width = (2 * radius + 1) * scale;
  const n = art.length,
    cols = n === 1 ? 1 : 3;
  const sheet = new Raster(cols * (width + gap) + gap, findings.length * (width + gap) + gap);
  const dark = rgba("141c2b"),
    marker = rgba("ffca6a"),
    checker = [rgba("464d63"), rgba("373e55")];
  sheet.data.fill(dark);
  const crops = findings.map((item, row) => {
    const selected = "detail" in item ? rows.find((r) => r.target.name === item.detail) : undefined;
    const source = selected ? composite : art;
    const end = "end" in item ? item.end : item.frame;
    const frames = n === 1 ? [0] : [(item.frame + n - 1) % n, item.frame, (end + 1) % n];
    for (const [col, frame] of frames.entries()) {
      const image = source[frame],
        at = selected?.samples[frame].at ?? item.at;
      const cx = Math.max(0, Math.min(image.w - 1, at[0])),
        cy = Math.max(0, Math.min(image.h - 1, at[1]));
      const left = gap + col * (width + gap),
        top = gap + row * (width + gap);
      for (let y = -radius; y <= radius; y++)
        for (let x = -radius; x <= radius; x++) {
          const sx = cx + x,
            sy = cy + y;
          const c =
            image.get(sx, sy) ||
            (sx < 0 || sx >= image.w || sy < 0 || sy >= image.h ? dark : checker[(sx + sy) & 1]);
          for (let j = 0; j < scale; j++) {
            const begin = (top + (y + radius) * scale + j) * sheet.w + left + (x + radius) * scale;
            sheet.data.fill(c, begin, begin + scale);
          }
        }
      if (col === cols >> 1) {
        const center = radius * scale;
        for (let j = 0; j < width; j++)
          for (const d of [-2, width + 1]) {
            sheet.set(left + d, top + j, marker);
            sheet.set(left + j, top + d, marker);
          }
        // Corner ticks bracket the center without covering the inspected pixel.
        for (const x of [-2, scale + 1])
          for (const y of [-2, scale + 1]) {
            sheet.set(left + center + x, top + center + y, marker);
            sheet.set(left + center + x - Math.sign(x), top + center + y, marker);
            sheet.set(left + center + x, top + center + y - Math.sign(y), marker);
          }
      }
    }
    return { row, frames };
  });
  return { crops, image: png(sheet) };
}

// Review uses its already rendered frames. Avoid automatic highlight guesses here
// and only project named protections, so the ordinary analysis stays compact.
export function pixelSummary(r: Renderer, p: Project, key: string, frames: Raster[]) {
  const { targets, omitted } = detailTargets(r, p, key, [], true, false);
  const { rows } = trackDetails(r, p, key, targets, frames);
  const { issues } = summarize(rows);
  const pixels = scanPixels(frames, 3);
  return {
    advisory: true,
    counts: pixels.counts,
    protected: targets.length
      ? { checked: targets.length, omitted, interruptions: issues.length }
      : undefined,
    findings: examples(issues, pixels.findings, 3),
  };
}

export function checkDetails(r: Renderer, p: Project, key: string, input: Options = {}) {
  const {
    details: requested = [],
    auto = !requested.length,
    layer,
    limit = 6,
    crops = true,
  } = options.parse(input);
  const a = clip(p, key);
  if (layer && !p.layers.some((l) => l.name === layer)) throw Error("Unknown layer " + layer);
  const { targets, omitted } = detailTargets(r, p, key, requested, auto, true, layer);
  const { frames, rows } = trackDetails(r, p, key, targets);
  const { details, issues } = summarize(rows);
  const art = layer ? a.durations.map((_, i) => r.frame(p, key, i, layer)) : frames;
  const pixels = scanPixels(art, limit);
  const findings = examples(issues, pixels.findings, limit);
  const sheet = crops && findings.length ? evidence(findings, rows, frames, art) : undefined;
  return {
    data: {
      animation: key,
      frames: a.durations.length,
      layer,
      advisory: true,
      counts: pixels.counts,
      details,
      omittedDetails: omitted,
      findings,
      crops: sheet?.crops,
    },
    images: sheet ? [sheet.image] : [],
  };
}
