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
const luma = (c: number) => ((c & 255) * 54 + ((c >>> 8) & 255) * 183 + ((c >>> 16) & 255) * 19) / 256;

// Only flood-fill as far as a fourth opaque pixel. Diagonal strokes stay connected.
function island(d: Uint32Array, w: number, h: number, start: number) {
  const todo = [start];
  for (const i of todo) {
    const x = i % w,
      y = Math.floor(i / w);
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
      for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
        const j = v * w + u;
        if (!d[j] || todo.includes(j)) continue;
        if (j < start || todo.length === 3) return 0;
        todo.push(j);
      }
  }
  return todo.length;
}

// Inspect an odd center pixel inside a filled region. A shade outlier needs
// two neighboring tones, a jump in brightness and no transparent neighbors.
function interior(d: Uint32Array, w: number, i: number): Kind | undefined {
  const c = d[i];
  if (c === d[i - 1] || c === d[i + 1] || c === d[i - w] || c === d[i + w]) return;
  const a = d[i - 1];
  let b = 0,
    n = 0;
  for (let j = i - w; j <= i + w; j += w)
    for (let k = j - 1; k <= j + 1; k++) {
      if (k === i) continue;
      const v = d[k];
      if (!v || v === c) return;
      if (v === a) continue;
      if (b && v !== b) return;
      b = v;
      n++;
    }
  if (!c) return "gap";
  if (!b) return "isolated";
  const delta = luma(c) - luma(a),
    other = luma(c) - luma(b);
  if (
    n >= 2 &&
    n <= 6 &&
    delta * other > 0 &&
    Math.min(Math.abs(delta), Math.abs(other)) > Math.max(28, Math.abs(delta - other))
  )
    return "shade";
}

type Report = (kind: Kind, i: number) => void;

// Walk along one side of a contour. du follows the edge, dv steps into the fill.
// Pairing both colors prevents unrelated nearby boundaries from forming a stair.
function edge(
  d: Uint32Array,
  i: number,
  u: number,
  v: number,
  width: number,
  height: number,
  du: number,
  dv: number,
  report: Report,
) {
  const ink = d[i],
    outside = d[i - dv];
  const pair = (k: number) => d[k] === ink && d[k - dv] === outside;
  if (u > 0 && pair(i - du)) {
    if (u + 1 >= width || !pair(i + du)) return;
    const depth = (j: number) => {
      let k = 1;
      while (k < 5 && k + v < height && d[j + k * dv] === ink) k++;
      return k;
    };
    const center = depth(i),
      left = depth(i - du);
    if (
      left === center ||
      left >= 5 ||
      center >= 5 ||
      v + Math.max(left, center) >= height ||
      depth(i + du) !== left
    )
      return;
    const fill = d[i + center * dv];
    if (fill && fill !== outside && d[i - du + left * dv] === fill && d[i + du + left * dv] === fill)
      report("thickness", i);
    return;
  }
  if (u === 0 || v < 2 || v + 1 >= height) return;
  let length = 1;
  while (length <= 8 && length + u < width && pair(i + length * du)) length++;
  if (length > 8 || length + u >= width) return;
  for (const step of [dv, -dv]) {
    const before = i - du - step,
      after = i + length * du + step;
    if (!pair(after)) continue;
    // Banding follows a *turn* in three opaque, ordered shades. A straight
    // stripe or a two-color outline does not qualify.
    if (dv > 0 && outside && v + 2 < height && length >= 2 && u + length + 1 < width) {
      const fill = d[i + dv];
      if (
        fill &&
        d[i + (length - 1) * du + dv] === fill &&
        d[after + dv] === fill &&
        pair(after + du) &&
        d[after + du + dv] === fill
      ) {
        const a = luma(outside),
          b = luma(ink),
          c = luma(fill);
        if ((b - a) * (c - b) > 0 && Math.abs(a - c) < 170) report("banding", i);
      }
    }
    if (!pair(before)) continue;
    let left = 1,
      right = 1;
    while (left < 8 && left < u && pair(before - left * du)) left++;
    while (right < 8 && right + u + length < width && pair(after + right * du)) right++;
    // Two equal neighboring steps surround a pinched or overlong middle step.
    if (left === right && (length < left || length > left + 1)) report("stairs", i);
  }
}

// Include the last/first seam. Require stable neighboring artwork so a moving
// silhouette or an isolated particle is not mistaken for a blinking detail.
function blink(d: Uint32Array, prev: Uint32Array, next: Uint32Array, i: number, w: number) {
  if (prev[i] !== next[i] || prev[i] === d[i]) return false;
  let neighbors = 0;
  for (const k of [i - 1, i + 1, i - w, i + w]) {
    if (d[k] !== prev[k] || d[k] !== next[k]) return false;
    if (d[k]) neighbors++;
  }
  return neighbors >= 2;
}

export function scanPixels(frames: Raster[], limit: number) {
  const counts = Object.fromEntries(priorities.map((kind) => [kind, 0])) as Record<Kind, number>;
  const examples = new Map<Kind, PixelIssue[]>();
  for (let frame = 0; frame < frames.length; frame++) {
    const { w, h, data: d } = frames[frame];
    const prev = frames.at(frame - 1)!.data,
      next = frames[(frame + 1) % frames.length].data;
    const report: Report = (kind, i) => {
      counts[kind]++;
      const bucket = examples.get(kind) ?? [];
      if (bucket.length >= limit) return;
      const at: Point = [i % w, Math.floor(i / w)];
      if (bucket.some((q) => q.at[0] === at[0] && q.at[1] === at[1])) return;
      bucket.push({ kind, frame, at });
      examples.set(kind, bucket);
    };
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x,
          c = d[i];
        if (x > 0 && y > 0 && x + 1 < w && y + 1 < h) {
          if (frames.length > 2 && blink(d, prev, next, i, w)) report("flicker", i);
          const kind = interior(d, w, i);
          if (kind) report(kind, i);
        }
        if (!c) continue;
        if (
          (!x || !d[i - 1]) &&
          (!y || (!d[i - w] && (!x || !d[i - w - 1]) && (x + 1 === w || !d[i - w + 1])))
        ) {
          const size = island(d, w, h, i);
          if (size) report(size === 1 ? "isolated" : "cluster", i);
        }
        if (y && c !== d[i - w]) edge(d, i, x, y, w, h, 1, w, report);
        if (y + 1 < h && c !== d[i + w]) edge(d, i, x, h - y - 1, w, h, 1, -w, report);
        if (x && c !== d[i - 1]) edge(d, i, y, x, h, w, w, 1, report);
        if (x + 1 < w && c !== d[i + 1]) edge(d, i, y, w - x - 1, h, w, w, -1, report);
      }
  }
  // Prefer one example of each problem before adding more of the same kind.
  const findings: PixelIssue[] = [];
  for (let i = 0; i < limit; i++)
    for (const kind of priorities) {
      const sample = examples.get(kind)?.[i];
      if (sample && findings.length < limit) findings.push(sample);
    }
  return { counts, findings };
}
