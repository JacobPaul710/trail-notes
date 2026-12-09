"use strict";
// Forest road names for the "Starts from" and "Connects to" boxes.
// Source: the Forest Service's official MVUM roads (free public map service). The phone saves the roads
// for each ~14 mile square it has been in (and the squares around it) and suggests from them offline.
(function (root) {
  const URL = "https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_MVUM_01/MapServer/1/query";
  const TILE = 0.2;                       // degrees (about 14 miles)
  const REFRESH_MS = 120 * 86400000;      // look again after about four months
  const key = (r, c) => `${r}:${c}`;
  const tileOf = (lat, lon) => [Math.floor(lat / TILE), Math.floor(lon / TILE)];

  /** "09N14" -> "FS 9N14" (leading zeros dropped). */
  const routeNumber = (id) => { const s = String(id || "").trim().replace(/^0+/, ""); return s ? `FS ${s}` : ""; };
  const label = (r) => { const num = routeNumber(r.id), name = String(r.name || "").trim(); return name && num && name.toLowerCase() !== num.toLowerCase() ? `${name} (${num})` : name || num; };

  async function fetchTile(r, c) {
    const s = r * TILE, w = c * TILE, out = [];
    for (let page = 0; page < 5; page++) {
      const q = new URLSearchParams({ where: "1=1", geometry: `${w},${s},${w + TILE},${s + TILE}`, geometryType: "esriGeometryEnvelope", inSR: "4326", spatialRel: "esriSpatialRelIntersects", outFields: "id,name,forestname", returnGeometry: "false", resultOffset: String(page * 2000), resultRecordCount: "2000", f: "json" });
      const res = await fetch(`${URL}?${q}`);
      if (!res.ok) throw new Error("Road lookup failed.");
      const j = await res.json();
      if (j.error) throw new Error("Road lookup failed.");
      for (const f of j.features || []) out.push({ id: f.attributes.id || "", name: f.attributes.name || "", forest: f.attributes.forestname || "" });
      if (!j.exceededTransferLimit) break;
    }
    const seen = new Set();
    return out.filter((x) => { const k = `${x.id}|${x.name}`; if (!x.id && !x.name || seen.has(k)) return false; seen.add(k); return true; });
  }

  /** Is this tile saved and fresh? */
  const stale = (rec, now) => !rec || now - rec.at > REFRESH_MS;

  const UNUSED_MS = 60 * 86400000;        // squares nobody has been in or been assigned for 60 days are cleared

  /** Remember that this square was just used (visited or assigned). */
  async function seen(db, k, now) {
    const idx = (await db.get("kv", "roads:index")) || {};
    idx[k] = now;
    await db.put("kv", idx, "roads:index");
  }

  /** Save one square if it isn't saved or is old. Returns true if it downloaded. */
  async function ensure(db, r, c, now) {
    const k = key(r, c);
    await seen(db, k, now);
    if (!stale(await db.get("kv", "roads:" + k), now)) return false;
    await db.put("kv", { at: now, roads: await fetchTile(r, c) }, "roads:" + k);
    return true;
  }

  /** Saves the roads for the square the phone is in and the eight around it. Quiet; skips squares already saved. */
  async function refresh(lat, lon, db, now) {
    now = now || Date.now();
    const [r0, c0] = tileOf(lat, lon);
    let got = 0;
    for (const [dr, dc] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      try { if (await ensure(db, r0 + dr, c0 + dc, now)) got++; } catch (e) { return got; }
    }
    return got;
  }

  /** Saves every square a zone covers (its polygon's box), as soon as the scout is assigned to it. */
  async function refreshZone(poly, db, now) {
    now = now || Date.now();
    const la = poly.map((p) => p[0]), lo = poly.map((p) => p[1]);
    const [r1, c1] = tileOf(Math.min(...la), Math.min(...lo)), [r2, c2] = tileOf(Math.max(...la), Math.max(...lo));
    let got = 0, n = 0;
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) {
      if (++n > 60) return got;
      try { if (await ensure(db, r, c, now)) got++; } catch (e) { return got; }
    }
    return got;
  }

  /** Clear squares not visited or assigned for a while. */
  async function prune(db, now) {
    now = now || Date.now();
    const idx = (await db.get("kv", "roads:index")) || {};
    let gone = 0;
    for (const [k, at] of Object.entries(idx)) {
      if (now - at > UNUSED_MS) { await db.del("kv", "roads:" + k); delete idx[k]; gone++; }
    }
    if (gone) await db.put("kv", idx, "roads:index");
    return gone;
  }

  /** Suggestion labels for the squares around a position (up to `max`), from what's saved on the phone. */
  async function near(lat, lon, db, max) {
    const [r0, c0] = tileOf(lat, lon), seen = new Set(), out = [];
    for (const [dr, dc] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const rec = await db.get("kv", "roads:" + key(r0 + dr, c0 + dc));
      for (const x of (rec && rec.roads) || []) { const l = label(x); if (l && !seen.has(l)) { seen.add(l); out.push(l); } }
      if (out.length >= (max || 600)) break;
    }
    return out.sort((a, b) => a.localeCompare(b));
  }

  (root.TN = root.TN || {}).roads = { routeNumber, label, tileOf, stale, refresh, refreshZone, prune, near, REFRESH_MS };
})(typeof self !== "undefined" ? self : globalThis);
