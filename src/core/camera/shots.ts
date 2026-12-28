// The shot list: a camera described as key views ("shots") with a hold on each and a move into each.
//
//   shot 1 (hold, optional orbit / push / globe spin)
//     move: fly | straight | route | cut, with a duration and an easing
//   shot 2 ...
//
// The list is the source of the camera animation. `bakeShots` turns it into minimal keys with
// fitted cubic Bézier temporal easing for the five map controls (two keys whenever linear or a
// single Bézier curve stays visually accurate, adding middle keys only for reversals, arcs, or
// scale-coupled curves), and `shotViewAt` gives the view at any time for previews. Durations snap
// to whole frames. Longitude and bearing stay continuous from shot to shot, so nothing ever spins
// the long way round.

import { clampLatitude, lngLatToWorld, unwrapLongitudeNear, worldToLngLat, type LngLat } from "../geo/mercator.ts";
import { greatCircle } from "../geo/greatCircle.ts";
import { project, type View, type Viewport } from "./camera.ts";
import { DEFAULT_EASING, EASING_IDS, cubicBezier, easingBezier, easingFunction, type Bezier, type Easing, type EasingId } from "./easing.ts";
import { flight } from "./flight.ts";
import { flyPath, shortestAngleDelta } from "./flyPath.ts";
import { routeMove } from "./routeMove.ts";

export const MOVE_KINDS = ["fly", "straight", "route", "cut"] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

export const FLIGHT_HEIGHTS = { low: 1.0, normal: 1.42, high: 1.9 } as const;
export type FlightHeight = keyof typeof FLIGHT_HEIGHTS;

export type RouteSettings = {
  /** Places the route passes through ([lng, lat]); great circles join them. Empty: from shot to shot. */
  waypoints?: [number, number][];
  /** An explicit line ([lng, lat]), such as a GPS track. Wins over waypoints. */
  line?: [number, number][];
  followBearing?: boolean;
  lookAhead?: number;
  smoothing?: number;
  /** Keep the zoom level instead of arcing up like a flight. */
  level?: boolean;
};

export type Move = {
  kind: MoveKind;
  seconds: number;
  easing: Easing;
  height?: FlightHeight;
  /** Level the pitch out while the camera is high above both ends (fly and arcing routes). Default true. */
  pitchDip?: boolean;
  route?: RouteSettings;
};

export type Shot = {
  id: string;
  name: string;
  view: View;
  /** Seconds the camera stays on the shot. */
  hold: number;
  /** Motion during the hold: degrees of bearing, zoom levels, degrees of longitude (a turning globe). */
  orbit?: number;
  push?: number;
  spin?: number;
  holdEasing?: Easing;
  /** How the camera gets here from the previous shot. Ignored for the first shot. */
  move: Move;
};

export type ShotList = { v: 1; start: number; shots: Shot[] };

export const DEFAULT_MOVE: Move = { kind: "fly", seconds: 6, easing: { id: "smooth" }, height: "normal", pitchDip: true };

export const MAX_ZOOM = 22;
export const MAX_PITCH = 85;

const finite = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));

function normaliseEasing(raw: unknown, fallback: Easing): Easing {
  const e = raw as Partial<Easing> | undefined;
  if (!e || typeof e !== "object" || !EASING_IDS.includes(e.id as EasingId)) return { ...fallback };
  if (e.id !== "custom") return { id: e.id as EasingId };
  const b = Array.isArray(e.bezier) && e.bezier.length === 4 ? e.bezier.map((v) => finite(v, 0)) : [1 / 3, 0, 2 / 3, 1];
  return { id: "custom", bezier: [b[0], b[1], b[2], b[3]] };
}

function normalisePairs(raw: unknown): [number, number][] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: [number, number][] = [];
  for (const p of raw) if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) out.push([p[0], p[1]]);
  return out.length >= 2 ? out : undefined;
}

