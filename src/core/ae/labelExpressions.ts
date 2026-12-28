// Expressions for label, dot and route layers linked to a map (ES3: both expression engines, see
// projectionExpression.ts).

import { continuousLongitudes, lineReferenceLongitude } from "../geo/mercator.ts";
import { compTransformSource, projectionPrelude } from "./projectionExpression.ts";

export const LABEL_MARKER = "// LazyMapLayers label";

function num(value: number): string {
  return Number.isFinite(value) ? String(value) : "0";
}

/** Position of a layer attached to a geographic point (at `elevation` metres on 3D terrain), offset by (dx, dy) map comp pixels. */
export function anchoredPositionExpression(lat: number, lng: number, dx: number, dy: number, marker = LABEL_MARKER, elevation = 0): string {
  return `${marker} (generated)
var map = effect("Map")(1);
${projectionPrelude()}var p = lmlProject(${num(lat)}, ${num(lng)}, lmlGround(${num(elevation)}));
var c = map.toComp([p.x + ${num(dx)}, p.y + ${num(dy)}]);
[c[0], c[1]];`;
}

/**
 * A street's name, laid along the street: `from` and `to` are two points of the street either side of
 * the name's place. The name turns with the street as the map turns and tilts, stays upright (it
 * flips rather than read upside down), and its baseline offset `dy` turns with it, so the text stays
 * centred on the street at any angle.
 */
export function streetLabelExpressions(lat: number, lng: number, from: { lat: number; lng: number }, to: { lat: number; lng: number }, dy: number, elevation = 0): { position: string; rotation: string } {
  const angle = `var a = lmlProject(${num(from.lat)}, ${num(from.lng)}, lmlGround(${num(elevation)}));
var b = lmlProject(${num(to.lat)}, ${num(to.lng)}, lmlGround(${num(elevation)}));
var ca = map.toComp([a.x, a.y]);
var cb = map.toComp([b.x, b.y]);
var deg = Math.atan2(cb[1] - ca[1], cb[0] - ca[0]) * 180 / Math.PI;
if (deg > 90) deg -= 180;
if (deg < -90) deg += 180;
`;
  return {
    position: `${LABEL_MARKER} street (generated)
var map = effect("Map")(1);
${projectionPrelude()}${angle}var p = lmlProject(${num(lat)}, ${num(lng)}, lmlGround(${num(elevation)}));
var c = map.toComp([p.x, p.y]);
var r = deg * Math.PI / 180;
[c[0] - Math.sin(r) * ${num(dy)}, c[1] + Math.cos(r) * ${num(dy)}];`,
    rotation: `${LABEL_MARKER} street angle (generated)
var map = effect("Map")(1);
${projectionPrelude()}${angle}deg;`
  };
}

/** The stretch of a street or a river a name is written along: [lat, lng] points, the name's place at `mid`. */
export type LabelPath = { points: number[][]; mid: number };

/**
 * The mask path a street's or a river's name is set on (text on a path), so the name bends with
 * its line. Every frame the stretch is projected, cut to the same length on screen either side of the
 * name's place (so the centred name stays on its place under any tilt; a side that runs out goes on
 * straight), turned round when it would read right to left (the same test as the straight name,
 * over `from` and `to`), moved off the line by `dy` along its normal so the letters sit centred
 * on it, and smoothed into a curve.
 */
