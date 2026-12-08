"use strict";
// Zone planner (foundation): scouts say where they start and how far/long they can go;
// managers keep a list of zones and see which zones suit each scout. Data lives in Firestore (plans, zones).
(function (root) {
  const MANAGERS = () => ((root.TN && root.TN.config && root.TN.config.MANAGERS) || []).map((e) => String(e).toLowerCase());
  const isManagerEmail = (email) => !!email && MANAGERS().includes(String(email).toLowerCase());

  // MOCK zones for the beta (hard-coded; the real ones will come from onX later). poly = corner points [lat, lon]. days = days of work.
  const ZONES = [
    { name: "Mount Hood North", color: "#e05252", days: 5, poly: [[45.62, -121.9], [45.62, -121.45], [45.42, -121.35], [45.38, -121.75]] },
    { name: "Mount Hood South", color: "#f0a500", days: 5, poly: [[45.38, -121.75], [45.42, -121.35], [45.2, -121.25], [45.1, -121.6], [45.2, -121.85]] },
    { name: "Tillamook", color: "#3fb950", days: 5, poly: [[45.7, -123.95], [45.7, -123.5], [45.3, -123.45], [45.25, -123.9]] },
    { name: "Trinity Forest", color: "#a371f7", days: 5, poly: [[41.1, -123.2], [41.1, -122.6], [40.7, -122.5], [40.6, -123.1]] },
    { name: "Gold Lake", color: "#f778ba", days: 5, poly: [[43.75, -122.2], [43.75, -121.8], [43.5, -121.75], [43.45, -122.15]] },
    { name: "Tahoe", color: "#58a6ff", days: 5, poly: [[39.4, -120.4], [39.4, -119.9], [38.8, -119.85], [38.8, -120.3]] },
  ];
  for (const z of ZONES) z.pt = { lat: z.poly.reduce((t, p) => t + p[0], 0) / z.poly.length, lon: z.poly.reduce((t, p) => t + p[1], 0) / z.poly.length };
  // MOCK scouts shown on the map in the beta (remove with the mock zones).
  const MOCK_SCOUTS = [
    { label: "Mock scout 1", lat: 45.5, lon: -121.6 }, { label: "Mock scout 2", lat: 45.2, lon: -121.55 }, { label: "Mock scout 3", lat: 45.5, lon: -123.7 },
    { label: "Mock scout 4", lat: 40.85, lon: -122.8 }, { label: "Mock scout 5", lat: 39.1, lon: -120.1 },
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
  function match(plan, zones) {
    const out = [];
    for (const z of zones || []) {
      if (!z.pt || !plan.pt) continue;
      const d = driveEstimate(miles(plan.pt, z.pt));
      if (Number(plan.maxMiles) > 0 && d.miles > Number(plan.maxMiles)) continue;
      if (Number(plan.maxHours) > 0 && d.hours > Number(plan.maxHours)) continue;
      const workDays = Number(plan.days || 0) - (d.hours > 4 ? 1 : 0);   // a long drive costs a day
      if (workDays < Number(z.days || 1)) continue;
      out.push({ name: z.name, miles: d.miles, hours: d.hours, days: Number(z.days || 1) });
    }
    return out.sort((a, b) => a.miles - b.miles);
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

  /** A simple street map (OpenStreetMap tiles) with markers: points = [{ lat, lon, label, kind: "zone" | "scout" }]. */
  function drawMap(box, points, polys) {
    box.textContent = "";
    const W = box.clientWidth || 340, H = 340;
    const pts = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)).concat((polys || []).flatMap((z) => z.poly.map(([lat, lon]) => ({ lat, lon }))));
    if (!pts.length) { box.append(Object.assign(document.createElement("p"), { className: "plan-sub", textContent: "Nothing to show on the map yet." })); return; }
    const px = (lat, lon, z) => { const n = 256 * 2 ** z, sin = Math.sin(rad(lat)); return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * n }; };
    let z = 12;
    for (; z > 3; z--) {
      const xs = pts.map((p) => px(p.lat, p.lon, z).x), ys = pts.map((p) => px(p.lat, p.lon, z).y);
      if (Math.max(...xs) - Math.min(...xs) < W - 90 && Math.max(...ys) - Math.min(...ys) < H - 90) break;
    }
    const xs = pts.map((p) => px(p.lat, p.lon, z).x), ys = pts.map((p) => px(p.lat, p.lon, z).y);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    const left = cx - W / 2, top = cy - H / 2;
    const map = document.createElement("div"); map.className = "zmap"; map.style.height = `${H}px`;
    const tiles = document.createElement("div"); tiles.className = "zmap-tiles";
    const max = 2 ** z;
    for (let tx = Math.floor(left / 256); tx <= Math.floor((left + W) / 256); tx++) for (let ty = Math.floor(top / 256); ty <= Math.floor((top + H) / 256); ty++) {
      if (ty < 0 || ty >= max) continue;
      const img = document.createElement("img"); img.alt = ""; img.draggable = false; img.loading = "lazy";
      img.src = `https://tile.openstreetmap.org/${z}/${((tx % max) + max) % max}/${ty}.png`;
      img.style.left = `${tx * 256 - left}px`; img.style.top = `${ty * 256 - top}px`;
      tiles.append(img);
    }
    map.append(tiles);
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"); svg.setAttribute("class", "zmap-svg"); svg.setAttribute("width", W); svg.setAttribute("height", H);
    for (const zn of polys || []) {
      const poly = document.createElementNS(NS, "polygon");
      poly.setAttribute("points", zn.poly.map(([lat, lon]) => { const c = px(lat, lon, z); return `${(c.x - left).toFixed(1)},${(c.y - top).toFixed(1)}`; }).join(" "));
      poly.setAttribute("fill", zn.color); poly.setAttribute("fill-opacity", "0.28"); poly.setAttribute("stroke", zn.color); poly.setAttribute("stroke-width", "2");
      svg.append(poly);
      const c = px(zn.pt.lat, zn.pt.lon, z), t = document.createElementNS(NS, "text");
      t.setAttribute("x", (c.x - left).toFixed(1)); t.setAttribute("y", (c.y - top - 14).toFixed(1)); t.setAttribute("text-anchor", "middle"); t.setAttribute("fill", "#fff"); t.setAttribute("font-size", "10"); t.setAttribute("stroke", "#000"); t.setAttribute("stroke-width", "2.5"); t.setAttribute("paint-order", "stroke");
      t.textContent = zn.name; svg.append(t);
    }
    map.append(svg);
    for (const p of points) {
      const c = px(p.lat, p.lon, z);
      const m = document.createElement("div"); m.className = `zmap-pin ${p.kind}`; m.style.left = `${c.x - left}px`; m.style.top = `${c.y - top}px`;
      m.append(Object.assign(document.createElement("span"), { textContent: p.label }));
      map.append(m);
    }
    const att = document.createElement("div"); att.className = "zmap-att"; att.textContent = "\u00a9 OpenStreetMap contributors";
    map.append(att); box.append(map);
  }

  (root.TN = root.TN || {}).zones = { isManagerEmail, miles, driveEstimate, match, geocode, listAll, getMyPlan, savePlan, saveLocation, assign, ZONES, MOCK_SCOUTS, drawMap };
})(typeof self !== "undefined" ? self : globalThis);
