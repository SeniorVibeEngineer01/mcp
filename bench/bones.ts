import { strict as check } from "node:assert";
import { clip, type Project } from "../src/model.js";
import { joints } from "../src/limbs.js";
import { motion } from "../src/motion.js";
import type { Renderer } from "../src/render.js";

export const boneTasks = [
  {
    project: "pilot",
    width: 64,
    height: 64,
    clips: { walk: 12, wave: 12 },
    required: ["rig", "gait", "save_pose", "animate"],
    prompt:
      "Zeichne pilot, eine eigenständige Pilotin im Profil nach rechts mit großer Fliegerbrille, ockergelber Jacke, rotem Schal, dunklen Stiefeln und Handschuhen. Leinwand 64 × 64. Hüfte um (30,39), Beinsegmente je 8, Arme je 7, Boden 55. Gestalte Gesicht und Stoff in mehreren Farbstufen. Verwende gait für walk mit advanceX 2, 12 Bildern, root pelvis und torso spine. Speichere die Grundpose mit save_pose. Animiere wave über animate mit keys, 12 Bilder und Standfüßen auf y=55, advanceX 0. Hebe eine Hand in einem klaren Bogen über Schulterhöhe und winke. Nutze dafür mindestens eine eigene sparse FK- oder IK-Kurve für den Arm, eine Bewegung der Wirbelsäule und durchgängige locks für beide Beine. Gesicht lesbar halten. Exportiere nur walk und wave.",
  },
  {
    project: "scout",
    width: 48,
    height: 48,
    clips: { walk: 12 },
    required: ["rig", "retarget"],
    prompt:
      "Lies pilot mit inspect. Zeichne einen zweiten Charakter scout auf 48 × 48, einen kleinen Waldläufer mit grüner Kapuze, Feder und Lederstiefeln, nach rechts. Gleiche Knochen- und Gliedmaßennamen wie pilot, andere Proportionen. Hüfte ca. (23,29), Beinsegmente je 6, Arme je 5, Boden y=41. Übertrage pilot/walk auf scout/walk mit retarget, scale 0.75, ground y=41 advanceX=1, Timing und alle 12 Bilder übernehmen. Prüfe danach mit analyze und beiden Vorschauen. Korrigiere falls nötig mit animate keys. Exportiere nur scout/walk.",
  },
] as const;

export const boneInstructions =
  "Praxistest für Pixelart. Ausschließlich MCP pixelart, keine Dateien, Shell oder Subagenten. Lege über rig eine Knochenhierarchie mit pelvis, Kind spine (trägt Körper), dessen Kind neck (trägt Kopf) und einem nachschwingenden Zubehörknochen mit lag an. Verwende mindestens ein Winkel-limit an der Wirbelsäule. Verwende vier eigene Gliedmaßenebenen, passende tip-Raster, rest für die Grundpose. Befestige Ansätze am deckenden Körper. Für jeden geforderten Clip brauche ich preview normal und mit skeleton, analyze und export. Korrigiere insbesondere clipped, unreachable, abrupt, folded, detached, lockMiss, below und slip. Vorübergehende Verdeckungen im Profil sind erlaubt. Kurzes Qualitätsurteil. ";

export function verifyBones(r: Renderer, p: Project, k: string) {
  const a = clip(p, k),
    stats = motion(r, p, k);
  check.ok(stats && a.keys && a.ground, "Need keyed skeleton and floor");
  check.equal(p.bones?.spine?.parent, "pelvis");
  check.equal(p.bones?.neck?.parent, "spine");
  check.ok(p.bones?.spine?.limit);
  check.ok(Object.values(p.bones!).some((b) => b.lag && b.layers?.length));
  const names = Object.keys(stats.limbs);
  check.equal(names.length, 4);
  check.equal(names.filter((name) => p.rig![name].kind === "leg").length, 2);
  check.deepEqual(stats.boneLimits, {});
  check.equal(a.ground.y, p.id === "pilot" ? 55 : 41);
  check.equal(a.ground.advanceX, k === "wave" ? 0 : p.id === "pilot" ? 2 : 1);
  check.deepEqual(stats.airborne, []);
  const poses = a.durations.map((_, i) => joints(p, k, i));
  for (const [name, limb] of Object.entries(stats.limbs)) {
    check.ok(p.animations.base.targets?.[name], "Missing rest pose for " + name);
    if (p.rig![name].kind === "leg") {
      check.ok(a.keys.locks?.[name]?.length, "Missing planted foot: " + name);
      check.equal(limb.contacts.length, k === "wave" ? 12 : 6);
      check.ok(
        limb.contacts.every((i) => poses[i].limbs.get(name)?.locked),
        "Unlocked stance: " + name,
      );
    }
    for (const field of [
      "unreachable",
      "limited",
      "detached",
      "hidden",
      "grip",
      "lockMiss",
      "slip",
      "below",
      "abrupt",
      "folded",
    ] as const)
      check.deepEqual(limb[field], [], k + " " + name + " " + field + " " + limb[field]);
  }
  if (k === "wave") {
    check.ok(Object.keys(p.poses ?? {}).length > 0);
    check.ok(new Set(poses.map((s) => JSON.stringify(s.bones.get("spine")!.local))).size > 1, "Static torso");
    check.ok(
      names.some((name) => {
        if (p.rig![name].kind !== "arm") return false;
        const path = a.keys!.fk?.[name] ?? a.keys!.ik?.[name];
        if (!path || path.length < 2) return false;
        const arms = poses.map((s) => s.limbs.get(name)!);
        const high = arms.filter(
          (arm, i) => arm.end[1] < arm.root[1] && !stats.limbs[name].occluded.includes(i),
        );
        return (
          arms.some((arm) => arm.end[1] > arm.root[1]) && new Set(high.map((arm) => arm.end.join())).size >= 2
        );
      }),
      "The waving hand must move visibly above the shoulder",
    );
  }
  return stats;
}
