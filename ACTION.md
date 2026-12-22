# Aktionen und Nachschwingen

## Vier Bewegungsphasen mit `action`

Der folgende Aufruf setzt einen vorhandenen Clip mit zehn Bildern voraus. Die Ebene `hut` trägt eine Mütze, `A` und `B` sind Palettenzeichen.

```json
{
  "project": "ritter", "animation": "schlag",
  "start": 0, "contact": 4, "follow": 5, "recovery": 7, "end": 9,
  "timing": { "anticipation": 240, "contact": 90, "follow": 120, "recovery": 230 },
  "cue": "hit",
  "deform": [{ "layer": "hut", "axis": "y", "anchor": [16, 10], "strength": 20, "offset": [-2, 0] }],
  "smears": [{ "frame": 3, "path": [[12, 4], [28, 1], [29, 18]], "colors": "AB", "width": 4 }]
}
```

Die Phasen beginnen in den Bildern `start`, `contact`, `follow` und `recovery`. Gezählt wird ab 0. `end` gehört zur Erholung. Bei mindestens vier Bildern kann der Server die Grenzen automatisch setzen. Im Beispiel erreicht der Schlag nach 240 ms den Kontakt. `sfx` kann dann beim Verknüpfen des Clips den Treffer vertonen.

- `timing` verteilt jede angegebene Phasendauer in 10-ms-Schritten exakt auf die vorhandenen Bilder. Jedes Bild dauert dabei 20 bis 5.000 ms. Andere Bilddauern bleiben erhalten.
- `deform` wirkt vor der Drehung auf einzelne Ebenen. `anchor` liegt im Koordinatensystem der Ebene. Standard ist ihr Drehpunkt oder die Mitte der unteren Kante der bemalten Fläche. `offset` versetzt die Ebene beim Ausholen und lässt sie nach dem Kontakt in Gegenrichtung ausschwingen. Halte an Gelenken den Versatz klein und prüfe die Anschlüsse.
- Für eigene Formen ersetze `axis` und `strength` durch `"keys": [[0,100,100],[4,125,80],[9,100,100]]`. Das sind Bild, Breite und Höhe in Prozent. Zwischen den Marken zählt die verstrichene Zeit.
- `smears` zeichnet eine Bewegungsschliere vom schmalen Ende bis zur Spitze in Bildkoordinaten. Zwei bis vier Punkte bilden eine Gerade oder eine Bézierkurve. `colors` läuft vom Rand zur Mitte. Mit `ops` kannst du die Schliere selbst zeichnen oder nachbessern. Radieren betrifft nur diese Schliere. Die abschließenden `cels` liegen darüber.

Ein erneuter Aufruf ersetzt die ganze Aktion. `clear: true` entfernt Markierungen, Verformungen, Schlieren und Tonhinweis. Die eingestellten Bilddauern bleiben bestehen.

## Haare, Schal oder Umhang mit `secondary_motion`

```json
{
  "project": "ritter", "animation": "schlag",
  "chain": ["schal", "saum"], "rest": [0, 0],
  "frequencyHz": 2.2, "damping": 0.48, "inertia": 1,
  "maxSwing": 35, "length": 7, "direction": 0, "loop": false
}
```

Der erste Knochen braucht einen bewegten Elternknochen. Jeder weitere hängt direkt am vorherigen. Lege vor der Simulation die Bewegung und die Bildzeiten fest. Die Feder reagiert auf Änderungen der Dreh- und Verschiebungsgeschwindigkeit. Der Befestigungspunkt folgt der Figur.

- Niedrigere `frequencyHz` ergibt ein weicheres Material. Bei `damping` unter 1 schwingt es nach, ab 1 kehrt es ohne freie Schwingung zurück. `inertia` steuert die Stärke der Reaktion.
- `length` in Pixeln und `direction` in Grad beschreiben das letzte Glied. 0 zeigt nach unten, 90 nach links. `maxSwing` begrenzt das Ausschlagen zusätzlich zu den Gelenkgrenzen.
- `loop: true` ist voreingestellt und berechnet einen wiederkehrenden Zustand für Winkel und Geschwindigkeit. `false` startet in Ruhe.

Der Aufruf schreibt bearbeitbare `keys.bones` für jedes Bild der gewählten Kette. Bestehende Offsets bleiben als abgetastete Positionen erhalten. Ohne `rest` dienen die bisherigen Drehwinkel als Sollbewegung. Nutze feste Ruhewerte wie im Beispiel, wenn du mehrere Varianten aus demselben Ausgangswinkel berechnen willst. Kontrolliere anschließend mit `review` auch die Gelenke und den Schleifenübergang.
