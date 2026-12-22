import { z } from "zod";
import type { Animation, Project } from "./model.js";
import { commands, index as frame, name } from "./fields.js";
import { paint, Raster, rgba } from "./pixels.js";

const pixel = z.int().min(0).max(511);
const point = z
  .array(pixel)
  .length(2)
  .pipe(z.tuple([pixel, pixel]));
const scale = z.int().min(40).max(200);
const delta = z.int().min(-256).max(256);
const deformation = z.strictObject({
  layer: name,
  anchor: point
    .optional()
    .describe("Fixed point [x,y] in layer space. Default layer pivot or bottom center of paint."),
  axis: z.enum(["x", "y"]).optional().describe("Axis to compress at impact. Default y."),
  strength: z
    .number()
    .min(0)
    .max(50)
    .optional()
    .describe("Maximum compression in percent, default 18. Cross-axis preserves area."),
  offset: z
    .array(delta)
    .length(2)
    .pipe(z.tuple([delta, delta]))
    .optional()
    .describe(
      "Optional preparation offset [dx,dy] in layer pixels. Follow-through overshoots in the opposite direction.",
    ),
  keys: z
    .array(
      z
        .array(z.int())
        .length(3)
        .pipe(z.tuple([frame, scale, scale])),
    )
    .min(1)
    .max(180)
    .optional()
    .describe(
      "Manual [frame,width%,height%] keys, interpolated in real time. Replaces automatic squash and stretch.",
    ),
});
const smear = z.strictObject({
  frame,
  path: z
    .array(point)
    .min(2)
    .max(4)
    .optional()
    .describe(
      "2 to 4 canvas points, straight, quadratic or cubic. Draw from trailing edge to the fast-moving tip.",
    ),
  colors: z
    .string()
    .regex(/^[A-Za-z0-9]{1,6}$/)
    .optional()
    .describe("Palette letters from rim to core, required for path."),
  width: z.int().min(1).max(20).optional().describe("Width of the tapered ribbon in pixels. Default 3."),
  ops: commands
    .max(128)
    .optional()
    .describe(
      "Paint commands on this isolated smear. Use alone for hand drawing, or after path to add or erase pixels.",
    ),
});
const span = z.int().min(20).max(900000).multipleOf(10);
const phases = ["anticipation", "contact", "follow", "recovery"] as const;
export const actionState = z.strictObject({
  start: frame.describe("First preparation frame. Default 0."),
  contact: frame.describe("First impact frame. Default near 45% of the window."),
  follow: frame.describe("First follow-through frame after contact. Default contact + 1."),
  recovery: frame.describe("First recovery frame. Default midway from follow to end."),
  end: frame.describe("Last frame of recovery, inclusive. Default last clip frame."),
  cue: z
    .enum(["hit", "land", "jump", "chop", "harvest", "coin", "magic", "splash", "whoosh", "click"])
    .optional()
    .describe("Optional sound on the contact frame."),
  deform: z.array(deformation).max(64).optional(),
  smears: z.array(smear).max(64).optional(),
});
export const actionOptions = actionState.partial().extend({
  timing: z
    .strictObject({
      anticipation: span.optional(),
      contact: span.optional(),
      follow: span.optional(),
      recovery: span.optional(),
    })
    .optional()
    .describe(
      "Optional total milliseconds per phase, 10 ms increments, 20..5000 ms per frame. Unspecified durations stay unchanged.",
    ),
  clear: z
    .boolean()
    .optional()
    .describe("Remove phase markers, deformations, smears and cue. Keep frame durations."),
});
type Action = z.infer<typeof actionState>;
type Deformation = z.infer<typeof deformation>;
type Point = z.infer<typeof point>;

function check(p: Project, a: Animation, state: Action) {
  const { start, contact, follow, recovery, end } = state;
  if (!(
    start < contact &&
    contact < follow &&
    follow < recovery &&
    recovery <= end &&
    end < a.durations.length
  ))
    throw Error("Need four phases within the clip: start < contact < follow < recovery <= end");
  const inside = ([x, y]: Point) => x < p.width && y < p.height;
  const seen = new Set<string>();
  for (const d of state.deform ?? []) {
    if (!p.layers.some((l) => l.name === d.layer)) throw Error("Unknown action layer " + d.layer);
    if (seen.has(d.layer)) throw Error("Repeated action layer " + d.layer);
    seen.add(d.layer);
    if (d.anchor && !inside(d.anchor)) throw Error("Action anchor outside canvas");
    if (d.keys && (d.strength !== undefined || d.axis))
      throw Error("Choose automatic axis and strength or manual scale keys");
    let last = start - 1;
    for (const [i] of d.keys ?? []) {
      if (i <= last || i > end) throw Error("Action scale keys must increase within the action window");
      last = i;
    }
  }
  for (const s of state.smears ?? []) {
    if (s.frame < start || s.frame > end) throw Error("Smear frame outside action");
    if (s.path) {
      if (!s.colors || !s.path.every(inside))
        throw Error("Smear needs palette colors and a path inside the canvas");
      for (const token of s.colors) if (!p.palette[token]) throw Error("Unknown smear color " + token);
    } else if (!s.ops?.length || s.colors || s.width !== undefined)
      throw Error("Use path with colors, or nonempty smear ops alone");
    if (s.ops?.length) paint(new Raster(p.width, p.height), p.palette, s.ops);
  }
}

