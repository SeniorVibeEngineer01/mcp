import { joints, solve, tipPixels, type JointPose, type Anchors } from "./limbs.js";
import { appearance, clip, included, type Limb, type Project } from "./model.js";
import { line, rgba, type Raster } from "./pixels.js";
import type { Renderer } from "./render.js";
import { rounded } from "./bones.js";
import { distance } from "./timing.js";
import { coverage, segmentAngles, samplesChecked, spikes } from "./checks.js";

export function skeleton(img: Raster, p: Project, key: string, i: number, anchors?: Anchors) {
  const a = clip(p, key),
    state = joints(p, key, i, anchors);
  const bone = rgba("b69aff"),
    white = rgba("ffffff"),
    red = rgba("ff3030");
  if (a.ground) line(img, rgba("91af97"), 0, a.ground.y, img.w - 1, a.ground.y);
  for (const [k, b] of state.bones) {
    const parent = p.bones![k].parent;
    if (parent) line(img, bone, ...rounded(state.bones.get(parent)!.origin), ...rounded(b.origin));
  }
  for (const [k, pose] of state.limbs)
    if (pose) {
      const def = p.rig![k],
        anchor = def.socket ? state.bones.get(def.socket) : state.layers.get(def.parent);
      if (anchor) line(img, bone, ...rounded(anchor.origin), ...pose.root);
      const c = rgba(def.kind === "leg" ? "69cbff" : "ffba49");
      line(img, c, ...pose.root, ...pose.joint);
      line(img, c, ...pose.joint, ...pose.end);
      img.set(...pose.root, white);
      img.set(...pose.joint, rgba("ff73d8"));
      img.set(...pose.end, pose.miss || pose.limited ? red : rgba(pose.locked ? "ffff46" : "43ffb0"));
    }
  for (const b of state.bones.values()) img.set(...rounded(b.origin), b.limited ? red : white);
  return img;
}
function touches(img: Raster, [x, y]: number[]) {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (img.get(x + dx, y + dy)) return true;
  return false;
}

// Test the actual painted chain, including erasures from per-frame layer edits.
function connected(img: Raster, { root, joint, end }: JointPose) {
  if (!img.get(...root) || !img.get(...joint) || !img.get(...end)) return false;
  const idx = ([x, y]: number[]) => y * img.w + x;
  const queue = [idx(root)],
    seen = new Set(queue);
  const middle = idx(joint),
    tip = idx(end);
  for (let i = 0; i < queue.length; i++) {
    if (seen.has(middle) && seen.has(tip)) return true;
    const x = queue[i] % img.w,
      y = Math.floor(queue[i] / img.w);
    for (let b = y - 1; b <= y + 1; b++)
      for (let a = x - 1; a <= x + 1; a++) {
        const n = b * img.w + a;
        if (!seen.has(n) && img.get(a, b)) {
          seen.add(n);
          queue.push(n);
        }
      }
  }
  return false;
}

function lastPixel(layer: Raster) {
  let j = layer.data.length - 1;
  while (j >= 0 && !layer.data[j]) j--;
  return j;
}
export function footContact(
  layer: Raster,
  pose: JointPose,
  groundY: number,
  reachSide: number,
  reachDown: number,
) {
  const [x, y] = pose.end;
  const sole = Math.floor(lastPixel(layer) / layer.w);
  let contact = false;
  if (sole === groundY && sole >= y && sole <= y + reachDown)
    for (let dx = -reachSide; dx <= reachSide; dx++) if (layer.get(x + dx, sole)) contact = true;
  return { sole, contact };
}

// Check each segment in its own moving coordinate system. A torso translation
// alone must not count as a limb reversing direction.
function turn(prev: JointPose, now: JointPose) {
  let max = 0;
  for (const [a, b] of [
    ["root", "joint"],
    ["joint", "end"],
  ] as const) {
    const dx = prev[b][0] - prev[a][0],
      dy = prev[b][1] - prev[a][1];
    const x = now[b][0] - now[a][0],
      y = now[b][1] - now[a][1];
    max = Math.max(max, Math.atan2(Math.abs(dx * y - dy * x), dx * x + dy * y));
  }
  return max;
}

