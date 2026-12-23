import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { armDefinition, jointSequence, soleOffset } from "./limbs.js";
import { points, radiusOf } from "./collision.js";
import { axes, mul, rotate } from "./space.js";
import { articulationAt } from "./hands.js";
import { included, type Animation, type Project } from "./model.js";
import type { Control, Site, Trial, profiles } from "./motion-search.js";

type Addon = { motionAbi(): number; searchMotion(input: string): string };
const binary = fileURLToPath(new URL("../native/pixelart-motion.node", import.meta.url));
let cached: Addon | undefined;
export function motionAddon() {
  if (!cached) {
    const core: Addon = createRequire(import.meta.url)(binary);
    if (core.motionAbi() !== 1 || typeof core.searchMotion !== "function")
      throw Error("Incompatible motion core. Rebuild with npm run build:native");
    cached = core;
  }
  return cached;
}
export function hasMotionAddon() {
  return existsSync(binary);
}

const resultSchema = z
  .object({
    tested: z.int().nonnegative().max(2000),
    refined: z.int().nonnegative(),
    workers: z.int().positive(),
    stop: z.enum(["time", "plateau", "candidates", "complete"]),
    variants: z
      .array(
        z.array(
          z.tuple([
            z.int().nonnegative(),
            z.int().nonnegative(),
            z.tuple([z.number(), z.number(), z.number()]),
          ]),
        ),
      )
      .max(48),
  })
  .nullable();

type Settings = {
  weights: (typeof profiles)[keyof typeof profiles];
  selected: string[];
  fixed: Set<number>;
  edit: Map<string, Control>;
  focus: Site[];
  source: Trial;
  preserve: boolean;
  issues: boolean;
  maxCandidates: number;
  deadline: number;
};

// Keep rig authoring, socket transforms, hand drawings and foot geometry in TS.
// Serialize only solver inputs, never the project or the rendered images.
function search(p: Project, key: string, states: ReturnType<typeof jointSequence>, s: Settings) {
  const a = p.animations[key],
    tracks = a.keys!.ik3!;
  const names = [...states[0].limbs.keys()];
  const index = (k: string) => names.indexOf(k);
  const defs = names.map((k) => p.rig![k]);
  const chains = defs.map((d) => ({ size: [d.upper, d.lower], radius: radiusOf(d), leg: d.kind === "leg" }));
  const original = names.map((k) => {
    const rows = new Map(tracks[k]?.map((row) => [row[0], row.slice(1, 4)]));
    return a.durations.map((_, i) => rows.get(i));
  });
  const control = (k: string, i: number) => s.edit.get(k + "/" + i);
  const edit = names.map((k) => a.durations.map((_, i) => tracks[k] && control(k, i)?.row.slice(1, 4)));
  const frames = states.map((f, i) => ({
    ms: a.durations[i],
    fixed: s.fixed.has(i),
    order: [...f.limbs.keys()].map(index),
    bodies: f.volumes.map(({ a, b, radius, exclude }) => ({
      shape: { a, b, radius },
      exclude: exclude?.map(index).filter((n) => n >= 0) ?? [],
    })),
    poses: names.map((k) => {
      const q = f.limbs.get(k);
      return q && { points: points(q), miss: q.miss, limited: !!q.limited, conflict: !!q.depth?.conflict };
    }),
    setups: names.map((k, j) => {
      const q = f.limbs.get(k);
      if (!tracks[k] || !q?.space) return null;
      const base = defs[j],
        c = articulationAt(a, k, i);
      const d = armDefinition(base, c.bend ?? base.bend);
      const bone = d.socket ? f.bones.get(d.socket) : f.layers.get(d.parent);
      const parent = q.parentAngle ?? 0;
      const pole =
        d.pole && rotate(bone?.basis ?? axes(parent, 0, 0), d.bend === base.bend ? d.pole : mul(d.pole, -1));
      return {
        root: q.space.points[0],
        size: [d.upper * (c.upper ?? 1), d.lower * (c.lower ?? 1)],
        parent,
        pole,
        sign: d.bend === "right" ? 1 : -1,
        softness: d.softness ?? 0,
        swing: d.swing,
        flex: d.flex,
        depthLimits: d.depthLimits,
        lock: q.locked,
        ground: d.kind === "leg" && a.ground ? a.ground.y - (q.foot?.down ?? soleOffset(d)) : undefined,
        held:
          !!d.held &&
          p.layers.some((l) => l.name === d.held && l.visible !== false && included(l, key, a, i)),
      };
    }),
  }));
  const core = motionAddon();
  const budgetMs = Math.min(25000, s.deadline - performance.now());
  if (budgetMs <= 0) return;
  const response = resultSchema.parse(
    JSON.parse(
      core.searchMotion(
        JSON.stringify({
          frames,
          chains,
          original,
          edit,
          weights: s.weights,
          interpolation: a.keys?.interpolation ?? "linear",
          selected: s.selected.map(index),
          issues: s.issues,
          preserve: s.preserve,
          focus: s.focus.map(({ limb, i }) => [index(limb), i]),
          baseline: [s.source.defects, s.source.roughness],
          maxCandidates: s.maxCandidates,
          budgetMs,
        }),
      ),
    ),
  );
  if (!response) return;
  const { variants, ...stats } = response;
  if (stats.tested > s.maxCandidates) throw Error("Motion search exceeded the candidate limit");
  // Rebuild deltas against the source. Never accept native changes to timing,
  // drawing choices, held angles, or controls that were not editable.
  const paths = variants.map((changes): Animation => {
    const ik3 = { ...tracks };
    for (const [j, i, xyz] of changes) {
      const k = names[j],
        c = control(k, i);
      if (
        !c ||
        c.driver !== "ik3" ||
        xyz.some((v) => Math.abs(v) > 2048) ||
        Math.hypot(...xyz.map((v, d) => v - c.row[d + 1])) > s.weights.radius + 1e-8
      )
        throw Error("Invalid motion delta");
      if (ik3[k] === tracks[k]) ik3[k] = tracks[k].slice();
      const path = ik3[k],
        at = path.findIndex((row) => row[0] === i);
      const next = [i, ...xyz, ...c.row.slice(4)];
      if (at < 0) {
        path.push(next);
        path.sort((a, b) => a[0] - b[0]);
      } else path[at] = next;
    }
    return { ...a, keys: { ...a.keys, ik3 } };
  });
  return { ...stats, paths };
}

let warned = false;
export function nativeSearch(p: Project, key: string, states: ReturnType<typeof jointSequence>, s: Settings) {
  const mode = process.env.PIXELART_MOTION ?? "auto";
  if (mode === "typescript") return;
  const a = p.animations[key],
    tracks = a.keys?.ik3;
  // Planar arms can be static obstacles. Edits to those tracks and target-
  // dependent shoulder sockets require the full TS rig evaluation.
  if (
    !tracks ||
    !s.focus.length ||
    s.focus.some((site) => !tracks[site.limb]) ||
    Object.keys(tracks).some((k) => a.articulation?.[k]?.some((t) => t.shoulder))
  )
    return;
  if (mode === "auto" && !hasMotionAddon()) return;
  try {
    const result = search(p, key, states, s);
    if (!result && mode === "rust" && s.deadline > performance.now())
      throw Error("Rust could not reproduce the reference pose");
    return result;
  } catch (error) {
    if (mode === "rust") throw error;
    if (!warned) {
      console.error("Native motion unavailable, using TypeScript.", error);
      warned = true;
    }
    return;
  }
}
