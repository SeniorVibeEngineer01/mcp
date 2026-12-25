import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const win = process.platform === "win32";
const userCargo = join(
  process.env.CARGO_HOME ?? join(homedir(), ".cargo"),
  "bin",
  win ? "cargo.exe" : "cargo",
);
const cargo = process.env.CARGO ?? (existsSync(userCargo) ? userCargo : "cargo");
const test = process.argv.includes("--test");
const target = join(root, "native", "target");
const child = spawnSync(
  cargo,
  [
    test ? "test" : "build",
    "--manifest-path",
    "native/Cargo.toml",
    "--target-dir",
    target,
    "--release",
    "--locked",
  ],
  { cwd: root, windowsHide: true, stdio: "inherit" },
);
if (child.error) throw child.error;
if (child.status !== 0) process.exit(child.status ?? 1);
if (!test) {
  const lib = win
    ? "pixelart_motion.dll"
    : process.platform === "darwin"
      ? "libpixelart_motion.dylib"
      : "libpixelart_motion.so";
  const dir = join(root, "dist", "native");
  mkdirSync(dir, { recursive: true });
  // A running MCP locks its DLL on Windows. Publish immutable builds and
  // switch the manifest only after the new binary can actually be loaded.
  const compiled = readFileSync(join(target, "release", lib));
  const version = createHash("sha256").update(compiled).digest("hex").slice(0, 24);
  const folder = join(dir, version);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "pixelart-motion.node");
  const temp = join(dir, process.pid + ".tmp");
  if (!existsSync(file)) {
    writeFileSync(temp, compiled);
    try {
      renameSync(temp, file);
    } catch (error) {
      if (!existsSync(file) || !compiled.equals(readFileSync(file))) throw error;
    }
  }
  const core = createRequire(import.meta.url)(file);
  if (core.pixelAbi() !== 1 || core.motionAbi() !== 1) throw Error("Incompatible pixelart core");
  writeFileSync(temp, JSON.stringify(version));
  renameSync(temp, join(dir, "current.json"));
  console.log("Loaded pixelart core", version);
}
