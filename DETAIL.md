# Pixelgruppen, Konturen und verdeckte Details

`review` und `analyze` liefern unter `pixels` die Häufigkeit auffälliger Muster, bis zu drei Beispiele und den Status der mit `protect` markierten Pixel. `pixel_checks` untersucht denselben Clip genauer. Die Prüfung verändert keine Zeichnung.

```json
{
  "project": "kraul-ninja",
  "animation": "kraul",
  "details": [
    { "name": "Auge", "layer": "kopf", "at": [44, 16] }
  ],
  "limit": 4
}
```

`at` bezeichnet einen Quellpixel der Ebene vor Verformung und Drehung. Die Prüfung verfolgt die belegte Position in der jeweiligen Zeichnung. Wandert das Auge in einer Ersatzzeichnung, prüfe auch die neue Position. In einer Szene wählt `actor: 0` die erste Figur. `ignore: [5, 6]` kennzeichnet beabsichtigte Pausen wie ein Blinzeln. Ohne `details` wählt das Werkzeug bis zu 16 geschützte oder seltene, kontrastreiche Punkte aus gezeichneten Ebenen. Mit `auto: true` ergänzt es eine eigene Liste. `auto: false` schaltet die automatische Auswahl ab.

`details[].counts` zählt sichtbare, verdeckte und fehlende Bilder. `spans` zeigt die ersten acht Abweichungen mit nullbasierten, inklusiven Grenzen. Beim Beispiel aus dem Ninja-Test liegt `naharm` in Bild 24 bis 27 über dem Auge. In den übrigen 28 Bildern ist es sichtbar.

| Zustand | Bedeutung |
|---|---|
| `visible` | Mindestens ein Abbild des Quellpixels ist sichtbar. |
| `occluded` | `by` nennt die überdeckende Ebene, Figur, `@effect` oder `@overlay`. Das gilt auch bei identischen Farben. |
| `missing` / `erased` | Am Quellort fehlt Farbe oder eine spätere Überlagerung hat den Pixel gelöscht. |
| `lost` / `clipped` | Der Punkt geht bei der Transformation verloren oder verlässt den Bildbereich. |
| `hidden` / `ignored` | Die Ebene ist in dieser Pose ausgeblendet oder der Nutzer hat das Bild ausgenommen. |

Die Mustersuche zählt pro Bild Einzelpixel, kleine abgetrennte Gruppen, Löcher, unregelmäßige Stufen, wechselnde Konturstärken, parallel abgestufte Farbbänder, lokale Helligkeitsausreißer und Flackern vor ruhiger Umgebung. Auch der Schleifenübergang wird geprüft. Mit `layer` beschränkst du die Mustersuche auf eine Ebene. Die Sichtbarkeit bezieht sich weiterhin auf das fertige Bild.

`findings` und die Zeilen des vergrößerten Bilds stehen in derselben Reihenfolge. Die mittlere Spalte markiert die Stelle im ersten betroffenen Bild, links und rechts siehst du die Situation davor und danach. Bei einem Standbild gibt es eine Spalte. `limit` begrenzt die Beispiele auf 1 bis 12, `crops: false` spart die Bildausgabe. Beurteile Hinweise wie gewollte Lichtpunkte und Überdeckungen im Zusammenhang. Prüfe jede Korrektur erneut mit `review`.
