// Opaque colors are packed as 0xffBBGGRR. Zero is transparent.
export type Palette = Record<string, string>;
export type Rect = [number, number, number, number];

export function rgba(hex: string) {
  const rgb = parseInt(hex.replace(/^#/, ""), 16);
  return (0xff000000 | ((rgb & 255) << 16) | (rgb & 0xff00) | (rgb >>> 16)) >>> 0;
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
    for (let i = 0; i < src.data.length; i++) {
      const c = src.data[i];
      if (c) this.set(dx + (flip ? src.w - 1 - (i % src.w) : i % src.w), dy + Math.floor(i / src.w), c);
    }
    this.clipped += src.clipped;
  }
  copy(x = 0, y = 0, w = this.w, h = this.h) {
    const out = new Raster(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out.set(i, j, this.get(i + x, j + y));
    return out;
  }
  // Inverse mapping fills the digital outline even at non-right angles.
  rotated(degrees: number, [px, py]: [number, number], dx = 0, dy = 0) {
    const rad = (degrees * Math.PI) / 180,
      cos = Math.cos(rad),
      sin = Math.sin(rad);
    const out = new Raster(this.w, this.h);
    out.clipped = this.clipped;
    const corners = [
      [0, 0],
      [this.w - 1, 0],
      [0, this.h - 1],
      [this.w - 1, this.h - 1],
    ].map(([x, y]) => [px + cos * (x - px) - sin * (y - py), py + sin * (x - px) + cos * (y - py)]);
    const xs = corners.map((p) => p[0]),
      ys = corners.map((p) => p[1]);
    const xmax = Math.max(...xs),
      ymax = Math.max(...ys);
    for (let y = Math.floor(Math.min(...ys)); y <= ymax; y++) {
      for (let x = Math.floor(Math.min(...xs)); x <= xmax; x++) {
        const c = this.get(
          Math.round(px + cos * (x - px) + sin * (y - py)),
          Math.round(py - sin * (x - px) + cos * (y - py)),
        );
        // Clip in the destination coordinate system, after both transforms.
        if (c) out.set(x + dx, y + dy, c);
      }
    }
    return out;
  }
}

export function line(img: Raster, c: number, x: number, y: number, ex: number, ey: number) {
  const dx = Math.abs(ex - x),
    sx = x < ex ? 1 : -1;
  const dy = -Math.abs(ey - y),
    sy = y < ey ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    img.set(x, y, c);
    if (x === ex && y === ey) break;
    const e = 2 * err;
    if (e >= dy) {
      err += dy;
      x += sx;
    }
    if (e <= dx) {
      err += dx;
      y += sy;
    }
  }
}

function polygon(img: Raster, c: number, points: number[][]) {
  const ys = points.map((p) => p[1]);
  const ymax = Math.max(...ys);
  for (let y = Math.min(...ys); y < ymax; y++) {
    const hits: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const [x0, y0] = points[i],
        [x1, y1] = points[(i + 1) % points.length];
      if (y0 > y !== y1 > y) hits.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
    }
    hits.sort((a, b) => a - b);
    for (let i = 0; i < hits.length; i += 2)
      for (let x = Math.ceil(hits[i]); x <= hits[i + 1]; x++) img.set(x, y, c);
  }
  points.forEach(([x, y], i) => {
    const [ex, ey] = points[(i + 1) % points.length];
    line(img, c, x, y, ex, ey);
  });
}

