import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALL_LABEL_CATEGORIES,
  DEFAULT_LABEL_VISIBILITY,
  LABEL_GROUPS,
  LABEL_PRESETS,
  allLabelVisibility,
  countEnabledLabels,
  describeLabelVisibility,
  groupCheckState,
  isDefaultLabelVisibility,
  normaliseLabelVisibility,
  presetOfLabelVisibility,
  setGroupVisibility,
  visibilityForPreset
} from "../../src/core/style/labelVisibility.ts";
import { applyLookDetails, DEFAULT_DETAILS, describeDetails, normaliseDetails, plainDetails, resolvedLabelVisibility } from "../../src/core/style/lookDetails.ts";
import { frameKey } from "../../src/core/render/plan.ts";
import { keyOf } from "../../src/core/render/frameKey.ts";
import { naturalEarthStyle } from "../../src/panel/basemap/naturalEarthStyle.ts";
import { protomapsStyle } from "../../src/panel/basemap/protomapsStyle.ts";

test("normaliseLabelVisibility preserves backward compatibility and repairs bad values", () => {
  assert.deepEqual(normaliseLabelVisibility(null), DEFAULT_LABEL_VISIBILITY);
  assert.deepEqual(normaliseLabelVisibility(undefined), DEFAULT_LABEL_VISIBILITY);
  assert.deepEqual(normaliseLabelVisibility({ countries: false, cities: "nope" }), {
    ...DEFAULT_LABEL_VISIBILITY,
    countries: false
  });
  assert.ok(isDefaultLabelVisibility(undefined));
  assert.ok(isDefaultLabelVisibility(DEFAULT_LABEL_VISIBILITY));
  assert.ok(!isDefaultLabelVisibility({ ...DEFAULT_LABEL_VISIBILITY, cities: false }));
});

test("presets, master actions, and custom detection behave accurately", () => {
  for (const preset of LABEL_PRESETS) {
    assert.equal(presetOfLabelVisibility(preset.visibility), preset.id);
    assert.deepEqual(visibilityForPreset(preset.id), preset.visibility);
  }

  const allOn = allLabelVisibility(true);
  assert.equal(countEnabledLabels(allOn).enabled, ALL_LABEL_CATEGORIES.length);
  assert.equal(presetOfLabelVisibility(allOn), "custom");
  assert.equal(describeLabelVisibility(allOn), `Custom (${ALL_LABEL_CATEGORIES.length}/${ALL_LABEL_CATEGORIES.length})`);

  const allOff = allLabelVisibility(false);
  assert.equal(countEnabledLabels(allOff).enabled, 0);
  assert.equal(presetOfLabelVisibility(allOff), "clean");
  assert.equal(describeLabelVisibility(allOff), "Clean Map");

  const custom = { ...DEFAULT_LABEL_VISIBILITY, airports: true };
  assert.equal(presetOfLabelVisibility(custom), "custom");
});

test("group master checkbox states support all, none, and indeterminate (some)", () => {
  const clean = allLabelVisibility(false);
  for (const group of LABEL_GROUPS) {
    assert.equal(groupCheckState(clean, group.id), "none");
  }

  const full = allLabelVisibility(true);
  for (const group of LABEL_GROUPS) {
    assert.equal(groupCheckState(full, group.id), "all");
  }

  const partial = setGroupVisibility(clean, "settlements", true);
  assert.equal(groupCheckState(partial, "settlements"), "all");
  const oneOff = { ...partial, cities: false };
  assert.equal(groupCheckState(oneOff, "settlements"), "some");

  const cleared = setGroupVisibility(oneOff, "settlements", false);
  assert.equal(groupCheckState(cleared, "settlements"), "none");
});

test("LookDetails omits default labelVisibility and preserves non-default visibility", () => {
  assert.deepEqual(normaliseDetails({ lines: 1, roads: 1, labels: "normal", labelVisibility: DEFAULT_LABEL_VISIBILITY }), DEFAULT_DETAILS);
  assert.ok(plainDetails(DEFAULT_DETAILS));

  const clean = visibilityForPreset("clean");
  const details = normaliseDetails({ lines: 1, roads: 1, labels: "fewer", labelVisibility: clean });
  assert.deepEqual(details.labelVisibility, clean);
  assert.ok(!plainDetails(details));
  assert.deepEqual(resolvedLabelVisibility(details), clean);
  assert.equal(describeDetails(details), "fewer names, Clean Map");
});

