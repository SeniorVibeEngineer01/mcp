import { clip, included, type Project, type Actor, type Animation, type Layer } from "./model.js";
import { hex, paint, Raster, type Rect } from "./pixels.js";
import { drawLimb, joints, track, type Anchors } from "./limbs.js";
import { playback } from "./scene.js";
import { skeleton } from "./motion.js";
import { StableRotation } from "./rotation.js";
import { applySubpixel } from "./subpixel.js";
import { correctLimb } from "./correctives.js";
import { drawEffects, effectPosition } from "./vfx.js";
import { emitters, illuminate, type Emitter } from "./lighting.js";
import { DrawingCache } from "./drawings.js";
import { deformLayer, drawSmear } from "./action.js";
import { depthBuffer, depthLabels, depthPixels } from "./depth-buffer.js";
import { projectPlane } from "./plane.js";
import { cameraBlit, cameraFrame, layerWindow, viewFor, type CameraFrame } from "./camera.js";

// An inspection can project a labelled mask through the very same transforms
// as a painted layer, even when two overlapping layers use the same color.
export type LayerTrace = (
  layer: Layer,
  source: Raster,
  project: (source: Raster) => Raster,
  placed: { pivot: [number, number]; x: number; y: number; angle: number; view?: CameraFrame },
) => void;

// Caches only live for one request so external sprite edits appear on the next preview.
export class Renderer {
  private layers = new Map<Layer, Raster>();
  private sprites = new Map<string, Project>();
  private plays = new WeakMap<Actor, { scene: Animation; play: ReturnType<typeof playback> }>();
  private frames = new Map<string, Raster>();
  private rotations = new WeakMap<Animation, Map<Layer, StableRotation>>();
  private cachedPixels = 0;
  private drawings: DrawingCache;
  constructor(
    private load: (key: string) => Project,
    private readonly depthView = false,
  ) {
    this.drawings = new DrawingCache(load);
  }

  // Sample rotations in clip order even for single-frame/random-access previews.
  private rotation(p: Project, key: string, l: Layer) {
    const a = clip(p, key);
    let plans = this.rotations.get(a);
    if (!plans) {
      const angles = new Map(p.layers.filter((v) => v.rotation === "stable").map((v) => [v, [] as number[]]));
      for (let i = 0; i < a.durations.length; i++) {
        const rig = joints(p, key, i);
        for (const [layer, values] of angles) {
          const k = layer.name,
            pose = track(a, k, i);
          values.push(rig.props.get(k)?.angle ?? rig.layers.get(k)?.angle ?? (pose ? (pose[2] ?? 0) : 0));
        }
      }
      plans = new Map([...angles].map(([layer, values]) => [layer, new StableRotation(values)]));
      this.rotations.set(a, plans);
    }
    return plans.get(l)!;
  }

  sprite(id: string): Project {
    const sprite = this.sprites.get(id) ?? this.load(id);
    this.sprites.set(id, sprite);
    return sprite;
  }

  playback(scene: Animation, actor: Actor) {
    const cached = this.plays.get(actor);
    if (cached?.scene === scene) return cached.play;
    const sprite = this.sprite(actor.project);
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
    const camera = cameraFrame(a, i);
    if (camera) cameraBlit(img, skeleton(new Raster(p.width, p.height), p, key, i), camera);
    else skeleton(img, p, key, i);
    for (const [index, actor] of (a.actors ?? []).entries()) {
      const { sprite, samples } = this.playback(a, actor);
      const { frame, x, y, anchors } = samples[i];
      const overlay = skeleton(
        new Raster(sprite.width, sprite.height),
        sprite,
        actor.animation,
        frame,
        anchors,
      );
      const view = camera && viewFor(a, i, index, camera);
      if (view) cameraBlit(img, overlay, view, x, y, actor.flip);
      else img.blit(overlay, x, y, actor.flip);
    }
    return img;
  }

