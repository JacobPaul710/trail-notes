"use strict";
// Hall of Scouts: the team leaderboard. Numbers are worked out on the phone from finished trails,
// then sent to Firebase (Firestore, over its plain web address, no extra library) under the scout's username.
(function (root) {
  const SEASON = 2026;
  const AUTH = "tn-board-auth";   // { idToken, refreshToken, uid, exp }
  const cfg = () => (root.TN && root.TN.config && root.TN.config.FIREBASE) || {};
  const ready = () => !!(cfg().apiKey && cfg().projectId);
  const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };
  const del = (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } };

  // ---------- the numbers (pure, no network) ----------
  const pad = (n) => String(n).padStart(2, "0");
  const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const monthKey = (ms) => dayKey(ms).slice(0, 7);

  /** A finished, driven trail: completed (not "Not completed") with a finish time. */
  const counts = (c) => !!c && c.status === "done" && c.finishedAt && (!c.outcome || c.outcome === "drivable");

  function computeStats(cards, now = Date.now()) {
    const done = (cards || []).filter(counts);
    const perDay = new Map(), perMonth = new Map();
    let miles = 0, longest = 0, season = 0, pois = 0, levelSum = 0, levelN = 0;
    const perWeek = new Map();
    for (const c of done) {
      const m = c.miles > 0 ? Number(c.miles) : 0;
      miles += m;
      if (m > longest) longest = m;
      if (new Date(c.finishedAt).getFullYear() === SEASON) season++;
      pois += c.poiCount != null ? c.poiCount : (c.pois || []).length;
      const lv = c.answers && c.answers.level && c.answers.level.status === "answered" ? parseInt(String(c.answers.level.value).replace(/\D/g, ""), 10) : 0;
      if (lv > 0) { levelSum += lv; levelN++; }
      // The week starts Monday and stops at the month's end, so a week can never beat its month.
      const w = new Date(c.finishedAt); w.setHours(0, 0, 0, 0); w.setDate(w.getDate() - ((w.getDay() + 6) % 7));
      const wk = `${dayKey(w.getTime())}|${monthKey(c.finishedAt)}`;
      perWeek.set(wk, (perWeek.get(wk) || 0) + 1);
      perDay.set(dayKey(c.finishedAt), (perDay.get(dayKey(c.finishedAt)) || 0) + 1);
      perMonth.set(monthKey(c.finishedAt), (perMonth.get(monthKey(c.finishedAt)) || 0) + 1);
    }
    // streak: days in a row with at least one trail, counting back from today (or yesterday, if none yet today)
    let streak = 0;
    const d = new Date(now);
    if (!perDay.has(dayKey(d.getTime()))) d.setDate(d.getDate() - 1);
    while (perDay.has(dayKey(d.getTime()))) { streak++; d.setDate(d.getDate() - 1); }
    return {
      trails: done.length, season, miles: Math.round(miles * 100) / 100, longest: Math.round(longest * 100) / 100,
      bestDay: Math.max(0, ...perDay.values()), bestWeek: Math.max(0, ...perWeek.values()), pois, avgLevel: levelN ? Math.round((levelSum / levelN) * 10) / 10 : 0, bestMonth: Math.max(0, ...perMonth.values()), streak,
    };
  }

  /** Makes a scout's numbers agree with each other (a day can't beat its week, a week its month, a month the total...). Used on every scout shown. */
  function sane(s) {
    const o = { ...s };
    const n = (k) => Math.max(0, Number(o[k]) || 0);
    o.trails = n("trails"); o.season = Math.min(n("season"), o.trails);
    o.bestMonth = Math.min(n("bestMonth"), o.trails); o.bestWeek = Math.min(n("bestWeek"), o.bestMonth); o.bestDay = Math.min(n("bestDay"), o.bestWeek);
    o.streak = Math.min(n("streak"), o.trails);
    for (const k of ["pois", "miles", "longest", "avgLevel"]) o[k] = n(k);   // a missing number counts as 0, never "undefined"
    if (n("miles") > 0 && n("longest") > n("miles")) o.longest = n("miles");
    return o;
  }

  const TABS = [
    { id: "day", label: "Highest daily\nperformer", field: "bestDay", unit: "trails" },
    { id: "week", label: "Highest weekly\nperformer", field: "bestWeek", unit: "trails" },
    { id: "month", label: "Highest monthly\nperformer", field: "bestMonth", unit: "trails" },
    { id: "longest", label: "Longest trail\nlength", field: "longest", unit: "mi" },
    { id: "pois", label: "Most POIs\nfound", field: "pois", unit: "POIs" },
    { id: "tough", label: "Toughest terrain\novercome", field: "avgLevel", unit: "level" },
  ];
  /** Rows for one tab: highest first, ties broken by name, scouts with 0 left out. Adds rank. */
  function rank(scouts, field, all) {   // all = also list scouts who have no score yet (zero), at the bottom
    const v = (s) => Number(s[field]) || 0;   // missing or broken numbers count as 0
    const rows = (scouts || []).filter((s) => s.username && (all || v(s) > 0))
      .sort((a, b) => v(b) - v(a) || String(a.username).localeCompare(String(b.username)));
    const scored = rows.filter((s) => v(s) > 0);
    const ranked = scored.map((s, i) => ({ ...s, rank: i > 0 && v(scored[i - 1]) === v(s) ? null : i + 1 }))
      .map((s, i, arr) => ({ ...s, rank: s.rank || arr[i - 1].rank }));
    return ranked.concat(rows.filter((s) => !(v(s) > 0)).map((s) => ({ ...s, rank: 0 })));   // no score yet: listed, not ranked
  }

  /**
   * Which categories did this scout just move up in, into the top three?
   * prev = { tabId: rank } saved last time ({} the first time: nothing to compare yet).
   * Returns { ups: [{ tab, from, to }], now: { tabId: rank or 0 } }.
   */
  function rankUps(prev, scouts, uid) {
    prev = prev || {};
    const now = {}, ups = [];
    for (const t of TABS) {
      const me = rank(scouts, t.field).find((s) => s.id === uid);
      now[t.id] = me ? me.rank : 0;
      if (t.id in prev && prev[t.id] >= 1 && now[t.id] >= 1 && now[t.id] <= 3 && now[t.id] < prev[t.id]) ups.push({ tab: t.id, from: prev[t.id], to: now[t.id] });
    }
    return { ups, now };
  }

  // ---------- Firestore plumbing ----------
  const enc = (v) => (typeof v === "number" ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : { stringValue: String(v) });
  const toFields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enc(v)]));
  const fromDoc = (d) => {
    const o = {};
    for (const [k, v] of Object.entries((d && d.fields) || {})) o[k] = "integerValue" in v ? Number(v.integerValue) : "doubleValue" in v ? v.doubleValue : v.stringValue;
    return o;
  };
  const base = () => `https://firestore.googleapis.com/v1/projects/${cfg().projectId}/databases/(default)/documents`;
  const authErr = (m) => Object.assign(new Error(m || "Sign-in expired. Sign in again and retry."), { code: "AUTH" });
  const net = async (url, opts) => { try { return await fetch(url, opts); } catch (e) { throw Object.assign(new Error("Device is offline. Try again when you have signal."), { code: "OFFLINE" }); } };

  const saved = () => { try { return JSON.parse(get(AUTH) || "null"); } catch (e) { return null; } };
  const signedIn = () => { const a = saved(); return !!(a && a.uid && a.refreshToken); };
  const signOut = () => del(AUTH);
  const uid = () => (saved() || {}).uid || "";

  /** Trade the Google sign-in the app already has for a Firebase sign-in. */
  async function signIn(googleToken) {
    if (!ready()) throw new Error("The Hall of Scouts isn't set up yet.");
    if (!googleToken) throw authErr();
    const res = await net(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${cfg().apiKey}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ postBody: `access_token=${googleToken}&providerId=google.com`, requestUri: location.origin || "http://localhost", returnSecureToken: true, returnIdpCredential: true }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.idToken) throw new Error("Couldn't sign in to the Hall of Scouts.");
    set(AUTH, JSON.stringify({ idToken: j.idToken, refreshToken: j.refreshToken, uid: j.localId, exp: Date.now() + Number(j.expiresIn || 3600) * 1000 }));
    return j.localId;
  }

  async function idToken() {
    const a = saved();
    if (!a) throw authErr();
    if (a.exp > Date.now() + 60000) return a.idToken;
    const res = await net(`https://securetoken.googleapis.com/v1/token?key=${cfg().apiKey}`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(a.refreshToken)}`,
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.id_token) { del(AUTH); throw authErr(); }
    set(AUTH, JSON.stringify({ idToken: j.id_token, refreshToken: j.refresh_token || a.refreshToken, uid: j.user_id || a.uid, exp: Date.now() + Number(j.expires_in || 3600) * 1000 }));
    return j.id_token;
  }

  async function api(path, opts = {}) {
    const res = await net(`${base()}/${path}`, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${await idToken()}`, "Content-Type": "application/json" } });
    if (res.status === 401) { del(AUTH); throw authErr(); }
    return res;
  }

  const NAME_OK = /^[A-Za-z0-9_]{3,16}$/;
  const nameProblem = (n) => NAME_OK.test(n || "") ? "" : "Use 3 to 16 letters, numbers or underscores.";

  /** This scout's saved profile ({ username, ...numbers }) or null if they haven't picked a name yet. */
  async function me() {
    const res = await api(`scouts/${uid()}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("Couldn't reach the Hall of Scouts.");
    const p = fromDoc(await res.json());
    return p.username ? p : null;
  }

  /** Claim a username (each is unique, case doesn't matter). Returns "" on success, or the reason. */
  async function claim(name) {
    const bad = nameProblem(name);
    if (bad) return bad;
    const lower = name.toLowerCase();
    const res = await api(`usernames/${lower}?currentDocument.exists=false`, { method: "PATCH", body: JSON.stringify({ fields: toFields({ uid: uid(), name }) }) });
    if ([400, 403, 409, 412].includes(res.status)) {
      // already there: fine if it is already this scout's own name (a retry), otherwise it's someone else's
      const own = await api(`usernames/${lower}`).catch(() => null);
      if (own && own.ok && fromDoc(await own.json()).uid === uid()) return "";
      return "That name is taken. Try another.";
    }
    if (!res.ok) return "Couldn't save the name. Try again.";
    return "";
  }

  /** Send this scout's numbers (needs a username). */
  async function push(username, stats) {
    const body = { fields: toFields({ username, ...stats, updatedAt: Date.now() }) };
    const res = await api(`scouts/${uid()}`, { method: "PATCH", body: JSON.stringify(body) });
    if (!res.ok) throw new Error("Couldn't send your numbers to the Hall of Scouts.");
  }

  /** Everyone on the team. */
  async function list() {
    const out = [];
    let token = "";
    for (let i = 0; i < 5; i++) {
      const res = await api(`scouts?pageSize=300${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
      if (!res.ok) throw new Error("Couldn't load the Hall of Scouts.");
      const j = await res.json();
      for (const d of j.documents || []) out.push({ ...sane(fromDoc(d)), id: String(d.name || "").split("/").pop() });
      token = j.nextPageToken || "";
      if (!token) break;
    }
    return out;
  }

  (root.TN = root.TN || {}).board = { SEASON, TABS, ready, computeStats, sane, rank, rankUps, signIn, signedIn, signOut, uid, idToken, me, claim, push, list, nameProblem, api, fromDoc, toFields };
})(typeof self !== "undefined" ? self : globalThis);
