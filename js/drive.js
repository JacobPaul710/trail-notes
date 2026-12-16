"use strict";
// Sync to Google Drive: sign in once, then each finished trail is saved as a small file in a
// "Trail Notes" folder in YOUR Drive. Trail Engine reads that folder.
//   TN.drive.linked()          signed in before on this device?
//   TN.drive.tokenValid()      good for another few minutes?
//   TN.drive.signIn()          goes to Google and comes back (a redirect works in a home-screen app)
//   TN.drive.handleReturn()    run at startup: picks up the sign-in when Google sends you back
//   TN.drive.upload(files)     files = [{ name, json }]  -> uploads/updates each one
//   TN.drive.signOut()
(function (root) {
  const cfg = () => root.TN.config;
  const KEY = "tn-google";        // { token, exp }
  const LINKED = "tn-google-linked";
  const NONCE = "tn-google-nonce";
  const EMAIL = "tn-google-email";
  const FOLDER_ID = "tn-google-folder";
  const API = "https://www.googleapis.com/drive/v3/files";
  const UP = "https://www.googleapis.com/upload/drive/v3/files";

  const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };
  const del = (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } };

  const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, "");

  function stored() {
    try { return JSON.parse(get(KEY) || "null"); } catch (e) { return null; }
  }
  const tokenValid = () => { const t = stored(); return !!(t && t.token && t.exp > Date.now() + 120000); };
  const tokenLeft = () => { const t = stored(); return t && t.token ? t.exp - Date.now() : 0; };   // ms until the Google pass runs out (0 if none)
  const accessToken = () => { const t = stored(); return t && t.token && tokenValid() ? t.token : ""; };
  const linked = () => get(LINKED) === "1";
  const hasScope = (w) => { const t = stored(); return !!(t && new RegExp(`(^|\\s)${w}(\\s|$)`).test(t.scope || "")); };

  function signIn(pickAccount, quiet) {
    const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
    set(NONCE, nonce);
    set("tn-google-pending", "1");
    const q = new URLSearchParams({
      client_id: cfg().CLIENT_ID, redirect_uri: redirectUri(), response_type: "token",
      scope: cfg().SCOPE, state: nonce,
    });
    if (quiet && get(EMAIL)) { q.set("prompt", "none"); q.set("login_hint", get(EMAIL)); }   // no screen: Google just hands back a fresh token
    else if (pickAccount) q.set("prompt", "select_account");
    location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
  }

  /** Call once at startup. Returns "signed-in", "error:<text>" or "" (nothing to do). */
  function handleReturn() {
    const h = location.hash || "";
    if (!/access_token=|error=/.test(h)) return "";
    const p = new URLSearchParams(h.replace(/^#/, ""));
    history.replaceState(null, "", location.pathname + location.search);
    const nonce = get(NONCE);
    del(NONCE);
    if (p.get("error")) { del("tn-google-pending"); return `error:${p.get("error")}`; }
    if (!nonce || p.get("state") !== nonce) { del("tn-google-pending"); return "error:the sign-in didn't match, try again"; }
    set(KEY, JSON.stringify({ token: p.get("access_token"), scope: p.get("scope") || "", exp: Date.now() + Number(p.get("expires_in") || 3600) * 1000 }));
    set(LINKED, "1");
    return "signed-in";
  }

  function signOut() {
    // Tell Google to cancel this sign-in too, so the old token is dead everywhere (quiet; signing out never waits on it).
    const t = stored();
    if (t && t.token && typeof fetch === "function") { try { fetch("https://oauth2.googleapis.com/revoke", { method: "POST", mode: "no-cors", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `token=${encodeURIComponent(t.token)}` }).catch(() => {}); } catch (e) { /* ignore */ } }
    del(KEY); del(LINKED); del(FOLDER_ID); del("tn-google-pending"); del(EMAIL);
  }

  /** Which Google account is signed in (shown so you know). Needs a good token; safe to fail. */
  async function fetchAccount() {
    try {
      const me = await call("https://www.googleapis.com/oauth2/v3/userinfo");   // the "email" permission covers this, no Drive access needed
      if (me && me.email) set(EMAIL, me.email);
    } catch (e) { /* the bar just won't show the address */ }
    return account();
  }
  const account = () => get(EMAIL) || "";
  const folderUrl = () => (get(FOLDER_ID) ? `https://drive.google.com/drive/folders/${get(FOLDER_ID)}` : "");

  const CALL_TIMEOUT = 60000;        // one small request to Google
  const PHOTO_STALL = 210000;        // a photo upload that moves no data for this long
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const coded = (message, code) => Object.assign(new Error(message), { code });

  /** Plain words for what went wrong. { title, text } */
  function explain(e) {
    const code = (e && e.code) || "";
    if (code === "OFFLINE") return { title: "Device is offline", text: "Sync when you have signal." };
    if (code === "TIMEOUT") return { title: "Sync timed out", text: "Check your signal and try again. Your trails are safe on your phone." };
    if (code === "BUSY") return { title: "Sync unsuccessful", text: "Google Drive is busy. Try again in a few minutes." };
    if (code === "DOWN") return { title: "Sync unsuccessful", text: "Google Drive is unresponsive. Try again in a few minutes." };
    if (code === "DRIVE_FULL") return { title: "Sync unsuccessful", text: "Google Drive storage is full. Try again after storage is clear." };
    if (code === "AUTH") return { title: "Sync unsuccessful", text: "Google sign-in expired. Sign in again and resume syncing." };
    if (code === "BAD_REPLY") return { title: "Sync unsuccessful", text: "Google sent an unexpected reply. Try again in a few minutes. Your trails are safe on your phone." };
    if (code === "PHOTO_STALL") return { title: "Photo upload timed out", text: "Check your signal and try again. Photos already uploaded are saved." };
    return null;
  }

  async function call(url, opts = {}) {
    for (let attempt = 0; ; attempt++) {
      const t = stored();
      if (!t || !tokenValid()) throw coded("Sign in with Google again.", "AUTH");   // checked before every request, so a long sync stops cleanly
      if (typeof navigator !== "undefined" && navigator.onLine === false) throw coded("Device is offline.", "OFFLINE");
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), CALL_TIMEOUT);
      let res;
      try {
        res = await fetch(url, { ...opts, signal: ctl.signal, headers: { ...(opts.headers || {}), Authorization: `Bearer ${t.token}` } });
      } catch (e) {
        throw coded(e && e.name === "AbortError" ? "Sync timed out." : "Device is offline.", e && e.name === "AbortError" ? "TIMEOUT" : "OFFLINE");
      } finally { clearTimeout(timer); }
      if (res.status === 401) { del(KEY); throw coded("Sign in with Google again.", "AUTH"); }
      if (res.ok) { try { return await res.json(); } catch (e) { throw coded("Google sent an unexpected reply.", "BAD_REPLY"); } }
      let msg = "", reason = "";
      try { const j = (await res.json()).error; msg = j.message; reason = (j.errors && j.errors[0] && j.errors[0].reason) || ""; } catch (e) { /* ignore */ }
      const full = res.status === 403 && /storageQuotaExceeded|quotaExceeded/i.test(reason + msg) && !/rate/i.test(reason);
      if (full) throw coded("Google Drive storage is full.", "DRIVE_FULL");
      const busy = res.status === 429 || (res.status === 403 && /rateLimit|userRateLimit|backendError/i.test(reason));
      const down = res.status >= 500;
      if ((busy || down) && attempt < 3) { await sleep(1000 * 2 ** attempt); continue; }   // a few quiet retries first
      if (busy) throw coded("Google Drive is busy.", "BUSY");
      if (down) throw coded("Google Drive is unresponsive.", "DOWN");
      throw new Error(`Google Drive said no (${res.status}${msg ? `: ${msg}` : ""})`);
    }
  }

  /** Upload with a stall timer instead of a total time limit: a big batch on slow signal is fine, a dead connection is not. */
  function uploadStalling(url, method, headers, body) {
    return new Promise((resolve, reject) => {
      const t = stored();
      if (!t || !tokenValid()) return reject(coded("Sign in with Google again.", "AUTH"));
      if (typeof navigator !== "undefined" && navigator.onLine === false) return reject(coded("Device is offline.", "OFFLINE"));
      const x = new XMLHttpRequest();
      let timer;
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => { x.abort(); reject(coded("Photo upload timed out.", "PHOTO_STALL")); }, PHOTO_STALL); };
      x.open(method, url);
      x.setRequestHeader("Authorization", `Bearer ${t.token}`);
      for (const [k, v] of Object.entries(headers || {})) x.setRequestHeader(k, v);
      x.upload.onprogress = arm;
      x.onload = () => {
        clearTimeout(timer);
        if (x.status >= 200 && x.status < 300) return resolve();
        if (x.status === 401) { del(KEY); return reject(coded("Sign in with Google again.", "AUTH")); }
        let m = ""; try { m = JSON.parse(x.responseText).error.message; } catch (e) { /* ignore */ }
        if (x.status === 403 && /storageQuota/i.test(x.responseText)) return reject(coded("Google Drive storage is full.", "DRIVE_FULL"));
        if (x.status === 429) return reject(coded("Google Drive is busy.", "BUSY"));
        if (x.status >= 500) return reject(coded("Google Drive is unresponsive.", "DOWN"));
        reject(new Error(`Google Drive said no (${x.status}${m ? `: ${m}` : ""})`));
      };
      x.onerror = () => { clearTimeout(timer); reject(coded("Device is offline.", "OFFLINE")); };
      arm();
      x.send(body);
    });
  }

  const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

  async function folderId() {
    const cached = get(FOLDER_ID);
    if (cached) {
      try { const f = await call(`${API}/${cached}?fields=id,trashed`); if (!f.trashed) return f.id; } catch (e) { if (e.code === "AUTH") throw e; }
      del(FOLDER_ID);
    }
    const q = `name='${esc(cfg().FOLDER)}' and mimeType='application/vnd.google-apps.folder' and trashed=false and 'root' in parents`;
    const found = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`);
    let id = found.files && found.files[0] && found.files[0].id;
    if (!id) {
      const made = await call(`${API}?fields=id`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: cfg().FOLDER, mimeType: "application/vnd.google-apps.folder" }),
      });
      id = made.id;
    }
    set(FOLDER_ID, id);
    return id;
  }

  async function putFile(folder, name, json, mime = "application/json") {
    const q = `name='${esc(name)}' and '${folder}' in parents and trashed=false`;
    const found = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`);
    const existing = found.files && found.files[0] && found.files[0].id;
    const boundary = "tn" + Math.random().toString(36).slice(2);
    const meta = existing ? { name } : { name, parents: [folder], mimeType: mime };
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n${json}\r\n--${boundary}--`;
    await call(`${UP}${existing ? `/${existing}` : ""}?uploadType=multipart&fields=id`, {
      method: existing ? "PATCH" : "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  /** A folder inside another one (made if it isn't there). */
  async function subfolder(parent, name) {
    const q = `name='${esc(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false and '${parent}' in parents`;
    const found = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`);
    if (found.files && found.files[0]) return found.files[0].id;
    const made = await call(`${API}?fields=id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", parents: [parent] }),
    });
    return made.id;
  }
  async function putPhoto(folder, name, blob, onConflict) {
    const q = `name='${esc(name)}' and '${folder}' in parents and trashed=false`;
    const found = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`);
    const existing = found.files && found.files[0] && found.files[0].id;
    if (existing && onConflict && (await onConflict(name)) === "keep") return "kept";
    const boundary = "tn" + Math.random().toString(36).slice(2);
    const meta = existing ? { name } : { name, parents: [folder] };
    const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${blob.type || "image/jpeg"}\r\n\r\n`, blob, `\r\n--${boundary}--`]);
    await uploadStalling(`${UP}${existing ? `/${existing}` : ""}?uploadType=multipart&fields=id`, existing ? "PATCH" : "POST", { "Content-Type": `multipart/related; boundary=${boundary}` }, body);
  }
  /** POI photos wait in "Trail Notes / POI photos / <day>" until the Trail Engine files them with their day. items = [{ day: "2026-06-21", name, blob }]. */
  async function uploadPhotos(items, onEach, onConflict) {
    const STOPS = ["AUTH", "OFFLINE", "PHOTO_STALL", "DRIVE_FULL", "BUSY", "DOWN", "TIMEOUT"];
    const out = { sent: 0, failed: [], stopped: null };
    let days = null, top = null;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      try {
        if (!top) { top = await subfolder(await folderId(), "POI photos"); days = new Map(); }
        if (!days.has(it.day)) days.set(it.day, await subfolder(top, it.day));
        await putPhoto(days.get(it.day), it.name, it.blob, onConflict);
        out.sent++;
        onEach && onEach(i);
      } catch (e) {
        if (STOPS.includes(e.code)) { out.stopped = e; out.failed.push(...items.slice(i)); break; }   // the connection or sign-in is gone: stop here, keep what was sent
        out.failed.push(it);
      }
    }
    return out;
  }

  /** One text file per POI, in "Trail Notes / <trail> / POIs". items = [{ folder: "0006 - Eagle Rock Loop", name: "Water crossing 2.txt", text }]. Returns { sent, failed }. */
  async function uploadPoiFiles(items, onEach) {
    const out = { sent: 0, failed: [] };
    let root = null; const dirs = new Map();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      try {
        if (!root) root = await folderId();
        if (!dirs.has(it.folder)) dirs.set(it.folder, await subfolder(await subfolder(root, it.folder), "POIs"));   // Trail Notes / <trail> / POIs
        await putFile(dirs.get(it.folder), it.name, it.text, "text/plain");
        out.sent++;
        onEach && onEach(i);
      } catch (e) {
        if (e && ["AUTH", "OFFLINE", "BUSY", "DOWN", "TIMEOUT", "DRIVE_FULL"].includes(e.code)) { out.failed.push(...items.slice(i)); out.error = e; break; }
        out.failed.push(it);
      }
    }
    return out;
  }

  /** Signed in with permission to edit sheets? (Older sign-ins only had Drive.) */
  const canEditSheets = () => { const t = stored(); return !!(t && /auth\/spreadsheets/.test(t.scope || "")); };

  /**
   * After a trail syncs: set its Status on the Trail List.
   *   status  "Tracked" (finished)
   * Only rows that are blank or still Planned are changed;
   * All data gathered, Submitted, Accepted and the like are left alone.
   * Returns how many rows changed. Throws on failure; callers treat that as non-fatal.
   */
  async function markStatus(sheetId, tab, numbers, status) {
    if (!sheetId || !tab || !numbers.length) return 0;
    const q = `'${String(tab).replace(/'/g, "''")}'`;
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}`;
    const got = await call(`${base}/values/${encodeURIComponent(`${q}!A2:D`)}`);
    const rows = got.values || [];
    const want = new Set(numbers.map((n) => String(Number(n))));
    const from = ["", "planned"];
    const data = [];
    rows.forEach((r, i) => {
      const n = String(r[0] || "").trim();
      const cur = String(r[3] || "").trim().toLowerCase();
      if (n && want.has(String(Number(n))) && from.includes(cur)) {
        data.push({ range: `${q}!D${i + 2}`, values: [[status]] });
      }
    });
    if (!data.length) return 0;
    await call(`${base}/values:batchUpdate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ valueInputOption: "USER_ENTERED", data }),
    });
    return data.length;
  }

  /** The choices in the sheet's "Trail ridden with" dropdown (column M, first row under the header) for one tab, or null if they can't be read. */
  async function vehicleOptions(sheetId, tab) {
    if (!sheetId || !tab) return null;
    const q = `'${String(tab).replace(/'/g, "''")}'!M2`;
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?ranges=${encodeURIComponent(q)}&fields=${encodeURIComponent("sheets(data(rowData(values(dataValidation))))")}`;
    const got = await call(url);
    const cond = (((((got.sheets || [])[0] || {}).data || [])[0] || {}).rowData || [])[0];
    const v = cond && cond.values && cond.values[0] && cond.values[0].dataValidation && cond.values[0].dataValidation.condition;
    if (!v || v.type !== "ONE_OF_LIST") return null;
    const list = (v.values || []).map((x) => x.userEnteredValue).filter((x) => x != null && String(x).trim());
    return list.length ? list : null;
  }


  /** Device sync: one small file per trail (and one for the locations) in "Trail Notes / Devices". */
  async function devicesFolder() { return subfolder(await folderId(), "Devices"); }
  async function listDevices() {
    const f = await devicesFolder(), out = [];
    let page = "";
    do {
      const q = `'${f}' in parents and trashed=false`;
      const r = await call(`${API}?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,modifiedTime)&pageSize=200&spaces=drive${page ? `&pageToken=${page}` : ""}`);
      out.push(...(r.files || [])); page = r.nextPageToken || "";
    } while (page);
    return out;
  }
  async function readDevice(id) {
    const t = stored();
    if (!t || !tokenValid()) throw coded("Sign in with Google again.", "AUTH");
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), CALL_TIMEOUT);
    let res;
    try { res = await fetch(`${API}/${id}?alt=media`, { signal: ctl.signal, headers: { Authorization: `Bearer ${t.token}` } }); }
    catch (e) { throw coded(e && e.name === "AbortError" ? "Sync timed out." : "Device is offline.", e && e.name === "AbortError" ? "TIMEOUT" : "OFFLINE"); }
    finally { clearTimeout(timer); }
    if (res.status === 401) { del(KEY); throw coded("Sign in with Google again.", "AUTH"); }
    if (res.status === 429) throw coded("Google Drive is busy.", "BUSY");
    if (res.status >= 500) throw coded("Google Drive is unresponsive.", "DOWN");
    if (!res.ok) throw new Error("Couldn't read the other device's copy.");
    return res.json();   // a damaged file throws a plain error here, and the caller skips just that file
  }
  /** Start over: move every file in the "Devices" folder (locations and trails) to the Drive trash. */
  async function clearDevices() {
    const files = await listDevices();
    for (const f of files) await call(`${API}/${f.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) });
    return files.length;
  }
  /** After a trail is accepted or rejected: its file ("<trail>.json") and its POI folder in the Trail Notes folder go to the Drive trash (Drive keeps trash for 30 days). Returns how many things were trashed. */
  async function removeTrail(base) {
    const root = await folderId();
    let n = 0;
    for (const q of [`name='${esc(base + ".json")}' and '${root}' in parents and trashed=false`, `name='${esc(base)}' and mimeType='application/vnd.google-apps.folder' and '${root}' in parents and trashed=false`]) {
      const found = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`);
      for (const f of found.files || []) { await call(`${API}/${f.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) }); n++; }
    }
    return n;
  }
  /** A trail that is submitted no longer needs its working copy: move that one file to the Drive trash. */
  async function removeDevice(id) { await call(`${API}/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) }); }
  async function writeDevice(name, json) { await putFile(await devicesFolder(), name, json); }

  /** files = [{ name, json, done? }]. Calls onEach(index) after each one lands. */
  async function upload(files, onEach) {
    const folder = await folderId();
    for (let i = 0; i < files.length; i++) {
      await putFile(folder, files[i].name, files[i].json);
      onEach && onEach(i);
    }
  }

  (root.TN = root.TN || {}).drive = { linked, hasScope, tokenValid, tokenLeft, accessToken, signIn, handleReturn, signOut, upload, uploadPhotos, uploadPoiFiles, explain, listDevices, clearDevices, removeDevice, removeTrail, readDevice, writeDevice, canEditSheets, markStatus, vehicleOptions, redirectUri, fetchAccount, account, folderUrl };
})(self);
