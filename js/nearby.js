"use strict";
// Nearby scouts: each scout can list themselves on a shared map, public (name + contact) or private (hidden name, rough spot).
// Firestore: nearby/{uid} = name (empty when private), visibility, lat, lon, updatedAt; nearbyContact/{uid} = contact (only readable when public).
(function (root) {
  const B = () => root.TN.board;
  const WEEK = 7 * 24 * 3600 * 1000;
  /** Public scouts are placed to about a kilometre, private ones to about seven miles. */
  const round = (n, visibility) => { const k = visibility === "public" ? 100 : 10; return Math.round(n * k) / k; };

  async function read(col, id) {
    const res = await B().api(`${col}/${id}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(res.status === 403 ? "Not allowed. The Firebase rules may still need updating." : "Couldn't load that.");
    return B().fromDoc(await res.json());
  }
  async function patch(col, id, fields) {
    const q = Object.keys(fields).map((f) => `updateMask.fieldPaths=${f}`).join("&");
    const res = await B().api(`${col}/${id}?${q}`, { method: "PATCH", body: JSON.stringify({ fields: B().toFields(fields) }) });
    if (!res.ok) throw new Error(res.status === 403 ? "Not allowed. The Firebase rules may still need updating." : "Couldn't save.");
  }

  const getMine = async () => ({ listing: await read("nearby", B().uid()), contact: ((await read("nearbyContact", B().uid())) || {}).contact || "" });
  /** pos = { latitude, longitude } or null. A private scout's name is never stored. */
  async function save({ name, contact, visibility, pos }) {
    const uid = B().uid(), pub = visibility === "public";
    const f = { name: pub ? name : "", visibility, updatedAt: Date.now() };
    if (pos) { f.lat = round(pos.latitude, visibility); f.lon = round(pos.longitude, visibility); }
    await patch("nearby", uid, f);
    await patch("nearbyContact", uid, { contact: contact || "" });
  }
  /** Just move the dot (keeps whatever public/private choice was saved). */
  async function moveMe(listing, pos) {
    if (!listing || !pos) return;
    await patch("nearby", B().uid(), { lat: round(pos.latitude, listing.visibility), lon: round(pos.longitude, listing.visibility), updatedAt: Date.now() });
  }
  /** Everyone else seen in the last week. */
  async function others(list) {
    const me = B().uid();
    return list.filter((d) => d.id !== me && Number.isFinite(d.lat) && Number.isFinite(d.lon) && d.updatedAt && Date.now() - d.updatedAt < WEEK);
  }
  const contactOf = async (uid) => ((await read("nearbyContact", uid)) || {}).contact || "";

  (root.TN = root.TN || {}).nearby = { round, getMine, save, moveMe, others, contactOf };
})(typeof self !== "undefined" ? self : globalThis);
