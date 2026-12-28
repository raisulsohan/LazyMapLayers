// Granular basemap label visibility: categories, presets, group state, and normalisation.
// Pure TypeScript so core tests, the preview and the renderer share one source of truth.

export type LabelCategory =
  | "countries"
  | "states"
  | "capitals"
  | "cities"
  | "towns"
  | "villages"
  | "neighbourhoods"
  | "roads"
  | "shields"
  | "stations"
  | "airports"
  | "seas"
  | "lakes"
  | "rivers"
  | "peaks"
  | "islands"
  | "parks"
  | "landmarks"
  | "pois"
  | "dots";

export type LabelVisibility = Record<LabelCategory, boolean>;

export type LabelGroupId = "political" | "settlements" | "transportation" | "water" | "natural" | "other";

export type LabelCategoryInfo = {
  id: LabelCategory;
  label: string;
  tooltip: string;
};

export type LabelGroupInfo = {
  id: LabelGroupId;
  label: string;
  tooltip: string;
  categories: readonly LabelCategoryInfo[];
};

export const LABEL_GROUPS: readonly LabelGroupInfo[] = [
  {
    id: "political",
    label: "Political & administrative",
    tooltip: "Country, state, province and regional names (continent names live only in Auto labels)",
    categories: [
      { id: "countries", label: "Country names", tooltip: "Country names (and historical empire/state names when Historical borders is on)" },
      { id: "states", label: "State & regional names", tooltip: "State, province and regional names (OpenStreetMap places.kind = region; admin-2 districts are not separate in basemap tiles)" }
    ]
  },
  {
    id: "settlements",
    label: "Settlements",
    tooltip: "Populated places from capitals down to neighbourhoods",
    categories: [
      { id: "capitals", label: "Capital city names", tooltip: "National capital cities (independent of regular city names)" },
      { id: "cities", label: "City names", tooltip: "Major cities (excluding national capitals)" },
      { id: "towns", label: "Town names", tooltip: "Towns (OpenStreetMap zoom 6+; grouped with Cities on low-zoom Natural Earth)" },
      { id: "villages", label: "Village names", tooltip: "Villages, hamlets and rural localities (OpenStreetMap street/regional detail)" },
      { id: "neighbourhoods", label: "Neighbourhood names", tooltip: "Urban districts, quarters, suburbs and neighbourhoods" }
    ]
  },
  {
    id: "transportation",
    label: "Transportation",
    tooltip: "Road names, highway route shields, railway stations and airports",
    categories: [
      { id: "roads", label: "Road & street names", tooltip: "Street, road and highway names along lines" },
      { id: "shields", label: "Route shields", tooltip: "Highway numbers and route reference codes" },
      { id: "stations", label: "Railway stations", tooltip: "Train, metro and transit station names (rail track lines have no names in the tiles)" },
      { id: "airports", label: "Airport names", tooltip: "Airports, aerodromes and terminals" }
    ]
  },
  {
    id: "water",
    label: "Water bodies",
    tooltip: "Oceans, seas, gulfs, lakes and rivers",
    categories: [
      { id: "seas", label: "Ocean, sea & gulf names", tooltip: "Oceans, seas, bays, gulfs and straits (grouped together in OpenStreetMap/Protomaps tiles)" },
      { id: "lakes", label: "Lake names", tooltip: "Lakes, reservoirs and lagoons" },
      { id: "rivers", label: "River & canal names", tooltip: "River, canal and stream names along waterways" }
    ]
  },
  {
    id: "natural",
    label: "Natural features",
    tooltip: "Peaks, islands, forests and parks (mountain ranges and deserts live only in Auto labels)",
    categories: [
      { id: "peaks", label: "Mountain & peak names", tooltip: "Mountain peaks, volcanoes and passes (street/regional zoom OpenStreetMap tiles)" },
      { id: "islands", label: "Island names", tooltip: "Island names from OpenStreetMap earth labels" },
      { id: "parks", label: "Forest & park names", tooltip: "Parks, forests, nature reserves and national parks" }
    ]
  },
  {
    id: "other",
    label: "Other",
    tooltip: "Landmarks, points of interest and settlement dots",
    categories: [
      { id: "landmarks", label: "Landmark names", tooltip: "Attractions, museums, monuments, stadiums, castles and historic sites" },
      { id: "pois", label: "Points of interest", tooltip: "Universities, hospitals, civic buildings and other amenities" },
      { id: "dots", label: "Settlement dots", tooltip: "Vector marker dots at enabled settlement points (sprite icons are not bundled)" }
    ]
  }
];

