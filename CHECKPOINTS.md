# Fertige Animationen schützen und wiederherstellen

## Schutz pro Clip

`export` schützt die ausgewählten, geprüften Clips nach erfolgreichem Export. Der Schutz bleibt nach einem Neustart bestehen. Frühere Exporte aus älteren Serverversionen kannst du nach `review` mit `protection` und `action: "lock"` nachträglich schützen.

| Ziel | Werkzeug und Eingabe |
|---|---|
| Geschützte Clips und Speicherstände sehen | `protection {"project":"runner","action":"status"}` |
| Geprüften Clip ohne Export schützen | `protection {"project":"runner","action":"lock","animations":["walk"]}` |
| Gezielte Überarbeitung beginnen | `protection {"project":"runner","action":"unlock","animations":["walk"]}` |
| Geprüften Entwurf exportieren | `export {"project":"runner","animations":["jump"],"protect":false}` |

Jede Änderung über den Server prüft betroffene geschützte Clips vor dem Speichern. Das gilt auch beim Bearbeiten eines Sprites in einer geschützten Szene, bei verknüpften Zeichnungen, `undo` und Wiederherstellungen. Geprüft werden Bildgröße, alle Bildzeiten, gerenderte Pixel, Skelettansicht und die Anzahl abgeschnittener Pixel. Bei identischem Ergebnis bleiben andere Bearbeitungen möglich.

`unlock` sichert den aktuellen Stand. Überarbeite anschließend den freigegebenen Clip, prüfe ihn mit `review` und exportiere ihn erneut. `protect: false` und der ungeprüfte Entwurfsmodus `requireReview: false` lassen vorhandene Sperren bestehen. Ein neuer Serverprozess braucht vor einem regulären Export wieder eine aktuelle Prüfung.

## Speicherstände für ganze Projekte

1. Sichere vor einer größeren Änderung das Projekt samt aller referenzierten Figuren, Zeichnungen und Ansichten mit `checkpoint {"project":"hafen","action":"save","label":"Vor der Kamerafahrt"}`. Der Aufruf liefert die ID in `checkpoint`.
2. Liste die IDs mit `checkpoint {"project":"hafen","action":"list"}` auf. Sie bleiben über Neustarts und die letzten 20 `undo`-Stände hinaus verfügbar.
3. Vergleiche mit `compare {"project":"hafen","animation":"fahrt","checkpoint":"start"}` alle Bildpixel und Zeiten. `start` bezeichnet den Stand vor der ersten gespeicherten Änderung **dieses Projekts** im aktuellen Serverprozess. Wenn du zuerst eine verknüpfte Figur bearbeitest, sichere die Szene vorher manuell und nutze die zurückgegebene ID.
4. Prüfe mit `checkpoint {"project":"hafen","action":"preview","checkpoint":"start"}` die geänderten Projekte (`difference`), betroffenen Verknüpfungen (`linked`) und fehlenden Dateien (`missing`). Für einen dauerhaften Stand ersetze `start` durch seine ID.
5. Mit `checkpoint {"project":"hafen","action":"restore","checkpoint":"start","includeLinked":true}` stellst du auch geänderte oder fehlende Quellen wieder her. Das kann andere Szenen mit denselben Quellen betreffen. `includeLinked: false` behält die aktuellen Quellen. Bei geänderten Verknüpfungen ist die Wahl ausdrücklich erforderlich.

Der Server prüft die gespeicherten Inhalte und den Schutz vor dem Schreiben. Beim Überschreiben legt er eine Sicherheitskopie unter `backup` an. Sperren bleiben bestehen. Die Speicherung umfasst die Projektdaten. Exportdateien, Protokolle und den bisherigen Undo-Verlauf kopiert ein Speicherstand nicht.

Die Daten liegen lokal im Projektverzeichnis unter `.checkpoints/` und `.protected/`. Gleiche Quellstände teilen sich eine Datei. Für ein externes Backup sichere das ganze Verzeichnis einschließlich der versteckten Ordner. Direkte Dateiänderungen außerhalb des MCP und konkurrierende Schreibprozesse sind durch diese Prüfung nicht abgesichert.
