# Praxistest mit Codex und GPT-6.2 Sol

Am 21. Dezember 2026 hat Codex CLI 0.179.0 unter Windows zwei komplette Durchläufe mit je fünf frisch gestarteten Sitzungen abgeschlossen. Beide liefen mit `gpt-6.2-sol`, Reasoning `medium`, denselben [Aufträgen](bench/tasks.ts) und eigenen leeren Projektverzeichnissen. Beide verwendeten den MCP-Server. Jede Sitzung griff für Folgeaufgaben auf die gespeicherten Projekte des jeweiligen Laufs zu.

## Messwerte

| Messung über alle fünf Aufgaben | Erster Lauf | Zweiter Lauf |
|---|---:|---:|
| Laufzeit der Codex-Prozesse | 590,714 s | 674,387 s |
| Davon Vorschau, Analyse und Export im Server | 9,538 s | 9,846 s |
| MCP-Aufrufe laut CLI | 118 | 121 |
| Aufrufe ohne Eintritt in den Werkzeughandler | 3 | 3 |
| Im Werkzeughandler abgewiesene Aufrufe | 2 | 1 |
| Korrekturen nach Sichtprüfung je Clip, summiert | 12 | 14 |
| Eingabetokens insgesamt | 1.441.051 | 1.842.562 |
| Davon aus dem Cache | 1.315.063 | 1.732.763 |
| Eingabetokens ohne Cache | 125.988 | 109.799 |
| Ausgabetokens | 24.378 | 27.673 |

Die zweite Version benötigte 12,8 % weniger Eingabetokens außerhalb des Caches. Die Gesamtlaufzeit stieg um 14,2 %, die Ausgabetokens um 13,5 %. Bei zwei unabhängig gezeichneten Varianten lässt sich daraus kein allgemeiner Geschwindigkeitsvorteil ableiten. Die Zeit im Server machte jeweils weniger als zwei Prozent der Laufzeit aus.

Die CLI meldet die Tokenzahlen über `turn.completed`. Die Tabelle zählt eine Korrektur, wenn nach einer Vorschau derselbe Clip geändert wurde. Mehrere Änderungen ohne erneute Sichtprüfung zählen zusammen. Die Zeiten umfassen die Modellarbeit und die Werkzeugaufrufe. Die Prüfung der Ergebnisdateien erfolgt anschließend.

## Ergebnisse pro Aufgabe

| Aufgabe | Sekunden vorher / nachher | MCP-Aufrufe vorher / nachher | Sichtprüfung |
|---|---:|---:|---|
| Ritter, 48 × 48 | 83,5 / 78,8 | 8 / 8 | Beide Silhouetten sind klar. Die zweite Pose hält die Klinge höher und trennt Helm, Griff und Brust durch hellere Stahlkanten. |
| Ruhe, Lauf, Angriff | 131,9 / 156,8 | 35 / 33 | Die drei Clips ließen sich gemeinsam prüfen. Die zweite Variante erforderte zusätzliche Kontrollen der Schwertspitze. |
| Walddrache, 32 × 32 | 104,3 / 110,1 | 26 / 21 | Auge und Schwanz bleiben im Sprung lesbar. Die zweite Variante zeigt eine deutlich geduckte Ausgangspose. |
| Umhang korrigieren | 50,2 / 72,5 | 11 / 16 | Der Saum folgt der Schulter zeitversetzt. Nur der Laufclip hat sich geändert. |
| Waldlichtung, 320 × 180 | 220,8 / 256,2 | 38 / 43 | Beide Szenen zeigen die Reaktion des Drachen auf den Schwertschwung. Die zweite hebt die Figuren durch Kontaktschatten und einen hellen, geschwungenen Weg hervor. |

Jeder Lauf ergab neun geprüfte Exporte mit insgesamt 113 Einzelbildern einschließlich beider Fassungen des Laufzyklus. Die GIF- und PNG-Bilder sowie die Ausschnitte im Spritesheet stimmten pixelgenau mit dem jeweils gerenderten Projekt überein. Beide Waldszenen haben 60 Bilder zu je 100 ms. Die erste zeichnet an den Außenkanten Bäume und Gräser über die Leinwand hinaus. Die zweite Szene bleibt vollständig im Bild.

## Verbesserungen und Nachprüfung

Nach dem ersten Lauf kamen gemeinsame Vorschauen und Analysen für mehrere Clips, eine Sammelabfrage der Ebenen sowie individuelle Änderungen einer Ebene pro Bild hinzu. Die Analyse berücksichtigt die Bewegung des Figurenschwerpunkts. Beim Sprung des ersten Drachen entfallen dadurch sieben Warnungen, während der schnelle Schwertschwung weiterhin zur Sichtprüfung markiert wird.

