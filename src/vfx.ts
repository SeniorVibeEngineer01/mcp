import { clip, type Effect, type Project } from "./model.js";
import { joints } from "./limbs.js";
import { transform, rounded, type Point } from "./bones.js";
import type { Renderer } from "./render.js";
import type { Raster } from "./pixels.js";
import { paintParticles } from "./vfx-particles.js";
import { viewFor, type CameraFrame } from "./camera.js";

export { effect, effects, kinds, type Effect } from "./model.js";

export { isBurst } from "./vfx-particles.js";

// start and end are inclusive frame numbers. Audio consumes half-open millisecond intervals.
export function effectWindow(e: Effect, durations: number[]) {
  const start = e.start ?? 0,
    end = e.end ?? durations.length - 1;
  if (start < 0 || start > end || end >= durations.length) throw Error("Effect window outside clip: " + e.id);
  let startMs = 0,
    endMs = 0;
  for (let i = 0; i <= end; i++) {
    if (i === start) startMs = endMs;
    endMs += durations[i];
  }
  return { startMs, endMs };
}

type Pose = ReturnType<typeof joints>;
function attach(p: Project, e: Effect, rig?: Pose): Point | undefined {
  const [dx, dy] = e.at ?? [0, 0];
  if (e.limb) {
    // The referenced sprite may have changed since the scene was saved.
    const pose = rig!.limbs.get(e.limb);
    if (pose === undefined) throw Error("Unknown or inactive effect limb " + e.limb);
    if (!pose) return;
    const [x, y] = pose[e.joint ?? "end"];
    return [x + dx, y + dy];
  }
  if (e.bone) {
    const pivot = p.bones?.[e.bone]?.pivot;
    if (!pivot) throw Error("Unknown effect bone " + e.bone);
    const bone = rig!.bones.get(e.bone);
    const point: Point = [pivot[0] + dx, pivot[1] + dy];
    return bone ? rounded(transform(bone, point)) : point;
  }
  const center: Point = [p.width >> 1, p.height >> 1];
  return e.actor === undefined ? (e.at ?? center) : [center[0] + dx, center[1] + dy];
}

// Use the renderer's actual scene sample, including retiming, flips and grounded feet.
export function effectPosition(
  renderer: Renderer,
  p: Project,
  key: string,
  frame: number,
  e: Effect,
  local?: Pose,
): Point | undefined {
  const a = clip(p, key);
  if (!Number.isInteger(frame) || frame < 0 || frame >= a.durations.length)
    throw Error("Frame out of bounds " + frame);
  const rigged = !!(e.limb || e.bone);
  if (e.actor === undefined) return attach(p, e, local ?? (rigged ? joints(p, key, frame) : undefined));
  const actor = a.actors?.[e.actor];
  if (!actor) throw Error("Unknown actor for effect " + e.id);
  const { sprite, samples } = renderer.playback(a, actor);
  const s = samples[frame];
  const anchor = attach(sprite, e, rigged ? joints(sprite, actor.animation, s.frame, s.anchors) : undefined);
  if (!anchor) return;
  return [s.x + (actor.flip ? sprite.width - 1 - anchor[0] : anchor[0]), s.y + anchor[1]];
}

export function drawEffects(
  renderer: Renderer,
  img: Raster,
  p: Project,
  key: string,
  frame: number,
  pose: Pose,
  plane: NonNullable<Effect["plane"]>,
  camera?: CameraFrame,
) {
  const a = clip(p, key);
  for (const e of a.effects ?? []) {
    if ((e.plane ?? "front") !== plane || frame < (e.start ?? 0) || frame > (e.end ?? Infinity)) continue;
    const origin = effectPosition(renderer, p, key, frame, e, pose);
    if (!origin) continue;
    const { startMs, endMs } = effectWindow(e, a.durations);
    const ms = a.durations.slice(0, frame).reduce((sum, d) => sum + d, 0);
    const span = endMs - startMs;
    const frames = (e.end ?? a.durations.length - 1) - (e.start ?? 0) + 1;
    // Global weather fills the viewport. Local effects follow their anchor,
    // including the parallax factor of an actor.
    const global =
      !e.at &&
      !e.bone &&
      !e.limb &&
      e.actor === undefined &&
      !e.radius &&
      ["rain", "snow", "leaves", "fog", "fireflies"].includes(e.kind);
    const view = camera && !global ? viewFor(a, frame, e.actor, camera) : undefined;
    paintParticles(img, p.palette, e, origin, ms - startMs, span, frames, view);
  }
}
