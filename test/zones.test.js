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
