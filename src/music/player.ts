import { parts, type Score } from "./project.js";
import type { render } from "./audio.js";

function escape(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
const tracks = {
  melody: "Melodie",
  harmony: "Begleitung",
  bass: "Bass",
  drums: "Rhythmus",
  accents: "Akzente",
};
const names = {
  camp: "Lager",
  swim: "Schwimmen",
  jump: "Sprung",
  terrain: "Gelände",
  world: "Weltkarte",
  title: "Titel",
  hit: "Akzent",
  cut: "Schnitt",
  lift: "Aufstieg",
  resolve: "Schluss",
};
const styles = { cozy: "Pixel-Folk", adventure: "Abenteuer", chip: "Chiptune" };
const fmt = (n: number) => n.toLocaleString("de-DE", { maximumFractionDigits: 3 });

export function player(
  p: Score,
  peaks: number[],
  stats: ReturnType<typeof render>["stats"],
  download: boolean,
  stems: boolean,
) {
  const markers = p.cues
    .map(
      (c) =>
        `<button data-ms="${c.atMs}"><b>${fmt(c.atMs / 1000)} s</b> ${escape(c.label || names[c.kind])}</button>`,
    )
    .join("");
  const files = stems ? parts.map((v) => `<a href="${v}.wav" download>${tracks[v]}</a>`).join("") : "";
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(p.title)} · ${styles[p.style]}</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#173733;background:#f7f4e8;font:16px/1.5 system-ui,sans-serif}
main{width:min(920px,94%);margin:clamp(20px,7vh,80px) auto;padding:0 10px}
header{display:flex;align-items:center;gap:12px;font-size:12px;letter-spacing:2px;font-weight:800;text-transform:uppercase}
i{width:24px;height:7px;background:#d8813d;box-shadow:8px -7px #d8813d,16px -14px #d8813d;margin-right:20px}
h1{font-size:clamp(36px,6vw,65px);letter-spacing:-.05em;line-height:1.04;margin:28px 0 12px;overflow-wrap:anywhere}
h2{font-size:17px;margin:22px 0 8px}p{margin:0 0 18px}
section{padding:clamp(14px,3vw,26px);background:#163631;color:#fff4d8;border-radius:16px}
aside,nav,footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
aside{justify-content:space-between;font-size:14px;font-variant-numeric:tabular-nums}
canvas{display:block;width:100%;height:130px;cursor:pointer;margin:8px 0}
audio{width:100%;display:block}
nav{align-items:stretch}button,a{color:inherit;overflow-wrap:anywhere;border-radius:8px;padding:8px 12px;font:inherit;font-size:14px;text-decoration:none}
button{border:1px solid #b5c1a8;background:#fffcf3;text-align:left;cursor:pointer}button b{display:block;font-size:12px}
a{background:#e2ead7;font-weight:650}button:hover,a:hover,button[aria-current=true]{background:#fbd696}
small{display:block;margin:20px 0;color:#3d5a50} :focus-visible{outline:3px solid #ea8e34}
</style></head>
<body><main><header><i></i> Musikstudio · ${styles[p.style]}</header>
<h1>${escape(p.title)}</h1>
<p>${p.key} · ${fmt(p.bpm)} BPM · ${p.ending === "loop" ? "Schleife" : "Mit Schlussakkord"}${p.voiceover ? " · Für Sprachaufnahme" : ""}</p>
<section><aside><span>${download ? "Stereomix" : "Vorschau"} · 48 kHz</span><span id="time">0 / ${fmt(p.durationMs / 1000)} s</span></aside>
<canvas aria-hidden="true" width="1440" height="200"></canvas>
<audio controls ${p.ending === "loop" ? "loop" : ""} preload="metadata" src="music.wav"></audio></section>
${markers ? `<h2>Schnittmarken</h2><nav>${markers}</nav>` : ""}
<h2>Dateien</h2>
<footer><a href="music.wav" download>WAV</a>${download ? '<a href="music.mid" download>MIDI</a><a href="project.json" download>Projekt</a><a href="score.json" download>Noten und Zeiten</a>' : ""}</footer>
${files ? `<h2>Einzelspuren</h2><footer>${files}</footer>` : ""}
<small>Spitze ${fmt(stats.peakDbfs)} dBFS · RMS ${fmt(stats.rmsDbfs)} dBFS · Seed ${p.seed} · Aufnahmen von Versilian Studios und Mitwirkenden (VCSL, CC0)</small></main>
<script>
const a=document.querySelector("audio"),w=document.querySelector("canvas"),ctx=w.getContext("2d");
const bins=${JSON.stringify(peaks)},lengthMs=${p.durationMs},marks=[...document.querySelectorAll("button[data-ms]")];
function draw(){
 const t=a.currentTime*1000,pos=t/lengthMs*w.width;
 ctx.clearRect(0,0,w.width,w.height);
 bins.forEach((v,i)=>{const h=2+v*220;ctx.fillStyle=i*3<pos?"#ffbd72":"#91d5b6";ctx.fillRect(3*i,100-h/2,2,h)});
 marks.forEach((m,i)=>{
   const at=Number(m.dataset.ms),end=i===marks.length-1?lengthMs:Number(marks[i+1].dataset.ms);
   m.setAttribute("aria-current",String(t>=at&&t<end));ctx.fillStyle="#f2dfa4";ctx.fillRect(at/lengthMs*w.width,4,2,192);
 });
 ctx.fillStyle="#fff";ctx.fillRect(pos,0,3,w.height);
 document.querySelector("#time").textContent=a.currentTime.toLocaleString("de-DE",{minimumFractionDigits:1,maximumFractionDigits:1})+" / ${fmt(p.durationMs / 1000)} s";
}
function jump(ms){a.currentTime=ms/1000;draw()}
marks.forEach(m=>m.onclick=()=>jump(Number(m.dataset.ms)));
w.onclick=e=>jump(e.offsetX/w.clientWidth*lengthMs);
a.ontimeupdate=draw;draw();
</script></body></html>`;
}
