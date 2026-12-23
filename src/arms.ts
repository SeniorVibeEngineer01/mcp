import { z } from "zod";
import { articulationAt } from "./hands.js";
import { activeLimbs, joints } from "./limbs.js";
import { clip, name, type Project, type Limb } from "./model.js";
import { motion } from "./motion.js";
import type { Renderer } from "./render.js";

export const balanceOptions = z.strictObject({
  arms: z
    .array(name)
    .min(1)
    .max(2)
    .optional()
    .describe("One or two IK arms on the same character. Defaults to all IK arms."),
  shoulder: z
    .number()
    .min(0)
    .max(3)
    .optional()
    .describe("Also test this amount of shoulder follow in pixels. Omit to keep the current shoulders."),
  apply: z.boolean().optional().describe("Save the recommended variant in this clip only. Default false."),
});
type Options = z.infer<typeof balanceOptions>;
type Side = Limb["bend"];
type Sides = Record<string, Side>;
type Analysis = NonNullable<ReturnType<typeof motion>>;

function variant(p: Project, key: string, sides: Sides, shoulder?: number) {
  const a = structuredClone(clip(p, key));
  const controls = (a.articulation ??= {});
  for (const [k, bend] of Object.entries(sides)) {
    const marks = (controls[k] ??= []);
    // Keep pose-plan interpolation and every existing hand and length key.
    const plan =
      a.posePlan && marks.length && marks.every((m) => m.upper !== undefined && m.lower !== undefined);
    if (!plan && marks[0]?.frame !== 0) marks.unshift({ frame: 0 });
    for (const mark of marks) {
      mark.bend = bend;
      if (shoulder !== undefined) mark.shoulder = shoulder;
    }
  }
  return { ...p, animations: { ...p.animations, [key]: a } };
}

function totals(m: Analysis) {
  const arms = m.arms!;
  const rows = Object.values(arms.byArm);
  const sum = (field: keyof (typeof rows)[number]) => rows.reduce((n, r) => n + r[field].count, 0);
  return {
    eye: sum("eye"),
    face: sum("face"),
    highElbow: sum("highElbow"),
    deepFlex: sum("deepFlex"),
    hiddenHand: Object.values(m.limbs).reduce((n, r) => n + r.occluded.length, 0),
    overlap: arms.overlap.count,
  };
}

// Score duration, not just frame count. A held key can occupy most of the shot.
// Eye contacts outrank silhouette preferences. Intersections alone are legal.
function score(m: Analysis, durations: number[]) {
  const time = (issue: { ranges: number[][] }) =>
    issue.ranges.reduce(
      (n, [start, end]) => n + durations.slice(start, end + 1).reduce((a, b) => a + b, 0),
      0,
    );
  let cost = 0;
  for (const [k, r] of Object.entries(m.arms!.byArm)) {
    cost += 20 * time(r.eye) + 4 * time(r.face) + 2 * time(r.highElbow) + 2 * time(r.deepFlex);
    for (const i of m.limbs[k].occluded) cost += 6 * durations[i];
  }
  return cost;
}

function checkVariant(p: Project, next: Project, key: string, before: Analysis, after: Analysis) {
  const blocked = new Set<string>();
  const extraHands: Record<string, number[]> = {};
  for (const [k, row] of Object.entries(after.limbs)) {
    const base = before.limbs[k];
    if (row.collisions?.some((i) => !base.collisions?.includes(i))) blocked.add(k + ".collisions");
    for (const field of ["unreachable", "limited", "detached", "grip", "folded", "abrupt"] as const)
      if (row[field].some((i) => !base[field].includes(i))) blocked.add(k + "." + field);
    const hidden = row.occluded.filter((i) => !base.occluded.includes(i));
    if (hidden.length) extraHands[k] = hidden;
    const a = before.arms!.byArm[k],
      b = after.arms!.byArm[k];
    const newFrames = (issue: "clipped" | "eye") =>
      b[issue].ranges.some(([start, end]) => !a[issue].ranges.some(([u, v]) => start >= u && end <= v));
    if (newFrames("clipped")) blocked.add(k + ".clipped");
    if (newFrames("eye")) blocked.add(k + ".eye");
  }
  for (const i of clip(p, key).durations.keys()) {
    const current = joints(p, key, i).limbs,
      candidate = joints(next, key, i).limbs;
    for (const k of Object.keys(before.limbs)) {
      const a = current.get(k),
        b = candidate.get(k);
      if (
        a &&
        b &&
        (a.end[0] !== b.end[0] ||
          a.end[1] !== b.end[1] ||
          a.angle !== b.angle ||
          a.depth?.z[2] !== b.depth?.z[2])
      )
        blocked.add(k + ".wrist");
    }
  }
  return { blocked: [...blocked], extraHands };
}

