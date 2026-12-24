import {
  animate,
  clip,
  type Animation,
  type Project,
  type Keys,
  type SavedPose,
  type Limb,
} from "./model.js";
import { activeCurves, boneTurn, depthSample, rad, sample, transform, type Transform } from "./bones.js";
import { limbDepth } from "./depth.js";
import { joints, track, type JointPose } from "./limbs.js";
import { rolledFoot } from "./feet.js";
import { motion } from "./motion.js";
import { Renderer } from "./render.js";
import { compareClips } from "./compare.js";
import { articulationAt, fullControl } from "./hands.js";

const endpoint = (l: JointPose) => [...(l.requested ?? l.end), Math.round(l.angle)];
export const spatialEndpoint = (l: JointPose) => [
  ...(l.space
    ? l.space.avoided || l.locked
      ? l.space.points[2]
      : l.space.target
    : [...l.end, l.depth?.z[2] ?? 0]),
  l.angle,
];

export function capture(p: Project, key: string, frame: number, name: string, replace = false) {
  if (p.poses?.[name] && !replace) throw Error("Pose already exists. Set replace to update it.");
  const a = clip(p, key);
  if (frame < 0 || frame >= a.durations.length) throw Error("Pose outside clip");
  if (key !== "base" && !a.keys && Object.keys(a.tracks).length)
    throw Error("Capture a keyed skeleton clip or base pose");
  const state = joints(p, key, frame),
    pose: SavedPose = { bones: {}, ik: {}, fk: {} };
  for (const k of Object.keys(p.bones ?? {})) {
    pose.bones[k] = state.bones.get(k)?.local.map(Math.round) ?? [0, 0, 0];
    const z = depthSample(a, frame, a.keys?.boneZ?.[k]);
    if (z) (pose.boneZ ??= {})[k] = z[0];
    const turn = boneTurn(a, frame, k);
    if (turn) (pose.turn ??= {})[k] = turn;
  }
  for (const [k, l] of state.limbs)
    if (l) {
      // Capture local inputs, before contact correction or inherited offsets.
      const z = limbDepth(a, k, frame, p.rig![k]);
      if (z && !l.space) (pose.depth ??= {})[k] = [...z];
      if (l.depth && !l.space) (pose.endZ ??= {})[k] = l.depth.z[2];
      if (a.articulation?.[k] || l.hand)
        (pose.articulation ??= {})[k] = fullControl(p.rig![k], articulationAt(a, k, frame));
      if (l.foot) (pose.roll ??= {})[k] = l.foot.angle;
      const fk = a.keys?.fk?.[k];
      if (l.space) (pose.ik3 ??= {})[k] = spatialEndpoint(l);
      else if (fk && l.fk) {
        pose.fk[k] = sample(
          a.durations,
          frame,
          fk,
          a.keys?.interpolation,
          true,
          activeCurves(a)?.fk?.[k],
        ).map(Math.round);
        (pose.ends ??= {})[k] = endpoint(l);
      } else pose.ik[k] = endpoint(l);
    }
  if (!Object.keys(pose.bones).length && !state.limbs.size) throw Error("No skeleton pose to capture");
  (p.poses ??= {})[name] = pose;
}

// Insert a complete held state at each touched limb, retaining existing
// keys elsewhere and giving explicit animate tracks precedence.
export function insertArticulation(
  p: Project,
  animation: string,
  stamps: { frame: number; pose: string }[],
  patch?: Animation["articulation"],
  replace = false,
) {
  const prev = replace ? undefined : p.animations[animation]?.articulation;
  const out: NonNullable<Animation["articulation"]> = { ...patch };
  const poses = stamps.map(({ frame, pose }) => {
    const saved = p.poses?.[pose];
    if (!saved) throw Error("Unknown saved pose " + pose);
    return { frame, saved };
  });
  const limbs = new Set([
    ...Object.keys(prev ?? {}),
    ...poses.flatMap(({ saved }) => Object.keys(saved.articulation ?? {})),
  ]);
  for (const key of limbs) {
    if (out[key]) continue;
    const def = p.rig?.[key];
    if (!def) throw Error("Missing articulated limb " + key);
    const marks = new Map(prev?.[key]?.map((mark) => [mark.frame, mark]));
    for (const { frame, saved } of poses)
      if (saved.ik[key] || saved.fk[key] || saved.ik3?.[key])
        marks.set(frame, { frame, ...fullControl(def, saved.articulation?.[key]) });
    out[key] = [...marks.values()].sort((a, b) => a.frame - b.frame);
  }
  return Object.keys(out).length ? out : undefined;
}

