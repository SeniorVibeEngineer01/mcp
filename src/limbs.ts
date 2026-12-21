import { appearance, clip, included, type Animation, type Limb, type Project } from "./model.js";
import { Raster, rgba, type Palette } from "./pixels.js";
import { travel } from "./timing.js";

import { clamp, rad, rounded, sample, skeletonPose, transform, type Point, type Transform } from "./bones.js";
type Chain = Pick<Limb, "upper" | "lower" | "bend" | "swing" | "flex">;
export type JointPose = {
  root: Point;
  joint: Point;
  end: Point;
  angle: number;
  miss: number;
  limited?: boolean;
  locked?: Point;
  fk?: boolean;
  parentAngle?: number;
};
export function track(a: Animation, name: string, frame: number) {
  const values = a.tracks[name];
  return values?.[frame % values.length] ?? [0, 0];
}

export function forward(root: Point, [swing, flex, angle = 0]: number[], def: Chain, parent = 0): JointPose {
  const upper = clamp(swing, def.swing),
    bend = clamp(flex, def.flex ?? [0, 180]);
  const a = (parent + upper) * rad,
    b = a + (def.bend === "right" ? 1 : -1) * bend * rad;
  const j: Point = [root[0] - def.upper * Math.sin(a), root[1] + def.upper * Math.cos(a)];
  const end = rounded([j[0] - def.lower * Math.sin(b), j[1] + def.lower * Math.cos(b)]);
  return {
    root,
    joint: rounded(j),
    end,
    angle,
    miss: 0,
    limited: Math.abs(upper - swing) > 1e-6 || Math.abs(bend - flex) > 1e-6,
    fk: true,
  };
}

// Solve in continuous space first, including bend limits. Only then snap to pixel centers.
export function solve(root: Point, target: number[], def: Chain, parent = 0): JointPose {
  const [x, y] = root,
    [tx, ty, angle = 0] = target;
  const { upper: u, lower: v } = def;
  const distance = Math.hypot(tx - x, ty - y);
  const ax = distance ? (tx - x) / distance : 0,
    ay = distance ? (ty - y) / distance : 1;
  const reach = Math.min(u + v, Math.max(Math.abs(u - v), distance));
  const along = reach ? (u * u - v * v + reach * reach) / (2 * reach) : 0;
  const offset = Math.sqrt(Math.max(0, u * u - along * along)) * (def.bend === "right" ? 1 : -1);
  const jx = ax * along + ay * offset,
    jy = ay * along - ax * offset,
    miss = Math.abs(reach - distance);
  if (def.swing || def.flex) {
    const raw = Math.atan2(-jx, jy) / rad - parent;
    const swing = ((((raw + 180) % 360) + 360) % 360) - 180;
    const flex = Math.acos(Math.max(-1, Math.min(1, (reach * reach - u * u - v * v) / (2 * u * v)))) / rad;
    const result = forward(root, [swing, flex, angle], def, parent);
    if (result.limited) return { ...result, fk: false, miss };
  }
  return {
    root,
    joint: rounded([x + jx, y + jy]),
    end: rounded([x + ax * reach, y + ay * reach]),
    angle,
    miss,
  };
}

export function soleOffset(def: Limb) {
  return Math.max(
    def.lowerArt?.grid ? 0 : Math.floor((def.lowerArt?.width ?? def.width) / 2),
    ...tipPixels(def.tip ?? "X", def.tipPivot).map((c) => c.y),
  );
}

export function lockedTarget(a: Animation, k: string, frame: number, def: Limb): Point | undefined {
  const n = a.durations.length;
  for (const { start, end, x } of a.keys?.locks?.[k] ?? []) {
    const delta = (frame - start + n) % n;
    if (delta <= (end - start + n) % n)
      return [x - travel(a.ground!.advanceX ?? 0, start, start + delta, n), a.ground!.y - soleOffset(def)];
  }
}

export function activeLimbs(p: Project, a: Animation) {
  const names = new Set([
    ...Object.keys(a.targets ?? {}),
    ...Object.keys(a.keys?.ik ?? {}),
    ...Object.keys(a.keys?.fk ?? {}),
  ]);
  if (a.keys)
    for (const k of Object.keys(p.rig ?? {})) {
      if (a.keys.locks?.[k]?.length || (p.animations.base.targets?.[k] && !a.tracks[k])) names.add(k);
    }
  return names;
}

