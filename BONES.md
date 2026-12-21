# 2D-Skelette für Pixel-Art

Beginne in Codex mit einer Grundzeichnung in der endgültigen Auflösung. Der Rumpf, der Kopf und bewegliche Accessoires brauchen eigene Ebenen. Für jeden Arm und jedes Bein reicht eine leere Ebene. Codex kann dann den Körper über Knochen bewegen, einzelne Hände gezielt platzieren und die Füße während einer Standphase am Boden halten.

> Nutze pixelart. Lass den kleinen Roboter zuerst gehen und dann auf ein Licht zeigen. Die Antenne soll beim Laufen nachschwingen. Prüfe jede Bewegung in Normalansicht und mit Gelenken, besonders beim Übergang vom letzten zum ersten Bild.

## Beispiel zum Nachvollziehen

Die folgenden Blöcke sind die Argumente der jeweiligen MCP-Aufrufe. Der [Integrationstest](test/stdio.test.ts) führt sie in einem leeren Projektordner über STDIO aus. Die Bildnummern beginnen bei 0. Die x-Achse zeigt nach rechts und die y-Achse nach unten.

### 1. Figur zeichnen

`create_project` legt den Roboter von hinten nach vorn an. Die äußere Kontur läuft an den Schultern und Hüften unter den Gliedmaßen weiter.

```json
{
  "project": "robo", "width": 48, "height": 48,
  "palette": {"A":"19243A","B":"365578","C":"4BAFAD","D":"A8F4D6","E":"FFA549"},
  "layers": [
    {"name":"farArm","ops":[]},
    {"name":"farLeg","ops":[]},
    {"name":"body","ops":["box A 18 17 12 13","box B 19 18 10 10","box C 20 18 9 8","box E 27 21 2 3"]},
    {"name":"antenna","ops":["line A 20 11 18 6","box A 16 4 4 4","box E 17 5 2 2"]},
    {"name":"head","ops":["box A 17 9 16 10","box C 18 10 14 8","box D 19 10 11 1","box A 23 12 10 5","box E 29 13 2 3"]},
    {"name":"nearLeg","ops":[]},
    {"name":"nearArm","ops":[]}
  ]
}
```

### 2. Skelett anlegen

`rig` bindet Körper, Kopf und Antenne an eine gemeinsame Hierarchie. Das Becken ist ein Hilfsknochen ohne eigene Grafik. Die Schultern folgen dem Körper. Durch `socket` bleiben die Hüften am Becken, auch wenn sich der Oberkörper vorbeugt.

```json
{
  "project":"robo",
  "bones":{
    "pelvis":{"pivot":[23,28]},
    "spine":{"parent":"pelvis","pivot":[23,28],"layers":["body"],"limit":[-20,20]},
    "neck":{"parent":"spine","pivot":[24,18],"layers":["head"]},
    "sensor":{"parent":"neck","pivot":[20,11],"layers":["antenna"],"lag":2,"drag":3,"limit":[-30,30]}
  },
  "limbs":{
    "nearLeg":{"kind":"leg","parent":"body","socket":"pelvis","root":[24,28],"upper":6,"lower":6,"bend":"right","width":3,"colors":"ABCD","tip":".AAA./ABCCD/AAAAA","flex":[0,155]},
    "farLeg":{"kind":"leg","parent":"body","socket":"pelvis","root":[21,28],"upper":6,"lower":6,"bend":"right","width":3,"colors":"AABC","tip":".AAA./AABBC/AAAAA","flex":[0,155]},
    "nearArm":{"kind":"arm","parent":"body","root":[24,20],"upper":6,"lower":6,"bend":"left","width":3,"colors":"ABCD","tip":".A./AEA/.A.","swing":[-130,130]},
    "farArm":{"kind":"arm","parent":"body","root":[27,20],"upper":6,"lower":6,"bend":"left","width":3,"colors":"AABC","tip":".A./ABA/.A."}
  },
  "rest":{"nearLeg":[27,39],"farLeg":[18,39],"nearArm":[20,30],"farArm":[30,30]}
}
```

