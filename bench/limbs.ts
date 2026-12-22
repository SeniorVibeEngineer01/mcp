import { strict as check } from "node:assert";
import { motion } from "../src/motion.js";
import { clip, included, type Project } from "../src/model.js";
import type { Renderer } from "../src/render.js";

export const limbInstructions = `Echter Pixelart-MCP-Bewegungstest. Nur über MCP pixelart, keine Shell oder Dateien. Arbeite effizient. Entwirf eigenständige, hochwertige Pixel-Art, klare Silhouetten, konturierte Schatten und Licht von links oben. Nutze das Werkzeug rig und für JEDEN geforderten Clip animate mit targets für alle vier Gliedmaßen. Arm- und Beinebenen werden für diese Clips vom Rig gezeichnet. Verknüpfe Schulter/Hüfte mit deckenden Körperpixeln, setze die nahen Glieder vor und die fernen hinter den Körper. Zeichne passende Stiefel/Pfoten und Handschuhe per tip. Variiere Gelenkwinkel natürlich. Knie und Ellbogen dürfen nicht umklappen. Achte auf Massenverlagerung und gegenläufigen Armschwung. Prüfe jede geforderte Animation mit preview mit und ohne skeleton und analyze. Behebe unreachable, detached, grip, below, slip und abgeschnittene Pixel; prüfe erneut. Exportiere alle geforderten Clips mit export. Kurzes deutsches Qualitätsurteil.\n`;

export const limbTasks = [
  {
    project: "runner",
    width: 64,
    height: 64,
    clips: { idle: 6, walk: 12 },
    extra:
      " Verwende rig rest für die vollständige Grundpose. Vermeide dauerhaft gebeugte Knie, nutze auch beinah gestreckte Stützbeine. Achte auf einen lesbaren Abstand zwischen den Füßen im Stand.",
    prompt:
      "Lege runner an, eine sportliche Botin im Profil nach rechts mit kupferrotem Zopf, markantem Gesicht, türkiser Kurzjacke, heller Tasche, dunklen Hosen und gelben Laufschuhen. Boden y=55, Hüfte um (30,39), Beinsegmente je 8 px, Breite 5, Schuhe 5 Pixel hoch. Reserviere je eine Ebene je Arm und Bein. Gehe so ins Detail wie bei einem professionellen Spielsprite. idle (6 Bilder, Atem, Blinzeln, Gewichtsverlagerung, beide Füße fest, advanceX 0), walk (12 Bilder, advanceX 2, mindestens ein Fuß am Boden in jedem Bild). ground angeben. Bei Kontakt jeden Schritt den Fuß genau 2 px nach links setzen, z.B. x=35 bis 25, zweites Bein sechs Frames versetzt, Fuß beim Rückholen anheben. Schulter und Hüfte mit dem Körper mitbewegen. Exportiere idle und walk.",
  },
  {
    project: "runner",
    width: 64,
    height: 64,
    clips: { sprint: 12, jump: 12 },
    extra:
      " Ändere keine früheren Clips oder Ebenen. Beide Schuhe und Hände in der Flugphase gut unterscheidbar halten. Im Sprint genau zwei Flugphasen von je zwei Bildern. Knie beim Sprint nicht über die Hüfte heben.",
    prompt:
      "Öffne runner mit inspect. Zwei NEUE Clips mit ground.y=55. sprint (12 Bilder, advanceX 3, 4 Bodenbilder je Fuß sechs Frames versetzt, zwei kurze Flugphasen, angewinkelte Arme, deutliche Rückführung der Ferse, Vorneigung). jump (12 Bilder, advanceX 0, beidfüßiger Sprung aus dem Stand mit sichtbarer Hocke, Streckung, Flug, Landung und Abfedern, keine Fußverschiebung am Boden). Die ganze Figur samt Hüfte, Kopf und Kleidung folgt dem Sprung. Exportiere sprint und jump.",
  },
  {
    project: "runner",
    width: 64,
    height: 64,
    clips: { signal: 12 },
    extra:
      ' Setze nur auf der Laternen-Ebene onlyIn:["signal"]. Nutze keine tracks für diese Ebene. Bestehende Clips und Grundpose müssen pixelgleich bleiben.',
    prompt:
      "Öffne runner. Füge eine kleine leuchtende gelb-orange Signallaterne als eigene Ebene mit Drehpunkt am Griff hinzu. Binde sie über rig held an die vordere Hand. Animiere signal (12 Bilder, ground.y=55, advanceX 0). In einem flüssigen Bogen zur Seite und nach oben heben, kurz präsentieren, langsam zurückführen. Sichtbarer Ellbogenknick und gegenläufige Ausgleichsbewegung des freien Arms, beide Füße fest. Laterne stets in der Hand, Gesicht gut sichtbar. Exportiere signal.",
  },
  {
    project: "lynx",
    width: 48,
    height: 48,
    clips: { trot: 8, leap: 12 },
    extra:
      " Nenne die vier Beine fore_near, fore_far, hind_near und hind_far. Beim Trab jeweils fore_near und hind_far gemeinsam am Boden, die anderen beiden gleichzeitig in der Luft, dann umgekehrt. Pfoten im Sprung klar trennen.",
    prompt:
      "Erstelle lynx, einen getupften goldbraunen Luchs mit Pinselohren, cremefarbener Brust und kurzem Schwanz im Profil nach links. Vier getrennte Bein-Layer mit geeignetem gegensätzlichem Knick für Vorder- und Hinterläufe. Boden y=39, Pfoten mit eigener Pixelzeichnung. Animiere trot (8 Bilder, diagonale Beinpaare im Trab mit je vier versetzten Kontaktbildern, advanceX -2, Pfoten bei Kontakt je Bild 2 px nach rechts, durchgehend Bodenstütze) und leap (12 Bilder, advanceX 0, aus dem Stand ducken, abstoßen, Flugphase, weich landen, Schwanz balanciert, während aufeinanderfolgender Bodenkontakte stationäre Pfoten). ground angeben. Exportiere trot und leap.",
  },
] as const;