export function validateAction(p: Project, key: string) {
  const a = p.animations[key];
  if (a.action) check(p, a, actionState.parse(a.action));
}

export function applyAction(p: Project, key: string, input: z.input<typeof actionOptions>) {
  const a = p.animations[key];
  if (key === "base" || !Object.hasOwn(p.animations, key)) throw Error("Choose an existing animated clip");
  const { clear, timing, ...options } = actionOptions.parse(input);
  if (clear) {
    if (timing || Object.keys(options).length) throw Error("clear takes no other action settings");
    delete a.action;
    return { cleared: true };
  }
  const n = a.durations.length;
  if (n < 4) throw Error("An action needs at least four frames");
  const start = options.start ?? 0,
    end = options.end ?? n - 1;
  const latest = (options.follow ?? (options.recovery ?? end) - 1) - 1;
  const contact =
    options.contact ?? Math.min(latest, Math.max(start + 1, Math.round(start + 0.45 * (end - start + 1))));
  const follow = options.follow ?? contact + 1;
  const recovery = options.recovery ?? Math.ceil((follow + end) / 2);
  const state = actionState.parse({ ...options, start, contact, follow, recovery, end });
  check(p, a, state);
  const durations = a.durations.slice();
  const boundaries = [start, contact, follow, recovery, end + 1];
  const report = phases.map((phase, i) => {
    const from = boundaries[i],
      until = boundaries[i + 1],
      count = until - from;
    const total = timing?.[phase];
    if (total !== undefined) {
      if (total < count * 20 || total > count * 5000)
        throw Error(phase + " requires " + count * 20 + ".." + count * 5000 + " ms for " + count + " frames");
      // Quantize cumulative boundaries to avoid drift and preserve the exact total.
      const tick = (j: number) => Math.round((j * total) / (10 * count));
      for (let j = 0; j < count; j++) durations[from + j] = 10 * (tick(j + 1) - tick(j));
    }
    return {
      phase,
      from,
      to: until - 1,
      atMs: sum(durations, 0, from),
      durationMs: sum(durations, from, until),
    };
  });
  a.action = state;
  a.durations = durations;
  return {
    phases: report,
    contact,
    atMs: report[1].atMs,
    cue: state.cue,
    durationMs: sum(durations, 0, n),
    layers: state.deform?.map((d) => d.layer) ?? [],
    smears: state.smears?.map((s) => s.frame) ?? [],
  };
}

function sum(durations: number[], from: number, to: number) {
  let ms = 0;
  for (let i = from; i < to; i++) ms += durations[i];
  return ms;
}

function shape(d: Deformation, s: Action, durations: number[], i: number) {
  const { start, contact, follow, recovery, end } = s;
  const prep = contact - start >= 3 ? contact - 2 : contact - 1;
  const progress = (from: number, to: number) =>
    from === to ? 1 : sum(durations, from, i) / sum(durations, from, to);
  // Coil up, stretch into the action, hold compression at contact and rebound.
  const wind = i <= prep ? progress(start, prep) : 0;
  const release =
    i < follow
      ? 0
      : i < recovery
        ? 1 - 0.7 * progress(follow, recovery)
        : 0.3 * (1 - progress(recovery, end));
  const displacement = wind - 0.45 * release;
  let sx: number, sy: number;
  if (d.keys) {
    const high = d.keys.findIndex((k) => k[0] > i);
    const a = high < 0 ? d.keys.at(-1)! : d.keys[Math.max(0, high - 1)],
      b = high < 0 ? a : d.keys[high];
    const t = progress(a[0], b[0]);
    sx = (a[1] + (b[1] - a[1]) * t) / 100;
    sy = (a[2] + (b[2] - a[2]) * t) / 100;
  } else {
    const strain = i <= prep ? -0.65 * wind : i < contact ? 0.85 : i < follow ? -1 : 0.55 * release;
    const k = 1 + ((d.strength ?? 18) * strain) / 100;
    sx = d.axis === "x" ? k : 1 / k;
    sy = d.axis === "x" ? 1 / k : k;
  }
  return {
    sx,
    sy,
    dx: Math.round((d.offset?.[0] ?? 0) * displacement),
    dy: Math.round((d.offset?.[1] ?? 0) * displacement),
  };
}

