"""Run FarmingGame Devlog Studio with the local music engine, or register its MCP."""
import argparse
import json
from pathlib import Path
import runpy
import shutil
import sys
import tempfile
import threading

ENGINE = Path(__file__).resolve().parents[1] / "dist" / "src" / "music"


def register(game, sfx=False):
    """Create a project-scoped configuration, keeping existing Codex settings intact."""
    folder = game / ".codex"
    folder.mkdir(exist_ok=True)
    target = folder / "config.toml"
    args = [str(ENGINE / "server.js"), str(game / "soundtracks")]
    music = ('[mcp_servers.music]\ncommand = "node"\nargs = ' +
             json.dumps(args, ensure_ascii=False) + '\ntool_timeout_sec = 120\n')
    blocks = [music]
    if sfx:
        args = [str(ENGINE.parent / "sfx" / "server.js"), str(game / "sounds"), str(game / "art" / "pixelart")]
        blocks.append('[mcp_servers.sfx]\ncommand = "node"\nargs = ' +
                      json.dumps(args, ensure_ascii=False) + '\ntool_timeout_sec = 120\n')
    if target.exists():
        previous = target.read_text(encoding="utf-8")
        if sfx and previous == music:
            with target.open("a", encoding="utf-8") as file:
                file.write("\n" + blocks[1])
            print(target)
            return
        missing = "\n".join(b for b in blocks if b not in previous)
        if missing:
            raise SystemExit(f"Bestehende Datei bleibt erhalten. Abschnitte in {target} prüfen.\n{missing}")
        print(target)
        return
    with target.open("x", encoding="utf-8") as file:
        file.write("\n".join(blocks))
    print(target)


def connect(studio, node, score, sfx=False):
    def render_music(project, output, cancel):
        if project.get("music_style", "off") == "off" and not sfx:
            return False
        output = Path(output).resolve()
        with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
            source = Path(tmp) / "devlog.json"
            track = Path(tmp) / "music.wav"
            source.write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")
            args = [node, ENGINE / "studio.js", source, track]
            if score:
                args.append(score)
            if sfx:
                args.append("--sfx")
            studio.run_process(args, tmp, cancel)
            if cancel.is_set():
                raise studio.Cancelled()
            track.replace(output)
        return True

    # Both the preview and the final narration/sidechain mix call this hook.
    studio.render_music = render_music


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("game", type=Path, help="FarmingGame checkout")
    parser.add_argument("--score", type=Path, help="Use an exported music project.json of the same duration")
    parser.add_argument("--sfx", action="store_true", help="Add synchronized sound effects, also with music off")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--register", action="store_true", help="Register music in the game's .codex folder")
    mode.add_argument("--render", nargs=2, metavar=("DEVLOG_JSON", "NEW_WAV"), type=Path)
    args = parser.parse_args()
    editor = args.game.resolve() / "tools" / "devlog-studio"
    if not (editor / "studio.py").is_file() or not (editor / "app.py").is_file():
        parser.error("FarmingGame Devlog Studio fehlt in diesem Ordner.")
    node = shutil.which("node")
    if not node or not (ENGINE / "studio.js").is_file():
        parser.error("Node.js installieren und im MCP-Projekt npm run build ausführen.")
    if args.register:
        register(args.game.resolve(), args.sfx)
        return
    sys.path.insert(0, str(editor))
    import studio

    connect(studio, node, args.score.resolve() if args.score else None, args.sfx)
    if args.render:
        source, track = args.render
        project = json.loads(source.read_text(encoding="utf-8-sig"))
        studio.validate(project)
        if track.exists():
            parser.error("Eine neue WAV-Datei angeben.")
        if not studio.render_music(project, track, threading.Event()):
            parser.error("Im Devlog ist die Musik ausgeschaltet.")
        print(track.resolve())
    else:
        runpy.run_path(str(editor / "app.py"), run_name="__main__")


if __name__ == "__main__":
    main()
