import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomInt } from "node:crypto";
import { execute } from "./sol.js";
import { read, save, trialRoot } from "./blind.js";
import { vote, checkProtocol, pairOrder, contactSheet, judgePrompt, viewer } from "./ballot.js";

const [id, older, newer] = process.argv.slice(2);
if (older === newer) throw Error("Choose two different runs");
const root = trialRoot(id),
  before = trialRoot(older),
  after = trialRoot(newer);
const protocol = read(join(before, "protocol.json"));
checkProtocol(protocol, read(join(after, "protocol.json")));
mkdirSync(root);
const jobs = ["free", "repo"].flatMap((mode) =>
  pairOrder(protocol.rounds).map((oldFirst, i) => ({ trial: mode + "-" + (i + 1), oldFirst })),
);
for (let n = jobs.length; n > 1; n--) {
  const j = randomInt(n);
  [jobs[j], jobs[n - 1]] = [jobs[n - 1], jobs[j]];
}
const key = [],
  pairs = [];
save(join(root, "order.json"), { older, newer, jobs, judgePrompt });
for (const { trial, oldFirst } of jobs) {
  const left = read(join(before, trial, "metrics.json")),
    right = read(join(after, trial, "metrics.json"));
  if (left.trial !== trial || right.trial !== trial || left.guided !== right.guided)
    throw Error("Trial mismatch");
  if (!left.success || !right.success) {
    key.push({ trial, oldSuccess: left.success, newSuccess: right.success, verdict: "incomplete" });
    continue;
  }
  const bytes = (dir: string, hash: string) => {
    const data = readFileSync(join(dir, trial, "clip.gif"));
    if (createHash("sha256").update(data).digest("hex") !== hash) throw Error("Clip changed");
    return data;
  };
  const source = [bytes(before, left.sha256), bytes(after, right.sha256)];
  const [a, b] = oldFirst ? source : source.reverse();
  const cwd = mkdtempSync(join(tmpdir(), "pixelart-vote-"));
  try {
    const images = [a, b].map((data, i) => {
      const f = join(cwd, i ? "B.png" : "A.png");
      writeFileSync(f, contactSheet(data));
      return f;
    });
    const result = await execute(judgePrompt + "\nAuftrag für beide Fassungen\n" + protocol.prompt, {
      cwd,
      images,
    });
    const verdict = vote(result.answer, oldFirst);
    pairs.push({ a, b, oldFirst, decision: result.answer });
    key.push({ pair: pairs.length, trial, oldFirst, verdict, ...result });
    save(join(root, "votes.json"), key);
    console.log("Pair", pairs.length, "judged");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
save(join(root, "votes.json"), key);
if (!pairs.length) throw Error("No comparable pairs");
writeFileSync(join(root, "vergleich.html"), viewer(pairs));
console.log(root);
