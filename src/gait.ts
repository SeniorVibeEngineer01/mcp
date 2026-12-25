import { core } from "./core.js";
import { z } from "zod";
import { animate, duration, name, speed, type Project, type Keys } from "./model.js";
import { budget, times } from "./timing.js";
import { joints, soleOffset } from "./limbs.js";
import { compact } from "./library.js";
import { tipRadius } from "./feet.js";

export const gaitOptions = {
  action: z.enum(["idle", "walk", "run", "jump", "trot"]),
  root: name.describe("Top-level bone for weight shift. Bind torso here or to a child."),
  torso: name.optional().describe("Optional descendant that leans independently"),
  legs: z
    .array(name)
    .min(2)
    .max(4)
    .describe("Two legs or [near fore,far fore,near hind,far hind] for quadrupeds"),
  arms: z.array(name).max(2).optional().describe("Same side order as legs"),
  groundY: z.int().min(0).max(511),
  advanceX: speed.optional().describe("Signed world pixels per frame, fractions supported"),
  durationMs: budget.durationMs.optional(),
  fps: budget.fps,
  frames: z.int().min(6).max(60).optional().describe("Even frame count"),
  ms: duration.optional(),
  lean: z.int().min(-45).max(45).optional(),
  armSwing: z.int().min(0).max(100).optional(),
  lift: z.int().min(1).max(128).optional().describe("Step clearance or jump height in pixels"),
  bob: z.int().min(0).max(32).optional(),
  footRoll: z
    .boolean()
    .optional()
    .describe(
      "For walk/run only. Key heel strike, flat support, ball and toe-off using the foot artwork. Prefer a tip with a broad flat sole.",
    ),
  replace: z.boolean().optional(),
};
const schema = z.strictObject(gaitOptions);
type Options = z.infer<typeof schema>;

export function gait(p: Project, key: string, input: Options) {
  const opt = schema.parse(input);
  const { root, arms = [], legs, groundY, action } = opt;
  const moving = action === "walk" || action === "run" || action === "trot",
    running = action === "run",
    jump = action === "jump";
  const planned = opt.durationMs !== undefined || opt.fps !== undefined ? times(opt, p, true) : undefined;
  const n = planned?.length ?? opt.frames ?? (action === "trot" || action === "idle" ? 8 : 12),
    half = n / 2;
  if (n % 2) throw Error("Use an even frame count");
  if (opt.footRoll && !running && action !== "walk") throw Error("footRoll requires walk or run");
  if (p.animations[key] && !opt.replace) throw Error("Choose a new animation or set replace");
  const torso = opt.torso ?? root;
  if (!p.bones?.[root] || p.bones[root].parent) throw Error("Choose a top-level root bone");
  let parent: string | undefined = torso;
  while (parent && parent !== root) parent = p.bones[parent]?.parent;
  if (!parent) throw Error("Torso must descend from root");
  if (
    (action === "trot" && legs.length !== 4) ||
    ((running || action === "walk") && legs.length !== 2) ||
    legs.length === 3
  )
    throw Error("Use four legs for trot or two legs for walk/run");
  const ids = [...legs, ...arms];
  if (new Set(ids).size !== ids.length) throw Error("Duplicate limb");
  for (const k of ids) {
    const l = p.rig?.[k];
    if (!l || l.kind !== (legs.includes(k) ? "leg" : "arm")) throw Error("Invalid gait limb " + k);
    let binding = l.socket ?? Object.keys(p.bones).find((b) => p.bones![b].layers?.includes(l.parent));
    while (binding && binding !== root) binding = p.bones[binding]?.parent;
    if (!binding) throw Error("Bind the parent of " + k + " under " + root);
  }
  const len = Math.min(...legs.map((k) => p.rig![k].upper + p.rig![k].lower));
  const stance = running ? Math.max(2, Math.floor(n / 3)) : half;
  const advance = opt.advanceX ?? (moving ? (running ? 3 : 2) : 0);
  if (moving ? !advance : advance) throw Error("Use nonzero advanceX only for walk, run or trot");
  if (Math.abs(advance) * (stance - 1) >= 2 * len)
    throw Error("Stride exceeds leg reach. Reduce advanceX or frames.");
  const four = legs.length === 4;
  const facing = four ? Math.sign(p.rig![legs[0]].root[0] - p.rig![legs[2]].root[0]) : 0;
  const direction = Math.sign(advance) || facing || (p.rig![legs[0]].bend === "right" ? 1 : -1);
  const lean = opt.lean ?? direction * (running ? 11 : action === "walk" ? 3 : 0);
  const bob = opt.bob ?? Math.max(1, Math.round(len * (running ? 0.12 : 0.06)));
  const lift = opt.lift ?? Math.max(2, Math.round(len * (jump ? 0.5 : running ? 0.45 : 0.26)));
  const durations = planned ?? Array<number>(n).fill(opt.ms ?? (running ? 60 : action === "idle" ? 140 : 80));
  const generated: {
    body: number[][];
    legs: { points: number[][]; roll: number[]; lock: { start: number; end: number; x: number } }[];
    arms: number[][][];
  } = JSON.parse(
    core.gait(
      JSON.stringify({
        action,
        frames: n,
        groundY,
        advance,
        direction,
        lean,
        bob,
        lift,
        len,
        armSwing: opt.armSwing,
        footRoll: opt.footRoll,
        arms: arms.map((k) => p.rig![k].bend === "left"),
        legs: legs.map((k, index) => {
          const def = p.rig![k];
          return {
            x: moving
              ? def.root[0]
              : (p.animations.base.targets?.[k]?.[0]?.[0] ?? def.root[0] + (index % 2 ? 2 : -2)),
            ankle: groundY - soleOffset(def),
            tip: def.tip ?? "",
            colors: def.colors,
            pad: tipRadius(def),
            right: def.bend === "right",
          };
        }),
      }),
    ),
  );
  const body = generated.body;
  const paths = Object.fromEntries(legs.map((key, i) => [key, generated.legs[i].points]));
  const locks = Object.fromEntries(legs.map((key, i) => [key, [generated.legs[i].lock]]));
  const roll = Object.fromEntries(legs.map((key, i) => [key, generated.legs[i].roll]));
  const fk = Object.fromEntries(arms.map((key, i) => [key, generated.arms[i]]));
  // Resolve the moving hip before fixing the pelvis height. This keeps both feet
  // planted even when the torso leans and the model has asymmetric leg lengths.
  const keys: Keys = { bones: {}, fk, ik: {}, locks, ...(opt.footRoll ? { roll } : {}) };
  for (const k of legs) keys.ik![k] = compact(paths[k], durations);
  function setBody() {
    keys.bones![root] = compact(
      body.map(([x, y, a]) => [x, y, root === torso ? a : 0]),
      durations,
    );
    if (root !== torso)
      keys.bones![torso] = compact(
        body.map(([, , a]) => [0, 0, a]),
        durations,
      );
  }
  setBody();
  const ground = { y: groundY, advanceX: advance };
  const temp = structuredClone(p);
  animate(temp, key, { durations, keys, ground }, true);
  for (let i = 0; i < n; i++) {
    const pose = joints(temp, key, i);
    body[i][1] += core.hipShift(
      i,
      legs.map((k) => {
        const l = pose.limbs.get(k);
        if (!l) throw Error("Hidden gait layer or parent: " + k);
        const def = p.rig![k],
          [x, y] = paths[k][i];
        return [x - l.root[0], y - l.root[1], def.upper, def.lower, def.flex?.[0] ?? 0];
      }),
    );
  }
  setBody();
  animate(p, key, { durations, keys, ground }, true);
}
