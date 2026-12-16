// Offline: keep a copy of the app on the phone, so it opens with no signal.
// Bump VERSION whenever any app file changes, so phones pick up the update.
const VERSION = "trail-notes-v0.74.101";
const CDN = "trail-notes-cdn"; // the speech library, kept across updates
const SPEECH = "trail-notes-speech"; // the speech model installed with the app, kept across updates
const FILES = [
  "./",
  "index.html",
  "styles.css",
  "topo-mask.css",
  "manifest.webmanifest",
  "js/theme-early.js",
  "js/parse.js",
  "js/states.js",
  "js/timing.js",
  "js/errlog.js",
  "js/criteria.js",
  "js/db.js",
  "js/stt.js",
  "js/stt-worker.js",
  "js/config.js",
  "js/seed.js",
  "js/zones.js",
  "js/poiphotos.js",
  "js/nearby.js",
  "js/levels.js",
  "js/roads.js",
  "js/devsync.js",
  "img/level-4.jpg",
  "img/level-5.jpg",
  "img/level-6.jpg",
  "img/level-7.jpg",
  "img/level-9.jpg",
  "js/drive.js",
  "js/board.js",
  "js/account.js",
  "js/topoglow.js",
  "js/billing.js",
  "privacy.html",
  "terms.html",
  "js/marker.js",
  "js/summary.js",
  "js/photoview.js",
  "js/clicks.js",
  "js/tour.js",
  "js/faq.js",
  "js/app.js",
  "img/marker-topo.webp",
  "img/marker-digits.png",
  "img/marker-topo-tall.webp",
  "img/brand.png",
  "img/brand-green.png",
  "img/logo-mark.svg",
  "img/brand-dusk.png",
  "img/brand-mono.png",
  "icons/apple-touch-icon-dusk.png",
  "icons/apple-touch-icon-mono.png",
  "icons/favicon-32-dusk.png",
  "icons/favicon-32-mono.png",
  "icons/favicon-64-dusk.png",
  "icons/favicon-64-mono.png",
  "icons/icon-192-dusk.png",
  "icons/icon-192-mono.png",
  "icons/favicon-32.png",
  "icons/favicon-64.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))   // straight from the network, never the browser's older saved copy
      .then(keepSpeech) // the big speech files: best effort, never blocks the install
  );
});

// If get-model.js was run, vendor/manifest.json lists the speech library + model: keep them on the device.
async function keepSpeech() {
  try {
    const res = await fetch("vendor/manifest.json", { cache: "no-cache" });
    if (!res.ok || /text\/html/.test(res.headers.get("content-type") || "")) return;
    const { files } = await res.json();
    const c = await caches.open(SPEECH);
    for (const f of files) {
      if (await c.match(f)) continue;
      try { await c.add(f); } catch (e) { /* try again next update */ }
    }
  } catch (e) { /* not bundled: the app downloads the model on first use instead */ }
}

// A new version waits until the person taps the update button; the app then sends this message.
self.addEventListener("message", (e) => {
  if (!e.data) return;
  if (e.data.type === "SKIP_WAITING") self.skipWaiting();
  // Revert: serve the previous version's saved files until the next update lands.
  if (e.data.type === "REVERT" && /^trail-notes-v[\d.]+$/.test(e.data.to || "")) e.waitUntil(caches.open(META).then((c) => c.put("pin", new Response(e.data.to))));
});
const META = "trail-notes-meta";
const vnum = (k) => (k.match(/v(\d+)\.(\d+)\.(\d+)$/) || []).slice(1).map(Number);
const older = (a, b) => { const x = vnum(a), y = vnum(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then(async (keys) => {
      const olds = keys.filter((k) => /^trail-notes-v\d/.test(k) && k !== VERSION && older(k, VERSION)).sort((a, b) => (older(a, b) ? -1 : 1));
      const keep = olds[olds.length - 1];   // the version just before this one stays on the phone, so Revert works offline
      await caches.delete(META);            // a new version clears any earlier Revert
      await Promise.all(keys.filter((k) => k !== VERSION && k !== keep && k !== CDN && k !== SPEECH && k !== "transformers-cache" && k !== META).map((k) => caches.delete(k)));
    }).then(() => self.clients.claim())
  );
});

// The app's own files come from the phone first (fast and offline), then the network.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // The speech library (and its engine files) from the CDN: keep a copy so it works offline.
  if (url.hostname === "cdn.jsdelivr.net") {
    e.respondWith(
      caches.open(CDN).then((c) =>
        c.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }))
      )
    );
    return;
  }
  if (url.origin !== self.location.origin) return; // the model files are kept by the speech library itself
  if (url.pathname.endsWith("/version.json")) return; // the update check always asks the network
  e.respondWith(
    caches.open(META).then((m) => m.match("pin")).then((p) => (p ? p.text() : VERSION)).then((v) => caches.open(v)).then((c) => c.match(req, { ignoreSearch: true })).then(
      (hit) =>
        hit ||
        fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => (req.mode === "navigate" ? caches.match("index.html") : Response.error()))
    )
  );
});