Im zweiten Lauf wurden zwei Drehpunkteingaben und ein Bildausschnitt wegen als Text übermittelter Koordinaten abgelehnt. Sol hat die Aufrufe korrigiert. Der Server beschreibt die Elemente solcher Listen jetzt ausdrücklich als Ganzzahlen. Eine zusätzliche Sol-Sitzung über die normale Projektkonfiguration hat danach einen Lichtpunkt mit Drehpunkt angelegt und den Bildausschnitt auf Anhieb abgerufen.

Der zweite Schwertangriff zeigte einen Fehler bei der Kombination von Drehung und Verschiebung. Die Engine prüft die Bildgrenze jetzt erst nach beiden Transformationen. Das stellt vier Pixel in Bild 4 und zwei Pixel in Bild 6 wieder her, jeweils ab 0 gezählt. Die übrigen Bilder des Angriffs blieben identisch. Die zusätzliche Sol-Sitzung hat den Angriff geprüft und erneut exportiert. Es gab keine Randverluste mehr. Dieser Nachtest ist von den beiden Messreihen getrennt.

Die [Anleitung](README.md) beschreibt den Wiederholungstest. `npm run compare -- baseline final` erstellt bei vorhandenen Laufordnern die lokale Galerie `runs/final/vergleich.html` mit den ursprünglichen Messständen. Der korrigierte Export liegt lokal unter `artwork/exports/knight/`. Die Messordner und Grafiken sind von Git ausgenommen.

## Bewegungsprüfung für Arme, Beine und Pfoten

Am 21. Dezember 2026 liefen vier weitere, frisch gestartete Codex-Sitzungen mit `gpt-6.2-sol` und Reasoning `medium` im vollständigen Lauf `limbs4`. Jede verwendete den lokalen MCP-Server. Die zuvor ausgeführten Entwicklungsversuche und die zwei gezielten Nachtests sind separat ausgewiesen. Die [Aufgaben](bench/limbs.ts) lassen sich mit `npm run test:codex -- gelenke --limbs` wiederholen.

### Was sich sichtbar verbessert hat

| Vergleich am selben Sprite | Vorher | Nach der Korrektur |
|---|---:|---:|
| Größte Drehung eines Unterschenkels zwischen zwei Sprintbildern | 136,9° | 60,3° |
| Größte Drehung eines Unterarms zwischen zwei Sprungbildern | 159,8° | 59,0° |
| Bilder mit Pfoten auf Bodenzeile 30 beim Walddrachen | 4 von 8 | 8 von 8 |

Für die ersten beiden Zeilen wurde der Zwischenstand aus `limbs1/2` kopiert und gezielt von Sol über MCP überarbeitet. Gemessen wurde der Winkel zwischen den Vektoren vom Knie zum Fuß bzw. vom Ellenbogen zur Hand aus je zwei aufeinanderfolgenden Bildern einschließlich des Schleifenübergangs. Die Zahlen beziehen sich auf die gerundeten Pixelpositionen. Die stärkste Änderung sieht man beim Kreuzen der Beine im Sprint und beim Aufrichten aus der Hocke. Der Dateivergleich zeigte genau acht geänderte Ziele. Standphasen, alle anderen Spuren und Bildzeiten sind identisch. Für diese Korrektur brauchte Sol 65,711 s, 18 MCP-Aufrufe, 196.048 Eingabetokens einschließlich 169.845 aus dem Cache und 2.622 Ausgabetokens.

Der Walddrache ist eine separate Bearbeitung über den MCP-Client. Im alten Clip lag der tiefste Pfotenpixel ab Bild 4 auf Zeile 29. Der zusätzliche Clip `drake/trot` verwendet dieselben Körper-, Kopf- und Schwanzspuren sowie dieselben Bildzeiten. Jetzt tragen stets zwei diagonale Beine das Gewicht. Der alte Clip bleibt als `drake/walk` erhalten. Alle bestehenden Clips wurden pixelgenau mit `creature` verglichen.

### Vollständiger Lauf mit neu gezeichneten Figuren

| Aufgabe | Sekunden | MCP-Aufrufe | Korrekturen | Eingabe ohne Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|
| Botin mit Ruhepose und Gang | 106,407 | 21 | 4 | 17.687 | 4.185 |
| Sprint und Sprung | 157,989 | 48 | 9 | 28.713 | 6.251 |
| Laterne am Handgelenk | 87,704 | 41 | 4 | 29.795 | 3.070 |
| Luchs im Trab und Sprung | 105,560 | 18 | 4 | 16.741 | 4.411 |
| **Summe** | **457,660** | **128** | **21** | **92.936** | **17.917** |

