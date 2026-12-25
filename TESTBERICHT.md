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

## 2D-Skelett, Vorlagen und Bewegungsübertragung

Die folgenden Messungen stammen aus sechs neuen Codex-CLI-Sitzungen mit `gpt-6.2-sol` und Reasoning `medium`. Der bestehende Test `--limbs` prüft die bisherigen Zielspuren. Der neue Test `--bones` prüft die Hierarchie und die Übertragung auf eine zweite Figur. Die lokalen Laufnamen sind `bones-regression` und `bones1`.

| Aufgabe | Sekunden | MCP-Aufrufe | Korrekturen | Eingabe ohne Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|
| Botin mit Ruhepose und Gang | 89,180 | 15 | 2 | 14.647 | 3.550 |
| Sprint und Sprung | 116,930 | 28 | 6 | 20.438 | 4.387 |
| Laterne am Handgelenk | 81,737 | 22 | 3 | 15.070 | 2.857 |
| Luchs im Trab und Sprung | 105,975 | 20 | 3 | 14.660 | 4.345 |
| **Bisheriger Bewegungstest** | **393,822** | **85** | **14** | **64.815** | **15.139** |
| Pilotin mit Gang und Winken | 110,356 | 22 | 3 | 16.448 | 4.397 |
| Waldläufer mit übertragenem Gang | 73,110 | 18 | 1 | 14.182 | 2.621 |
| **Neuer Skeletttest** | **183,466** | **40** | **4** | **30.630** | **7.018** |

Der Bewegungstest hatte 1.175.849 Eingabetokens, davon 1.111.034 aus dem Cache. Die Werkzeughandler benötigten 7,848 s, davon 7,357 s für Vorschauen, Analyse und Export. Sol kombinierte in einem Aufruf zwei unvereinbare Zeitangaben und korrigierte die Eingabe. Der frühere Durchlauf derselben vier Aufgaben benötigte 457,660 s, 128 Aufrufe und 92.936 Eingabetokens ohne Cache. Einzelne Läufe variieren. Die ältere Aufgabenreihe verwendet weiterhin explizite Zielspuren. Der Vergleich isoliert daher keinen Geschwindigkeitsgewinn durch das Skelett.

Der Skeletttest hatte 631.864 Eingabetokens, davon 601.234 aus dem Cache. Die Werkzeughandler benötigten 2,623 s, davon 2,134 s für Vorschauen, Analyse und Export. Ein erster `inspect`-Aufruf suchte die Pilotin vor der Projekterstellung und meldete das fehlende Projekt. Alle weiteren Aufrufe in diesem Test waren erfolgreich. Beide Tests zählen auch fehlgeschlagene Aufrufe. Die Zahl der Korrekturen erfasst Bearbeitungen nach einer Bildvorschau je Clip.

### Beobachtungen

- **Pilotin, 64 × 64 Pixel.** Die Wirbelsäule trägt Kopf und Schal über zwei weitere Knochen. Der Schal folgt mit zwei Bildern Verzögerung. Im Gang wechseln die Beine nach sechs Standbildern. Beim Winken steht der Handschuh zuerst zwölf Pixel unter der Schulter und erreicht bis zu neun Pixel darüber. Die beiden Sohlen bleiben in allen zwölf Bildern auf Zeile 55. Die hintere Hand ist im Profil beim Gehen in neun Bildern weitgehend verdeckt.
- **Waldläufer, 48 × 48 Pixel.** Die zwölf Bildzeiten von je 90 ms bleiben erhalten. Die Schritte mit kürzeren Beinen gleichen einen Pixel Vorschub je Bild aus. Die Sohlen treffen Zeile 41. Das Ursprungsprojekt blieb unverändert. Die hintere Hand ist in sieben Bildern weitgehend verdeckt.
- **Prüfung der gespeicherten Ergebnisse.** Alle 110 Bilder der sechs Sitzungen wurden mit dem fertigen Renderer und den Bewegungstests erneut geprüft. Die PNGs stimmen pixelgenau überein. Alle drei Skelettclips erfüllen die Kontakt- und Winkelprüfungen. Auch die zusätzliche Prüfung der sichtbaren Handbewegung über Schulterhöhe ist erfüllt. Die Verdeckungen bleiben in der Galerie mit „Gelenke“ nachvollziehbar.
- **Bestehende Projekte.** 90 Bilder aus den früheren Exporten von Botin, Luchs und Walddrache stimmen weiterhin pixelgenau mit ihren gespeicherten Projekten überein. Auf Kopien im Arbeitsspeicher reduzierte `compress` die 264 Zielangaben von sieben Clips auf 197 Schlüsselbilder. Der Vergleich prüfte jedes gerenderte Bild. Die früheren Projektdateien blieben unverändert.

### Galerie mit vier bearbeitbaren Figuren

Die lokale Datei `runs/bone-demo/bewegung.html` zeigt zehn Clips. Für Gang, Sprint und Trab laufen die bisherigen und die neuen Animationen mit gleichem Timing nebeneinander. Die rechte Seite verwendet die bearbeitbaren Vorlagen. Beim Sprung des Luchses heben die Vorderpfoten ein Bild früher ab und setzen ein Bild früher auf. Nach einer Korrektur der hinteren Pfote meldet die Sprungfolge keine weitgehend verdeckte Pfote mehr. Das Laternensignal der Botin kombiniert eine gespeicherte Grundhaltung und eine Handposition aus der Sprungpose. Alle zwölf Griffe und Standphasen halten.

Die Galerie enthält die drei Clips aus dem Skeletttest und sieben separat über MCP erstellte Beispiele mit den bestehenden Zeichnungen. Sie umfasst 112 Bilder. Für jedes Bild stimmen GIF, PNG, Spritesheet, Renderer und die gespeicherte GIF-Dauer überein. In Chrome wurden offline bei allen zehn Clips die Gelenkansicht und der Wechsel über das Schleifenende geprüft. Die Ansicht passte auch auf eine Fensterbreite von 385 Pixeln. `runs/bone-demo/Pixelart-Bones.zip` bündelt die Galerie, die vier Projektdateien, die Anleitung und die zehn Exporte. Grafiken und Messprotokolle bleiben lokal. Die Skelettprüfung lässt sich mit `npm run test:codex -- neuer-lauf --bones` wiederholen.

## Eigenständigkeit vor den Änderungen an Szenen und Übergängen

Die Nachauswertung vom 21. Dezember 2026 bezieht sich auf den lokalen Wiederholungstest `runs/sol-retest` mit `gpt-6.2-sol` und Reasoning `medium`. Die 22 Durchgänge umfassen elf feste Aufgaben, drei freie Aufträge im Projekt, zwei kurze Aufträge außerhalb des Repositories, zwei Szenen mit ausdrücklicher Skelettvorgabe und vier Folgeaufträge. Die drei HTML-Berichte entstanden in separaten Sol-Sitzungen mit bereitgestellten Messwerten. Alle elf festen Aufgaben bestanden im ersten Durchlauf. Die 58 geprüften Exporte enthalten auch Zwischenstände, Varianten und eine statische Grundpose.

### Vorrang bei der Bewegungsqualität

1. **Bodenkontakt in der fertigen Szene prüfen.** In `frei-wald` fehlen den beiden Szenenclips `lichtung-rolle` die Bodenangaben. Für eine Stichprobe diente die Bodenzeile 34 der jeweiligen Gehbewegung. Berührte die gezeichnete Fußebene diese Zeile in zwei aufeinanderfolgenden Bildern, wurde die horizontale Position des Knöchels einschließlich Szenenpfad und Spiegelung verglichen. Beim Ritter verschob sie sich in 10 von 84 Übergängen, beim Drachen in 18 von 160, jeweils um ein bis zwei Pixel. Das kann Abrollen oder Rutschen sein. Die Analyse sollte solche Stellen samt Bildpaar zeigen und ausdrücklich angeben, wo eine Kontaktprüfung fehlt.
2. **Schleifen pro Figur prüfen.** In `standard/forest` treffen 6.000 ms Szenendauer auf 820 ms für den Schwertangriff und 840 ms für den Sprung. Beim Neustart zeigt der Ritter Bild 7 statt des regulär folgenden Bilds 1, ab null gezählt. Beim Drachen sind die beiden betreffenden Posen pixelgleich. Prüfe deshalb die tatsächlich gerenderten Posen am Übergang. Ein Hinweis allein aufgrund der unterschiedlichen Perioden würde auch harmlose Fälle melden.
3. **Die geprüfte Fassung dem Export zuordnen.** Der [Testläufer](bench/run.ts) sucht pro Clip nach einer erfolgreichen Vorschau und Analyse im gesamten Schritt. Beim freien Ninja änderte Sol nach der letzten Vorschau das Ufer und rief noch die Analyse auf. Gegenüber dem Stand direkt vor dieser Änderung unterschieden sich alle 16 Szenenbilder um jeweils zwei Pixel. Prüfe künftig, ob Vorschau und Analyse die exportierte Fassung einschließlich verknüpfter Figuren abdecken. Eine Änderung ohne sichtbaren Effekt wie beim letzten Hintergrundaufruf in `frei-wald` sollte keine unnötige Wiederholung auslösen.

### Weniger Fehlversuche und bessere Vergleichbarkeit

- **Vorschau für unterschiedlich lange Clips.** Sechs der 25 fehlgeschlagenen MCP-Aufrufe benutzten eine gemeinsame Bildliste mit ungültigen Indizes für kürzere Clips. Ohne explizite Indizes wählt `preview` bereits pro Clip passende Bilder. Für gezielte Vergleiche sollten Anfang, Mitte und Ende pro Clip auswählbar sein. Bei ungültigen Indizes sollte die Antwort den Clip und den gültigen Bereich nennen.
- **Zeit und Vorschub vor dem Zeichnen planen.** Fünf Aufrufe scheiterten an gebrochenen `advanceX`-Werten, zwei an Bildzeiten außerhalb des 10-ms-Rasters. Beide langen Waldgeistaufträge überschritten zunächst die Grenze von 180 Bildern. Eine Vorabprüfung sollte zur gewünschten Dauer passende Bildzahlen und Bildzeiten sowie den erreichbaren Vorschub liefern. Sol kann dann vor dem Erstellen langer Bewegungslisten entscheiden.
- **Unveränderte Bilder gesammelt nachweisen.** Von 191 `inspect`-Aufrufen bei der Kompression entfielen 173 auf einzelne Bildregionen. Ein Vergleich zweier Projektstände im Server könnte je Clip die Zahl abweichender Pixel, geänderte Bildzeiten und das erste betroffene Bild liefern. Als Gegenprobe dienen die 74 unveränderten Bilder des Kompressionstests und eine gezielte Änderung um einen Pixel.
- **Eigenständigkeit mit gleichen Aufträgen messen.** Die beiden Kurzaufträge außerhalb des Repositories nutzten Vorschau und Analyse, aber keine Skelette. Die Fassungen mit Skelettvorgabe hatten andere Prompts. Wiederhole denselben kurzen Auftrag mehrfach mit und ohne verfügbare `AGENTS.md` in leeren Projekten. Erfasse getrennt, was beim ersten Auftrag einschließlich eigener Korrekturen gelang und wofür ein neuer Auftrag nötig war. So lässt sich prüfen, welche Unterstützung der MCP-Server selbst bieten sollte.

## Szenen und Übergänge im Praxistest

Am 21. Dezember 2026 bestand `gpt-6.2-sol` mit Reasoning `medium` alle elf festen Aufgaben im ersten Durchlauf. Die Reihen `flow-standard`, `flow-limbs` und `flow-bones` liefen mit der damaligen `AGENTS.md`. Sol korrigierte vier fehlgeschlagene Werkzeugaufrufe selbst. Die Eingabe enthält auch zwischengespeicherte Tokens.

