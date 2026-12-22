# Figuren zeichnen und animieren

> Zeichne eine Bäuerin mit Strohhut und Schal in 48 × 48 Pixeln. Zeige sie von vorn, von der Seite und von hinten. Animiere, wie sie im Abendlicht eine Karotte erntet. Achte beim Greifen auf die Finger.

Die Beispiele verwenden das Projekt `hof`. Es hat die Ebenen `hut` und `schal`, die Palettenzeichen `A` bis `F` und die Clips `vorn`, `seite`, `hinten` und `ernte`.

## Eine Zeichnung mehrfach verwenden

Mit `drawings` bleiben beide Knöpfe mit derselben Zeichnung verknüpft. Ändere `knopf` mit `define`, um beide zu aktualisieren.

```json
{
  "project": "hof",
  "define": {
    "knopf": { "width": 3, "height": 3, "ops": ["grid 0 0 .A./ACB/.A."] }
  },
  "place": [
    { "id": "links", "layer": "hut", "drawing": "knopf", "at": [18, 8] },
    { "id": "rechts", "layer": "hut", "drawing": "knopf", "at": [26, 8] }
  ]
}
```

- `at` ist die linke obere Ecke vor Bewegung und Drehung. `layerCels` können einzelne Bilder nach dem Einsetzen korrigieren.
- Mit `"drawing": ["knopf", false], "hold": 2` ist die Zeichnung abwechselnd zwei Bilder sichtbar und zwei unsichtbar. `animation`, `start` und `end` begrenzen den Einsatz auf einen Clip und einen inklusiven Bildbereich. Gezählt wird ab null.
- `source` verweist auf ein anderes Projekt. Die Definition nutzt die Palette des Ursprungsprojekts oder eine eigene `palette`. So lassen sich mehrere Farbpaletten kombinieren. Das Ursprungsprojekt muss verfügbar bleiben.
- `"detach": ["rechts"]` erzeugt eine lokale, unabhängige Kopie samt Farben. `remove` entfernt Platzierungen, `drop` ungenutzte lokale Definitionen. Mit `inspect` und `allLayers: true` siehst du beides.

## Ansichten ausrichten

Zeichne jede asymmetrische Ansicht als eigenen Clip. Mit `model_sheet` speicherst du zwei bis zwölf Blickrichtungen als zusammengehöriges Modell. Bei einer symmetrischen Figur kann `flip: true` die Gegenrichtung liefern.

```json
{
  "project": "hof", "sheet": "figur", "phases": [0],
  "views": [
    { "direction": "vorn", "animation": "vorn" },
    { "direction": "rechts", "animation": "seite" },
    { "direction": "hinten", "animation": "hinten" },
    { "direction": "links", "animation": "seite", "flip": true }
  ],
  "guides": [-32, -16, 0], "exportSheet": true
}
```

Ohne `views` öffnet der Aufruf das gespeicherte Modell. Jede Zeile kann ein anderes `project` und einen eigenen `anchor` haben. Der Standard ist die Mitte der Bodenlinie oder der untersten Bildzeile. `guides` setzt horizontale Hilfslinien relativ dazu.

Für Laufzyklen vergleicht `phases: [0, 0.25, 0.5, 0.75]` dieselben Zeitpunkte relativ zur jeweiligen Clipdauer. `phase: 0.5` versetzt eine Zeile um einen halben Zyklus. Mit `mode` wählst du `color`, `silhouette` oder `skeleton`. Der Export enthält `model.png` in Originalauflösung ohne Hilfslinien und `model.json` mit Bildnummern, Zellgröße und Anker.

## Licht und Material

`lighting` ordnet einer Ebene eine Farbfolge von dunkel nach hell zu. Hier reagiert Stoff dezent auf Licht von rechts oben.

```json
{
  "project": "hof", "animation": "ernte",
  "materials": {
    "stoff": { "layers": ["schal"], "ramp": "ABC", "lit": "DEF", "response": 0.65, "rim": 0.15 }
  },
  "lights": [{ "at": [40, 8], "radius": 40, "steps": 3 }]
}
```

`lit` ist eine optionale, gleich lange Farbfolge für beleuchtete Stellen. `response` steuert die Empfindlichkeit, `rim` den Anteil des Lichts an den zugewandten Kanten. Jede Ausgangsfarbe darf je Ebene nur zu einem Material gehören. Die Engine verwendet nur die gewählten Palettenfarben. Negative `steps` verdunkeln sie.

Materialien gelten projektweit. `lights` ersetzt die Lichtquellen eines Clips und `[]` schaltet sie aus. Mit `effect` folgt das Licht der Position und Dauer eines [Effekts](EFFEKTE.md). Dann ist `at` ein Versatz. Szenenlicht berücksichtigt die Materialien bewegter und gespiegelter Figuren.

## Bewegung und Kontrolle

1. Richte das [Skelett](BONES.md) ein. Zeichne [Handhaltungen](HANDS.md) und verkürze projizierte Segmente mit `animate.articulation`.
2. Lege mit [`action`](ACTION.md) Ausholen, Kontakt, Nachbewegung und Erholung fest. Stimme Verformung und Ton auf das Kontaktbild ab.
3. Wenn die Bildzeiten feststehen, prüfe Schal oder Haare mit `secondary_motion` und `previewOnly: true`. Ohne Vorschauoption entstehen bearbeitbare Schlüsselbilder. Berechne sie nach Änderungen an Bewegung oder Timing erneut.
4. Prüfe [Konturen, Pixelgruppen und Verdeckungen](DETAIL.md) mit `pixel_checks`. Beurteile Hinweise wie eine vorübergehend verdeckte Schnalle im Kontext. Führe nach der letzten Korrektur `review` für die betroffenen Clips und Szenen aus und exportiere die aktuelle Fassung.
