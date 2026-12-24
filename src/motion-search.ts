import { z } from "zod";
import { clip, included, index, name, type Animation, type Limb, type Project } from "./model.js";
import { activeCurves, sample, shortest } from "./bones.js";
import { target3 } from "./ik3.js";
import { jointSequence } from "./limbs.js";
import { articulationAt, fullControl } from "./hands.js";
import { points } from "./collision.js";
import { length, mix, mul, sub } from "./space.js";
import { spatialReview } from "./spatial-review.js";
import type { motion } from "./motion.js";
import { nativeSearch } from "./native-motion.js";

export const searchOptions = {
  profile: z
    .enum(["preserve", "natural", "smooth", "dynamic", "locomotion", "loop"])
    .optional()
    .describe(
      "Default natural. preserve minimizes edits, smooth reduces changes in velocity, dynamic preserves bursts, locomotion favors legs, loop prioritizes the seam.",
    ),
  limbs: z
    .array(name)
    .min(1)
    .max(64)
    .optional()
    .describe("Only these active ik3, ik, fk or targets tracks. Defaults to all editable limbs."),
  protectFrames: z
    .array(index)
    .max(180)
    .optional()
    .describe(
      "Additional zero-based poses to keep pixel-exact. Endpoints, pose marks, impacts and takeoffs/landings are protected automatically.",
    ),
  variants: z.int().min(1).max(3).optional(),
  maxCandidates: z.int().min(1).max(2000).optional().describe("Maximum trial paths. Default 500."),
  maxMs: z
    .int()
    .min(100)
    .max(25000)
    .optional()
    .describe(
      "Soft wall time budget in ms, default 12000. A running evaluation or final preview may finish later.",
    ),
};
export const searchSchema = z.strictObject(searchOptions);
export type SearchOptions = z.infer<typeof searchSchema>;
type Analysis = NonNullable<ReturnType<typeof motion>>;
type States = ReturnType<typeof jointSequence>;
type Profile = NonNullable<SearchOptions["profile"]>;
type Driver = "ik3" | "ik" | "fk" | "targets";
export type Control = { limb: string; driver: Driver; i: number; row: number[]; scale: number };
export type Site = { limb: string; i: number };
export const profiles = {
  preserve: { radius: 1.55, weight: 0.21, speed: 0.8, seam: 1, leg: 1 },
  natural: { radius: 3.1, weight: 0.035, speed: 0.25, seam: 1, leg: 1 },
  smooth: { radius: 3.6, weight: 0.015, speed: 0.05, seam: 1, leg: 1 },
  dynamic: { radius: 3.1, weight: 0.05, speed: 1.25, seam: 1, leg: 1 },
  locomotion: { radius: 3.1, weight: 0.06, speed: 0.4, seam: 1, leg: 2.5 },
  loop: { radius: 3.1, weight: 0.05, speed: 0.4, seam: 5, leg: 1 },
};
function driver(a: Animation, k: string): Driver | undefined {
  return a.keys?.ik3?.[k]
    ? "ik3"
    : a.keys?.ik?.[k]
      ? "ik"
      : a.keys?.fk?.[k]
        ? "fk"
        : a.targets?.[k]
          ? "targets"
          : undefined;
}

// Timed poses are semantic anchors. Dense keys alone are not evidence of intent.
function protection(a: Animation, baseline: Analysis, extra: number[], limbs: string[]) {
  const n = a.durations.length;
  if (extra.some((i) => i >= n)) throw Error("Protected frame outside this clip (0.." + (n - 1) + ")");
  const fixed = new Set([0, n - 1, ...extra]);
  if (a.posePlan) for (const { frame } of [...a.posePlan.main, ...a.posePlan.breakdowns]) fixed.add(frame);
  if (a.action) {
    const { start, contact, follow, recovery, end } = a.action;
    for (const i of [start, contact, follow, recovery, end]) fixed.add(i);
    for (const s of a.action.smears ?? []) fixed.add(s.frame);
  }
  if (baseline.airborne) {
    const air = new Set(baseline.airborne);
    for (let i = 0; i < n; i++)
      if (!air.has(i) && (air.has((i + 1) % n) || air.has((i + n - 1) % n))) fixed.add(i);
  }
  // Also recognize a held forward strike in a densely keyed spatial clip.
  // Never freeze an isolated spike just because it has the greatest Z.
  for (const k of limbs) {
    const path = a.keys?.ik3?.[k];
    if (!path || path.length !== n) continue;
    const z = path.map((row) => row[3]),
      peak = Math.max(...z),
      span = peak - Math.min(...z);
    if (peak <= 0 || span < 4) continue;
    const near = z.map((v) => peak - v <= Math.min(1, span * 0.04));
    if (near.filter(Boolean).length > n / 3) continue;
    for (let i = 1; i < n; i++)
      if (near[i] && near[i - 1]) {
        fixed.add(i);
        fixed.add(i - 1);
      }
  }
  return fixed;
}

