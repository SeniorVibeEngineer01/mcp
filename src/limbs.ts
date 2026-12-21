import { clip, included, type Animation, type Limb, type Project } from "./model.js";
import { Raster, rgba, type Palette } from "./pixels.js";

type Point = [number, number];
export type JointPose = { root: Point; joint: Point; end: Point; angle: number; miss: number };
export function track(a: Animation, name: string, frame: number) {
  const values = a.tracks[name];
  return values?.[frame % values.length] ?? [0, 0];
}

// Two circles intersect at the elbow/knee. Clamp impossible requests to the
// nearest reachable point instead of stretching the limb to hide an error.
export function solve(root: Point, target: number[], def: Pick<Limb, "upper" | "lower" | "bend">): JointPose {
  const [x, y] = root,
    [tx, ty, angle = 0] = target;
  const { upper: u, lower: v } = def;
  const distance = Math.hypot(tx - x, ty - y);
  const ax = distance ? (tx - x) / distance : 0,
    ay = distance ? (ty - y) / distance : 1;
  const reach = Math.min(u + v, Math.max(Math.abs(u - v), distance));
  const along = reach ? (u * u - v * v + reach * reach) / (2 * reach) : 0;
  const offset = Math.sqrt(Math.max(0, u * u - along * along)) * (def.bend === "right" ? 1 : -1);
  const joint: Point = [Math.round(x + ax * along + ay * offset), Math.round(y + ay * along - ax * offset)];
  const end: Point = [Math.round(x + ax * reach), Math.round(y + ay * reach)];
  return { root, joint, end, angle, miss: Math.abs(reach - distance) };
}

export function joints(p: Project, animation: string, frame: number) {
  const a = clip(p, animation);
  const limbs = new Map<string, JointPose | null>();
  const props = new Map<string, JointPose | null>();
  for (const [key, targets] of Object.entries(a.targets ?? {})) {
    const def = p.rig?.[key];
    if (!def) throw Error("Missing limb " + key);
    const parent = p.layers.find((l) => l.name === def.parent);
    if (!parent) throw Error("Missing parent " + def.parent);
    const pose = track(a, parent.name, frame);
    let joint: JointPose | null = null;
    const layer = p.layers.find((l) => l.name === key);
    if (
      pose &&
      parent.visible !== false &&
      included(parent, animation) &&
      layer &&
      layer.visible !== false &&
      included(layer, animation)
    ) {
      const [dx, dy, degrees = 0] = pose;
      const [px, py] = parent.pivot ?? [p.width >> 1, p.height >> 1];
      const x = def.root[0] - px,
        y = def.root[1] - py;
      const r = (degrees * Math.PI) / 180;
      const root: Point = [
        Math.round(px + dx + x * Math.cos(r) - y * Math.sin(r)),
        Math.round(py + dy + x * Math.sin(r) + y * Math.cos(r)),
      ];
      joint = solve(root, targets[frame % targets.length], def);
    }
    limbs.set(key, joint);
    if (def.held) props.set(def.held, joint);
  }
  return { limbs, props };
}

export function tipPixels(tip: string) {
  const rows = tip.split("/"),
    x0 = Math.max(...rows.map((r) => r.length)) >> 1,
    y0 = rows.length >> 1;
  return rows.flatMap((row, j) =>
    Array.from(row, (color, i) => ({ x: i - x0, y: j - y0, color })).filter((c) => c.color !== "."),
  );
}

// Shade the union of the two segments, keeping one continuous contour at the joint.
export function drawLimb(img: Raster, palette: Palette, def: Limb, pose: JointPose) {
  const colors = Array.from(def.colors, (c) => rgba(palette[c]));
  const radius = def.width / 2,
    shift = def.width % 2 ? 0 : 0.5;
  const samples = new Map<number, { x: number; y: number; d: number; light: number }>();
  function segment([ax, ay]: Point, [bx, by]: Point) {
    const vx = bx - ax,
      vy = by - ay;
    const den = vx * vx + vy * vy || 1;
    const right = Math.max(ax, bx) + radius,
      bottom = Math.max(ay, by) + radius;
    for (let y = Math.ceil(Math.min(ay, by) - radius); y <= bottom; y++)
      for (let x = Math.ceil(Math.min(ax, bx) - radius); x <= right; x++) {
        const dx = x - ax - shift,
          dy = y - ay - shift;
        const t = Math.max(0, Math.min(1, (dx * vx + dy * vy) / den));
        const rx = dx - vx * t,
          ry = dy - vy * t;
        const d = Math.hypot(rx, ry);
        if (d > radius) continue;
        const key = y * 16384 + x;
        if (d < (samples.get(key)?.d ?? Infinity)) samples.set(key, { x, y, d, light: -(rx + ry) / radius });
      }
  }
  segment(pose.root, pose.joint);
  segment(pose.joint, pose.end);
  for (const { x, y, d, light } of samples.values()) {
    const shade = d > radius - 0.8 && def.width > 2 ? 0 : light > 0.38 ? 3 : light < -0.15 ? 1 : 2;
    img.set(x, y, colors[shade]);
  }
  if (def.tip)
    for (const { x, y, color } of tipPixels(def.tip))
      img.set(pose.end[0] + x, pose.end[1] + y, rgba(palette[color]));
  return img;
}
