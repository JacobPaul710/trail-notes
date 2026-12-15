"use strict";
// A faint light that runs along the topo lines in the background, like a screensaver: a line fills in from one edge of the screen to the other, then fades.
// Never more than two lines alive at once; off when the phone has Reduce Motion on, and paused while the app is in the background.
(function (root) {
  const NS = "http://www.w3.org/2000/svg";
  const FADE_S = 5, MAX_ALIVE = 2, MIN_PX = 150, SRC = 1600, SPEED = 55;   // SPEED: screen pixels per second the light travels
  const hosts = [];   // { box, lines, act, last, used }
  let lines = null, raf = 0;
  // The picture is one square tile, 1200px on a phone. On a big screen (a desktop monitor) it is scaled up to cover the whole screen, so the lines run across all of it. The CSS mask-size uses the same rule.
  const tile = () => Math.max(1200, innerWidth, innerHeight);

  const reduced = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };

  const sideOf = (pt) => { const W = Math.min(innerWidth, tile()), H = Math.min(innerHeight, tile()), d = { L: pt[0], R: W - pt[0], T: pt[1], B: H - pt[1] }; return Object.keys(d).sort((a, b) => d[a] - d[b])[0]; };   // which edge of the screen a point is nearest to

  /** The picture's lines are short straight pieces; the light runs along a rounded copy of each, so it glides round the corners instead of snapping. */
  function smooth(d) {
    const P = [], re = /(-?\d+(?:\.\d+)?)[\s,]+(-?\d+(?:\.\d+)?)/g; let m;
    while ((m = re.exec(d))) P.push([+m[1], +m[2]]);
    if (P.length < 3) return d;
    const f = (n) => Math.round(n * 10) / 10, mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let o = `M${f(P[0][0])} ${f(P[0][1])}`, q = mid(P[0], P[1]);
    o += ` L${f(q[0])} ${f(q[1])}`;
    for (let i = 1; i < P.length - 1; i++) { q = mid(P[i], P[i + 1]); o += ` Q${f(P[i][0])} ${f(P[i][1])} ${f(q[0])} ${f(q[1])}`; }
    return o + ` L${f(P[P.length - 1][0])} ${f(P[P.length - 1][1])}`;
  }

  /** The long lines that cross the screen, read from the same topo picture the background uses. */
  function pickLines() {
    if (lines && lines.length) return lines;   // an empty result is not kept: if the background picture loads late, the next try finds the lines
    lines = [];
    try {
      const raw = getComputedStyle(document.documentElement).getPropertyValue("--topo-mask") || "";
      const m = raw.match(/base64,([^"')\s]+)/);
      if (!m) return lines;
      const doc = new DOMParser().parseFromString(atob(m[1]), "image/svg+xml");
      const T = tile(), k = T / SRC, vw = Math.min(innerWidth, T) / k, vh = Math.min(innerHeight, T) / k;   // the glow picture is one tile that covers the screen
      const probe = document.createElementNS(NS, "svg");
      probe.setAttribute("viewBox", `0 0 ${SRC} ${SRC}`); probe.style.cssText = "position:absolute;width:0;height:0;visibility:hidden";
      document.body.append(probe);
      for (const p of doc.querySelectorAll("path")) {
        for (const d0 of (p.getAttribute("d") || "").split(/(?=M)/)) {   // each path holds many separate lines
          if (d0.length < 40) continue;
          const d = smooth(d0);
          const q = document.createElementNS(NS, "path"); q.setAttribute("d", d); probe.append(q);
          const L = q.getTotalLength(), N = Math.max(20, Math.min(500, Math.ceil(L / 5)));
          let first = -1, last = -1, inside = 0;
          for (let i = 0; i <= N; i++) { const pt = q.getPointAtLength(L * i / N); if (pt.x >= 0 && pt.x <= vw && pt.y >= 0 && pt.y <= vh) { if (first < 0) first = i; last = i; inside++; } }
          const q0 = q;
          if (first < 0 || inside !== last - first + 1) { q.remove(); continue; }   // never on the screen, or it leaves and comes back (that would look like a gap)
          // Only lines that run in from one edge of the screen and out through an edge: no closed circles, no lines that start or stop in the middle.
          const e = 10, atEdge = (pt) => pt.x <= e || pt.x >= vw - e || pt.y <= e || pt.y >= vh - e;
          const p0 = q0.getPointAtLength(0), p1 = q0.getPointAtLength(L);
          if (Math.hypot(p0.x - p1.x, p0.y - p1.y) < 8 || /z\s*$/i.test(d.trim())) continue;   // a closed loop
          if (!atEdge(q0.getPointAtLength(L * first / N)) || !atEdge(q0.getPointAtLength(L * last / N))) continue;
          let hug = 0; for (let i = first; i <= last; i++) { const pt = q0.getPointAtLength(L * i / N), x = pt.x * k, y = pt.y * k; if (x < 14 || y < 14 || x > vw * k - 14 || y > vh * k - 14) hug++; }
          if (hug > (last - first + 1) * 0.6) continue;   // a line that runs along the edge of the screen looks like a stray bar, not a trail
          const visPx = (last - first) / N * L * k;   // how much of this line is on the screen, in pixels
          if (visPx >= MIN_PX) {
            const pts = []; for (let j = 0; j <= 8; j++) { const pt = q0.getPointAtLength(L * (first + (last - first) * j / 8) / N); pts.push([pt.x * k, pt.y * k]); }   // where the light is, along the way (in pixels)
            lines.push({ d, sideA: sideOf(pts[0]), sideB: sideOf(pts[8]), len: L, A: L * first / N, B: L * last / N, a: first / N * 100, b: last / N * 100, secs: Math.max(8, Math.min(22, visPx / SPEED)), pts });
          }
        }
      }
      probe.remove();
      if (lines.length > 16) lines = lines.filter((_, i) => i % Math.ceil(lines.length / 16) === 0);
    } catch (e) { lines = []; }
    return lines;
  }

  /** (Re)draw the lines inside one glow box for the current screen size. */
  function populate(rec) {
    const ds = pickLines();
    rec.box.replaceChildren(); rec.act = []; rec.used = []; rec.last = -99; rec.lines = [];
    if (!ds.length) return;
    const svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", `0 0 ${SRC} ${SRC}`);
    svg.style.cssText = `width:${tile()}px;height:${tile()}px`;
    rec.lines = ds.map((ln) => {
      const mk = (w, op) => { const p = document.createElementNS(NS, "path"); p.setAttribute("d", ln.d); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", w); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round"); p.setAttribute("stroke-dasharray", `0 ${Math.ceil(ln.len * 3)}`); p.dataset.op = op; p.style.opacity = "0"; svg.append(p); return p; };
      // many thin, faint layers stacked on one line: the glow fades out smoothly with no visible steps
      const glow = [34, 30, 26, 22, 18, 14, 11, 8].map((w) => mk(w, 0.034));
      return { sideA: ln.sideA, sideB: ln.sideB, a: ln.a, b: ln.b, A: ln.A, B: ln.B, len: ln.len, secs: ln.secs, pts: ln.pts, layers: glow.concat([mk(3, 0.7)]) };
    });
    rec.box.append(svg);
  }

  /** Put the glow inside `host` (the page, or a full-screen overlay that has its own background). */
  function attach(host, overlay) {
    if (reduced()) return;
    if (!pickLines().length) { let n = 0; const again = () => { if (!host.isConnected || ++n > 10) return; if (pickLines().length) attach(host, overlay); else setTimeout(again, 500); }; setTimeout(again, 500); return; }
    const box = document.createElement("div"); box.className = "topo-glow" + (overlay ? " on-overlay" : "");
    box.setAttribute("aria-hidden", "true");
    const rec = { box, lines: [], act: [], last: -99, used: [] };
    populate(rec);
    host.prepend(box);
    hosts.push(rec);
    rec.host = host;
    requestAnimationFrame(() => requestAnimationFrame(() => dimBehind(rec)));
    setTimeout(() => dimBehind(rec), 700);   // again once fonts and sizes have settled
    if (!raf) raf = requestAnimationFrame(tick);
  }

  const LOGO_A = "M60.80,56.00 Q62,56 61.35,54.99 L42.82,26.37 Q40,22 37.47,26.55 L31.46,37.38 Q30,40 28.08,37.70 L22.56,31.07 Q20,28 17.84,31.36 L2.65,54.99 Q2,56 3.20,56.00 Z";
  const LOGO_B = "M45.26,56.00 Q46.22,56 45.70,55.19 L32.27,34.43 Q30.006,30.942 27.99,34.58 L23.80,42.11 Q22.636,44.208 21.10,42.36 L17.31,37.82 Q15.266,35.364 13.54,38.06 L2.52,55.19 Q2,56 2.96,56.00 Z";
  /** A glowing line that runs behind a button or a line of text fades there (about 80-85% dimmer), so the words stay easy to read. The button and text themselves are not touched. */
  function dimBehind(rec) {
    const box = rec.box; if (!box.isConnected || !rec.host) return;
    if (rec.host.classList.contains("clear")) { for (const k of ["mask-image", "-webkit-mask-image"]) box.style.removeProperty(k); return; }   // screensaver mode: lines run uninterrupted
    const b = box.getBoundingClientRect(), W = Math.round(b.width), H = Math.round(b.height); if (!W || !H) return;
    const items = [];
    for (const el of rec.host.querySelectorAll(".tw-start")) items.push({ r: el.getBoundingClientRect(), pad: 0, op: 0.15 });
    for (const el of rec.host.querySelectorAll(".tw-title, .tw-sub")) {   // just the words, not the whole row
      const g = document.createRange(); g.selectNodeContents(el); items.push({ r: g.getBoundingClientRect(), pad: 12, op: 0.2 });
    }
    for (const el of rec.host.querySelectorAll(".tw-legal, .tw-ver")) {   // the small print at the bottom
      const g = document.createRange(); g.selectNodeContents(el); items.push({ r: g.getBoundingClientRect(), pad: 8, op: 0.2 });
    }
    for (const el of rec.host.querySelectorAll(".remember-row")) items.push({ r: el.getBoundingClientRect(), pad: 6, op: 0.2 });
    let d = "";
    for (const { r, pad, op } of items) {
      if (!r.width || !r.height) continue;
      const x = Math.max(0, r.left - b.left - pad), y = Math.max(0, r.top - b.top - pad), w = r.width + 2 * pad, h = r.height + 2 * pad, rad = Math.min(h / 2, 22);
      const gr = Math.round(op * 255).toString(16).padStart(2, "0");
      d += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rad}" fill="#${gr}${gr}${gr}"/>`;
    }
    let logo = "";   // the glass mountains: dim only where a line is behind the mountain shapes themselves (not the empty space around them)
    for (const el of rec.host.querySelectorAll(".tw-logo")) {
      const r = el.getBoundingClientRect(); if (!r.width) continue;
      const sx = r.width / 68, sy = r.height / 54, tx = r.left - b.left + 2 * sx, ty = r.top - b.top - 8 * sy;
      logo += `<g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${sx.toFixed(4)} ${sy.toFixed(4)})" fill="#333" stroke="#333" stroke-width="1.2" stroke-linejoin="round"><path d="${LOGO_A}"/><path d="${LOGO_B}"/></g>`;
    }
    if (logo) d += `</g><g filter="url(#f2)">${logo}`;
    if (!d) { box.style.removeProperty("mask-image"); box.style.removeProperty("-webkit-mask-image"); return; }
    // white = the line shows; the dim patches are blurred at the edges so there is no hard cut
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><filter id="f" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5"/></filter><filter id="f2" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2"/></filter><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/><g filter="url(#f)">${d}</g></mask></defs><rect width="${W}" height="${H}" fill="#000" mask="url(#m)"/></svg>`;
    const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    for (const k of ["mask-image", "-webkit-mask-image"]) box.style.setProperty(k, url);
    for (const k of ["mask-size", "-webkit-mask-size"]) box.style.setProperty(k, "100% 100%");
    for (const k of ["mask-repeat", "-webkit-mask-repeat"]) box.style.setProperty(k, "no-repeat");
  }

  // Turning the phone (or any size change) means different lines cross the screen: pick them again.
  let resizeT = 0, sizeKey = `${innerWidth}x${innerHeight}`;
  addEventListener("resize", () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => {
      const key = `${innerWidth}x${innerHeight}`;
      if (key === sizeKey) return;
      sizeKey = key; lines = null;
      for (const h of hosts) if (h.box.isConnected) { populate(h); dimBehind(h); }
    }, 350);
  });

  function tick(ms) {
    raf = 0;
    if (!hosts.length) return;
    raf = requestAnimationFrame(tick);
    if (document.visibilityState !== "visible") return;   // runs at the screen's own rate (60, or 120 on Pro phones)
    const t = ms / 1000;
    for (let h = hosts.length - 1; h >= 0; h--) {
      const s = hosts[h];
      if (!s.box.isConnected) { hosts.splice(h, 1); continue; }
      if (!s.lines.length) continue;
      s.act = s.act.filter((a) => {
        const L = s.lines[a.i], age = t - a.t0;
        if (age >= a.secs + FADE_S) { for (const e of L.layers) e.style.opacity = "0"; return false; }
        const filling = age < a.secs;
        const lit = Math.min(age / a.secs, 1) * (L.B - L.A);   // how far the light has travelled, in the line's own units
        const fade = (filling ? 1 : 1 - (age - a.secs) / FADE_S) * Math.min(age / 1.5, 1);   // eases in as it starts, fades out at the end
        // One lit stretch that starts exactly where the line comes onto the screen. Real lengths only (no pathLength, no negative offset): iPhone Safari handles these the same as every other browser.
        const gap = Math.ceil(L.len * 3), dash = `${lit.toFixed(2)} ${gap}`, off = (lit + gap - L.A).toFixed(2);
        for (const e of L.layers) { e.setAttribute("stroke-dasharray", dash); e.setAttribute("stroke-dashoffset", off); e.style.opacity = (fade * e.dataset.op).toFixed(3); }
        return true;
      });
      // A line counts as done the moment it reaches the edge; its fade-out doesn't hold anything up. Up to two lines travel at once,
      // and the second one starts when the first is a quarter to two-fifths of the way across, so they never start together.
      const moving = s.act.filter((a) => t - a.t0 < a.secs), lead = moving[moving.length - 1];
      const ready = !lead || (moving.length < MAX_ALIVE && t - lead.t0 >= lead.secs * lead.frac);
      if (ready && (!moving.length || t - s.last >= 1.5)) {
        const i = pickNext(s, t);
        if (i >= 0) { s.used.push(i); if (s.used.length > 4) s.used.shift(); s.act.push({ i, t0: t, frac: 0.25 + Math.random() * 0.15, secs: s.lines[i].secs * (0.85 + Math.random() * 0.3) }); s.last = t; }
      }
    }
  }

  /** Where the light is on a running line right now, in pixels. */
  function headAt(s, a, t) {
    const L = s.lines[a.i], f = Math.max(0, Math.min((t - a.t0) / a.secs, 1)) * 8, j = Math.min(7, Math.floor(f)), r = f - j;
    return [L.pts[j][0] + (L.pts[j + 1][0] - L.pts[j][0]) * r, L.pts[j][1] + (L.pts[j + 1][1] - L.pts[j][1]) * r];
  }

  /** Pick the next line: never one that is already running, not one used a moment ago, and preferably far from the one that is running (so the light is spread around the screen). Random among the best few, so there is no pattern. */
  function pickNext(s, t) {
    const free = [];
    for (let i = 0; i < s.lines.length; i++) if (!s.act.some((a) => a.i === i)) free.push(i);
    if (!free.length) return -1;
    let pool = free.filter((i) => !s.used.includes(i));
    if (pool.length < 2) pool = free;
    if (!s.act.length) return pool[Math.floor(Math.random() * pool.length)];   // nothing running: any line, at random
    const heads = s.act.map((a) => headAt(s, a, t));
    const OPP = { L: "R", R: "L", T: "B", B: "T" };
    const runSides = s.act.map((a) => s.lines[a.i]);
    // Two lines should not use the same side of the screen at all (entry or exit): fewest shared sides wins, then an opposite side is best.
    const shared = (i) => { const m = new Set([s.lines[i].sideA, s.lines[i].sideB]); let n = 0; for (const r of runSides) { if (m.has(r.sideA)) n++; if (m.has(r.sideB)) n++; } return n; };
    const opposite = (i) => runSides.some((r) => OPP[r.sideA] === s.lines[i].sideA || OPP[r.sideB] === s.lines[i].sideA);
    const least = Math.min(...pool.map(shared));
    pool = pool.filter((i) => shared(i) === least);
    const score = (i) => (opposite(i) ? 100000 : 0) + Math.min(...heads.map((h) => Math.hypot(h[0] - s.lines[i].pts[4][0], h[1] - s.lines[i].pts[4][1])));
    pool.sort((x, y) => score(y) - score(x));
    const top = pool.slice(0, Math.min(3, pool.length));
    return top[Math.floor(Math.random() * top.length)];
  }

  root.TN = root.TN || {};
  root.TN.topoglow = { dim: () => { for (const h of hosts) dimBehind(h); }, attach, _lines: () => pickLines(), _hosts: () => hosts };
})(typeof window !== "undefined" ? window : globalThis);