export function normaliseView(raw: unknown): View {
  const v = (raw ?? {}) as Partial<View>;
  const c = (v.center ?? {}) as Partial<LngLat>;
  return {
    center: { lat: clampLatitude(finite(c.lat, 0)), lng: finite(c.lng, 0) },
    zoom: clamp(finite(v.zoom, 1), 0, MAX_ZOOM),
    bearing: finite(v.bearing, 0),
    pitch: clamp(finite(v.pitch, 0), 0, MAX_PITCH)
  };
}

export function normaliseMove(raw: unknown): Move {
  const m = (raw ?? {}) as Partial<Move>;
  const kind: MoveKind = MOVE_KINDS.includes(m.kind as MoveKind) ? (m.kind as MoveKind) : "fly";
  const move: Move = {
    kind,
    seconds: clamp(finite(m.seconds, DEFAULT_MOVE.seconds), 0, 600),
    easing: normaliseEasing(m.easing, DEFAULT_EASING),
    height: m.height && m.height in FLIGHT_HEIGHTS ? m.height : "normal",
    pitchDip: m.pitchDip !== false
  };
  if (kind === "route") {
    const r = (m.route ?? {}) as RouteSettings;
    move.route = {
      waypoints: normalisePairs(r.waypoints),
      line: normalisePairs(r.line),
      // Turning with the route suits level routes (a road, a track); an arcing flight keeps its bearing.
      followBearing: typeof r.followBearing === "boolean" ? r.followBearing : r.level === true,
      lookAhead: clamp(finite(r.lookAhead, 0.03), 0, 0.25),
      smoothing: clamp(finite(r.smoothing, 0.08), 0.005, 0.5),
      level: r.level === true
    };
  }
  return move;
}

/** Reads a shot list from stored data; anything missing or out of range becomes a safe default. */
export function normaliseShotList(raw: unknown): ShotList {
  const list = (raw ?? {}) as Partial<ShotList>;
  const shots: Shot[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of (Array.isArray(list.shots) ? list.shots : []).entries()) {
    const s = (entry ?? {}) as Partial<Shot>;
    let id = typeof s.id === "string" && s.id ? s.id : `s${index + 1}`;
    while (seen.has(id)) id += "x";
    seen.add(id);
    shots.push({
      id,
      name: typeof s.name === "string" && s.name.trim() ? s.name.trim().slice(0, 80) : `Shot ${index + 1}`,
      view: normaliseView(s.view),
      hold: clamp(finite(s.hold, 2), 0, 600),
      orbit: clamp(finite(s.orbit, 0), -3600, 3600),
      push: clamp(finite(s.push, 0), -10, 10),
      spin: clamp(finite(s.spin, 0), -3600, 3600),
      holdEasing: normaliseEasing(s.holdEasing, { id: "smooth" }),
      move: normaliseMove(s.move)
    });
  }
  return { v: 1, start: Math.max(0, finite(list.start, 0)), shots };
}

export type Segment = {
  kind: "hold" | "move";
  /** Index of the shot held, or of the shot the move arrives at. */
  shot: number;
  startFrame: number;
  endFrame: number;
  /** A cut: zero frames long; the next segment starts on a new view. */
  cut: boolean;
  /** View at progress k in [0, 1] of the segment (easing included). */
  at: (k: number) => View;
  topZoom: number;
};

export type Timeline = {
  frameRate: number;
  /** Frame (of the scene comp) the first shot starts on. */
  startFrame: number;
  endFrame: number;
  segments: Segment[];
  /** Per shot: the frames it is held from and to, with the continuous views at both ends. */
  shots: { arriveFrame: number; leaveFrame: number; arrival: View; departure: View }[];
};

function routeLine(move: Move, from: View, to: View): LngLat[] {
  const r = move.route ?? {};
  if (r.line) return r.line.map(([lng, lat]) => ({ lng, lat }));
  const stops: LngLat[] = r.waypoints ? r.waypoints.map(([lng, lat]) => ({ lng, lat })) : [from.center, to.center];
  const line: LngLat[] = [];
  for (let i = 1; i < stops.length; i++) {
    const leg = greatCircle(stops[i - 1], stops[i], 96);
    for (const p of i === 1 ? leg : leg.slice(1)) line.push({ lng: p.lng, lat: p.lat });
  }
  return line.length ? line : [from.center, to.center];
}

