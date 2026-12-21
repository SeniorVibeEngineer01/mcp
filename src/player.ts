// Self-contained viewer. Only validated IDs, numeric metadata and base64 PNG enter this template.
export function player(
  id: string,
  animation: string,
  w: number,
  h: number,
  durations: number[],
  columns: number,
  sheet: Buffer,
  overlay?: Buffer,
) {
  return `<!doctype html>
<html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${id} · ${animation} | Pixelart</title>
<style>
*{box-sizing:border-box}
:root{color-scheme:dark;--ink:#f2f5fc;--soft:#aab2c8;--edge:#303644;--mint:#82efca}
body{background:#101218;color:var(--ink);font:15px/1.5 system-ui,sans-serif;margin:0}
main{width:min(1140px,94%);margin:clamp(16px,5vh,60px) auto}
header,section,nav,.tools{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header{margin-bottom:20px} header svg{width:32px;fill:var(--mint)}
h1{font-size:clamp(18px,3vw,26px);font-weight:620;letter-spacing:-.03em;margin:0;overflow-wrap:anywhere}
code,span,label,output{font:13px ui-monospace,Consolas,monospace;color:var(--soft)}
code{background:#253832;color:var(--mint);padding:6px 10px;border-radius:6px;max-width:100%;overflow-wrap:anywhere}
.spacer{flex:1}
article{border:1px solid var(--edge);background:#191d26;border-radius:16px;overflow:hidden}
#stage{height:clamp(270px,52vh,680px);display:flex;overflow:auto;background-color:#272c38}
.check{background:repeating-conic-gradient(#ffffff08 0 25%,transparent 0 50%) 0 0/24px 24px}
canvas{image-rendering:pixelated;display:block;margin:auto;flex:none}
section{padding:16px 20px;border-top:1px solid var(--edge)}
button,select{cursor:pointer;background:#262b37;border:1px solid #3a4150;color:var(--ink);padding:8px 11px;font:inherit;border-radius:7px;min-height:40px}
button:hover,select:hover{border-color:var(--mint)}
button[aria-pressed=true]{color:var(--mint);border-color:var(--mint);background:#173932}
#play{background:var(--mint);color:#132924;font-weight:650;min-width:94px}
input{accent-color:var(--mint);cursor:pointer;min-width:90px;flex:1;margin:0}
.timeline{padding-bottom:0}output{color:var(--mint);white-space:nowrap;min-width:76px;text-align:right}
.tools{gap:7px}
nav{flex-wrap:nowrap;overflow-x:auto;padding:6px 4px 12px;gap:8px;margin-top:16px;scrollbar-color:#454d5e transparent}
nav button{padding:5px;border:2px solid transparent;flex:none;color:var(--soft);font:12px monospace}
nav button.active{border-color:var(--mint);color:var(--mint)}
nav canvas{height:52px;width:auto;max-width:120px;object-fit:contain;margin-bottom:5px}
footer{color:var(--soft);font-size:13px;margin:12px 0}
</style>
<main><header><svg viewBox="0 0 8 8" aria-hidden="true"><path d="M1 0h5v1h1v4H6v1H3v2H1zm2 2v2h2V2z" fill-rule="evenodd"/></svg>
<h1>${id}</h1><code>${animation}</code><div class="spacer"></div><span>${w} × ${h} px　·　${durations.length} Bilder　·　${durations.reduce((a, b) => a + b) / 1000} s</span></header>
<article><div id="stage" class="check"><canvas id="screen" width="${w}" height="${h}"></canvas></div>
<section class="timeline"><input id="seek" type="range" min="0" max="${durations.length - 1}" value="0" aria-label="Einzelbild"><output id="number"></output></section>
<section style="border:0"><div class="tools"><button id="prev" aria-label="Zurück">◀</button><button id="play">Pause</button><button id="next" aria-label="Weiter">▶</button></div>
<span id="timing"></span><div class="spacer"></div>
<div class="tools">${overlay ? '<button id="bones" aria-pressed="false" disabled>Gelenke</button>' : ""}<button id="bg" title="Transparenzraster umschalten" aria-label="Raster">▧</button>
<select id="speed" aria-label="Geschwindigkeit"><option value=".25">0,25×</option><option value=".5">0,5×</option><option selected value="1">1×</option><option value="2">2×</option></select>
<select id="zoom" aria-label="Zoom"><option value="0">Einpassen</option>${[1, 2, 3, 4, 6, 8, 12, 16].map((z) => '<option value="' + z + '">' + z * 100 + " %</option>").join("")}</select></div></section></article>
<nav aria-label="Einzelbilder" id="frames"></nav>
<footer>Leertaste für Start und Pause　 ·　 ← → für Einzelbilder
<div id="legend" hidden><b style="color:#b69aff">Knochen</b>　 <b style="color:#ffba49">Arme</b>　 <b style="color:#69cbff">Beine</b>　 <b style="color:#ffff46">Fixierte Füße</b>　 <b style="color:#ff8989">Reichweite oder Winkel begrenzt</b></div></footer></main>
<script>
const el=id=>document.getElementById(id),screenEl=el('screen'),stage=el('stage'),play=el('play'),seek=el('seek'),zoom=el('zoom'),film=el('frames');
const sheet=new Image(),w=${w},h=${h},cols=${columns},times=${JSON.stringify(durations)},n=times.length;
let i=0,running=n>1,elapsed=0,last=0;
const overlay=new Image(),bones=el('bones');
function draw(canvas,j,source=sheet){canvas.getContext('2d').drawImage(source,j%cols*w,Math.floor(j/cols)*h,w,h,0,0,w,h)}
function show(j){
  film.children[i].classList.remove('active');i=(j+n)%n;seek.value=i;
  screenEl.getContext('2d').clearRect(0,0,w,h);draw(screenEl,i);
  if(bones&&bones.getAttribute('aria-pressed')==='true')draw(screenEl,i,overlay);
  el('number').textContent=(i+1)+' / '+n;el('timing').textContent=times[i]+' ms';
  const thumb=film.children[i];thumb.classList.add('active');
  if(thumb.offsetLeft-film.offsetLeft<film.scrollLeft||thumb.offsetLeft-film.offsetLeft+thumb.offsetWidth>film.scrollLeft+film.clientWidth)
    film.scrollLeft=thumb.offsetLeft-film.offsetLeft-film.clientWidth/2+thumb.offsetWidth/2;
}
function toggle(on){running=on;play.textContent=on?'Pause':'Start';elapsed=0}
function jump(j){toggle(false);show(j)}
function tick(t){
  if(running){elapsed+=Math.min(250,t-last)*Number(el('speed').value);
    let j=i;while(elapsed>=times[j]){elapsed-=times[j];j=(j+1)%n}if(j!==i)show(j)}
  last=t;requestAnimationFrame(tick)
}
function resize(){
  const k=Number(zoom.value)||Math.max(1,Math.floor(Math.min(stage.clientWidth/w,stage.clientHeight/h)));
  screenEl.style.width=w*k+'px';screenEl.style.height=h*k+'px'
}
sheet.onload=()=>{
  if(bones){
    overlay.onload=()=>{bones.disabled=false};
    overlay.src="data:image/png;base64,${overlay?.toString("base64") ?? ""}";
    bones.onclick=()=>{const on=bones.getAttribute('aria-pressed')!=='true';bones.setAttribute('aria-pressed',String(on));el('legend').hidden=!on;show(i)};
  }
  for(let j=0;j<n;j++){const b=document.createElement('button'),c=document.createElement('canvas');
    c.width=w;c.height=h;draw(c,j);b.append(c,String(j+1).padStart(2,'0'));b.onclick=()=>jump(j);film.append(b)}
  play.onclick=()=>toggle(!running);el('next').onclick=()=>jump(i+1);el('prev').onclick=()=>jump(i-1);
  seek.oninput=()=>jump(+seek.value);zoom.onchange=resize;el('bg').onclick=()=>stage.classList.toggle('check');
  onresize=resize;onkeydown=e=>{
    if(e.target.matches('select,input')||e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.code==='Space'){e.preventDefault();toggle(!running)}
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();jump(i+(e.key==='ArrowRight'?1:-1))}
  };
  resize();show(0);toggle(running);last=performance.now();requestAnimationFrame(tick)
};
sheet.src="data:image/png;base64,${sheet.toString("base64")}";
</script></html>`;
}
