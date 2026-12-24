import {
  armDefinition,
  joints,
  jointSequence,
  solve,
  tipPixels,
  type JointPose,
  type Anchors,
} from "./limbs.js";
import { clip, included, type Limb, type Project } from "./model.js";
import { line, rgba, type Raster } from "./pixels.js";
import type { Renderer } from "./render.js";
import { rounded } from "./bones.js";
import { travel } from "./timing.js";
import { footPixels, tipRadius } from "./feet.js";
import { articulationAt, handPixels } from "./hands.js";
import { armReview } from "./arm-review.js";
import { planarRange } from "./depth.js";
import { spatialReview } from "./spatial-review.js";
import { contacts } from "./collision.js";
import { worldProject } from "./camera.js";

export function skeleton(img: Raster, p: Project, key: string, i: number, anchors?: Anchors) {
  const a = clip(p, key),
    state = joints(p, key, i, anchors);
  const bone = rgba("b69aff"),
    white = rgba("ffffff"),
    red = rgba("ff3030");
  const hits = contacts(p, state);
  for (const v of state.volumes) {
    const color = hits.some((hit) => !hit.otherPart && hit.other === v.name) ? red : rgba("37dfda");
    const [x, y] = v.a,
      dx = v.b[0] - x,
      dy = v.b[1] - y;
    const den = dx * dx + dy * dy,
      r = v.radius;
    // The projected outline is the set of pixels at radius r from
    // the projected centerline, including both round end caps.
    for (
      let py = Math.max(0, Math.floor(Math.min(y, v.b[1]) - r));
      py <= Math.min(img.h - 1, Math.ceil(Math.max(y, v.b[1]) + r));
      py++
    )
      for (
        let px = Math.max(0, Math.floor(Math.min(x, v.b[0]) - r));
        px <= Math.min(img.w - 1, Math.ceil(Math.max(x, v.b[0]) + r));
        px++
      ) {
        const t = den ? Math.max(0, Math.min(1, ((px - x) * dx + (py - y) * dy) / den)) : 0;
        if (Math.abs(Math.hypot(px - x - dx * t, py - y - dy * t) - r) <= 0.55) img.set(px, py, color);
      }
  }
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
      const c = hits.some((hit) => hit.limb === k || (hit.otherPart && hit.other === k))
        ? red
        : rgba(def.kind === "leg" ? "69cbff" : "ffba49");
      line(img, c, ...pose.root, ...pose.joint);
      line(img, c, ...pose.joint, ...pose.end);
      if (pose.foot) {
        const x = pose.end[0] + pose.foot.pivotX,
          y = pose.end[1] + pose.foot.down;
        line(img, c, ...pose.end, x, y);
        img.set(x, y, rgba(pose.locked ? "ffff46" : "43ffb0"));
      }
      img.set(...pose.root, white);
      img.set(...pose.joint, rgba("ff73d8"));
      img.set(...pose.end, pose.miss > 1e-6 || pose.limited ? red : rgba(pose.locked ? "ffff46" : "43ffb0"));
    }
  for (const b of state.bones.values()) img.set(...rounded(b.origin), b.limited ? red : white);
  return img;
}
function touches(img: Raster, [x, y]: number[]) {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (img.get(x + dx, y + dy)) return true;
  return false;
}

