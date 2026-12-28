// The offline world map, built on the bundled Natural Earth archive and coloured by a theme
// (core/style/themes.ts). Every layer names its render pass group in metadata "lml:group"
// (see core/render/passes.ts).

import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import type { LayerGroup } from "../../core/render/passes.ts";
import { dataFillColors, dataHeightsAt, DATA_CODE, extrudeTop, SERIES_METADATA_KEY, type DataFill, type SeriesPaint } from "../../core/style/dataFill.ts";
import { HEAT_CODE, heatColorStops, heatFeatures, type HeatSetting } from "../../core/style/heat.ts";
import { provincesOf } from "../data/admin1.ts";
import { districtsOf } from "../data/districts.ts";
import { areaIdOf, isAreaCode, type Areas, type Highlight } from "../../core/style/highlights.ts";
import { DEFAULT_LABEL_VISIBILITY, type LabelVisibility } from "../../core/style/labelVisibility.ts";
import { themeById, type Theme } from "../../core/style/themes.ts";

const group = (name: LayerGroup) => ({ "lml:group": name });

export const NATURAL_EARTH_SOURCE = "natural-earth";

export type WorldImagery = {
  /** pmtiles:// URL of the satellite pack, used by satellite themes. */
  satelliteUrl?: string;
  /** pmtiles:// URL of the shaded relief overlay, drawn over the land of the other themes. */
  reliefUrl?: string;
};

/** An invisible layer of country shapes that the preview asks "which country is under the click?". */
export const COUNTRY_HIT_LAYER = "country-hit";

export const AREAS_SOURCE = "lml-areas";
/** Style metadata of a highlight layer: the code of its highlight. */
export const HIGHLIGHT_METADATA_KEY = "lml:highlight";

/** The source holding the provinces a data fill colours (countries come from the world tiles). */
export const DATA_SOURCE = "lml-data";
/** The source holding the points of a heat map. */
export const HEAT_SOURCE = "lml-heat";
export const SATELLITE_SOURCE = "lml-satellite";
export const RELIEF_SOURCE = "lml-relief";

