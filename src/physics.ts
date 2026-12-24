import { z } from "zod";
import { index, size } from "./fields.js";
import type { Actor, Animation, Project } from "./model.js";

const speed = z.number().min(-4096).max(4096);
const impulse = z.number().min(-100000).max(100000);
const offset = z.int().min(0).max(511);
export const body = z.strictObject({
  type: z
    .enum(["dynamic", "static", "kinematic"])
    .optional()
    .describe(
      "Dynamic by default. Static stays fixed. Kinematic follows path and pushes dynamics without being displaced.",
    ),
  box: z
    .array(z.int().min(0).max(512))
    .length(4)
    .pipe(z.tuple([offset, offset, size, size]))
    .optional()
    .describe(
      "Local [left,top,width,height] in sprite pixels. Mirrors with flip. Omit for the entire sprite canvas.",
    ),
  mass: z.number().min(0.01).max(10000).optional().describe("Dynamic mass, default 1."),
  velocity: z
    .array(speed)
    .length(2)
    .pipe(z.tuple([speed, speed]))
    .optional()
    .describe("Starting [vx,vy] in world pixels per second."),
  gravity: speed.optional().describe("Vertical acceleration in pixels/s², positive down. Default 0."),
  friction: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("Contact friction, default 0. Higher coefficient applies."),
  restitution: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("Bounce, 0 to 1. The higher value of the two bodies applies."),
  impulses: z
    .array(z.strictObject({ frame: index, x: impulse, y: impulse }))
    .max(180)
    .optional()
    .describe("World impulses at frame start. Velocity changes by [x,y]/mass."),
});

type Load = (id: string) => Project;
type Box = [number, number, number, number];
type Event = {
  kind: "impact" | "impulse";
  frame: number;
  timeMs: number;
  other?: number;
  impulse: [number, number];
};
type State = { x: number; y: number; vx: number; vy: number };
type Sample = State & { contacts: number[] };
type Track = {
  type: "dynamic" | "static" | "kinematic";
  box: Box;
  samples: Sample[];
  events: Event[];
  eventCount: number;
  final: State;
};
type Body = State & {
  index: number;
  actor: Actor;
  track: Track;
  inv: number;
  gravity: number;
  friction: number;
  bounce: number;
  ox: number;
  oy: number;
};
const epsilon = 1e-8;

// Keep the same authored, pixel-snapped path for regular sprites and kinematic drivers.
export function position(actor: Actor, i: number): [number, number] {
  let prev = 0,
    x = actor.x,
    y = actor.y;
  for (const [t, u, v] of actor.path ?? []) {
    if (i < t) {
      const f = (i - prev) / (t - prev);
      return [Math.round(x + f * (u - x)), Math.round(y + f * (v - y))];
    }
    prev = t;
    x = u;
    y = v;
  }
  return [x, y];
}

function bodies(scene: Animation, load: Load) {
  const result: Body[] = [];
  for (const [index, actor] of (scene.actors ?? []).entries()) {
    const b = actor.body;
    if (!b) continue;
    const type = b.type ?? "dynamic";
    if (type !== "kinematic" && actor.path?.length) throw Error("Only kinematic bodies follow actor.path");
    if (
      type !== "dynamic" &&
      (b.mass !== undefined || b.velocity || b.gravity !== undefined || b.impulses?.length)
    )
      throw Error("Only dynamic bodies accept mass, velocity, gravity or impulses");
    if (b.impulses?.some((i) => i.frame >= scene.durations.length)) throw Error("Impulse outside timeline");
    const sprite = load(actor.project);
    const [left, top, w, h] = b.box ?? [0, 0, sprite.width, sprite.height];
    if (left + w > sprite.width || top + h > sprite.height) throw Error("Body box outside sprite canvas");
    const box: Box = [actor.flip ? sprite.width - left - w : left, top, w, h];
    const [x, y] = position(actor, 0);
    const [vx, vy] = b.velocity ?? [0, 0];
    const ox = box[0] + w / 2,
      oy = top + h / 2;
    const state = { x, y, vx, vy };
    for (const other of result) {
      const [, , ow, oh] = other.track.box;
      if (Math.abs(x + ox - other.x) < (w + ow) / 2 && Math.abs(y + oy - other.y) < (h + oh) / 2)
        throw Error(
          "Actor bodies " + other.index + " and " + index + " overlap at frame 0. Adjust box or position.",
        );
    }
    result.push({
      index,
      actor,
      ox,
      oy,
      x: x + ox,
      y: y + oy,
      vx,
      vy,
      inv: type === "dynamic" ? 1 / (b.mass ?? 1) : 0,
      gravity: b.gravity ?? 0,
      friction: b.friction ?? 0,
      bounce: b.restitution ?? 0,
      track: { type, box, samples: [], events: [], eventCount: 0, final: state },
    });
  }
  return result;
}

export function validatePhysics(scene: Animation, load: Load) {
  bodies(scene, load);
}

