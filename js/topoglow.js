"use strict";
// A faint light that runs along the topo lines in the background, like a screensaver: a line fills in from one edge of the screen to the other, then fades.
// Never more than two lines alive at once; off when the phone has Reduce Motion on, and paused while the app is in the background.
(function (root) {
  const NS = "http://www.w3.org/2000/svg";
  const FADE_S = 5, MAX_ALIVE = 2, GAP_S = 7, TILE = 1200, SRC = 1600, SPEED = 55;   // SPEED: screen pixels per second the light travels
  const hosts = [];   // { box, lines, act, last, used }
  let lines = null, raf = 0;

  const reduced = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };

  /** The long lines that cross the screen, read from the same topo picture the background uses. */
  function pickLines() {
    if (lines) return lines;
    lines = [];
    try {
      const raw = getComputedStyle(document.documentElement).getPropertyValue("--topo-mask") || "";
      const m = raw.match(/base64,([^"')\s]+)/);
      if (!m) return lines;
      const doc = new DOMParser().parseFromString(atob(m[1]), "image/svg+xml");
      const k = TILE / SRC, vw = innerWidth / k, vh = innerHeight / k;
      const probe = document.createElementNS(NS, "svg");
      probe.setAttribute("viewBox", `0 0 ${SRC} ${SRC}`); probe.style.cssText = "position:absolute;width:0;height:0;visibility:hidden";
      document.body.append(probe);
      for (const p of doc.querySelectorAll("path")) {
        for (const d of (p.getAttribute("d") || "").split(/(?=M)/)) {   // each path holds many separate lines
          if (d.length < 40) continue;
          const q = document.createElementNS(NS, "path"); q.setAttribute("d", d); probe.append(q);
          const L = q.getTotalLength(), N = Math.max(20, Math.min(500, Math.ceil(L / 5)));
          let first = -1, last = -1;
          for (let i = 0; i <= N; i++) { const pt = q.getPointAtLength(L * i / N); if (pt.x >= 0 && pt.x <= vw && pt.y >= 0 && pt.y <= vh) { if (first < 0) first = i; last = i; } }
          const q0 = q;
          if (first < 0) { q.remove(); continue; }
          // Only lines that run in from one edge of the screen and out through an edge: no closed circles, no lines that start or stop in the middle.
          const e = 10, atEdge = (pt) => pt.x <= e || pt.x >= vw - e || pt.y <= e || pt.y >= vh - e;
          const p0 = q0.getPointAtLength(0), p1 = q0.getPointAtLength(L);
          if (Math.hypot(p0.x - p1.x, p0.y - p1.y) < 8 || /z\s*$/i.test(d.trim())) continue;   // a closed loop
          if (!atEdge(q0.getPointAtLength(L * first / N)) || !atEdge(q0.getPointAtLength(L * last / N))) continue;
          q.remove();
          const visPx = (last - first) / N * L * k;   // how much of this line is on the screen, in pixels
          if (visPx >= Math.max(innerWidth, innerHeight) * 0.5) lines.push({ d, a: first / N * 100, b: last / N * 100, secs: Math.max(8, Math.min(22, visPx / SPEED)) });
        }
      }
      probe.remove();
      if (lines.length > 16) lines = lines.filter((_, i) => i % Math.ceil(lines.length / 16) === 0);
    } catch (e) { lines = []; }
    return lines;
  }

  /** Put the glow inside `host` (the page, or a full-screen overlay that has its own background). */
  function attach(host, overlay) {
    if (reduced()) return;
    const ds = pickLines(); if (!ds.length) return;
    const box = document.createElement("div"); box.className = "topo-glow" + (overlay ? " on-overlay" : "");
    box.setAttribute("aria-hidden", "true");
    const svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", `0 0 ${SRC} ${SRC}`);
    svg.style.cssText = `width:${TILE}px;height:${TILE}px`;
    const made = ds.map((ln) => {
      const mk = (w, op) => { const p = document.createElementNS(NS, "path"); p.setAttribute("d", ln.d); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", w); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round"); p.setAttribute("pathLength", "100"); p.setAttribute("stroke-dasharray", "0 300"); p.dataset.op = op; p.style.opacity = "0"; svg.append(p); return p; };
      return { a: ln.a, b: ln.b, secs: ln.secs, g1: mk(32, 0.06), g2: mk(20, 0.09), halo: mk(11, 0.3), core: mk(3, 0.75), l1: mk(3, 0.34), l2: mk(3, 0.19), l3: mk(3, 0.09) };
    });
    box.append(svg);
    host.prepend(box);
    hosts.push({ box, lines: made, act: [], last: -99, used: [] });
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function tick(ms) {
    raf = 0;
    if (!hosts.length) return;
    raf = requestAnimationFrame(tick);
    if (document.visibilityState !== "visible") return;   // runs at the screen's own rate (60, or 120 on Pro phones)
    const t = ms / 1000;
    for (let h = hosts.length - 1; h >= 0; h--) {
      const s = hosts[h];
      if (!s.box.isConnected) { hosts.splice(h, 1); continue; }
      s.act = s.act.filter((a) => {
        const L = s.lines[a.i], age = t - a.t0, main = [L.g1, L.g2, L.halo, L.core], all = main.concat([L.l1, L.l2, L.l3]);
        if (age >= L.secs + FADE_S) { for (const e of all) e.style.opacity = "0"; return false; }
        const filling = age < L.secs;
        const head = L.a + Math.min(age / L.secs, 1) * (L.b - L.a);
        const fade = (filling ? 1 : 1 - (age - L.secs) / FADE_S) * Math.min(age / 1.5, 1);   // eases in as it starts, fades out at the end
        const set = (e, end, k) => { e.setAttribute("stroke-dasharray", `${Math.max(0, end - L.a).toFixed(2)} 300`); e.setAttribute("stroke-dashoffset", (-L.a).toFixed(2)); e.style.opacity = (fade * k * e.dataset.op).toFixed(3); };
        for (const e of main) set(e, head, 1);
        // a short soft lead-in ahead of the light, so the front fades in and doesn't end sharply
        set(L.l1, Math.min(head + 2, L.b), filling ? 1 : 0); set(L.l2, Math.min(head + 4, L.b), filling ? 1 : 0); set(L.l3, Math.min(head + 6, L.b), filling ? 1 : 0);
        return true;
      });
      if (s.act.length === 0 || (s.act.length < MAX_ALIVE && t - s.last > GAP_S)) {   // the screen is never empty
        let i, n = 0;
        do { i = Math.floor(Math.random() * s.lines.length); n++; } while ((s.act.some((a) => a.i === i) || s.used.includes(i)) && n < 30);
        s.used.push(i); if (s.used.length > 5) s.used.shift();
        s.act.push({ i, t0: t }); s.last = t;
      }
    }
  }

  root.TN = root.TN || {};
  root.TN.topoglow = { attach };
})(typeof window !== "undefined" ? window : globalThis);
