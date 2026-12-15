"use strict";
const test = require("node:test");
const assert = require("node:assert");
require("../js/devsync.js");
const D = globalThis.TN.devsync;

test("status words: Accepted and any Rejected variant decide a trail", () => {
  assert.equal(D.statusResult("Accepted"), "accepted");
  assert.equal(D.statusResult(" accepted "), "accepted");
  assert.equal(D.statusResult("Rejected"), "rejected");
  assert.equal(D.statusResult("Rejected by Onyx"), "rejected");
  assert.equal(D.statusResult("rejected by management"), "rejected");
  for (const w of ["Tracked", "", "Planned", undefined, "Not accepted"]) assert.equal(D.statusResult(w), "");
});

test("reviewResults reads number + status from a tab, skipping the header", () => {
  const rows = [["#", "Name", "Date", "Status"], ["1", "A", "", "Accepted"], ["#2", "B", "", "Rejected by Onyx"], ["3", "C", "", "Tracked"], ["", "D", "", "Accepted"], ["4", "E"]];
  const m = D.reviewResults(rows);
  assert.deepEqual([...m], [[1, "accepted"], [2, "rejected"]]);
  assert.equal(D.reviewResults(null).size, 0);
});

test("toStub keeps only what totals and credits need", () => {
  const c = { key: "a|5", area: "a", number: 5, name: "X", status: "done", finishedAt: 100, updatedAt: 200, syncedAt: 300, miles: 4.2, pois: [{}, {}, {}], said: ["secret"], photos: ["p"], answers: { level: 3, notes: "long" } };
  const s = D.toStub(c, "accepted");
  assert.equal(s.stub, true);
  assert.equal(s.result, "accepted");
  assert.equal(s.poiCount, 3);
  assert.deepEqual(s.answers, { level: 3 });
  assert.equal(s.miles, 4.2);
  assert.equal(s.said, undefined);
  assert.equal(s.photos, undefined);
  assert.equal(s.status, "done");
});
