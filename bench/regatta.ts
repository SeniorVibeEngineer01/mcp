import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { GifReader } from "omggif";
import { PNG } from "pngjs";

export const regattaPrompt =
  "Erstelle mit pixelart eine Pixel-Art-Regatta auf dunklem Wasser (96 × 48 Pixel, 30 Bilder à 100 ms). Oben fährt ein Boot mit rotem Segel gleichmäßig von links nach rechts, unten eins mit blauem Segel umgekehrt. Die Segel bleiben vollständig in ihrer Bildhälfte. Ihre Mittelpunkte fahren von einem äußeren Bildviertel ins gegenüberliegende. Verwende #FF4040 und #4090FF ausschließlich für die jeweiligen Segel, mit je mindestens 12 Pixeln dieser Farbe pro Bild. Prüfe das Ergebnis und exportiere zum Schluss die ganze Szene als PNG-Folge, GIF und HTML. Nutze nur pixelart.";

// The oracle sees only decoded output. It knows nothing about actors, keyframes or the renderer.
type Frame = Pick<PNG, "width" | "height" | "data">;
export function sailTrack(frames: Frame[], lane: "red" | "blue") {
  const red = lane === "red";
  const samples = frames.map(({ data, width, height }) => {
    let count = 0,
      sumX = 0,
      outside = 0;
    for (let i = 0; i < width * height; i++) {
      if (data.readUInt32BE(i * 4) !== (red ? 0xff4040ff : 0x4090ffff)) continue;
      const x = i % width;
      if (i < (width * height) / 2 !== red) outside++;
      count++;
      sumX += x;
    }
    return { count, outside, x: count ? sumX / count : null };
  });
  const start = samples[0]?.x;
  const end = samples.at(-1)?.x;
  const visible = samples.length === 30 && samples.every((s) => s.count >= 12 && !s.outside);
  const crossing = start != null && end != null && (red ? start < 24 && end >= 72 : start >= 72 && end < 24);
  // One pixel of raster rounding is allowed, but never a reversal or a frozen frame.
  const uniform =
    crossing &&
    samples.every(({ x }, i) => {
      const prev = samples[i - 1]?.x;
      return (
        x !== null &&
        Math.abs(x - (start + ((end - start) * i) / 29)) <= 1 &&
        (!i || (prev != null && (red ? x > prev : x < prev)))
      );
    });
  return { visible, crossing, uniform, samples };
}

export function verifyRegatta(out: { path: string; reviewed: boolean } | undefined) {
  if (!out) throw Error("No scene export");
  const read = (file: string) => readFileSync(join(out.path, file));
  const names = readdirSync(join(out.path, "frames"))
    .filter((n) => n.endsWith(".png"))
    .sort();
  const frames = names.map((name) => PNG.sync.read(read(join("frames", name))));
  const gif = new GifReader(read("animation.gif"));
  const red = sailTrack(frames, "red");
  const blue = sailTrack(frames, "blue");
  const size = frames.length === 30 && frames.every((f) => f.width === 96 && f.height === 48);
  const matchingGif = size && gif.width === 96 && gif.height === 48 && gif.numFrames() === 30;
  return {
    checks: {
      reviewed: out.reviewed,
      html: read("index.html").includes("data:image/png;base64," + read("sheet.png").toString("base64")),
      size,
      timing: matchingGif && frames.every((_, i) => gif.frameInfo(i).delay === 10),
      pixels:
        matchingGif &&
        frames.every(({ data }, i) => {
          const buf = Buffer.alloc(data.length);
          gif.decodeAndBlitFrameRGBA(i, buf);
          return data.equals(buf);
        }),
      redVisible: red.visible,
      blueVisible: blue.visible,
      redCrossing: red.crossing,
      blueCrossing: blue.crossing,
      redUniform: red.uniform,
      blueUniform: blue.uniform,
    },
    red: red.samples,
    blue: blue.samples,
  };
}
