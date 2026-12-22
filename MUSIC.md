# Musik für FarmingGame und kurze Videos

Nach dem [Schnellstart](README.md) steht `music` in einer neuen Codex-Sitzung bereit. Die Musik entsteht lokal aus Noten, [40 CC0-Instrumentenaufnahmen](assets/music/README.md) und Synthesizern. Es ist kein Musikdienst nötig.

> Nutze music für den Standardclip von FarmingGame. Gib dem Sprung einen aufsteigenden Harfenlauf und der Weltkarte einen hellen Schluss. Prüfe die Musik und liefere WAV, MIDI und einen Offline-Player.

## Musik zum Schnitt

Bei `compose` wählst du genau eine Zeitvorgabe.

| Eingabe | Verwendung |
|---|---|
| `preset: "farminggame"` | [14-Sekunden-Beispiel](https://github.com/Jochengehtab/FarmingGame/blob/main/tools/devlog-studio/example.json) mit Wasser, Sprung, Lager und Weltkarte |
| `devlog` | Inhalt der Devlog-JSON als Objekt. Der Server übernimmt Dauer, Reihenfolge, Stil, Seed und Spracheinstellung. |
| `durationMs` | Eigener Clip mit 2 bis 180 Sekunden. Setze Schnittmarken in `settings.cues`. |

Der [Videoschnitt](https://github.com/Jochengehtab/FarmingGame/blob/main/tools/devlog-studio/studio.py#L656-L716) entfernt bei kurzen Social-Szenen den Vorlauf. Im Beispiel beginnt die Sprungbewegung bei 4,00 s, der Landeton folgt bei 4,69 s und der Schlussakkord bei 12,50 s. Bei 30-Sekunden-Szenen und im klassischen Format bleibt der Vorlauf erhalten. Die Gesamtdauer ist auch beim Devlog-Import auf 180 Sekunden begrenzt.

`cozy` verbindet Harfe, Okarina und Cajón. `adventure` nutzt standardmäßig Moll und einen kräftigeren Rhythmus. `chip` führt die Melodie mit einem Retro-Synthesizer. Bei `voiceover: true` spielt die Begleitung zurückhaltender. `duck` senkt die Musik gezielt ab. Der Server erzeugt keine Stimme.

Beispiel für einen eigenen Clip mit Sprache und einem genau platzierten Sprung

```json
{
  "project": "ufer",
  "durationMs": 16000,
  "settings": {
    "style": "cozy",
    "seed": 42,
    "voiceover": true,
    "cues": [
      { "atMs": 0, "kind": "swim" },
      { "atMs": 6800, "kind": "jump" },
      { "atMs": 10500, "kind": "camp" },
      { "atMs": 14500, "kind": "resolve" }
    ],
    "duck": [{ "fromMs": 800, "toMs": 4800, "db": -6 }]
  }
}
```

## Überarbeiten und exportieren

- `inspect` listet Projekte auf. Mit `project` und `part` siehst du die einzelnen Noten einer Spur.
- `edit` ändert Einstellungen. `saveAs` behält das Original. `motif` zählt Tonleiterstufen ab 0, `progression` Akkordstufen ab 1. `levels` sind Änderungen in dB, etwa `{"melody": -4}`. `overrides` ersetzt einzelne Spuren durch Notenlisten. `[]` schaltet eine Spur stumm, `null` stellt die Automatik wieder her.
- Für Schleifen wähle beim Anlegen `ending: "loop"` und lasse `bpm` frei. Das Tempo passt dann zu einer ganzen Zahl von 4/4-Takten.
- `review` erzeugt WAV, Offline-Player und Messwerte. Höre die Musik im Player an und kontrolliere Schnitt und Sprachverständlichkeit.
- `export` schreibt eine neue Fassung unter `soundtracks/exports/`. Öffne `index.html`. `music.wav` ist der fertige Stereomix mit 48 kHz und 16 Bit. `music.mid` enthält die Noten mit angenäherten General-MIDI-Klängen. `score.json` enthält Zeiten in Samples. `stems: true` ergänzt fünf gleich lange WAV-Spuren.

Das bearbeitbare Projekt liegt unter `soundtracks/<projekt>.json`. Eine exportierte `project.json` lässt sich dort unter einem freien Projektnamen wieder aufnehmen.

## Im Devlog-Studio verwenden

Die optionale Python-Brücke startet das [Devlog-Studio](https://github.com/Jochengehtab/FarmingGame/tree/main/tools/devlog-studio) mit dem lokalen Musikrenderer. Sie ändert keine Spielquellen. Für die Bedienoberfläche und den Videoexport gelten die Voraussetzungen des Studios. Führe die Befehle nach `npm run build` aus diesem MCP-Ordner aus und passe den Spielpfad an.

```powershell
$spiel = "C:\Github\FarmingGame"
python tools/farminggame_music.py $spiel --register
python tools/farminggame_music.py $spiel
```

`--register` ist nur für Codex im Spielordner nötig. Es legt dort eine lokale `.codex/config.toml` an. Bei einer bestehenden Datei zeigt es den zu ergänzenden Abschnitt. Öffne das vertrauenswürdige Projekt anschließend in einer neuen Sitzung. Die Pfade in der Konfiguration gelten für diesen Rechner.

Ohne weitere Optionen komponiert das Studio nach den Projekteinstellungen. Mit `--score` verwendest du eine gespeicherte Komposition gleicher Länge für die Vorschau und den Export. Prüfe bei geänderten Schnitten auch die Marken. „Keine Musik“ schaltet beide Varianten aus. Der Sprachmix bleibt beim Studio.

```powershell
python tools/farminggame_music.py $spiel --score soundtracks\ufer.json
python tools/farminggame_music.py $spiel --render "$spiel\tools\devlog-studio\example.json" probe.wav
```

`--render` schreibt die Tonspur in eine neue Datei. Ergänze `--sfx` für [Umgebung und Aktionstöne](EFFEKTE.md), auch bei ausgeschalteter Musik. Für einen isolierten Codex-Test verwende `npm run test:codex -- <neuer-laufname> --music`.
