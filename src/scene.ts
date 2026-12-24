import { clip, type Actor, type Animation, type Project } from "./model.js";
import { activeLimbs, joints, soleOffset, solve, tipPixels, type Anchors, type JointPose } from "./limbs.js";
import { footContact } from "./motion.js";
import { armReview } from "./arm-review.js";
import { spatialReview } from "./spatial-review.js";
import type { Renderer } from "./render.js";
import { position, simulate, physicsSummary } from "./physics.js";

function atTime(ms: number, timings: number[]) {
  ms %= timings.reduce((a, b) => a + b, 0);
  for (const [i, t] of timings.entries()) {
    if (ms < t) return i;
    ms -= t;
  }
  return 0;
}

const duration = (a: Animation) => a.durations.reduce((sum, t) => sum + t, 0);
const mirror = (x: number, sprite: Project, actor: Actor) => (actor.flip ? sprite.width - 1 - x : x);
type Placement = { frame: number; x: number; y: number; anchors?: Anchors };

// All actors in a render request share one solved timeline. Seeking or requesting a
// skeleton, a material mask or an isolated frame cannot advance the simulation.
const simulations = new WeakMap<Renderer, WeakMap<Animation, ReturnType<typeof simulate>>>();
function physicsTracks(renderer: Renderer, scene: Animation) {
  let cache = simulations.get(renderer);
  if (!cache) {
    cache = new WeakMap();
    simulations.set(renderer, cache);
  }
  let tracks = cache.get(scene);
  if (!tracks) {
    tracks = simulate(scene, (id) => renderer.sprite(id));
    cache.set(scene, tracks);
  }
  return tracks;
}

export function physicsFrame(renderer: Renderer, scene: Animation, frame: number) {
  const tracks = physicsTracks(renderer, scene);
  return scene.actors?.flatMap((actor, index) => {
    const track = tracks.get(actor);
    if (!track) return [];
    return [{ index, ...track.samples[frame], events: track.events.filter((e) => e.frame === frame) }];
  });
}

function grounding(sprite: Project, source: Animation, actor: Actor, scene: Animation) {
  const others = new Set(Object.values(sprite.animations).flatMap((a) => (a.ground ? [a.ground.y] : [])));
  const local = source.ground?.y ?? (others.size === 1 ? [...others][0] : undefined);
  const y = actor.groundY ?? scene.ground?.y ?? (local === undefined ? undefined : actor.y + local);
  if (y === undefined) return;
  return {
    y,
    local: local ?? y - actor.y,
    source:
      actor.groundY !== undefined ? "actor" : scene.ground ? "scene" : source.ground ? "clip" : "inferred",
  };
}

// Use the same sampled sprite frame, path rounding and reflection for rendering and checks.
export function playback(renderer: Renderer, scene: Animation, actor: Actor, sprite: Project) {
  const source = clip(sprite, actor.animation);
  if (source.actors?.length) throw Error("Nested scenes are not supported");
  const period = duration(source),
    length = duration(scene);
  const fit = Math.max(1, Math.min(scene.durations.length, Math.round(length / period)));
  const cycles = actor.cycles === "fit" ? fit : actor.cycles;
  const frameAt = (ms: number) =>
    atTime(
      (cycles ? Math.floor((ms * cycles * period) / length) : ms) + (actor.offsetMs ?? 0),
      source.durations,
    );
  const physics = actor.body ? physicsTracks(renderer, scene).get(actor) : undefined;
  let time = 0;
  const samples: Placement[] = scene.durations.map((ms, i) => {
    const sample = physics?.samples[i];
    const [x, y] = sample ? [Math.round(sample.x + 1e-9), Math.round(sample.y + 1e-9)] : position(actor, i),
      frame = frameAt(time);
    time += ms;
    return { frame, x, y };
  });
  const ground = grounding(sprite, source, actor, scene);
  const legs = [...activeLimbs(sprite, source)].filter((k) => sprite.rig?.[k]?.kind === "leg");
  const result = { sprite, samples, ground, legs, continued: frameAt(length), fit, cycles, physics };
  if (actor.plantFeet) {
    if (!ground || !legs.length)
      throw Error("plantFeet requires active rigged legs and a known ground. Set groundY.");
    const n = samples.length;
    for (const limb of legs) {
      const feet = footPositions(renderer, result, actor, limb);
      // Start after a flight frame so that a stance crossing frame zero stays continuous.
      const start = (feet.findIndex((v) => !v?.contact) + 1) % n;
      for (let j = 0; j < n;) {
        if (!feet[(start + j) % n]?.contact) {
          j++;
          continue;
        }
        const stance: number[] = [];
        while (j < n && feet[(start + j) % n]?.contact) stance.push((start + j++) % n);
        const def = sprite.rig![limb];
        const xs = stance.map((i) => feet[i]!.x).sort((a, b) => a - b);
        const preferred = xs[Math.floor(xs.length / 2)];
        const target = (x: number, i: number): [number, number] => [
          mirror(x - samples[i].x, sprite, actor) + (feet[i]!.pose.foot?.shift ?? 0),
          ground.y - samples[i].y - feet[i]!.pad,
        ];
        // A foot can stay planted only where every pose in the stance can reach.
        // Keep the correction near the original footprint even for impossible paths.
        const possible = (x: number) =>
          stance.every((i) => {
            const pose = feet[i]!.pose;
            const goal = target(x, i);
            const pin = pose.depth
              ? joints(sprite, actor.animation, samples[i].frame, new Map([[limb, goal]])).limbs.get(limb)!
              : solve(pose.root, goal, def, pose.parentAngle, true);
            return pin.miss <= 1e-6 && !pin.limited;
          });
        let fixed = preferred;
        for (let distance = 0; distance <= def.upper + def.lower; distance++) {
          if (possible(preferred - distance)) {
            fixed = preferred - distance;
            break;
          }
          if (distance && possible(preferred + distance)) {
            fixed = preferred + distance;
            break;
          }
        }
        for (const i of stance) (samples[i].anchors ??= new Map()).set(limb, target(fixed, i));
      }
    }
  }
  return result;
}
type Playback = ReturnType<typeof playback>;
export function footPositions(
  renderer: Renderer,
  play: Pick<Playback, "sprite" | "samples" | "ground">,
  actor: Actor,
  limb: string,
) {
  const { sprite, ground } = play,
    def = sprite.rig![limb];
  const down = soleOffset(def),
    side = Math.max(Math.floor(def.width / 2), ...tipPixels(def.tip ?? "X").map((v) => Math.abs(v.x)));
  const cache = new Map<
    number,
    { contact: boolean; sole: number; x: number; pad: number; miss: boolean; pose: JointPose } | null
  >();
  return play.samples.map((s) => {
    let value = s.anchors ? undefined : cache.get(s.frame);
    if (value === undefined) {
      const pose = joints(sprite, actor.animation, s.frame, s.anchors).limbs.get(limb);
      value = null;
      if (pose) {
        const layer = renderer.frame(sprite, actor.animation, s.frame, limb, true, undefined, s.anchors);
        const { contact, sole } = footContact(
          layer,
          pose,
          s.anchors?.has(limb) ? ground!.y - s.y : ground!.local,
          side,
          down,
        );
        const target = s.anchors?.get(limb);
        value = {
          pose,
          contact,
          sole,
          // Measure the flat footprint. Rolling moves the ankle through an arc,
          // even when the supporting part of the boot never slips.
          x: pose.end[0] - (pose.foot?.shift ?? 0),
          pad: sole - pose.end[1],
          miss:
            !!target &&
            (!contact ||
              target[0] !== pose.end[0] ||
              target[1] !== pose.end[1] ||
              pose.miss > 1e-6 ||
              !!pose.limited),
        };
      }
      if (!s.anchors) cache.set(s.frame, value);
    }
    if (!value) return null;
    const sole = value.sole + s.y;
    // A physical jump lifts the whole sprite, including feet that are down in the source clip.
    const airborne = actor.body && (actor.body.type ?? "dynamic") === "dynamic" && sole < ground!.y;
    return { ...value, contact: value.contact && !airborne, x: s.x + mirror(value.x, sprite, actor), sole };
  });
}

