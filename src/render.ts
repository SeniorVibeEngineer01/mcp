import {
  appearance,
  layerOrder,
  clip,
  included,
  type Project,
  type Actor,
  type Animation,
  type Layer,
} from "./model.js";
import { hex, paint, Raster, type Rect } from "./pixels.js";
import { drawLimb, joints, track, type Anchors } from "./limbs.js";
import { playback } from "./scene.js";
import { skeleton } from "./motion.js";

export const actorBase = 65; // Layer IDs occupy 1..64. Zero is background or a final cel.
// Caches only live for one request so external sprite edits appear on the next preview.
export class Renderer {
  private layers = new Map<Layer, Raster>();
  private sprites = new Map<string, Project>();
  private plays = new WeakMap<Actor, { scene: Animation; play: ReturnType<typeof playback> }>();
  private frames = new Map<string, Raster>();
  private cachedPixels = 0;
  constructor(private load: (key: string) => Project) {}

  playback(scene: Animation, actor: Actor) {
    const cached = this.plays.get(actor);
    if (cached?.scene === scene) return cached.play;
    const sprite = this.sprites.get(actor.project) ?? this.load(actor.project);
    this.sprites.set(actor.project, sprite);
    const play = playback(this, scene, actor, sprite);
    this.plays.set(actor, { scene, play });
    return play;
  }

  hasSkeleton(p: Project, key: string) {
    const a = clip(p, key);
    return !!(
      a.keys ||
      a.targets ||
      a.actors?.some((actor) => {
        const source = clip(this.playback(a, actor).sprite, actor.animation);
        return source.keys || source.targets;
      })
    );
  }

  overlay(img: Raster, p: Project, key: string, i: number) {
    const a = clip(p, key);
    skeleton(img, p, key, i);
    for (const actor of a.actors ?? []) {
      const { sprite, samples } = this.playback(a, actor);
      const { frame, x, y, anchors } = samples[i];
      const overlay = skeleton(
        new Raster(sprite.width, sprite.height),
        sprite,
        actor.animation,
        frame,
        anchors,
      );
      img.blit(overlay, x, y, actor.flip);
    }
    return img;
  }

  layerIds(p: Project, key: string, i: number, anchors?: Anchors) {
    const owners = new Uint8Array(p.width * p.height);
    this.frame(p, key, i, undefined, false, owners, anchors);
    return owners;
  }

  frame(
    p: Project,
    key = "base",
    i = 0,
    solo?: string,
    nested = false,
    owners?: Uint8Array,
    anchors?: Anchors,
  ): Raster {
    const a = clip(p, key);
    if (!Number.isInteger(i) || i < 0 || i >= a.durations.length) throw Error("Frame out of bounds " + i);
    if (nested && a.actors?.length) throw Error("Nested scenes are not supported");
    if (solo && !p.layers.some((l) => l.name === solo)) throw Error("Unknown layer " + solo);
    const img = new Raster(p.width, p.height, owners);
    const rig = joints(p, key, i, anchors);
    for (const id of layerOrder(p, a, i)) {
      const l = p.layers[id];
      if (!included(l, key, a, i) || (solo ? l.name !== solo : l.visible === false)) continue;
      const limb = rig.limbs.get(l.name),
        held = rig.props.get(l.name);
      if (limb === null || held === null) continue;
      const pose = track(a, l.name, i);
      if (pose === false) continue;
      let layer = this.layers.get(l);
      if (limb) {
        layer = drawLimb(
          new Raster(p.width, p.height),
          p.palette,
          appearance(p.rig![l.name], a, l.name, i),
          limb,
        );
      } else if (!layer) {
        layer = paint(new Raster(p.width, p.height), p.palette, l.ops);
        if (this.cachedPixels + layer.data.length <= 12_000_000) {
          this.layers.set(l, layer);
          this.cachedPixels += layer.data.length;
        }
      }
      const ops = a.layerCels?.[l.name]?.[i];
      if (ops?.length) {
        const patched = layer.copy();
        patched.clipped = layer.clipped;
        layer = paint(patched, p.palette, ops);
      }
      const bone = rig.layers.get(l.name);
      const pivot = bone?.pivot ?? l.pivot ?? [p.width >> 1, p.height >> 1];
      const [x, y, angle] = held
        ? [held.end[0] - pivot[0], held.end[1] - pivot[1], held.angle]
        : bone
          ? [Math.round(bone.origin[0]) - pivot[0], Math.round(bone.origin[1]) - pivot[1], bone.angle]
          : pose;
      const before = img.clipped;
      if (owners) img.owner = id + 1;
      if (angle) img.blit(layer.rotated(angle, pivot, x, y), 0, 0);
      else img.blit(layer, x, y);
      if (img.clipped > before) img.clippedSources.add(p.id + "/" + l.name);
    }
    if (solo) return img;
    img.owner = 0;
    for (const [actorId, actor] of (a.actors ?? []).entries()) {
      if (owners) img.owner = actorBase + actorId;
      const { sprite, samples } = this.playback(a, actor);
      const { frame: n, x, y, anchors: locks } = samples[i];
      const k = [sprite.id, actor.animation, n].join("/");
      let frame = locks ? undefined : this.frames.get(k);
      if (!frame) {
        frame = this.frame(sprite, actor.animation, n, undefined, true, undefined, locks);
        if (!locks && this.cachedPixels + frame.data.length <= 12_000_000) {
          this.frames.set(k, frame);
          this.cachedPixels += frame.data.length;
        }
      }
      const before = img.clipped;
      img.blit(frame, x, y, actor.flip);
      for (const source of frame.clippedSources) img.clippedSources.add(source);
      if (img.clipped > before + frame.clipped) img.clippedSources.add("actor/" + actor.project);
    }
    const before = img.clipped;
    img.owner = 0;
    paint(img, p.palette, a.cels[i] ?? []);
    if (img.clipped > before) img.clippedSources.add(p.id + "/@overlay");
    return img;
  }

