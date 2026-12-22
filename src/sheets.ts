import { z } from "zod";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { name, coord } from "./fields.js";
import type { Project } from "./model.js";
import { Raster, rgba } from "./pixels.js";
import { Renderer } from "./render.js";
import { resolveViews, views } from "./views.js";
import { png } from "./export.js";
import { directory, type Store } from "./store.js";

export const sheetOptions = z.strictObject({
  sheet: name,
  views: views
    .optional()
    .describe("Supply all directions to create or replace a sheet. Omit to inspect a stored model."),
  phases: z
    .array(z.number().min(0).lt(1))
    .min(1)
    .max(16)
    .optional()
    .describe("Shared phases in [0,1), measured in elapsed time, e.g. [0,0.25,0.5,0.75]."),
  guides: z
    .array(coord)
    .max(8)
    .optional()
    .describe("Horizontal guide offsets relative to the anchor, e.g. [-32,-16,0] for crown, hips and feet."),
  mode: z.enum(["color", "silhouette", "skeleton"]).optional(),
  scale: z.int().min(1).max(12).optional(),
  exportSheet: z
    .boolean()
    .optional()
    .describe(
      "Also write a clean, transparent full-resolution PNG and JSON with per-cell frames and anchors.",
    ),
});
type Spec = z.infer<typeof sheetOptions>;
function byPhase(durations: number[], phase: number) {
  const total = durations.reduce((a, b) => a + b, 0);
  let ms = (phase - Math.floor(phase)) * total;
  for (let i = 0; i < durations.length; i++) {
    if (ms < durations[i] - 1e-8) return i;
    ms -= durations[i];
  }
  return 0;
}

export function modelSheet(p: Project, opts: Spec, load: (id: string) => Project) {
  const rows = opts.views ?? p.sheets?.[opts.sheet];
  if (!rows) throw Error("Supply views for a new sheet");
  const sources = resolveViews(p, rows, load);
  const left = Math.max(...sources.map((s) => s.x)),
    top = Math.max(...sources.map((s) => s.y));
  const w = left + Math.max(...sources.map((s) => s.sprite.width - s.x));
  const h = top + Math.max(...sources.map((s) => s.sprite.height - s.y));
  const phases = opts.phases ?? [0, 0.25, 0.5, 0.75],
    width = w * phases.length,
    height = h * sources.length;
  if (width * height > 8_000_000 || width > 4096 || height > 4096)
    throw Error("Model sheet too large. Use fewer phases or directions.");
  const scale = Math.min(opts.scale ?? 5, Math.max(1, Math.floor(1536 / Math.max(width, height))));
  const guides = opts.guides ?? [0];
  if (guides.some((v) => v + top < 0 || v + top >= h))
    throw Error("Guide outside view. Use offsets relative to the anchor.");
  const atlas = opts.exportSheet ? new Raster(width, height) : undefined;
  const view = new Raster((w * scale + 3) * phases.length - 3, (h * scale + 3) * sources.length - 3);
  view.data.fill(rgba("181B25"));
  const renderer = new Renderer(load);
  const angles = sources.map(({ sprite, clip, v, x, y }, row) => {
    const cells = phases.map((phase, col) => {
      const frame = byPhase(clip.durations, phase + (v.phase ?? 0));
      const rendered = renderer.frame(sprite, v.animation, frame);
      const dx = left - x,
        dy = top - y;
      const tile = new Raster(w, h);
      tile.blit(rendered, dx, dy, v.flip);
      atlas?.blit(tile, col * w, row * h);
      let minX = w,
        maxX = -1,
        minY = h,
        maxY = -1;
      const colors = new Set<number>();
      for (let j = 0; j < tile.data.length; j++) {
        if (!tile.data[j]) continue;
        minX = Math.min(minX, j % w);
        maxX = Math.max(maxX, j % w);
        minY = Math.min(minY, Math.floor(j / w));
        maxY = Math.max(maxY, Math.floor(j / w));
        colors.add(tile.data[j]);
      }
      if (opts.mode === "skeleton")
        tile.blit(
          renderer.overlay(new Raster(sprite.width, sprite.height), sprite, v.animation, frame),
          dx,
          dy,
          v.flip,
        );
      const ox = (w * scale + 3) * col,
        oy = (h * scale + 3) * row;
      for (let sy = 0; sy < h; sy++) {
        const guide = guides.includes(sy - top);
        for (let sx = 0; sx < w; sx++) {
          const pixel = tile.get(sx, sy);
          const ink = pixel
            ? opts.mode === "silhouette"
              ? 0xffedeee8
              : pixel
            : guide
              ? 0xff967459
              : sx === left
                ? 0xff635347
                : 0xff43352c;
          for (let j = 0; j < scale; j++) {
            const idx = (oy + sy * scale + j) * view.w + ox + sx * scale;
            view.data.fill(ink, idx, idx + scale);
          }
        }
      }
      return {
        frame,
        colors: colors.size,
        bounds: maxX < 0 ? null : [minX - left, minY - top, maxX - left, maxY - top],
        clipped: rendered.clipped,
      };
    });
    return {
      direction: v.direction,
      project: sprite.id,
      animation: v.animation,
      flip: !!v.flip,
      phase: v.phase ?? 0,
      durationMs: clip.durations.reduce((a, b) => a + b, 0),
      cells,
    };
  });
  const data = { sheet: opts.sheet, phases, rows: angles, cell: [w, h], anchor: [left, top], guides, scale };
  return { data, atlas, images: [png(view)] };
}
export function useSheet(store: Store, project: string, input: Spec) {
  const p = store.load(project);
  const { data, atlas, images } = modelSheet(p, input, store.load);
  if (input.views)
    store.change(project, (target) => {
      target.sheets = { ...target.sheets, [input.sheet]: input.views! };
    });
  let path;
  if (atlas) {
    path = mkdtempSync(join(directory(store.root, "exports"), project + "-" + input.sheet + "-"));
    writeFileSync(join(path, "model.png"), png(atlas));
    writeFileSync(
      join(path, "model.json"),
      JSON.stringify({ ...data, scale: 1, guides: [] }, null, 2) + "\n",
    );
  }
  return { data: { ...data, path }, images };
}