// Box centers move continuously in world space. Compute entry into the rectangle
// of relative offsets for which the boxes intersect. Reject grazing corners and
// tangential slides along a shared edge.
function collision(a: Body, b: Body, remaining: number) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const vx = a.vx - b.vx,
    vy = a.vy - b.vy;
  const w = (a.track.box[2] + b.track.box[2]) / 2,
    h = (a.track.box[3] + b.track.box[3]) / 2;
  const xGap = Math.abs(dx) - w,
    yGap = Math.abs(dy) - h;
  if (xGap >= -epsilon && Math.sign(dx) * vx <= epsilon) return;
  if (yGap >= -epsilon && Math.sign(dy) * vy <= epsilon) return;
  const tx = xGap >= -epsilon ? Math.max(0, xGap) / Math.abs(vx) : -Infinity;
  const ty = yGap >= -epsilon ? Math.max(0, yGap) / Math.abs(vy) : -Infinity;
  const time = Math.max(tx, ty);
  if (!Number.isFinite(time) || time > remaining + 1e-12) return;
  const horizontal = tx >= ty;
  const tangent = horizontal ? dy - vy * time : dx - vx * time;
  if (Math.abs(tangent) >= (horizontal ? h : w) - epsilon && Math.abs(tx - ty) > 1e-12) return;
  return { a, b, time: Math.min(time, remaining), horizontal, sign: Math.sign(horizontal ? dx : dy) };
}

function record(track: Track, event: Event) {
  track.eventCount++;
  if (track.events.length < 24) track.events.push(event);
}

function resolve(
  all: Body[],
  hit: NonNullable<ReturnType<typeof collision>>,
  frame: number,
  timeMs: number,
  gravityStep: number,
) {
  const { a, b, horizontal, sign } = hit;
  const inverseMass = a.inv + b.inv;
  if (!inverseMass)
    throw Error("Kinematic path crosses an immovable body: actors " + a.index + " and " + b.index);
  const closing = sign * (horizontal ? a.vx - b.vx : a.vy - b.vy);
  // Avoid repeated micro-bounces and impact events for a supported body under gravity.
  const supported = !horizontal && closing <= gravityStep * Math.abs(a.gravity - b.gravity) + epsilon;
  const bounce = supported ? 0 : Math.max(a.bounce, b.bounce);
  const normal = horizontal ? "vx" : "vy",
    tangent = horizontal ? "vy" : "vx";
  function applyContact(left: Body, right: Body, force: number) {
    const limit = Math.max(left.friction, right.friction) * Math.abs(force);
    const friction = Math.min(
      limit,
      Math.max(-limit, (left[tangent] - right[tangent]) / (left.inv + right.inv)),
    );
    left[tangent] -= friction * left.inv;
    right[tangent] += friction * right.inv;
    if (supported) return;
    const jx = horizontal ? force : friction,
      jy = horizontal ? friction : force;
    record(left.track, { kind: "impact", frame, timeMs, other: right.index, impulse: [-jx, -jy] });
    record(right.track, { kind: "impact", frame, timeMs, other: left.index, impulse: [jx, jy] });
  }
  if (bounce || all.length === 2) {
    const force = (sign * (1 + bounce) * closing) / inverseMass;
    a[normal] -= force * a.inv;
    b[normal] += force * b.inv;
    applyContact(a, b, force);
    return;
  }
  // Perfectly inelastic neighbours share one normal velocity. Grow the contact
  // chain only into touching faces that the projected velocity would compress.
  // This avoids converging through thousands of zero-time impacts in a stack.
  const group: { member: Body; parent: number; delta: number }[] = [];
  let fixed = -1,
    mass = 0,
    momentum = 0;
  function include(member: Body, parent: number) {
    if (!member.inv) {
      if (fixed >= 0) throw Error("Actors trapped between incompatible kinematic or static constraints.");
      fixed = group.length;
    } else {
      mass += 1 / member.inv;
      momentum += member[normal] / member.inv;
    }
    group.push({ member, parent, delta: 0 });
  }
  include(a, -1);
  include(b, 0);
  let speed: number;
  expand: for (;;) {
    speed = fixed < 0 ? momentum / mass : group[fixed].member[normal];
    for (let i = 0; i < group.length; i++) {
      const m = group[i].member;
      for (const c of all) {
        if (c === m || (!supported && (m.bounce || c.bounce))) continue;
        const x = c.x - m.x,
          y = c.y - m.y;
        if ((speed - c[normal]) * Math.sign(horizontal ? x : y) <= epsilon) continue;
        const dx = Math.abs(x) - (m.track.box[2] + c.track.box[2]) / 2;
        const dy = Math.abs(y) - (m.track.box[3] + c.track.box[3]) / 2;
        if (Math.abs(horizontal ? dx : dy) > epsilon || (horizontal ? dy : dx) >= -epsilon) continue;
        if (group.some((g) => g.member === c)) continue;
        include(c, i);
        continue expand;
      }
    }
    break;
  }
  for (const entry of group) {
    const m = entry.member;
    if (!m.inv) continue;
    entry.delta = (speed - m[normal]) / m.inv;
    if (fixed >= 0) group[fixed].delta -= entry.delta;
    m[normal] = speed;
  }
  // Every internal contact transmits the net momentum change of its subtree.
  for (let i = group.length - 1; i > 0; i--) {
    const { parent, member, delta } = group[i];
    group[parent].delta += delta;
    applyContact(group[parent].member, member, delta);
  }
}

