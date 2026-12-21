import { Raster } from "./pixels.js";
import type { Point } from "./bones.js";

// For each shear row/column solve the rounding choices over the entire loop.
// A switch between two nearly equivalent locations costs a little more than
// holding one. The error stays below 0.65 px, so real motion is never frozen.
function snap(path: number[]) {
  const n = path.length;
  const first = Math.floor(path[0]),
    choices = new Uint8Array(2 * n);
  const cost = (i: number, x: number) => {
    const error = x - path[i];
    return Math.abs(error) > 0.65 ? Infinity : error * error;
  };
  const change = (a: number, b: number) => (a === b ? 0 : 0.16);
  const out = new Int16Array(n);
  let best = Infinity;
  // Condition on the first rounding choice; include last-to-first in the cost.
  for (const start of [first, first + 1]) {
    let a = start === first ? cost(0, start) : Infinity;
    let b = start !== first ? cost(0, start) : Infinity;
    if (!Number.isFinite(a) && !Number.isFinite(b)) continue;
    let prev = first;
    for (let i = 1; i < n; i++) {
      const base = Math.floor(path[i]);
      const low0 = a + change(prev, base),
        high0 = b + change(prev + 1, base);
      const low1 = a + change(prev, base + 1),
        high1 = b + change(prev + 1, base + 1);
      choices[2 * i] = Number(low0 > high0);
      choices[2 * i + 1] = Number(low1 > high1);
      a = Math.min(low0, high0) + cost(i, base);
      b = Math.min(low1, high1) + cost(i, base + 1);
      prev = base;
    }
    a += change(prev, start);
    b += change(prev + 1, start);
    if (Math.min(a, b) >= best) continue;
    best = Math.min(a, b);
    let side = Number(a > b);
    for (let i = n - 1; i >= 0; i--) {
      out[i] = Math.floor(path[i]) + side;
      side = choices[2 * i + side];
    }
  }
  return out;
}

function factors(degrees: number) {
  // Use an exact half-turn for the back half of the circle. This keeps both
  // shear slopes bounded by 1, including at the wrap through 180 degrees.
  const angle = ((degrees % 360) + 360) % 360;
  const flip = angle > 90 && angle <= 270 ? -1 : 1;
  const rad = ((angle - (flip < 0 ? 180 : angle > 270 ? 360 : 0)) * Math.PI) / 180;
  const sin = Math.sin(rad);
  return { flip, h: -Math.tan(rad / 2), v: sin, cos: flip * Math.cos(rad), sin: flip * sin };
}

// Integer shifts of whole rows or columns are permutations on the unbounded
// pixel grid. In contrast to sampling an inverse transform, every source pixel
// has exactly one destination, even for one-pixel highlights.
export class StableRotation {
  private readonly factors;
  private readonly h = new Map<number, Int16Array>();
  private readonly v = new Map<number, Int16Array>();
  private readonly details = new Map<string, [Int16Array, Int16Array]>();
  constructor(angles: number[]) {
    this.factors = angles.map(factors);
  }
  private shear(axis: "h" | "v", offset: number, i: number) {
    const d = Math.abs(offset);
    let shifts = this[axis].get(d);
    if (!shifts) {
      shifts = snap(this.factors.map((t) => t[axis] * d));
      this[axis].set(d, shifts);
    }
    return offset < 0 ? -shifts[i] : shifts[i];
  }
  private detail(x: number, y: number) {
    const key = x + "/" + y;
    let pair = this.details.get(key);
    if (!pair) {
      pair = [
        snap(this.factors.map((t) => x * t.cos - y * t.sin)),
        snap(this.factors.map((t) => x * t.sin + y * t.cos)),
      ];
      this.details.set(key, pair);
    }
    return pair;
  }
  rotate(src: Raster, frame: number, [px, py]: Point, dx = 0, dy = 0, protect: Point[] = []) {
    const { w, h, data } = src;
    const out = new Raster(w, h);
    out.clipped = src.clipped;
    const xs = new Int32Array(data.length),
      ys = new Int32Array(data.length);
    const flip = this.factors[frame].flip;
    const owners = protect.length ? new Int32Array(data.length) : undefined;
    const index = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? y * w + x : -1);
    for (let i = 0; i < data.length; i++) {
      if (!data[i]) continue;
      let x = flip * ((i % w) - px),
        y = flip * (Math.floor(i / w) - py);
      x += this.shear("h", y, frame);
      y += this.shear("v", x, frame);
      x += this.shear("h", y, frame);
      xs[i] = px + x + dx;
      ys[i] = py + y + dy;
      if (owners) {
        const j = index(xs[i], ys[i]);
        if (j >= 0) owners[j] = i + 1;
      }
    }
    // Give named features the exact rounded geometric trajectory. Swap the
    // displaced color into the vacated slot instead of destroying it.
    const pinned = new Set<number>();
    for (const [x, y] of protect) {
      const i = index(x, y);
      if (!data[i]) continue;
      const [u, v] = this.detail(x - px, y - py);
      const tx = px + u[frame] + dx,
        ty = py + v[frame] + dy;
      const j = index(tx, ty),
        k = index(xs[i], ys[i]);
      const other = j < 0 ? -1 : owners![j] - 1;
      pinned.add(i);
      if (other >= 0 && pinned.has(other)) continue;
      if (other >= 0) {
        xs[other] = xs[i];
        ys[other] = ys[i];
      }
      if (k >= 0) owners![k] = other + 1;
      if (j >= 0) owners![j] = i + 1;
      xs[i] = tx;
      ys[i] = ty;
    }
    for (let i = 0; i < data.length; i++) if (data[i]) out.set(xs[i], ys[i], data[i]);

    // Preserve 8-connected strokes when two adjacent source pixels land
    // further apart. Only bridge empty cells, never repaint a feature.
    function bridge(i: number, j: number) {
      if (!data[j]) return;
      const x = xs[j] - xs[i],
        y = ys[j] - ys[i],
        n = Math.max(Math.abs(x), Math.abs(y));
      if (n < 2) return;
      for (let t = 1; t < n; t++) {
        const u = Math.round(xs[i] + (x * t) / n),
          v = Math.round(ys[i] + (y * t) / n);
        if (index(u, v) < 0 || out.get(u, v)) continue;
        const from = pinned.has(i) ? j : pinned.has(j) ? i : t * 2 < n ? i : j;
        out.set(u, v, data[from]);
      }
    }
    for (let i = 0; i < data.length; i++) {
      if (!data[i]) continue;
      const x = i % w;
      if (x + 1 < w) bridge(i, i + 1);
      if (i + w >= data.length) continue;
      bridge(i, i + w);
      // Avoid thickening diagonal corners already connected by a side.
      if (!data[i + w]) {
        if (x > 0 && !data[i - 1]) bridge(i, i + w - 1);
        if (x + 1 < w && !data[i + 1]) bridge(i, i + w + 1);
      }
    }
    return out;
  }
}
