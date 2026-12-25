import { core } from "./core.js";
// Opaque colors are packed as 0xffBBGGRR. Zero is transparent.
export type Palette = Record<string, string>;
export type Rect = [number, number, number, number];

const packed = new Map<string, number>();
export function rgba(hex: string) {
  const cached = packed.get(hex);
  if (cached !== undefined) return cached;
  const rgb = parseInt(hex.replace(/^#/, ""), 16);
  const c = (0xff000000 | ((rgb & 255) << 16) | (rgb & 0xff00) | (rgb >>> 16)) >>> 0;
  if (packed.size >= 1024) packed.clear();
  packed.set(hex, c);
  return c;
}

export function hex(value: number) {
  return "#" + [0, 8, 16].map((s) => ((value >>> s) & 255).toString(16).padStart(2, "0")).join("");
}

export class Raster {
  readonly data: Uint32Array;
  readonly clippedSources = new Set<string>();
  clipped = 0;
  // Optional per-pixel layer IDs for visibility checks, including identical colors.
  owner = 0;
  constructor(
    readonly w: number,
    readonly h: number,
    private readonly owners?: Uint8Array,
  ) {
    this.data = new Uint32Array(w * h);
  }
  get(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.data[y * this.w + x] : 0;
  }
  set(x: number, y: number, c: number) {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) {
      const i = y * this.w + x;
      this.data[i] = c;
      if (this.owners) this.owners[i] = c ? this.owner : 0;
    } else if (c) this.clipped++;
  }
  blit(src: Raster, dx: number, dy: number, flip = false) {
    this.clipped += src.clipped + core.blit(this, src, dx, dy, flip);
  }
  copy(x = 0, y = 0, w = this.w, h = this.h) {
    const out = new Raster(w, h);
    core.crop(out, this, x, y);
    return out;
  }
  rotated(degrees: number, [px, py]: [number, number], dx = 0, dy = 0) {
    const out = new Raster(this.w, this.h);
    out.clipped = this.clipped + core.rotate(out, this, degrees, px, py, dx, dy);
    return out;
  }
}
export function line(img: Raster, c: number, x: number, y: number, ex: number, ey: number) {
  img.clipped += core.drawLine(img, c, x, y, ex, ey);
}
export const penHelp =
  "Commands in order, one string per command. Coordinates start at (0,0) top left. " +
  "dot C x y [x y ...] | line C x y x2 y2 [x3 y3 ...] | poly C x y x2 y2 x3 y3 ... (filled) | " +
  "box C x y width height | oval C x y width height (filled bounding box) | " +
  "grid x y .AA./ABBA/.AA. (rows split by /, dots skip, - erases) | rep count dx dy command. " +
  "C is one palette character or - to erase.";

export const editHelp =
  "Also supports move x y w h dx dy | copy x y w h dx dy | flipX x y w h | flipY x y w h | recolor A B [x y w h].";

export function paint(img: Raster, palette: Palette, commands: string[]) {
  if (commands.length)
    img.clipped += core.paint(img, Object.keys(palette).join(""), Object.values(palette).map(rgba), commands);
  return img;
}
