// Trail Notes payments Worker (Cloudflare Workers, free plan). NOT yet run against live Stripe: test with Stripe's test mode first.
//   GET  /allowance  -> credits the scout has bought + the server's trail count, signed so the phone can trust it offline
//   POST /checkout   -> starts a Stripe Checkout for a pack, returns { url }
//   POST /webhook    -> Stripe tells us a payment went through; we add the credits (once per payment)
// Secrets (wrangler secret put ...): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SIGNING_KEY (private JWK from make-keys.js).
// Plain vars (wrangler.toml): FIREBASE_API_KEY, FIREBASE_PROJECT, ALLOWED_ORIGIN.   KV namespace binding: CREDITS.

const PACKS = {   // keep in step with BILLING.PACKS in js/config.js
  p1: { trails: 1, cents: 200 },
  p10: { trails: 10, cents: 2000 },
  p50: { trails: 50, cents: 10000 },
  p100: { trails: 100, cents: 20000 },
};
const ALLOWANCE_DAYS = 30;
const MIN_CENTS = 1000;   // smallest order ($10); keep in step with BILLING.MIN_CENTS

const json = (env, body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(env) } });
const cors = (env) => ({ "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", Vary: "Origin" });

/** Who is this? Asks Google to check the Firebase sign-in token. Returns { uid, email } or null. */
async function who(env, idToken) {
  if (!idToken) return null;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken }) });
  if (!r.ok) return null;
  const u = ((await r.json()).users || [])[0];
  return u && u.emailVerified ? { uid: u.localId, email: u.email } : null;
}
const fs = (env) => `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT}/databases/(default)/documents`;

/** The scout's account must exist and be active (the database rules enforce this too, since we read with the scout's own token). */
async function activeAccount(env, uid, idToken) {
  const r = await fetch(`${fs(env)}/accounts/${uid}`, { headers: { Authorization: `Bearer ${idToken}` } });
  if (!r.ok) return false;
  const d = await r.json();
  return !!d.fields && d.fields.status && d.fields.status.stringValue === "active";
}
/** How many trails the scout's add-only ledger holds (read with the scout's own token). */
async function ledgerCount(env, uid, idToken) {
  const r = await fetch(`${fs(env)}/ledger/${uid}:runAggregationQuery`, {
    method: "POST", headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: "trails" }] }, aggregations: [{ alias: "n", count: {} }] } }),
  });
  if (!r.ok) return 0;
  const j = await r.json();
  const f = j[0] && j[0].result && j[0].result.aggregateFields && j[0].result.aggregateFields.n;
  return f ? Number(f.integerValue || 0) : 0;
}

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function sign(env, payload) {
  const key = await crypto.subtle.importKey("jwk", JSON.parse(env.SIGNING_KEY), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(payload)));
}

async function allowance(env, req) {
  const idToken = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const me = await who(env, idToken);
  if (!me) return json(env, { error: "Sign in again." }, 401);
  if (!(await activeAccount(env, me.uid, idToken))) return json(env, { error: "Account not active." }, 403);
  const bought = Number((await env.CREDITS.get(`bought:${me.uid}`)) || 0);
  const counted = await ledgerCount(env, me.uid, idToken);
  const payload = JSON.stringify({ uid: me.uid, bought, counted, at: Date.now(), exp: Date.now() + ALLOWANCE_DAYS * 86400000 });
  return json(env, { payload, sig: await sign(env, payload) });
}

async function checkout(env, req) {
  const idToken = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const me = await who(env, idToken);
  if (!me) return json(env, { error: "Sign in again." }, 401);
  if (!(await activeAccount(env, me.uid, idToken))) return json(env, { error: "Account not active." }, 403);
  const body = await req.json().catch(() => ({}));
  // items = { packId: howMany }, e.g. { p100: 1, p50: 3 }. Each count is 1 to 20; every line is priced here, never by the app.
  const items = Object.entries(body.items || {}).filter(([id, n]) => PACKS[id] && Number.isInteger(n) && n >= 1 && n <= 20);
  if (!items.length) return json(env, { error: "Pick at least one pack." }, 400);
  const trails = items.reduce((t, [id, n]) => t + PACKS[id].trails * n, 0);
  if (items.reduce((c, [id, n]) => c + PACKS[id].cents * n, 0) < MIN_CENTS) return json(env, { error: "The minimum order is $10." }, 400);
  const back = String(body.returnTo || "");
  if (!back.startsWith(env.ALLOWED_ORIGIN)) return json(env, { error: "Bad return address." }, 400);
  const f = new URLSearchParams({ mode: "payment", success_url: `${back}?paid=1`, cancel_url: back, client_reference_id: me.uid, "metadata[uid]": me.uid, "metadata[trails]": String(trails), customer_email: me.email });
  items.forEach(([id, n], k) => {
    f.set(`line_items[${k}][quantity]`, String(n)); f.set(`line_items[${k}][price_data][currency]`, "usd");
    f.set(`line_items[${k}][price_data][unit_amount]`, String(PACKS[id].cents)); f.set(`line_items[${k}][price_data][product_data][name]`, `Trail credits (${PACKS[id].trails} ${PACKS[id].trails === 1 ? "trail" : "trails"})`);
  });
  const r = await fetch("https://api.stripe.com/v1/checkout/sessions", { method: "POST", headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" }, body: f });
  const s = await r.json();
  if (!r.ok || !s.url) return json(env, { error: "Couldn't start the payment." }, 502);
  return json(env, { url: s.url });
}

/** Stripe signs each webhook: HMAC-SHA256 of "<timestamp>.<raw body>" with our webhook secret. */
async function stripeOk(env, raw, header) {
  const parts = Object.fromEntries(String(header || "").split(",").map((p) => p.split("=")));
  if (!parts.t || !parts.v1 || Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${parts.t}.${raw}`)));
  const hex = [...mac].map((x) => x.toString(16).padStart(2, "0")).join("");
  return hex === parts.v1;
}
async function webhook(env, req) {
  const raw = await req.text();
  if (!(await stripeOk(env, raw, req.headers.get("Stripe-Signature")))) return new Response("bad signature", { status: 400 });
  const ev = JSON.parse(raw);
  if (ev.type === "checkout.session.completed") {
    const s = ev.data.object;
    if (s.payment_status === "paid" && s.metadata && s.metadata.uid) {
      if (!(await env.CREDITS.get(`session:${s.id}`))) {   // each payment adds credits once, even if Stripe resends
        await env.CREDITS.put(`session:${s.id}`, "1");
        const n = Number((await env.CREDITS.get(`bought:${s.metadata.uid}`)) || 0) + Number(s.metadata.trails || 0);
        await env.CREDITS.put(`bought:${s.metadata.uid}`, String(n));
      }
    }
  }
  return new Response("ok");
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    if (url.pathname === "/allowance" && req.method === "GET") return allowance(env, req);
    if (url.pathname === "/checkout" && req.method === "POST") return checkout(env, req);
    if (url.pathname === "/webhook" && req.method === "POST") return webhook(env, req);
    return json(env, { error: "Not found." }, 404);
  },
};
