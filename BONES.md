# Skelette für Pixel-Art

Beginne in Codex mit einer Grundzeichnung in der endgültigen Auflösung. Der Rumpf, der Kopf und bewegliche Accessoires brauchen eigene Ebenen. Für jeden Arm und jedes Bein reicht eine leere Ebene. Codex kann dann den Körper über Knochen bewegen, einzelne Hände gezielt platzieren und die Füße während einer Standphase am Boden halten.

> Nutze pixelart. Lass den kleinen Roboter zuerst gehen und dann auf ein Licht zeigen. Die Antenne soll beim Laufen nachschwingen. Prüfe jede Bewegung in Normalansicht und mit Gelenken, besonders beim Übergang vom letzten zum ersten Bild.

## Freie Bewegungen

`animate` nimmt frei benannte Clips an. Für Flügel, Fühler oder Maschinenteile kannst du eigene Knochenketten mit `keys.bones` bewegen und einzelne Zeichnungen mit `layerCels` ersetzen. Die IK für `arm` und `leg` löst jeweils zwei Segmente. Sie braucht eine unabhängige Elternebene. Eine längere Kette kannst du über die Winkel der einzelnen Knochen animieren.

`gait` bietet fünf optionale Vorlagen. Gehen und Laufen setzen zwei Beine voraus, Trab vier. `locks` fixiert Füße auf einer gemeinsamen Bodenhöhe. Für einen wechselnden Untergrund kannst du einzelne Zielpunkte mit `keys.ik` oder `keys.ik3` setzen. Bei einer einmaligen Bewegung setze Anfang und Ende ausdrücklich und beurteile Warnungen am Schleifenübergang getrennt.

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
- Die Bindung einer Ebene ist eindeutig. Lege für einen gehaltenen Gegenstand eine Ebene mit dem Drehpunkt am Griff an und benenne sie im Arm über `held`. `tip` bleibt ein zentriertes, aufrechtes Pixelraster. Für wechselnde Fingerstellungen und manuelle Verkürzung verwende [`hands` und `animate.articulation`](HANDS.md).
- Die Reihenfolge der Ebenen bestimmt die Verdeckung. Für Bewegungen aus der Bildebene ermöglicht [2,5D mit `keys.depth`](DEPTH.md) eine automatische Verkürzung und pixelgenaue Verdeckung.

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

## Von der Hauptpose zur fertigen Bewegung

1. Zeichne die Grundfigur und stelle ihre markanten Haltungen in einem Quellclip ein. Mit `save_pose` kannst du in einem Aufruf mehrere davon sichern, etwa `{"project":"robo","animation":"walk","poses":[{"frame":0,"pose":"kontakt"},{"frame":3,"pose":"mitte"},{"frame":6,"pose":"wechsel"},{"frame":9,"pose":"zurueck"}]}`.
2. Erzeuge in `pose_plan` einen neuen Clip mit `stage: "block"`, `frames: 12`, `ms: 80` und derselben Liste unter `main`. Die Zielbilder lassen sich frei verteilen. Prüfe vier bis sechs Hauptposen nebeneinander als Silhouetten.
3. Sichere charakteristische Zwischenposen und ergänze sie im Zielclip mit `stage: "breakdown"` und `breakdowns: [{"frame":2,"pose":"senken"}]`. Blau markiert die Zwischenposen. Derselbe Bildindex ersetzt eine Zwischenpose. `stage: "preview"` zeigt den gespeicherten Stand.
4. `stage: "tween"` berechnet die übrige Bewegung mit `linear` oder `smooth` und zeigt eine Farbvorschau. Verfeinere die Kurven mit `animate` und zeichne einzelne Bilder in `layerCels` nach. Prüfe das Ergebnis erneut mit `review`.

### Hände, Füße und Körper kontrollieren

