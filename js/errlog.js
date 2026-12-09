// © 2026 Jacob Scott. All rights reserved.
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

  /** Send the log to the support relay (if one is set up), then clear it. Quiet: never bothers the scout. */
  async function send(version) {
    const url = (root.TN.config || {}).SUPPORT_URL;
    const l = read();
    if (!url || !l.length || (typeof navigator !== "undefined" && !navigator.onLine)) return false;
    try {
      await fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ version, entries: l.map((x) => ({ at: new Date(x.at).toISOString(), where: x.where, what: x.what })) }) });
      write(read().slice(l.length));   // keep anything logged while sending
      return true;
    } catch (e) { return false; }
  }

  if (typeof window !== "undefined") {
    window.addEventListener("error", (ev) => add("error", ev.message));
    window.addEventListener("unhandledrejection", (ev) => add("promise", ev.reason));
  }
  (root.TN = root.TN || {}).errlog = { add, list, clear, text, send };
})(self);
