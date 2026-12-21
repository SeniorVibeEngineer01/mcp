# Pixel-Art mit Codex

Mit dem lokalen MCP-Server `pixelart` zeichnet und animiert Codex Sprites und ganze Szenen.

## Schnellstart

Du brauchst Node.js 20 oder neuer, npm und eine angemeldete Codex-CLI. Öffne den Projektordner im Terminal.

```sh
npm ci
npm run build
codex
```

Codex lädt die [MCP-Konfiguration](.codex/config.toml), wenn du dem Projekt vertraust. Mit `/mcp` prüfst du, ob `pixelart` verfügbar ist.

> Nutze pixelart. Animiere einen Ninja, der durch einen See schwimmt. Exportiere die Szene als Schleife und den Ninja zusätzlich als transparenten Sprite.

Projekte liegen in `artwork/<projekt>.json`. Unter `artwork/exports/<projekt>/` findest du pro Export den Offline-Player (`index.html`), ein GIF, PNG-Einzelbilder und ein Spritesheet.

## Tests

`npm test` prüft den Server lokal. `npm run test:codex -- <laufname>` startet einen Test mit Sol 6.2 Medium und verbraucht Modellkontingent. Verwende für jeden Lauf einen neuen Namen.

[2D-Skelette](BONES.md) · [Testbericht](TESTBERICHT.md)