- **Bahn und Tempo.** In `animate` steuert `keys.curves` jedes Segment ab seinem Startschlüssel bis zum nächsten Schlüssel, auch über Bild 0 hinweg. Beispiel für einen vorhandenen IK-Kanal mit Schlüssel bei Bild 0 ist `{"ik":{"nearArm":[{"frame":0,"via":[[10,8],[22,4]],"ease":[0.3,0,0.6,1]}]}}`. Die zwei Bézier-Kontrollpunkte in `via` sind absolute IK-Ziele oder lokale Versätze bei `bones`. `ease` akzeptiert auch bei `fk` eine Zeitkurve `[x1,y1,x2,y2]` mit Werten von 0 bis 1 oder `linear`, `smooth`, `step`. Ohne `frame` gilt das Tempo für den Kanal. `[]` entfernt seine Sonderkurven.
- **Streckung.** `softness: 3` am Glied in `rig` federt die letzten drei Pixel vor voller Streckung ab. Das kann das freie Ziel geringfügig verfehlen. Fixierte Standfüße und Griffe bleiben exakt.
- **Knie.** Bei `motion.spatial.kneePops` zeigt `knee.at` die am weitesten gestreckte Pose des betroffenen Bildpaars. Vergleiche [lokale Soft IK und die Zielkurve](OPTIMIZE.md#kniesprünge) in der Vorschau.
- **Abrollen.** Setze `footRoll: true` in `gait` bei `walk` oder `run`. Eine breite, flache Sohle in `tip` macht Ferse, Sohle, Ballen und Zehen gut unterscheidbar. Für eigene Bewegungen nimmt `keys.roll` je Bein einen Winkel pro Bild von −75 bis 75 Grad, positiv im Uhrzeigersinn. `locks.x` bezieht sich auf den flachen Fuß.
- **Bahnen prüfen.** `motion_trails` zeichnet mit `limbs: ["nearArm"]` und `points: ["joint","end"]` Ellenbogen und Handgelenk. `space` wählt `scene`, `torso` oder `parent`. Mit `torso` lässt sich der Bezugsknochen angeben. In Szenen mit mehreren Figuren ist `actor` der Index ab 0. Bis zu acht Bahnen inklusive `bones` sind möglich.

### Ellenbogen und Gesicht

Bei einer Figur im Profil nach rechts zeigen Ellenbogen meist nach links und Knie nach rechts. Für einen nach unten gerichteten Arm bedeutet das `bend: "left"`. Bei Blick nach links kehrt sich die Zuordnung um. Optional setzt `humanFacing: "right"` am Arm die Zeichenhilfe für `swing` auf −180° bis 75° und für `flex` auf 0° bis 155°. `"left"` spiegelt den Schulterbereich. Eigene Winkelgrenzen haben Vorrang.

`review` und `analyze` melden in `motion.arms` hohe Ellenbogen relativ zu Schulter und Handgelenk, starke Beugung, überlappende Arme und verdeckte Gesichtspixel. Auf einer Ebene wie `head` oder `kopf` sucht der Server nach dunklen Einzelpixeln. `estimated` kennzeichnet die Schätzung. Gib mit `"eyes":[[23,15]]` auf einer beliebigen Gesichtsebene die genaue Position vor der Bewegung an. `"eyes":[]` schaltet die Erkennung dort aus. `handCoveredBy` nennt die Ebenen, die eine Hand fast vollständig verdecken. `scene[].arms` prüft jede Figur für sich und verwendet die Bildnummern der Szene.

`balance_arms` vergleicht für ein bis zwei IK-Arme die Beugerichtungen über den gesamten Clip. Beispiel für eine Vorschau mit zusätzlicher Schulterbewegung beim Anheben der Hand

```json
{"project":"robo","animation":"point","arms":["nearArm"],"shoulder":1.5}
```

Variante 0 ist die aktuelle Bewegung. `recommended` verweist auf eine Variante, `blocked` nennt Ausschlussgründe. Prüfe neue Verdeckungen in `extraHands` und beide Bildtafeln. Mit `apply: true` übernimmt der Server die Empfehlung in die `articulation` des Clips. Handziele, Griffwinkel, andere Clips und das Rig bleiben gleich. Absichtliche Richtungswechsel und FK-Arme bleiben von der Automatik ausgenommen. Prüfe die Fassung nochmals mit `review`.

In `animate.articulation` setzt `bend: null` die Richtung auf den Rig-Wert zurück. `shoulder` erlaubt für IK 0 bis 3 Pixel Mitbewegung. Der Wert 0 fixiert die Schulter am Rumpf. Bei einer verdeckten freien Hand kannst du deren IK-Bahn gezielt anpassen.

### Konturen und Licht

- **Drehungen.** Aktiviere `rotation: "stable"` pro Ebene, optional mit Quellpixeln wie `protect: [[27,21]]`. Die Rundung berücksichtigt die ganze Schleife und schließt kleine Lücken in Strichen. `nearest` bleibt der Standard.
- **Gelenkzeichnung.** In `rig` ergänzt `correctives: [{"flex":[80,125],"at":"joint","grid":".B./-BD/.A."}]` eine Zeichnung bei 80 bis 125 Grad Beugung. `swing` grenzt die lokale Auslenkung ein. `at` wählt `root`, `joint` oder `end`. `offset` versetzt die Zeichnung, `follow` dreht sie mit `upper` oder `lower`. Im Raster trennt `/` die Zeilen, `.` erhält und `-` löscht Pixel.
- **Subpixel-Bewegung.** `animate` mit `subpixel: [{"layer":"body","pixels":[[20,19],[21,19]],"ramp":"ABCD","keys":[[0,0],[4,3],[8,0]]}]` verändert nur die Farbe der gewählten deckenden Quellpixel. Die Werte sind Indizes der Farbfolge. Versetzte Licht- und Schattenwechsel suggerieren Bewegung unter einem Pixel. `mode: "step"` erlaubt `-1` für die Originalzeichnung. `[]` löscht die Liste.

## Zeit, Übergänge und Szenen

- **Dauer planen.** `plan_timing` mit `{"width":160,"height":90,"durationMs":32400,"fps":12}` ergibt 180 Bilder zu je 180 ms. `animate`, `compose_scene` und `gait` nehmen `durationMs` direkt an. Die Dauer wird auf 10 ms gerundet. Bei Bedarf verteilt der Server unterschiedlich lange Bilder auf die gewünschte Gesamtdauer. Für Gangvorlagen plane mit `gait: true`. Ein Vorschub von `advanceX: 1.5` ergibt abwechselnd zwei und einen Pixel.
- **Clips verbinden.** `transition` mit `{"project":"robo","animation":"folge","from":"walk","to":"point","frames":4,"ms":70}` erzeugt einen bearbeitbaren Clip mit vier Zwischenbildern je Richtung. Der Server interpoliert Ebenen, Knochen und Gliedmaßen. `fromFrame` bestimmt das letzte Bild des ersten Clips, `toFrame` das erste des zweiten. `loop: false` lässt den Rückweg aus. `bridgeOnly: true` erzeugt nur die beiden Schnittposen und den Übergang. Beide Ausgangsclips bleiben erhalten. Nach Änderungen an ihnen die Folge mit `replace: true` neu erzeugen.
- **Schleifen abstimmen.** Bei `compose_scene` spielt jede Figur normalerweise im eigenen Tempo. Setze am Akteur `cycles: "fit"` für die nächstliegende ganze Zahl von Durchläufen oder gib die gewünschte Zahl direkt an. `analyze` zeigt unter `scene[].loop`, wie viele Pixel der regulären Folgepose beim Neustart abweichen. `pathJump` weist auf einen auffälligen Positionswechsel hin.
- **Füße fixieren.** `groundY` am Akteur ist die Bodenzeile in der Szene. `plantFeet: true` fixiert während der Standphase die Knöchel unter Berücksichtigung von Pfad und Spiegelung. Die Quelldatei bleibt unverändert. Prüfe `scene[].feet` auf `slip`, `vertical` und `lockMiss`. Die Bildnummer bezeichnet das zweite Bild des Übergangs, bei Bild 0 also den Neustart. Bei `ground.source: "inferred"` stammt die Bodenzeile aus anderen Clips derselben Figur. Bei `missing` fehlt die Grundlage für den Test.

## Prüfen, übertragen und exportieren

1. Rufe `review` für bis zu vier Clips auf. Es liefert Vorschau, gegebenenfalls Skelettansicht und Analyse. Für gezielte Vergleiche unterschiedlich langer Clips versteht `preview` auch `frames: ["first","middle","last"]`. Bei gemischten Längen stehen ausgelassene Bildnummern in `skipped`.
2. Prüfe mit `analyze` besonders `lockMiss`, `slip`, `unreachable`, `limited` und `boneLimits`. Bei unerreichbaren Standfüßen verkürze den Schritt oder senke das Becken. Prüfe `occluded` in der normalen Vorschau. Die farbige Gelenkansicht zeichnet auch verdeckte Glieder.
3. Verwende `retarget` für eine zweite, bereits eingerichtete Figur. Der Aufruf `{"sourceProject":"robo","sourceAnimation":"walk","project":"mini","animation":"walk","scale":0.75,"ground":{"y":30,"advanceX":1}}` setzt ein kompatibles Projekt `mini` voraus. `boneMap` und `limbMap` ordnen bei abweichenden Namen jeweils Quelle zu Ziel zu. Die Engine übernimmt das Timing und skaliert Körperbewegungen standardmäßig nach der Bildhöhe, Hand- und Fußabstände nach Segmentlängen. Die Zielgrafik, freie Ebenenspuren und Einzelbildzeichnungen bleiben eigenständig. Kontrolliere Kontakte und Reichweite erneut, besonders bei stark abweichenden Proportionen.
4. `compress` wandelt Zielspuren in Schlüsselbilder um und speichert nur pixelgleiche Ergebnisse mit unverändertem Timing und Beschnitt. Mit `compare` vergleichst du bis zu 32 Clips mit einem früheren Projektstand (`revisionsBack` von 1 bis 20) oder mit `referenceProject` und optional `referenceAnimation`. Verknüpfte Figuren werden in beiden Szenenständen aus ihren aktuellen Dateien geladen.
5. Prüfe die letzte Fassung vor `export` in derselben MCP-Sitzung. Nach einer Änderung an einer Figur auch die betroffenen Szenen mit `review` prüfen. Alternativ zählen `analyze` und unbeschnittene Vorschauen mit erstem und letztem Bild, bei Skeletten auch mit `skeleton: true`. Nur für ausdrücklich ungeprüfte Entwürfe gibt es `requireReview: false`. Der Player kann das Skelett einblenden, die Bilddateien bleiben frei von Hilfslinien.