export function curvedLabelPathExpression(path: LabelPath, from: { lat: number; lng: number }, to: { lat: number; lng: number }, dy: number, elevation = 0, minHalf = 40): string {
  const data = JSON.stringify(path.points.map((p) => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6]));
  return `${LABEL_MARKER} path (generated)
var map = effect("Map")(1);
${projectionPrelude()}var g = lmlGround(${num(elevation)});
var pts = ${data};
var mid = ${Math.max(0, Math.min(path.points.length - 1, Math.round(path.mid)))};
var c = [], i = 0, p = null;
for (i = 0; i < pts.length; i++) {
  p = lmlProject(pts[i][0], pts[i][1], g);
  c.push(map.toComp([p.x, p.y]));
}
var dist = function (a, b) { return Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1])); };
var back = 0, fwd = 0;
for (i = mid; i > 0; i--) back += dist(c[i], c[i - 1]);
for (i = mid; i < c.length - 1; i++) fwd += dist(c[i], c[i + 1]);
var half = Math.max(Math.min(back, fwd), ${num(minHalf)});
var walk = function (step) {
  var out = [], left = half, at = mid, here = c[mid], next = null, d = 0, k = 0;
  while (left > 0) {
    if (at + step < 0 || at + step >= c.length) {
      var prev = c[at - step];
      if (!prev) prev = here;
      d = dist(prev, c[at]);
      if (d < 1e-6) break;
      out.push([here[0] + (c[at][0] - prev[0]) / d * left, here[1] + (c[at][1] - prev[1]) / d * left]);
      break;
    }
    next = c[at + step];
    d = dist(here, next);
    if (d >= left) {
      k = left / d;
      out.push([here[0] + (next[0] - here[0]) * k, here[1] + (next[1] - here[1]) * k]);
      break;
    }
    out.push(next);
    left -= d;
    here = next;
    at += step;
  }
  return out;
};
var before = walk(-1), after = walk(1), line = [];
for (i = before.length - 1; i >= 0; i--) line.push(before[i]);
line.push(c[mid]);
for (i = 0; i < after.length; i++) line.push(after[i]);
var a = lmlProject(${num(from.lat)}, ${num(from.lng)}, g);
var b = lmlProject(${num(to.lat)}, ${num(to.lng)}, g);
if (map.toComp([b.x, b.y])[0] < map.toComp([a.x, a.y])[0]) line.reverse();
var n = line.length, pts2 = [], ins = [], outs = [];
for (i = 0; i < n; i++) {
  var u = line[Math.min(n - 1, i + 1)], w = line[Math.max(0, i - 1)];
  var l = dist(w, u);
  if (l < 1e-6) l = 1;
  pts2.push(fromComp([line[i][0] - (u[1] - w[1]) / l * ${num(dy)}, line[i][1] + (u[0] - w[0]) / l * ${num(dy)}]));
}
for (i = 0; i < n; i++) {
  if (i === 0 || i === n - 1) {
    ins.push([0, 0]);
    outs.push([0, 0]);
  } else {
    ins.push([(pts2[i - 1][0] - pts2[i + 1][0]) / 6, (pts2[i - 1][1] - pts2[i + 1][1]) / 6]);
    outs.push([(pts2[i + 1][0] - pts2[i - 1][0]) / 6, (pts2[i + 1][1] - pts2[i - 1][1]) / 6]);
  }
}
createPath(pts2, ins, outs, false);`;
}

export const ROUTE_MARKER = "// LazyMapLayers route";

/** [lat, lng, ...] points with the longitudes made continuous across ±180. */
export function withContinuousLongitudes(points: number[][]): number[][] {
  const lngs = continuousLongitudes(points.map((p) => p[1]));
  return points.map((p, i) => (p[1] === lngs[i] ? p : [p[0], lngs[i], ...p.slice(2)]));
}

/** The reference longitude of [lat, lng, ...] points, rounded like the baked points. */
export function referenceOf(points: number[][]): number {
  return Math.round(lineReferenceLongitude(points.map((p) => p[1])) * 1e6) / 1e6;
}

/**
 * A shape path through geographic points, lifted by an arc: `points` are [lat, lng, altitude m] or
 * [lat, lng, altitude m, ground elevation m] (the elevation follows the map's 3D terrain).
 * Points hidden behind the planet take the position of the nearest visible point before them (or,
 * at the start, after them), so the path never jumps across the screen; trim the path with Trim
 * Paths to draw it on.
 *
 * On the flat map the whole line is drawn on one world copy (chosen by its reference longitude), so a
 * line across ±180, such as Tokyo to Los Angeles, stays one arc over the Pacific. An open line's
 * longitudes are made continuous first; a closed ring (an area's outline) keeps its own.
 */
/**
 * Shared ES3 path projection body expecting `pts`, `ref`, `projectionPrelude()`, and `compTransformSource()`.
 * Flat 2D paths run an inline tight loop with combined affine transforms and zero per-vertex object
 * allocations; globe / 3D / pitched-clipped paths preserve exact visibility collapse semantics.
 */
