import type { Point } from "./bones.js";
import { clip, included, type Project } from "./model.js";
import type { Renderer, LayerTrace } from "./render.js";
import { Raster } from "./pixels.js";
import { screenPoint, viewFor, worldPoint } from "./camera.js";

export type Detail = { name: string; layer: string; at: Point; actor?: number; ignore?: number[] };
export type Target = Detail & { source: "requested" | "protect" | "contrast" };
type Status = "visible" | "occluded" | "hidden" | "ignored" | "missing" | "clipped" | "lost" | "erased";
export type Sample = { state: Status; at?: Point; by?: string };
type Scope = { p: Project; key: string; actor?: number };

function contrast(a: number, b: number) {
  return (
    ((a & 255) - (b & 255)) ** 2 +
    (((a >>> 8) & 255) - ((b >>> 8) & 255)) ** 2 +
    (((a >>> 16) & 255) - ((b >>> 16) & 255)) ** 2
  );
}

// Rank rare, contrasting marks attached to opaque artwork. No semantic guesses
// about eyes, clasps etc. Only the supplied name can identify the intended detail.
function accents(r: Raster) {
  const frequency = new Map<number, number>();
  for (const c of r.data) if (c) frequency.set(c, (frequency.get(c) ?? 0) + 1);
  const hits: { at: Point; score: number }[] = [];
  for (let i = 0; i < r.data.length; i++) {
    const c = r.data[i];
    if (!c || frequency.get(c)! > 4) continue;
    const x = i % r.w,
      y = Math.floor(i / r.w);
    let sum = 0,
      n = 0,
      same = false;
    for (let v = -1; v <= 1; v++)
      for (let u = -1; u <= 1; u++) {
        if (!u && !v) continue;
        const other = r.get(x + u, y + v);
        if (!other) continue;
        if (other === c) same = true;
        n++;
        sum += contrast(c, other);
      }
    if (!same && n >= 3 && sum / n > 72 ** 2) hits.push({ at: [x, y], score: sum / frequency.get(c)! });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 2);
}

export function detailTargets(
  r: Renderer,
  p: Project,
  key: string,
  details: Detail[],
  auto: boolean,
  detect: boolean,
  layer?: string,
) {
  const a = clip(p, key);
  const scopes: Scope[] = [
    { p, key },
    ...(a.actors ?? []).map((actor, i) => ({
      p: r.playback(a, actor).sprite,
      key: actor.animation,
      actor: i,
    })),
  ];
  const result: Target[] = [];
  const names = new Set<string>(),
    points = new Set<string>();
  const address = (t: Detail) => [t.actor, t.layer, ...t.at].join("/");
  for (const t of details) {
    const scope = scopes[(t.actor ?? -1) + 1]?.p;
    if (names.has(t.name)) throw Error("Duplicate detail name " + t.name);
    if (!scope) throw Error("Unknown detail actor " + t.actor);
    if (!scope.layers.some((l) => l.name === t.layer)) throw Error("Unknown detail layer " + t.layer);
    if (t.at[0] < 0 || t.at[0] >= scope.width || t.at[1] < 0 || t.at[1] >= scope.height)
      throw Error("Detail outside source " + t.name);
    if (t.ignore?.some((i) => i >= a.durations.length)) throw Error("Ignored frame outside clip " + t.name);
    names.add(t.name);
    points.add(address(t));
    result.push({ ...t, source: "requested" });
  }
  let omitted = 0;
  if (auto) {
    const extra: { target: Target; score: number }[] = [];
    const append = (t: Target) => {
      if (points.has(address(t))) return;
      points.add(address(t));
      if (result.length >= 16) {
        omitted++;
        return;
      }
      while (names.has(t.name)) t.name += "#";
      names.add(t.name);
      result.push(t);
    };
    for (const s of scopes) {
      if (layer && s.actor !== undefined) continue;
      const source = clip(s.p, s.key);
      for (const l of s.p.layers) {
        if (layer && l.name !== layer) continue;
        const atPoint = (at: Point, source: Target["source"]): Target => ({
          name: (s.actor === undefined ? "" : "actor" + s.actor + "/") + l.name + "@" + at.join(","),
          layer: l.name,
          actor: s.actor,
          at,
          source,
        });
        for (const at of l.protect ?? []) append(atPoint(at, "protect"));
        if (!detect || s.p.rig?.[l.name] || l.visible === false) continue;
        const path = source.tracks[l.name];
        const first = source.durations.findIndex(
          (_, i) => included(l, s.key, source, i) && (!path || path[i % path.length] !== false),
        );
        if (first < 0) continue;
        // Inspect the composed source, including linked drawings and the current cel.
        r.frame(s.p, s.key, first, l.name, false, undefined, undefined, (_, image) => {
          for (const { at, score } of accents(image)) extra.push({ target: atPoint(at, "contrast"), score });
        });
      }
    }
    for (const { target } of extra.sort((a, b) => b.score - a.score)) append(target);
  }
  return { targets: result, omitted };
}

type Projection = { at: Point; state: "missing" | "lost" | "clipped"; hits: Point[] };
export type Trace = { raster: Raster; owners: Uint8Array; points: Map<Target, Projection> };