// A roll track is dense. Resample only the marked poses when leaving a stepped plan.
function rollPath(durations: number[], angles: Map<number, number>, mode: Keys["interpolation"]) {
  const path = [...angles].sort(([a], [b]) => a - b).map(([i, v]) => [i, v, 0]);
  return durations.map((_, i) => sample(durations, i, path, mode)[0]);
}
export function tweenRoll(a: Animation, mode: Keys["interpolation"]) {
  if (!a.posePlan || !a.keys?.roll) return;
  const marks = [...a.posePlan.main, ...a.posePlan.breakdowns];
  return Object.fromEntries(
    Object.entries(a.keys.roll).map(([k, path]) => [
      k,
      rollPath(a.durations, new Map(marks.map(({ frame }) => [frame, path[frame]])), mode),
    ]),
  );
}

// Insert saved poses by value. Future library edits must never change existing clips.
export function insertPoses(
  p: Project,
  animation: string,
  stamps: { frame: number; pose: string }[],
  patch?: Keys,
  replace = false,
  durations?: number[],
) {
  const prev = replace ? undefined : p.animations[animation]?.keys;
  const curves: Keys = {};
  const used = new Set<number>();
  const useIK = new Set(Object.keys(prev?.ik ?? {}));
  const spatial = new Set(Object.keys(prev?.ik3 ?? {}));
  const poses = stamps.map(({ frame, pose }) => {
    const snapshot = p.poses?.[pose];
    if (!snapshot) throw Error("Unknown saved pose " + pose);
    if (used.has(frame)) throw Error("Two saved poses at frame " + frame);
    used.add(frame);
    for (const k of Object.keys(snapshot.ik)) useIK.add(k);
    for (const k of Object.keys(snapshot.ik3 ?? {})) spatial.add(k);
    return { frame, snapshot };
  });
  // Angles and absolute targets cannot share a curve. Use the actual wrist or
  // ankle at each FK key when a clip combines both kinds of pose.
  for (const { frame, snapshot } of poses) {
    for (const group of ["bones", "ik", "fk"] as const)
      for (const [k, values] of Object.entries(snapshot[group])) {
        if (
          group === "bones"
            ? patch?.bones?.[k]
            : patch?.ik?.[k] || patch?.fk?.[k] || patch?.ik3?.[k] || spatial.has(k)
        )
          continue;
        const convert = group === "fk" && useIK.has(k);
        const target = convert ? "ik" : group;
        const value = convert ? snapshot.ends?.[k] : values;
        if (!value) throw Error("Re-save the FK pose to combine it with IK: " + k);
        const paths = (curves[target] ??= {});
        if (!paths[k] && target === "ik" && prev?.fk?.[k])
          paths[k] = prev.fk[k].map(([i]) => {
            const joint = joints(p, animation, i).limbs.get(k);
            if (!joint) throw Error("Cannot convert hidden limb " + k);
            return [i, ...endpoint(joint)];
          });
        const path = (paths[k] ??= structuredClone(prev?.[target]?.[k] ?? []));
        const i = path.findIndex((v) => v[0] === frame);
        if (i >= 0) path.splice(i, 1);
        path.push([frame, ...value]);
        path.sort((a, b) => a[0] - b[0]);
      }
  }
  const source = replace ? undefined : p.animations[animation];
  const times = durations ?? source?.durations;
  const feet = new Set([
    ...Object.keys(prev?.roll ?? {}),
    ...poses.flatMap(({ snapshot }) => Object.keys(snapshot.roll ?? {})),
  ]);
  const result = { ...curves, ...patch };
  for (const k of spatial) {
    if (patch?.ik3?.[k] || patch?.ik?.[k] || patch?.fk?.[k]) continue;
    const path = new Map(prev?.ik3?.[k]?.map((row) => [row[0], row]));
    for (const [i] of prev?.ik?.[k] ?? prev?.fk?.[k] ?? []) {
      const joint = joints(p, animation, i).limbs.get(k);
      if (!joint) throw Error("Cannot convert hidden limb " + k);
      path.set(i, [i, ...spatialEndpoint(joint)]);
    }
    for (const { frame, snapshot } of poses) {
      const xy = snapshot.ik[k] ?? snapshot.ends?.[k];
      const target =
        snapshot.ik3?.[k] ??
        (xy ? [xy[0], xy[1], snapshot.endZ?.[k] ?? snapshot.depth?.[k]?.[2] ?? 0, xy[2] ?? 0] : undefined);
      if (target) path.set(frame, [frame, ...target]);
    }
    if (path.size) result.ik3 = { ...result.ik3, [k]: [...path.values()].sort((a, b) => a[0] - b[0]) };
  }
  for (const field of ["depth", "boneZ", "turn"] as const) {
    const names = new Set([
      ...Object.keys(prev?.[field] ?? {}),
      ...poses.flatMap(({ snapshot }) => Object.keys(snapshot[field] ?? {})),
    ]);
    for (const k of names) {
      if (patch?.[field]?.[k]) continue;
      if (field === "depth" && (result.ik3?.[k] || patch?.ik3?.[k])) continue;
      const path = new Map(prev?.[field]?.[k]?.map((row) => [row[0], row]));
      for (const { frame, snapshot } of poses) {
        if (field === "turn") {
          if (snapshot.bones[k]) path.set(frame, [frame, ...(snapshot.turn?.[k] ?? [0, 0])]);
        } else if (field === "boneZ") {
          if (snapshot.bones[k]) path.set(frame, [frame, snapshot.boneZ?.[k] ?? 0]);
        } else if (snapshot.ik[k] || snapshot.fk[k]) {
          path.set(frame, [frame, ...(snapshot.depth?.[k] ?? p.rig?.[k]?.z ?? [0, 0, 0])]);
        }
      }
      result[field] = { ...result[field], [k]: [...path.values()].sort((a, b) => a[0] - b[0]) };
    }
  }
  for (const k of feet) {
    if (patch?.roll?.[k]) continue;
    if (!times) throw Error("Supply durations for saved rolling feet");
    const plan = source?.posePlan;
    const marks = plan
      ? [...plan.main, ...plan.breakdowns].map((v) => v.frame)
      : (prev?.roll?.[k]?.map((_, i) => i) ?? []);
    const angles = new Map(marks.map((i) => [i, prev?.roll?.[k]?.[i] ?? 0]));
    for (const { frame, snapshot } of poses) angles.set(frame, snapshot.roll?.[k] ?? 0);
    result.roll = {
      ...result.roll,
      [k]: rollPath(times, angles, patch?.interpolation ?? prev?.interpolation),
    };
  }
  for (const group of ["bones", "ik", "fk"] as const)
    if (curves[group] && patch?.[group]) result[group] = { ...curves[group], ...patch[group] };
  return result;
}