/** "Straight": the zoom changes evenly and the centre moves at a constant speed on screen. */
function straightMove(from: View, to: View): (t: number) => View {
  const endLng = unwrapLongitudeNear(to.center.lng, from.center.lng);
  const endBearing = from.bearing + shortestAngleDelta(from.bearing, to.bearing);
  const a = lngLatToWorld(from.center, 0);
  const b = lngLatToWorld({ lng: endLng, lat: to.center.lat }, 0);
  // Visible width at the end relative to the start.
  const ratio = Math.pow(2, -(to.zoom - from.zoom));
  return (progress: number) => {
    const t = clamp(progress, 0, 1);
    if (t === 0) return { center: { ...from.center }, zoom: from.zoom, bearing: from.bearing, pitch: from.pitch };
    if (t === 1) return { center: { lat: to.center.lat, lng: endLng }, zoom: to.zoom, bearing: endBearing, pitch: to.pitch };
    // Distance covered grows with the visible width, which keeps the speed on screen constant.
    const f = Math.abs(ratio - 1) < 1e-9 ? t : (1 - Math.pow(ratio, t)) / (1 - ratio);
    return {
      center: worldToLngLat({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, 0),
      zoom: from.zoom + (to.zoom - from.zoom) * t,
      bearing: from.bearing + (endBearing - from.bearing) * t,
      pitch: from.pitch + (to.pitch - from.pitch) * t
    };
  };
}

export function buildTimeline(list: ShotList, viewport: Viewport, frameRate: number): Timeline {
  const fps = frameRate > 0 ? frameRate : 25;
  const frames = (seconds: number) => Math.max(0, Math.round(seconds * fps));
  const startFrame = frames(list.start);
  const segments: Segment[] = [];
  const shots: Timeline["shots"] = [];
  let frame = startFrame;
  let previous: View | null = null;

  list.shots.forEach((shot, index) => {
    let arrival: View = { center: { ...shot.view.center }, zoom: shot.view.zoom, bearing: shot.view.bearing, pitch: shot.view.pitch };
    if (previous) {
      const from = previous;
      const move = shot.move;
      const ease = easingFunction(move.easing);
      if (move.kind === "cut") {
        segments.push({ kind: "move", shot: index, startFrame: frame, endFrame: frame, cut: true, at: () => arrival, topZoom: arrival.zoom });
      } else {
        const length = Math.max(1, frames(move.seconds));
        let at: (t: number) => View;
        let topZoom = Math.min(from.zoom, shot.view.zoom);
        const rho = FLIGHT_HEIGHTS[move.height ?? "normal"];
        if (move.kind === "straight") at = straightMove(from, shot.view);
        else if (move.kind === "route") {
          const r = move.route ?? {};
          const path = routeMove(routeLine(move, from, shot.view), from, shot.view, viewport, {
            zoom: r.level ? "level" : "arc",
            rho,
            followBearing: r.followBearing,
            lookAhead: r.lookAhead,
            smoothing: r.smoothing,
            pitchDip: move.pitchDip
          });
          at = path.at;
          topZoom = path.topZoom;
        } else {
          const path = flight(from, shot.view, viewport, { rho, pitchDip: move.pitchDip });
          at = path.at;
          topZoom = path.topZoom;
        }
        arrival = at(1);
        const sample = at;
        segments.push({ kind: "move", shot: index, startFrame: frame, endFrame: frame + length, cut: false, at: (k) => sample(k <= 0 ? 0 : k >= 1 ? 1 : ease(k)), topZoom });
        frame += length;
      }
    }
    const hold = frames(shot.hold);
    const orbit = shot.orbit ?? 0;
    const push = shot.push ?? 0;
    const spin = shot.spin ?? 0;
    const departure: View = {
      center: { lat: arrival.center.lat, lng: arrival.center.lng + (hold ? spin : 0) },
      zoom: clamp(arrival.zoom + (hold ? push : 0), 0, MAX_ZOOM),
      bearing: arrival.bearing + (hold ? orbit : 0),
      pitch: arrival.pitch
    };
    const holdEase = easingFunction(shot.holdEasing ?? { id: "smooth" });
    const still = !hold || (orbit === 0 && push === 0 && spin === 0);
    const held = arrival;
    segments.push({
      kind: "hold",
      shot: index,
      startFrame: frame,
      endFrame: frame + hold,
      cut: false,
      at: still
        ? () => held
        : (k) => {
            const e = k <= 0 ? 0 : k >= 1 ? 1 : holdEase(k);
            return {
              center: { lat: held.center.lat, lng: held.center.lng + (departure.center.lng - held.center.lng) * e },
              zoom: held.zoom + (departure.zoom - held.zoom) * e,
              bearing: held.bearing + (departure.bearing - held.bearing) * e,
              pitch: held.pitch
            };
          },
      topZoom: Math.min(held.zoom, departure.zoom)
    });
    shots.push({ arriveFrame: frame, leaveFrame: frame + hold, arrival, departure });
    frame += hold;
    previous = departure;
  });

  return { frameRate: fps, startFrame, endFrame: frame, segments, shots };
}

/** The view on a frame of the scene comp. Before the first shot and after the last, the camera holds. */
export function viewAtFrame(timeline: Timeline, frame: number): View | null {
  const { segments } = timeline;
  if (!segments.length) return null;
  if (frame <= timeline.startFrame) return segments[0].at(0);
  if (frame >= timeline.endFrame) return segments[segments.length - 1].at(1);
  // On a boundary the later segment wins, so a cut shows its new view on its own frame.
  for (let i = segments.length - 1; i >= 0; i--) {
    const s = segments[i];
    if (s.endFrame === s.startFrame || frame < s.startFrame || frame > s.endFrame) continue;
    return s.at((frame - s.startFrame) / (s.endFrame - s.startFrame));
  }
  return segments[segments.length - 1].at(1);
}

export const CONTROL_KEYS = ["lat", "lng", "zoom", "bearing", "pitch"] as const;
export type ControlKey = (typeof CONTROL_KEYS)[number];

/** After Effects temporal ease description for one keyframe on a 1D map control. */
export type KeyEase = {
  inType: "linear" | "bezier";
  inSpeed: number;
  inInfluence: number;
  outType: "linear" | "bezier" | "hold";
  outSpeed: number;
  outInfluence: number;
};

export type BakedControl = {
  key: ControlKey;
  times: number[];
  values: number[];
  eases: KeyEase[];
};

export type BakedShots = {
  frameRate: number;
  startTime: number;
  endTime: number;
  frames: number;
  /** Keys per map control; times are scene comp seconds. */
  controls: BakedControl[];
  /** Key times whose outgoing interpolation must be Hold (the frame before a cut). */
  holdTimes: number[];
  markers: { time: number; name: string; shotId: string }[];
  topZoom: number;
  /** Keys written in total, and how many a key on every frame would have needed. */
  keyCount: number;
  denseKeyCount: number;
};

type FittedPiece =
  | { a: number; b: number; kind: "linear" | "hold" }
  | { a: number; b: number; kind: "bezier"; x1: number; y1: number; x2: number; y2: number };

const valueOf = (view: View, key: ControlKey): number =>
  key === "lat" ? view.center.lat : key === "lng" ? view.center.lng : key === "zoom" ? view.zoom : key === "bearing" ? view.bearing : view.pitch;

/** Screen-space pixel discrepancy if `key` takes `pred` instead of `views[i][key]`. */
function pixelErrorAt(i: number, pred: number, views: View[], key: ControlKey, viewport: Viewport): number {
  const ref = views[i];
  if (key === "lat" || key === "lng") {
    const mod: View = key === "lat" ? { ...ref, center: { lat: pred, lng: ref.center.lng } } : { ...ref, center: { lat: ref.center.lat, lng: pred } };
    const p = project(mod, viewport, ref.center);
    return p.visible ? Math.hypot(p.x - viewport.width / 2, p.y - viewport.height / 2) : 9999;
  }
  const minDim = Math.max(100, Math.min(viewport.width || 1920, viewport.height || 1080));
  if (key === "zoom") return Math.abs(Math.pow(2, pred - ref.zoom) - 1) * (minDim / 2);
  if (key === "bearing") return ((Math.abs(pred - ref.bearing) * Math.PI) / 180) * (minDim / 2);
  return ((Math.abs(pred - ref.pitch) * Math.PI) / 180) * ((viewport.height || 1080) / 4);
}

function sampleIndices(a: number, b: number, maxSamples: number): number[] {
  const span = b - a;
  if (span <= maxSamples + 1) {
    const out: number[] = [];
    for (let i = a + 1; i < b; i++) out.push(i);
    return out;
  }
  const out: number[] = [];
  for (let s = 1; s <= maxSamples; s++) {
    const idx = a + Math.round((span * s) / (maxSamples + 1));
    if (idx > a && idx < b && out[out.length - 1] !== idx) out.push(idx);
  }
  return out;
}

function evaluatePieceError(
  vs: number[],
  views: View[],
  key: ControlKey,
  viewport: Viewport,
  a: number,
  b: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  linear: boolean,
  indices?: number[]
): { maxPx: number; worstIdx: number } {
  const span = b - a;
  const dv = vs[b] - vs[a];
  const fn = linear ? (u: number) => u : cubicBezier(x1, y1, x2, y2);
  let maxPx = 0;
  let worstIdx = a + (span >> 1);
  const start = indices ? 0 : a + 1;
  const end = indices ? indices.length : b;
  for (let j = start; j < end; j++) {
    const i = indices ? indices[j] : j;
    const pred = vs[a] + dv * fn((i - a) / span);
    const err = pixelErrorAt(i, pred, views, key, viewport);
    if (err > maxPx) {
      maxPx = err;
      worstIdx = i;
    }
  }
  return { maxPx, worstIdx };
}

/** Finds an interior peak/valley index if `vs[a..b]` significantly reverses direction. */
function findReversalIndex(vs: number[], a: number, b: number): number {
  const dv = vs[b] - vs[a];
  const dir = dv > 0 ? 1 : -1;
  let minUnder = 0;
  let minI = -1;
  let maxOver = 0;
  let maxI = -1;
  for (let i = a + 1; i < b; i++) {
    const under = (vs[a] - vs[i]) * dir;
    const over = (vs[i] - vs[b]) * dir;
    if (under > minUnder) {
      minUnder = under;
      minI = i;
    }
    if (over > maxOver) {
      maxOver = over;
      maxI = i;
    }
  }
  if (minUnder > 1e-6 || maxOver > 1e-6) return minUnder >= maxOver ? minI : maxI;

  let revIdx = -1;
  let revAmt = 0;
  let extreme = vs[a];
  for (let i = a + 1; i <= b; i++) {
    if ((vs[i] - extreme) * dir >= 0) extreme = vs[i];
    else if ((extreme - vs[i]) * dir > revAmt) {
      revAmt = (extreme - vs[i]) * dir;
      revIdx = i;
    }
  }
  if (revAmt > Math.abs(dv) * 1e-3 && revIdx > a && revIdx < b) {
    let peak = revIdx;
    for (let i = revIdx - 1; i > a; i--) {
      if ((vs[i] - vs[peak]) * dir > 0) peak = i;
      else if ((vs[i] - vs[peak]) * dir < -1e-9) break;
    }
    if (peak > a && peak < b) return peak;
  }
  return -1;
}

function fitTrackSpan(
  vs: number[],
  views: View[],
  key: ControlKey,
  viewport: Viewport,
  a: number,
  b: number,
  pxTol: number,
  hintBezier: Bezier | null,
  out: FittedPiece[]
): void {
  if (b - a <= 1) {
    out.push({ a, b, kind: "linear" });
    return;
  }
  let maxDelta = 0;
  let farIdx = a + 1;
  for (let i = a + 1; i <= b; i++) {
    const d = Math.abs(vs[i] - vs[a]);
    if (d > maxDelta) {
      maxDelta = d;
      farIdx = i;
    }
  }
  if (maxDelta < 1e-9) {
    out.push({ a, b, kind: "linear" });
    return;
  }

  const dv = vs[b] - vs[a];
  const lin = evaluatePieceError(vs, views, key, viewport, a, b, 0, 0, 1, 1, true);
  if (lin.maxPx <= 0.1) {
    out.push({ a, b, kind: "linear" });
    return;
  }

  if (Math.abs(dv) < 1e-9) {
    // Returns to the same endpoint value after an excursion: split at the peak.
    fitTrackSpan(vs, views, key, viewport, a, farIdx, pxTol, null, out);
    fitTrackSpan(vs, views, key, viewport, farIdx, b, pxTol, null, out);
    return;
  }

  if (hintBezier) {
    const hx1 = clamp(hintBezier[0], 0.002, 0.998);
    const hx2 = clamp(hintBezier[2], 0.002, 0.998);
    const hy1 = clamp(hintBezier[1], -0.5, 1.5);
    const hy2 = clamp(hintBezier[3], -0.5, 1.5);
    const hErr = evaluatePieceError(vs, views, key, viewport, a, b, hx1, hy1, hx2, hy2, false);
    if (hErr.maxPx <= 0.25) {
      out.push({ a, b, kind: "bezier", x1: hx1, y1: hy1, x2: hx2, y2: hy2 });
      return;
    }
  }

  const rev = findReversalIndex(vs, a, b);
  if (rev > a && rev < b) {
    fitTrackSpan(vs, views, key, viewport, a, rev, pxTol, null, out);
    fitTrackSpan(vs, views, key, viewport, rev, b, pxTol, null, out);
    return;
  }

  // Fit an overshoot-free monotonic AE cubic Bézier (influence in [0.2%, 99.8%], 0 <= y1 <= y2 <= 1).
  const span = b - a;
  const s0 = Math.max(0, ((vs[a + 1] - vs[a]) / dv) * span);
  const s1 = Math.max(0, ((vs[b] - vs[b - 1]) / dv) * span);
  const searchIdx = sampleIndices(a, b, 36);
  const seeds: [number, number, number, number][] = [
    [1 / 3, 0, 2 / 3, 1],
    [0.65, 0, 0.35, 1],
    [0.85, 0, 0.15, 1],
    [0.85, 0, 0.65, 1],
    [0.35, 0, 0.15, 1],
    [0.2, 0.85, 0.25, 1],
    [1 / 3, clamp(s0 / 3, 0, 1), 2 / 3, clamp(1 - s1 / 3, 0, 1)],
    [0.85, clamp(s0 * 0.85, 0, 1), 0.65, clamp(1 - s1 * 0.35, 0, 1)]
  ];
  if (hintBezier) seeds.unshift([clamp(hintBezier[0], 0.002, 0.998), clamp(hintBezier[1], 0, 1), clamp(hintBezier[2], 0.002, 0.998), clamp(hintBezier[3], 0, 1)]);

  let best = { x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 1, maxPx: Infinity };
  for (const s of seeds) {
    const y1 = clamp(s[1], 0, 1);
    const y2 = clamp(s[3], y1, 1);
    const r = evaluatePieceError(vs, views, key, viewport, a, b, s[0], y1, s[2], y2, false, searchIdx);
    if (r.maxPx < best.maxPx) best = { x1: s[0], y1, x2: s[2], y2, maxPx: r.maxPx };
  }

  let step = 0.16;
  for (let round = 0; round < 8; round++) {
    let improved = true;
    while (improved) {
      improved = false;
      for (let d = 0; d < 4; d++) {
        for (const sg of [-1, 1]) {
          const c = [best.x1, best.y1, best.x2, best.y2];
          c[d] += sg * step;
          c[0] = clamp(c[0], 0.002, 0.998);
          c[2] = clamp(c[2], 0.002, 0.998);
          c[1] = clamp(c[1], 0, 1);
          c[3] = clamp(c[3], c[1], 1);
          const r = evaluatePieceError(vs, views, key, viewport, a, b, c[0], c[1], c[2], c[3], false, searchIdx);
          if (r.maxPx < best.maxPx - 1e-4) {
            best = { x1: c[0], y1: c[1], x2: c[2], y2: c[3], maxPx: r.maxPx };
            improved = true;
          }
        }
      }
    }
    step *= 0.5;
  }

  const exactBest = evaluatePieceError(vs, views, key, viewport, a, b, best.x1, best.y1, best.x2, best.y2, false);
  const useLinear = lin.maxPx <= exactBest.maxPx;
  const maxPx = useLinear ? lin.maxPx : exactBest.maxPx;
  const worstIdx = useLinear ? lin.worstIdx : exactBest.worstIdx;

  if (maxPx <= pxTol) {
    out.push(useLinear ? { a, b, kind: "linear" } : { a, b, kind: "bezier", x1: best.x1, y1: best.y1, x2: best.x2, y2: best.y2 });
    return;
  }

  const mid = worstIdx > a && worstIdx < b ? worstIdx : a + ((b - a) >> 1);
  fitTrackSpan(vs, views, key, viewport, a, mid, pxTol, null, out);
  fitTrackSpan(vs, views, key, viewport, mid, b, pxTol, null, out);
}

function buildTrackControl(key: ControlKey, views: View[], timeline: Timeline, list: ShotList, viewport: Viewport, required: number[], holdSet: Set<number>): BakedControl {
  const fps = timeline.frameRate;
  const first = timeline.startFrame;
  const vs = views.map((v) => valueOf(v, key));
  const minDim = Math.max(100, Math.min(viewport.width || 1920, viewport.height || 1080));
  // ~1.2% of the frame height (clamped 4..20 px): keeps 2 keys on smooth monotonic moves while
  // preserving intermediate keyframes when arcs, routes, or deep zooms bend noticeably on screen.
  const pxTol = clamp(0.012 * minDim, 4, 20);

  const hintForSpan = new Map<string, Bezier>();
  for (const s of timeline.segments) {
    if (s.cut || s.endFrame <= s.startFrame) continue;
    const shot = list.shots[s.shot];
    if (!shot) continue;
    const easing = s.kind === "move" ? shot.move.easing : (shot.holdEasing ?? { id: "smooth" });
    hintForSpan.set(`${s.startFrame - first}:${s.endFrame - first}`, easingBezier(easing));
  }

  const pieces: FittedPiece[] = [];
  for (let i = 1; i < required.length; i++) {
    const a = required[i - 1];
    const b = required[i];
    if (holdSet.has(a)) {
      pieces.push({ a, b, kind: "hold" });
      continue;
    }
    const hint = hintForSpan.get(`${a}:${b}`) ?? null;
    fitTrackSpan(vs, views, key, viewport, a, b, pxTol, hint, pieces);
  }

  const times: number[] = [];
  const values: number[] = [];
  const eases: KeyEase[] = [];
  const safeSpeed = (num: number, den: number) => {
    const v = den !== 0 ? num / den : 0;
    return Number.isFinite(v) ? v : 0;
  };

  for (let i = 0; i <= pieces.length; i++) {
    const frame = i < pieces.length ? pieces[i].a : pieces[pieces.length - 1].b;
    times.push((first + frame) / fps);
    values.push(vs[frame]);

    const prev = i > 0 ? pieces[i - 1] : null;
    const next = i < pieces.length ? pieces[i] : null;
    let inType: "linear" | "bezier" = "linear";
    let inSpeed = 0;
    let inInfluence = 33.33;
    if (prev && prev.kind === "bezier") {
      const dt = (prev.b - prev.a) / fps;
      const dv = vs[prev.b] - vs[prev.a];
      inType = "bezier";
      inInfluence = (1 - prev.x2) * 100;
      inSpeed = safeSpeed((1 - prev.y2) * dv, (1 - prev.x2) * dt);
    }

    let outType: "linear" | "bezier" | "hold" = "linear";
    let outSpeed = 0;
    let outInfluence = 33.33;
    if (next && next.kind === "hold") {
      outType = "hold";
    } else if (next && next.kind === "bezier") {
      const dt = (next.b - next.a) / fps;
      const dv = vs[next.b] - vs[next.a];
      outType = "bezier";
      outInfluence = next.x1 * 100;
      outSpeed = safeSpeed(next.y1 * dv, next.x1 * dt);
    }

    eases.push({ inType, inSpeed, inInfluence, outType, outSpeed, outInfluence });
  }

  return { key, times, values, eases };
}

export function bakeShots(list: ShotList, viewport: Viewport, frameRate: number): BakedShots {
  const timeline = buildTimeline(list, viewport, frameRate);
  const fps = timeline.frameRate;
  const first = timeline.startFrame;
  if (!list.shots.length) {
    return {
      frameRate: fps,
      startTime: first / fps,
      endTime: first / fps,
      frames: 0,
      controls: CONTROL_KEYS.map((key) => ({ key, times: [], values: [], eases: [] })),
      holdTimes: [],
      markers: [],
      topZoom: 0,
      keyCount: 0,
      denseKeyCount: 0
    };
  }
  const count = timeline.endFrame - first + 1;
  const views: View[] = [];
  for (let f = 0; f < count; f++) views.push(viewAtFrame(timeline, first + f)!);

  // Frames that always keep their keys: both ends of every segment, and the frames around a cut.
  const keep = new Set<number>([0, count - 1]);
  const holdFrames: number[] = [];
  const holdSet = new Set<number>();
  for (const s of timeline.segments) {
    keep.add(s.startFrame - first);
    keep.add(s.endFrame - first);
    if (s.cut && s.startFrame > first) {
      const h = s.startFrame - first - 1;
      keep.add(h);
      holdSet.add(h);
      holdFrames.push(h);
    }
  }
  const required = Array.from(keep).sort((a, b) => a - b);

  const controls = CONTROL_KEYS.map((key) => buildTrackControl(key, views, timeline, list, viewport, required, holdSet));

  return {
    frameRate: fps,
    startTime: first / fps,
    endTime: timeline.endFrame / fps,
    frames: count,
    controls,
    holdTimes: holdFrames.map((f) => (first + f) / fps),
    markers: list.shots.map((shot, i) => ({ time: timeline.shots[i].arriveFrame / fps, name: shot.name, shotId: shot.id })),
    topZoom: timeline.segments.reduce((low, s) => Math.min(low, s.topZoom), Infinity),
    keyCount: controls.reduce((n, c) => n + c.times.length, 0),
    denseKeyCount: count * CONTROL_KEYS.length
  };
}

/**
 * A duration for a flight that feels unhurried: the van Wijk–Nuij path length at a calm speed,
 * between 2 and 20 seconds, in half seconds.
 */
export function suggestedMoveSeconds(from: View, to: View, viewport: Viewport): number {
  const length = flyPath(from, to, viewport).length;
  if (!Number.isFinite(length)) return DEFAULT_MOVE.seconds;
  const turn = Math.abs(shortestAngleDelta(from.bearing, to.bearing)) / 90 + Math.abs(to.pitch - from.pitch) / 60;
  return clamp(Math.round((length / 0.75 + turn) * 2) / 2, 2, 20);
}

export function newShotId(existing: Iterable<string>): string {
  const taken = new Set(existing);
  for (let n = taken.size + 1; ; n++) if (!taken.has(`s${n}`)) return `s${n}`;
}
