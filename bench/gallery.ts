import { strict as check } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { png } from "../src/export.js";
import { clip, projectSchema, type Project } from "../src/model.js";
import { motion, skeleton } from "../src/motion.js";
import { Renderer } from "../src/render.js";
import { limbTasks, verifyMotion } from "./limbs.js";

const uri = (data: Buffer) => "data:image/png;base64," + data.toString("base64");

function take(p: Project, key: string) {
  const r = new Renderer(() => p);
  const a = clip(p, key);
  check.ok(!a.actors?.length, "Select a sprite for motion review");
  const frames = r.all(p, key);
  const stats = motion(r, p, key);
  const clean = frames.map((f) => uri(png(f)));
  const bones = stats ? frames.map((f, i) => uri(png(skeleton(f, p, key, i)))) : undefined;
  const contacts = Object.entries(stats?.limbs ?? {})
    .filter(([k]) => p.rig![k].kind === "leg")
    .map(([name, limb]) => ({ name, frames: limb.contacts as number[] }));
  const hiddenTips = a.durations.map((_, i) =>
    Object.entries(stats?.limbs ?? {})
      .filter(([, v]) => v.occluded.includes(i))
      .map(([k]) => k),
  );
  return {
    clean,
    bones,
    contacts,
    hiddenTips,
    ground: a.ground,
    times: a.durations,
    w: p.width,
    h: p.height,
  };
}

export function study(
  group: string,
  title: string,
  note: string,
  p: Project,
  key: string,
  original?: [Project, string],
) {
  const after = take(p, key),
    before = original && take(...original);
  if (before) {
    check.deepEqual(before.times, after.times);
    check.equal(before.w, after.w);
    check.equal(before.h, after.h);
  }
  return { group, title, note, before, after };
}

const labels: Record<string, [string, string]> = {
  idle: ["Ruhe", "Beide Sohlen bleiben beim Atmen auf dem Boden."],
  walk: ["Gehen", "Während der Standphase wandert der Schuh pro Bild zwei Pixel nach links."],
  sprint: ["Sprint", "Jeder Fuß stützt vier Bilder. Dazwischen liegt jeweils eine kurze Flugphase."],
  jump: ["Sprung", "Achte auf den Armschwung beim Absprung und auf das Abfedern bei der Landung."],
  signal: ["Laternensignal", "Der Griff folgt dem Handgelenk. Die Füße bleiben stehen."],
  trot: ["Trab", "Ein Vorderlauf und der gegenüberliegende Hinterlauf setzen gleichzeitig auf."],
  leap: ["Satz", "Vergleiche das Abdrücken der Hinterbeine mit dem Auffangen der Landung."],
};

export function writeGallery(dir: string, extras: ReturnType<typeof study>[] = []) {
  const clips = limbTasks.flatMap((task, i) => {
    const source = join(dir, String(i + 1));
    const p = projectSchema.parse(JSON.parse(readFileSync(join(source, "project.json"), "utf8")));
    const verified = JSON.parse(readFileSync(join(source, "verified.json"), "utf8"));
    return Object.keys(task.clips).map((k) => {
      check.ok(verified[k]);
      verifyMotion(new Renderer(() => p), p, k);
      return study(task.project === "runner" ? "Botin" : "Luchs", ...labels[k], p, k);
    });
  });
  const file = join(dir, "bewegung.html");
  writeFileSync(file, gallery([...clips, ...extras]));
  return file;
}

type Take = ReturnType<typeof take>;
type Study = ReturnType<typeof study>;

