const test = require("node:test");
const assert = require("node:assert/strict");
globalThis.TN = { config: { MANAGERS: ["Admin@x.com"] } };
const Z = require("../js/zones.js");
const Zn = globalThis.TN.zones;

test("manager accounts: case does not matter, others are not managers", () => {
  assert.equal(Zn.isManagerEmail("admin@x.com"), true);
  assert.equal(Zn.isManagerEmail("scout@x.com"), false);
  assert.equal(Zn.isManagerEmail(""), false);
});
test("miles: Portland to Seattle is about 145 straight", () => {
  const m = Zn.miles({ lat: 45.52, lon: -122.68 }, { lat: 47.61, lon: -122.33 });
  assert.ok(m > 140 && m < 150, String(m));
});
test("match: respects distance, drive time and days, nearest first", () => {
  const home = { lat: 45.52, lon: -122.68 };
  const zones = [
    { name: "Near", days: 2, pt: { lat: 45.7, lon: -122.6 } },
    { name: "Far", days: 2, pt: { lat: 47.61, lon: -122.33 } },
    { name: "Long job", days: 9, pt: { lat: 45.6, lon: -122.5 } },
  ];
  const r = Zn.match({ pt: home, maxMiles: 100, maxHours: 3, days: 5 }, zones);
  assert.deepEqual(r.map((x) => x.name), ["Near"]);
  const r2 = Zn.match({ pt: home, maxMiles: 0, maxHours: 0, days: 5 }, zones);
  assert.deepEqual(r2.map((x) => x.name), ["Near", "Far"]);
});

test("match uses real road times when given", () => {
  const home = { lat: 45.4, lon: -122.5 };
  const zones = [{ name: "Near", days: 1, pt: { lat: 45.5, lon: -122.5 } }, { name: "Far", days: 1, pt: { lat: 45.6, lon: -122.5 } }];
  const r = Zn.match({ pt: home, maxHours: 2, days: 3 }, zones, [{ miles: 20, hours: 0.5 }, { miles: 150, hours: 3.5 }]);
  assert.deepEqual(r.map((x) => x.name), ["Near"]);
});

test("POI photos: reads the day a JPEG was taken", () => {
  require("../js/poiphotos.js");
  const P = globalThis.TN.poiPhotos;
  const date = "2026:06:21 10:15:00\0";
  // tiny JPEG: SOI, APP1(Exif, little-endian TIFF, IFD0 -> Exif IFD -> DateTimeOriginal)
  const tiff = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 12 + 4 + date.length);
  tiff.write("II", 0); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x8769, 10); tiff.writeUInt16LE(4, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18); tiff.writeUInt32LE(0, 22);
  tiff.writeUInt16LE(1, 26); tiff.writeUInt16LE(0x9003, 28); tiff.writeUInt16LE(2, 30); tiff.writeUInt32LE(date.length, 32); tiff.writeUInt32LE(44, 36); tiff.writeUInt32LE(0, 40);
  tiff.write(date, 44, "latin1");
  const app1 = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  const head = Buffer.alloc(6); head.writeUInt16BE(0xffd8, 0); head.writeUInt16BE(0xffe1, 2); head.writeUInt16BE(app1.length + 2, 4);
  const jpg = Buffer.concat([head, app1]);
  const ab = jpg.buffer.slice(jpg.byteOffset, jpg.byteOffset + jpg.length);
  assert.deepEqual(P.exifDate(ab), { y: 2026, m: 6, d: 21 });
  assert.equal(P.dayKey({ y: 2026, m: 6, d: 1 }), "2026-06-01");
  assert.equal(P.exifDate(new ArrayBuffer(10)), null);
});

