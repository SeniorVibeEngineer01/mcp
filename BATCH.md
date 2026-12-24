# Viele Bilder mit einem Aufruf prüfen

`inspect_batch` misst einen ganzen Clip, einschließlich aller 180 möglichen Bilder. Für eine Regatta mit zwei Segelfarben genügt ein Aufruf.

```json
{
  "project": "regatta-nachtwasser",
  "animation": "regatta",
  "colors": ["#FF4040", "#4090FF"]
}
```

`frames` enthält die Bildnummern ab null, `atMs` den jeweiligen Beginn ab Clipstart und `durations` die Bildzeiten in Millisekunden. Mit `start`, `end` und `step` wählst du einen Ausschnitt. Beide Grenzen sind eingeschlossen. `totalMs` gilt für den gesamten Clip.

Die Einträge in `samples` folgen der Reihenfolge von `frames`. Die Koordinaten beziehen sich auf das sichtbare Bild nach Kamera und Parallaxe.

| Abfrage | Messung je Bild |
|---|---|
| `colors` | `[Anzahl, Schwerpunkt X, Schwerpunkt Y, links, oben, Breite, Höhe]` oder `null` bei null Treffern. Hexfarben oder Kürzel der Projektpalette. |
| `actors` | `[links, oben, sichtbare Pixel, Quellbild, Welt-X, Welt-Y]` je platzierter Figur. |
| `joints` | `[x, y, Zustand]` für den Gelenkpunkt. Die Sichtbarkeit betrifft nur diesen Punkt. |
| `details` | `[x, y, Zustand, ggf. verdeckende Ebene]` für einen Quellpixel wie bei `pixel_checks`. Fehlende Positionen erhalten `null`. |

`regions` begrenzt nur die Farbmessung. Jede Region ist ein Rechteck `[x,y,Breite,Höhe]` innerhalb des Bilds. Alle Farben werden pro Region gemeinsam gezählt. Ohne Farben misst eine Region alle deckenden Pixel. `layer` isoliert für die Farbmessung eine einzelne Ebene und schließt die anderen Abfragearten aus.

`actor` zählt platzierte Figuren ab 0. Bei `joints` steht `root` für Schulter oder Hüfte, `joint` für Ellenbogen oder Knie und `end` für Hand- oder Fußgelenk. Beim Zoomen bezeichnet die Koordinate die linke obere Ecke des vergrößerten Gelenkpixels. Das Pixel gilt als sichtbar, wenn mindestens ein Teil zu sehen ist.

```json
{
  "project": "hafen",
  "animation": "gruss",
  "actors": [0, 1],
  "joints": [{"actor": 0, "limb": "arm", "point": "end"}],
  "details": [{"name": "Auge", "actor": 1, "layer": "kopf", "at": [12, 8]}],
  "start": 2,
  "end": 18,
  "step": 2
}
```

`first` und `last` enthalten jeweils `[Bild, x, y]`. `stepX` und `stepY` geben die kleinste und größte Verschiebung zwischen benachbarten Messpunkten mit Position an. `pixelRange` zählt auch Bilder mit null Treffern. `bounds` umschließt alle Farbtreffer als `[links, oben, Breite, Höhe]`. `states` zählt die Sichtbarkeitszustände.

`summaryOnly: true` lässt die Einzelmessungen weg. Bei einer Antwort über 24.000 Byte geschieht das automatisch mit einem Hinweis. Verkleinere dann den Bereich oder wähle weniger Messreihen. Maximal 32 Reihen pro Aufruf sind möglich. Jede Farbe zählt einmal pro Region.

Vor dem Export bleibt `review` für die finale visuelle Kontrolle erforderlich.
