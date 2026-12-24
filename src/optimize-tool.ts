import { z } from "zod";
import { clip, id, name, type Project } from "./model.js";
import { Renderer } from "./render.js";
import { reviewFrames } from "./review.js";
import { preview } from "./export.js";
import { compareClips } from "./compare.js";
import { motionTrails } from "./trails.js";
import { jointSequence } from "./limbs.js";
import { searchOptions } from "./motion-search.js";
import { optimizeMotion } from "./optimize.js";
import { fingerprint, MotionVersions, versionId } from "./motion-versions.js";
import type { Store } from "./store.js";

export const optimizeOptions = {
  project: id,
  animation: name,
  ...searchOptions,
  previewOnly: z
    .boolean()
    .optional()
    .describe("Default true. Set false only to save the best safe suggestion immediately."),
  apply: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe("Candidate id from a preview in this session. Send just project, animation, apply."),
  history: z
    .boolean()
    .optional()
    .describe("List durable original, recommended and selected checkpoints for this clip."),
  restore: versionId
    .optional()
    .describe("Restore a checkpoint id from history to this clip, preserving other clips."),
};
const schema = z.strictObject(optimizeOptions);
type Pending = { source: string; dependencies: Map<string, string>; versions: Map<string, Project> };

export function motionTool(store: Store) {
  // Candidates are scoped to this MCP session. Reject stale or cross-clip picks.
  const pending = new Map<string, Pending>();
  return ({
    project,
    animation,
    previewOnly,
    apply,
    restore,
    history,
    ...options
  }: z.infer<typeof schema>) => {
    const p = store.load(project),
      a = clip(p, animation);
    if (animation === "base") throw Error("Choose an animation other than base.");
    const key = project + "/" + animation;
    const archive = () => new MotionVersions(store, project, animation);
    if (apply || restore || history) {
      if (
        [apply, restore, history].filter(Boolean).length !== 1 ||
        previewOnly === true ||
        Object.keys(options).length
      )
        throw Error("Use only project, animation and one of apply, history or restore.");
      if (history) return { data: { saved: false, versions: archive().list() } };
      let versions;
      if (restore) versions = archive().restore(p, restore);
      else {
        const cache = pending.get(key),
          chosen = cache?.versions.get(apply!);
        if (!cache || !chosen) throw Error("Unknown candidate id. Preview this clip again.");
        if (
          cache.source !== fingerprint(p) ||
          [...cache.dependencies].some(([k, v]) => fingerprint(store.load(k)) !== v)
        )
          throw Error("Project or linked artwork changed after preview. Preview again.");
        versions = archive().replace(p, chosen, cache.versions.values().next().value);
      }
      pending.delete(key);
      return {
        data: {
          saved: true,
          versions,
          comparison: compareClips(store.load, p, animation, store.load(project), animation),
          next: "Run review on this saved version before export.",
        },
      };
    }
    const dependencies = new Map<string, Project>();
    const r = new Renderer((k) => {
      if (!dependencies.has(k)) dependencies.set(k, store.load(k));
      return dependencies.get(k)!;
    });
    const { data, projects } = optimizeMotion(r, p, animation, options);
    const frames = reviewFrames(animation, a, [...new Set([...data.problemFrames, ...data.focus])]);
    const versions = new Map<string, Project>();
    const source = fingerprint(p);
    const linked = new Map([...dependencies].map(([k, v]) => [k, fingerprint(v)]));
    const variants = data.variants.map((row, i) => {
      const token =
        "v" +
        row.rank +
        "-" +
        fingerprint([source, [...linked], projects[i].animations[animation]]).slice(0, 12);
      versions.set(token, projects[i]);
      return { ...row, id: token };
    });
    const sheets = ["original", ...variants.map((v) => v.id)].flatMap((id) => [id, id + " skeleton"]);
    const images = [p, ...projects].flatMap((sprite) =>
      [false, true].map(
        (skeleton) =>
          preview(r, sprite, animation, frames, { scale: 3, skeleton, highlight: data.problemFrames }).image,
      ),
    );
    // Include a time-aligned path comparison in the same response so the
    // caller need not inspect every pose to decide which arc reads best.
    const states = jointSequence(p, animation);
    const traced = data.limbs
      .filter(
        (k) =>
          states.some((s) => s.limbs.get(k)) &&
          projects.some((q) => {
            // The search copies only tracks it edits.
            const b = q.animations[animation];
            return (
              b.targets?.[k] !== a.targets?.[k] ||
              b.articulation?.[k] !== a.articulation?.[k] ||
              (["ik", "ik3", "fk"] as const).some((d) => b.keys?.[d]?.[k] !== a.keys?.[d]?.[k])
            );
          }),
      )
      .slice(0, 2);
    const paths =
      !a.actors?.length && traced.length
        ? [p, ...projects].map((sprite, i) => {
            const trail = motionTrails(r, sprite, animation, { limbs: traced, points: ["joint", "end"] });
            images.push(...trail.images);
            sheets.push((i ? variants[i - 1].id : "original") + " trails");
            return trail.data.trails.map(({ xy, ...info }) => ({
              ...info,
              xy: xy.length <= 16 ? xy : undefined,
            }));
          })
        : undefined;
    pending.delete(key);
    const save = previewOnly === false && projects.length > 0;
    const checkpoints = save ? archive().replace(p, projects[0], projects[0]) : undefined;
    if (!save && variants.length) {
      if (pending.size >= 8) pending.delete(pending.keys().next().value!);
      pending.set(key, {
        source,
        dependencies: linked,
        versions,
      });
    }
    return {
      data: {
        ...data,
        variants,
        frames,
        sheets,
        paths,
        durations: a.durations,
        comparison: save ? compareClips(store.load, p, animation, store.load(project), animation) : undefined,
        legend:
          "Amber borders mark problem frames from the original in every sheet. Endpoints and protected frames were pixel-compared. All timing is unchanged.",
        saved: save,
        versions: checkpoints,
        recommended: variants[0]?.id,
        next: save
          ? "Run review on the saved clip."
          : variants.length
            ? "Compare the sheets and save your choice with optimize_motion using only project, animation and apply=<candidate id>. Then review the saved clip and export if satisfied."
            : "No safe visual improvement found. Original retained. Check protected poses and remaining issues.",
      },
      images,
    };
  };
}