- `bones.<name>.parent` ist der Name eines Knochens. `limbs.<name>.parent` nennt die Rumpfebene, an der der Ansatz sichtbar anliegen soll.
- `pivot` und `root` liegen immer in den absoluten Koordinaten der Grundzeichnung. Beim Animieren erbt ein Kind die Drehung und Verschiebung der Eltern.
- `limit` begrenzt die lokale Drehung eines Knochens. `swing` begrenzt den Winkel des ersten Segments zur lokalen Senkrechten nach unten. `flex` begrenzt die Beugung von 0° für eine gerade Gliedmaße bis 180° für eine vollständig gefaltete.
- `lag` verzögert die geerbte Drehung um eine Bildanzahl. `drag` addiert Grad pro Pixel horizontaler Verschiebung während dieser Zeit. Ohne Angabe von `lag` nutzt `drag` ein Bild. Der Ansatz bleibt am aktuellen Elternknochen. Der Effekt eignet sich für einen Zopf, Schal oder Schwanz.
- Die Bindung einer Ebene ist eindeutig. Lege für einen gehaltenen Gegenstand eine Ebene mit dem Drehpunkt am Griff an und benenne sie im Arm über `held`. `tip` ist ein aufrechtes Pixelraster. `tipPivot` gibt den Anschlusspunkt von Hand oder Stiefel an, standardmäßig die Mitte.

### 3. Gehen

`gait` erzeugt einen bearbeitbaren Clip. Die Figur geht pro Bild zwei Pixel nach rechts. Die Sohle liegt in Zeile 40, das Fußgelenk eine Zeile darüber. Der Schritt kann später mit `animate` angepasst werden.

```json
{
  "project":"robo","animation":"walk","action":"walk",
  "root":"pelvis","torso":"spine","legs":["nearLeg","farLeg"],"arms":["nearArm","farArm"],
  "frames":12,"ms":80,"groundY":40,"advanceX":2
}
```

Für `walk` und `run` braucht die Figur zwei Beine. Die Arme folgen derselben Seitenreihenfolge wie die Beine. Für `trot` ist die Reihenfolge vorne nah, vorne fern, hinten nah, hinten fern. `idle` und `jump` unterstützen zwei und vier Beine. Wähle eine gerade Bildzahl von 6 bis 60. `lean` und `armSwing` werden in Grad angegeben, `bob` für die Körperbewegung und `lift` für Schritt- oder Sprunghöhe in Pixeln. Ein negativer Vorschub bewegt die Figur nach links. Beim Sprung und im Stand ist der Vorschub null.

### 4. Auf etwas zeigen

`animate` setzt den nahen Arm über ein Ziel für die Hand, den fernen Arm über zwei Winkel. Beide Füße stehen fest. Der Kopf bewegt sich zusammen mit dem Oberkörper. Die Antenne folgt verzögert.

```json
{
  "project":"robo","animation":"point","frames":12,"ms":90,
  "ground":{"y":40,"advanceX":0},
  "keys":{
    "interpolation":"smooth",
    "bones":{"spine":[[0,0,0,0],[5,0,0,9],[7,0,0,9],[11,0,0,0]]},
    "ik":{"nearArm":[[0,20,30],[2,27,27],[5,36,21],[7,36,21],[9,27,27],[11,20,30]]},
    "fk":{"farArm":[[0,-5,25],[6,42,38]]},
    "locks":{"nearLeg":[{"start":0,"end":11,"x":27}],"farLeg":[{"start":0,"end":11,"x":18}]}
  }
}
```

| Feld in `keys` | Eintrag | Bezug |
|---|---|---|
| `bones` | `[Bild, dx, dy, Grad]` | Verschiebung und Drehung relativ zum Elternknochen, im Uhrzeigersinn |
| `ik` | `[Bild, x, y, optionaler Griffwinkel]` | Absolute Position in der Sprite-Leinwand. Die inverse Kinematik berechnet Knie oder Ellenbogen. |
| `fk` | `[Bild, Winkel, Beugung, optionaler Griffwinkel]` | Die Vorwärtskinematik berechnet aus dem lokalen Winkel und der Beugung die Hand- oder Fußposition. Die Richtung der Beugung folgt `bend`. |
| `locks` | `{"start":10,"end":2,"x":26}` | Fixierung des Fußgelenks ab x=26. Im Zwölfbilderclip umfasst das die Bilder 10, 11, 0, 1 und 2. |

