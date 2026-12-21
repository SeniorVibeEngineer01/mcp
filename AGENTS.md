# Zusammenarbeit in diesem Repository

## Ziel der Eigenständigkeit

Der ausführende Agent soll einen gewöhnlichen Nutzerauftrag vollständig ohne Mithilfe des steuernden Agenten erledigen können. Er wählt selbst die Werkzeuge, zeichnet Figuren und Hintergründe, animiert die Szene, erkennt und korrigiert Fehler und liefert die gewünschten Projekte, Exporte und HTML-Berichte. Prüfe nach der letzten Änderung die betroffenen Clips und Szenen erneut mit Vorschau und Analyse, bei Figuren mit Gelenken auch in der Skelettansicht.

- Starte einen Eigenständigkeitstest mit dem kurzen Nutzerauftrag und bei Neuanfertigungen mit leerem Projektspeicher. Dokumentiere vorgegebene Ausgangsdaten bei Änderungsaufträgen.
- Der steuernde Agent darf den Test starten, protokollieren, Messwerte bereitstellen und die Ergebnisse unabhängig prüfen. Er liefert keine Lösungshinweise, Vorlagen, Posen, Fehlerdiagnosen oder Nachbesserungen. Auch die Auswahl der Korrekturen und die Erstellung des Berichts bleiben beim getesteten Agenten.
- Halte den ersten Versuch fest. Weise Hilfestellungen, Wiederholungen und gesonderte Folgeaufträge separat aus. Unterscheide Tests mit technischen Vorgaben von freien Aufträgen und vermerke, ob dem Agenten diese `AGENTS.md` zur Verfügung stand.

## Arbeitsweise

- Verwende die im Repository konfigurierte Git-Identität. Jeder von Codex erstellte Commit enthält genau einmal den Trailer `Co-authored-by: Codex <noreply@openai.com>`.
- Erstelle regelmäßig kleine, aussagekräftige lokale Commits nach abgeschlossenen und geprüften Arbeitsschritten. Nimm nur die eigenen Änderungen auf. Lasse fremde Änderungen unangetastet.
- Prüfe Änderungen an der Zeichen- und Animationsengine mit `npm test`. Decke neue Funktionen und Fehlerfälle durch automatisierte Tests ab.
- Prüfe wesentliche Verbesserungen zusätzlich mit `npm run test:codex` über eine echte Codex-CLI mit `gpt-6.2-sol` und Reasoning `medium`. Vergleiche visuelle Qualität, Zeit, Tokens und Werkzeugaufrufe und dokumentiere die Ergebnisse.
- Bei reinen Grafikaufträgen verwende die Werkzeuge des MCP-Servers `pixelart`. Prüfe vor dem Export die Vorschau und den Bewegungsablauf. Generierte Benutzergrafiken, Testläufe und lokale Protokolle bleiben außerhalb der Commits.
- Für bewegliche Figuren nutze nach Möglichkeit `rig` mit `rest`, einer Knochenhierarchie und je einer Ebene pro Gliedmaße. Nutze `gait` oder `animate` mit `keys`, für einfache Clips auch `targets`. Fixiere Standfüße mit `locks`. Befestige getragene Gegenstände über `held`. Begrenze Requisiten einzelner Clips mit `onlyIn`. Beispiele stehen in [BONES.md](BONES.md).
- Plane lange Clips mit `plan_timing`. Nutze `transition` für aufeinanderfolgende Bewegungen und `mix_clips` für gleichzeitige Aktionen. Halte die Quellen bei Bedarf mit `linked: true` verbunden. Prüfe in Szenen pro Figur `scene[].feet` und `scene[].loop`, auch wenn die einzelnen Clips sauber laufen.
- Nutze `review` vor dem Export für die aktuelle Fassung jedes Clips und jeder betroffenen Szene. Kontrolliere Vorschau und Skelett am Schleifenübergang, Bodenkontakt, Gelenkwinkel, Griffe und Verdeckungen. Beachte die Abdeckung unter `motion.checks`. Prüfe `jitter` und die Lesbarkeit vor dem Szenenhintergrund visuell. Korrigiere einzelne Schlüsselbilder mit `edit_keys` und prüfe sie erneut. Belege unveränderte Bestandsclips mit `compare` und `sessionStart: true`, auch nach `undo`.
- Für Änderungen an Gelenken und Bewegung verwende den spezialisierten Codex-Test `npm run test:codex -- <neuer-laufname> --limbs`.
- Für Änderungen an Hierarchie, Bewegungsvorlagen und Übertragung prüfe zusätzlich `npm run test:codex -- <neuer-laufname> --bones`.
- Für wiederholte Blindvergleiche nutze `npm run test:blind` je Serverstand und `npm run test:judge` zur anonymen Bewertung. Verwende für beide Stände denselben Auftrag, dieselbe Rundenzahl und dieselben Repository-Hinweise. Details stehen im [Testbericht](TESTBERICHT.md).
