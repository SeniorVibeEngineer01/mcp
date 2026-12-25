import { core } from "./core.js";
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

function simulate(
  guide: Guide[],
  durations: number[],
  limit: Point | undefined,
  length: number,
  direction: number,
  o: Settings,
) {
  return core.spring(
    guide.map((g) => [...g.origin, g.angle, g.local]),
    durations,
    [
      length,
      direction,
      o.frequencyHz ?? 2.2,
      o.damping ?? 0.48,
      o.maxSwing ?? 45,
      o.inertia ?? 1,
      ...(limit ?? [-Infinity, Infinity]),
    ],
    o.loop ?? true,
  );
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
