"use strict";
// Trail credits. The first FREE trails cost nothing; after that each completed trail uses one credit. Credits come in packs.
//   left = FREE + bought - counted.   Once left drops to -GRACE, new trails can't be started until a pack is bought.
// "Counted" is the larger of two numbers: finished trails on this phone, and the server's add-only ledger (so wiping the phone can't reset it).
// "Bought" comes from an allowance the server signs (ECDSA P-256). The phone checks the signature, so editing the number breaks it.
// Billing stays OFF (config BILLING.ON) until the Cloudflare Worker and Stripe are set up. Admin has a demo preview.
(function (root) {
  const cfgAll = () => (root.TN && root.TN.config) || {};
  const cfg = () => cfgAll().BILLING || {};
  const LKEY = "tn-credits", SENT = "tn-ledger-sent", DEMO = "tn-billing-demo", DEMO_BOUGHT = "tn-billing-demo-bought";
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } } };
  const readJson = (k, d) => { try { return JSON.parse(ls.get(k) || "null") || d; } catch (e) { return d; } };

  const FREE = () => (Number.isFinite(cfg().FREE) ? cfg().FREE : 10);
  const GRACE = () => (Number.isFinite(cfg().GRACE) ? cfg().GRACE : 3);
  const packs = () => cfg().PACKS || [];
  const demo = () => ls.get(DEMO) === "1";
  /** Billing is live when switched on in config, or previewing in demo mode. */
  const on = () => !!cfg().ON || demo();

  /** Does this finished card use a credit? Only trails marked Completed count (a "not completed" over 0.55 miles is logged as Completed already). Demo trails never count. */
  const counts = (c) => !!c && c.status === "done" && !String(c.area || "").startsWith("demo") && !c.demo;
  const ledgerKey = (c) => `${c.area || "a"}_${c.number}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
  const localCount = (cards) => new Set((cards || []).filter(counts).map(ledgerKey)).size;

  let mem = { bought: 0, serverCounted: 0, uid: "" };

  /** Pure math: what the chip and the gate use. */
  function summarize({ cards, bought, serverCounted, free, grace }) {
    const f = free == null ? FREE() : free, g = grace == null ? GRACE() : grace;
    const counted = Math.max(localCount(cards), serverCounted || 0);
    const left = f + (bought || 0) - counted;
    return { free: f, bought: bought || 0, counted, left, grace: g, canStart: left > -g, inGrace: left <= 0 && left > -g, low: left <= 2 };
  }
  const state = (cards) => summarize({ cards, bought: demo() ? Number(ls.get(DEMO_BOUGHT) || 0) : mem.bought, serverCounted: mem.serverCounted });

  /** The words on the chip. */
  function chipText(s) {
    if (s.left > 0) return `${s.left} trail ${s.left === 1 ? "credit" : "credits"} left`;
    return s.canStart ? "0 trail credits left" : "Out of trail credits";
  }

  const b64 = (str) => Uint8Array.from(atob(str.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
  /** Checks the server's signature on an allowance ({ payload: "<json text>", sig: "<base64>" }). Returns the parsed payload or null. */
  async function verify(allowance, uid, publicJwk, now) {
    try {
      if (!allowance || !allowance.payload || !allowance.sig || !publicJwk) return null;
      const subtle = root.crypto && root.crypto.subtle;
      const key = await subtle.importKey("jwk", publicJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      const ok = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64(allowance.sig), new TextEncoder().encode(allowance.payload));
      if (!ok) return null;
      const p = JSON.parse(allowance.payload);
      if (p.uid !== uid || !(p.exp > (now || Date.now()))) return null;
      return { bought: Math.max(0, Number(p.bought) || 0), counted: Math.max(0, Number(p.counted) || 0) };
    } catch (e) { return null; }
  }

  /** Load what this phone last saved and check its signature. Call once at start, and after a fetch. */
  async function init(uid) {
    mem = { bought: 0, serverCounted: 0, uid: uid || "" };
    const saved = readJson(LKEY, null);
    if (!saved) return mem;
    const v = await verify(saved.allowance, uid || saved.uid, cfg().PUBLIC_KEY, Date.now());
    if (v) { mem.bought = v.bought; mem.serverCounted = v.counted; }
    return mem;
  }

  /** Ask the server for a fresh signed allowance (needs signal, an account and the Worker). Quiet on failure. */
  async function refresh(idToken, uid) {
    const url = cfg().WORKER_URL;
    if (!cfg().ON || !url || !idToken || !navigator.onLine) return false;
    try {
      const res = await fetch(`${url}/allowance`, { headers: { Authorization: `Bearer ${idToken}` } });
      if (!res.ok) return false;
      const a = await res.json();
      if (!(await verify(a, uid, cfg().PUBLIC_KEY, Date.now()))) return false;
      ls.set(LKEY, JSON.stringify({ uid, allowance: a, at: Date.now() }));
      await init(uid);
      return true;
    } catch (e) { return false; }
  }

  const dollars = (cents) => { const d = cents / 100; return `$${Number.isInteger(d) ? d : d.toFixed(2)}`; };
  /** Add up an order: qty is { packId: howMany }. Returns { trails, cents, price, lines: ["1 x 100 trails", ...] }. */
  function orderSummary(packList, qty) {
    let trails = 0, cents = 0; const lines = [];
    for (const p of packList || []) {
      const n = Math.max(0, Math.floor(Number((qty || {})[p.id]) || 0));
      if (!n) continue;
      trails += n * p.trails; cents += n * (p.cents || 0); lines.push(`${n} × ${p.trails}`);
    }
    return { trails, cents, price: dollars(cents), lines };
  }

  const minCents = () => (Number.isFinite(cfg().MIN_CENTS) ? cfg().MIN_CENTS : 0);
  /** How many cents short of the minimum order (0 when it's enough). */
  const shortBy = (order, min) => Math.max(0, (min == null ? minCents() : min) - ((order && order.cents) || 0));

  /** Start a Stripe checkout for an order ({ packId: howMany }). Returns the page to send the scout to. */
  async function checkout(items, idToken) {
    const url = cfg().WORKER_URL;
    if (!url) throw new Error("Payments aren't set up yet.");
    const res = await fetch(`${url}/checkout`, { method: "POST", headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ items, returnTo: root.location ? root.location.origin + root.location.pathname : "" }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.url) throw new Error(j.error || "Couldn't start the payment. Try again.");
    return j.url;
  }

  /** Demo only: pretend to buy a pack so the chip and buy screen can be previewed. */
  function demoBuy(trails) { ls.set(DEMO_BOUGHT, String(Number(ls.get(DEMO_BOUGHT) || 0) + trails)); }
  function setDemo(v) { ls.set(DEMO, v ? "1" : "0"); if (!v) ls.set(DEMO_BOUGHT, "0"); }

  /** Add finished trails to the server's add-only ledger. `api` is the Firebase helper, `uid` this scout. Trails that are already there are skipped. */
  async function flushLedger(cards, api, uid) {
    if (!cfg().ON || !uid || !navigator.onLine) return 0;
    const sent = new Set(readJson(SENT, []));
    let n = 0;
    for (const c of (cards || []).filter(counts)) {
      const k = ledgerKey(c);
      if (sent.has(k)) continue;
      try {
        const res = await api(`ledger/${uid}/trails/${k}?currentDocument.exists=false`, { method: "PATCH", body: JSON.stringify({ fields: { area: { stringValue: String(c.area || "") }, number: { integerValue: String(c.number) }, at: { integerValue: String(Date.now()) } } }) });
        if (res.ok || res.status === 409 || res.status === 412) { sent.add(k); n++; }
        else if (res.status === 401 || res.status === 403) break;   // not signed in or not an active account: try again later
      } catch (e) { break; }
    }
    ls.set(SENT, JSON.stringify([...sent]));
    return n;
  }

  (root.TN = root.TN || {}).billing = { on, demo, setDemo, demoBuy, counts, ledgerKey, localCount, summarize, orderSummary, shortBy, dollars, minCents, state, chipText, verify, init, refresh, checkout, flushLedger, packs, FREE, GRACE };
})(self);
