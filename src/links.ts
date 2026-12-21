import type { Project } from "./model.js";
import { mixClips } from "./mix.js";
import { transition } from "./transition.js";
import { patchKeys } from "./keyframes.js";

// Materialize in dependency order in the store transaction. A bad source, cycle or
// conflicting time edit aborts the entire write and leaves both files and history alone.
export function rebuildLinks(p: Project) {
  const links = p.links;
  if (!links) return;
  const active = new Set<string>(),
    done = new Set<string>();
  function visit(key: string) {
    if (done.has(key) || !links![key]) return;
    if (key === "base" || !p.animations[key]) throw Error("Invalid linked clip " + key);
    if (active.has(key)) throw Error("Cyclic clip link at " + key);
    active.add(key);
    const link = links![key];
    if (link.recipe.type === "transition") {
      const { type, ...o } = link.recipe;
      visit(o.from);
      visit(o.to);
      transition(p, key, { ...o, replace: true, linked: false });
    } else {
      const { type, ...o } = link.recipe;
      visit(o.base);
      visit(o.overlay);
      mixClips(p, key, { ...o, replace: true, linked: false });
    }
    const n = p.animations[key].durations.length;
    if (link.edits?.length) {
      if (n !== link.length)
        throw Error(
          "Length change conflicts with local key edits in " + key + ". Detach or rebuild it first.",
        );
      patchKeys(p, key, link.edits);
    }
    link.length = n;
    links![key] = link;
    active.delete(key);
    done.add(key);
  }
  for (const key of Object.keys(links)) visit(key);
}
