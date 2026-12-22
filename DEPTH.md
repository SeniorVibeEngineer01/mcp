# Tiefe für Pixel-Skelette

Die Figur bleibt eine Pixelzeichnung. In der orthografischen Ansicht zeigt positives Z zur Kamera. Die Tiefe wird wie X und Y in Pixeln gemessen. Ein zehn Pixel langer Unterarm mit sechs Pixeln Tiefenunterschied erscheint acht Pixel lang. Gleiche Z-Werte verschieben den ganzen Arm ohne Verkürzung. Es gibt keine automatische Kameradrehung oder Vergrößerung naher Objekte.

## Erste Bewegung

Führe die ersten beiden Schritte aus [BONES.md](BONES.md) aus. Mit diesem `animate`-Aufruf kommt der hintere Arm des Roboters vor den Körper und geht wieder zurück.

```json
{
  "project": "robo", "animation": "reach", "frames": 12, "ms": 80,
  "keys": {
    "interpolation": "smooth",
    "fk": {"farArm": [[0, 20, 20], [6, 70, 25]]},
    "depth": {"farArm": [[0, -2, -2, -2], [6, -2, 1, 6]]}
  }
}
```

- `keys.depth` enthält pro Gliedmaße `[Bild, Ansatz-Z, Gelenk-Z, Ende-Z]` relativ zum steuernden Knochen. Die Werte ersetzen `rig.limbs.<Name>.z`, ein optionales Tripel für die Ruhepose. Dezimalstellen sind erlaubt. `[]` entfernt eine Kurve.
- `keys.boneZ` enthält pro Knochen `[Bild, Z-Versatz]`. Der Versatz addiert sich zu `bones.<Name>.z` und zur Tiefe der Eltern. Wie bei der XY-Hierarchie aktivieren `keys` die Bindung im Clip. Die Zeitsteuerung folgt `keys.interpolation` einschließlich des Schleifenübergangs.
- FK bestimmt die Winkel in der Bildebene. Für IK bleiben die Ziele absolute Bildkoordinaten. Je stärker die Verkürzung, desto kleiner der erreichbare Bereich. `articulation.upper/lower` kürzen das jeweilige Segment vor der Projektion. Fixierte Füße und Griffe haben bei der IK Vorrang vor der gewünschten Verkürzung.
- `depthLimits` am Arm oder Bein begrenzt die Neigung aus der Bildebene mit `upper` und `lower` zwischen −90° und +90° und die räumliche Beugung mit `flex` zwischen 0° und 180°. Beispiel für einen Arm mit begrenzter Streckung und Beugung ist `{"upper":[-60,60],"lower":[-80,80],"flex":[5,145]}`. Die bisherigen `swing`- und `flex`-Grenzen in der Bildebene gelten weiter.

## Verdeckung und Kontrolle

Der Renderer vergleicht die Tiefe an jedem überlappenden Pixel. Hände, Schuhe und gehaltene Gegenstände folgen dem Endgelenk. `layer.z` verschiebt eine Ebene beim Zeichnen. Bei Gleichstand gewinnt die später gezeichnete Ebene. Der Bereich reicht von der ersten bis zur letzten beteiligten Ebene, einschließlich der gebundenen Ebenen, Gliedmaßen und ihrer Eltern. Dazwischen liegen gewöhnliche Ebenen bei Z = 0. Mit `z: 0` lässt sich eine weitere Ebene aufnehmen. Äußere Hintergründe und Vordergründe behalten ihre Position. Figuren in einer Szene werden jeweils intern sortiert.

`inspect` mit `animation` und `frame` zeigt unter `timeline.joints` die tatsächlichen Tiefen, Neigungen, räumlichen Beugungen und projizierten Längen. `analyze` und `review` melden betroffene Bilder in `motion.limbs`. `depthClamped` bedeutet begrenzte Neigung oder Segmentlänge, `projectionAdjusted` eine angepasste Projektion und `depthConflict` unvereinbare Winkelgrenzen. Prüfe bei `limited` und `unreachable` zusätzlich Winkel und Zielabstand. Vergleiche die Überdeckung in der Normalansicht mit dem Skelett.

`preview` mit `depth: true` zeigt die sichtbaren Ebenen in Falschfarben. Orange liegt vor der Nullebene, Blau dahinter und Weiß auf Z = 0. Dunkelgrau kennzeichnet Ebenen außerhalb der Sortierung. Die Ansicht blendet Effekte und abschließende Übermalungen aus. Kombiniere sie mit `skeleton: true` oder `layer`, um verdeckte Gliedmaßen zu prüfen. Für den Export zählt die normale Sichtkontrolle.

`save_pose`, `pose_plan`, `transition` und `retarget` übernehmen die Tiefenkanäle. Ohne Tiefenangaben bleibt die übliche 2D-Zeichnung erhalten.