  all(p: Project, key: string) {
    return clip(p, key).durations.map((_, i) => this.frame(p, key, i));
  }
}

export function pixels(img: Raster, area: Rect) {
  const [x, y, w, h] = area;
  if (w * h > 4096) throw Error("Select at most 4096 pixels");
  const rows: string[] = [];
  const legend = new Map<number, string>([[0, "."]]);
  const symbols = ".ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let j = 0; j < h; j++) {
    let line = "";
    for (let i = 0; i < w; i++) {
      const c = img.get(x + i, y + j);
      if (!legend.has(c)) legend.set(c, symbols[legend.size] ?? "[" + hex(c) + "]");
      line += legend.get(c);
    }
    rows.push(line);
  }
  return { legend: Object.fromEntries([...legend].slice(1).map(([v, k]) => [k, hex(v)])), rows };
}

export function analyze(frames: Raster[]) {
  const colors = new Map<number, number>(); // First frame index, or -1 if present in several frames.
  const empty: number[] = [],
    clipped: number[] = [],
    duplicates: number[] = [],
    jumps: number[] = [];
  const centers = frames.map((f) => {
    let x = 0,
      y = 0,
      n = 0;
    for (let j = 0; j < f.data.length; j++)
      if (f.data[j]) {
        x += j % f.w;
        y += Math.floor(j / f.w);
        n++;
      }
    return n ? [x / n, y / n] : [0, 0];
  });
  const changes = frames.map((f, i) => {
    const prev = frames[(i + frames.length - 1) % frames.length];
    let changed = 0,
      union = 0,
      filled = 0;
    for (let j = 0; j < f.data.length; j++) {
      const c = f.data[j];
      if (c) {
        const first = colors.get(c);
        if (first === undefined) colors.set(c, i);
        else if (first !== i && first >= 0) colors.set(c, -1);
        filled++;
      }
      if (c || prev.data[j]) union++;
      if (c !== prev.data[j]) changed++;
    }
    if (!filled) empty.push(i);
    if (f.clipped) clipped.push(i);
    if (!changed && frames.length > 1) duplicates.push(i);
    // A translated sprite may change every screen pixel while retaining its pose.
    // Align the centroids before treating a large difference as a discontinuity.
    if (union && changed / union > 0.75) {
      const before = centers[(i + frames.length - 1) % frames.length];
      const dx = Math.round(centers[i][0] - before[0]),
        dy = Math.round(centers[i][1] - before[1]);
      let alignedChanges = 0,
        alignedUnion = 0;
      for (let j = 0; j < f.data.length; j++) {
        const c = f.data[j],
          b = prev.get((j % f.w) - dx, Math.floor(j / f.w) - dy);
        if (c || b) alignedUnion++;
        if (c !== b) alignedChanges++;
      }
      if (
        !filled ||
        Math.abs(dx) > f.w * 0.3 ||
        Math.abs(dy) > f.h * 0.3 ||
        alignedChanges > 0.75 * alignedUnion
      )
        jumps.push(i);
    }
    return changed;
  });
  const rareColors = [...colors].filter(([, first]) => frames.length > 2 && first >= 0).map(([c]) => c);
  return {
    frames: frames.length,
    colors: colors.size,
    empty,
    clipped,
    clippedSources: [...new Set(frames.flatMap((f) => [...f.clippedSources]))],
    duplicates,
    jumps,
    oneFrameColors: rareColors.map(hex),
    changedPixels: changes,
  };
}
