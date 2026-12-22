import { z } from "zod";
import type { Animation, Project } from "./model.js";
import { name } from "./fields.js";
import { clamp, rad, shortest, skeletonPose, transform, type Point, type Transform } from "./bones.js";

export const springOptions = z.strictObject({
  chain: z
    .array(name)
    .min(1)
    .max(16)
    .describe(
      "Existing hair, cloth or prop bones, ordered from attachment to tip. First bone must have a parent.",
    ),
  frequencyHz: z
    .number()
    .min(0.25)
    .max(16)
    .optional()
    .describe("Undamped spring frequency, default 2.2 Hz. Lower for soft fabric."),
  damping: z
    .number()
    .min(0.1)
    .max(2)
    .optional()
    .describe("Damping ratio, default 0.48. Below 1 oscillates, 1 critical, above 1 overdamped."),
  inertia: z
    .number()
    .min(0)
    .max(2)
    .optional()
    .describe("Strength of the response to acceleration, default 1."),
  maxSwing: z
    .number()
    .min(0)
    .max(180)
    .optional()
    .describe("Maximum deviation in degrees from the guide, default 45. Bone limits still apply."),
  length: z
    .number()
    .min(1)
    .max(512)
    .optional()
    .describe("Tip length in pixels. Defaults to the preceding link length or 8 px."),
  direction: z
    .number()
    .min(-360)
    .max(360)
    .optional()
    .describe(
      "Rest direction of last segment in degrees clockwise from down. Defaults to the previous link direction or down.",
    ),
  rest: z
    .array(z.int().min(-180).max(180))
    .min(1)
    .max(16)
    .optional()
    .describe(
      "One neutral angle per selected bone. Otherwise existing rotation channels guide the simulation.",
    ),
  loop: z
    .boolean()
    .optional()
    .describe("Solve the periodic starting condition. Default true. False starts at rest."),
});

type Settings = z.infer<typeof springOptions>;
type Bone = NonNullable<Project["bones"]>[string];
type Guide = { origin: Point; angle: number; local: number; offset: number };

// Exact solution of x'' + 2*zeta*omega*x' + omega²*x = 0. No substep size
// depends on frame count, so a held frame cannot make the integrator explode.
function oscillator(dt: number, omega: number, damping: number) {
  const decay = omega * damping;
  const rate = omega * Math.sqrt(Math.abs(1 - damping * damping));
  const e = Math.exp(-decay * dt);
  let c = e,
    s = e * dt;
  if (damping < 1) {
    c = e * Math.cos(rate * dt);
    s = (e * Math.sin(rate * dt)) / rate;
  } else if (damping > 1) {
    const slow = Math.exp((rate - decay) * dt),
      fast = Math.exp(-(rate + decay) * dt);
    c = (slow + fast) / 2;
    s = (slow - fast) / (2 * rate);
  }
  return { xx: c + decay * s, xv: s, vx: -omega * omega * s, vv: c - decay * s };
}

function simulate(
  guide: Guide[],
  durations: number[],
  limit: Point | undefined,
  length: number,
  direction: number,
  o: Settings,
) {
  const omega = 2 * Math.PI * (o.frequencyHz ?? 2.2),
    damping = o.damping ?? 0.48,
    max = o.maxSwing ?? 45;
  const n = guide.length,
    loop = o.loop ?? true;
  // Parent translation and rotation have constant velocity between samples.
  // Changes in velocity give the free end a tangential impulse at each key.
  const velocities = guide.map((g, i) => {
    const next = guide[(i + 1) % n],
      dt = durations[i] / 1000;
    return {
      x: (next.origin[0] - g.origin[0]) / dt,
      y: (next.origin[1] - g.origin[1]) / dt,
      turn: shortest(next.angle - g.angle) / dt,
    };
  });
  const steps = guide.map((g, i) => {
    const v = velocities[i],
      prev = !loop && i === 0 ? { x: 0, y: 0, turn: 0 } : velocities[(i + n - 1) % n];
    const theta = (direction + g.angle) * rad;
    const kick =
      ((v.x - prev.x) * Math.cos(theta) + (v.y - prev.y) * Math.sin(theta)) / (length * rad) -
      (v.turn - prev.turn);
    const target = guide[(i + 1) % n].local;
    const lo = limit ? Math.max(-max, limit[0] - target) : -max;
    const hi = limit ? Math.min(max, limit[1] - target) : max;
    return { ...oscillator(durations[i] / 1000, omega, damping), impulse: kick * (o.inertia ?? 1), lo, hi };
  });
  const angles = new Array<number>(n);
  let x = 0,
    v = 0,
    stops = 0,
    residual = 0;
  // At a loop boundary match both angular position and velocity. Iterate
  // whole cycles because hard stops make this a nonlinear boundary condition.
  for (let round = 0; round < 4096; round++) {
    const x0 = x,
      v0 = v;
    stops = 0;
    for (const [i, s] of steps.entries()) {
      angles[i] = x;
      if (!loop && i === n - 1) break;
      v += s.impulse;
      const nextX = s.xx * x + s.xv * v;
      v = s.vx * x + s.vv * v;
      x = Math.min(s.hi, Math.max(s.lo, nextX));
      if (x !== nextX) {
        stops++;
        if ((nextX - x) * v > 0) v = 0;
      }
    }
    if (!loop) break;
    residual = Math.max(Math.abs(x - x0), Math.abs(v - v0) / omega);
    if (residual < 1e-7) break;
  }
  if (residual > 0.01) throw Error("Spring loop did not settle. Increase damping or reduce inertia.");
  return { angles, stops, residual };
}

