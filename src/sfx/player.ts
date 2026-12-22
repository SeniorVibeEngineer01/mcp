export type PlayerData = {
  title: string;
  durationMs: number;
  loop: boolean;
  peaks: number[];
  events: { id: string; kind: string; atMs: number; durationMs: number; pan: number; bed: boolean }[];
  peakDbfs: number;
  rmsDbfs: number;
  tracks?: { label: string; file: string }[];
  download: boolean;
  preview?: { png: string; durations: number[]; columns: number; width: number; height: number };
};

const sounds = new Map(
  Object.entries({
    step_grass: "Schritt im Gras",
    step_wood: "Schritt auf Holz",
    step_stone: "Schritt auf Stein",
    step_dirt: "Schritt auf Erde",
    jump: "Sprung",
    land: "Landung",
    splash: "Wasserspritzer",
    swim: "Schwimmen",
    ripple: "Wellenringe",
    chop: "Holzhacken",
    harvest: "Ernte",
    coin: "Münze",
    click: "Klick",
    whoosh: "Luftzug",
    hit: "Treffer",
    magic: "Magie",
    thunder: "Donner",
    rain: "Regen",
    wind: "Wind",
    stream: "Bach",
    fire: "Feuer",
    forest: "Wald",
    birds: "Vogelgesang",
    crickets: "Grillen",
  }),
);

