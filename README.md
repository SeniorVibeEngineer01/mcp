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
| `index.html` | Offline-Player mit Zoom, Geschwindigkeit, Pause und Bildleiste. Bei animierten Skeletten schaltet „Gelenke“ die Hilfslinien ein. Leertaste startet und pausiert, Pfeiltasten wechseln das Einzelbild. |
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
| `rig` | Knochenhierarchie, Drehpunkte, Gliedmaßen, Winkelgrenzen, Grundpose und Requisiten einrichten |
| `gait` | Bearbeitbare Vorlagen für Ruhe, Gehen, Sprint, Sprung und vierbeinigen Trab erzeugen |
| `animate` | Clips mit Schlüsselbildern, Gelenkwinkeln, Hand- und Fußzielen, Standphasen und Einzelbilddetails bearbeiten |
| `save_pose` | Eine Pose aus einem Clip oder der Grundzeichnung zur späteren Verwendung speichern |
| `retarget` | Eine Bewegung auf ein kompatibles Skelett mit anderen Proportionen übertragen |
| `compress` | Zielspuren in Schlüsselbilder umwandeln und alle Pixel vor dem Speichern vergleichen |
| `compose_scene` | Vorhandene Clips im Hintergrundprojekt platzieren. `path` enthält aufsteigende absolute Schlüsselpositionen `[Bild,x,y]`. |
| `inspect` | Projekte auflisten, Ebenen mit `allLayers` gemeinsam lesen oder eine Pose mit `frame` eingrenzen |
| `preview` | Bis zu vier Clips über `animations` abrufen. `onion` zeigt die Nachbarbilder, `skeleton` die Gelenke und den Boden. |
| `analyze` | Leere Bilder, Randverluste, Wiederholungen und auffällige Übergänge finden. Bei Gelenken auch Standphasen, Griff, Sichtbarkeit und Korrekturvorschläge prüfen. |
| `undo` | Die letzte Änderung rückgängig machen. Pro Projekt bleiben bis zu 20 frühere Stände gespeichert. |
| `export` | Die angegebenen `animations` oder alle Clips exportieren |

Bildnummern und Koordinaten beginnen bei 0, der Ursprung liegt links oben. Die Palette ordnet einzelnen Buchstaben oder Ziffern RGB-Hexfarben zu. Die Leinwand ist anfangs transparent. Alle Pixel sind voll deckend oder transparent. Die Engine arbeitet mit ganzzahligen Positionen und skaliert ohne Weichzeichnung.

### Eine Figur mit Skelett animieren

> Nutze pixelart für eine 48 × 48 Pixel große Figur mit Schal. Lege mit rig Becken, Wirbelsäule und Kopf als Kette an. Binde den Schal an den Kopf und lass ihn zwei Bilder nachschwingen. Erzeuge mit gait einen Gang mit zwölf Bildern. Zeige mir den Gang mit und ohne Gelenke. Prüfe mit analyze, dass beide Schuhe in ihrer Standphase fest stehen. Speichere die Schrittpose und exportiere den Gang.

Die [Anleitung zum 2D-Skelett](BONES.md) enthält ein vollständiges Beispiel mit den MCP-Argumenten. Ein Clip verwendet die Hierarchie, sobald er `keys` hat. Vorhandene Animationen mit `tracks` und `targets` lassen sich weiterhin direkt abspielen. Die HTML-Ansicht zeigt die Bewegung. Änderungen an Posen, Timing oder Gelenken erfolgen über Codex im gespeicherten Projekt.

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

### Arme, Beine und Requisiten

> Nutze pixelart. Erstelle eine 64 × 64 Pixel große Botin im Profil, mit kontrastierenden Schuhen, Handschuhen und einer Umhängetasche. Definiere die Grundpose mit rig und rest. Animiere einen Gang mit zwölf Bildern und zwei Pixeln Vorschub pro Bild. Lass die Arme gegenläufig zu den Beinen schwingen. Prüfe normale Vorschau, Gelenke und alle Bodenkontakte einschließlich der Schleife. Korrigiere Knicke und exportiere den Gang.