function controls(
  p: Project,
  key: string,
  a: Animation,
  ref: States,
  baseline: Analysis,
  limbs: string[],
  fixed: Set<number>,
) {
  const n = ref.length;
  const edit = new Map<string, Control>();
  for (const limb of limbs) {
    const kind = driver(a, limb)!;
    const def = p.rig![limb];
    const prop = p.layers.find((l) => l.name === def.held);
    for (let i = 0; i < n; i++) {
      const q = ref[i].limbs.get(limb);
      if (
        !q ||
        fixed.has(i) ||
        q.locked ||
        baseline.limbs[limb].contacts.includes(i) ||
        (prop && prop.visible !== false && included(prop, key, a, i))
      )
        continue;
      let row: number[];
      if (kind === "targets") {
        const path = a.targets![limb];
        row = [i, ...path[i % path.length]];
      } else {
        const path = a.keys![kind]![limb];
        const exact = path.find((x) => x[0] === i);
        if (exact) row = exact;
        else {
          // Don't subdivide a deliberately held or custom Bezier segment.
          if (
            path.length < 2 ||
            a.keys?.interpolation === "step" ||
            (kind !== "ik3" && activeCurves(a)?.[kind]?.[limb]?.length)
          )
            continue;
          if (kind === "ik3") {
            const t = target3(a, limb, i)!;
            row = [i, ...t.target, t.angle];
          } else
            row = [i, ...sample(a.durations, i, path, a.keys?.interpolation, kind === "fk").map(Math.round)];
        }
      }
      const scale = kind === "fk" ? Math.max(1, Math.round(57 / (def.upper + def.lower))) : 1;
      edit.set(limb + "/" + i, { limb, driver: kind, i, row, scale });
    }
  }
  return edit;
}

// Copy only the modified channel and preserve the original driver, drawing
// choices, angle of a held item, sparse neighbors and all timing metadata.
function change(a: Animation, c: Control, delta: number[], radius: number): Animation | undefined {
  const { driver: kind, limb: k, i, row, scale } = c;
  const path = kind === "targets" ? a.targets![k] : a.keys![kind]![k];
  const current = kind === "targets" ? [i, ...path[i % path.length]] : (path.find((r) => r[0] === i) ?? row);
  const next = current.slice();
  let distance = 0;
  for (let j = 1; j <= (kind === "ik3" ? 3 : 2); j++) {
    const shift = delta[j - 1] * scale;
    next[j] += kind === "ik3" ? shift : Math.round(shift);
    if (Math.abs(next[j]) > 2048) return;
    distance += ((next[j] - row[j]) / scale) ** 2;
  }
  if (distance > radius * radius || next.every((v, j) => v === current[j])) return;
  if (kind === "targets") {
    const values =
      path.length === a.durations.length ? path.slice() : a.durations.map((_, j) => path[j % path.length]);
    values[i] = next.slice(1);
    return { ...a, targets: { ...a.targets, [k]: values } };
  }
  const values = path.slice(),
    at = path.indexOf(current);
  if (at < 0) {
    values.push(next);
    values.sort((a, b) => a[0] - b[0]);
  } else values[at] = next;
  return { ...a, keys: { ...a.keys, [kind]: { ...a.keys![kind], [k]: values } } };
}

function displacement(a: Animation, edit: Map<string, Control>) {
  let total = 0;
  for (const { driver: kind, limb: k, i, row, scale } of edit.values()) {
    const path = kind === "targets" ? a.targets![k] : a.keys![kind]![k];
    const r = kind === "targets" ? [i, ...path[i % path.length]] : path.find((r) => r[0] === i);
    if (r) for (let j = 1; j <= (kind === "ik3" ? 3 : 2); j++) total += ((row[j] - r[j]) / scale) ** 2;
  }
  return total;
}