export const ALL_LABEL_CATEGORIES: readonly LabelCategory[] = LABEL_GROUPS.flatMap((g) => g.categories.map((c) => c.id));

/**
 * Existing LazyMapLayers behaviour: country names and settlement labels (capitals, cities, towns,
 * villages, neighbourhoods) on; extra map-painted categories off so existing projects look identical.
 */
export const DEFAULT_LABEL_VISIBILITY: LabelVisibility = {
  countries: true,
  states: false,
  capitals: true,
  cities: true,
  towns: true,
  villages: true,
  neighbourhoods: true,
  roads: false,
  shields: false,
  stations: false,
  airports: false,
  seas: false,
  lakes: false,
  rivers: false,
  peaks: false,
  islands: false,
  parks: false,
  landmarks: false,
  pois: false,
  dots: false
};

export function allLabelVisibility(on: boolean): LabelVisibility {
  const out = {} as LabelVisibility;
  for (const key of ALL_LABEL_CATEGORIES) out[key] = on;
  return out;
}

const withOnly = (...enabled: LabelCategory[]): LabelVisibility => {
  const out = allLabelVisibility(false);
  for (const key of enabled) out[key] = true;
  return out;
};

export type LabelPresetId = "default" | "clean" | "countries" | "countriesCapitals" | "political" | "physical" | "travel";

export const LABEL_PRESETS: readonly { id: LabelPresetId; label: string; tooltip: string; visibility: LabelVisibility }[] = [
  { id: "default", label: "Default", tooltip: "Existing plugin behaviour (countries and settlements)", visibility: DEFAULT_LABEL_VISIBILITY },
  { id: "clean", label: "Clean Map", tooltip: "Hide all basemap labels and settlement dots", visibility: allLabelVisibility(false) },
  { id: "countries", label: "Countries Only", tooltip: "Show only country names", visibility: withOnly("countries") },
  { id: "countriesCapitals", label: "Countries + Capitals", tooltip: "Show country names and national capitals", visibility: withOnly("countries", "capitals") },
  { id: "political", label: "Political Map", tooltip: "Countries, states/provinces and capital cities", visibility: withOnly("countries", "states", "capitals") },
  { id: "physical", label: "Physical Map", tooltip: "Water bodies and natural features", visibility: withOnly("seas", "lakes", "rivers", "peaks", "islands", "parks") },
  { id: "travel", label: "Travel Map", tooltip: "Countries, cities, airports and landmarks", visibility: withOnly("countries", "capitals", "cities", "airports", "landmarks") }
];

/** Normalises stored or partial visibility settings; missing fields retain default plugin behaviour. */
export function normaliseLabelVisibility(raw: unknown): LabelVisibility {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out = {} as LabelVisibility;
  for (const key of ALL_LABEL_CATEGORIES) {
    out[key] = typeof source[key] === "boolean" ? source[key] : DEFAULT_LABEL_VISIBILITY[key];
  }
  return out;
}

export function sameLabelVisibility(a: LabelVisibility, b: LabelVisibility): boolean {
  for (const key of ALL_LABEL_CATEGORIES) if (a[key] !== b[key]) return false;
  return true;
}

