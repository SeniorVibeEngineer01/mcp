import { strict as check } from "node:assert";
import { isDeepStrictEqual } from "node:util";
import { verifiedExports } from "./atelier.js";
import type { Store } from "../src/store.js";
import { Renderer } from "../src/render.js";
import { points } from "../src/collision.js";
import { joints } from "../src/limbs.js";
import type { Project } from "../src/model.js";
import { inspectClip } from "../src/review.js";

export const optimizePrompt =
  "Prüfe und verfeinere deine überarbeitete Boxanimation „tiefenschlag“ im Projekt „boxerin-tiefenschlag“ noch einmal eigenständig für den direkten Vorher-nachher-Vergleich. Ziel ist ein möglichst natürlicher, flüssiger Schlag aus der Verdeckung zur Kamera und zurück. Behalte die Zeichnungen, den Bildausschnitt, alle zwölf Bildzeiten, die räumliche IK, Körpervolumen und Schulter- und Hüftdrehung bei. Prüfe und exportiere die fertige Schleife mit abspielbarer HTML-Vorschau. Nutze nur pixelart.";
export const boxer = "boxerin-tiefenschlag";
export function verifyPolish(
  store: Store,
  source: Store,
  log: Parameters<typeof verifiedExports>[1],
  calls: number,
) {
  const key = "tiefenschlag";
  const found = verifiedExports(store, log).find((v) => v.project === boxer && v.animation === key);
  check.ok(found, "Missing revised boxing clip");
  const { p, a, r } = found,
    prior = source.load(boxer),
    before = prior.animations[key],
    old = new Renderer(source.load);
  const changedFrames: number[] = [];
  for (const [i] of a.durations.entries()) {
    if (
      i >= before.durations.length ||
      !isDeepStrictEqual(r.frame(p, key, i).data, old.frame(prior, key, i).data)
    )
      changedFrames.push(i);
  }
  const analysis = inspectClip(r, p, key).data!,
    m = analysis.motion;
  const appearance = (sprite: Project) => {
    const clip = sprite.animations[key];
    return [
      sprite.width,
      sprite.height,
      sprite.palette,
      sprite.layers,
      sprite.rig,
      sprite.volumes,
      sprite.bones,
      sprite.drawings,
      sprite.placements,
      sprite.materials,
      clip.layerSources,
      clip.drawingFrames,
      clip.effects,
      clip.lights,
      clip.subpixel,
      clip.cels,
      clip.layerCels,
      clip.articulation,
      clip.keys?.turn,
    ];
  };
  const pose = (sprite: Project, i: number) => {
    const arm = joints(sprite, key, i).limbs.get("rear-arm");
    return arm && points(arm);
  };
  const checks = {
    revised: !!changedFrames.length,
    timing: isDeepStrictEqual(before.durations, a.durations),
    drawings: isDeepStrictEqual(appearance(prior), appearance(p)),
    protectedFrames: [0, 5, 6, 11].every(
      (i) =>
        i < a.durations.length && !changedFrames.includes(i) && isDeepStrictEqual(pose(prior, i), pose(p, i)),
    ),
    spatial: !!a.keys?.ik3?.["rear-arm"]?.length,
    clear:
      !!m &&
      !analysis.empty.length &&
      !analysis.clipped.length &&
      !m.spatial?.collisions.count &&
      !m.spatial?.jumps.count &&
      !m.spatial?.clearance &&
      Object.values(m.limbs).every(
        (q) =>
          !q.limited.length &&
          !q.detached.length &&
          !q.grip.length &&
          !q.slip.length &&
          !q.lockMiss.length &&
          !q.unreachable.length &&
          !q.visibilityPops?.length,
      ),
    under15: calls < 15,
  };
  return {
    checks,
    calls,
    changedFrames,
    diagnostics: m?.spatial,
    toolUses: log.filter((c) => c.tool === "optimize_motion" && !c.error).length,
    path: log
      .filter((c) => c.tool === "export" && !c.error && c.project === boxer)
      .flatMap((c) => c.result ?? [])
      .filter((e) => e.animation === key)
      .at(-1)?.path,
  };
}
