// Demo data (temporary): fills Trail Notes with 6 finished Tahoe trails over two days, ready to sync.
// Remove this file, its button and its script tag before the scouts get the app.
(function (root) {
  "use strict";
  const AREA_ID = "demoTahoe";
  const NAMES = ["Eagle Rock Loop", "Miller Creek Spur", "Ward Canyon Road", "Blackwood Ridge", "Barker Pass Cutoff", "Hell Hole Track", "Rubicon Lookout", "Meeks Bay Spur", "Echo Summit Fork", "Loon Lake Access", "Wentworth Springs", "Rock Creek Road", "Pyramid Peak Spur", "Tahoe Rim Link", "Mosquito Ridge", "Fordyce Junction", "Bald Mountain Track", "Stampede Shore", "Hobart Mills Road", "Sagehen Summit", "Kyburz Flat", "Caples Lake Loop", "Carson Pass Spur", "Grouse Ridge", "Yuba Gap Road", "Donner Lake Rim", "Martis Peak Track", "Brockway Spur", "Dyer Creek Road", "Peavine Loop", "Mount Rose Cutoff", "Genoa Peak Road", "Spooner Backcountry", "Marlette Flume", "Hope Valley Fork", "Luther Pass Spur", "Tallac Creek Road", "Fallen Leaf Track", "Cascade Lake Access", "Emerald Bay Rim", "Ice House Road", "Robbs Peak Spur", "Wrights Lake Loop", "Crystal Basin Fork", "Loon Rim Track", "Bear Valley Road", "Alpine Meadows Spur", "Squaw Valley Cutoff", "Ralston Ridge", "Foresthill Divide"];
  const POIS = ["Creek crossing", "Viewpoint", "Campsite", "Lake or river", "Waterfall", "Parking/staging area", "Water source", "Lookout tower"];
  const ROADS = ["Forest Road 12", "Highway 89", "Barker Pass Road", "Rubicon Road", "Mosquito Ridge Road", "Hobart Mills Road"];
  const DESC = "Tahoe National Forest, mixed pine and fir above the lake, with granite outcrops and seasonal creeks.";
  // [name, trails, season, longest mi, best day, best week, best month, streak, POIs, average level]
  const FAKE_SCOUTS = [
    ["TahoeTess", 214, 61, 6.4, 17, 52, 38, 12, 388, 6.2], ["RidgeRunner", 188, 74, 5.9, 19, 47, 41, 11, 301, 7.4], ["DustDevil", 163, 52, 8.1, 14, 40, 30, 9, 254, 8.3],
    ["PineMarten", 141, 47, 4.2, 12, 33, 27, 8, 412, 4.9], ["GulchGuru", 120, 39, 7.5, 11, 29, 24, 7, 187, 8.9], ["SierraSam", 97, 33, 3.8, 9, 24, 21, 6, 150, 5.6],
    ["MudMaven", 72, 25, 5.1, 8, 20, 16, 5, 133, 7.8], ["CedarCreek", 64, 22, 4.4, 7, 18, 15, 5, 96, 5.1], ["BoulderBen", 51, 19, 6.9, 6, 15, 12, 4, 71, 8.1],
    ["SnowlineSue", 43, 16, 3.3, 6, 13, 11, 4, 88, 4.4], ["TrailTroll", 31, 12, 5.6, 5, 11, 9, 3, 40, 6.7], ["Granite", 22, 9, 4.0, 4, 8, 7, 3, 29, 9.2],
  ];
  const COUNT = 6;   // finished trails per seed: enough for a demo, quick to sync
  const pick = (arr, i) => arr[i % arr.length];

  // How many trails on each day: two days, split evenly.
  function batches() { return [Math.ceil(COUNT / 2), Math.floor(COUNT / 2)]; }
  function workdaysBack(count) {   // most recent working days, oldest first
    const days = []; const d = new Date(); d.setHours(0, 0, 0, 0);
    while (days.length < count) { d.setDate(d.getDate() - 1); if (d.getDay() % 6) days.unshift(new Date(d)); }
    return days;
  }
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  function answersFor(CRITERIA, i) {
    const a = {};
    for (const c of CRITERIA) {
      if (c.slider) { const n = 6 + ((i * 7) % 28); a[c.id] = { status: "answered", value: `${n}${c.slider.unit}`, number: n }; continue; }
      const opts = c.options.map((o) => o.value);
      if (c.id === "level") { const v = pick(opts, 1 + ((i * 3) % 9)); a[c.id] = { status: "answered", value: v }; continue; }
      if (c.multi) {
        let vals = c.id === "obstacles" ? [pick(opts.slice(1), i), pick(opts.slice(1), i + 5)] : c.id === "ends" ? [pick(opts.slice(1, 4), i)] : [pick(opts, i), pick(opts, i + 3)];
        vals = [...new Set(vals)];
        a[c.id] = { status: "answered", value: vals.join(", "), values: vals }; continue;
      }
      a[c.id] = { status: "answered", value: pick(opts, i * 2 + 1) };
    }
    return a;
  }

  async function seed(db, state) {
    const CRITERIA = root.TN.criteria.CRITERIA;
    await remove(db, state);   // start clean: nothing from an earlier seed stays in the list
    // Demo only: any other location with the same name (a real "CA - Tahoe", say) goes too, trails and all, so there is just one.
    for (const a of state.areas.filter((x) => x.name === "CA - Tahoe")) for (const c of await db.cardsIn(a.id)) await db.del("areacards", c.key);
    state.areas = state.areas.filter((x) => x.name !== "CA - Tahoe");
    const sizes = batches(), days = workdaysBack(sizes.length);
    const trails = NAMES.slice(0, COUNT).map((name, i) => ({ number: i + 1, name, date: "" }));
    let n = 0; const now = Date.now();
    for (let b = 0; b < sizes.length; b++) {
      let clock = new Date(days[b]).setHours(8, 15 + Math.floor(Math.random() * 30), 0, 0);
      for (let k = 0; k < sizes[b]; k++, n++) {
        const t = trails[n], date = iso(days[b]);
        t.date = date;
        const miles = +(1.2 + ((n * 37) % 85) / 10).toFixed(1);
        const ms = Math.round((miles / 9 + 0.12) * 3600e3);
        const start = clock, end = start + ms; clock = end + (8 + (n % 6)) * 60e3;
        const poiCount = n % 4 === 0 ? 0 : 1 + (n % 3);
        const card = {
          key: `${AREA_ID}:${t.number}`, area: AREA_ID, number: t.number, name: t.name, date,
          answers: answersFor(CRITERIA, n), said: [], pois: [], areaDesc: "",
          startFrom: pick(ROADS, n), startPaved: n % 3 ? "Unpaved" : "Paved", endsAt: "", endsPaved: "Unpaved",
          miles, hours: +(ms / 3600e3).toFixed(2), restrictions: [n % 7 === 0 ? "Seasonal Restrictions" : "No Restrictions Found"],
          noPois: poiCount === 0, status: "done", outcome: "drivable",
          segments: [{ start, end }], timingStoppedAt: end, finishedAt: end, updatedAt: now,
        };
        for (let p = 0; p < poiCount; p++) card.pois.push({ type: pick(POIS, n + p * 3), note: "", at: start + (p + 1) * 5 * 60e3 });
        await db.put("areacards", card);
      }
    }
    const area = { id: AREA_ID, name: "CA - Tahoe", desc: DESC, trails, sheetLink: "", sheetTab: "", at: now, demo: true };
    state.areas.push(area);
    await db.put("kv", state.areas, "areas");
    localStorage.setItem("tn-demo", "1");
    return `Added ${COUNT} finished trails over ${sizes.length} days (${sizes.join(", ")}). Ready to sync.`;
  }

  async function remove(db, state) {
    for (const c of await db.cardsIn(AREA_ID)) await db.del("areacards", c.key);
    state.areas = state.areas.filter((a) => a.id !== AREA_ID);
    await db.put("kv", state.areas, "areas");
    localStorage.removeItem("tn-demo");
  }

  // Pretend scouts for the Hall of Scouts: always shown for now (temporary, remove before the scouts get the app).
  function fakeScouts() {
    const fix = (x) => (root.TN && root.TN.board && root.TN.board.sane ? root.TN.board.sane(x) : x);
    return FAKE_SCOUTS.map(([username, trails, season, longest, bestDay, bestWeek, bestMonth, streak, pois, avgLevel], i) => fix({
      id: `demo${i}`, username, trails, season, miles: Math.round(trails * 3.7), longest, bestDay, bestWeek, bestMonth, streak, pois, avgLevel,
    }));
  }

  (root.TN = root.TN || {}).seed = { seed, remove, fakeScouts, AREA_ID };
})(typeof self !== "undefined" ? self : globalThis);