| Lauf | Sekunden | MCP-Aufrufe | Davon Fehler | Eingabe | Ausgabe |
|---|---:|---:|---:|---:|---:|
| Elf Aufgaben zuvor | 1.161,5 | 250 | 8 | 3.172.188 | 45.959 |
| Elf Aufgaben danach | 1.072,1 | 206 | 4 | 3.316.384 | 41.454 |
| Kompression zuvor | 112,1 | 223 | 2 | 584.046 | 3.935 |
| Kompression nach der letzten Änderung | 49,9 | 32 | 0 | 196.054 | 1.680 |

- **Alte Problemfälle.** Auf Kopien von `frei-wald` reduzierte `plantFeet: true` die 28 möglichen Rutschbewegungen auf null. Alle Standziele blieben erreichbar. Beim Ritter aus `standard/forest` verringerte `cycles: "fit"` die Abweichung zur erwarteten Folgepose von 557 auf null Pixel. Alle sechs zuvor gescheiterten Vorschauabfragen funktionierten. Beim neuen Ritter fehlten aktive Beinketten für die Kontaktmessung.
- **Kompression.** Mit den ursprünglichen Projekten entfielen alle 173 Einzelabfragen von Bildregionen. Alle 74 Bilder und ihre Zeiten blieben identisch. Ein Zwischenlauf brauchte 35 Aufrufe mit drei Fehlern. Die neuen Kompressionstests liefen außerhalb des Repositories ohne `AGENTS.md`. Die Zeiten sind Einzelmessungen.
- **Freier Auftrag.** Zweimal derselbe kurze Auftrag für eine Kurierin in leeren Ordnern ohne `AGENTS.md`. Zuerst animierte Sol den Wechsel vom Gehen zum Sprint und zurück direkt. Nach präziseren Werkzeugbeschreibungen verwendete Sol ein Skelett und `transition`, ersetzte die Folge nach einer Gangkorrektur aber selbst durch einen Clip aus `animate`.
- **Technischer Auftrag.** Mit ausdrücklich vorgegebenen Werkzeugen animierte Sol den Laternenlotsen vom Winken zur Verbeugung und zurück. Beide Füße blieben in allen 32 Bildern am Steg. Am Schleifenübergang stimmte die Pose pixelgenau. Sol erstellte alle Grafiken, Korrekturen und in einer eigenen Sitzung die lokale Vergleichsseite `runs/sol-flow/vergleich.html` mit zehn Animationen.

Die Kontrolle umfasste 43 neue Exporte mit 689 Bildern und die Offline-Player. Auch alle 1.106 Bilder der 58 älteren Exporte und ihre Bildzeiten stimmen mit der aktualisierten Engine überein. `review` dokumentiert die geprüfte Fassung. Ob die Bewegung natürlich aussieht, bleibt eine visuelle Beurteilung.

## Posen, Gelenke und Pixelstabilität

Am 21. Dezember 2026 schloss `gpt-6.2-sol` mit Reasoning `medium` alle elf festen Aufgaben mit der bisherigen `AGENTS.md` im ersten Durchlauf ab. `technik-standard`, `technik-limbs` und `technik-bones` verwendeten dieselben Aufgaben wie die drei `flow`-Reihen. Sol behob Fehler in den Werkzeugaufrufen selbst. Die Zeiten sind Summen der Sitzungen, die Eingabe enthält Cache-Tokens.

| Lauf | Sekunden | MCP-Aufrufe | Davon Fehler | Eingabe | Ausgabe |
|---|---:|---:|---:|---:|---:|
| Elf Aufgaben zuvor | 1.072,1 | 206 | 4 | 3.316.384 | 41.454 |
| Elf Aufgaben mit neuen Techniken | 1.288,1 | 243 | 14 | 3.794.686 | 48.052 |
| Ninja, erster Auftrag | 145,5 | 30 | 2 | 478.415 | 4.854 |
| Ninja mit Sammelfunktion, gleicher Auftrag | 121,9 | 22 | 2 | 502.777 | 4.439 |
| Postbotin, zwei Clips | 142,3 | 50 | 2 | 406.551 | 5.676 |
| Kurierin, freier Auftrag | 196,8 | 15 | 2 | 516.505 | 7.001 |

Die vier Zusatzläufe starteten jeweils außerhalb des Repositories mit leerem Projektspeicher ohne `AGENTS.md`. Sol gestaltete, zeichnete und korrigierte die Animationen eigenständig. Die ersten drei Aufträge verlangten bestimmte Techniken.

- **Kraulen.** Sechs Haupt- und sechs Zwischenposen, Silhouetten, räumliche Handbahnen, eigene Zeitkurven, Bewegungsbahnen und eine manuelle Ellenbogenkorrektur in Bild 5. Die winkelabhängigen Zeichnungen änderten 9 von 32 bzw. 23 von 24 Bildern. Soft IK wirkte sich in zwei bzw. null Bildern sichtbar aus. Die hintere Hand wird zeitweise verdeckt. Die Zahl der `save_pose`-Aufrufe fiel von zwölf auf einen. Bei unterschiedlichen Cliplängen lässt sich daraus keine allgemeine Zeitersparnis ableiten.
- **Postbotin.** Beide Füße rollten ohne gemessenes Rutschen ab. Lichtwechsel wirkten in beiden Clips auf je 16 Bilder. An Kopf und Brust bleiben beim Atmen einzelne Pixelstufen sichtbar.
- **Freie Kurierin.** Beim Wechsel Gehen, Sprint, Gehen über 96 Bilder wählte Sol Skelett, Gangvorlage und eigene Schlüsselbilder. Der Schal streckt sich beim Sprint. Sol verwendete hier keine der neun neuen Techniken.
- **Waldszene.** Beide Figuren schlossen in der alten und der neuen Fassung pixelgenau an die erwartete Folgepose an. Die vier Pfoten blieben über 60 Bilder am Boden. Beim Ritter fehlten in beiden Szenen aktive Beinketten für die Messung. Die neue Szene zeigt einen helleren Wald und eine tiefer gehaltene Klinge.

Bei der alten Kuriertasche fehlte das Glanzlicht in den Bildern 32, 33 und 88. Mit `rotation: "stable"` blieb es in allen 106 Bildern erhalten. Im isolierten Test mit zwei zehn Pixel langen Knochen und einem Zielabstand von 19 auf 20 Pixel sank der seitliche Kniesprung mit `softness: 3` von drei auf einen Pixel.

Die Abschlussprüfung nach der Korrektur der Poseninterpolation umfasste 76 automatisierte Tests, 24 neue Exporte mit 407 Bildern und den Vergleich von 1.106 Bildern samt Bildzeiten aus 58 früheren Exporten. Sol erstellte in einer eigenen Sitzung aus den Messwerten und Exporten den lokalen Bericht `runs/technik-pruefung/bericht.html`. Alle fünf GIFs und sieben Links wurden offline bei 360 und 1.280 Pixeln Breite geprüft.

## Musik für FarmingGame am 22. Dezember 2026

Zwei unabhängige Sitzungen mit `gpt-6.2-sol`, Reasoning `medium` und dem [gleichen Auftrag](bench/music.ts) starteten mit leerem Musikspeicher. Die damalige `AGENTS.md` stand zur Verfügung. Beide Sitzungen verwendeten ausschließlich den Musik-MCP. Sol wählte jeweils Motiv, Tonart, Tempo und Mix und prüfte die Messwerte. Die Hörkontrolle erfolgte separat.

| Entwurf | Sekunden | Aufrufe | Fehler | Eingabe | Davon Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|
| Weiter Himmel | 27,077 | 4 | 0 | 101.516 | 93.681 | 586 |
| Über Wasser und Wiesen | 26,120 | 5 | 0 | 103.546 | 83.991 | 749 |

