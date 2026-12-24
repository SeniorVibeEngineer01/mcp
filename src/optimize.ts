import { clip, type Project } from "./model.js";
import { jointSequence } from "./limbs.js";
import { motion } from "./motion.js";
import { analyze, type Renderer } from "./render.js";
import { spatialReview } from "./spatial-review.js";
import {
  safeContacts,
  profiles,
  searchPaths,
  searchSchema,
  type SearchOptions,
  type Trial,
} from "./motion-search.js";
import type { Raster } from "./pixels.js";
import { pixelDifference } from "./compare.js";

type Analysis = NonNullable<ReturnType<typeof motion>>;

function summary(m: Analysis, t: Trial) {
  const limbs = Object.values(m.limbs);
  return {
    collisions: m.spatial?.collisions.count ?? 0,
    jumps: m.spatial?.jumps.count ?? 0,
    kneePops: m.spatial?.kneePops?.count ?? 0,
    unreachable: limbs.reduce((n, r) => n + r.unreachable.length, 0),
    limited: limbs.reduce((n, r) => n + r.limited.length, 0),
    abrupt: limbs.reduce((n, r) => n + r.abrupt.length, 0),
    visibilityPops: limbs.reduce((n, r) => n + (r.visibilityPops?.length ?? 0), 0),
    hiddenTips: limbs.reduce((n, r) => n + r.occluded.length, 0),
    velocityChange: Math.round(t.roughness * 100) / 100,
  };
}

function adds(before: number[] = [], after: number[] = []) {
  return after.some((i) => !before.includes(i));
}

function safeRender(before: Analysis, after: Analysis) {
  for (const [k, q] of Object.entries(after.limbs)) {
    const b = before.limbs[k];
    if (q.contacts.length !== b.contacts.length || adds(b.contacts, q.contacts)) return false;
    for (const flag of [
      "below",
      "lockMiss",
      "slip",
      "grip",
      "hidden",
      "occluded",
      "abrupt",
      "kneePops",
      "folded",
      "detached",
      "limited",
      "unreachable",
      "depthClamped",
      "depthConflict",
      "projectionAdjusted",
      "visibilityPops",
    ] as const)
      if (adds(b[flag], q[flag])) return false;
    const arm = after.arms?.byArm[k];
    if (arm) {
      const old = before.arms!.byArm[k];
      for (const flag of ["eye", "face", "clipped"] as const)
        if (arm[flag].ranges.some(([a, b]) => !old[flag].ranges.some(([x, y]) => x <= a && b <= y)))
          return false;
    }
  }
  return true;
}

function difference(before: Raster[], after: Raster[]) {
  let pixels = 0;
  const changed: number[] = [];
  for (const [i, f] of after.entries()) {
    const delta = pixelDifference(before[i], f);
    if (delta) {
      pixels += delta;
      changed.push(i);
    }
  }
  return { changed, pixels };
}

function visualCost(m: Analysis, durations: number[]) {
  let cost = 0;
  for (const [k, r] of Object.entries(m.limbs)) {
    cost += r.abrupt.length * 4 + (r.visibilityPops?.length ?? 0) * 3;
    for (const i of r.occluded) cost += durations[i] / 500;
    const arm = m.arms?.byArm[k];
    if (arm) cost += arm.face.count + arm.eye.count * 3 + arm.highElbow.count + arm.deepFlex.count;
  }
  return cost;
}