export function balanceArms(r: Renderer, p: Project, key: string, input: Options = {}) {
  const options = balanceOptions.parse(input);
  const a = clip(p, key);
  const eligible = [...activeLimbs(p, a)].filter((k) => p.rig![k].kind === "arm" && !a.keys?.fk?.[k]);
  const names = options.arms ?? eligible;
  if (
    !names.length ||
    names.length > 2 ||
    new Set(names).size !== names.length ||
    names.some((k) => !eligible.includes(k))
  )
    throw Error("Choose one or two distinct active IK arms. FK and legs keep their authored motion.");
  const current: Sides = {};
  for (const k of names) {
    const controls = a.durations.map((_, i) => articulationAt(a, k, i));
    const sides = new Set(controls.map((c) => c.bend ?? p.rig![k].bend));
    if (sides.size > 1) throw Error("Keep the authored elbow changes on " + k + " or select another arm");
    if (options.shoulder !== undefined && new Set(controls.map((c) => c.shoulder ?? 0)).size > 1)
      throw Error("Omit shoulder to preserve the shoulder keys on " + k);
    current[k] = [...sides][0];
  }

  const original = motion(r, p, key, true)!;
  let best = p,
    bestIndex = 0,
    bestAnalysis = original,
    minimum = score(original, a.durations);
  const baseline = {
    bend: current,
    shoulder: undefined as number | undefined,
    ...totals(original),
    blocked: [] as string[],
    extraHands: {} as Record<string, number[]>,
  };
  const variants = [baseline];
  // One side per arm for the entire clip, including its seam. Never choose
  // a new IK branch independently per frame.
  for (const shoulder of options.shoulder === undefined ? [undefined] : [undefined, options.shoulder]) {
    for (let bits = 0; bits < 1 << names.length; bits++) {
      if (!bits && shoulder === undefined) continue;
      const bend = { ...current };
      names.forEach((k, i) => {
        if (bits & (1 << i)) bend[k] = current[k] === "right" ? "left" : "right";
      });
      const next = variant(p, key, bend, shoulder);
      const analysis = motion(r, next, key, true)!;
      const check = checkVariant(p, next, key, original, analysis);
      const row = { bend, shoulder, ...totals(analysis), ...check };
      variants.push(row);
      const cost = score(analysis, a.durations);
      if (check.blocked.length || cost > minimum) continue;
      if (cost === minimum && (!bestIndex || row.overlap >= variants[bestIndex].overlap)) continue;
      best = next;
      bestIndex = variants.length - 1;
      minimum = cost;
      bestAnalysis = analysis;
    }
  }
  const pick = variants[bestIndex];
  const newHidden = Object.values(pick.extraHands).flat();
  const focus = [
    ...new Set([
      ...original.arms!.focus.slice(0, 2),
      ...newHidden.slice(0, 1),
      ...bestAnalysis.arms!.focus,
      ...original.arms!.focus,
    ]),
  ];
  const data = {
    variants,
    recommended: bestIndex,
    faces: original.arms!.faces,
    handCoveredBy: bestAnalysis.arms!.handCoveredBy,
    guidance: newHidden.length
      ? "Trade-off: extraHands lists new frames with less than 25% of a hand visible. Check these frames and adjust free-hand keys if needed."
      : "Check the selected poses and run review after saving.",
  };
  return { best, data, focus };
}
