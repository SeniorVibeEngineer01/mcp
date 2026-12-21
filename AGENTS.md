# Zusammenarbeit in diesem Repository

- Verwende die im Repository konfigurierte Git-Identität. Jeder von Codex erstellte Commit enthält genau einmal den Trailer `Co-authored-by: Codex <noreply@openai.com>`.
- Erstelle regelmäßig kleine, aussagekräftige lokale Commits nach abgeschlossenen und geprüften Arbeitsschritten. Nimm nur die eigenen Änderungen auf. Lasse fremde Änderungen unangetastet.
- Prüfe Änderungen an der Zeichen- und Animationsengine mit `npm test`. Decke neue Funktionen und Fehlerfälle durch automatisierte Tests ab.
- Prüfe wesentliche Verbesserungen zusätzlich mit `npm run test:codex` über eine echte Codex-CLI mit `gpt-6.2-sol` und Reasoning `medium`. Vergleiche visuelle Qualität, Zeit, Tokens und Werkzeugaufrufe und dokumentiere die Ergebnisse.
- Bei reinen Grafikaufträgen verwende die Werkzeuge des MCP-Servers `pixelart`. Prüfe vor dem Export die Vorschau und den Bewegungsablauf. Generierte Benutzergrafiken, Testläufe und lokale Protokolle bleiben außerhalb der Commits.
- Für bewegliche Figuren nutze nach Möglichkeit `rig` mit `rest`, einer Knochenhierarchie und je einer Ebene pro Gliedmaße. Nutze `gait` oder `animate` mit `keys`, für einfache Clips auch `targets`. Fixiere Standfüße mit `locks`. Befestige getragene Gegenstände über `held`. Begrenze Requisiten einzelner Clips mit `onlyIn`. Beispiele stehen in [BONES.md](BONES.md).
- Kontrolliere je Clip die normale Vorschau und `skeleton`, auch am Schleifenübergang. Prüfe mit `ground` und `analyze` den Halt der Füße, die Gelenkwinkel und die Griffe. Beurteile Verdeckungen im Bild. Prüfe vorgeschlagene Korrekturen nach dem Einsetzen erneut.
- Für Änderungen an Gelenken und Bewegung verwende den spezialisierten Codex-Test `npm run test:codex -- <neuer-laufname> --limbs`.
- Für Änderungen an Hierarchie, Bewegungsvorlagen und Übertragung prüfe zusätzlich `npm run test:codex -- <neuer-laufname> --bones`.
