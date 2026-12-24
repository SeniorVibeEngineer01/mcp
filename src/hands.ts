import { rad, shortest } from "./bones.js";
import type { JointPose } from "./limbs.js";
import type { Animation, Limb, Project } from "./model.js";

type Drawing = NonNullable<Limb["hands"]>[string];
type Key = NonNullable<Animation["articulation"]>[string][number];
type Control = Omit<Key, "frame">;
type Dot = { x: number; y: number; color: string };

function grid(drawing: Drawing) {
  const rows = drawing.grid.split("/");
  const [x, y] = drawing.pivot ?? [rows[0].length >> 1, rows.length >> 1];
  return { rows, x, y };
}

export function validateHands(p: Project, key: string, def: Limb) {
  if (def.kind !== "arm") throw Error("Hand drawings require an arm: " + key);
  if (def.hand && !def.hands?.[def.hand]) throw Error("Unknown default hand on " + key + ": " + def.hand);
  const poses = Object.entries(def.hands ?? {});
  if (poses.length > 32) throw Error("At most 32 hand drawings on " + key);
  for (const [name, drawing] of poses) {
    const { rows, x, y } = grid(drawing);
    if (rows.length > 31 || rows.some((row) => row.length > 31 || row.length !== rows[0].length))
      throw Error(
        "Hand needs equal rows up to 31x31: " +
          name +
          ". Row widths: " +
          rows
            .map((r) => r.length)
            .slice(0, 31)
            .join(", ") +
          ". Use . to pad transparent pixels.",
      );
    if (x < 0 || y < 0 || x >= rows[0].length || y >= rows.length)
      throw Error("Hand pivot outside drawing: " + name);
    if (!/[A-Za-z0-9]/.test(drawing.grid)) throw Error("Empty hand drawing: " + name);
    for (const c of drawing.grid)
      if (!"./".includes(c) && !p.palette[c]) throw Error("Unknown hand color " + c + " in " + name);
  }
}

export function validateArticulation(p: Project, a: Animation, active: Set<string>) {
  for (const [key, track] of Object.entries(a.articulation ?? {})) {
    const def = p.rig?.[key];
    if (!def || !active.has(key)) throw Error("Articulation needs an active limb: " + key);
    let last = -1,
      hand = def.hand;
    for (const mark of track) {
      if (mark.frame <= last || mark.frame >= a.durations.length)
        throw Error("Articulation needs increasing frames inside clip: " + key);
      last = mark.frame;
      if ((mark.softness ?? 0) > def.upper + def.lower) throw Error("Softness exceeds reach: " + key);
      if (def.kind !== "arm" && (mark.bend !== undefined || mark.shoulder !== undefined))
        throw Error("Elbow and shoulder controls require an arm: " + key);
      if (mark.shoulder && a.keys?.fk?.[key]) throw Error("Shoulder follow requires an IK target: " + key);
      if (mark.hand !== undefined) {
        hand = mark.hand ?? def.hand;
        if (def.kind !== "arm" || (hand && !def.hands?.[hand]))
          throw Error("Unknown hand on " + key + ": " + mark.hand);
      }
      if (mark.angle !== undefined && !hand) throw Error("Select a hand before changing its angle: " + key);
      if (
        mark.hand === undefined &&
        mark.bend === undefined &&
        mark.shoulder === undefined &&
        mark.softness === undefined &&
        mark.angle === undefined &&
        mark.upper === undefined &&
        mark.lower === undefined
      )
        throw Error("Empty articulation key on " + key);
    }
  }
}

// Snapshots include neutral values to stop earlier changes leaking through.
export function fullControl(def: Limb, value: Control = {}): Control {
  const hand = value.hand ?? def.hand ?? null;
  return {
    upper: value.upper ?? 1,
    lower: value.lower ?? 1,
    ...(value.softness != null || def.softness !== undefined
      ? { softness: value.softness ?? def.softness }
      : {}),
    ...(def.kind === "arm" ? { hand, bend: value.bend ?? null, shoulder: value.shoulder ?? 0 } : {}),
    ...(hand ? { angle: value.angle ?? 0 } : {}),
  };
}

