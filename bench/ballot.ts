import { randomInt } from "node:crypto";
import { strict as check } from "node:assert";
import { GifReader } from "omggif";
import { PNG } from "pngjs";

export function pairOrder(rounds: number, start = randomInt(2)) {
  return Array.from({ length: rounds }, (_, i) => (i + start) % 2 === 0);
}
export function checkProtocol(a: Record<string, unknown>, b: Record<string, unknown>) {
  for (const k of ["task", "prompt", "rounds", "model", "effort", "rules"])
    check.equal(a[k], b[k], "Mismatched " + k);
}

// Sample the actual exported GIF, keeping holds and the last pose. The judge never gets project metadata.
export function contactSheet(bytes: Buffer) {
  const gif = new GifReader(bytes),
    n = gif.numFrames(),
    w = gif.width,
    h = gif.height;
  const times = Array.from({ length: n }, (_, i) => gif.frameInfo(i).delay);
  const duration = times.reduce((a, b) => a + b, 0);
  const cell = 160,
    sheet = new PNG({ width: 5 * cell, height: 4 * cell });
  const scale = Math.min(cell / w, cell / h),
    factor = scale >= 1 ? Math.floor(scale) : scale;
  let frame = 0,
    t = 0;
  for (let i = 0; i < 20; i++) {
    const at = i === 19 ? duration - 1 : (i * duration) / 19;
    while (frame < n - 1 && t + times[frame] <= at) t += times[frame++];
    const rgba = Buffer.alloc(w * h * 4);
    gif.decodeAndBlitFrameRGBA(frame, rgba);
    for (let y = 0; y < cell; y++)
      for (let x = 0; x < cell; x++) {
        const u = Math.floor((x - Math.floor((cell - w * factor) / 2)) / factor),
          v = Math.floor((y - Math.floor((cell - h * factor) / 2)) / factor);
        const p = ((Math.floor(i / 5) * cell + y) * sheet.width + (i % 5) * cell + x) * 4;
        if (u >= 0 && u < w && v >= 0 && v < h && rgba[(v * w + u) * 4 + 3])
          rgba.copy(sheet.data, p, (v * w + u) * 4, (v * w + u) * 4 + 4);
        else sheet.data.writeUInt32LE(i % 2 ? 0xff594e43 : 0xff51463c, p);
      }
  }
  return PNG.sync.write(sheet);
}

export const judgePrompt =
  "Du siehst zwei anonymisierte Bildfolgen A und B, jeweils 20 Zeitstichproben zeilenweise einschließlich Anfang und Ende. Verwende keine Werkzeuge. Beurteile sichtbare Gliedmaßen, Bewegungsfluss, Lesbarkeit und Schleifenanschluss gleichgewichtet. Verdeckungen im Profil sind erlaubt. Keine Annahmen über nicht gezeigte Bilder. Wähle A, B oder Gleichstand. Erste Zeile ausschließlich A, B oder Gleichstand. Danach begründe knapp auf Deutsch anhand konkreter Bildmerkmale.";
export function vote(answer: string, firstIsOld: boolean) {
  const choice = answer.trim().split(/\r?\n/)[0].trim();
  if (choice === "Gleichstand") return "tie";
  if (choice !== "A" && choice !== "B") throw Error("Invalid blind ballot");
  return (choice === "A") === firstIsOld ? "old" : "new";
}

export function viewer(pairs: { a: Buffer; b: Buffer; oldFirst: boolean; decision: string }[]) {
  // The judge is called before the key and verdict are bundled for local reveal.
  const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const img = (x: Buffer, k: string) =>
    '<figure><img alt="Variante ' +
    k +
    '" src="data:image/gif;base64,' +
    x.toString("base64") +
    '"><figcaption>' +
    k +
    "</figcaption></figure>";
  return `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Blindvergleich · Pixel-Art mit Sol</title>
<style>body{margin:2em auto;padding:0 12px;max-width:800px;background:#141a26;color:#f2f5ff;font:16px/1.5 system-ui}section{border-top:1px solid #53617a;margin:24px 0}article{display:flex;gap:8px}figure{margin:0;width:50%;text-align:center;background:#394157;border-radius:8px;padding:8px 0}img{width:93%;height:clamp(120px,38vw,320px);object-fit:contain;image-rendering:pixelated}button{background:#203349;color:#e8f3ff;border:1px solid #6983a1;border-radius:6px;margin:12px 4px 0 0;padding:12px;font-size:1rem}button:enabled{cursor:pointer}button[aria-pressed=true]{background:#98e9c8;color:#142129}p{white-space:pre-wrap}summary{cursor:pointer}#reveal{margin-top:0}</style>
<h1>Blindvergleich mit Sol</h1><p>Beurteile Gliedmaßen, Bewegungsfluss, Lesbarkeit und Schleifenanschluss. Wähle pro Paar eine Variante oder Gleichstand. Die Zuordnung wird erst nach deiner Wahl sichtbar.</p>
${pairs.map(({ a, b, oldFirst, decision }, i) => "<section><h2>Paar " + (i + 1) + "</h2><article>" + img(a, "A") + img(b, "B") + "</article><button>A</button><button>Gleichstand</button><button>B</button><div hidden><p>Neuer Stand · " + (oldFirst ? "B" : "A") + "</p><p>Sol über die Zeitstichproben\n" + esc(decision) + "</p></div></section>").join("")}
<button id="reveal" disabled>Alle Ergebnisse aufdecken</button> <output aria-live="polite"></output>
<script>
const groups=[...document.querySelectorAll("section")],reveal=document.querySelector("#reveal"),out=document.querySelector("output")
for(const group of groups)for(const button of group.querySelectorAll("button"))button.onclick=()=>{
 for(const sibling of group.querySelectorAll("button"))sibling.setAttribute("aria-pressed",String(sibling===button))
 reveal.disabled=groups.some(g=>!g.querySelector("[aria-pressed=true]"))
}
reveal.onclick=()=>{let fresh=0,ties=0
for(const g of groups){const div=g.querySelector("div"),pick=g.querySelector("[aria-pressed=true]").textContent
 div.hidden=false
 if(pick==="Gleichstand")ties++
 else if(div.querySelector("p").textContent.endsWith(pick))fresh++
 for(const b of g.querySelectorAll("button"))b.disabled=true
}
reveal.disabled=true;out.textContent="Deine Wahl · Neu "+fresh+" · Alt "+(groups.length-fresh-ties)+" · Gleichstand "+ties
}
</script></html>`;
}