// This function is embedded in the offline HTML. It must not depend on other modules.
function viewer(studies: Study[]) {
  const el = (id: string) => document.getElementById(id)!;
  const nav = el("clips"),
    strip = el("strip"),
    stage = el("stage"),
    bones = el("bones"),
    play = el("play");
  let scene: Study,
    i = 0,
    playing = true,
    skeleton = false,
    time = 0,
    last = 0;
  let views: { frame: HTMLImageElement; view: Take }[] = [];
  function button(label: string, picture: string, action: () => void) {
    const b = document.createElement("button"),
      img = new Image();
    img.src = picture;
    img.alt = "";
    b.append(img, label);
    b.onclick = action;
    return b;
  }
  function show(j: number) {
    const a = scene.after;
    i = (j + a.times.length) % a.times.length;
    for (const { frame, view } of views) {
      frame.src = ((skeleton && view.bones) || view.clean)[i];
      frame.parentElement!.style.setProperty("--shift", String(-i * (a.ground?.advanceX ?? 0)));
    }
    const n = a.contacts.filter((c) => c.frames.includes(i)).length;
    el("overlap").textContent =
      skeleton && a.hiddenTips[i].length ? "Größtenteils verdeckt · " + a.hiddenTips[i].join(", ") : "";
    el("support").textContent = n === 0 ? "Flugphase" : n + " × Bodenkontakt";
    el("counter").textContent = "Bild " + i + " / " + (a.times.length - 1) + "  ·  " + a.times[i] + " ms";
    [...strip.children].forEach((b, k) => b.setAttribute("aria-current", String(k === i)));
  }
  function run(on: boolean) {
    playing = on;
    play.textContent = on ? "Pause" : "Start";
    time = 0;
  }
  function jump(j: number) {
    run(false);
    show(j);
  }
  function resize() {
    const a = scene.after;
    for (const { frame } of views) {
      const size = frame.parentElement!;
      const z = Math.max(1, Math.floor(Math.min(size.clientWidth / a.w, (size.clientHeight - 24) / a.h)));
      size.style.setProperty("--z", z + "px");
      size.style.setProperty("--floor", ((a.ground?.y ?? a.h - 1) + 1 - a.h / 2) * z + "px");
      frame.width = a.w * z;
      frame.height = a.h * z;
    }
  }
  function choose(idx: number) {
    scene = studies[idx];
    const a = scene.after;
    if (location.hash !== "#" + (idx + 1)) location.replace("#" + (idx + 1));
    nav.querySelectorAll("button").forEach((b, k) => b.setAttribute("aria-current", String(k === idx)));
    el("title").textContent = scene.title;
    el("note").textContent = scene.note;
    el("compare").hidden = !scene.before;
    el("meta").textContent =
      a.w +
      " × " +
      a.h +
      " px   ·   " +
      a.times.length +
      " Bilder   ·   " +
      a.times.reduce((s, t) => s + t, 0) +
      " ms";
    stage.replaceChildren();
    strip.replaceChildren();
    views = [];
    function panel(view: Take, label: string) {
      const box = document.createElement("section"),
        tag = document.createElement("small"),
        frame = new Image();
      frame.alt = scene.title + " " + label;
      tag.textContent = label;
      box.append(tag, frame);
      stage.append(box);
      views.push({ frame, view });
    }
    if (scene.before) panel(scene.before, "Vorher");
    panel(a, scene.before ? "Nachher" : scene.group);
    a.clean.forEach((source, j) => {
      const b = button(String(j).padStart(2, "0"), source, () => jump(j));
      const bars = document.createElement("span");
      for (const c of a.contacts) {
        const mark = document.createElement("i");
        if (c.frames.includes(j)) mark.className = "on";
        bars.append(mark);
      }
      b.title =
        "Bild " +
        j +
        " · " +
        (a.contacts
          .filter((c) => c.frames.includes(j))
          .map((c) => c.name)
          .join(", ") || "Flugphase");
      b.append(bars);
      strip.append(b);
    });
    resize();
    time = 0;
    show(0);
  }
  studies.forEach((s, j) => {
    if (!j || s.group !== studies[j - 1].group) {
      const h = document.createElement("h3");
      h.textContent = s.group;
      nav.append(h);
    }
    nav.append(button(s.title, s.after.clean[0], () => choose(j)));
  });
  bones.onclick = () => {
    skeleton = !skeleton;
    bones.setAttribute("aria-pressed", String(skeleton));
    el("legend").hidden = !skeleton;
    show(i);
  };
  play.onclick = () => run(!playing);
  el("next").onclick = () => jump(i + 1);
  el("prev").onclick = () => jump(i - 1);
  function tick(now: number) {
    if (playing) {
      time += Math.min(now - last, 250) * Number((el("speed") as HTMLSelectElement).value);
      while (time >= scene.after.times[i]) {
        time -= scene.after.times[i];
        show(i + 1);
      }
    }
    last = now;
    requestAnimationFrame(tick);
  }
  onkeydown = (e) => {
    if ((e.target as Element).matches("select") || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === "Space") {
      e.preventDefault();
      run(!playing);
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      jump(i + (e.key === "ArrowLeft" ? -1 : 1));
    }
  };
  onresize = resize;
  const start = Number(location.hash.slice(1)) - 1;
  choose(studies[start] ? start : Math.min(1, studies.length - 1));
  last = performance.now();
  requestAnimationFrame(tick);
}

