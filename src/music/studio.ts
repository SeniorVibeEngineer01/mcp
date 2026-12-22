import { readFileSync, writeFileSync } from "node:fs";
import { create, devlog, validate } from "./project.js";
import { compose } from "./score.js";
import { render, wav, type Stereo } from "./audio.js";
import { create as sound, resolve } from "../sfx/project.js";
import { mix } from "../sfx/mix.js";

function layer(background: Stereo, effects: Stereo) {
  let peak = 0;
  for (const ch of ["left", "right"] as const) {
    const data = background[ch];
    for (let i = 0; i < data.length; i++) {
      data[i] = data[i] * 0.87 + effects[ch][i] * 0.56;
      peak = Math.max(peak, Math.abs(data[i]));
    }
  }
  if (peak > 0.86)
    for (const data of [background.left, background.right])
      for (let i = 0; i < data.length; i++) data[i] *= 0.86 / peak;
  return background;
}

// One-shot entry point for the desktop editor. The MCP never takes external paths.
function main() {
  const args = process.argv.slice(2);
  const sfx = args.at(-1) === "--sfx";
  if (sfx) args.pop();
  const [project, path, override] = args;
  if (!project || !path) throw Error("Expected devlog.json output.wav [exported-project.json] [--sfx]");
  const load = (file: string) => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  const d = devlog.parse(load(project));
  let audio: Stereo | undefined;
  if ((d.music_style ?? "off") !== "off") {
    const auto = create({ devlog: d });
    const p = override ? validate(load(override)) : auto;
    if (p.durationMs !== auto.durationMs)
      throw Error("Die gewählte Komposition hat eine andere Dauer als das Video.");
    audio = render(p, compose(p));
  }
  if (sfx) {
    const p = sound("devlog", { devlog: d });
    const effects = mix(p, resolve(p)).master;
    audio = audio ? layer(audio, effects) : effects;
  }
  if (!audio) throw Error("Im Devlog ist die Musik ausgeschaltet.");
  writeFileSync(path, wav(audio), { flag: "wx" });
}
try {
  main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