// Label *all* painted source pixels so the exact stable-rotation permutation,
// protected-pixel swaps and diagonal repair match the normal layer render.
function traceLayer(targets: Target[], points: Trace["points"]): LayerTrace {
  return (l, source, project, { pivot: [px, py], x: dx, y: dy, angle, view }) => {
    const tracked = targets.filter((t) => t.layer === l.name);
    if (!tracked.length) return;
    const { w, h } = source;
    const requested = new Map<number, Point[]>();
    const radians = (angle * Math.PI) / 180,
      cos = Math.cos(radians),
      sin = Math.sin(radians);
    for (const target of tracked) {
      const [x, y] = target.at;
      const u = Math.round(px + dx + cos * (x - px) - sin * (y - py));
      const v = Math.round(py + dy + sin * (x - px) + cos * (y - py));
      const id = y * w + x + 1;
      const hits = requested.get(id) ?? [];
      const opaque = source.get(x, y);
      const at = screenPoint(view, [u, v]),
        size = view?.zoom ?? 1;
      const outside = at[0] + size <= 0 || at[0] >= w || at[1] + size <= 0 || at[1] >= h;
      points.set(target, { at, hits, state: !opaque ? "missing" : outside ? "clipped" : "lost" });
      if (opaque) requested.set(id, hits);
    }
    if (!requested.size) return;
    const output = projectLabels(source, project);
    for (let i = 0; i < output.data.length; i++) {
      const list = requested.get(output.data[i]);
      if (list) list.push([i % w, Math.floor(i / w)]);
    }
  };
}

export function projectLabels(source: Raster, project: (mask: Raster) => Raster) {
  const mask = new Raster(source.w, source.h);
  for (let i = 0; i < mask.data.length; i++) if (source.data[i]) mask.data[i] = i + 1;
  return project(mask);
}

function owner(p: Project, id: number) {
  if (id === 81) return "@effect";
  if (id === 82) return "@overlay";
  return p.layers[id - 1]?.name ?? "@erased";
}

export function trackDetails(
  r: Renderer,
  p: Project,
  key: string,
  targets: Target[],
  existing?: Raster[],
  options?: {
    indices?: number[];
    collect?: boolean;
    visit?: (i: number, root: Trace, scene: (slot?: number) => Trace) => void;
  },
) {
  const a = clip(p, key);
  const rows = targets.map((target) => ({ target, samples: [] as Sample[] }));
  const frames = existing ?? [];
  if (!targets.length && !options) return { frames: existing ?? r.all(p, key), rows };
  const indices = targets.map((t) => {
    const sprite = t.actor === undefined ? p : r.playback(a, a.actors![t.actor]).sprite;
    return sprite.layers.findIndex((l) => l.name === t.layer) + 1;
  });
  for (const i of options?.indices ?? a.durations.keys()) {
    // The top-level composition and each relevant sprite need distinct ownership
    // maps. Render another actor only if its pixels actually cover a probe.
    const cache = new Map<number, Trace>();
    function scene(slot?: number) {
      const prior = cache.get(slot ?? -1);
      if (prior) return prior;
      const actor = slot === undefined ? undefined : a.actors![slot];
      const play = actor && r.playback(a, actor),
        sample = play?.samples[i],
        sprite = play?.sprite ?? p;
      const owners = new Uint8Array(sprite.width * sprite.height),
        points = new Map<Target, Projection>();
      const trace = traceLayer(
        targets.filter((t) => t.actor === slot),
        points,
      );
      const raster = r.frame(
        sprite,
        actor?.animation ?? key,
        sample?.frame ?? i,
        undefined,
        !!actor,
        owners,
        sample?.anchors,
        trace,
      );
      const item = { raster, owners, points };
      cache.set(slot ?? -1, item);
      return item;
    }
    const root = scene();
    if (!existing && options?.collect !== false) frames.push(root.raster);
    function covering(id: number, at: Point) {
      if (id < 65 || id > 80) return owner(p, id);
      const slot = id - 65,
        actor = a.actors![slot],
        play = r.playback(a, actor),
        pos = play.samples[i];
      const [x, y] = worldPoint(viewFor(a, i, slot), at);
      const dx = x - pos.x,
        w = play.sprite.width;
      const local = scene(slot).owners[(y - pos.y) * w + (actor.flip ? w - 1 - dx : dx)];
      return "actor" + slot + "/" + play.sprite.id + "/" + owner(play.sprite, local);
    }
    function inspect(t: Target, index: number): Sample {
      if (t.ignore?.includes(i)) return { state: "ignored" };
      const { owners, points } = scene(t.actor);
      const source = points.get(t);
      if (!source) return { state: "hidden" };
      const actor = t.actor === undefined ? undefined : a.actors![t.actor];
      const play = actor && r.playback(a, actor),
        sprite = play?.sprite ?? p,
        pos = play?.samples[i];
      const view = pos ? viewFor(a, i, t.actor) : undefined;
      const screen = ([x, y]: Point): Point =>
        pos ? screenPoint(view, [pos.x + (actor!.flip ? sprite.width - 1 - x : x), pos.y + y]) : [x, y];
      if (!source.hits.length) return { state: source.state, at: screen(source.at) };
      let hidden: Sample | undefined;
      for (const hit of source.hits) {
        const [u, v] = screen(hit),
          size = view?.zoom ?? 1;
        const local = owners[hit[1] * sprite.width + hit[0]];
        // A projected pixel may be partially covered or straddle the viewport.
        for (let y = Math.max(v, 0); y < Math.min(p.height, v + size); y++)
          for (let x = Math.max(u, 0); x < Math.min(p.width, u + size); x++) {
            const at: Point = [x, y],
              top = root.owners[y * p.width + x];
            if (local === index && (t.actor === undefined || top === 65 + t.actor))
              return { state: "visible", at };
            const internal = t.actor !== undefined && (top === 65 + t.actor || !local);
            const by = internal ? owner(sprite, local) : covering(top, at);
            hidden ??= { state: by === "@erased" ? "erased" : "occluded", at, by };
          }
      }
      return hidden ?? { state: "clipped", at: screen(source.hits[0]) };
    }
    rows.forEach(({ target, samples }, j) => samples.push(inspect(target, indices[j])));
    options?.visit?.(i, root, scene);
  }
  return { rows, frames };
}