type Spatial = ReturnType<typeof spatialReview>;
type Hit = Spatial["hits"][number];
const contactId = (h: Hit) => [h.frame, h.limb, h.part, h.other, h.otherPart, h.swept].join("/");
export function safeContacts(before: Spatial, after: Spatial) {
  for (const kind of ["hits", "clearance"] as const) {
    const limits = new Map(before[kind].map((h) => [contactId(h), h.penetration]));
    if (after[kind].some((h) => h.penetration > (limits.get(contactId(h)) ?? 0))) return false;
  }
  return after.jumps.every((j) =>
    before.jumps.some(
      (b) => j.limb === b.limb && j.frame === b.frame && j.point === b.point && j.pixels <= b.pixels,
    ),
  );
}

// Check every frame, since a sparse knot or the IK solver's previous bend
// can affect a pose even when its own target was left untouched.
function safePose(
  states: States,
  ref: States,
  fixed: Set<number>,
  edit: Map<string, Control>,
  limbs: string[],
) {
  for (const [i, s] of states.entries())
    for (const [k, q] of s.limbs) {
      const b = ref[i].limbs.get(k);
      if (!b || !q) {
        if (q !== b) return false;
        continue;
      }
      if (q.miss > b.miss + 1e-6 || (q.limited && !b.limited) || (q.depth?.conflict && !b.depth?.conflict))
        return false;
      const moving = limbs.includes(k);
      const protect = fixed.has(i) || !moving;
      const anchor = !edit.has(k + "/" + i);
      if (protect || anchor) {
        const before = points(b),
          now = points(q);
        if (length(sub(before[2], now[2])) > 1e-6 || b.angle !== q.angle) return false;
        // The spatial solver blends in the previous bend. Allow subpixel
        // carry-over on the selected limb only, never a new projected joint.
        if (
          protect &&
          (length(sub(before[0], now[0])) > 1e-6 ||
            b.joint[0] !== q.joint[0] ||
            b.joint[1] !== q.joint[1] ||
            length(sub(before[1], now[1])) > (moving ? 1 / 16 : 1e-6))
        )
          return false;
      }
    }
  return true;
}

// Penalize velocity changes on the actual timeline, relative to a moving socket.
// Keep the original speed envelope when a profile calls for sharp accents.
function continuity(p: Project, key: string, states: States, ref: States, limbs: string[], profile: Profile) {
  const t = p.animations[key].durations,
    n = t.length,
    w = profiles[profile];
  const rough: { limb: string; i: number; cost: number }[] = [];
  let total = 0;
  for (const limb of limbs) {
    const factor = p.rig![limb].kind === "leg" ? w.leg : 1;
    for (const j of [1, 2] as const) {
      const velocity = (chain: States) =>
        chain.map(({ limbs }, i) => {
          const b = chain.at(i - 1)!.limbs.get(limb),
            q = limbs.get(limb);
          if (!q || !b) return;
          const prev = points(b),
            cur = points(q);
          return mul(sub(sub(cur[j], cur[0]), sub(prev[j], prev[0])), 80 / t.at(i - 1)!);
        });
      const steps = velocity(states),
        base = states === ref ? steps : velocity(ref);
      for (let i = 0; i < n; i++) {
        const v = steps[i],
          next = steps[(i + 1) % n],
          old = base[i];
        if (!v || !next || !old) continue;
        const cost =
          factor *
          (i === 0 || i === n - 1 ? w.seam : 1) *
          (length(sub(v, next)) ** 2 + w.speed * (length(v) - length(old)) ** 2);
        total += cost;
        if (states === ref) rough.push({ limb, i, cost });
      }
    }
  }
  return { total, rough: rough.sort((x, y) => y.cost - x.cost) };
}

export type Trial = {
  animation: Animation;
  cost: number;
  defects: number;
  travel: number;
  roughness: number;
  frame?: number;
  limb?: string;
  kneeCorrection?: { limb: string; frames: number[]; technique: "softIK" | "targetCurve"; softness?: number };
};