// Test the actual painted chain, including erasures from per-frame layer edits.
function connected(img: Raster, { root, joint, end }: JointPose, hand?: Set<number>) {
  if (!img.get(...root) || !img.get(...joint) || !img.get(...end)) return false;
  const idx = ([x, y]: number[]) => y * img.w + x;
  const queue = [idx(root)],
    seen = new Set(queue);
  const middle = idx(joint),
    tip = idx(end);
  let attached = !hand;
  for (let i = 0; i < queue.length; i++) {
    if (hand?.has(queue[i])) attached = true;
    if (attached && seen.has(middle) && seen.has(tip)) return true;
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
  if (pose.foot)
    return {
      sole,
      contact:
        sole === groundY && y + pose.foot.down === groundY && !!layer.get(x + pose.foot.pivotX, groundY),
    };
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
    const j = a === "root" ? 0 : 1;
    const dz = prev.depth ? prev.depth.z[j + 1] - prev.depth.z[j] : 0;
    const z = now.depth ? now.depth.z[j + 1] - now.depth.z[j] : 0;
    const cross =
      dz || z ? Math.hypot(dy * z - dz * y, dz * x - dx * z, dx * y - dy * x) : Math.abs(dx * y - dy * x);
    max = Math.max(max, Math.atan2(cross, dx * x + dy * y + dz * z));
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
  if (pose.depth?.adjusted || pose.depth?.conflict) return;
  const chain = pose.depth
    ? { ...def, ...pose.projection, spatial: pose.depth, flex: planarRange(def, pose.depth.tilt) }
    : pose.projection
      ? { ...def, ...pose.projection }
      : def;
  const reach = chain.upper + chain.lower,
    radius = Math.min(8, Math.ceil(reach / 2));
  const pad = Math.floor((def.taper?.[1] ?? def.width) / 2);
  let score = Infinity,
    best: JointPose | undefined;
  for (let dx = -radius; dx <= radius; dx++)
    for (let dy = -radius; dy <= radius; dy++) {
      const tx = x + dx,
        ty = y + dy;
      if (tx < side || tx + side >= p.width || ty < pad || ty + down >= bottom) continue;
      if (Math.hypot(tx - pose.root[0], ty - pose.root[1]) < reach * 0.25) continue;
      const candidate = solve(pose.root, [tx, ty, pose.angle], chain, pose.parentAngle);
      if (candidate.miss > 1e-6 || candidate.limited) continue;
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

function depthRanges(path: (JointPose | null | undefined)[]) {
  const samples = path.flatMap((pose) => (pose?.depth ? [pose.depth] : []));
  if (!samples.length) return;
  const range = (values: number[]) =>
    [Math.min(...values), Math.max(...values)].map((v) => Math.round(v * 100) / 100);
  return {
    root: range(samples.map((d) => d.z[0])),
    joint: range(samples.map((d) => d.z[1])),
    end: range(samples.map((d) => d.z[2])),
    flex: range(samples.map((d) => d.flex)),
  };
}

export function motion(renderer: Renderer, p: Project, key: string, armsOnly = false) {
  p = worldProject(p, key);
  const a = clip(p, key);
  if (!a.targets && !a.keys) return undefined;
  // Palette lighting preserves opacity, so it cannot change ownership,
  // attachment or contact. Avoid relighting every solo limb and parent.
  if (p.materials && a.lights) p = { ...p, materials: undefined };
  const states = jointSequence(p, key);
  const poses = states.map((s) => s.limbs);
  const spatial = spatialReview(p, states, a.durations);
  const boneLimits: Record<string, number[]> = {};
  states.forEach((s, i) => {
    for (const [k, b] of s.bones) if (b.limited) (boneLimits[k] ??= []).push(i);
  });
  const { owners, report: arms } = armReview(renderer, p, key, poses);
  const handCoveredBy: Record<string, Record<string, number[]>> = {};
  const supported = new Set<number>();
  const suggestions: { limb: string; frame: number; target: number[] }[] = [];
  const names = [...poses[0].keys()].filter((k) => !armsOnly || p.rig![k].kind === "arm");
  const result = names.map((k) => {
    const targets = a.targets?.[k];
    const def = p.rig![k];
    const prop = p.layers.find((l) => l.name === def.held);
    const id = p.layers.findIndex((l) => l.name === k) + 1;
    const flat = tipPixels(def.tip ?? "X");
    const reachDown = Math.max(tipRadius(def), ...flat.map((c) => c.y));
    const reachSide = Math.max(tipRadius(def), ...flat.map((c) => Math.abs(c.x)));
    const projectionAdjusted: number[] = [];
    const visibility: (number | undefined)[] = new Array(poses.length);
    const depthClamped: number[] = [],
      depthConflict: number[] = [];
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
    for (const [i, map] of poses.entries()) {
      const pose = map.get(k);
      if (!pose) {
        hidden.push(i);
        continue;
      }
      const layer = renderer.frame(p, key, i, k);
      const [x, y] = pose.end;
      if (pose.limited) limited.push(i);
      if (pose.projection?.adjusted) projectionAdjusted.push(i);
      if (pose.depth?.clamped) depthClamped.push(i);
      if (pose.depth?.conflict) depthConflict.push(i);
      let drawn = 0,
        visible = 0;
      const tip = pose.hand ? handPixels(def, pose.hand) : pose.foot ? footPixels(def, pose.foot) : flat;
      const hand = pose.hand ? new Set<number>() : undefined;
      const covering = new Set<number>();
      for (const c of tip) {
        const tx = x + c.x,
          ty = y + c.y;
        if (!layer.get(tx, ty)) continue;
        drawn++;
        hand?.add(ty * p.width + tx);
        const owner = owners[i][ty * p.width + tx];
        if (owner === id) visible++;
        else covering.add(owner);
      }
      if (tip.length >= 4 && drawn) visibility[i] = visible / (hand ? tip.length : drawn);
      if (visible * 4 < (hand ? tip.length : drawn)) {
        occluded.push(i);
        if (def.kind === "arm") {
          const by = (handCoveredBy[k] ??= {});
          if (hand && drawn < tip.length) covering.add(0);
          for (const owner of covering) {
            const name =
              p.layers[owner - 1]?.name ??
              (owner === 81
                ? "@effect"
                : owner === 82
                  ? "@overlay"
                  : owner
                    ? "@actor" + (owner - 65)
                    : "@missing");
            (by[name] ??= []).push(i);
          }
        }
      }
      const prev = poses[(i + poses.length - 1) % poses.length].get(k);
      if (prev && turn(prev, pose) > Math.PI / 2) abrupt.push(i);
      // When the endpoint almost reaches the root, a single pixel may flip the entire pose.
      const chain = pose.projection ?? def;
      const z = pose.depth?.z;
      const reach = z
        ? Math.hypot(chain.upper, z[1] - z[0]) + Math.hypot(chain.lower, z[2] - z[1])
        : chain.upper + chain.lower;
      if (
        Math.hypot(pose.end[0] - pose.root[0], pose.end[1] - pose.root[1], z ? z[2] - z[0] : 0) <
        reach * 0.2
      )
        folded.push(i);
      if (pose.miss > 1e-6) unreachable.push(i);
      if (!connected(layer, pose, hand) || !touches(renderer.frame(p, key, i, def.parent), pose.root))
        detached.push(i);
      if (prop && included(prop, key, a, i)) {
        const item = prop.visible === false ? undefined : renderer.frame(p, key, i, prop.name);
        if (
          !item ||
          !touches(item, pose.end) ||
          (hand && !Array.from(hand).some((px) => touches(item, [px % p.width, Math.floor(px / p.width)])))
        )
          grip.push(i);
      }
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
    const advance = a.ground?.advanceX;
    const footprint = (pose: JointPose) => pose.end[0] - (pose.foot?.shift ?? 0);
    if (advance !== undefined)
      for (const i of contacts) {
        const prev = (i + poses.length - 1) % poses.length;
        const step = travel(advance, prev, prev + 1, poses.length);
        if (contacts.includes(prev) && footprint(poses[i].get(k)!) + step !== footprint(poses[prev].get(k)!))
          slip.push(i);
      }
    const path = poses.map((map) => map.get(k));
    const depth = depthRanges(path);
    const floor = def.kind === "leg" && a.ground ? a.ground.y : p.height;
    for (const i of new Set([...unreachable, ...folded, ...abrupt])) {
      if (armsOnly || suggestions.length >= 8 || a.keys?.ik3?.[k]) break;
      const current = path[i];
      if (!current || current.fk || current.locked) continue;
      const target = targets?.[i % targets.length] ?? [
        ...(current.requested ?? current.end),
        Math.round(current.angle),
      ];
      const palm = current.hand ? handPixels(def, current.hand) : [];
      const down =
        current.foot?.down ?? (palm.length ? Math.max(tipRadius(def), ...palm.map((c) => c.y)) : reachDown);
      const side =
        current.foot?.side ??
        (palm.length ? Math.max(tipRadius(def), ...palm.map((c) => Math.abs(c.x))) : reachSide);
      if (contacts.includes(i) || (floor < p.height && target[1] + down >= floor)) continue;
      const prev = path[(i + path.length - 1) % path.length],
        next = path[(i + 1) % path.length];
      if (!current.miss && !folded.includes(i) && prev && turn(prev, current) <= Math.PI / 2) continue;
      const neighbors = [prev, next].filter((v): v is JointPose => !!v && v !== current);
      const chain = armDefinition(def, articulationAt(a, k, i).bend ?? def.bend);
      const best = nearby(p, chain, current, neighbors, floor, side, down);
      if (!best) continue;
      path[i] = best;
      suggestions.push({
        limb: k,
        frame: i,
        target: [...(best.requested ?? best.end), ...target.slice(2)],
      });
    }
    const pops = visibility.flatMap((v, i) => {
      const before = visibility.at(i - 1);
      return v !== undefined && before !== undefined && Math.abs(v - before) >= 0.7 ? [i] : [];
    });
    return [
      k,
      {
        ...spatial.forLimb(k),
        ...(pops.length ? { visibilityPops: pops } : {}),
        unreachable,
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
        ...(projectionAdjusted.length ? { projectionAdjusted } : {}),
        ...(depthClamped.length ? { depthClamped } : {}),
        ...(depthConflict.length ? { depthConflict } : {}),
        ...(depth ? { depth } : {}),
      },
    ] as const;
  });
  const optimize = result.flatMap(([k, row]) =>
    (a.keys?.ik3?.[k] || a.keys?.ik?.[k] || a.targets?.[k] || a.keys?.fk?.[k]) &&
    (row.jumps?.length ||
      row.collisions?.length ||
      row.abrupt.length ||
      row.unreachable.length ||
      row.visibilityPops?.length ||
      row.limited.length)
      ? [k]
      : [],
  );
  return {
    limbs: Object.fromEntries(result),
    ...(optimize.length && key !== "base" && a.durations.length > 2
      ? {
          optimization: {
            tool: "optimize_motion",
            limbs: optimize,
            guidance:
              "Preview alternatives for this clip in one call. Keep intended impacts and occlusions. Apply a candidate only after visual review.",
          },
        }
      : {}),
    ...(spatial.detail ? { spatial: spatial.detail } : {}),
    arms: arms && { ...arms, handCoveredBy },
    boneLimits: a.keys ? boneLimits : undefined,
    suggestions: suggestions.length ? suggestions : undefined,
    airborne:
      a.ground && names.some((k) => p.rig![k].kind === "leg")
        ? poses.flatMap((_, i) => (supported.has(i) ? [] : [i]))
        : undefined,
  };
}
