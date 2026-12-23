import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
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
  const file = join(dir, "pixelart-motion.node");
  const compiled = join(target, "release", lib);
  // Windows may keep the binary of a running MCP session locked.
  if (!existsSync(file) || !readFileSync(file).equals(readFileSync(compiled))) {
    const temp = join(dir, process.pid + ".tmp");
    copyFileSync(compiled, temp);
    renameSync(temp, file);
  }
  const core = createRequire(import.meta.url)(file);
  console.log("Loaded pixelart-motion ABI", core.motionAbi());
}