// Bounded local search for an advisory replacement. Score both adjacent
// transitions so that a fix does not just move a sudden turn to the next frame.
function nearby(
  p: Project,
  def: Limb,
  pose: JointPose,
  neighbors: JointPose[],
  bottom: number,
  side: number,
  down: number,
) {
  const [x, y] = pose.end;
  const reach = def.upper + def.lower,
    radius = Math.min(8, Math.ceil(reach / 2));
  const pad = Math.floor(def.width / 2);
  let score = Infinity,
    best: JointPose | undefined;
  for (let dx = -radius; dx <= radius; dx++)
    for (let dy = -radius; dy <= radius; dy++) {
      const tx = x + dx,
        ty = y + dy;
      if (tx < side || tx + side >= p.width || ty < pad || ty + down >= bottom) continue;
      if (Math.hypot(tx - pose.root[0], ty - pose.root[1]) < reach * 0.25) continue;
      const candidate = solve(pose.root, [tx, ty, pose.angle], def, pose.parentAngle);
      if (candidate.miss || candidate.limited) continue;
      const [jx, jy] = candidate.joint;
      if (jx < pad || jx + pad >= p.width || jy < pad || jy + pad >= bottom) continue;
      const rotation = Math.max(0, ...neighbors.map((q) => turn(q, candidate)));
      if (rotation > Math.PI / 2) continue;
      const cost = dx * dx + dy * dy + 9 * rotation * rotation;
      if (cost < score) {
        score = cost;
        best = candidate;
      }
    }
  return best;
}