export function pathCreateBody(closed: boolean, hasElevation = true): string {
  return `var out = [], i = 0;
if (lmlC.t === 0 && lmlComb) {
  var n = pts.length, c = lmlC, sz = c.size, sz360 = sz / 360;
  var dx0 = ((180 + 360 * Math.round((lmlView.lng - ref) / 360)) / 360 - c.vx) * sz;
  var vy = c.vy, cb = c.cb, sb = c.sb, cp = c.cp, sp = c.sp, D = c.D, W2 = c.W2, H2 = c.H2, ak = c.altK;
  var c0 = lmlComb[0], c1 = lmlComb[1], c2 = lmlComb[2], c3 = lmlComb[3], c4 = lmlComb[4], c5 = lmlComb[5];
  if (${hasElevation ? "false" : "sp === 0"}) {
    for (i = 0; i < n; i++) {
      var pt = pts[i];
      var dx = dx0 + pt[1] * sz360;
      var dy = (lmlMercY(pt[0], c.MAXLAT) - vy) * sz;
      var mx = W2 + cb * dx + sb * dy;
      var my = H2 - sb * dx + cb * dy;
      out.push([c0 + mx * c2 + my * c4, c1 + mx * c3 + my * c5]);
    }
  } else {
    var gOn = ${hasElevation ? "lmlView.height !== 0" : "false"}, gGnd = lmlView.ground, gHt = lmlView.height;
    var xs = [], ys = [], vis = [], first = -1;
    for (i = 0; i < n; i++) {
      var pt2 = pts[i];
      var dx2 = dx0 + pt2[1] * sz360;
      var dy2 = (lmlMercY(pt2[0], c.MAXLAT) - vy) * sz;
      var xr = cb * dx2 + sb * dy2, yr = -sb * dx2 + cb * dy2;
      var alt = ${hasElevation ? "pt2[2] + (gOn ? (pt2[3] - gGnd) * gHt : 0)" : "0"};
      var h = alt ? alt * ak : 0;
      var fw = D - yr * sp - h * cp;
      var ok = fw > 1e-6;
      var mx2 = W2 + D * xr / fw;
      var my2 = H2 + D * (yr * cp - h * sp) / fw;
      xs.push(c0 + mx2 * c2 + my2 * c4);
      ys.push(c1 + mx2 * c3 + my2 * c5);
      vis.push(ok);
      if (ok && first < 0) first = i;
    }
    var last = null;
    for (i = 0; i < n; i++) {
      if (first < 0) last = [xs[0], ys[0]];
      else if (vis[i]) last = [xs[i], ys[i]];
      else if (last === null) last = [xs[first], ys[first]];
      out.push(last);
    }
  }
} else {
  var projected = [], firstG = -1, p = null, lastG = null;
  for (i = 0; i < pts.length; i++) {
    projected.push(lmlProject(pts[i][0], pts[i][1], pts[i][2] + lmlGround(pts[i][3]), ref));
    if (firstG < 0 && projected[i].visible) firstG = i;
  }
  for (i = 0; i < pts.length; i++) {
    if (firstG < 0) p = projected[0];
    else if (projected[i].visible) p = projected[i];
    else if (lastG === null) p = projected[firstG];
    else p = null;
    if (p) lastG = lmlFromComp(lmlToComp([p.x, p.y]));
    out.push(lastG);
  }
}
createPath(out, [], [], ${closed ? "true" : "false"});`;
}

export function routePathExpression(points: number[][], options: { closed?: boolean; marker?: string } = {}): string {
  const line = options.closed ? points : withContinuousLongitudes(points);
  const data = JSON.stringify(line.map((p) => p.map((v) => Math.round(v * 1e6) / 1e6)));
  const hasElevation = line.some((p) => (p[2] ?? 0) !== 0 || (p[3] ?? 0) !== 0);
  return `${options.marker ?? ROUTE_MARKER} (generated)
var map = effect("Map")(1);
${projectionPrelude()}${compTransformSource()}var pts = ${data};
var ref = ${num(referenceOf(line))};
${pathCreateBody(!!options.closed, hasElevation)}`;
}

/**
 * A callout leader: from the place, diagonally by (dx, dy) map comp pixels, then horizontally by
 * `length` (negative for a leader that runs left).
 */
export function leaderPathExpression(lat: number, lng: number, dx: number, dy: number, length: number, elevation = 0): string {
  return `${ROUTE_MARKER} callout leader (generated)
var map = effect("Map")(1);
${projectionPrelude()}var p = lmlProject(${num(lat)}, ${num(lng)}, lmlGround(${num(elevation)}));
createPath([fromComp(map.toComp([p.x, p.y])), fromComp(map.toComp([p.x + ${num(dx)}, p.y + ${num(dy)}])), fromComp(map.toComp([p.x + ${num(dx + length)}, p.y + ${num(dy)}]))], [], [], false);`;
}

export const TRAVELLER_MARKER = "// LazyMapLayers traveller";

