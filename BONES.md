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
- Die Bindung einer Ebene ist eindeutig. Lege für einen gehaltenen Gegenstand eine Ebene mit dem Drehpunkt am Griff an und benenne sie im Arm über `held`. `tip` bleibt ein zentriertes, aufrechtes Pixelraster. Die Reihenfolge der Ebenen bestimmt die Verdeckung.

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

## Prüfen, übertragen und exportieren

1. Rufe `preview` mit `animations: ["walk","point","hint"]` einmal normal und einmal mit `skeleton: true` auf. Nutze `inspect` mit Bildnummer für `timeline.bones` und `timeline.joints`. Die vollständigen Kurven erhältst du mit `animation` ohne Bildnummer.
2. Prüfe mit `analyze` besonders `lockMiss`, `slip`, `unreachable`, `limited` und `boneLimits`. Bei unerreichbaren Standfüßen verkürze den Schritt oder senke das Becken. Prüfe `occluded` in der normalen Vorschau. Die farbige Gelenkansicht zeichnet auch verdeckte Glieder.
3. Verwende `retarget` für eine zweite, bereits eingerichtete Figur. Der Aufruf `{"sourceProject":"robo","sourceAnimation":"walk","project":"mini","animation":"walk","scale":0.75,"ground":{"y":30,"advanceX":1}}` setzt ein kompatibles Projekt `mini` voraus. `boneMap` und `limbMap` ordnen bei abweichenden Namen jeweils Quelle zu Ziel zu. Die Engine übernimmt das Timing und skaliert Körperbewegungen standardmäßig nach der Bildhöhe, Hand- und Fußabstände nach Segmentlängen. Die Zielgrafik, freie Ebenenspuren und Einzelbildzeichnungen bleiben eigenständig. Kontrolliere Kontakte und Reichweite erneut, besonders bei stark abweichenden Proportionen.
4. Bei älteren Clips kann `compress` wiederholte `targets` in lineare Schlüsselbilder umwandeln. Der Server vergleicht vor dem Speichern alle gerenderten Pixel und die Anzahl abgeschnittener Pixel. Bei einer Abweichung bleibt der Clip unverändert. `undo` macht eine gespeicherte Änderung rückgängig.
5. Exportiere mit `export`. Der Offline-Player kann das Skelett einblenden. Die GIF-, PNG- und Spritesheet-Dateien enthalten ausschließlich die Grafik. Bewahre die Projektdatei auf, um weiter über Codex daran zu arbeiten.
