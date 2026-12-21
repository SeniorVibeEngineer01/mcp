import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { Store } from "../src/store.js";
import { animate, newProject } from "../src/model.js";
import { exportClip } from "../src/export.js";
import { gallery, study } from "../bench/gallery.js";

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
  "offline player advances frames and supports scrubbing, pause, keyboard and zoom",
  { skip: browserPath ? false : "Set CHROME_PATH for the browser test", timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pixel-viewer-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const store = new Store(dir);
    const p = newProject({
      id: "light",
      width: 32,
      height: 32,
      palette: { r: "dd2233" },
      layers: [{ name: "lamp", ops: ["dot r 0 0"] }],
    });
    animate(p, "blink", {
      durations: [100, 100, 100],
      tracks: {
        lamp: [
          [0, 0],
          [1, 0],
          [2, 0],
        ],
      },
    });
    const { path } = exportClip(store, p, "blink");
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(pathToFileURL(join(path, "index.html")).href);
    await page.waitForFunction(() => document.querySelector("output")?.textContent === "2 / 3");
    await page.click("#play");
    assert.equal(await page.textContent("#play"), "Start");
    await page.locator("nav button").first().click();
    await page.click("#next");
    assert.equal(await page.textContent("output"), "2 / 3");
    assert.deepEqual(
      await page
        .locator("#screen")
        .evaluate((el) =>
          Array.from((el as HTMLCanvasElement).getContext("2d")!.getImageData(0, 0, 2, 1).data),
        ),
      [0, 0, 0, 0, 221, 34, 51, 255],
    );
    await page.keyboard.press("ArrowLeft");
    assert.equal(await page.textContent("output"), "1 / 3");
    await page.selectOption("#zoom", "4");
    assert.equal((await page.locator("#screen").boundingBox())?.width, 128);
    await page.selectOption("#speed", "2");
    await page.setViewportSize({ width: 360, height: 720 });
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  },
);

test(
  "offline motion gallery keeps both sides in sync, switches joints and displays support",
  { skip: browserPath ? false : "Set CHROME_PATH for the browser test", timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pixel-review-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const p = newProject({
      id: "puppet",
      width: 32,
      height: 32,
      palette: { A: "ffd6f2" },
      layers: [
        { name: "trunk", ops: ["box A 8 4 6 10"] },
        { name: "foot", ops: [] },
      ],
    });
    p.rig = {
      foot: {
        kind: "leg",
        parent: "trunk",
        root: [10, 12],
        upper: 5,
        lower: 5,
        bend: "right",
        width: 3,
        colors: "AAAA",
      },
    };
    animate(p, "hop", {
      durations: [90, 80],
      targets: {
        foot: [
          [10, 22],
          [10, 19],
        ],
      },
      ground: { y: 23 },
    });
    const file = join(dir, "review.html");
    writeFileSync(
      file,
      gallery([
        study("Beispiele", "Sprung", "Heben", p, "hop"),
        study("Vergleich", "Test", "Boden", p, "hop", [p, "hop"]),
      ]),
    );
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => document.querySelector("#support")?.textContent === "Flugphase");
    await page.locator("#strip button").first().click();
    assert.equal(await page.textContent("#support"), "1 × Bodenkontakt");
    const frames = page.locator("#stage img");
    assert.equal(await frames.count(), 2);
    const src = () => frames.evaluateAll((images) => images.map((img) => img.getAttribute("src")));
    const original = await src();
    await page.click("#bones");
    assert.notDeepEqual(await src(), original);
    await page.keyboard.press("ArrowRight");
    const next = await src();
    assert.equal(next[0], next[1]);
    assert.equal(await page.textContent("#support"), "Flugphase");
    await page.keyboard.press("ArrowRight");
    assert.notDeepEqual(await src(), next);
    await page.setViewportSize({ width: 360, height: 720 });
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.locator("#clips button").first().click();
    assert.equal(await frames.count(), 1);
    const exported = exportClip(new Store(dir), p, "hop");
    await page.goto(pathToFileURL(join(exported.path, "index.html")).href);
    await page.click("#play");
    await page.locator("nav button").first().click();
    const rendered = () => page.locator("#screen").evaluate((el) => (el as HTMLCanvasElement).toDataURL());
    const plain = await rendered();
    await page.click("#bones");
    assert.notEqual(await rendered(), plain);
    await page.click("#bones");
    assert.equal(await rendered(), plain);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  },
);
