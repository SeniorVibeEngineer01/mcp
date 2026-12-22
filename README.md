# Pixel-Art und Musik mit Codex

Mit `pixelart` zeichnet und animiert Codex Sprites und ganze Szenen. Mit [`music`](MUSIC.md) komponiert er lokal Musik zu deinen Videos und FarmingGame-Devlogs.

## Schnellstart

Du brauchst Node.js 20 oder neuer, npm und eine angemeldete Codex-CLI. Öffne den Projektordner im Terminal.

```sh
npm ci
npm run build
codex
```

Codex lädt die [MCP-Konfiguration](.codex/config.toml), wenn du dem Projekt vertraust. Mit `/mcp` prüfst du beide Server.

> Nutze pixelart. Animiere einen Ninja, der durch einen See schwimmt. Exportiere die Szene als Schleife und den Ninja zusätzlich als transparenten Sprite.

> Nutze music. Komponiere warmen Pixel-Folk für den 14-Sekunden-Clip von FarmingGame. Lass Platz für den Sprecher und exportiere die Einzelspuren.

Grafiken, Animationen und Exporte liegen in `artwork/`, Musikprojekte und Exporte in `soundtracks/`. Öffne die jeweilige `index.html` für die Offline-Vorschau.

## Tests

`npm test` prüft beide Server lokal. `npm run test:codex -- <laufname>` startet einen Grafiktest mit Sol 6.2 Medium und verbraucht Modellkontingent. Ergänze `--music` für den Musiktest. Verwende für jeden Lauf einen neuen Namen.

[2D-Skelette](BONES.md) · [Testbericht](TESTBERICHT.md)
