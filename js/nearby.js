"use strict";
// Nearby scouts: each scout can list themselves on a shared map, public (name + contact), private (hidden name, rough spot) or offline (not on the map, with a status such as Busy or Vacation).
// Firestore: nearby/{uid} = name (empty when private), visibility, lat, lon, updatedAt; nearbyContact/{uid} = contact (only readable when public).
(function (root) {
  const B = () => root.TN.board;
  const DAY = 24 * 3600 * 1000;   // a shared location disappears after 24 hours unless a newer one replaces it
  /** Public scouts show their exact spot; private ones are placed on a grid about 20 miles wide (the grid is that wide in miles at any latitude). */
  const MI = 69;   // miles per degree of latitude
  const round = (n, visibility, axis, atLat) => {
    if (visibility === "public") return Math.round(n * 1e5) / 1e5;
    const step = axis === "lon" ? 20 / (MI * Math.max(0.2, Math.cos(((atLat || 0) * Math.PI) / 180))) : 20 / MI;
    return Math.round(Math.round(n / step) * step * 1e4) / 1e4;
  };
  const spot = (pos, visibility) => { const lat = round(pos.latitude, visibility, "lat"); return { lat, lon: round(pos.longitude, visibility, "lon", lat) }; };   // the east-west grid uses the rounded latitude, so everyone in one row shares it

  async function read(col, id) {
    const res = await B().api(`${col}/${id}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(res.status === 403 ? "Not allowed. The Firebase rules may still need updating." : "Couldn't load that.");
    return B().fromDoc(await res.json());
  }
  async function patch(col, id, fields, clear) {   // clear = fields to delete from the saved copy
    const q = [...Object.keys(fields), ...(clear || [])].map((f) => `updateMask.fieldPaths=${f}`).join("&");
    const res = await B().api(`${col}/${id}?${q}`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields(fields) }) });
    if (!res.ok) throw new Error(res.status === 403 ? "Not allowed. The Firebase rules may still need updating." : "Couldn't save.");
  }

  const getMine = async () => ({ listing: await read("nearby", B().uid()), contact: ((await read("nearbyContact", B().uid())) || {}).contact || "" });
  /** pos = { latitude, longitude } or null. A private scout's name is never stored. */
  async function save({ name, contact, visibility, pos, reason }) {
    const uid = B().uid(), pub = visibility === "public";
    if (visibility === "offline") {   // offline: no location kept anywhere, no name, no contact; only the reason
      await patch("nearby", uid, { name: "", visibility, offlineStatus: String(reason || "Offline").trim(), updatedAt: Date.now() }, ["lat", "lon"]);
      await patch("nearbyContact", uid, { contact: "" });
      return;
    }
    const f = { name: pub ? name : "", visibility, offlineStatus: "", updatedAt: Date.now() };
    if (pos) { const q = spot(pos, visibility); f.lat = q.lat; f.lon = q.lon; }
    await patch("nearby", uid, f);
    await patch("nearbyContact", uid, { contact: contact || "" });
  }
  /** Just move the dot (keeps whatever public/private choice was saved). */
  async function moveMe(listing, pos) {
    if (!listing || !pos || listing.visibility === "offline") return;
    await patch("nearby", B().uid(), { ...spot(pos, listing.visibility), updatedAt: Date.now() });
  }
  /** Everyone else seen in the last week. */
  async function others(list) {
    const me = B().uid();
    return list.filter((d) => d.id !== me && d.visibility !== "offline" && Number.isFinite(d.lat) && Number.isFinite(d.lon) && d.updatedAt && Date.now() - d.updatedAt < DAY);
  }
  const contactOf = async (uid) => ((await read("nearbyContact", uid)) || {}).contact || "";

  /** A phone number as 555-123-4567 (a leading 1 reads 1-555-123-4567). Anything with letters or @ (an email) is left alone. */
  function fmtPhone(text) {
    const t = String(text || "");
    if (/[A-Za-z@]/.test(t)) return t.trim();
    let d = t.replace(/\D/g, "");
    if (!d) return "";
    let lead = "";
    if (d.length > 10 && d[0] === "1") { lead = "1-"; d = d.slice(1); }
    d = d.slice(0, 10);
    return lead + [d.slice(0, 3), d.slice(3, 6), d.slice(6)].filter(Boolean).join("-");
  }

  (root.TN = root.TN || {}).nearby = { fmtPhone, round, spot, getMine, save, moveMe, others, contactOf };
})(typeof self !== "undefined" ? self : globalThis);
