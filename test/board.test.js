"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const store = {};
global.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
global.location = { origin: "https://x.github.io" };
global.TN = { config: { FIREBASE: { apiKey: "KEY", projectId: "proj" } } };
require("../js/board.js");
const B = global.TN.board;

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const card = (finished, miles, extra = {}) => ({ status: "done", finishedAt: finished, miles, ...extra });

test("numbers: trails, season, miles, longest, best day and month", () => {
  const cards = [
    card(at(2026, 5, 1, 9), 4.5), card(at(2026, 5, 1, 14), 12), card(at(2026, 5, 1, 17), 2),
    card(at(2026, 5, 9), 7), card(at(2026, 6, 2), 3),
    card(at(2025, 12, 30), 20),                       // last season: counts in totals, not 2026
    card(at(2026, 6, 3), 9, { outcome: "partial", status: "abandoned" }),   // not completed: ignored
    { status: "in-progress", miles: 5 },              // not finished: ignored
  ];
  const s = B.computeStats(cards, at(2026, 7, 1));
  assert.equal(s.trails, 6);
  assert.equal(s.season, 5);
  assert.equal(s.miles, 48.5);
  assert.equal(s.longest, 20);
  assert.equal(s.bestDay, 3);
  assert.equal(s.bestMonth, 4);
  assert.equal(s.streak, 0);
});

test("streak counts back from today, or from yesterday if nothing yet today", () => {
  const cards = [card(at(2026, 7, 1), 1), card(at(2026, 6, 30), 1), card(at(2026, 6, 29), 1), card(at(2026, 6, 27), 1)];
  assert.equal(B.computeStats(cards, at(2026, 7, 1, 20)).streak, 3);
  assert.equal(B.computeStats(cards, at(2026, 7, 2, 8)).streak, 3);
  assert.equal(B.computeStats(cards, at(2026, 7, 3, 8)).streak, 0);
});

test("ranking: highest first, ties share a rank, zeros left out", () => {
  const r = B.rank([{ username: "b", season: 5 }, { username: "a", season: 5 }, { username: "c", season: 9 }, { username: "z", season: 0 }], "season");
  assert.deepEqual(r.map((x) => [x.username, x.rank]), [["c", 1], ["a", 2], ["b", 2]]);
});

test("username rules", () => {
  assert.equal(B.nameProblem("Ranger_Jo"), "");
  assert.ok(B.nameProblem("ab"));
  assert.ok(B.nameProblem("has space"));
  assert.ok(B.nameProblem("x".repeat(17)));
});

function fakeFirebase() {
  const calls = [];
  const names = new Map(), scouts = new Map();
  global.fetch = async (url, opts = {}) => {
    calls.push([url, opts.method || "GET"]);
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
    if (url.includes("accounts:signInWithIdp")) return json(200, { idToken: "ID", refreshToken: "RT", localId: "u1", expiresIn: "3600" });
    if (url.includes("securetoken")) return json(200, { id_token: "ID2", refresh_token: "RT", user_id: "u1", expires_in: "3600" });
    const m = url.match(/documents\/(usernames|scouts)(?:\/([^?]+))?(\?.*)?$/);
    if (!m) return json(404, {});
    if (m[1] === "usernames" && opts.method === "PATCH") {
      if (names.has(m[2])) return json(409, { error: { status: "ALREADY_EXISTS" } });
      names.set(m[2], "u1"); return json(200, {});
    }
    if (m[1] === "usernames" && m[2] && !opts.method) return names.get(m[2]) === "u1" ? json(200, { fields: { uid: { stringValue: "u1" } } }) : names.has(m[2]) ? json(200, { fields: { uid: { stringValue: "other" } } }) : json(404, {});
    if (m[1] === "scouts" && opts.method === "PATCH") { scouts.set(m[2], JSON.parse(opts.body)); return json(200, {}); }
    if (m[1] === "scouts" && m[2]) return scouts.has(m[2]) ? json(200, { fields: scouts.get(m[2]).fields }) : json(404, {});
    return json(200, { documents: [...scouts].map(([id, d]) => ({ name: `projects/p/databases/(default)/documents/scouts/${id}`, fields: d.fields })) });
  };
  return { calls, names, scouts };
}

test("sign in, pick a name, a taken name is refused, numbers are sent and listed", async () => {
  const f = fakeFirebase();
  assert.equal(B.signedIn(), false);
  await B.signIn("google-token");
  assert.equal(B.signedIn(), true);
  assert.equal(B.uid(), "u1");
  assert.equal(await B.me(), null);
  f.names.set("taken", 1);
  assert.match(await B.claim("Taken"), /taken/);
  assert.equal(await B.claim("RangerJo"), "");
  assert.equal(await B.claim("RangerJo"), "");   // a retry of your own name is fine
  assert.ok(f.names.has("rangerjo"));
  await B.push("RangerJo", { trails: 6, season: 5, miles: 48.5, longest: 20, bestDay: 3, bestMonth: 4, streak: 2 });
  const mine = await B.me();
  assert.equal(mine.username, "RangerJo");
  assert.equal(mine.miles, 48.5);
  assert.equal(mine.season, 5);
  const all = await B.list();
  assert.equal(all.length, 1);
  assert.equal(all[0].id, "u1");
});