// Existing lag and drag stay in the shared skeleton. Subtract their effect
// only from this clip's new keys so the renderer does not apply inertia twice.
function guideFor(b: Bone, parents: Transform[], local: number[][], rest?: number): Guide[] {
  return parents.map((parent, i) => {
    const p: Point = [b.pivot[0] + local[i][0], b.pivot[1] + local[i][1]];
    const origin = transform(parent, p);
    const target = clamp(rest ?? local[i][2], b.limit);
    let offset = 0;
    if (b.lag || b.drag) {
      const n = parents.length,
        prior = parents[(i + n - ((b.lag ?? 1) % n)) % n];
      offset = shortest(prior.angle - parent.angle) + (origin[0] - transform(prior, p)[0]) * (b.drag ?? 0);
    }
    return { origin, angle: parent.angle + target, local: target, offset };
  });
}

function linkSize(a: Point, b: Point) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  return { length: Math.hypot(dx, dy) || 8, direction: dx || dy ? Math.atan2(-dx, dy) / rad : 0 };
}

export function bakeSpring(p: Project, key: string, input: z.input<typeof springOptions>) {
  const o = springOptions.parse(input);
  const a: Animation = p.animations[key],
    bones = p.bones;
  if (!Object.hasOwn(p.animations, key) || key === "base" || !a.keys || !bones || a.durations.length < 2)
    throw Error("Secondary motion requires a keyed bone clip with at least two frames");
  if (o.rest && o.rest.length !== o.chain.length) throw Error("Set one rest angle per selected bone");
  for (const [j, k] of o.chain.entries()) {
    if (!Object.hasOwn(bones, k)) throw Error("Unknown spring bone " + k);
    if (!bones[k].parent || (j && bones[k].parent !== o.chain[j - 1]))
      throw Error("Expected a child attached to a parent, in chain order: " + k);
  }
  const snapshots = a.durations.map((_, i) => skeletonPose(p, a, i).bones);
  let parents: Transform[] = snapshots.map((s) => s.get(bones[o.chain[0]].parent!)!);
  const keys = structuredClone(a.keys);
  keys.bones ??= {};
  let link = { length: 8, direction: 0 };
  const report = [];
  for (const [j, k] of o.chain.entries()) {
    const bone = bones[k];
    const local = snapshots.map((s) => s.get(k)!.local);
    const guide = guideFor(bone, parents, local, o.rest?.[j]);
    link =
      j + 1 < o.chain.length
        ? linkSize(bone.pivot, bones[o.chain[j + 1]].pivot)
        : { length: o.length ?? link.length, direction: o.direction ?? link.direction };
    const result = simulate(guide, a.durations, bone.limit, link.length, link.direction, o);
    const path: number[][] = [];
    const relative: number[] = [];
    // Propagate the rounded, actually displayed parent angles down the chain.
    parents = guide.map((g, i) => {
      let angle = Math.round(g.local + result.angles[i] - g.offset);
      if (bone.limit) {
        const lo = Math.ceil(bone.limit[0] - g.offset),
          hi = Math.floor(bone.limit[1] - g.offset);
        if (lo <= hi) angle = clamp(angle, [lo, hi]);
      }
      if (Math.abs(angle) > 2048)
        throw Error("Spring key outside range on " + k + ". Reduce inherited drag.");
      path.push([i, local[i][0], local[i][1], angle]);
      const shown = clamp(angle + g.offset, bone.limit);
      relative.push(shown);
      return { pivot: bone.pivot, origin: g.origin, angle: parents[i].angle + shown };
    });
    keys.bones[k] = path;
    if (keys.curves?.bones) delete keys.curves.bones[k];
    report.push({
      bone: k,
      range: [Math.min(...relative), Math.max(...relative)],
      stops: result.stops,
      peakSwing: Math.max(...result.angles.map(Math.abs)),
      loopError: result.residual,
    });
  }
  a.keys = keys;
  return {
    frames: a.durations.length,
    loop: o.loop ?? true,
    frequencyHz: o.frequencyHz ?? 2.2,
    damping: o.damping ?? 0.48,
    links: report,
  };
}