export function optimizeMotion(r: Renderer, p: Project, key: string, input: SearchOptions = {}) {
  const options = searchSchema.parse(input);
  const start = performance.now(),
    budget = options.maxMs ?? 12000;
  const a = clip(p, key);
  if (key === "base" || a.durations.length < 3)
    throw Error("Choose a non-base animation with at least three frames");
  const baseline = motion(r, p, key);
  if (!baseline) throw Error("Choose an animated character clip with ik3, ik, fk or targets.");
  const searchStart = performance.now();
  const result = searchPaths(p, key, baseline, options, start + budget * 0.78);
  const searchMs = Math.round(performance.now() - searchStart);
  const { source, initial, limbs, profile, fixed, tested, shortlist } = result;
  let stop = result.stop,
    rendered = 0;
  const raw = r.all(p, key),
    before = analyze(raw),
    original = summary(baseline, source);
  const style = profiles[profile];
  function score(t: Trial, m: Analysis, pixels: number) {
    // Compare within this clip only. Keep the physical error cost separate
    // from aesthetic preferences, including pixel churn and speed changes.
    const rough = t.roughness / Math.max(1, source.roughness);
    return (
      t.defects * 10 +
      visualCost(m, a.durations) +
      rough * 5 +
      style.weight * (t.travel + pixels / (p.width + p.height))
    );
  }
  const initialScore = score(source, baseline, 0);
  type Pick = {
    project: Project;
    frames: Raster[];
    score: number;
    metrics: typeof original;
    changed: number[];
    pixels: number;
    kneeCorrection?: Trial["kneeCorrection"];
  };
  const picks: Pick[] = [];
  const limit = options.variants ?? 3;
  for (const t of shortlist) {
    if (performance.now() >= start + budget) {
      stop = "time";
      break;
    }
    if (rendered >= 24) break;
    const candidate = { ...p, animations: { ...p.animations, [key]: t.animation } };
    const spatial = spatialReview(candidate, jointSequence(candidate, key), a.durations);
    if (!safeContacts(initial, spatial)) continue;
    rendered++;
    const frames = r.all(candidate, key);
    if (frames.some((f, i) => f.clipped > raw[i].clipped)) continue;
    const { changed, pixels } = difference(raw, frames);
    if (!pixels || changed.some((i) => fixed.includes(i))) continue;
    const check = analyze(frames);
    if (adds(before.empty, check.empty) || adds(before.jumps, check.jumps)) continue;
    const m = motion(r, candidate, key)!;
    if (!safeRender(baseline, m)) continue;
    const cost = score(t, m, pixels);
    if (cost >= initialScore - 1e-5) continue;
    const item = {
      project: candidate,
      frames,
      score: cost,
      metrics: summary(m, t),
      changed,
      pixels,
      kneeCorrection: t.kneeCorrection,
    };
    // Collapse nearly identical renders, even when the IK coordinates differ.
    const similar = picks.findIndex(
      (q) => difference(q.frames, frames).pixels <= Math.max(2, 0.12 * Math.min(pixels, q.pixels)),
    );
    if (similar < 0) picks.push(item);
    else if (picks[similar].score > cost) picks[similar] = item;
    picks.sort((a, b) => a.score - b.score);
    picks.splice(limit);
    if (
      picks.length === limit &&
      picks.every((v) => !v.metrics.collisions && !v.metrics.jumps && !v.metrics.unreachable) &&
      rendered >= 8 &&
      picks[0].metrics.velocityChange <= original.velocityChange
    )
      break;
  }
  return {
    data: {
      profile,
      backend: result.backend,
      workers: result.workers,
      searchMs,
      limbs,
      protectedFrames: fixed,
      tested,
      refined: result.refined,
      rendered,
      stop,
      elapsedMs: Math.round(performance.now() - start),
      original,
      problemFrames: [
        ...new Set(
          [...initial.hits, ...initial.jumps, ...initial.clearance]
            .map((e) => e.frame)
            .concat(
              ...limbs.map((k) => {
                const q = baseline.limbs[k];
                return [...q.abrupt, ...q.unreachable, ...q.limited, ...(q.visibilityPops ?? [])];
              }),
            ),
        ),
      ].sort((a, b) => a - b),
      variants: picks.map(({ metrics, changed, pixels, kneeCorrection }, i) => ({
        rank: i + 1,
        metrics,
        changedFrames: changed,
        changedPixels: pixels,
        ...(kneeCorrection ? { kneeCorrection } : {}),
      })),
      focus: [...new Set([...(initial.detail?.focus ?? []), ...picks.flatMap((q) => q.changed)])],
    },
    projects: picks.map((v) => v.project),
  };
}
