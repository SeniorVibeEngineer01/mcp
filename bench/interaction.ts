import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { GifReader } from "omggif";
import type { Store } from "../src/store.js";

export const interactionPrompt =
  "Technischer Test. Erstelle nur mit pixelart eine Pixel-Art-Szene auf einem nächtlichen Bahnsteig (128 × 64 Pixel, 21 Bilder à 100 ms). Zwei kleine Lieferroboter auf gleicher Höhe rollen aufeinander zu. Verwende dynamische Kollisionskörper gleicher Masse, anfangs 40 Pixel Abstand zwischen den Körperkanten und je 20 Pixel pro Sekunde. Nach einer Sekunde stoßen sie vollkommen elastisch zusammen und rollen auseinander. Der linke Roboter trägt eine rote Lampe (#FF4040), der rechte eine blaue (#4090FF). Eine ferne Parallaxenebene trägt einen hellen Stern (#FFEEAA). Halte diese drei Markierungen durchgehend sichtbar, jeweils fest montiert und die Farben exklusiv. Die Kamera fährt gleichmäßig 20 Pixel nach rechts, der Stern wandert dabei 5 Pixel nach links. Speichere einen benannten Projektstand und exportiere die geprüfte, geschützte Szene als HTML, GIF und PNG-Folge.";

type Output = { path: string; animation: string; reviewed: boolean };
type Call = { tool: string; project?: string; error: boolean; result?: Output[] };
function center(frame: PNG, color: number) {
  let sum = 0,
    n = 0;
  for (let i = 0; i < frame.width * frame.height; i++) {
    if (frame.data.readUInt32BE(4 * i) === color) {
      sum += i % frame.width;
      n++;
    }
  }
  return n ? sum / n : null;
}

// Equal masses exchange velocity. Two world pixels per frame before/after
// impact minus one camera pixel. Derive the reference directly from the brief.
export function verifyInteraction(store: Store, log: Call[]) {
  const exported = log
    .filter((c) => c.tool === "export" && !c.error)
    .flatMap((c) => (c.result ?? []).map((out) => ({ ...out, project: c.project })))
    .at(-1);
  if (!exported?.project) throw Error("Missing scene export");
  const { project, animation, path } = exported;
  const clip = store.load(project).animations[animation];
  const frames = readdirSync(join(path, "frames"))
    .filter((f) => f.endsWith(".png"))
    .sort()
    .map((f) => PNG.sync.read(readFileSync(join(path, "frames", f))));
  const gif = new GifReader(readFileSync(join(path, "animation.gif")));
  const html = readFileSync(join(path, "index.html"), "utf8");
  const bodies = (clip.actors ?? [])
    .filter((a) => a.body && (a.body.type ?? "dynamic") === "dynamic")
    .map((a) => {
      const { width, height } = store.load(a.project);
      const [x, y, w, h] = a.body!.box ?? [0, 0, width, height];
      return {
        left: a.x + (a.flip ? width - x - w : x),
        top: a.y + y,
        w,
        h,
        mass: a.body!.mass ?? 1,
        vx: a.body!.velocity?.[0],
        bounce: a.body!.restitution ?? 0,
      };
    })
    .sort((a, b) => a.left - b.left);
  const [a, b] = bodies;
  const trace = (color: number) => frames.map((f) => center(f, color));
  const red = trace(0xff4040ff),
    blue = trace(0x4090ffff),
    star = trace(0xffeeaaff);
  function follows(xs: (number | null)[], displacement: (i: number) => number, tolerance = 0.01) {
    const first = xs[0];
    return (
      xs.length === 21 &&
      first !== null &&
      xs.every((x, i) => x !== null && Math.abs(x - first - displacement(i)) <= tolerance)
    );
  }
  const trip = (i: number) => 2 * Math.min(i, 20 - i);
  return {
    checks: {
      size: frames.length === 21 && frames.every((f) => f.width === 128 && f.height === 64),
      output:
        exported.reviewed &&
        html.includes("data:image/png;base64,") &&
        gif.numFrames() === 21 &&
        frames.every((f, i) => {
          const decoded = Buffer.alloc(f.data.length);
          gif.decodeAndBlitFrameRGBA(i, decoded);
          return gif.frameInfo(i).delay === 10 && decoded.equals(f.data);
        }),
      protected: Boolean(store.archive.protected(project)[animation]),
      namedCheckpoint: store.archive.list(project).some((s) => s.kind === "manual" && !!s.label),
      dynamics:
        bodies.length === 2 &&
        a.mass === b.mass &&
        a.vx === 20 &&
        b.vx === -20 &&
        b.left - a.left - a.w === 40 &&
        a.top + a.h > b.top &&
        b.top + b.h > a.top &&
        Math.max(a.bounce, b.bounce) === 1,
      camera: !!clip.camera,
      red: follows(red, (i) => trip(i) - i),
      blue: follows(blue, (i) => -trip(i) - i),
      parallax: follows(star, (i) => -i / 4, 0.51),
    },
    red,
    blue,
    star,
  };
}
