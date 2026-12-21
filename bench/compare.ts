import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { strict as check } from "node:assert";
import { tasks } from "./tasks.js";

const ids = process.argv.slice(2);
if (ids.length !== 2 || ids.some((id) => !/^[A-Za-z0-9_-]+$/.test(id)))
  throw Error("Usage: npm run compare -- baseline final");
const target = resolve("runs", ids[1]);
const names = ["Ritter", "Bewegungen des Ritters", "Walddrache", "Korrektur des Umhangs", "Waldlichtung"];
const clips: Record<string, string> = {
  base: "Grundpose",
  idle: "Ruhe",
  walk: "Lauf",
  attack: "Angriff",
  jump: "Sprung",
  loop: "Waldlichtung",
};
const num = (n: number) => n.toLocaleString("de-DE", { maximumFractionDigits: 1 });
const read = (path: string) => readFileSync(path, "utf8");
const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function href(file: string) {
  check.ok(existsSync(file), "Missing export " + file);
  return escape(relative(target, file).replaceAll("\\", "/"));
}
const runs = ids.map((id) => {
  const dir = resolve("runs", id);
  const rows = tasks.map((task, i) => {
    const folder = join(dir, String(i + 1));
    const metrics = JSON.parse(read(join(folder, "metrics.json")));
    check.equal(metrics.model, "gpt-6.2-sol");
    check.equal(metrics.effort, "medium");
    const result = JSON.parse(read(join(folder, "verified.json")));
    const { input_tokens: input, cached_input_tokens: cached, output_tokens: output } = metrics.usage;
    const values = [
      metrics.elapsedMs,
      metrics.renderMs,
      metrics.cliToolEvents,
      metrics.failures,
      input,
      cached,
      input - cached,
      output,
      metrics.cliToolEvents - metrics.calls,
    ];
    return { task, values, result, prompt: read(join(folder, "prompt.txt")) };
  });
  const totals = rows[0].values.map((_, j) => rows.reduce((sum, r) => sum + r.values[j], 0));
  return { id, rows, totals };
});
const [before, after] = runs;
for (const [i, row] of after.rows.entries())
  check.equal(row.prompt, before.rows[i].prompt, "Prompts must be identical");
const labels = [
  "Zeit in ms",
  "Vorschau, Analyse und Export in ms",
  "MCP-Aufrufe laut CLI",
  "Fehler bei der Ausführung",
  "Eingabetokens",
  "Davon aus dem Cache",
  "Eingabe ohne Cache",
  "Ausgabetokens",
  "Aufrufe ohne Ausführung im Server",
];
const diff = (a: number, b: number) => (a === 0 ? "–" : (b > a ? "+" : "") + num((100 * (b - a)) / a) + " %");
const summary = labels.map((k, i) => ({
  Messung: k,
  Vorher: before.totals[i],
  Nachher: after.totals[i],
  Änderung: diff(before.totals[i], after.totals[i]),
}));
console.table(summary);
const details = tasks
  .map((task, i) => {
    const frames = Object.entries(task.clips)
      .map(([key, n]) => {
        const wide = task.width > 64;
        const items = runs
          .map((r, j) => {
            const clip = r.rows[i].result[key],
              folder = clip.path;
            const player = href(join(folder, "index.html"));
            const link = (f: string) => href(join(folder, f));
            return `<article><header><span>${j ? "Nachher" : "Vorher"}</span><small>${clip.colors} Farben</small></header>
        <a class="art" href="${player}" title="Im Einzelbild-Player öffnen"><img loading="lazy" alt="${clips[key]}, ${j ? "nach" : "vor"} der Optimierung" width="${wide ? 640 : task.width * 5}" src="${link("animation.gif")}"></a>
        <footer><a class="open" href="${player}">Player öffnen ↗</a>
        <a href="${link("animation.gif")}">GIF</a><a href="${link("sheet.png")}">Spritesheet</a>
        <a href="${link("sheet.json")}">JSON</a></footer></article>`;
          })
          .join("");
        return `<h3>${clips[key]}　<small>${n} ${n === 1 ? "Bild" : "Bilder"} · ${task.width} × ${task.height} px</small></h3><div class="pair ${wide ? "wide" : ""}">${items}</div>`;
      })
      .join("");
    const numbers = runs
      .map((r, j) => {
        const [ms, , calls, , , , uncached, out] = r.rows[i].values;
        return `<p><b>${j ? "Nachher" : "Vorher"}</b>　${num(ms / 1000)} s · ${calls} Aufrufe · ${num(uncached)} Eingabetokens ohne Cache · ${num(out)} Ausgabetokens</p>`;
      })
      .join("");
    return `<section id="t${i}"><h2><i>0${i + 1}</i> ${names[i]}</h2>${numbers}${frames}
    <details><summary>Testauftrag</summary><p>${escape(after.rows[i].prompt)}</p></details></section>`;
  })
  .join("");
