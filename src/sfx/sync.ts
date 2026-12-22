import { clip, type Project as Art, type Actor, type Effect, validate } from "../model.js";
import { Renderer } from "../render.js";
import { Store } from "../store.js";
import { activeLimbs, joints } from "../limbs.js";
import { footPositions } from "../scene.js";
import { effectPosition, effectWindow, isBurst } from "../vfx.js";
import { isBed, resolve, type Project, type Cue, type Link } from "./project.js";
import type { Kind } from "./synth.js";

const sounds: Record<Effect["kind"], Kind | undefined> = {
  rain: "rain",
  snow: "wind",
  leaves: "wind",
  fog: "wind",
  fireflies: "crickets",
  fire: "fire",
  smoke: undefined,
  sparks: undefined,
  splash: "splash",
  ripple: "ripple",
  dust: "land",
  impact: "hit",
  magic: "magic",
};
// Give the onset to the impact. Surface motion and insects stay further back.
const gainDb: Partial<Record<Effect["kind"], number>> = { splash: -3, ripple: -14, fireflies: -11, dust: -5 };
type Sample = ReturnType<Renderer["playback"]>["samples"][number];
const starts = (durations: number[]) => {
  let t = 0;
  return durations.map((ms) => {
    const start = t;
    t += ms;
    return start;
  });
};
export function synchronize(r: Renderer, p: Art, link: Link, loop: boolean) {
  const key = link.animation,
    a = clip(p, key);
  const out: Cue[] = [];
  const samples = a.durations.map((_, frame) => ({ frame, x: 0, y: 0 }));
  const pan = (x: number) =>
    Math.round(
      Math.max(-0.85, Math.min(0.85, ((x - (p.width - 1) / 2) * 1.7) / Math.max(1, p.width - 1))) * 100,
    ) / 100;
  const visible = (x: number, y: number) => x >= 0 && x < p.width && y >= 0 && y < p.height;
  const step = link.surface ?? "grass";

  function footsteps(
    sprite: Art,
    actor: Actor,
    placed: Sample[],
    ground: { y: number; local: number; source: string } | undefined,
    tag: string,
  ) {
    if (step === "off" || !ground) return;
    const source = clip(sprite, actor.animation);
    for (const limb of activeLimbs(sprite, source)) {
      if (sprite.rig?.[limb]?.kind !== "leg") continue;
      const points = footPositions(r, { sprite, samples: placed, ground }, actor, limb);
      for (const [frame, foot] of points.entries()) {
        if (!foot?.contact || foot.sole !== ground.y || !visible(foot.x, foot.sole)) continue;
        // A planted foot that spans the loop boundary is still the same step.
        const prev = points.at(frame - 1);
        if ((!frame && !loop) || (prev?.contact && prev.sole === ground.y)) continue;
        out.push({
          id: `step-${tag}-${limb}-${frame}`,
          kind: `step_${step}`,
          frame,
          pan: pan(foot.x),
          gainDb: -2,
        });
      }
    }
  }

  function effects(sprite: Art, animation: string, placed: Sample[], tag: string, actor?: Actor) {
    const src = clip(sprite, animation);
    if (link.effects === false) return;
    const firstCue = out.length;
    // Score the first displayed sample of the contact phase in each cycle.
    // A fitted or offset actor can skip its nominal contact frame.
    const action = src.action;
    if (action?.cue) {
      let sequence = 0;
      for (const [frame, s] of placed.entries()) {
        if (s.frame < action.contact || s.frame >= action.follow) continue;
        const prev = placed[frame - 1];
        if (prev && prev.frame >= action.contact && prev.frame <= s.frame) continue;
        if (
          actor &&
          (s.x + sprite.width <= 0 || s.x >= p.width || s.y + sprite.height <= 0 || s.y >= p.height)
        )
          continue;
        out.push({
          id: `action-${tag}-${++sequence}`,
          kind: action.cue,
          frame,
          pan: actor ? pan(s.x + (sprite.width - 1) / 2) : 0,
        });
      }
    }
    if (!src.effects?.length) return;
    const ms = starts(src.durations);
    for (const e of src.effects) {
      const kind = sounds[e.kind];
      if (!kind) continue;
      const { startMs, endMs } = effectWindow(e, src.durations);
      const bed = isBed(kind);
      let active: Cue | undefined,
        last = -1,
        phase = -1,
        sequence = 0;
      for (const [frame, s] of placed.entries()) {
        const t = ms[s.frame];
        if (t < startMs || t >= endMs) {
          active = undefined;
          continue;
        }
        const anchor = effectPosition(
          r,
          sprite,
          animation,
          s.frame,
          e,
          s.anchors ? joints(sprite, animation, s.frame, s.anchors) : undefined,
        );
        if (!anchor) {
          active = undefined;
          continue;
        }
        const x = s.x + (actor?.flip ? sprite.width - 1 - anchor[0] : anchor[0]);
        const local = e.at || e.limb || e.bone || e.actor !== undefined || actor;
        if (local && !visible(x, s.y + anchor[1])) {
          active = undefined;
          continue;
        }
        const cycle = Math.floor(
          ((t - startMs) * (isBurst(e.kind) ? (e.cycles ?? 1) : 1)) / (endMs - startMs),
        );
        // Follow the frames actually displayed after fitting, offsets and skipped poses.
        if (!active || (!bed && (t < last || cycle !== phase))) {
          active = {
            id: `fx-${tag}-${e.id}-${++sequence}`,
            kind,
            frame,
            pan: local ? pan(x) : 0,
            gainDb: gainDb[e.kind] ?? (bed ? -3 : 0),
          };
          if (
            !action?.cue ||
            !out
              .slice(firstCue)
              .some((e) => e.id.startsWith("action-") && e.frame === frame && e.kind === kind)
          )
            out.push(active);
        }
        if (bed) active.durationMs = (active.durationMs ?? 0) + a.durations[frame];
        phase = cycle;
        last = t;
      }
    }
  }
  effects(p, key, samples, "clip");
  if (a.ground)
    footsteps(
      p,
      { project: p.id, animation: key, x: 0, y: 0 },
      samples,
      { y: a.ground.y, local: a.ground.y, source: "clip" },
      "clip",
    );
  for (const [i, actor] of (a.actors ?? []).entries()) {
    const play = r.playback(a, actor);
    effects(play.sprite, actor.animation, play.samples, "actor" + i, actor);
    footsteps(play.sprite, actor, play.samples, play.ground, "actor" + i);
  }
  return out;
}

export function prepare(p: Project, artRoot: string) {
  if (!p.clip) return { timeline: resolve(p) };
  const store = new Store(artRoot);
  // One snapshot per request for both automatic cue placement and the preview sheet.
  const cache = new Map<string, Art>();
  const load = (key: string) => {
    const art = cache.get(key) ?? store.load(key);
    cache.set(key, art);
    return art;
  };
  const art = load(p.clip.project);
  validate(art, load);
  const animation = p.clip.animation;
  const durations = clip(art, animation).durations;
  if (durations.reduce((sum, n) => sum + n, 0) > 180000) throw Error("Choose a clip up to 180 seconds long");
  const renderer = new Renderer(load);
  const cues = synchronize(renderer, art, p.clip, p.loop);
  return { timeline: resolve(p, cues, durations), visual: { renderer, art, animation, durations } };
}
export type Prepared = ReturnType<typeof prepare>;