export function motion(renderer: Renderer, p: Project, key: string) {
  const a = clip(p, key);
  if (!a.targets && !a.keys) return undefined;
  const states = a.durations.map((_, i) => joints(p, key, i));
  const poses = states.map((s) => s.limbs);
  const boneLimits: Record<string, number[]> = {};
  states.forEach((s, i) => {
    for (const [k, b] of s.bones) if (b.limited) (boneLimits[k] ??= []).push(i);
  });
  const owners = a.durations.map((_, i) => renderer.layerIds(p, key, i));
  const supported = new Set<number>();
  const suggestions: { limb: string; frame: number; target: number[] }[] = [];
  const n = poses.length;
  const checks: Record<string, Record<string, ReturnType<typeof coverage>>> = {};
  const jitterSegments: Record<string, { upper: number[]; lower: number[] }> = {};
  const result = [...poses[0].keys()].map((k) => {
    const targets = a.targets?.[k];
    const def = p.rig![k];
    const prop = p.layers.find((l) => l.name === def.held);
    const id = p.layers.findIndex((l) => l.name === k) + 1;
    const tipShape = (i: number) => {
      const style = appearance(def, a, k, i),
        tip = tipPixels(style.tip ?? "X", style.tipPivot),
        pad = style.lowerArt?.grid ? 0 : Math.floor((style.lowerArt?.width ?? def.width) / 2);
      return {
        tip,
        reachDown: Math.max(pad, ...tip.map((c) => c.y)),
        reachSide: Math.max(pad, ...tip.map((c) => Math.abs(c.x))),
      };
    };
    const unreachable: number[] = [],
      limited: number[] = [],
      lockMiss: number[] = [],
      abrupt: number[] = [],
      folded: number[] = [],
      occluded: number[] = [],
      detached: number[] = [],
      grip: number[] = [],
      contacts: number[] = [],
      below: number[] = [],
      slip: number[] = [],
      hidden: number[] = [];
    let tipFrames = 0,
      compared = 0,
      grips = 0,
      locks = 0,
      ik = 0;
    for (const [i, map] of poses.entries()) {
      const pose = map.get(k);
      if (!pose) {
        hidden.push(i);
        continue;
      }
      const { tip, reachDown, reachSide } = tipShape(i);
      const layer = renderer.frame(p, key, i, k);
      const [x, y] = pose.end;
      if (pose.limited) limited.push(i);
      let drawn = 0,
        visible = 0;
      for (const c of tip) {
        const tx = x + c.x,
          ty = y + c.y;
        if (!layer.get(tx, ty)) continue;
        drawn++;
        if (owners[i][ty * p.width + tx] === id) visible++;
      }
      if (drawn) tipFrames++;
      if (prop && included(prop, key, a, i)) grips++;
      if (pose.locked) locks++;
      if (!pose.fk) ik++;
      if (drawn && visible * 4 < drawn) occluded.push(i);
      const prev = poses[(i + poses.length - 1) % poses.length].get(k);
      if (prev && n > 1) compared++;
      if (prev && turn(prev, pose) > Math.PI / 2) abrupt.push(i);
      // When the endpoint almost reaches the root, a single pixel may flip the entire pose.
      if (Math.hypot(pose.end[0] - pose.root[0], pose.end[1] - pose.root[1]) < (def.upper + def.lower) * 0.2)
        folded.push(i);
      if (pose.miss > 1e-6) unreachable.push(i);
      if (!connected(layer, pose) || !touches(renderer.frame(p, key, i, def.parent), pose.root))
        detached.push(i);
      if (
        prop &&
        included(prop, key, a, i) &&
        (prop.visible === false || !touches(renderer.frame(p, key, i, prop.name), pose.end))
      )
        grip.push(i);
      if (a.ground && def.kind === "leg") {
        // A low knee or a detached extra pixel cannot substitute for a planted foot.
        const { contact, sole } = footContact(layer, pose, a.ground.y, reachSide, reachDown);
        if (contact) {
          contacts.push(i);
          supported.add(i);
        }
        if (sole > a.ground.y) below.push(i);
        if (pose.locked && (!contact || pose.locked[0] !== x || pose.locked[1] !== y)) lockMiss.push(i);
      }
    }
    const path = poses.map((map) => map.get(k));
    const leg = def.kind === "leg",
      visible = n - hidden.length;
    const pairs = n > 1 ? contacts.filter((i) => contacts.includes((i + n - 1) % n)) : [];
    for (const i of pairs) {
      const prev = (i + n - 1) % n,
        step = distance(a.ground, prev, prev + 1, n);
      if (step !== undefined && path[i]!.end[0] + step !== path[prev]!.end[0]) slip.push(i);
    }
    const angles = segmentAngles(path),
      segments = { upper: spikes(angles.upper, a.durations), lower: spikes(angles.lower, a.durations) };
    const jitter = [...new Set([...segments.upper, ...segments.lower])].sort((a, b) => a - b);
    if (jitter.length) jitterSegments[k] = segments;
    const missing = leg && !a.ground ? "missing ground" : undefined;
    const noSpeed =
      leg && pairs.length && distance(a.ground, 0, 1, n) === undefined
        ? "missing advanceX or stepsX"
        : undefined;
    const groundCheck = (issues: number) =>
      coverage(leg ? n : 0, leg && a.ground ? visible : 0, issues, missing);
    const triplets = samplesChecked(
      angles.upper.map((v, i) => (angles.lower[i] === undefined ? undefined : v)),
    );
    const gripTotal = prop ? a.durations.filter((_, i) => included(prop, key, a, i)).length : 0;
    const lockTotal = (a.keys?.locks?.[k] ?? []).reduce((s, l) => s + ((l.end - l.start + n) % n) + 1, 0);
    checks[k] = {
      hidden: coverage(n, n, hidden.length),
      detached: coverage(n, visible, detached.length),
      unreachable: coverage(a.keys?.fk?.[k] ? lockTotal : n, ik, unreachable.length),
      limited: coverage(n, visible, limited.length),
      grip: coverage(gripTotal, grips, grip.length),
      folded: coverage(n, visible, folded.length),
      occluded: coverage(n, tipFrames, occluded.length),
      abrupt: coverage(n > 1 ? n : 0, compared, abrupt.length),
      jitter: coverage(n >= 4 ? n : 0, n >= 4 ? triplets : 0, jitter.length),
      upperJitter: coverage(n >= 4 ? n : 0, samplesChecked(angles.upper), segments.upper.length),
      lowerJitter: coverage(n >= 4 ? n : 0, samplesChecked(angles.lower), segments.lower.length),
      contacts: groundCheck(0),
      below: groundCheck(below.length),
      lockMiss: coverage(lockTotal, locks, lockMiss.length),
      slip: coverage(pairs.length, missing || noSpeed ? 0 : pairs.length, slip.length, missing ?? noSpeed),
    };
    const floor = def.kind === "leg" && a.ground ? a.ground.y : p.height;
    for (const i of new Set([...unreachable, ...folded, ...abrupt, ...jitter])) {
      if (suggestions.length >= 8) break;
      const current = path[i];
      const { reachSide, reachDown } = tipShape(i);
      if (!current || current.fk || current.locked) continue;
      const target = targets?.[i % targets.length] ?? [...current.end, Math.round(current.angle)];
      if (!current || contacts.includes(i) || (floor < p.height && target[1] + reachDown >= floor)) continue;
      const prev = path[(i + path.length - 1) % path.length],
        next = path[(i + 1) % path.length];
      if (jitter.includes(i) && !current.miss && prev && next) {
        // Interpolate in the moving root's local translation frame, using the
        // time of each neighbor. Never change a planted foot or a held pose.
        const left = a.durations[(i + n - 1) % n],
          t = left / (left + a.durations[i]);
        const xy = [0, 1].map((d) =>
          Math.round(
            current.root[d] + (1 - t) * (prev.end[d] - prev.root[d]) + t * (next.end[d] - next.root[d]),
          ),
        );
        const candidate = solve(current.root, xy, def, current.parentAngle);
        const safe =
          candidate.end[1] + reachDown < floor &&
          candidate.end[1] >= reachDown &&
          candidate.end[0] >= reachSide &&
          candidate.end[0] + reachSide < p.width;
        if (
          safe &&
          !candidate.miss &&
          !candidate.limited &&
          turn(prev, candidate) < turn(prev, current) &&
          turn(candidate, next) < turn(current, next)
        ) {
          suggestions.push({ limb: k, frame: i, target: [...xy, ...target.slice(2)] });
          continue;
        }
      }
      if (!current.miss && !folded.includes(i) && prev && turn(prev, current) <= Math.PI / 2) continue;
      const neighbors = [prev, next].filter((v): v is JointPose => !!v && v !== current);
      const best = nearby(p, def, current, neighbors, floor, reachSide, reachDown);
      if (!best) continue;
      path[i] = best;
      suggestions.push({ limb: k, frame: i, target: [...best.end, ...target.slice(2)] });
    }
    return [
      k,
      {
        unreachable,
        jitter,
        detached,
        grip,
        contacts,
        below,
        slip,
        hidden,
        abrupt,
        folded,
        occluded,
        limited,
        lockMiss,
      },
    ] as const;
  });
  return {
    limbs: Object.fromEntries(result),
    checks,
    inactive: Object.keys(p.rig ?? {}).filter((k) => !checks[k]),
    jitterSegments: Object.keys(jitterSegments).length ? jitterSegments : undefined,
    bones: a.keys
      ? Object.fromEntries(
          [...states[0].bones.keys()].map((k) => {
            const jitter = spikes(
              states.map((s) => s.bones.get(k)?.local[2] ?? 0),
              a.durations,
            );
            return [
              k,
              {
                limit: coverage(n, n, boneLimits[k]?.length ?? 0),
                jitter,
                rotation: coverage(n >= 4 ? n : 0, n >= 4 ? n : 0, jitter.length),
              },
            ];
          }),
        )
      : undefined,
    boneLimits: a.keys ? boneLimits : undefined,
    suggestions: suggestions.length ? suggestions : undefined,
    airborne:
      a.ground && [...poses[0].keys()].some((k) => p.rig![k].kind === "leg")
        ? poses.flatMap((_, i) => (supported.has(i) ? [] : [i]))
        : undefined,
  };
}
