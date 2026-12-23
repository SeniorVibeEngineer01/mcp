import type { Project } from "./model.js";
import { contacts, points, type BodyState, type Contact } from "./collision.js";
import { dot, length, sub } from "./space.js";

type Jump = {
  frame: number;
  from: number;
  limb: string;
  point: "joint" | "end";
  pixels: number;
  ms: number;
  kind: "step" | "spike" | "reversal";
};
type Hit = Contact & { frame: number };
export function spatialReview(p: Project, states: BodyState[], durations: number[]) {
  const n = states.length;
  const hits: Hit[] = [],
    jumps: Jump[] = [];
  // A deliberately narrow collision rig can leave painted elbows inside
  // the body. Probe the same poses without changing the configured solver.
  const narrow = Object.entries(p.rig ?? {}).filter(
    ([, d]) => d.collisionRadius && d.collisionRadius < d.width / 2,
  );
  const reference = narrow.length
    ? {
        ...p,
        rig: {
          ...p.rig,
          ...Object.fromEntries(narrow.map(([k, d]) => [k, { ...d, collisionRadius: d.width / 2 }])),
        },
      }
    : undefined;
  const clearance: Hit[] = [];
  // A translation of the character is not an elbow or knee popping.
  // Measure in 3D relative to the moving socket, using the actual frame time.
  for (const k of states[0].limbs.keys()) {
    const def = p.rig![k];
    const coords = states.map((s) => {
      const pose = s.limbs.get(k);
      return pose ? points(pose) : undefined;
    });
    for (const j of [1, 2] as const) {
      const reach = def.upper + (j === 2 ? def.lower : 0);
      const steps = coords.map((now, i) => {
        const prev = coords.at(i - 1);
        if (!prev || !now) return;
        const delta = sub(sub(now[j], now[0]), sub(prev[j], prev[0]));
        const pixels = length(delta),
          ms = durations.at(i - 1)!;
        return { delta, pixels, ms, speed: pixels / ms };
      });
      for (const [frame, step] of steps.entries()) {
        if (!step) continue;
        const { delta, pixels, ms, speed } = step;
        if (pixels < Math.max(2.5, reach * 0.4)) continue;
        const before = steps.at(frame - 1),
          after = steps[(frame + 1) % n];
        const neighbors = ((before?.speed ?? speed) + (after?.speed ?? speed)) / 2;
        const reverses = (other: typeof step | undefined) =>
          other &&
          other.pixels >= Math.max(2, reach * 0.33) &&
          dot(delta, other.delta) < -0.8 * pixels * other.pixels;
        const kind =
          pixels >= reach * 0.78
            ? "step"
            : n > 2 && speed > neighbors * 2.15 && pixels > 3
              ? "spike"
              : n > 2 && (reverses(before) || reverses(after))
                ? "reversal"
                : undefined;
        if (kind)
          jumps.push({
            limb: k,
            from: (frame + n - 1) % n,
            frame,
            point: j === 1 ? "joint" : "end",
            pixels: Math.round(pixels * 100) / 100,
            ms,
            kind,
          });
      }
    }
  }
  for (const [frame, state] of states.entries()) {
    const observed = contacts(p, state, states.at(frame - 1));
    for (const hit of observed) hits.push({ frame, ...hit });
    if (reference)
      for (const test of contacts(reference, state, states.at(frame - 1))) {
        if (
          !observed.some(
            (hit) =>
              hit.limb === test.limb &&
              hit.part === test.part &&
              hit.other === test.other &&
              hit.otherPart === test.otherPart,
          )
        )
          clearance.push({ frame, ...test });
      }
  }
  jumps.sort((a, b) => b.pixels / b.ms - a.pixels / a.ms);
  hits.sort((a, b) => b.penetration - a.penetration);
  clearance.sort((a, b) => b.penetration - a.penetration);
  const focus = new Set<number>();
  for (const event of [hits[0], jumps[0], clearance[0], ...hits, ...jumps, ...clearance]) {
    if (!event || focus.size >= 8) continue;
    focus.add(event.frame);
    focus.add((event.frame + n - 1) % n);
  }
  return {
    // Keep every event for candidate comparisons. MCP reports remain bounded.
    hits,
    jumps,
    clearance,
    detail:
      hits.length || jumps.length || clearance.length
        ? {
            collisions: { count: hits.length, worst: hits.slice(0, 8) },
            jumps: { count: jumps.length, worst: jumps.slice(0, 8) },
            ...(clearance.length
              ? {
                  clearance: {
                    advice:
                      "Extra contacts at half the drawn width. Check narrow collisionRadius settings against the artwork.",
                    frames: [...new Set(clearance.map((h) => h.frame))].sort((a, b) => a - b),
                    worst: clearance.slice(0, 4),
                  },
                }
              : {}),
            focus: [...focus],
          }
        : undefined,
    forLimb: (k: string) => {
      const collisions = [
        ...new Set(hits.filter((h) => h.limb === k || (h.otherPart && h.other === k)).map((h) => h.frame)),
      ].sort((a, b) => a - b);
      const sudden = [...new Set(jumps.filter((h) => h.limb === k).map((h) => h.frame))].sort(
        (a, b) => a - b,
      );
      const avoided = states.flatMap((s, i) => (s.limbs.get(k)?.space?.avoided?.length ? [i] : []));
      return {
        ...(collisions.length ? { collisions } : {}),
        ...(sudden.length ? { jumps: sudden } : {}),
        ...(avoided.length ? { avoided } : {}),
      };
    },
  };
}