export function sceneAnalysis(renderer: Renderer, p: Project, key: string) {
  const a = clip(p, key);
  if (!a.actors?.length) return;
  return a.actors.map((actor, index) => {
    const play = renderer.playback(a, actor);
    const { samples, sprite, ground, legs, continued, fit, cycles } = play;
    const active = activeLimbs(sprite, clip(sprite, actor.animation));
    const states = active.size
      ? samples.map(({ frame, anchors }) => joints(sprite, actor.animation, frame, anchors))
      : [];
    const spatial = states.length ? spatialReview(sprite, states, a.durations).detail : undefined;
    const arms = [...active].some((k) => sprite.rig?.[k].kind === "arm")
      ? armReview(
          renderer,
          sprite,
          actor.animation,
          states.map((state) => state.limbs),
          samples,
        ).report
      : undefined;
    const first = samples[0],
      last = samples.at(-1)!;
    const expected = renderer.frame(sprite, actor.animation, continued, undefined, true),
      reset = renderer.frame(sprite, actor.animation, first.frame, undefined, true);
    let differingPixels = 0;
    for (let i = 0; i < reset.data.length; i++) if (expected.data[i] !== reset.data[i]) differingPixels++;
    const seamDistance = Math.hypot(first.x - last.x, first.y - last.y);
    const maxStep = Math.max(
      0,
      ...samples.slice(1).map((s, i) => Math.hypot(s.x - samples[i].x, s.y - samples[i].y)),
    );
    const feet = Object.fromEntries(
      (ground ? legs : []).map((limb) => {
        const points = footPositions(renderer, play, actor, limb);
        const slip: number[] = [],
          vertical: number[] = [],
          lockMiss: number[] = [];
        let contacts = 0,
          maxSlip = 0;
        for (const [i, foot] of points.entries()) {
          if (foot?.miss) lockMiss.push(i);
          if (!foot?.contact) continue;
          contacts++;
          if (foot.sole !== ground!.y) vertical.push(i);
          const prev = points[(i + points.length - 1) % points.length];
          if (prev?.contact && prev.x !== foot.x) {
            slip.push(i);
            maxSlip = Math.max(maxSlip, Math.abs(foot.x - prev.x));
          }
        }
        return [limb, { contacts, slip, maxSlip, vertical, lockMiss }];
      }),
    );
    return {
      index,
      project: actor.project,
      animation: actor.animation,
      ...(play.physics ? { physics: physicsSummary(play.physics) } : {}),
      ...(spatial ? { spatial } : {}),
      ...(arms
        ? { arms: { scope: "Self-occlusion within this actor, indexed by scene frame", ...arms } }
        : {}),
      loop: {
        first: first.frame,
        last: last.frame,
        continued,
        differingPixels,
        cycles,
        ...(differingPixels ? { suggestedCycles: fit } : {}),
        pathReset: [first.x - last.x, first.y - last.y],
        pathJump: seamDistance > maxStep + 1,
      },
      ground: legs.length ? (ground ?? "missing") : "no active legs",
      feet,
    };
  });
}
