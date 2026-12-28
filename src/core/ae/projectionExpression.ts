// Shared After Effects expression code: the camera projection of core/camera/camera.ts and
// core/camera/globe.ts, for pins, labels and routes. The snippet expects `map` (the map layer, reached
// through a Layer Control effect) and defines:
//
//   lmlView                         the camera controls at the current time (with the terrain's
//                                   height and ground level, 0 on maps without 3D terrain)
//   lmlGround(elevation)            metres above the map's ground level, as the terrain shows them
//   lmlProject(lat, lng, altitude, ref)  -> { x, y, w, visible, k } in map comp pixels
//
// On the flat map a point is drawn on the world copy nearest the camera's centre. With `ref` (a
// longitude) the copy is chosen for `ref` instead, so every point of a line given the same `ref` lands
// on the same copy and a line across ±180 stays in one piece (see lineReferenceLongitude).
//
// k is the map scale at the point relative to the view centre (1 at the centre of a flat, unpitched
// view). The map layer's "Globe" checkbox selects MapLibre's globe projection; maps without it are
// Mercator.
//
// Every generated expression is ES3, so it runs in both of After Effects' expression engines: the
// JavaScript engine and the Legacy ExtendScript engine, which many project templates still use. That
// means var and function (no const, let or arrow functions), no template literals, no array methods
// such as map or findIndex, no Math functions newer than ES3, and no chained conditional operators
// (ExtendScript evaluates them wrongly). tools/check-expressions.js runs every generator's output in
// an ES3 engine to keep it that way.

import { DEFAULT_FOV_RAD } from "../camera/camera.ts";
import { EARTH_RADIUS_M, GLOBE_TO_MERCATOR } from "../camera/globe.ts";
import { MAX_LATITUDE, TILE_SIZE } from "../geo/mercator.ts";

export const MAP_CONTROL_NAMES = {
  latitude: "Latitude",
  longitude: "Longitude",
  zoom: "Zoom",
  bearing: "Bearing",
  pitch: "Pitch",
  globe: "Globe",
  /** 3D terrain: how much the elevation is exaggerated (0 for a flat map). */
  terrainHeight: "Terrain Height",
  /** 3D terrain: the elevation in metres the camera counts from (the map centre's ground). */
  groundLevel: "Ground Level"
} as const;

function num(value: number): string {
  return Number.isFinite(value) ? String(value) : "0";
}

const q = JSON.stringify;

/**
 * lmlFround(x): Math.fround (float32 rounding, ties to even) for engines without it. Slider Controls
 * store float32, and pins compare a slider with the float32 value of their exact coordinates.
 */
export function froundSource(): string {
  return `function lmlFround(x) {
  if (x !== x || x === 0 || x === Infinity || x === -Infinity) return x;
  var a = Math.abs(x), e = Math.floor(Math.log(a) / Math.LN2);
  if (Math.pow(2, e) > a) e -= 1;
  if (Math.pow(2, e + 1) <= a) e += 1;
  if (e < -126) e = -126;
  var step = Math.pow(2, e - 23), m = a / step, r = Math.floor(m), d = m - r;
  if (d > 0.5 || (d === 0.5 && r % 2 === 1)) r += 1;
  var y = r * step;
  if (y > 3.4028234663852886e38) y = Infinity;
  return x < 0 ? -y : y;
}
`;
}

/**
 * lmlToComp(p) and lmlFromComp(p): the map layer's toComp and this layer's fromComp, as plain maths.
 *
 * Both are measured once per frame instead of being asked of After Effects for every point of a route
 * of points on every frame. Both transforms are affine while the layers are 2D, so each one is
 * measured once per frame from three points and then applied with two multiplications and two
 * additions. A fourth point checks the transform really is affine (a 3D layer has perspective, which
 * is not); when it is not, the calls go to After Effects as before.
 */
