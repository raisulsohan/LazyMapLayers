// The style for downloaded OpenStreetMap regions in the Protomaps basemap schema (v4): layers earth,
// water, landcover, landuse, roads, buildings, boundaries, places, pois. Colours come from a theme
// (core/style/themes.ts), the same one as the world map under it. Every layer names its render pass
// group in metadata "lml:group" (see core/render/passes.ts).

import type { StyleSpecification } from "maplibre-gl";
import type { LayerGroup } from "../../core/render/passes.ts";
import {
  DEFAULT_LABEL_VISIBILITY,
  PROTOMAPS_AIRPORT_KINDS,
  PROTOMAPS_LAKE_KINDS,
  PROTOMAPS_LANDMARK_KINDS,
  PROTOMAPS_NEIGHBOURHOOD_KINDS,
  PROTOMAPS_PARK_KINDS,
  PROTOMAPS_PEAK_KINDS,
  PROTOMAPS_RIVER_KINDS,
  PROTOMAPS_SEA_KINDS,
  PROTOMAPS_STATION_KINDS,
  PROTOMAPS_VILLAGE_DETAILS,
  type LabelVisibility
} from "../../core/style/labelVisibility.ts";
import { themeById, type Theme } from "../../core/style/themes.ts";

const group = (name: LayerGroup) => ({ "lml:group": name });

export const OSM_SOURCE = "osm";

/**
 * `source` is a pmtiles:// address (a region or the installed world), or the tile addresses of street
 * detail on demand (D101) with the zooms they cover.
 */