test("nearby scouts: public is exact, private is a grid about 20 miles wide", () => {
  require("../js/nearby.js");
  const N = globalThis.TN.nearby;
  assert.deepEqual(N.spot({ latitude: 45.52345, longitude: -122.67891 }, "public"), { lat: 45.52345, lon: -122.67891 });
  const mid = N.spot({ latitude: 45.5234, longitude: -122.6789 }, "private");   // the dot for this grid cell
  const a = N.spot({ latitude: mid.lat + 0.01, longitude: mid.lon + 0.01 }, "private"), b = N.spot({ latitude: mid.lat - 0.01, longitude: mid.lon - 0.01 }, "private");
  assert.deepEqual(a, b);   // two spots a mile or so apart in the same cell land on the same dot
  const far = N.spot({ latitude: mid.lat + 0.5, longitude: mid.lon }, "private");
  assert.notEqual(far.lat, a.lat);   // 35 miles away is a different dot
});

test("difficulty levels: 4 and up need requirements, 1 to 3 don't", () => {
  require("../js/levels.js");
  const V = globalThis.TN.levels;
  assert.equal(V.done({}, "Level 2"), true);
  assert.equal(V.done({}, "Level 5"), false);
  assert.equal(V.done({ levelFor: "Level 5", levelReqs: ["x"] }, "Level 5"), true);
  assert.equal(V.done({ levelFor: "Level 4", levelReqs: ["x"] }, "Level 5"), false);
});

test("forest roads: labels and refresh timing", () => {
  require("../js/roads.js");
  const R = globalThis.TN.roads;
  assert.equal(R.routeNumber("09N14"), "FS 9N14");
  assert.equal(R.label({ id: "09N14", name: "Barker Pass" }), "Barker Pass (FS 9N14)");
  assert.equal(R.label({ id: "09N14", name: "" }), "FS 9N14");
  assert.equal(R.stale(null, 1), true);
  assert.equal(R.stale({ at: 1000 }, 1000 + 86400000), false);
  assert.equal(R.stale({ at: 0 }, R.REFRESH_MS + 1), true);
});

test("two devices: combine, never overwrite; latest capture wins", () => {
  require("../js/devsync.js");
  const D = globalThis.TN.devsync;
  const phone = { key: "a:1", number: 1, status: "in-progress", updatedAt: 100, startFrom: "FS 9N14", answers: { surface: { value: "Gravel", at: 50 }, width: { value: "Single", at: 90 } }, pois: [{ id: "p1" }], segments: [{ start: 1, end: null }] };
  const tablet = { key: "a:1", number: 1, status: "in-progress", updatedAt: 200, startFrom: "", answers: { surface: { value: "Dirt", at: 150 }, grade: { value: "6", at: 160 } }, pois: [{ id: "p2" }], segments: [{ start: 1, end: 9 }] };
  const m = D.mergeCard(phone, tablet);
  assert.equal(m.startFrom, "FS 9N14");                       // only the phone had it
  assert.equal(m.answers.surface.value, "Dirt");              // captured later on the tablet
  assert.equal(m.answers.width.value, "Single");              // only the phone had it
  assert.equal(m.answers.grade.value, "6");                   // only the tablet had it
  assert.equal(m.pois.length, 2);
  assert.deepEqual(m.segments, [{ start: 1, end: 9 }]);
  assert.equal(m.updatedAt, 200);
  assert.equal(D.mergeCard({ ...phone, status: "done" }, tablet).status, "done");   // finished beats in progress
  const a = D.mergeAreas([{ id: "a1", name: "Tahoe", trails: [{ number: 1, name: "X" }], at: 1 }], [{ id: "a1", name: "Tahoe", trails: [{ number: 2, name: "Y" }], at: 1 }, { id: "a2", name: "Hood", trails: [], at: 2 }]);
  assert.equal(a.length, 2);
  assert.equal(a.find((x) => x.id === "a1").trails.length, 2);
});

test("phone numbers get dashes; emails are left alone", () => {
  require("../js/nearby.js");
  const f = globalThis.TN.nearby.fmtPhone;
  assert.equal(f("5551234567"), "555-123-4567");
  assert.equal(f("(555) 123-4567"), "555-123-4567");
  assert.equal(f("555123"), "555-123");
  assert.equal(f("15551234567"), "1-555-123-4567");
  assert.equal(f("Jacob@mail.com"), "Jacob@mail.com");
});
