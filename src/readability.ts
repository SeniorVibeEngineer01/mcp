import { clip, type Project } from "./model.js";
import { actorBase, type Renderer } from "./render.js";
import type { Raster } from "./pixels.js";
import { coverage } from "./checks.js";
export const brightness = (c: number) =>
  Math.round(((c & 255) * 299 + ((c >>> 8) & 255) * 587 + ((c >>> 16) & 255) * 114) / 1000);
export function proofImage(r: Renderer, p: Project, key: string, i: number, view: "gray" | "silhouette") {
  const img = r.frame(p, key, i);
  const owners = view === "silhouette" && clip(p, key).actors?.length ? r.layerIds(p, key, i) : undefined;
  for (const [j, c] of img.data.entries()) {
    if (!c) continue;
    const v = view === "gray" ? brightness(c) : owners && owners[j] < actorBase ? 225 : 23;
    img.data[j] = 0xff000000 + v * 0x010101;
  }
  return img;
}
function summary() {
  return {
    drawn: 0,
    checked: 0,
    occluded: [] as number[],
    lowContrast: [] as number[],
    worstVisible: 100,
    worstFrame: -1,
  };
}
type Stats = ReturnType<typeof summary>;
function finish(s: Stats, total: number) {
  return {
    occluded: s.occluded,
    lowContrast: s.lowContrast,
    minVisiblePercent: s.drawn ? s.worstVisible : undefined,
    worstFrame: s.drawn ? s.worstFrame : undefined,
    visibility: coverage(total, s.drawn, s.occluded.length, s.drawn ? undefined : "not drawn"),
    contrast: coverage(total, s.checked, s.lowContrast.length, s.checked ? undefined : "no opaque boundary"),
  };
}
// Count actual visible edge pairs in the fully composited image, not palette averages.
// Weak contrast is a prompt for visual review. Transparent edges have no known backdrop.
export function readability(r: Renderer, p: Project, key: string, frames: Raster[]) {
  const a = clip(p, key);
  if (!a.actors?.length) return;
  const actors = a.actors.map((actor, index) => ({
    actor,
    index,
    play: r.playback(a, actor),
    whole: summary(),
    parts: new Map((actor.focus ?? []).map((k) => [k, summary()])),
  }));
  for (const [i, img] of frames.entries()) {
    const owners = r.layerIds(p, key, i);
    for (const { actor, index, play, whole, parts } of actors) {
      const { sprite } = play,
        { x, y, frame, anchors } = play.samples[i];
      const layerIds = parts.size ? r.layerIds(sprite, actor.animation, frame, anchors) : undefined;
      const measure = (s: Stats, layer?: string) => {
        const original = r.frame(sprite, actor.animation, frame, layer, false, undefined, anchors);
        const id = layer ? sprite.layers.findIndex((l) => l.name === layer) + 1 : 0;
        let drawn = 0,
          visible = 0,
          edges = 0,
          weak = 0;
        const belongs = (u: number, v: number) => {
          if (u < 0 || u >= img.w || v < 0 || v >= img.h || owners[v * img.w + u] !== actorBase + index)
            return false;
          if (!id) return true;
          return layerIds![(v - y) * original.w + (actor.flip ? original.w - 1 - u + x : u - x)] === id;
        };
        for (let j = 0; j < original.data.length; j++) {
          if (!original.data[j]) continue;
          drawn++;
          const u = x + (actor.flip ? original.w - 1 - (j % original.w) : j % original.w),
            v = y + Math.floor(j / original.w);
          if (!belongs(u, v)) continue;
          visible++;
          const light = brightness(img.get(u, v));
          for (const [dx, dy] of neighbors) {
            const other = img.get(u + dx, v + dy);
            if (!other || belongs(u + dx, v + dy)) continue;
            edges++;
            if (Math.abs(light - brightness(other)) < 24) weak++;
          }
        }
        if (!drawn) return;
        const ratio = (100 * visible) / drawn;
        if (!s.drawn || ratio < s.worstVisible) {
          s.worstVisible = Math.round(ratio);
          s.worstFrame = i;
        }
        s.drawn++;
        if (ratio < 25) s.occluded.push(i);
        if (edges) {
          s.checked++;
          if (weak * 4 >= edges * 3) s.lowContrast.push(i);
        }
      };
      measure(whole);
      for (const [k, s] of parts) measure(s, k);
    }
  }
  return actors.map(({ actor, index, whole, parts }) => ({
    index,
    project: actor.project,
    ...finish(whole, frames.length),
    layers: Object.fromEntries([...parts].map(([k, s]) => [k, finish(s, frames.length)])),
  }));
}
const neighbors = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];
