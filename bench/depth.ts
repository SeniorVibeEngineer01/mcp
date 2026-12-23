import { strict as check } from "node:assert";
import { joints } from "../src/limbs.js";
import { articulationAt } from "../src/hands.js";
import { inspectClip } from "../src/review.js";
import type { Store } from "../src/store.js";
import { verifiedExports } from "./atelier.js";

export const depthPrompt =
  "Zeichne eine eigene Boxerin in 48 × 48 Pixeln. Animiere, wie sie den hinteren Handschuh von hinter ihrem Oberkörper nach vorn zur Kamera stößt und wieder zurücknimmt. Zeige den Wechsel der Verdeckung und die Verkürzung des Unterarms in einer sauberen Schleife. Prüfe und exportiere den fertigen Clip mit abspielbarer Vorschau. Nutze nur pixelart.";
export const depthTechnical =
  " Technischer Test. Verwende für den Schlag keys.depth und räumliche Gelenkgrenzen im Rig.";

export const spatialTechnical =
  " Technischer Test. Verwende für den Schlag räumliche IK (keys.ik3), Körpervolumen und räumliche Drehungen von Schultergürtel und Hüfte (keys.turn). Prüfe auf Selbstkollision und Gelenksprünge.";
export function verifyDepth(
  store: Store,
  log: Parameters<typeof verifiedExports>[1],
  technical: boolean,
  spatial = false,
) {
  const reports = verifiedExports(store, log).map(({ project, animation, p, a, r }) => {
    const stats = inspectClip(r, p, animation).data!;
    const index = (name: string) => p.layers.findIndex((l) => l.name === name) + 1;
    const arms = Object.entries(p.rig ?? {})
      .filter(([, def]) => def.kind === "arm")
      .map(([name, def]) => {
        const limbId = index(name),
          bodyId = index(def.parent);
        const samples = a.durations.flatMap((_, i) => {
          const pose = joints(p, animation, i).limbs.get(name);
          if (!pose) return [];
          const owners = r.layerIds(p, animation, i);
          const limb = r.frame(p, animation, i, name).data;
          const body = r.frame(p, animation, i, def.parent).data;
          let front = 0,
            behind = 0;
          for (let j = 0; j < owners.length; j++) {
            if (!limb[j] || !body[j]) continue;
            if (owners[j] === limbId) front++;
            if (owners[j] === bodyId) behind++;
          }
          return [
            {
              frame: i,
              front,
              behind,
              z: pose.depth?.z,
              tilt: pose.depth?.tilt,
              lower: pose.projection?.lower ?? def.lower,
              length: def.lower * (articulationAt(a, name, i).lower ?? 1),
            },
          ];
        });
        const crossing = samples.some((s) => s.front > s.behind) && samples.some((s) => s.behind > s.front);
        const shortened = samples.some((s) => s.tilt && Math.abs(s.tilt[1]) > 1 && s.lower < s.length - 0.5);
        const keyed = (a.keys?.depth?.[name]?.length ?? 0) > 1;
        const limits = !!(def.depthLimits?.upper || def.depthLimits?.lower || def.depthLimits?.flex);
        const ik3 = (a.keys?.ik3?.[name]?.length ?? 0) > 1;
        const turns = Object.entries(a.keys?.turn ?? {})
          .filter(([, path]) =>
            path.some(([, yaw, pitch = 0]) => yaw !== path[0][1] || pitch !== (path[0][2] ?? 0)),
          )
          .map(([k]) => k);
        const volumes = Object.keys(p.volumes ?? {}).filter(
          (v) => def.collisionRadius !== 0 && !p.volumes![v].exclude?.includes(name),
        );
        return {
          name,
          keyed,
          limits,
          crossing,
          shortened,
          ik3,
          turns,
          volumes,
          samples,
          analysis: stats.motion?.limbs[name],
        };
      });
    return {
      project,
      animation,
      frames: a.durations.length,
      size: [p.width, p.height],
      clipped: stats.clipped,
      empty: stats.empty,
      diagnostics: stats.motion?.spatial,
      arms,
    };
  });
  const clips = reports.filter((c) => c.frames > 1 && c.size.every((n) => n === 48));
  check.ok(clips.length, "No animated 48x48 export");
  const arms = clips.flatMap((c) => c.arms);
  // All requirements must hold on the same punching arm. A clean guard
  // cannot compensate for a fist passing through the chest.
  const punches = arms.filter((a) => a.ik3 && a.shortened && a.crossing);
  const checks = spatial
    ? {
        spatialArm: punches.length > 0,
        bodyVolumes: punches.some((a) => a.volumes.length > 0),
        turns: punches.some((a) => a.turns.length >= 2),
        clearPath: punches.some(
          (a) =>
            a.turns.length >= 2 &&
            a.volumes.length &&
            a.analysis &&
            !a.analysis.collisions?.length &&
            !a.analysis.unreachable.length &&
            !a.analysis.jumps?.length,
        ),
      }
    : {
        depth: arms.some((a) => a.keyed),
        spatialLimits: arms.some((a) => a.limits),
        foreshortening: arms.some((a) => a.shortened),
        switchesOcclusion: arms.some((a) => a.crossing),
        sameArm: arms.some((a) => a.keyed && a.limits && a.shortened && a.crossing),
      };
  return { technical, spatial, reports, checks };
}