export function compTransformSource(options: { fromComp?: boolean } = {}): string {
  const own = options.fromComp === false ? "" : `var lmlOwnT = lmlAffine(function (p) { return fromComp(p); });
function lmlFromComp(p) {
  if (!lmlOwnT[6]) return fromComp(p);
  return [lmlOwnT[0] + p[0] * lmlOwnT[2] + p[1] * lmlOwnT[4], lmlOwnT[1] + p[0] * lmlOwnT[3] + p[1] * lmlOwnT[5]];
}
var lmlComb = (lmlMapT[6] && lmlOwnT[6]) ? [
  lmlOwnT[0] + lmlMapT[0] * lmlOwnT[2] + lmlMapT[1] * lmlOwnT[4],
  lmlOwnT[1] + lmlMapT[0] * lmlOwnT[3] + lmlMapT[1] * lmlOwnT[5],
  lmlMapT[2] * lmlOwnT[2] + lmlMapT[3] * lmlOwnT[4],
  lmlMapT[2] * lmlOwnT[3] + lmlMapT[3] * lmlOwnT[5],
  lmlMapT[4] * lmlOwnT[2] + lmlMapT[5] * lmlOwnT[4],
  lmlMapT[4] * lmlOwnT[3] + lmlMapT[5] * lmlOwnT[5]
] : null;
`;
  return `function lmlAffine(f) {
  var o = f([0, 0]), x = f([1, 0]), y = f([0, 1]), c = f([1, 1]);
  var t = [o[0], o[1], x[0] - o[0], x[1] - o[1], y[0] - o[0], y[1] - o[1], 1];
  if (Math.abs(t[0] + t[2] + t[4] - c[0]) > 1e-6 || Math.abs(t[1] + t[3] + t[5] - c[1]) > 1e-6) t[6] = 0;
  return t;
}
var lmlMapT = lmlAffine(function (p) { return map.toComp(p); });
function lmlToComp(p) {
  if (!lmlMapT[6]) return map.toComp(p);
  return [lmlMapT[0] + p[0] * lmlMapT[2] + p[1] * lmlMapT[4], lmlMapT[1] + p[0] * lmlMapT[3] + p[1] * lmlMapT[5]];
}
${own}`;
}