export function limbPrompt(task: (typeof limbTasks)[number]) {
  return (
    limbInstructions +
    `Leinwand exakt ${task.width} × ${task.height} Pixel. Erstelle und exportiere ausschließlich diese Clips mit exakt diesen Namen und Bildzahlen: ${JSON.stringify(task.clips)}. ` +
    task.prompt +
    task.extra +
    " Alle vier Gliedmaßen müssen in base mit rig rest vollständig sein. Prüfe mit analyze auch abrupt (mehr als 90 Grad pro Bild) und folded (Hand/Fuß zu nah an der Wurzel). Beide müssen leer bleiben. Führe Hand oder Fuß mit genug Abstand in einem Bogen um die Schulter bzw. Hüfte. Prüfe auch den Übergang von Ende zu Anfang. Pro Fuß ein zusammenhängendes Kontaktintervall. Prüfe alle geforderten Clips immer mit und ohne Skelett."
  );
}

export function verifyMotion(renderer: Renderer, p: Project, key: string) {
  const a = clip(p, key),
    report = motion(renderer, p, key);
  check.ok(report && a.ground && a.targets, "Missing rig or ground for " + key);
  const keys = Object.keys(a.targets);
  const legs = keys.filter((k) => p.rig![k].kind === "leg");
  check.equal(keys.length, 4, "Expected four articulated limbs");
  check.equal(legs.length, p.id === "lynx" ? 4 : 2);
  const speed: Record<string, number> = { walk: 2, sprint: 3, trot: -2 };
  check.equal(a.ground.advanceX, speed[key] ?? 0, "Ground speed");
  check.equal(a.ground.y, p.id === "lynx" ? 39 : 55, "Ground height");
  const total = a.durations.length;
  const starts = (indices: number[]) => indices.filter((i) => !indices.includes((i + total - 1) % total));
  for (const k of keys) {
    check.ok(p.animations.base.targets?.[k], "Missing rest pose for " + k);
    const limb: (typeof report.limbs)[string] = report.limbs[k];
    for (const field of [
      "unreachable",
      "detached",
      "grip",
      "hidden",
      "below",
      "slip",
      "abrupt",
      "folded",
    ] as const)
      check.deepEqual(limb[field], [], key + " " + k + " " + field + " " + limb[field]);
  }
  for (const k of legs) {
    const n: number = report.limbs[k].contacts.length;
    check.ok(n >= 2, "Missing stance on " + k);
    if (["idle", "signal"].includes(key)) check.equal(n, a.durations.length, "Feet must stay planted");
    else check.equal(starts(report.limbs[k].contacts).length, 1, "Expected a single stance on " + k);
    if (key === "sprint" || key === "trot") check.equal(n, 4, "Expected 4 contact frames on " + k);
  }
  if (["sprint", "jump", "leap"].includes(key)) check.ok(report.airborne!.length >= 2, "Missing flight");
  else check.equal(report.airborne!.length, 0, "Missing support");
  if (key === "sprint") {
    const phases = starts(report.airborne!);
    check.equal(phases.length, 2);
    check.equal(phases[1] - phases[0], 6);
  }
  if (key === "trot") {
    const { fore_near, fore_far, hind_near, hind_far } = report.limbs;
    check.deepEqual(fore_near.contacts, hind_far.contacts);
    check.deepEqual(fore_far.contacts, hind_near.contacts);
  }
  if (key === "signal")
    check.ok(
      keys.some((k) => {
        const def = p.rig![k];
        const prop = p.layers.find((l) => l.name === def.held);
        return def.kind === "arm" && prop && included(prop, key);
      }),
      "Missing attached lantern",
    );
  return report;
}
