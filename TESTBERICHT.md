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
