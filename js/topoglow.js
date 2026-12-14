"use strict";
// A faint light that runs along the topo lines in the background, like a screensaver: a line fills in from one edge of the screen to the other, then fades.
// Never more than two lines alive at once; off when the phone has Reduce Motion on, and paused while the app is in the background.
(function (root) {
  const NS = "http://www.w3.org/2000/svg";
  const FILL_S = 9, FADE_S = 4.5, MAX_ALIVE = 2, GAP_S = 6.75, TILE = 1200, SRC = 1600;
  const hosts = [];   // { box, lines, act, last, used }
  let lines = null, raf = 0, frameSkip = 0;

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
          const b = q.getBBox();
          const crosses = b.x < vw && b.x + b.width > 0 && b.y < vh && b.y + b.height > 0;
          if (crosses && (b.width > vw * 0.7 || b.height > vh * 0.45)) lines.push(d);
          q.remove();
        }
      }
      probe.remove();
      if (lines.length > 14) lines = lines.filter((_, i) => i % Math.ceil(lines.length / 14) === 0);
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
    const made = ds.map((d) => {
      const mk = (w, op) => { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", w); p.setAttribute("stroke-linecap", "round"); p.setAttribute("pathLength", "100"); p.setAttribute("stroke-dasharray", "0 300"); p.dataset.op = op; p.style.opacity = "0"; svg.append(p); return p; };
      return { halo: mk(5, 0.1), core: mk(1.8, 0.3) };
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
    if (document.visibilityState !== "visible" || (frameSkip++ & 1)) return;   // about 30 frames a second is plenty
    const t = ms / 1000;
    for (let h = hosts.length - 1; h >= 0; h--) {
      const s = hosts[h];
      if (!s.box.isConnected) { hosts.splice(h, 1); continue; }
      s.act = s.act.filter((a) => {
        const L = s.lines[a.i], age = t - a.t0;
        if (age >= FILL_S + FADE_S) { L.halo.style.opacity = L.core.style.opacity = "0"; return false; }
        const head = Math.min(age / FILL_S, 1) * 100, fade = age < FILL_S ? 1 : 1 - (age - FILL_S) / FADE_S;
        for (const e of [L.halo, L.core]) { e.setAttribute("stroke-dasharray", `${head.toFixed(1)} 300`); e.style.opacity = (fade * e.dataset.op).toFixed(3); }
        return true;
      });
      if (s.act.length < MAX_ALIVE && t - s.last > GAP_S) {
        let i, n = 0;
        do { i = Math.floor(Math.random() * s.lines.length); n++; } while ((s.act.some((a) => a.i === i) || s.used.includes(i)) && n < 30);
        s.used.push(i); if (s.used.length > 4) s.used.shift();
        s.act.push({ i, t0: t }); s.last = t;
      }
    }
  }

  root.TN = root.TN || {};
  root.TN.topoglow = { attach };
})(typeof window !== "undefined" ? window : globalThis);
