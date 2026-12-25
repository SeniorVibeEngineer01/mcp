# Pixel-Art und Ton mit Codex

Mit `pixelart` zeichnet und animiert Codex Sprites und Szenen. [`sfx`](EFFEKTE.md) vertont Schritte und visuelle Effekte, [`music`](MUSIC.md) komponiert die Musik.

## Schnellstart

Du brauchst Node.js 20 oder neuer, npm, Rust mit Cargo und Linker sowie eine angemeldete Codex-CLI. Öffne den Projektordner im Terminal.

```sh
npm ci
npm run build
codex
```

Codex lädt die [MCP-Konfiguration](.codex/config.toml), wenn du dem Projekt vertraust. Mit `/mcp` prüfst du die drei lokalen Server.

> Animiere mit pixelart einen Fisch, der aus dem See springt. Nutze die visuellen Effekte für Regen und Spritzwasser. Lass sfx die Szene automatisch vertonen und liefere die abspielbare HTML-Vorschau.

> Nutze music. Komponiere warmen Pixel-Folk für den 14-Sekunden-Clip von FarmingGame. Lass Platz für den Sprecher und exportiere die Einzelspuren.

Die Projekte und Exporte liegen unter `artwork/`, `sounds/` und `soundtracks/`. Öffne die jeweilige `index.html` für die Offline-Vorschau. Geprüfte Pixel-Art-Exporte werden automatisch [geschützt](CHECKPOINTS.md).

## Tests

`npm test` prüft alle Server lokal. `npm run test:codex -- <laufname>` startet einen Grafiktest mit Sol 6.2 Medium und verbraucht Modellkontingent. Ergänze `--atelier` für Figuren, `--music` für Musik oder `--effects` für Bild und Ton. Verwende einen neuen Laufnamen.

[Figuren und Animation](ATELIER.md) · [2D-Skelette](BONES.md) · [Bewegungssuche und Rust-Kern](OPTIMIZE.md) · [Testbericht](TESTBERICHT.md)

[Sammelabfragen](BATCH.md) · [Kamera und Parallaxe](CAMERA.md) · [Figurenphysik](PHYSICS.md) · [Speicherstände](CHECKPOINTS.md)