// Find the fewest linear keys that reproduce a cyclic pixel path, including a
// possible last-to-first segment. For long clips pin frame zero to bound cost.
export function compact(path: number[][], durations: number[]) {
  const n = path.length;
  if (!n || durations.length !== n) throw Error("One sample per frame required");
  const ms = [0];
  for (let i = 0; i < 2 * n; i++) ms.push(ms[i] + durations[i % n]);
  const memo = new Map<number, boolean>();
  function exact(i: number, j: number) {
    const id = (i % n) * (n + 1) + (j - i);
    if (memo.has(id)) return memo.get(id)!;
    const a = path[i % n],
      b = path[j % n];
    for (let k = i + 1; k < j; k++) {
      const t = (ms[k] - ms[i]) / (ms[j] - ms[i]),
        v = path[k % n];
      for (let d = 0; d < 3; d++) {
        const from = a[d] ?? 0,
          delta = (b[d] ?? 0) - from;
        const val = from + t * (d === 2 ? ((((delta + 180) % 360) + 360) % 360) - 180 : delta);
        if ((d === 2 ? val : Math.round(val)) !== (v[d] ?? 0)) {
          memo.set(id, false);
          return false;
        }
      }
    }
    memo.set(id, true);
    return true;
  }
  let best = path.map((_, i) => i);
  for (let start = 0; start < (n <= 32 ? n : 1); start++) {
    const cost = [0],
      prev: number[] = [];
    for (let end = 1; end <= n; end++) {
      cost[end] = Infinity;
      for (let from = 0; from < end; from++)
        if (cost[from] + 1 < cost[end] && exact(start + from, start + end)) {
          cost[end] = cost[from] + 1;
          prev[end] = from;
        }
    }
    if (cost[n] < best.length) {
      best = [];
      for (let i = n; i > 0; i = prev[i]) best.push((start + prev[i]) % n);
      if (best.length === 1) break;
    }
  }
  return best.sort((a, b) => a - b).map((i) => [i, ...path[i]]);
}

