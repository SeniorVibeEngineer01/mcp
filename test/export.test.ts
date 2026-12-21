import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { GifReader } from "omggif";
import { PNG } from "pngjs";
import { verifyFiles } from "../bench/files.js";
import { Store } from "../src/store.js";
import { animate, newProject } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { exportClip, preview } from "../src/export.js";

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
  const verify = () =>
    verifyFiles(path, new Renderer(store.load).all(p, "blink"), p.animations.blink.durations);
  verify();
  const original = read("index.html");
  writeFileSync(
    join(path, "index.html"),
    original.toString().replace("times=[50,150,100]", "times=[50,100,150]"),
  );
  assert.throws(verify, /timing/);
  writeFileSync(join(path, "index.html"), original);
  writeFileSync(join(path, "frames", "002.png"), read("frames/001.png"));
  assert.throws(verify, /mismatch at frame 2/);
});
