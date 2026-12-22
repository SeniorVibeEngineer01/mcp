import { readFileSync, writeFileSync } from "node:fs";
import { create, devlog, validate } from "./project.js";
import { compose } from "./score.js";
import { render, wav } from "./audio.js";

// One-shot entry point for the desktop editor. The MCP never takes external paths.
function main() {
  const [project, path, override] = process.argv.slice(2);
  if (!project || !path) throw Error("Expected devlog.json output.wav [exported-project.json]");
  const load = (file: string) => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  const d = devlog.parse(load(project));
  const auto = create({ devlog: d });
  const p = override ? validate(load(override)) : auto;
  if (p.durationMs !== auto.durationMs)
    throw Error("Die gewählte Komposition hat eine andere Dauer als das Video.");
  const mix = render(p, compose(p));
  writeFileSync(path, wav(mix), { flag: "wx" });
}
try {
  main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
