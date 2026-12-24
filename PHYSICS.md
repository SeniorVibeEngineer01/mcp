# Kontakte zwischen Szenenfiguren

In `compose_scene` nehmen nur Figuren mit `body` an der Simulation teil. Die Achsen folgen dem Bild. Positives X zeigt nach rechts, positives Y nach unten. Die Zahlen beziehen sich auf Weltpixel vor der Kamerafahrt. Figuren ohne `body` behalten ihren bisherigen Ablauf und dürfen sich frei überlagern.

## Zwei Figuren stoßen zusammen

Die Projekte `rot` und `blau` enthalten jeweils ein 8 × 8 Pixel großes Sprite. Die linke Figur trifft bei 200 ms auf die rechte. Beim elastischen Stoß tauschen die beiden gleich schweren Figuren ihre Geschwindigkeiten.

```json
{
  "project": "arena",
  "animation": "stoss",
  "frames": 10,
  "ms": 50,
  "actors": [
    { "project": "rot", "animation": "base", "x": 4, "y": 8,
      "body": { "velocity": [80, 0], "restitution": 1 } },
    { "project": "blau", "animation": "base", "x": 28, "y": 8, "body": {} }
  ]
}
```

## Körper

| Feld in `body` | Wirkung |
|---|---|
| `type` | `dynamic` reagiert auf Stöße und ist Standard. `static` bleibt fest. `kinematic` folgt dem `path` der Figur und kann dynamische Figuren schieben. Nur dieser Typ akzeptiert einen Pfad. |
| `box` | `[links,oben,Breite,Höhe]` relativ zur Sprite-Leinwand. Ohne Angabe zählt die ganze Leinwand einschließlich transparenter Ränder. `flip` spiegelt die Box mit. |
| `mass` | Masse des dynamischen Körpers, standardmäßig 1. |
| `velocity` | Anfangsgeschwindigkeit `[vx,vy]` in Pixeln pro Sekunde, standardmäßig null. |
| `gravity` | Vertikale Beschleunigung in Pixeln pro Sekunde zum Quadrat, standardmäßig null. Ein Boden benötigt eine eigene statische Figur. `groundY` dient der Fußprüfung. |
| `impulses` | Zum Beispiel `[{"frame":4,"x":0,"y":-80}]`. Zu Bildbeginn ändert sich die Geschwindigkeit um Impuls geteilt durch Masse. Bildnummern beginnen bei null. |
| `restitution` | 0 für unelastischen Kontakt, 1 für elastischen Abprall. |
| `friction` | Reibung beim Kontakt von 0 bis 1. Für Reibung und Abprall gilt jeweils der höhere Wert des Paars, standardmäßig 0. |

Masse, Geschwindigkeit, Schwerkraft und Impulse gelten ausschließlich für dynamische Körper. Die Figuren starten ohne Überschneidung. Zum Schieben eignet sich eine kinematische Figur mit Pfad und ein dynamischer Körper mit `restitution: 0`. Halte den Pfad so, dass die geschobene Figur Platz hat. Widersprüchliche Zwangsbewegungen und zu viele Kontakte führen zu einer Fehlermeldung.

## Kontrolle und Grenzen

`inspect` mit `animation` und `frame` liefert unter `timeline.physics` Positionen der Sprite-Oberkanten links, Geschwindigkeit und berührte Akteur-Indizes am Bildanfang. `analyze` und `review` zeigen unter `scene[].physics` den Anfang, das letzte sichtbare Bild und den Zustand nach dessen Dauer. `contacts` zählt berührte Bilder. `events` nennt auch Stöße zwischen den Bildern mit Zeitpunkt in Millisekunden und Impuls auf die jeweilige Figur. Der Bericht zeigt die ersten 24 Ereignisse pro Figur und nennt die Zahl der weiteren Ereignisse in `omittedEvents`.

Die Simulation arbeitet mit achsenparallelen Rechtecken. Sie bewegt das ganze Sprite. Arme, Konturen und drehende Gliedmaßen haben keine eigenen Körper in der Szene. Gleiche Parallaxefaktoren halten die sichtbaren Kontaktstellen zusammen. Für lineare Bewegungen berechnet der Server den Kollisionszeitpunkt zwischen den Bildern. Schwerkraft verwendet Teilschritte von höchstens 1/60 s. Jeder Schleifendurchlauf beginnt wieder im Ausgangszustand. Prüfe deshalb zusätzlich den Übergang in der Vorschau.
