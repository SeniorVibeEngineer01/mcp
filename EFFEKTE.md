# Bild und Ton für Pixel-Art

Nach dem [Schnellstart](README.md) stehen `pixelart` und `sfx` in Codex bereit. Die 24 Geräusche entstehen lokal durch Synthese. Das Ergebnis klingt wie stilisiertes Spielaudio.

> Animiere einen Fisch, der nach zwei Sekunden ins Wasser zurückfällt. Setze mit pixelart.effects Regen, Spritzwasser und Ringe auf die Wasseroberfläche. Verknüpfe sfx mit der Szene, lass den Regen leiser spielen und prüfe Bild und Ton. Liefere den Offline-Player und getrennte WAV-Spuren.

## Effekte zeichnen

Für einen vorhandenen Clip `see` mit 50 Bildern bei 10 Bildern pro Sekunde beginnt der Spritzer in diesem Aufruf von `pixelart.effects` bei 2,00 Sekunden.

```json
{
  "project": "wald",
  "animation": "see",
  "effects": [
    { "id": "regen", "kind": "rain", "plane": "middle", "wind": -4 },
    { "id": "wasser", "kind": "splash", "at": [36, 24], "start": 20, "end": 25 },
    { "id": "ringe", "kind": "ripple", "at": [36, 24], "start": 21, "end": 32 }
  ]
}
```

| Art | Effekte | Automatischer Ton |
|---|---|---|
| Wetter | `rain`, `snow`, `leaves`, `fog` | Regen oder Wind |
| Licht und Feuer | `fireflies`, `fire`, `smoke`, `sparks` | Grillen und Feuer. Rauch und Funken bleiben stumm. |
| Kurze Bewegungen | `splash`, `ripple`, `dust`, `impact`, `magic` | Spritzer, Wellen, Landung, Treffer oder Magie |

- `start` und `end` zählen ab null, beide Bilder gehören zum Effekt. Ohne Zeitangaben läuft er über den gesamten Clip. `cycles` legt die Wiederholungen fest.
- `at` gibt die Position in Pixeln an. Bei Bindung an `actor`, `bone` oder `limb` wird daraus ein Versatz. Mit `actor: 0`, `limb: "arm"` und `joint: "end"` folgt der Effekt der Hand der ersten Figur, wenn ihr Arm so heißt.
- `plane` legt den Effekt hinter die Ebenen (`back`), zwischen Hintergrund und Figuren (`middle`) oder vor die Figuren (`front`). Einzelbildzeichnungen bleiben darüber. `colors` enthält bis zu acht Palettenzeichen von dunkel nach hell. `count`, `radius`, `wind` und `seed` steuern die Partikel.
- Pro Clip sind 24 Effekte möglich. Dieselbe `id` ersetzt die vollständige Definition. `remove: ["regen"]` löscht nur den Regen, `replace: true` ersetzt die gesamte Liste. Prüfe danach mit `pixelart.review` auch die betroffenen Szenen.

## Szene vertonen

Mit [`pixelart.action`](ACTION.md) setzt du beispielsweise `"cue": "hit"` für einen Schlag. Bei aktivierter Effektsynchronisation vertont `sfx` das erste gezeigte Bild der Kontaktphase. Ein gleichzeitiger Treffer aus dem Bildeffekt derselben Figur wird nur einmal ausgelöst.

Mit `sfx.compose` erhält die Szene ein eigenes Tonprojekt. Die Verbindung bleibt beim Bearbeiten bestehen.

```json
{
  "project": "see-ton",
  "clip": { "project": "wald", "animation": "see", "surface": "grass" },
  "ambienceDb": -5,
  "events": [{ "id": "absprung", "kind": "jump", "frame": 12, "gainDb": -4 }]
}
```

Der Server liest beim Rendern die aktuellen Bildzeiten, Effektfenster und Fußkontakte. Schritte erfordern aktive Beine im Rig und eine bekannte Bodenhöhe. Ein ruhender Fuß löst keine weiteren Schritte aus. `surface` kennt `grass`, `wood`, `stone`, `dirt` und `off`. `clip.effects: false` schaltet die automatische Effektvertonung aus. Für von Hand gezeichnete Ereignisse setzt du `frame` oder `atMs` selbst.

1. `sfx.inspect` zeigt ohne Parameter alle Klänge und Projekte. Mit `project` erhältst du die Ereignisse samt IDs.
2. `sfx.edit` ändert `ambienceDb` und `actionsDb` für ganze Gruppen. `cueDb` ersetzt die Pegelkorrekturen einzelner IDs und erhält die Synchronisation. `mute` setzt die Liste stummer IDs, `duck` senkt den Pegel während Sprachpassagen. `saveAs` bewahrt die erste Fassung.
3. `sfx.review` erzeugt Hörprobe, Pegelmessung und `index.html` mit synchroner Wiedergabe. Prüfe nach Änderungen an der Grafik auch den Ton erneut.
4. `sfx.export` schreibt den Offline-Player, `sound.wav` in 48 kHz Stereo, `project.json` und `events.json` mit Samplepositionen nach `sounds/exports/`. `stems: true` trennt Umgebung und Aktionen. `individual: true` liefert bis zu 64 einzelne WAVs ohne räumliche Platzierung oder Mixpegel. Kopiere für die Wiedergabe den ganzen Exportordner.

Für einzelne Geräusche genügt bei `sfx.compose` etwa `{"project":"holz","kind":"step_wood","variants":6}`. Wähle bis zu zwölf Varianten oder baue mit `durationMs` und `events` eine eigene Tonspur. Ein Projekt umfasst 20 ms bis 180 Sekunden und höchstens 512 Ereignisse.

## FarmingGame

`sfx.compose` versteht `preset: "farminggame"` für das 14-Sekunden-Beispiel und `devlog` für ein eigenes Studio-Projekt als JSON-Objekt. Mit der [Studio-Brücke](MUSIC.md) erhältst du passende Geräusche bei Vorschau und Export, auch bei ausgeschalteter Musik.

```powershell
$spiel = "C:\Github\FarmingGame"
python tools/farminggame_music.py $spiel --sfx
```

Optional registriert `--sfx --register` beide Tonserver im Spielordner. Die Brücke ergänzt eine unveränderte, von ihr angelegte Musikkonfiguration. Bei eigenen Einstellungen zeigt sie die fehlenden Abschnitte an.

## Eigenständigkeit prüfen

`npm run test:codex -- <neuer-laufname> --effects` lässt Sol die Technik selbst wählen. `--effects-auto` verlangt beim gleichen Motiv die automatischen Effekte für Bild und Ton. Beide Tests verwenden frische Projektspeicher und verbrauchen Modellkontingent. Die bisherigen Ergebnisse stehen im [Testbericht](TESTBERICHT.md).
