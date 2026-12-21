import { z } from "zod";
import { animate, duration, name, speed, type Project, type Keys } from "./model.js";
import { budget, times, travel } from "./timing.js";
import { joints, soleOffset } from "./limbs.js";
import { compact } from "./library.js";
import { rollCycle, rolledFoot } from "./feet.js";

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

const tau = Math.PI * 2;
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
  const rise = Math.floor(n * 0.25),
    land = n - rise;
  const air = (i: number) => i > rise && i < land;
  const flight = (i: number) => (air(i) ? (4 * (i - rise) * (land - i)) / (land - rise) ** 2 : 0);
  const squat = (i: number) =>
    i <= rise
      ? Math.sin((Math.PI * i) / rise)
      : i >= land
        ? Math.sin((Math.PI * (i - land)) / (n - land))
        : 0;
  const body = durations.map((_, i) => {
    const y = jump
      ? Math.round(squat(i) * len * 0.23 - flight(i) * lift)
      : moving
        ? Math.round(bob * Math.sin((2 * tau * i) / n))
        : Math.round(bob * 0.5 * (1 - Math.cos((tau * i) / n)));
    const deg = lean + (jump ? Math.round(9 * direction * squat(i)) : 0);
    return [0, y, deg];
  });
  const paths: Record<string, number[][]> = {},
    roll: NonNullable<Keys["roll"]> = {},
    locks: NonNullable<Keys["locks"]> = {};
  for (const [idx, k] of legs.entries()) {
    const def = p.rig![k],
      ankle = groundY - soleOffset(def);
    const start = idx === 0 || idx === 3 ? 0 : half;
    if (opt.footRoll)
      roll[k] = durations.map((_, i) => rollCycle((i - start + n) % n, n, stance, running, direction));
    const spread = travel(advance, start, start + stance - 1, n) / 2;
    const rest = p.animations.base.targets?.[k]?.[0];
    const x = moving ? def.root[0] : (rest?.[0] ?? def.root[0] + (idx % 2 ? 2 : -2));
    const front = Math.round(x + spread),
      back = front - 2 * spread;
    // On four legs the front paws lift first, the rear paws push off last.
    const stagger = four && n >= 8;
    const release = rise - (stagger && idx < 2 ? 1 : 0);
    const landing = land + (stagger && idx >= 2 ? 1 : 0);
    locks[k] = moving
      ? [{ start, end: start + stance - 1, x: front }]
      : jump
        ? [{ start: landing, end: release, x }]
        : [{ start: 0, end: n - 1, x }];
    paths[k] = durations.map((_, i) => {
      if (!moving) {
        if (!jump || i <= release || i >= landing) return [x, ankle];
        const tuck = (4 * (i - release) * (landing - i)) / (landing - release) ** 2;
        const side = idx % 2 ? 1 : -1;
        // Keep the far hind paw tucked under the belly in a side view.
        const extend = four ? [0.26, 0.26, -0.26, 0.07][idx] : side * 0.13;
        return [
          x + Math.round(tuck * extend * direction * len),
          ankle - Math.max(1, Math.round(flight(i) * lift + tuck * len * (0.22 + side * 0.07))),
        ];
      }
      const phase = (i - start + n) % n;
      const foot = opt.footRoll ? rolledFoot(def, roll[k][i]) : undefined;
      const shift = foot?.shift ?? 0,
        y = foot ? groundY - foot.down : ankle;
      if (phase < stance) return [front + shift - travel(advance, start, start + phase, n), y];
      const t = (phase - stance + 1) / (n - stance + 1);
      const arc = Math.sin(t * Math.PI);
      const stretch = direction * len * (running ? 0.32 : 0.12) * Math.sin(t * tau);
      const height = lift * arc * (running ? 1 + 0.38 * Math.cos(t * Math.PI) : 1);
      return [Math.round(back + (front - back) * t - stretch) + shift, y - Math.max(1, Math.round(height))];
    });
  }
  const fk: NonNullable<Keys["fk"]> = {};
  for (const [idx, k] of arms.entries()) {
    const flex = running ? 88 : moving ? 42 : 25;
    const neutral =
      ((p.rig![k].bend === "left" ? 1 : -1) * flex) / 2 -
      lean -
      direction * (running ? 24 : moving ? 8 : idx ? 15 : -8);
    const swing = opt.armSwing ?? (running ? 55 : moving ? 32 : jump ? 87 : 4);
    fk[k] = durations.map((_, i) => {
      const cycle = Math.cos((tau * (i - (running ? 0 : -0.5))) / n) * (idx ? -1 : 1);
      const angle = neutral + direction * (jump ? 32 * squat(i) - swing * flight(i) : swing * cycle);
      return [i, Math.round(angle), Math.round(flex + (moving ? 9 * Math.sin((tau * i) / n) : 0))];
    });
  }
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
    let shift = 0;
    for (const k of legs) {
      const l = pose.limbs.get(k);
      if (!l) throw Error("Hidden gait layer or parent: " + k);
      const def = p.rig![k],
        hip = l.root,
        [x, y] = paths[k][i];
      const dx = x - hip[0];
      const maxFlex = ((def.flex?.[0] ?? 0) * Math.PI) / 180;
      const r2 = def.upper ** 2 + def.lower ** 2 + 2 * def.upper * def.lower * Math.cos(maxFlex);
      if (dx * dx > r2) throw Error("Stride too long at frame " + i + ". Reduce advanceX or lean.");
      shift = Math.max(shift, y - hip[1] - Math.floor(Math.sqrt(r2 - dx * dx)));
    }
    body[i][1] += shift;
  }
  setBody();
  animate(p, key, { durations, keys, ground }, true);
}
