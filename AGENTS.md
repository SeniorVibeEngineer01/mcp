# Zusammenarbeit in diesem Repository

## Pflicht für Grafiken und Animationen

- Verwende bei jedem Auftrag zu Spielgrafiken, Pixel-Art oder Animationen den MCP-Server `pixelart`. Das gilt auch für Teilaufgaben in Codeaufträgen, für alle Subagenten und unabhängig von Aufwand, Zeitdruck oder Bildanzahl.
- Erstelle und bearbeite die Grafiken und Bewegungen selbst über `pixelart`. Das umfasst auch bestehende Sprites, Ausbaustufen, Ausrüstung, Gebäude, Gelände, UI-Grafiken, Effekte und ganze Szenen. Ein einzelner Testaufruf oder eine nachträgliche Vorschau erfüllt diese Pflicht bei Gestaltungsarbeiten nicht.
- Skripte dürfen MCP-Aufrufe automatisieren, Exporte verlustfrei zu Spritesheets zusammenstellen, ins Spiel einbinden und testen. Ersetze die Gestaltung im MCP weder durch eigene Zeichen- oder Overlay-Skripte noch durch Bildgeneratoren.
- Prüfe die letzte Fassung im MCP mit `preview`, bei Animationen zusätzlich mit `analyze` und vor dem Export mit `review`. Nenne im Abschlussbericht kurz die verwendeten MCP-Werkzeuge und die geprüften Ergebnisse.
- Ist der Server nicht erreichbar oder fehlt eine Funktion, prüfe zuerst die lokale Einrichtung und mögliche Lösungen mit `pixelart`. Bleibt die Arbeit blockiert, melde den konkreten Grund. Wechsle das Verfahren nur mit ausdrücklicher Zustimmung des Nutzers.

## Ziel der Eigenständigkeit

Der ausführende Agent soll einen gewöhnlichen Nutzerauftrag vollständig ohne Mithilfe des steuernden Agenten erledigen können. Er wählt die passenden Werkzeuge des MCP-Servers `pixelart` selbst aus, zeichnet Figuren und Hintergründe, animiert die Szene, erkennt und korrigiert Fehler und liefert die gewünschten Projekte, Exporte und HTML-Berichte. Prüfe nach der letzten Änderung die betroffenen Clips und Szenen erneut mit Vorschau und Analyse, bei Figuren mit Gelenken auch in der Skelettansicht.

- Starte einen Eigenständigkeitstest mit dem kurzen Nutzerauftrag und bei Neuanfertigungen mit leerem Projektspeicher. Dokumentiere vorgegebene Ausgangsdaten bei Änderungsaufträgen.
- Der steuernde Agent darf den Test starten, protokollieren, Messwerte bereitstellen und die Ergebnisse unabhängig prüfen. Er liefert keine Lösungshinweise, Vorlagen, Posen, Fehlerdiagnosen oder Nachbesserungen. Auch die Auswahl der Korrekturen und die Erstellung des Berichts bleiben beim getesteten Agenten.
- Halte den ersten Versuch fest. Weise Hilfestellungen, Wiederholungen und gesonderte Folgeaufträge separat aus. Unterscheide Tests mit technischen Vorgaben von freien Aufträgen und vermerke, ob dem Agenten diese `AGENTS.md` zur Verfügung stand.

## Arbeitsweise

