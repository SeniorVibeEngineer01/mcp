import type { Project } from "./model.js";
import { contacts, points, type BodyState, type Contact } from "./collision.js";
import { dot, length, mix, perpendicular, sub, unit } from "./space.js";

type Chain = ReturnType<typeof points>;
const round = (n: number) => Math.round(n * 100) / 100;
const ankle = (c: Chain) => sub(c[2], c[0]);
const height = (c: Chain) => length(perpendicular(unit(ankle(c)), sub(c[1], c[0])));

// At full extension a nearly linear ankle path can produce a large lateral
// knee excursion. Measure the height above the hip-ankle line so translations,
// rotations and changes in the apparent length alone do not count.
function kneePop(
  coords: (Chain | undefined)[],
  durations: number[],
  frame: number,
  limb: string,
  states: BodyState[],
  pixels: number,
) {
  const n = coords.length,
    from = (frame + n - 1) % n;
  const a = coords[from]!,
    b = coords[frame]!;
  const travel = length(sub(ankle(a), ankle(b)));
  if (pixels < 2.4 * travel) return;
  const ha = height(a),
    hb = height(b),
    sideways = Math.abs(hb - ha);
  if (sideways < 2.5 || Math.min(ha, hb) > Math.max(0.75, sideways * 0.25)) return;
  const at = ha < hb ? from : frame,
    peak = coords[at]!;
  const span = length(ankle(peak));
  if (!span || span < 0.97 * (length(sub(peak[1], peak[0])) + length(sub(peak[2], peak[1])))) return;
  const prev = (at + n - 1) % n,
    next = (at + 1) % n;
  const left = coords[prev],
    right = coords[next];
  const pose = states[at].limbs.get(limb)!;
  // The error to the time-weighted chord distinguishes a target corner from
  // amplification by the IK solver. Use the actual clock, including the seam.
  const t = durations[prev] / (durations[prev] + durations[at]);
  const curveError =
    left && right && n > 2 ? length(sub(ankle(peak), mix(ankle(left), ankle(right), t))) : undefined;
  return {
    at,
    anklePixels: round(travel),
    sidewaysPixels: round(sideways),
    curveError: curveError === undefined ? undefined : round(curveError),
    softIK:
      pose.ikExact || pose.locked ? ("pinned" as const) : pose.fk ? ("fk" as const) : (pose.softness ?? 0),
  };
}

type Jump = {
  frame: number;
  from: number;
  limb: string;
  point: "joint" | "end";
  pixels: number;
  ms: number;
  kind: "step" | "spike" | "reversal" | "extension";
  knee?: ReturnType<typeof kneePop>;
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
        if (pixels < 2.5) continue;
        const before = steps.at(frame - 1),
          after = steps[(frame + 1) % n];
        const knee =
          j === 1 && def.kind === "leg" ? kneePop(coords, durations, frame, k, states, pixels) : undefined;
        if (!knee && pixels < reach * 0.4) continue;
        const neighbors = ((before?.speed ?? speed) + (after?.speed ?? speed)) / 2;
        const reverses = (other: typeof step | undefined) =>
          other &&
          other.pixels >= Math.max(2, reach * 0.33) &&
          dot(delta, other.delta) < -0.8 * pixels * other.pixels;
        const kind = knee
          ? "extension"
          : pixels >= reach * 0.78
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
            pixels: round(pixels),
            ms,
            kind,
            ...(knee ? { knee } : {}),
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
  const knees = jumps.filter((j) => j.knee);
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
            ...(knees.length
              ? {
                  kneePops: {
                    count: knees.length,
                    worst: knees.slice(0, 4),
                    advice:
                      "Check the knee around 'at'. curveError is ankle deviation in px from the timed chord, relative to the hip. For free IK, optimize_motion compares local softness and path edits. For pinned feet keep contact and check the hip curve. For FK inspect bend angles.",
                  },
                }
              : {}),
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
      const pops = knees
        .filter((j) => j.limb === k)
        .map((j) => j.frame)
        .sort((a, b) => a - b);
      return {
        ...(collisions.length ? { collisions } : {}),
        ...(sudden.length ? { jumps: sudden } : {}),
        ...(pops.length ? { kneePops: pops } : {}),
        ...(avoided.length ? { avoided } : {}),
      };
    },
  };
}