// Legacy tracks move in canvas space. Activating keys also activates bindings,
// so express each bound layer relative to its moving parent before comparing.
function bindTracks(draft: Project, key: string) {
  const a = clip(draft, key),
    bones = draft.bones;
  if (a.keys || !bones) return;
  const curves: NonNullable<Keys["bones"]> = {};
  function world(name: string, i: number): Transform {
    const b = bones![name],
      pivot = b.pivot;
    const layer = b.layers?.find((k) => a.tracks[k]);
    if (!layer) return { origin: pivot, pivot, angle: 0 };
    const pose = track(a, layer, i);
    if (!pose) throw Error("Cannot bind hidden track " + layer);
    const [dx, dy, angle = 0] = pose;
    const center = pivotOf(layer);
    return {
      pivot,
      angle,
      origin: transform({ pivot: center, origin: [center[0] + dx, center[1] + dy], angle }, pivot),
    };
  }
  function pivotOf(layer: string): [number, number] {
    return draft.layers.find((l) => l.name === layer)?.pivot ?? [draft.width >> 1, draft.height >> 1];
  }
  for (const [name, b] of Object.entries(bones)) {
    const path = a.durations.map((_, i) => {
      const current = world(name, i),
        parent = b.parent ? world(b.parent, i) : undefined;
      const point = parent
        ? transform({ pivot: parent.origin, origin: parent.pivot, angle: -parent.angle }, current.origin)
        : current.origin;
      return [
        Math.round(point[0] - b.pivot[0]),
        Math.round(point[1] - b.pivot[1]),
        current.angle - (parent?.angle ?? 0),
      ];
    });
    if (path.some((row) => row.some(Boolean))) curves[name] = compact(path, a.durations);
  }
  for (const b of Object.values(bones)) for (const layer of b.layers ?? []) delete a.tracks[layer];
  return curves;
}

export function compressTargets(p: Project, animation: string) {
  const a = clip(p, animation);
  if (animation === "base" || !a.targets) throw Error("Select an animation with targets");
  if (a.keys?.interpolation && a.keys.interpolation !== "linear")
    throw Error("Linear interpolation required");
  if (a.actors?.length) throw Error("Select a sprite, not a scene");
  const draft = structuredClone(p);
  const ik: NonNullable<Keys["ik"]> = {};
  let original = 0,
    reduced = 0;
  for (const [k, path] of Object.entries(a.targets)) {
    original += path.length;
    ik[k] = compact(
      a.durations.map((_, i) => path[i % path.length]),
      a.durations,
    );
    reduced += ik[k].length;
  }
  const bound = bindTracks(draft, animation);
  animate(draft, animation, {
    keys: { ik, ...(bound && Object.keys(bound).length ? { bones: bound } : {}) },
  });
  const result = compareClips(() => p, p, animation, draft, animation);
  if (!result.identical)
    throw Error(
      "Would change pixels in frame " + result.firstDifference + ". Check bindings, rest and tracks.",
    );
  p.animations[animation] = draft.animations[animation];
  return { original, reduced };
}