`locks` hat Vorrang vor den Ziel- und Winkelspuren des Beins. Bei `advanceX: 2` ergibt das letzte Beispiel die lokalen x-Werte 26, 24, 22, 20 und 18. So bleibt der Schuh in der Spielwelt am selben Ort. Der Vorschub gilt pro Bild. Er muss zum Laufweg der Figur in einer Szene passen. Mit einer leeren Liste lässt sich die Fixierung eines Beins aufheben.

Schlüsselbilder stehen in aufsteigender Reihenfolge. `linear` interpoliert gleichmäßig, `smooth` bremst an den Schlüsselbildern ab und `step` hält jede Pose bis zum nächsten Schlüsselbild. Die Berechnung berücksichtigt die einzelnen Bildzeiten, interpoliert auch durch Bild 0 und dreht über den kürzeren Bogen.

Bei Änderungen ersetzt `animate` die komplette Kurve jedes angegebenen Knochens oder Glieds. Ein Wechsel zwischen `ik`, `fk` und `targets` ersetzt die vorige Steuerung für dieses Glied. Freie Ebenen lassen sich weiter mit `tracks` bewegen. In Clips mit `keys` folgen Gliedmaßen ohne eigene Kurve ihrer Grundpose. `replace: true` setzt den gesamten Clip zurück.

### 5. Posen weiterverwenden

Speichere mit `save_pose` zuerst die Grundhaltung und dann die ausgestreckte Hand samt Körperhaltung.

```json
{"project":"robo","pose":"neutral"}
```

```json
{"project":"robo","animation":"point","frame":5,"pose":"zeigen"}
```

`animate` setzt die gespeicherten Posen mit neuem Timing ein. Hand- und Fußpositionen ergeben eine gemeinsame Zielkurve, wenn die gewählten Posen für ein Glied Winkel und Ziele mischen. Die Fixierungen gehören zur Standphase des jeweiligen Clips und werden separat gesetzt.

```json
{
  "project":"robo","animation":"hint","frames":8,"ms":100,
  "poses":[{"frame":0,"pose":"neutral"},{"frame":3,"pose":"zeigen"},{"frame":5,"pose":"zeigen"}],
  "ground":{"y":40,"advanceX":0},
  "keys":{"locks":{"nearLeg":[{"start":0,"end":7,"x":27}],"farLeg":[{"start":0,"end":7,"x":18}]}}
}
```

Die Bibliothek speichert die Steuerwerte als Kopien. Änderungen an einer benannten Pose beeinflussen bereits angelegte Clips nicht. Explizite Kurven in `keys` haben beim Einsetzen Vorrang. Pro Projekt sind bis zu 96 Knochen und 128 benannte Posen möglich.

## Zeit, Übergänge und Szenen

