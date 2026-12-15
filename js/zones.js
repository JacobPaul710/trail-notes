"use strict";
// Zone planner (foundation): scouts say where they start and how far/long they can go;
// managers keep a list of zones and see which zones suit each scout. Data lives in Firestore (plans, zones).
(function (root) {
  const MANAGERS = () => ((root.TN && root.TN.config && root.TN.config.MANAGERS) || []).map((e) => String(e).toLowerCase());
  const isManagerEmail = (email) => !!email && MANAGERS().includes(String(email).toLowerCase());

  // MOCK zones for the beta (hard-coded and roughly where they really are, none overlapping; the real ones will come from onX later).
  // box(south, north, west, east) -> corner points [lat, lon]. days = days of work.
  const box = (s, n, w, e) => [[n, w], [n, e], [s, e], [s, w]];
  const ZONES = [
    { name: "Mount Hood A", color: "#e05252", days: 5, poly: box(45.3, 45.58, -122.0, -121.3) },
    { name: "Mount Hood B", color: "#ff9b71", days: 5, poly: box(44.8, 45.3, -122.0, -121.3) },
    { name: "Tillamook", color: "#2bb5a5", days: 5, poly: box(45.2, 45.8, -123.95, -123.4) },
    { name: "Gifford A", color: "#3fb950", days: 5, poly: box(46.25, 46.65, -122.2, -121.5) },
    { name: "Gifford B", color: "#8be08e", days: 5, poly: box(45.85, 46.25, -122.2, -121.5) },
    { name: "Klamath", color: "#d29922", days: 5, poly: box(41.4, 41.95, -123.4, -122.6) },
    { name: "Trinity", color: "#a371f7", days: 5, poly: box(40.4, 41.2, -123.5, -122.7) },
    { name: "Mendocino", color: "#79c0ff", days: 5, poly: box(39.2, 40.0, -123.3, -122.5) },
    { name: "Gold Lake", color: "#f778ba", days: 5, poly: box(39.45, 39.95, -120.9, -120.3) },
    { name: "Tahoe", color: "#58a6ff", days: 5, poly: box(38.85, 39.35, -120.4, -120.03) },
    { name: "Yosemite", color: "#ffa657", days: 5, poly: box(37.45, 38.25, -119.95, -119.15) },
  ];
  // Five sides each, a different shape for each zone, always inside the zone's box (so they still never overlap).
  const SHAPES = [   // [east, north] as fractions of the box
    [[.5, 1], [1, .62], [.82, 0], [.18, 0], [0, .62]],
    [[.15, .95], [.9, 1], [1, .3], [.55, 0], [0, .4]],
    [[.3, 1], [.95, .85], [.85, .1], [.2, 0], [0, .55]],
    [[.1, .8], [.6, 1], [1, .55], [.7, 0], [.05, .1]],
    [[.4, 1], [1, .9], [.9, .2], [.35, 0], [0, .35]],
    [[.2, .9], [.8, 1], [1, .5], [.75, .05], [0, .2]],
  ];
  ZONES.forEach((z, i) => {
    const la = z.poly.map((q) => q[0]), lo = z.poly.map((q) => q[1]);
    const s0 = Math.min(...la), n0 = Math.max(...la), w0 = Math.min(...lo), e0 = Math.max(...lo);
    z.poly = SHAPES[i % SHAPES.length].map(([fx, fy]) => [s0 + (n0 - s0) * fy, w0 + (e0 - w0) * fx]);
  });
  for (const z of ZONES) z.pt = { lat: z.poly.reduce((t, p) => t + p[0], 0) / z.poly.length, lon: z.poly.reduce((t, p) => t + p[1], 0) / z.poly.length };
  // MOCK scouts shown on the map in the beta (remove with the mock zones).
  const MOCK_SCOUTS = [
    { label: "Scout1", lat: 45.55, lon: -121.65 }, { label: "Scout2", lat: 45.05, lon: -121.65 }, { label: "Scout3", lat: 45.5, lon: -123.7 },
    { label: "Scout4", lat: 40.8, lon: -123.1 }, { label: "Scout5", lat: 39.1, lon: -120.25 },
  ];

  const rad = (d) => (d * Math.PI) / 180;
  /** Straight-line miles between two { lat, lon } points. */
  function miles(a, b) {
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.sqrt(h));
  }
  /** Rough drive: roads wind, so straight line x 1.3, at about 45 mph. */
  const driveEstimate = (straightMiles) => { const m = straightMiles * 1.3; return { miles: Math.round(m), hours: Math.round((m / 45) * 10) / 10 }; };

  /** Zones that suit one scout, nearest first. Each zone: { name, days, pt }. A scout: { maxMiles, maxHours, days, pt }. */
  function match(plan, zones, roads) {
    const out = [];
    let i = -1;
    for (const z of zones || []) {
      i++;
      if (!z.pt || !plan.pt) continue;
      const d = (roads && roads[i]) || driveEstimate(miles(plan.pt, z.pt));
      if (Number(plan.maxMiles) > 0 && d.miles > Number(plan.maxMiles)) continue;
      if (Number(plan.maxHours) > 0 && d.hours > Number(plan.maxHours)) continue;
      const workDays = Number(plan.days || 0) - (d.hours > 4 ? 1 : 0);   // a long drive costs a day
      if (workDays < Number(z.days || 1)) continue;
      out.push({ name: z.name, miles: d.miles, hours: d.hours, days: Number(z.days || 1) });
    }
    return out.sort((a, b) => a.miles - b.miles);
  }

  /** Real road drive times from a start point to each zone's middle (OSRM, public roads). Returns [{ miles, hours }] in zone order, or null if it can't be reached. */
  async function roadDrive(from, zones) {
    if (!from || !(zones || []).length) return null;
    const key = `tn-road-${from.lat.toFixed(3)},${from.lon.toFixed(3)}-${zones.map((z) => z.name).join("|")}`;
    try { const c = JSON.parse(localStorage.getItem(key) || "null"); if (c) return c; } catch (e) { /* ignore */ }
    const coords = [from, ...zones.map((z) => z.pt)].map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(";");
    // The public road server is busy sometimes, so try up to three times before giving up.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
      try {
        const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 12000);
        const res = await fetch(`https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=duration,distance`, { signal: ctl.signal });
        clearTimeout(timer);
        if (!res.ok) continue;
        const j = await res.json();
        if (j.code !== "Ok" || !j.durations || !j.distances) continue;
        const out = zones.map((z, i) => {
          const sec = j.durations[0][i + 1], m = j.distances[0][i + 1];
          return sec == null || m == null ? null : { miles: Math.round(m / 1609.34), hours: Math.round((sec / 3600) * 10) / 10 };
        });
        if (out.some((o) => !o)) continue;
        try { localStorage.setItem(key, JSON.stringify(out)); } catch (e) { /* ignore */ }
        return out;
      } catch (e) { /* try again */ }
    }
    return null;
  }

  async function geocode(zip) {
    const z = String(zip || "").trim();
    if (!/^\d{5}$/.test(z)) return null;
    const key = `tn-zip-${z}`;
    try { const c = JSON.parse(localStorage.getItem(key) || "null"); if (c) return c; } catch (e) { /* ignore */ }
    try {
      const res = await fetch(`https://api.zippopotam.us/us/${z}`);
      if (!res.ok) return null;
      const p = ((await res.json()).places || [])[0];
      if (!p) return null;
      const pt = { lat: Number(p.latitude), lon: Number(p.longitude), label: `${p["place name"]}, ${p["state abbreviation"]}` };
      try { localStorage.setItem(key, JSON.stringify(pt)); } catch (e) { /* ignore */ }
      return pt;
    } catch (e) { return null; }
  }

  // ---------- Firestore ----------
  const B = () => root.TN.board;
  async function listAll(col) {
    const out = [];
    let token = "";
    for (let i = 0; i < 5; i++) {
      const res = await B().api(`${col}?pageSize=300${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
      if (!res.ok) throw new Error(res.status === 403 ? "Not allowed. The Firebase rules may still need updating." : "Couldn't load the list.");
      const j = await res.json();
      for (const d of j.documents || []) out.push({ ...B().fromDoc(d), id: String(d.name || "").split("/").pop() });
      token = j.nextPageToken || "";
      if (!token) break;
    }
    return out;
  }
  async function getMyPlan() {
    const res = await B().api(`plans/${B().uid()}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("Couldn't load your plan.");
    return B().fromDoc(await res.json());
  }
  async function savePlan(plan) {
    const body = { ...plan, updatedAt: Date.now() };
    const q = Object.keys(body).map((f) => `updateMask.fieldPaths=${f}`).join("&");   // only these fields change, so a saved location is kept
    const res = await B().api(`plans/${B().uid()}?${q}`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields(body) }) });
    if (!res.ok) throw new Error(res.status === 403 ? "Not allowed. The Firebase rules may still need updating." : "Couldn't save your plan.");
  }

  /** A manager puts a scout in a zone. */
  async function assign(uid, zoneName) {
    const q = ["assignedZone", "assignedAt"].map((f) => `updateMask.fieldPaths=${f}`).join("&");
    const res = await B().api(`plans/${uid}?${q}`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields({ assignedZone: zoneName, assignedAt: Date.now() }) }) });
    if (!res.ok) throw new Error(res.status === 403 ? "Not allowed. Publish the new Firebase rules first." : "Couldn't assign the scout.");
  }

  /** Store this scout's last-seen spot on their plan (only the location fields change). */
  async function saveLocation(lat, lon) {
    const q = ["lastLat", "lastLon", "lastSeen"].map((f) => `updateMask.fieldPaths=${f}`).join("&");
    const res = await B().api(`plans/${B().uid()}?${q}`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields({ lastLat: lat, lastLon: lon, lastSeen: Date.now() }) }) });
    if (!res.ok) throw new Error("Couldn't save your location.");
  }

  /** Offline: remove the last-seen spot from this scout's plan and set the status managers see ("" = back online). Only if the plan exists, so nothing new is created. */
  async function setOffline(status) {
    const off = !!status;
    const q = [...(off ? ["lastLat", "lastLon", "lastSeen"] : []), "offlineStatus"].map((f) => `updateMask.fieldPaths=${f}`).join("&");
    await B().api(`plans/${B().uid()}?${q}&currentDocument.exists=true`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields({ offlineStatus: status || "" }) }) }).catch(() => {});
  }

  /** A street map (OpenStreetMap tiles) you can drag and zoom (buttons, pinch or wheel). points = [{ lat, lon, label, kind }], polys = zones with { name, color, poly, pt }. */
  function drawMap(box, points, polys) {
    box.textContent = "";
    const W = box.clientWidth || 340, H = 360;
    const ringEdges = (p) => { const d = p.radiusMi / 69, dl = p.radiusMi / (69 * Math.max(0.2, Math.cos(rad(p.lat)))); return [{ lat: p.lat + d, lon: p.lon }, { lat: p.lat - d, lon: p.lon }, { lat: p.lat, lon: p.lon + dl }, { lat: p.lat, lon: p.lon - dl }]; };   // a circle has to fit on the map too
    const pts = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)).flatMap((p) => (p.radiusMi ? [p, ...ringEdges(p)] : [p])).concat((polys || []).flatMap((z) => z.poly.map(([lat, lon]) => ({ lat, lon }))));
    if (!pts.length) { box.append(Object.assign(document.createElement("p"), { className: "plan-sub", textContent: "Nothing to show on the map yet." })); return; }
    const px = (lat, lon, z) => { const n = 256 * 2 ** z, sin = Math.sin(rad(lat)); return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * n }; };
    const unpx = (x, y, z) => { const n = 256 * 2 ** z; const lon = (x / n) * 360 - 180; const t = Math.PI * (1 - (2 * y) / n); return { lat: (Math.atan(Math.sinh(t)) * 180) / Math.PI, lon }; };
    let z = 12;
    for (; z > 3; z--) {
      const xs = pts.map((p) => px(p.lat, p.lon, z).x), ys = pts.map((p) => px(p.lat, p.lon, z).y);
      if (Math.max(...xs) - Math.min(...xs) < W - 90 && Math.max(...ys) - Math.min(...ys) < H - 90) break;
    }
    const xs0 = pts.map((p) => px(p.lat, p.lon, z).x), ys0 = pts.map((p) => px(p.lat, p.lon, z).y);
    let center = unpx((Math.max(...xs0) + Math.min(...xs0)) / 2, (Math.max(...ys0) + Math.min(...ys0)) / 2, z);
    const NS = "http://www.w3.org/2000/svg";
    const map = document.createElement("div"); map.className = "zmap"; map.style.height = `${H}px`;
    const tiles = document.createElement("div"); tiles.className = "zmap-tiles";
    const svg = document.createElementNS(NS, "svg"); svg.setAttribute("class", "zmap-svg"); svg.style.width = `${W}px`; svg.style.height = `${H}px`;
    const pins = document.createElement("div"); pins.className = "zmap-pins";
    const att = document.createElement("div"); att.className = "zmap-att"; att.textContent = "\u00a9 OpenStreetMap contributors";
    const ctl = document.createElement("div"); ctl.className = "zmap-ctl";
    const plus = Object.assign(document.createElement("button"), { type: "button", textContent: "+" }); plus.setAttribute("aria-label", "Zoom in");
    const minus = Object.assign(document.createElement("button"), { type: "button", textContent: "\u2212" }); minus.setAttribute("aria-label", "Zoom out");
    ctl.append(plus, minus);
    map.append(tiles, svg, pins, ctl, att); box.append(map);

    function render() {
      const c = px(center.lat, center.lon, z), left = c.x - W / 2, top = c.y - H / 2, max = 2 ** z;
      tiles.textContent = ""; svg.textContent = ""; pins.textContent = ""; spots = [];
      pins.style.setProperty("--dot", `${Math.max(7, Math.min(20, 2 * z - 5))}px`);   // dots grow as you zoom in
      for (let tx = Math.floor(left / 256); tx <= Math.floor((left + W) / 256); tx++) for (let ty = Math.floor(top / 256); ty <= Math.floor((top + H) / 256); ty++) {
        if (ty < 0 || ty >= max) continue;
        const img = document.createElement("img"); img.alt = ""; img.draggable = false;
        img.src = `https://tile.openstreetmap.org/${z}/${((tx % max) + max) % max}/${ty}.png`;
        img.style.left = `${tx * 256 - left}px`; img.style.top = `${ty * 256 - top}px`;
        tiles.append(img);
      }
      for (const zn of polys || []) {
        const poly = document.createElementNS(NS, "polygon");
        poly.setAttribute("points", zn.poly.map(([lat, lon]) => { const q = px(lat, lon, z); return `${(q.x - left).toFixed(1)},${(q.y - top).toFixed(1)}`; }).join(" "));
        poly.setAttribute("fill", zn.color); poly.setAttribute("fill-opacity", "0.3"); poly.setAttribute("stroke", zn.color); poly.setAttribute("stroke-width", "2.5");
        svg.append(poly);

      }
      for (const p of points) {
        const q = px(p.lat, p.lon, z), x = q.x - left, y = q.y - top;
        if (x < -40 || y < -20 || x > W + 40 || y > H + 20) continue;
        let rpx = 0;
        if (p.radiusMi) {   // a private scout is a circle around their area, not a dot
          rpx = (p.radiusMi * 1609.344) / ((156543.03392 * Math.cos(rad(p.lat))) / 2 ** z);
          const c = document.createElementNS(NS, "circle");
          c.setAttribute("cx", x.toFixed(1)); c.setAttribute("cy", y.toFixed(1)); c.setAttribute("r", rpx.toFixed(1));
          c.setAttribute("fill", "#8b949e"); c.setAttribute("fill-opacity", "0.22"); c.setAttribute("stroke", "#8b949e"); c.setAttribute("stroke-width", "2"); c.setAttribute("stroke-dasharray", "6 5");
          svg.append(c);
        }
        const m = document.createElement("div"); m.className = `zmap-pin ${p.kind}${p.radiusMi ? " ring" : ""}`; m.style.left = `${x}px`; m.style.top = `${y}px`;
        m.append(Object.assign(document.createElement("span"), { textContent: p.label }));
        pins.append(m);
        if (p.onTap) spots.push({ x, y, p, r: rpx });
      }
    }
    const zoomBy = (d, at) => {   // keeps the spot under your finger still
      const nz = Math.max(3, Math.min(17, z + d)); if (nz === z) return;
      if (at) {
        const c = px(center.lat, center.lon, z), fx = c.x - W / 2 + at.x, fy = c.y - H / 2 + at.y, f = 2 ** (nz - z);
        center = unpx(fx * f - at.x + W / 2, fy * f - at.y + H / 2, nz);
      }
      z = nz; render();
    };
    plus.addEventListener("click", () => zoomBy(1)); minus.addEventListener("click", () => zoomBy(-1));
    map.addEventListener("wheel", (e) => { e.preventDefault(); const r = map.getBoundingClientRect(); zoomBy(e.deltaY < 0 ? 1 : -1, { x: e.clientX - r.left, y: e.clientY - r.top }); }, { passive: false });
    const ptrs = new Map(); let pinch = 0, moved = 0, spots = [];
    map.addEventListener("pointerdown", (e) => { if (e.target.closest(".zmap-ctl")) return; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; try { map.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } pinch = 0; });
    map.addEventListener("pointermove", (e) => {
      const o = ptrs.get(e.pointerId); if (!o) return;
      const n = { x: e.clientX, y: e.clientY };
      moved += Math.abs(n.x - o.x) + Math.abs(n.y - o.y);
      if (ptrs.size === 1) {
        const c = px(center.lat, center.lon, z);
        center = unpx(c.x - (n.x - o.x), c.y - (n.y - o.y), z); render();
      } else if (ptrs.size === 2) {
        ptrs.set(e.pointerId, n);
        const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (!pinch) pinch = d;
        else if (d / pinch > 1.35 || d / pinch < 0.74) { const r = map.getBoundingClientRect(); zoomBy(d > pinch ? 1 : -1, { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }); pinch = d; }
        return;
      }
      ptrs.set(e.pointerId, n);
    });
    const up = (e) => {
      const was = ptrs.get(e.pointerId); ptrs.delete(e.pointerId); pinch = 0;
      if (e.type === "pointerup" && was && moved < 8 && !e.target.closest(".zmap-ctl")) {   // a tap, not a drag: open the nearest tappable dot
        const r = map.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        let best = null, bd = Infinity;
        for (const s of spots) { const d = Math.hypot(s.x - x, s.y - y); if (d < Math.max(28, s.r || 0) && d < bd) { bd = d; best = s; } }
        if (best) best.p.onTap();
      }
    };
    map.addEventListener("pointerup", up); map.addEventListener("pointercancel", up);
    render();
  }

  (root.TN = root.TN || {}).zones = { isManagerEmail, miles, driveEstimate, match, geocode, roadDrive, listAll, getMyPlan, savePlan, saveLocation, setOffline, assign, ZONES, MOCK_SCOUTS, drawMap };
})(typeof self !== "undefined" ? self : globalThis);
