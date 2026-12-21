import { appearance, type Project, type Animation } from "./model.js";
import { soleOffset, joints, solve } from "./limbs.js";
import { distance } from "./timing.js";

export type Pose = { key: string; a: Animation; i: number; state: ReturnType<typeof joints> };
export type Moment = { left: Pose; right: Pose; t: number; ms: number };
function planted(p: Project, v: Pose, k: string) {
  const limb = v.state.limbs.get(k);
  return (
    !!limb && !!v.a.ground && limb.end[1] + soleOffset(appearance(p.rig![k], v.a, k, v.i)) === v.a.ground.y
  );
}
const step = (v: Pose) => distance(v.a.ground, v.i, v.i + 1, v.a.durations.length);
const speed = (v: Pose) => (v.a.ground?.advanceX ?? step(v) ?? 0) / v.a.durations[v.i];

// Evaluate both seams in physical time. A cyclic rotation preserves every original pose.
export function matchPhase(p: Project, a: Pose[], b: Pose[], bridge: number[], loop: boolean) {
  const legs = [...a[0].state.limbs.keys()].filter(
    (k) => p.rig![k].kind === "leg" && b[0].state.limbs.has(k),
  );
  if (!legs.length) return 0;
  const duration = bridge.reduce((t, ms) => t + ms, 0);
  const seam = (left: Pose, right: Pose, prev: Pose, next: Pose) => {
    const travel = speed(left) * left.a.durations[left.i] + (duration * (speed(left) + speed(right))) / 2;
    let cost = 0;
    for (const k of legs) {
      const u = left.state.limbs.get(k),
        v = right.state.limbs.get(k);
      if (!u || !v) return Infinity;
      const near = planted(p, left, k),
        far = planted(p, right, k);
      const length = p.rig![k].upper + p.rig![k].lower;
      // Prefer continuing a stance, or taking over with the other foot at lift-off.
      const dx = v.end[0] + travel - u.end[0];
      if (near && far) cost += Math.min(3, (Math.abs(dx) / length) * 4);
      else if (near || far) cost += 0.7;
      else cost += 0.4;
      const pa = prev.state.limbs.get(k),
        pb = next.state.limbs.get(k);
      if (pa && pb)
        for (const d of [0, 1]) {
          const vo = (u.end[d] - pa.end[d]) / prev.a.durations[prev.i],
            vi = (pb.end[d] - v.end[d]) / right.a.durations[right.i];
          cost += (Math.abs(vo - vi) * 25) / length;
        }
      cost += Math.hypot(u.joint[0] - v.joint[0], u.joint[1] - v.joint[1]) / length;
    }
    return cost;
  };
  let best = Infinity,
    rotation = 0;
  for (let j = 0; j < b.length; j++) {
    const at = (d: number) => b[(j + d + b.length * 2) % b.length];
    const value =
      seam(a.at(-1)!, at(0), a.at(-2) ?? a[0], at(1)) + (loop ? seam(at(-1), a[0], at(-2), a[1] ?? a[0]) : 0);
    if (value < best) {
      rotation = j;
      best = value;
    }
  }
  return rotation;
}

export function travelCurve(timeline: Moment[]) {
  if (timeline.some((m) => step(m.left) === undefined || step(m.right) === undefined)) return;
  let cumulative = 0;
  return timeline.map((m) => {
    if (m.left === m.right) {
      cumulative = 0;
      return step(m.left)!;
    }
    const before = Math.round(cumulative);
    cumulative += m.ms * ((1 - m.t) * speed(m.left) + m.t * speed(m.right));
    const dx = Math.round(cumulative) - before;
    if (Math.abs(dx) > 2048) throw Error("Bridge step too large. Shorten in-between durations.");
    return dx;
  });
}

// Translate a planted ankle by the exact accumulated integer distance. If the upcoming
// footprint differs, make a swing between release and planting instead of sliding.
export function bridgeLeg(p: Project, out: Animation, k: string, m: Moment, i: number, j: number, n: number) {
  const { left, right, t } = m;
  const strides = out.ground!.stepsX!;
  const x = left.state.limbs.get(k)!.end,
    y = right.state.limbs.get(k)!.end;
  const before = planted(p, left, k),
    after = planted(p, right, k);
  const sum = (start: number, end: number) => strides.slice(start, end).reduce((a, b) => a + b, 0);
  const offset = sum(i - j, i),
    rest = sum(i, i + n - j + 1);
  const first = x[0] - offset,
    last = y[0] + rest;
  const leg = p.rig![k],
    sole = out.ground!.y - soleOffset(appearance(leg, out, k, i));
  const onBoth = before && after;
  if (onBoth && first === last) return [first, sole];
  const release = before ? Math.floor((n + 1) * (onBoth ? 0.25 : 0.5)) : 0;
  const plant = after ? Math.ceil((n + 1) * (onBoth ? 0.75 : 0.5)) : n + 1;
  if (before && j <= release) return [first, sole];
  if (after && j >= plant) return [last, sole];
  const f = (j - release) / (plant - release);
  const ease = f * f * (3 - 2 * f);
  const lift = onBoth ? Math.max(1, Math.round((leg.upper + leg.lower) * 0.18 * Math.sin(f * Math.PI))) : 0;
  const px = Math.round((before ? first : x[0]) * (1 - ease) + (after ? last : y[0]) * ease);
  const py = Math.min(sole - 1, Math.round(x[1] + (y[1] - x[1]) * t) - lift);
  return [px, py];
}

// A long stride can carry a foot past the leg's reach before toe-off. Release that
// foot earlier instead of dragging it along the ground. Never edit a source frame.
export function fitSwing(p: Project, key: string, a: Animation, timeline: Moment[], legs: string[]) {
  const draft = { ...p, animations: { ...p.animations, [key]: a } };
  const adjusted: { frame: number; limb: string }[] = [];
  for (const [i, m] of timeline.entries()) {
    if (!m.t) continue;
    const pose = joints(draft, key, i);
    for (const k of legs) {
      const limb = pose.limbs.get(k),
        path = a.keys?.ik?.[k] ?? a.targets?.[k];
      if (!path || !limb || (!limb.miss && !limb.limited)) continue;
      const shift = a.keys?.ik?.[k] ? 1 : 0,
        def = appearance(p.rig![k], a, k, i);
      const maxY = a.ground!.y - soleOffset(def) - 1,
        goal = path[i];
      // Search in a bounded neighborhood of the projected endpoint. If none is
      // feasible keep the warning rather than fabricated support.
      let best = Infinity,
        point: number[] | undefined;
      for (let dx = -3; dx <= 3; dx++)
        for (let dy = -4; dy <= 2; dy++) {
          const x = limb.end[0] + dx,
            y = Math.min(maxY, limb.end[1] + dy);
          if (x < 0 || x >= p.width || y < 0) continue;
          const cost = (x - goal[shift]) ** 2 * 2 + (y - goal[shift + 1]) ** 2;
          if (cost >= best) continue;
          const solved = solve(limb.root, [x, y], def, limb.parentAngle);
          if (solved.miss > 1e-6 || solved.limited) continue;
          best = cost;
          point = [x, y];
        }
      if (point) {
        goal.splice(shift, 2, ...point);
        adjusted.push({ frame: i, limb: k });
      }
    }
  }
  return adjusted;
}