test("naturalEarthStyle & protomapsStyle omit hidden layers and separate capitals from cities", () => {
  // Default preserves existing country-labels + place-labels only
  const neDefault = naturalEarthStyle("pmtiles://ne", { labels: true });
  assert.deepEqual(
    neDefault.layers.filter((l) => (l.metadata as Record<string, unknown> | undefined)?.["lml:group"] === "labels").map((l) => l.id),
    ["country-labels", "place-labels"]
  );

  // Clean Map removes all basemap labels & dots while preserving geometry layers
  const clean = visibilityForPreset("clean");
  const neClean = naturalEarthStyle("pmtiles://ne", { labels: true, labelVisibility: clean });
  assert.equal(neClean.layers.filter((l) => (l.metadata as Record<string, unknown> | undefined)?.["lml:group"] === "labels").length, 0);
  assert.ok(neClean.layers.some((l) => l.id === "boundaries"));
  assert.ok(neClean.layers.some((l) => l.id === "rivers"));

  const pmClean = protomapsStyle("pmtiles://osm", { labels: true, labelVisibility: clean });
  assert.equal(pmClean.layers.filter((l) => (l.metadata as Record<string, unknown> | undefined)?.["lml:group"] === "labels").length, 0);
  assert.ok(pmClean.layers.some((l) => l.id === "roads-highway"));
  assert.ok(pmClean.layers.some((l) => l.id === "water"));

  // Instruction 10: Hiding cities keeps capitals visible in both Natural Earth and Protomaps
  const capitalsOnly = visibilityForPreset("countriesCapitals");
  const neCap = naturalEarthStyle("pmtiles://ne", { labels: true, labelVisibility: capitalsOnly });
  const nePlace = neCap.layers.find((l) => l.id === "place-labels") as { filter?: unknown };
  assert.ok(neCap.layers.some((l) => l.id === "country-labels"));
  assert.ok(nePlace);
  assert.ok(JSON.stringify(nePlace.filter).includes(`["==",["get","adm0cap"],1]`));

  const pmCap = protomapsStyle("pmtiles://osm", { labels: true, labelVisibility: capitalsOnly });
  const pmPlace = pmCap.layers.find((l) => l.id === "place-labels") as { filter?: unknown };
  assert.ok(pmCap.layers.some((l) => l.id === "country-labels"));
  assert.ok(pmPlace);
  assert.deepEqual(pmPlace.filter, ["all", ["==", ["get", "kind"], "locality"], ["==", ["get", "capital"], "yes"]]);

  // Every enabled category produces a distinct label/dot layer
  const allOn = allLabelVisibility(true);
  const pmAll = protomapsStyle("pmtiles://osm", { labels: true, labelVisibility: allOn });
  const pmIds = new Set(pmAll.layers.map((l) => l.id));
  for (const expectedId of [
    "poi-labels",
    "landmark-labels",
    "park-labels",
    "peak-labels",
    "station-labels",
    "airport-labels",
    "road-labels",
    "road-shields",
    "river-labels",
    "lake-labels",
    "sea-labels",
    "island-labels",
    "state-labels",
    "place-dots",
    "place-labels",
    "country-labels"
  ]) {
    assert.ok(pmIds.has(expectedId), `expected Protomaps layer ${expectedId}`);
  }

  // Density options do not bring back omitted layers
  const afterMore = applyLookDetails(pmCap, { lines: 1, roads: 1, labels: "more", labelVisibility: capitalsOnly });
  assert.ok(!afterMore.layers.some((l) => (l as { id: string }).id === "road-labels"));
  assert.ok(!afterMore.layers.some((l) => (l as { id: string }).id === "poi-labels"));
});

test("render cache keys change when label visibility changes with labels enabled", () => {
  const view = [{ center: { lat: 28.6, lng: 77.2 }, zoom: 5, bearing: 0, pitch: 0 }];
  const styleA = protomapsStyle("pmtiles://osm", { labels: true, labelVisibility: DEFAULT_LABEL_VISIBILITY });
  const styleB = protomapsStyle("pmtiles://osm", { labels: true, labelVisibility: visibilityForPreset("countriesCapitals") });
  const keyA = frameKey({ style: keyOf(styleA), data: "d", width: 1920, height: 1080, supersample: 1, labels: true }, "base", view, 0);
  const keyB = frameKey({ style: keyOf(styleB), data: "d", width: 1920, height: 1080, supersample: 1, labels: true }, "base", view, 0);
  assert.notEqual(keyA, keyB);
});