function escape(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function asset(file: string, extension: string) {
  const segments = file.replaceAll("\\", "/").split("/");
  if (
    !file.toLowerCase().endsWith(extension) ||
    file.includes(":") ||
    segments.some((v) => !v || v === "." || v === "..")
  )
    throw Error("Expected a relative " + extension + " file inside the export");
  return segments.map(encodeURIComponent).join("/");
}

const fmt = (n: number) => n.toLocaleString("de-DE", { maximumFractionDigits: 3 });
const js = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");

function marker(e: PlayerData["events"][number]) {
  const pan = Math.round(e.pan * 100);
  const position = pan ? Math.abs(pan) + " % " + (pan < 0 ? "links" : "rechts") : "Mitte";
  const label = sounds.get(e.kind) ?? e.kind.replaceAll("_", " ");
  return `<button data-ms="${Number(e.atMs)}" data-length="${Number(e.durationMs)}" data-bed="${!!e.bed}">
    <span>${fmt(e.atMs / 1000)} s</span><strong>${escape(label)}</strong>
    <small>${escape(e.id)} · ${fmt(e.durationMs / 1000)} s · ${position}</small></button>`;
}

export function player(data: PlayerData): string {
  const { preview, download, events, durationMs } = data;
  const beds = events.filter((e) => e.bed).length,
    effects = events.length - beds;
  const markers = [...events]
    .sort((a, b) => a.atMs - b.atMs)
    .map(marker)
    .join("");
  const tracks = download
    ? data.tracks?.map((t) => `<a href="${asset(t.file, ".wav")}" download>${escape(t.label)}</a>`).join("")
    : "";
  const title = escape(data.title);
  const clip = preview
    ? `<div id="stage"><canvas id="screen" width="${Number(preview.width)}" height="${Number(preview.height)}" aria-label="Pixelanimation"></canvas>
    <img hidden id="sheet" alt="" src="${asset(preview.png, ".png")}"></div>`
    : "";
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Klangstudio</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:#173733;background:#f7f4e8;font:16px/1.45 system-ui,sans-serif}
main{width:min(920px,94%);margin:clamp(20px,5vh,54px) auto;padding:0 10px}
header,.row,.tools,footer{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{font-weight:780;letter-spacing:2px;text-transform:uppercase;font-size:12px}
h1{font-size:clamp(32px,6vw,58px);letter-spacing:-.05em;line-height:1.04;margin:20px 0;overflow-wrap:anywhere}
h2{font-size:17px;margin:20px 0 8px}
section{padding:clamp(14px,3vw,24px);background:#163631;color:#fff4d8;border-radius:16px;--mint:#92dcb9;--gold:#ffbf76}
section,.row,.tools,nav{font-variant-numeric:tabular-nums;font-size:14px}
.row{justify-content:space-between}
#stage{border-radius:8px;overflow:hidden;background:repeating-conic-gradient(#102e29 0 25%,#14342d 0 50%) 0 0/24px 24px;margin-bottom:12px}
#screen{display:block;margin:auto;image-rendering:pixelated;max-width:100%;height:auto}
button,a,select,input{font:inherit;color:inherit;cursor:pointer;accent-color:var(--gold)}
button,a,select{overflow-wrap:anywhere;text-decoration:none;background:#fffdf6;border:1px solid #b5c1a8;padding:8px 11px;border-radius:8px;min-height:38px}
section button,section select{background:#284e44;border-color:#487364}
#play{background:var(--gold);color:#163631;font-weight:700;min-width:76px;border-color:transparent}
#play:hover{background:#ffe5bd}
.tools{gap:6px}
.tools label{display:flex;gap:4px;align-items:center}
.tools label+label{margin-left:10px}
#volume{width:85px}
#scrub{position:relative;margin:10px 0 15px}
#wave{display:block;width:100%;height:100px}
#seek,#played{position:absolute;inset:0;margin:0;height:100%}
#seek{width:100%;opacity:0}
#played{background:#ffe7ab12;border-right:2px solid #fff;pointer-events:none;width:0}
#time{color:var(--mint);font-weight:600}
#frame{min-width:66px;text-align:center}
.key:before,nav button span:before{content:"";display:inline-block;width:8px;height:8px;margin-right:6px;background:var(--gold,#bd621f);border-radius:50%}
.bed:before,nav button[data-bed=true] span:before{background:var(--mint,#238663);border-radius:0}
.line{display:flex;gap:14px;align-items:center;flex-wrap:wrap}
#search{background:#fffdf6;border-radius:8px;padding:7px 10px;max-width:100%;border:1px solid #b5c1a8;accent-color:#173733;cursor:text}
nav{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(224px,100%),1fr));gap:7px;padding:3px;margin:8px -3px}
.row+nav{max-height:300px;overflow:auto}
nav button{text-align:left;line-height:1.4;padding:10px 12px}
nav span{margin-right:9px;white-space:nowrap}
nav small{display:block;font-size:12px;color:#425d52;margin-top:3px}
button:hover,a:hover,nav button[aria-current=true]{background:#ffe0ac;color:#163631}
nav button[data-bed=true][aria-current=true]{background:#d6eddc}
a{background:#e2ead7;font-size:14px;font-weight:650;border-color:transparent}
p{color:#3d5a50;font-size:13px;margin:14px 0}
:focus-visible,#scrub:focus-within{outline:2px solid #d17227;outline-offset:1px}
#error{color:var(--gold);margin-bottom:0}
@media(max-width:520px){
.line,.row{gap:8px}.tools{gap:4px;width:100%;justify-content:space-between}
section button,section select{padding-inline:7px}#frame{min-width:44px}#play{min-width:60px}#wave{height:80px}
}
</style></head>
<body><main>
<header><svg width="35" height="24" viewBox="0 0 35 24" fill="#d8813d" aria-hidden="true"><path d="M0 9h5v6H0zM7 4h5v16H7zM14 0h5v24h-5zM21 6h5v12h-5zM28 9h5v6h-5z"/></svg>Klangstudio · ${download ? "Stereomix" : "Vorschau"}</header>
<h1>${title}</h1>
<section>${clip}
<div class="row"><div class="line"><span class="key">${effects} ${effects === 1 ? "Geräusch" : "Geräusche"}</span><span class="key bed">${beds} ${beds === 1 ? "Umgebung" : "Umgebungen"}</span></div>
<span id="time">0 / ${fmt(durationMs / 1000)} s</span></div>
<div id="scrub"><canvas id="wave" width="1440" height="176" aria-hidden="true"></canvas>
<div id="played"></div><input id="seek" aria-label="Position in Millisekunden" type="range" min="0" max="${Number(durationMs)}" step="1" value="0"></div>
<audio controls preload="metadata" ${data.loop ? "loop" : ""} src="sound.wav"></audio>
<div id="controls" hidden><div class="row"><div class="tools">
<button id="play">Start</button>
${preview ? '<button id="prev" aria-label="Vorheriges Bild">◀</button><span id="frame"></span><button id="next" aria-label="Nächstes Bild">▶</button>' : ""}
<select id="speed" aria-label="Abspielgeschwindigkeit"><option value=".25">0,25×</option><option value=".5">0,5×</option><option selected value="1">1×</option><option value="1.5">1,5×</option></select></div>
<div class="tools"><label><input id="loop" type="checkbox" ${data.loop ? "checked" : ""}>Schleife</label>
<label>Ton<input id="volume" type="range" min="0" max="1" value="1" step=".01" aria-label="Lautstärke"></label></div></div></div>
<p id="error" hidden role="alert"></p></section>
${
  markers
    ? `<h2>Klangmarken</h2>
${events.length > 8 ? '<div class="row"><input type="search" id="search" placeholder="Name oder ID" aria-label="Klangmarken durchsuchen"><span id="matches"></span></div>' : ""}
<nav aria-label="Zum Geräusch springen">${markers}</nav>`
    : ""
}
<h2>Dateien</h2>
<footer><a href="sound.wav" download>WAV</a>${download ? '<a href="project.json" download>Projekt</a><a href="events.json" download>Zeitmarken</a>' : ""}</footer>
${tracks ? `<h2>Einzelspuren</h2><footer>${tracks}</footer>` : ""}
<p>48 kHz · Stereo · Spitze ${fmt(data.peakDbfs)} dBFS · RMS ${fmt(data.rmsDbfs)} dBFS</p></main>
<script>
const el=id=>document.getElementById(id), audio=document.querySelector('audio'), seek=el('seek');
const bins=${js(data.peaks)}, lengthMs=Number(seek.max), wraps=audio.loop;
const wave=el('wave'), graph=wave.getContext('2d'), scale=wave.width/lengthMs;
const cues=Array.from(document.querySelectorAll('button[data-ms]'), b=>({
  b, start:+b.dataset.ms, end:+b.dataset.ms + +b.dataset.length, bed:b.dataset.bed==='true', active:false
}));
function error(text){el('error').hidden=false;el('error').textContent=text}
function jump(ms){audio.currentTime=ms/1000;draw()}
const position=()=>Math.round(audio.currentTime*1e6)/1000;
function stripe(from,to,y){
  graph.fillRect(from*scale,y,Math.max(3,(to-from)*scale),8);
}
graph.fillStyle='#92dcb9';
bins.forEach((v,i)=>{const h=2+v*132;graph.fillRect(i*3,70-h/2,2,h)});
for(const c of cues){
  graph.fillStyle=c.bed?'#92dcb9':'#ffbf76';
  const y=c.bed?168:148;
  stripe(c.start,c.end,y);
  if(wraps&&c.end>lengthMs)stripe(0,c.end-lengthMs,y);
  if(!c.bed)graph.fillRect(c.start*scale,2,2,y);
  c.b.onclick=()=>jump(c.start);
}
const search=el('search');
if(search)search.oninput=()=>{
  const q=search.value.toLowerCase().trim();
  let n=0;
  for(const {b} of cues){b.hidden=!b.textContent.toLowerCase().includes(q);if(!b.hidden)n++}
  el('matches').textContent=n+' von '+cues.length;
};
let showFrame=()=>{};
${
  preview
    ? `{
  const sheet=el('sheet'),screenEl=el('screen'),ctx=screenEl.getContext('2d');
  const w=screenEl.width,h=screenEl.height,cols=${Number(preview.columns)},times=${js(preview.durations)};
  let cycle=0,current=-1;
  const starts=times.map(ms=>{const start=cycle;cycle+=ms;return start});
  // The audio clock drives both playback and manual seeks, including repeated sprite cycles.
  function frameAt(ms){
    const t=Math.min(ms,lengthMs-.001);
    let i=0;
    while(starts[i+1]<=t%cycle)i++;
    return Math.floor(t/cycle)*starts.length+i;
  }
  function resize(){
    const fit=Math.min(el('stage').clientWidth/w,Math.min(innerHeight*.44,360)/h);
    screenEl.style.width=w*(fit>=1?Math.floor(fit):fit)+'px';
  }
  window.addEventListener('resize',resize);resize();
  showFrame=ms=>{
    if(!sheet.naturalWidth)return;
    const i=frameAt(ms)%starts.length;
    if(current===i)return;
    current=i;
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(sheet,i%cols*w,Math.floor(i/cols)*h,w,h,0,0,w,h);
    el('frame').textContent=(i+1)+' / '+starts.length;
  };
  function step(dir){
    audio.pause();
    const count=frameAt(lengthMs)+1;
    const i=(frameAt(position())+dir+count)%count;
    jump(Math.floor(i/starts.length)*cycle+starts[i%starts.length]);
  }
  el('prev').onclick=()=>step(-1);el('next').onclick=()=>step(1);
  sheet.onload=()=>showFrame(position());
  sheet.onerror=()=>error('Die Datei der Pixelanimation fehlt oder konnte nicht geladen werden.');
  if(sheet.complete&&!sheet.naturalWidth)sheet.onerror();
}`
    : ""
}
const format=new Intl.NumberFormat('de-DE',{minimumFractionDigits:3,maximumFractionDigits:3});
const total=format.format(lengthMs/1000);
let raf;
function draw(){
  const t=position();
  seek.value=Math.round(t);
  el('played').style.width=t/lengthMs*100+'%';
  el('time').textContent=format.format(t/1000)+' / '+total+' s';
  showFrame(t);
  for(const c of cues){
    const active=(t>=c.start&&t<c.end)||(wraps&&t<c.end-lengthMs);
    if(active!==c.active){c.b.setAttribute('aria-current',String(active));c.active=active}
  }
  cancelAnimationFrame(raf);
  if(!audio.paused)raf=requestAnimationFrame(draw);
}
function toggle(){
  if(audio.paused)audio.play().catch(e=>{if(e.name!=='AbortError')error('Wiedergabe fehlgeschlagen. Prüfe sound.wav.')});
  else audio.pause();
}
el('play').onclick=toggle;
seek.oninput=()=>jump(+seek.value);
el('speed').onchange=e=>{audio.playbackRate=Number(e.target.value)};
el('loop').onchange=e=>{audio.loop=e.target.checked};
el('volume').oninput=e=>{audio.volume=Number(e.target.value)};
audio.onplay=audio.onpause=()=>{el('play').textContent=audio.paused?'Start':'Pause';draw()};
audio.onloadedmetadata=audio.onseeked=audio.onended=draw;
audio.onerror=()=>error('Die Datei sound.wav fehlt oder konnte nicht geladen werden.');
if(audio.error)audio.onerror();
window.onkeydown=e=>{
  if(e.code==='Space'&&!e.target.matches('button,input,select,a')&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
    e.preventDefault();toggle();
  }
};
draw();audio.controls=false;el('controls').hidden=false;
</script></body></html>`;
}