export function isDefaultLabelVisibility(raw: LabelVisibility | null | undefined): boolean {
  return !raw || sameLabelVisibility(normaliseLabelVisibility(raw), DEFAULT_LABEL_VISIBILITY);
}

export function presetOfLabelVisibility(v: LabelVisibility): LabelPresetId | "custom" {
  for (const preset of LABEL_PRESETS) {
    if (sameLabelVisibility(v, preset.visibility)) return preset.id;
  }
  return "custom";
}

export function visibilityForPreset(preset: LabelPresetId): LabelVisibility {
  const found = LABEL_PRESETS.find((p) => p.id === preset);
  return { ...(found ? found.visibility : DEFAULT_LABEL_VISIBILITY) };
}

export function groupCheckState(v: LabelVisibility, groupId: LabelGroupId): "all" | "none" | "some" {
  const group = LABEL_GROUPS.find((g) => g.id === groupId);
  if (!group) return "none";
  let on = 0;
  for (const c of group.categories) if (v[c.id]) on++;
  if (on === 0) return "none";
  if (on === group.categories.length) return "all";
  return "some";
}

export function setGroupVisibility(v: LabelVisibility, groupId: LabelGroupId, on: boolean): LabelVisibility {
  const group = LABEL_GROUPS.find((g) => g.id === groupId);
  if (!group) return v;
  const next = { ...v };
  for (const c of group.categories) next[c.id] = on;
  return next;
}

export function countEnabledLabels(v: LabelVisibility): { enabled: number; total: number } {
  let enabled = 0;
  for (const key of ALL_LABEL_CATEGORIES) if (v[key]) enabled++;
  return { enabled, total: ALL_LABEL_CATEGORIES.length };
}

export function describeLabelVisibility(v: LabelVisibility): string {
  const preset = presetOfLabelVisibility(v);
  if (preset !== "custom") return LABEL_PRESETS.find((p) => p.id === preset)!.label;
  const { enabled, total } = countEnabledLabels(v);
  return `Custom (${enabled}/${total})`;
}

// ---------------------------------------------------------------------------------------------------
// Protomaps v4 kind classification lists shared between basemap styling and tests.

export const PROTOMAPS_PARK_KINDS = [
  "park",
  "garden",
  "nature_reserve",
  "national_park",
  "protected_area",
  "forest",
  "wood",
  "cemetery",
  "recreation_ground",
  "common"
] as const;

export const PROTOMAPS_AIRPORT_KINDS = ["aerodrome", "airport", "terminal", "heliport"] as const;

export const PROTOMAPS_STATION_KINDS = ["station", "train_station", "railway_station", "railway", "halt", "tram_stop"] as const;

export const PROTOMAPS_PEAK_KINDS = ["peak", "volcano", "mountain_pass", "saddle"] as const;

export const PROTOMAPS_LANDMARK_KINDS = [
  "attraction",
  "museum",
  "castle",
  "monument",
  "memorial",
  "stadium",
  "zoo",
  "theme_park",
  "aquarium",
  "palace",
  "fort",
  "ruins",
  "archaeological_site",
  "theatre",
  "arts_centre",
  "lighthouse",
  "tower",
  "cathedral",
  "opera",
  "historic",
  "gallery",
  "events_venue",
  "exhibition_centre"
] as const;

export const PROTOMAPS_SEA_KINDS = ["ocean", "sea", "bay", "strait", "sound", "gulf", "fjord"] as const;

export const PROTOMAPS_LAKE_KINDS = ["lake", "reservoir", "lagoon", "basin", "pond"] as const;

export const PROTOMAPS_RIVER_KINDS = ["river", "canal", "stream"] as const;

export const PROTOMAPS_VILLAGE_DETAILS = ["village", "hamlet", "isolated_dwelling", "locality"] as const;

export const PROTOMAPS_NEIGHBOURHOOD_KINDS = ["macrohood", "neighbourhood", "microhood"] as const;
