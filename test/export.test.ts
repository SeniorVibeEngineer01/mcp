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
import { core } from "../src/core.js";

test("GIF survives LZW resets at the palette limit, including a transparent final frame", () => {
  const image = new Raster(256, 128);
  let state = 17;
  for (let i = 0; i < image.data.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const r = state >>> 24;
    image.data[i] = r ? 0xff000000 | r : 0;
  }
  const blank = new Raster(256, 128);
  const frames = [image, blank].map((image, i) => ({ image, delay: i ? 130 : 70, dispose: 2 }));
  const gif = new GifReader(core.gif(frames));
  for (const [i, f] of frames.entries()) {
    const actual = Buffer.alloc(f.image.data.byteLength);
    gif.decodeAndBlitFrameRGBA(i, actual);
    for (let k = 0; k < f.image.data.length; k++) assert.equal(actual.readUInt32LE(4 * k), f.image.data[k]);
    assert.equal(gif.frameInfo(i).delay * 10, f.delay);
  }
  blank.set(0, 0, 0xff00ff00);
  assert.throws(() => core.gif(frames), /255 opaque/);
});

test("PNG filters match an independent encoder across shrinking, empty and repeated ink spans", () => {
  for (const width of [1, 2, 7, 64, 257]) {
    const image = new Raster(width, 10);
    for (const y of [0, 1, 3, 5, 6, 8]) {
      const start = y < 2 ? 0 : y === 3 ? width - 1 : Math.floor(width / 2);
      const end = y === 8 ? width : start + 1;
      for (let x = start; x < end; x++) image.set(x, y, (0xff102080 + x) >>> 0);
    }
    image.data.fill(0xff1099ff, 7 * width, 8 * width);
    const data = Buffer.alloc(image.data.byteLength);
    image.data.forEach((value, i) => data.writeUInt32LE(value, 4 * i));
    const encoded = png(image);
    assert.deepEqual(encoded, PNG.sync.write({ width, height: image.h, data } as PNG));
    assert.deepEqual(PNG.sync.read(encoded).data, data);
  }
});

test("GIF dictionary reuse keeps long runs, palette collisions and erasure independent between frames", () => {
  const art = new Raster(181, 113);
  const other = new Raster(181, 113);
  for (let i = 0; i < art.data.length; i++) {
    const color = ((i * 43) ^ (i >>> 4)) % 31;
    art.data[i] = color ? 0xff000000 + color * 65536 : 0;
  }
  other.data.fill(0xff000000, 80, 9000);
  const frames = [other, art, new Raster(181, 113), art, other];
  const reader = new GifReader(
    core.gif(frames.map((image, i) => ({ image, delay: (i + 2) * 10, dispose: 2 }))),
  );
  for (const [i, image] of frames.entries()) {
    const bytes = Buffer.alloc(image.data.byteLength);
    reader.decodeAndBlitFrameRGBA(i, bytes);
    assert.equal(reader.frameInfo(i).delay, i + 2);
    for (let j = 0; j < image.data.length; j++) assert.equal(bytes.readUInt32LE(j * 4), image.data[j]);
  }
});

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