export function protomapsStyle(
  source: string | { tiles: string[]; minzoom: number; maxzoom: number },
  options: { labels?: boolean; labelVisibility?: LabelVisibility; buildings3d?: boolean; theme?: Theme } = {}
): StyleSpecification {
  const labels = options.labels ?? true;
  const vis = options.labelVisibility ?? DEFAULT_LABEL_VISIBILITY;
  const t = options.theme ?? themeById(null);
  const buildings3d = options.buildings3d ?? true;
  const kindIs = (...kinds: string[]) => ["in", ["get", "kind"], ["literal", kinds]] as unknown as boolean;
  // OSM outlines tagged building=no only frame their building parts (the Eiffel Tower's 330 m
  // outline, for one); drawing them would hide the parts inside a solid block.
  const buildingFilter = ["all", kindIs("building", "building_part"), ["!=", ["coalesce", ["get", "kind_detail"], ""], "no"]] as unknown as boolean;

  const style: StyleSpecification = {
    version: 8,
    name: `LazyMapLayers ${t.label} (regions)`,
    sources: {
      [OSM_SOURCE]: {
        type: "vector",
        ...(typeof source === "string" ? { url: source } : source),
        attribution: "© OpenStreetMap contributors"
      }
    },
    light: { anchor: "viewport", color: "#ffffff", intensity: 0.35, position: [1.2, 210, 30] },
    layers: [
      { id: "background", type: "background", metadata: group("background"), paint: { "background-color": t.ocean } },
      { id: "earth", type: "fill", metadata: group("land"), source: OSM_SOURCE, "source-layer": "earth", paint: { "fill-color": t.land } },
      {
        id: "landcover",
        type: "fill",
        metadata: group("land"),
        source: OSM_SOURCE,
        "source-layer": "landcover",
        paint: { "fill-color": t.landcover, "fill-opacity": 0.6 }
      },
      {
        id: "parks",
        type: "fill",
        metadata: group("land"),
        source: OSM_SOURCE,
        "source-layer": "landuse",
        filter: kindIs("park", "garden", "grass", "forest", "wood", "meadow", "nature_reserve", "cemetery", "golf_course", "playground"),
        paint: { "fill-color": t.park }
      },
      {
        id: "urban-areas",
        type: "fill",
        metadata: group("land"),
        source: OSM_SOURCE,
        "source-layer": "landuse",
        filter: kindIs("pedestrian", "school", "university", "college", "hospital", "industrial", "commercial", "railway"),
        paint: { "fill-color": t.urban }
      },
      { id: "water", type: "fill", metadata: group("water"), source: OSM_SOURCE, "source-layer": "water", paint: { "fill-color": t.ocean } },
      // Rivers and canals as lines: they read at every zoom, including the zooms where water polygons
      // from low-zoom tiles are unreliable.
      {
        id: "waterways",
        type: "line",
        metadata: group("water"),
        source: OSM_SOURCE,
        "source-layer": "water",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["in", ["get", "kind"], ["literal", ["river", "canal"]]]] as unknown as boolean,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": t.ocean,
          "line-width": ["interpolate", ["exponential", 1.8], ["zoom"], 8, ["match", ["get", "kind"], "river", 0.8, 0.4], 12, ["match", ["get", "kind"], "river", 4, 1.5], 15, ["match", ["get", "kind"], "river", 18, 5]]
        }
      },
      // Provinces dashed as on the world map; districts lighter and only from zoom 9, where a country
      // no longer fills the frame (out further they net the whole picture). Countries have their own layer.
      // Opacities stay constant, so the hand-over fades (basemapStyle's rampWindow) can fold into them.
      {
        id: "boundaries",
        type: "line",
        metadata: group("boundaries"),
        source: OSM_SOURCE,
        "source-layer": "boundaries",
        filter: ["!", ["in", ["get", "kind"], ["literal", ["country", "county"]]]] as unknown as boolean,
        paint: { "line-color": t.admin1, "line-width": 1, "line-dasharray": [3, 2] }
      },
      {
        id: "boundaries-county",
        type: "line",
        metadata: group("boundaries"),
        source: OSM_SOURCE,
        "source-layer": "boundaries",
        minzoom: 9,
        filter: ["==", ["get", "kind"], "county"] as unknown as boolean,
        paint: { "line-color": t.admin1, "line-width": 1, "line-opacity": 0.55, "line-dasharray": [3, 2] }
      },
      // Country borders solid in the look's border colour, as wide as the world map draws them where it
      // hands over (zoom 6 to 7), so a flight into a country never loses its outline. Disputed ones dashed.
      {
        id: "boundaries-country",
        type: "line",
        metadata: group("boundaries"),
        source: OSM_SOURCE,
        "source-layer": "boundaries",
        filter: ["all", ["==", ["get", "kind"], "country"], ["!=", ["get", "disputed"], true]] as unknown as boolean,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": t.border, "line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 1, 0.6, 8, 2.4, 14, 3.6] }
      },
      {
        id: "boundaries-country-disputed",
        type: "line",
        metadata: group("boundaries"),
        source: OSM_SOURCE,
        "source-layer": "boundaries",
        filter: ["all", ["==", ["get", "kind"], "country"], ["==", ["get", "disputed"], true]] as unknown as boolean,
        paint: { "line-color": t.border, "line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 1, 0.6, 8, 2, 14, 3], "line-dasharray": [2, 2] }
      },
      {
        id: "roads-minor",
        type: "line",
        metadata: group("roads"),
        source: OSM_SOURCE,
        "source-layer": "roads",
        filter: kindIs("minor_road", "path"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": t.roadMinor,
          "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 0.3, 17, 6]
        }
      },
      {
        id: "rail",
        type: "line",
        metadata: group("roads"),
        source: OSM_SOURCE,
        "source-layer": "roads",
        filter: kindIs("rail"),
        paint: { "line-color": t.rail, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.5, 16, 2], "line-dasharray": [2, 2] }
      },
      {
        id: "roads-major",
        type: "line",
        metadata: group("roads"),
        source: OSM_SOURCE,
        "source-layer": "roads",
        filter: kindIs("major_road"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": t.roadMajor,
          "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 8, 0.4, 17, 10]
        }
      },
      {
        id: "roads-highway",
        type: "line",
        metadata: group("roads"),
        source: OSM_SOURCE,
        "source-layer": "roads",
        filter: kindIs("highway"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": t.highway,
          "line-opacity": t.dark ? 0.8 : 1,
          "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 6, 0.6, 17, 14]
        }
      },
      buildings3d
        ? {
            id: "buildings",
            type: "fill-extrusion",
            metadata: group("buildings"),
            source: OSM_SOURCE,
            "source-layer": "buildings",
            minzoom: 12,
            filter: buildingFilter,
            // Buildings fade in and rise between zoom 12 and 13 instead of popping in.
            paint: {
              "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "height"], 8], 0, t.buildingLow, 60, t.buildingMid, 300, t.buildingHigh],
              "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 12, 0, 13, ["coalesce", ["get", "height"], 8]],
              "fill-extrusion-base": ["interpolate", ["linear"], ["zoom"], 12, 0, 13, ["coalesce", ["get", "min_height"], 0]],
              "fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 12.6, 0.92]
            }
          }
        : {
            id: "buildings",
            type: "fill",
            metadata: group("buildings"),
            source: OSM_SOURCE,
            "source-layer": "buildings",
            minzoom: 12,
            filter: buildingFilter,
            paint: { "fill-color": t.buildingLow, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 12.6, 1] }
          }
    ]
  };

  if (labels) {
    const hasName: unknown = ["any", ["has", "name:en"], ["has", "name"]];
    const nameField: unknown = ["coalesce", ["get", "name:en"], ["get", "name"]];
    const textPaint = { "text-color": t.text, "text-halo-color": t.halo, "text-halo-width": 1.4 };

    // Lower-priority labels first: MapLibre evaluates symbol collision from top of layer list down.
    if (vis.pois) {
      const excludedKinds = [
        ...PROTOMAPS_PARK_KINDS,
        ...PROTOMAPS_AIRPORT_KINDS,
        ...PROTOMAPS_STATION_KINDS,
        ...PROTOMAPS_PEAK_KINDS,
        ...PROTOMAPS_LANDMARK_KINDS
      ];
      style.layers.push({
        id: "poi-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "pois",
        minzoom: 13,
        filter: [
          "all",
          hasName,
          ["!", ["in", ["get", "kind"], ["literal", excludedKinds]]],
          ["!", ["in", ["coalesce", ["get", "kind_detail"], ""], ["literal", [...PROTOMAPS_LANDMARK_KINDS]]]]
        ] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 10.5,
          "text-max-width": 8
        },
        paint: textPaint
      });
    }

    if (vis.landmarks) {
      style.layers.push({
        id: "landmark-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "pois",
        minzoom: 11,
        filter: [
          "all",
          hasName,
          [
            "any",
            ["in", ["get", "kind"], ["literal", [...PROTOMAPS_LANDMARK_KINDS]]],
            ["in", ["coalesce", ["get", "kind_detail"], ""], ["literal", [...PROTOMAPS_LANDMARK_KINDS]]]
          ]
        ] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI Semibold", "Arial"],
          "text-size": 11.5,
          "text-max-width": 8
        },
        paint: textPaint
      });
    }

    if (vis.parks) {
      style.layers.push({
        id: "park-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "pois",
        minzoom: 9,
        filter: ["all", hasName, ["in", ["get", "kind"], ["literal", [...PROTOMAPS_PARK_KINDS]]]] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 11,
          "text-max-width": 8
        },
        paint: textPaint
      });
    }

    if (vis.peaks) {
      style.layers.push({
        id: "peak-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "pois",
        minzoom: 9,
        filter: ["all", hasName, ["in", ["get", "kind"], ["literal", [...PROTOMAPS_PEAK_KINDS]]]] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 11,
          "text-max-width": 8
        },
        paint: textPaint
      });
    }

    if (vis.stations) {
      style.layers.push({
        id: "station-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "pois",
        minzoom: 12,
        filter: ["all", hasName, ["in", ["get", "kind"], ["literal", [...PROTOMAPS_STATION_KINDS]]]] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 11,
          "text-max-width": 8
        },
        paint: textPaint
      });
    }

    if (vis.airports) {
      style.layers.push({
        id: "airport-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "pois",
        minzoom: 10,
        filter: ["all", hasName, ["in", ["get", "kind"], ["literal", [...PROTOMAPS_AIRPORT_KINDS]]]] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI Semibold", "Arial"],
          "text-size": 11.5,
          "text-max-width": 8
        },
        paint: textPaint
      });
    }

    if (vis.roads) {
      style.layers.push({
        id: "road-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "roads",
        minzoom: 11,
        filter: ["all", hasName, ["in", ["get", "kind"], ["literal", ["highway", "major_road", "minor_road", "path"]]]] as unknown as boolean,
        layout: {
          "symbol-placement": "line",
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 10.5,
          "text-max-angle": 45
        },
        paint: textPaint
      });
    }

    if (vis.shields) {
      style.layers.push({
        id: "road-shields",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "roads",
        minzoom: 6,
        filter: ["all", ["in", ["get", "kind"], ["literal", ["highway", "major_road"]]], ["any", ["has", "shield_text"], ["has", "ref"]]] as unknown as boolean,
        layout: {
          "symbol-placement": "line",
          "text-field": ["coalesce", ["get", "shield_text"], ["get", "ref"]] as unknown as string,
          "text-font": ["Segoe UI Semibold", "Arial"],
          "text-size": 10,
          "symbol-spacing": 320
        },
        paint: {
          "text-color": t.dark ? "#ffffff" : "#111111",
          "text-halo-color": t.highway,
          "text-halo-width": 2.2
        }
      });
    }

    if (vis.rivers) {
      style.layers.push({
        id: "river-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "water",
        minzoom: 7,
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["in", ["get", "kind"], ["literal", [...PROTOMAPS_RIVER_KINDS]]], hasName] as unknown as boolean,
        layout: {
          "symbol-placement": "line",
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 11,
          "text-max-angle": 45
        },
        paint: textPaint
      });
    }

    if (vis.lakes) {
      style.layers.push({
        id: "lake-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "water",
        minzoom: 5,
        filter: [
          "all",
          ["==", ["geometry-type"], "Point"],
          [
            "any",
            ["in", ["get", "kind"], ["literal", [...PROTOMAPS_LAKE_KINDS]]],
            ["in", ["coalesce", ["get", "kind_detail"], ""], ["literal", [...PROTOMAPS_LAKE_KINDS]]]
          ],
          hasName
        ] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 11.5,
          "text-max-width": 8
        },
        paint: textPaint
      });
    }

    if (vis.seas) {
      style.layers.push({
        id: "sea-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "water",
        minzoom: 2,
        filter: ["all", ["==", ["geometry-type"], "Point"], ["in", ["get", "kind"], ["literal", [...PROTOMAPS_SEA_KINDS]]], hasName] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI Semibold", "Arial"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 2, 11, 6, 14],
          "text-transform": "uppercase",
          "text-letter-spacing": 0.12,
          "text-max-width": 8
        },
        paint: textPaint
      });
    }

    if (vis.islands) {
      style.layers.push({
        id: "island-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "earth",
        minzoom: 6,
        filter: ["all", ["==", ["get", "kind"], "island"], hasName] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 11.5,
          "text-max-width": 8
        },
        paint: textPaint
      });
    }

    if (vis.states) {
      style.layers.push({
        id: "state-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "places",
        minzoom: 4,
        filter: ["all", ["==", ["get", "kind"], "region"], hasName] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI Semibold", "Arial"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 4, 10, 8, 13],
          "text-transform": "uppercase",
          "text-letter-spacing": 0.08,
          "text-max-width": 8
        },
        paint: { "text-color": t.textCountry, "text-halo-color": t.halo, "text-halo-width": 1.4, "text-opacity": 0.85 }
      });
    }

    const placeClauses: unknown[] = [];
    const dotClauses: unknown[] = [];
    if (vis.capitals) {
      const clause = ["all", ["==", ["get", "kind"], "locality"], ["==", ["get", "capital"], "yes"]];
      placeClauses.push(clause);
      dotClauses.push(clause);
    }
    if (vis.cities) {
      const clause = [
        "all",
        ["==", ["get", "kind"], "locality"],
        ["!=", ["get", "capital"], "yes"],
        ["!", ["in", ["coalesce", ["get", "kind_detail"], ""], ["literal", [...PROTOMAPS_VILLAGE_DETAILS, "town"]]]]
      ];
      placeClauses.push(clause);
      dotClauses.push(clause);
    }
    if (vis.towns) {
      const clause = ["all", ["==", ["get", "kind"], "locality"], ["!=", ["get", "capital"], "yes"], ["==", ["get", "kind_detail"], "town"]];
      placeClauses.push(clause);
      dotClauses.push(clause);
    }
    if (vis.villages) {
      const clause = [
        "all",
        ["==", ["get", "kind"], "locality"],
        ["!=", ["get", "capital"], "yes"],
        ["in", ["get", "kind_detail"], ["literal", [...PROTOMAPS_VILLAGE_DETAILS]]]
      ];
      placeClauses.push(clause);
      dotClauses.push(clause);
    }
    if (vis.neighbourhoods) {
      placeClauses.push(["in", ["get", "kind"], ["literal", [...PROTOMAPS_NEIGHBOURHOOD_KINDS]]]);
    }

    if (vis.dots && dotClauses.length) {
      const dotKindFilter = dotClauses.length === 1 ? dotClauses[0] : ["any", ...dotClauses];
      style.layers.push({
        id: "place-dots",
        type: "circle",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "places",
        filter: ["all", ["<=", ["coalesce", ["get", "min_zoom"], 10], ["+", ["zoom"], 1]], dotKindFilter] as unknown as boolean,
        paint: {
          "circle-radius": ["case", ["==", ["get", "capital"], "yes"], 4, ["==", ["get", "kind_detail"], "city"], 3, 2],
          "circle-color": t.text,
          "circle-stroke-color": t.halo,
          "circle-stroke-width": 1.2
        }
      });
    }

    if (placeClauses.length) {
      const allPlaces = vis.capitals && vis.cities && vis.towns && vis.villages && vis.neighbourhoods;
      const placeFilter = allPlaces ? kindIs("locality", "macrohood", "neighbourhood") : ((placeClauses.length === 1 ? placeClauses[0] : ["any", ...placeClauses]) as unknown as boolean);
      style.layers.push({
        id: "place-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "places",
        filter: placeFilter,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI Semibold", "Arial"],
          "text-size": ["match", ["get", "kind"], "locality", 16, "macrohood", 13, 11],
          "text-transform": "uppercase",
          "text-letter-spacing": 0.08,
          "text-max-width": 8,
          ...(vis.dots ? { "text-anchor": "left", "text-offset": [0.55, 0] } : {})
        },
        paint: textPaint
      });
    }

    if (vis.countries) {
      style.layers.push({
        id: "country-labels",
        type: "symbol",
        metadata: group("labels"),
        source: OSM_SOURCE,
        "source-layer": "places",
        minzoom: 6,
        maxzoom: 9.5,
        filter: ["all", ["==", ["get", "kind"], "country"], hasName] as unknown as boolean,
        layout: {
          "text-field": nameField as unknown as string,
          "text-font": ["Segoe UI Semibold", "Arial"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 6, 15, 9, 18],
          "text-transform": "uppercase",
          "text-letter-spacing": 0.1,
          "text-max-width": 8
        },
        paint: { "text-color": t.textCountry, "text-halo-color": t.halo, "text-halo-width": 1.4 }
      });
    }
  }
  return style;
}