export function projectionPrelude(): string {
  const control = (name: string) => `map.effect(${q(name)})(1).value`;
  return `var lmlView = (function () {
  var globe = 0;
  var height = 0, ground = 0;
  try { globe = ${control(MAP_CONTROL_NAMES.globe)} ? 1 : 0; } catch (err) { globe = 0; }
  try { height = ${control(MAP_CONTROL_NAMES.terrainHeight)}; } catch (err2) { height = 0; }
  try { ground = ${control(MAP_CONTROL_NAMES.groundLevel)}; } catch (err3) { ground = 0; }
  return { lat: ${control(MAP_CONTROL_NAMES.latitude)}, lng: ${control(MAP_CONTROL_NAMES.longitude)}, zoom: ${control(MAP_CONTROL_NAMES.zoom)}, bearing: ${control(MAP_CONTROL_NAMES.bearing)}, pitch: ${control(MAP_CONTROL_NAMES.pitch)}, globe: globe, height: height, ground: ground };
})();
function lmlGround(elevation) {
  return ((elevation || 0) - lmlView.ground) * lmlView.height;
}
var lmlC = (function () {
  var DEG = Math.PI / 180, MAXLAT = ${num(MAX_LATITUDE)}, EARTH = ${num(EARTH_RADIUS_M)};
  var v = lmlView, W = map.source.width, H = map.source.height, D = H / 2 / ${num(Math.tan(DEFAULT_FOV_RAD / 2))};
  var size = ${num(TILE_SIZE)} * Math.pow(2, v.zoom);
  var t = 0;
  if (v.globe) t = Math.max(0, Math.min(1, (${num(GLOBE_TO_MERCATOR.to)} - v.zoom) / ${num(GLOBE_TO_MERCATOR.to - GLOBE_TO_MERCATOR.from)}));
  var b = v.bearing * DEG, p = v.pitch * DEG;
  var cb = Math.cos(b), sb = Math.sin(b), cp = Math.cos(p), sp = Math.sin(p);
  var cLat = Math.cos(v.lat * DEG), sLat = Math.sin(v.lat * DEG);
  var r = t > 0 ? size / (2 * Math.PI) / cLat : 0;
  var cl = t > 0 ? Math.cos(-v.lng * DEG) : 1, sl = t > 0 ? Math.sin(-v.lng * DEG) : 0;
  return {
    DEG: DEG, MAXLAT: MAXLAT, EARTH: EARTH,
    W2: W / 2, H2: H / 2, D: D, size: size, t: t,
    cb: cb, sb: sb, cp: cp, sp: sp, cLat: cLat, sLat: sLat,
    vx: lmlMercX(v.lng), vy: lmlMercY(v.lat, MAXLAT),
    altK: size / (2 * Math.PI * EARTH * cLat),
    r: r, cl: cl, sl: sl, cy: -r * sp, cz: -r * cp - D
  };
})();
function lmlProject(lat, lng, altitude, ref) {
  var v = lmlView, c = lmlC, alt = altitude || 0;
  var fx = 0, fy = 0, fw = 1, gx = 0, gy = 0, gw = 1, gVisible = true;
  if (c.t < 1) {
    var anchor = lng;
    if (typeof ref === "number") anchor = ref;
    var near = lng + 360 * Math.round((v.lng - anchor) / 360);
    var dx = (lmlMercX(near) - c.vx) * c.size, dy = (lmlMercY(lat, c.MAXLAT) - c.vy) * c.size;
    var xr = c.cb * dx + c.sb * dy, yr = -c.sb * dx + c.cb * dy;
    var h = alt ? alt * c.altK : 0;
    fw = c.D - yr * c.sp - h * c.cp;
    fx = c.D * xr;
    fy = c.D * (yr * c.cp - h * c.sp);
  }
  if (c.t > 0) {
    var lift = c.r * (1 + alt / c.EARTH);
    var laR = lat * c.DEG, lnR = lng * c.DEG, cP = Math.cos(laR);
    var x = Math.sin(lnR) * cP * lift, y = Math.sin(laR) * lift, z = Math.cos(lnR) * cP * lift, s = 0;
    s = c.cl * x + c.sl * z; z = -c.sl * x + c.cl * z; x = s;
    s = c.cLat * y - c.sLat * z; z = c.sLat * y + c.cLat * z; y = s;
    z -= c.r;
    s = c.cb * x - c.sb * y; y = c.sb * x + c.cb * y; x = s;
    s = c.cp * y + c.sp * z; z = -c.sp * y + c.cp * z; y = s;
    z -= c.D;
    if (alt <= 0) {
      gVisible = -x * x - (y - c.cy) * y - (z - c.cz) * z > 0;
    } else {
      var u = Math.max(0, Math.min(1, (c.cy * y + c.cz * z) / (x * x + y * y + z * z)));
      gVisible = (u * x) * (u * x) + (u * y - c.cy) * (u * y - c.cy) + (u * z - c.cz) * (u * z - c.cz) >= c.r * c.r;
    }
    gx = c.D * x; gy = -c.D * y; gw = -z;
  }
  var px = fx + (gx - fx) * c.t, py = fy + (gy - fy) * c.t, w = fw + (gw - fw) * c.t;
  var scaleAtPoint = 1 + (Math.cos(lat * c.DEG) / c.cLat - 1) * c.t;
  return { x: c.W2 + px / w, y: c.H2 + py / w, w: w, visible: w > 1e-6 && (c.t === 0 || gVisible), k: c.D / w * scaleAtPoint };
}
function lmlMercX(lon) {
  return (180 + lon) / 360;
}
function lmlMercY(la, maxLat) {
  var c = Math.max(-maxLat, Math.min(maxLat, la));
  return (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + c * (Math.PI / 180) / 2))) / 360;
}
`;
}
