import { strict as check } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GifReader } from "omggif";
import { PNG } from "pngjs";
import type { Raster } from "../src/pixels.js";

// Verify the files the user receives against a fresh render, independently of
// the tool's review flag. Both fixed tasks and blind trials use the same test.
export function verifyFiles(path: string, frames: Raster[], durations: number[]) {
  const { w, h } = frames[0];
  const gif = new GifReader(readFileSync(join(path, "animation.gif")));
  check.equal(gif.numFrames(), frames.length);
  check.equal(gif.width, w);
  check.equal(gif.height, h);
  const bytes = readFileSync(join(path, "sheet.png"));
  const sheet = PNG.sync.read(bytes);
  const meta = JSON.parse(readFileSync(join(path, "sheet.json"), "utf8"));
  check.equal(meta.frames.length, frames.length);
  const cols = meta.columns;
  check.ok(Number.isInteger(cols) && cols > 0);
  check.equal(sheet.width, w * cols);
  check.equal(sheet.height, h * Math.ceil(frames.length / cols));
  const html = readFileSync(join(path, "index.html"), "utf8");
  check.ok(html.includes("data:image/png;base64," + bytes.toString("base64")), "Outdated player sheet");
  check.ok(html.includes("times=" + JSON.stringify(durations)), "Outdated player timing");
  const decoded = Buffer.alloc(w * h * 4);
  for (const [i, f] of frames.entries()) {
    const file = String(i).padStart(3, "0") + ".png",
      x = (i % cols) * w,
      y = Math.floor(i / cols) * h;
    check.deepEqual(meta.frames[i], { file, x, y, w, h, ms: durations[i] });
    const img = PNG.sync.read(readFileSync(join(path, "frames", file)));
    check.equal(img.width, w);
    check.equal(img.height, h);
    decoded.fill(0);
    gif.decodeAndBlitFrameRGBA(i, decoded);
    check.ok(decoded.equals(img.data), "GIF mismatch at frame " + i);
    check.equal(gif.frameInfo(i).delay * 10, durations[i]);
    for (let row = 0; row < h; row++) {
      const start = ((y + row) * sheet.width + x) * 4;
      check.ok(
        sheet.data.subarray(start, start + w * 4).equals(img.data.subarray(row * w * 4, (row + 1) * w * 4)),
        "Sheet mismatch at frame " + i,
      );
    }
    for (let j = 0; j < f.data.length; j++)
      if (img.data.readUInt32LE(j * 4) !== f.data[j]) throw Error("Outdated export at frame " + i);
  }
}
