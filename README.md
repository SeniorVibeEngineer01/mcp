# Pixel-Art mit Codex

Codex zeichnet eigene Figuren, animiert einzelne Körperteile und setzt die Figuren in Szenen ein.
Der lokale MCP-Server `pixelart` speichert die Projekte und liefert Codex vergrößerte PNG-Vorschauen zur Kontrolle.
Du kannst eine Grafik später per Text ändern. Zum Abspielen reicht ein Browser.

## Einrichten

Du brauchst Node.js ab 20, npm und die angemeldete Codex-CLI. Führe die Befehle im Stammordner dieses Repositories aus.

```powershell
npm ci
npm run build
codex mcp get pixelart
codex
```

In einer neuen Sitzung zeigt `/mcp` den Server. Die [Projektkonfiguration](.codex/config.toml)
gilt für dieses vertrauenswürdige Repository. Codex startet `node dist/src/server.js` selbst über
[STDIO](https://developers.openai.com/codex/mcp/). Öffne Codex im Stammordner, damit der relative Pfad stimmt.
Zum Einsatz in einem anderen Projekt kannst du in dessen MCP-Konfiguration absolute Pfade angeben.

```toml
[mcp_servers.pixelart]
command = "node"
args = ["C:/Github/mcp/dist/src/server.js", "C:/Github/mein-spiel/artwork"]
```

Der zweite Pfad legt den Speicherordner fest. Die Zeichenengine läuft lokal. Für die Modellaufrufe braucht Codex seine übliche Verbindung. Ein weiterer Bilddienst oder ein Grafikeditor entfällt.

## So arbeitest du mit Codex

> Nutze pixelart. Zeichne einen eigenständigen 48×48-Pixel-Ritter mit nachtblauer Rüstung, rotem Umhang und goldener Schnalle. Lege Kopf, Arme, Beine, Klinge und Umhang als eigene Ebenen mit Drehpunkten an. Zeige mir die Grundpose. Animiere einen Lauf mit acht Bildern und eine Ruhepose mit sechs Bildern. Prüfe die Bilder, korrigiere den Bodenkontakt und exportiere beide Animationen.

> Öffne das Projekt wieder. Ändere nur den Umhang im Laufzyklus. Lass den Saum zwei Bilder später als die Schulter ausschwingen. Prüfe den Übergang vom letzten zum ersten Bild und exportiere den Lauf erneut.

> Zeichne eine Waldlichtung mit Lichtstrahlen. Setze zwei gespeicherte Figuren auf den Weg und animiere die Leuchtkäfer. Die Szene soll als Schleife sechs Sekunden dauern. Verwende 60 Bilder mit je 100 ms.

Die Projekte liegen unter `artwork/<projekt>.json`. Ein neuer Export erzeugt einen eigenen Ordner unter `artwork/exports/<projekt>/`.

| Datei | Verwendung |
|---|---|
| `index.html` | Offline-Player mit Zoom, Geschwindigkeit, Pause und Bildleiste. Leertaste startet und pausiert, Pfeiltasten wechseln das Einzelbild. |
| `animation.gif` | Direkt abspielbare Schleife mit Transparenz |
| `frames/000.png` usw. | Verlustfreie Einzelbilder in Originalgröße |
| `sheet.png` und `sheet.json` | Spritesheet mit Position, Größe und Dauer jedes Bildes |

Der Player enthält die Bilddaten und lässt sich einzeln weitergeben. Szenen referenzieren ihre Figuren über die Projekt-ID. Kopiere beim Umzug auch deren Projektdateien. Ein erneuter Export übernimmt Änderungen an den verknüpften Figuren. Bereits exportierte Dateien bleiben erhalten.

## Werkzeuge

| MCP-Werkzeug | Einsatz |
|---|---|
| `create_project` | Größe, Palette und Ebenen von hinten nach vorne anlegen. Die Grundpose `base` entsteht automatisch. |
| `draw` | Viele Zeichenbefehle und Ebenen bündeln. `replace` ersetzt die Zeichenbefehle der genannten Ebenen. |
| `edit` | Bereiche kopieren, verschieben, spiegeln, umfärben, Ebenen sortieren oder Einzelbilder korrigieren |
| `animate` | Benannte Clips mit Posen, Einzelbilddetails und Timing anlegen oder ändern |
| `compose_scene` | Vorhandene Clips im Hintergrundprojekt platzieren. `path` enthält aufsteigende absolute Schlüsselpositionen `[Bild,x,y]`. |
| `inspect` | Projekte auflisten, Ebenen mit `allLayers` gemeinsam lesen oder eine Pose mit `frame` eingrenzen |
| `preview` | Bildübersichten für bis zu vier Clips über `animations` abrufen. `onion` markiert vorherige und folgende Silhouetten. |
| `analyze` | Leere Bilder, verlorene Randpixel, Wiederholungen, auffällige Übergänge und kurz auftauchende Farben finden |
| `undo` | Die letzte Änderung rückgängig machen. Pro Projekt bleiben bis zu 20 frühere Stände gespeichert. |
| `export` | Die angegebenen `animations` oder alle Clips exportieren |

Bildnummern und Koordinaten beginnen bei 0, der Ursprung liegt links oben. Die Palette ordnet einzelnen Buchstaben oder Ziffern RGB-Hexfarben zu. Die Leinwand ist anfangs transparent. Alle Pixel sind voll deckend oder transparent. Die Engine arbeitet mit ganzzahligen Positionen und skaliert ohne Weichzeichnung.

### Beispiel für zwei MCP-Aufrufe

`create_project` erzeugt einen kleinen Lichtpunkt mit eigenem Glanz.

```json
{
  "project": "funke",
  "width": 16,
  "height": 16,
  "palette": { "G": "E7A949", "W": "FFF9B2" },
  "layers": [
    { "name": "glanz", "pivot": [7, 7], "ops": ["grid 5 5 ..G../.GGG./GGWGG/.GGG./..G.."] }
  ]
}
```

`animate` lässt ihn schweben. Die Einzelbildkorrektur folgt der Bewegung der Ebene.

```json
{
  "project": "funke",
  "animation": "schweben",
  "durations": [120, 100, 160, 100],
  "tracks": { "glanz": [[0, 0], [1, -1], [1, -2], [0, -1]] },
  "layerCels": { "glanz": { "2": ["dot W 7 6 6 7 8 7 7 8"] } }
}
```

Eine Pose hat die Form `[dx,dy]` oder `[dx,dy,Grad]` mit Drehung im Uhrzeigersinn um `pivot`.
`false` blendet die Ebene aus. Kurze Spuren wiederholen sich. `layerCels` ändern die Ebene vor ihrer Bewegung.
`cels` zeichnen nach allen Ebenen und Figuren, zum Beispiel für Funken. Beim Aktualisieren mit `animate`
werden nur die genannten Spuren und Einzelbildeinträge ersetzt. `replace: true` setzt den Clip vollständig zurück.

| Zeichenbefehl | Wirkung |
|---|---|
| `dot G 4 2 6 3` | Zwei Pixel setzen |
| `line W 2 3 6 3 7 4` | Linienzug |
| `box G 2 4 5 3` oder `oval G 2 4 5 3` | Gefüllte Form ab x=2, y=4, Breite 5, Höhe 3 |
| `poly G 1 4 4 1 7 4` | Gefülltes Polygon |
| `grid 2 1 .W./WGW/.W.` | Zeilen durch Schrägstriche getrennt, Punkt überspringt, Minus löscht |
| `rep 3 4 0 dot W 1 1` | Drei Wiederholungen mit je vier Pixeln Abstand |
| `move 1 1 4 4 2 0` oder `copy 1 1 4 4 2 0` | Bereich um zwei Pixel nach rechts versetzen oder kopieren |
| `flipX 1 1 4 4`, `flipY 1 1 4 4` | Bereich spiegeln |
| `recolor G W 1 1 4 4` | Farbe im Bereich ersetzen. Ohne Bereich gilt die ganze Ebene. |

Projekt-IDs beginnen mit einem Kleinbuchstaben und enthalten bis zu 48 Kleinbuchstaben, Ziffern, Bindestriche und Unterstriche. Pro Projekt sind bis zu 512 × 512 Pixel, 64 Ebenen, 32 Clips inklusive `base` und 2 MB Projektdaten möglich. Ein Clip umfasst bis zu 180 Bilder und insgesamt höchstens 18 Millionen Pixel. Bildzeiten liegen bei 20–5000 ms in Zehnerschritten. Eine Szene kann bis zu 16 Figuren enthalten. Verschachtelte Szenen sind ausgeschlossen.

## Tests

```powershell
npm test
npm run format:check
```

Diese Tests laufen ohne Modellaufrufe. Der optionale Browsertest verwendet eine lokale Chrome- oder Edge-Installation. Mit `CHROME_PATH` kannst du eine ausführbare Chromium-Datei angeben.

### Echter Codex-Test

Der [Testbericht mit Messwerten und Sichtprüfung](TESTBERICHT.md) dokumentiert die zwei ersten Durchläufe.

```powershell
codex login status
npm run test:codex -- vorher
# Nach einer Verbesserung denselben Test mit einem neuen Laufnamen starten
npm run test:codex -- nachher
npm run compare -- vorher nachher
```

Ein Durchlauf startet fünf frische [Codex-CLI-Prozesse](https://developers.openai.com/codex/noninteractive/) mit `gpt-6.2-sol` und `model_reasoning_effort=medium`. Das verbraucht Modellkontingent. Der Test registriert den gebauten Server nur für den jeweiligen Prozess. Codex läuft mit schreibgeschützter Shell, die Grafikwerkzeuge arbeiten im eigenen Testordner. Der Test verwendet die bestehende CLI-Anmeldung und wechselt bei einem Fehler kein Modell.

Die [festen Aufgaben](bench/tasks.ts) bauen aufeinander auf. Erst zeichnet Sol den Ritter, dann animiert es ihn. Es folgen der Walddrache, die gezielte Umhangkorrektur und eine gemeinsame Waldszene. Der Test vergleicht CLI-Ereignisse und Serverprotokoll, verlangt echte Vorschauen und Analysen und liest GIF, PNGs und Spritesheet pixelgenau zurück. Er prüft auch, dass eine Korrektur andere Clips unverändert lässt. Rand- und Bewegungshinweise erfordern eine Sichtprüfung. Ein Baum darf beispielsweise über den Bildrand hinausragen.

Unter `runs/<name>/` liegen die Aufträge, Messwerte, Projektstände und Bildübersichten. Der Vergleich erzeugt `runs/nachher/vergleich.html` mit bewegten Vorschauen und Links zu den Playern beider Durchläufe. Behalte dafür beide Ordner. Ein abgebrochener Lauf lässt sich mit `npm run test:codex -- fortsetzung vorher` ab der ersten ungeprüften Aufgabe in einem neuen Ordner fortsetzen. Für einen unabhängigen Vergleich immer zwei neue Durchläufe verwenden.
