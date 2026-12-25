// Optional fault injection against disposable copies of the compiled server.
// Never change the working tree, running MCP processes, native binary or original build.
import { strict as check } from "node:assert";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../", import.meta.url));
const runs = join(dist, "..", "runs");
mkdirSync(runs, { recursive: true });
const tmp = mkdtempSync(join(runs, "mutations-"));
const playback = "MCP playback";
const faults = [
  // module, single edit, replacement, expected test, failure evidence, optional test file
  [
    "checkpoints",
    "signature !== protection.integrity",
    "false",
    "Reviewed exports survive",
    "edit ",
    "contract",
  ],
  [
    "checkpoints",
    "fingerprint(text) !== hash",
    "false",
    "Corruption in the last dependency",
    "Missing expected exception",
  ],
  [
    "camera",
    "elapsed / total",
    "(i - left.frame) / (key.frame - left.frame)",
    "Camera keys interpolate",
    "quarter of the elapsed camera time",
  ],
  ["batch", "precise(sx / n)", "Math.round(sx / n)", "A single full-canvas batch", "red sail centroid"],
  ["physics", "1 / (b.mass ?? 1)", "1", "Different masses exchange", "rebound of the lighter body"],
  ["scene", "if (ms < t)", "if (ms <= t)", playback, "scene preview"],
  ["scene", "actor.offsetMs ?? 0", "0", playback, "scene preview"],
  ["scene", "ms * cycles * period", "ms * cycles * length", playback, "scene preview"],
  ["render", "img.blit(frame, x, y, actor.flip)", "img.blit(frame, x, y, false)", playback, "scene preview"],
  [
    "render",
    "[x, y, angle = 0] = held",
    "[x, y, angle] = held",
    "A color change in linked artwork",
    "clipped",
  ],
  ["export", "delay: durations[i]", "delay: durations[0]", playback, "GIF timing"],
  ["export", "dispose: 2", "dispose: 1", playback, "GIF playback"],
  ["export", "metadata[i].file), png(f)", "metadata[i].file), png(frames[0])", playback, "PNG pixels"],
  ["server", "a.requireReview !== false && pending.length", "false", "A one-pixel source edit", "export "],
  [
    "store",
    "JSON.stringify(parsed)",
    "JSON.stringify(p)",
    "Retries of an unchanged",
    "retry consumed an undo slot",
  ],
  [
    "timing",
    "Math.round((i * ticks) / frames)",
    "Math.floor((i * ticks) / frames)",
    "A timing plan",
    "prefix ",
  ],
  [
    "collision",
    "slideTime(before, obstacle, sub(armMove, bodyMove))",
    "0.5",
    "A fast forearm",
    "missed forearm crossing",
    "spatial",
  ],
  [
    "ik3",
    "points: [root, best, end]",
    "points: [root, best, [end[0]+1,end[1],end[2]]]",
    "MCP optimized arm",
    "forearm stretched",
  ],
  [
    "spatial-review",
    "pixels < 2.4 * travel",
    "pixels < 3.5 * travel",
    "An ankle step of one pixel",
    "lateral extension",
    "knee",
  ],
  [
    "spatial-review",
    "durations[prev] / (durations[prev] + durations[at])",
    "0.5",
    "The ankle curve check",
    "time-weighted ankle deviation",
    "knee",
  ],
] as const;

const suites = ["contract", "spatial", "timing", "checkpoints", "camera", "batch", "physics", "knee"];
function run(pattern: string, modules = suites) {
  const tests = modules.map((f) => join(tmp, "test", f + ".test.js"));
  const execution = spawnSync(
    process.execPath,
    ["--test", "--test-reporter=tap", "--test-name-pattern=" + pattern, ...tests],
    {
      cwd: tmp,
      encoding: "utf8",
      windowsHide: true,
      timeout: 120_000,
    },
  );
  if (execution.error) throw execution.error;
  return { code: execution.status, log: execution.stdout + execution.stderr };
}

try {
  cpSync(join(dist, "src"), join(tmp, "src"), { recursive: true });
  const manifest = join(dist, "native", "current.json");
  const version = JSON.parse(readFileSync(manifest, "utf8"));
  cpSync(manifest, join(tmp, "native", "current.json"));
  cpSync(join(dist, "native", version), join(tmp, "native", version), { recursive: true });
  cpSync(join(dist, "test"), join(tmp, "test"), { recursive: true });
  const titles = [...new Set(faults.map((f) => f[3]))];
  const control = run("^(" + titles.join("|") + ")");
  check.equal(control.code, 0, control.log);
  for (const name of titles) check.ok(control.log.includes(" - " + name), "Missing control test " + name);
  console.log("Unmodified control passed");
  const failures: string[] = [];
  for (const [module, original, fault, title, evidence, fileOverride] of faults) {
    const file = join(tmp, "src", module + ".js");
    const code = readFileSync(file, "utf8");
    const label = module + ": " + original + " -> " + fault;
    check.equal(code.split(original).length, 2, "Missing or ambiguous mutation site " + label);
    writeFileSync(file, code.replace(original, fault));
    const suite = fileOverride ?? (suites.includes(module) ? module : "contract");
    const result = run("^" + title, [suite]);
    writeFileSync(file, code);
    // A crash, import error or unrelated assertion must never count as a detection.
    const expected =
      result.code === 1 &&
      result.log.includes("ERR_ASSERTION") &&
      new RegExp("^not ok [0-9]+ - " + title, "m").test(result.log) &&
      result.log.includes(evidence);
    if (!expected) {
      failures.push(label);
      console.error(label, result.log.slice(-2500));
    } else console.log("Detected", label);
  }
  console.log(`${faults.length - failures.length}/${faults.length} faults detected`);
  check.deepEqual(failures, []);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
