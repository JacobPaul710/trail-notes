"use strict";
const test = require("node:test");
const assert = require("node:assert");
const parse = require("../js/parse.js");
const link = (id) => `https://docs.google.com/spreadsheets/d/${id.padEnd(30, "x")}/edit`;
const A = (id, name, sheet) => ({ id, name, sheetTab: name, sheetLink: link(sheet), trails: [] });

test("prune: locations from a different sheet go, same-sheet ones on the list stay", () => {
  const areas = [A("1", "Mount Hood", "OLD"), A("2", "Tillamook", "NEW"), A("3", "Klamath", "NEW")];
  const gone = parse.staleAreas(areas, link("NEW"), ["Tillamook", "Klamath"]).map((a) => a.id);
  assert.deepEqual(gone, ["1"]);
});
test("prune: a location no longer on the linked sheet's list goes", () => {
  const areas = [A("1", "Mount Hood", "NEW"), A("2", "Tillamook", "NEW")];
  assert.deepEqual(parse.staleAreas(areas, link("NEW"), ["tillamook"]).map((a) => a.id), ["1"]);
});
test("prune: an empty list or unreadable link removes nothing", () => {
  const areas = [A("1", "Mount Hood", "OLD")];
  assert.deepEqual(parse.staleAreas(areas, link("NEW"), []), []);
  assert.deepEqual(parse.staleAreas(areas, "not a link", ["x"]), []);
  assert.deepEqual(parse.staleAreas(areas, link("NEW"), null), []);
});
test("prune: a location with unsubmitted finished trails stays", () => {
  const areas = [A("1", "Mount Hood", "OLD"), A("2", "Gifford", "OLD")];
  const gone = parse.staleAreas(areas, link("NEW"), ["Tillamook"], (a) => a.id === "1").map((a) => a.id);
  assert.deepEqual(gone, ["2"]);
});
test("prune: a location with no sheet link is judged by its name", () => {
  const areas = [{ id: "1", name: "Tillamook", trails: [] }, { id: "2", name: "Old place", trails: [] }];
  assert.deepEqual(parse.staleAreas(areas, link("NEW"), ["Tillamook"]).map((a) => a.id), ["2"]);
});
