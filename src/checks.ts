import type { JointPose } from "./limbs.js";
import { shortest, rad } from "./bones.js";

export function coverage(total: number, checked: number, warnings: number, reason?: string) {
  const status = warnings
    ? "warning"
    : reason && checked === 0
      ? "unknown"
      : !total
        ? "n/a"
        : checked === total
          ? "ok"
          : checked
            ? "partial"
            : "unknown";
  return { status, checked, total, ...(reason ? { reason } : {}) };
}

// A short isolated reversal is suspect even when each individual turn is below 90°.
// Use the segment's own direction, velocity in deg/sec, and both adjacent time intervals.
// A held pose or an ordinary change of direction through a broad arc is not a spike.
export function spikes(angles: (number | undefined)[], ms: number[]) {
  const n = angles.length,
    bad: number[] = [];
  if (n < 4) return bad;
  for (let i = 0; i < n; i++) {
    const prev = (i + n - 1) % n,
      next = (i + 1) % n;
    const a = angles[prev],
      b = angles[i],
      c = angles[next];
    if (a === undefined || b === undefined || c === undefined) continue;
    const u = shortest(b - a),
      v = shortest(c - b);
    if (u * v >= 0 || Math.min(Math.abs(u), Math.abs(v)) < 18 || Math.abs(shortest(c - a)) > 12) continue;
    const speed = Math.min((Math.abs(u) * 1000) / ms[prev], (Math.abs(v) * 1000) / ms[i]);
    if (speed >= 240) bad.push(i);
  }
  return bad;
}
export function segmentAngles(path: (JointPose | null | undefined)[]) {
  const angles = (top: boolean) =>
    path.map((p) => {
      if (!p) return;
      const [x, y] = top ? p.root : p.joint,
        [u, v] = top ? p.joint : p.end;
      if (Math.hypot(u - x, v - y) < 2) return;
      return Math.atan2(v - y, u - x) / rad;
    });
  return { upper: angles(true), lower: angles(false) };
}
export function limbSpikes(path: (JointPose | null | undefined)[], times: number[]) {
  const { upper, lower } = segmentAngles(path);
  return { upper: spikes(upper, times), lower: spikes(lower, times) };
}
export function samplesChecked(values: (number | undefined)[]) {
  const n = values.length;
  if (n < 4) return 0;
  return values.filter(
    (x, i) => x !== undefined && values[(i + n - 1) % n] !== undefined && values[(i + 1) % n] !== undefined,
  ).length;
}
