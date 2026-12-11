"use strict";
// Nearby scouts: each scout can list themselves on a shared map, public (name + contact), private (hidden name, rough spot) or offline (not on the map, with a status such as Busy or Vacation).
// Firestore: nearby/{uid} = name (empty when private), visibility, lat, lon, updatedAt; nearbyContact/{uid} = contact (only readable when public).
(function (root) {
  const B = () => root.TN.board;
  const DAY = 24 * 3600 * 1000;   // a shared location disappears after 24 hours unless a newer one replaces it
  /** Public scouts are placed to about a kilometre, private ones to about seven miles. */
  const round = (n, visibility) => { const k = visibility === "public" ? 100 : 10; return Math.round(n * k) / k; };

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
    if (pos) { f.lat = round(pos.latitude, visibility); f.lon = round(pos.longitude, visibility); }
    await patch("nearby", uid, f);
    await patch("nearbyContact", uid, { contact: contact || "" });
  }
  /** Just move the dot (keeps whatever public/private choice was saved). */
  async function moveMe(listing, pos) {
    if (!listing || !pos || listing.visibility === "offline") return;
    await patch("nearby", B().uid(), { lat: round(pos.latitude, listing.visibility), lon: round(pos.longitude, listing.visibility), updatedAt: Date.now() });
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

  (root.TN = root.TN || {}).nearby = { fmtPhone, round, getMine, save, moveMe, others, contactOf };
})(typeof self !== "undefined" ? self : globalThis);