type Transfer = {
  sourceAnimation: string;
  animation: string;
  boneMap?: Record<string, string>;
  limbMap?: Record<string, string>;
  ground?: { y: number; advanceX?: number };
  scale?: number;
  replace?: boolean;
};
const lengthOf = (l: Limb, upper = 1, lower = 1) => l.upper * upper + l.lower * lower;
export function transfer(src: Project, dst: Project, opt: Transfer) {
  const a = clip(src, opt.sourceAnimation);
  if (!a.keys || a.actors?.length)
    throw Error("Retarget a keyed sprite clip. Convert legacy targets with compress first.");
  if (dst.animations[opt.animation] && !opt.replace) throw Error("Select a new animation or set replace");
  const scale = opt.scale ?? dst.height / src.height;
  const keys: Keys = { bones: {}, ik: {}, fk: {}, locks: {}, interpolation: a.keys.interpolation };
  const named = new Set<string>();
  for (const from of new Set([
    ...Object.keys(a.keys.bones ?? {}),
    ...Object.keys(a.keys.boneZ ?? {}),
    ...Object.keys(a.keys.turn ?? {}),
  ])) {
    const to = opt.boneMap?.[from] ?? from;
    if (!dst.bones?.[to] || named.has(to)) throw Error("Missing or repeated destination bone " + to);
    named.add(to);
    const z = a.keys.boneZ?.[from];
    if (a.keys.turn?.[from]) (keys.turn ??= {})[to] = structuredClone(a.keys.turn[from]);
    if (z) (keys.boneZ ??= {})[to] = z.map(([i, value]) => [i, value * scale]);
    const curve = a.keys.bones?.[from];
    if (!curve) continue;
    const segments = activeCurves(a)?.bones?.[from];
    if (segments) {
      const shape = structuredClone(segments);
      for (const s of shape)
        if (s.via) s.via = s.via.map(([x, y]) => [Math.round(x * scale), Math.round(y * scale)]);
      ((keys.curves ??= {}).bones ??= {})[to] = shape;
    }
    keys.bones![to] = curve.map(([i, x, y, angle = 0]) => [
      i,
      Math.round(x * scale),
      Math.round(y * scale),
      angle,
    ]);
  }
  const ground =
    opt.ground ??
    (a.ground
      ? {
          y: Math.min(dst.height - 1, Math.round(a.ground.y * scale)),
          advanceX: a.keys.roll
            ? (a.ground.advanceX ?? 0) * scale
            : Math.round((a.ground.advanceX ?? 0) * scale),
        }
      : undefined);
  const states = a.durations.map((_, i) => joints(src, opt.sourceAnimation, i));
  const stats = motion(new Renderer(() => src), src, opt.sourceAnimation)!;
  // Resolve the destination hierarchy by itself to find moving shoulder/hip anchors.
  const temp = structuredClone(dst);
  const mapping = new Map<string, string>();
  const articulation: Animation["articulation"] = {};
  for (const k of states[0].limbs.keys()) {
    const to = opt.limbMap?.[k] ?? k,
      def = dst.rig?.[to];
    if (!def || def.kind !== src.rig![k].kind || mapping.has(to))
      throw Error("Missing, incompatible or repeated destination limb " + to);
    mapping.set(to, k);
    keys.ik![to] = [[0, ...def.root]];
  }
  animate(temp, opt.animation, { durations: a.durations, keys, ground }, true);
  const anchors = a.durations.map((_, i) => joints(temp, opt.animation, i).limbs);
  for (const [to, from] of mapping) {
    const def = dst.rig![to],
      original = src.rig![from];
    // Scale each rise by its own segment length to preserve out-of-plane tilt.
    const depths = a.keys.depth?.[from] ?? (original.z ? [[0, ...original.z]] : undefined);
    if (depths && !a.keys.ik3?.[from])
      (keys.depth ??= {})[to] = depths.map(([i, root, joint, end]) => {
        const z0 = root * scale;
        const z1 = z0 + (joint - root) * (def.upper / original.upper);
        return [i, z0, z1, z1 + (end - joint) * (def.lower / original.lower)];
      });
    const track = a.articulation?.[from];
    if (track) {
      // The target has no pose plan. Bake its numeric tween, including the loop.
      const copied = a.posePlan
        ? a.durations.map((_, frame) => ({ frame, ...fullControl(original, articulationAt(a, from, frame)) }))
        : structuredClone(track);
      for (const mark of copied) {
        if (mark.softness != null)
          mark.softness = Math.min(
            512,
            def.upper + def.lower,
            mark.softness * (lengthOf(def) / lengthOf(original)),
          );
        if (mark.hand && !def.hands?.[mark.hand])
          throw Error("Missing hand drawing " + mark.hand + " on destination " + to);
      }
      articulation[to] = copied;
    }
    const path = states.map(({ limbs }, i) => {
      const s = limbs.get(from),
        d = anchors[i].get(to);
      if (!s || !d) throw Error("Cannot transfer invisible limb " + from + " in frame " + i);
      const turn = ((d.parentAngle ?? 0) - (s.parentAngle ?? 0)) * rad;
      const upper = (s.projection?.upper ?? original.upper) / original.upper;
      const lower = (s.projection?.lower ?? original.lower) / original.lower;
      const reach = lengthOf(original, upper, lower);
      const factor = reach ? lengthOf(def, upper, lower) / reach : 0;
      const endpoint = s.requested ?? s.end;
      const origin = s.socketRoot ?? s.root;
      const x = (endpoint[0] - origin[0]) * factor,
        y = (endpoint[1] - origin[1]) * factor;
      return [
        Math.round(d.root[0] + x * Math.cos(turn) - y * Math.sin(turn)),
        Math.round(d.root[1] + x * Math.sin(turn) + y * Math.cos(turn)),
        Math.round(s.angle),
      ];
    });
    if (a.keys.ik3?.[from]) {
      delete keys.ik![to];
      const ratio = lengthOf(def) / lengthOf(original);
      (keys.ik3 ??= {})[to] = a.keys.ik3[from].map(([i, x, y, z, angle = 0]) => {
        const s = states[i].limbs.get(from)!,
          d = anchors[i].get(to)!;
        const r = s.socketRoot ?? s.root;
        const turn = ((d.parentAngle ?? 0) - (s.parentAngle ?? 0)) * rad;
        const dx = (x - r[0]) * ratio,
          dy = (y - r[1]) * ratio;
        return [
          i,
          d.root[0] + dx * Math.cos(turn) - dy * Math.sin(turn),
          d.root[1] + dx * Math.sin(turn) + dy * Math.cos(turn),
          (d.depth?.z[0] ?? 0) + (z - (s.depth?.z[0] ?? 0)) * ratio,
          angle,
        ];
      });
    } else if (a.keys.fk?.[from]) {
      delete keys.ik![to];
      keys.fk![to] = structuredClone(a.keys.fk[from]);
      const segments = activeCurves(a)?.fk?.[from];
      if (segments) ((keys.curves ??= {}).fk ??= {})[to] = structuredClone(segments);
    } else
      keys.ik![to] =
        keys.interpolation && keys.interpolation !== "linear"
          ? path.map((v, i) => [i, ...v])
          : compact(path, a.durations);
    const roll = a.keys.roll?.[from];
    if (roll) (keys.roll ??= {})[to] = [...roll];
    if (def.kind !== "leg" || !ground) continue;
    const contacts = stats.limbs[from].contacts,
      n = path.length;
    if (!contacts.length) continue;
    const starts = contacts.length === n ? [0] : contacts.filter((i) => !contacts.includes((i + n - 1) % n));
    keys.locks![to] = starts.map((start) => {
      let end = start;
      while ((end + 1) % n !== start && contacts.includes((end + 1) % n)) end = (end + 1) % n;
      const shift = roll ? rolledFoot(def, roll[start]).shift : 0;
      return { start, end, x: path[start][0] - shift };
    });
  }
  animate(dst, opt.animation, { durations: [...a.durations], keys, ground, articulation }, true);
}