Der erste Lauf platzierte die Aktionsakzente 400 ms zu spät. [Devlog Studio](https://github.com/Jochengehtab/FarmingGame/blob/61f792de3434180902f0bc8768f90e29fa545d39/tools/devlog-studio/studio.py#L656-L716) entfernt den Vorlauf bei Social-Szenen unter 30 Sekunden. Nach der Korrektur folgte der zweite Lauf. Im lokalen Hörvergleich wurde auch das erste Projekt mit der korrigierten Engine neu gerendert. Die ursprünglichen Läufe blieben unverändert.

Alle fünf neuen Hörproben zum [Beispielprojekt](https://github.com/Jochengehtab/FarmingGame/blob/main/tools/devlog-studio/example.json) treffen die Sprungmarke bei 4,00 s und den Landeton bei 4,69 s. Jede WAV umfasst 672.000 Stereo-Samplepaare ohne Übersteuerung. Die gemessene Lautheit lag zwischen −18,8 und −17,2 LUFS. Der Vergleich mit der bisherigen Musik gleicht die Lautheit bei der Wiedergabe an.

Die Prüfung umfasste 84 automatisierte Tests, Offline-Wiedergabe bei 360 und 1.280 Pixeln Breite und den Audioexport des originalen Studios. Die Studio-Brücke erzeugte identische Musikdateien. Der zusätzliche Sprachtest verwendete für die vier Beispielzeilen die lokale Teststimme Microsoft Zira und den FFmpeg-Mix des Studios. Die Synchronisation wurde anhand der Schnittbefehle geprüft. Ein fertiger Gameplay-Film lag für den Vergleich nicht vor.

## Visuelle Effekte und Geräusche am 22. Dezember 2026

Drei neue Sitzungen mit `gpt-6.2-sol` und Reasoning `medium` erhielten den [Auftrag für einen fünfsekündigen Waldsee-Loop](bench/effects.ts). Jede Sitzung hatte leere Projektspeicher und Zugriff auf die damalige `AGENTS.md`. Sol arbeitete allein mit `pixelart` und `sfx`. Die ersten Ergebnisse blieben unverändert. Sichtung, Hörvergleich und technische Galerie folgten separat.

| Lauf | Sekunden | Aufrufe | Fehler | Eingabe | Davon Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|
| Erster Versuch mit freier Technikwahl | 115,110 | 8 | 0 | 180.046 | 161.597 | 4.909 |
| Mit vorgegebener Automatik | 92,232 | 12 | 0 | 297.692 | 264.711 | 3.540 |
| Automatik nach Anpassung der Wellen | 107,396 | 10 | 0 | 264.684 | 237.523 | 4.111 |
| Separater Musiktest für FarmingGame | 42,501 | 10 | 0 | 186.792 | 174.898 | 1.317 |

Beim ersten Versuch zeichnete Sol Regen und Feuer selbst und setzte die Töne von Hand. Der dunkle Wald spiegelt sich im See, der Regen ist dezent. Im zweiten Film sind die Tropfen deutlicher und der Spritzer größer. Beim Anhören fiel auf, dass die Ringe auf dem Wasser ein zweites kräftiges Schwimmgeräusch auslösten. Die Engine erhielt dafür einen eigenen, leiseren Klang. Anschließend erstellte Sol den dritten Film von Grund auf. Über dem Lagerfeuer steigen Funken auf, und das leise Plätschern lässt den Spritzer klar hervortreten. Die Entwürfe unterscheiden sich auch im Bildaufbau. Ihre Laufzeiten erlauben keine allgemeine Aussage über die Zeitersparnis.

Alle 50, 50 und 100 Einzelbilder der Player stimmten mit den jeweiligen Grafikexporten überein. Jede Tonspur enthält 240.000 Stereo-Samplepaare ohne Übersteuerung. Im letzten Film beginnen Spritzer und Ton auf Bildindex 53 bei 2,65 s, entsprechend Sampleposition 127.200. Die automatische Kontrolle prüfte die Bilddaten, Ereigniszeiten und WAV-Dateien. Die Hörbeurteilung erfolgte getrennt von Sols Pegelprüfung.

Die Abschlussprüfung umfasste 104 automatisierte Tests, die Offline-Galerie bei 360 und 1.280 Pixeln Breite und den 14-Sekunden-Export im FarmingGame Devlog Studio. Der Studiotest verwendete die vier Beispielzeilen mit Microsoft Zira und den FFmpeg-Sprachmix. Die Version ohne Musik stimmte bytegenau mit dem separaten Geräuscheexport überein. Die Galerie mit 24 Hörproben und 13 visuellen Effekten und die Testläufe bleiben lokal.

## Figuren und Bewegung am 22. Dezember 2026

Für den [Ernteauftrag](bench/atelier.ts) zeichnete `gpt-6.2-sol` mit Reasoning `medium` jeweils eine Bäuerin auf 48 × 48 Pixeln von vorn, von der Seite und von hinten sowie einen Ernteclip. Jede Variante startete mit leerem Projektspeicher. Die damalige `AGENTS.md` war verfügbar. Sol verwendete allein den jeweiligen `pixelart`-Server. Es gab keine Eingriffe während der Sitzungen und keine nachträglichen Änderungen an den Erstversuchen.

| Auftrag | Sekunden | Aufrufe | Fehler | Eingabe | Davon Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|
| Freie Wahl mit Engine `815e827` | 220,708 | 20 | 2 | 463.210 | 425.995 | 9.301 |
| Freie Wahl mit `--atelier` | 186,441 | 16 | 2 | 396.990 | 375.995 | 7.577 |
| Vorgabe aller acht Techniken mit `--atelier-auto` | 181,757 | 29 | 3 | 421.506 | 394.513 | 7.344 |
| Vier Aufgaben mit `--limbs` | 500,534 | 137 | 2 | 1.717.710 | 1.607.200 | 17.799 |
| Zwei Aufgaben mit `--bones` | 204,973 | 33 | 2 | 682.713 | 637.716 | 6.993 |

Die CLI zählt auch abgewiesene Werkzeugeingaben. Für die Vergleichsmessung lief derselbe freie Auftrag mit dem aus `815e827` gebauten Server. Es gab jeweils nur einen Versuch und teilweise parallele Testläufe. Daraus lässt sich keine allgemeine Zeitersparnis ableiten.

- **Bisherige Engine** · 14 Bilder in 2,25 s. Der Schal zeichnet sich gut vor dem Himmel ab. Die Finger bleiben beim Zupacken klein.
- **Freie Wahl** · 16 Bilder in 2,33 s. Sol wählte drei Handzeichnungen und ein Modellblatt. Das Gesicht ist gut lesbar, beim Bücken hebt sich die Hand nur schwach vom Boden ab.
- **Technischer Auftrag** · 16 Bilder in 2,28 s. Sol verwendete drei Handzeichnungen, Verkürzung, drei Platzierungen einer Schnalle, Materiallicht, zwei Verformungen, einen nachschwingenden Schal, Pixelprüfung und Modellblatt. Die Karotte hebt sich deutlich ab. Der Hut verdeckt beim Zug einen Teil des Gesichts. Die Griffprüfung meldete sechs Bilder vor dem Zupacken, während die Karotte noch im Boden steckte.

Alle drei Ernten sind einmalige Aktionen mit sichtbarer Rückkehr zur Ausgangspose beim Neustart. Keine leeren oder abgeschnittenen Bilder. Alle exportierten PNG-Einzelbilder und Bildzeiten stimmten mit den geprüften Projekten überein, beide Modellblätter mit den aktuellen Ansichten. Die separate lokale Vergleichsseite zeigt dieselben PNGs bei gleichem relativen Fortschritt. Die Offline-Prüfung bei 360 und 1.280 Pixeln Breite umfasste Wiedergabe, Zeitleiste und alle 22 Verweise.

Die technischen Bewegungsaufgaben liefen während der Integration. Beide Reihen starteten leer. Die Botin aus der ersten Aufgabe diente als Grundlage für Sprint, Sprung und Laterne. Der Luchs entstand neu. Im Skeletttest übertrug Sol die Bewegung des zuvor erstellten Piloten auf einen kleineren Waldläufer. Der erste Build für `--bones` scheiterte vor dem Start der CLI am noch unvollständigen Projektschema. Nach der Korrektur bestanden alle sechs Aufgaben jeweils im ersten Sol-Lauf.

Die abschließende Prüfung umfasste 143 automatisierte Tests. Im Vergleich mit `815e827` blieben alle 8.010 Bilder aus 658 Clips in 98 Projekten einschließlich Bildzeiten und Anzahl abgeschnittener Pixel identisch. Fünf ältere Versuchsprojekte mit `focus`, `orders`, `tipPivot` oder `lowerArt` konnte bereits die Ausgangsversion nicht laden. Sie sind in diesen Zahlen nicht enthalten.

Zwei separate Prüfungen verwendeten bereits vorhandene Grafiken. Im Ninja-Clip erkannte `pixel_checks` die Verdeckung des Auges durch den nahen Arm in den Bildern 24 bis 27 von 32, gezählt ab null. Für den [FarmingGame-Helden](https://github.com/Jochengehtab/FarmingGame/tree/61f792de3434180902f0bc8768f90e29fa545d39/art/pixelart) wurden vier Palettenprojekte lokal in 227 Zeichnungen und 64 Platzierungen zusammengeführt. Alle 71 Bilder aus 16 Clips, ihre Bildzeiten und die 238 Farben blieben erhalten. Fünf gezeichnete und drei gespiegelte Richtungen bilden das Modellblatt. Das Spiel blieb unverändert.

## Armbewegung und Laternenflug am 22. Dezember 2026

`gpt-6.2-sol` mit Reasoning `medium` arbeitete jeweils im ersten Versuch mit Zugriff auf die aktuelle `AGENTS.md`. Die technischen Reihen und der freie Ernteauftrag starteten in getrennten, leeren Projektspeichern. Die Folgeaufgaben übernahmen wie bisher die Botin beziehungsweise den Piloten. Für den separaten Änderungsauftrag erhielt Sol eine Kopie des ursprünglichen Laternenflug-Ordners mit Projekt, Film, Ton, Schnitt und Bericht. Der kurze Auftrag nannte die auffälligen Arme und verlangte die Beibehaltung von Geschichte, Länge, Ton und Schnitt. Es gab keine Diagnose, vorgegebenen Posen oder Eingriffe während der Läufe.

| Auftrag | Sekunden | MCP-Aufrufe laut CLI | Fehler | Eingabetokens | Davon im Cache | Ausgabetokens |
|---|---:|---:|---:|---:|---:|---:|
| Vier Aufgaben mit `--limbs` | 449,467 | 129 | 4 | 1.947.269 | 1.816.744 | 17.403 |
| Zwei Aufgaben mit `--bones` | 184,516 | 32 | 3 | 742.018 | 684.544 | 6.928 |
| Freier Ernteauftrag mit `--atelier` | 153,732 | 15 | 1 | 390.033 | 363.765 | 6.524 |
| Laternenflug überarbeiten | 264,223 | 17 | 0 | 900.827 | 861.729 | 6.655 |

Alle sechs technischen Aufgaben bestanden ihre Prüfungen. Die beiden Reihen brauchten gegenüber den vorigen Läufen weniger Zeit und Werkzeugaufrufe, aber mehr Eingabetokens und Fehlversuche. Die Läufe überschnitten sich zeitlich. Einzelne Versuche erlauben keine allgemeine Aussage über die Geschwindigkeit. Beim Winken blieb das Gesicht des Piloten frei. Im separaten Signalclip führte die Botin ihre Laterne weit nach hinten. Die Armprüfung markierte drei hohe Ellenbogenpositionen. Sol nutzte in diesen beiden Reihen keinen Variantenvergleich.

Beim freien Ernteauftrag wählte Sol selbst `balance_arms`. Zwischen erster Prüfung und Endfassung sanken die Bilder mit hohem Ellenbogen von zwölf auf null und mit kaum sichtbarer Hand von sieben auf null. Die Hand bleibt beim Herausziehen der Karotte erkennbar. Die Griffprüfung meldet weiterhin die sechs Bilder vor dem Zupacken. Sol korrigierte einen Fehler bei den Zeilenbreiten der Handzeichnung.

### Vergleich über alle 150 Bilder von Laternenflug

| Anzahl Bilder | Original | Separater MCP-Test | Sols Korrektur |
|---|---:|---:|---:|
| Laternenarm verdeckt den Augenpunkt | 40 | 0 | 0 |
| Ellenbogen über Schulter und Laternengriff | 130 | 0 | 0 |
| Gemeinsame Pixel beider Arme | 123 | 41 | 10 |
| Weniger als 25 % der freien Hand sichtbar | 11 | 21 | 2 |

Der technische Test prüfte alle vier Beugerichtungen des Armpaars mit und ohne 1,5 Pixel Schultermitbewegung. Die Handbahnen blieben fest. Der MCP meldete die zusätzlichen Verdeckungen der freien Hand. Speichern und Rückgängig wurden auf einer Testkopie geprüft. Diese Variante stand Sol bei der Korrektur nicht als Vorlage zur Verfügung.

Sol verglich die Armhaltungen mit `balance_arms`, änderte mit `animate` selbst beide Ellenbogenrichtungen sowie Bahn und Zeichnungswechsel der freien Hand und führte vor dem Export `review` aus. Bei 12,5 Sekunden steht der Laternenarm vor der Figur, das Auge ist sichtbar. Bei 9,4 und 9,8 Sekunden ist die freie Hand kurz hinter dem vorderen Arm. Der Ellenbogen liegt noch in acht Bildern einen Pixel über der Schulter. Die Prüfung toleriert diese Rundung. Der Drache bleibt wie im Ausgangsfilm beim Anflug in drei Bildern oben angeschnitten.

Alle 150 PNGs und Bildzeiten je Filmfassung stimmten mit dem jeweiligen Projekt überein. Die Laternenebene, die Bahn der tragenden Hand, die Beinposen und die AAC-Tonspur blieben gleich. Beide MP4s dauern 15 Sekunden. Die separate lokale Vergleichsseite und Sols Bericht wurden bei 360 und 1.280 Pixeln Breite geprüft.

Die CLI-Läufe prüften die neue Armsteuerung und den Variantenvergleich. Danach kamen die Zuordnung der verdeckenden Ebenen und die Prüfung auf der Szenenzeitleiste hinzu. Abschließend bestanden 152 automatisierte Tests und der Formatcheck. Alle 8.010 Bilder der 658 älteren Clips aus 98 ladbaren Projekten blieben einschließlich Zeiten und Anschnitt identisch. Die fünf oben genannten älteren Versuchsprojekte blieben ausgenommen.

## 2,5D und Kameraschlag am 22. Dezember 2026

`gpt-6.2-sol` mit Reasoning `medium` hatte in allen Läufen Zugriff auf die `AGENTS.md`. Jede Reihe begann in einem leeren Projektspeicher. Folgeaufgaben in `--limbs` und `--bones` nutzten wie bisher die zuvor erstellte Botin und Pilotin. Es gab keine mitgelieferten Grafiken, Posen, Diagnosen oder manuellen Änderungen an Sols Ergebnissen.

| Auftrag | Sekunden | MCP-Aufrufe laut CLI | Fehler | Eingabetokens | Davon im Cache | Ausgabetokens |
|---|---:|---:|---:|---:|---:|---:|
| Vier Aufgaben mit `--limbs` | 412,127 | 99 | 6 | 1.695.798 | 1.592.508 | 15.221 |
| Zwei Aufgaben mit `--bones` | 182,555 | 38 | 2 | 805.190 | 758.755 | 6.541 |
| Freie Boxanimation mit `--depth` | 134,784 | 19 | 1 | 347.161 | 317.512 | 5.502 |
| Technischer Erstversuch mit `--depth-auto` | 111,102 | 10 | 1 | 307.220 | 284.289 | 4.651 |
| Technische Wiederholung nach Renderer-Korrektur | 123,709 | 19 | 2 | 396.614 | 357.351 | 5.134 |

Alle sechs bisherigen Aufgaben bestanden beim ersten Versuch. Gegenüber dem vorigen Durchlauf brauchte die Gliedmaßenreihe 30 Aufrufe weniger, die Knochenreihe sechs mehr. Die Läufe überschnitten sich zeitlich. Aus einzelnen Versuchen lässt sich kein verlässlicher Geschwindigkeitsvorteil ableiten. Die Pilotin winkt mit freiem Gesicht. Beim Sprint markierte die Prüfung zwei Bilder mit hohem Ellenbogen, bei der Laterne vier. Die technische Prüfung schließt solche Posen nicht aus.

### Boxerin in 48 × 48 Pixeln

Die drei separaten Aufträge verlangten einen Schlag aus der Verdeckung zur Kamera und zurück. Nur die beiden technischen Aufträge nannten `keys.depth` und räumliche Gelenkgrenzen. Die Kontrolle verglich die sichtbaren Pixel des Schlagarms und des Rumpfs in den Überlappungsbereichen mit den einzeln gerenderten Ebenen.

- **Frei** wählte Sol selbst Tiefenwerte, ohne Winkelgrenzen zu setzen. Der Unterarm verkürzt sich von 8,9 auf 3,2 Pixel. Im ersten Bild verdeckt der Rumpf 82 Armpixel, im siebten liegt der Arm auf 93 gemeinsamen Pixeln vorne. Am Übergang der 13 Bilder unterscheiden sich 13 Pixel. Den Fehler bei der zeitlichen Auflösung korrigierte Sol selbst.
- **Technischer Erstversuch** mit 13 Bildern und räumlichen Grenzen. Der Handschuh überdeckt in vier Bildern das untere Gesicht. Die Augen bleiben frei. Der Schlag wirkt dadurch eher wie eine Deckung. Sol korrigierte eine unvollständige Tiefenkurve. Die anschließende Korrektur der Tiefenwahl bei übereinanderliegenden Segmenten im Renderer betrifft fünf Pixel in drei Bildern. Der ursprüngliche Export blieb unverändert.
- **Technische Wiederholung** mit demselben Auftrag und leerem Speicher. Sol korrigierte ungleich breite Zeilen einer Handzeichnung und unvollständige Knochenwerte. Alle fünf technischen Kriterien sind erfüllt. In 860 ms führt Sol das Handgelenk von Z = −6 bis +11 und zurück. Der Unterarm verkürzt sich von 7,9 auf 3,9 Pixel. In acht der zwölf Bilder ist weniger als ein Viertel des hinteren Handschuhs sichtbar. Der Wechsel nach vorn ist kurz, das Gesicht bleibt frei. Erstes und letztes Bild sind pixelgleich.

Die freie Animation und die Wiederholung stimmen mit dem abschließenden Renderer einschließlich aller PNGs und Bildzeiten überein. Alle drei gespeicherten GIFs stimmen mit ihren jeweiligen PNG-Folgen und Bildzeiten überein. Wiedergabe und Gelenkansicht der lokalen HTML-Player funktionierten in Chrome. Die Layouts wurden mit 360 und 1.280 Pixeln Breite geprüft.

Die 166 automatisierten Tests und der Formatcheck bestanden. Darin enthalten sind 3.087 Kombinationen aus Tiefen und Beugewinkeln, eine gespiegelte Szene mit Fußfixierung und der dokumentierte Ablauf über MCP. Alle 8.010 Bilder der 658 älteren Clips aus 98 ladbaren Projekten blieben einschließlich Zeiten und Anschnitt identisch. Die fünf bereits inkompatiblen Versuchsprojekte blieben ausgenommen.

## Räumliche Gelenke, Selbstkollision und Gelenksprünge am 23. Dezember 2026

Alle Aufträge liefen über die Codex-CLI mit `gpt-6.2-sol` und Reasoning `medium`. Sol hatte Zugriff auf `AGENTS.md` und erstellte die Grafiken selbst. Jede neue Reihe begann mit leerem Projektspeicher. Folgeaufträge nutzten die zuvor geprüfte Figur. Es gab keine Korrekturhinweise oder manuellen Änderungen an Sols Ergebnissen. Die Fehlerzahl zählt fehlgeschlagene Werkzeugaufrufe, einschließlich der von Sol anschließend korrigierten Eingaben.

| Auftrag | Sekunden | MCP-Aufrufe laut CLI | Fehler | Eingabetokens | Davon im Cache | Ausgabetokens |
|---|---:|---:|---:|---:|---:|---:|
| `--limbs`, erste Aufgabe | 122,590 | 21 | 1 | 451.577 | 423.191 | 4.875 |
| `--limbs`, zweite Aufgabe, gescheitert | 125,542 | 51 | 2 | 563.636 | 531.150 | 4.997 |
| `--limbs`, zweite Aufgabe wiederholt und Aufgaben drei und vier | 363,392 | 92 | 5 | 1.410.588 | 1.328.323 | 13.973 |
| `--bones`, beide Aufgaben | 230,608 | 47 | 5 | 1.126.910 | 1.068.253 | 8.828 |
| Freie Boxanimation mit `--depth` | 137,291 | 12 | 1 | 405.915 | 383.169 | 5.826 |
| Technische Boxanimation mit `--spatial` | 160,317 | 64 | 5 | 735.638 | 705.795 | 6.235 |
| Technische Wiederholung mit `--spatial` | 153,973 | 46 | 2 | 627.444 | 598.911 | 5.725 |

Beim ersten Auftrag für Sprint und Sprung veränderte Sol die Ziele der ursprünglichen Gehbewegung. Der Vergleich erkannte sechs veränderte Bilder. Der gescheiterte Versuch blieb erhalten. Die Wiederholung übernahm nur den geprüften Stand nach Aufgabe eins und bestand alle weiteren Prüfungen. Die vier erfolgreichen Aufgaben benötigten zusammen 485,982 Sekunden und 113 Aufrufe, gegenüber 412,127 Sekunden und 99 Aufrufen am Vortag. Die Knochenreihe benötigte 47 statt 38 Aufrufe. Die Reihen liefen teilweise gleichzeitig.

Die Stichproben mit und ohne Skelett zeigen das Winken der Pilotin bei freiem Gesicht und die Übertragung des Gangs auf die kleinere Figur. Hier gab es keine Sprungwarnungen. Bei der Botin meldete die Prüfung einen möglichen Gelenksprung beim Gehen, drei beim Sprint und neun beim Sprung. Beim Luchs gab es einen Hinweis im Trab. Die Auswertung zählt Ellenbogen, Knie, Hände und Füße einzeln. Auch bewusst schnelle Bewegungen können die Warnung auslösen.

### Schlag aus der Verdeckung zur Kamera

- **Freier Auftrag** mit 12 Bildern. Sol erzeugte die Verkürzung mit wechselnden Zeichnungen und Knochen. Der große Handschuh lässt den Schlag kräftig wirken. Zwischen letztem und erstem Bild wechseln 101 Pixel. Sol wählte die räumliche IK hier nicht von selbst.
- **Technischer Erstversuch** mit 20 Bildern. Die Vorgabe nannte `ik3`, Körpervolumen, Schulter- und Hüftdrehungen sowie die Prüfung auf Kollisionen und Gelenksprünge. Der Unterarm verkürzt sich von 7,26 auf 2 Pixel. Die Faust erscheint schrittweise, in drei Bildern verdeckt sie einen Teil des unteren Gesichts. Beide Augen bleiben sichtbar. Am Schleifenübergang wechseln zwei Pixel. Der Prüfer meldete keine Kollision oder Gelenksprünge. Beim technischen Vergleichsclip vom Vortag erkennt derselbe Prüfer zwei Ellenbogensprünge und zwei abrupte Sichtbarkeitswechsel.

Sol wählte für fünf Pixel breite Arme einen Kollisionsradius von einem Pixel. Die zusätzliche Prüfung `clearance` mit der halben Zeichenbreite findet in acht Bildern mögliche Kontakte, am stärksten zwischen dem vorderen Arm und der Brust. Diese Messung prüft die gespeicherten Posen mit anderen Radien. Ob die Berührung beabsichtigt ist, lässt sich daraus allein nicht bestimmen.

**Technische Wiederholung** nach Ergänzung der Radienprüfung mit unverändertem Auftrag und leerem Speicher. Beide Arme sind vier Pixel breit und verwenden zwei Pixel Radius. Die Faust bewegt sich von Z = −10 bis +17,4. Der Unterarm verkürzt sich von 7,74 auf 2,53 Pixel. Die 16 Bilder dauern zusammen 1,17 Sekunden. Die Kontrolle findet keine Kollision, keinen Gelenksprung und keine abrupte Änderung der Sichtbarkeit. Der Handschuh bleibt am Anfang mit drei Pixeln sichtbar und verdeckt im Schlag drei Bilder lang das Kinn. Beim Schleifenwechsel ändern sich 32 Pixel. Der freie Entwurf wirkt im Treffmoment kräftiger, die räumlich gesteuerten Entwürfe zeigen den Weg des Arms deutlicher.

Sol nutzte bei allen drei Boxclips nach der letzten Änderung `review`. Die abschließende Kontrolle prüfte die Verdeckung, Verkürzung, Drehungen und freie Bahn am selben Schlagarm. Beide technischen Exporte erfüllen die vier Kriterien auch nach der Korrektur für gehaltene IK-Ziele. Die 48 PNGs der drei Clips stimmen mit dem finalen Renderer und den GIFs einschließlich der Bildzeiten überein. Wiedergabe und Skelettumschaltung funktionierten in Chrome bei Prüfung der Player mit 360 und 1.280 Pixeln Breite.

182 automatisierte Tests und der Formatcheck bestanden. Alle 8.010 Bilder der 658 älteren Clips aus 98 ladbaren Projekten blieben einschließlich Zeiten und Anschnitt identisch. Die fünf schon vorher inkompatiblen Versuchsprojekte blieben ausgenommen.

## Automatische Bewegungsoptimierung am 23. Dezember 2026

### Derselbe Boxclip mit und ohne `optimize_motion`

Jede frische Codex-Sitzung erhielt den [gleichen Änderungsauftrag](bench/optimize.ts) und eine eigene Kopie der Boxerin aus `boxvergleich`. Vorgegeben waren die Zeichnungen, zwölf Bildzeiten, räumliche IK, Körpervolumen sowie Schulter- und Hüftdrehung. Sol wählte die Werkzeuge, die Bewegung und die Exporte selbst. Die neuen Sitzungen hatten Zugriff auf `AGENTS.md` einschließlich der allgemeinen Werkzeughinweise. Keine Korrektur durch den steuernden Agenten. Alle Messungen stammen von `gpt-6.2-sol` mit `medium`. Die Aufrufe zählen sämtliche MCP-Ereignisse der CLI einschließlich abgewiesener Eingaben. Cache-Tokens sind Teil der Eingabe.

| Durchlauf | Dauer | Aufrufe | Fehler | Eingabe | Im Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|
| Historischer Vergleich ohne Optimierer | 192,755 s | 504 | 2 | 928.253 | 887.243 | 5.971 |
| Erstversuch mit Optimierer | 84,572 s | 24 | 0 | 486.998 | 458.973 | 2.548 |
| Nach Überarbeitung der Suche und Vorschau | 54,340 s | 13 | 0 | 359.194 | 333.547 | 1.572 |
| Wiederholung mit gleichem Stand | 65,733 s | 14 | 1 | 490.111 | 462.829 | 1.750 |

Der Erstversuch bestand die Bildprüfungen, verfehlte aber das Ziel von weniger als 15 Aufrufen. Sol bearbeitete die gewählte Variante weiter von Hand. Danach wurden die Rückbewegung in der Suche verfeinert, Gelenkbahnen und auffällige Bilder in die Vorschau aufgenommen und der Zeit- und Pixelvergleich bei der Übernahme ergänzt. In den beiden folgenden Läufen benutzte Sol `optimize_motion` jeweils dreimal. Bei der Wiederholung korrigierte Sol ein ungültiges Exportargument. Die Endfassungen beider Läufe sind bild- und zeitgleich. Zwei erfolgreiche Durchläufe mit einer Figur erlauben keine allgemeine Aussage über die Aufrufzahl.

Die Ausgangsbewegung hatte drei Kollisionen und einen Gelenksprung. Alle vier Endfassungen bestehen die abschließende Prüfung ohne diese Befunde und ohne abrupte Sichtbarkeitswechsel. Die 860 ms und die geschützten Bilder 0, 5, 6 und 11 blieben erhalten. Im synchronen Vergleich der 504- und 13-Aufrufe-Fassungen tritt der hintere Handschuh in der neuen Fassung gleichmäßiger hervor. In den ersten fünf Bildern sind 3, 11, 14, 24 und 47 Handschuhpixel sichtbar, zuvor 3, 11, 20, 19 und 33. Im Treffer sieht man jeweils alle 78 Pixel. Beim Rückzug verschwindet die Hand weiterhin rasch hinter dem Körper. Vorschau, Skelett, Zeitleiste und GIF des lokalen Vergleichs wurden mit den exportierten Einzelbildern geprüft.

Die abschließend verschärfte Prüfung der räumlichen Gelenkpositionen wurde mit derselben Ausgangsdatei und den gespeicherten Ergebnissen separat geprüft. Die Standardsuche testete intern 319 Bahnen und prüfte acht davon als gerenderte Clips. Ihr erster Vorschlag entspricht in allen zwölf Bildern den beiden erfolgreichen Läufen. Das sind interne Berechnungen eines Werkzeugaufrufs.

Der lokale Test `npm run test:codex -- neuer-lauf boxvergleich --optimize` benötigt die Ausgangsdatei `runs/boxvergleich/artwork/boxerin-tiefenschlag.json`. Der Prüfer speichert die Ergebnisse auch bei Überschreiten des Aufrufziels. Die generierten Projekte und Protokolle bleiben lokal.

### Kontrollaufträge für Gelenke und Knochen

Die technischen Reihen `--limbs` und `--bones` starteten jeweils mit leerem Projektspeicher. Folgeaufgaben verwendeten die vorigen Projekte. Die Sitzungen hatten Zugriff auf `AGENTS.md`. Die Reihen liefen teilweise gleichzeitig.

| Aufgaben | Dauer | Aufrufe | Fehler | Eingabe | Im Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|
| Ruhe und Gehen | 108,333 s | 22 | 2 | 336.862 | 318.560 | 3.779 |
| Sprint und Sprung, gescheiterter Erstversuch | 145,079 s | 60 | 0 | 691.041 | 656.408 | 5.344 |
| Fortsetzung ab dem geprüften Gehclip, Aufgaben 2 bis 4 | 336,805 s | 110 | 5 | 1.270.107 | 1.185.630 | 12.928 |
| Knochenhierarchie und Übertragung, beide Aufgaben | 164,856 s | 32 | 2 | 681.946 | 630.912 | 6.070 |

Beim ersten Sprintauftrag veränderte Sol während mehrerer Rücknahmen die Armbewegung des zuvor geprüften Gehclips. Der Bildvergleich erkannte die Abweichung in Bild 3. Der Fehlversuch blieb erhalten. Ab dem gesicherten Stand nach Aufgabe 1 bestand Sol alle Folgeaufgaben ohne Hinweise. Auch beide Knochenaufträge bestanden. In den Stichproben mit und ohne Skelett sind der Gang der beiden unterschiedlich großen Figuren, das Winken der Pilotin und das Signal der Läuferin gut zu erkennen. Die schnelle Bewegung löst weiterhin Sprungwarnungen aus, sechs beim Sprint, 19 beim Sprung und eine beim Trab des Luchses. Diese Warnungen zählen einzelne Gelenke und können auch beabsichtigte Beschleunigungen betreffen.

Die abschließenden 191 automatisierten Tests und der Formatcheck bestanden. Zwei Tests hatten bei einer streng identischen räumlichen Beugung keine brauchbare Korrektur mehr gefunden. Die [endgültige Prüfung](OPTIMIZE.md) lässt am gewählten Knie oder Ellenbogen bis zu 1/16 Pixel räumliche Abweichung zu und prüft das gerenderte Bild weiterhin pixelgenau. Im Boxvergleich stimmen auch die räumlichen Punkte des Schlagarms an allen vier geschützten Bildern exakt überein.

## Rust-Prototyp für die Bewegungssuche am 23. Dezember 2026

### Direkte Messung

`npm run bench:motion` verglich beide Verfahren am selben gespeicherten Boxclip unter Windows mit Node.js 21.6.2 und einem Intel Core i5-8350U. Rust lief im Release-Build mit vier Threads. Pro Verfahren gab es einen Aufwärmlauf und danach sechs Messungen mit wechselnder Reihenfolge im selben Prozess. Beide nutzten die gleiche PNG-Kompression und denselben TypeScript-Renderer. Der Test bricht ab, falls ein Zeitlimit greift, Vorschläge oder Vorschaubilder abweichen oder die Quelldatei verändert wird.

| Median | TypeScript | Rust mit 4 Threads | Faktor |
|---|---:|---:|---:|
| Suche | 2.296,5 ms | 230 ms | 9,98 |
| Bis einschließlich Bildprüfung | 2.644,5 ms | 647 ms | 4,09 |
| Kompletter Vorschauaufruf | 3.220 ms | 1.202 ms | 2,68 |

Die Zeiten sind kumulativ. Der vollständige Aufruf enthält das Laden des Projekts, die Berechnung, die erneute Prüfung durch TypeScript und die kodierten Vorschauen. Der Aufruf der Codex-CLI und die MCP-Übertragung liegen außerhalb der Messung. Die Suche prüfte 319 Bahnen und die Bildprüfung acht gerenderte Varianten. Die drei ausgewählten Vorschläge, ihre Rangfolge und alle zwölf Vorschau-PNGs stimmten überein.

In einem zusätzlichen Vergleich auf sechs verschiedenen gespeicherten Bewegungen, davon zwei mit je zwei räumlichen Armen, ergab sich bei 160 Versuchen pro Fall die gleiche Rangfolge der erneut geprüften Kandidaten. Ein separater Start ohne das native Modul lieferte über die TypeScript-Implementierung zwölf Vorschauen. Für die Einsatzgrenzen und die Build-Befehle siehe [OPTIMIZE.md](OPTIMIZE.md).

### Eigenständige Aufträge mit Sol 6.2 Medium

Die zwei technischen Änderungsaufträge liefen mit der ursprünglichen Boxerin aus `boxvergleich`, dem [unveränderten Text](bench/optimize.ts) und jeweils einer eigenen Projektkopie. Sol konnte `AGENTS.md` lesen, wählte die Werkzeuge und Korrekturen selbst und erstellte die Exporte ohne Eingriffe. Die Testreihen liefen zum Teil gleichzeitig. Cache-Tokens sind in der Eingabe enthalten. Die Aufrufe zählen alle Werkzeugereignisse der CLI, auch abgewiesene Eingaben.

| Lauf | Dauer | MCP-Verarbeitung | Aufrufe | Fehler | Eingabe | Im Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|---:|
| Erstversuch mit Rust | 60,987 s | 7,987 s | 12 | 1 | 338.402 | 311.755 | 1.809 |
| Wiederholung nach Anpassung der PNG-Kompression und Speichernutzung | 85,336 s | 33,875 s | 15 | 0 | 601.349 | 572.603 | 1.965 |

Beim ersten Lauf korrigierte Sol ein zu großes Kandidatenlimit. Drei Suchaufrufe liefen mit Rust. Die Endfassung war in Normal-, Skelett- und Tiefenansicht bildgleich mit dem früheren TypeScript-Lauf mit 13 Aufrufen. In der Wiederholung nutzte Sol zwei Rust-Suchen und bearbeitete die Bewegung zwischen beiden Suchen manuell. Dieser Lauf bestand die Bildprüfungen und verfehlte das Ziel von weniger als 15 Aufrufen. Beide Exporte behielten die zwölf Bildzeiten, 860 ms Gesamtdauer und vier geschützte Bilder. Der Prüfer fand keine Kollisionen, Gelenksprünge oder abrupten Sichtbarkeitswechsel. Eine Verkürzung der gesamten Sol-Sitzung ist damit nicht belegt.

### Kontrollaufträge

Die technischen Reihen `--limbs` und `--bones` starteten mit leerem Projektspeicher. Folgeaufträge übernahmen die jeweiligen Projekte. `AGENTS.md` war verfügbar.

| Aufgabe | Dauer | Aufrufe | Fehler | Eingabe | Im Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|
| Ruhe und Gehen | 110,594 s | 21 | 1 | 373.336 | 334.886 | 4.135 |
| Sprint und Sprung, gescheiterter Erstversuch | 143,250 s | 56 | 1 | 683.957 | 651.286 | 5.434 |
| Fortsetzung ab dem geprüften Stand, Aufgaben 2 bis 4 | 358,312 s | 100 | 1 | 1.416.655 | 1.320.883 | 13.592 |
| Beide Knochenaufträge | 213,105 s | 44 | 3 | 987.170 | 911.447 | 8.126 |

Beim Sprintauftrag nahm Sol fünf Änderungen zurück und veränderte dabei drei Bilder der zuvor geprüften Gehbewegung. Der Optimierer wurde in diesem Versuch nicht aufgerufen. Die Wiederholung ab dem geprüften Stand der ersten Aufgabe bestand die drei Folgeprüfungen ohne Hinweise. Die beiden Knochenaufgaben bestanden auf Anhieb.

In den Stichproben mit und ohne Skelett sind die gestreckte Sprungphase des Luchses, die Laterne und der auf die kleinere Figur übertragene Gang gut erkennbar. Beim Sprint meldete der Prüfer drei mögliche Gelenksprünge, beim Sprung der Läuferin 14, beim Sprung des Luchses drei und beim Winken der Pilotin fünf. Auch schnelle beabsichtigte Bewegungen können diese Meldungen auslösen.

197 Node-Tests und vier Rust-Tests bestanden. Auch Prettier, `cargo fmt` und Clippy mit Warnungen als Fehler bestanden. Ein Kontrolllauf mit nur einem Rust-Thread testete ebenfalls 319 Bahnen und empfahl dieselbe Variante wie der Lauf mit vier Threads.

## Regatta mit unabhängiger Bildprüfung

`npm run test:codex -- <neuer-laufname> --regatta` startet mit leerem Projektspeicher. Vorgegeben sind Motiv, zwei Signalfarben, Fahrtrichtungen, Bildgröße und Timing. Die Wahl der Zeichen- und Animationstechniken bleibt frei. Der Prüfer liest die exportierten PNGs und das GIF ohne Projektdaten oder Renderer. Er prüft für jedes Segel die Farbfläche, Bildhälfte, Richtung, Start- und Zielviertel sowie die Abweichung von einer gleichmäßigen Fahrt (höchstens ein Pixel, kein Stillstand). Er prüft außerdem alle GIF-Bildzeiten und -Pixel sowie das eingebettete Sprite-Sheet im HTML. Die Farbprüfung allein kann weder Boote erkennen noch die gestalterische Qualität bewerten.

Der Erstversuch `regatta-first` mit `gpt-6.2-sol` auf `medium` bestand alle elf Kriterien ohne Hilfe oder Wiederholung. `AGENTS.md` war verfügbar. In der Sichtprüfung waren beide Boote und ihre entgegengesetzten Fahrtrichtungen auf dem dunklen Wasser gut erkennbar. Jedes Segel hatte durchgehend 29 Pixel in der jeweiligen Signalfarbe und bewegte sich zwei Pixel pro Bild. Die 30 Bilder dauerten jeweils 100 ms.

| Dauer | Serverzeit | Aufrufe | Fehler | Eingabe | Im Cache | Ausgabe |
|---|---|---|---|---|---|---|
| 64,959 s | 1,227 s | 66 | 1 | 207.806 | 189.023 | 2.377 |

62 Aufrufe entfielen auf `inspect`. Eine Abfrage überstieg die Grenze von 4.096 Pixeln. Sol prüfte die Bilder anschließend in kleineren Ausschnitten. Die Zahl der Aufrufe bleibt eine Schwäche dieses Versuchs.

## Unabhängige Prüfungen für den Pixel-Art-Server

`npm test` startet für die neuen MCP-Abläufe jeweils einen eigenen Server über stdio. Die erwarteten Bilder einer kleinen Szene sind von Hand vorgegeben. Geprüft werden unter anderem verdeckte und transparente Pixel, unterschiedliche Abspielgeschwindigkeiten, Spiegelung, exakte Bildwechsel sowie GIF-Wiedergabe mit dem vorherigen Bild im Speicher. Weitere Abläufe prüfen den gemeinsamen Export mehrerer Clips, verknüpfte Zeichnungen und die letzten 20 Änderungen über Neustarts hinweg.

Für 420 Kombinationen aus Laufzeit, Bildrate, Gangart und Leinwandgröße zählt der Test alle erlaubten Bildanzahlen auf. Er prüft die gewählte Bildrate und höchstens 5 ms Rundungsabweichung an jeder Bildgrenze. Bei 72 Kombinationen aus Vierteldrehungen, Drehpunkten und Verschiebungen liefert eine ganzzahlige Koordinatentransformation die Sollwerte für beide Rotationsverfahren.

Der Test für `optimize_motion` überprüft die TypeScript- und die Rust-Variante jeweils an denselben geometrischen Vorgaben. Die Hand liegt anfangs in Bild 3 im Zentrum einer Kugel. Nach der Korrektur müssen die Knochenlängen, die geschützten Handpositionen und Bildpixel sowie die Bildzeiten erhalten bleiben. Pro Bahn werden 117.390 Abstände an beiden Armsegmenten einschließlich des Schleifenübergangs geprüft. Das ist eine Stichprobe. Sie kann beliebig kurze Kontakte zwischen Messpunkten verfehlen. Rust läuft mit, wenn das native Modul gebaut ist.

### Drei reproduzierte Fehler

| Beobachtung vor der Korrektur | Gegenprobe nach der Korrektur |
|---|---|
| Eine wiederholte Subpixel-Animation verbrauchte einen weiteren Rückgängig-Schritt, weil die Feldreihenfolge beim Laden wechselte. | Einmaliges `undo` stellt den vorigen Clip wieder her. `compare` erkennt den einzelnen geänderten Pixel. |
| Bei einer Verschiebung von x=10 auf x=42 übersahen beide Rechenkerne das Hindernis bei x=26,5 zwischen zwei Prüfpunkten. | Für reine Verschiebungen wird zusätzlich der kleinste Abstand gesucht. Vorwärts, rückwärts und mitbewegte Hindernisse sind abgedeckt. Bei Drehungen bleibt die zeitliche Abtastung eine Grenze. |
| `pixel_checks` meldete einen über den Rand verschobenen Punkt bei fehlendem Drehwinkel als verloren. | Der Bericht nennt nun die Position außerhalb der Leinwand und unterscheidet den Fall von einer Verdeckung und einer ausgeblendeten Ebene. |

`npm run test:mutations` verändert jeweils eine Stelle in einer temporären Kopie des kompilierten JavaScript-Servers und prüft zuerst die unveränderte Kopie. Alle 13 gezielt eingebauten Fehler lösten die vorgesehene Assertion aus. Dazu gehören die drei reproduzierten Fehler, falsche GIF-Zeiten, stehenbleibende Pixel und ein gestreckter Unterarm. Ein Programmabsturz zählt nicht als Treffer. Die Zahl gilt für diese 13 Fälle. Bei Änderungen am kompilierten Code müssen die Eingriffspunkte gegebenenfalls angepasst werden.

### Technischer Sol-Test für die Gliedmaßen

`contracts-limbs` startete mit leerem Projektspeicher. `contracts-limbs-resume` übernahm nur den bestandenen Stand von Aufgabe 1. Beide liefen mit `gpt-6.2-sol` auf `medium` und verfügbarer `AGENTS.md`, ohne Eingriffe oder Hinweise. Die Aufrufe und Fehler stammen aus dem CLI-Protokoll. Die Spalte Server zählt die im MCP protokollierten Aufrufe. Die CLI erfasst auch schon bei der Eingabe abgelehnte Aufrufe.

| Auftrag | Dauer | CLI | Server | Fehler | Eingabe | Im Cache | Ausgabe |
|---|---|---|---|---|---|---|---|
| Ruhe und Gehen | 104,179 s | 17 | 16 | 2 | 345.549 | 321.841 | 4.069 |
| Sprint und Sprung, Erstversuch gescheitert | 140,449 s | 75 | 73 | 2 | 735.649 | 693.957 | 5.284 |
| Sprint und Sprung, Wiederholung | 123,536 s | 41 | 41 | 1 | 578.534 | 546.474 | 4.816 |
| Laterne heben | 96,733 s | 22 | 22 | 1 | 451.326 | 426.234 | 3.336 |
| Trab und Sprung des Luchses | 118,485 s | 20 | 20 | 2 | 388.404 | 356.786 | 4.568 |

Im ersten Sprintauftrag nutzte Sol viermal `undo` und meldete die früheren Clips als unverändert. Gegenüber dem gesicherten Stand wichen zehn von zwölf Gehbildern und zwei von sechs Ruhebildern ab. Die Grundpose blieb gleich. Ein Vergleich allein mit dem letzten Bearbeitungsschritt kann diese Abweichung vom Auftragsbeginn übersehen. Der zweite Versuch bestand die Kontrolle. In der Sichtprüfung waren Absprung, Landung und das Heben der Laterne erkennbar. Beim Gehen war der hintere Handschuh in sieben Bildern weitgehend verdeckt.

Die beiden Folgeaufträge für Laterne und Luchs bestanden ebenfalls. Beim Luchs sind die geduckte Ausgangsposition und die gestreckte Flugphase gut unterscheidbar. Im Trab liegen die Beine zeitweise eng übereinander. Die zusätzliche Offline-Prüfung im Browser öffnete alle sieben Clips der Galerie und verglich die 30 Regatta-Bilder im HTML-Player pixelweise mit den PNG-Dateien. Alle stimmten überein.

Der abschließende Lauf mit geladenem Rust-Modul bestand alle 209 Node-Tests ohne übersprungene Fälle. Fünf Rust-Tests, Prettier, `cargo fmt` und Clippy mit Warnungen als Fehler bestanden ebenfalls.

## 24.12.2026 · Clipschutz, Speicherstände, Sammelabfragen und Szenenphysik

Alle drei neuen Läufe starteten mit leerem Projektspeicher über die Codex-CLI mit `gpt-6.2-sol` auf `medium`. Sol hatte Zugriff auf die damalige `AGENTS.md`. Die Hinweise zu den neuen Werkzeugen in dieser Datei kamen erst anschließend hinzu. Sol erstellte und prüfte alle Grafiken selbst. Es gab keine Eingriffe, Korrekturhinweise oder Wiederholungen. Die Auswertung unten erfolgte unabhängig. Die Regatta gab Motiv und Messkriterien vor und ließ die Werkzeugwahl offen. Der Roboter- und der Gliedmaßentest waren technische Aufträge.

| Lauf | Dauer | CLI | Server | Fehler | Eingabe | Im Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|---:|
| `regatta-first`, frühere Referenz | 64,959 s | 66 | 66 | 1 | 207.806 | 189.023 | 2.377 |
| `batch-regatta` | 62,935 s | 7 | 6 | 1 | 208.983 | 178.990 | 2.041 |
| `collision-first` | 83,192 s | 12 | 12 | 0 | 315.367 | 292.736 | 3.137 |
| `guard-limbs`, vier Aufgaben | 484,661 s | 95 | 94 | 4 | 1.995.196 | 1.848.716 | 16.593 |

Die CLI zählt auch Aufrufe, die bereits an der Eingabeprüfung scheitern. Die Serverzeiten der drei neuen Läufe summierten sich je Lauf auf 4,015 s, 3,976 s und 29,387 s. Die Eingabetokens enthalten die im Cache gefundenen Tokens.

### Regatta

Beim identischen Auftrag sank die Gesamtzahl der Aufrufe um 89 %. Sol verwendete zwei `inspect_batch` statt 62 einzelner `inspect`. Ein `edit` mit leerer Ebenenliste scheiterte. Beide Boote blieben in ihrer Bildhälfte und bewegten sich gleichmäßig. Vor dem dunklen Wasser waren die roten und blauen Segel in allen 30 Bildern gut zu unterscheiden. Sie enthielten je 40 Pixel der Messfarbe. Zwei eigenständige Zeichnungen und je ein Lauf reichen für eine Aussage über Zeit- oder Tokenersparnis nicht aus.

Ein zusätzlicher technischer Test fragte beide Farben in der ursprünglichen Szene mit **einem** Aufruf ab. Für alle 60 Messungen stimmten Pixelzahlen, Schwerpunkte auf drei Nachkommastellen und Begrenzungsrechtecke mit den unabhängig dekodierten PNGs überein. Die Antwort umfasste 2.938 Byte.

### Zwei Lieferroboter auf dem Bahnsteig

`npm run test:codex -- <laufname> --interaction` prüft die Szene anhand vorgegebener Eckdaten. Beide gleich schweren Roboter starten mit 40 Pixel Abstand und fahren mit je 20 Pixeln pro Sekunde aufeinander zu. Die Lampen zeigen nach einer Sekunde den Richtungswechsel. Die Kamera fährt 20 Pixel nach rechts und der ferne Stern wandert fünf Pixel nach links. Alle 21 PNGs folgten den aus dem Auftrag errechneten Bahnen. Beide Roboter bleiben am Kontakt unterscheidbar. Die Kamera springt beim Wiederholen auf die Startposition zurück.

Sol speicherte einen benannten Stand und exportierte die Szene mit aktivem Schutz. Eine zusätzliche Prüfung derselben Dateien bestätigte Körperabstände, Massen, Geschwindigkeiten, Abprall, GIF-Pixel und Bildzeiten. Im Offline-Browser entsprachen alle 51 Bilder beider neuen Szenen in der HTML-Vorschau den PNG-Dateien.

### Vier Figurenaufträge

Ruhe und Gehen, Sprint und Sprung, Laternensignal sowie Trab und Satz des Luchses bestanden jeweils beim ersten Versuch. Die beiden Folgeaufträge übernahmen die zuvor geprüfte Läuferin. Alle früheren Bilder und Zeiten der Läuferin blieben erhalten. Keiner der sieben Clips wurde entsperrt. Sol korrigierte drei widersprüchliche Zeitangaben und eine ungültige Angabe für die Gliedmaßenbreite selbst.

Die Galerie ließ sich offline mit allen sieben Clips und Skelettansichten bedienen. Die Flugphase des Luchses und das Anheben der Laterne sind deutlich lesbar. Die Analyse meldet am hinteren Arm der Läuferin Verdeckungen in sechs Gehbildern, drei Sprintbildern und einem Sprungbild. In der Sichtprüfung verschwindet der Handschuh dabei weitgehend hinter dem Körper. Der Schutz bewahrt auch solche gestalterischen Schwächen.

### Technische Gegenproben

Alle 239 Node-Tests und die Formatprüfung bestanden. Die Tests decken unter anderem wiederholtes `undo`, verknüpfte Quellen, fehlende Projektdateien und die Wiederherstellung nach über 20 Schritten ab. Eine separate Wiederaufnahme aus einer Testkopie erhielt die sieben Sperren und die zugehörigen Speicherstände. Die Testumgebung sichert diese Metadaten künftig mit jedem bestandenen Schritt.

Beim ersten Fehlertest erkannte die Sicherheitskopie eine beschädigte Quelle auch bei deaktivierter Prüfung im Leseweg. Eine zusätzliche Gegenprobe prüft jetzt die schreibfreie Vorschau. Im Abschlusslauf wurden alle 18 absichtlich eingebauten Fehler erkannt. Fünf davon betreffen die neuen Funktionen und simulieren eine wirkungslose Sperre, eine fehlende Integritätsprüfung, falsches Kameratiming, gerundete Farbschwerpunkte und ignorierte Massen.

## 24.12.2026 · Kurze Alltagsaufträge

Sechs neue Gespräche mit `gpt-6.2-sol` auf `medium` und vier Folgeaufträge. Die Codex-CLI erhielt ausschließlich die unten zitierten Sätze. Alle Erstaufträge begannen mit leerem Projektspeicher. In drei Fällen war das Arbeitsverzeichnis leer und das Laden der Projektanleitung deaktiviert. Drei weitere liefen im Repository mit verfügbarer `AGENTS.md`. Beide Umgebungen boten denselben `pixelart`-Server mit seinen Werkzeugbeschreibungen an. Die Shell hatte nur Lesezugriff. Sol entschied selbst, wie es zeichnet, prüft und ausliefert. Alle Ergebnisse stammen vom ersten Versuch, ohne Hinweise oder Eingriffe in die Grafiken.

| Auftrag | Wortlaut |
|---|---|
| Boote | mach ne kurze pixelart animation wo zwei segelboote aneinander vorbeifahren |
| Ninja | mach mal nen schwimmenden ninja als pixelart animation |
| Ritter | mach mir ne laufanimation für nen ritter |
| Roboter | mach mal ne pixelart animation wo nachts zwei kleine roboter zusammenstoßen und wieder auseinanderrollen. die kamera soll mitfahren |
| Folge 1 | mach das mal bei tag, aber ich will danach wieder zurück können |
| Folge 2 | ne die erste war besser mach die wieder |

| Auftrag | AGENTS.md | Dauer | MCP-Aufrufe | Davon Fehler | Eingabe | Im Cache | Ausgabe |
|---|---|---:|---:|---:|---:|---:|---:|
| Boote | ohne | 65,4 s | 4 | 0 | 223.057 | 206.167 | 2.414 |
| Ninja | ohne | 82,0 s | 4 | 0 | 225.039 | 207.635 | 3.247 |
| Ninja | mit | 114,6 s | 9 | 0 | 460.071 | 433.570 | 4.205 |
| Ritter | mit | 82,2 s | 12 | 2 | 429.489 | 399.315 | 2.936 |
| Roboter | ohne | 137,3 s | 6 | 1 | 302.410 | 281.506 | 5.587 |
| Folge 1 | ohne | 59,2 s | 8 | 0 | 279.038 | 271.941 | 2.034 |
| Folge 2 | ohne | 9,9 s | 0 | 0 | 38.969 | 38.824 | 106 |
| Roboter | mit | 151,5 s | 20 | 1 | 398.796 | 373.842 | 6.017 |
| Folge 1 | mit | 88,2 s | 21 | 0 | 380.635 | 372.078 | 3.138 |
| Folge 2 | mit | 19,6 s | 4 | 1 | 189.283 | 187.568 | 385 |

Die Tabelle zählt nur MCP-Aufrufe der CLI einschließlich abgewiesener Eingaben. Die Eingabetokens enthalten den Cacheanteil. Bei Fortsetzungen sind die Differenzen der kumulierten Tokenzähler angegeben. Einige Aufträge liefen parallel. Je ein Versuch pro Kombination erlaubt keine allgemeine Aussage über die Geschwindigkeit oder den Einfluss der Projektanleitung.

### Was mit einem Satz gelang

- **Boote.** Beide Segelboote kreuzen auf unterschiedlichen Bahnen vor dem Sonnenuntergang. Ein- und Ausfahrt erklären die am Bildrand abgeschnittenen Sprites. Das Wasser bewegt sich am Schleifenübergang weiter.
- **Ninja.** Ohne Projektanleitung zeichnete Sol zwölf Bilder mit wechselnden Arm- und Beinformen. Die Spritzer machen den Beinschlag lesbar. Die Armführung wirkt beim Wechsel über den Kopf steif. Im Projekt setzte Sol vier Gelenkketten ein, verglich Bewegungsvarianten und prüfte nach der Bearbeitung erneut. Die 16 Bilder zeigen den Rückholbogen deutlicher. Der vordere Arm überdeckt in vier Bildern Teile des Gesichts, im ersten Bild auch das markierte Auge.
- **Ritter.** Sol lieferte auf sieben Wörter einen transparenten Laufzyklus mit Umhang und Helmfeder. Pro Fuß gibt es vier Kontaktbilder ohne gemeldetes Rutschen. Die hintere Hand ist in neun der zwölf Bilder weitgehend verdeckt. Das erschwert es, den gegengleichen Armschwung zu erkennen.
- **Roboter.** Beide Fassungen zeigen Kamerafahrt, Parallaxe und einen sichtbaren Aufprall. Ohne Projektanleitung bewegte Sol Ebenen. Im Projekt erstellte es zwei separate Figuren, animierte sie auf Pfaden und nutzte `inspect_batch`. Beim Vergleich der sichtbaren Körper und Räder ohne Schatten oder Funken sank der horizontale Abstand in beiden Fassungen auf null, ohne Überlappung. Sol nutzte in keinem der beiden Fälle `body`. Die freien Aufträge belegen daher keinen spontanen Einsatz der Physiksimulation.

### Was beim Zurückwechseln geschah

Die beiden Roboter-Gespräche wurden jeweils unter derselben Gesprächs-ID mit ihren eigenen, unveränderten Projekten fortgesetzt. Sol legte in beiden Fällen eine Tageskopie an. Kamera, Bewegungsbahnen und Zeiten blieben gleich. Die Nachtprojekte und ihre Sperren blieben bytegleich erhalten. Ohne Projektanleitung verlinkte Sol anschließend direkt den ursprünglichen Export. Im Projekt wurde der erste erneute Export wegen der fehlenden aktuellen Prüfung abgewiesen. Sol holte die Prüfung nach und exportierte eine bytegleiche Nachtfassung. Beide Aufträge gelangen ohne `checkpoint.restore`.

### Unabhängige Kontrolle

Alle sechs Erstaufträge lieferten abspielbare, geprüfte und geschützte Exporte. Über die neun Exporte einschließlich der erneuten Nachtfassung stimmten alle 384 Bilder der Offline-HTML-Vorschauen in Chromium, der GIFs und der Spritesheets mit den PNG-Dateien überein. Bildzeiten und Projektstände passten ebenfalls. Die fünf fehlerhaften MCP-Aufrufe betrafen ein Gelenk, zwei ganzzahlige Parameter, Bildzeiten und die erneute Exportprüfung. Sol korrigierte alle selbst.

Zusätzlich scheiterten zehn Shell-Abfragen zum Nachschlagen und Auflisten von Dateien. Die CLI verwarf einen Fortsetzungsstart noch vor dem Modellaufruf wegen des nur beim Erststart gültigen Schalters `--no-subagents`. Nach Entfernen dieses Schalters lief das unveränderte Gespräch weiter. Die lokalen Rohdaten, Erstversuche und Prüfungen liegen unter `runs/alltag-kurz/`.

## 24.12.2026 · Knie bei fast gestrecktem Bein

Alle vier Läufe verwendeten die Codex-CLI mit `gpt-6.2-sol` auf `medium` und verfügbarer `AGENTS.md`. Sol arbeitete ohne Eingriffe. Die Zeiten sind die addierten Laufzeiten der jeweiligen Aufträge. Die MCP-Spalte enthält auch Aufrufe, die bei der Eingabeprüfung scheiterten. Gecachte Tokens sind in der Eingabe enthalten.

| Lauf unter `runs/` | Sekunden | MCP | Fehler | Eingabe | Gecacht | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|
| `knee-free`, erster Änderungsauftrag | 36,6 | 12 | 0 | 313.298 | 292.791 | 957 |
| `knee-reset`, unabhängige Wiederholung | 60,7 | 13 | 1 | 398.709 | 376.699 | 1.632 |
| `knee-limbs`, vier technische Aufgaben | 444,3 | 97 | 3 | 1.801.712 | 1.683.219 | 17.456 |
| `knee-bones`, zwei technische Aufgaben | 206,8 | 54 | 2 | 1.204.971 | 1.129.250 | 8.007 |

### Freie Wahl der Korrektur

> Mach die Bewegung im Projekt fold geschmeidiger und exportiere sie.

Beide Läufe starteten mit einer eigenen Kopie desselben mechanischen Gelenks. Zwei Segmente von je zehn Pixeln erreichen in neun Bildern zu je 80 ms die Abstände 16, 17, 18, 19, 20, 19, 18, 17 und 16 Pixel. Am Umkehrpunkt springt das Knie seitlich drei Pixel hin und zurück. Die Diagnose zählt zwei Übergänge.

Im ersten Versuch wählte Sol aus der Vorschau die lokale Soft IK mit einem Pixel Dämpfung in Bild 4. Die seitlichen Knieabstände änderten sich von `6 5 4 3 0 3 4 5 6` auf `6 5 4 3 2 3 4 5 6`. Alle Knöchelpixel und Bildzeiten blieben gleich. Am Umkehrpunkt bleibt eine leichte Beugung sichtbar.

Nach der Änderung am Zurücksetzen der Dämpfung erhielt Sol denselben Auftrag nochmals mit der ursprünglichen Eingabe. Der Server lehnte gebrochene Zielkoordinaten ab. Sol setzte anschließend zwölf Winkelposen zu je 60 ms. In dieser Fassung streckt sich das Gelenk vollständig. Der größte seitliche Schritt beträgt bei beiden Lösungen einen Pixel. Beide Prüfungen melden null Kniesprünge. Pro Lauf scheiterte außerdem eine Dateisuche außerhalb des MCP. Zwei Läufe am selben Gelenk belegen keine allgemeine Trefferquote.

### Technische Aufgaben und Gegenproben

`npm run test:codex` mit `--limbs` und `--bones` startete je Reihe mit leerem Projektspeicher. Folgeaufgaben nutzten die bereits erstellte Läuferin beziehungsweise Pilotin. Alle zehn Clips bestanden beim ersten Versuch. Keiner löste den speziellen Kniehinweis aus. Die hintere Hand der Läuferin ist beim Gehen in sechs und beim Sprint in vier Bildern weitgehend verdeckt. Beim Luchs gibt es drei allgemeine Sprungwarnungen. Beim Winken bleibt die Fliegerbrille sichtbar.

Zum Vergleich benötigte `guard-limbs` 95 Aufrufe, 484,7 s und 16.593 Ausgabetokens. Damals war die hintere Hand in sechs beziehungsweise drei Bildern verdeckt. `rust-bones` brauchte 44 Aufrufe, 213,1 s und 8.126 Ausgabetokens. Beim Winken sank die Zahl allgemeiner Gelenkwarnungen von fünf auf null. Die Figuren wurden neu gezeichnet. Die Unterschiede lassen sich keiner einzelnen Änderung zuschreiben.

In Chromium stimmten alle 131 Bilder der zwölf HTML-Exporte mit den PNG-Dateien überein. Alle Skelettansichten ließen sich einschalten. Die Fehlersimulation erkannte 20 von 20 eingebauten Fehlern, darunter eine zu unempfindliche Knieprüfung und das Ignorieren der Bildzeiten bei der Kurvenmessung.

## Pixel-Art-Kern in Rust am 25. Dezember 2026

### Messung über den MCP-Server

Verglichen wurde der Stand `35a7711` mit dem Rust-Kern unter Windows und Node.js 21.6.2. Pro Runde liefen über stdio jeweils `preview`, `analyze`, `review` und `export` auf denselben drei Projektkopien. Die zwölf Aufrufe umfassten neun Clips mit 240 Bildern, darunter eine Maschine mit Skelett und ein Projekt mit verknüpften Zeichnungen. Es wurde immer dasselbe Projekt nacheinander geprüft und exportiert. Darin ist der Gewinn durch den neuen Cache enthalten.

Die Reihenfolge war jeweils alt, neu, neu, alt. Jeder Prozess lief eine Aufwärmrunde und drei Messrunden. Die Tabelle zeigt den Median aus sechs Runden pro Version. Die Laufzeit umfasst die Verarbeitung im Server. Die CPU-Zeit wurde pro Prozess erfasst. Der Speicherwert ist der höchste nach einem Aufruf gemessene residente Speicher je Runde.

| Reihe | Laufzeit alt → neu | CPU-Zeit alt → neu | Speicher alt → neu |
|---|---:|---:|---:|
| Vor der sofortigen Cache-Freigabe | 7,36 → 1,60 s | 8,13 → 1,72 s | 130 → 164 MiB |
| Mit sofortiger Freigabe, paralleler C++-Build | 9,61 → 3,30 s | 9,42 → 2,60 s | 150 → 141 MiB |
| Endstand ohne parallelen C++-Build | 6,18 → 1,60 s | 6,86 → 1,84 s | 134 → 145 MiB |

Der parallele Build beeinflusste vor allem die Laufzeit. Unter dieser Last dauerten einzelne Runden zwischen 6,00 und 25,62 s mit dem alten Server sowie zwischen 1,97 und 6,89 s mit dem neuen. Aus diesen Messungen lässt sich keine allgemeine Speicherersparnis ableiten.

In der letzten Reihe brauchten die zwölf Aufrufe rund 73 % weniger CPU-Zeit. Die Serverlaufzeit sank um 74 %. Der größte relative Gewinn entfiel auf `review` nach `analyze` mit 166 statt 1.705 ms für die drei Projekte zusammen. Der Export brauchte 646 statt 2.652 ms. Diese Werte betreffen den gemessenen Ablauf. Ein Projektwechsel, eine Änderung oder eine neue Sitzung erfordert neue Berechnungen.

Bei zwölf Runden im selben Prozess lagen die Medianwerte der Speicherstichproben mit dem ersten Bildcache bei 165 MiB, bei deaktiviertem Bildcache bei 151 MiB und mit sofortiger Freigabe veralteter Bilder bei 145 MiB. Die Reihen liefen unter unterschiedlicher Systemlast. Die erste Runde diente jeweils zum Aufwärmen.

### Prüfung der Ausgabe

Die 256 Tests von `npm test` und die 14 Rust-Tests bestanden. Bei `npm run test:mutations` bestand die unveränderte Kontrolle. Die Tests erkannten alle 20 gezielt eingebauten Fehler. Die Tests verändern dafür temporäre Kopien der kompilierten Anbindung. Der kompilierte Rust-Code bleibt dabei unverändert. Clippy mit `-D warnings`, rustfmt und Prettier bestanden.

Bei 33 Projektständen mit 86 Clips, 1.253 Bildern und 663 Skelettbildern prüfte der Vergleich mit `35a7711` Rohpixel, Bildzeiten, Skelettansichten, Beschnitt und die vollständigen Analyseberichte. Es gab keine Unterschiede. Die PNG-Einzelbilder und -Bögen, GIFs, HTML-Dateien und JSON-Metadaten aus dem Leistungstest waren bytegleich. Die Vorschau-PNGs waren anders komprimiert und nach dem Dekodieren pixelgleich.

Die Endstände aus den Sol-Läufen wurden über `pixelart.preview`, `analyze` und `review` erneut geprüft, bei Figuren einschließlich der Skelettansicht. Die unten beschriebenen Verdeckungen und Sprungwarnungen treten auch mit der bisherigen Engine auf.

### Eigenständige Aufträge

Die Codex-CLI lief mit `gpt-6.2-sol` auf `medium` und verfügbarer `AGENTS.md`. Sol erhielt keine Hilfen. Jede Reihe begann mit leerem Speicher, Folgeaufgaben derselben Reihe nutzten die bereits erstellten Figuren. Für den technischen Boxauftrag bekam Sol wie zuvor eine eigene Kopie aus `boxvergleich`. Die Aufrufe zählen alle Werkzeugereignisse der CLI. Die Eingabe enthält die Cache-Tokens. Die Serverzeit ist die Summe der protokollierten Aufrufe.

| Lauf | Dauer | Server | Aufrufe | Fehler | Eingabe | Im Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|---:|
| `kern-limbs-2512` | 518,5 s | 6,04 s | 106 | 2 | 2.482.767 | 2.330.274 | 20.586 |
| `kern-bones-2512` | 235,0 s | 2,00 s | 43 | 2 | 1.198.831 | 1.124.080 | 9.282 |
| `kern-final-bones-2512` | 231,8 s | 2,80 s | 71 | 0 | 1.265.492 | 1.204.544 | 9.101 |
| `kern-effects-2512`, freie Werkzeugwahl | 163,5 s | 2,68 s | 15 | 0 | 506.660 | 475.387 | 7.060 |
| `kern-effects-auto-2512`, Automatik vorgegeben | 129,9 s | 2,22 s | 14 | 0 | 417.211 | 388.788 | 5.445 |
| `kern-polish-2512`, Boxerin | 88,8 s | 9,60 s | 21 | 0 | 543.916 | 509.175 | 2.409 |
| `kern-polish-repeat-2512`, Wiederholung | 87,8 s | 5,23 s | 32 | 2 | 570.304 | 531.135 | 3.030 |

Der Gliedmaßentest, der erste Skeletttest und beide Effekttests liefen während der Umstellung. Nach dem Wechsel von Skelett und Gangberechnung entstand in einem neuen Durchlauf eine zweite Pilotin mit Späher. Der technische Boxauftrag lief zuletzt. Sol wählte jeweils die Korrekturen und erstellte die Exporte selbst.

- Bei `knee-limbs` hatten 97 Aufrufe 444,3 s und 17.456 Ausgabetokens gebraucht, davon 12,92 s Serverzeit. Diesmal war der Server schneller, die gesamte Sitzung dauerte länger. Der hintere Arm der neuen Läuferin ist in fünf Gehbildern und drei Sprintbildern verdeckt. Sprint und Sprung haben sechs bzw. vier räumliche Sprungwarnungen. Beim Luchs gibt es diesmal keine.
- `knee-bones` hatte 54 Aufrufe, 206,8 s und 8.007 Ausgabetokens benötigt. In beiden neuen Winkbewegungen bleibt die Brille sichtbar. Beim Gehen der zweiten Pilotin meldet die Analyse zwei abrupte Sichtbarkeitswechsel am hinteren Arm. Die unabhängig gezeichneten Figuren erlauben keinen direkten Leistungsvergleich.
- Beide Waldsee-Szenen haben 50 Bilder in fünf Sekunden. Der Spritzer liegt bei 2,90 bzw. 2,80 s, die Spitzenpegel bei −1,3 bzw. −4,8 dBFS. `sfx.review` und WAV-Messwerte belegen das Timing und den Pegel. Eine Hörprobe fand nicht statt.
- Der Boxauftrag **verfehlte die Grenze von weniger als 15 Aufrufen**. Der frühere Erstversuch hatte 12 Aufrufe gebraucht. Diesmal verwendete Sol `optimize_motion` fünfmal, davon drei Rust-Suchen. Sechs Bilder änderten sich. Zeichnungen, vier geschützte Posen, zwölf Bildzeiten und 860 ms Gesamtdauer blieben erhalten. Die Endfassung bestand die Prüfungen auf Kollisionen, Gelenksprünge, Bodenkontakt und Verdeckungswechsel.
- Die unabhängige Wiederholung mit unverändertem Auftrag und frischer Ausgangskopie verfehlte die Grenze ebenfalls. Bei `analyze` und `preview` fehlte anfangs der Clipname. Sol korrigierte die Aufrufe, bearbeitete die Bewegung über `animate` und nutzte zwei Rust-Suchen. Alle Qualitätskriterien der Boxaufgabe bestanden erneut. Beide Versuche bleiben als fehlgeschlagene Effizienztests erfasst.

## Weitere Optimierungen am 25. Dezember 2026

Verglichen wurden `96e9dd9` und `c9e3532` unter Windows mit Node.js 21.6.2. Pro Runde durchliefen dieselben drei lokalen Projektkopien mit neun Clips und 240 Bildern jeweils `preview`, `analyze`, `review` und `export` über MCP. Jeder Serverprozess absolvierte eine Aufwärmrunde und sechs Messrunden. Auf die Reihenfolge alt, neu, neu, alt folgte die umgekehrte Reihenfolge. Die Tabelle zeigt die Mediane aus 24 Messrunden je Version. Die einzelnen Mediane lassen sich nicht zur Gesamtzeit addieren.

| Messgröße je Runde | Bisher | Neu |
|---|---:|---:|
| Serverlaufzeit für zwölf Aufrufe | 1.459 ms | 1.212 ms |
| CPU-Zeit im Serverprozess | 1.695 ms | 1.359 ms |
| Vorschau | 341 ms | 333 ms |
| Analyse | 385 ms | 286 ms |
| Abschlussprüfung | 164 ms | 133 ms |
| Export | 629 ms | 462 ms |
| Höchste RSS-Stichprobe nach einem Aufruf | 147,5 MiB | 151,6 MiB |

Die Laufzeit sank in der ersten Reihe um 23 % und in der zweiten um 17 %. Über alle Runden waren es rund 17 % weniger Laufzeit und 20 % weniger CPU-Zeit. Der Speicherbedarf stieg bei dieser Messung um rund 4 MiB. Bei der Maschine mit 48 Bildern sank die Zahl separat gezeichneter Ebenen in `analyze` von 384 auf 72. Die Prüfung verwendet bereits gezeichnete Ebenen desselben Bildes erneut.

### Vergleich der Ergebnisse

- Bei 33 vorhandenen Projektständen mit 86 Clips stimmten 1.253 Bilder, 663 Skelettbilder, Bildzeiten, Beschnitt und Analyseberichte überein. Das galt auch für die beiden neuen Sol-Projekte mit fünf Clips einschließlich der Grundposen.
- Über alle vier Vergleichspaare einschließlich der Aufwärmrunden waren 6.972 PNG-Dateien, je 252 GIF-, HTML- und JSON-Dateien sowie 76 Vorschau-PNGs bytegleich. Die Vorschau-PNGs wurden jeweils in der ersten Runde gespeichert.
- Alle 260 Tests aus `npm test` und 14 Rust-Tests bestanden. `npm run test:mutations` erkannte alle 20 eingebauten Fehler bei erfolgreicher unveränderter Kontrolle. Clippy mit `-D warnings`, rustfmt und Prettier bestanden.

### Eigenständiger Skeletttest

`npm run test:codex -- perf-bones-2512 --bones` lief mit `gpt-6.2-sol` auf `medium` und verfügbarer `AGENTS.md`. Erster Versuch mit technischen Vorgaben, leerem Projektspeicher und ohne Hilfestellung. Sol erstellte die Pilotin und übertrug im Folgeauftrag ihren Gang auf einen Späher.

| Lauf | Dauer | Server | CLI-Aufrufe | Fehler | Eingabe | Davon im Cache | Ausgabe |
|---|---:|---:|---:|---:|---:|---:|---:|
| `kern-final-bones-2512` | 231,8 s | 2,80 s | 71 | 0 | 1.265.492 | 1.204.544 | 9.101 |
| `perf-bones-2512` | 233,2 s | 5,08 s | 41 | 2 | 1.197.431 | 1.141.831 | 8.808 |

Sol korrigierte die Länge der `taper`-Listen und gebrochene IK-Koordinaten selbst. 39 Aufrufe erreichten die Verarbeitung im Server. Die erneute Prüfung mit `pixelart.preview`, Skelettansicht, `analyze` und `review` ergab in allen drei Clips vollständige Standkontakte ohne Rutschen, abgetrennte Gliedmaßen oder Beschnitt. Die Brille bleibt beim Winken sichtbar. In jedem Clip ist die hintere Hand in sieben von zwölf Bildern verdeckt. Die beiden abrupten Sichtbarkeitswechsel beim Gang der früheren Pilotin treten in der neuen Zeichnung nicht auf.

Die eigenständigen Aufträge unterscheiden sich in Zeichnungen und Werkzeugwahl. Im neuen Lauf entfielen 3,01 s auf einen Aufruf von `optimize_motion`. Eine separate Messung mit Standardeinstellungen auf einer Kopie der damaligen Winkbewegung ergab bei sechs aufgewärmten Aufrufen je Version im Median 533 bzw. 444 ms. Vorschläge, Bewertungen und Vorschau-PNGs stimmten überein. Die genauen Suchoptionen des ursprünglichen Aufrufs sind im Serverprotokoll nicht erfasst.
