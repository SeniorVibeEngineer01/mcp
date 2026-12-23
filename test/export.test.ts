import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { GifReader } from "omggif";
import { PNG } from "pngjs";
import { Store } from "../src/store.js";
import { animate, newProject } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { exportClip, preview, png } from "../src/export.js";
import { Raster } from "../src/pixels.js";

test("Fast preview PNGs preserve every RGBA pixel and leave export encoding unchanged", () => {
  const image = new Raster(80, 60);
  for (let i = 0; i < image.data.length; i++)
    image.data[i] = [0, 0xff1199ee, 0x80665544, 0xff00cafe][Math.floor(i / 7) % 4];
  const before = image.data.slice();
  const encoded = png(image, "preview");
  const raw = PNG.sync.read(encoded);
  assert.equal(raw.width, 80);
  assert.equal(raw.height, 60);
  raw.data.forEach((v, i) => assert.equal(v, (before[i >>> 2] >>> (8 * (i % 4))) & 255));
  assert.deepEqual(png(image), PNG.sync.write({ width: image.w, height: image.h, data: raw.data } as PNG));
  assert.deepEqual(image.data, before);
});

test("lossless RGBA frames, sheet offsets, GIF timings, onion preview, self-contained player", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pixel-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const p = newProject({
    id: "pix",
    width: 4,
    height: 3,
    palette: { r: "dd2233" },
    layers: [{ name: "eye", ops: ["dot r 0 0"] }],
  });
  animate(p, "blink", {
    durations: [50, 150, 100],
    tracks: {
      eye: [
        [0, 0],
        [1, 0],
        [2, 0],
      ],
    },
  });
  const { path } = exportClip(store, p, "blink");
  const read = (file: string) => readFileSync(join(path, file));
  const sheet = PNG.sync.read(read("sheet.png"));
  const metadata = JSON.parse(read("sheet.json").toString());
  assert.deepEqual(metadata.frames[2], { file: "002.png", x: 0, y: 3, w: 4, h: 3, ms: 100 });
  assert.equal(sheet.data.readUInt32BE((3 * 8 + 2) * 4), 0xdd2233ff);
  const gif = new GifReader(read("animation.gif"));
  assert.equal(gif.numFrames(), 3);
  assert.equal(gif.loopCount(), 0);
  for (let i = 0; i < 3; i++) {
    const raw = PNG.sync.read(read("frames/" + metadata.frames[i].file)).data;
    const decoded = Buffer.alloc(raw.length);
    gif.decodeAndBlitFrameRGBA(i, decoded);
    assert.deepEqual(decoded, raw);
    assert.equal(gif.frameInfo(i).delay * 10, p.animations.blink.durations[i]);
    assert.equal(gif.frameInfo(i).disposal, 2);
  }
  assert.ok(read("index.html").toString().includes(read("sheet.png").toString("base64")));
  const im = PNG.sync.read(
    preview(new Renderer(store.load), p, "blink", [1], { onion: true, scale: 1 }).image,
  );
  assert.equal(im.data.readUInt32BE(0), 0xc05977ff);
  assert.equal(im.data.readUInt32BE(8), 0x49aab3ff);
});