function integer(s: string) {
  if (!/^-?\d+$/.test(s) || Math.abs(Number(s)) > 2048) throw Error("Expected integer -2048..2048, got " + s);
  return Number(s);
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
  const colors = new Map(Object.entries(palette).map(([k, v]) => [k, rgba(v)]));
  colors.set("-", 0);
  function color(key: string) {
    const c = colors.get(key);
    if (c === undefined) throw Error("Unknown color " + key + ", available " + [...colors.keys()].join(""));
    return c;
  }
  let remaining = 8_000_000;
  function spend(amount: number) {
    remaining -= amount;
    if (remaining < 0) throw Error("Drawing too complex for one layer");
  }
  function exec(tokens: string[], ox = 0, oy = 0, repeated = false) {
    const [op, ...a] = tokens;
    const check = (ok: boolean) => {
      if (!ok) throw Error("Invalid arguments for " + op);
    };
    if (op === "rep") {
      const [n, dx, dy] = a.slice(0, 3).map(integer);
      check(!repeated && n > 0 && n <= 256 && a.length >= 4);
      for (let i = 0; i < n; i++) exec(a.slice(3), dx * i, dy * i, true);
      return;
    }
    if (op === "grid") {
      check(a.length === 3);
      const x = integer(a[0]) + ox,
        y = integer(a[1]) + oy;
      spend(a[2].length);
      a[2].split("/").forEach((row, j) => {
        for (let i = 0; i < row.length; i++) if (row[i] !== ".") img.set(x + i, y + j, color(row[i]));
      });
      return;
    }
    if (["flipX", "flipY", "move", "copy", "recolor"].includes(op)) {
      const recolor = op === "recolor",
        shift = op === "move" || op === "copy";
      const from = recolor ? color(a.shift()!) : 0,
        to = recolor ? color(a.shift()!) : 0;
      if (recolor && !a.length) a.push("0", "0", String(img.w), String(img.h));
      check(a.length === (shift ? 6 : 4));
      const [x0, y0, w, h, dx = 0, dy = 0] = a.map(integer);
      const x = x0 + ox,
        y = y0 + oy;
      check(w > 0 && h > 0);
      spend(w * h);
      const before = img.copy(x, y, w, h);
      if (op === "move") for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) img.set(x + i, y + j, 0);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const pixel = before.get(op === "flipX" ? w - 1 - i : i, op === "flipY" ? h - 1 - j : j);
          if (recolor) {
            if (pixel === from) img.set(x + i, y + j, to);
          } else if (pixel || !shift) img.set(x + i + dx, y + j + dy, pixel);
        }
      return;
    }
    if (!["dot", "line", "poly", "box", "oval"].includes(op))
      throw Error(
        "Unknown command " + op.slice(0, 30) + ". Separate tokens with spaces, e.g. grid 2 4 .A./AAA",
      );
    const c = color(a.shift()!);
    const nums = a.map(integer);
    if (op === "box" || op === "oval") {
      const [x, y, w, h] = nums;
      check(nums.length === 4 && w > 0 && h > 0);
      spend(w * h);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          if (op === "box" || ((2 * i + 1 - w) / w) ** 2 + ((2 * j + 1 - h) / h) ** 2 <= 1)
            img.set(x + ox + i, y + oy + j, c);
        }
      return;
    }
    check(nums.length % 2 === 0 && nums.length >= 2 && nums.length <= 2048);
    const pts: number[][] = [];
    for (let i = 0; i < nums.length; i += 2) pts.push([nums[i] + ox, nums[i + 1] + oy]);
    if (op === "dot") {
      spend(pts.length);
      for (const [x, y] of pts) img.set(x, y, c);
    } else if (op === "line") {
      check(pts.length >= 2);
      for (let i = 1; i < pts.length; i++) {
        const [x, y] = pts[i - 1],
          [u, v] = pts[i];
        spend(Math.max(Math.abs(x - u), Math.abs(y - v)) + 1);
        line(img, c, x, y, u, v);
      }
    } else if (op === "poly") {
      check(pts.length >= 3);
      const ys = pts.map((p) => p[1]),
        xs = pts.map((p) => p[0]);
      const w = Math.max(...xs) - Math.min(...xs) + 1,
        h = Math.max(...ys) - Math.min(...ys) + 1;
      spend((w + h) * pts.length + w * h);
      polygon(img, c, pts);
    } else throw Error("Unknown command " + op);
  }
  commands.forEach((s, i) => {
    try {
      exec(s.trim().split(/\s+/));
    } catch (e) {
      throw Error("Command " + (i + 1) + " (" + s.slice(0, 65) + "): " + (e as Error).message);
    }
  });
  return img;
}
