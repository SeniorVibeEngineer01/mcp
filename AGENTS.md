# Zusammenarbeit in diesem Repository

- Verwende die im Repository konfigurierte Git-Identität. Jeder von Codex erstellte Commit enthält genau einmal den Trailer `Co-authored-by: Codex <noreply@openai.com>`.
- Erstelle regelmäßig kleine, aussagekräftige lokale Commits nach abgeschlossenen und geprüften Arbeitsschritten. Nimm nur die eigenen Änderungen auf. Lasse fremde Änderungen unangetastet.
- Prüfe Änderungen an der Zeichen- und Animationsengine mit `npm test`. Decke neue Funktionen und Fehlerfälle durch automatisierte Tests ab.
- Prüfe wesentliche Verbesserungen zusätzlich mit `npm run test:codex` über eine echte Codex-CLI mit `gpt-6.2-sol` und Reasoning `medium`. Vergleiche visuelle Qualität, Zeit, Tokens und Werkzeugaufrufe und dokumentiere die Ergebnisse.
- Bei reinen Grafikaufträgen verwende die Werkzeuge des MCP-Servers `pixelart`. Prüfe vor dem Export die Vorschau und den Bewegungsablauf. Generierte Benutzergrafiken, Testläufe und lokale Protokolle bleiben außerhalb der Commits.
