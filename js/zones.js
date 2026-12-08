"use strict";
// Zone planner (foundation): scouts say where they start and how far/long they can go;
// managers keep a list of zones and see which zones suit each scout. Data lives in Firestore (plans, zones).
(function (root) {
  const MANAGERS = () => ((root.TN && root.TN.config && root.TN.config.MANAGERS) || []).map((e) => String(e).toLowerCase());
  const isManagerEmail = (email) => !!email && MANAGERS().includes(String(email).toLowerCase());

  // The zones (hard-coded for now: replace these placeholders with the real ones). days = days of work in the zone.
  const ZONES = [
    { name: "Tahoe North", zip: "96145", days: 5 },
    { name: "Tahoe South", zip: "96150", days: 5 },
    { name: "Tahoe West (Soda Springs)", zip: "95728", days: 4 },
    { name: "Mount Hood South", zip: "97028", days: 5 },
    { name: "Mount Hood North (Hood River)", zip: "97031", days: 4 },
    { name: "Willamette (Oakridge)", zip: "97463", days: 5 },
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

  /** Store this scout's last-seen spot on their plan (only the location fields change). */
  async function saveLocation(lat, lon) {
    const q = ["lastLat", "lastLon", "lastSeen"].map((f) => `updateMask.fieldPaths=${f}`).join("&");
    const res = await B().api(`plans/${B().uid()}?${q}`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields({ lastLat: lat, lastLon: lon, lastSeen: Date.now() }) }) });
    if (!res.ok) throw new Error("Couldn't save your location.");
  }

  /** A simple street map (OpenStreetMap tiles) with markers: points = [{ lat, lon, label, kind: "zone" | "scout" }]. */
  function drawMap(box, points) {
    box.textContent = "";
    const W = box.clientWidth || 340, H = 340;
    const pts = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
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
    for (const p of pts) {
      const c = px(p.lat, p.lon, z);
      const m = document.createElement("div"); m.className = `zmap-pin ${p.kind}`; m.style.left = `${c.x - left}px`; m.style.top = `${c.y - top}px`;
      m.append(Object.assign(document.createElement("span"), { textContent: p.label }));
      map.append(m);
    }
    const att = document.createElement("div"); att.className = "zmap-att"; att.textContent = "\u00a9 OpenStreetMap contributors";
    map.append(att); box.append(map);
  }

  (root.TN = root.TN || {}).zones = { isManagerEmail, miles, driveEstimate, match, geocode, listAll, getMyPlan, savePlan, saveLocation, ZONES, drawMap };
})(typeof self !== "undefined" ? self : globalThis);