export function blendControl(a: Control, b: Control, t: number, hand = t < 0.5 ? a.hand : b.hand): Control {
  const mix = (x = 1, y = 1) => Math.max(0.1, Math.min(1, x + (y - x) * t));
  const start = a.angle ?? 0;
  return {
    upper: mix(a.upper, b.upper),
    lower: mix(a.lower, b.lower),
    // A reset is a discrete change of ownership back to the rig.
    ...(a.softness === null || b.softness === null
      ? { softness: a.softness }
      : a.softness !== undefined || b.softness !== undefined
        ? { softness: (a.softness ?? 0) + ((b.softness ?? 0) - (a.softness ?? 0)) * t }
        : {}),
    ...(a.bend !== undefined || b.bend !== undefined ? { bend: (t < 0.5 ? a.bend : b.bend) ?? null } : {}),
    ...(a.shoulder !== undefined || b.shoulder !== undefined
      ? { shoulder: (a.shoulder ?? 0) * (1 - t) + (b.shoulder ?? 0) * t }
      : {}),
    ...(hand !== undefined ? { hand } : {}),
    ...(hand ? { angle: Math.round(shortest(start + t * shortest((b.angle ?? 0) - start))) } : {}),
  };
}

// Missing properties hold independently. Only full pose-plan snapshots
// interpolate numeric controls. The drawing changes exactly at its key.
export function articulationAt(a: Animation, key: string, frame: number): Control {
  const track = a.articulation?.[key] ?? [];
  if (a.posePlan && track.length && track.every((k) => k.upper !== undefined && k.lower !== undefined)) {
    const n = a.durations.length;
    if (!Number.isInteger(frame) || frame < 0 || frame >= n || track.at(-1)!.frame >= n)
      throw Error("Articulation frame outside timeline: " + key);
    const next = track.findIndex((k) => k.frame > frame);
    const start = track.at(next < 0 ? -1 : next - 1)!,
      end = track[Math.max(0, next)];
    const elapsed = (until: number) => {
      let sum = 0;
      for (let j = start.frame; j !== until; j = (j + 1) % n) sum += a.durations[j];
      return sum;
    };
    const t = a.posePlan.stage === "tween" && start !== end ? elapsed(frame) / elapsed(end.frame) : 0;
    const u = a.keys?.interpolation === "smooth" ? t * t * (3 - 2 * t) : t;
    // Discrete pose choices switch at the authored frame, not halfway
    // through an interpolated change in shoulder follow or reach.
    return { ...blendControl(start, end, u, start.hand), bend: start.bend };
  }
  const result: Control = {};
  for (const mark of track) {
    if (mark.frame > frame) break;
    if (mark.hand !== undefined) result.hand = mark.hand;
    if (mark.bend !== undefined) result.bend = mark.bend;
    if (mark.shoulder !== undefined) result.shoulder = mark.shoulder;
    if (mark.softness !== undefined) result.softness = mark.softness;
    if (mark.angle !== undefined) result.angle = mark.angle;
    if (mark.upper !== undefined) result.upper = mark.upper;
    if (mark.lower !== undefined) result.lower = mark.lower;
  }
  return result;
}

export function handPose(def: Limb, pose: JointPose, control: Control = {}) {
  const name = control.hand ?? def.hand;
  if (!name) return;
  const drawing = def.hands?.[name];
  if (!drawing) throw Error("Unknown hand: " + name);
  const [x, y] = pose.end;
  const lower = Math.atan2(pose.joint[0] - x, y - pose.joint[1]) / rad;
  const base = drawing.follow === "angle" ? pose.angle : drawing.follow === "fixed" ? 0 : lower;
  return { name, angle: base + (control.angle ?? 0) };
}

// Each source pixel is a rotated unit square. Test the nearest four
// destination centers and keep a fallback for thin fingers at diagonals.
export function handPixels(def: Limb, hand: NonNullable<JointPose["hand"]>) {
  const { rows, x: ox, y: oy } = grid(def.hands![hand.name]);
  const a = hand.angle * rad,
    c = Math.cos(a),
    s = Math.sin(a);
  const ink = new Map<number, Dot>(),
    extras: Dot[] = [];
  const index = (x: number, y: number) => y * 128 + x;
  for (const [v, row] of rows.entries())
    for (let u = 0; u < row.length; u++) {
      const color = row[u];
      if (color === ".") continue;
      const px = (u - ox) * c - (v - oy) * s,
        py = (u - ox) * s + (v - oy) * c;
      let hits = 0;
      for (let y = Math.floor(py); y <= Math.ceil(py); y++)
        for (let x = Math.floor(px); x <= Math.ceil(px); x++) {
          const dx = x - px,
            dy = y - py;
          if (Math.round(dx * c + dy * s) || Math.round(dy * c - dx * s)) continue;
          ink.set(index(x, y), { x, y, color });
          hits++;
        }
      if (!hits) extras.push({ x: Math.round(px), y: Math.round(py), color });
    }
  for (const dot of extras) {
    const i = index(dot.x, dot.y);
    if (!ink.has(i)) ink.set(i, dot);
  }
  return [...ink.values()];
}
