"use strict";
// Trail Notes: screens and behavior. Everything is saved on the device.
(function () {
  const { db, parse, criteria, stt } = window.TN;
  const { CRITERIA, pickAnswers } = criteria;
  const $ = (id) => document.getElementById(id);
  const SVG = "http://www.w3.org/2000/svg";

  // areas: [{ id, name, trails: [{ number, name, date }], sheetLink, at }]
  const state = { areas: [], area: null, cards: new Map(), current: null, view: "areas", startMode: "new", back: "areas", pending: null, sheetCounts: {} };

  // ---------- small helpers ----------

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function icon(path, extra) {
    const s = document.createElementNS(SVG, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    for (const d of [].concat(path)) {
      const p = document.createElementNS(SVG, "path");
      p.setAttribute("d", d);
      s.append(p);
    }
    if (extra) extra(s);
    return s;
  }
  const ICON = {
    play: "M8 5v14l11-7z",
    pause: ["M8 5v14", "M16 5v14"],
    trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13"],
    pin: ["M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z"],
  };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  let toastTimer = null;
  /** Soft placeholders: a few quiet, softly pulsing bars shaped like the rows that are about to appear. */
  function softRows(n = 4) {
    const w = el("div", "soft-rows"); w.setAttribute("aria-hidden", "true");
    for (let i = 0; i < n; i++) w.append(el("div", "soft-row"));
    return w;
  }
  // The loader (same wheel as Trail Engine): a pin riding a dotted trail around a little topo hill.
  // loader() = big, loader(true) = small.
  function loader(small) {
    const d = el("div", small ? "spinner sm" : "spinner");
    d.setAttribute("role", "img");
    d.setAttribute("aria-label", "Working");
    d.innerHTML = '<svg class="wheel" viewBox="0 0 64 64" aria-hidden="true">' +
      '<g fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="1.5"><ellipse cx="32" cy="32" rx="22" ry="16"/><ellipse cx="32" cy="32" rx="14" ry="10"/><ellipse cx="32" cy="32" rx="6" ry="4"/></g>' +
      '<circle class="wheel-ring" cx="32" cy="32" r="27" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 8"/>' +
      '<g class="wheel-orbit"><path d="M32 3.5c-3.3 0-5.5 2.3-5.5 5 0 2.8 2.6 4.4 5.5 8 2.9-3.6 5.5-5.2 5.5-8 0-2.7-2.2-5-5.5-5z" fill="#f4efe0"/><circle cx="32" cy="8.5" r="1.9" fill="#1c3a2a"/></g></svg>';
    return d;
  }

  // Anything you need to read stays up until you tap OK. Only tiny confirmations (transient = true) fade by themselves.
  function toast(msg, transient) {
    if (!transient) { notice("Trail Notes", msg); return; }
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 3200);
  }
  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  const cardKey = (areaId, number) => `${areaId}:${number}`;
  function blankCard(areaId, t) {
    return { key: cardKey(areaId, t.number), area: areaId, number: t.number, name: t.name, date: t.date, answers: {}, said: [], pois: [], areaDesc: "" };
  }

  // A card's progress: answered / total, plus how many need checking.
  // The area description a trail uses: its own if "Custom area description" is on, else the area's.
  function areaTextFor(card, area) {
    return String(card.customArea ? card.customDesc || "" : (area || state.area || {}).desc || "").trim();
  }

  // A trail's progress. Everything counts: the 12 criteria, where it starts (road + paved/unpaved),
  // the POI step (a POI, or "No POIs") and the area description.
  function progress(card, area) {
    let answered = 0, unclear = 0;
    for (const c of CRITERIA) {
      const a = card.answers[c.id];
      if (a && a.status === "answered") answered++;
      else if (a && a.status === "unclear") unclear++;
    }
    if (card.startFrom && card.startPaved) answered++;
    if ((card.pois && card.pois.length) || card.noPois) answered++;
    if (areaTextFor(card, area)) answered++;
    if (card.miles > 0 && card.hours > 0) answered++;
    if (card.restrictions && card.restrictions.length) answered++;
    let total = CRITERIA.length + 5;
    if (needsEndsPaved(card)) { total++; if (card.endsPaved) answered++; }
    return { answered, unclear, total, waiting: hasWaiting(card) };
  }
  // Trails that still have a recording waiting to be turned into text don't count as complete.
  async function loadWaiting() {
    const recs = await db.all("recordings");
    state.waiting = new Set(recs.filter((r) => r.status !== "processed").map((r) => cardKey(r.area || "", r.card)));
  }
  const hasWaiting = (c) => !!(state.waiting && state.waiting.has(cardKey(c.area || "", c.number)));
  const needsEndsPaved = (card) => {
    const a = card.answers && card.answers.ends;
    return !!(a && a.status === "answered" && (a.values || [a.value]).includes("Connects to another path"));
  };
  const isFinished = (c) => c.status === "done" || c.status === "abandoned";
  // "Not completed": a trail driven less than MIN_MILES is Partial (began) or Officially closed (never began). 0.55 because onX rounds it up to 0.6 and counts that as completed.
  const MIN_MILES = 0.55;
  const PARTIAL_REASONS = ["Gate", "Downed tree", "Abandoned with overgrowth"];
  const CLOSED_REASONS = ["Gate", "Unidentifiable with overgrowth", "Intentional barrier"];
  // Used when the sheet's own dropdown can't be read (offline, or not signed in yet).
  const VEHICLES = ["Dirt Bike", "Quad", "High Clearance 4x4 ", 'SXS 60"', "Full Width SUV"];
  const OUTCOME_LABEL = { partial: "Early turnaround", closed: "Officially closed" };

  function setBar(id, frac) {
    const bar = $(id);
    if (!bar) return;
    const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
    bar.setAttribute("aria-valuenow", String(pct));
    bar.firstElementChild.style.width = `${pct}%`;
  }

  function ring(p) {
    const wrap = el("div", "ring-wrap");
    const C = 2 * Math.PI * 18;
    const s = document.createElementNS(SVG, "svg");
    s.setAttribute("viewBox", "0 0 44 44");
    s.setAttribute("role", "img");
    s.setAttribute("aria-label", `${p.answered} of ${p.total} answered${p.unclear ? `, ${p.unclear} to check` : ""}`);
    const circle = (color, len, offset) => {
      const c = document.createElementNS(SVG, "circle");
      c.setAttribute("cx", "22"); c.setAttribute("cy", "22"); c.setAttribute("r", "18");
      c.setAttribute("fill", "none"); c.setAttribute("stroke", color); c.setAttribute("stroke-width", "4");
      if (len !== undefined) {
        c.setAttribute("stroke-dasharray", `${len} ${C}`);
        c.setAttribute("stroke-dashoffset", String(-offset));
        c.setAttribute("transform", "rotate(-90 22 22)");
      }
      return c;
    };
    s.append(circle("rgba(128,128,128,0.25)"));
    const g = (p.answered / p.total) * C, y = (p.unclear / p.total) * C;
    if (g) s.append(circle("var(--green)", g, 0));
    if (y) s.append(circle(p.abandoned ? "var(--red)" : "var(--amber)", y, g));
    wrap.append(s);
    const all = p.answered === p.total && !p.waiting;
    const label = p.abandoned ? "×" : p.unclear ? "!" : all ? "✓" : `${p.answered}/${p.total}`;
    const txt = el("span", "ring-text", label);
    if (p.abandoned) txt.style.color = "var(--red)";
    else if (p.unclear) txt.style.color = "var(--amber)";
    else if (all) txt.style.color = "var(--green)";
    wrap.append(txt);
    return wrap;
  }

  // A little circle with a percentage in it (trails finished in an area).
  function pctRing(frac) {
    const wrap = el("div", "ring-wrap area-ring");
    const C = 2 * Math.PI * 18;
    const s = document.createElementNS(SVG, "svg");
    s.setAttribute("viewBox", "0 0 44 44");
    s.setAttribute("role", "img");
    const pct = Math.round(frac * 100);
    s.setAttribute("aria-label", `${pct}% of trails finished`);
    const circle = (color, len) => {
      const c = document.createElementNS(SVG, "circle");
      c.setAttribute("cx", "22"); c.setAttribute("cy", "22"); c.setAttribute("r", "18");
      c.setAttribute("fill", "none"); c.setAttribute("stroke", color); c.setAttribute("stroke-width", "4");
      if (len !== undefined) { c.setAttribute("stroke-dasharray", `${len} ${C}`); c.setAttribute("transform", "rotate(-90 22 22)"); }
      return c;
    };
    s.append(circle("rgba(128,128,128,0.25)"));
    if (frac > 0) s.append(circle("var(--green)", frac * C));
    wrap.append(s, el("span", "ring-text", `${pct}%`));
    return wrap;
  }

  // ---------- views ----------

  let grow = null;   // where the card that was just tapped sits, so the next screen can grow out of it
  let nearbyDirty = null;   // set while the Nearby screen has a choice that isn't saved yet
  function show(view) {
    if (document.body.classList.contains("gated")) view = "plan";   // until they have an account, the sign-up screen is the only screen
    if (state.view === "nearby" && view !== "nearby") {
      if (nearbyDirty && nearbyDirty()) { unsavedNearby(); return; }
      nearbyDirty = null;
    }
    const was = state.view;
    state.view = view;
    for (const v of ["areas", "area", "submitted", "start", "card", "hall", "plan", "manager", "nearby", "poi", "bug", "faq"]) $(`view-${v}`).hidden = v !== view;
    window.scrollTo(0, 0);
    let from = null;   // a tap on a card makes the next area or trail screen grow out of that card
    if (grow && (view === "area" || view === "card")) { if (Date.now() - grow.at < 2500) from = grow.rect; grow = null; }
    if (was !== view && !(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      const box = $(`view-${view}`);
      if (from && from.width > 0 && box.animate) {   // the tapped card grows into the screen
        const r = box.getBoundingClientRect(), t = Math.max(0, from.top - r.top), l = Math.max(0, from.left - r.left), rt = Math.max(0, r.right - from.right), bt = Math.max(0, r.bottom - from.bottom);
        box.animate([{ clipPath: `inset(${t}px ${rt}px ${bt}px ${l}px round 16px)`, opacity: 0.2 }, { clipPath: "inset(0px 0px 0px 0px round 0px)", opacity: 1 }], { duration: 340, easing: "cubic-bezier(.2,.8,.2,1)" });
      } else {   // the new screen eases in
        box.classList.remove("view-in"); void box.offsetWidth; box.classList.add("view-in");
        box.addEventListener("animationend", () => box.classList.remove("view-in"), { once: true });
      }
    }
  }

  const saveAreas = () => db.put("kv", state.areas, "areas");

  function renderNet() {
    const on = navigator.onLine;
    for (const pill of document.querySelectorAll(".net-pill")) {
      pill.textContent = on ? "Online" : "Offline";
      pill.className = `pill net-pill ${on ? "online" : "offline"}`;
    }
    // Reading the sheet needs signal; pasting doesn't.
    const imp = $("import-btn");
    $("import-panel").classList.toggle("no-signal", !on);
    if (imp.textContent !== "Reading…") {
      imp.disabled = !on;
      imp.textContent = on ? importLabel() : "No signal right now";
    }
    const chk = $("check-sheet");
    if (chk.textContent !== "Checking…") {
      chk.disabled = !on;
      chk.textContent = on ? "Check the sheet for new trails" : "Check the sheet (needs signal)";
    }
  }

  // ---------- Home: your areas ----------

  // A message that stays until you tap OK (instead of vanishing on a timer).
  // A pop-up with only an OK button. If one is already up, the next one waits its turn, so nothing
  // ever replaces a pop-up before OK is pressed.
  const noticeQueue = [];
  function notice(title, message, extra, onClose, bw) {
    const up = !$("sheet-wrap").hidden && $("sheet-body").dataset.notice === "1";
    if (up) { noticeQueue.push([title, message, extra, onClose, bw]); return; }
    const body = el("div");
    body.dataset.notice = "1";
    if (message) body.append(typeof message === "string" ? el("p", "confirm-text", message) : message);   // plain text, or ready-made content
    const row = el("div", "confirm-row");
    if (extra) row.append(extra);
    const ok = el("button", "btn-primary slim", "OK");
    ok.type = "button";
    ok.addEventListener("click", () => {
      closeSheet();
      if (onClose) onClose();
      if (noticeQueue.length && $("sheet-wrap").hidden) notice(...noticeQueue.shift());
    });
    row.append(ok);
    body.append(row);
    openSheet(title, body, { noClose: true, center: true });   // centered, and only OK closes it
    if (bw) $("sheet-wrap").classList.add("bw");   // black and white, whatever the theme
  }

  function driveLink(label) {
    const url = TN.drive.folderUrl();
    if (!url) return null;
    const a = el("a", "btn-ghost slim-btn", label || "Open in Drive");
    a.href = url; a.target = "_blank"; a.rel = "noopener";
    return a;
  }

  // ---------- Google Drive sync ----------

  const drive = TN.drive;

  /** "0006 - Eagle Rock Loop" (the location goes on the end only when two locations share a trail number). */
  function trailBase(area, card) {
    const clean = String(card.name || "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);   // the trail's own name; the area is inside the file
    // two locations can both have a trail 0006: then (and only then) the location goes on the end so one never overwrites the other
    const shared = state.areas.some((x) => x.id !== area.id && (x.trails || []).some((t) => t.number === card.number));
    const where = shared ? ` (${String(area.name).replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim()})` : "";
    return `${String(card.number).padStart(4, "0")}${clean ? ` - ${clean}` : ""}${where}`;
  }
  const syncName = (area, card) => `${trailBase(area, card)}.json`;

  // Everything Trail Engine needs to know about one trail.
  function syncPayload(area, card) {
    const answers = {};
    for (const c of CRITERIA) {
      const a = card.answers[c.id];
      if (a && a.status === "answered") answers[c.id] = { label: c.label, value: a.value, ...(a.values ? { values: a.values } : {}), ...(a.number ? { number: a.number } : {}) };
    }
    const areaText = areaTextFor(card, area);
    return {
      app: "trail-notes", version: 1,
      area: area.name, areaId: area.id, number: card.number, name: card.name, date: card.date || "",
      vehicle: area.vehicle || "",
      status: card.status || "in-progress", outcome: card.outcome || "", savedForLater: !!card.savedForLater, abandonReason: card.abandonReason || "", finishedAt: card.finishedAt || null,
      startFrom: card.startFrom || "", startPaved: card.startPaved || "", endsAt: card.endsAt || "", endsPaved: card.endsPaved || "",
      curatorNote: card.curatorOn ? String(card.curatorNote || "").trim() : "",
      miles: card.miles > 0 ? card.miles : "", hours: card.hours > 0 ? card.hours : "", milesText: card.milesText || "", timeText: card.timeText || "",
      areaDescription: areaText, customAreaDescription: !!card.customArea,
      level: card.answers.level && card.answers.level.status === "answered" ? card.answers.level.value : "",
      answers, restrictions: card.restrictions || [], noPois: !!card.noPois, pois: (card.pois || []).map((p) => ({ type: p.type, name: p.note || "" })),
      summary: TN.summary.toText(TN.summary.build({ ...card, areaText })),
      said: (card.said || []).map((x) => x.text),
      timing: TN.timing.forExport(card, Date.now()),
      updatedAt: card.updatedAt, writtenAt: Date.now(),
    };
  }

  // ---- POI files: one small text file per POI, in "Trail Notes / <trail> / POIs" ----
  const dayName = (ms) => { const d = new Date(ms), t = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${t(d.getMonth() + 1)}-${t(d.getDate())}`; };
  const usDate = (ms) => { const d = new Date(ms), t = (n) => String(n).padStart(2, "0"); return `${t(d.getMonth() + 1)}-${t(d.getDate())}-${d.getFullYear()}`; };
  /** Every POI on the phone with its file name worked out (repeat names get 2, 3…, in the order they were made, per day), so a re-sync rewrites the same files. */
  window.TN = window.TN || {}; TN.poiFiles = () => allPoiFiles();
  async function allPoiFiles() {
    const rows = [], finished = [];
    for (const c of await db.all("areacards")) {
      if (!isFinished(c)) continue;
      const area = state.areas.find((x) => x.id === c.area) || { id: c.area, name: c.area || "" };
      const folder = trailBase(area, c);
      (c.pois || []).forEach((p, i) => rows.push({ key: `${c.area}#${c.number}#${i}`, cardKey: `${c.area}#${c.number}`, at: p.at || c.finishedAt || 0, type: p.type, name: p.note || "", trail: c.name || `Trail ${c.number}`, zone: area.name || "", folder }));
      finished.push({ folder, windows: (c.segments || []).filter((g) => g.start).map((g) => [g.start, g.end || g.start]).concat(c.finishedAt && !(c.segments || []).length ? [[c.finishedAt, c.finishedAt]] : []) });
    }
    // An off-trail POI goes with the trail whose time on the trail is closest to when the POI was added (inside it counts as zero).
    const nearest = (at) => {
      let best = null, bestGap = Infinity;
      for (const t of finished) for (const [a0, a1] of t.windows) { const gap = at < a0 ? a0 - at : at > a1 ? at - a1 : 0; if (gap < bestGap) { bestGap = gap; best = t; } }
      return best ? best.folder : "Off-trail";
    };
    for (const p of (await db.get("kv", "offpois")) || []) { const at = p.at || Number(p.id) || 0; rows.push({ key: `off#${p.id}`, off: p, at, type: p.type, name: p.name || "", desc: p.desc || "", coords: p.coords, trail: "", zone: "", folder: nearest(at) }); }
    rows.sort((x, y) => x.at - y.at || String(x.key).localeCompare(String(y.key)));
    const seen = new Map();
    for (const r of rows) {
      r.day = r.folder;   // the trail's folder (the file names only need to be unique inside it)
      const base = (r.name || r.type || "POI").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "POI";
      const k = `${r.day}|${base.toLowerCase()}`;
      const n = (seen.get(k) || 0) + 1; seen.set(k, n);
      r.file = `${n > 1 ? `${base} ${n}` : base}.txt`;
      r.text = [
        `POI: ${r.name || r.type}`, `Type: ${r.type}`, r.name ? `Name: ${r.name}` : "Name: (none)", ...(r.desc ? [`Description: ${r.desc}`] : []),
        `Date: ${usDate(r.at)}`, `Coordinates: ${r.coords ? `${r.coords.lat}, ${r.coords.lon}` : "not recorded"}`,
        `Found on trail: ${r.off ? "none (off-trail)" : r.trail}`, `Zone: ${r.off ? "none (off-trail)" : r.zone}`, "",
      ].join("\n");
    }
    return rows;
  }
  /** Sends the POI files for the trails just synced, plus any off-trail POIs not sent yet. Never blocks the trail sync. Returns how many went. */
  async function syncPoiFiles(sentCards) {
    try {
      const keys = new Set((sentCards || []).map((c) => `${c.area}#${c.number}`));
      const rows = (await allPoiFiles()).filter((r) => r.off ? !r.off.syncedAt : keys.has(r.cardKey));
      if (!rows.length) return 0;
      const res = await drive.uploadPoiFiles(rows.map((r) => ({ folder: r.folder, day: r.day, name: r.file, text: r.text })));
      const bad = new Set(res.failed.map((f) => `${f.day}|${f.name}`));
      const sent = new Set(rows.filter((r) => !bad.has(`${r.day}|${r.file}`)).map((r) => r.key));
      const off = ((await db.get("kv", "offpois")) || []).map((p) => (sent.has(`off#${p.id}`) ? { ...p, syncedAt: Date.now() } : p));
      await db.put("kv", off, "offpois");
      if (res.failed.length) TN.errlog.add("poi-files", res.error || new Error(`${res.failed.length} POI files not sent`));
      return res.sent;
    } catch (e) { TN.errlog.add("poi-files", e); return 0; }
  }

  const isWaiting = (c) => !!c.updatedAt && isFinished(c) && (!c.syncedAt || c.updatedAt > c.syncedAt);   // only trails you've finished (completed or marked not completed) go to Drive
  /** Finished, synced to Drive, and waiting on the reviewers: shown on the Submitted screen until the sheet says Accepted or Rejected. */
  const isSubmittedCard = (c) => !!c && !c.stub && isFinished(c) && !isWaiting(c) && !!c.syncedAt;

  // "Thu, 12-10-26 at 4:57 PM"
  const syncStamp = (t) => { const d = new Date(t), z = (n) => String(n).padStart(2, "0"); return `${d.toLocaleDateString("en-US", { weekday: "short" })}, ${z(d.getMonth() + 1)}-${z(d.getDate())}-${String(d.getFullYear()).slice(2)} at ${new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`; };

  async function renderSync(all) {
    all = all || (await db.all("areacards"));
    const waiting = all.filter(isWaiting).length;
    const last = (await db.get("kv", "lastSync")) || 0;
    const on = navigator.onLine;
    const btn = $("sync-btn");
    let pulse = false;
    state.syncWaiting = waiting;
    if (state.syncing) return;
    $("sync-progress").hidden = true;
    const who = drive.account();
    if (!$("sync-dot").classList.contains("link-dot")) $("sync-dot").replaceWith(Object.assign(el("span", "link-dot"), { id: "sync-dot" }));
    const dot = $("sync-dot");
    const head = document.querySelector(".sync-head");
    if (head) head.hidden = !drive.linked();
    const title = $("sync-title");
    const done = all.filter((c) => !!c.updatedAt && isFinished(c)).length;
    if (!drive.linked()) {
      title.textContent = "Sync unavailable";
      dot.className = "link-dot";
      $("sync-sub").textContent = on ? "No Google account found." : "Device is offline.";
      btn.textContent = "Sign in";
      btn.disabled = !on;
    } else if (state.syncError) {
      title.textContent = waiting ? `${plural(waiting, "trail", "trails")} waiting to sync` : "Sync problem";
      dot.className = "link-dot bad";
      $("sync-sub").textContent = `Sync problem: ${state.syncError}`;
      btn.textContent = "Try again";
      btn.disabled = !on;
    } else if (waiting) {
      title.textContent = `${plural(waiting, "trail", "trails")} waiting to sync`;
      dot.className = "link-dot idle";
      $("sync-sub").textContent = on ? "" : "They'll send when you have signal";
      btn.textContent = "Sync";
      btn.disabled = !on;
      pulse = on;   // trails are ready: the button gently pulses
    } else if (!done) {
      title.textContent = "No completed trails found";
      dot.className = "link-dot";
      $("sync-sub").textContent = "";
      btn.textContent = "Sync";
      btn.disabled = !on;
    } else {
      title.textContent = "All completed trails synced.";
      dot.className = "link-dot ok";
      $("sync-sub").textContent = last ? `Last synced ${syncStamp(last)}.` : "";
      btn.textContent = "Sync";
      btn.disabled = !on;
    }
    btn.classList.toggle("pulse", pulse);
    const dd = $("drawer-dot");
    if (dd) dd.className = `link-dot ${!drive.linked() ? "idle" : state.syncError ? "bad" : "ok"}`;
    const view = $("sync-view"), vurl = drive.linked() ? drive.folderUrl() : "";
    view.hidden = !vurl;
    if (vurl) view.href = vurl;
    const g = $("drawer-google");
    if (g) {
      g.textContent = "";
      if (!drive.linked()) g.textContent = "Not signed in.";
      else if (drive.account()) { g.append(Object.assign(document.createElement("span"), { className: "acct-lead", textContent: "Signed in as" }), Object.assign(document.createElement("strong"), { className: "acct", textContent: (drive.account() || "").replace(/^./, (c) => c.toUpperCase()) })); }
      else g.textContent = "Signed in.";
      $("drawer-signout").hidden = !drive.linked();
    }
  }

  /**
   * Finished trails that just synced go Planned -> Tracked on their area's Trail List tab.
   * Trails saved for later don't touch the sheet. Never blocks the sync.
   */
  let sheetProblem = "";
  async function markTrackedOnSheets(cards) {
    const groups = new Map();
    for (const c of cards) {
      const status = c.status === "done" ? "Tracked" : "";   // saved-for-later trails leave the sheet alone
      if (!status) continue;
      const a = state.areas.find((x) => x.id === c.area);
      const sheet = a && a.sheetLink && a.sheetTab ? parse.sheetFromLink(a.sheetLink) : null;
      if (!sheet) continue;
      const k = `${sheet.id}|${a.sheetTab}|${status}`;
      if (!groups.has(k)) groups.set(k, { id: sheet.id, tab: a.sheetTab, status, nums: [] });
      groups.get(k).nums.push(c.number);
    }
    if (!groups.size) return "";
    if (!drive.canEditSheets()) { toast("Sign in with Google once more so Trail Notes can update trail statuses on your sheet."); return ""; }
    let tracked = 0;
    sheetProblem = "";
    for (const g of groups.values()) {
      try {
        const n = await drive.markStatus(g.id, g.tab, g.nums, g.status);
        tracked += n;
      } catch (e) {
        const code = Number((/\((\d{3})/.exec(e.message || "") || [])[1]);
        const bad = /unable to parse range|range/i.test(e.message || "");
        TN.errlog && TN.errlog.add("sheet-status", e);
        sheetProblem = code === 404 ? "The Trail List sheet could not be found. Link the sheet again."
          : code === 403 ? "You don't have permission to edit the Trail List sheet. Ask the sheet owner for edit access."
          : code === 400 && bad ? "The trail's location tab was not found in the Trail List sheet."
          : code === 401 ? "Your Google sign-in expired. Sign in again with Sync, then try again."
          : code === 429 || code >= 500 ? "Google was busy. Try again in a minute."
          : /failed to fetch|networkerror|load failed/i.test(e.message || "") ? "The Trail List sheet could not be reached. Check your signal and try again."
          : `Please submit a bug report. (${code ? "error " + code : "error"}: ${String(e.message || e).replace(/\s+/g, " ").slice(0, 70)})`;
      }
    }
    return tracked ? ` ${plural(tracked, "trail", "trails")} marked Tracked on your sheet.` : "";
  }


  // ---------- Hall of Scouts (team leaderboard) ----------
  const hall = { tab: "day", scouts: [], mine: null, open: null };
  const HALL_THEMES = [["app", "Trail Notes"], ["mmorpg", "MMORPG"], ["trail", "Oregon Trail"], ["arcade", "Arcade"], ["custom", "Custom"]];
  window.TN = window.TN || {}; TN.hallEditor = () => hallCustomEditor();
  const HALL_FONTS = [["Courier New", '"Courier New", ui-monospace, monospace'], ["Arcade (bold mono)", 'ui-monospace, "SF Mono", Menlo, monospace'], ["Clean sans", 'system-ui, -apple-system, "Segoe UI", sans-serif'], ["Rounded", '"Arial Rounded MT Bold", "Trebuchet MS", system-ui, sans-serif'], ["Serif", 'Georgia, "Times New Roman", serif'], ["Typewriter", '"American Typewriter", "Courier New", monospace'], ["Impact", 'Impact, "Arial Black", sans-serif']];
  const CUSTOM_DEFAULT = { top: "#1b0b3a", bottom: "#ff5f6d", mid: 60, angle: 180, text: "#ffd1f0", title: "#fff176", rank: "#7df9ff", accent: "#ff71ce", accentText: "#1b0b3a", font: 0, size: 100, border: 3, glow: 14, scan: true, shadow: true };
  const hallCustom = () => { try { return { ...CUSTOM_DEFAULT, ...(JSON.parse(localStorage.getItem("tn-hall-custom")) || {}) }; } catch (e) { return { ...CUSTOM_DEFAULT }; } };
  const hallTheme = () => { try { const t = localStorage.getItem("tn-hall-theme"); return HALL_THEMES.some(([k]) => k === t) ? t : "app"; } catch (e) { return "app"; } };
  const applyHallTheme = () => {
    const v = $("view-hall"), t = hallTheme();
    v.dataset.theme = t;
    const props = ["--bg", "--cbg", "--panel", "--rowa", "--rowb", "--text", "--title", "--rank", "--edge", "--headbg", "--headfg", "--tabbg", "--tabfg", "--tabon", "--tabonfg", "--btnbg", "--btnfg", "--shadow", "--frame", "--glow", "--font", "--hall-size"];
    for (const p of props) v.style.removeProperty(p);
    if (t !== "custom") return;
    const c = hallCustom(), set = (k, val) => v.style.setProperty(k, val);
    set("--bg", c.top); set("--cbg", `linear-gradient(${c.angle}deg, ${c.top}, color-mix(in srgb, ${c.top}, ${c.bottom} 50%) ${c.mid}%, ${c.bottom})`);
    set("--panel", `color-mix(in srgb, ${c.top} 70%, transparent)`);
    set("--rowa", `color-mix(in srgb, ${c.accent} 12%, transparent)`); set("--rowb", `color-mix(in srgb, ${c.rank} 10%, transparent)`);
    set("--text", c.text); set("--title", c.title); set("--rank", c.rank); set("--edge", c.accent);
    set("--headbg", c.accent); set("--headfg", c.accentText); set("--tabbg", "transparent"); set("--tabfg", c.text);
    set("--tabon", c.rank); set("--tabonfg", c.accentText); set("--btnbg", c.accent); set("--btnfg", c.accentText);
    set("--shadow", c.shadow ? "0 0 6px currentColor" : "none"); set("--frame", `${c.border}px solid ${c.accent}`);
    set("--glow", c.glow ? `0 0 ${c.glow}px color-mix(in srgb, ${c.accent} 60%, transparent)` : "none");
    set("--font", (HALL_FONTS[c.font] || HALL_FONTS[0])[1]); set("--hall-size", String(c.size / 100));
    v.dataset.scan = c.scan ? "1" : "0";
  };
  /** The custom theme editor: every change shows live behind the sheet, and is kept on this phone. */
  function hallCustomEditor() {
    const c = hallCustom();
    try { localStorage.setItem("tn-hall-theme", "custom"); } catch (e) { /* ignore */ }
    const save = () => { try { localStorage.setItem("tn-hall-custom", JSON.stringify(c)); } catch (e) { /* ignore */ } applyHallTheme(); };
    const body = el("div", "custom-editor");
    const row = (label, input) => { const r = el("label", "ce-row"); r.append(el("span", "", label), input); body.append(r); return input; };
    const color = (label, key) => { const i = el("input"); i.type = "color"; i.value = c[key]; i.addEventListener("input", () => { c[key] = i.value; save(); }); return row(label, i); };
    const slider = (label, key, min, max, unit) => {
      const wrap = el("span", "ce-slide"); const i = el("input"); i.type = "range"; i.min = min; i.max = max; i.value = c[key];
      const out = el("output", "", `${c[key]}${unit}`);
      i.addEventListener("input", () => { c[key] = Number(i.value); out.textContent = `${i.value}${unit}`; save(); });
      wrap.append(i, out); return row(label, wrap);
    };
    const toggle = (label, key) => { const i = el("input"); i.type = "checkbox"; i.checked = !!c[key]; i.addEventListener("change", () => { c[key] = i.checked; save(); }); return row(label, i); };
    body.append(el("p", "ce-head", "Colors"));
    color("Background top", "top"); color("Background bottom", "bottom"); color("Text", "text"); color("Title", "title"); color("Numbers & highlight", "rank"); color("Borders & buttons", "accent"); color("Text on buttons", "accentText");
    body.append(el("p", "ce-head", "Gradient"));
    slider("Angle", "angle", 0, 360, "°"); slider("Blend point", "mid", 0, 100, "%");
    body.append(el("p", "ce-head", "Style"));
    const f = el("select"); HALL_FONTS.forEach(([n], i) => { const o = el("option", "", n); o.value = i; f.append(o); }); f.value = c.font;
    f.addEventListener("change", () => { c.font = Number(f.value); save(); }); row("Font", f);
    slider("Text size", "size", 80, 130, "%"); slider("Border thickness", "border", 0, 8, "px"); slider("Glow", "glow", 0, 40, "px");
    toggle("Scan lines", "scan"); toggle("Text glow", "shadow");
    const reset = el("button", "btn-ghost slim", "Reset to Arcade colors"); reset.type = "button";
    reset.addEventListener("click", () => { Object.assign(c, CUSTOM_DEFAULT); save(); closeSheet(); hallCustomEditor(); });
    const done = el("button", "btn-primary slim", "Done"); done.type = "button";
    done.addEventListener("click", () => { closeSheet(); hallBoard(); });
    const r = el("div", "confirm-row"); r.append(reset, done); body.append(r);
    applyHallTheme();
    openSheet("Custom theme", body);
  }
  function hallThemePicker() {
    const wrap = el("div", "hall-themes");
    const current = HALL_THEMES.find(([k]) => k === hallTheme());
    const btn = el("button", "hall-theme-btn", `Theme: ${current[1]}`); btn.type = "button"; btn.setAttribute("aria-haspopup", "true"); btn.setAttribute("aria-expanded", String(!!hall.themeOpen));
    btn.addEventListener("click", () => { hall.themeOpen = !hall.themeOpen; hallBoard(); });
    wrap.append(btn);
    if (hall.themeOpen) {
      const list = el("div", "hall-theme-list"); list.setAttribute("role", "radiogroup");
      for (const [k, label] of HALL_THEMES) {
        const b = el("button", "", k === "custom" ? "Custom…" : label); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(hallTheme() === k));
        b.addEventListener("click", () => { hall.themeOpen = false; if (k === "custom") { hallCustomEditor(); return; } try { localStorage.setItem("tn-hall-theme", k); } catch (e) { /* ignore */ } applyHallTheme(); hallBoard(); });
        list.append(b);
      }
      wrap.append(list);
    }
    return wrap;
  }
  const fmtVal = (tab, s) => { const v = Number(s[tab.field]) || 0; return tab.unit === "mi" ? `${v.toLocaleString(undefined, { maximumFractionDigits: 2 })} mi` : tab.unit === "level" ? v.toFixed(1) : `${v}`; };
  /** The Hall numbers come from the server's ledger (which the phone can't edit). A trail the ledger doesn't hold yet, or holds without its details, is added from this phone. Offline: this phone only. */
  async function myStats() {
    const local = await db.all("areacards");
    let ledger = [];
    try { if (navigator.onLine && TN.board.signedIn()) ledger = await TN.billing.ledgerCards(TN.board.api, TN.board.uid(), TN.board.fromDoc); } catch (e) { ledger = []; }
    const full = new Set(ledger.filter((l) => l.finishedAt).map((l) => TN.billing.ledgerKey(l)));
    return TN.board.computeStats([...ledger.filter((l) => l.finishedAt), ...local.filter((c) => !full.has(TN.billing.ledgerKey(c)))]);
  }

  /** Send this scout's numbers (quietly). Needs a username, a Firebase sign-in and signal. */
  async function boardPush() {
    const B = TN.board;
    shareLocationNow();
    const name = localStorage.getItem("tn-board-name");
    if (!B.ready() || !name || !B.signedIn() || !navigator.onLine) return;
    await B.push(name, await myStats());
  }

  function hallMsg(text, btnText, onBtn) {
    const body = $("hall-body");
    body.replaceChildren(el("div", "hall-title", "~ Hall of Scouts ~"), el("p", "hall-msg", text));
    if (text === "Loading…") body.append(softRows());
    if (btnText) { const b = el("button", "hall-btn", btnText); b.type = "button"; b.addEventListener("click", onBtn); const w = el("div", "hall-msg hall-actions"); w.append(b); body.append(w); }
  }

  async function renderHall() {
    const B = TN.board;
    if (!B.ready()) return hallMsg("The Hall of Scouts isn't set up yet.");
    if (!navigator.onLine) return hallMsg("The Hall of Scouts needs signal. Try again when you're back online.", "Try again", renderHall);
    if (!drive.tokenValid() || !drive.hasScope("openid")) {
      // Already signed in to Google but the pass ran out: get a fresh one quietly (no screen), then come straight back here.
      if (drive.linked() && drive.account() && !sessionStorage.getItem("tn-quiet")) {
        sessionStorage.setItem("tn-quiet", "1"); sessionStorage.setItem("tn-hall-return", "1");
        return drive.signIn(false, true);
      }
      const body = $("hall-body");
      const go = (intent) => { sessionStorage.setItem("tn-hall-return", "1"); sessionStorage.setItem("tn-hall-intent", intent); drive.signIn(true); };
      const w = el("div", "hall-msg hall-actions");
      for (const [label, intent] of [["View the Hall", "view"], ["Create an account", "create"]]) { const b = el("button", "hall-btn", label); b.type = "button"; b.addEventListener("click", () => go(intent)); w.append(b); }
      body.replaceChildren(el("div", "hall-title", "~ Hall of Scouts ~"), el("p", "hall-msg", "View the Hall, or create an account to join it. Your Google account is how you sign in and how you recover your name."), w);
      return;
    }
    hallMsg("Loading…");
    try {
      if (!B.signedIn()) await B.signIn(drive.accessToken());
      if (!(await accountGate($("hall-body"), renderHall, "hall"))) return;
      const mine = await B.me();
      const intent = sessionStorage.getItem("tn-hall-intent"); sessionStorage.removeItem("tn-hall-intent");
      if (!mine && intent === "create") return hallPickName();
      if (!mine && intent !== "view") return hallChoose();
      if (mine) {
        localStorage.setItem("tn-board-name", mine.username);
        // Sending your numbers is best effort: if it fails the board still opens (it used to stop everything here).
        try { await B.push(mine.username, await myStats()); } catch (e) { if (e.code === "AUTH") throw e; TN.errlog && TN.errlog.add("hall-push", e); }
      }
      hall.mine = mine ? { ...mine, ...(await myStats()) } : null;
      hall.scouts = (await B.list()).concat(TN.seed.fakeScouts());
      hall.loadedAt = Date.now();
      hall.open = null;
      const ru = rankCheck();
      hallBoard();
      if (ru.length) rankUpPopup(ru);
    } catch (e) {
      if (e.code === "AUTH") { B.signOut(); return hallMsg("Your sign-in ran out. Tap to sign in again.", "Sign in with Google", () => drive.signIn(true)); }
      hallMsg(e.message || "Something went wrong.", "Try again", renderHall);
    }
  }

  // Moving up into the top three in a category: remember last visit's ranks, and tell the scout once.
  function rankCheck() {
    const B = TN.board, key = `tn-hall-ranks-${B.uid()}`;
    let prev = {}; try { prev = JSON.parse(localStorage.getItem(key) || "{}"); } catch (e) { prev = {}; }
    const r = B.rankUps(prev, hall.scouts, B.uid());
    try { localStorage.setItem(key, JSON.stringify(r.now)); } catch (e) { /* ignore */ }
    return r.ups;
  }
  const RANK_WORD = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
  const rankWord = (n) => RANK_WORD[n] || `${n}th`;
  function rankUpPopup(ups) {
    if (TN.sounds) TN.sounds.rank();
    const best = Math.min(...ups.map((u) => u.to));
    const body = el("div", "rank-pop");
    body.dataset.notice = "1";
    const medal = el("div", `rank-medal m${best}`); medal.append(el("span", "rank-ring"), el("b", "", String(best)));
    medal.addEventListener("click", () => { medal.style.animation = "none"; void medal.offsetWidth; medal.style.animation = ""; if (TN.sounds) TN.sounds.rank(); });   // tap the medal to spin it again
    body.append(medal, el("p", "rank-lead", "Your hard work has paid off!"));
    for (const u of ups) {
      const t = TN.board.TABS.find((x) => x.id === u.tab);
      const line = el("p", "confirm-text");
      line.append(`You've advanced from ${rankWord(u.from)} to ${rankWord(u.to)} in `, el("strong", "", t.label.replace(/\n/g, " ")), ".");
      body.append(line);
    }
    body.append(el("p", "rank-lead", "Keep up the great work!"));
    const row = el("div", "confirm-row");
    const ok = el("button", "btn-primary slim", "OK"); ok.type = "button";
    ok.addEventListener("click", () => { closeSheet(); if (noticeQueue.length && $("sheet-wrap").hidden) notice(...noticeQueue.shift()); });
    row.append(ok); body.append(row);
    openSheet("", body, { noClose: true, center: true });
  }

  TN.rankUpPopup = rankUpPopup;   // test hook

  /** Not in the Hall yet: join it (pick a scout name) or just look. The name is only asked for after Join the Hall is tapped. */
  function hallChoose() {
    const join = el("button", "hall-btn", "Join the Hall"); join.type = "button";
    join.addEventListener("click", hallPickName);
    const look = el("button", "hall-btn", "View the Hall"); look.type = "button";
    look.addEventListener("click", async () => {
      hallMsg("Loading…");
      try { hall.scouts = (await TN.board.list()).concat(TN.seed.fakeScouts()); hall.loadedAt = Date.now(); hall.open = null; hallBoard(); }
      catch (e) { hallMsg(e.message || "Something went wrong.", "Try again", renderHall); }
    });
    const w = el("div", "hall-msg hall-actions"); w.append(join, look);
    $("hall-body").replaceChildren(el("div", "hall-title", "~ Hall of Scouts ~"), el("p", "hall-msg", "Join the Hall to appear on the high scores, or just view it without joining."), w);
  }

  function hallPickName() {
    const body = $("hall-body");
    const input = el("input"); input.type = "text"; input.maxLength = 16; input.autocomplete = "off"; input.autocapitalize = "off"; input.placeholder = "Your scout name"; input.setAttribute("aria-label", "Scout name");
    const err = el("div", "hall-err"); err.setAttribute("aria-live", "polite");
    const go = el("button", "hall-btn", "Join the Hall"); go.type = "button";
    go.addEventListener("click", async () => {
      err.textContent = ""; go.disabled = true;
      try {
        const why = await TN.board.claim(input.value.trim());
        if (why) { err.textContent = why; go.disabled = false; return; }
        const name = input.value.trim();
        await TN.board.push(name, await myStats());   // creates the scout's entry, so the name sticks
        localStorage.setItem("tn-board-name", name);
        await renderHall();
      } catch (e) { err.textContent = e.code === "AUTH" ? "Sign-in ran out. Go back and try again." : (e.message || "Try again."); go.disabled = false; }
    });
    const back = el("button", "hall-btn", "Back"); back.type = "button";
    back.addEventListener("click", hallChoose);
    const form = el("div", "hall-form"); form.append(input, err, go, back);
    body.replaceChildren(el("div", "hall-title", "~ Hall of Scouts ~"), el("p", "hall-msg", "Choose your username that will display on the high scores. Your username will be viewable by the team, along with your performance data. 3 to 16 letters, numbers or underscores. You can't change it later."), form);
    input.focus({ preventScroll: true });
  }

  const HALL_STAR = '<svg class="hall-star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.2 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z"/></svg>';
  /** The rank cell: places 1 to 3 show gold, silver and bronze stars (3, 2, 1); everyone else shows their number. */
  function hallRankCell(rank) {
    const c = el("span", "hall-r");
    if (rank >= 1 && rank <= 3) {
      c.classList.add("hall-medal", "m" + rank); c.setAttribute("role", "img"); c.setAttribute("aria-label", ["1st", "2nd", "3rd"][rank - 1] + " place");
      c.innerHTML = HALL_STAR.repeat(4 - rank);
    } else c.textContent = rank ? String(rank) : "—";
    return c;
  }
  function hallBoard() {
    hall.inProfile = false;
    $("hall-back").querySelector("span").textContent = "Home";
    const B = TN.board;
    const tab = B.TABS.find((t) => t.id === hall.tab) || B.TABS[0];
    const rows = B.rank(hall.scouts, tab.field, true);   // everyone on the team is listed, scouts with no score yet at the bottom
    const body = $("hall-body");
    const tabs = el("div", "hall-tabs"); tabs.setAttribute("role", "tablist");
    for (const t of B.TABS) {
      const b = el("button", "hall-tab", t.label); b.type = "button"; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(t.id === tab.id));
      b.addEventListener("click", () => { hall.tab = t.id; hall.open = null; hallBoard(); });
      tabs.append(b);
    }
    const table = el("div", "hall-table");
    const head = el("div", "hall-head"); head.append(el("span", "hall-r", "Rank"), el("span", "hall-n", "Name"), el("span", "", tab.unit === "mi" ? "Miles" : tab.unit === "POIs" ? "POIs" : tab.unit === "level" ? "Avg difficulty" : "Trails"));
    table.append(head);
    if (!rows.length) table.append(el("p", "hall-msg", "No scores yet. Finish a trail and sync to get on the board."));
    for (const s of rows) {
      const row = el("div", "hall-row" + (s.id === B.uid() ? " me" : ""));
      const main = el("button", "hall-row-main"); main.type = "button";
      main.append(hallRankCell(s.rank), el("span", "hall-n", s.username), el("span", "", fmtVal(tab, s)));
      main.addEventListener("click", () => { hall.open = hall.open === s.id ? null : s.id; hallBoard(); });
      row.append(main);
      if (hall.open === s.id) {
        const more = el("div", "hall-more"); const pb = el("button", "hall-btn alt", "See profile"); pb.type = "button";
        pb.addEventListener("click", () => hallProfile(s)); more.append(pb); row.append(more);
      }
      table.append(row);
    }
    body.replaceChildren(el("div", "hall-title", "~ Hall of Scouts ~"), el("div", "hall-sub", `Team of ${hall.scouts.length} ${hall.scouts.length === 1 ? "scout" : "scouts"}`), tabs, table, el("div", "hall-asof", `Data accurate as of ${new Date(hall.loadedAt || Date.now()).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}`), hallThemePicker());
  }

  function hallProfile(s) {
    const B = TN.board;
    const body = $("hall-body");
    const tile = (v, label) => { const t = el("div", "hall-tile"); t.append(el("b", "", String(v)), el("span", "", label)); return t; };
    const tiles = el("div", "hall-tiles");
    tiles.append(tile(s.trails || 0, "Trails"), tile(s.season || 0, "2027 season"), tile(Number(s.miles || 0).toLocaleString(undefined, { maximumFractionDigits: 1 }), "Miles"),
      tile(s.longest || 0, "Longest trail (mi)"), tile(s.bestDay || 0, "Best day"), tile(s.bestWeek || 0, "Best week"), tile(s.bestMonth || 0, "Best month"), tile(s.pois || 0, "POIs"), tile(Number(s.avgLevel || 0).toFixed(1), "Average difficulty level"), tile(s.streak || 0, "Day streak"));
    const ranks = el("div", "hall-ranks");
    ranks.append(el("div", "hall-ranks-head", "Ranks"));
    for (const t of B.TABS) {
      const r = B.rank(hall.scouts, t.field).find((x) => x.id === s.id);
      const line = el("div", "hall-rank-line");
      line.append(el("span", "hall-rank-cat", t.label.replace("\n", " ")), el("span", "hall-rank-val", r ? `#${r.rank}` : "—"), el("span", "hall-rank-of", r ? `out of ${hall.scouts.length}` : "not ranked"));
      ranks.append(line);
    }
    hall.inProfile = true;
    $("hall-back").querySelector("span").textContent = "Back";
    body.replaceChildren(el("div", "hall-title", s.username), el("div", "hall-sub", "Scout profile"), tiles, ranks);
  }


  // ---------- Trip plan (every scout) and Zone planner (managers) ----------
  const isManager = () => TN.zones.isManagerEmail(drive.account());
  const planNames = { plan: "plan-body", manager: "manager-body", nearby: "nearby-body" };
  const planMsg = (view, text, btnText, onBtn) => {
    const box = $(planNames[view]);
    const p = el("p", "plan-msg", text);
    box.replaceChildren(p);
    if (text === "Loading…") box.append(softRows());
    if (btnText) { const b = el("button", "btn-primary", btnText); b.type = "button"; b.addEventListener("click", onBtn); box.append(b); }
  };
  /** Gets the Firebase sign-in ready (quietly, from the Google sign-in you already have). Returns false if it showed a message instead. */
  async function planReady(view, after, force) {
    const B = TN.board;
    if (!B.ready()) { planMsg(view, "This isn't set up yet."); return false; }
    if (!navigator.onLine) { planMsg(view, "This needs signal. Try again when you're online.", "Try again", () => openView(view)); return false; }
    if (!drive.tokenValid() || !drive.hasScope("openid")) {
      if (drive.linked() && drive.account() && !sessionStorage.getItem("tn-quiet")) {
        sessionStorage.setItem("tn-quiet", "1"); sessionStorage.setItem("tn-return-view", view);
        drive.signIn(false, true); return false;
      }
      planMsg(view, "Sign in with Google first.", "Sign in with Google", () => { sessionStorage.setItem("tn-return-view", view); drive.signIn(true); });
      return false;
    }
    if (!B.signedIn()) { try { await B.signIn(drive.accessToken()); } catch (e) { planMsg(view, e.message || "Couldn't sign in.", "Try again", () => openView(view)); return false; } }
    try { if (!(await accountGate($(planNames[view]), after || (() => openView(view)), undefined, force))) return false; }
    catch (e) { if (e.code === "AUTH") { B.signOut(); planMsg(view, "Your sign-in ran out. Tap to sign in again.", "Sign in with Google", () => drive.signIn(true)); return false; } throw e; }
    return true;
  }

  // A button that fails quietly (storage, network) now says so once in a while, instead of nothing happening.
  let lastErrToast = 0;
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason, name = r && r.name, msg = String((r && r.message) || r || "");
    if (name === "AbortError" || /abort|Failed to fetch|NetworkError|Load failed/i.test(msg)) return;   // offline and cancelled things are normal
    if (Date.now() - lastErrToast < 20000) return;
    lastErrToast = Date.now();
    toast("Something went wrong. Try that again.", true);
  });

  // ---- Trail credits (see js/billing.js). Always on; nobody is blocked until payments (Worker + Stripe) are set up. ----
  async function creditsState() { return TN.billing.state(await db.all("areacards")); }
  let billingInit = false;
  async function paintCredits() {
    const chip = $("credits-chip");
    if (!TN.billing.on()) { chip.hidden = true; return; }
    if (!billingInit) { billingInit = true; try { await TN.billing.init(TN.board.uid() || (TN.account.cached() || {}).uid || ""); } catch (e) { /* ignore */ } }
    const s = await creditsState();
    chip.hidden = false; chip.querySelector("span").textContent = TN.billing.chipText(s);
    chip.classList.toggle("low", s.low && s.canStart); chip.classList.toggle("out", !s.canStart);
  }
  /** Quiet catch-up when there's signal: check the account, fetch the signed allowance, send finished trails to the ledger. */
  /** Finished trails go to Drive only after the server's ledger has them. Returns the ones that may go; the rest wait for the next sync. */
  async function ensureLedger(cards) {
    const need = cards.filter(TN.billing.counts);
    if (!need.length || !TN.board.ready()) return cards;
    try {
      if (navigator.onLine) {
        if (!TN.board.signedIn() && drive.tokenValid() && drive.hasScope("openid")) await TN.board.signIn(drive.accessToken());
        if (TN.board.signedIn()) await TN.billing.flushLedger(need, TN.board.api, TN.board.uid());
      }
    } catch (e) { /* those trails just wait */ }
    return cards.filter((c) => !TN.billing.counts(c) || TN.billing.inLedger(c));
  }

  let billingRun = null;
  /** One catch-up at a time: if one is already running, everyone waits for that one. */
  function billingSync() { return billingRun || (billingRun = billingSyncOnce().finally(() => { billingRun = null; })); }
  async function billingSyncOnce() {
    try {
      if (!navigator.onLine || !TN.board.ready()) return;
      if (!TN.board.signedIn()) { if (!drive.tokenValid() || !drive.hasScope("openid")) return; await TN.board.signIn(drive.accessToken()); }
      const uid = TN.board.uid();
      await TN.billing.init(uid);
      const r = await TN.account.check();
      if (r.state !== "active") { paintCredits(); return; }
      await TN.billing.refresh(await TN.board.idToken(), uid);
      await TN.billing.flushLedger(await db.all("areacards"), TN.board.api, uid);
    } catch (e) { /* quiet: it tries again next time */ }
    paintCredits();
  }
  /** Back from Stripe (?paid=1): wait for the credits to land, then thank them on the home screen. OK opens the side menu. */
  async function paymentReturn() {
    history.replaceState(null, "", location.pathname);
    show("areas");
    const wait = el("div"); wait.append(el("p", "confirm-text", "Finishing up…"));
    openSheet("Payment received", wait, { center: true, noClose: true, noFocus: true });
    let before = 0;
    try { before = (await TN.billing.init(TN.board.uid() || (TN.account.cached() || {}).uid || "")).bought || 0; } catch (e) { /* ignore */ }
    let after = before;
    for (let i = 0; i < 8; i++) {
      await billingSync();
      after = (await creditsState()).bought;
      if (after > before) break;
      await new Promise((r) => setTimeout(r, 2500));
    }
    closeSheet();
    const s = await creditsState(), added = after - before, left = Math.max(0, s.left);
    if (added > 0) { clearPending(); paymentPopup(added, left); }
    else {
      try { localStorage.setItem(PENDING_KEY, JSON.stringify({ before, at: Date.now() })); } catch (e) { /* ignore */ }
      notice("Still processing your payment", "We haven't had confirmation of your payment yet. Your trail credits will show up here as soon as it's confirmed.");
    }
  }
  /** The "Payment received" pop-up: one sentence per line. OK opens the side menu and the credits chip glows once. */
  function paymentPopup(added, left) {
    const lines = el("p", "confirm-text");   // one paragraph, one sentence per line, single spaced
    [`You've added ${added} new trail ${added === 1 ? "credit" : "credits"}.`, `You now have ${left} total trail ${left === 1 ? "credit" : "credits"}.`, "Enjoy exploring!"].forEach((t, k) => { if (k) lines.append(document.createElement("br")); lines.append(t); });
    notice("Payment received", lines, null, () => { setDrawer(true); setTimeout(glowChip, 450); });
  }
  // A payment that took too long is remembered on this phone. When the credits show up later (even hours after), the same pop-up appears.
  const PENDING_KEY = "tn-pay-pending", PENDING_DAYS = 7, PENDING_POLL_MS = 60 * 60 * 1000;
  const readPending = () => { try { const p = JSON.parse(localStorage.getItem(PENDING_KEY) || "null"); return p && typeof p.before === "number" && p.at ? p : null; } catch (e) { return null; } };
  const clearPending = () => { try { localStorage.removeItem(PENDING_KEY); } catch (e) { /* ignore */ } };
  let pendingBusy = false;
  async function checkPending() {
    const p = readPending();
    if (!p) return;
    if (Date.now() - p.at > PENDING_DAYS * 86400000) { clearPending(); return; }
    if (pendingBusy || !navigator.onLine || document.hidden) return;
    pendingBusy = true;
    try {
      await billingSync();
      const s = await creditsState();
      if (s.bought > p.before) { clearPending(); paymentPopup(s.bought - p.before, Math.max(0, s.left)); }
    } catch (e) { /* try again next time */ }
    pendingBusy = false;
  }
  /** One glowing line runs once around the credits chip (same layered glow as the topo lines) to show the new number. */
  function glowChip() {
    const chip = $("credits-chip"); if (!chip || chip.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    chip.querySelector(".chip-glow")?.remove();
    const r = chip.getBoundingClientRect(), pad = 7, W = r.width + pad * 2, H = r.height + pad * 2, NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "chip-glow"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.style.cssText = `width:${W}px;height:${H}px;left:${-pad}px;top:${-pad}px`;
    const mk = (w, op) => {
      const rc = document.createElementNS(NS, "rect");
      rc.setAttribute("x", pad - 3); rc.setAttribute("y", pad - 3); rc.setAttribute("width", r.width + 6); rc.setAttribute("height", r.height + 6); rc.setAttribute("rx", (r.height + 6) / 2);
      rc.setAttribute("pathLength", "100"); rc.setAttribute("fill", "none"); rc.setAttribute("stroke", "currentColor"); rc.setAttribute("stroke-width", w); rc.setAttribute("stroke-opacity", op); rc.setAttribute("stroke-linecap", "round");
      return rc;
    };
    [14, 12, 10, 8, 6, 4].forEach((w) => svg.append(mk(w, 0.05)));
    svg.append(mk(2, 0.85));
    chip.append(svg);
    setTimeout(() => svg.remove(), 4400);
  }
  async function startRegistration() {
    show("plan"); planMsg("plan", "Loading…");
    const ok = await planReady("plan", () => { show("areas"); notice("Account created", "You're all set. You can start trails."); billingSync(); });
    if (ok) { show("areas"); billingSync(); }
  }
  const COINS_ICON = '<svg class="title-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14c0 1.657 2.686 3 6 3s6-1.343 6-3-2.686-3-6-3-6 1.343-6 3z"/><path d="M9 14v4c0 1.656 2.686 3 6 3s6-1.344 6-3v-4"/><path d="M3 6c0 1.072 1.144 2.062 3 2.598s4.144.536 6 0c1.856-.536 3-1.526 3-2.598 0-1.072-1.144-2.062-3-2.598s-4.144-.536-6 0C4.144 3.938 3 4.928 3 6z"/><path d="M3 6v10c0 .888.772 1.45 2 2"/><path d="M3 11c0 .888.772 1.45 2 2"/></svg>';
  /** The buy screen: a − / + counter on each pack, a running total, then Checkout or Cancel. No X. */
  async function openBuy(why) {
    const s = await creditsState();
    const packs = TN.billing.packs(), qty = {};
    const body = el("div");
    body.append(el("p", "confirm-text", why || `You have ${Math.max(0, s.left)} ${Math.max(0, s.left) === 1 ? "trail" : "trails"} left.`));
    const list = el("div", "pack-list");
    const counts = {};
    for (const p of packs) {
      qty[p.id] = 0;
      const row = el("div", "pack-opt"), info = el("div", "pack-info");
      info.append(el("span", "pack-name", `${p.trails} ${p.trails === 1 ? "trail" : "trails"}`), el("span", "pack-price", p.price));
      const minus = el("button", "step-btn", "−"), plus = el("button", "step-btn", "+"), n = el("span", "step-n", "0");
      minus.type = plus.type = "button"; minus.setAttribute("aria-label", `Fewer ${p.trails}-trail packs`); plus.setAttribute("aria-label", `More ${p.trails}-trail packs`);
      minus.addEventListener("click", () => { qty[p.id] = Math.max(0, qty[p.id] - 1); paint(); });
      plus.addEventListener("click", () => { qty[p.id] = Math.min(20, qty[p.id] + 1); paint(); });
      const step = el("div", "stepper"); step.append(minus, n, plus);
      row.append(info, step); list.append(row); counts[p.id] = n;
    }
    const total = el("div", "pack-total"), tLines = el("div", "pack-lines"), tMain = el("strong", "", ""), tSub = el("small", "", "");
    total.append(tLines, tMain, tSub);
    const paint = () => {
      for (const p of packs) counts[p.id].textContent = String(qty[p.id]);
      const o = TN.billing.orderSummary(packs, qty);
      tMain.textContent = o.trails ? `${o.trails} ${o.trails === 1 ? "trail" : "trails"} · ${o.price}` : "Nothing selected";
      const short = TN.billing.shortBy(o);
      tLines.replaceChildren(...o.lines.map((l) => el("div", "", l)));   // one pack per row: "1 × 100", "3 × 50"
      tSub.textContent = !o.lines.length ? `Tap + to add a pack. Minimum order ${TN.billing.dollars(TN.billing.minCents())}.` : short ? `Add ${TN.billing.dollars(short)} more to check out.` : "";
    };
    paint();
    const row = el("div", "confirm-row"), cancel = el("button", "btn-ghost", "Cancel"), buy = el("button", "btn-primary", "Checkout");
    cancel.type = buy.type = "button";
    cancel.addEventListener("click", closeSheet);
    buy.addEventListener("click", async () => {
      const o = TN.billing.orderSummary(packs, qty);
      if (!o.trails) { tSub.textContent = "Add at least one pack first."; return; }
      const short = TN.billing.shortBy(o);
      if (short) { tSub.textContent = `Minimum order is ${TN.billing.dollars(TN.billing.minCents())}. Add ${TN.billing.dollars(short)} more to check out.`; return; }
      buy.disabled = true;
      try {
        if (!navigator.onLine) throw new Error("Checkout needs signal. Try again when you're online.");
        if (!TN.board.signedIn()) await TN.board.signIn(drive.accessToken());
        location.href = await TN.billing.checkout(Object.fromEntries(Object.entries(qty).filter(([, v]) => v > 0)), await TN.board.idToken());
      } catch (e) { buy.disabled = false; notice("Couldn't start the payment", e.message || "Try again."); }
    });
    row.append(cancel, buy); body.append(list, total, row);
    openSheet("Trail credits", body, { center: true, noFocus: true, noClose: true, titleIcon: COINS_ICON });
  }
  /** Before a brand-new trail is opened: needs an account, an active one, and credits. Returns true if they can go on. */
  async function creditsGate() {
    const s = await creditsState();
    {
      const a = TN.account.cached();
      if (!a || a.status === "none" || !a.status) {
        notice("Create your account", "Create your account first to start trails. It takes a minute and needs signal once.", (() => { const b = el("button", "btn-ghost slim", "Create account"); b.type = "button"; b.addEventListener("click", () => { closeSheet(); startRegistration(); }); return b; })());
        return false;
      }
      if (a.status !== "active") { notice("Account unavailable", TN.account.blockedText(a.status)); return false; }
    }
    if (!s.canStart && TN.billing.payReady()) { openBuy("You're out of trail credits. Pick a pack to keep going."); return false; }
    return true;
  }
  /** Everyone must have an account to use the app at all (config ACCOUNTS_REQUIRED). Until they do, only the sign-up screen shows. Their trails on the phone are untouched. */
  /** Take every location, trail and recording off this phone (the sheet link too). */
  async function wipeLocal() {
    for (const c of await db.all("areacards")) await db.del("areacards", c.key);
    for (const r of await db.all("recordings")) await db.del("recordings", r.id);
    state.areas = []; state.sheetLink = ""; state.sheetAreas = []; state.sheetCounts = {}; state.sheetCheckedAt = 0;
    await db.put("kv", [], "areas");
    for (const k of ["sheetLink", "sheetAreas", "sheetCounts", "sheetCheckedAt", "lastSync"]) await db.del("kv", k).catch(() => {});
    await db.put("kv", 1, "sheetCleared");
  }
  /** The locations on this phone belong to the account that was signed in. A different account starts with none. */
  async function ownerCheck() {
    try {
      const a = TN.account.cached(); if (!a || !a.uid) return;
      const was = localStorage.getItem("tn-owner");
      localStorage.setItem("tn-owner", a.uid);
      if (was && was !== a.uid) { await wipeLocal(); await renderAreas(); }
    } catch (e) { /* ignore */ }
  }
  function unlockApp() { document.body.classList.remove("gated"); document.querySelectorAll(".auth-welcome").forEach((n) => n.remove()); show("areas"); billingSync(); ownerCheck(); if (!drive.account() && drive.tokenValid()) drive.fetchAccount().then(() => renderSync()).catch(() => {}); }
  /** Shown once, right after an account is created. "Let's go" closes it and starts the tutorial. */
  function accountCreatedScreen(firstName) {
    const wrap = el("div", "tour-welcome auth-welcome");
    wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", "Account created");
    const ring = el("div", "ok-ring"); ring.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    const go = el("button", "tw-start", "Let's go"); go.type = "button";
    go.addEventListener("click", () => { wrap.remove(); document.dispatchEvent(new Event("tn-registered")); });
    wrap.append(ring, el("h2", "tw-title", `You're all set, ${firstName}`), el("p", "tw-sub ok-line", "Your account is ready."), el("p", "tw-slogan", "Get started scouting smarter!"), go);
    document.body.append(wrap);
    if (TN.topoglow) TN.topoglow.attach(wrap, true);
    go.focus();
  }
  /** The first screen for someone with no account on this phone: Sign in or Create account, plus Remember me. Both go through Google. */
  function renderAuthWelcome() {
    document.querySelectorAll(".auth-welcome").forEach((n) => n.remove());
    const wrap = el("div", "tour-welcome auth-welcome");
    wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", "Welcome to Trail Notes");
    const logo = el("img", "tw-logo"); logo.src = "img/logo-mark.svg"; logo.alt = "";
    const UNDER_CONSTRUCTION = false;   // sign-in is not switched on yet: the button says so. Set to false when it is.
    const go = () => {
      if (UNDER_CONSTRUCTION) {
        const was = cont.textContent; cont.textContent = "Under construction"; cont.disabled = true;
        setTimeout(() => { cont.textContent = was; cont.disabled = false; }, 2200);
        return;
      }
      if (!navigator.onLine) { note.textContent = "You need signal to continue. Try again when you're online."; return; }
      try { localStorage.setItem("tn-remember", remember.checked ? "1" : "0"); } catch (e) { /* ignore */ }
      sessionStorage.setItem("tn-return-view", "plan");
      drive.signIn(true);
    };
    const cont = el("button", "tw-start", "Start here"); cont.type = "button";
    cont.addEventListener("click", go);
    const rl = el("label", "agree-row remember-row"), remember = el("input"); remember.type = "checkbox"; remember.checked = true;
    rl.append(remember, el("span", "", "Remember me"));
    const note = el("p", "tw-note", "");
    const ver = el("button", "tw-ver", (($("app-version").textContent.match(/\d+\.\d+\.\d+/) || [""])[0] ? `v${($("app-version").textContent.match(/\d+\.\d+\.\d+/) || [""])[0]}` : "")); ver.type = "button"; ver.setAttribute("aria-label", "Version. Tap to check for updates");
    ver.addEventListener("click", () => { const b = document.querySelector(".ver-hit"); if (b) b.click(); });   // same check as the version in the menu
    const foot = el("div", "tw-foot"); foot.append(ver);
    wrap.append(logo, el("h2", "tw-title", "Welcome to Trail Notes"), el("p", "tw-sub", "Scout smarter."), cont, rl, note, foot);
    // Hold a finger down for half a second and everything fades away, leaving only the lines running like a screensaver. Tap to bring it all back.
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const HOLD_MS = 500;   // how long a finger must stay down
      let holdT = 0, sx = 0, sy = 0, press = 0, firedPress = -1;
      const setClear = (on) => {
        wrap.classList.toggle("clear", on);
        saverFull(on);
        if (TN.topoglow && TN.topoglow.dim) { if (on) setTimeout(() => { if (wrap.classList.contains("clear")) TN.topoglow.dim(); }, 380); else TN.topoglow.dim(); }   // the lines stop dimming behind the words once the words are gone
      };
      wrap.addEventListener("pointerdown", (e) => {
        press++;   // a new finger-down; the lift of the press that cleared the screen is never a tap
        if (wrap.classList.contains("clear")) return;
        if (e.target.closest("button, a, label, input")) return;
        sx = e.clientX; sy = e.clientY; clearTimeout(holdT);
        holdT = setTimeout(() => { firedPress = press; setClear(true); }, HOLD_MS);
      });
      const cancel = () => clearTimeout(holdT);
      wrap.addEventListener("pointerup", cancel); wrap.addEventListener("pointercancel", cancel);
      wrap.addEventListener("pointermove", (e) => { if (Math.abs(e.clientX - sx) > 12 || Math.abs(e.clientY - sy) > 12) cancel(); });
      wrap.addEventListener("click", () => { if (wrap.classList.contains("clear") && press !== firedPress) setClear(false); });
    }
    document.body.append(wrap);
    if (TN.topoglow) TN.topoglow.attach(wrap, true);
  }
  /** On a computer, the screensaver also takes the whole screen (hides the browser tabs and bar). Esc leaves it. Phones are skipped: iPhone can't hide its top bar. */
  const saverFull = (on) => {
    try {
      if (on) {
        const d = document.documentElement;
        if (document.fullscreenElement || !d.requestFullscreen) return;
        if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
        const p = d.requestFullscreen({ navigationUI: "hide" }); if (p && p.catch) p.catch(() => {});
      } else if (document.fullscreenElement && document.exitFullscreen) {
        const p = document.exitFullscreen(); if (p && p.catch) p.catch(() => {});
      }
    } catch (e) { /* ignore */ }
  };
  /** Hold a finger (or the mouse) on an empty part of Home for half a second: everything fades to the topo lines, glowing. Tap to come back. */
  function wireHomeSaver() {
    const HOLD_MS = 500;
    let holdT = 0, sx = 0, sy = 0;
    const reduced = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
    const show = () => {
      if (document.querySelector(".auth-welcome.saver")) return;
      const wrap = el("div", "tour-welcome auth-welcome clear saver");
      wrap.setAttribute("aria-hidden", "true");
      document.body.append(wrap);
      saverFull(true);
      if (TN.topoglow) TN.topoglow.attach(wrap, true);
      requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add("in")));
      let ready = false;
      const arm = () => setTimeout(() => { ready = true; }, 350);   // the lift of the press that opened it is not a tap
      window.addEventListener("pointerup", arm, { once: true, capture: true });
      wrap.addEventListener("click", () => {
        if (!ready) return;
        wrap.classList.remove("in");
        saverFull(false);
        setTimeout(() => wrap.remove(), 380);
      });
    };
    const cancel = () => clearTimeout(holdT);
    for (const [id, name] of [["view-areas", "areas"], ["view-area", "area"], ["view-card", "card"]]) {   // Home, the trail list, the trail
    const view = $(id);
    if (!view) continue;
    view.addEventListener("pointerdown", (e) => {
      if (state.view !== name || document.body.classList.contains("gated") || reduced()) return;
      if (e.target !== view && !(e.target.classList && e.target.classList.contains("page"))) return;   // empty space only, never a button or card
      if (!$("sheet-wrap").hidden || (TN.tour && TN.tour.running())) return;
      sx = e.clientX; sy = e.clientY; clearTimeout(holdT);
      holdT = setTimeout(show, HOLD_MS);
    });
    view.addEventListener("pointerup", cancel); view.addEventListener("pointercancel", cancel);
    view.addEventListener("pointermove", (e) => { if (Math.abs(e.clientX - sx) > 12 || Math.abs(e.clientY - sy) > 12) cancel(); });
    }
  }
  async function enforceAccount() {
    if (!(TN.config || {}).ACCOUNTS_REQUIRED) return;
    // One time, when accounts arrive: sign everyone out so they come back through the sign-up. Trails on the phone are not touched.
    try {   // "Remember me" off: sign out each time the app is closed and opened fresh
      if (localStorage.getItem("tn-remember") === "0" && !sessionStorage.getItem("tn-alive")) { drive.signOut(); TN.board.signOut(); TN.account.forget(); }
      sessionStorage.setItem("tn-alive", "1");
    } catch (e) { /* ignore */ }
    try {
      if (!localStorage.getItem("tn-accounts-v1")) { localStorage.setItem("tn-accounts-v1", "1"); drive.signOut(); TN.board.signOut(); TN.account.forget(); }
    } catch (e) { /* if storage is blocked, skip the reset */ }
    let a = TN.account.cached();
    if (a && a.status === "active" && !drive.linked()) { TN.account.forget(); a = null; }   // the app account IS the Google sign-in: no Google, no account on this phone, so back to Welcome
    if (a && a.status === "active") {
      // Known and active: carry on, and quietly re-check when online (a suspended account is locked out at the next open).
      ownerCheck();
      if (!navigator.onLine || !TN.board.ready() || !drive.tokenValid() || !drive.hasScope("openid")) return;
      try { if (!TN.board.signedIn()) await TN.board.signIn(drive.accessToken()); if ((await TN.account.check()).state === "active") return; } catch (e) { return; }
    }
    document.body.classList.add("gated"); show("plan"); planMsg("plan", "Loading…");
    if (!drive.tokenValid() || !drive.hasScope("openid")) { renderAuthWelcome(); return; }   // not signed in: Welcome, with Sign in or Create account
    if (await planReady("plan", unlockApp, true)) unlockApp();
  }
  /** Everyone registers once (name + terms) before using the online parts. Fills `host` with the sign-up form or a message and returns false if they can't go on yet. */
  async function accountGate(host, retry, style, force) {
    if (isManager() && !force) return true;
    const hall = style === "hall", btnCls = hall ? "hall-btn" : "btn-primary";
    const put = (...nodes) => host.replaceChildren(...nodes);
    const note = (t) => el("p", hall ? "hall-msg" : "plan-msg", t);
    let r;
    try { r = await TN.account.check(); } catch (e) {
      if (e.code === "AUTH") throw e;
      put(note(e.message || "Couldn't check your account."));
      const again = () => (document.body.classList.contains("gated") ? enforceAccount() : retry());   // while locked, Try again checks again. It never opens Home.
      const b = el("button", btnCls, "Try again"); b.type = "button"; b.addEventListener("click", again);
      const so = el("button", hall ? "hall-btn" : "btn-ghost", "Sign out and start over"); so.type = "button";
      so.addEventListener("click", () => { drive.signOut(); TN.board.signOut(); TN.account.forget(); again(); });
      host.append(b, so); return false;
    }
    if (r.state === "active") return true;
    if (r.state !== "none") { put(note(TN.account.blockedText(r.state))); return false; }
    const [lf, first] = field("First name", "text", ""); first.autocomplete = "given-name";
    const [ll, last] = field("Last name", "text", ""); last.autocomplete = "family-name";
    const [lp, phone] = field("Phone number", "tel", "", "(555) 555-5555"); phone.autocomplete = "tel"; phone.inputMode = "tel";
    phone.addEventListener("input", () => { const d = phone.value.replace(/\D/g, "").slice(0, 10); phone.value = d.length > 6 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d.length > 3 ? `(${d.slice(0, 3)}) ${d.slice(3)}` : d; });   // only 10 digits can be typed
    const agree = el("label", "agree-row"); const cb = el("input"); cb.type = "checkbox";
    const links = el("span"); links.append("I agree to the ");
    const t = el("a", "", "Terms of Service"); t.href = "terms.html"; t.target = "_blank"; t.rel = "noopener";
    const pv = el("a", "", "Privacy Policy"); pv.href = "privacy.html"; pv.target = "_blank"; pv.rel = "noopener";
    links.append(t, " and ", pv); agree.append(cb, links);
    const msg = el("p", hall ? "hall-msg" : "plan-sub"), go = el("button", btnCls, "Create account"); go.type = "button";
    go.addEventListener("click", async () => {
      msg.textContent = "";
      if (TN.account.nameProblem(first.value) || TN.account.nameProblem(last.value)) { msg.textContent = TN.account.nameProblem(first.value) || TN.account.nameProblem(last.value); return; }
      if (TN.account.phoneProblem(phone.value)) { msg.textContent = TN.account.phoneProblem(phone.value); return; }
      if (!cb.checked) { msg.textContent = "Agree to the Terms and Privacy Policy to continue."; return; }
      go.disabled = true;
      try {
        const bad = await TN.account.register({ first: first.value, last: last.value, email: drive.account(), phone: phone.value });
        if (bad) { msg.textContent = bad; go.disabled = false; return; }
        // A quiet heads-up to support that someone new registered (the relay emails it).
        try { TN.errlog.sendReport(($("app-version").textContent.match(/\d+\.\d+\.\d+/) || [""])[0], "New account", `${first.value.trim()} ${last.value.trim()} registered (${drive.account() || "no email"})`, () => ({ screen: "sign-up" })); } catch (e) { /* ignore */ }
        if (document.body.classList.contains("gated")) { unlockApp(); accountCreatedScreen(first.value.trim()); return; }
        retry();
      } catch (e) { msg.textContent = e.message || "Couldn't create your account."; go.disabled = false; }
    });
    const cancel = el("button", hall ? "hall-btn alt" : "btn-ghost", "Cancel"); cancel.type = "button";
    cancel.addEventListener("click", () => {
      if (document.body.classList.contains("gated")) { drive.signOut(); TN.board.signOut(); TN.account.forget(); enforceAccount(); }   // not signing up after all: back to Welcome
      else show("areas");
    });
    const card = el("div", hall ? "" : "plan-card center"); card.append(lf, ll, lp, agree, go, msg, cancel);
    const head = el(hall ? "div" : "h2", hall ? "hall-title" : "", hall ? "~ Hall of Scouts ~" : "Finish setting up your account");
    put(...(hall ? [head, el("p", "hall-msg", "Create your account to use the Hall, Plan a trip and Nearby scouts. You only do this once."), card] : [head, card]));
    return false;
  }
  const num = (v) => { const n = Number(String(v).replace(/[^\d.]/g, "")); return Number.isFinite(n) ? n : 0; };
  const field = (label, type, value, hint) => {
    const l = el("label", "", label); const i = el("input"); i.type = type; i.value = value == null ? "" : value; if (type === "number") i.inputMode = "decimal"; if (hint) i.placeholder = hint;
    l.append(i); return [l, i];
  };

  const NO_LOCATION = "Location unavailable. Allow location access in your phone's settings, then try again.";
  /** Where this device is now. { old: true } lets the Nearby map fall back to the last spot found in the past 12 hours when a fresh lookup fails (never for anything that records a position). */
  const getPos = (opt) => new Promise((res, rej) => {
    const old = !!(opt && opt.old);
    const keep = (c) => { try { localStorage.setItem("tn-lastpos", JSON.stringify({ latitude: c.latitude, longitude: c.longitude, at: Date.now() })); } catch (e) { /* ignore */ } };
    const last = () => { try { const l = JSON.parse(localStorage.getItem("tn-lastpos") || "null"); return l && Date.now() - l.at < 12 * 3600 * 1000 ? { latitude: l.latitude, longitude: l.longitude } : null; } catch (e) { return null; } };
    const fail = (e) => {
      TN.errlog.add("location", e);
      const l = old && (!e || e.code !== 1) ? last() : null;   // blocked on purpose (1) is never papered over
      if (l) res(l); else rej(Object.assign(new Error(NO_LOCATION), { geo: (e && e.code) || 0 }));
    };
    if (!navigator.geolocation) return fail(new Error("No location on this device."));
    const ok = (p) => { keep(p.coords); res(p.coords); };
    // One quiet second try: a computer finding its place from Wi-Fi often misses the first time.
    navigator.geolocation.getCurrentPosition(ok, (e) => { if (e && e.code === 1) return fail(e); navigator.geolocation.getCurrentPosition(ok, fail, { timeout: 15000, maximumAge: 600000 }); }, { timeout: 8000, maximumAge: 600000 });
  });
  /** If this scout turned on "share my last-seen location", store where they are now. Quiet if anything isn't ready. */
  async function shareLocationNow() {
    try {
      if (!TN.board.signedIn() || !navigator.onLine) return;
      if (localStorage.getItem("tn-offline") === "1") return;   // set to Offline in Nearby scouts: no location is shared
      const c = await getPos();
      await TN.zones.saveLocation(c.latitude, c.longitude);
    } catch (e) { /* location is optional */ }
  }

  async function renderPlan() {
    show("plan"); planMsg("plan", "Loading…");
    if (!(await planReady("plan"))) return;
    try {
      const box = $("plan-body");
      const acct = TN.account.cached() || {};
      const who = { first: acct.first || "", last: acct.last || "" };   // the name comes from the account they registered with: it is not asked again, but still goes to the manager
      const [lz, zip] = field("Starting location (ZIP code)", "text", ""); zip.maxLength = 5; zip.inputMode = "numeric";
      const [ld, dy] = field("Total number of days available", "number", "");
      const [lh, hr] = field("Number of travel hours available to reach destination (hours one way)", "number", "");
      const msg = el("p", "plan-sub");
      const save = el("button", "btn-primary", "Save my plan"); save.type = "button";
      save.addEventListener("click", async () => {
        msg.textContent = "";
        if (!/^\d{5}$/.test(zip.value.trim())) { msg.textContent = "Enter a 5-digit ZIP code."; return; }
        if (!(num(dy.value) > 0)) { msg.textContent = "Enter how many days you can work."; return; }
        if (!(num(hr.value) > 0)) { msg.textContent = "Enter how many hours you'll drive."; return; }
        save.disabled = true;
        try {
          if (!who.first || !who.last) { const r = await TN.account.check(); if (r && r.account) { who.first = r.account.first || who.first; who.last = r.account.last || who.last; } }
          await TN.zones.savePlan({ username: localStorage.getItem("tn-board-name") || "Scout", first: who.first, last: who.last, zip: zip.value.trim(), maxHours: num(hr.value), days: num(dy.value) });
          await shareLocationNow();
          notice("Trip data submitted", "", undefined, () => show("areas"));
        } catch (e) { msg.textContent = e.message || "Couldn't save."; }
        save.disabled = false;
      });
      const card = el("div", "plan-card center"); card.append(lz, ld, lh, save, msg);
      box.replaceChildren(el("h2", "", "Plan a trip"), el("p", "plan-sub", "Fill out this form with internet connection."), el("p", "plan-sub", "Your manager will use it to assign a zone to you."), card);
    } catch (e) { planMsg("plan", e.message || "Something went wrong.", "Try again", renderPlan); }
  }

  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const firstWord = (p) => String(p.first || p.username || "Scout").trim().split(/\s+/)[0];
  const scoutName = (p) => `${p.first || ""} ${p.last || ""}`.trim() || p.username || "Scout";

  /** Nearby scouts: choose public or private, and see where other scouts are. */
  /** First time only: a pop-up asks if they want to join. Joining is what lets them see (and be seen on) the map. */
  const nearbyWho = () => { try { return (TN.board.uid && TN.board.uid()) || "1"; } catch (e) { return "1"; } };   // the choice belongs to the account, not the phone
  const nearbyJoined = () => { try { return localStorage.getItem("tn-nearby-joined") === nearbyWho(); } catch (e) { return false; } };
  const askJoinNearby = () => new Promise((resolve) => {
    const body = el("div"); body.append(el("p", "confirm-text", "Other Trail Notes users can see your exact location if your profile is public, or a 20-mile radius if you pick private. You can go offline at any time."));
    const row = el("div", "confirm-row"), later = el("button", "btn-ghost", "Maybe later"), join = el("button", "btn-primary", "Join");
    later.type = join.type = "button";
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(); $("sheet-wrap").classList.remove("bw"); resolve(v); };
    later.addEventListener("click", () => finish(false)); join.addEventListener("click", () => finish(true));
    row.append(later, join); body.append(row); openSheet("Join Nearby scouts?", body, { center: true, noFocus: true, noClose: true });   // no X: they pick Maybe later or Join
  });
  /** Stand-in picture shown (blurred) behind the Join pop-up. It is not the live map, so nothing real shows until they join. */
  const nearbyGhost = () => {
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 320 220"); svg.setAttribute("class", "nearby-ghost"); svg.setAttribute("aria-hidden", "true");
    // A made-up map (it sits blurred behind the pop-up): land, a river, parks, streets at odd angles, and scouts scattered unevenly.
    svg.innerHTML = '<rect width="320" height="220" fill="#27312a"/>'
      + '<path d="M-10 150 C40 130 70 170 120 150 S200 105 250 125 S310 110 340 95 L340 125 C300 140 270 150 235 150 S160 185 110 182 S30 168 -10 182Z" fill="#2c4a5a"/>'
      + '<path d="M205 -5 L268 48 L246 78 L190 40Z" fill="#2f4a33"/><path d="M20 20 L82 12 L96 52 L40 70Z" fill="#2f4a33"/><path d="M230 170 L300 160 L312 215 L238 222Z" fill="#2f4a33"/>'
      + '<g stroke="#46544a" stroke-width="1.2" fill="none"><path d="M0 40 L320 70"/><path d="M0 88 L320 112"/><path d="M0 196 L320 176"/><path d="M60 0 L82 220"/><path d="M118 0 L150 220"/><path d="M178 0 L212 220"/><path d="M236 0 L282 220"/><path d="M0 120 L100 100"/><path d="M150 60 L320 30"/></g>'
      + '<g stroke="#8a7a52" fill="none" stroke-linecap="round"><path d="M-5 70 C70 60 120 95 190 82 S290 50 325 58" stroke-width="3.2"/><path d="M96 -5 C104 60 92 120 118 225" stroke-width="2.4"/><path d="M-5 206 C90 190 170 200 325 140" stroke-width="2.6"/></g>'
      + '<circle cx="133" cy="63" r="5.5" fill="#d4af37"/><circle cx="191" cy="99" r="5" fill="#9fb0a4"/><circle cx="262" cy="52" r="6" fill="#9fb0a4"/><circle cx="57" cy="108" r="5" fill="#d4af37"/><circle cx="284" cy="132" r="4.5" fill="#9fb0a4"/><circle cx="214" cy="171" r="5.5" fill="#d4af37"/><circle cx="31" cy="184" r="4.5" fill="#9fb0a4"/>';
    return svg;
  };
  /** Leaving Nearby scouts with a choice that isn't saved: ask first. */
  function unsavedNearby() {
    if (!$("sheet-wrap").hidden) return;
    const body = el("div"); body.append(el("p", "confirm-text", "You haven't saved your newly selected status."));
    const row = el("div", "confirm-row"), drop = el("button", "btn-ghost", "Discard"), keep = el("button", "btn-primary", "Save"); drop.type = keep.type = "button";
    drop.addEventListener("click", () => { closeSheet(); nearbyDirty = null; show("areas"); });
    keep.addEventListener("click", () => { closeSheet(); const b = document.getElementById("nearby-save"); if (b) b.click(); });
    row.append(drop, keep); body.append(row); openSheet("Not saved", body, { center: true, noFocus: true, noClose: true });
  }
  async function renderNearby() {
    if (!nearbyJoined()) {
      show("nearby");
      const g = el("div", "plan-card"); const gm = el("div", "zmap-box ghost-box"); gm.append(nearbyGhost()); g.append(el("h3", "", "MAP"), gm);
      $("nearby-body").replaceChildren(el("h2", "", "Nearby scouts"), g);
      if (!(await askJoinNearby())) { show("areas"); setDrawer(true); return; }   // Maybe later: back to the menu
      try { localStorage.setItem("tn-nearby-joined", nearbyWho()); } catch (e) { /* ignore */ }
    }
    show("nearby"); planMsg("nearby", "Loading…");
    if (!(await planReady("nearby"))) return;
    try {
      const N = TN.nearby, box = $("nearby-body");
      const [{ listing, contact: myContact }, all, got] = await Promise.all([N.getMine(), TN.zones.listAll("nearby"), getPos({ old: true }).catch(() => null)]);   // location is looked up at the same time, so the screen doesn't wait for it
      let pos = got;
      if (listing && pos) N.moveMe(listing, pos).catch(() => {});
      const saved = listing && listing.visibility;          // what's on the map right now
      try { localStorage.setItem("tn-offline", saved === "offline" ? "1" : "0"); } catch (e) { /* ignore */ }
      let vis = saved || "private";
      // Name, phone and email come from the account they registered with: nothing to type here, just choose what others may see.
      const acct = ((await TN.account.check().catch(() => null)) || {}).account || {};
      const myName = `${acct.first || ""} ${acct.last || ""}`.trim() || (listing && listing.name) || "Scout";
      const myPhone = TN.nearby.fmtPhone(String(acct.phone || "").replace(/^\+1/, "")), myEmail = acct.email || "";
      let was = {}; try { was = JSON.parse(localStorage.getItem("tn-nearby-show") || "{}"); } catch (e) { was = {}; }
      const hasC = (c, v) => !!v && String(c || "").includes(v);
      // One dropdown: what other scouts see for contact. Only the details on the account are offered.
      const opts = [["none", "Nothing (name only)"]];
      if (myPhone) opts.push(["phone", `Phone: ${myPhone}`]);
      if (myEmail) opts.push(["email", `Email: ${myEmail}`]);
      if (myPhone && myEmail) opts.push(["both", "Phone and email"]);
      const pick = el("select"); pick.setAttribute("aria-label", "Contact info others can see");
      for (const [v, t] of opts) { const o = el("option", "", t); o.value = v; pick.append(o); }
      const startPick = myContact ? (hasC(myContact, myPhone) && hasC(myContact, myEmail) ? "both" : hasC(myContact, myPhone) ? "phone" : hasC(myContact, myEmail) ? "email" : "none") : (was.pick || "none");
      pick.value = opts.some(([v]) => v === startPick) ? startPick : "none";
      const lpick = el("label", "", "Contact info others can see"); lpick.append(pick);
      const ln = el("p", "plan-sub", `You'll show as ${myName}.`), lc = el("div"); lc.append(lpick);
      const contactNow = () => [(pick.value === "phone" || pick.value === "both") && myPhone, (pick.value === "email" || pick.value === "both") && myEmail].filter(Boolean).join(" · ");
      const seg = el("div", "seg"), pubB = el("button", "", "Public"), privB = el("button", "", "Private"), offB = el("button", "", "Offline");
      pubB.type = privB.type = offB.type = "button";
      const STATUSES = ["Vacation", "Busy", "Personal"];
      let status = listing && STATUSES.includes(listing.offlineStatus) ? listing.offlineStatus : "";   // what managers see while you're offline. Going offline needs one.
      const lr = el("div", "plan-status"), lab = el("span", "small-label", "Status"), star = el("span", "req", " *"); star.hidden = true; lab.append(star); lr.append(lab);
      const stRow = el("div", "seg"); stRow.style.flexWrap = "wrap";
      const stBtns = STATUSES.map((t) => { const q = el("button", "", t); q.type = "button"; q.addEventListener("click", () => { status = status === t ? "" : t; stRow.classList.remove("need"); star.hidden = true; msg.textContent = ""; paintStatus(); }); stRow.append(q); return q; });
      const paintStatus = () => stBtns.forEach((q) => q.classList.toggle("on", q.textContent === status));
      paintStatus(); lr.append(stRow);
      const info = el("p", "plan-sub balanced"), msg = el("p", "plan-sub");
      const save = el("button", "btn-primary", "Save"); save.type = "button"; save.id = "nearby-save";
      const paint = () => {
        // Green = what is on the map now. Yellow = picked but not saved yet.
        for (const [b, v] of [[pubB, "public"], [privB, "private"], [offB, "offline"]]) { b.classList.toggle("on", saved === v); b.classList.toggle("pending", vis === v && saved !== v); }
        const changed = vis !== saved || (vis === "public" && contactNow() !== (myContact || ""));
        lr.hidden = vis !== "offline" || vis === saved;
        const asWho = saved === "public" ? ` as ${(listing && listing.name) || myName}${myContact ? `, ${myContact}` : ""}` : "";
        info.textContent = !changed ? (saved !== "offline" && !pos ? "You're set, but this app can't see your location, so you won't show on the map. Turn on location for this app." : saved === "offline" ? "Your location will not show on the map until you switch back to Public or Private." : `Your ${saved} profile is active on the map${asWho}.`)
          : vis === "offline" ? "Your location will not show on the map until you switch back to Public or Private."
          : vis === "public" ? "Only scouts who've joined Nearby scouts can see your exact location. They can tap your name to get your contact info." : "Scouts who have joined see only a wide circle around your area, never your exact spot. Your name and contact stay hidden.";
        ln.hidden = lc.hidden = vis !== "public";   // the choices only show for Public
        save.hidden = !changed;
      };
      pick.addEventListener("change", () => paint());
      nearbyDirty = () => vis !== saved || (vis === "public" && contactNow() !== (myContact || ""));
      pubB.addEventListener("click", () => { vis = "public"; paint(); });
      privB.addEventListener("click", () => { vis = "private"; paint(); });
      offB.addEventListener("click", () => { vis = "offline"; paint(); });
      seg.append(pubB, privB, offB); paint();
      save.addEventListener("click", async () => {
        msg.textContent = "";
        if (vis === "offline" && !status) { stRow.classList.add("need"); star.hidden = false; msg.textContent = "Choose a status to go offline."; lr.scrollIntoView({ block: "center", behavior: "smooth" }); return; }
        save.disabled = true;
        try {
          if (vis !== "offline" && !pos) { try { pos = await getPos({ old: true }); } catch (e) { /* ignore */ } }
          await N.save({ name: myName, contact: contactNow(), visibility: vis, pos: vis === "offline" ? null : pos, reason: status });
          try { localStorage.setItem("tn-offline", vis === "offline" ? "1" : "0"); } catch (e) { /* ignore */ }
          await TN.zones.setOffline(vis === "offline" ? status : "");
          try { if (vis === "public") localStorage.setItem("tn-nearby-show", JSON.stringify({ pick: pick.value })); } catch (e) { /* ignore */ }
          notice("Saved", !pos ? "Saved. Turn on location for this app to show on the map." : vis === "offline" ? "Your location will not show on the map until you switch back to Public or Private." : vis === "public" ? "Your public profile is active on the map." : "Your profile is now private.", undefined, renderNearby);
        } catch (e) { msg.textContent = e.message || "Couldn't save."; }
        save.disabled = false;
      });
      const card = el("div", "plan-card center"); card.append(el("span", "small-label", "Show me as"), seg, info);
      if (!pos) {   // asking again from a tap lets the browser or phone show its location question
        const again = el("button", "btn-ghost", "Turn on location"); again.type = "button";
        again.addEventListener("click", async () => {
          again.disabled = true;
          try { pos = await getPos(); renderNearby(); }
          catch (e) {
            again.disabled = false;
            msg.textContent = e.geo === 1 ? "Location is blocked for this site. Allow it with the lock icon in the address bar (or your phone's settings), then tap again."
              : e.geo === 2 ? "This device couldn't work out where you are. On a Mac, turn on Location Services for your browser in System Settings → Privacy & Security, and make sure Wi-Fi is on. Then tap again."
              : e.geo === 3 ? "Finding your location took too long. Tap again."
              : "Still can't see your location. Allow it for this site, then tap again.";
          }
        });
        card.append(again);
      }
      card.append(ln, lc, lr, save, msg);
      const mc = el("div", "plan-card"); const mapBox = el("div", "zmap-box"); mc.append(el("h3", "", "MAP"), mapBox);
      box.replaceChildren(el("h2", "", "Nearby scouts"), card, mc);
      const others = await N.others(all);
      const dots = others.map((d) => d.visibility === "public"
        ? { lat: d.lat, lon: d.lon, kind: "pub", label: String(d.name || "Scout").trim().split(/\s+/)[0], onTap: async () => {
            let c = ""; try { c = await N.contactOf(d.id); } catch (e) { /* hidden */ }
            notice(d.name || "Scout", c ? `Contact: ${c}` : "No contact shared.");
          } }
        : { lat: d.lat, lon: d.lon, kind: "priv", radiusMi: 15, label: "Private", onTap: () => notice("Private scout", "This scout's name and contact are hidden.") });
      if (pos && saved !== "offline") dots.push({
        ...(saved ? N.spot(pos, saved) : { lat: pos.latitude, lon: pos.longitude }), kind: "me", radiusMi: saved === "private" ? 15 : 0, label: "You",   // placed where others see you
        onTap: () => saved === "public" ? notice(`${listing.name || "You"} (how others see you)`, `Contact: ${myContact || "none shared"}`)
          : saved === "private" ? notice("Private scout (how others see you)", "Your name and contact are hidden.")
          : notice("You", "You're not on the map yet. Pick Public or Private and tap Save."),
      });
      TN.zones.drawMap(mapBox, dots, []);
    } catch (e) { planMsg("nearby", e.message || "Something went wrong.", "Try again", renderNearby); }
  }

  /** Managers: every registered account, with Suspend / Restore / Remove. Suspend is reversible; Remove locks the account out for good. */
  async function renderAccounts() {
    const box = $("manager-body");
    const mb = $("manager-back"); mb.querySelector("span").textContent = "Back"; mb.dataset.to = "tools";
    box.replaceChildren(el("h2", "", "MANAGE ACCOUNTS"), el("p", "plan-sub", "Loading…"));
    try {
      const list = (await TN.account.list()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      const card = el("div", "plan-card"); card.append(el("h3", "", `ACCOUNTS [${list.length}]`));
      if (!list.length) card.append(el("p", "plan-sub", "No one has registered yet."));
      const label = (a) => `${`${a.first || ""} ${a.last || ""}`.trim() || "Scout"}`;
      for (const a of list) {
        const row = el("div", "acct-row");
        const st = a.status === "suspended" ? "SUSPENDED" : a.status === "removed" ? "REMOVED" : "ACTIVE";
        const info = el("div", "acct-info"); const nm = el("div", "acct-name"), dot = el("span", `presence ${TN.account.isOnline(a) ? "on" : "off"}`); dot.setAttribute("role", "img"); dot.setAttribute("aria-label", TN.account.isOnline(a) ? "Online" : "Offline");
        nm.append(dot, el("strong", "", label(a).toUpperCase()));
        info.append(nm, el("small", "", a.status === "suspended" || a.status === "removed" ? `${a.email || ""} · ${st}` : a.email || ""), el("small", "", TN.account.activityText(a)));
        row.append(info);
        const act = (text, cls, status, q) => {
          const b = el("button", cls, text); b.type = "button";
          b.addEventListener("click", () => openSheetConfirm(`${text} ${label(a)}?`, q, async () => {
            try { await TN.account.setStatus(a.id, status); } catch (e) { notice("Not changed", e.message || "Try again."); return; }
            renderAccounts();
          }));
          return b;
        };
        if (a.status === "removed") { /* final */ }
        else if (a.status === "suspended") row.append(act("Restore", "btn-ghost slim acct-btn", "active", "They get their access back right away."), act("Remove", "btn-warn slim acct-btn remove", "removed", "This locks the account out for good."));
        else row.append(act("Suspend", "btn-warn slim acct-btn suspend", "suspended", "They lose access to the map, Hall and plans right away. You can restore them."), act("Remove", "btn-warn slim acct-btn remove", "removed", "This locks the account out for good."));
        card.append(row);
      }
      box.replaceChildren(el("h2", "", "MANAGE ACCOUNTS"), card);
    } catch (e) { box.replaceChildren(el("h2", "", "MANAGE ACCOUNTS"), el("p", "plan-sub", e.message || "Couldn't load accounts.")); }
  }
  const openSheetConfirm = (title, text, onYes) => {
    const body = el("div"); body.append(el("p", "confirm-text", text));
    const row = el("div", "confirm-row"), no = el("button", "btn-ghost", "Cancel"), yes = el("button", "btn-primary", "Yes"); no.type = yes.type = "button";
    no.addEventListener("click", closeSheet); yes.addEventListener("click", () => { closeSheet(); onYes(); });
    row.append(no, yes); body.append(row); openSheet(title, body, { center: true, noFocus: true, noClose: true });
  };
  /** The manager's home: Management tools. Zone control and Manage accounts live inside it. */
  function renderTools() {
    show("manager");
    const mb = $("manager-back"); mb.querySelector("span").textContent = "Back"; delete mb.dataset.to;
    if (!isManager()) { planMsg("manager", "This screen is for managers."); return; }
    const row = (title, sub, fn) => { const b = el("button", "plan-row stack manage-accts", ""); b.type = "button"; b.append(el("strong", "", title), el("small", "", sub)); b.addEventListener("click", fn); return b; };
    const card = el("div", "plan-card");
    card.append(
      row("ZONE CONTROL", "ASSIGN SCOUTS TO ZONES", renderManager),
      row("MANAGE ACCOUNTS", "SUSPEND OR REMOVE AN ACCOUNT", renderAccounts)
    );
    $("manager-body").replaceChildren(el("h2", "", "MANAGEMENT TOOLS"), card);
    window.scrollTo(0, 0);
  }
  async function renderManager() {
    show("manager");
    const mb = $("manager-back"); mb.querySelector("span").textContent = "Back"; mb.dataset.to = "tools";
    if (!isManager()) { planMsg("manager", "This screen is for managers."); return; }
    planMsg("manager", "Loading…");
    if (!(await planReady("manager"))) return;
    try {
      const Z = TN.zones;
      const plans = await Z.listAll("plans");
      const box = $("manager-body");
      // scouts who have sent a plan and are not in a zone yet: just their names; tap one to assign
      const open = plans.filter((p) => !p.assignedZone);
      const sc = el("div", "plan-card"); sc.append(el("h3", "", `ZONE ASSIGNMENTS PENDING [${open.length}]`));
      if (!open.length) sc.append(el("p", "plan-sub", "No scouts waiting for a zone."));
      for (const p of open) {
        const b = el("button", "scout-row", scoutName(p).toUpperCase() + (p.offlineStatus ? ` · OFFLINE (${String(p.offlineStatus).toUpperCase()})` : "")); b.type = "button";
        b.addEventListener("click", () => renderScoutAssign(p));
        sc.append(b);
      }
      // map: zones + where scouts were last seen (beta: mock scouts are included)
      const dots = Z.MOCK_SCOUTS.map((m) => ({ ...m, kind: "scout" }));
      for (const p of plans) if (p.lastLat != null && p.lastLon != null && p.lastSeen) dots.push({ lat: p.lastLat, lon: p.lastLon, label: firstWord(p), kind: "scout" });
      const mc = el("div", "plan-card"); mc.append(el("h3", "", "MAP"));
      const mapBox = el("div", "zmap-box"); mc.append(mapBox);
      // zones, with their active scouts
      const zc = el("div", "plan-card"); zc.append(el("h3", "", `ZONES [${Z.ZONES.length}]`));
      for (const z of Z.ZONES) {
        const row = el("button", "plan-row stack zone-row"); row.type = "button"; const nm = el("strong", "", z.name.toUpperCase()); nm.style.color = z.color; row.append(nm);
        const active = plans.filter((p) => p.assignedZone === z.name).map(scoutName);
        row.append(el("small", "", active.length ? `ACTIVE SCOUTS: ${active.join(", ")}` : "ACTIVE SCOUTS: NONE"));
        row.addEventListener("click", () => renderZoneDetail(z, plans));
        zc.append(row);
      }
      const h = el("h2", "", "ZONE CONTROL");
      box.replaceChildren(h, sc, mc, zc);
      Z.drawMap(mapBox, dots, Z.ZONES);
    } catch (e) { planMsg("manager", e.message || "Something went wrong.", "Try again", renderManager); }
  }
  /** One zone: every scout in it, how far apart they are, and when each was last seen there. Names turn yellow within 100 miles of another scout. */
  window.TN = window.TN || {}; TN.zoneDetail = (z, plans) => renderZoneDetail(z, plans);
  function renderZoneDetail(z, plans) {
    const Z = TN.zones, box = $("manager-body");
    const topBack = $("manager-back"); topBack.querySelector("span").textContent = "Back"; topBack.dataset.to = "scout";
    const inside = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [yi, xi] = poly[i], [yj, xj] = poly[j]; if ((yi > pt.lat) !== (yj > pt.lat) && pt.lon < ((xj - xi) * (pt.lat - yi)) / (yj - yi) + xi) c = !c; } return c; };
    const loc = (p) => (p.lastLat != null && p.lastLon != null ? { lat: p.lastLat, lon: p.lastLon } : null);
    const here = plans.filter((p) => p.assignedZone === z.name || (loc(p) && inside(loc(p), z.poly)));
    const date = (ms) => { if (!ms) return "never"; const d = new Date(Number(ms)); const t = (n) => String(n).padStart(2, "0"); return `${t(d.getMonth() + 1)}-${t(d.getDate())}-${d.getFullYear()}`; };
    const dist = new Map();
    for (const a of here) for (const b of here) if (a !== b && loc(a) && loc(b)) dist.set(a.id + "|" + b.id, Z.miles(loc(a), loc(b)));
    const near = (p) => here.some((o) => o !== p && dist.get(p.id + "|" + o.id) <= 100);
    const head = el("h2", "", z.name.toUpperCase()); head.style.color = z.color;
    const sc = el("div", "plan-card"); sc.append(el("h3", "", `SCOUTS IN THIS ZONE [${here.length}]`));
    if (!here.length) sc.append(el("p", "plan-sub", "No scouts in this zone."));
    for (const p of here) {
      const row = el("div", "plan-row stack");
      const top = el("div", "zone-scout"); const nm = el("strong", "", scoutName(p).toUpperCase()); if (near(p)) nm.classList.add("near");
      top.append(nm, el("small", "", p.offlineStatus ? `OFFLINE: ${String(p.offlineStatus).toUpperCase()}` : `LAST SEEN ${date(p.lastSeen).toUpperCase()}`)); row.append(top);
      for (const o of here) { const d = dist.get(p.id + "|" + o.id); if (o !== p && d != null) row.append(el("small", "", `${scoutName(o).toUpperCase()}: ${Math.round(d)} MI`)); }
      sc.append(row);
    }
    box.replaceChildren(head, sc);
    window.scrollTo(0, 0);
  }
  /** One scout's trip data and the zones that suit them, with checkboxes and Assign. */
  async function renderScoutAssign(p) {
    const Z = TN.zones, box = $("manager-body");
    box.replaceChildren(el("p", "plan-msg", "Loading…"));
    const topBack = $("manager-back"); topBack.querySelector("span").textContent = "Back"; topBack.dataset.to = "scout";
    p.pt = await Z.geocode(p.zip);
    const roads = p.pt ? await Z.roadDrive(p.pt, Z.ZONES) : null;
    const fits = p.pt ? Z.match(p, Z.ZONES, roads) : [];
    const card = el("div", "plan-card"); card.append(el("h3", "", scoutName(p).toUpperCase()));
    const row = el("div", "plan-row stack");
    row.append(el("small", "", `STARTING LOCATION: ${p.pt ? p.pt.label.toUpperCase() : "ZIP " + p.zip}`));
    row.append(el("small", "", `AVAILABILITY: ${p.maxHours || "ANY"} HOUR DRIVE | ${p.days} ${Number(p.days) === 1 ? "DAY" : "DAYS"}`));
    row.append(el("small", "sug", "ZONE COMPATIBILITY:"));
    let chosen = ""; const boxes = [];
    const assignBtn = el("button", "btn-primary slim", "Assign"); assignBtn.type = "button"; assignBtn.disabled = true;
    if (!fits.length) row.append(el("small", "", "NO ZONE FITS"));
    for (const f of fits) {
      const l = el("label", "plan-check"); const c = el("input"); c.type = "checkbox";
      c.addEventListener("change", () => { chosen = c.checked ? f.name : ""; boxes.forEach((o) => { if (o !== c) o.checked = false; }); assignBtn.disabled = !chosen; });
      boxes.push(c); l.append(c, el("span", "", f.name)); row.append(l);
    }
    assignBtn.addEventListener("click", () => {
      const cancel = el("button", "btn-ghost slim", "Cancel"); cancel.type = "button"; cancel.addEventListener("click", closeSheet);
      notice("Assign scout", `Assign ${scoutName(p)} to ${chosen}?`, cancel, async () => {
        try { await Z.assign(p.id, chosen); renderManager(); } catch (e) { toast(e.message); }
      });
    });
    card.append(row); if (fits.length) card.append(assignBtn);
    const kids = [card];
    if (p.pt && !roads) {
      const retry = el("button", "btn-ghost slim", "Try road times again"); retry.type = "button";
      retry.addEventListener("click", () => renderScoutAssign(p));
      kids.push(el("p", "plan-sub", "Road times weren't available, so these use rough straight-line estimates."), retry);
    }
    box.replaceChildren(...kids);
  }
  function openView(name) { if (name === "plan") renderPlan(); else if (name === "nearby") renderNearby(); else if (name === "manager") renderTools(); else if (name === "hall") { applyHallTheme(); show("hall"); renderHall(); } }

  /**
   * At sync: asks for the POI photos (from the camera roll), shrinks them, groups them by the day they were taken,
   * lets you untick any, and sends them to Drive ("Trail Notes / POI photos / <day>") for the Trail Engine to file.
   * Returns how many were sent. Never blocks the trail sync.
   */
  function poiPhotoStep() {
    return new Promise((resolve) => {
      const P = TN.poiPhotos;
      const done = (n) => { closeSheet(); resolve(n || 0); };
      const input = el("input"); input.type = "file"; input.accept = "image/jpeg,image/heic,image/heif,image/png"; input.multiple = true; input.hidden = true;
      const ask = el("div");
      ask.append(el("p", "confirm-text balanced", "Pick the POI photos for the trails you're sending."), el("p", "confirm-text balanced", "They come from your camera roll."));
      const row = el("div", "confirm-row");
      const none = el("button", "btn-ghost slim", "No photos"); none.type = "button"; none.addEventListener("click", () => done(0));
      const pick = el("button", "btn-primary slim", "Choose photos"); pick.type = "button"; pick.addEventListener("click", () => input.click());
      row.append(none, pick); ask.append(row, input);
      openSheet("POI photos", ask, { noClose: true, center: true });
      input.addEventListener("change", async () => {
        const files = [...input.files];
        if (!files.length) return;
        const wait = el("div"); wait.append(el("p", "confirm-text", "Getting your photos ready…"));
        openSheet("POI photos", wait, { noClose: true, center: true });
        try {
          const items = []; let unreadable = 0;
          for (const f of files) {
            try { items.push({ day: await P.takenDay(f), name: f.name || `photo-${items.length + 1}.jpg`, blob: await P.shrink(f), on: true }); }
            catch (e) { unreadable++; TN.errlog && TN.errlog.add("photo-prep", e); }   // too big for this phone's memory, or not a picture
          }
          if (!items.length) { closeSheet(); notice("POI photos", `${plural(unreadable, "photo", "photos")} could not be processed.`, undefined, () => resolve(0)); return; }
          items.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
          const review = el("div"); const urls = [];
          const send = el("button", "btn-primary slim"); send.type = "button";
          const count = () => { const n = items.filter((x) => x.on).length; send.textContent = `Send ${plural(n, "photo", "photos")}`; send.disabled = !n; };
          for (const day of [...new Set(items.map((x) => x.day))]) {
            const mine = items.filter((x) => x.day === day);
            const [y, m, d] = day.split("-").map(Number);
            review.append(el("span", "small-label", `${new Date(y, m - 1, d).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" })} · ${plural(mine.length, "photo", "photos")}`));
            const grid = el("div", "poi-thumbs");
            for (const it of mine) {
              const b = el("button", "poi-thumb on"); b.type = "button"; b.setAttribute("aria-pressed", "true");
              const img = el("img"); img.alt = ""; const u = URL.createObjectURL(it.blob); urls.push(u); img.src = u;
              b.append(img, el("span", "poi-tick", "\u2713"));
              b.addEventListener("click", () => { it.on = !it.on; b.classList.toggle("on", it.on); b.setAttribute("aria-pressed", String(it.on)); count(); });
              grid.append(b);
            }
            review.append(grid);
          }
          const r2 = el("div", "confirm-row");
          const skip = el("button", "btn-ghost slim", "Skip"); skip.type = "button"; skip.addEventListener("click", () => { urls.forEach(URL.revokeObjectURL); done(0); });
          const askKeep = (name) => new Promise((res) => {
            const q = el("div"); q.append(el("p", "confirm-text balanced", "A file with this name was already found. Keep or replace it?"));
            const r = el("div", "confirm-row");
            const keep = el("button", "btn-ghost slim", "Keep"); keep.type = "button";
            const rep = el("button", "btn-primary slim", "Replace"); rep.type = "button";
            keep.addEventListener("click", () => res("keep")); rep.addEventListener("click", () => res("replace"));
            r.append(keep, rep); q.append(r);
            openSheet(name, q, { noClose: true, center: true });
          });
          let sentTotal = 0;
          const upload = async (chosen) => {
            const w = el("div"); const line = el("p", "confirm-text", `Sending 0 of ${chosen.length}…`); w.append(line);
            openSheet("POI photos", w, { noClose: true, center: true });
            const res = await drive.uploadPhotos(chosen, (i) => { line.textContent = `Sending ${i + 1} of ${chosen.length}…`; }, async (name) => { const a = await askKeep(name); openSheet("POI photos", w, { noClose: true, center: true }); return a; });
            sentTotal += res.sent;
            closeSheet();
            if (!res.failed.length && !unreadable) { urls.forEach(URL.revokeObjectURL); resolve(sentTotal); return; }
            const why = res.stopped ? (drive.explain(res.stopped) || { text: "" }).text : "";
            const total = sentTotal + res.failed.length + unreadable;
            const extra = el("div", "confirm-row");
            const fin = el("button", "btn-ghost slim", "Done"); fin.type = "button";
            fin.addEventListener("click", () => { urls.forEach(URL.revokeObjectURL); closeSheet(); resolve(sentTotal); });
            extra.append(fin);
            if (res.failed.length) {
              const retry = el("button", "btn-primary slim", "Retry"); retry.type = "button";
              retry.addEventListener("click", async () => { closeSheet(); await upload(res.failed); });
              extra.append(retry);
            }
            const body = el("div");
            body.append(el("p", "confirm-text", `${sentTotal} of ${total} photos uploaded. ${total - sentTotal} failed.${why ? ` ${why}` : ""}`), extra);
            openSheet("POI photos", body, { noClose: true, center: true });
          };
          send.addEventListener("click", async () => {
            const chosen = items.filter((x) => x.on);
            await upload(chosen);
          });
          r2.append(skip, send); review.append(r2); count();
          openSheet("Confirm POI photos to upload", review, { noClose: true });
        } catch (e) { closeSheet(); notice("POI photos", "Couldn't read those photos.", undefined, () => resolve(0)); }
      });
    });
  }

  /** Forest road suggestions: save the roads around where the phone is when it has signal, and offer them while typing. */
  async function roadsFill() {
    try {
      const pos = await getPos();
      if (navigator.onLine) { const got = await TN.roads.refresh(pos.latitude, pos.longitude, db); if (got) console.info("Saved roads for", got, "squares"); }
      const list = await TN.roads.near(pos.latitude, pos.longitude, db, 600);
      $("road-list").replaceChildren(...list.map((l) => Object.assign(document.createElement("option"), { value: l })));
      state.roadsNone = !list.length;
    } catch (e) { state.roadsNone = true; /* no location or no signal: the boxes just take typed names */ }
    showRoadsNone();
  }
  /** Under each road box: say so when no Forest Service roads are saved for here. */
  function showRoadsNone() {
    document.querySelectorAll(".road-none").forEach((n) => { n.hidden = !state.roadsNone; });
  }
  /** Quiet, on app open with signal: save roads for the zone this scout is assigned to, and clear old squares. */
  async function roadsBackground() {
    try {
      await TN.roads.prune(db);
      if (!navigator.onLine || !TN.board.signedIn()) return;
      const plan = await TN.zones.getMyPlan();
      const z = plan && plan.assignedZone && TN.zones.ZONES.find((x) => x.name === plan.assignedZone);
      if (z) await TN.roads.refreshZone(z.poly, db);
    } catch (e) { TN.errlog.add("roads", e); }
  }

  /**
   * More than one device: combine this device's trails with the copies in Drive, then put the combined copy back.
   * Returns { changed, notes } (notes = things to tell the scout), or { failed: { title, text } } when it couldn't be done.
   */
  async function deviceSync() {
    const out = { changed: 0, notes: [] };
    if (!navigator.onLine || !drive.tokenValid()) return out;
    const D = TN.devsync;
    try {
      const files = await drive.listDevices();
      const byName = new Map(files.map((f) => [f.name, f]));
      let skewed = false;
      const read = async (f) => {
        const j = await drive.readDevice(f.id);
        if (j && j._wroteAt && f.modifiedTime && Math.abs(j._wroteAt - Date.parse(f.modifiedTime)) > 60000) skewed = true;
        if (j && typeof j === "object") delete j._wroteAt;
        return j;
      };
      const stamp = (j) => JSON.stringify(Array.isArray(j) ? { _list: j, _wroteAt: Date.now() } : { ...j, _wroteAt: Date.now() });
      // Locations
      const areasFile = byName.get("areas.json");
      let remoteAreas = [];
      if (areasFile) { try { const j = await read(areasFile); remoteAreas = Array.isArray(j) ? j : (j && j._list) || []; } catch (e) { if (e.code) throw e; out.notes.push("Sync completed. The locations file was damaged and skipped."); } }
      // Demo data (the Seed data button) stays on this phone only: it never goes to Drive and never comes back from it.
      const isDemoArea = (x) => !!x && (x.demo || x.id === TN.seed.AREA_ID);
      const remoteAll = remoteAreas;
      remoteAreas = remoteAreas.filter((x) => !isDemoArea(x));
      const realAreas = state.areas.filter((x) => !isDemoArea(x)), demoAreas = state.areas.filter(isDemoArea);
      const mergedAreas = D.mergeAreas(realAreas, remoteAreas.filter((x) => realAreas.some((l) => l.id === x.id)));   // Drive never adds a location to this phone: the Trail List sheet decides which locations exist
      const driveAreas = D.mergeAreas(mergedAreas, remoteAreas);   // the file on Drive keeps what it had
      if (!D.same(mergedAreas, realAreas)) { const cur = state.area && state.area.id; state.areas = [...mergedAreas, ...demoAreas]; if (cur) state.area = state.areas.find((a) => a.id === cur) || state.area; await saveAreas(); out.changed++; }
      if (!D.same(driveAreas, remoteAll)) await drive.writeDevice("areas.json", stamp(driveAreas));
      // Trails: everything on Drive and everything here
      const demoPrefix = `card_${TN.seed.AREA_ID}_`;
      const local = new Map((await db.all("areacards")).filter((c) => c.area !== TN.seed.AREA_ID).map((c) => [c.key, c]));
      const nameOf = (c) => `card_${c.key.replace(/[^A-Za-z0-9_-]/g, "_")}.json`;
      const names = new Map();
      for (const f of files) if (/^card_.+\.json$/.test(f.name) && !f.name.startsWith(demoPrefix)) names.set(f.name, f);
      for (const c of local.values()) if (!names.has(nameOf(c))) names.set(nameOf(c), null);
      for (const [name, f] of names) {
        let remote = null;
        if (f) {
          try { remote = await read(f); } catch (e) {
            if (e.code) throw e;
            const mineC = [...local.values()].find((c) => nameOf(c) === name);
            out.notes.push(`Sync completed. The file for ${mineC ? `${mineC.name || "trail " + mineC.number}` : name} was damaged and skipped.`);
            continue;
          }
        }
        const mine = remote ? local.get(remote.key) : [...local.values()].find((c) => nameOf(c) === name);
        if (!mine && !remote) continue;
        if (remote && !state.areas.some((a) => a.id === remote.area)) continue;
        if (mine && (mine.stub || isSubmittedCard(mine))) { if (f) await drive.removeDevice(f.id).catch(() => {}); continue; }   // submitted trails need no working copy: an old one is trashed so it can't bring the full trail back
        const merged = D.mergeCard(mine, remote);
        const mineChanged = !mine || !D.same(D.content(merged), D.content(mine));
        if (mineChanged) {
          const toSave = { ...merged, updatedAt: Math.max(merged.updatedAt || 0, Date.now()) };   // anything combined goes to Drive again on the next send
          await db.put("areacards", toSave); local.set(toSave.key, toSave);
          if (state.current && state.current.key === toSave.key) state.current = toSave;
          state.cards.set(toSave.number, toSave);
          out.changed++;
        }
        if (!remote || !D.same(D.content(merged), D.content(remote))) await drive.writeDevice(name, stamp(D.forDrive(merged)));
      }
      if (skewed) out.notes.push("Two devices detected during sync. Their clocks are not aligned. Align the clocks and sync again.");
    } catch (e) {
      TN.errlog && TN.errlog.add("device-sync", e);
      out.failed = drive.explain(e) || { title: "Device sync unsuccessful", text: "Your trails on this device are safe. Please submit a bug report." };
    }
    return out;
  }

  async function nothingToSync(all) {
    all = all || (await db.all("areacards"));
    const any = all.some((c) => !!c.updatedAt && isFinished(c));
    notice(any ? "Up to date" : "Nothing to sync", any ? "All completed trails synced." : "No completed trails found.");
  }

  /** Keeps the Google login fresh without anyone noticing: when it is about to run out (or has) and there is signal, it is renewed quietly from Home. No pop-ups. Offline, or if Google says no, nothing is shown and the trails stay open. */
  function autoRenew() {
    try {
      if (document.body.classList.contains("gated") || state.view !== "areas") return;
      if (!navigator.onLine || !drive.linked() || !drive.account()) return;
      if (drive.tokenLeft() > 10 * 60000) return;
      if (Date.now() - Number(localStorage.getItem("tn-renew-at") || 0) < 10 * 60000) return;   // not more than once in 10 minutes
      localStorage.setItem("tn-renew-at", String(Date.now()));
      sessionStorage.setItem("tn-quiet-sync", "1"); sessionStorage.setItem("tn-auto-renew", "1");
      drive.signIn(false, true);
    } catch (e) { /* ignore */ }
  }

  async function runSync(quiet, tapped) {
    if (state.syncing) return;
    if (document.body.classList.contains("gated")) return;   // no account yet: nothing syncs, no pop-ups, until the account exists
    if (!navigator.onLine) { if (!quiet) notice("Device is offline", "Sync when you have signal."); return; }
    if (!drive.tokenValid()) {
      if (quiet) return;
      if (tapped && drive.linked() && !(await db.all("areacards")).some(isWaiting) && !((await db.get("kv", "offpois")) || []).some((p) => !p.syncedAt)) { await nothingToSync(); return; }   // nothing to upload: no need to renew the sign-in               // never yank you out of the app on its own
      if (drive.account() && !sessionStorage.getItem("tn-quiet-sync")) { sessionStorage.setItem("tn-quiet-sync", "1"); drive.signIn(false, true); return; }   // already known: renew quietly, no account page
      sessionStorage.removeItem("tn-quiet-sync");
      drive.signIn(true);              // Google asks once, then sends you straight back and it syncs
      return;
    }
    const ds = await deviceSync();
    if (ds.changed) { await renderAreas(); if (state.view === "area") renderArea(); }
    if (ds.failed) { if (!quiet) notice(ds.failed.title, ds.failed.text); if (ds.failed.title !== "Device sync unsuccessful") return; }
    if (ds.notes.length && !quiet) notice("Device sync", ds.notes.join("\n\n"));
    const all = await db.all("areacards");
    const waitingAll = all.filter(isWaiting);
    const todo = await ensureLedger(waitingAll);
    if (waitingAll.length > todo.length && !todo.length) {   // nothing may go yet: the server didn't take them
      if (!quiet) notice("Not synced yet", "Trail Notes couldn't record your finished trails with the server. Check your signal and try again. Your trails are safe on this phone.");
      return;
    }
    if (!todo.length) {
      const offWaiting = ((await db.get("kv", "offpois")) || []).some((p) => !p.syncedAt);
      if (offWaiting) {
        const n = await syncPoiFiles([]);
        if (n) { boardPush().catch(() => {}); await renderSync(all); if (!quiet) notice("Synced", `Sent ${n} off-trail POI ${n === 1 ? "file" : "files"} to your Google Drive.`, driveLink("Open in Drive")); return; }
      }
      boardPush().catch(() => {});
      await renderSync(all);
      if (tapped) await nothingToSync(all);
      return;
    }
    const photosSent = quiet ? 0 : await poiPhotoStep();
    state.syncing = true;
    state.syncError = "";
    $("sync-btn").disabled = true; $("sync-btn").classList.remove("pulse");
    const prog = $("sync-progress");
    $("sync-title").textContent = `Syncing 0 of ${todo.length} trails`;
    $("sync-sub").textContent = "";
    prog.hidden = false; prog.firstElementChild.style.width = "0%";
    $("sync-dot").replaceWith(Object.assign(loader(true), { id: "sync-dot" }));
    try {
      const files = todo.map((card) => {
        const area = state.areas.find((a) => a.id === card.area) || { id: card.area, name: card.area || "Trails" };
        return { card, name: syncName(area, card), json: JSON.stringify(syncPayload(area, card), null, 1) };
      });
      await drive.upload(files, async (i) => {
        const c = files[i].card;
        await db.put("areacards", { ...c, syncedAt: Date.now() });   // keeps updatedAt, so it isn't "waiting" any more
        $("sync-title").textContent = `Syncing ${i + 1} of ${todo.length} trails`;
        prog.firstElementChild.style.width = `${Math.round(((i + 1) / todo.length) * 100)}%`;
      });
      await db.put("kv", Date.now(), "lastSync");
      await syncPoiFiles(files.map((f) => f.card));
      let sheetNote = "";
      sheetProblem = "";
      try { sheetNote = await markTrackedOnSheets(files.map((f) => f.card)); } catch (e) { sheetNote = ""; TN.errlog && TN.errlog.add("sheet-status", e); sheetProblem = `Please submit a bug report. (error: ${String((e && e.message) || e).replace(/\s+/g, " ").slice(0, 70)})`; }
      const who = drive.account();
      const msg = `Sent ${plural(todo.length, "trail", "trails")} to the Trail Notes folder in your Google Drive${who ? ` (${who})` : ""}. To check, open Drive and look for that folder.${sheetNote}${photosSent ? ` Also sent ${plural(photosSent, "POI photo", "POI photos")}.` : ""}`;
      TN.errlog.send(($("app-version").textContent.match(/\d+\.\d+\.\d+/) || [""])[0], () => ({ screen: state.view }));   // quiet: the support team gets the log, the scout never sees it
      if (sheetProblem) notice("Synced", `Trails synced to Google Drive. Trail List status was not updated. ${sheetProblem}`, driveLink("Open in Drive"));
      else if (quiet) toast(`Synced ${plural(todo.length, "trail", "trails")} to Drive`);
      else notice("Synced", msg, driveLink("Open in Drive"));
    } catch (e) {
      const x = drive.explain(e);
      TN.errlog && TN.errlog.add("sync", e);
      state.syncError = x ? `${x.title}. ${x.text}` : e.message;
      if (quiet) toast(state.syncError); else notice(x ? x.title : "Sync problem", x ? x.text : e.message);
    } finally {
      state.syncing = false;
      boardPush().catch(() => {});
      state.cards = state.area ? new Map((await db.cardsIn(state.area.id)).map((c) => [c.number, c])) : state.cards;
      await renderSync();
    }
  }

  /** A state's tinted outline with its code underneath (a plain code badge for a state with no outline yet, a folder when there is no state). */
  function stateIcon(code) {
    const wrap = el("span", "state-ico");
    const path = code && TN.states.OUTLINES[code];
    if (!code) {
      const f = icon("M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z");
      f.classList.add("folder-icon");
      wrap.append(f);
      return wrap;
    }
    if (path) wrap.append(icon(path));
    wrap.append(el("i", "", code));
    if (!path) wrap.classList.add("no-shape");
    return wrap;
  }

  async function renderAreas() {
    const all = await db.all("areacards");
    const list = $("area-list");
    list.textContent = "";
    const shown = state.areas.filter((x) => x.trails.length);   // a location with no trails yet stays off Home until it has some
    $("no-areas").hidden = shown.length > 0;
    // Locations come back from your account with their sheet attached, but the Home sheet link is saved per phone: pick it up from them, unless you unlinked it on purpose.
    if (!state.sheetLink && !(await db.get("kv", "sheetCleared").catch(() => 0))) {
      const withSheet = state.areas.find((x) => x.sheetLink);
      if (withSheet) { state.sheetLink = withSheet.sheetLink; db.put("kv", withSheet.sheetLink, "sheetLink").catch(() => {}); setTimeout(() => refreshSheetAreas(), 0); }
    }
    renderSheetPanel();
    let allDone = 0, allTrails = 0;
    const S = TN.states;
    const card = (a) => {
      const cards = all.filter((c) => c.area === a.id && a.trails.some((t) => t.number === c.number));   // only trails on this list count, so "done" can never beat the total
      let done = 0, check = 0;
      for (const c of cards) {
        if (isFinished(c)) done++;
        else if (progress(c, a).unclear) check++;
      }
      const frac = a.trails.length ? Math.min(1, done / a.trails.length) : 0;
      allDone += done; allTrails += a.trails.length;
      const { code, short } = S.parseArea(a.name);
      const b = el("button", `trail-card${check ? " check" : ""}`);
      b.type = "button";
      b.append((() => {
        const main = el("div", "trail-main");
        main.append(el("strong", "", short));
        main.append(el("span", check ? "check" : "", `${plural(a.trails.length, "trail", "trails")} · ${done} done${check ? ` · ${check} to check` : ""}`));
        return main;
      })(), pctRing(frac), (() => { const chev = icon("M9 5l7 7-7 7"); chev.classList.add("chev"); return chev; })());
      b.addEventListener("click", () => { grow = { rect: b.getBoundingClientRect(), at: Date.now() }; openArea(a.id); });
      return b;
    };
    const groups = S.group(shown);
    for (const g of groups) {
      const box = el("div", "state-group");
      const head = el("div", "state-head");
      head.append(stateIcon(g.code), el("span", "", g.name));
      box.append(head);
      const inner = el("div", "card-list");
      for (const a of g.areas) inner.append(card(a));
      box.append(inner);
      list.append(box);
    }
    await loadWaiting();
    await renderSync(all);
  }

  // ---------- one area: its trails ----------

  async function openArea(id) {
    const a = state.areas.find((x) => x.id === id);
    if (!a) return;
    state.area = a;
    state.cards = new Map((await db.cardsIn(a.id)).map((c) => [c.number, c]));
    $("check-status").textContent = "";
    $("area-desc").value = a.desc || "";
    if (state.descButton) state.descButton();
    state.vehicleUnlocked = false;
    renderVehicle(a);
    await loadWaiting();
    renderArea();
    show("area");
  }

  /** One trail's row (a button) as it shows on a location's list or the Submitted screen. */
  function trailRow(a, t, card) {
    const p = progress(card, a);
    const b = el("button", "trail-card");
    b.type = "button";
    if (card.status === "abandoned") b.classList.add("abandoned");
    else if (card.status === "done") b.classList.add("done");
    else if (p.unclear) b.classList.add("check");
    else if (card.savedForLater) b.classList.add("inprogress");
    const main = el("div", "trail-main");
    main.append(el("strong", "", t.name));
    let sub, subClass = "";
    if (card.status === "abandoned") sub = `${OUTCOME_LABEL[card.outcome] || "Abandoned"}${card.abandonReason ? ` · ${card.abandonReason}` : ""}`;
    else if (card.status === "done") sub = `Completed${p.waiting ? " · a recording still needs turning into text" : ""}`;
    else if (p.unclear) { sub = plural(p.unclear, "answer to check", "answers to check"); subClass = "check"; }
    else if (p.waiting) { sub = "A recording still needs turning into text"; subClass = "check"; }
    else if (card.savedForLater) { sub = `In progress · ${p.answered} of ${p.total} answered`; subClass = "check"; }
    else sub = `${t.date ? t.date + " · " : ""}${p.answered ? `${p.answered} of ${p.total} answered` : "not started"}`;
    main.append(el("span", subClass, sub));
    b.append(el("span", "num-badge", `#${t.number}`), main, card.status === "abandoned" ? ring({ ...p, answered: 0, unclear: 1, total: 1, abandoned: true }) : ring(p));
    b.addEventListener("click", () => { grow = { rect: b.getBoundingClientRect(), at: Date.now() }; openCard(t.number); });
    return b;
  }

  function renderArea() {
    renderTimingStrip().catch(() => {});
    const a = state.area;
    $("area-name").textContent = a.name;
    $("area-sub").textContent = plural(a.trails.length, "trail", "trails");
    const list = $("card-list");
    list.textContent = "";
    let finished = 0, submitted = 0;
    for (const t of a.trails) {
      const card = state.cards.get(t.number) || blankCard(a.id, t);
      if (isFinished(card)) finished++;
      if (card.stub) continue;   // accepted or rejected: only its tally is kept
      if (isSubmittedCard(card)) { submitted++; continue; }   // lives on the Submitted screen
      list.append(trailRow(a, t, card));
    }
    if (submitted) {
      const row = el("button", "btn-ghost wide", `Submitted (${submitted})`); row.type = "button";
      row.addEventListener("click", () => { renderSubmitted(); show("submitted"); });
      list.append(row);
    }
    setBar("area-progress", a.trails.length ? finished / a.trails.length : 0);
    $("check-sheet").hidden = !a.sheetLink;
  }

  /** The Submitted screen: this location's trails that are with the reviewers. */
  function renderSubmitted() {
    const a = state.area;
    $("submitted-back-name").textContent = a.name;
    const list = $("submitted-list");
    list.textContent = "";
    let n = 0;
    for (const t of a.trails) {
      const card = state.cards.get(t.number);
      if (!isSubmittedCard(card)) continue;
      n++;
      list.append(trailRow(a, t, card));
    }
    $("submitted-sub").textContent = plural(n, "trail", "trails");
    if (!n) list.append(el("p", "confirm-text", "Nothing is waiting for review."));
  }

  /** Trails whose Drive files still need trashing (kept so it carries on if the Google sign-in has run out). */
  async function queueDriveTrash(base) {
    const q = (await db.get("kv", "drivetrash")) || [];
    if (!q.includes(base)) await db.put("kv", [...q, base], "drivetrash");
  }
  async function drainDriveTrash() {
    if (!navigator.onLine || !drive.tokenValid()) return;
    const q = (await db.get("kv", "drivetrash")) || [];
    if (!q.length) return;
    const left = [];
    for (let i = 0; i < q.length; i++) {
      try { await drive.removeTrail(q[i]); } catch (e) { left.push(...q.slice(i)); break; }   // stop at the first problem; the rest wait
    }
    if (left.length !== q.length) await db.put("kv", left, "drivetrash");
  }

  /** Quiet check: when the sheet says Accepted or Rejected (any kind of rejected) for a submitted trail, the trail leaves the phone with its recordings. Its tally stays. Never runs without a readable sheet. */
  async function reviewSubmitted() {
    if (!navigator.onLine) return 0;
    const D = TN.devsync;
    await drainDriveTrash().catch(() => {});
    const submitted = (await db.all("areacards")).filter(isSubmittedCard);
    if (!submitted.length) return 0;
    let n = 0;
    for (const a of state.areas) {
      const mine = submitted.filter((c) => c.area === a.id);
      if (!mine.length || !a.sheetLink || !a.sheetTab) continue;
      let rows;
      try { rows = await fetchRows(a.sheetLink, a.sheetTab); } catch (e) { continue; }
      if (parse.tabIsMissing(rows, a.sheetTab)) continue;
      const results = D.reviewResults(rows);
      const decided = mine.filter((c) => results.get(c.number));
      const ok = new Set((await ensureLedger(decided)).map((c) => c.key));   // a trail leaves only once the server's ledger has it
      for (const c of decided) {
        const res = results.get(c.number);
        if (!ok.has(c.key)) continue;
        await queueDriveTrash(trailBase(a, c));
        for (const r of await db.byCard(a.id, c.number)) await db.del("recordings", r.id);
        await db.put("areacards", D.toStub(c, res));
        n++;
      }
    }
    if (n) {
      await drainDriveTrash().catch(() => {});
      state.cards = state.area ? new Map((await db.cardsIn(state.area.id)).map((c) => [c.number, c])) : state.cards;
      if (state.view === "area") renderArea(); else if (state.view === "submitted") renderSubmitted(); else if (state.view === "areas") await renderAreas();
    }
    return n;
  }

  // ---------- New area / Add trails: paste or import ----------
  // Both ways fill a preview first; one Create / Add button at the bottom saves it.

  function openStart(mode) {
    state.startMode = mode;
    state.pending = null;
    const adding = mode === "add";
    $("start-title").textContent = adding ? `Add trails to ${state.area.name}` : "Paste a trail list";
    $("start-lead").textContent = adding
      ? "New trail numbers get added. Trails already on this list keep their notes."
      : "No signal? Name the area and paste its trail list (copied from the sheet earlier). Each trail gets its own numbered card.";
    $("area-name-panel").hidden = adding;
    $("import-panel").hidden = !adding;        // new areas from the sheet are added on Home
    $("area-input").value = "";
    $("paste").value = "";
    $("paste-more").open = false;
    const link = (adding && state.area.sheetLink) || state.sheetLink || "";
    $("sheet-link").value = link;
    $("link-row").hidden = !!link;          // linked once: no need to see the link again
    $("change-link").hidden = !link;
    $("area-choices").hidden = true;
    $("area-choices").textContent = "";
    state.areaList = null;
    $("import-status").textContent = "";
    $("import-status").className = "paste-status";
    state.back = adding ? "area" : "areas";
    renderPreview();
    renderNet();
    show("start");

  }

  function importLabel() {
    if (state.startMode === "add" && state.area && state.area.sheetTab) return `Read ${state.area.sheetTab} from the sheet`;
    return state.areaList ? "Reload the areas" : "Read the sheet";
  }

  async function pasteFromClipboard() {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch (e) {
      text = "";
    }
    if (!text || !text.trim()) {
      // Some phones block reading the clipboard from a button. Long-press Paste always works.
      $("paste-more").open = true;
      $("paste").focus();
      toast("Long-press the box and tap Paste.", true);
      return;
    }
    $("paste").value = text;
    const r = readPaste();
    if (!r.trails.length) $("paste-more").open = true;
    else $("preview").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function readPaste() {
    const text = $("paste").value;
    const r = parse.parseTrailList(text);
    if (!text.trim()) {
      if (state.pending && state.pending.source === "paste") state.pending = null;
    } else {
      state.pending = { trails: r.trails, duplicates: r.duplicates, source: "paste", link: "" };
    }
    renderPreview();
    return r;
  }

  /** In Add mode: which pasted trails are new to this area. */
  function newOnes(trails) {
    if (state.startMode !== "add" || !state.area) return trails;
    const have = new Set(state.area.trails.map((t) => t.number));
    return trails.filter((t) => !have.has(t.number));
  }

  function renderPreview() {
    const p = state.pending;
    const box = $("preview");
    const btn = $("build-btn");
    const adding = state.startMode === "add";
    const list = $("preview-list");
    list.textContent = "";
    if (!p) {
      box.hidden = true;
      btn.disabled = true;
      btn.textContent = adding ? "Add trails" : "Create area";
      return;
    }
    box.hidden = false;
    box.classList.toggle("warn", !p.trails.length);
    if (!p.trails.length) {
      $("preview-title").textContent = "No trails found yet";
      $("preview-sub").textContent = "Each row needs a number and a name. Tap \"Or type or edit the list\" to check what was pasted.";
      btn.disabled = true;
      btn.textContent = adding ? "Add trails" : "Create area";
      return;
    }
    const first = p.trails[0].number, last = p.trails[p.trails.length - 1].number;
    $("preview-title").textContent = `Ready: ${plural(p.trails.length, "trail", "trails")}, #${first} to #${last}`;
    const bits = [p.source === "sheet" ? "From the sheet" : "From your clipboard"];
    const fresh = newOnes(p.trails);
    if (adding) bits.push(fresh.length === p.trails.length ? "all new" : `${fresh.length} new, ${p.trails.length - fresh.length} already here`);
    if (p.duplicates && p.duplicates.length) bits.push(`repeated numbers skipped: #${p.duplicates.join(", #")}`);
    $("preview-sub").textContent = bits.join(" · ");
    const SHOW = 6;
    for (const t of p.trails.slice(0, SHOW)) {
      const li = el("li");
      li.append(el("span", "num-badge", `#${t.number}`), el("span", "", t.name));
      if (t.date) li.append(el("span", "when", t.date));
      list.append(li);
    }
    if (p.trails.length > SHOW) list.append(el("li", "more-line", `and ${p.trails.length - SHOW} more`));
    if (adding) {
      btn.disabled = false; // re-adding also fills in dates on trails already here
      btn.textContent = fresh.length ? `Add ${plural(fresh.length, "trail", "trails")}` : "Update dates";
    } else {
      btn.disabled = false;
      btn.textContent = "Create area";
    }
  }

  /** Merge trails into an area: new numbers come in; ones already here keep their notes. */
  async function mergeInto(area, trails, sheetLink, sheetTab) {
    const have = new Map(area.trails.map((t) => [t.number, t]));
    let added = 0, already = 0, dated = 0;
    const clashes = [];
    for (const t of trails) {
      const old = have.get(t.number);
      if (!old) {
        const nt = { number: t.number, name: t.name, date: t.date || "" };
        area.trails.push(nt);
        have.set(t.number, nt);
        await db.put("areacards", blankCard(area.id, nt));
        added++;
      } else if (old.name.toLowerCase() === t.name.toLowerCase()) {
        already++;
        if (t.date && t.date !== old.date) {
          old.date = t.date; // a date filled in since: keep it current
          dated++;
          const card = await db.get("areacards", cardKey(area.id, t.number));
          if (card) { card.date = t.date; await db.put("areacards", card); }
        }
      } else {
        clashes.push(`#${t.number} is "${old.name}" here`);
      }
    }
    area.trails.sort((x, y) => x.number - y.number);
    if (sheetLink) area.sheetLink = sheetLink;
    if (sheetTab) area.sheetTab = sheetTab;
    await saveAreas();
    return { added, already, dated, clashes };
  }

  function mergeMessage(m) {
    let msg = m.added ? `Added ${plural(m.added, "trail", "trails")}` : "No new trails";
    if (m.already) msg += `. ${m.already} already here`;
    if (m.dated) msg += `. ${plural(m.dated, "date", "dates")} filled in`;
    if (m.clashes.length) msg += `. Kept: ${m.clashes.slice(0, 2).join(", ")}${m.clashes.length > 2 ? "…" : ""}`;
    return msg + ".";
  }

  async function createArea(name, trails, sheetLink, sheetTab, stayHome) {
    const area = { id: `a${Date.now().toString(36)}`, name, trails: [...trails].sort((x, y) => x.number - y.number), sheetLink: sheetLink || "", sheetTab: sheetTab || "", at: Date.now() };
    for (const t of area.trails) await db.put("areacards", blankCard(area.id, t));
    state.areas.push(area);
    await saveAreas();
    if (stayHome) await renderAreas();
    else await openArea(area.id);
    toast(`${area.name}: ${plural(area.trails.length, "trail card", "trail cards")} ${stayHome ? "added" : "ready"}`);
    return area;
  }

  // ---------- Home: your sheet's areas (link once, tap one to add it) ----------

  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dayClock = (t) => (new Date(t).toDateString() === new Date().toDateString() ? clock(t) : `${usDate(t)}, ${clock(t)}`);

  function renderSheetPanel() {
    const linked = !!state.sheetLink;
    $("sheet-unlinked").hidden = linked;
    $("sheet-linked").hidden = !linked;
    if (!linked) return;
    // is it still linked? green = read fine last time; red = couldn't read it; amber = not checked yet
    const dot = $("sheet-dot");
    dot.className = `link-dot ${state.sheetError ? "bad" : state.sheetCheckedAt ? "ok" : "idle"}`;
    $("sheet-state").textContent = "";
    $("sheet-checked").textContent = state.sheetError
      ? `Can't be read. ${state.sheetError}`
      : state.sheetCheckedAt ? `Checked ${syncStamp(state.sheetCheckedAt)}${navigator.onLine ? "" : " · offline now"}` : "Not checked yet";
    const rb = $("sheet-refresh");
    if (rb.textContent !== "Checking…") { rb.disabled = !navigator.onLine; rb.textContent = navigator.onLine ? "Refresh" : "Offline"; }
  }

  const onPhone = (n) => state.areas.some((a) => a.sheetTab === n || a.name.toLowerCase() === n.toLowerCase());
  /** The sheet's list of locations: its "Locations" tab ("Areas" on older sheets). Null if it has neither. */
  async function locationList(link) {
    for (const tab of ["Locations", "Areas"]) {
      let list = null;
      try { list = parse.areasFromRows(await fetchRows(link, tab)); } catch (e) { if (tab === "Areas") throw e; }
      if (list) return list;
    }
    return null;
  }

  /** Locations on the sheet that have a tab (empty or not) and aren't on this phone yet. */
  const addable = () => (state.sheetAreas || []).filter((n) => !onPhone(n) && (state.sheetCounts[n] ?? -1) >= 0);

  /** Locations on the sheet show up on Home by themselves, grouped by state (except ones you deleted; Refresh brings those back). */
  async function autoAddAreas(byHand) {
    if (byHand === true && (state.removedAreas || []).length) {
      state.removedAreas = [];
      db.put("kv", [], "removedAreas").catch(() => {});
    }
    for (const name of addable().filter((n) => !(state.removedAreas || []).includes(n))) {
      try {
        const r = parse.rowsToTrails(await fetchRows(state.sheetLink, name));
        if (!r.trails.length) continue;   // no trails on its tab yet: it shows up once it has some
        await createArea(name, r.trails, state.sheetLink, name, true);
      } catch (e) {
        toast(e.message);
        break;
      }
    }
  }

  /** How many trails each location not on this phone has on its tab. -1 = it's on the list but has no tab yet. */
  async function countSheetTrails(link, list) {
    const counts = {};
    for (const name of list) {
      if (onPhone(name)) continue;
      try {
        const rows = await fetchRows(link, name);
        counts[name] = parse.tabIsMissing(rows, name) ? -1 : parse.rowsToTrails(rows).trails.length;
      } catch (e) {
        counts[name] = -1;   // one unreadable tab doesn't stop the others
      }
    }
    state.sheetCounts = counts;
    await db.put("kv", counts, "sheetCounts").catch(() => {});
  }

  /** The sheet decides which locations exist: drop saved ones it no longer backs (from a different sheet, or not on its Locations list). Locations holding finished trails that aren't submitted yet stay. Never runs on an empty list. */
  async function pruneAreas(link, list) {
    if (!list || !list.length) return 0;
    const cards = await db.all("areacards");
    const waiting = new Set(cards.filter(isWaiting).map((c) => c.area));
    const stale = parse.staleAreas(state.areas.filter((a) => !(a.demo || a.id === TN.seed.AREA_ID)), link, list, (a) => waiting.has(a.id));
    if (!stale.length) return 0;
    const ids = new Set(stale.map((a) => a.id));
    for (const c of cards) if (ids.has(c.area)) await db.del("areacards", c.key);
    for (const r of await db.all("recordings")) if (ids.has(r.area || "")) await db.del("recordings", r.id);
    state.areas = state.areas.filter((x) => !ids.has(x.id));
    if (state.area && ids.has(state.area.id)) state.area = null;
    await saveAreas();
    await renderAreas();
    toast(`Removed ${plural(stale.length, "location", "locations")} that aren't on your sheet.`);
    return stale.length;
  }

  async function refreshSheetAreas(byHand) {
    if (!state.sheetLink || !navigator.onLine) { renderSheetPanel(); return; }
    const rb = $("sheet-refresh");
    rb.disabled = true;
    rb.textContent = "Checking…";
    try {
      const list = await locationList(state.sheetLink);
      state.sheetAreas = list || [];
      if (list) await pruneAreas(state.sheetLink, list);
      if (list) await countSheetTrails(state.sheetLink, list);
      if (list) await autoAddAreas(byHand);
      if (list) await reviewSubmitted().catch((e) => TN.errlog && TN.errlog.add("review", e));
      state.sheetError = list ? "" : "It has no Locations tab. Use the Trail Template.";
      state.sheetCheckedAt = Date.now();
      db.put("kv", state.sheetAreas, "sheetAreas").catch(() => {});
      db.put("kv", state.sheetCheckedAt, "sheetCheckedAt").catch(() => {});
      if (byHand === true && list) toast("Trail List is up to date.");
    } catch (e) {
      state.sheetError = e.message;
    } finally {
      rb.textContent = "Refresh";
      renderSheetPanel();
    }
  }

  /** Forgets the linked sheet (its locations stay until the new sheet is linked). */
  async function forgetSheetLink() {
    state.sheetLink = "";
    state.sheetAreas = [];
    state.sheetCounts = {};
    state.sheetError = "";
    state.sheetCheckedAt = 0;
    await db.del("kv", "sheetLink").catch(() => {});
    db.put("kv", 1, "sheetCleared").catch(() => {});
    await db.del("kv", "sheetCheckedAt").catch(() => {});
    await renderAreas();
  }

  /** The "Link a sheet" pop-up: online pastes the sheet's link right here, offline goes to the paste-a-trail-list screen. replacing = a sheet is already linked: it is only let go once you choose Online. */
  function askLinkSheet(replacing) {
    const body = el("div");
    body.append(el("p", "confirm-text", "Are you online or offline right now?"));
    const row = el("div", "confirm-row");
    const off = el("button", "btn-ghost", "Offline"), on = el("button", "btn-primary", "Online");
    off.type = on.type = "button";
    row.append(off, on);
    body.append(row);
    off.addEventListener("click", () => { closeSheet(); openStart("new"); });
    on.addEventListener("click", async () => {
      if (replacing) await forgetSheetLink();
      body.textContent = "";
      body.append(el("p", "confirm-text", "Paste your Trail List sheet's link."));
      const input = el("input"); input.id = "home-link"; input.type = "text"; input.inputMode = "url"; input.autocomplete = "off"; input.placeholder = "https://docs.google.com/spreadsheets/d/…"; input.setAttribute("aria-label", "Trail sheet link");
      const status = el("span", "paste-status"); status.id = "home-link-status"; status.setAttribute("aria-live", "polite");
      const go = el("button", "plan-launch", "Link sheet"); go.type = "button"; go.id = "home-link-btn";
      const cancel = el("button", "btn-ghost", "Cancel"); cancel.type = "button";
      cancel.addEventListener("click", closeSheet);
      go.addEventListener("click", async () => { if (await linkFromHome(input, status, go)) closeSheet(); });
      body.append(input, status, go, cancel);
      input.focus({ preventScroll: true });
    });
    openSheet("Link a sheet", body, { center: true, noFocus: true });
  }

  async function linkFromHome(input, status, btn) {
    const link = input.value.trim();
    const say = (t, k) => { status.textContent = t; status.className = `paste-status ${k || ""}`; };
    btn.disabled = true;
    btn.textContent = "Reading…";
    try {
      const list = await locationList(link);
      if (!list) throw new Error("That sheet has no Locations tab. Use the Trail Template (one tab per location).");
      state.sheetLink = link;
      await pruneAreas(link, list);
      await countSheetTrails(link, list);
      state.sheetAreas = list;
      state.sheetError = "";
      state.sheetCheckedAt = Date.now();
      await db.put("kv", link, "sheetLink");
      db.del("kv", "sheetCleared").catch(() => {});
      await db.put("kv", list, "sheetAreas");
      await db.put("kv", state.sheetCheckedAt, "sheetCheckedAt");
      await autoAddAreas();
      say("");
      renderSheetPanel();
      return true;
    } catch (e) {
      say(e.message, "warn");
      return false;
    } finally {
      btn.disabled = false;
      btn.textContent = "Link sheet";
    }
  }

  // ---------- deleting ----------

  /** A pop-up that asks before deleting. Resolves true if you tap Delete. */
  function confirmDelete(title, text, label) {
    return new Promise((resolve) => {
      const body = el("div");
      body.append(el("p", "confirm-text", text));
      const row = el("div", "confirm-row");
      const cancel = el("button", "btn-ghost", "Cancel");
      const del = el("button", "btn-danger solid", label);
      cancel.type = del.type = "button";
      let done = false;
      const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
      cancel.addEventListener("click", () => finish(false));
      del.addEventListener("click", () => finish(true));
      row.append(cancel, del);
      body.append(row);
      openSheet(title, body);
      const off = () => { if (!done) { done = true; resolve(false); } };
      $("sheet-close").addEventListener("click", off, { once: true });
    });
  }

  async function leaveToList() {
    state.cards.set(state.current.number, state.current);
    await loadWaiting();
    renderArea();
    show("area");
  }

  async function completeTrail() {
    const card = state.current;
    const missing = missingList(card);
    if (missing.length) {
      const body = el("div");
      body.append(el("p", "confirm-text", "Still missing:"));
      const ul = el("ul", "missing-list");
      for (const m of missing) ul.append(el("li", "", m));
      body.append(ul);
      const row = el("div", "confirm-row");
      const back = el("button", "btn-ghost", "Keep working");
      const go = el("button", "btn-primary slim", "Save for later");
      back.type = go.type = "button";
      back.addEventListener("click", closeSheet);
      go.addEventListener("click", async () => { closeSheet(); await saveForLater(); });
      row.append(back, go);
      body.append(row);
      openSheet("Not everything is filled in", body);
      return;
    }
    await finishTrail();
  }

  // Not everything is filled in: keep the trail open and go back to the list. The sheet isn't touched.
  // One time only: an earlier update wrongly flipped Completed trails to In progress. Put those back.
  // (They still carry the date they were finished; trails saved for later never do.) Never runs again.
  async function restoreCompleted() {
    if (await db.get("kv", "restoredCompleted1")) return;
    for (const c of await db.all("areacards")) {
      if (c.status === "in-progress" && c.savedForLater && c.finishedAt) {
        const fixed = { ...c, status: "done", updatedAt: Date.now() };
        delete fixed.savedForLater;
        await db.put("areacards", fixed);
      }
    }
    await db.put("kv", true, "restoredCompleted1");
  }

  /** The "Vehicle used" choice for an area. Options come from the sheet's dropdown when they can be read; else the usual list. */
  function renderVehicle(a) {
    const sel = $("area-vehicle");
    const list = a.vehicleOptions && a.vehicleOptions.length ? a.vehicleOptions : VEHICLES;
    sel.textContent = "";
    const blank = el("option", "", "Select a vehicle");
    blank.value = "";
    sel.append(blank);
    for (const v of [...list, ...(a.vehicle && !list.includes(a.vehicle) ? [a.vehicle] : [])]) {
      const o = el("option", "", v.trim());
      o.value = v;
      sel.append(o);
    }
    sel.value = a.vehicle || "";
    // Not chosen yet: a warning color. Chosen: neutral and locked, with a Change button so it can't be bumped by accident.
    const lock = !!a.vehicle && !state.vehicleUnlocked;
    sel.disabled = lock;
    sel.classList.toggle("vehicle-warn", !a.vehicle);
    const panel = $("vehicle-panel");
    panel.classList.toggle("vehicle-warn-panel", !a.vehicle);
    let hint = $("vehicle-hint");
    if (!hint) { hint = el("p", "vehicle-hint"); hint.id = "vehicle-hint"; panel.append(hint); }
    hint.textContent = a.vehicle ? "" : "Choose the vehicle used in this area.";
    hint.hidden = !!a.vehicle;
    let chg = $("vehicle-change");
    if (!chg) {
      chg = el("button", "btn-ghost slim", "Change vehicle"); chg.type = "button"; chg.id = "vehicle-change";
      chg.addEventListener("click", () => { state.vehicleUnlocked = true; renderVehicle(state.area); $("area-vehicle").focus(); });
      panel.append(chg);
    }
    chg.hidden = !lock;
    if (!a.vehicleOptions && a.sheetLink && a.sheetTab && drive.linked() && navigator.onLine) {
      const sheet = parse.sheetFromLink(a.sheetLink);
      if (sheet) drive.vehicleOptions(sheet.id, a.sheetTab).then(async (opts) => {
        if (!opts) return;
        a.vehicleOptions = opts;
        await saveAreas();
        if (state.area === a) renderVehicle(a);
      }).catch(() => {});
    }
  }

  async function saveForLater() {
    const card = state.current;
    TN.timing.pause(card, Date.now());
    card.status = "in-progress";
    card.savedForLater = true;
    delete card.abandonReason;
    delete card.outcome;
    delete card.finishedAt;
    await saveCard();
    await leaveToList();
  }

  async function finishTrail() {
    const card = state.current;
    TN.timing.pause(card, Date.now());
    card.status = "done";
    card.outcome = "drivable";   // goes in the data for Trail Engine; the trail list still just says Completed
    delete card.savedForLater;
    delete card.abandonReason;
    card.finishedAt = Date.now();
    await saveCard();
    // Today's count restarts each morning (the phone's own calendar day).
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    let today = 0;
    for (const c of await db.all("areacards")) if (c.status === "done" && c.finishedAt >= midnight.getTime()) today++;
    if (TN.sounds) TN.sounds.done();
    if (TN.billing.on()) {
      creditsState().then((c) => {
        paintCredits();
        if (c.left === 2) toast("2 trail credits left. Top up when you have signal.", true);
        else if (c.left === 0) toast(`Out of trail credits. You can finish ${c.grace} more, then top up.`, true);
      });
      billingSync();
    }
    dailyNotice(today);
  }

  // The daily total is colored: 1 to 12 green, 13 to 15 orange, over 15 red. From 15 on, a reminder shows in the same pop-up.
  function dailyNotice(today) {
    const msg = el("div");
    msg.append(el("p", `confirm-text daily-total ${today > 15 ? "red" : today > 12 ? "orange" : "green"}`, `Daily total: ${today} ${today === 1 ? "trail" : "trails"}`));
    if (today >= 15) msg.append(el("p", "confirm-text daily-warn", "Consider taking a break."), el("p", "confirm-text daily-warn", "Verify adequate lighting is available for GoPro photos to avoid rejections."));
    notice("Trail completed", msg, null, leaveToList);
  }
  TN.dailyNotice = dailyNotice;   // test hook

  function abandonTrail() {
    const card = state.current;
    const body = el("div");
    const keep = el("button", "btn-ghost", "Keep this trail");
    keep.type = "button";
    keep.addEventListener("click", closeSheet);
    const yesNo = (text, onYes, onNo) => {
      body.textContent = "";
      body.append(el("p", "confirm-text", text));
      const row = el("div", "confirm-row");
      const no = el("button", "btn-ghost", "No"); no.type = "button"; no.addEventListener("click", onNo);
      const yes = el("button", "btn-ghost", "Yes"); yes.type = "button"; yes.addEventListener("click", onYes);
      row.append(no, yes);
      body.append(row);
    };
    const pickReason = (text, reasons, outcome) => {
      body.textContent = "";
      body.append(el("p", "confirm-text", text));
      let reason = "";
      const bubbles = el("div", "bubbles");
      const go = el("button", "btn-warn", "Not completed");
      go.type = "button";
      go.disabled = true;
      for (const r of reasons) {
        const b = el("button", "bubble", r);
        b.type = "button";
        b.setAttribute("aria-pressed", "false");
        b.addEventListener("click", () => {
          reason = r;
          for (const x of bubbles.children) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); }
          go.disabled = false;
        });
        bubbles.append(b);
      }
      go.addEventListener("click", async () => {
        TN.timing.pause(card, Date.now());
        card.status = "abandoned";
        card.outcome = outcome;
        card.abandonReason = reason;
        card.finishedAt = Date.now();
        delete card.savedForLater;
        await saveCard();
        closeSheet();
        await leaveToList();
      });
      const row = el("div", "confirm-row");
      row.append(keep, go);
      body.append(bubbles, row);
    };
    const began = () => yesNo("Were you able to begin the trail?",
      () => pickReason(`Why did you turn around before ${MIN_MILES} miles?`, PARTIAL_REASONS, "partial"),
      () => pickReason("Why couldn't you start the trail?", CLOSED_REASONS, "closed"));
    const start = () => yesNo(`Did you drive at least ${MIN_MILES} miles?`, () => {
      // Stop here: that far counts as a completed trail in onX, so it can't be logged as not completed.
      body.textContent = "";
      body.append(el("p", "confirm-text", `Driving ${MIN_MILES} miles or more counts as a completed trail. Please change your answer.`));
      const row = el("div", "confirm-row");
      const back = el("button", "btn-primary", "Change answer"); back.type = "button"; back.addEventListener("click", start);
      row.append(keep, back);
      body.append(row);
    }, began);
    start();
    openSheet("Not completed", body);
  }

  async function deleteArea() {
    const a = state.area;
    const ok = await confirmDelete(`Delete ${a.name}?`, `This removes ${a.name} and its ${plural(a.trails.length, "trail card", "trail cards")} from this phone: answers, recordings, POIs and notes. Your Google Sheet isn't touched. This can't be undone.`, "Delete area");
    if (!ok) return;
    for (const c of await db.cardsIn(a.id)) await db.del("areacards", c.key);
    for (const r of await db.all("recordings")) if ((r.area || "") === a.id) await db.del("recordings", r.id);
    state.areas = state.areas.filter((x) => x.id !== a.id);
    await saveAreas();
    state.area = null;
    await renderAreas();
    show("areas");
    toast(`${a.name} deleted.`);
    state.removedAreas = [...new Set([...(state.removedAreas || []), a.sheetTab || a.name])];
    db.put("kv", state.removedAreas, "removedAreas").catch(() => {});   // stays deleted; Refresh brings it back
  }

  async function deleteTrail() {
    const a = state.area, card = state.current;
    const ok = await confirmDelete(`Delete #${card.number} ${card.name}?`, "This removes the trail card from this phone: its answers, recordings, POIs and notes. Your Google Sheet isn't touched. This can't be undone.", "Delete trail");
    if (!ok) return;
    await db.del("areacards", cardKey(a.id, card.number));
    for (const r of await db.byCard(a.id, card.number)) await db.del("recordings", r.id);
    a.trails = a.trails.filter((t) => t.number !== card.number);
    await saveAreas();
    await openArea(a.id);
    toast(`#${card.number} ${card.name} deleted.`);
  }

  /** New area, or merge into the open one. Returns false if something's missing. */
  async function commitTrails(trails, sheetLink, sheetTab) {
    if (state.startMode === "new") {
      const name = $("area-input").value.trim();
      if (!name) {
        toast("Name the area first.");
        $("area-input").focus();
        return false;
      }
      if (state.areas.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
        toast(`There's already an area called ${name}. Open it and use Add trails.`);
        return false;
      }
      state.pending = null;
      await createArea(name, trails, sheetLink, sheetTab);
      return true;
    }
    const m = await mergeInto(state.area, trails, sheetLink, sheetTab);
    state.pending = null;
    await openArea(state.area.id);
    toast(mergeMessage(m));
    return true;
  }

  async function createFromPending() {
    const p = state.pending;
    if (!p || !p.trails.length) return;
    await commitTrails(p.trails, p.link, p.tab);
  }

  /** One tab of a shared sheet as rows (tab "" = the tab in the link, or the first). Throws plain-words errors. */
  async function fetchRows(link, tab) {
    const sheet = parse.sheetFromLink(link);
    if (!sheet) throw new Error("Paste the sheet's full link (it has /spreadsheets/d/ in it).");
    if (!navigator.onLine) throw new Error("Device is offline. Try again when you have signal.");
    let res;
    try {
      res = await fetch(parse.csvUrl(sheet, tab), { credentials: "omit" });
    } catch (e) {
      // The device says it is online, so this is almost always a private sheet (Google answers it with a sign-in page the browser refuses to read).
      throw new Error("This sheet is set to private. Please review the permissions on this sheet and try again.");
    }
    const type = res.headers.get("content-type") || "";
    if (tab && (res.status === 400 || res.status === 404)) throw new Error("Tab not found in the Trail List sheet.");
    if (!res.ok || /html/i.test(type)) {
      throw new Error("This sheet is set to private. Please review the permissions on this sheet and try again.");
    }
    return parse.parseCSV(await res.text());
  }

  /** The trails on one area's tab. */
  async function fetchSheetTrails(link, tab) {
    const rows = await fetchRows(link, tab);
    const r = parse.rowsToTrails(rows);
    r.area = tab || parse.areaFromRows(rows);
    if (!r.trails.length) {
      throw new Error(tab ? `No trails on the ${tab} tab yet. Add them in the sheet first.` : "No trails found in that sheet. It needs a number column and a name column.");
    }
    return r;
  }

  function saveSheetLink(link) {
    state.sheetLink = link;
    db.put("kv", link, "sheetLink").catch(() => {}); db.del("kv", "sheetCleared").catch(() => {});
    $("link-row").hidden = true;
    $("change-link").hidden = false;
  }

  function sayImport(text, kind) {
    const status = $("import-status");
    status.textContent = text;
    status.className = `paste-status ${kind || ""}`;
  }

  /** Read the sheet: its list of areas (one tab each), or for Add trails, this area's tab. */
  async function importSheet() {
    const link = $("sheet-link").value.trim();
    const btn = $("import-btn");
    btn.disabled = true;
    btn.textContent = "Reading…";
    sayImport("");
    try {
      if (state.startMode === "add" && state.area.sheetTab) {
        await readAreaTab(link, state.area.sheetTab);
        return;
      }
      const list = await locationList(link);
      saveSheetLink(link);
      if (!list) {
        // an older sheet with one location and no Locations tab: read it as it is
        await readAreaTab(link, "");
        return;
      }
      state.areaList = list;
      renderAreaChoices();
      sayImport(list.length ? "Pick the location." : "The Locations tab is empty. Add your locations there.", list.length ? "ok" : "warn");
    } catch (e) {
      sayImport(e.message, "warn");
    } finally {
      btn.textContent = importLabel();
      renderNet();
    }
  }

  function renderAreaChoices() {
    const box = $("area-choices");
    box.textContent = "";
    box.hidden = !state.areaList;
    if (!state.areaList) return;
    for (const name of state.areaList) {
      const have = state.areas.find((a) => a.sheetTab === name || a.name.toLowerCase() === name.toLowerCase());
      const b = el("button", "area-choice", have ? `${name} (on this phone)` : name);
      b.type = "button";
      if (have && state.startMode === "new") b.disabled = true;
      if (state.pending && state.pending.tab === name) b.classList.add("on");
      b.addEventListener("click", () => readAreaTab($("sheet-link").value.trim(), name));
      box.append(b);
    }
  }

  async function readAreaTab(link, tab) {
    sayImport(tab ? `Reading ${tab}…` : "Reading…");
    try {
      const r = await fetchSheetTrails(link, tab);
      state.pending = { trails: r.trails, duplicates: r.duplicates || [], source: "sheet", link, tab };
      // the tab's name is the area's name, so a new area needs no typing
      if (state.startMode === "new" && r.area && !$("area-input").value.trim()) $("area-input").value = r.area;
      renderAreaChoices();
      renderPreview();
      sayImport(`Read ${plural(r.trails.length, "trail", "trails")}${tab ? ` from ${tab}` : ""}. Check them below, then tap ${state.startMode === "add" ? "Add" : "Create area"}.`, "ok");
      $("preview").scrollIntoView({ block: "nearest", behavior: "smooth" });
    } catch (e) {
      sayImport(e.message, "warn");
    }
  }

  /** Area screen: re-read the area's saved sheet link and add any new trails. */
  async function checkSheet() {
    const a = state.area;
    const status = $("check-status");
    const say = (text, kind) => { status.textContent = text; status.className = `paste-status ${kind || ""}`; };
    if (!a || !a.sheetLink) return;
    const btn = $("check-sheet");
    btn.disabled = true;
    btn.textContent = "Checking…";
    say("");
    try {
      const r = await fetchSheetTrails(a.sheetLink, a.sheetTab || "");
      const m = await mergeInto(a, r.trails, a.sheetLink, a.sheetTab);
      state.cards = new Map((await db.cardsIn(a.id)).map((c) => [c.number, c]));
      renderArea();
      say(mergeMessage(m), m.added ? "ok" : "");
    } catch (e) {
      say(e.message, "warn");
    } finally {
      btn.textContent = "Check the sheet for new trails";
      renderNet();
    }
  }


  // ---------- one card ----------

  async function openCard(number) {
    const a = state.area;
    const t = a.trails.find((x) => x.number === number);
    const card = state.cards.get(number) || (await db.get("areacards", cardKey(a.id, number))) || blankCard(a.id, t);
    if (!card.updatedAt && !String(a.id).startsWith("demo") && !(await creditsGate())) return;   // a brand-new trail needs credits
    state.current = card;
    a.worked = Date.now(); saveAreas();   // this location moves to the top
    $("card-num").textContent = `#${card.number}`;
    $("card-name").textContent = card.name;
    $("card-date").textContent = card.date || "";
    await loadWaiting();
    $("start-from").value = card.startFrom || "";
    $("custom-area").checked = !!card.customArea;
    $("custom-area-text").hidden = !card.customArea;
    $("custom-area-text").value = card.customDesc || "";
    $("no-pois").checked = !!card.noPois;
    $("curator-on").checked = !!card.curatorOn;
    $("curator-text").hidden = !card.curatorOn;
    $("curator-text").value = card.curatorNote || "";
    $("lt-miles").value = card.milesText || "";
    $("lt-time").value = card.timeText || "";
    showLengthTime(card);
    setPaved(card.startPaved || "");
    $("marker-label").textContent = `Show marker #${card.number}`;
    renderMarkerNote();
    renderTiming();
    renderCard();
    await renderRecordings();
    show("card"); roadsFill();
  }

  function showLengthTime(card) {
    const bits = [];
    if (card.miles > 0) bits.push(`${card.miles} ${card.miles === 1 ? "mile" : "miles"}`);
    if (card.hours > 0) {
      const mins = Math.round(card.hours * 60);
      bits.push(`${Math.floor(mins / 60) ? Math.floor(mins / 60) + " h " : ""}${mins % 60 ? (mins % 60) + " min" : ""}`.trim());
    }
    const need = [];
    if (!(card.miles > 0)) need.push("miles");
    if (!(card.hours > 0)) need.push("time");
    const typed = card.milesText || card.timeText;
    $("lt-read").textContent = typed ? `Read: ${bits.join(" · ") || "nothing yet"}${need.length ? ` (still need ${need.join(" and ")})` : ""}` : "";
  }

  /** Why a save failed, in plain words: only say "full" when the phone really reported it. */
  const saveFailText = (e) => (e && (e.name === "QuotaExceededError" || /quota|full/i.test(String(e.message || ""))) ? "Device storage is full." : "Couldn't save on this device. Try again, or close and reopen the app.");
  let lastSaveWarn = 0;
  /** Saves the open trail on the phone. If the phone can't store it, the scout is told and the trail stays on screen (the next change tries again). Returns true when saved. */
  async function saveCard() {
    const c = state.current;
    c.updatedAt = Date.now();   // anything newer than the last sync is waiting to go to Drive
    try {
      await db.put("areacards", c);
      state.cards.set(c.number, c);
      if (state.area) { state.area.worked = Date.now(); await saveAreas(); }   // this location moves to the top
      return true;
    } catch (e) {
      if (Date.now() - lastSaveWarn > 8000) {
        lastSaveWarn = Date.now();
        TN.errlog && TN.errlog.add("save", e);
        notice("Save failed", saveFailText(e));
      }
      return false;
    }
  }

  function setPaved(v) {
    for (const b of $("start-paved").children) b.setAttribute("aria-pressed", String(b.dataset.v === v));
  }

  // What's still missing before this trail is really done, in plain words.
  function missingList(card) {
    const out = [];
    const paras = TN.summary.build({ ...card, areaText: areaTextFor(card) });
    out.push(...TN.summary.gaps(paras));
    if (!card.startPaved) out.push("paved or unpaved (where it starts)");
    if (needsEndsPaved(card) && !card.endsPaved) out.push("paved or unpaved (where it ends)");
    if (!(card.pois && card.pois.length) && !card.noPois) out.push("POIs (add one, or tick No POIs)");
    if (!(card.restrictions && card.restrictions.length)) out.push("seasonal or legal restrictions (select any, or No Restrictions Found)");
    const lv = card.answers.level && card.answers.level.status === "answered" ? card.answers.level.value : "";
    if (lv && !TN.levels.done(card, lv)) out.push(`${lv.toLowerCase()} requirements (tap Difficulty level and pick at least one)`);
    if (!(card.miles > 0)) out.push("length in miles");
    if (!(card.hours > 0)) out.push("time it took");
    if (hasWaiting(card)) out.push("a recording still to turn into text");
    for (const c of CRITERIA) {
      const a = card.answers[c.id];
      if (a && a.status === "unclear") out.push(`${c.label.toLowerCase()} needs checking`);
    }
    return [...new Set(out)];
  }

  function renderCard() {
    const card = state.current;
    const p = progress(card, state.area);
    const fin = card.status === "done" || card.status === "abandoned";
    $("complete-btn").hidden = fin;
    $("abandon-btn").hidden = fin;
    $("reopen-btn").hidden = !fin;
    $("complete-note").textContent = card.status === "abandoned" ? `${OUTCOME_LABEL[card.outcome] || "Abandoned"}${card.abandonReason ? `: ${card.abandonReason}` : ""}` : card.status === "done" ? "Marked completed." : "";
    const ringBox = $("card-ring");
    ringBox.replaceWith(Object.assign(ring(p), { id: "card-ring" }));
    const list = $("checklist");
    list.textContent = "";
    for (const c of CRITERIA) {
      const a = card.answers[c.id];
      const b = el("button", `crit ${a ? a.status : ""}`);
      b.type = "button";
      const txt = el("span", "crit-text");
      txt.append(el("strong", "", c.label), el("span", "", a ? (a.status === "unclear" ? "Check this" : a.value) : "Not answered"));
      b.append(el("span", "light"), txt);
      b.setAttribute("aria-label", `${c.label}: ${a ? (a.status === "unclear" ? "check this" : a.value) : "not answered"}`);
      b.dataset.crit = c.id;
      b.addEventListener("click", () => openCriterion(c));
      list.append(b);
    }
    renderPois();
    renderRestrictions();
  }

  // ---------- Seasonal or legal restrictions (same choices as the sheet's dropdown) ----------

  const RESTRICTIONS = ["Seasonal Restrictions", "Permit Required", "One Way Only", "No Restrictions Found"];
  const NO_RESTR = "No Restrictions Found";

  function renderRestrictions() {
    const card = state.current;
    const chosen = new Set(card.restrictions || []);
    const box = $("restr");
    box.textContent = "";
    for (const r of RESTRICTIONS) {
      const b = el("button", `bubble${chosen.has(r) ? " on" : ""}`, r);
      b.type = "button";
      b.setAttribute("aria-pressed", String(chosen.has(r)));
      b.addEventListener("click", async () => {
        const next = new Set(card.restrictions || []);
        if (next.has(r)) next.delete(r);
        else {
          if (r === NO_RESTR) next.clear();       // "none found" can't go with a restriction
          else next.delete(NO_RESTR);
          next.add(r);
        }
        card.restrictions = RESTRICTIONS.filter((x) => next.has(x));
        await saveCard();
        renderRestrictions();
        renderCard();
      });
      box.append(b);
    }
  }

  // ---------- Trail timing: Start / Pause / Resume ----------
  // Tap Start here when you tap Start in onX. The Trail Engine gives each trail the GoPro photos taken inside its segments.

  const hm = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  /** Ask a plain yes/no in the bottom sheet. */
  function confirmAsk(title, text, label) {
    return new Promise((resolve) => {
      const body = el("div");
      body.append(el("p", "confirm-text", text));
      const row = el("div", "confirm-row");
      const cancel = el("button", "btn-ghost", "Cancel");
      const ok = el("button", "btn-primary", label);
      cancel.type = ok.type = "button";
      let done = false;
      const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
      cancel.addEventListener("click", () => finish(false));
      ok.addEventListener("click", () => finish(true));
      row.append(cancel, ok);
      body.append(row);
      openSheet(title, body);
      $("sheet-close").addEventListener("click", () => { if (!done) { done = true; resolve(false); } }, { once: true });
    });
  }

  /** Every trail card on this phone (the open one is the live object, not the saved copy). */
  async function everyCard() {
    const all = await db.all("areacards");
    return all.map((c) => (state.current && c.key === state.current.key ? state.current : c));
  }

  // Timer safety: the app notes it is alive every 5 seconds. If it opens again with a trail still "running",
  // it was closed or crashed, so the clock stops where it last was and you choose Resume or Stop.
  let lastBeat = { wall: Date.now(), mono: performance.now() };
  async function heartbeat() {
    const now = Date.now(), mono = performance.now();
    const wallStep = now - lastBeat.wall, monoStep = mono - lastBeat.mono;
    lastBeat = { wall: now, mono };
    try {
      await db.put("kv", now, "alive");
      // a normal tick is ~5 s on both clocks; if the wall clock jumped while the app was awake, the phone's time was changed
      if (monoStep < 15000 && Math.abs(wallStep - monoStep) > 5 * 60000 && !state.clockAsking) {
        const run = TN.timing.running(await everyCard());
        if (run) { state.clockAsking = true; await askClockChange(run, wallStep - monoStep); state.clockAsking = false; }
      }
    } catch (e) { /* quiet */ }
  }
  function askClockChange(card, jump) {
    const mins = Math.round(Math.abs(jump) / 60000);
    const h = Math.round(mins / 60);
    const amount = mins >= 60 && Math.abs(mins - h * 60) <= 2 ? plural(h, "hour", "hours") : plural(mins, "minute", "minutes");
    return new Promise((resolve) => {
      const q = el("div");
      q.append(el("p", "confirm-text balanced", `Your phone's time changed by ${amount}. Sync the timer to the current time?`));
      const r = el("div", "confirm-row");
      const no = el("button", "btn-ghost slim", "No"); no.type = "button";
      const yes = el("button", "btn-primary slim", "Yes"); yes.type = "button";
      no.addEventListener("click", () => { closeSheet(); resolve(); });
      yes.addEventListener("click", async () => {
        const seg = card.segments.find((x) => x.end == null);
        if (seg) { seg.start += jump; if (seg.start > Date.now()) seg.start = Date.now(); await putTimed(card); }
        closeSheet(); toast("Timer synced."); if (state.current) { try { renderTiming(); } catch (e) { /* ignore */ } } resolve();
      });
      r.append(no, yes); q.append(r);
      openSheet("Time change detected", q, { noClose: true, center: true });
    });
  }
  async function recoverTimer() {
    try {
      const alive = await db.get("kv", "alive");
      const run = TN.timing.running(await everyCard());
      if (!run || !alive) return;
      const at = Math.max(alive, run.segments.find((x) => x.end == null).start);
      TN.timing.pause(run, at);
      await putTimed(run);
      await new Promise((resolve) => {
        const q = el("div");
        q.append(el("p", "confirm-text balanced", `Timer running for ${run.name || `trail ${run.number}`}. Resume timer?`));
        const r = el("div", "confirm-row");
        const stop = el("button", "btn-ghost slim", "Stop"); stop.type = "button";
        const go = el("button", "btn-primary slim", "Resume"); go.type = "button";
        stop.addEventListener("click", async () => { TN.timing.stop(run, at); await putTimed(run); closeSheet(); resolve(); });
        go.addEventListener("click", async () => { TN.timing.start(run, Date.now(), Number.isFinite(state.clockOffsetMs) ? state.clockOffsetMs : undefined); await putTimed(run); closeSheet(); resolve(); });
        r.append(stop, go); q.append(r);
        openSheet("Timer", q, { noClose: true, center: true });
      });
    } catch (e) { TN.errlog.add("timer-recover", e); }
  }

  /** A week without a sync while trails wait: say so once a day. */
  async function syncReminder() {
    try {
      const last = (await db.get("kv", "lastSync")) || 0;
      const first = (await db.get("kv", "firstUse")) || (await db.put("kv", Date.now(), "firstUse"), Date.now());
      const since = last || first;
      if (Date.now() - since < 7 * 86400000) return;
      const asked = (await db.get("kv", "syncRemindedAt")) || 0;
      if (Date.now() - asked < 86400000) return;
      const waiting = (await db.all("areacards")).filter((c) => isWaiting ? isWaiting(c) : false).length;
      if (!waiting) return;
      await db.put("kv", Date.now(), "syncRemindedAt");
      notice("Sync reminder", `You have ${plural(waiting, "unsynced trail", "unsynced trails")}. It's been 7 days since your last sync. Sync now to save them.`);
    } catch (e) { /* quiet */ }
  }

  async function putTimed(card) {
    card.updatedAt = Date.now();
    if (state.current && card.key === state.current.key) { await saveCard(); return; }
    await db.put("areacards", card);
    if (state.area && card.area === state.area.id) state.cards.set(card.number, card);
  }

  /** Start or resume `card`. If another trail is running, ask first, then pause it. Returns false if you said no. */
  async function startTiming(card) {
    const other = TN.timing.running((await everyCard()).filter((c) => c.key !== card.key));
    if (other) {
      const where = other.area === (state.area && state.area.id) ? "" : " (another location)";
      const ok = await confirmAsk(`#${other.number} ${other.name} is still running${where}`, "Pause it first, then start this trail?", "Pause it and start");
      if (!ok) return false;
      TN.timing.pause(other, Date.now());
      await putTimed(other);
    }
    TN.timing.start(card, Date.now(), Number.isFinite(state.clockOffsetMs) ? state.clockOffsetMs : undefined);
    await putTimed(card);
    return true;
  }

  async function pauseTiming(card) {
    TN.timing.pause(card, Date.now());
    await putTimed(card);
  }

  function renderTiming() {
    const card = state.current;
    if (!card) return;
    const st = TN.timing.stateOf(card);
    const done = card.status === "done" || card.status === "abandoned";
    const btn = $("timing-btn"), stop = $("timing-stop");
    const label = $("timing-state");
    $("timing-panel").hidden = done && st === "none";
    btn.disabled = done;
    btn.textContent = st === "running" ? "Pause" : st === "paused" || st === "stopped" ? "Resume" : "Start";
    btn.className = st === "running" ? "btn-warn wide" : "btn-primary wide";
    stop.hidden = !(st === "running" || st === "paused");
    label.className = `timing-state${st === "running" ? " running" : ""}`;
    const total = TN.timing.clock(TN.timing.totalMs(card, Date.now()));
    label.textContent = st === "running" ? `Recording · ${total}` : st === "paused" ? `Paused · ${total}` : st === "stopped" ? `Stopped · ${total}` : "Not started";
    $("timing-note").hidden = st !== "none";
    const log = $("timing-log");
    const lines = TN.timing.log(card, done);
    log.hidden = !lines.length;
    log.replaceChildren(...lines.map((l) => { const li = el("li"); li.append(el("span", "", l.label), el("b", "", hm(l.at))); return li; }));
    $("clock-note").textContent = state.clockNote || "";
  }

  async function renderTimingStrip() {
    const box = $("timing-strip");
    if (!box) return;
    const all = await everyCard();
    const run = TN.timing.running(all);
    const wait = TN.timing.paused(all).filter((c) => !run || c.key !== run.key);
    box.textContent = "";
    box.hidden = !run && !wait.length;
    const row = (c, kind) => {
      const r = el("div", `timing-row ${kind}`);
      const who = el("div", "tr-name");
      const nm = el("strong", "", `#${c.number} ${c.name}`);
      who.append(nm, el("span", "tr-tag", kind === "running" ? "Recording" : "Paused"));
      const b = el("button", kind === "running" ? "btn-warn slim" : "btn-primary slim", kind === "running" ? "Pause" : "Resume");
      b.type = "button";
      b.addEventListener("click", async () => {
        b.disabled = true;
        if (kind === "running") await pauseTiming(c); else await startTiming(c);
        await renderTimingStrip();
        if (state.current && c.key === state.current.key) renderTiming();
      });
      r.append(who, b);
      return r;
    };
    if (run) box.append(row(run, "running"));
    for (const c of wait) box.append(row(c, "paused"));
  }

  // The GoPro's clock, read over its Wi-Fi. Works only when this phone is on the camera's Wi-Fi and the browser lets the page reach it.
  async function checkCameraClock() {
    const btn = $("clock-btn");
    btn.disabled = true;
    state.clockNote = "Checking the GoPro…";
    $("clock-note").textContent = state.clockNote;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 4000);
      const t0 = Date.now();
      const res = await fetch("http://10.5.5.9:8080/gopro/camera/get_date_time", { signal: ctl.signal, cache: "no-store" });
      const t1 = Date.now();
      clearTimeout(timer);
      const cam = TN.timing.parseCameraClock(await res.text());
      if (cam == null) throw new Error("unreadable");
      const offset = cam - Math.round((t0 + t1) / 2);
      state.clockOffsetMs = offset;
      const secs = Math.round(Math.abs(offset) / 1000);
      state.clockNote = secs <= 3
        ? "GoPro clock matches this phone."
        : `GoPro clock is ${secs >= 90 ? `${Math.round(secs / 60)} min` : `${secs} s`} ${offset > 0 ? "ahead of" : "behind"} this phone. Trail Notes will note it; you can also set it on the camera.`;
    } catch (e) {
      state.clockNote = "Couldn't read the GoPro's clock from here. Join the GoPro's Wi-Fi first (some browsers also block this). The Engine checks the clocks again when you import.";
    } finally {
      btn.disabled = false;
      $("clock-note").textContent = state.clockNote;
    }
  }

  // ---------- Show marker: the number to hold up to the GoPro ----------

  function renderMarkerNote() {
    const shown = state.current.markerShown || [];
    const last = shown[shown.length - 1];
    $("marker-note").textContent = last
      ? `Shown at ${new Date(last).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Tap the screen to close it.`
      : "Hold it up to the GoPro at the trailhead and take a photo. Tap the screen to close.";
  }

  // The marker page matches the screen: upright on a phone held upright (no turning).
  function markerSize() {
    const vw = window.innerWidth, vh = window.innerHeight;
    return { w: 1100, h: Math.max(850, Math.round((1100 * vh) / vw)) };
  }
  function fitMarker() {
    const cv = $("marker-canvas");
    const vw = window.innerWidth, vh = window.innerHeight;
    const k = Math.min(vw / cv.width, vh / cv.height);
    cv.style.width = `${Math.floor(cv.width * k)}px`;
    cv.style.height = `${Math.floor(cv.height * k)}px`;
  }

  let wake = null;
  async function showMarker() {
    const card = state.current;
    const footer = `${state.area.name}  ·  #${card.number}  ·  ${card.name}`;
    const size = markerSize();
    const cv = $("marker-canvas");
    cv.width = size.w; cv.height = size.h;
    try {
      await TN.marker.draw(cv, card.number, footer);
    } catch (e) {
      toast("Couldn't draw the marker. Open the app once with signal so it can save the marker images.");
      return;
    }
    fitMarker();
    $("marker-wrap").hidden = false;
    try { if (navigator.wakeLock) wake = await navigator.wakeLock.request("screen"); } catch (e) { wake = null; }
    card.markerShown = [...(card.markerShown || []), Date.now()].slice(-10);
    await saveCard();
    renderMarkerNote();
  }

  async function showMarkerAgain() {   // phone turned while showing: redraw for the new shape
    const size = markerSize(), cv = $("marker-canvas"), card = state.current;
    cv.width = size.w; cv.height = size.h;
    await TN.marker.draw(cv, card.number, `${state.area.name}  ·  #${card.number}  ·  ${card.name}`).catch(() => {});
    fitMarker();
  }

  function hideMarker() {
    $("marker-wrap").hidden = true;
    if (wake) { wake.release().catch(() => {}); wake = null; }
  }

  // Set or check one criterion by hand.
  function openCriterion(c) {
    const card = state.current;
    const a = card.answers[c.id];
    const body = el("div");
    body.className = "sheet-body";
    body.append(el("p", "sheet-q", c.question));
    if (a && a.heard) {
      const h = el("div", "heard");
      h.append(el("em", "", a.status === "unclear" ? "You said a few things for this. Pick the right one:" : "What it heard"), document.createTextNode(`"${a.heard}"`));
      body.append(h);
    }
    const chosen = new Set(a && a.status === "answered" && !c.slider ? (a.values || [a.value]) : []);
    const heard = a && a.heard ? a.heard : "";
    const needsSave = !!(c.multi || c.slider || c.field);
    const EXCLUSIVE = ["None", "No significant obstacles", "Mostly flat"];
    const actions = el("div", "sheet-actions");
    let input = null, fieldBox = null, range = null;

    const syncField = () => { if (fieldBox) fieldBox.hidden = !!c.field.when && !chosen.has(c.field.when); };
    const save = async () => {
      if (c.slider) {
        card.answers[c.id] = { status: "answered", value: `${range.value}${c.slider.unit}`, number: Number(range.value), heard, by: "tap", at: Date.now() };
      } else {
        const values = c.options.map((o) => o.value).filter((v) => chosen.has(v));
        if (values.length) card.answers[c.id] = { status: "answered", value: values.join(", "), values, heard, by: "tap", at: Date.now() };
        else delete card.answers[c.id];
      }
      if (c.id === "ends") card.endsPaved = chosen.has("Connects to another path") ? endsPaved : "";
      if (c.field && input) {
        card[c.field.key] = input.value.trim();
        if (c.field.key === "startFrom") $("start-from").value = card.startFrom;
      }
      await saveCard();
      closeSheet();
      renderCard();
      renderSummary();
    };

    if (c.slider) {
      const wrap = el("div", "slider-box");
      const big = el("div", "slider-value");
      range = document.createElement("input");
      range.type = "range"; range.min = c.slider.min; range.max = c.slider.max; range.step = 1;
      range.setAttribute("aria-label", c.label);
      range.value = a && a.number ? a.number : Math.round((c.slider.min + c.slider.max) / 3);
      big.textContent = `${range.value}${c.slider.unit}`;
      range.addEventListener("input", () => { big.textContent = `${range.value}${c.slider.unit}`; });
      const ends = el("div", "slider-ends");
      ends.append(el("span", "", `${c.slider.min}${c.slider.unit}`), el("span", "", `${c.slider.max}${c.slider.unit}`));
      wrap.append(big, range, ends);
      body.append(wrap);
    } else {
      const bubbles = el("div", "bubbles");
      for (const o of c.options) {
        const b = el("button", "bubble", o.value);
        b.type = "button";
        if (chosen.has(o.value)) b.classList.add("on");
        if (a && a.status === "unclear" && (a.options || []).includes(o.value)) b.classList.add("suggest");
        b.setAttribute("aria-pressed", String(chosen.has(o.value)));
        b.addEventListener("click", async () => {
          if (c.multi) {
            if (chosen.has(o.value)) chosen.delete(o.value);
            else chosen.add(o.value);
            if (EXCLUSIVE.includes(o.value) && chosen.has(o.value)) [...chosen].forEach((v) => v !== o.value && chosen.delete(v));
            else EXCLUSIVE.forEach((v) => chosen.delete(v));
          } else if (needsSave) {
            chosen.clear(); chosen.add(o.value);
          } else {
            card.answers[c.id] = { status: "answered", value: o.value, heard, by: "tap", at: Date.now() };
            if (c.id === "level" && card.levelFor !== o.value) { card.levelReqs = []; card.levelFor = ""; }
            await saveCard();
            closeSheet();
            renderCard();
            if (c.id === "level" && TN.levels.LEVELS[o.value]) levelPrompt(card, o.value);
            return;
          }
          for (const x of bubbles.children) {
            x.classList.toggle("on", chosen.has(x.textContent));
            x.setAttribute("aria-pressed", String(chosen.has(x.textContent)));
          }
          syncField();
        });
        bubbles.append(b);
      }
      body.append(bubbles);
    }

    if (c.field) {
      fieldBox = el("div", "field-box");
      const lab = el("label", "small-label", c.field.label);
      input = document.createElement("input");
      input.type = "text"; input.autocomplete = "off"; input.placeholder = c.field.placeholder || ""; input.setAttribute("list", "road-list");
      input.value = card[c.field.key] || "";
      input.id = "crit-field";
      lab.htmlFor = "crit-field";
      const none = el("p", "small-label road-none", "Forest Service roads not found."); none.hidden = !state.roadsNone;
      fieldBox.append(lab, input, none);
      body.append(fieldBox);
      syncField();
    }

    // "Connects to another path": is that path paved or unpaved?
    let pavedBox = null, endsPaved = card.endsPaved || "";
    if (c.id === "ends") {
      pavedBox = el("div", "field-box");
      pavedBox.append(el("span", "small-label", "Is that path paved?"));
      const seg = el("div", "seg");
      for (const v of ["Paved", "Unpaved"]) {
        const sb = el("button", "", v);
        sb.type = "button";
        sb.dataset.v = v;
        sb.setAttribute("aria-pressed", String(endsPaved === v));
        sb.addEventListener("click", () => {
          endsPaved = endsPaved === v ? "" : v;
          for (const x of seg.children) x.setAttribute("aria-pressed", String(x.dataset.v === endsPaved));
        });
        seg.append(sb);
      }
      pavedBox.append(seg);
      body.append(pavedBox);
      const syncPaved = () => { pavedBox.hidden = !chosen.has("Connects to another path"); };
      syncPaved();
      body.addEventListener("click", syncPaved);
    }

    if (needsSave) {
      const done = el("button", "btn-primary slim", "Save");
      done.type = "button";
      done.addEventListener("click", save);
      actions.append(done);
    }
    if (a) {
      const clear = el("button", "btn-ghost", "Clear answer");
      clear.type = "button";
      clear.addEventListener("click", async () => {
        delete card.answers[c.id];
        await saveCard();
        closeSheet();
        renderCard();
      });
      actions.append(clear);
    }
    if (actions.children.length) body.append(actions);
    openSheet(c.label, body);
  }

  // ---------- reading what was said -> answers (with a Cancel) ----------

  let processing = null;

  /** 1.25 hours -> "1 hr 15 min" (the time box reads this back the same way). */
  function hoursText(h) {
    const mins = Math.round(h * 60), hr = Math.floor(mins / 60), m = mins % 60;
    return hr && m ? `${hr} hr ${m} min` : hr ? `${hr} hr` : `${m} min`;
  }

  function applyAnswers(card, text) {
    const found = pickAnswers(text);
    let lit = 0, unclear = 0;
    const items = []; // what was found, to show: [{ label, text, check }]
    for (const [id, a] of Object.entries(found)) {
      const old = card.answers[id];
      if (old && old.by === "tap" && old.status === "answered" && a.status === "unclear") continue; // don't undo your own pick
      card.answers[id] = { ...a, by: "voice", at: Date.now() };
      const crit = CRITERIA.find((c) => c.id === id);
      const label = crit ? crit.label : id;
      if (a.status === "answered") {
        lit++;
        items.push({ label, text: a.values && a.values.length ? a.values.join(", ") : a.value });
      } else {
        unclear++;
        items.push({ label, text: (a.options || []).join(" or "), check: true });
      }
    }
    if (!card.startFrom) {
      const from = TN.summary.startFromSpeech(text);
      if (from) { card.startFrom = from; $("start-from").value = from; }
    }
    if (!card.endsAt && TN.summary.endsAtSpeech) {
      const to = TN.summary.endsAtSpeech(text);
      if (to) card.endsAt = to;
    }
    if (!card.startPaved && criteria.pavedFromSpeech) {
      const v = criteria.pavedFromSpeech(text);
      if (v) { card.startPaved = v; setPaved(v); }
    }
    // Miles and time said out loud go in the two number boxes (only when they are still empty).
    const lt = TN.parse.parseLengthTime(text);
    if (!(card.miles > 0) && lt.miles > 0) {
      card.miles = lt.miles; card.milesText = String(lt.miles); $("lt-miles").value = card.milesText;
      items.push({ label: "Miles", text: card.milesText }); lit++;
    }
    if (!(card.hours > 0) && lt.hours > 0) {
      card.hours = lt.hours; card.timeText = hoursText(lt.hours); $("lt-time").value = card.timeText;
      items.push({ label: "Time", text: card.timeText }); lit++;
    }
    showLengthTime(card);
    // Seasonal or legal restrictions said out loud (only the clear phrases, so "seasonal creeks" doesn't count).
    const say = [];
    if (/season(al)?\s+(restrictions?|closures?)/i.test(text)) say.push("Seasonal Restrictions");
    if (/permits?\s+(is\s+|are\s+)?required|(requires?|need|needs)\s+a\s+permit/i.test(text)) say.push("Permit Required");
    if (/one[\s-]?way/i.test(text)) say.push("One Way Only");
    if (!say.length && /\bno\s+(seasonal\s+|legal\s+)?restrictions?\b/i.test(text) && !(card.restrictions && card.restrictions.length)) say.push(NO_RESTR);
    if (say.length) {
      const next = new Set(say.includes(NO_RESTR) ? [] : (card.restrictions || []).filter((r) => r !== NO_RESTR));
      for (const r of say) next.add(r);
      card.restrictions = RESTRICTIONS.filter((r) => next.has(r));
      items.push({ label: "Restrictions", text: say.join(", ") }); lit++;
      renderRestrictions();
    }
    card.said.push({ text, at: Date.now() });
    return { lit, unclear, items };
  }

  // Before reading a message, keep what the card looked like, so "Delete message" can put it back.
  function snapCard(card) {
    return JSON.parse(JSON.stringify({ answers: card.answers, startFrom: card.startFrom || "", endsAt: card.endsAt || "", startPaved: card.startPaved || "", said: card.said }));
  }

  // The window shown after a message is read: how many answers it found (or none), what was heard,
  // and a way to delete the message right there.
  function showResult({ lit, unclear, items = [], text, before, recs = [] }) {
    const card = state.current;
    const found = lit + unclear;
    const body = el("div");
    if (!text) body.append(el("p", "confirm-text", "Couldn't hear any words in your recordings."));
    else if (!found) body.append(el("p", "confirm-text", "Try naming the criteria, or say it another way."));
    else {
      const list = el("ul", "found-list");
      for (const it of items) {
        const li = el("li");
        li.append(el("strong", "", it.label), document.createTextNode(it.check ? ` — to check: ${it.text}` : ` — ${it.text}`));
        list.append(li);
      }
      body.append(list);
    }
    if (text) body.append(el("p", "heard-text", `"${text}"`));
    if (text && found) body.append(el("p", "summary-gaps", "Deleting the message keeps the answers it found."));
    const row = el("div", "confirm-row");
    const del = el("button", "btn-warn", "Delete message");
    const ok = el("button", "btn-primary slim", "Apply");
    del.type = ok.type = "button";
    ok.addEventListener("click", () => { closeSheet(); askForPath(); });
    del.addEventListener("click", async () => {
      card.said = before.said; // the message goes; the answers it found stay
      for (const r of recs) await db.del("recordings", r.id);
      await saveCard();
      closeSheet();
      renderCard();
      await loadWaiting();
      await renderRecordings();
      toast("Message deleted", true);
      askForPath();
    });
    row.append(del, ok);
    body.append(row);
    openSheet(!text ? "Nothing heard" : found ? `${plural(lit, "answer", "answers")} found${unclear ? `, ${unclear} to check` : ""}` : "No answers found", body, { noClose: true });
  }

  // Said "connects to another path" but not which one: open that question so the name can be typed.
  function askForPath() {
    const card = state.current;
    const a = card && card.answers && card.answers.ends;
    const has = a && a.status === "answered" && (a.values || [a.value]).includes("Connects to another path");
    if (!has || String(card.endsAt || "").trim()) return;
    const c = CRITERIA.find((x) => x.id === "ends");
    if (!c) return;
    setTimeout(() => {
      openCriterion(c);
      const f = $("crit-field");
      if (f) f.focus({ preventScroll: true });
    }, 250);
  }

  function processText(text) {
    const card = state.current;
    if (!text.trim()) {
      toast("Say or type something first.");
      return;
    }
    const body = el("div", "processing");
    body.append(loader(), el("p", "", "Reading what you said and finding the answers…"));
    const cancel = el("button", "btn-ghost", "Cancel");
    cancel.type = "button";
    body.append(cancel);
    const job = { cancelled: false };
    processing = job;
    cancel.addEventListener("click", () => {
      job.cancelled = true;
      closeSheet();
      toast("Cancelled. Nothing changed. Add more and try again.");
    });
    openWheel(body);
    // The real speech model will take a while; the answer-finding itself is quick.
    setTimeout(async () => {
      if (job.cancelled || processing !== job) return;
      const before = snapCard(card);
      const r = applyAnswers(card, text);
      await saveCard();
      closeSheet();
      renderCard();
      showResult({ ...r, text, before });
    }, 900);
  }

  // ---------- the big mic: record and save on the device ----------

  let rec = null; // { recorder, chunks, stream, started, timer }

  function pickMime() {
    if (!window.MediaRecorder) return "";
    for (const t of ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"]) {
      if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) return t;
    }
    return "";
  }

  async function toggleMic() {
    if (rec) return stopMic();
    if (!navigator.mediaDevices || !window.MediaRecorder) {
      toast("This browser can't record. Use the text box below.");
      return;
    }
    let stream;
    if (TN.sounds) TN.sounds.micStart();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      toast("The microphone is blocked. Allow it for this app in Settings, then try again.");
      return;
    }
    const mime = pickMime();
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    recorder.ondataavailable = (e) => e.data && e.data.size && chunks.push(e.data);
    rec = { recorder, chunks, stream, started: Date.now(), mime: recorder.mimeType || mime || "audio/webm" };
    recorder.start(1000);
    rec.draft = setInterval(saveDraft, 5000);   // a little at a time, so a crash keeps what was said
    const btn = $("mic-btn");
    btn.classList.add("recording");
    btn.setAttribute("aria-label", "Tap to stop");
    $("mic-label").textContent = "Tap to stop · 0:00";
    rec.timer = setInterval(() => ($("mic-label").textContent = `Tap to stop · ${fmtTime((Date.now() - rec.started) / 1000)}`), 500);
  }

  let draftBusy = false;
  async function saveDraft() {
    const r = rec;
    if (!r || draftBusy || !r.chunks.length || !state.current) return;
    draftBusy = true;
    try {
      const buffer = await new Blob(r.chunks, { type: r.mime }).arrayBuffer();
      await db.put("kv", { area: state.current.area, card: state.current.number, buffer, mime: r.mime, seconds: (Date.now() - r.started) / 1000, at: r.started }, "recdraft");
    } catch (e) { TN.errlog.add("rec-draft", e); }
    draftBusy = false;
  }
  /** After a crash or full close: a recording that was in progress becomes a normal waiting recording. */
  async function recoverRecording() {
    try {
      const d = await db.get("kv", "recdraft");
      if (!d) return;
      await db.put("recordings", { ...d, status: "waiting" });
      await db.del("kv", "recdraft");
      toast("A recording from before the app closed was saved.");
    } catch (e) { TN.errlog.add("rec-recover", e); }
  }

  function stopMic() {
    const r = rec;
    rec = null;
    clearInterval(r.timer); clearInterval(r.draft);
    const btn = $("mic-btn");
    btn.classList.remove("recording");
    btn.setAttribute("aria-label", "Tap to talk");
    $("mic-label").textContent = "Tap to talk";
    return new Promise((resolve) => {
      r.recorder.onstop = async () => {
        r.stream.getTracks().forEach((t) => t.stop());
        if (TN.sounds) TN.sounds.micStop();
        const blob = new Blob(r.chunks, { type: r.mime });
        const seconds = (Date.now() - r.started) / 1000;
        if (!blob.size) {
          toast("Nothing was recorded. Try again.");
          return resolve();
        }
        try {
          const buffer = await blob.arrayBuffer();
          await db.put("recordings", { area: state.current.area, card: state.current.number, buffer, mime: r.mime, seconds, at: Date.now(), status: "waiting" });
          await db.del("kv", "recdraft").catch(() => {});
        } catch (e) {
          TN.errlog.add("rec-save", e);
          notice("Save failed", saveFailText(e));   // the last draft stays, so nothing is lost if space is cleared
          return resolve();
        }
        await renderRecordings();   // saved; record more, then tap "Translate to text"
        resolve();
      };
      r.recorder.stop();
    });
  }

  let playing = null;
  async function renderRecordings() {
    await loadWaiting();
    const box = $("recordings");
    box.textContent = "";
    const list = (await db.byCard(state.current.area, state.current.number)).sort((a, b) => a.at - b.at);
    if (!list.length) box.append(el("p", "mic-hint", "No recordings created yet."));
    list.forEach((r, i) => {
      const wrap = el("div", "rec-wrap");
      const row = el("div", "rec");
      const play = el("button", "play");
      play.type = "button";
      play.setAttribute("aria-label", `Play recording ${i + 1}`);
      play.append(icon(ICON.play));
      play.addEventListener("click", () => {
        if (playing) {
          playing.pause();
          URL.revokeObjectURL(playing.src);
          const was = playing.dataset.id;
          playing = null;
          if (was === String(r.id)) return;
        }
        const audio = new Audio(URL.createObjectURL(new Blob([r.buffer], { type: r.mime })));
        audio.dataset.id = String(r.id);
        audio.onended = () => { playing = null; if (TN.sounds && TN.sounds.ambient) TN.sounds.ambient(); };
        playing = audio;
        audio.play().catch(() => toast("Couldn't play that recording."));
      });
      const text = el("div", "rec-text");
      text.append(
        el("strong", "", `Recording ${i + 1} · ${fmtTime(r.seconds)}`),
        el("span", "", r.status === "processed" ? "Turned into text" : "Saved · not turned into text yet")
      );
      const del = el("button", "icon-btn");
      del.type = "button";
      del.setAttribute("aria-label", `Delete recording ${i + 1}`);
      del.append(icon(ICON.trash));
      del.addEventListener("click", async () => {
        if (!confirmInline(del)) return;
        await db.del("recordings", r.id);
        await renderRecordings();
      });
      row.append(play, text, del);
      wrap.append(row);
      if (r.status === "processed" && r.transcript) wrap.append(el("p", "rec-said", `"${r.transcript}"`));
      box.append(wrap);
    });
    const waiting = list.filter((r) => r.status !== "processed").length;
    const tb = $("translate-btn");
    tb.hidden = !waiting;
    tb.textContent = waiting > 1 ? `Translate to text (${waiting} messages)` : "Translate to text";
  }

  /** Speech-to-text for every saved message on this trail, back to back, then light up the answers once. Cancel any time. */
  async function processRecordings() {
    if (processing) return;
    const card = state.current;
    const list = (await db.byCard(card.area, card.number)).filter((r) => r.status !== "processed").sort((a, b) => a.at - b.at);
    if (!list.length) { toast("Record a message first."); return; }
    const body = el("div", "processing");
    const label = el("p", "", "Getting ready…");
    const bar = el("div", "progress");
    const fill = el("div");
    bar.append(fill);
    bar.hidden = true;
    const timer = el("p", "", "0:00");
    const cancel = el("button", "btn-ghost", "Cancel");
    cancel.type = "button";
    body.append(loader(), label, bar, timer, cancel);
    const started = Date.now();
    const tick = setInterval(() => (timer.textContent = fmtTime((Date.now() - started) / 1000)), 500);
    let cancelled = false;
    const job = { cancelled: false };
    processing = job;
    cancel.addEventListener("click", () => {
      cancelled = true;
      stt.cancel();
    });
    openWheel(body);
    const part = (i) => (list.length > 1 ? `Message ${i + 1} of ${list.length}: ` : "");
    try {
      const texts = [];
      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        const text = await stt.transcribe(r.buffer, r.mime, (p) => {
          if (p.phase === "download") {
            bar.hidden = false;
            const pct = p.total ? Math.round((p.loaded / p.total) * 100) : 0;
            fill.style.width = `${pct}%`;
            label.textContent = `Downloading the speech model (once): ${pct}%`;
          } else if (p.phase === "decode") {
            bar.hidden = true;
            label.textContent = `${part(i)}Reading your recording…`;
          } else if (p.phase === "listen") {
            bar.hidden = true;
            label.textContent = `${part(i)}Listening to what you said… this can take a few minutes.`;
          }
        });
        if (cancelled) throw Object.assign(new Error("Stopped"), { code: "CANCELLED" });
        texts.push(text || "");
      }
      clearInterval(tick);
      for (let i = 0; i < list.length; i++) {
        list[i].status = "processed";
        list[i].transcript = texts[i];
        await db.put("recordings", list[i]);
      }
      const text = texts.filter(Boolean).join(" ").trim();
      const before = snapCard(card);
      const found = text ? applyAnswers(card, text) : { lit: 0, unclear: 0 };
      await saveCard();
      processing = null;
      closeSheet();
      renderCard();
      await renderRecordings();
      renderModelStatus();
      showResult({ ...found, text, before, recs: list });
    } catch (e) {
      clearInterval(tick);
      processing = null;
      closeSheet();
      await renderRecordings();
      if (e.code === "CANCELLED") toast("Stopped. Your messages are saved. Tap Translate to text when you're ready.");
      else toast(e.message);
    }
  }

  // Two taps to delete: the first arms the button, the second deletes.
  function confirmInline(btn) {
    if (btn.dataset.armed) return true;
    btn.dataset.armed = "1";
    btn.setAttribute("aria-label", "Tap again to delete");
    btn.style.background = "color-mix(in srgb, var(--red) 25%, transparent)";
    toast("Tap again to delete", true);
    setTimeout(() => {
      delete btn.dataset.armed;
      btn.style.background = "";
    }, 2500);
    return false;
  }

  // ---------- POIs ----------

  const POI_TYPES = ["Creek crossing", "Lake or river", "Viewpoint", "Campsite", "Hiking trail", "Developed campground", "Lookout tower",
    "Historic landmark", "Parking/staging area", "Restroom/pit toilet", "Waterfall", "Swimming hole", "Hot spring", "Water source",
    "Road closure barrier", "Other"];


  // A different icon and color for each kind of POI.
  const POI_LOOK = {
    "Creek crossing": ["#4aa3df", "M3 8c2-2 3 2 5 0s3 2 5 0 3 2 5 0 3 1 3 1M5 17h3M11 17h3M17 17h3"],
    "Lake or river": ["#3b82f6", "M3 9c2-2 3 2 5 0s3 2 5 0 3 2 5 0 3 1 3 1M3 15c2-2 3 2 5 0s3 2 5 0 3 2 5 0 3 1 3 1"],
    "Viewpoint": ["#a78bfa", "M4 16.5L6.5 7H9v5M20 16.5L17.5 7H15v5M9 10h6M6.5 13.5a3 3 0 1 0 .01 0M17.5 13.5a3 3 0 1 0 .01 0"],
    "Campsite": ["#f59e42", "M3 20L12 4l9 16zM12 20v-6"],
    "Hiking trail": ["#5cc16f", "M6 21c6-3-3-6 3-9s-2-6 3-9M16 20.5v.01M18 16.5v.01"],
    "Developed campground": ["#2fb38a", "M12 3l5 8h-3l4 6H6l4-6H7zM12 17v4"],
    "Lookout tower": ["#ef6a5a", "M8 21l2-9h4l2 9M7 12h10M9 12V8h6v4M8 8l4-4 4 4"],
    "Historic landmark": ["#e0b43c", "M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M3 10l9-6 9 6z"],
    "Parking/staging area": ["#8aa0b8", "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM9 17V8h4a2.5 2.5 0 0 1 0 5H9"],
    "Restroom/pit toilet": ["#b08968", "M8 4.5v.01M6 21v-7H5l1-5h4l1 5h-1v7M16 4.5v.01M14 21l1-8-1.5-4h5L17 13l1 8"],
    "Waterfall": ["#5ab0f0", "M6 3v10M10 3v13M14 3v10M18 3v13M3 20c3-2 5 2 9 0s6 2 9 0"],
    "Swimming hole": ["#38bdf8", "M16 6v.01M7 11l5-3 3 2M4 14c2-2 3 2 5 0s3 2 5 0 3 2 6 0M3 19c2-2 3 2 5 0s3 2 5 0 3 2 6 0"],
    "Hot spring": ["#f97393", "M8 3c-2 2 2 3 0 5M12 3c-2 2 2 3 0 5M16 3c-2 2 2 3 0 5M4 14c2-2 3 2 5 0s3 2 5 0 3 2 6 0M5 19h14"],
    "Water source": ["#60a5fa", "M12 3s5 5.5 5 9.5a5 5 0 0 1-10 0C7 8.5 12 3 12 3zM12 11v5M9.5 13.5h5"],
    "Road closure barrier": ["#ff5a5f", "M3 8h18v5H3zM6 13v8M18 13v8M7 8l4 5M13 8l4 5"],
    "Other": ["#94a3b8", ICON.pin],
  };
  function poiIcon(type) {
    const [color, path] = POI_LOOK[type] || POI_LOOK.Other;
    const wrap = el("span", "poi-ico");
    wrap.style.setProperty("--poi", color);
    wrap.append(icon(path));
    return wrap;
  }

  // A highlighted gap in the summary: tap it to scroll up to the place where that answer goes.
  const GAP_TARGET = {
    "direction": "[data-crit=heads]", "forest type": "[data-crit=forest]", "surface": "[data-crit=surface]", "width": "[data-crit=width]",
    "elevation change": "[data-crit=elevation]", "grade": "[data-crit=grade]", "how it ends": "[data-crit=ends]", "path it connects to": "[data-crit=ends]",
    "trail type": "[data-crit=type]", "foliage contact": "[data-crit=brush]", "rating": "[data-crit=level]", "obstacles": "[data-crit=obstacles]",
    "road or trail it starts from": "#start-from", "paved or unpaved": "#start-paved", "area description": "#area-desc",
  };
  function gapMark(gap) {
    const m = el("mark", "gap", gap);
    m.tabIndex = 0;
    m.setAttribute("role", "button");
    const go = () => {
      const t = document.querySelector(GAP_TARGET[gap] || "#checklist");
      if (!t) return;
      t.scrollIntoView({ behavior: "smooth", block: "center" });
      t.classList.add("gap-flash");
      setTimeout(() => t.classList.remove("gap-flash"), 1400);
    };
    m.addEventListener("click", go);
    m.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    return m;
  }

  function renderSummary() {
    const card = state.current;
    const paras = TN.summary.build({ ...card, areaText: areaTextFor(card) });
    const box = $("summary");
    box.textContent = "";
    for (const para of paras) {
      if (!para.length) continue;
      const pEl = el("p");
      for (const piece of para) pEl.append(piece.gap ? gapMark(piece.gap) : piece.curator ? el("strong", "curator-note", piece.text) : document.createTextNode(piece.text));
      box.append(pEl);
    }
    const missing = TN.summary.gaps(paras);
    $("summary-gaps").textContent = missing.length
      ? `Highlighted: ${missing.length} missing. Tap one to jump to it, or use the microphone.`
      : "Complete.";
  }

  function renderPois() {
    const card = state.current;
    renderSummary();
    $("poi-head").textContent = card.pois.length ? `POIs · ${card.pois.length}` : "POIs";
    $("no-pois").checked = !!card.noPois;
    $("no-pois").disabled = card.pois.length > 0;
    const pr = progress(card, state.area);
    const box = $("poi-list");
    box.textContent = "";
    if (!card.pois.length) {
      box.append(el("span", "empty-note", card.noPois ? "No POIs on this trail." : "No POIs created yet. Tap plus to create a POI or select No POIs below."));
      return;
    }
    card.pois.forEach((p, i) => {
      const row = el("div", "poi");
      const text = el("div", "poi-text");
      text.append(el("strong", "", p.type));
      if (p.note) text.append(el("span", "", p.note));
      const del = el("button", "icon-btn");
      del.type = "button";
      del.setAttribute("aria-label", `Delete POI ${p.type}`);
      del.append(icon(ICON.trash));
      del.addEventListener("click", async () => {
        if (!confirmInline(del)) return;
        card.pois.splice(i, 1);
        await saveCard();
        renderPois();
      });
      row.append(poiIcon(p.type), text, del);
      box.append(row);
    });
  }

  /** Level 4 and up: shows the picture for the level and a checklist. At least one must be ticked for the level to count. */
  function levelPrompt(card, level) {
    const L = TN.levels.LEVELS[level];
    const body = el("div");
    const img = el("img", "level-img"); img.src = L.img; img.alt = `${level} example. Tap to enlarge.`;
    img.addEventListener("click", () => TN.photoView.open(L.img, `${level} example`));
    const chosen = new Set(card.levelFor === level ? card.levelReqs || [] : []);
    const list = el("div", "level-reqs");
    const ok = el("button", "btn-primary slim", "Confirm"); ok.type = "button"; ok.disabled = !chosen.size;
    for (const r of L.reqs) {
      const row = el("label", "plan-check"); const cb = el("input"); cb.type = "checkbox"; cb.checked = chosen.has(r);
      cb.addEventListener("change", () => { cb.checked ? chosen.add(r) : chosen.delete(r); ok.disabled = !chosen.size; });
      row.append(cb, el("span", "", r)); list.append(row);
    }
    const cancel = el("button", "btn-ghost slim", "Cancel"); cancel.type = "button";
    cancel.addEventListener("click", async () => { delete card.answers.level; card.levelReqs = []; card.levelFor = ""; await saveCard(); closeSheet(); renderCard(); });
    ok.addEventListener("click", async () => {
      card.levelReqs = L.reqs.filter((r) => chosen.has(r)); card.levelFor = level;
      await saveCard(); closeSheet(); renderCard();
    });
    const row = el("div", "confirm-row"); row.append(cancel, ok);
    body.append(img, el("p", "confirm-text", "Pick the requirements this trail has. At least one is needed for this level to count."), list, row);
    openSheet(`${level}: ${L.name}`, body, { noClose: true });
  }

  function addPoi() {
    const body = el("div", "sheet-body");
    const picked = new Set();
    const bubbles = el("div", "bubbles");
    body.append(el("span", "small-label", "What is it? Pick as many as you like."));
    const noteBox = el("div");
    const label = el("label", "small-label", "Its name (e.g. Pine Creek). The summary uses it. Only for one POI at a time.");
    const note = el("textarea");
    note.rows = 2;
    note.id = "poi-note";
    label.htmlFor = "poi-note";
    noteBox.append(label, note);
    noteBox.hidden = true;
    const save = el("button", "btn-primary slim", "Add POI");
    save.type = "button";
    save.disabled = true;
    const sync = () => {
      for (const x of bubbles.children) {
        x.classList.toggle("on", picked.has(x.textContent));
        x.setAttribute("aria-pressed", String(picked.has(x.textContent)));
      }
      noteBox.hidden = picked.size !== 1;
      if (picked.size !== 1) note.value = "";
      save.disabled = picked.size === 0;
      save.textContent = picked.size > 1 ? `Add ${picked.size} POIs` : "Add POI";
    };
    for (const t of POI_TYPES) {
      const b = el("button", "bubble");
      b.append(poiIcon(t), document.createTextNode(t));
      b.type = "button";
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => { picked.has(t) ? picked.delete(t) : picked.add(t); sync(); });
      bubbles.append(b);
    }
    save.addEventListener("click", async () => {
      const types = POI_TYPES.filter((t) => picked.has(t));
      const nm = note.value.trim();
      for (const type of types) state.current.pois.push({ type, note: types.length === 1 ? nm : "", at: Date.now() });
      state.current.noPois = false;
      await saveCard();
      closeSheet();
      renderPois();
      renderCard();
      toast(types.length > 1 ? `${types.length} POIs added` : "POI added", true);
    });
    body.append(bubbles, noteBox, save);
    openSheet("Add POIs", body);
  }

  /** A POI made away from any trail (menu > Create off-trail POI). Its own screen. Saved on the phone: type, name, short description. */
  const BUG_KINDS = ["Something crashed or froze", "Voice or microphone problem", "Drive sync problem", "Trail data looks wrong", "Map, zones or location problem", "Hall of Scouts or Nearby problem", "Something looks wrong on screen", "Something else"];
  const BUG_WORDS = 150, BUG_PER_DAY = 5;
  const bugToday = () => { const d = new Date(), k = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; try { const o = JSON.parse(localStorage.getItem("tn-bug-sent") || "{}"); return o.day === k ? { day: k, n: o.n } : { day: k, n: 0 }; } catch (e) { return { day: k, n: 0 }; } };
  /** The Report a bug form: pick the kind, describe it, send. Needs signal. */
  function openBugForm() {
    const body = $("bug-body");
    body.replaceChildren();
    const h = el("h2", "", "Report a bug");
    const kLab = el("label", "small-label", "What kind of problem?");
    const kind = el("select"); kind.id = "bug-kind"; kLab.htmlFor = "bug-kind";
    const blank = el("option", "", "Choose one"); blank.value = ""; kind.append(blank);
    for (const k of BUG_KINDS) { const o = el("option", "", k); o.value = k; kind.append(o); }
    const dLab = el("label", "small-label", "What happened?");
    const desc = el("textarea"); desc.rows = 6; desc.id = "bug-desc"; dLab.htmlFor = "bug-desc"; desc.placeholder = "A few words about what you were doing and what went wrong.";
    const count = el("span", "paste-status");
    const net = el("p", "plan-sub");
    const send = el("button", "btn-primary", "Send bug report"); send.type = "button";
    const words = () => desc.value.trim().split(/\s+/).filter(Boolean).length;
    const ready = () => {
      const w = words();
      count.textContent = `${w} / ${BUG_WORDS} words`;
      count.style.color = w > BUG_WORDS ? "var(--red)" : "";
      net.textContent = navigator.onLine ? "" : "You're offline. Sending a bug report needs internet.";
      send.disabled = !kind.value || !w || w > BUG_WORDS || !navigator.onLine;
    };
    kind.addEventListener("change", ready); desc.addEventListener("input", ready);
    window.addEventListener("online", ready); window.addEventListener("offline", ready);
    send.addEventListener("click", async () => {
      const t = bugToday();
      if (t.n >= BUG_PER_DAY) { notice("Limit reached", `You can send ${BUG_PER_DAY} bug reports a day. Try again tomorrow.`); return; }
      send.disabled = true; send.textContent = "Sending…";
      const ok = await TN.errlog.sendReport(($("app-version").textContent.match(/\d+\.\d+\.\d+/) || [""])[0], kind.value, desc.value.trim().replace(/\s+/g, " "), () => ({ screen: state.view }));
      send.textContent = "Send bug report";
      if (!ok) { notice("Not sent", "The report didn't go out. Check your internet and try again."); ready(); return; }
      t.n++; try { localStorage.setItem("tn-bug-sent", JSON.stringify(t)); } catch (e) { /* ignore */ }
      notice("Report sent", "Thank you. Your bug report was sent.", null, () => { show("areas"); setDrawer(false); });
    });
    body.append(h, kLab, kind, dLab, desc, count, net, send);
    ready();
    setDrawer(false);
    show("bug");
  }

  function createOffTrailPoi() {
    const body = $("poi-body");
    body.replaceChildren();
    const h = el("h2", "", "Create off-trail POI");
    const typeLab = el("label", "small-label", "Type");
    const sel = el("select");
    sel.id = "otp-type";
    typeLab.htmlFor = "otp-type";
    const blank = el("option", "", "Choose a type");
    blank.value = "";
    sel.append(blank);
    for (const t of POI_TYPES) { const o = el("option", "", t); o.value = t; sel.append(o); }
    const nameLab = el("label", "small-label", "Name");
    const name = el("input"); name.type = "text"; name.id = "otp-name"; name.autocomplete = "off"; nameLab.htmlFor = "otp-name";
    const descLab = el("label", "small-label", "Brief description");
    const desc = el("textarea"); desc.rows = 3; desc.id = "otp-desc"; descLab.htmlFor = "otp-desc";
    const coLab = el("label", "small-label", "Coordinates (optional)");
    const co = el("input"); co.type = "text"; co.id = "otp-coords"; co.autocomplete = "off"; co.placeholder = "e.g. 44.0582, -121.3153"; co.inputMode = "text"; coLab.htmlFor = "otp-coords";
    const here = el("button", "btn-ghost slim", "Use my current location"); here.type = "button";
    const coMsg = el("span", "paste-status"); coMsg.setAttribute("aria-live", "polite");
    here.addEventListener("click", () => {
      if (!navigator.geolocation) { coMsg.textContent = "This phone can't share its location here. Paste the coordinates instead."; return; }
      coMsg.textContent = "Finding you…"; here.disabled = true;
      navigator.geolocation.getCurrentPosition((p) => { co.value = `${p.coords.latitude.toFixed(5)}, ${p.coords.longitude.toFixed(5)}`; coMsg.textContent = ""; here.disabled = false; },
        () => { coMsg.textContent = "Couldn't get your location. Allow location for Trail Notes, or paste the coordinates."; here.disabled = false; },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
    });
    const save = el("button", "btn-primary", "Save");
    save.type = "button";
    save.disabled = true;
    const cancel = el("button", "btn-ghost", "Cancel");
    cancel.type = "button";
    const parseCo = (t) => { const m = String(t).match(/(-?\d+(?:\.\d+)?)\s*[°,;\s]\s*(-?\d+(?:\.\d+)?)/); if (!m) return null; const la = Number(m[1]), lo = Number(m[2]); return Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? { lat: la, lon: lo } : null; };
    const ready = () => { save.disabled = !sel.value || !name.value.trim() || !desc.value.trim(); };
    sel.addEventListener("change", ready);
    name.addEventListener("input", ready);
    desc.addEventListener("input", ready);
    const home = () => { show("areas"); setDrawer(true); };   // OK returns to the menu, where you started
    cancel.addEventListener("click", home);
    save.addEventListener("click", async () => {
      if (co.value.trim() && !parseCo(co.value)) { notice("Not saved", "Those coordinates don't look right. Use latitude, longitude like 44.0582, -121.3153."); return; }
      if (desc.value.trim().split(/\s+/).filter(Boolean).length < 3) { notice("Not saved", "3 word minimum required for POI description."); return; }
      save.disabled = true;
      try {
        const list = (await db.get("kv", "offpois")) || [];
        list.push({ id: `${Date.now()}`, type: sel.value, name: name.value.trim(), desc: desc.value.trim(), ...(co.value.trim() ? { coords: parseCo(co.value) } : {}), at: Date.now() });
        await db.put("kv", list, "offpois");
      } catch (e) {
        TN.errlog.add("offtrail-poi", e);
        notice("Save failed", saveFailText(e), null, () => { save.disabled = false; });
        return;
      }
      notice("POI created", "POI successfully created and saved locally. Grab some photos.", null, home);
    });
    const row = el("div", "confirm-row");
    row.append(cancel, save);
    const viewBtn = el("button", "btn-ghost wide", "View POIs"); viewBtn.type = "button";
    viewBtn.addEventListener("click", () => viewOffTrailPois());
    body.append(h, typeLab, sel, nameLab, name, descLab, desc, coLab, co, here, coMsg, row, viewBtn);
    setDrawer(false);
    show("poi");
  }

  /** The off-trail POIs made on this phone that haven't been sent yet. Once they sync to Drive they leave this list. Each is a card you can edit or delete. */
  async function viewOffTrailPois() {
    const body = $("poi-body");
    body.replaceChildren();
    const list = ((await db.get("kv", "offpois")) || []).filter((p) => !p.syncedAt).sort((x, y) => (y.at || Number(y.id) || 0) - (x.at || Number(x.id) || 0));
    const lastAt = (await db.get("kv", "lastSync")) || 0;
    const since = lastAt ? ` since the last sync on ${usDate(lastAt)} at ${clock(lastAt)}` : " yet";
    body.append(el("h2", "", "My POIs"), el("p", "plan-sub", `${list.length ? "POIs created" : "No POIs created"}${since}.`));
    if (!list.length) body.append(el("p", "plan-sub", "No POIs waiting to sync."));
    for (const p of list) {
      const card = el("div", "plan-card poi-card");
      const t = p.at || Number(p.id) || 0;
      card.append(el("strong", "", p.name), el("div", "plan-sub", p.type), el("p", "confirm-text", p.desc));
      if (p.coords) card.append(el("div", "plan-sub", `${p.coords.lat}, ${p.coords.lon}`));
      card.append(el("div", "plan-sub", `${usDate(t)}, ${clock(t)}`));
      const row = el("div", "confirm-row");
      const edit = el("button", "btn-ghost", "Edit"); edit.type = "button"; edit.addEventListener("click", () => editOffTrailPoi(p, () => viewOffTrailPois()));
      const del = el("button", "btn-ghost", "Delete"); del.type = "button";
      del.addEventListener("click", async () => {
        if (!(await confirmDelete(`Delete ${p.name}?`, "This removes the POI from this phone.", "Delete"))) return;
        const cur = (await db.get("kv", "offpois")) || [];
        await db.put("kv", cur.filter((x) => x.id !== p.id), "offpois");
        viewOffTrailPois();
      });
      row.append(del, edit); card.append(row); body.append(card);
    }
    const back = el("button", "btn-ghost wide", "Back to Create POI"); back.type = "button";
    back.addEventListener("click", () => createOffTrailPoi());
    body.append(back);
    show("poi");
  }

  function editOffTrailPoi(p, done) {
    const body = el("div");
    const sel = el("select"); for (const t of POI_TYPES) { const o = el("option", "", t); o.value = t; sel.append(o); } sel.value = p.type;
    const name = el("input"); name.type = "text"; name.value = p.name;
    const desc = el("textarea"); desc.rows = 4; desc.value = p.desc;
    const co = el("input"); co.type = "text"; co.value = p.coords ? `${p.coords.lat}, ${p.coords.lon}` : ""; co.placeholder = "e.g. 44.0582, -121.3153";
    const parseCo = (t) => { const m = String(t).match(/(-?\d+(?:\.\d+)?)\s*[°,;\s]\s*(-?\d+(?:\.\d+)?)/); if (!m) return null; const la = Number(m[1]), lo = Number(m[2]); return Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? { lat: la, lon: lo } : null; };
    const msg = el("p", "plan-sub");
    const save = el("button", "btn-primary", "Save"), cancel = el("button", "btn-ghost", "Cancel"); save.type = cancel.type = "button";
    cancel.addEventListener("click", () => closeSheet());
    save.addEventListener("click", async () => {
      if (!name.value.trim()) { msg.textContent = "Enter a name."; return; }
      if (desc.value.trim().split(/\s+/).filter(Boolean).length < 3) { msg.textContent = "3 word minimum required for POI description."; return; }
      if (co.value.trim() && !parseCo(co.value)) { msg.textContent = "Use latitude, longitude like 44.0582, -121.3153."; return; }
      const cur = (await db.get("kv", "offpois")) || [];
      const i = cur.findIndex((x) => x.id === p.id);
      if (i >= 0) {
        const next = { ...cur[i], type: sel.value, name: name.value.trim(), desc: desc.value.trim() };
        if (co.value.trim()) next.coords = parseCo(co.value); else delete next.coords;
        delete next.syncedAt;   // changed: it goes to Drive again on the next sync
        cur[i] = next; await db.put("kv", cur, "offpois");
      }
      closeSheet(); done();
    });
    const row = el("div", "confirm-row"); row.append(cancel, save);
    body.append(el("label", "small-label", "Type"), sel, el("label", "small-label", "Name"), name, el("label", "small-label", "Brief description"), desc, el("label", "small-label", "Coordinates (optional)"), co, msg, row);
    openSheet("Edit POI", body);
  }

  // ---------- the pop-up sheet ----------

  let sheetReturn = null;
  function openSheet(title, body, opts = {}) {
    $("sheet-title").textContent = title;
    if (opts.titleIcon) $("sheet-title").insertAdjacentHTML("beforeend", opts.titleIcon);   // a fixed icon string from this file, never user text
    const box = $("sheet-body");
    box.replaceWith(Object.assign(body, { id: "sheet-body" }));
    body.classList.add("sheet-body");
    $("sheet-close").hidden = !!opts.noClose;
    $("sheet-wrap").classList.toggle("center", !!opts.center);
    sheetReturn = opts.noFocus ? null : document.activeElement;   // noFocus: no button gets selected (no gold outline) and none is re-selected on close
    $("sheet-wrap").hidden = false;
    const first = body.querySelector("button, textarea, input");
    if (first && !opts.noClose && !opts.noFocus) first.focus({ preventScroll: true });
    if (opts.noFocus && document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
  // The wheel on top of the page (waiting screens). body = the .processing block with the wheel, text, Cancel.
  function openWheel(body) {
    $("wheel-box").textContent = "";
    $("wheel-box").append(body);
    $("wheel-overlay").hidden = false;
  }
  function closeWheel() { $("wheel-overlay").hidden = true; }

  function closeSheet() {
    closeWheel();
    $("sheet-wrap").hidden = true;
    $("sheet-wrap").classList.remove("center", "bw");   // black-and-white pop-ups go back to the theme once closed
    processing = null;
    if (sheetReturn && sheetReturn.focus) sheetReturn.focus({ preventScroll: true });
  }

  // ---------- side menu (swipe from the left edge) ----------

  function setDrawer(open) {
    const d = $("drawer");
    d.classList.toggle("open", open);
    d.setAttribute("aria-hidden", String(!open));
    $("scrim").hidden = !open;
    document.documentElement.classList.toggle("drawer-open", open);   // the page behind the menu stays put while you scroll the menu
    if (open) { document.dispatchEvent(new Event("tn-drawer-open")); (d.querySelector("button:not([hidden]):not(.credits-chip)")).focus({ preventScroll: true }); }
  }

  function wireSwipe() {
    const d = $("drawer");
    let start = null;
    const width = () => d.getBoundingClientRect().width;
    document.addEventListener("touchstart", (e) => {
      const t = e.touches[0];
      const open = d.classList.contains("open");
      if ((!open && t.clientX < 28) || (open && t.clientX < width() + 10)) {
        start = { x: t.clientX, y: t.clientY, open, moved: false };
      }
    }, { passive: true });
    document.addEventListener("touchmove", (e) => {
      if (!start) return;
      const t = e.touches[0];
      const dx = t.clientX - start.x, dy = t.clientY - start.y;
      if (!start.moved && Math.abs(dy) > Math.abs(dx)) { start = null; return; }
      start.moved = true;
      d.classList.add("dragging");
      const w = width();
      const pos = Math.max(-w, Math.min(0, (start.open ? 0 : -w) + dx));
      d.style.transform = `translateX(${pos}px)`;
      $("scrim").hidden = false;
    }, { passive: true });
    document.addEventListener("touchend", (e) => {
      if (!start) return;
      const dx = e.changedTouches[0].clientX - start.x;
      d.classList.remove("dragging");
      d.style.transform = "";
      if (start.moved) setDrawer(start.open ? dx > -60 : dx > 60);
      start = null;
    });
  }

  /** A theme recolors everything; mode is "night" (dark) or "day" (light). */
  function applyTheme(name, mode) {
    const t = ["green", "mono", "dusk"].includes(name) ? name : "mono";
    const m = mode === "day" ? "day" : "night";
    const root = document.documentElement;
    root.setAttribute("data-theme", t);
    if (m === "day") root.setAttribute("data-mode", "day");
    else root.removeAttribute("data-mode");
    for (const l of document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')) {
      l.setAttribute("href", l.getAttribute("href").replace(/(-(dusk|mono))?\.png$/, (t === "green" ? "" : `-${t}`) + ".png"));
    }
    for (const img of document.querySelectorAll(".brand-icon")) img.setAttribute("src", `img/brand-${t}.png`);
    for (const b of document.querySelectorAll(".theme-opt")) b.setAttribute("aria-checked", String(b.dataset.theme === t));
    $("mode-toggle").setAttribute("aria-checked", String(m === "night"));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim() || "#0d140f");
    try { localStorage.setItem("tn-theme", t); localStorage.setItem("tn-mode", m); } catch (e) { /* private mode: theme just isn't remembered */ }
  }
  const currentMode = () => (document.documentElement.getAttribute("data-mode") === "day" ? "day" : "night");
  const currentTheme = () => document.documentElement.getAttribute("data-theme") || "mono";

  // ---------- speech model status (side menu) ----------

  function renderModelStatus() {
    const ready = stt.isReady();
    const note = $("model-status");
    note.textContent = ready ? "Downloaded locally for offline use." : "Not downloaded yet: about 80 MB, once, with signal. After that it works offline.";
    note.classList.toggle("ready", ready);
    $("model-btn").hidden = ready;
  }

  async function downloadModel() {
    const btn = $("model-btn");
    btn.disabled = true;
    btn.textContent = "Downloading…";
    try {
      await stt.download((p) => {
        if (p.phase === "download" && p.total) $("model-status").textContent = `Downloading: ${Math.round((p.loaded / p.total) * 100)}%`;
      });
      notice("Speech model ready", "The speech model is downloaded. It works offline now.");
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Download now";
      renderModelStatus();
    }
  }

  // ---------- start up ----------

  /** Version 0.1 kept one list with no area: move it into an area called "My trails". */
  async function migrateOldList() {
    const old = await db.get("kv", "list");
    if (!old || !old.trails || !old.trails.length) return;
    const area = { id: "a0", name: old.area || "My trails", trails: old.trails, sheetLink: "", at: Date.now() };
    for (const c of await db.all("cards")) {
      await db.put("areacards", { ...c, key: cardKey(area.id, c.number), area: area.id, areaDesc: c.area || "" });
    }
    for (const r of await db.all("recordings")) {
      if (!r.area) await db.put("recordings", { ...r, area: area.id });
    }
    state.areas.push(area);
    await saveAreas();
    await db.del("kv", "list");
  }

  async function start() {
    let saved = "mono", savedMode = "night";
    try { saved = localStorage.getItem("tn-theme") || "mono"; savedMode = localStorage.getItem("tn-mode") || "night"; } catch (e) { /* ignore */ }
    applyTheme(saved, savedMode);

    document.querySelectorAll(".menu-btn").forEach((b) => b.addEventListener("click", () => setDrawer(true)));
    $("scrim").addEventListener("click", () => setDrawer(false));
    document.querySelectorAll(".theme-opt").forEach((b) => b.addEventListener("click", () => {
      applyTheme(b.dataset.theme, currentMode());
      $("theme-menu").hidden = true;   // picking a theme closes the list; tap Theme again to change it
      $("theme-btn").setAttribute("aria-expanded", "false");
    }));
    const paintSound = () => $("sound-toggle").setAttribute("aria-checked", String(!TN.sounds.muted()));
    paintSound();
    $("sound-toggle").addEventListener("click", () => { const on = TN.sounds.muted(); TN.sounds.setMuted(!on); paintSound(); if (on) TN.sounds.click(); });   // clicking it back on plays one tap
    $("mode-toggle").addEventListener("click", () => applyTheme(currentTheme(), currentMode() === "day" ? "night" : "day"));
    $("theme-btn").addEventListener("click", () => {
      const menu = $("theme-menu");
      menu.hidden = !menu.hidden;
      $("theme-btn").setAttribute("aria-expanded", String(!menu.hidden));
    });
    $("model-btn").addEventListener("click", downloadModel);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!$("marker-wrap").hidden) hideMarker();
      else if (!$("sheet-wrap").hidden && !$("sheet-close").hidden) closeSheet();
      else if ($("drawer").classList.contains("open")) setDrawer(false);
    });
    wireSwipe();
    wireHomeSaver();

    $("add-trails").addEventListener("click", () => openStart("add"));
    $("submitted-back").addEventListener("click", () => { renderArea(); show("area"); });
    $("area-back").addEventListener("click", async () => { if (state.saveDesc) await state.saveDesc(); await renderAreas(); show("areas"); });
    $("start-back").addEventListener("click", async () => {
      if (state.back === "area") show("area");
      else { await renderAreas(); show("areas"); }
    });
    $("paste").addEventListener("input", readPaste);
    $("paste-btn").addEventListener("click", pasteFromClipboard);
    $("home-link-open").addEventListener("click", () => askLinkSheet(false));
    $("sheet-refresh").addEventListener("click", () => refreshSheetAreas(true));
    $("home-new-sheet").addEventListener("click", () => askLinkSheet(true));
    window.addEventListener("online", () => refreshSheetAreas());
    window.addEventListener("offline", renderSheetPanel);
    $("change-link").addEventListener("click", () => {
      $("link-row").hidden = false;
      $("change-link").hidden = true;
      $("sheet-link").value = "";
      $("sheet-link").focus();
      state.areaList = null;
      renderAreaChoices();
      renderNet();
    });
    $("build-btn").addEventListener("click", createFromPending);
    $("check-sheet").addEventListener("click", checkSheet);
    $("import-btn").addEventListener("click", importSheet);
    $("card-back").addEventListener("click", () => { renderArea(); show("area"); });
    $("mic-btn").addEventListener("click", toggleMic);
    $("translate-btn").addEventListener("click", processRecordings);
    $("marker-btn").addEventListener("click", showMarker);
    $("timing-btn").addEventListener("click", async () => {
      const card = state.current;
      const btn = $("timing-btn");
      btn.disabled = true;
      if (TN.timing.stateOf(card) === "running") await pauseTiming(card); else await startTiming(card);
      renderTiming();
    });
    $("clock-btn").addEventListener("click", checkCameraClock);
    $("timing-stop").addEventListener("click", async () => {
      const card = state.current;
      if (!card) return;
      if (!(await confirmAsk("Stop timing this trail?", "You can tap Resume afterward if you stopped by mistake.", "Stop"))) return;
      TN.timing.stop(card, Date.now());
      await putTimed(card);
      renderTiming();
      await renderTimingStrip();
    });
    setInterval(() => { if (state.view === "card" && state.current && TN.timing.stateOf(state.current) === "running") renderTiming(); }, 1000);
    let fromTimer = null;
    $("start-from").addEventListener("input", () => {
      clearTimeout(fromTimer);
      state.current.startFrom = $("start-from").value.trim();
      renderSummary();
      fromTimer = setTimeout(async () => { await saveCard(); renderCard(); }, 400);
    });
    $("marker-wrap").addEventListener("click", hideMarker);
    window.addEventListener("resize", () => { if (!$("marker-wrap").hidden) showMarkerAgain(); });
    TN.marker.assets().catch(() => {});   // load the marker images early so they're ready offline
    $("poi-add").addEventListener("click", addPoi);
    $("sheet-close").addEventListener("click", closeSheet);
    $("sheet-wrap").addEventListener("click", (e) => { if (e.target === $("sheet-wrap") && !$("sheet-close").hidden) closeSheet(); });
    const descDirty = () => ($("area-desc").value.trim() !== String((state.area && state.area.desc) || "").trim());
    const descButton = () => {
      const dirty = descDirty();
      $("area-desc-save").disabled = !dirty;
      $("area-desc-save").textContent = dirty ? "Save description" : "Saved";
    };
    state.saveDesc = async () => {
      if (!state.area || !descDirty()) return;
      state.area.desc = $("area-desc").value.trim();
      await saveAreas();
      descButton();
      toast("Area description saved", true);
    };
    $("area-desc").addEventListener("input", descButton);
    $("area-desc-save").addEventListener("click", state.saveDesc);
    state.descButton = descButton;
    for (const b of $("start-paved").children) {
      b.addEventListener("click", async () => {
        const c = state.current;
        c.startPaved = c.startPaved === b.dataset.v ? "" : b.dataset.v;
        setPaved(c.startPaved);
        await saveCard();
        renderCard(); renderSummary();
      });
    }
    $("custom-area").addEventListener("change", async () => {
      const c = state.current;
      c.customArea = $("custom-area").checked;
      $("custom-area-text").hidden = !c.customArea;
      if (c.customArea) $("custom-area-text").focus();
      await saveCard();
      renderCard(); renderSummary();
    });
    let customTimer = null;
    $("custom-area-text").addEventListener("input", () => {
      clearTimeout(customTimer);
      state.current.customDesc = $("custom-area-text").value;
      renderSummary();
      customTimer = setTimeout(async () => { await saveCard(); renderCard(); }, 400);
    });
    $("no-pois").addEventListener("change", async () => {
      state.current.noPois = $("no-pois").checked;
      await saveCard();
      renderPois(); renderCard();
    });
    $("curator-on").addEventListener("change", async () => {
      const c = state.current;
      c.curatorOn = $("curator-on").checked;
      $("curator-text").hidden = !c.curatorOn;
      if (c.curatorOn) $("curator-text").focus();
      await saveCard();
      renderSummary();
    });
    let curTimer = null;
    $("curator-text").addEventListener("input", () => {
      clearTimeout(curTimer);
      state.current.curatorNote = $("curator-text").value;
      renderSummary();
      curTimer = setTimeout(saveCard, 400);
    });
    const ltChanged = () => {
      const c = state.current;
      c.milesText = $("lt-miles").value;
      c.timeText = $("lt-time").value;
      c.miles = TN.parse.parseMiles(c.milesText);
      c.hours = TN.parse.parseHours(c.timeText);
      showLengthTime(c);
      clearTimeout(ltTimer);
      ltTimer = setTimeout(async () => { await saveCard(); renderCard(); }, 500);
    };
    let ltTimer = null;
    $("lt-miles").addEventListener("input", ltChanged);
    $("lt-time").addEventListener("input", ltChanged);
    $("complete-btn").addEventListener("click", completeTrail);
    $("abandon-btn").addEventListener("click", abandonTrail);
    $("reopen-btn").addEventListener("click", async () => {
      delete state.current.status; delete state.current.abandonReason; delete state.current.outcome;
      await saveCard();
      renderCard();
      toast("Trail reopened", true);
    });
    window.addEventListener("online", () => { renderNet(); renderSync().then(() => state.syncWaiting && runSync(true)); });
    window.addEventListener("offline", () => { renderNet(); renderSync(); });
    // Any button that says "Checking…", "Reading…", "Downloading…" gets the little topo loader in front.
    let tweaking = false;
    const dress = (btn) => {
      const busy = /…$/.test(btn.textContent.trim());
      const has = btn.querySelector(":scope > .spinner");
      if (busy && !has) btn.prepend(loader(true));
      else if (!busy && has) has.remove();
    };
    new MutationObserver((muts) => {
      if (tweaking) return;
      tweaking = true;
      for (const m of muts) {
        const b = (m.target.nodeType === 1 ? m.target : m.target.parentElement);
        const btn = b && b.closest && b.closest("button");
        if (btn) dress(btn);
      }
      tweaking = false;
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
    $("sync-btn").addEventListener("click", () => { if (!drive.linked()) { drive.signIn(true); return; } runSync(false, true); });   // signed out: the button only signs in (always lets you pick the account)
    $("area-vehicle").addEventListener("change", async () => {
      if (!state.area) return;
      state.area.vehicle = $("area-vehicle").value;
      state.vehicleUnlocked = false;
      await saveAreas();
      renderVehicle(state.area);
      for (const c of state.cards.values()) if (c.finishedAt || c.updatedAt) { c.updatedAt = Date.now(); await db.put("areacards", c); }   // so the trails sync again with the new vehicle
      renderSync().catch(() => {});
    });
    $("help-btn").addEventListener("click", () => { setDrawer(false); TN.faq.render($("faq-body")); show("faq"); });
    $("faq-back").addEventListener("click", () => { show("areas"); setDrawer(true); });
    $("report-btn").addEventListener("click", openBugForm);
    $("bug-back").addEventListener("click", () => { show("areas"); setDrawer(true); });
    // Checking for the latest version: the visible "Check for updates" button in the menu, and the invisible tap area over the version number.
    const verNum = (t) => (String(t).match(/(\d+)\.(\d+)\.(\d+)/) || []).slice(1, 4).map(Number);
    const verNewer = (a, b) => { for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); return false; };
    let verBusy = false;
    /** Fetch the new version: refresh the saved copy of the app, then reload. */
    async function fetchNewVersion(target) {
      try {   // the new files can take a few minutes to reach the server: say so instead of waiting for nothing
        const t = await (await fetch(`sw.js?t=${Date.now()}`, { cache: "no-store" })).text();
        if (target && !t.includes(`trail-notes-v${target}"`)) {
          try { localStorage.removeItem("tn-updating"); } catch (e) { /* ignore */ }
          notice("Update isn't ready yet", `Version ${target} is still being published. Wait a few minutes, then tap Update now again.`);
          return;
        }
      } catch (e) { /* carry on */ }
      const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : null;
      let swapped = false;
      if (reg) {
        if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("controllerchange", () => { swapped = true; }, { once: true });
        reg.update().catch(() => {});
        let sent = false;
        for (let i = 0; i < 80 && !swapped; i++) {   // up to 20 seconds for the new version to finish downloading
          if (reg.waiting && !sent) { sent = true; reg.waiting.postMessage({ type: "SKIP_WAITING" }); }   // the new version only takes over now, because you asked
          await new Promise((r) => setTimeout(r, 250));
        }
        if (swapped) return;   // the app reloads on its own right after this
      }
      // Fallback: throw away the saved copy of the app files (never the speech model) and reload from the network.
      try { for (const k of await caches.keys()) if (/^trail-notes-v/.test(k)) await caches.delete(k); } catch (e) { /* ignore */ }
      location.reload();
    }
    async function checkForUpdate() {
      if (verBusy) return;
      verBusy = true;
      try {
        const mine = verNum($("app-version").textContent);
        if (!navigator.onLine) { toast("Can't check for updates without signal."); return; }
        let theirs;
        try {
          const res = await fetch(`version.json?t=${Date.now()}`, { cache: "no-store" });
          if (!res.ok) throw new Error("status " + res.status);
          theirs = verNum((await res.json()).version);
          if (theirs.length !== 3 || theirs.some(Number.isNaN)) throw new Error("bad file");
        } catch (e) { toast("Couldn't check for updates. Try again later."); return; }
        const label = (v) => v.join(".");
        if (verNewer(theirs, mine)) {
          if (rec || !$("sheet-wrap").hidden) { toast(`Version ${label(theirs)} is available. Finish what you're doing, then check again.`); return; }
          toast("Updating…", true);
          try { localStorage.setItem("tn-updating", label(theirs)); } catch (e) { /* ignore */ }
          await fetchNewVersion(label(theirs));
        } else if (verNewer(mine, theirs)) toast(`This copy (${label(mine)}) is newer than the published version (${label(theirs)}).`);
        else toast(`You have the latest version (${label(mine)}).`);
      } finally { verBusy = false; }
    }
    // iPhone pinch zoom on the page itself is off (the maps still pinch with their own touch handling)
    for (const g of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(g, (e) => { if (!e.target.closest || !e.target.closest(".zmap")) e.preventDefault(); });
    document.querySelectorAll(".ver-hit").forEach((b) => b.addEventListener("click", checkForUpdate));
    // A newer version is published: a pop-up asks "Update now?" (Yes updates, No waits until the app is opened again).
    let askedFor = "";
    const askYesNo = (title, text, bw) => new Promise((resolve) => {
      const body = el("div"); body.append(el("p", "confirm-text", text));
      const row = el("div", "confirm-row"), no = el("button", "btn-ghost", "No"), yes = el("button", "btn-primary", "Yes");
      no.type = yes.type = "button";
      let done = false;
      const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
      no.addEventListener("click", () => finish(false)); yes.addEventListener("click", () => finish(true));
      row.append(no, yes); body.append(row); openSheet(title, body, { center: true, noFocus: true, noClose: true }); if (bw) $("sheet-wrap").classList.add("bw");   // Yes / No only, no X
    });
    async function offerUpdate() {
      if (!navigator.onLine || verBusy || rec || !$("sheet-wrap").hidden || (TN.tour && TN.tour.running())) return;
      try {
        const res = await fetch(`version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const theirs = verNum((await res.json()).version), mine = verNum($("app-version").textContent);
        if (theirs.length !== 3 || theirs.some(Number.isNaN) || !verNewer(theirs, mine)) return;
        const label = theirs.join(".");
        if (askedFor === label || !$("sheet-wrap").hidden || rec) return;   // asked once since the app was opened
        askedFor = label;
        if (!(await askYesNo("Update available", `Version ${label} is ready to install. Update now?`, true))) return;
        verBusy = true;
        try {
          toast("Updating…", true);
          try { localStorage.setItem("tn-updating", label); } catch (e) { /* ignore */ }
          await fetchNewVersion(label);
        } finally { verBusy = false; }
      } catch (e) { /* try again next time */ }
    }
    setTimeout(offerUpdate, 2500);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") setTimeout(offerUpdate, 800); });   // coming back to the app also checks
    // Guided tour: runs once on first launch; "Show tutorial" in the menu replays it.
    const tourSteps = () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const goHome = async () => {   // back to Home from wherever the tour is (the trail card or a location)
        setDrawer(false);
        if (state.view === "card") { $("card-back").click(); await pause(250); }
        if (state.view === "area") { $("area-back").click(); await pause(250); }
        if (state.view !== "areas") show("areas");
        await pause(150);
      };
      const menu = async () => { if (state.view !== "areas") await goHome(); setDrawer(true); await pause(350); };
      const home = goHome;
      const firstArea = () => state.areas.find((a) => a.trails && a.trails.length);
      const inArea = async () => {   // the first location with trails
        setDrawer(false);
        if (state.view === "card") { $("card-back").click(); await pause(250); }
        const a = firstArea();
        if (a && !(state.view === "area" && state.area && state.area.id === a.id)) { await openArea(a.id); await pause(250); }
      };
      const inTrail = async () => {   // the first trail of that location
        setDrawer(false);
        if (state.view === "card") return;
        const a = firstArea();
        if (!a) return;
        if (!(state.view === "area" && state.area && state.area.id === a.id)) { await openArea(a.id); await pause(250); }
        await openCard(a.trails[0].number); await pause(300);
      };
      const first = (sel) => () => document.querySelector(sel);
      return [
        { el: () => document.querySelector("#view-areas .menu-btn"), title: "Your menu", text: "Open it to reach Hall of Scouts, Plan a trip, Nearby scouts, Zone control and more.", before: home },
        { el: () => $("hall-open"), title: "Hall of Scouts", text: "See how you rank among other scouts on your team.", before: menu },
        { el: () => $("plan-btn"), title: "Plan a trip", text: "Enter your zip code and available time to work, to be assigned a zone by your manager.", before: menu },
        { el: () => document.querySelector(".drive-card"), title: "Google Drive", text: "Your Google account and a link to your Drive folder.", before: menu },
        { el: () => document.querySelector(".drawer-trail-list"), title: "Your trail list", text: "Paste the link to your trail list here to load them into the app.", before: menu },
        { el: () => $("locations-panel"), title: "Let's start a trail", text: "Tap a location to see its trails and start one.", before: home },
        { el: () => $("card-list"), title: "Your list of trails", text: "Tapping a trail will open it to begin.", before: inArea },
        { el: first("#view-area .area-desc-panel"), title: "Area description", text: "Describe the environment your trails travel through. This will be applied to all of your trails.", before: inArea },
        { el: () => $("vehicle-panel"), title: "Vehicle", text: "Select your mode of transportation. This is used for all of the trails in this location.", before: inArea },
        { el: () => $("add-trails"), title: "Add trails", text: "Use this to add trails you discover in the field.", before: inArea },
        { el: () => $("card-list").firstElementChild, title: "Open a trail", text: "Tap the trail to open it.", before: inArea },
        { el: first(".marker-row"), title: "Begin your trail", text: "Use the marker photo to begin your trail.", before: inTrail },
        { el: () => $("timing-panel"), title: "Or use the timer", text: "Or use the timer to begin your trail.", before: inTrail },
        { el: () => $("mic-btn"), title: "Answer by voice", text: "Use the microphone to answer the criteria. This is required.", before: inTrail },
        { el: () => $("poi-add").closest("section"), title: "POIs", text: "Add your POIs here.", before: inTrail },
        { el: first(".curator-panel"), title: "Note to the data curation team", text: "This note is directed to the data curation team, for special instructions.", before: inTrail },
        { el: () => $("complete-btn"), title: "Completed", text: "Tap Completed when you have finished the trail.", before: inTrail },
        { el: () => $("abandon-btn"), title: "Not completed", text: "Tap Not completed if you could not finish the trail. It is still recorded and synced.", before: inTrail },
        { el: () => document.querySelector(".sync-bar"), also: () => $("sync-btn"), title: "Sync your data", text: "Sync your finished trails frequently, daily or weekly, to your Google Drive when you have a stable connection.", before: home },
      ];
    };
    const tourDone = async () => { try { localStorage.setItem("tn-tour-done", "1"); } catch (e) { /* ignore */ } setDrawer(false); if (state.view === "card") { $("card-back").click(); await new Promise((r) => setTimeout(r, 250)); } if (state.view === "area") $("area-back").click(); };
    const runTour = () => TN.tour.welcome(() => TN.tour.start(tourSteps(), tourDone), tourDone);
    let tourSeen = false; try { tourSeen = localStorage.getItem("tn-tour-done") === "1"; } catch (e) { /* ignore */ }
    document.addEventListener("tn-registered", () => setTimeout(() => { if (state.view === "areas" && $("sheet-wrap").hidden && !TN.tour.running()) runTour(); }, 900));   // new account: the tutorial starts
    if (!tourSeen) setTimeout(() => { if (state.view === "areas" && $("sheet-wrap").hidden && !TN.tour.running()) runTour(); }, 1500);
    $("admin-btn").addEventListener("click", () => {
      setDrawer(false);
      if (prompt("Password") !== "JPS") return;
      const body = el("div", "admin-pick");
      const mk = (label, fn) => { const b = el("button", "drawer-btn center", label); b.type = "button"; b.addEventListener("click", async () => { closeSheet(); await fn(); }); return b; };
      body.append(
        mk("Seed data", async () => { toast(await TN.seed.seed(db, state)); await renderAreas(); }),
        mk("Delete seed data", async () => { if (!confirm("Delete the seed data?")) return; await TN.seed.remove(db, state); await renderAreas(); toast("Seed data deleted."); }),
        mk("Delete this account", async () => {
          if (!(await askYesNo("Delete this account?", "This removes your Trail Notes account, the locations, trails and recordings on this phone, and the Trail Notes copy in your Google Drive, so you start over from nothing.", true))) return;
          const wait = el("div"); wait.append(el("p", "confirm-text", "Deleting your account. This can take a moment."));
          openSheet("Deleting…", wait, { noClose: true, center: true, noFocus: true }); $("sheet-wrap").classList.add("bw");
          try {
            if (drive.tokenValid()) await drive.clearDevices();   // Drive first: while it is still there, the next sign-in would bring everything back
            else throw new Error("Sign in with Google first (Sync card), then try again.");
            await TN.account.removeMine();
          } catch (e) { closeSheet(); notice("Couldn't delete", e.message || "Try again.", undefined, undefined, true); return; }
          await wipeLocal();
          closeSheet();
          // Confirm first, then sign out.
          notice("Account deleted", "Your account and its data are gone. Tap OK to sign out.", undefined, async () => {
            drive.signOut(); TN.board.signOut(); try { localStorage.removeItem("tn-board-name"); localStorage.removeItem("tn-nearby-joined"); localStorage.removeItem("tn-offline"); localStorage.removeItem("tn-owner"); } catch (e) { /* ignore */ }
            await renderSync(); await enforceAccount();   // back to Welcome
          }, true);
        }),
        mk("Restart tutorial", async () => { show("areas"); setTimeout(() => { if (!TN.tour.running()) runTour(); }, 300); })
      );
      openSheet("Admin", body, { center: true });
    });
    $("credits-chip").addEventListener("click", () => { setDrawer(false); openBuy(); });
    document.addEventListener("tn-drawer-open", paintCredits);
    document.addEventListener("tn-drawer-open", () => setTimeout(checkPending, 300));
    window.addEventListener("online", billingSync);
    window.addEventListener("online", () => setTimeout(checkPending, 1500));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) setTimeout(checkPending, 500); });
    let lastPoll = 0;   // a waiting payment: every 5 seconds for the first 2 minutes, then every 30 seconds up to an hour (the week-long catch-up happens when the app or menu opens)
    setInterval(() => {
      const p = readPending(); if (!p) return;
      const age = Date.now() - p.at;
      if (age < PENDING_POLL_MS && Date.now() - lastPoll >= (age < 120000 ? 4500 : 29500)) { lastPoll = Date.now(); checkPending(); }
    }, 5000);
    paintCredits();
    if (/[?&]paid=1\b/.test(location.search)) paymentReturn(); else { setTimeout(billingSync, 2500); setTimeout(checkPending, 4500); }
    TN.account.trackActive(document);
    setTimeout(() => TN.account.trackPresence(document), 5000);   // managers see a green light while the app is open
    const appVer = () => ($("app-version").textContent.match(/\d+\.\d+\.\d+/) || [""])[0];
    setTimeout(() => TN.account.touch(appVer(), true), 4000);
    document.addEventListener("visibilitychange", () => TN.account.touch(appVer()));   // it sends at most once every 5 minutes
    $("plan-btn").addEventListener("click", () => { setDrawer(false); renderPlan(); });
    $("zone-btn").addEventListener("click", () => { setDrawer(false); renderTools(); });
    $("nearby-btn").addEventListener("click", () => { setDrawer(false); renderNearby(); });
    $("nearby-back").addEventListener("click", () => show("areas"));
    $("plan-back").addEventListener("click", () => { show("areas"); setDrawer(true); });
    $("manager-back").addEventListener("click", () => { const to = $("manager-back").dataset.to; if (to === "scout") renderManager(); else if (to === "tools") renderTools(); else { show("areas"); setDrawer(true); } });
    const showZoneBtn = () => { $("zone-btn").hidden = !isManager(); $("nearby-btn").hidden = isManager(); };
    document.addEventListener("tn-drawer-open", showZoneBtn);
    showZoneBtn();
    $("poi-off-btn").addEventListener("click", createOffTrailPoi);
    $("poi-back").addEventListener("click", () => { show("areas"); setDrawer(true); });
    $("hall-open").addEventListener("click", () => { hall.inProfile = false; $("hall-back").querySelector("span").textContent = "Home"; setDrawer(false); applyHallTheme(); show("hall"); renderHall(); });
    $("hall-back").addEventListener("click", () => { if (hall.inProfile) hallBoard(); else show("areas"); });   // from a profile, Back returns to the board
    $("drawer-signout").addEventListener("click", async () => { drive.signOut(); TN.board.signOut(); TN.account.forget(); try { localStorage.removeItem("tn-board-name"); } catch (e) { /* ignore */ } setDrawer(false); await renderSync(); await enforceAccount(); });   // the app account goes too: back to Welcome
    const back = drive.handleReturn();
    if (back === "signed-in") { TN.board.signOut(); try { localStorage.removeItem("tn-board-name"); } catch (e) { /* ignore */ } }
    renderNet();
    renderModelStatus();
    if (stt.checkBundled) stt.checkBundled().then((b) => { if (b) { state.bundled = true; renderModelStatus(); } });

    // Ask the phone to keep our data (installed apps usually get this).
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }

    state.areas = (await db.get("kv", "areas")) || [];
    state.sheetLink = (await db.get("kv", "sheetLink")) || "";
    state.sheetAreas = (await db.get("kv", "sheetAreas")) || [];
    state.sheetCheckedAt = (await db.get("kv", "sheetCheckedAt")) || 0;
    state.sheetCounts = (await db.get("kv", "sheetCounts")) || {};
    state.removedAreas = (await db.get("kv", "removedAreas")) || [];
    state.sheetError = "";
    await migrateOldList();
    await restoreCompleted();
    await renderAreas();
    show("areas");
    enforceAccount();   // no account yet: lock to the sign-up screen (after Home is drawn, so nothing draws over it)
    await recoverRecording();
    await recoverTimer();
    const beat = () => { lastBeat = { wall: Date.now(), mono: performance.now() }; };
    document.addEventListener("visibilitychange", beat);   // coming back from the background is not a clock change
    window.addEventListener("pageshow", beat);
    setInterval(heartbeat, 5000); heartbeat();
    syncReminder();
    roadsBackground();
    refreshSheetAreas();   // check the sheet for areas each time the app opens
    // After you tapped the version to update: say whether it worked.
    let wanted = ""; try { wanted = localStorage.getItem("tn-updating") || ""; localStorage.removeItem("tn-updating"); } catch (e) { /* ignore */ }
    if (wanted) {
      const now = ((String($("app-version").textContent).match(/\d+\.\d+\.\d+/) || [""])[0]);
      if (now === wanted) notice("Update successful", `Version ${now} installed.\nYou are now on the latest version.`, undefined, undefined, true);
      else notice("Update didn't finish", `The update to version ${wanted} didn't finish. You're still on version ${now}. Tap the version number to try again.`, undefined, undefined, true);
    }
    const rv = sessionStorage.getItem("tn-return-view");
    if (rv && back) { sessionStorage.removeItem("tn-return-view"); if (back === "signed-in") sessionStorage.removeItem("tn-quiet"); drive.fetchAccount().then(() => { showZoneBtn(); openView(rv); }); }
    const toHall = sessionStorage.getItem("tn-hall-return") === "1";
    if (toHall && back) { sessionStorage.removeItem("tn-hall-return"); if (back === "signed-in") sessionStorage.removeItem("tn-quiet"); applyHallTheme(); show("hall"); renderHall(); }
    if (back === "signed-in") {
      const renewed = sessionStorage.getItem("tn-quiet-sync") === "1";   // a quiet renewal from Sync: no pop-up
      const auto = sessionStorage.getItem("tn-auto-renew") === "1"; sessionStorage.removeItem("tn-auto-renew");   // renewed by the app itself: stays quiet all the way
      sessionStorage.removeItem("tn-quiet-sync");
      const creating = document.body.classList.contains("gated");   // signing in only to create the account: no pop-up, and no sync (it would ask for POI photos)
      drive.fetchAccount().catch(() => {}).then(() => {
        if (creating) return renderSync().then(() => null);
        if (!toHall && !renewed) { const who = (drive.account() || "").replace(/^./, (c) => c.toUpperCase()); notice("Successfully signed in", who ? `Signed in to Google as ${who}` : "Signed in to Google.", undefined, undefined, true); }
        return renderSync();
      }).then(() => { if (!creating) runSync(auto); });
    }
    else if (back.startsWith("error:") && sessionStorage.getItem("tn-auto-renew")) { sessionStorage.removeItem("tn-auto-renew"); sessionStorage.removeItem("tn-quiet-sync"); }   // the app's own quiet renewal didn't work: say nothing, try again later
    else if (back.startsWith("error:") && sessionStorage.getItem("tn-quiet-sync")) { sessionStorage.removeItem("tn-quiet-sync"); drive.signIn(true); }   // the quiet renewal didn't work: ask properly
    else if (back.startsWith("error:")) {
      // The sign-in didn't work. If that leaves no valid Google sign-in, OK takes them back to the start screen (never into the app looking signed in).
      notice("Couldn't sign in", `Google sign-in didn't work (${back.slice(6)}). Tap OK to try again.`, undefined, async () => {
        if (drive.tokenValid()) return;
        drive.signOut(); TN.board.signOut(); TN.account.forget();
        await renderSync(); await enforceAccount();
      }, true);
    }
    else if (drive.tokenValid() && navigator.onLine) {   // already signed in: send what's waiting
      if (!drive.account()) drive.fetchAccount().then(() => renderSync());
      runSync(true);
    }
    autoRenew();
    window.addEventListener("online", autoRenew);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") autoRenew(); });
    setInterval(autoRenew, 60000);

    if ("serviceWorker" in navigator) {
      // When an update finishes installing, reload once so the new version shows right away.
      const hadOne = !!navigator.serviceWorker.controller;
      let reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadOne || reloaded || rec || !$("sheet-wrap").hidden) return; // never mid-recording or mid-processing
        reloaded = true;
        location.reload();
      });
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  // ---------- launch failure ----------
  const FAILS = "tn-launch-fails";
  const fails = () => Number(localStorage.getItem(FAILS) || 0);
  async function previousVersion() {
    try {
      const num = (k) => (k.match(/v(\d+)\.(\d+)\.(\d+)$/) || []).slice(1).map(Number);
      const cur = num(`v${(String(document.getElementById("app-version") && document.getElementById("app-version").textContent).match(/\d+\.\d+\.\d+/) || ["0.0.0"])[0]}`);
      const older = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
      const keys = (await caches.keys()).filter((k) => /^trail-notes-v\d+\.\d+\.\d+$/.test(k) && older(num(k), cur));
      keys.sort((a, b) => (older(num(a), num(b)) ? -1 : 1));
      return keys.pop() || "";
    } catch (e) { return ""; }
  }
  async function launchFailed(e) {
    try { TN.errlog.add("launch", e); localStorage.setItem(FAILS, String(fails() + 1)); } catch (x) { /* ignore */ }
    const four = fails() >= 4, prev = four ? await previousVersion() : "";
    const box = document.createElement("div");
    box.style.cssText = "padding:32px 24px;text-align:center;font:17px/1.4 -apple-system,system-ui,sans-serif;max-width:420px;margin:12vh auto 0";
    const msg = document.createElement("p");
    msg.textContent = four && prev ? "Trail Notes failed to launch four times. Revert to the previous version?" : "Trail Notes failed to launch";
    const btn = document.createElement("button");
    btn.style.cssText = "font:inherit;padding:12px 22px;border-radius:12px;border:0;background:#2f6b3a;color:#fff";
    if (four && prev) {
      btn.textContent = `Revert to version ${prev.replace("trail-notes-v", "")}`;
      btn.addEventListener("click", async () => {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          const sw = reg && (reg.active || reg.waiting);
          if (sw) sw.postMessage({ type: "REVERT", to: prev });
          localStorage.setItem(FAILS, "0");
          setTimeout(() => location.reload(), 600);
        } catch (x) { location.reload(); }
      });
    } else {
      btn.textContent = "Relaunch";
      btn.addEventListener("click", () => location.reload());
    }
    box.append(msg, btn);
    document.body.replaceChildren(box);
  }

  start().then(() => { document.documentElement.classList.add("ready"); try { localStorage.setItem(FAILS, "0"); } catch (e) { /* ignore */ } }).catch((e) => { document.documentElement.classList.add("ready"); launchFailed(e); });
})();
