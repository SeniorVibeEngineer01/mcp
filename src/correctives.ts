import type { Limb } from "./model.js";
import type { JointPose } from "./limbs.js";
import { rad, shortest, type Point } from "./bones.js";
import { rgba, type Palette, type Raster } from "./pixels.js";

function direction(a: Point, b: Point) {
  return Math.atan2(a[0] - b[0], b[1] - a[1]) / rad;
}

// Match the visible, pixel-snapped pose. Upper and lower directions use the same
// convention as FK: zero points down and positive rotation is clockwise.
export function jointAngles(pose: JointPose) {
  const upper = direction(pose.root, pose.joint);
  const lower = direction(pose.joint, pose.end);
  const flex = Math.round(Math.abs(shortest(lower - upper)));
  const swing = Math.round(shortest(upper - (pose.parentAngle ?? 0)));
  return { upper, lower, flex, swing };
}

export function correctLimb(
  img: Raster,
  palette: Palette,
  def: Limb,
  pose: JointPose,
  depths?: Float64Array,
) {
  if (!def.correctives?.length) return;
  const { upper, lower, flex, swing } = jointAngles(pose);
  const inside = (a: number, range?: Point) => !range || (a >= range[0] && a <= range[1]);
  for (const patch of def.correctives) {
    if (!inside(flex, patch.flex) || !inside(swing, patch.swing)) continue;
    const [x, y] = pose[patch.at ?? "joint"];
    const z = pose.depth?.z[patch.at === "root" ? 0 : patch.at === "end" ? 2 : 1];
    const [dx, dy] = patch.offset ?? [0, 0];
    const rows = patch.grid.split("/");
    const w = rows[0].length,
      h = rows.length;
    const angle = (patch.follow === "upper" ? upper : patch.follow === "lower" ? lower : 0) * rad;
    const cos = Math.cos(angle),
      sin = Math.sin(angle);
    const ox = x + Math.round(dx * cos - dy * sin),
      oy = y + Math.round(dx * sin + dy * cos);
    // Inverse mapping keeps the grid filled even at non-orthogonal angles.
    const rx = Math.ceil((Math.abs(w * cos) + Math.abs(h * sin)) / 2) + 1;
    const ry = Math.ceil((Math.abs(w * sin) + Math.abs(h * cos)) / 2) + 1;
    for (let v = -ry; v <= ry; v++)
      for (let u = -rx; u <= rx; u++) {
        const row = rows[Math.round(v * cos - u * sin) + (h >> 1)];
        const token = row?.[Math.round(u * cos + v * sin) + (w >> 1)];
        if (!token || token === ".") continue;
        const px = ox + u,
          py = oy + v;
        img.set(px, py, token === "-" ? 0 : rgba(palette[token]));
        if (depths && z !== undefined && px >= 0 && px < img.w && py >= 0 && py < img.h)
          depths[py * img.w + px] = z;
      }
  }
  return img;
}