- **Dauer planen.** `plan_timing` mit `{"width":160,"height":90,"durationMs":32400,"fps":12}` ergibt 180 Bilder zu je 180 ms. `animate`, `compose_scene` und `gait` nehmen `durationMs` direkt an. Die Dauer wird auf 10 ms gerundet. Bei Bedarf verteilt der Server unterschiedlich lange Bilder auf die gewünschte Gesamtdauer. Für Gangvorlagen plane mit `gait: true`. Ein Vorschub von `advanceX: 1.5` ergibt abwechselnd zwei und einen Pixel.
- **Clips verbinden.** `transition` mit `{"project":"robo","animation":"folge","from":"walk","to":"point","frames":4,"ms":70}` erzeugt einen bearbeitbaren Clip mit vier Zwischenbildern je Richtung. Der Server interpoliert Ebenen, Knochen und Gliedmaßen. `fromFrame` bestimmt das letzte Bild des ersten Clips, `toFrame` das erste des zweiten. `loop: false` lässt den Rückweg aus. `bridgeOnly: true` erzeugt nur die beiden Schnittposen und den Übergang. Beide Ausgangsclips bleiben erhalten. Mit `linked: true` wird die Folge nach Quelländerungen automatisch aktualisiert. Sonst kannst du sie mit `replace: true` neu erzeugen.
- **Schleifen abstimmen.** Bei `compose_scene` spielt jede Figur normalerweise im eigenen Tempo. Setze am Akteur `cycles: "fit"` für die nächstliegende ganze Zahl von Durchläufen oder gib die gewünschte Zahl direkt an. `analyze` zeigt unter `scene[].loop`, wie viele Pixel der regulären Folgepose beim Neustart abweichen. `pathJump` weist auf einen auffälligen Positionswechsel hin.
- **Füße fixieren.** `groundY` am Akteur ist die Bodenzeile in der Szene. `plantFeet: true` fixiert während der Standphase die Knöchel unter Berücksichtigung von Pfad und Spiegelung. Die Quelldatei bleibt unverändert. Prüfe `scene[].feet` auf `slip`, `vertical` und `lockMiss`. Die Bildnummer bezeichnet das zweite Bild des Übergangs, bei Bild 0 also den Neustart. Bei `ground.source: "inferred"` stammt die Bodenzeile aus anderen Clips derselben Figur. Bei `missing` fehlt die Grundlage für den Test.

## Bewegung und Zeichnung kombinieren

- Ergänze in `rig` am Arm etwa `"lowerArt":{"grid":"ABA/ACA/ADA"}` und `"variants":{"open":{"tip":".A.A./ABCDE/.ABA.","tipPivot":[2,2]}}`. Die Zeilen von `upperArt.grid` und `lowerArt.grid` laufen vom Gelenk abwärts und passen sich der Segmentlänge an. Punkte bleiben transparent.
- Schalte mit `animate` die Hand um, etwa mit `"looks":{"nearArm":{"3":"open","8":"default"}}`. Mit `"orders":{"3":["nearArm","body"],"8":[]}` liegt der Arm in den Bildern 3 bis 7 hinter dem Körper. Nur die genannten Ebenen tauschen ihre Plätze. Beide Einstellungen bleiben bis zum nächsten Eintrag aktiv.
- Nutze `mix_clips` mit `{"project":"robo","animation":"signal","base":"walk","overlay":"point","limbs":["nearArm"],"fade":1}`. Der Roboter zeigt beim Gehen. Beine, Standphasen und Bildzeiten stammen aus `walk`. Mit `bones` kannst du zusätzlich einzelne lokale Knochen übernehmen. Setze `start` und `end` für einen Teilbereich einschließlich beider Grenzen. Elternknochen bewegen ihre Kinder mit.
- Für Gangwechsel mit gleicher Bodenhöhe vergleicht `transition` die Standphasen und Geschwindigkeiten an den Anschlüssen. Bei bekannten Vorschüben enthält `ground.stepsX[i]` den Weg in Pixeln von Bild i zum Folgebild. `toFrame` setzt den Schnitt manuell. `syncPhase: false` lässt die Startphase unverändert. `fromRepeats` und `toRepeats` wiederholen die Abschnitte.
- `mix_clips` verknüpft die Clips standardmäßig, `transition` mit `linked: true`. `inspect` zeigt unter `link` die Quellen und lokalen Korrekturen. Diese bleiben bei einer Neuberechnung erhalten. Eine Längenänderung mit lokalen Korrekturen wird abgewiesen. Mit `edit` und `{"project":"robo","animation":"signal","detach":true}` machst du die aktuelle Fassung unabhängig.
- Teste eine Handposition mit `edit_keys` und `{"project":"robo","animation":"point","dryRun":true,"edits":[{"channel":"ik","name":"nearArm","frame":5,"value":[35,21]}]}`. Der Vergleich umfasst auch die interpolierten Nachbarbilder. Ohne `dryRun` wird gespeichert. `null` löscht einen Schlüssel in `bones`, `ik` oder `fk`. Bei `tracks` und `targets` änderst du nur das gewählte Bild. `false` blendet eine Ebene in `tracks` aus.