  layerIds(p: Project, key: string, i: number, trace?: LayerTrace, anchors?: Anchors) {
    const owners = new Uint8Array(p.width * p.height);
    this.frame(p, key, i, undefined, false, owners, anchors, trace);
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
    trace?: LayerTrace,
    sceneLights?: Emitter[],
  ): Raster {
    const a = clip(p, key);
    if (!Number.isInteger(i) || i < 0 || i >= a.durations.length) throw Error("Frame out of bounds " + i);
    if (nested && a.actors?.length) throw Error("Nested scenes are not supported");
    // A placed sprite contributes its world artwork, not a second camera.
    const camera = nested ? undefined : cameraFrame(a, i);
    if (solo && !p.layers.some((l) => l.name === solo)) throw Error("Unknown layer " + solo);
    const img = new Raster(p.width, p.height, owners);
    if (trace && owners) img.owner = 81;
    const rig = joints(p, key, i, anchors);
    const depth = solo && !this.depthView ? undefined : depthBuffer(p, rig, this.depthView);
    const sources =
      a.lights && !this.depthView ? emitters(a, i, (e) => effectPosition(this, p, key, i, e, rig)) : [];
    if (sceneLights) sources.push(...sceneLights);
    if (!solo && !this.depthView && a.effects?.length) drawEffects(this, img, p, key, i, rig, "back", camera);
    for (const [id, l] of p.layers.entries()) {
      if (!included(l, key, a, i) || (solo ? l.name !== solo : l.visible === false)) continue;
      const limb = rig.limbs.get(l.name),
        held = rig.props.get(l.name);
      if (limb === null || held === null) continue;
      const pose = track(a, l.name, i);
      if (pose === false) continue;
      let layer = this.layers.get(l);
      const zMap = depth ? depthPixels(p, limb) : undefined;
      if (limb) {
        layer = drawLimb(new Raster(p.width, p.height), p.palette, p.rig![l.name], limb, zMap);
        correctLimb(layer, p.palette, p.rig![l.name], limb, zMap);
      } else if (!layer) {
        layer = paint(new Raster(p.width, p.height), p.palette, l.ops);
        if (this.cachedPixels + layer.data.length <= 12_000_000) {
          this.layers.set(l, layer);
          this.cachedPixels += layer.data.length;
        }
      }
      if (p.placements) layer = this.drawings.stamp(p, key, l.name, i, layer);
      const ops = a.layerCels?.[l.name]?.[i];
      const shade = a.subpixel?.some((s) => s.layer === l.name);
      if (ops?.length || shade) {
        const patched = layer.copy();
        patched.clipped = layer.clipped;
        if (ops?.length) paint(patched, p.palette, ops);
        if (shade) applySubpixel(patched, p.palette, a, i, l.name);
        layer = patched;
      }
      const bone = rig.layers.get(l.name);
      const plane = l.plane && bone?.basis ? bone : undefined;
      const surface = plane && depth ? new Float64Array(layer.data.length) : undefined;
      const pivot = bone?.pivot ?? l.pivot ?? [p.width >> 1, p.height >> 1];
      const [x, y, angle = 0] = held
        ? [held.end[0] - pivot[0], held.end[1] - pivot[1], held.angle]
        : bone
          ? [Math.round(bone.origin[0]) - pivot[0], Math.round(bone.origin[1]) - pivot[1], bone.angle]
          : pose;
      const before = img.clipped;
      if (owners) img.owner = id + 1;
      const view = camera && viewFor(a, i, l.name, camera);
      const tile = a.camera?.tile?.[l.name];
      const window = view && layerWindow(view, tile, x, y);
      const tx = x - (window?.ox ?? 0),
        ty = y - (window?.oy ?? 0);
      const deform = (source: Raster) => (a.action ? deformLayer(source, p, key, i, l.name) : source);
      const place = (source: Raster) => {
        source = deform(source);
        if (plane)
          return projectPlane(
            source,
            window ? { ...plane, origin: [plane.origin[0] - window.ox, plane.origin[1] - window.oy] } : plane,
            surface,
          );
        if (angle && l.rotation === "stable")
          return this.rotation(p, key, l).rotate(source, i, pivot, tx, ty, l.protect);
        if (angle) return source.rotated(angle, pivot, tx, ty);
        const placed = new Raster(p.width, p.height);
        placed.blit(source, tx, ty);
        return placed;
      };
      const project = (source: Raster, lit = false) => {
        let placed = place(source);
        if (window) placed.clipped = source.clipped;
        if (lit && sources.length && p.materials) {
          const lights = window
            ? sources.map((v) => ({ ...v, x: v.x - window.ox, y: v.y - window.oy }))
            : sources;
          placed = illuminate(placed, p, l.name, lights);
        }
        return window ? window.project(placed, surface) : placed;
      };
      trace?.(l, layer, project, { pivot, x, y, angle, view });
      if (depth?.contains(id)) {
        const ink = project(layer, true);
        const base = (l.z ?? 0) + (held?.depth?.z[2] ?? bone?.z ?? 0);
        const labels = zMap
          ? depthLabels(layer, project, !!(angle || x || y || a.action || view))
          : undefined;
        depth.blit(img, ink, base, surface ?? zMap, labels);
      } else if (plane) {
        img.blit(project(layer), 0, 0);
      } else if (this.depthView) {
        const placed = project(layer);
        for (let j = 0; j < placed.data.length; j++) if (placed.data[j]) placed.data[j] = 0xff40362e;
        img.blit(placed, 0, 0);
      } else if (view && !angle && !(sources.length && p.materials))
        cameraBlit(img, deform(layer), view, x, y, false, tile);
      else if (window || (sources.length && p.materials)) img.blit(project(layer, true), 0, 0);
      else if (angle) img.blit(project(layer), 0, 0);
      else img.blit(deform(layer), x, y);
      if (img.clipped > before) img.clippedSources.add(p.id + "/" + l.name);
    }
    if (solo) return img;
    img.owner = trace && owners ? 81 : 0;
    if (!this.depthView && a.effects?.length) drawEffects(this, img, p, key, i, rig, "middle", camera);
    for (const [actorIndex, actor] of (a.actors ?? []).entries()) {
      if (trace && owners) img.owner = 65 + actorIndex;
      const { sprite, samples } = this.playback(a, actor);
      const { frame: n, x, y, anchors: locks } = samples[i];
      const k = [sprite.id, actor.animation, n].join("/");
      // Reusing a sprite frame at another world position would freeze the scene light.
      const localLights =
        sprite.materials && sources.length
          ? sources.map((light) => ({
              ...light,
              x: actor.flip ? sprite.width - 1 - (light.x - x) : light.x - x,
              y: light.y - y,
            }))
          : undefined;
      const cacheable = !locks && !localLights;
      let frame = cacheable ? this.frames.get(k) : undefined;
      if (!frame) {
        frame = this.frame(
          sprite,
          actor.animation,
          n,
          undefined,
          true,
          undefined,
          locks,
          undefined,
          localLights,
        );
        if (cacheable && this.cachedPixels + frame.data.length <= 12_000_000) {
          this.frames.set(k, frame);
          this.cachedPixels += frame.data.length;
        }
      }
      const before = img.clipped;
      const view = camera && viewFor(a, i, actorIndex, camera);
      if (view) cameraBlit(img, frame, view, x, y, actor.flip);
      else img.blit(frame, x, y, actor.flip);
      for (const source of frame.clippedSources) img.clippedSources.add(source);
      if (img.clipped > before + frame.clipped) img.clippedSources.add("actor/" + actor.project);
    }
    if (this.depthView) return img;
    if (trace && owners) img.owner = 81;
    if (a.effects?.length) drawEffects(this, img, p, key, i, rig, "front", camera);
    if (trace && owners) img.owner = 82;
    const before = img.clipped;
    if (a.action && camera) {
      const streaks = new Raster(p.width, p.height);
      drawSmear(streaks, p, key, i);
      cameraBlit(img, streaks, camera);
    } else if (a.action) drawSmear(img, p, key, i);
    // Final cels are edits to the displayed frame (titles or HUD).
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
