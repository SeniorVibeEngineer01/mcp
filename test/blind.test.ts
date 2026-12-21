import test from "node:test";
import assert from "node:assert/strict";
import { pairOrder, checkProtocol, vote, viewer } from "../bench/ballot.js";
test("Blind judge balances order, detects protocol changes and maps ballots only after scoring", () => {
  for (const seed of [0, 1]) {
    const jobs = pairOrder(4, seed);
    assert.equal(jobs.filter(Boolean).length, 2);
    for (const old of jobs) {
      assert.equal(vote("A\nGrund", old), old ? "old" : "new");
      assert.equal(vote("B", old), old ? "new" : "old");
      assert.equal(vote("Gleichstand", old), "tie");
    }
  }
  assert.throws(() => vote("maybe", false));
  assert.throws(() => checkProtocol({ rules: "a" }, { rules: "b" }));
  const content = viewer([{ a: Buffer.alloc(1), b: Buffer.alloc(1), decision: "<img>", oldFirst: false }]);
  assert.ok(content.includes("&lt;img&gt;") && content.includes('id="reveal" disabled'));
});
