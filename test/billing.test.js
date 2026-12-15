const test = require("node:test");
const assert = require("node:assert/strict");
globalThis.self = globalThis.self || globalThis;
globalThis.TN = globalThis.TN || {};
globalThis.TN.config = globalThis.TN.config || {};
globalThis.TN.config.BILLING = { ON: true, FREE: 10, GRACE: 3, PACKS: [{ id: "p10", trails: 10, price: "$20" }] };
require("../js/billing.js");
const Bi = globalThis.TN.billing;
const done = (n, area = "a1") => ({ status: "done", area, number: n });

test("credits: only Completed trails count, demo trails and unfinished ones don't", () => {
  assert.equal(Bi.localCount([done(1), done(2), { status: "abandoned", area: "a1", number: 3 }, { status: "in-progress", area: "a1", number: 4 }, done(5, "demoTahoe")]), 2);
  assert.equal(Bi.localCount([done(1), done(1)]), 1);   // the same trail twice is one
});
test("credits: 10 free, then packs; the grace buffer is 3 past zero", () => {
  const cards = (n) => Array.from({ length: n }, (_, i) => done(i + 1));
  let s = Bi.summarize({ cards: cards(4), bought: 0, serverCounted: 0 });
  assert.equal(s.left, 6); assert.equal(s.canStart, true);
  s = Bi.summarize({ cards: cards(10), bought: 0, serverCounted: 0 });
  assert.equal(s.left, 0); assert.equal(s.canStart, true); assert.equal(s.inGrace, true);
  s = Bi.summarize({ cards: cards(12), bought: 0, serverCounted: 0 });
  assert.equal(s.left, -2); assert.equal(s.canStart, true);
  s = Bi.summarize({ cards: cards(13), bought: 0, serverCounted: 0 });
  assert.equal(s.canStart, false);   // 3 past zero: stop
  s = Bi.summarize({ cards: cards(13), bought: 10, serverCounted: 0 });
  assert.equal(s.left, 7); assert.equal(s.canStart, true);   // a pack pays the debt first
});
test("credits: the server count wins if the phone's was wiped", () => {
  const s = Bi.summarize({ cards: [], bought: 0, serverCounted: 13 });
  assert.equal(s.counted, 13); assert.equal(s.canStart, false);
});
test("credits: chip wording", () => {
  assert.equal(Bi.chipText({ left: 5, canStart: true }), "5 trail credits left");
  assert.equal(Bi.chipText({ left: 1, canStart: true }), "1 trail credit left");
  assert.equal(Bi.chipText({ left: -1, canStart: true }), "0 trail credits left");
  assert.equal(Bi.chipText({ left: -3, canStart: false }), "Out of trail credits");
});
test("credits: a signed allowance checks out, and an edited one doesn't", async () => {
  const { subtle } = globalThis.crypto;
  const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = await subtle.exportKey("jwk", kp.publicKey);
  const sign = async (payload) => {
    const sig = Buffer.from(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, new TextEncoder().encode(payload))).toString("base64");
    return { payload, sig };
  };
  const now = Date.now();
  const good = await sign(JSON.stringify({ uid: "u1", bought: 20, counted: 3, exp: now + 86400000 }));
  assert.deepEqual(await Bi.verify(good, "u1", pub, now), { bought: 20, counted: 3 });
  const edited = { ...good, payload: good.payload.replace('"bought":20', '"bought":500') };
  assert.equal(await Bi.verify(edited, "u1", pub, now), null);   // tampered
  assert.equal(await Bi.verify(good, "someone-else", pub, now), null);   // somebody else's allowance
  const old = await sign(JSON.stringify({ uid: "u1", bought: 20, counted: 3, exp: now - 1 }));
  assert.equal(await Bi.verify(old, "u1", pub, now), null);   // expired
});

test("accounts: the activity line reads clearly", () => {
  require("../js/account.js");
  const A = globalThis.TN.account;
  assert.equal(A.activityText({}), "Not opened since sign-up");
  const at = new Date(2026, 11, 13, 10, 0).getTime();
  assert.equal(A.activityText({ lastOpenAt: at, appVersion: "0.74.0", activeMinutes: 260 }), "Last opened 12-13-2026 · v0.74.0 · 4 h 20 min total");
  assert.equal(A.activityText({ lastOpenAt: at, appVersion: "", activeMinutes: 12 }), "Last opened 12-13-2026 · version unknown · 12 min total");
});

test("credits: the order total adds up pack by pack", () => {
  const packs = [{ id: "p1", trails: 1, cents: 200 }, { id: "p50", trails: 50, cents: 10000 }, { id: "p100", trails: 100, cents: 20000 }];
  const o = Bi.orderSummary(packs, { p100: 1, p50: 3, p1: 0 });
  assert.equal(o.trails, 250); assert.equal(o.cents, 50000); assert.equal(o.price, "$500"); assert.deepEqual(o.lines, ["3 × 50", "1 × 100"]);
  assert.equal(Bi.orderSummary(packs, {}).trails, 0);
  assert.equal(Bi.orderSummary(packs, { p1: 3 }).price, "$6");
});

test("credits: minimum order is $10", () => {
  const packs = [{ id: "p1", trails: 1, cents: 200 }, { id: "p10", trails: 10, cents: 2000 }];
  assert.equal(Bi.shortBy(Bi.orderSummary(packs, { p1: 3 }), 1000), 400);
  assert.equal(Bi.shortBy(Bi.orderSummary(packs, { p1: 5 }), 1000), 0);
  assert.equal(Bi.shortBy(Bi.orderSummary(packs, { p10: 1 }), 1000), 0);
  assert.equal(Bi.dollars(400), "$4");
});

test("ledger entry keeps what credits and the Hall need, and turns back into a finished trail", () => {
  const c = { status: "done", area: "a1", number: 7, finishedAt: 1700000000000, miles: 4.5, pois: [{}, {}], answers: { level: { status: "answered", value: "Level 3" } } };
  const f = Bi.ledgerFields(c);
  assert.equal(f.finishedAt.integerValue, "1700000000000");
  assert.equal(f.miles.doubleValue, 4.5);
  assert.equal(f.poiCount.integerValue, "2");
  assert.equal(f.level.integerValue, "3");
  const back = Bi.fromLedger({ area: "a1", number: 7, finishedAt: 1700000000000, miles: 4.5, poiCount: 2, level: 3, outcome: "" });
  assert.equal(back.status, "done");
  assert.equal(Bi.counts(back), true);
  assert.equal(Bi.ledgerKey(back), Bi.ledgerKey(c));
  const stats = require("../js/board.js") && globalThis.TN.board.computeStats([back]);
  assert.equal(stats.trails, 1);
  assert.equal(stats.miles, 4.5);
  assert.equal(stats.pois, 2);
  assert.equal(stats.avgLevel, 3);
});
