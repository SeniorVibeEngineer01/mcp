import { joints, tipPixels, type JointPose } from "./limbs.js";
import { clip, included, type Project } from "./model.js";
import { paint, type Raster } from "./pixels.js";
import type { Renderer } from "./render.js";

export function skeleton(img: Raster, p: Project, key: string, i: number) {
  const a = clip(p, key);
  const commands: string[] = [];
  if (a.ground) commands.push("line G 0 " + a.ground.y + " " + (img.w - 1) + " " + a.ground.y);
  for (const [k, pose] of joints(p, key, i).limbs)
    if (pose) {
      const { root, joint, end } = pose;
      const c = p.rig![k].kind === "leg" ? "L" : "A";
      commands.push(
        "line " + c + " " + [...root, ...joint, ...end].join(" "),
        "dot W " + root.join(" "),
        "dot J " + joint.join(" "),
        "dot " + (pose.miss ? "R" : "T") + " " + end.join(" "),
      );
    }
  return paint(
    img,
    { A: "ffba49", L: "69cbff", W: "ffffff", J: "ff73d8", T: "43ffb0", G: "91af97", R: "ff3030" },
    commands,
  );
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

// Check each segment in its own moving coordinate system. A torso translation
// alone must not count as a limb reversing direction.
function reversed(prev: JointPose, now: JointPose) {
  for (const [a, b] of [
    ["root", "joint"],
    ["joint", "end"],
  ] as const) {
    const dx = prev[b][0] - prev[a][0],
      dy = prev[b][1] - prev[a][1];
    if (dx * (now[b][0] - now[a][0]) + dy * (now[b][1] - now[a][1]) < 0) return true;
  }
  return false;
}

export function motion(renderer: Renderer, p: Project, key: string) {
  const a = clip(p, key);
  if (!a.targets) return undefined;
  const poses = a.durations.map((_, i) => joints(p, key, i).limbs);
  const owners = a.durations.map((_, i) => renderer.layerIds(p, key, i));
  const supported = new Set<number>();
  const result = Object.entries(a.targets).map(([k]) => {
    const def = p.rig![k];
    const prop = p.layers.find((l) => l.name === def.held);
    const id = p.layers.findIndex((l) => l.name === k) + 1;
    const tip = tipPixels(def.tip ?? "X");
    const reachDown = Math.max(Math.floor(def.width / 2), ...tip.map((c) => c.y));
    const reachSide = Math.max(Math.floor(def.width / 2), ...tip.map((c) => Math.abs(c.x)));
    const unreachable: number[] = [],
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
      let drawn = 0,
        visible = 0;
      for (const c of tip) {
        const tx = x + c.x,
          ty = y + c.y;
        if (!layer.get(tx, ty)) continue;
        drawn++;
        if (owners[i][ty * p.width + tx] === id) visible++;
      }
      if (drawn && visible * 4 < drawn) occluded.push(i);
      const prev = poses[(i + poses.length - 1) % poses.length].get(k);
      if (prev && reversed(prev, pose)) abrupt.push(i);
      // When the endpoint almost reaches the root, a single pixel may flip the entire pose.
      if (Math.hypot(pose.end[0] - pose.root[0], pose.end[1] - pose.root[1]) < (def.upper + def.lower) * 0.2)
        folded.push(i);
      if (pose.miss > 1e-6) unreachable.push(i);
      if (!connected(layer, pose) || !touches(renderer.frame(p, key, i, def.parent), pose.root))
        detached.push(i);
      if (
        prop &&
        included(prop, key) &&
        (prop.visible === false || !touches(renderer.frame(p, key, i, prop.name), pose.end))
      )
        grip.push(i);
      if (a.ground && def.kind === "leg") {
        const sole = Math.floor(lastPixel(layer) / p.width);
        // A low knee or a detached extra pixel cannot substitute for a planted foot.
        let contact = false;
        if (sole === a.ground.y && sole >= y && sole <= y + reachDown)
          for (let dx = -reachSide; dx <= reachSide; dx++) if (layer.get(x + dx, sole)) contact = true;
        if (contact) {
          contacts.push(i);
          supported.add(i);
        }
        if (sole > a.ground.y) below.push(i);
      }
    }
    const advance = a.ground?.advanceX;
    if (advance !== undefined)
      for (const i of contacts) {
        const prev = (i + poses.length - 1) % poses.length;
        if (contacts.includes(prev) && poses[i].get(k)!.end[0] + advance !== poses[prev].get(k)!.end[0])
          slip.push(i);
      }
    return [
      k,
      { unreachable, detached, grip, contacts, below, slip, hidden, abrupt, folded, occluded },
    ] as const;
  });
  return {
    limbs: Object.fromEntries(result),
    airborne: a.ground ? poses.flatMap((_, i) => (supported.has(i) ? [] : [i])) : undefined,
  };
}