Von 1.431.155 Eingabetokens kamen 1.338.219 aus dem Cache. Die Werkzeughandler benötigten zusammen 6,816 s. Davon entfielen 6,250 s auf Vorschau, Analyse und Export. Alle 128 CLI-Aufrufe erreichten den Server und wurden erfolgreich ausgeführt. Die Korrekturen zählen wie im Szenentest die Änderungen je Clip nach einer Bildvorschau. Die Erkennung verdeckter Hände und Füße wurde während der Entwicklung ergänzt. Anschließend wurden alle fertigen Projekte mit der letzten Version vollständig nachgeprüft.

- **Botin, 64 × 64 Pixel.** Beim Gehen trägt das nahe Bein die Bilder 0–5, das ferne die Bilder 6–11. Bei jedem Bodenkontakt gleicht der Fuß den Vorschub aus. Im Sprint sind die Bilder 4–5 und 10–11 in der Luft. Der beidfüßige Sprung hat fünf Flugbilder. Der hintere Schuh ist im Sprint in Bild 3 weitgehend verdeckt. Die hintere Hand verschwindet zeitweise hinter dem Oberkörper. Die Gelenkansicht macht beide Bewegungen nachvollziehbar.
- **Laterne.** Der Griff bleibt zwölf Bilder an der Hand, beide Füße bleiben stehen. Die Laterne ist auf `signal` begrenzt. Alle vorherigen Posen und Zeiten einschließlich `base` stimmen mit dem gespeicherten Stand vor dem Anbau überein.
- **Luchs, 48 × 48 Pixel.** Im Trab wechseln die diagonalen Beinpaare nach vier Bildern. Beim Sprung heben die Vorderpfoten ein Bild früher ab und landen ein Bild vor den Hinterpfoten. In der endgültigen Fassung meldet die Analyse in beiden Clips keine weitgehend verdeckte Pfote.

Die sieben Clips enthalten zusammen 74 Bilder. Für alle vier Gliedmaßen je Bild waren die Listen für unerreichbare Ziele, getrennte Gelenke, verloren gegangene Griffe, ausgeblendete Glieder, Bodendurchdringung, Rutschen, Drehungen über 90° und extreme Beugung leer. Kein Bild war abgeschnitten. Mit den beiden Drachenclips wurden 90 Bilder aus GIF, PNG und Spritesheet gegen das jeweilige Projekt geprüft. Alle Pixel und GIF-Bildzeiten stimmten überein.

### Fehlerfälle und Grenzen

Drei Vorläufe erreichten die vollständige Abnahme nicht. Zwei Aufgaben hatten die erwartete Leinwandgröße im Text ausgelassen. In einem weiteren Versuch führte ein zu früh erwähnter Sprint zu einem zusätzlichen Clip und anschließend zum Namen `sprint_new`. Jetzt leitet der Test die exakten Abmessungen, Clipnamen und Bildzahlen aus derselben Aufgabenliste wie die Prüfung ab.

Der separate Nachtest `suggest` nutzte einen frühen Zwischenstand der zweiten Aufgabe von `limbs4`. Der Server schlug für drei Reichweitenfehler und eine abrupte Drehung vier Zielpositionen vor. Sol übernahm diese in zwei `animate`-Aufrufen. Die Analyse bestätigte, dass alle vier Befunde beseitigt waren. Der Dateivergleich bestätigte die Beschränkung auf genau diese Änderungen. Die Sitzung benötigte 32,119 s, zwölf MCP-Aufrufe, 135.508 Eingabetokens einschließlich 125.509 aus dem Cache und 1.022 Ausgabetokens. Dieser isolierte Auftrag prüfte nur Gliedmaßen. Ein bereits vorhandener Kopfbeschnitt in zwei Sprungbildern blieb im Zwischenstand bestehen. Der ausgelieferte Sprung aus dem vollständigen Lauf zeigt den ganzen Kopf. Aus den unterschiedlichen Aufträgen lässt sich kein allgemeiner Zeitgewinn ableiten.

Die automatisierten Tests decken unter anderem 21.624 Zielpositionen und 720 gerenderte Posen, fehlerhafte Verbindungen, verdeckte Gliedmaßen, Rutschen über das Schleifenende, Requisiten und beide Offline-Player ab. Die Winkelschwellen sind Prüfhilfen. Eine natürliche Bewegung hängt auch von Silhouette, Timing und Perspektive ab. Die Gelenkprüfung benötigt ein eingerichtetes Rig mit Zielspuren. Freihändig gezeichnete Clips behalten die allgemeinen Bildprüfungen.

Die lokale Datei `runs/limbs4/bewegung.html` enthält die sieben Clips und drei direkte Vergleiche. `runs/limbs4/Pixelart.zip` bündelt die Galerie, die bearbeitbaren Projekte und ihre Exporte. Neue Testläufe erzeugen ihre eigene Galerie mit den sieben Testclips. Testdaten und Grafiken bleiben lokal und sind von Git ausgenommen.
