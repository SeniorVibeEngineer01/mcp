import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import gif from "gifenc";
import { Raster, rgba, type Rect } from "./pixels.js";
import { clip, name, type Project } from "./model.js";
import { Renderer } from "./render.js";
import { directory, type Store } from "./store.js";
import { player } from "./player.js";

export function png(img: Raster, mode: "export" | "preview" = "export") {
  const data = Buffer.alloc(img.data.length * 4);
  for (let i = 0; i < img.data.length; i++) data.writeUInt32LE(img.data[i], i * 4);
  // Enlarged pixels repeat across rows. Avoid trying five filters per row
  // on transient previews. Leave existing on-disk export bytes unchanged.
  return PNG.sync.write(
    { width: img.w, height: img.h, data } as PNG,
    mode === "preview" ? { filterType: 0, deflateLevel: 6, deflateStrategy: 0 } : undefined,
  );
}

function gifBytes(frames: Raster[], durations: number[]) {
  const encoder = gif.GIFEncoder();
  const colors = new Map<number, number>([[0, 0]]);
  for (const f of frames) for (const c of f.data) if (!colors.has(c)) colors.set(c, colors.size);
  if (colors.size > 256) throw Error("GIF supports 255 opaque colors. Reduce the scene palette.");
  const palette = Array.from(colors.keys(), (c) => [c & 255, (c >>> 8) & 255, (c >>> 16) & 255]);
  if (palette.length === 1) palette.push([0, 0, 0]);
  frames.forEach((f, i) => {
    const data = Uint8Array.from(f.data, (c) => colors.get(c)!);
    encoder.writeFrame(data, f.w, f.h, {
      palette: i === 0 ? palette : undefined,
      delay: durations[i],
      transparent: true,
      transparentIndex: 0,
      dispose: 2,
    });
  });
  encoder.finish();
  return encoder.bytes();
}

export function preview(
  renderer: Renderer,
  p: Project,
  key: string,
  indices: number[],
  options: {
    scale?: number;
    onion?: boolean;
    region?: Rect;
    layer?: string;
    skeleton?: boolean;
    highlight?: number[];
  },
) {
  const total = clip(p, key).durations.length;
  const [x, y, w, h] = options.region ?? [0, 0, p.width, p.height];
  const cols = Math.ceil(Math.sqrt(indices.length)),
    rows = Math.ceil(indices.length / cols);
  const maxScale = Math.max(1, Math.floor(1520 / Math.max(cols * w, rows * h)));
  const scale = Math.min(maxScale, options.scale ?? (indices.length === 1 ? 8 : 4));
  const gap = indices.length > 1 ? 4 : 0;
  const border = options.highlight?.length ? 2 : 0;
  const out = new Raster(
    (w * scale + gap) * cols - gap + 2 * border,
    (h * scale + gap) * rows - gap + 2 * border,
  );
  out.data.fill(rgba("181b25"));
  const checker = [rgba("494e60"), rgba("404556")];
  const ghosts = [rgba("c05977"), rgba("49aab3")];
  indices.forEach((index, k) => {
    const image = renderer.frame(p, key, index, options.layer);
    if (options.skeleton) renderer.overlay(image, p, key, index);
    const prev = options.onion && renderer.frame(p, key, (index + total - 1) % total, options.layer);
    const next = options.onion && renderer.frame(p, key, (index + 1) % total, options.layer);
    const dx = (k % cols) * (w * scale + gap) + border,
      dy = Math.floor(k / cols) * (h * scale + gap) + border;
    if (options.highlight?.includes(index)) {
      const marker = rgba("ffc061");
      for (let y = dy - border; y < dy + h * scale + border; y++)
        out.data.fill(marker, y * out.w + dx - border, y * out.w + dx + w * scale + border);
    }
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const col =
          image.get(x + i, y + j) ||
          (prev && prev.get(x + i, y + j) && ghosts[0]) ||
          (next && next.get(x + i, y + j) && ghosts[1]) ||
          checker[((i >> 2) + (j >> 2)) % 2];
        for (let sy = 0; sy < scale; sy++) {
          const start = (dy + j * scale + sy) * out.w + dx + i * scale;
          out.data.fill(col, start, start + scale);
        }
      }
  });
  return { image: png(out, "preview"), scale, cols };
}

export function exportClip(store: Store, p: Project, key: string, renderer = new Renderer(store.load)) {
  const { durations } = clip(p, name.parse(key));
  const frames = renderer.all(p, key);
  const columns = Math.ceil(Math.sqrt(frames.length));
  const sheet = new Raster(p.width * columns, p.height * Math.ceil(frames.length / columns));
  const metadata = frames.map((f, i) => {
    const x = (i % columns) * p.width,
      y = Math.floor(i / columns) * p.height;
    sheet.blit(f, x, y);
    return { file: String(i).padStart(3, "0") + ".png", x, y, w: p.width, h: p.height, ms: durations[i] };
  });
  const image = png(sheet),
    animation = gifBytes(frames, durations);
  let overlay: Buffer | undefined;
  if (renderer.hasSkeleton(p, key)) {
    // Reuse the sheet after encoding the untouched original pixels.
    sheet.data.fill(0);
    metadata.forEach(({ x, y }, i) =>
      sheet.blit(renderer.overlay(new Raster(p.width, p.height), p, key, i), x, y),
    );
    overlay = png(sheet);
  }
  const root = directory(directory(store.root, "exports"), p.id);
  const path = mkdtempSync(join(root, key + "-"));
  const files = directory(path, "frames");
  frames.forEach((f, i) => writeFileSync(join(files, metadata[i].file), png(f)));
  writeFileSync(join(path, "sheet.png"), image);
  writeFileSync(join(path, "animation.gif"), animation);
  writeFileSync(
    join(path, "index.html"),
    player(p.id, key, p.width, p.height, durations, columns, image, overlay),
  );
  writeFileSync(
    join(path, "sheet.json"),
    JSON.stringify(
      {
        project: p.id,
        animation: key,
        sheet: "sheet.png",
        columns,
        frames: metadata,
      },
      null,
      2,
    ),
  );
  return { animation: key, frames: frames.length, durationMs: durations.reduce((a, b) => a + b), path };
}