export function gallery(studies: Study[]) {
  check.ok(studies.length);
  return `<!doctype html>
<html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bewegungsstudie · Pixelart</title>
<style>
*{box-sizing:border-box}
:root{color-scheme:dark;--text:#f4f4f8;--soft:#aab8cf;--line:#35405b;--green:#75f2c6;--surface:#191f31}
body{margin:0;color:var(--text);background:#101421;font:15px/1.5 system-ui,sans-serif}
main{width:min(1150px,94%);margin:clamp(16px,3vh,44px) auto}
header,footer,.row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header{margin-bottom:20px} header svg{width:33px;fill:var(--green)}
h1,h2{margin:0;font-size:clamp(21px,3vw,26px);font-weight:650;letter-spacing:-.03em}
h2{font-size:21px}
h3,small,code,output,footer,aside{color:var(--soft);font:13px/1.45 ui-monospace,Consolas,monospace}
h3,small{font-size:11px;text-transform:uppercase;letter-spacing:.13em;font-weight:650}
h3{margin:18px 0 7px 10px}h3:first-child{margin-top:0}
main>div{display:grid;grid-template-columns:196px minmax(0,1fr);gap:24px}
article{min-width:0}img{image-rendering:pixelated;display:block}
nav button{display:flex;align-items:center;width:100%;text-align:left;background:none;border-color:transparent;margin-top:3px;padding:3px;gap:4px}
nav button img{width:44px}
button,select{cursor:pointer;background:#232c42;color:var(--text);border:1px solid var(--line);border-radius:8px;font:inherit;min-height:38px;padding:6px 12px}
button:hover,select:hover{border-color:var(--green)}
button[aria-current=true],button[aria-pressed=true]{color:var(--green);background:#193938;border-color:#50c9ad}
.panel{border:1px solid var(--line);background:var(--surface);border-radius:14px;overflow:hidden}
.row{padding:14px 18px;gap:9px}
.spacer{flex:1}
#stage{display:flex;gap:1px;background:var(--line)}
section{flex:1;min-width:0;position:relative;display:grid;place-items:center;isolation:isolate;height:clamp(286px,42vh,490px);background-color:#2b344d;
background-image:linear-gradient(#99a8cf0d 1px, transparent 1px),linear-gradient(90deg,#99a8cf0d 1px,transparent 1px);background-position:center;background-size:28px 28px}
section:after{content:"";position:absolute;inset:calc(50% + var(--floor)) 0 0;background-color:#202a40;
background-image:linear-gradient(90deg,#7288a2 2px,transparent 2px);background-position:calc(50% + var(--shift)*var(--z)) 0;
background-repeat:repeat-x;background-size:calc(4 * var(--z)) 5px;border-top:1px solid #7990ad;z-index:-1}
section small{position:absolute;left:14px;top:10px;color:#d2dcee}
#play{background:var(--green);color:#082925;min-width:88px;font-weight:680}
#support{color:var(--green)}#meta,output{white-space:pre}
#strip{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:5px;margin:12px 0}
#strip button{display:flex;flex-direction:column;align-items:center;font:12px ui-monospace,monospace;padding:6px 2px;gap:5px;min-width:0}
#strip img{width:min(62px,100%)}#strip span{display:flex;gap:3px;width:89%}
i{border-radius:1px;flex:1;height:4px;background:#434e64}i.on{background:var(--green)}
p{line-height:1.55;margin:10px 0;color:#e3e7f2}
footer{font-size:12px;gap:6px}footer b{color:var(--green)}#overlap{color:#ffcb86;overflow-wrap:anywhere}#legend{width:100%}
@media(max-width:850px){main>div{grid-template-columns:minmax(0,1fr);gap:12px}
nav{display:flex;gap:5px;overflow:auto}nav button{width:auto;flex:none;padding-right:10px}h3{display:none}
.row{padding:10px}header{margin-bottom:9px}aside{display:none}code,output{font-size:12px}}
@media(max-width:540px){#strip{gap:3px;grid-template-columns:repeat(6,1fr);grid-auto-flow:row}#strip img{max-width:44px}
#meta{order:6;width:100%}#counter{order:6}#support{margin-left:auto}section{height:248px}#stage:has(section+section) section{height:215px}}
</style>
<main><header><svg aria-hidden="true" viewBox="0 0 10 10"><path d="M1 0h6v1h1v5H7v1H4v3H1zm3 2v3h2V2Z" fill-rule="evenodd"/></svg>
<h1>Bewegungsstudie</h1><div class="spacer"></div><aside>Leertaste für Start und Pause　 ·　 ← → Einzelbild</aside></header>
<div><nav id="clips" aria-label="Animationen"></nav><article>
<div class="panel"><div class="row"><h2 id="title"></h2><code id="meta"></code><div class="spacer"></div>
<button id="bones" aria-pressed="false">Gelenke</button></div>
<div id="stage"></div>
<div class="row"><button id="prev" aria-label="Zurück">◀</button><button id="play">Pause</button><button id="next" aria-label="Weiter">▶</button>
<select aria-label="Tempo" id="speed"><option value=".25">0,25×</option><option value=".5">0,5×</option><option selected value="1">1×</option></select>
<div class="spacer"></div><code id="support"></code><output id="counter"></output></div></div>
<div id="strip" aria-label="Einzelbilder und Bodenkontakte"></div>
<p id="note"></p>
<footer><span><b>Grün</b> markiert die Standphase je Bein. <span id="compare">Im Vergleich gelten die Angaben für die rechte Figur.</span></span>
<span id="legend" hidden><strong style="color:#b69aff">Knochen</strong> · <strong style="color:#ffba49">Arme</strong> · <strong style="color:#69cbff">Beine</strong> · <strong style="color:#ff73d8">Ellenbogen und Knie</strong> · <b>Hände und Füße</b> · <strong style="color:#ffff46">Fixierte Füße</strong></span><span id="overlap"></span></footer>
</article></div></main>
<script>(${viewer.toString()})(${JSON.stringify(studies).replaceAll("<", "\\u003c")});</script></html>`;
}
