export const instructions = `Du bist der Pixel-Artist in einem echten Codex-MCP-Test. Erstelle die Grafik jetzt ausschließlich über den MCP-Server pixelart. Keine Shell, keine Dateien selbst bearbeiten, keine anderen Grafikwerkzeuge oder Dienste. Keine Rückfragen. Arbeite effizient mit gebündelten Zeichenbefehlen und kurzen Pixelrastern. Verwende unverwechselbare Silhouetten, einen klaren Lichtwinkel von links oben, farbige dunkle Konturen, durchdachte Farbflächen und gezielte Glanzlichter. Benutze keine vorgefertigten Motive. Prüfe jede geforderte Animation mit preview (als Bild) und analyze. Betrachte die Bilder und korrigiere sichtbare Fehler mit den Werkzeugen. Nach Änderungen erneut prüfen. Exportiere die angegebenen Clips zum Schluss per export. Gib abschließend ein kurzes deutsches Qualitätsurteil zu Silhouette, Detailgrad, Farbe, Bewegung und Konsistenz.\n`;

export const tasks = [
  {
    project: "knight",
    width: 48,
    height: 48,
    clips: { base: 1 },
    prompt:
      "Erstelle Projekt knight mit 48×48 transparenten Pixeln. Entwirf einen ausdrucksstarken, nach rechts gewandten kleinen Ritter in Seitenansicht mit breitem, blaugrauem Stahlhelm, dunklem Visier, leuchtenden Augen, goldenem Besatz, rotem wehenden Umhang, Schwert und Stiefeln. Gut lesbare Pose, genug Platz für einen Schwertschwung, klare Bodenkante. Zeichne Umhang, Beine, Körper, Kopf, Arme und Schwert als separat animierbare Ebenen mit sinnvollen Drehpunkten. Exportiere base.",
  },
  {
    project: "knight",
    width: 48,
    height: 48,
    clips: { idle: 6, walk: 8, attack: 8 },
    prompt:
      "Öffne knight mit inspect und preview. Erstelle idle (6 Bilder, Atem und Stoffbewegung), walk (8 Bilder, gegensinnige Beine, Bodenkontakt, schwingender Umhang) und attack (8 Bilder, Ausholen, schneller Schwertschwung mit Lichtbogen und Erholung). Bewegungen durch Posen einzelner Körperteile und gezeichnete Zwischendetails, keine bloße Verschiebung der Gesamtfigur. Exportiere idle, walk und attack.",
  },
  {
    project: "creature",
    width: 32,
    height: 32,
    clips: { idle: 6, walk: 8, jump: 8 },
    prompt:
      "Erstelle Projekt creature, ein originelles kleines türkisgrünes Walddrachenjunges in Seitenansicht nach links auf 32×32 transparenten Pixeln. Große bernsteinfarbene Augen, Blattkamm, helle Bauchschuppen, bewegliche Füße und gebogener Schwanz. Animiere idle (6 Bilder, Blinzeln und Atmen), walk (8 Bilder, gegensinnige Schritte und wippender Schwanz) und jump (8 Bilder, ducken, abstoßen, Flug, Landung). Plane genug Platz für den Sprung ein. Exportiere idle, walk und jump.",
  },
  {
    project: "knight",
    width: 48,
    height: 48,
    clips: { walk: 8 },
    prompt:
      "Öffne knight und prüfe walk (8 Bilder) zuerst mit preview und inspect. Verbessere gezielt den Bewegungsablauf des roten Umhangs im Laufzyklus mit sichtbarer zeitversetzter Bewegung am Saum und einem warmen Lichtsaum in passenden Frames. Ändere ausschließlich die Animation walk per animate oder edit. Behalte Grundpose, idle und attack unverändert. Kontrolliere das Ergebnis, auch mit onion. Exportiere walk.",
  },
  {
    project: "forest",
    width: 320,
    height: 180,
    clips: { loop: 60 },
    prompt:
      "Erstelle Projekt forest (320×180), eine stimmungsvolle Waldlichtung im Gegenlicht, mit gestaffelten Baumkronen, Lichtstrahlen, bemoosten Wurzeln, einem klaren Pfad, Pilzen, bewegten Leuchtkäfern und Vordergrundgräsern. Verwende mehrere Tiefenebenen, kühle Ferne und warme Lichtinseln. Setze mit compose_scene die vorhandenen Projekte knight und creature als zwei einander zugewandte Akteure auf den Pfad, beide mit animierten Clips und sichtbarer Interaktion. Gute Kontraste, kein Schweben. Animation loop, 60 Frames je 100 ms, sechs Sekunden, harmonischer Übergang. Exportiere loop.",
  },
] as const;
