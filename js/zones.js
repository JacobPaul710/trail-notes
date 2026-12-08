"use strict";
// Zone planner (foundation): scouts say where they start and how far/long they can go;
// managers keep a list of zones and see which zones suit each scout. Data lives in Firestore (plans, zones).
(function (root) {
  const MANAGERS = () => ((root.TN && root.TN.config && root.TN.config.MANAGERS) || []).map((e) => String(e).toLowerCase());
  const isManagerEmail = (email) => !!email && MANAGERS().includes(String(email).toLowerCase());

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
    const res = await B().api(`plans/${B().uid()}`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields({ ...plan, updatedAt: Date.now() }) }) });
    if (!res.ok) throw new Error(res.status === 403 ? "Not allowed. The Firebase rules may still need updating." : "Couldn't save your plan.");
  }
  async function addZone(zone) {
    const res = await B().api("zones", { method: "POST", body: JSON.stringify({ fields: B().toFields(zone) }) });
    if (!res.ok) throw new Error(res.status === 403 ? "Not allowed. Is this account on the manager list in the Firebase rules?" : "Couldn't add the zone.");
  }
  async function deleteZone(id) {
    const res = await B().api(`zones/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Couldn't remove the zone.");
  }

  (root.TN = root.TN || {}).zones = { isManagerEmail, miles, driveEstimate, match, geocode, listAll, getMyPlan, savePlan, addZone, deleteZone };
})(typeof self !== "undefined" ? self : globalThis);