export const TRAVELLER_EFFECTS = { map: "Map", progress: "Progress", rotate: "Rotate along Route" } as const;

/**
 * A layer that travels along a route: position, rotation and opacity expressions driven by a
 * "Progress" slider. `points` are [lat, lng, altitude m(, ground elevation m)], the same ones the route's path uses.
 *
 * Progress counts along the route as it is drawn on screen in that frame, exactly like Trim Paths
 * counts along the route layer's path: with the same keys the traveller rides the tip of the line,
 * under any camera. The rotation follows the direction of travel on screen while "Rotate along Route"
 * is on (artwork that points to the right faces forward), and the layer hides while the whole route is
 * behind the globe.
 */
export function travellerExpressions(points: number[][]): { position: string; rotation: string; opacity: string } {
  const path = `${routeRunSource(points, { fromComp: false })}var d = total * effect(${JSON.stringify(TRAVELLER_EFFECTS.progress)})(1).value / 100;
`;
  return {
    position: `${TRAVELLER_MARKER} position (generated)
${path}var c = lmlAt(d);
[c[0], c[1]];`,
    rotation: `${TRAVELLER_MARKER} rotation (generated)
${path}var w = Math.max(total * 0.004, 0.5);
var a = lmlAt(Math.max(0, d - w)), b = lmlAt(Math.min(total, d + w));
var r = value;
if (effect(${JSON.stringify(TRAVELLER_EFFECTS.rotate)})(1).value > 0 && Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) > 0.0001) {
  r = value + Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
}
r;`,
    opacity: `${TRAVELLER_MARKER} opacity (generated)
${path}var o = value;
if (first < 0) o = 0;
o;`
  };
}

/**
 * The start of an expression that walks a route as it is drawn on screen in this frame: the same
 * polyline as routePathExpression builds (hidden points collapse onto visible neighbours, the whole
 * line on one world copy), in comp pixels as `line`, with its running length `run`, its length `total`,
 * `first` (the first visible point, -1 when all are hidden) and `lmlAt(d)`, the comp point at a
 * distance along it. Trim Paths counts along the route layer's path the same way. With fromComp on,
 * `lmlFromComp` turns a comp point into the layer's own space as well.
 */
export function routeRunSource(points: number[][], options: { fromComp?: boolean } = {}): string {
  const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;
  const line = withContinuousLongitudes(points);
  const data = JSON.stringify(line.map((p) => (p.length > 3 ? [round(p[0], 6), round(p[1], 6), round(p[2] ?? 0, 1), round(p[3], 1)] : [round(p[0], 6), round(p[1], 6), round(p[2] ?? 0, 1)])));
  return `var map = effect(${JSON.stringify(TRAVELLER_EFFECTS.map)})(1);
${projectionPrelude()}${compTransformSource({ fromComp: options.fromComp })}var pts = ${data};
var ref = ${num(referenceOf(line))};
var projected = [], first = -1, i = 0;
for (i = 0; i < pts.length; i++) {
  projected.push(lmlProject(pts[i][0], pts[i][1], pts[i][2] + lmlGround(pts[i][3]), ref));
  if (first < 0 && projected[i].visible) first = i;
}
var line = [], run = [0], last = null, p = null;
for (i = 0; i < pts.length; i++) {
  if (first < 0) {
    p = projected[0];
  } else if (projected[i].visible) {
    p = projected[i];
  } else if (last === null) {
    p = projected[first];
  } else {
    p = null;
  }
  if (p) last = lmlToComp([p.x, p.y]);
  line.push(last);
  if (i > 0) run.push(run[i - 1] + Math.sqrt((line[i][0] - line[i - 1][0]) * (line[i][0] - line[i - 1][0]) + (line[i][1] - line[i - 1][1]) * (line[i][1] - line[i - 1][1])));
}
var total = run[run.length - 1];
function lmlAt(d) {
  if (d <= 0 || total <= 0) return line[0];
  if (d >= total) return line[line.length - 1];
  var lo = 0, hi = run.length - 1, mid = 0;
  while (hi - lo > 1) {
    mid = Math.floor((lo + hi) / 2);
    if (run[mid] <= d) lo = mid;
    else hi = mid;
  }
  var span = run[hi] - run[lo], t = 0;
  if (span > 0) t = (d - run[lo]) / span;
  return [line[lo][0] + (line[hi][0] - line[lo][0]) * t, line[lo][1] + (line[hi][1] - line[lo][1]) * t];
}
`;
}
