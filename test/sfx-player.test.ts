import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";
import { player, type PlayerData } from "../src/sfx/player.js";
import { wav } from "../src/music/audio.js";

const sample: PlayerData = {
  title: "Bach & Wald",
  durationMs: 2000,
  loop: true,
  peakDbfs: -2,
  rmsDbfs: -13.5,
  download: true,
  tracks: [{ label: "Fluss & Bäume", file: "stems/Wasser links.wav" }],
  peaks: Array.from({ length: 480 }, (_, i) => Math.abs(Math.sin(i / 23))),
  events: [
    { id: "Landung", kind: "splash", atMs: 870, durationMs: 450, pan: 0.25, bed: false },
    { id: "Nacht", kind: "forest", atMs: 0, durationMs: 2000, pan: 0, bed: true },
    { id: "Ufer", kind: "swim", atMs: 1900, durationMs: 260, pan: -0.4, bed: false },
  ],
};

test("SFX viewer escapes labels, keeps downloads local and distinguishes a preview from an export", () => {
  const text = '</title><script>alert("Hi")</script>';
  const html = player({ ...sample, title: text, events: [{ ...sample.events[0], id: text, kind: text }] });
  assert.ok(!html.includes(text) && html.includes("&lt;/title&gt;"));
  assert.ok(html.includes('href="stems/Wasser%20links.wav"') && html.includes("Fluss &amp; Bäume"));
  assert.ok(html.includes('href="project.json"') && html.includes('href="events.json"'));
  for (const file of ["../out.wav", "javascript:play.wav", "//host/out.wav", "bad.exe"])
    assert.throws(() => player({ ...sample, tracks: [{ label: "unsafe", file }] }), /relative/);
  const review = player({ ...sample, download: false });
  assert.ok(review.includes('src="sound.wav"'));
  assert.deepEqual(review.match(/href="[^"]+"/g), ['href="sound.wav"']);
  assert.ok(!review.includes('id="screen"'));
});

const browserPath = [
  process.env.CHROME_PATH,
  chromium.executablePath(),
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].find((p) => p && existsSync(p));

test(
  "SFX player seeks overlapping sounds, scrubs uneven sprite frames and supports audio-only playback offline",
  { skip: browserPath ? false : "Set CHROME_PATH for the browser test", timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "sfx-player-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const sheet = new PNG({ width: 4, height: 4 });
    sheet.data.set([0, 140, 220, 255], 0);
    sheet.data.set([250, 60, 20, 255], 3 * 4);
    sheet.data.set([75, 185, 120, 255], 8 * 4);
    writeFileSync(join(dir, "sheet.png"), PNG.sync.write(sheet));
    const signal = Float32Array.from({ length: 96000 }, (_, i) => 0.05 * Math.sin(i / 32));
    writeFileSync(join(dir, "sound.wav"), wav({ left: signal, right: signal }));
    const events = [
      ...sample.events,
      ...Array.from({ length: 100 }, (_, i) => ({
        ...sample.events[0],
        id: "Schritt" + i,
        kind: "step_grass",
        atMs: i * 20,
        durationMs: 20,
      })),
    ];
    writeFileSync(
      join(dir, "index.html"),
      player({
        ...sample,
        events,
        preview: { width: 2, height: 2, durations: [110, 760, 130], columns: 2, png: "sheet.png" },
      }),
    );
    writeFileSync(join(dir, "review.html"), player({ ...sample, download: false, loop: false }));
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(pathToFileURL(join(dir, "index.html")).href);
    await page.waitForFunction(
      () =>
        document.querySelector("audio")?.duration === 2 &&
        document.querySelector("#frame")?.textContent === "1 / 3",
    );
    const at = () => page.locator("audio").evaluate((a) => (a as HTMLAudioElement).currentTime);
    // On file URLs Chromium disallows getImageData for a separately loaded PNG.
    await page.addStyleTag({ content: "#screen{background:rgb(10,20,30)}" });
    const pixels = async () => {
      const { width, height, data } = PNG.sync.read(await page.locator("#screen").screenshot());
      return [0.25, 0.75].flatMap((x) => {
        const start = (Math.floor(height / 4) * width + Math.floor(x * width)) * 4;
        return [...data.subarray(start, start + 3)];
      });
    };
    assert.deepEqual(await pixels(), [0, 140, 220, 10, 20, 30]);
    assert.equal(await page.locator('button[data-ms="1900"]').first().getAttribute("aria-current"), "true");
    await page.click("#prev");
    assert.equal(await at(), 1.87);
    assert.deepEqual(await pixels(), [75, 185, 120, 10, 20, 30]);
    await page.click("#next");
    await page.click("#next");
    assert.equal(await at(), 0.11);
    assert.deepEqual(await pixels(), [10, 20, 30, 250, 60, 20]);
    await page.fill("#search", "Wasserspritzer");
    assert.equal(await page.locator("nav button:visible").count(), 1);
    await page.click("nav button:visible");
    assert.equal(await at(), 0.87);
    assert.equal(await page.textContent("#frame"), "3 / 3");
    await page.locator("#seek").evaluate((el) => {
      (el as HTMLInputElement).value = "869";
      el.dispatchEvent(new Event("input"));
    });
    assert.equal(await page.textContent("#frame"), "2 / 3");
    await page.setViewportSize({ width: 360, height: 720 });
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.goto(pathToFileURL(join(dir, "review.html")).href);
    await page.click("#play");
    await page.waitForFunction(() => (document.querySelector("audio")?.currentTime ?? 0) > 0.05);
    await page.click("#play");
    await page.waitForFunction(() => document.querySelector("#play")?.textContent === "Start");
    assert.deepEqual(errors, []);
  },
);
