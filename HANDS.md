# Handhaltungen und perspektivische Verkürzung

Für das Beispiel braucht `schwimmer` eine 48 × 48 Pixel große Leinwand, die Ebenen `rumpf` und `arm` sowie die Palettenzeichen `A` bis `D`. Die Schulter liegt auf einem gezeichneten Pixel des Rumpfs. Übergebe zuerst diese Daten an `rig`.

```json
{
  "project": "schwimmer",
  "limbs": {
    "arm": {
      "kind": "arm", "parent": "rumpf", "root": [24, 24],
      "upper": 7, "lower": 8, "bend": "left", "width": 3,
      "colors": "ABCD", "taper": [5, 3, 2], "hand": "lang",
      "hands": {
        "lang":  { "grid": ".C./BDC/BDC/BC./.C.", "pivot": [1, 0] },
        "offen": { "grid": "..C../.BDCC/BCDDC/.C.C./.C...", "pivot": [2, 0] },
        "faust": { "grid": "BCC/BDC/BBB", "pivot": [1, 0] },
        "griff": { "grid": "BCB/D.B/BCB", "pivot": [1, 1], "follow": "angle" },
        "kante": { "grid": "C/C/B/B", "pivot": [0, 0] }
      }
    }
  },
  "rest": { "arm": [24, 39] }
}
```

`pivot` setzt den bezeichneten Pixel auf das Handgelenk. Spalte und Zeile zählen ab null, ohne Angabe gilt die Mitte. Jede Zeichnung hat gleich breite Zeilen, höchstens 31 × 31 Pixel. Punkte sind transparent. `follow` bestimmt die Drehung.

| Wert | Bezug |
|---|---|
| `lower` (Standard) | Unterarm. Die Finger zeigen in der Vorlage nach unten. |
| `angle` | Winkel der gehaltenen Requisite aus dem letzten optionalen Wert der IK- oder FK-Pose. |
| `fixed` | Feste Ausrichtung auf der Leinwand. |

`taper` gibt die Breiten an Schulter, Ellenbogen und Handgelenk in Pixeln an. Bei Beinen gelten Hüfte, Knie und Knöchel. Ohne Profil gilt überall `width`.

## Ein Schwimmzug mit `animate`

```json
{
  "project": "schwimmer", "animation": "kraul", "frames": 16, "ms": 70,
  "keys": {
    "fk": { "arm": [[0, -90, 8], [4, 0, 25], [8, 90, 10], [12, 180, 60]] }
  },
  "articulation": {
    "arm": [
      { "frame": 0, "hand": "lang" },
      { "frame": 3, "hand": "offen", "lower": 0.8 },
      { "frame": 4, "lower": 0.55 },
      { "frame": 5, "lower": 0.8 },
      { "frame": 6, "lower": 1 },
      { "frame": 9, "hand": "kante", "angle": 15 },
      { "frame": 14, "hand": null, "angle": 0 }
    ]
  }
}
```

Jeder Wert bleibt bis zur nächsten Angabe desselben Felds erhalten. `angle` dreht die Hand zusätzlich im Uhrzeigersinn. `hand: null` wählt wieder die Standardzeichnung oder das bisherige `tip`. Eine Änderung ersetzt die gesamte Spur des angegebenen Arms. Mit `"articulation": {"arm": []}` entfernst du diese Spur.

`upper` und `lower` in der Spur sind Längenfaktoren von 0,1 bis 1. Bei FK rückt das Handgelenk nach innen. Bei IK berechnet der Server den Ellenbogen mit den verkürzten Segmenten neu. Setze das Ziel entsprechend näher an die Schulter. Prüfe mit `review` die Silhouette und das Skelett. `unreachable` meldet unerreichbare Ziele. Bei fixierten Füßen und sichtbaren Griffen hat der Kontakt Vorrang. `projectionAdjusted` nennt die Bilder, in denen der Solver dafür wieder mehr Länge brauchte.

## Posen und Übergänge

`save_pose` speichert Handzeichnung, Winkel und Längenfaktoren. Bei `animate.poses` haben explizite Spuren unter `articulation` Vorrang. `pose_plan` hält die Zeichnung bis zur nächsten Pose und interpoliert in `tween` Winkel und Längen nach der Bilddauer.

`transition` wechselt in der Mitte der Überblendung zur nächsten Zeichnung. Winkel folgen dem kürzeren Bogen. `retarget` überträgt die Spuren mit der Zuordnung aus `limbMap`. Die Zielarme brauchen gleichnamige Handzeichnungen.
