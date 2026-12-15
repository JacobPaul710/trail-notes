"use strict";
// Accounts: everyone who uses the online parts (Hall, Plan a trip, Nearby scouts) registers once: first and last name, and agrees to the terms.
// Firestore: accounts/{uid} = first, last, email, status ("active" | "suspended" | "removed"), termsAt, termsVersion, createdAt.
// The database rules only let an active account read the map, the Hall and the plans; a manager can change status (Suspend / Remove).
(function (root) {
  const B = () => root.TN.board;
  const KEY = "tn-account";
  const TERMS_VERSION = "2026-12-13";
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } };
  const keep = (o) => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) { /* ignore */ } };

  /** What this device last knew about this account ({ uid, status, first, last }), for use with no signal. */
  const cached = () => read();
  const forget = () => keep(null);

  /** Look up this scout's account. Returns { state: "none" | "active" | "suspended" | "removed", account }. */
  async function check() {
    const res = await B().api(`accounts/${B().uid()}`);
    if (res.status === 404) { keep(null); return { state: "none", account: null }; }
    if (!res.ok) {
      let why = ""; try { const j = await res.json(); why = String((j.error && (j.error.status || j.error.message)) || "").slice(0, 60); } catch (e) { /* ignore */ }
      const err = new Error(`Couldn't check your account (error ${res.status}${why ? `: ${why}` : ""}). Try again.`);
      if (res.status === 401) err.code = "AUTH";   // the sign-in ran out: ask for it again instead of showing an error
      throw err;
    }
    const a = B().fromDoc(await res.json());
    const state = a.status === "suspended" || a.status === "removed" ? a.status : "active";
    keep({ uid: B().uid(), status: state, first: a.first || "", last: a.last || "", at: Date.now() });
    return { state, account: a };
  }

  /** Delete your own account record (Admin > Delete this account, for starting over). Only an ACTIVE account can, so a suspended or removed one can't clear itself and sign up again. */
  async function removeMine() {
    if (!B().signedIn()) throw new Error("Sign in with Google first.");
    // The Hall name, the Hall entry and the Nearby entry go with the account, so starting over really starts from nothing. (They need the account to still exist, so they go first.)
    const uid = B().uid();
    const why = async (res, path) => { let m = ""; try { const j = await res.json(); m = String((j.error && (j.error.message || j.error.status)) || "").slice(0, 80); } catch (e) { /* ignore */ } return new Error(`Couldn't delete ${path.split("/")[0]} (error ${res.status}${m ? `: ${m}` : ""}).${res.status === 403 ? " The database rules refused it." : ""}`); };
    // Your own account first: if it is already gone there is nothing to delete here, only this phone to clear.
    const own = await B().api(`accounts/${uid}`);
    if (own.status === 404) { forget(); return; }
    if (!own.ok) throw await why(own, "accounts");
    // Look before each delete: deleting a document that isn't there is refused by the rules, and there is nothing to delete anyway.
    const gone = async (path) => {
      const look = await B().api(path);
      if (look.status === 404) return;
      if (!look.ok) throw await why(look, path);
      const r = await B().api(path, { method: "DELETE" });
      if (!r.ok && r.status !== 404) throw await why(r, path);
    };
    const mine = await B().me().catch(() => null);
    if (mine && mine.username) {
      // Release the name only if it is really yours. A name that belongs to someone else, or that the rules won't let go of, never stops you starting over.
      try {
        const path = `usernames/${String(mine.username).toLowerCase()}`, look = await B().api(path);
        if (look.ok && B().fromDoc(await look.json()).uid === uid) { const r = await B().api(path, { method: "DELETE" }); if (!r.ok && root.TN.errlog) root.TN.errlog.add("delete-username", new Error(`status ${r.status}`)); }
      } catch (e) { if (e && e.code === "AUTH") throw e; }
    }
    await gone(`scouts/${uid}`); await gone(`nearbyContact/${uid}`); await gone(`nearby/${uid}`);
    const res = await B().api(`accounts/${uid}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw await why(res, "accounts");
    forget();
  }

  const nameProblem = (n) => (String(n || "").trim().length >= 1 && String(n).trim().length <= 40 ? "" : "Enter your first and last name.");

  /** Phone as digits with a leading +. A 10-digit US number gets +1. Returns "" when it isn't a usable number. */
  function normalizePhone(v) {
    const raw = String(v || "").trim(), d = raw.replace(/\D/g, "");
    if (raw.startsWith("+")) return d.length >= 8 && d.length <= 15 ? "+" + d : "";
    if (d.length === 10) return "+1" + d;
    if (d.length === 11 && d[0] === "1") return "+" + d;
    return "";
  }
  const phoneProblem = (v) => (normalizePhone(v) ? "" : "Enter a phone number we can reach you at.");

  /** Create the account. Returns "" on success, or the reason. */
  async function register({ first, last, email, phone }) {
    if (nameProblem(first) || nameProblem(last)) return "Enter your first and last name.";
    if (phoneProblem(phone)) return phoneProblem(phone);
    const now = Date.now();
    const fields = B().toFields({ first: first.trim(), last: last.trim(), email: String(email || "").toLowerCase(), phone: normalizePhone(phone), status: "active", termsAt: now, termsVersion: TERMS_VERSION, createdAt: now });
    const res = await B().api(`accounts/${B().uid()}?currentDocument.exists=false`, { method: "PATCH", body: JSON.stringify({ fields }) });
    if (res.status === 409 || res.status === 412) return "";   // already created (a retry)
    if (!res.ok) return "Couldn't create your account. Try again.";
    keep({ uid: B().uid(), status: "active", first: first.trim(), last: last.trim(), at: now });
    return "";
  }

  /** Managers: everyone who has registered. */
  async function list() {
    const out = [];
    let token = "";
    for (let i = 0; i < 10; i++) {
      const res = await B().api(`accounts?pageSize=300${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
      if (!res.ok) throw new Error("Couldn't load accounts.");
      const j = await res.json();
      for (const d of j.documents || []) out.push({ ...B().fromDoc(d), id: String(d.name || "").split("/").pop() });
      token = j.nextPageToken || "";
      if (!token) break;
    }
    return out;
  }

  /** Managers: Suspend (reversible), Restore, or Remove (locks the account out for good). */
  async function setStatus(uid, status) {
    if (!["active", "suspended", "removed"].includes(status)) throw new Error("Unknown status.");
    const res = await B().api(`accounts/${uid}?updateMask.fieldPaths=status&updateMask.fieldPaths=statusAt&currentDocument.exists=true`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields({ status, statusAt: Date.now() }) }) });
    if (!res.ok) throw new Error("Couldn't change that account. Try again.");
  }


  // ---- Activity: last opened, app version, and minutes the app has been showing on screen. Managers see it in Manage accounts; the Terms and Privacy Policy say so. ----
  const ACT = "tn-active-ms", TOUCH = "tn-touch-at";
  let shownSince = 0;
  const num = (k) => { try { return Number(localStorage.getItem(k) || 0) || 0; } catch (e) { return 0; } };
  const put = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) { /* ignore */ } };
  /** Count time while the app is on screen. Call once at start; it listens for the screen going away and coming back. */
  function trackActive(doc) {
    const visible = () => doc.visibilityState === "visible";
    shownSince = visible() ? Date.now() : 0;
    doc.addEventListener("visibilitychange", () => {
      if (visible()) { shownSince = Date.now(); return; }
      if (shownSince) { put(ACT, num(ACT) + (Date.now() - shownSince)); shownSince = 0; }
    });
  }
  /** Whole minutes not yet sent. */
  const pendingMinutes = () => Math.floor((num(ACT) + (shownSince ? Date.now() - shownSince : 0)) / 60000);
  /** Send last opened, version and minutes. Quiet; does nothing unless they have an active account and signal. */
  async function touch(version, force) {
    const c = read();
    if (!c || c.status !== "active" || !B().signedIn() || !navigator.onLine) return false;
    if (!force && Date.now() - num(TOUCH) < 5 * 60000) return false;
    try {
      const r = await check();
      if (r.state !== "active") return false;
      const mins = pendingMinutes();
      const total = (Number(r.account.activeMinutes) || 0) + mins;
      const res = await B().api(`accounts/${B().uid()}?updateMask.fieldPaths=lastOpenAt&updateMask.fieldPaths=appVersion&updateMask.fieldPaths=activeMinutes&currentDocument.exists=true`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields({ lastOpenAt: Date.now(), appVersion: String(version || "").slice(0, 20), activeMinutes: total }) }) });
      if (!res.ok) return false;
      put(ACT, Math.max(0, num(ACT) + (shownSince ? Date.now() - shownSince : 0) - mins * 60000)); if (shownSince) shownSince = Date.now();
      put(TOUCH, Date.now());
      return true;
    } catch (e) { return false; }
  }
  /** "Online" for managers: the app has the screen open. While it is open it tells the database every 45 seconds; closed or hidden, it says 0. */
  let beatT = 0;
  async function beat(on) {
    const c = read();
    if (!c || c.status !== "active" || !B().signedIn() || !navigator.onLine) return;
    try { await B().api(`accounts/${B().uid()}?updateMask.fieldPaths=seenAt&currentDocument.exists=true`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields({ seenAt: on ? Date.now() : 0 }) }) }); } catch (e) { /* quiet */ }
  }
  function trackPresence(doc) {
    const sync = () => {
      clearInterval(beatT);
      if (doc.visibilityState === "visible") { beat(true); beatT = setInterval(() => beat(true), 45000); }
      else beat(false);
    };
    doc.addEventListener("visibilitychange", sync);
    sync();
  }
  const isOnline = (a) => !!a && Number(a.seenAt) > 0 && Date.now() - Number(a.seenAt) < 100000;
  const pad = (n) => String(n).padStart(2, "0");
  /** "Last opened 12-13-2026 · v0.74.0 · 4 h 20 min total" */
  function activityText(a) {
    if (!a || !a.lastOpenAt) return "Not opened since sign-up";
    const d = new Date(a.lastOpenAt), m = Number(a.activeMinutes) || 0;
    const t = m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
    return `Last opened ${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${d.getFullYear()} · ${a.appVersion ? "v" + a.appVersion : "version unknown"} · ${t} total`;
  }

  const blockedText = (state) => state === "removed" ? "This account has been removed. Contact support if you think this is a mistake."
    : "This account is suspended. Contact support if you think this is a mistake.";

  (root.TN = root.TN || {}).account = { TERMS_VERSION, cached, check, register, removeMine, phoneProblem, list, setStatus, nameProblem, blockedText, forget, trackActive, trackPresence, isOnline, touch, activityText };
})(self);
