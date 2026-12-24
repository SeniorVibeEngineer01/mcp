# Kamera und Parallaxe

`animate` und `compose_scene` akzeptieren optional `camera`. Das folgende Beispiel bewegt die Kamera in einem vorhandenen Clip von links nach rechts. Zwischen Bild 12 und 24 zoomt sie auf die doppelte Größe. Die Ebene `himmel` bleibt beim Schwenken stehen. `berge` wandert mit einem Viertel der Kamerageschwindigkeit über den Bildschirm. Die zweite Figur erhält die halbe Geschwindigkeit für die Parallaxe.

```json
{
  "project": "hafen",
  "animation": "fahrt",
  "camera": {
    "keys": [
      { "frame": 0, "x": 0, "y": 0 },
      { "frame": 12, "x": 24, "y": 0 },
      { "frame": 24, "x": 48, "y": 8, "zoom": 2 }
    ],
    "interpolation": "smooth",
    "layers": { "himmel": 0, "berge": 0.25 },
    "actors": { "1": 0.5 },
    "tile": { "berge": "x", "boden": "x" }
  }
}
```

Der Aufruf über `animate` setzt einen bestehenden Clip mit mindestens 25 Bildern, den genannten Ebenen und zwei Figuren voraus. Bei einer neuen Szene gib zusätzlich die Bildzeiten und die Figuren über `compose_scene` an. Ein neues Kameraobjekt ersetzt die gesamte Kamerafahrt. Mit `"camera": null` entfernst du sie.

## Bildausschnitt

- `x` und `y` geben die Weltposition der linken oberen Bildecke an. Positive Werte schieben die Zeichnung nach links bzw. oben. Die Ausgabe behält die Projektgröße.
- `frame` beginnt bei 0 und muss pro Schlüsselbild steigen. Die Kamera berücksichtigt die Bilddauer. `linear` ist die Vorgabe, `smooth` bremst an den Schlüsselbildern ab und `step` wechselt direkt. Vor dem ersten und nach dem letzten Schlüsselbild hält die Kamera die jeweilige Position.
- `zoom` reicht von 1 bis 8. Ohne Angabe bleibt der zuletzt gesetzte Zoom erhalten. Zwischenwerte werden auf ganze Stufen gerundet. Bei Zoom 2 entspricht ein halbes Weltpixel genau einem Ausgabepixel.
- `layers` und `actors` multiplizieren die Kameraverschiebung mit Faktoren von 0 bis 4. Die Vorgabe ist 1. Für ein vollständiges Skelett verwende den Index der platzierten Figur. Die Kamera des Quellclips gilt nur bei eigener Wiedergabe.
- `tile` wiederholt eine Hintergrundebene in voller Projektgröße entlang `x`, `y` oder `both`. Zeichne passende Kanten, damit an der Naht kein Sprung sichtbar ist.

Nutze `inspect` mit `animation` und `frame` für die Kameraposition und `pixel_checks` für einzelne sichtbare Details. Prüfe mit `review` den fertigen Bildausschnitt samt Skelett. Die Analyse von Bodenkontakt, Gelenken und Kollisionen bleibt in Weltkoordinaten. Bildfüllendes Wetter ohne Positionsangabe und die abschließenden `cels` bleiben im Bildschirmraum. Lokale Effekte folgen ihren Ankern.
