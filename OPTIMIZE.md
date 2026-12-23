# Bewegungen verfeinern

`optimize_motion` sucht in einem vorhandenen Figurenclip nach besseren Bahnen für Arme und Beine. Der Clip braucht mindestens drei Bilder und eigene Spuren in `keys.ik3`, `keys.ik`, `keys.fk` oder `targets`. `base` und die Bewegung ganzer Szenenfiguren bleiben außen vor.

## Vorschau und Auswahl

```json
{
  "project": "boxerin-tiefenschlag",
  "animation": "tiefenschlag",
  "limbs": ["rear-arm"],
  "protectFrames": [5, 6],
  "variants": 3
}
```

1. Ohne `limbs` durchsucht der Server alle passenden Spuren. Bildnummern beginnen bei null. Die Vorschau lässt das Projekt unverändert.
2. Vergleiche Original und Vorschläge in der Reihenfolge von `sheets`. Gelbe Rahmen markieren Problemstellen des Originals. Für bis zu zwei geänderte Gliedmaßen zeigen Linien die Wege von Gelenk und Endpunkt. `changedFrames` und `changedPixels` beziehen sich auf alle Bilder, auch bei einer gekürzten Vorschau.
3. Rufe `optimize_motion` erneut mit `project`, `animation` und `apply` auf. Setze `apply` auf die exakte `id` der gewählten Variante. Die Antwort enthält den Bild- und Zeitvergleich. Mit `previewOnly: false` übernimmt schon der Suchaufruf die erste Variante, falls es eine gibt.
4. Prüfe den gespeicherten Clip und betroffene Szenen mit `review` vor dem Export. Achte besonders auf beabsichtigte Verdeckungen, den Treffmoment und den Schleifenübergang.

## Was bleibt erhalten?

Die Suche verändert lokale Ziele oder Winkel. Bildanzahl, Bildzeiten, Zeichnungen, Körpervolumen und die Art der Steuerung bleiben erhalten. Geschützt sind die Endbilder, markierte Haupt- und Zwischenposen, Aktionsphasen, Absprung und Landung sowie `protectFrames`. Bei dicht gesetzten räumlichen Zielen erkennt der Server zusätzlich kurze gehaltene Spitzen in Kamerarichtung. Sichere weitere wichtige Posen ausdrücklich.

Geschützte Bilder bleiben pixelgleich. Der räumliche Löser berücksichtigt die vorherige Beugung. An einem geschützten Bild darf das bearbeitete Knie oder der Ellenbogen deshalb räumlich höchstens um 1/16 Pixel abweichen. Die projizierte Gelenkposition, der Ansatz und das Endziel bleiben fest.

Die Prüfung berücksichtigt auch benachbarte Bilder, Standfüße, Griffe, neue Kollisionen und Gelenksprünge. `velocityChange` bewertet Geschwindigkeitsänderungen relativ zum bewegten Gelenkansatz mit dem gewählten Profil. Der Wert eignet sich nur für Vergleiche innerhalb derselben Suche. Ohne hinreichende Verbesserung bleibt `variants` leer. Vorhandene Fehler können verbleiben.

| Profil | Schwerpunkt |
|---|---|
| `natural` | Ausgewogene Bewegung, Standard |
| `preserve` | Möglichst kleine Änderungen |
| `smooth` | Gleichmäßigere Geschwindigkeiten |
| `dynamic` | Schnelle Akzente beibehalten |
| `locomotion` | Beine stärker gewichten |
| `loop` | Schleifenübergang stärker gewichten |

`maxCandidates` begrenzt die intern getesteten Bahnen auf 1 bis 2.000, standardmäßig 500. `maxMs` setzt ein weiches Zeitlimit von 100 bis 25.000 ms, standardmäßig 12.000 ms. Laufende Prüfungen und die Vorschau können länger dauern. Bis zu drei unterschiedliche Vorschläge werden ausgegeben.

## Optionale Beschleunigung mit Rust

Nach `npm ci` und `npm run build` kannst du mit installiertem Rust, Cargo und einem passenden Linker zusätzlich `npm run build:native` ausführen. Starte danach eine neue Codex-Sitzung. Der Build legt das plattformspezifische Node-API-Modul in `dist/native/` ab. Der normale Node-Build funktioniert auch ohne Rust.

Für räumliche `ik3`-Bewegungen übergibt der Server die Geometrie des Clips einmal an Rust. Der Kern berechnet Bewegungsbahnen, Gelenke und Kollisionen. Unabhängige Varianten laufen parallel. TypeScript prüft die Vorschläge vor der Auswahl erneut und rendert die Bilder. Die Bedienung in Codex bleibt gleich.

- `backend` zeigt `rust` oder `typescript`. `workers` gibt die Größe des Threadpools an. `searchMs` misst die Suche einschließlich der Datenübergabe. `elapsedMs` enthält zusätzlich Ausgangsanalyse und Bildprüfung. Das Erstellen der Vorschaubilder kommt danach.
- Ohne passendes Modul, bei abweichenden Ausgangsposen, beim Bearbeiten planarer Spuren oder bei einer vom Ziel abhängigen Schulterbewegung verwendet der Server TypeScript. Planare Gliedmaßen dürfen in der räumlichen Suche als Hindernisse mitwirken.
- `PIXELART_MOTION=typescript` erzwingt die Referenz. `PIXELART_MOTION=rust` meldet Lade- und Referenzfehler bei unterstützten Clips. Standard ist `auto`. `PIXELART_MOTION_THREADS` setzt beim Start des Rust-Pools 1 bis 16 Threads, standardmäßig bis zu vier.

`npm run test:native` baut das Modul und vergleicht beide Implementierungen. `npm run bench:motion -- artwork figur schlag 6` misst sechs Durchläufe pro Implementierung an einem vorhandenen räumlichen Clip. Ersetze den Speicherordner, die Projekt-ID und den Clipnamen durch deine Werte. Das Skript wechselt die Reihenfolge nach jeder Runde, prüft die Varianten und alle Vorschau-PNGs und lässt das Projekt unverändert. Ohne Argumente verwendet es die lokale Boxerin aus `runs/boxvergleich/artwork/`, sofern vorhanden.

## Fassungen wiederherstellen

Eine Vorschau gilt nur in derselben MCP-Sitzung für den unveränderten Projektstand. Der Server merkt sich die jeweils letzte Vorschau für bis zu acht Clips. Bei einer Übernahme sichert er das Original, die Empfehlung und eine abweichende Auswahl dauerhaft unter `.motion-versions` im Projektspeicher. `history: true` listet die IDs auf. `restore` mit einer dieser IDs ersetzt nur den gewählten Clip. Andere Clips und nachträglich geänderte Zeichnungen bleiben bestehen. Prüfe die wiederhergestellte Fassung erneut.