Lege für jedes ganze Bein und jeden ganzen Arm eine Ebene an. Eine leere Befehlsliste `ops: []` reicht. Ordne die fernen Gliedmaßen hinter dem Rumpf und die nahen davor an. `rig` verknüpft Hüfte oder Schulter mit einem Punkt auf der unbewegten Elternebene. Dieser Punkt folgt ihrer Drehung und Verschiebung. Die Engine berechnet über inverse Kinematik, wo Knie oder Ellenbogen zwischen Ansatz und Ziel liegen.

Für eine vorhandene Figur `bote` mit den Ebenen `rumpf` und `bein` sowie den Palettenfarben A bis D könnte der Aufruf von `rig` so aussehen.

```json
{
  "project": "bote",
  "limbs": {
    "bein": {
      "parent": "rumpf", "kind": "leg", "root": [13, 15],
      "upper": 6, "lower": 6, "bend": "right", "width": 3,
      "colors": "ABCD", "tip": ".AAA./ABCCD/AAAAA"
    }
  },
  "rest": { "bein": [13, 26] }
}
```

`upper` und `lower` sind die beiden Segmentlängen in Pixeln. Bei senkrecht nach unten zeigendem Bein bedeutet `right` ein nach rechts gebeugtes Knie. Für ein Knie und einen Ellenbogen derselben Körperseite sind meist entgegengesetzte Beugerichtungen sinnvoll. `colors` benennt Kontur, Schatten, Grundfarbe und Licht. `tip` legt ein zentriertes Pixelraster für Handschuh, Stiefel oder Pfote fest.

Der folgende Aufruf von `animate` zeigt einen einzelnen Beinzyklus. Das zweite Bein einer gehenden Figur würde um zwei Bilder versetzt starten.

```json
{
  "project": "bote",
  "animation": "schritt",
  "frames": 4,
  "ms": 100,
  "targets": { "bein": [[15, 26], [13, 26], [11, 24], [13, 23]] },
  "ground": { "y": 27, "advanceX": 2 }
}
```

- `rest` setzt die Hand- und Fußpositionen in `base`. In anderen Clips aktiviert erst ein Eintrag in `targets` die jeweilige Gliedmaße. Sonst bleiben die normalen Zeichenbefehle der Ebene wirksam.
- Die Ziele sind absolute Positionen des Hand- oder Fußgelenks im Sprite. Kurze Listen wiederholen sich. Bei einer Korrektur die gesamte Liste des betroffenen Arms oder Beins angeben. `layerCels` kann die fertig gezeichnete Gliedmaße anschließend pro Bild verfeinern.
- Für eine Laterne die Ebene mit `pivot` am Griff anlegen und im Arm `held` auf ihren Namen setzen. Eine dritte Zielkoordinate gibt die Drehung des Gegenstands an. Gesteuerte Ebenen und ihre Requisiten dürfen keine gleichzeitigen `tracks` haben. Mit `onlyIn: ["signal"]` auf der Laternenebene erscheint diese nur im Signalclip. Eine leere Liste setzt die Beschränkung zurück.
- `ground.y` ist die unterste Pixelzeile der Sohle. `advanceX` beschreibt die Verschiebung der **Figur pro Bild** in der Spielwelt. Während des Kontakts muss der Schuh bei Vorschub +2 jeweils zwei Pixel nach links wandern. Ein negativer Vorschub passt zu einer Bewegung nach links. Ohne `advanceX` entfällt der Rutschtest. Eine Szene braucht eine passende Bewegung in `path`.

### Bewegungen prüfen

Vergleiche `preview` mit und ohne `skeleton: true`. Die Gelenkansicht markiert die Hierarchie violett, Ansätze weiß, Knie und Ellenbogen rosa, freie Endpunkte grün und fixierte Füße gelb. Rot zeigt unerreichbare Positionen oder Winkelgrenzen. `inspect` mit `animation` und `frame` liefert die berechneten Koordinaten unter `timeline.joints` und `timeline.bones`.