function state(b: Body): State {
  return { x: b.x - b.ox, y: b.y - b.oy, vx: b.vx, vy: b.vy };
}

function sample(all: Body[]) {
  const contacts = all.map(() => [] as number[]);
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i],
        b = all[j];
      const dx = Math.abs(b.x - a.x) - (a.track.box[2] + b.track.box[2]) / 2;
      const dy = Math.abs(b.y - a.y) - (a.track.box[3] + b.track.box[3]) / 2;
      if (dx <= epsilon && dy <= epsilon) {
        contacts[i].push(b.index);
        contacts[j].push(a.index);
      }
    }
  all.forEach((b, i) => b.track.samples.push({ ...state(b), contacts: contacts[i] }));
}

export function simulate(scene: Animation, load: Load) {
  const all = bodies(scene, load);
  const gravity = all.some((b) => b.gravity);
  const drivers = all.filter((b) => b.track.type === "kinematic");
  function drive(frame: number) {
    const seconds = scene.durations[frame] / 1000;
    for (const b of drivers) {
      const [x, y] = position(b.actor, frame);
      const [nx, ny] = position(b.actor, frame + 1);
      b.x = x + b.ox;
      b.y = y + b.oy;
      b.vx = (nx - x) / seconds;
      b.vy = (ny - y) / seconds;
    }
  }
  let elapsed = 0,
    work = 0;
  for (const [frame, ms] of scene.durations.entries()) {
    const seconds = ms / 1000;
    drive(frame);
    let updated = false;
    for (const b of all) {
      for (const push of b.actor.body!.impulses ?? []) {
        if (push.frame !== frame) continue;
        b.vx += push.x * b.inv;
        b.vy += push.y * b.inv;
        record(b.track, { kind: "impulse", frame, timeMs: elapsed, impulse: [push.x, push.y] });
      }
    }
    const steps = gravity ? Math.ceil(seconds * 60) : 1;
    const dt = seconds / steps;
    // At constant velocity there is no integration timestep. Process the earliest
    // impact and repeat on the unused interval so fast bodies cannot tunnel.
    function advance(start: number, span: number, gravityStep: number) {
      let used = 0;
      for (let contact = 0; ; contact++) {
        work += all.length * all.length;
        if (contact >= 1024 || work > 60_000_000)
          throw Error("Physics contact budget exceeded. Check for trapped bodies or reduce motion.");
        const remaining = span - used;
        let next: ReturnType<typeof collision>;
        for (let i = 0; i < all.length; i++)
          for (let j = i + 1; j < all.length; j++) {
            const hit = collision(all[i], all[j], remaining);
            if (hit && (!next || hit.time < next.time)) next = hit;
          }
        const step = next?.time ?? remaining;
        if (step > 0)
          for (const b of all) {
            b.x += b.vx * step;
            b.y += b.vy * step;
          }
        if (!next) return;
        used += step;
        // A path may stop exactly at the wall. Use the outgoing velocity at
        // a key boundary before deciding whether the solids would intersect.
        if (
          drivers.length &&
          !updated &&
          frame + 1 < scene.durations.length &&
          start + used >= seconds - 1e-12
        ) {
          drive(frame + 1);
          updated = true;
          continue;
        }
        const timeMs = Math.round((elapsed + (start + used) * 1000) * 1e6) / 1e6;
        const at = frame + (timeMs >= elapsed + ms && frame + 1 < scene.durations.length ? 1 : 0);
        resolve(all, next, at, timeMs, gravityStep);
      }
    }
    advance(0, 0, 0);
    sample(all);
    for (let i = 0; i < steps; i++) {
      if (gravity) for (const b of all) b.vy += (b.gravity * dt) / 2;
      advance(i * dt, dt, gravity ? dt : 0);
      if (gravity) for (const b of all) b.vy += (b.gravity * dt) / 2;
    }
    if (gravity) advance(seconds, 0, dt);
    elapsed += ms;
  }
  for (const b of all) b.track.final = state(b);
  return new Map(all.map((b) => [b.actor, b.track]));
}

export function physicsSummary(track: Track) {
  const contacts = new Map<number, number[]>();
  for (const [frame, sample] of track.samples.entries())
    for (const actor of sample.contacts) {
      const frames = contacts.get(actor) ?? [];
      frames.push(frame);
      contacts.set(actor, frames);
    }
  return {
    type: track.type,
    box: track.box,
    first: track.samples[0],
    last: track.samples.at(-1),
    final: track.final,
    contacts: Array.from(contacts, ([other, frames]) => ({
      other,
      first: frames[0],
      last: frames.at(-1),
      frames: frames.length,
    })),
    events: track.events,
    omittedEvents: track.eventCount - track.events.length,
  };
}
