"use strict";
// Using Trail Notes on more than one device: the devices' copies of a trail are combined, never overwritten.
// Rule: anything only one device has is kept. If both devices have the same piece, the most recently
// captured one wins. A finished trail beats one still in progress.
(function (root) {
  const rank = (s) => (s === "done" || s === "abandoned" ? 2 : s === "in-progress" ? 1 : 0);
  const empty = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length) || (v && typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const union = (a, b) => { const seen = new Set(), out = []; for (const x of [...(a || []), ...(b || [])]) { const k = JSON.stringify(x); if (!seen.has(k)) { seen.add(k); out.push(x); } } return out; };
  const LOCAL_ONLY = ["syncedAt"];

  /** Time segments: one per start time; if both devices know the same segment, the one that has an end wins. */
  function mergeSegments(a, b) {
    const by = new Map();
    for (const s of [...(a || []), ...(b || [])]) { const have = by.get(s.start); if (!have || (have.end == null && s.end != null)) by.set(s.start, s); }
    return [...by.values()].sort((x, y) => x.start - y.start);
  }

  /** Answers: per question, the one captured last wins. */
  function mergeAnswers(a, b) {
    const out = { ...(a || {}) };
    for (const [k, v] of Object.entries(b || {})) { if (!out[k] || (v.at || 0) > (out[k].at || 0)) out[k] = v; }
    return out;
  }

  /** Two copies of one trail -> the combined one. `remote` and `local` are full cards. */
  function mergeCard(local, remote) {
    if (!remote) return local;
    if (!local) return { ...remote };
    const newer = (remote.updatedAt || 0) > (local.updatedAt || 0) ? remote : local;
    const older = newer === remote ? local : remote;
    const out = {};
    for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      if (LOCAL_ONLY.includes(k)) { out[k] = local[k]; continue; }
      const l = local[k], r = remote[k];
      if (k === "answers") out[k] = mergeAnswers(l, r);
      else if (k === "said" || k === "pois") out[k] = union(l, r);
      else if (k === "segments") out[k] = mergeSegments(l, r);
      else if (k === "status") out[k] = rank(l) >= rank(r) ? (l ?? r) : r;
      else if (k === "updatedAt") out[k] = Math.max(l || 0, r || 0);
      else if (empty(newer[k])) out[k] = empty(older[k]) ? newer[k] : older[k];   // only one device has it: keep it
      else out[k] = newer[k];                                                      // both do: the most recent copy
    }
    // Finishing details belong with the status that won.
    if (out.status !== (newer.status)) for (const k of ["outcome", "abandonReason", "finishedAt", "savedForLater"]) if (k in (rank(local.status) >= rank(remote.status) ? local : remote)) out[k] = (rank(local.status) >= rank(remote.status) ? local : remote)[k];
    return out;
  }

  /** Locations: all of them from both devices; for the same one, anything only one device has is kept and trails are combined. */
  function mergeAreas(local, remote) {
    const by = new Map((local || []).map((a) => [a.id, a]));
    for (const r of remote || []) {
      const l = by.get(r.id);
      if (!l) { by.set(r.id, r); continue; }
      const newer = (r.worked || r.at || 0) > (l.worked || l.at || 0) ? r : l, older = newer === r ? l : r;
      const out = { ...older, ...newer };
      for (const k of Object.keys(out)) if (empty(newer[k]) && !empty(older[k])) out[k] = older[k];
      const tr = new Map();
      for (const t of [...(older.trails || []), ...(newer.trails || [])]) tr.set(t.number, { ...(tr.get(t.number) || {}), ...t });
      out.trails = [...tr.values()].sort((x, y) => x.number - y.number);
      out.worked = Math.max(l.worked || 0, r.worked || 0) || undefined;
      by.set(r.id, out);
    }
    return [...by.values()];
  }

  /** What goes to Drive for a card: the whole card, minus what only this device keeps. */
  const forDrive = (card) => { const c = { ...card }; for (const k of LOCAL_ONLY) delete c[k]; return c; };
  /** For telling whether two copies hold the same information (the last-changed time doesn't count). */
  const content = (card) => { const c = forDrive(card || {}); delete c.updatedAt; return c; };

  /** The sheet's word for a reviewed trail: "Accepted", or "Rejected" / "Rejected by Onyx" (any ending). Anything else (Tracked, blank...) is not decided yet. */
  const statusResult = (v) => { const t = String(v || "").trim(); return /^accepted/i.test(t) ? "accepted" : /^rejected/i.test(t) ? "rejected" : ""; };
  /** A trail tab's rows (header first; column A is the number, column D the status) -> Map of trail number -> "accepted" | "rejected". */
  function reviewResults(rows) {
    const out = new Map();
    for (const r of (rows || []).slice(1)) {
      const n = parseInt(String(r[0] || "").replace("#", ""), 10), res = statusResult(r[3]);
      if (n > 0 && res) out.set(n, res);
    }
    return out;
  }
  /** What stays on the phone once a trail is reviewed: just enough for trail credits, the Hall totals and the done counts. Answers, recordings, notes and photos go. */
  const toStub = (c, result) => ({ key: c.key, area: c.area, number: c.number, name: c.name, status: c.status, outcome: c.outcome, finishedAt: c.finishedAt, updatedAt: c.updatedAt, syncedAt: c.syncedAt, miles: c.miles, poiCount: (c.pois || []).length, answers: c.answers && c.answers.level ? { level: c.answers.level } : {}, stub: true, result });

  (root.TN = root.TN || {}).devsync = { statusResult, reviewResults, toStub, mergeCard, mergeAreas, mergeAnswers, mergeSegments, forDrive, content, same };
})(typeof self !== "undefined" ? self : globalThis);