export type Anchors = Map<string, Point>;
export function joints(p: Project, animation: string, frame: number, anchors?: Anchors) {
  const a = clip(p, animation),
    state = skeletonPose(p, a, frame);
  const limbs = new Map<string, JointPose | null>();
  const props = new Map<string, JointPose | null>();
  for (const key of activeLimbs(p, a)) {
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
      included(parent, animation, a, frame) &&
      layer &&
      layer.visible !== false &&
      included(layer, animation, a, frame)
    ) {
      const [dx, dy, degrees = 0] = pose;
      const pivot: Point = parent.pivot ?? [p.width >> 1, p.height >> 1];
      const t: Transform = (def.socket && a.keys
        ? state.bones.get(def.socket)
        : state.layers.get(parent.name)) ?? { pivot, origin: [pivot[0] + dx, pivot[1] + dy], angle: degrees };
      const root = rounded(transform(t, def.root));
      const lock = anchors?.get(key) ?? lockedTarget(a, key, frame, appearance(def, a, key, frame));
      const fk = a.keys?.fk?.[key],
        ik = a.keys?.ik?.[key],
        targets = a.targets?.[key];
      if (fk && !lock)
        joint = forward(root, sample(a.durations, frame, fk, a.keys?.interpolation, true), def, t.angle);
      else {
        const rest = p.animations.base.targets?.[key]?.[0];
        const target = ik
          ? sample(a.durations, frame, ik, a.keys?.interpolation)
          : (targets?.[frame % targets.length] ??
            (rest ? rounded(transform(t, [rest[0], rest[1]])) : undefined));
        if (!lock && !target) throw Error("Missing rest or targets for " + key);
        joint = solve(root, lock ?? target!, def, t.angle);
        if (lock) joint.locked = lock;
      }
      joint.parentAngle = t.angle;
    }
    limbs.set(key, joint);
    if (def.held) props.set(def.held, joint);
  }
  return { limbs, props, ...state };
}
export function tipPixels(tip: string, pivot?: Point) {
  const rows = tip.split("/"),
    x0 = pivot?.[0] ?? Math.max(...rows.map((r) => r.length)) >> 1,
    y0 = pivot?.[1] ?? rows.length >> 1;
  return rows.flatMap((row, j) =>
    Array.from(row, (color, i) => ({ x: i - x0, y: j - y0, color })).filter((c) => c.color !== "."),
  );
}

// Shade the union of the two segments, keeping one continuous contour at the joint.
export function drawLimb(img: Raster, palette: Palette, def: Limb, pose: JointPose) {
  const samples = new Map<number, { x: number; y: number; d: number; color: number }>();
  function segment([ax, ay]: Point, [bx, by]: Point, art?: Limb["upperArt"]) {
    const vx = bx - ax,
      vy = by - ay;
    const den = vx * vx + vy * vy || 1;
    const width = art?.width ?? def.width;
    const colors = Array.from(art?.colors ?? def.colors, (c) => rgba(palette[c]));
    const grid = art?.grid?.split("/");
    const cols = grid ? Math.max(...grid.map((row) => row.length)) : 0;
    const radius = grid ? Math.ceil(cols / 2) + 1 : width / 2,
      shift = grid || width % 2 ? 0 : 0.5;
    const right = Math.max(ax, bx) + radius,
      bottom = Math.max(ay, by) + radius;
    for (let y = Math.ceil(Math.min(ay, by) - radius); y <= bottom; y++)
      for (let x = Math.ceil(Math.min(ax, bx) - radius); x <= right; x++) {
        const dx = x - ax - shift,
          dy = y - ay - shift;
        const along = (dx * vx + dy * vy) / den;
        const key = y * 16384 + x;
        if (grid) {
          // Inverse mapping along the bone, lateral offsets stay in unscaled pixels.
          const len = Math.sqrt(den);
          if (along * len < -0.5 || (along - 1) * len >= 0.5 || (!vx && !vy && (dx || dy))) continue;
          const row = grid[Math.max(0, Math.min(grid.length - 1, Math.round(along * (grid.length - 1))))];
          const c = row[(cols >> 1) + Math.round((dx * vy - dy * vx) / len)];
          if (c && c !== ".") samples.set(key, { x, y, d: -1, color: rgba(palette[c]) });
          continue;
        }
        const t = Math.max(0, Math.min(1, along));
        const rx = dx - vx * t,
          ry = dy - vy * t;
        const d = Math.hypot(rx, ry);
        if (d > radius) continue;
        const light = -(rx + ry) / radius;
        const shade = d > radius - 0.8 && width > 2 ? 0 : light > 0.38 ? 3 : light < -0.15 ? 1 : 2;
        if (d < (samples.get(key)?.d ?? Infinity)) samples.set(key, { x, y, d, color: colors[shade] });
      }
  }
  segment(pose.root, pose.joint, def.upperArt);
  segment(pose.joint, pose.end, def.lowerArt);
  for (const { x, y, color } of samples.values()) img.set(x, y, color);
  if (def.tip)
    for (const { x, y, color } of tipPixels(def.tip, def.tipPivot))
      img.set(pose.end[0] + x, pose.end[1] + y, rgba(palette[color]));
  return img;
}
