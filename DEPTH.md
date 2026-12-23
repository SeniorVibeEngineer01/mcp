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

## Räumliche Ziele und Körpervolumen

`keys.ik3` gibt der Hand oder dem Fuß ein Ziel im Raum. Der Löser wählt dazu eine Ellenbogen- oder Knieposition. Für selbst gezeichnete Beugungen bleibt `keys.depth` mit `ik` oder `fk` verfügbar. Pro Gliedmaße kann nur eine dieser Steuerungen aktiv sein.

Die nächsten zwei Aufrufe erweitern den Roboter aus [BONES.md](BONES.md). `rig` ersetzt die Liste der Körpervolumen und die angegebene Armdefinition. Eine Kugel braucht den Mittelpunkt `a`. Eine Kapsel braucht zwei Endpunkte `a` und `b`. Die ersten beiden Koordinaten beziehen sich auf die Grundzeichnung. Die Tiefe liegt relativ zum angegebenen Knochen. Ohne `bone` bleibt das Volumen im Koordinatensystem der Figur stehen.

```json
{
  "project":"robo",
  "volumes":{
    "chest":{"bone":"spine","a":[23,20,0],"b":[23,25,0],"radius":3},
    "helmet":{"bone":"neck","a":[24,13,0],"radius":4}
  },
  "limbs":{
    "farArm":{"kind":"arm","parent":"body","socket":"spine","root":[27,20],"upper":6,"lower":6,"bend":"left","width":3,"colors":"AABC","tip":".A./ABA/.A.","pole":[1,1,0],"collisionRadius":1}
  }
}
```

`animate` setzt die Hand vor und hinter den Rumpf. Die Zeilen für `ik3` haben die Form `[Bild, X, Y, Z, optionaler Griffwinkel]`. X, Y und Z sind absolute Koordinaten im Sprite. Die Schlüssel dürfen dünn verteilt sein. Zwischen ihnen kann der Löser den Weg um ein Volumen biegen.

```json
{
  "project":"robo","animation":"around","frames":16,"ms":70,
  "keys":{
    "turn":{"pelvis":[[0,-8],[8,8]],"spine":[[0,-14,0],[8,19,4]]},
    "ik3":{"farArm":[[0,26,22,-7],[8,26,22,7]]}
  }
}
```

- `pole` ist die bevorzugte Richtung vom Ansatz zum Ellenbogen oder Knie in den lokalen Knochenachsen. Die vorherige Beugung stabilisiert gerade und fast gerade Haltungen. Beim freien Lösen werden die bereits platzierten Gliedmaßen berücksichtigt. Die Bildreihenfolge beim Abrufen hat keinen Einfluss auf die Pose.
- `turn` verwendet `[Bild, Gierwinkel, optionaler Nickwinkel]` in Grad. Positive Werte bringen die rechte bzw. die untere Seite nach vorne. Kinder erben die Drehung. Schulter- und Hüftansätze, angehängte Knochen und Volumen drehen sich räumlich. Standardmäßig bleibt das gezeichnete Motiv zur Kamera ausgerichtet. `plane: true` auf einer gebundenen Ebene projiziert auch die Zeichnung, etwa bei einer flachen Rüstung. Bei 90° kann nur eine dünne Kante sichtbar sein.
- `collisionRadius` ist standardmäßig die halbe Gliedmaßenbreite. Null schaltet Kollisionen für diese Gliedmaße ab. `exclude: ["farArm"]` am Volumen erlaubt bestimmte Überschneidungen. `rig` mit `volumes: {}` entfernt die Körpervolumen. Kapseln sind Näherungen und erfassen keine einzelnen Finger, Haare oder Requisiten.
- Der Löser sucht zuerst eine zulässige Beugung am Ziel. Ausweichbewegungen ändern nur Zwischenziele. Explizite Schlüssel, gesperrte Füße und Griffe haben Vorrang. Bei einem Konflikt prüfe `limited`, `unreachable` und `collisions`. Eine kollisionsfreie Lösung ist nicht für jede Zielbahn möglich.
- `inspect` mit `frame` zeigt die transformierten Volumen, momentane Kontakte und unter `space` das gewünschte Ziel und die berechneten Punkte. `drawnZ` enthält zusätzlich einen eventuellen Zeichenversatz der Ebene. Dieser Versatz verändert die Geometrie nicht.
- `preview` mit `skeleton: true` zeichnet Körpervolumen türkis und Kollisionen rot. `analyze` und `review` melden unter `motion.spatial` die auffälligsten Kontakte und Gelenksprünge. `swept` kennzeichnet einen Kontakt zwischen zwei Einzelbildern. Die Prüfung umfasst den Schleifenübergang und in Szenen die tatsächlichen Abspielzeiten jeder Figur. Sie prüft Selbstkollision innerhalb einer Figur.
- `motion.limbs` nennt die Bilder mit Ausweichbewegungen (`avoided`), Kollisionen, Sprüngen und abrupten Sichtbarkeitswechseln (`visibilityPops`). Sprünge werden relativ zum bewegten Ansatz gemessen. Ein schneller Schlag oder bewusstes Verdecken kann beabsichtigt sein. Prüfe deshalb immer das Bild davor und danach.
- Bei einem kleineren Kollisionsradius meldet `motion.spatial.clearance` zusätzliche Berührungen, die mit halber Zeichenbreite an denselben Posen auftreten würden. Die Prüfung verändert keine Bewegung. Bei explizit abgeschalteten Kollisionen entfällt sie.