// Work in the painted layer's coordinates before bone/prop rotation. Integer pixel
// centers keep the anchor fixed. No interpolation between palette entries.
export function deformLayer(layer: Raster, p: Project, key: string, i: number, layerName: string) {
  const a = p.animations[key],
    s = a.action;
  if (!s || i < s.start || i > s.end) return layer;
  const d = s.deform?.find((v) => v.layer === layerName);
  if (!d) return layer;
  const { sx, sy, dx, dy } = shape(d, s, a.durations, i);
  if (sx === 1 && sy === 1 && !dx && !dy) return layer;
  const def = p.layers.find((l) => l.name === layerName)!;
  let left = layer.w,
    top = layer.h,
    right = -1,
    bottom = -1;
  for (let k = 0; k < layer.data.length; k++)
    if (layer.data[k]) {
      const x = k % layer.w,
        y = Math.floor(k / layer.w);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  if (right < left) return layer;
  const [ax, ay] = d.anchor ?? def.pivot ?? [Math.floor((left + right) / 2), bottom];
  const X = (x: number) => ax + dx + Math.round((x - ax) * sx);
  const Y = (y: number) => ay + dy + Math.round((y - ay) * sy);
  const out = new Raster(layer.w, layer.h);
  out.clipped = layer.clipped;
  // Inverse mapping fills expansion. A forward pass recovers one-pixel lines
  // skipped on compression. User-protected details win color collisions.
  for (let y = Y(top); y <= Y(bottom); y++) {
    const row = ay + Math.round((y - ay - dy) / sy);
    for (let x = X(left); x <= X(right); x++) {
      const c = layer.get(ax + Math.round((x - ax - dx) / sx), row);
      if (c) out.set(x, y, c);
    }
  }
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      const c = layer.get(x, y);
      if (c && !out.get(X(x), Y(y))) out.set(X(x), Y(y), c);
    }
  for (const [x, y] of def.protect ?? []) {
    const c = layer.get(x, y);
    if (c) out.set(X(x), Y(y), c);
  }
  return out;
}

function bezier(path: Point[], t: number) {
  const points = path.map((p) => [...p]);
  for (let n = points.length - 1; n > 0; n--)
    for (let i = 0; i < n; i++)
      for (let j = 0; j < 2; j++) points[i][j] += (points[i + 1][j] - points[i][j]) * t;
  return points[0];
}

export function drawSmear(img: Raster, p: Project, key: string, i: number) {
  for (const s of p.animations[key].action?.smears ?? []) {
    if (s.frame !== i) continue;
    const layer = new Raster(img.w, img.h);
    if (s.path) {
      const palette = [...s.colors!].map((c) => rgba(p.palette[c]));
      // Overlapping brush stamps keep the brightest core along the entire arc.
      const coverage = new Uint8Array(layer.data.length);
      const distance = s.path
        .slice(1)
        .reduce((sum, [x, y], j) => sum + Math.hypot(x - s.path![j][0], y - s.path![j][1]), 0);
      const samples = Math.max(1, Math.ceil(2 * distance));
      for (let step = 0; step <= samples; step++) {
        const t = step / samples,
          [x, y] = bezier(s.path, t);
        const radius = (((s.width ?? 3) - 1) * Math.sqrt(t)) / 2;
        for (let v = Math.round(y - radius); v <= Math.round(y + radius); v++)
          for (let u = Math.round(x - radius); u <= Math.round(x + radius); u++) {
            const r = Math.hypot(u - x, v - y);
            if (r > radius + 0.5 && (u !== Math.round(x) || v !== Math.round(y))) continue;
            const level = Math.min(
              palette.length,
              Math.max(1, Math.floor((1 - r / (radius + 0.5)) * palette.length) + 1),
            );
            if (u >= 0 && u < layer.w && v >= 0 && v < layer.h) {
              const pos = v * layer.w + u;
              if (level <= coverage[pos]) continue;
              coverage[pos] = level;
            }
            layer.set(u, v, palette[level - 1]);
          }
      }
    }
    if (s.ops) paint(layer, p.palette, s.ops);
    img.blit(layer, 0, 0);
  }
}
