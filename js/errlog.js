// © 2026–2027 Scout Smarter LLC. All rights reserved.
// A quiet log of what went wrong on this phone (time + what failed). Scouts never see it.
// It rides along with "Report bug" and goes to the support address after a sync. No trail data, no personal info.
(function (root) {
  "use strict";
  const KEY = "tn-errlog", MAX = 80;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch (e) { return []; } };
  const write = (l) => { try { localStorage.setItem(KEY, JSON.stringify(l.slice(-MAX))); } catch (e) { /* storage full: skip */ } };
  const clean = (s) => String(s || "").replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]").replace(/\d{7,}/g, "[number]").replace(/[A-Za-z0-9_-]{25,}/g, "[id]").slice(0, 200);

  function add(where, e) {
    const l = read();
    l.push({ at: Date.now(), where: String(where).slice(0, 30), what: clean((e && (e.code ? `${e.code}: ` : "") + e.message) || e) });
    write(l);
  }
  const list = read;
  const clear = () => { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } };
  function text() {
    return read().map((x) => `${new Date(x.at).toISOString()} ${x.where}: ${x.what}`).join("\n");
  }

  /** What the support team needs to tell one phone from another. Nothing precise: no location, no coordinates. */
  async function context(extra) {
    const c = {};
    const ls = (k) => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
    const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
    c.scout = ls("tn-board-name") || "none chosen";
    c.account = ls("tn-google-email") || "not signed in";
    c.signedIn = !!ls("tn-google-linked");
    const ios = ua.match(/OS (\d+)[_.](\d+)/);
    const and = ua.match(/Android (\d+(\.\d+)?)/);
    c.os = /iPhone|iPad/.test(ua) ? `iOS ${ios ? ios[1] + "." + ios[2] : "?"}` : and ? `Android ${and[1]}` : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : "unknown";
    c.device = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : and ? ((ua.match(/;\s*([^;)]+)\s+Build/) || [])[1] || "Android phone") : "computer";
    const br = ua.match(/(CriOS|FxiOS|EdgiOS|Edg|Chrome|Firefox)\/([\d.]+)/) || ua.match(/Version\/([\d.]+).*Safari/);
    c.browser = br ? (br[2] ? `${br[1]} ${br[2].split(".")[0]}` : `Safari ${br[1].split(".")[0]}`) : "unknown";
    try { c.installed = (matchMedia("(display-mode: standalone)").matches || navigator.standalone) ? "installed app" : "in a browser"; } catch (e) { c.installed = "unknown"; }
    c.online = (typeof navigator !== "undefined" && navigator.onLine) ? "online" : "offline";
    const cn = typeof navigator !== "undefined" && navigator.connection;
    c.connection = cn ? [cn.type, cn.effectiveType].filter(Boolean).join(" / ") || "unknown" : "not reported by this phone";
    try {
      if (navigator.getBattery) { const b = await navigator.getBattery(); c.battery = `${Math.round(b.level * 100)}%${b.charging ? " (charging)" : ""}`; }
      else c.battery = "not reported by this phone";
    } catch (e) { c.battery = "not reported by this phone"; }
    c.lowPower = "not reported by this phone";
    try {
      if (navigator.storage && navigator.storage.estimate) { const s = await navigator.storage.estimate(); c.freeStorage = s.quota ? `${Math.max(0, Math.round((s.quota - (s.usage || 0)) / 1048576))} MB free for the app` : "unknown"; }
      else c.freeStorage = "unknown";
    } catch (e) { c.freeStorage = "unknown"; }
    return Object.assign(c, extra || {});
  }

  /** Send the log to the support relay (if one is set up), then clear it. Quiet: never bothers the scout. */
  async function send(version, extra) {
    const url = (root.TN.config || {}).SUPPORT_URL;
    const l = read();
    if (!url || !l.length || (typeof navigator !== "undefined" && !navigator.onLine)) return false;
    try {
      const ctx = await context(typeof extra === "function" ? extra() : extra);
      await fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ key: (root.TN.config || {}).SUPPORT_KEY || "", version, context: ctx, entries: l.map((x) => ({ at: new Date(x.at).toISOString(), where: x.where, what: x.what })) }) });
      write(read().slice(l.length));   // keep anything logged while sending
      return true;
    } catch (e) { return false; }
  }

  /** A bug report the scout wrote (the form). Sends the same phone details as the quiet log, plus their words. Needs signal. Returns true if it went out. */
  async function sendReport(version, kind, description, extra) {
    const url = (root.TN.config || {}).SUPPORT_URL;
    if (!url || (typeof navigator !== "undefined" && !navigator.onLine)) return false;
    try {
      const ctx = await context(typeof extra === "function" ? extra() : extra);
      const at = new Date().toISOString();
      const entries = [{ at, where: "bug-report", what: `[${kind}] ${description}` }].concat(read().slice(-20).map((x) => ({ at: new Date(x.at).toISOString(), where: x.where, what: x.what })));
      await fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ key: (root.TN.config || {}).SUPPORT_KEY || "", version, context: ctx, entries, report: { kind, description, at } }) });
      return true;
    } catch (e) { return false; }
  }

  if (typeof window !== "undefined") {
    window.addEventListener("error", (ev) => add("error", ev.message));
    window.addEventListener("unhandledrejection", (ev) => add("promise", ev.reason));
  }
  (root.TN = root.TN || {}).errlog = { add, list, clear, text, send, sendReport };
})(self);
