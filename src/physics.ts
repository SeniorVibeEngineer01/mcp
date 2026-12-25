import { core } from "./core.js";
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
  track: Pick<Track, "type" | "box">;
  inv: number;
  gravity: number;
  friction: number;
  bounce: number;
  ox: number;
  oy: number;
};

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
      track: { type, box },
    });
  }
  return result;
}

// Resolve project references and authored positions once. Rust integrates
// the whole timeline, including simultaneous contacts and impulse events.
export function simulate(scene: Animation, load: Load) {
  const all = bodies(scene, load);
  const results = new Map<Actor, Track>();
  if (!all.length) return results;
  const request = {
    durations: scene.durations,
    bodies: all.map((b) => ({
      index: b.index,
      inv: b.inv,
      gravity: b.gravity,
      friction: b.friction,
      bounce: b.bounce,
      p: [b.x, b.y],
      v: [b.vx, b.vy],
      origin: [b.ox, b.oy],
      size: b.track.box.slice(2),
      impulses: b.actor.body?.impulses ?? [],
      path:
        b.track.type === "kinematic"
          ? Array.from({ length: scene.durations.length + 1 }, (_, i) => position(b.actor, i))
          : undefined,
    })),
  };
  const tracks: Omit<Track, "box" | "type">[] = JSON.parse(core.simulate(JSON.stringify(request)));
  all.forEach((b, i) => results.set(b.actor, { ...b.track, ...tracks[i] }));
  return results;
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