export function naturalEarthStyle(
  pmtilesUrl: string,
  options: { labels?: boolean; labelVisibility?: LabelVisibility; theme?: Theme; imagery?: WorldImagery; highlights?: Highlight[]; areas?: Areas; data?: DataFill | null; heat?: HeatSetting | null; countryHits?: boolean } = {}
): StyleSpecification {
  const labels = options.labels ?? true;
  const vis = options.labelVisibility ?? DEFAULT_LABEL_VISIBILITY;
  const t = options.theme ?? themeById(null);
  const source = NATURAL_EARTH_SOURCE;
  const satelliteUrl = t.satellite ? options.imagery?.satelliteUrl : undefined;
  const reliefUrl = t.satellite ? undefined : options.imagery?.reliefUrl;
  const sources: StyleSpecification["sources"] = { [source]: { type: "vector", url: pmtilesUrl, attribution: "Made with Natural Earth" } };

  const layers: LayerSpecification[] = [
    { id: "ocean", type: "background", metadata: group("background"), paint: { "background-color": t.ocean } },
    { id: "land", type: "fill", metadata: group("land"), source, "source-layer": "land", paint: { "fill-color": t.land, "fill-antialias": true } }
  ];

  if (t.countryFills) {
    // Natural Earth's mapcolor7 gives neighbours different colours.
    const fills = t.countryFills;
    layers.push({
      id: "countries",
      type: "fill",
      metadata: group("land"),
      source,
      "source-layer": "countries",
      paint: {
        "fill-color": ["match", ["coalesce", ["get", "mapcolor7"], 0], 1, fills[0], 2, fills[1], 3, fills[2], 4, fills[3], 5, fills[4], 6, fills[5], 7, fills[6], t.land],
        // Close up, a country's colour says nothing; it gives way to the plain land of city maps.
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.5, 1, 9.5, 0],
        "fill-antialias": true
      }
    } as LayerSpecification);
  }

  if (satelliteUrl) {
    // The picture covers land and sea; the land fill stays underneath, so mattes know where land is.
    sources[SATELLITE_SOURCE] = { type: "raster", url: satelliteUrl, tileSize: 512, attribution: "NASA Earth Observatory (Blue Marble)" };
    layers.push({
      id: "satellite",
      type: "raster",
      metadata: group("imagery"),
      source: SATELLITE_SOURCE,
      // No cross-fade between tile levels: frames must not depend on what was drawn before.
      paint: { "raster-opacity": 1, "raster-fade-duration": 0, "raster-resampling": "linear" }
    });
  }

  if (reliefUrl) {
    // Shadows and highlights with alpha, over the land's flat colour.
    sources[RELIEF_SOURCE] = { type: "raster", url: reliefUrl, tileSize: 512, attribution: "Made with Natural Earth" };
    layers.push({
      id: "relief",
      type: "raster",
      metadata: group("imagery"),
      source: RELIEF_SOURCE,
      paint: { "raster-opacity": t.dark ? 0.6 : 0.42, "raster-brightness-max": t.dark ? 0.45 : 1, "raster-fade-duration": 0, "raster-resampling": "linear" }
    });
  }

  if (t.coastGlow) {
    // A soft band along the coast gives the land depth. It belongs to the boundaries pass with the
    // coastline itself, so the land and water mattes stay exact.
    layers.push({
      id: "coast-glow",
      type: "line",
      metadata: group("boundaries"),
      source,
      "source-layer": "coastline",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": t.coastGlow,
        "line-opacity": t.dark ? 0.32 : 0.55,
        "line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 0, 3, 4, 7, 8, 16],
        "line-blur": ["interpolate", ["exponential", 1.4], ["zoom"], 0, 3, 4, 7, 8, 14]
      }
    });
  }

  // Cities and the roads between them, which is what the world map has to show while the camera is
  // past the countries and not yet over a downloaded region. The satellite picture already has both.
  if (!satelliteUrl) {
    layers.push({
      id: "urban",
      type: "fill",
      metadata: group("land"),
      source,
      "source-layer": "urban",
      minzoom: 4.5,
      paint: {
        "fill-color": t.urban,
        // They come in gently, so a flight from the world does not snap, and they are gone by the
        // zoom where a city fills the frame: one flat shape that large reads as a blank block.
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], 4.5, 0, 6, 0.55, 8.5, 0.6, 10, 0.22, 11, 0]
      }
    });
    layers.push({
      id: "ne-roads",
      type: "line",
      metadata: group("roads"),
      source,
      "source-layer": "roads",
      minzoom: 5.5,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["case", ["==", ["get", "type"], "Major Highway"], t.highway, t.roadMajor],
        // These are the world's generalised motorways. Past zoom 10 they are too coarse to sit
        // over real ground, so they hand over rather than thicken.
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 5.5, 0, 7, 0.9, 9.5, 0.85, 11, 0],
        "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 5.5, 0.4, 8, 1.4, 10.5, 2.6]
      }
    });
  }

  // The satellite picture shows its own lakes and rivers.
  if (!satelliteUrl) layers.push(
    { id: "lakes", type: "fill", metadata: group("water"), source, "source-layer": "lakes", paint: { "fill-color": t.ocean } },
    {
      id: "rivers",
      type: "line",
      metadata: group("water"),
      source,
      "source-layer": "rivers",
      minzoom: 3,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": t.river, "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 3, 0.5, 8, 2] }
    }
  );

  layers.push(
    {
      id: "admin1",
      type: "line",
      metadata: group("boundaries"),
      source,
      "source-layer": "admin1_lines",
      minzoom: 4,
      paint: { "line-color": t.admin1, "line-opacity": satelliteUrl ? 0.55 : 1, "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.5, 9, 1.4], "line-dasharray": [2, 2] }
    },
    {
      id: "coastline",
      type: "line",
      metadata: group("boundaries"),
      source,
      "source-layer": "coastline",
      layout: { "line-join": "round" },
      paint: { "line-color": t.coast, "line-opacity": satelliteUrl ? 0.35 : 1, "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 0, 0.6, 8, 2.2] }
    },
    {
      id: "boundaries",
      type: "line",
      // The colour travels with the layer, so the border draw-on animation can rebuild its gradient.
      metadata: { ...group("boundaries"), "lml:color": t.border },
      source,
      "source-layer": "boundaries",
      layout: { "line-join": "round" },
      paint: { "line-color": t.border, "line-opacity": satelliteUrl ? 0.8 : 1, "line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 1, 0.6, 8, 2.4] }
    }
  );

  // Highlighted countries: a fill, a soft glow and an outline, all in the "highlight" group, which is
  // rendered as its own pass and left out of the base pass.
  // Countries come from the world tiles; custom areas from a GeoJSON source holding their polygons.
  const areaFeatures = (options.highlights ?? [])
    .filter((h) => isAreaCode(h.code) && options.areas?.[areaIdOf(h.code)])
    .map((h) => ({ type: "Feature" as const, properties: { id: areaIdOf(h.code) }, geometry: { type: "MultiPolygon" as const, coordinates: options.areas![areaIdOf(h.code)] } }));
  if (areaFeatures.length) sources[AREAS_SOURCE] = { type: "geojson", data: { type: "FeatureCollection", features: areaFeatures }, tolerance: 0.2 };
  // The numbers on the map, under the highlights: every country that has one is filled with the
  // colour of its step, from a single layer with a colour per country.
  if (options.data) {
    const colours = dataFillColors(options.data);
    const province = options.data.level === "province" && options.data.country;
    const district = options.data.level === "district" && options.data.country;
    // Countries come from the world tiles; provinces from their bundled polygons and districts from
    // their downloaded ones, as a source of their own holding only the units with a number.
    let from: Record<string, unknown> = { source: source, "source-layer": "countries" };
    let key: unknown = ["get", "adm0_a3"];
    if (province || district) {
      const units = province ? provincesOf(options.data.country as string) : districtsOf(options.data.country as string);
      const wanted = units.filter((unit) => colours.colors[unit.id]);
      if (wanted.length) {
        sources[DATA_SOURCE] = {
          type: "geojson",
          data: { type: "FeatureCollection", features: wanted.map((unit) => ({ type: "Feature" as const, properties: { id: unit.id }, geometry: { type: "MultiPolygon" as const, coordinates: unit.polygons } })) },
          tolerance: 0.2
        };
        from = { source: DATA_SOURCE };
        key = ["get", "id"];
      }
    }
    if (colours.codes.length && (!(province || district) || sources[DATA_SOURCE])) {
      // A series carries everything the renderer needs to colour any moment (applyAnimation, dataTime).
      const extrude = options.data.extrude ? { maxKm: options.data.extrude.maxKm, top: extrudeTop(options.data) } : null;
      const series: SeriesPaint | null = options.data.series ? { times: options.data.series.times, values: options.data.series.values, scale: colours.scale, noData: options.data.noData, key, extrude } : null;
      const own = { ...group("highlight"), [HIGHLIGHT_METADATA_KEY]: DATA_CODE, ...(series ? { [SERIES_METADATA_KEY]: series } : {}) };
      const match: unknown[] = ["match", key];
      for (const code of colours.codes) match.push(code, colours.colors[code]);
      match.push(options.data.noData ?? "rgba(0, 0, 0, 0)");
      if (extrude) {
        // A prism map: every place stands as high as its number, in its step's colour.
        const heights = dataHeightsAt(options.data);
        const height: unknown[] = ["match", key];
        for (const code of colours.codes) height.push(code, heights[code] ?? 0);
        height.push(0);
        layers.push({
          id: "data-fill",
          type: "fill-extrusion",
          metadata: own,
          ...from,
          filter: ["in", key, ["literal", colours.codes]],
          paint: { "fill-extrusion-color": match, "fill-extrusion-height": height, "fill-extrusion-base": 0, "fill-extrusion-opacity": options.data.opacity, "fill-extrusion-vertical-gradient": true }
        } as unknown as LayerSpecification);
      } else {
        layers.push({
          id: "data-fill",
          type: "fill",
          metadata: own,
          ...from,
          paint: { "fill-color": match, "fill-opacity": options.data.opacity, "fill-antialias": true }
        } as unknown as LayerSpecification);
      }
      if (options.data.outline > 0) {
        layers.push({
          id: "data-line",
          type: "line",
          metadata: own,
          ...from,
          filter: ["in", key, ["literal", colours.codes]],
          layout: { "line-join": "round" },
          paint: { "line-color": options.data.outlineColor, "line-width": options.data.outline }
        } as unknown as LayerSpecification);
      }
    }
  }

  // Heat, under the highlights: every point warms the map around it, as one rendered layer of its own.
  if (options.heat && options.heat.points.length) {
    sources[HEAT_SOURCE] = { type: "geojson", data: heatFeatures(options.heat) as GeoJSON.FeatureCollection };
    const stops = heatColorStops(options.heat.ramp, options.heat.reverse);
    layers.push({
      id: "heat",
      type: "heatmap",
      metadata: { ...group("highlight"), [HIGHLIGHT_METADATA_KEY]: HEAT_CODE },
      source: HEAT_SOURCE,
      paint: {
        "heatmap-weight": ["get", "w"],
        "heatmap-intensity": options.heat.intensity,
        "heatmap-radius": options.heat.radius,
        "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], ...stops.flat()],
        "heatmap-opacity": options.heat.opacity
      }
    } as unknown as LayerSpecification);
  }

  // Countries first: a province or a custom area usually lies inside one and must stay visible on it.
  const ordered = [...(options.highlights ?? []).entries()].sort((a, b) => Number(isAreaCode(a[1].code)) - Number(isAreaCode(b[1].code)));
  for (const [i, h] of ordered) {
    const custom = isAreaCode(h.code);
    if (custom && !options.areas?.[areaIdOf(h.code)]) continue;
    const only = (custom ? ["==", ["get", "id"], areaIdOf(h.code)] : ["==", ["get", "adm0_a3"], h.code]) as unknown as boolean;
    const from = custom ? { source: AREAS_SOURCE } : { source, "source-layer": "countries" };
    // The highlight's code lets a render draw this highlight alone (one After Effects layer each).
    const own = { ...group("highlight"), [HIGHLIGHT_METADATA_KEY]: h.code };
    if (h.fill > 0) {
      layers.push({ id: `highlight-fill-${i}`, type: "fill", metadata: own, ...from, filter: only, paint: { "fill-color": h.color, "fill-opacity": h.fill, "fill-antialias": true } } as LayerSpecification);
    }
    if (h.outline > 0) {
      layers.push(
        {
          id: `highlight-glow-${i}`,
          type: "line",
          metadata: own,
          ...from,
          filter: only,
          layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-color": h.color, "line-opacity": 0.4, "line-width": h.outline * 4, "line-blur": h.outline * 3 }
        } as LayerSpecification,
        {
          id: `highlight-line-${i}`,
          type: "line",
          metadata: own,
          ...from,
          filter: only,
          layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-color": h.color, "line-width": h.outline }
        } as LayerSpecification
      );
    }
  }

  if (options.countryHits) {
    layers.push({ id: COUNTRY_HIT_LAYER, type: "fill", metadata: group("overlay"), source, "source-layer": "countries", paint: { "fill-color": "#000000", "fill-opacity": 0 } } as LayerSpecification);
  }

  if (labels) {
    if (vis.roads) {
      layers.push({
        id: "ne-road-labels",
        type: "symbol",
        metadata: group("labels"),
        source,
        "source-layer": "roads",
        minzoom: 6,
        filter: ["has", "name"],
        layout: {
          "symbol-placement": "line",
          "text-field": ["get", "name"],
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 10,
          "text-max-angle": 45
        },
        paint: { "text-color": t.text, "text-halo-color": t.halo, "text-halo-width": 1.3 }
      });
    }
    if (vis.rivers) {
      layers.push({
        id: "ne-river-labels",
        type: "symbol",
        metadata: group("labels"),
        source,
        "source-layer": "rivers",
        minzoom: 3.5,
        filter: ["has", "name"],
        layout: {
          "symbol-placement": "line",
          "text-field": ["get", "name"],
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 10.5,
          "text-max-angle": 45
        },
        paint: { "text-color": t.text, "text-halo-color": t.halo, "text-halo-width": 1.3 }
      });
    }
    if (vis.lakes) {
      layers.push({
        id: "ne-lake-labels",
        type: "symbol",
        metadata: group("labels"),
        source,
        "source-layer": "lakes",
        minzoom: 3,
        filter: ["has", "name"],
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Segoe UI", "Arial"],
          "text-size": 11,
          "text-max-width": 8
        },
        paint: { "text-color": t.text, "text-halo-color": t.halo, "text-halo-width": 1.4 }
      });
    }

    const zoomFilter: unknown = ["<=", ["coalesce", ["get", "min_zoom"], 10], ["+", ["zoom"], 1]];
    const placeFilter: unknown | null =
      vis.capitals && vis.cities
        ? zoomFilter
        : vis.capitals
        ? ["all", zoomFilter, ["==", ["get", "adm0cap"], 1]]
        : vis.cities
        ? ["all", zoomFilter, ["!=", ["get", "adm0cap"], 1]]
        : null;

    if (vis.dots && placeFilter) {
      layers.push({
        id: "place-dots",
        type: "circle",
        metadata: group("labels"),
        source,
        "source-layer": "places",
        filter: placeFilter as unknown as boolean,
        paint: {
          "circle-radius": ["case", ["==", ["get", "adm0cap"], 1], 4, 2.5],
          "circle-color": t.text,
          "circle-stroke-color": t.halo,
          "circle-stroke-width": 1.2
        }
      } as LayerSpecification);
    }
    if (vis.countries) {
      layers.push({
        id: "country-labels",
        type: "symbol",
        metadata: group("labels"),
        source,
        "source-layer": "country_points",
        layout: {
          "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]],
          "text-font": ["Segoe UI Semibold", "Arial"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 1, 11, 6, 17],
          "text-transform": "uppercase",
          "text-letter-spacing": 0.1,
          "text-max-width": 8
        },
        paint: { "text-color": t.textCountry, "text-halo-color": t.halo, "text-halo-width": 1.4 }
      });
    }
    if (placeFilter) {
      layers.push({
        id: "place-labels",
        type: "symbol",
        metadata: group("labels"),
        source,
        "source-layer": "places",
        filter: placeFilter as unknown as boolean,
        layout: {
          "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]],
          "text-font": ["Segoe UI", "Arial"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 3, 11, 8, 15],
          "text-anchor": "left",
          "text-offset": [0.5, 0],
          "text-max-width": 8
        },
        paint: { "text-color": t.text, "text-halo-color": t.halo, "text-halo-width": 1.4 }
      });
    }
  }

  return {
    version: 8,
    name: `LazyMapLayers ${t.label}`,
    projection: { type: "mercator" },
    sources,
    // Lit from the upper left; regions replace this with their own light.
    light: { anchor: "viewport", color: "#ffffff", intensity: 0.35, position: [1.2, 210, 30] },
    metadata: { "lml:theme": t.id },
    layers
  };
}
