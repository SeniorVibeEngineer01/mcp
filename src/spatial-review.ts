import { core } from "./core.js";
import type { Project } from "./model.js";
import { contacts, points, type BodyState, type Contact } from "./collision.js";
type Knee = {
  at: number;
  anklePixels: number;
  sidewaysPixels: number;
  curveError?: number;
  softIK: "pinned" | "fk" | number;
};
type Jump = {
  frame: number;
  from: number;
  limb: string;
  point: "joint" | "end";
  pixels: number;
  ms: number;
  kind: "step" | "spike" | "reversal" | "extension";
  knee?: Knee;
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
    const detected: Omit<Jump, "limb">[] = JSON.parse(
      core.jumps(JSON.stringify(coords), durations, def.upper, def.lower, def.kind === "leg", 2.4),
    );
    for (const jump of detected) {
      if (jump.knee) {
        const pose = states[jump.knee.at].limbs.get(k)!;
        jump.knee.softIK = pose.ikExact || pose.locked ? "pinned" : pose.fk ? "fk" : (pose.softness ?? 0);
      }
      jumps.push({ limb: k, ...jump });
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