- Verwende die im Repository konfigurierte Git-Identität. Jeder von Codex erstellte Commit enthält genau einmal den Trailer `Co-authored-by: Codex <noreply@openai.com>`.
- Erstelle regelmäßig kleine, aussagekräftige lokale Commits nach abgeschlossenen und geprüften Arbeitsschritten. Nimm nur die eigenen Änderungen auf. Lasse fremde Änderungen unangetastet.
- Prüfe Änderungen an der Zeichen- und Animationsengine mit `npm test`. Decke neue Funktionen und Fehlerfälle durch automatisierte Tests ab.
- Prüfe wesentliche Verbesserungen zusätzlich mit `npm run test:codex` über eine echte Codex-CLI mit `gpt-6.2-sol` und Reasoning `medium`. Vergleiche visuelle Qualität, Zeit, Tokens und Werkzeugaufrufe und dokumentiere die Ergebnisse.
- Generierte Benutzergrafiken, Testläufe und lokale Protokolle bleiben außerhalb der Commits.
- Für bewegliche Figuren nutze nach Möglichkeit `rig` mit `rest`, einer Knochenhierarchie und je einer Ebene pro Gliedmaße. Nutze `gait` oder `animate` mit `keys`, für einfache Clips auch `targets`. Fixiere Standfüße mit `locks`. Befestige getragene Gegenstände über `held`. Begrenze Requisiten einzelner Clips mit `onlyIn`. Beispiele stehen in [BONES.md](BONES.md).
- Bei komplexen Gesten kannst du mit `save_pose` mehrere Posen zusammen sichern und sie mit `pose_plan` zuerst als Silhouetten beurteilen. Prüfe auffällige Hand- und Fußbahnen mit `motion_trails`. Wähle die Techniken passend zur Bewegung und kontrolliere ihre Wirkung im fertigen Bild.
- Für Bewegungen zur Kamera oder hinter den Körper nutze bei Bedarf `keys.depth` und `keys.boneZ`. Positives Z zeigt zur Kamera. Prüfe verkürzte Gliedmaßen und Verdeckungen mit `inspect`, `analyze` und der Vorschau. Siehe [DEPTH.md](DEPTH.md).
- Für räumliche Hand- und Fußziele verwende `keys.ik3` mit `pole` und `rig.volumes`. Drehe Schultern und Hüfte mit `keys.turn`. Prüfe `motion.spatial` und `visibilityPops` vor allem beim Wechsel vor und hinter den Rumpf.
- Verwende für den Feinschliff einer Bewegung `optimize_motion`. Sichere zusätzliche wichtige Bilder mit `protectFrames`, vergleiche die Varianten und übernimm die passende mit `apply`. Prüfe die gespeicherte Fassung erneut. `history` und `restore` greifen auf dauerhaft gesicherte Fassungen zu. Siehe [OPTIMIZE.md](OPTIMIZE.md).
- Prüfe bei Armbewegungen `motion.arms` und die markierten Bilder. Vergleiche bei auffälligen IK-Posen mit `balance_arms` beide Ellenbogenrichtungen. Kontrolliere vor `apply` auch verdeckte Hände und Griffe. Markiere wichtige Augenpixel bei Bedarf mit `eyes` auf der Kopfebene.
- Verwende für Griffe und Verkürzungen bei Bedarf `hands` und `animate.articulation`. Richte Ansichten mit `model_sheet` aus, verknüpfe wiederkehrende Zeichnungen mit `drawings` und beleuchte Materialien mit `lighting`. Nutze `action` vor `secondary_motion`, damit Haare und Kleidung auf das fertige Timing reagieren. Kontrolliere Konturen und verdeckte Details mit `pixel_checks`. Beispiele stehen in [ATELIER.md](ATELIER.md).
- Plane lange Clips mit `plan_timing`. Verbinde Bewegungen derselben Figur mit `transition`. Prüfe in Szenen pro Figur `scene[].feet` und `scene[].loop`, auch wenn die einzelnen Clips sauber laufen.
- Miss Farben, Sichtbarkeit und Gelenkbahnen über ganze Clips mit `inspect_batch`. Bei Kamerafahrten und Kollisionen prüfe Bildschirmpositionen und Weltpositionen getrennt. Siehe [BATCH.md](BATCH.md), [CAMERA.md](CAMERA.md) und [PHYSICS.md](PHYSICS.md).
- Geprüfte Exporte sind geschützt. Gib mit `protection` nur gezielt zu überarbeitende Clips frei. Sichere vor Änderungen an gemeinsamen Quellen die betroffene Szene mit `checkpoint`. Prüfe vor `restore` die betroffenen Verknüpfungen per `preview`. Siehe [CHECKPOINTS.md](CHECKPOINTS.md).
- Nutze `review` vor dem Export für die aktuelle Fassung jedes Clips und jeder betroffenen Szene. Kontrolliere Vorschau und Skelett am Schleifenübergang, Bodenkontakt, Gelenkwinkel, Griffe und Verdeckungen. Prüfe Korrekturen erneut. Vergleiche bei verlustfreien Änderungen alle Bilder und Bildzeiten mit `compare`.
- Für Änderungen an Gelenken und Bewegung verwende den spezialisierten Codex-Test `npm run test:codex -- <neuer-laufname> --limbs`.
- Für Änderungen an Hierarchie, Bewegungsvorlagen und Übertragung prüfe zusätzlich `npm run test:codex -- <neuer-laufname> --bones`.
- Der Figurentest mit `--atelier` lässt die Technikwahl offen. `--atelier-auto` gibt die acht Techniken vor. Dokumentiere beide Varianten getrennt.
- Für Promomusik nutze `music` und prüfe die letzte Fassung mit `review` auf Schnittmarken, Sprache und Pegel. Halte Hörproben und Messwerte auseinander. Teste Änderungen mit `npm run test:codex -- <neuer-laufname> --music`. Musikexporte bleiben lokal. Siehe [MUSIC.md](MUSIC.md).
- Für Bild- und Toneffekte nutze `pixelart.effects` und `sfx`. Prüfe nach der letzten Änderung Bild und Ton erneut, einschließlich des zeitlichen Zusammenspiels. Teste mit `--effects` für den freien Auftrag und `--effects-auto` für die Automatik. Geräusche und Hörproben bleiben lokal. Siehe [EFFEKTE.md](EFFEKTE.md).
