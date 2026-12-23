import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { clip, id, name, projectSchema, type Project } from "./model.js";
import { directory, type Store } from "./store.js";

export const fingerprint = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const versionId = z.string().regex(/^(original|recommended|selected)-[a-f0-9]{24}$/);
type Role = "original" | "recommended" | "selected";

// Checkpoints are outside the 20-entry undo ring. Save the complete source
// project for recovery, but restoring a version only replaces the chosen clip.
export class MotionVersions {
  private folder: string;
  constructor(
    private store: Store,
    private project: string,
    private animation: string,
  ) {
    this.folder = directory(
      directory(directory(store.root, ".motion-versions"), id.parse(project)),
      name.parse(animation),
    );
  }
  list() {
    return readdirSync(this.folder)
      .filter((f) => f.endsWith(".json") && versionId.safeParse(f.slice(0, -5)).success)
      .map((f) => ({ id: f.slice(0, -5), date: lstatSync(join(this.folder, f)).mtime.toISOString() }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  private read(version: string) {
    const path = join(this.folder, versionId.parse(version) + ".json");
    if (!existsSync(path)) throw Error("Unknown motion version. Use history=true to list saved versions.");
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 2_000_000) throw Error("Invalid motion checkpoint");
    const p = projectSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    if (p.id !== this.project || !version.endsWith("-" + fingerprint(p).slice(0, 24)))
      throw Error("Mismatched motion checkpoint");
    return p;
  }
  private save(p: Project, role: Role) {
    const snapshot = projectSchema.parse(p);
    const token = role + "-" + fingerprint(snapshot).slice(0, 24);
    const path = join(this.folder, token + ".json");
    if (!existsSync(path)) writeFileSync(path, JSON.stringify(snapshot), { flag: "wx" });
    else this.read(token);
    return token;
  }
  replace(expected: Project, chosen: Project, recommended?: Project) {
    const version = { original: "", selected: "", recommended: undefined as string | undefined };
    this.store.change(this.project, (current) => {
      if (fingerprint(current) !== fingerprint(expected)) throw Error("Project changed. Preview again.");
      const next = clip(chosen, this.animation);
      version.original = this.save(current, "original");
      current.animations[this.animation] = next;
      if (recommended) version.recommended = this.save(recommended, "recommended");
      version.selected = recommended === chosen ? version.recommended! : this.save(current, "selected");
    });
    return version;
  }
  restore(current: Project, version: string) {
    const saved = this.read(version);
    return this.replace(current, saved);
  }
}