// Hold the change only at the peak(s) of extension. A new partial key would
// disable pose-plan tweening, so snapshot those channels before adding keys.
function soften(a: Animation, k: string, def: Limb, frames: number[], value: number): Animation {
  const track = a.articulation?.[k] ?? [];
  const marks = new Map(track.map((m) => [m.frame, m]));
  if (a.posePlan && track.length && track.every((m) => m.upper !== undefined && m.lower !== undefined)) {
    for (let frame = 0; frame < a.durations.length; frame++)
      marks.set(frame, { frame, ...fullControl(def, articulationAt(a, k, frame)) });
  }
  for (const frame of frames) {
    marks.set(frame, { ...marks.get(frame), frame, softness: value });
    const next = frame + 1;
    if (next < a.durations.length && !frames.includes(next)) {
      // Inherit future rig edits again if this was not already a local override.
      const reset = articulationAt(a, k, next).softness ?? null;
      marks.set(next, { ...marks.get(next), frame: next, softness: reset });
    }
  }
  return {
    ...a,
    articulation: { ...a.articulation, [k]: [...marks.values()].sort((a, b) => a.frame - b.frame) },
  };
}
export function searchPaths(
  p: Project,
  key: string,
  baseline: Analysis,
  options: SearchOptions,
  deadline: number,
) {
  const a = clip(p, key),
    profile = options.profile ?? "natural",
    w = profiles[profile],
    n = a.durations.length;
  const limbs = options.limbs ?? Object.keys(baseline.limbs).filter((k) => driver(a, k));
  if (
    !limbs.length ||
    new Set(limbs).size !== limbs.length ||
    limbs.some((k) => !baseline.limbs[k] || !driver(a, k))
  )
    throw Error("Choose distinct active limbs driven by ik3, ik, fk or targets.");
  const fixed = protection(a, baseline, options.protectFrames ?? [], limbs);
  const ref = jointSequence(p, key),
    initial = spatialReview(p, ref, a.durations);
  const edit = controls(p, key, a, ref, baseline, limbs, fixed);
  const smooth = continuity(p, key, ref, ref, limbs, profile);
  function evaluate(animation: Animation): Trial | undefined {
    const original = animation === a;
    const states = original
      ? ref
      : jointSequence({ ...p, animations: { ...p.animations, [key]: animation } }, key);
    if (!original && !safePose(states, ref, fixed, edit, limbs)) return;
    const s = original ? initial : spatialReview(p, states, a.durations);
    const travel = original ? 0 : displacement(animation, edit);
    const hit = s.hits[0] ?? s.jumps[0];
    let defects = 0;
    for (const h of s.hits) defects += 2 + 10 * h.penetration;
    for (const j of s.jumps) defects += 6 + j.pixels * 0.7;
    for (const state of states)
      for (const k of limbs) {
        const q = state.limbs.get(k);
        if (q) defects += Math.max(0, q.miss - 1e-6) * 8 + (q.limited ? 5 : 0);
      }
    const roughness = original ? smooth.total : continuity(p, key, states, ref, limbs, profile).total;
    const cost =
      defects +
      w.weight * travel +
      (initial.detail ? 0 : Math.min(4, (roughness / Math.max(1, smooth.total)) * 3));
    return { animation, cost, defects, travel, roughness, frame: hit?.frame, limb: hit?.limb };
  }
  const source = evaluate(a)!;
  const focus: Site[] = [];
  const add = (limb: string, i: number) => {
    if (edit.has(limb + "/" + i) && !focus.some((s) => s.limb === limb && s.i === i)) focus.push({ limb, i });
  };
  const peaks = new Map<string, Set<number>>();
  for (const { limb, knee } of initial.jumps) {
    if (!knee || !limbs.includes(limb)) continue;
    const i = knee.at;
    for (const j of [i, (i + n - 1) % n, (i + 1) % n]) add(limb, j);
    // Softness can change the bend between custom Bezier keys without
    // subdividing the path. safePose still requires the exact ankle there.
    if (typeof knee.softIK !== "number" || fixed.has(i) || baseline.limbs[limb].contacts.includes(i))
      continue;
    if (!peaks.has(limb)) peaks.set(limb, new Set());
    peaks.get(limb)!.add(i);
  }
  for (const i of initial.detail?.focus ?? []) {
    for (const limb of limbs) {
      const issues = baseline.limbs[limb];
      if (issues.jumps?.length || issues.collisions?.length) add(limb, i);
    }
  }
  for (const k of limbs) {
    const row = baseline.limbs[k];
    for (const i of [...row.unreachable, ...row.limited, ...row.abrupt, ...(row.visibilityPops ?? [])])
      add(k, i);
  }
  if (!focus.length)
    for (const { limb, i } of smooth.rough) {
      for (const j of [i, (i + 1) % n, (i + n - 1) % n]) add(limb, j);
      if (focus.length >= 10) break;
    }
  // A focus frame may itself be locked. Search the surrounding controls.
  if (!focus.length) for (const c of edit.values()) add(c.limb, c.i);
  const limit = options.maxCandidates ?? 500;
  const context = { initial, source, limbs, profile, fixed: [...fixed].sort((a, b) => a - b) };
  // Both backends use the same local alternatives and recheck all frames.
  // Reserve part of the existing candidate budget for the regular search.
  const kneeTrials: Trial[] = [];
  let probes = 0;
  for (const [limb, indices] of peaks) {
    const frames = [...indices].sort((x, y) => x - y),
      def = p.rig![limb];
    function probe(animation: Animation, correction: NonNullable<Trial["kneeCorrection"]>) {
      if (probes >= Math.min(16, Math.ceil(limit / 2)) || performance.now() >= deadline) return;
      probes++;
      const result = evaluate(animation);
      if (result && result.defects < source.defects)
        kneeTrials.push({ ...result, kneeCorrection: correction });
    }
    const current = Math.max(...frames.map((i) => ref[i].limbs.get(limb)!.softness ?? 0));
    for (const amount of [0.5, 1, 2]) {
      const softness = current + amount;
      if (softness <= Math.min(512, def.upper + def.lower))
        probe(soften(a, limb, def, frames, softness), { technique: "softIK", limb, frames, softness });
    }
    // Alternative for a corner in the ankle path. Interpolate in hip-relative
    // space at the actual sample time, leaving deliberate step holds intact.
    if (a.keys?.interpolation === "step") continue;
    let path = a;
    const affected: number[] = [];
    for (const i of frames) {
      const c = edit.get(limb + "/" + i);
      if (!c) continue;
      const relative = (j: number) => {
        const q = ref[j].limbs.get(limb);
        if (!q) return;
        const [root, , end] = points(q);
        return sub(end, root);
      };
      const before = relative(i - 1),
        here = relative(i),
        after = relative(i + 1);
      if (!before || !after || !here) continue;
      const t = a.durations[i - 1] / (a.durations[i - 1] + a.durations[i]);
      const delta = sub(mix(before, after, t), here);
      const trial = change(path, c, delta, w.radius);
      if (trial) {
        path = trial;
        affected.push(i);
      }
    }
    if (path !== a) probe(path, { technique: "targetCurve", limb, frames: affected });
  }
  const native =
    probes < limit &&
    nativeSearch(p, key, ref, {
      weights: w,
      selected: limbs,
      fixed,
      edit,
      focus,
      source,
      preserve: profile === "preserve",
      issues: !!initial.detail,
      maxCandidates: limit - probes,
      deadline,
    });
  if (native) {
    const { paths, ...stats } = native;
    // Recheck the shortlist with the reference solver before any rendering or save.
    function* verified() {
      yield* kneeTrials;
      for (const path of paths) {
        const trial = evaluate(path);
        if (trial) yield trial;
      }
    }
    return {
      ...context,
      ...stats,
      tested: stats.tested + probes,
      backend: "rust" as const,
      shortlist: verified(),
    };
  }
  const seen = new Set<string>(),
    pool = [source];
  let tested = probes,
    stale = 0,
    seed = 419;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const running = () => tested < limit && performance.now() < deadline;
  function consider(animation: Animation | undefined) {
    if (!animation || !running()) return;
    const sig = JSON.stringify(
      limbs.map((k) => {
        const d = driver(a, k)!;
        return d === "targets" ? animation.targets![k] : animation.keys![d]![k];
      }),
    );
    if (seen.has(sig)) return;
    seen.add(sig);
    tested++;
    const item = evaluate(animation);
    if (item) pool.push(item);
  }
  const rank = () => {
    pool.sort((x, y) => x.cost - y.cost);
    pool.splice(48);
  };
  for (const { limb, i } of focus.slice(0, 12)) {
    const parent = pool[0].animation,
      c = edit.get(limb + "/" + i)!;
    for (const d of [
      [-1, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ])
      consider(change(parent, c, d, w.radius));
    rank();
    if (!running()) break;
  }
  // Retain several paths across rounds. Nearby frames must sometimes move
  // together to route the elbow past an obstacle without introducing a jump.
  for (let round = 0; focus.length && running() && round < 80 && stale < 8; round++) {
    const parents = pool.slice(0, 5),
      before = pool[0].cost;
    for (let attempt = 0; attempt < 28 && running(); attempt++) {
      const parent = parents[Math.floor(random() ** 2 * parents.length)];
      const issue =
        parent.frame !== undefined && limbs.includes(parent.limb!)
          ? { i: parent.frame, limb: parent.limb! }
          : focus[attempt % focus.length];
      const radius = [1, 1.65, 0.45, 0.25, 0.6][round % 5];
      const first = issue.i + Math.floor(random() * 3) - 2,
        count = Math.floor(random() * 3) + 1;
      let path: Animation | undefined = parent.animation;
      for (let j = first; j < first + count && path; j++) {
        const c = edit.get(issue.limb + "/" + ((j + n) % n));
        if (!c) continue;
        const shift = () => Math.round((random() - 0.5) * 2 * radius * 10) / 10;
        const next = change(path, c, [shift(), shift(), shift()], w.radius);
        if (next || c.driver === "ik3") path = next;
      }
      if (path !== parent.animation) consider(path);
    }
    rank();
    stale = pool[0].cost < before - 1e-7 ? 0 : stale + 1;
    if (source.defects > 0 && pool.filter((v) => !v.defects).length >= 8) break;
  }
  // A collision-free path can still hesitate on its way back. Refine several
  // solutions toward time-weighted chords, keeping the original alternatives.
  // The velocity penalty preserves intentional bursts in the dynamic profile.
  const polishCost = (t: Trial) =>
    t.defects * 10 + (5 * t.roughness) / Math.max(1, source.roughness) + w.weight * t.travel;
  const ordered = [...pool]
    .filter((t) => t !== source && t.defects === 0)
    .sort((a, b) => polishCost(a) - polishCost(b));
  const polish = ordered.slice(0, 3);
  const relevant = new Set(focus.map((s) => s.limb));
  const beforePolish = tested;
  if (profile !== "preserve" && running() && polish.length) {
    for (const factor of [0.45, 0.25, 0.7]) {
      let improved = false;
      for (const [idx, parent] of polish.entries()) {
        let current = parent;
        for (const c of edit.values()) {
          if (!running()) break;
          if (!relevant.has(c.limb)) continue;
          const { limb: k, i, driver: d } = c;
          const anim = current.animation;
          const at = (j: number) => {
            if (d === "targets") return anim.targets![k][j % anim.targets![k].length];
            const path = anim.keys![d]![k];
            if (d === "ik3") return target3(anim, k, j)!.target;
            return sample(a.durations, j, path, a.keys?.interpolation, d === "fk", activeCurves(a)?.[d]?.[k]);
          };
          const prev = at(i - 1),
            next = at(i + 1),
            here = at(i);
          const t = a.durations[i - 1] / (a.durations[i - 1] + a.durations[i]);
          const delta = here.map((v, j) => {
            const diff =
              d === "fk" && j === 0
                ? shortest(prev[j] - v) + t * shortest(next[j] - prev[j])
                : prev[j] + t * (next[j] - prev[j]) - v;
            return Math.round(Math.max(-1.5, Math.min(1.5, (factor * diff) / c.scale)) * 10) / 10;
          });
          const prior = pool.length;
          consider(change(anim, c, delta, w.radius));
          if (pool.length > prior) {
            const candidate = pool.at(-1)!;
            if (!candidate.defects && polishCost(candidate) < polishCost(current) - 1e-6) {
              current = candidate;
              improved = true;
            }
          }
        }
        polish[idx] = current;
      }
      if (!improved || !running()) break;
    }
  }
  // Alternate lower acceleration and minimal edits in the render shortlist.
  const ranked = pool.filter((t) => t !== source);
  const closest = [...ranked].sort((a, b) => a.cost - b.cost);
  ranked.sort((a, b) => polishCost(a) - polishCost(b));
  const shortlist = [...new Set(ranked.flatMap((t, i) => [t, closest[i]]))].slice(0, 48);
  const stop =
    !edit.size && !probes
      ? "locked"
      : tested >= limit
        ? "candidates"
        : performance.now() >= deadline
          ? "time"
          : stale >= 8
            ? "plateau"
            : "complete";
  return {
    ...context,
    backend: "typescript" as const,
    workers: 1,
    tested,
    stop,
    refined: tested - beforePolish,
    shortlist: [...kneeTrials, ...shortlist],
  };
}