| Feld in `analyze` unter `motion` | Bedeutung |
|---|---|
| `limbs.<name>.unreachable` | Ziel außerhalb der Reichweite. Die Engine begrenzt die Länge und rundet aufs Pixelraster. |
| `boneLimits`, `limbs.<name>.limited` | Bilder, in denen eine Winkelgrenze die gewünschte Haltung einschränkt |
| `limbs.<name>.lockMiss` | Der Fuß erreicht die fixierte Position oder den Bodenkontakt nicht. Ansatz, Schrittlänge und Winkelgrenzen prüfen. |
| `detached`, `grip`, `hidden` | Lücke im gezeichneten Glied oder am Rumpf, fehlender Griffkontakt oder ausgeblendete Gliedmaße |
| `contacts`, `below`, `slip` | Standbilder, Pixel unter dem Boden oder eine Verschiebung entgegen dem erwarteten Stand. Bild 0 wird mit dem letzten Bild verglichen. |
| `airborne` | Bilder ohne abstützenden Fuß. Bei Sprüngen und im Sprint ist das erwünscht. |
| `abrupt`, `folded` | Ein Segment dreht sich gegenüber dem vorherigen Bild um mehr als 90° oder die Distanz vom Ansatz zum Ziel unterschreitet 20 % der Gesamtlänge. |
| `occluded` | Weniger als ein Viertel der gezeichneten Endpixel bleibt sichtbar. Im Profil können Rumpf oder Vorderbein das hintere Glied kurz verdecken. |
| `suggestions` | Bis zu acht optionale Zielkorrekturen je Clip. Die Suche prüft beide Nachbarbilder und lässt Standfüße unverändert. Änderungen erfolgen erst per `animate`. |

Auch bei leeren Fehlerlisten lohnt die Sichtprüfung. Achte auf gut unterscheidbare Silhouetten, die Gewichtsverlagerung und die Wirkung des Armschwungs.

Projekt-IDs beginnen mit einem Kleinbuchstaben und enthalten bis zu 48 Kleinbuchstaben, Ziffern, Bindestriche und Unterstriche. Pro Projekt sind bis zu 512 × 512 Pixel, 64 Ebenen, 32 Clips inklusive `base` und 2 MB Projektdaten möglich. Ein Clip umfasst bis zu 180 Bilder und insgesamt höchstens 18 Millionen Pixel. Bildzeiten liegen bei 20–5000 ms in Zehnerschritten. Eine Szene kann bis zu 16 Figuren enthalten. Verschachtelte Szenen sind ausgeschlossen.

## Tests

```powershell
npm test
npm run format:check
```

Diese Tests laufen ohne Modellaufrufe. Der optionale Browsertest verwendet eine lokale Chrome- oder Edge-Installation. Mit `CHROME_PATH` kannst du eine ausführbare Chromium-Datei angeben.

### Echter Codex-Test

Der [Testbericht mit Messwerten und Sichtprüfung](TESTBERICHT.md) dokumentiert den Szenentest und den zusätzlichen Bewegungstest.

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

### Bewegungstest mit Codex

```powershell
npm run test:codex -- bewegung --limbs
```

Vier neue Sol-Sitzungen bearbeiten die [Bewegungsaufgaben](bench/limbs.ts). Sie erzeugen Botin und Luchs mit sieben Clips. Der Test prüft auch die Schritte, den Griff der Laterne, die diagonalen Beinpaare im Trab und die Unverändertheit früherer Posen. `runs/bewegung/bewegung.html` spielt die Bilder offline mit Zeitlupe, Gelenkansicht und Kontaktanzeige ab. Für einen weiteren Test einen neuen Laufnamen wählen. Bei einer Unterbrechung setzt `npm run test:codex -- weiter bewegung --limbs` die Arbeit ab der ersten ungeprüften Aufgabe fort.

### Skelett und Bewegungsübertragung mit Codex

```powershell
npm run test:codex -- skelett --bones
```

Zwei Sol-Sitzungen bearbeiten die [Skelettaufgaben](bench/bones.ts). Die erste zeichnet eine Pilotin, erzeugt einen Gang, speichert eine Pose und animiert ein Winken. Die zweite zeichnet einen kleineren Waldläufer und überträgt den Gang. Der Test prüft unter anderem die Werkzeugaufrufe, Hierarchie, Gelenke, Standphasen, identischen Bildzeiten und exportierten Pixel. Die Vorschau liegt unter `runs/skelett/bewegung.html`. Auch hier lässt sich der Lauf mit einem neuen Namen und dem bisherigen Laufnamen vor `--bones` fortsetzen.