## Prüfen, übertragen und exportieren

1. Rufe `review` für bis zu vier Clips auf. Es liefert Vorschau, gegebenenfalls Skelettansicht und Analyse. Für gezielte Vergleiche unterschiedlich langer Clips versteht `preview` auch `frames: ["first","middle","last"]`. Bei gemischten Längen stehen ausgelassene Bildnummern in `skipped`. Lange Vorschauen priorisieren Warnungen, Kontakte und Übergänge. `review` nennt gezeigte und ausgelassene Fundstellen und vergrößert bis zu zwei auffällige Gelenke mit ihren Nachbarbildern.
2. Prüfe mit `analyze` besonders `lockMiss`, `slip`, `unreachable`, `limited` und `boneLimits`. Bei unerreichbaren Standfüßen verkürze den Schritt oder senke das Becken. Prüfe `occluded` in der normalen Vorschau. Die farbige Gelenkansicht zeichnet auch verdeckte Glieder.
   - `motion.checks`, `motion.bones` und `scene[].feet.*.checks` zeigen je Kriterium die geprüften Fälle und die Gesamtzahl. `ok` steht für vollständig geprüft, `warning` für einen Befund, `partial` für Lücken, `unknown` für fehlende Daten und `n/a` für nicht anwendbar. `jitter` markiert schnelle Richtungswechsel. Prüfe, ob die Bewegung beabsichtigt ist.
   - Setze am Akteur `"focus":["nearArm"]`, um unter `readability` die sichtbare Fläche und den Kantenkontrast der Hand samt Arm vor der fertigen Szene zu prüfen. `preview` unterstützt `view: "gray"` und `view: "silhouette"`. Diese Hilfsansichten ergänzen die farbige Vorschau.
3. Verwende `retarget` für eine zweite, bereits eingerichtete Figur. Der Aufruf `{"sourceProject":"robo","sourceAnimation":"walk","project":"mini","animation":"walk","scale":0.75,"ground":{"y":30,"advanceX":1}}` setzt ein kompatibles Projekt `mini` voraus. `boneMap` und `limbMap` ordnen bei abweichenden Namen jeweils Quelle zu Ziel zu. Die Engine übernimmt das Timing und skaliert Körperbewegungen standardmäßig nach der Bildhöhe, Hand- und Fußabstände nach Segmentlängen. Die Zielgrafik, freie Ebenenspuren und Einzelbildzeichnungen bleiben eigenständig. Kontrolliere Kontakte und Reichweite erneut, besonders bei stark abweichenden Proportionen.
4. `compress` wandelt Zielspuren in Schlüsselbilder um und speichert nur pixelgleiche Ergebnisse mit unverändertem Timing und Beschnitt. Mit `compare` vergleichst du bis zu 32 Clips mit einem früheren Projektstand (`revisionsBack` von 1 bis 20) oder mit `referenceProject` und optional `referenceAnimation`. Im Verlauf gelten die aktuellen Figuren. `sessionStart: true` vergleicht mit dem Stand vor der ersten Änderung dieser MCP-Sitzung, auch für die Figuren einer Szene. Diese Referenz bleibt trotz `undo` und nach mehr als 20 Bearbeitungen verfügbar.
5. Prüfe die letzte Fassung vor `export` in derselben MCP-Sitzung. Nach einer Änderung an einer Figur auch die betroffenen Szenen mit `review` prüfen. Alternativ zählen `analyze` und unbeschnittene Vorschauen mit erstem und letztem Bild, bei Skeletten auch mit `skeleton: true`. Nur für ausdrücklich ungeprüfte Entwürfe gibt es `requireReview: false`. Der Player kann das Skelett einblenden, die Bilddateien bleiben frei von Hilfslinien.