test("an expired Firebase token is refreshed; a refused refresh means sign in again", async () => {
  const f = fakeFirebase();
  await B.signIn("g");
  const a = JSON.parse(store["tn-board-auth"]); a.exp = Date.now() - 1000; store["tn-board-auth"] = JSON.stringify(a);
  await B.me();
  assert.ok(f.calls.some(([u]) => u.includes("securetoken")));
  const b = JSON.parse(store["tn-board-auth"]); b.exp = Date.now() - 1000; store["tn-board-auth"] = JSON.stringify(b);
  global.fetch = async () => ({ ok: false, status: 400, json: async () => ({}) });
  await assert.rejects(B.me(), (e) => e.code === "AUTH");
  assert.equal(B.signedIn(), false);
});

// ---- trail timing log and Stop ----
test("timing log reads like a stopwatch: started, paused, resumed, finished", () => {
  global.TN.timing = undefined;
  const T = require("../js/timing.js");
  const c = {};
  const t0 = 1000000;
  T.start(c, t0);
  assert.equal(T.stateOf(c), "running");
  T.pause(c, t0 + 600000);
  T.start(c, t0 + 900000);
  assert.equal(T.stop(c, t0 + 1500000), true);
  assert.equal(T.stateOf(c), "stopped");
  assert.deepEqual(T.log(c, false).map((l) => l.label), ["Trail started", "Trail paused", "Trail resumed", "Trail stopped"]);
  assert.equal(T.paused([c]).length, 0);   // a stopped trail is not in the Resume list
  assert.equal(T.totalMs(c, t0 + 9999999), 1200000);
  // Resume works after Stop
  assert.equal(T.start(c, t0 + 2000000), true);
  assert.equal(T.stateOf(c), "running");
  // a trail finished from the app (status done) with no Stop also ends with "finished"
  const d = {}; T.start(d, t0); T.pause(d, t0 + 1000);
  assert.deepEqual(T.log(d, true).map((l) => l.label), ["Trail started", "Trail finished"]);
  assert.deepEqual(T.log(d, false).map((l) => l.label), ["Trail started", "Trail paused"]);
});

test("a week can never beat its month, and a scout's numbers agree", () => {
  const B = global.TN.board;
  const card = (y, m, d) => ({ status: "done", finishedAt: new Date(y, m, d, 12).getTime(), miles: 2 });
  const cards = [...Array(15).fill(0).map(() => card(2026, 10, 30)), ...Array(14).fill(0).map(() => card(2026, 11, 1))];
  const s = B.computeStats(cards);
  assert.ok(s.bestWeek <= s.bestMonth && s.bestDay <= s.bestWeek);
  const f = B.sane({ trails: 120, season: 39, bestDay: 11, bestWeek: 29, bestMonth: 24, longest: 7.5, miles: 400, streak: 7 });
  assert.equal(f.bestWeek, 24);
});

test("rankUps: only a move up into the top three counts, and the first visit never does", () => {
  const mk = (id, v) => ({ id, username: id, bestDay: v });
  const scouts = [mk("a", 9), mk("b", 8), mk("c", 7), mk("me", 6)];
  const first = B.rankUps({}, scouts, "me");
  assert.equal(first.ups.length, 0);
  assert.equal(first.now.day, 4);
  const up = B.rankUps({ day: 4 }, [mk("a", 9), mk("b", 8), mk("me", 7.5), mk("c", 7)], "me");
  assert.deepEqual(up.ups, [{ tab: "day", from: 4, to: 3 }]);
  assert.equal(B.rankUps({ day: 6 }, scouts, "me").ups.length, 0);     // fourth is not the top three
  assert.equal(B.rankUps({ day: 2 }, scouts, "me").ups.length, 0);     // moved down
  assert.equal(B.rankUps({ day: 3 }, [mk("me", 9), mk("a", 1)], "me").ups[0].to, 1);
});

test("rank: missing numbers count as 0, unscored scouts are listed but unranked", () => {
  const r = B.rank([{ username: "a", pois: 5 }, { username: "b" }, { username: "c", pois: undefined }, { id: "x" }], "pois", true);
  assert.deepEqual(r.map((s) => [s.username, s.rank]), [["a", 1], ["b", 0], ["c", 0]]);
});