const report = `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pixelart · Sol 6.2 Medium im Vergleich</title><style>
*{box-sizing:border-box}body{margin:0;background:#101218;color:#edf1fb;font:16px/1.5 system-ui,sans-serif}
main{width:min(94%,1060px);margin:48px auto}h1,h2,h3{letter-spacing:-.03em;line-height:1.15}h1{font-size:clamp(34px,6vw,58px);margin:16px 0}
h2{font-size:30px;margin:12px 0 20px}h3{margin-top:32px}i,span,.open{color:#82efca}i{font-style:normal;font:18px monospace}
p,small,summary{color:#b4bdce;font-weight:400}p{margin:4px 0}small{font-size:14px;letter-spacing:0}
nav,header,footer{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
nav{margin:24px 0}a,summary{color:#c6d1e8;text-underline-offset:4px;cursor:pointer;font-size:14px}
a:hover,summary:hover{color:white}header,footer{padding:14px 18px}header{justify-content:space-between}
article{border:1px solid #323948;border-radius:14px;overflow:hidden;background:#1a1e26}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.art{background:repeating-conic-gradient(#ffffff07 0 25%,transparent 0 50%) 0 0/24px 24px,#252b39;display:grid;place-items:center;min-height:260px;padding:8px}
.wide .art{padding:0;min-height:0}img{display:block;max-width:100%;height:auto;image-rendering:pixelated}
section{margin:48px 0;padding-top:24px;border-top:1px solid #333947}
div.table{overflow:auto}table{border-collapse:collapse;font-variant-numeric:tabular-nums;width:100%;font-size:15px}
th,td{text-align:right;border-bottom:1px solid #303747;white-space:nowrap;padding:9px 10px}th:first-child,td:first-child{text-align:left}
details{margin-top:20px}details p{white-space:pre-line} @media(max-width:680px){.pair{grid-template-columns:1fr}}
</style><main><i>PIXELART　/　CODEX MCP</i><h1>Vom Sprite zur Waldlichtung</h1>
<p>GPT-6.2 Sol · Reasoning Medium · fünf identische Aufgaben pro Durchlauf</p>
<nav>${names.map((n, i) => '<a href="#t' + i + '">' + n + "</a>").join("")}</nav>
<div class="table"><table><thead><tr><th>Messung</th><th>Vorher</th><th>Nachher</th><th>Änderung</th></tr></thead>
<tbody>${summary.map((s) => "<tr><td>" + s.Messung + "</td><td>" + num(s.Vorher) + "</td><td>" + num(s.Nachher) + "</td><td>" + s.Änderung + "</td></tr>").join("")}</tbody></table></div>
<p><small>Je ein Lauf mit neu gezeichneten Motiven. Modellantworten, Cache und Laufzeiten variieren. Die Vorschau zeigt beide GIFs mit ihrem eigenen Timing.</small></p>
${details}</main></html>`;
writeFileSync(join(target, "vergleich.html"), report);
writeFileSync(join(target, "vergleich.json"), JSON.stringify({ ids, summary }, null, 2));
