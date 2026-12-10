(function () {
'use strict';
var D = window.DriftEngine, LAD = D.LADDER, TB = D.TIMBRES, PK = D.PKEYS, ACC = D.ACCENTS;
var W = 5700, H = 5700;
function $(id) { return document.getElementById(id); }
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
var KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
var ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
var PLAB = { bright: 'Brightness', density: 'Note density', space: 'Space', tension: 'Tension', air: 'Air', depth: 'Depth', shimmer: 'Shimmer', motion: 'Chord motion', grit: 'Dust', register: 'Pitch height' };
var TLAB = { bell: 'Bell', pluck: 'Pluck', glass: 'Glass', breath: 'Breath', drop: 'Drip' };
var KLAB = { chime: 'Chimes', chirp: 'Bird chirps', wood: 'Wood knocks', bubble: 'Bubbles', drip: 'Water drips', gust: 'Wind gusts', swell: 'Low swells', thump: 'Deep thumps', sparkle: 'Sparkles', farbell: 'Far-off bells', call: 'Distant calls' };
var PITCHED = { chime: 1, chirp: 1, wood: 1, bubble: 1, drip: 1, sparkle: 1, call: 1 };
var SHOW = ['bright', 'density', 'space', 'tension', 'air', 'depth', 'shimmer', 'grit'];
var DPK = ['bright', 'density', 'space', 'tension', 'air', 'depth', 'shimmer'];
var COLORS = ['#e9b872', '#a6d46f', '#46a883', '#7a6ad8', '#9adcf5', '#4fb0e0', '#d08a62', '#9aa84a', '#e58fb4', '#c9c27a'];
var LS = 'drift-world-v6', WVER = 6;
// Three layers share one footprint, top to bottom. On every layer the zones are separate areas joined only by their exits.
var LAYERS = [
  { id: 'summit', name: 'Summit', blurb: 'the mountain', tint: '#bfe3ff', full: false },
  { id: 'surface', name: 'Surface', blurb: 'the open land', tint: '#f0c987', full: false },
  { id: 'depths', name: 'Depths', blurb: 'caves, ruins and the deep sea', tint: '#b79cff', full: false }
];
function layerIdx(id) { for (var i = 0; i < LAYERS.length; i++) if (LAYERS[i].id === id) return i; return 1; }
function layerDef(id) { return LAYERS[layerIdx(id)]; }
function validLayer(id, dflt) { for (var i = 0; i < LAYERS.length; i++) if (LAYERS[i].id === id) return id; return dflt; }
function zlayer(z) { return validLayer(z.layer, 'surface'); }
function hslOf(hex) {
  var c = rgb(hex), r = c[0] / 255, g = c[1] / 255, b = c[2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
  if (d > 0) { s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
  return [h, s, l];
}
function hexOf(h, s, l) {
  h = ((h % 360) + 360) % 360;
  function f(n) { var k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }
  return '#' + [f(0), f(8), f(4)].map(function (v) { return (v < 16 ? '0' : '') + v.toString(16); }).join('');
}
// each sub-area gets a colour of its own: the zone's colour turned around the colour wheel, and lighter
function subColor(hex, j) {
  var c = hslOf(hex), step = Math.floor(j / 2) + 1, dir = j % 2 ? -1 : 1;
  return hexOf(c[0] + dir * (16 + 14 * step), clamp(c[1] + 0.06, 0.3, 0.92), clamp(c[2] + 0.13 + 0.03 * (j % 3), 0.46, 0.8));
}
var SPEEDS = { stroll: 72, walk: 135, run: 270, warp: 0 };
var FOLLOW_W = 1000;

// ------------------------------------------------------------ world data
function fixAcc(a) {
  a = a && typeof a === 'object' ? a : {};
  return {
    k: ACC.indexOf(a.k) >= 0 ? a.k : 'chime',
    rate: clamp(+a.rate || 0.06, 0.005, 0.5),
    reg: clamp(a.reg == null ? 0.6 : +a.reg || 0, 0, 1),
    wet: clamp(a.wet == null ? 0.4 : +a.wet || 0, 0, 1),
    lvl: clamp(a.lvl == null ? 1 : +a.lvl || 0, 0, 1.5)
  };
}
function fixWorld(w) {
  w.key = ((w.key == null ? 2 : w.key | 0) % 12 + 12) % 12;
  w.tau = clamp(+w.tau || 3, 0.5, 14);
  w.width = W; w.height = H;
  w.mix = Object.assign({ pad: 1, drone: 1, air: 1, notes: 1, accents: 1, grit: 1 }, w.mix || {});
  var seen = {};
  function uid(id) { id = String(id); var base = id, n = 2; while (seen[id]) id = base + '_' + (n++); seen[id] = 1; return id; }
  w.zones = w.zones.filter(function (z) { return z && typeof z === 'object'; }).map(function (z, i) {
    z.id = uid(z.id || 'z' + i);
    z.name = String(z.name || 'Zone ' + (i + 1)).slice(0, 40);
    z.x = clamp(+z.x || 0, 0, W); z.y = clamp(+z.y || 0, 0, H);
    z.core = clamp(+z.core || 140, 20, 260); z.r = clamp(+z.r || 250, 60, 400);
    z.rad = clamp(+z.rad || 200, 100, 320);
    if (z.seed != null) z.seed = clamp(Math.round(+z.seed) || 0, 0, 9999); else delete z.seed;
    if (z.irr != null) z.irr = clamp(+z.irr, 0, 1.5); if (!(z.irr >= 0)) delete z.irr;
    z.layer = zlayer(z);
    z.color = /^#[0-9a-f]{6}$/i.test(z.color) ? z.color : COLORS[i % COLORS.length];
    z.p = Object.assign({}, D.DEFAULT_P, z.p || {});
    z.timbre = Object.assign({ bell: 0, pluck: 0, glass: 0, breath: 0, drop: 0 }, z.timbre || {});
    z.subs = (Array.isArray(z.subs) ? z.subs : []).filter(function (s) { return s && typeof s === 'object'; }).slice(0, 12).map(function (s, j) {
      s.id = uid(s.id || z.id + '-' + (j + 1));
      s.name = String(s.name || 'Sub-area ' + (j + 1)).slice(0, 40);
      s.x = clamp(+s.x || z.x, 0, W); s.y = clamp(+s.y || z.y, 0, H);
      s.core = clamp(+s.core || 45, 8, 140); s.r = clamp(+s.r || 120, 30, 300);
      var dp = {}; DPK.forEach(function (k) { var v = s.dp ? +s.dp[k] : 0; if (v) dp[k] = clamp(v, -0.4, 0.4); }); s.dp = dp;
      s.acc = (Array.isArray(s.acc) ? s.acc : []).slice(0, 8).map(fixAcc);
      s.color = /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : subColor(z.color, j);
      return s;
    });
    return z;
  });
  D.fitShapes(w);      // zones that have no shape seed yet get one that keeps them clear of their neighbours
  var zid = {}; w.zones.forEach(function (z) { zid[z.id] = z; });
  var deg = {}, pairs = {};
  delete w.portals; delete w.tunnels;
  w.exits = (Array.isArray(w.exits) ? w.exits : []).filter(function (e) { return e && typeof e === 'object' && zid[e.a] && zid[e.b] && e.a !== e.b; }).slice(0, 60).filter(function (e) {
    var key = [e.a, e.b].sort().join('|');
    var one = e.oneWay === true;
    if (pairs[key] || (!one && ((deg[e.a] || 0) >= 3 || (deg[e.b] || 0) >= 3))) return false;    // one exit per pair, at most three two-way exits per zone
    pairs[key] = 1; if (!one) { deg[e.a] = (deg[e.a] || 0) + 1; deg[e.b] = (deg[e.b] || 0) + 1; } return true;
  }).map(function (e, i) {
    var A = zid[e.a], B = zid[e.b];
    e.id = uid(e.id || 'exit' + i); e.name = String(e.name || 'Passage').slice(0, 40); e.w = clamp(+e.w || 120, 56, 260);
    if (e.seed == null && e.w === 120) e.w = D.defaultExitWidth(e.id);      // passages saved before they had a shape: give them their own width
    if (e.seed != null) e.seed = clamp(Math.round(+e.seed) || 0, 0, 9999); else delete e.seed;
    if (e.style != null) e.style = clamp(Math.round(+e.style) || 0, 0, 5); else delete e.style;
    if (e.bend != null) e.bend = clamp(+e.bend, 0, 1.5); if (!(e.bend >= 0)) delete e.bend;
    if (e.oneWay === true) e.oneWay = true; else delete e.oneWay;      // a one-way exit can only be used from zone a to zone b
    if (e.trail === true && zlayer(A) !== zlayer(B) && e.oneWay !== true) e.trail = true; else delete e.trail;      // a trail is a path between two layers that is only walked, never a teleport; a one-way drop stays a stairway
    if (zlayer(A) !== zlayer(B)) { e.x = clamp(isFinite(+e.x) && e.x != null ? +e.x : (A.x + B.x) / 2, 0, W); e.y = clamp(isFinite(+e.y) && e.y != null ? +e.y : (A.y + B.y) / 2, 0, H); } else { delete e.x; delete e.y; }
    return e;
  });
  D.fitPaths(w);      // passages with no shape seed yet get one that keeps them clear of other zones and passages (and puts each trail's switch point where its path says)
  return w;
}
function isOldDefaultLayout(o) {      // a saved world whose areas still sit exactly where the first layout put them was never rearranged: it moves to the roomier layout
  D.defaultWorld(); var old = D.oldLayout || {}, n = 0;
  if (o.zones.length !== 24) return false;
  return o.zones.every(function (z) { var p = old[z.id]; if (!p) return false; n++; return Math.abs(z.x - p[0]) < 1.5 && Math.abs(z.y - p[1]) < 1.5; }) && n === 24;
}
// a world saved before the layer trails existed (every area where the stairway layout put it): the four areas the trails needed room for move, and each stairway between layers becomes a trail; everything else stays as edited
function isPreTrailLayout(o) {
  D.defaultWorld(); var pv = D.prevLayout || {};
  if (o.zones.length !== 24 || (o.exits || []).some(function (e) { return e && e.trail; })) return false;
  return o.zones.every(function (z) { var p = pv[z.id]; return p && Math.abs(z.x - p[0]) < 1.5 && Math.abs(z.y - p[1]) < 1.5; });
}
function upgradeToTrails(o) {
  var dw = D.defaultWorld(), dz = {}; dw.zones.forEach(function (z) { dz[z.id] = z; });
  o.zones.forEach(function (z) { var d = dz[z.id]; if (!d) return; var dx = d.x - z.x, dy = d.y - z.y; if (!dx && !dy) return; z.x = d.x; z.y = d.y; (z.subs || []).forEach(function (s) { s.x += dx; s.y += dy; }); });
  dw.exits.forEach(function (d) {
    if (!d.trail) return;
    var k = (o.exits || []).findIndex(function (e) { return e && ((e.a === d.a && e.b === d.b) || (e.a === d.b && e.b === d.a)); });
    var copy = JSON.parse(JSON.stringify(d)); if (k >= 0) o.exits[k] = copy; else (o.exits = o.exits || []).push(copy);
  });
  (o.exits || []).forEach(function (e) { if (e && !e.trail) delete e.seed; });      // every path settles into the new layout
  return o;
}
// a world saved by the short-lived transition-layer version goes back to the example
function loadWorld() {
  try {
    var raw = localStorage.getItem(LS);
    if (raw) { var o = JSON.parse(raw); if (o && o.ver === WVER && Array.isArray(o.zones) && o.zones.length) { if (isOldDefaultLayout(o) || o.zones.some(function (z) { return z.layer === 'slope' || z.layer === 'descent'; })) return fixWorld(D.defaultWorld()); if (isPreTrailLayout(o)) return fixWorld(upgradeToTrails(o)); return fixWorld(o); } }
  } catch (e) { /* storage unavailable */ }
  return fixWorld(D.defaultWorld());
}
var world = loadWorld(), saveT = null;
function saveSoon() {
  dirtyTerrain(); buildLegendSoon();
  clearTimeout(saveT);
  saveT = setTimeout(function () { try { world.ver = WVER; localStorage.setItem(LS, JSON.stringify(world)); } catch (e) { /* ignore */ } }, 400);
}

// ------------------------------------------------------------ state
var eng = null, running = false, dl = null, lite = true, baked = false, bankCache = null, devRate = false;
var player = { x: 1150, y: 830, tx: 1150, ty: 830, go: false, layer: 'surface', route: null, stuck: 0 };
var speedKey = 'stroll', tour = { on: false, mode: 'subs', stops: [], i: 0, state: 'walk', wait: 0 };
var selId = world.zones[0].id, subSelId = null, editDrag = false, dragZone = null, dragSub = null, dragLast = null, down = false;
var ripples = [], pulses = [], trail = [], dragStair = null;
var view = { w: FOLLOW_W, s: 0.4845, prevS: 0.4845, free: false }, cam = { x: 1150, y: 830 };     // s is the zoom slider: 0 shows the whole map, 1 is closest

function rgb(hex) { var n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
function status(t) { $('status').textContent = t; }

function curWeights() {
  if (eng && eng.started) return eng.ws;
  var raw = D.weightsAt(world, player.x, player.y, player.layer), o = {};
  world.zones.forEach(function (z, i) { o[z.id] = raw[i]; });
  return o;
}
function curSubs() {
  if (eng && eng.started) return eng.eff;
  var w = curWeights(), o = {};
  world.zones.forEach(function (z) { z.subs.forEach(function (s) { o[s.id] = D.subPresence(s, player.x, player.y) * (w[z.id] || 0); }); });
  return o;
}
function activeSubs(min) {
  var e = curSubs(), out = [];
  world.zones.forEach(function (z) { z.subs.forEach(function (s) { var v = e[s.id] || 0; if (v >= min) out.push({ s: s, z: z, v: v }); }); });
  return out.sort(function (a, b) { return b.v - a.v; });
}
function findSub(id) {
  for (var i = 0; i < world.zones.length; i++) {
    var ss = world.zones[i].subs;
    for (var j = 0; j < ss.length; j++) if (ss[j].id === id) return { s: ss[j], z: world.zones[i] };
  }
  return null;
}
function rawState(w) {
  var p = {}, t = {}, s = 0;
  PK.forEach(function (k) { p[k] = 0; }); TB.forEach(function (k) { t[k] = 0; });
  world.zones.forEach(function (z) {
    var x = w[z.id] || 0, ts = 0; s += x;
    PK.forEach(function (k) { p[k] += x * z.p[k]; });
    TB.forEach(function (k) { ts += z.timbre[k] || 0; });
    TB.forEach(function (k) { t[k] += x * (ts > 0 ? (z.timbre[k] || 0) / ts : 0.2); });
  });
  if (s > 0) { PK.forEach(function (k) { p[k] /= s; }); TB.forEach(function (k) { t[k] /= s; }); }
  return { params: p, timbre: t, chord: null };
}
function modeText(m) {
  m = clamp(m, 0, 5);
  var lo = Math.floor(m), hi = Math.min(5, lo + 1), f = m - lo;
  if (f < 0.12) return LAD[lo].name;
  if (f > 0.88) return LAD[hi].name;
  return LAD[lo].name + ' → ' + LAD[hi].name;
}
function dominant(w) {
  var best = world.zones[0], bw = -1;
  world.zones.forEach(function (z) { var x = w[z.id] || 0; if (x > bw) { bw = x; best = z; } });
  return best;
}
function soundNames(s) {
  var seen = {}, out = [];
  s.acc.forEach(function (a) { if (!seen[a.k]) { seen[a.k] = 1; out.push(KLAB[a.k].toLowerCase()); } });
  return out.join(', ');
}

// ------------------------------------------------------------ info panel

// ------------------------------------------------------------ the map: every zone is an area, and exits are the only way between areas
function zonesOn(layer) { return world.zones.filter(function (z) { return zlayer(z) === layer; }); }
function zrad(z) { return z.rad || 200; }
function zById(id) { for (var i = 0; i < world.zones.length; i++) if (world.zones[i].id === id) return world.zones[i]; return null; }
function zidx(id) { for (var i = 0; i < world.zones.length; i++) if (world.zones[i].id === id) return i; return -1; }
function crossExit(e) { var A = zById(e.a), B = zById(e.b); return !!(A && B && zlayer(A) !== zlayer(B)); }
function fixExitPos(e) {
  var A = zById(e.a), B = zById(e.b); if (!A || !B) return;
  if (zlayer(A) !== zlayer(B)) { if (e.x == null || e.y == null) { e.x = Math.round((A.x + B.x) / 2); e.y = Math.round((A.y + B.y) / 2); } }
  else { delete e.x; delete e.y; delete e.trail; }
}
// each zone area has its own lumpy outline (the shape comes from the engine, so the sound follows exactly the same edge)
function zR(z, a) { return D.shapeR(z, a); }
function zRto(z, x, y) { return D.shapeR(z, Math.atan2(y - z.y, x - z.x)); }
function discSD(z, x, y) { var dx = x - z.x, dy = y - z.y; return zR(z, Math.atan2(dy, dx)) - Math.sqrt(dx * dx + dy * dy); }
function segNear(px, py, ax, ay, bx, by) {
  var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0, qx = ax + dx * t, qy = ay + dy * t;
  return { d: Math.hypot(px - qx, py - qy), x: qx, y: qy, t: t };
}
// passages on one layer: [{e, A, B}]
// a trail between two layers shows up here once on each layer, for its own half only (s0..s1 is that half's stretch of the path)
function corrList(layer) {
  var out = [], k, e, A, B, g, rg;
  for (k = 0; k < world.exits.length; k++) {
    e = world.exits[k]; A = zById(e.a); B = zById(e.b); if (!A || !B) continue;
    if (zlayer(A) === layer && zlayer(B) === layer) out.push({ e: e, A: A, B: B, g: D.exitGeomZ(A, B, e) });
    else if (e.trail === true && (zlayer(A) === layer || zlayer(B) === layer) && zlayer(A) !== zlayer(B)) { g = D.exitGeomZ(A, B, e); rg = D.trailRange(A, e, g, layer); out.push({ e: e, A: A, B: B, g: g, s0: rg[0], s1: rg[1] }); }
  }
  return out;
}
function corrNear(c, x, y) { return c.s0 == null ? D.pathNear(c.g, x, y) : D.pathNear(c.g, x, y, c.s0, c.s1); }
function stairsOn(layer) {
  return world.exits.filter(function (e) { if (e.trail === true) D.exitGeom(world, e); if (e.x == null) return false; var A = zById(e.a), B = zById(e.b); return A && B && (zlayer(A) === layer || zlayer(B) === layer) && zlayer(A) !== zlayer(B); });
}
function stairFar(e, layer) { var A = zById(e.a), B = zById(e.b); return zlayer(A) === layer ? B : A; }   // the zone at the other end of a stairway
// how far inside the walkable ground of a layer a point is (negative = outside)
function footSD(layer, x, y) {
  var best = -1e4, i, z, s, cl = corrList(layer), q;
  for (i = 0; i < world.zones.length; i++) { z = world.zones[i]; if (zlayer(z) !== layer) continue; s = discSD(z, x, y); if (s > best) best = s; }
  for (i = 0; i < cl.length; i++) { q = corrNear(cl[i], x, y); s = D.exitWidthAt(cl[i].g, q.s) / 2 - q.d; if (s > best) best = s; }
  return best;
}
function clampToLayer(layer, x, y) {
  x = clamp(x, 0, W); y = clamp(y, 0, H);
  if (footSD(layer, x, y) >= 0) return { x: x, y: y };
  var bd = 1e18, bx = x, by = y, i, z, dx, dy, d, R, q, dd, cl = corrList(layer);
  for (i = 0; i < world.zones.length; i++) {
    z = world.zones[i]; if (zlayer(z) !== layer) continue;
    dx = x - z.x; dy = y - z.y; d = Math.sqrt(dx * dx + dy * dy); if (d < 1e-6) continue;
    R = zR(z, Math.atan2(dy, dx)) - 2; dd = d - R;
    if (dd < bd) { bd = dd; bx = z.x + dx / d * R; by = z.y + dy / d * R; }
  }
  for (i = 0; i < cl.length; i++) {
    q = corrNear(cl[i], x, y); if (q.d < 1e-6) continue;
    var hw = D.exitWidthAt(cl[i].g, q.s) / 2 - 2;
    dd = q.d - hw;
    if (dd < bd) { bd = dd; bx = q.x + (x - q.x) / q.d * hw; by = q.y + (y - q.y) / q.d * hw; }
  }
  return { x: clamp(bx, 0, W), y: clamp(by, 0, H) };
}

// the zone you are standing in (or nearest to) on a layer
function ownIdx(x, y, layer) {
  var bi = -1, br = 1e18, i, z, r;
  for (i = 0; i < world.zones.length; i++) { z = world.zones[i]; if (zlayer(z) !== layer) continue; r = Math.hypot(x - z.x, y - z.y) / zRto(z, x, y); if (r < br) { br = r; bi = i; } }
  if (br > 1) {      // out on one half of a trail between layers: you count as standing in the zone that half leaves from
    var cl = corrList(layer), bd = 1e18, c, q, k;
    for (k = 0; k < cl.length; k++) { c = cl[k]; if (c.s0 == null) continue; q = corrNear(c, x, y); if (q.d < D.exitWidthAt(c.g, q.s) / 2 + 6 && q.d < bd) { bd = q.d; bi = zidx((zlayer(c.A) === layer ? c.A : c.B).id); } }
  }
  return bi;
}
function exitsOf(z) {      // every exit touching a zone; out is false for a one-way exit that only arrives here
  var out = [];
  world.exits.forEach(function (e) {
    var o = e.a === z.id ? zById(e.b) : e.b === z.id ? zById(e.a) : null;
    if (o) out.push({ e: e, z: o, out: !e.oneWay || e.a === z.id });
  });
  return out;
}
function twoWayCount(z) { return exitsOf(z).filter(function (o) { return !o.e.oneWay; }).length; }
function stairUsable(e, layer) {     // a one-way drop can only be taken from the side it starts on
  var A = zById(e.a); return !e.oneWay || (A && zlayer(A) === layer);
}
// shortest way between zones, over exits (a stairway counts a little extra)
function zonePaths(src) {
  var zs = world.zones, n = zs.length, dist = [], prev = [], prevE = [], done = [], i, it, u, bd;
  for (i = 0; i < n; i++) { dist.push(Infinity); prev.push(-1); prevE.push(null); done.push(false); }
  dist[src] = 0;
  for (it = 0; it < n; it++) {
    u = -1; bd = Infinity;
    for (i = 0; i < n; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; u = i; }
    if (u < 0) break; done[u] = true;
    exitsOf(zs[u]).forEach(function (o) {
      if (!o.out) return;
      var j = zidx(o.z.id), c = bd + Math.hypot(zs[u].x - zs[j].x, zs[u].y - zs[j].y) + (crossExit(o.e) ? 100 : 0);
      if (c < dist[j]) { dist[j] = c; prev[j] = u; prevE[j] = o.e; }
    });
  }
  return { dist: dist, prev: prev, prevE: prevE };
}
function hopList(s, t) {
  if (s === t) return [];
  var P = zonePaths(s), out = [], c = t;
  if (P.dist[t] === Infinity) return null;
  while (c !== s) { out.unshift({ from: P.prev[c], to: c, e: P.prevE[c] }); c = P.prev[c]; }
  return out;
}
function gatePt(z, toward, f) { var dx = toward.x - z.x, dy = toward.y - z.y, d = Math.hypot(dx, dy) || 1, R = zRto(z, toward.x, toward.y) * f; return { x: z.x + dx / d * R, y: z.y + dy / d * R }; }
// the way along a passage from zone A to zone B, as waypoints a short step apart (each carries its arc length s along the passage)
function pathWaypoints(e, A, B) {
  var g = D.exitGeom(world, e), out = [], s, p, fwd = e.a === A.id;
  if (!g) return [gatePt(A, B, 0.8), gatePt(B, A, 0.8)];
  var s0 = Math.max(0, g.sA - 30), s1 = Math.min(g.L, g.L - g.sB + 30);
  for (s = s0; s < s1; s += 34) { p = D.pathPt(g, s); out.push({ x: p.x, y: p.y, s: s }); }
  p = D.pathPt(g, s1); out.push({ x: p.x, y: p.y, s: s1 });
  if (e.trail === true && zlayer(A) !== zlayer(B)) {      // a trail between layers: the switch point sits in the middle of the way, where the two halves meet
    var k = 0; while (k < out.length && out[k].s < g.sM) k++;
    out.splice(k, 0, { x: e.x, y: e.y, s: g.sM, stair: e });
  }
  if (!fwd) out.reverse();
  return out;
}
function mouthPt(e, z) {         // just inside a zone, at the mouth of one of its passages
  var g = D.exitGeom(world, e); if (!g) return { x: z.x, y: z.y };
  var p = D.pathPt(g, e.a === z.id ? Math.max(0, g.sA - 40) : Math.min(g.L, g.L - g.sB + 40)); return { x: p.x, y: p.y };
}
// waypoints from where you stand to a spot on a layer: out of the zone by its exit, along the passage, in at the next zone, and so on
function routeTo(layer, x, y) {
  var s = ownIdx(player.x, player.y, player.layer), t = ownIdx(x, y, layer); if (s < 0 || t < 0) return null;
  var hops = hopList(s, t); if (!hops) return null;
  var wp = [], zs = world.zones;
  hops.forEach(function (h) {
    var A = zs[h.from], B = zs[h.to];
    if (zlayer(A) !== zlayer(B) && h.e.trail !== true) wp.push({ x: h.e.x, y: h.e.y, stair: h.e });
    else pathWaypoints(h.e, A, B).forEach(function (p) { wp.push(p); });
  });
  if (hops.length && (zlayer(zs[hops[0].from]) === zlayer(zs[hops[0].to]) || hops[0].e.trail === true) && wp.length) {   // already out in the passage: do not walk back to its gate
    var h0 = hops[0], A0 = zs[h0.from], g0 = D.exitGeom(world, h0.e), tr0 = h0.e.trail === true && zlayer(A0) !== zlayer(zs[h0.to]), rg0 = tr0 && g0 ? D.trailRange(A0, h0.e, g0, player.layer) : null;
    var q0 = g0 && (rg0 ? D.pathNear(g0, player.x, player.y, rg0[0], rg0[1]) : D.pathNear(g0, player.x, player.y));      // already out in the passage: skip the part of it behind you
    if (q0 && q0.d < D.exitWidthAt(g0, q0.s) / 2 + 6 && Math.hypot(player.x - A0.x, player.y - A0.y) > zRto(A0, player.x, player.y) * 0.8) {
      var pw = pathWaypoints(h0.e, A0, zs[h0.to]), fwd = h0.e.a === A0.id, k0 = 0;
      for (var pi = 0; pi < pw.length; pi++) if (!pw[pi].stair && (fwd ? pw[pi].s < q0.s + 10 : pw[pi].s > q0.s - 10)) k0 = pi + 1;      // a trail's switch point is never skipped: the way on goes through it
      wp.splice(0, k0);
    }
  }
  wp.push({ x: x, y: y });
  return { wp: wp, hops: hops };
}
function routeNote(r, z) {
  var names = r.hops.map(function (h) { return h.e.name; });
  return 'Walking to ' + z.name + (names.length ? ' by ' + (names.length > 3 ? names.length + ' passages' : names.join(', ')) : '') + '.';
}
function walkTo(layer, x, y) {
  var c = clampToLayer(layer, x, y), r = routeTo(layer, c.x, c.y);
  if (!r) { player.route = null; player.go = false; status('There is no way from here to there.'); return null; }
  player.route = r.wp; player.go = true; player.stuck = 0; return r;
}
function goTo(layer, x, y) {        // walk to a spot on any layer, through the exits on the way
  stopTour(); var r = walkTo(layer, x, y);
  if (r && r.hops.length) { var z = world.zones[ownIdx(x, y, layer)]; if (z) status(routeNote(r, z)); }
}
function goToZone(i) { var z = world.zones[i]; stopTour(); var r = walkTo(zlayer(z), z.x, z.y); if (r) status(routeNote(r, z)); }
function goLayer(layer) {           // to the nearest zone on that layer
  stopTour();
  var s = ownIdx(player.x, player.y, player.layer); if (s < 0) return;
  var P = zonePaths(s), best = -1, bc = Infinity;
  world.zones.forEach(function (z, i) { if (zlayer(z) === layer && P.dist[i] < bc) { bc = P.dist[i]; best = i; } });
  if (best < 0) { status('There is no way from here to the ' + layerDef(layer).name.toLowerCase() + '.'); return; }
  goToZone(best);
}
function walkToStair(e, layer) {    // walk to a stairway and take it
  stopTour();
  if (!stairUsable(e, layer)) { status(e.name + ' is one-way: you can drop down it, but not climb back.'); return; }
  var r = e.trail === true && crossExit(e) ? routeToTrailPoint(e, layer) : routeTo(layer, e.x, e.y);
  if (!r) { status('There is no way from here to that ' + (e.trail ? 'trail' : 'stairway') + '.'); return; }
  r.wp[r.wp.length - 1].stair = e; player.route = r.wp; player.go = true; player.stuck = 0;
  status(e.trail ? 'Walking up ' + e.name + ' to where it meets the ' + layerDef(zlayer(stairFar(e, layer))).name.toLowerCase() + ' half.' : 'Walking to ' + e.name + '.');
}
function routeToTrailPoint(e, layer) {      // out of the zone on this layer and along this layer's half of the trail, up to where the two halves meet
  var A = zById(e.a), B = zById(e.b), Zl = zlayer(A) === layer ? A : B, Zo = Zl === A ? B : A;
  var r = routeTo(layer, Zl.x, Zl.y); if (!r) return null;
  r.wp.pop();      // the zone centre it ended on
  var full = pathWaypoints(e, Zl, Zo), k = 0, fwd = e.a === Zl.id;
  while (k < full.length && !full[k].stair) k++;
  full = full.slice(0, k + 1);
  var g = D.exitGeom(world, e), rg = g && D.trailRange(A, e, g, layer), q = rg && D.pathNear(g, player.x, player.y, rg[0], rg[1]);
  if (q && player.layer === layer && q.d < D.exitWidthAt(g, q.s) / 2 + 6 && Math.hypot(player.x - Zl.x, player.y - Zl.y) > zRto(Zl, player.x, player.y) * 0.8) {      // already out on the half: only the part ahead
    r.wp = []; full = full.filter(function (w) { return w.stair || (fwd ? w.s > q.s + 10 : w.s < q.s - 10); });
  }
  r.wp = r.wp.concat(full);
  return r;
}
function useStair(e) {
  var A = zById(e.a), B = zById(e.b), far = zlayer(A) === player.layer ? B : A, from = layerDef(player.layer), dest = zlayer(far);
  player.layer = dest; player.x = e.x; player.y = e.y; trail.length = 0;
  ripples.push({ x: e.x, y: e.y, t0: performance.now(), dur: 1500, max: 120, c: rgb(layerDef(dest).tint) });
  setLayerUi(); status((e.trail ? 'Across ' : 'Through ') + e.name + ' from the ' + from.name.toLowerCase() + ' to ' + far.name + ' on the ' + layerDef(dest).name.toLowerCase() + '.');
}
function followRoute(dt) {
  var r = player.route;
  if (!r || !r.length) { player.route = null; player.go = false; return true; }
  var wp = r[0]; player.tx = wp.x; player.ty = wp.y;
  if (!moveToward(dt)) return false;
  if (Math.hypot(player.x - wp.x, player.y - wp.y) > 8) { player.route = null; player.go = false; status('Stopped: the way ahead is blocked.'); return true; }
  r.shift();
  if (wp.stair) useStair(wp.stair);
  if (!r.length) { player.route = null; player.go = false; return true; }
  player.go = true; return false;
}

// terrain: each layer is painted once into a small bitmap. Zone areas are coloured by zone and sub-area, passages blend the two zones they join.
var CELL = 8, TW = Math.ceil(W / CELL), TH = Math.ceil(H / CELL), terr = {};
function dirtyTerrain() { for (var k in terr) terr[k].dirty = true; }
function hnoise(ix, iy) { var n = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, y) {
  var ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, a = fx * fx * (3 - 2 * fx), b = fy * fy * (3 - 2 * fy);
  var n00 = hnoise(ix, iy), n10 = hnoise(ix + 1, iy), n01 = hnoise(ix, iy + 1), n11 = hnoise(ix + 1, iy + 1);
  return n00 + (n10 - n00) * a + (n01 - n00) * b + (n00 - n10 - n01 + n11) * a * b;
}
function buildTerrain(layerId) {
  var rec = terr[layerId] || (terr[layerId] = { cv: document.createElement('canvas'), dirty: true, t: 0 });
  var cvs = rec.cv; cvs.width = TW; cvs.height = TH;
  var g = cvs.getContext('2d'), img = g.createImageData(TW, TH), d = img.data;
  var zs = zonesOn(layerId), n = zs.length, cl = corrList(layerId), nc = cl.length, i, j, q, k;
  var zc = zs.map(function (z) { var c = rgb(z.color); return [c[0] * 0.74, c[1] * 0.74, c[2] * 0.74]; });
  var sc = zs.map(function (z) { return z.subs.map(function (s, si) { return rgb(s.color || subColor(z.color, si)); }); });
  var cbb = cl.map(function (c) { var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, m = c.g.w0 / 2 + 60; c.g.pts.forEach(function (p) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }); return [x0 - m, y0 - m, x1 + m, y1 + m]; });
  var cc = cl.map(function (c) { var a = rgb(c.A.color), b = rgb(c.B.color); return [a, b, Math.hypot(c.A.x - c.B.x, c.A.y - c.B.y)]; });
  var idx = new Int16Array(TW * TH).fill(-1), sidx = new Int16Array(TW * TH).fill(-1);
  for (j = 0; j < TH; j++) for (i = 0; i < TW; i++) {
    k = j * TW + i;
    var x = (i + 0.5) * CELL, y = (j + 0.5) * CELL, bz = -1, bs = -1e9, dx, dy, d2, R, lim, s;
    for (q = 0; q < n; q++) {
      dx = x - zs[q].x; dy = y - zs[q].y; d2 = dx * dx + dy * dy; R = zrad(zs[q]); lim = R * 1.5 + 12;
      if (d2 > lim * lim) continue;
      s = zR(zs[q], Math.atan2(dy, dx)) - Math.sqrt(d2); if (s > bs) { bs = s; bz = q; }
    }
    var bc = -1, cs = -1e9, ct = 0, sg;
    for (q = 0; q < nc; q++) {
      var bb = cbb[q]; if (x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue;
      sg = corrNear(cl[q], x, y); s = D.exitWidthAt(cl[q].g, sg.s) / 2 - sg.d; if (s > cs) { cs = s; bc = q; ct = clamp(sg.s / cl[q].g.L, 0, 1); }
    }
    var hs = Math.max(0, 32 - Math.abs(bs - cs)) / 32, un = Math.max(bs, cs) + hs * hs * 8;      // a smooth union, so a passage opens into its zone instead of meeting it at a corner
    var cov = clamp(un / 9 + 0.5, 0, 1); if (cov <= 0) continue;
    var r, gg, bb, nz = 0.5 * vnoise(x / 110, y / 110) + 0.3 * vnoise(x / 45, y / 45) + 0.2 * vnoise(x / 18, y / 18), sh;
    if (bz >= 0 && (bs >= 0 || bs > cs)) {
      idx[k] = bz; var c1 = zc[bz]; r = c1[0]; gg = c1[1]; bb = c1[2];
      var z1 = zs[bz], bp = 0, bj = -1;
      for (q = 0; q < z1.subs.length; q++) { var p = D.subPresence(z1.subs[q], x, y); if (p > bp) { bp = p; bj = q; } }
      if (bj >= 0 && bp > 0.3) {
        var sb = clamp((bp - 0.3) / 0.35, 0, 1); sb = sb * sb * (3 - 2 * sb) * 0.94; var csb = sc[bz][bj];
        r += (csb[0] * 0.95 - r) * sb; gg += (csb[1] * 0.95 - gg) * sb; bb += (csb[2] * 0.95 - bb) * sb;
        if (sb > 0.45) sidx[k] = bj;
      }
      sh = 0.82 + 0.5 * (nz - 0.5) + 0.1 * clamp(bs / 120, 0, 1);
      sh *= 0.7 + 0.3 * clamp(bs / 18, 0, 1);                       // darker rim around the area
    } else {
      var cu = cc[bc], f = ct * ct * (3 - 2 * ct);                   // the passage fades from one zone's colour to the other's, with a paler path through it
      r = (cu[0][0] * (1 - f) + cu[1][0] * f) * 0.66 + 62; gg = (cu[0][1] * (1 - f) + cu[1][1] * f) * 0.66 + 58; bb = (cu[0][2] * (1 - f) + cu[1][2] * f) * 0.66 + 48;
      sh = 0.84 + 0.4 * (nz - 0.5) + 0.12 * clamp(cs / (cl[bc].e.w / 2), 0, 1);
      sh *= 0.74 + 0.26 * clamp(cs / 14, 0, 1);
    }
    d[k * 4] = Math.min(255, r * sh); d[k * 4 + 1] = Math.min(255, gg * sh); d[k * 4 + 2] = Math.min(255, bb * sh); d[k * 4 + 3] = Math.round(cov * 255);
  }
  for (j = 0; j < TH; j++) for (i = 0; i < TW; i++) {   // fainter lines around sub-area patches
    k = j * TW + i; if (idx[k] < 0) continue;
    var rt = i + 1 < TW ? k + 1 : -1, dn = j + 1 < TH ? k + TW : -1;
    if ((rt >= 0 && idx[rt] === idx[k] && sidx[rt] !== sidx[k]) || (dn >= 0 && idx[dn] === idx[k] && sidx[dn] !== sidx[k])) { d[k * 4] *= 0.8; d[k * 4 + 1] *= 0.8; d[k * 4 + 2] *= 0.8; }
  }
  g.putImageData(img, 0, 0); rec.dirty = false; rec.t = performance.now();
}
function getTerr(layerId) {
  var rec = terr[layerId];
  if (!rec || (rec.dirty && performance.now() - rec.t > 260)) { try { buildTerrain(layerId); } catch (e) { /* keep the last bitmap */ } rec = terr[layerId]; }
  return rec ? rec.cv : null;
}

var ui = { z: [], s: [], p: {}, t: {} };
function mkBar(parent, label) {
  var d = document.createElement('div'); d.className = 'bar';
  var l = document.createElement('div'); l.className = 'l';
  var a = document.createElement('span'), b = document.createElement('b'); a.textContent = label; l.appendChild(a); l.appendChild(b);
  var tr = document.createElement('div'); tr.className = 'track'; var f = document.createElement('div'); f.className = 'fill'; tr.appendChild(f);
  d.appendChild(l); d.appendChild(tr); parent.appendChild(d);
  return { name: a, val: b, fill: f, root: d };
}
function buildInfo() {
  var zb = $('zbars'), sb = $('sbars'), i;
  for (i = 0; i < 3; i++) { var r = mkBar(zb, ''); r.root.classList.add('zb'); ui.z.push(r); }
  for (i = 0; i < 3; i++) {
    var q = mkBar(sb, ''); q.root.classList.add('zb');
    q.snd = document.createElement('div'); q.snd.className = 'snd'; q.root.appendChild(q.snd); ui.s.push(q);
  }
  SHOW.forEach(function (k) { ui.p[k] = mkBar($('pbars'), PLAB[k]); });
  TB.forEach(function (k) { ui.t[k] = mkBar($('tbars'), TLAB[k]); });
}
function setT(el, v) { if (el._t !== v) { el._t = v; el.textContent = v; } }
function setW(el, v) { if (el._w !== v) { el._w = v; el.style.width = v; } }
function setB(el, v) { if (el._b !== v) { el._b = v; el.style.background = v; } }
function setD(el, v) { if (el._d !== v) { el._d = v; el.style.display = v; } }
// Audio dropouts reported by the browser itself (Chrome's playoutStats), tallied by the loudest zone at the time.
var drop = { n: 0, ms: 0, by: {}, last: null, ok: null, events: [], track: [], t0: Date.now(), tick: 0, src: '', late: 0, bad: 0, probe: null, err: null };
window.__drop = drop;
function whereNow() {
  var w = curWeights(), best = '', bw = -1, mixs = {}; world.zones.forEach(function (z) { var x = w[z.id] || 0; if (x > bw) { bw = x; best = z.name; } if (x >= 0.05) mixs[z.name] = Math.round(x * 100) + '%'; });
  var subs = activeSubs(0.1).map(function (a) { return a.s.name + ' ' + Math.round(a.v * 100) + '%'; });
  return { best: best, mix: mixs, subs: subs };
}
function logDrop(kind, count, ms) {
  var h = whereNow();
  drop.by[h.best] = (drop.by[h.best] || 0) + count;
  if (drop.events.length < 2000) drop.events.push({ source: kind, secondsIn: Math.round((Date.now() - drop.t0) / 100) / 10, count: count, ms: Math.round(ms), layer: player.layer, x: Math.round(player.x), y: Math.round(player.y), moving: !!(player.go || tour.on), touring: !!tour.on, loudestZone: h.best, mix: h.mix, subAreas: h.subs, key: KEYS[world.key], audioState: eng && eng.ctx ? eng.ctx.state : null });
}
// A tiny silent worklet that watches how late the phone's audio callbacks arrive, for browsers that do not report dropouts.
function startProbe(ctx) {
  drop.probe = false;
  try {
    if (!ctx.audioWorklet) { drop.err = 'audioWorklet is not available here'; return; }
    var src = "class P extends AudioWorkletProcessor{constructor(){super();this.l=Date.now();this.g=[];}process(){var n=Date.now(),d=n-this.l;this.l=n;if(d>=3){this.g.push(d);if(this.g.length>48)this.g.shift();if(this.g.length>=12){var s=this.g.slice().sort(function(a,b){return a-b;}),m=s[s.length>>1];if(d-m>=15)this.port.postMessage({late:d-m,typical:m});}}return true;}}registerProcessor('drift-probe',P);";
    var url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
    ctx.audioWorklet.addModule(url).then(function () {
      var node = new AudioWorkletNode(ctx, 'drift-probe', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
      node.port.onmessage = function (m) { var l = m.data.late; drop.late++; if (l >= 40) drop.bad++; logDrop('late-callback', 1, l); };
      node.connect(ctx.destination); drop.probe = true; drop.node = node;
    }).catch(function (e) { drop.probe = false; drop.err = String(e && (e.name + ': ' + e.message)).slice(0, 200); });
  } catch (e) { drop.probe = false; drop.err = String(e && (e.name + ': ' + e.message)).slice(0, 200); }
}
function pollDrops() {
  if (!eng || !eng.ctx) return;
  var ps = eng.ctx.playoutStats, h = whereNow();
  if ((drop.tick++ % 2) === 0 && drop.track.length < 4000) drop.track.push([Math.round((Date.now() - drop.t0) / 1000), Math.round(player.x), Math.round(player.y), h.best, drop.src === 'browser' ? drop.n : drop.late]);
  if (ps) {
    drop.src = 'browser'; drop.ok = true;
    var n = ps.fallbackFramesEvents, ms = Math.round(ps.fallbackFramesDuration * 1000);
    if (drop.last == null) drop.base = { n: n, ms: ms }, drop.last = { n: n, ms: ms };
    if (n > drop.last.n) logDrop('browser-dropout', n - drop.last.n, ms - drop.last.ms);
    drop.last = { n: n, ms: ms }; drop.n = n - drop.base.n; drop.ms = ms - drop.base.ms;
    var parts = Object.keys(drop.by).sort(function (a, b) { return drop.by[b] - drop.by[a]; }).slice(0, 4).map(function (k) { return k + ' ' + drop.by[k]; });
    setT($('drops'), (ps.native ? 'Audio underruns (Oboe counter): ' + drop.n : 'Audio dropouts: ' + drop.n + ' (' + drop.ms + ' ms missing)') + (parts.length ? '  ·  ' + parts.join(', ') : '') + loadTxt());
    return;
  }
  drop.ok = false; drop.src = 'probe';
  if (drop.probe == null) startProbe(eng.ctx);
  if (drop.probe) {
    var ps2 = Object.keys(drop.by).sort(function (a, b) { return drop.by[b] - drop.by[a]; }).slice(0, 4).map(function (k) { return k + ' ' + drop.by[k]; });
    setT($('drops'), 'Late audio callbacks (estimate): ' + drop.late + ', ' + drop.bad + ' long enough to hear' + (ps2.length ? '  ·  ' + ps2.join(', ') : '') + loadTxt());
  } else if (drop.probe === false) setT($('drops'), 'The late-callback monitor could not start' + (drop.err ? ': ' + drop.err : '.'));
}
setInterval(pollDrops, 1000);
function dropLog() {
  var o = {
    about: 'Drift audio dropout log. events = each time the browser reported missing audio (source browser-dropout) or the phone delivered an audio callback at least 15 ms late (source late-callback, the ms field is how late). track = a position sample every 2 seconds as [secondsIn, x, y, loudestZone, countSoFar].',
    startedAt: new Date(drop.t0).toISOString(), lengthSeconds: Math.round((Date.now() - drop.t0) / 1000),
    reportedByBrowser: drop.ok, measuredWith: drop.src, totalBrowserDropouts: drop.n, totalMsMissing: drop.ms, lateCallbacks15msPlus: drop.late, lateCallbacks40msPlus: drop.bad, probeRunning: drop.probe === true, probeError: drop.err || null, byZone: drop.by,
    device: { userAgent: navigator.userAgent, sampleRate: eng && eng.ctx ? eng.ctx.sampleRate : null, baseLatencyMs: eng && eng.ctx && eng.ctx.baseLatency != null ? Math.round(eng.ctx.baseLatency * 1000) : null, cores: navigator.hardwareConcurrency || null, memoryGB: navigator.deviceMemory || null },
    settings: { engine: 'C++ in WebAssembly (AudioWorklet)', engineLoadPct: drop.cpu != null && drop.blockMs ? Math.round(drop.cpu / drop.blockMs * 100) : null, engineLoadPeakPct: drop.blockMs ? Math.round(drop.cpuMax / drop.blockMs * 100) : null, morphSeconds: world.tau, layers: world.mix },
    events: drop.events, track: drop.track
  };
  return JSON.stringify(o);
}
$('sDrops').addEventListener('click', function () { saveFile('drift-dropout-log.json', dropLog(), 'Dropout log'); });
$('cDrops').addEventListener('click', function () { copyText('Dropout log', dropLog()); });
function renderInfo() {
  var w = curWeights(), zs = world.zones;
  var arr = zs.map(function (z) { return { z: z, w: w[z.id] || 0 }; }).sort(function (a, b) { return b.w - a.w; });
  var subs = activeSubs(0.1);
  setLayerUi();
  setT($('hereName'), arr[0].z.name);
  setT($('hereSub'), subs.length && subs[0].v >= 0.3 ? subs[0].s.name : 'Between areas');
  setT($('hereMix'), arr.filter(function (a) { return a.w >= 0.06; }).slice(0, 3).map(function (a) { return Math.round(a.w * 100) + '% ' + a.z.name; }).join('  ·  '));
  ui.z.forEach(function (r, i) {
    var a = arr[i];
    if (!a || a.w < 0.02) { setD(r.root, 'none'); return; }
    setD(r.root, '');
    setT(r.name, a.z.name); setT(r.val, Math.round(a.w * 100) + '%');
    setW(r.fill, (a.w * 100).toFixed(1) + '%'); setB(r.fill, a.z.color);
  });
  ui.s.forEach(function (r, i) {
    var a = subs[i];
    if (!a) { setD(r.root, 'none'); return; }
    setD(r.root, '');
    setT(r.name, a.s.name); setT(r.val, Math.round(a.v * 100) + '%');
    setW(r.fill, (clamp(a.v, 0, 1) * 100).toFixed(1) + '%'); setB(r.fill, a.z.color);
    setT(r.snd, a.s.acc.length ? soundNames(a.s) : 'no little sounds');
  });
  setD($('sNone'), subs.length ? 'none' : '');
  var st = eng && eng.started ? eng.state() : rawState(w);
  SHOW.forEach(function (k) { var v = st.params[k]; setT(ui.p[k].val, Math.round(v * 100)); setW(ui.p[k].fill, (v * 100).toFixed(0) + '%'); });
  TB.forEach(function (k) { var v = st.timbre[k]; setT(ui.t[k].val, Math.round(v * 100) + '%'); setW(ui.t[k].fill, (v * 100).toFixed(0) + '%'); });
  setT($('hKey'), KEYS[world.key]); setT($('hMode'), modeText(st.params.mode));
  setT($('hChord'), st.chord ? ROMAN[st.chord.root] : '—');
}

// ------------------------------------------------------------ map
var cv = $('map'), cx = cv.getContext('2d'), dpr = 1;
function resize() {
  var r = cv.getBoundingClientRect(); if (!r.width) return;
  dpr = Math.min(1.5, window.devicePixelRatio || 1);
  cv.width = Math.round(r.width * dpr); cv.height = Math.round((r.height || r.width * 0.9) * dpr);
}
function toWorld(e) {
  var r = cv.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  return { x: clamp(cam.x + (fx - 0.5) * view.w, 0, W), y: clamp(cam.y + (fy - 0.5) * view.w * (r.height / r.width), 0, H) };
}
function hitThing(p) {
  var pxs = cv.getBoundingClientRect().width / view.w, best = null, bd = 22, zl = zonesOn(player.layer);
  zl.forEach(function (z) {
    z.subs.forEach(function (s) { var d = Math.hypot(s.x - p.x, s.y - p.y) * pxs; if (d < bd) { bd = d; best = { sub: s, zone: z }; } });
  });
  stairsOn(player.layer).forEach(function (q) { var d = Math.hypot(q.x - p.x, q.y - p.y) * pxs; if (d < bd) { bd = d; best = { stair: q }; } });
  if (best) return best;
  bd = 30;
  zl.forEach(function (z) { var d = Math.hypot(z.x - p.x, z.y - p.y) * pxs; if (d < bd) { bd = d; best = { zone: z }; } });
  return best;
}
function userMove(p) {
  stopTour();
  var pxs = cv.getBoundingClientRect().width / view.w, best = null, bd = 28;
  stairsOn(player.layer).forEach(function (q) { if (!stairUsable(q, player.layer)) return; var d = Math.hypot(q.x - p.x, q.y - p.y) * pxs; if (d < bd) { bd = d; best = q; } });
  if (best) walkToStair(best, player.layer); else walkTo(player.layer, p.x, p.y);
}
var ptrs = {}, pinch = null, pan = null, offMarker = null;
function ptrCount() { return Object.keys(ptrs).length; }
cv.addEventListener('pointerdown', function (e) {
  try { cv.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
  ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
  if (ptrCount() === 2) {      // a second finger: pinch to zoom, and drop whatever the first finger was doing
    var k = Object.keys(ptrs), a = ptrs[k[0]], b = ptrs[k[1]];
    pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: view.s }; up(); pan = null; return;
  }
  if (ptrCount() > 2) return;
  down = true;
  var p = toWorld(e);
  if (editDrag) {
    var h = hitThing(p);
    if (h) {
      dragLast = p;
      if (h.stair) { dragStair = h.stair.trail ? null : h.stair; return; }      // a trail's switch point sits where its two halves meet: it moves with the zones, not by hand
      if (h.sub) { dragSub = h.sub; selId = h.zone.id; subSelId = h.sub.id; } else { dragZone = h.zone; selId = h.zone.id; }
      $('zsel').value = selId; buildSliders(); fillSubSelect(); buildSubEditor();
      return;
    }
  }
  if (view.free) { pan = { x0: e.clientX, y0: e.clientY, cx: cam.x, cy: cam.y, moved: false }; return; }     // free look: a drag looks around, a tap walks
  userMove(p);
});
cv.addEventListener('pointermove', function (e) {
  if (ptrs[e.pointerId]) { ptrs[e.pointerId].x = e.clientX; ptrs[e.pointerId].y = e.clientY; }
  if (pinch) {
    var k = Object.keys(ptrs); if (k.length < 2) return;
    var a = ptrs[k[0]], b = ptrs[k[1]], d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    setZoom(zoomS(zoomW(pinch.s0) * pinch.d0 / d)); return;       // fingers apart = closer in
  }
  if (!down) return;
  if (pan) {
    var r = cv.getBoundingClientRect(), dx = e.clientX - pan.x0, dy = e.clientY - pan.y0;
    if (!pan.moved && Math.hypot(dx, dy) < 7) return;
    pan.moved = true; var wpp = view.w / r.width;
    cam.x = pan.cx - dx * wpp; cam.y = pan.cy - dy * wpp; return;
  }
  var p = toWorld(e);
  if (dragStair) { dragStair.x = Math.round(p.x); dragStair.y = Math.round(p.y); saveSoon(); }
  else if (dragSub) { dragSub.x = Math.round(p.x); dragSub.y = Math.round(p.y); saveSoon(); }
  else if (dragZone) {
    var dx2 = p.x - dragLast.x, dy2 = p.y - dragLast.y; dragLast = p;
    dragZone.x = Math.round(clamp(dragZone.x + dx2, 0, W)); dragZone.y = Math.round(clamp(dragZone.y + dy2, 0, H));
    dragZone.subs.forEach(function (s) { s.x = Math.round(clamp(s.x + dx2, 0, W)); s.y = Math.round(clamp(s.y + dy2, 0, H)); });
    world.exits.forEach(function (e) { if (e.x != null && !e.trail && (e.a === dragZone.id || e.b === dragZone.id)) { var A = zById(e.a), B = zById(e.b); e.x = Math.round((A.x + B.x) / 2); e.y = Math.round((A.y + B.y) / 2); } });
    saveSoon();
  } else userMove(p);
});
function up() { down = false; dragZone = null; dragSub = null; dragStair = null; dragLast = null; }
function freeTap(e) {      // a tap (not a drag) while looking around freely
  if (offMarker) {         // the arrow at the edge that points to the audio point
    var r = cv.getBoundingClientRect(), mx = r.left + offMarker.x / dpr, my = r.top + offMarker.y / dpr;
    if (Math.hypot(e.clientX - mx, e.clientY - my) < 30) { setFree(false); return; }
  }
  if (tour.on) { status('The auto-tour is running. Tap Auto-tour to stop it, or Lock to audio, then tap the map to walk.'); return; }
  userMove(toWorld(e));
}
function ptrEnd(e) {
  delete ptrs[e.pointerId];
  if (pinch) { if (ptrCount() < 2) pinch = null; down = false; pan = null; return; }      // lifting a finger after a pinch never walks anywhere
  if (pan && e.type === 'pointerup' && !pan.moved) freeTap(e);
  pan = null; up();
}
cv.addEventListener('pointerup', ptrEnd); cv.addEventListener('pointercancel', ptrEnd);
cv.addEventListener('wheel', function (e) {      // ctrl/cmd + wheel (a trackpad pinch) anywhere, or the plain wheel in fullscreen
  if (!(fsOn || e.ctrlKey || e.metaKey)) return;
  e.preventDefault(); setZoom(view.s - clamp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0012), -0.1, 0.1));
}, { passive: false });

function moveToward(dt) {
  var sp = SPEEDS[speedKey], dx = player.tx - player.x, dy = player.ty - player.y, d = Math.hypot(dx, dy);
  if (d < 0.5) { player.go = false; return true; }
  if (!sp || d <= sp * dt) { player.x = player.tx; player.y = player.ty; player.go = false; return true; }
  var nx = player.x + dx / d * sp * dt, ny = player.y + dy / d * sp * dt;
  var c = clampToLayer(player.layer, nx, ny); nx = c.x; ny = c.y;
  var moved = Math.hypot(nx - player.x, ny - player.y);
  player.x = nx; player.y = ny;
  if (moved < sp * dt * 0.15) { player.stuck += dt; if (player.stuck > 0.7) { player.stuck = 0; player.go = false; return true; } } else player.stuck = 0;
  return false;
}

// tour: zone by zone, nearest first; in "sub-areas" mode every sub-area of a zone is visited before moving on
function nearestFrom(list, px, py) {
  var left = list.slice(), out = [];
  while (left.length) {
    var bi = 0, bd = 1e18;
    left.forEach(function (z, i) { var d = Math.hypot(z.x - px, z.y - py); if (d < bd) { bd = d; bi = i; } });
    var z = left.splice(bi, 1)[0]; out.push(z); px = z.x; py = z.y;
  }
  return out;
}
function tourStops() {
  var out = [], px = player.x, py = player.y, zs = world.zones, seen = {}, order = [], s = ownIdx(player.x, player.y, player.layer);
  function dfs(i) {      // walk the map like a hunter would: into each exit in turn, back out, on to the next
    seen[i] = 1; order.push(i);
    exitsOf(zs[i]).filter(function (o) { return o.out; }).map(function (o) { return zidx(o.z.id); }).sort(function (a, b) {
      return Math.hypot(zs[a].x - zs[i].x, zs[a].y - zs[i].y) - Math.hypot(zs[b].x - zs[i].x, zs[b].y - zs[i].y);
    }).forEach(function (j) { if (!seen[j]) dfs(j); });
  }
  if (s >= 0) dfs(s);
  zs.forEach(function (z, i) { if (!seen[i]) order.push(i); });    // anything not joined to the rest is still visited, if there is a way
  order.forEach(function (i) {
    var z = zs[i], L = zlayer(z);
    if (tour.mode === 'subs' && z.subs.length) nearestFrom(z.subs, px, py).forEach(function (sb) { out.push({ x: sb.x, y: sb.y, layer: L }); px = sb.x; py = sb.y; });
    else { out.push({ x: z.x, y: z.y, layer: L }); px = z.x; py = z.y; }
  });
  return out;
}
function setTourUi() { $('tourBtn').setAttribute('aria-pressed', tour.on ? 'true' : 'false'); }
function startTour() { tour.on = true; tour.stops = tourStops(); tour.i = 0; tour.state = 'walk'; tour.wait = 0; player.go = false; player.route = null; setTourUi(); }
function stopTour() { if (tour.on) { tour.on = false; player.route = null; player.go = false; setTourUi(); } }
function tourStep(dt) {
  if (!tour.stops.length) { tour.stops = tourStops(); tour.i = 0; if (!tour.stops.length) return; }
  var st = tour.stops[tour.i % tour.stops.length];
  if (tour.state === 'walk') {
    if (!player.route) {
      var r = routeTo(st.layer, st.x, st.y);
      if (!r) { tour.i++; if (tour.i >= tour.stops.length) { tour.stops = tourStops(); tour.i = 0; } return; }
      player.route = r.wp; player.go = true;
    }
    if (followRoute(dt)) { tour.state = 'dwell'; tour.wait = tour.mode === 'subs' ? (speedKey === 'warp' ? 7 : 10) : (speedKey === 'warp' ? 10 : 14); }
  } else {
    tour.wait -= dt;
    if (tour.wait <= 0) { tour.i++; if (tour.i >= tour.stops.length) { tour.stops = tourStops(); tour.i = 0; } tour.state = 'walk'; }
  }
}

function onNote(t, midi) {
  if (!eng) return;
  var delay = Math.max(0, (t - eng.ctx.currentTime) * 1000), z = dominant(curWeights());
  setTimeout(function () {
    ripples.push({ x: player.x, y: player.y, t0: performance.now(), dur: 2400 + (96 - midi) * 25, max: 40 + (96 - midi) * 1.6, c: rgb(z.color) });
    if (ripples.length > 24) ripples.shift();
  }, delay);
}
function onAccent(t, kind, eff, subId) {
  if (!eng) return;
  var f = findSub(subId); if (!f) return;
  var delay = Math.max(0, (t - eng.ctx.currentTime) * 1000);
  setTimeout(function () {
    pulses.push({ x: f.s.x, y: f.s.y, t0: performance.now(), dur: 1700, c: rgb(f.z.color) });
    if (pulses.length > 30) pulses.shift();
  }, delay);
}

// soft radial glow sprites, cached, so the map costs almost nothing to draw
var sprites = {};
function sprite(hex, ratio) {
  var key = hex + ':' + Math.round(ratio * 20), s = sprites[key];
  if (s) return s;
  s = document.createElement('canvas'); s.width = s.height = 128;
  var g = s.getContext('2d'), c = rgb(hex), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, rgba(c, 0.30)); gr.addColorStop(Math.min(0.95, ratio), rgba(c, 0.20)); gr.addColorStop(1, rgba(c, 0));
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  sprites[key] = s; return s;
}

var ZMIN = 300;          // the closest view shows about this much of the map's width
var PAN_PAD = 900;      // the camera may go this far past the edge of the map, so even fully zoomed out you can still pan around
function fitW() { var r = cv.height > 0 && cv.width > 0 ? cv.width / cv.height : 1.1; return Math.max(W, H * r) * 1.12; }     // wide enough to show the whole map at any window shape
function zoomW(s) { var f = fitW(); return f * Math.pow(ZMIN / f, clamp(s, 0, 1)); }
function zoomS(w) { var f = fitW(); return clamp(Math.log(w / f) / Math.log(ZMIN / f), 0, 1); }
function updateCam(dt) {
  view.w += (zoomW(view.s) - view.w) * (1 - Math.exp(-dt / 0.14));
  var vh = view.w * (cv.height / Math.max(1, cv.width)), hw = view.w / 2, hh = vh / 2;
  if (!view.free) { var kc = 1 - Math.exp(-dt / 0.3); cam.x += (player.x - cam.x) * kc; cam.y += (player.y - cam.y) * kc; }     // locked: the camera glides after the audio point
  var pad = view.free ? PAN_PAD : 0;      // free look may go past the edge of the map; following the audio point keeps the map framed
  if (view.w >= W + 2 * pad) cam.x = W / 2; else cam.x = clamp(cam.x, hw - pad, W - hw + pad);
  if (vh >= H + 2 * pad) cam.y = H / 2; else cam.y = clamp(cam.y, hh - pad, H - hh + pad);
}

function draw(now) {
  var w = curWeights(), se = curSubs(), zs = zonesOn(player.layer), lay = player.layer, ldef = layerDef(lay), li = layerIdx(lay), i, j;
  var CW = cv.width, CH = cv.height, sc = CW / view.w;
  function X(x) { return (x - cam.x) * sc + CW / 2; }
  function Y(y) { return (y - cam.y) * sc + CH / 2; }
  function vis(x, y, rad) { var a = X(x), b = Y(y); return a + rad > 0 && a - rad < CW && b + rad > 0 && b - rad < CH; }
  cx.setTransform(1, 0, 0, 1, 0, 0);
  cx.globalCompositeOperation = 'source-over'; cx.globalAlpha = 1;
  cx.fillStyle = '#05080f'; cx.fillRect(0, 0, CW, CH);
  var wx = X(0), wy = Y(0), ww = W * sc, wh = H * sc;
  var g = cx.createLinearGradient(0, wy, 0, wy + wh); g.addColorStop(0, '#0c1427'); g.addColorStop(1, '#080c17');
  cx.fillStyle = g; cx.fillRect(wx, wy, ww, wh);
  cx.save(); cx.beginPath(); cx.rect(wx, wy, ww, wh); cx.clip();
  cx.strokeStyle = 'rgba(140,160,200,0.07)'; cx.lineWidth = 1; cx.beginPath();
  for (i = 200; i < W; i += 200) { cx.moveTo(X(i), wy); cx.lineTo(X(i), wy + wh); }
  for (i = 200; i < H; i += 200) { cx.moveTo(wx, Y(i)); cx.lineTo(wx + ww, Y(i)); }
  cx.stroke();
  // the painted layer: zones and sub-areas each in their own colour. The layer below shows faintly through the gaps.
  cx.imageSmoothingEnabled = true;
  var tb, under = LAYERS[li + 1];
  if (under && (tb = getTerr(under.id))) { cx.globalAlpha = 0.24; cx.drawImage(tb, wx, wy, ww, wh); cx.globalAlpha = 1; }
  if ((tb = getTerr(lay))) cx.drawImage(tb, wx, wy, ww, wh);
  cx.globalCompositeOperation = 'lighter';   // a sub-area brightens as you walk into it
  zs.forEach(function (z) {
    z.subs.forEach(function (s) {
      var a = se[s.id] || 0; if (a < 0.04) return;
      var out = s.core + s.r * 1.15, rad = out * sc; if (!vis(s.x, s.y, rad)) return;
      cx.globalAlpha = Math.min(0.9, a * 1.1);
      cx.drawImage(sprite(s.color || z.color, s.core / out), X(s.x) - rad, Y(s.y) - rad, rad * 2, rad * 2);
    });
  });
  cx.globalAlpha = 1; cx.globalCompositeOperation = 'source-over';
  cx.restore();
  cx.strokeStyle = 'rgba(140,160,200,0.22)'; cx.lineWidth = 1 * dpr; cx.strokeRect(wx, wy, ww, wh);

  var zoom = clamp((view.w - FOLLOW_W) / (W - FOLLOW_W), 0, 1), subLabel = clamp((1700 - view.w) / 500, 0, 1);
  // sub-areas
  zs.forEach(function (z) {
    var c = rgb(z.color);
    z.subs.forEach(function (s) {
      if (!vis(s.x, s.y, 60 * dpr)) return;
      var sx = X(s.x), sy = Y(s.y), act = se[s.id] || 0, sel = s.id === subSelId && editDrag;
      cx.setLineDash([2 * dpr, 4 * dpr]); cx.strokeStyle = 'rgba(240,244,255,' + (0.22 + 0.5 * Math.min(1, act * 1.5)).toFixed(2) + ')'; cx.lineWidth = 1 * dpr;
      cx.beginPath(); cx.arc(sx, sy, Math.max(3 * dpr, s.core * sc), 0, 6.2832); cx.stroke(); cx.setLineDash([]);
      cx.fillStyle = 'rgba(255,255,255,' + (0.7 + 0.3 * Math.min(1, act * 1.5)).toFixed(2) + ')'; cx.strokeStyle = 'rgba(5,8,15,0.75)'; cx.lineWidth = 1.2 * dpr;
      cx.beginPath(); cx.arc(sx, sy, (sel ? 4.5 : editDrag ? 3.6 : 2.6) * dpr, 0, 6.2832); cx.fill(); cx.stroke();
    });
  });
  // zones
  var zf = Math.round(lerp(17, 12.5, zoom) * dpr);
  cx.font = 'italic ' + zf + 'px "Instrument Serif", Georgia, serif'; cx.textAlign = 'center';
  cx.lineJoin = 'round';
  zs.forEach(function (z, zi) {
    if (!vis(z.x, z.y, 120 * dpr)) return;
    var c = rgb(z.color), zx = X(z.x), zy = Y(z.y), sel = z.id === selId;
    if (sel) { cx.setLineDash([4 * dpr, 5 * dpr]); cx.strokeStyle = 'rgba(240,244,255,0.7)'; cx.lineWidth = 1.4 * dpr; cx.beginPath(); for (var ai = 0; ai <= 72; ai++) { var aa = ai / 72 * 6.2832, rr = zR(z, aa) * sc; if (ai) cx.lineTo(zx + Math.cos(aa) * rr, zy + Math.sin(aa) * rr); else cx.moveTo(zx + rr, zy); } cx.closePath(); cx.stroke(); cx.setLineDash([]); }
    cx.fillStyle = '#fff'; cx.strokeStyle = 'rgba(5,8,15,0.8)'; cx.lineWidth = 1.4 * dpr; cx.beginPath(); cx.arc(zx, zy, (editDrag ? 5.5 : 3.8) * dpr, 0, 6.2832); cx.fill(); cx.stroke();
    var above = -11 * dpr, below = zf * 0.95 + 5 * dpr, ly = zy + (zoom > 0.5 && zi % 2 ? below : above);
    var tw = cx.measureText(z.name).width, lx = Math.max(tw / 2 + 4 * dpr, Math.min(CW - tw / 2 - 4 * dpr, zx));    // keep the name on the canvas
    function hitsStair(yy) {       // would a stairway icon sit on the name at this height?
      return stairsOn(lay).some(function (q) {
        var qx = X(q.x), qy = Y(q.y), r = 12 * dpr;        // the icon is a circle of about this radius
        return qx > lx - tw / 2 - r && qx < lx + tw / 2 + r && qy > yy - zf - r && qy < yy + 3 * dpr + r;
      });
    }
    if (hitsStair(ly)) { var alt = ly === zy + above ? zy + below : zy + above; if (!hitsStair(alt)) ly = alt; }
    cx.strokeStyle = 'rgba(5,8,15,0.8)'; cx.lineWidth = 3 * dpr; cx.strokeText(z.name, lx, ly);
    cx.fillStyle = 'rgba(232,237,247,0.9)'; cx.fillText(z.name, lx, ly);
  });
  if (subLabel > 0.02) {
    cx.font = 'italic ' + Math.round(12.5 * dpr) + 'px "Instrument Serif", Georgia, serif';
    zs.forEach(function (z) {
      z.subs.forEach(function (s) {
        if (!vis(s.x, s.y, 70 * dpr)) return;
        var act = se[s.id] || 0, ly = Y(s.y) - Math.max(8 * dpr, s.core * sc * 0.5) - 6 * dpr;
        cx.strokeStyle = 'rgba(5,8,15,0.8)'; cx.lineWidth = 3 * dpr; cx.globalAlpha = subLabel * (0.62 + 0.38 * Math.min(1, act * 1.5));
        cx.strokeText(s.name, X(s.x), ly); cx.fillStyle = '#f0c987'; cx.fillText(s.name, X(s.x), ly);
      });
    });
    cx.globalAlpha = 1;
  }
  corrList(lay).forEach(function (c) {
    var g = c.g, ga = D.pathPt(g, g.sA), gb = D.pathPt(g, g.L - g.sB), half = c.s0 != null;
    var a0 = half ? Math.max(c.s0, g.sA) : g.sA, a1 = half ? Math.min(c.s1, g.L - g.sB) : g.L - g.sB, atA = a0 === g.sA, atB = a1 === g.L - g.sB, mid = D.pathPt(g, (a0 + a1) / 2);      // a trail's half runs from its zone's mouth to the switch point
    if (!vis(mid.x, mid.y, ((a1 - a0) / 2 + 80) * sc)) return;
    cx.setLineDash([3 * dpr, 8 * dpr]); cx.strokeStyle = 'rgba(255,255,255,0.3)'; cx.lineWidth = 1.2 * dpr;
    cx.beginPath(); var s0 = a0 + (atA ? 8 : 0), s1 = a1 - (atB ? 8 : 0), ss, pp;
    for (ss = s0; ss <= s1; ss += 14) { pp = D.pathPt(g, ss); if (ss === s0) cx.moveTo(X(pp.x), Y(pp.y)); else cx.lineTo(X(pp.x), Y(pp.y)); }
    pp = D.pathPt(g, Math.max(s0, s1)); cx.lineTo(X(pp.x), Y(pp.y)); cx.stroke(); cx.setLineDash([]);
    [[ga, 1], [gb, -1]].forEach(function (g3, gi) {
      if (gi === 0 ? !atA : !atB) return;      // the end of a trail half that is not at a zone is the switch point, which has its own icon
      if (c.e.oneWay && gi === 1) return;      // a one-way passage only has an arrow where you leave: an arrow at each end, pointing out of the zone it belongs to
      var ang = Math.atan2(g3[0].ty * g3[1], g3[0].tx * g3[1]), qx = X(g3[0].x), qy = Y(g3[0].y), s6 = 6 * dpr;
      cx.beginPath(); cx.moveTo(qx + Math.cos(ang) * s6, qy + Math.sin(ang) * s6);
      cx.lineTo(qx + Math.cos(ang + 2.4) * s6, qy + Math.sin(ang + 2.4) * s6); cx.lineTo(qx + Math.cos(ang - 2.4) * s6, qy + Math.sin(ang - 2.4) * s6);
      cx.closePath(); cx.fillStyle = 'rgba(255,255,255,0.82)'; cx.strokeStyle = 'rgba(5,8,15,0.8)'; cx.lineWidth = 1.2 * dpr; cx.fill(); cx.stroke();
    });
    var mx = mid.x, my = mid.y;
    if (subLabel > 0.02 && !half) {      // a trail half is named at its switch point
      cx.font = 'italic ' + Math.round(12 * dpr) + 'px "Instrument Serif", Georgia, serif'; cx.textAlign = 'center'; cx.globalAlpha = subLabel;
      cx.strokeStyle = 'rgba(5,8,15,0.85)'; cx.lineWidth = 3 * dpr; cx.strokeText(c.e.name, X(mx), Y(my) - 9 * dpr); cx.fillStyle = 'rgba(255,255,255,0.88)'; cx.fillText(c.e.name, X(mx), Y(my) - 9 * dpr); cx.globalAlpha = 1;
    }
  });
  stairsOn(lay).forEach(function (e) {
    if (!vis(e.x, e.y, 70 * dpr)) return;
    var far = stairFar(e, lay), dest = layerDef(zlayer(far)), up = layerIdx(dest.id) < li, c = rgb(dest.tint), qx = X(e.x), qy = Y(e.y), usable = stairUsable(e, lay);
    var near = Math.hypot(player.x - e.x, player.y - e.y) < 160, pr = near && usable ? 1 + 0.14 * Math.sin(now / 260) : 1;
    cx.globalAlpha = usable ? 1 : 0.5;
    cx.beginPath(); cx.arc(qx, qy, 11 * dpr * pr, 0, 6.2832); cx.fillStyle = 'rgba(5,8,15,0.88)'; cx.fill();
    cx.strokeStyle = rgba(c, 0.95); cx.lineWidth = 2 * dpr; cx.stroke();
    cx.beginPath();
    if (up) { cx.moveTo(qx, qy - 5 * dpr); cx.lineTo(qx - 4.5 * dpr, qy + 3.5 * dpr); cx.lineTo(qx + 4.5 * dpr, qy + 3.5 * dpr); }
    else { cx.moveTo(qx, qy + 5 * dpr); cx.lineTo(qx - 4.5 * dpr, qy - 3.5 * dpr); cx.lineTo(qx + 4.5 * dpr, qy - 3.5 * dpr); }
    cx.closePath(); cx.fillStyle = rgba(c, 1); cx.fill();
    if (subLabel > 0.02) {
      cx.font = 'italic ' + Math.round(12.5 * dpr) + 'px "Instrument Serif", Georgia, serif'; cx.textAlign = 'center'; cx.globalAlpha = subLabel;
      var lt = usable ? e.name + (up ? '  ▲ ' : '  ▼ ') + far.name + (e.oneWay ? ' (one-way)' : '') : e.name + '  ← from ' + far.name + ' (one-way)';
      cx.strokeStyle = 'rgba(5,8,15,0.85)'; cx.lineWidth = 3 * dpr; cx.strokeText(lt, qx, qy + 26 * dpr); cx.fillStyle = rgba(c, 1); cx.fillText(lt, qx, qy + 26 * dpr); cx.globalAlpha = 1;
    }
    cx.globalAlpha = 1;
  });
  var px = X(player.x), py = Y(player.y);
  zs.forEach(function (z) {
    var x = w[z.id] || 0; if (x < 0.04) return;
    cx.strokeStyle = rgba(rgb(z.color), Math.min(0.85, x * 0.9)); cx.lineWidth = (0.8 + 3 * x) * dpr;
    cx.setLineDash([2 * dpr, 5 * dpr]); cx.beginPath(); cx.moveTo(px, py); cx.lineTo(X(z.x), Y(z.y)); cx.stroke(); cx.setLineDash([]);
  });
  zs.forEach(function (z) {
    z.subs.forEach(function (s) {
      var x = se[s.id] || 0; if (x < 0.08) return;
      cx.strokeStyle = rgba([240, 201, 135], Math.min(0.8, x * 0.9)); cx.lineWidth = (0.7 + 1.6 * x) * dpr;
      cx.setLineDash([1.5 * dpr, 4 * dpr]); cx.beginPath(); cx.moveTo(px, py); cx.lineTo(X(s.x), Y(s.y)); cx.stroke(); cx.setLineDash([]);
    });
  });
  if (trail.length > 1) {
    cx.lineWidth = 2 * dpr; cx.lineCap = 'round';
    for (i = 1; i < trail.length; i++) {
      cx.strokeStyle = 'rgba(255,255,255,' + (0.28 * i / trail.length).toFixed(3) + ')';
      cx.beginPath(); cx.moveTo(X(trail[i - 1][0]), Y(trail[i - 1][1])); cx.lineTo(X(trail[i][0]), Y(trail[i][1])); cx.stroke();
    }
  }
  ripples = ripples.filter(function (r) { return now - r.t0 < r.dur; });
  ripples.forEach(function (r) {
    var u = (now - r.t0) / r.dur;
    cx.strokeStyle = rgba(r.c, 0.55 * (1 - u) * (1 - u)); cx.lineWidth = 1.6 * dpr;
    cx.beginPath(); cx.arc(X(r.x), Y(r.y), (6 + r.max * Math.sqrt(u)) * dpr, 0, 6.2832); cx.stroke();
  });
  pulses = pulses.filter(function (r) { return now - r.t0 < r.dur; });
  pulses.forEach(function (r) {
    var u = (now - r.t0) / r.dur, a = (1 - u) * (1 - u);
    if (!vis(r.x, r.y, 40 * dpr)) return;
    cx.fillStyle = 'rgba(255,244,214,' + (0.9 * a).toFixed(3) + ')'; cx.beginPath(); cx.arc(X(r.x), Y(r.y), (2.4 + 1.5 * (1 - u)) * dpr, 0, 6.2832); cx.fill();
    cx.strokeStyle = rgba(r.c, 0.7 * a); cx.lineWidth = 1.3 * dpr; cx.beginPath(); cx.arc(X(r.x), Y(r.y), (4 + 22 * Math.sqrt(u)) * dpr, 0, 6.2832); cx.stroke();
  });
  if (player.route && player.route.length) {
    var dst = player.route[player.route.length - 1];
    cx.strokeStyle = 'rgba(240,201,135,0.55)'; cx.lineWidth = 1.2 * dpr;
    cx.beginPath(); cx.arc(X(dst.x), Y(dst.y), 7 * dpr, 0, 6.2832); cx.stroke();
  }
  var dz = dominant(w), pulse = 1 + 0.12 * Math.sin(now / 420), hr = 22 * dpr * pulse;
  var hg = cx.createRadialGradient(px, py, 0, px, py, hr); hg.addColorStop(0, rgba(rgb(dz.color), 0.55)); hg.addColorStop(1, rgba(rgb(dz.color), 0));
  cx.fillStyle = hg; cx.beginPath(); cx.arc(px, py, hr, 0, 6.2832); cx.fill();
  cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(px, py, 5.5 * dpr, 0, 6.2832); cx.fill();
  cx.strokeStyle = 'rgba(0,0,0,0.5)'; cx.lineWidth = 1 * dpr; cx.stroke();
  offMarker = null;
  if (view.free && (px < 0 || px > CW || py < 0 || py > CH)) {      // free look has moved the audio point off screen: an arrow at the edge points to it
    var mx = clamp(px, 32 * dpr, CW - 32 * dpr), my = clamp(py, (fsOn ? 72 : 34) * dpr, CH - (fsOn ? 88 : 34) * dpr), ang = Math.atan2(py - my, px - mx), dc = rgb(dz.color);
    offMarker = { x: mx, y: my };
    cx.fillStyle = 'rgba(5,8,15,0.88)'; cx.beginPath(); cx.arc(mx, my, 15 * dpr, 0, 6.2832); cx.fill();
    cx.strokeStyle = rgba(dc, 0.95); cx.lineWidth = 2 * dpr; cx.stroke();
    cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(mx, my, 3.4 * dpr, 0, 6.2832); cx.fill();
    cx.save(); cx.translate(mx, my); cx.rotate(ang); cx.fillStyle = rgba(dc, 1);
    cx.beginPath(); cx.moveTo(24 * dpr, 0); cx.lineTo(17 * dpr, -5 * dpr); cx.lineTo(17 * dpr, 5 * dpr); cx.closePath(); cx.fill(); cx.restore();
  }
  cx.font = '600 ' + Math.round(10.5 * dpr) + 'px "IBM Plex Sans", system-ui, sans-serif'; cx.textAlign = 'left';
  var bt = ldef.name.toUpperCase() + '  ·  LAYER ' + (li + 1) + ' OF ' + LAYERS.length, bwid = cx.measureText(bt).width + 28 * dpr;
  if (!fsOn) {
    cx.fillStyle = 'rgba(5,8,15,0.7)'; cx.fillRect(8 * dpr, 8 * dpr, bwid, 21 * dpr);
    cx.fillStyle = ldef.tint; cx.beginPath(); cx.arc(18 * dpr, 18.5 * dpr, 3.6 * dpr, 0, 6.2832); cx.fill();
    cx.fillStyle = 'rgba(232,237,247,0.92)'; cx.fillText(bt, 27 * dpr, 22.5 * dpr);
  }
  cx.textAlign = 'center';
}

var lastF = 0, lastInfo = 0, lastDraw = 0, lastStack = 0;
function frame(now) {
  var dt = Math.min(0.1, (now - lastF) / 1000 || 0.016); lastF = now;
  var ox = player.x, oy = player.y;
  if (tour.on) tourStep(dt); else if (player.route) followRoute(dt);
  if (player.x !== ox || player.y !== oy) { trail.push([player.x, player.y]); if (trail.length > 36) trail.shift(); }
  else if (trail.length) trail.shift();
  if (eng) eng.setPosition(player.x, player.y, player.layer);
  updateCam(dt);
  if (now - lastDraw >= 32) { lastDraw = now; draw(now); }
  if (now - lastStack >= 100) { lastStack = now; try { drawStack(now); } catch (e) { /* the overview is optional */ } }
  if (now - lastInfo > 250) { lastInfo = now; renderInfo(); }
  requestAnimationFrame(frame);
}


// ------------------------------------------------------------ layer tabs, map key and the stacked overview
function setLayerUi() {
  var d = layerDef(player.layer), tabs = $('layerTabs').children, i;
  for (i = 0; i < tabs.length; i++) tabs[i].setAttribute('aria-pressed', LAYERS[i].id === player.layer ? 'true' : 'false');
  var el = $('hereLayer'); if (el) { setT(el, d.name + '  ·  layer ' + (layerIdx(d.id) + 1) + ' of ' + LAYERS.length); el.style.color = d.tint; }
}
function buildLayerTabs() {
  var box = $('layerTabs'); box.innerHTML = '';
  LAYERS.forEach(function (L) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'chip lay';
    var dot = document.createElement('i'); dot.className = 'dot'; dot.style.background = L.tint;
    var t = document.createElement('span'); t.textContent = L.name;
    b.appendChild(dot); b.appendChild(t);
    b.addEventListener('click', function () {
      if (L.id === player.layer) return;
      goLayer(L.id);
    });
    box.appendChild(b);
  });
  setLayerUi();
}
var legT = null;
function buildLegendSoon() { clearTimeout(legT); legT = setTimeout(buildLegend, 350); }
function swatchBtn(color, label, cls, on) {
  var b = document.createElement('button'); b.type = 'button'; b.className = 'lg-btn ' + cls;
  var sw = document.createElement('i'); sw.className = 'sw'; sw.style.background = color;
  var t = document.createElement('span'); t.textContent = label;
  b.appendChild(sw); b.appendChild(t); b.addEventListener('click', on); return b;
}
function buildLegend() {
  var box = $('legend'); if (!box) return; box.innerHTML = '';
  LAYERS.forEach(function (L) {
    var zl = zonesOn(L.id), h = document.createElement('p'); h.className = 'lg-h';
    h.textContent = L.name + '  ·  ' + (zl.length === 1 ? '1 zone' : zl.length + ' zones'); h.style.color = L.tint; box.appendChild(h);
    zl.forEach(function (z) {
      var row = document.createElement('div'); row.className = 'lg-z';
      row.appendChild(swatchBtn(z.color, z.name, 'zone', function () { goToZone(world.zones.indexOf(z)); }));
      var subs = document.createElement('div'); subs.className = 'lg-subs';
      z.subs.forEach(function (s) { subs.appendChild(swatchBtn(s.color, s.name, 'lgsub', function () { goTo(L.id, s.x, s.y); })); });
      row.appendChild(subs);
      var xs = exitsOf(z);
      if (xs.length) {
        var pr = document.createElement('div'); pr.className = 'lg-subs lg-p';
        xs.forEach(function (o) {
          if (!o.out) {          // a one-way drop that arrives here: shown, but not something to walk to
            var inn = document.createElement('span'); inn.className = 'lg-in'; inn.textContent = '← from ' + o.z.name + ' (one-way)'; pr.appendChild(inn); return;
          }
          var cross = crossExit(o.e), dl = layerDef(zlayer(o.z)), up = layerIdx(dl.id) < layerIdx(L.id);
          pr.appendChild(swatchBtn(cross ? dl.tint : o.z.color, '→ ' + o.z.name + (cross ? (up ? ' ▲' : ' ▼') : '') + (o.e.oneWay ? ' (one-way)' : ''), 'stair', function () {
            if (cross) walkToStair(o.e, L.id); else { var g = mouthPt(o.e, z); goTo(L.id, g.x, g.y); }
          }));
        });
        row.appendChild(pr);
      }
      box.appendChild(row);
    });
  });
}
var sk = $('stack'), sx = sk.getContext('2d');
function stackSize() {
  var r = sk.getBoundingClientRect(); if (!r.width) return false;
  var d = Math.min(1.5, window.devicePixelRatio || 1), w = Math.round(r.width * d), h = Math.round(r.width * 0.93 * d);
  if (sk.width !== w || sk.height !== h) { sk.width = w; sk.height = h; }
  return true;
}
function stackLayout() {
  var CW = sk.width;
  return LAYERS.map(function (L, k) { return { id: L.id, ox: 0.27 * CW, oy: 0.085 * CW + k * 0.31 * CW, pw: 0.63 * CW, ph: 0.17 * CW, sk: -0.2 * CW }; });
}
function stackPt(g, x, y) { var u2 = x / W, v = y / H; return [g.ox + u2 * g.pw + v * g.sk, g.oy + v * g.ph]; }
function stackPath(g, dy) {
  var a = stackPt(g, 0, 0), b = stackPt(g, W, 0), c = stackPt(g, W, H), d = stackPt(g, 0, H);
  sx.beginPath(); sx.moveTo(a[0], a[1] + dy); sx.lineTo(b[0], b[1] + dy); sx.lineTo(c[0], c[1] + dy); sx.lineTo(d[0], d[1] + dy); sx.closePath();
}
function drawStack(now) {
  if (!stackSize()) return;
  var CW = sk.width, CH = sk.height, lay = stackLayout(), k, dpr2 = CW / Math.max(1, sk.getBoundingClientRect().width);
  sx.setTransform(1, 0, 0, 1, 0, 0); sx.clearRect(0, 0, CW, CH);
  for (k = lay.length - 1; k >= 0; k--) {
    var g = lay[k], L = LAYERS[k], cur = L.id === player.layer, th = 0.014 * CW;
    stackPath(g, th); sx.fillStyle = 'rgba(2,4,9,0.9)'; sx.fill();
    stackPath(g, 0); sx.fillStyle = '#0a1120'; sx.fill();
    var bm = getTerr(L.id);
    if (bm) { sx.save(); stackPath(g, 0); sx.clip(); sx.setTransform(g.pw / W, 0, g.sk / H, g.ph / H, g.ox, g.oy); sx.imageSmoothingEnabled = true; sx.drawImage(bm, 0, 0, W, H); sx.restore(); }
    stackPath(g, 0); sx.strokeStyle = cur ? L.tint : 'rgba(150,170,210,0.4)'; sx.lineWidth = (cur ? 2.2 : 1) * dpr2; sx.stroke();
    var zl = zonesOn(L.id);
    sx.textAlign = 'left'; sx.font = '600 ' + Math.round(11 * dpr2) + 'px "IBM Plex Sans", system-ui, sans-serif'; sx.fillStyle = L.tint;
    sx.fillText(L.name.toUpperCase(), 0.02 * CW, g.oy + 0.035 * CW);
    sx.font = Math.round(10.5 * dpr2) + 'px "IBM Plex Sans", system-ui, sans-serif'; sx.fillStyle = 'rgba(190,202,226,0.85)';
    sx.fillText(zl.length === 1 ? zl[0].name : zl.length + ' zones', 0.02 * CW, g.oy + 0.035 * CW + 14 * dpr2);
  }
  world.exits.forEach(function (p) {
    if (p.x == null) return;
    var zA = zById(p.a), zB = zById(p.b); if (!zA || !zB) return;
    var gt = lay[layerIdx(zlayer(zA))], gb = lay[layerIdx(zlayer(zB))], a = stackPt(gt, p.x, p.y), b = stackPt(gb, p.x, p.y);
    sx.setLineDash([3 * dpr2, 4 * dpr2]); sx.strokeStyle = 'rgba(255,255,255,0.75)'; sx.lineWidth = 1.3 * dpr2; sx.beginPath(); sx.moveTo(a[0], a[1]); sx.lineTo(b[0], b[1]); sx.stroke(); sx.setLineDash([]);
    [a, b].forEach(function (q) { sx.fillStyle = '#fff'; sx.strokeStyle = 'rgba(5,8,15,0.9)'; sx.lineWidth = 1.2 * dpr2; sx.beginPath(); sx.arc(q[0], q[1], 3.4 * dpr2, 0, 6.2832); sx.fill(); sx.stroke(); });
    sx.font = 'italic ' + Math.round(11.5 * dpr2) + 'px "Instrument Serif", Georgia, serif'; sx.textAlign = 'left';
    var mx = (a[0] + b[0]) / 2 + 6 * dpr2, my = (a[1] + b[1]) / 2 + 3 * dpr2;
    sx.strokeStyle = 'rgba(5,8,15,0.9)'; sx.lineWidth = 3 * dpr2; var sl = p.name + (p.oneWay ? ' (one-way)' : ''); sx.strokeText(sl, mx, my); sx.fillStyle = 'rgba(255,255,255,0.95)'; sx.fillText(sl, mx, my);
  });
  var pg = lay[layerIdx(player.layer)], pp = stackPt(pg, player.x, player.y), pulse = 1 + 0.15 * Math.sin(now / 420);
  var hg = sx.createRadialGradient(pp[0], pp[1], 0, pp[0], pp[1], 14 * dpr2 * pulse); hg.addColorStop(0, 'rgba(255,255,255,0.6)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
  sx.fillStyle = hg; sx.beginPath(); sx.arc(pp[0], pp[1], 14 * dpr2 * pulse, 0, 6.2832); sx.fill();
  sx.fillStyle = '#fff'; sx.strokeStyle = 'rgba(0,0,0,0.6)'; sx.lineWidth = 1 * dpr2; sx.beginPath(); sx.arc(pp[0], pp[1], 4.6 * dpr2, 0, 6.2832); sx.fill(); sx.stroke();
}
sk.addEventListener('click', function (e) {
  var r = sk.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * sk.width, py = (e.clientY - r.top) / r.height * sk.height, lay = stackLayout(), k, best = 0, bd = 1e9;
  for (k = 0; k < lay.length; k++) {
    var g = lay[k], v = (py - g.oy) / g.ph, uu = (px - g.ox - v * g.sk) / g.pw, dd = Math.abs(py - (g.oy + g.ph / 2));
    if (dd < bd) { bd = dd; best = k; }
    if (v >= 0 && v <= 1 && uu >= 0 && uu <= 1) { stackGo(LAYERS[k].id, uu * W, v * H); return; }
  }
  stackGo(LAYERS[best].id, null, null);
});
function stackGo(layer, x, y) {
  if (x == null) goLayer(layer);
  else if (layer === player.layer) userMove({ x: x, y: y });
  else goTo(layer, x, y);
}

// ------------------------------------------------------------ controls
function setVolume() { var v = +$('vol').value; if (eng) eng.setMaster(v * 0.9); try { localStorage.setItem('drift-vol', String(v)); } catch (e) { /* ignore */ } }
$('vol').addEventListener('input', setVolume);
$('speed').addEventListener('change', function (e) { speedKey = e.target.value; });
$('tourBtn').addEventListener('click', function () { if (tour.on) stopTour(); else startTour(); });
$('tourMode').addEventListener('change', function (e) { tour.mode = e.target.value; if (tour.on) startTour(); });
function setViewUi() { $('viewBtn').setAttribute('aria-pressed', view.s < 0.02 ? 'true' : 'false'); }
function setZoom(s) { view.s = clamp(s, 0, 1); $('zoomRange').value = Math.round(view.s * 1000); setViewUi(); }
$('viewBtn').addEventListener('click', function () {
  if (view.s < 0.02) setZoom(view.prevS > 0.05 ? view.prevS : zoomS(FOLLOW_W)); else { view.prevS = view.s; setZoom(0); }
});
$('zoomRange').addEventListener('input', function () { setZoom(+this.value / 1000); });
$('zoomIn').addEventListener('click', function () { setZoom(view.s + 0.08); });
$('zoomOut').addEventListener('click', function () { setZoom(view.s - 0.08); });
function setFree(on) {
  view.free = !!on;
  $('freeBtn').setAttribute('aria-pressed', on ? 'true' : 'false'); $('lockBtn').setAttribute('aria-pressed', on ? 'false' : 'true');
  status(on ? 'Free look: drag the map to look around. The sound keeps following the white dot. Tap Lock to audio to come back to it.' : 'Locked to the audio point.');
}
$('freeBtn').addEventListener('click', function () { setFree(true); });
$('lockBtn').addEventListener('click', function () { setFree(false); });

// fullscreen: the real Fullscreen API where the page is allowed to use it, otherwise the map simply fills the window
var fsOn = false, fsReal = false, fsHome = {};
var FS_IN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
var FS_OUT = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';
function fsMove(el, slot, on) {      // the layer buttons and the "you are here" text ride along inside the map while it is fullscreen
  if (on) { var ph = document.createComment('slot'); el.parentNode.insertBefore(ph, el); fsHome[el.id] = ph; slot.appendChild(el); }
  else { var h = fsHome[el.id]; if (h && h.parentNode) { h.parentNode.insertBefore(el, h); h.parentNode.removeChild(h); } delete fsHome[el.id]; }
}
function fsUi() { var b = $('fsBtn'); b.innerHTML = fsOn ? FS_OUT : FS_IN; b.setAttribute('aria-pressed', fsOn ? 'true' : 'false'); b.setAttribute('aria-label', fsOn ? 'Exit fullscreen' : 'Fullscreen map'); b.title = fsOn ? 'Exit fullscreen' : 'Fullscreen'; }
function enterFs() {
  if (fsOn) return; fsOn = true;
  var w = $('mapWrap'); w.classList.add('fs'); document.documentElement.classList.add('fslock');
  fsMove($('layerTabs'), $('slotTabs'), true); fsMove($('hereBlock'), $('slotHere'), true);
  var rq = w.requestFullscreen || w.webkitRequestFullscreen;
  if (rq && (document.fullscreenEnabled || document.webkitFullscreenEnabled)) { try { var pr = rq.call(w); if (pr && pr.catch) pr.catch(function () { /* the page fills the window instead */ }); } catch (x) { /* same */ } }
  fsUi(); setTimeout(resize, 60);
}
function exitFs() {
  if (!fsOn) return; fsOn = false;
  var w = $('mapWrap'); w.classList.remove('fs'); document.documentElement.classList.remove('fslock');
  fsMove($('layerTabs'), null, false); fsMove($('hereBlock'), null, false);
  if (document.fullscreenElement || document.webkitFullscreenElement) { try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (x) { /* ignore */ } }
  fsReal = false; fsUi(); setTimeout(resize, 60);
}
$('fsBtn').addEventListener('click', function () { if (fsOn) exitFs(); else enterFs(); });
function fsChanged() {
  var fe = document.fullscreenElement || document.webkitFullscreenElement;
  if (fe && fe === $('mapWrap')) fsReal = true; else if (fsReal) { fsReal = false; if (fsOn) exitFs(); }     // the browser's own exit (Escape, a swipe) also leaves our layout
}
document.addEventListener('fullscreenchange', fsChanged); document.addEventListener('webkitfullscreenchange', fsChanged);
document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && fsOn) exitFs(); });
fsUi(); setZoom(view.s);
// the pre-rendered sounds travel inside the page as text; decode them once and keep them
function b64buf(id) {
  var bin = atob($(id).textContent.trim()), n = bin.length, u8 = new Uint8Array(n);
  for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}
async function getBank(ctx) {
  if (bankCache && bankCache.rate === ctx.sampleRate) return bankCache.bank;
  var bj = JSON.parse($('bank-json').textContent);
  var beds = await ctx.decodeAudioData(b64buf('bank-beds'));
  var acc = await ctx.decodeAudioData(b64buf('bank-acc'));
  var bank = { beds: { buffer: beds, zones: bj.beds.zones }, acc: { buffer: acc, items: bj.acc.items } };
  bankCache = { rate: ctx.sampleRate, bank: bank };
  return bank;
}
function wasmBytes() {
  var s = atob(document.getElementById('wasm-b64').textContent.replace(/\s+/g, '')), n = s.length, a = new Uint8Array(n);
  for (var i = 0; i < n; i++) a[i] = s.charCodeAt(i);
  return a.buffer;
}
async function startEngine() {
  var backend = await D.createBackend(wasmBytes(), 0);     // 0 = the phone's own sample rate, so nothing is resampled
  backend.onStat = function (m) {
    if (m.late != null) { drop.late++; if (m.late >= 40) drop.bad++; logDrop('late-callback', 1, m.late); }
    if (m.cpu != null) { drop.cpu = m.cpu; drop.blockMs = m.block; if (m.cpu > (drop.cpuMax || 0)) drop.cpuMax = m.cpu; }
  };
  drop.probe = true;
  eng = new D(world, { backend: backend, tau: world.tau, master: +$('vol').value * 0.9 });
  eng.mix = world.mix;
  window.__driftEng = eng; drop.last = null; drop.n = 0; drop.ms = 0; drop.by = {}; drop.events = []; drop.track = []; drop.t0 = Date.now(); drop.tick = 0; drop.late = 0; drop.bad = 0; drop.cpu = null; drop.cpuMax = 0; drop.src = ''; drop.err = null; eng.onNote = onNote; eng.onAccent = onAccent; eng.setPosition(player.x, player.y, player.layer);
  await eng.start(); running = true; $('go').textContent = 'Pause';
}
function loadTxt() { return drop.cpu != null && drop.blockMs ? '  ·  engine load ' + Math.round(drop.cpu / drop.blockMs * 100) + '% of the audio budget (peak ' + Math.round(drop.cpuMax / drop.blockMs * 100) + '%)' : ''; }
function setLiteUi() { /* chips are hidden in this build: the C++ engine is always the full sound */ }
function setRateUi() { }
function setBakeUi() { $('bakeBtn').setAttribute('aria-pressed', baked ? 'true' : 'false'); setLiteUi(); }
async function rebuildEngine(msg) {
  var was = running;
  if (eng) {
    var old = eng; eng = null; running = false;
    try { old.stop(); } catch (e) { /* ignore */ }
    setTimeout(function () { try { old.ctx.close(); } catch (e) { /* ignore */ } }, 1500);
    $('go').textContent = 'Enter the world';
    if (was) { try { await startEngine(); } catch (e) { status('Tap Enter the world to restart the sound.'); return; } }
  }
  status(msg);
}
$('bakeBtn').addEventListener('click', async function () {
  baked = !baked; setBakeUi(); buildSettings();
  try { localStorage.setItem('drift-baked', baked ? '1' : '0'); } catch (e) { /* ignore */ }
  await rebuildEngine(baked ? 'Baked sound on: pre-rendered pads and little sounds, much lighter on the phone.' : 'Baked sound off: the live synth, which follows every slider.');
});
$('go').addEventListener('click', async function () {
  var btn = $('go');
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* ignore */ }
  try {
    if (!eng) {
      await startEngine();
      status('Playing. Drag the map to walk, or let the tour take you around.');
      if (!tour.on && !player.go && !btn.dataset.touched) startTour();
      btn.dataset.touched = '1';
    } else if (!running) {
      await eng.start(); running = true; btn.textContent = 'Pause'; status('Playing.');
    } else {
      eng.stop(); running = false; btn.textContent = 'Resume'; status('Paused.');
    }
  } catch (err) {
    status('The sound engine would not start: ' + String(err && err.message || err).slice(0, 160) + '. Tap the button to try again.'); try { if (eng) { eng.stop(); } } catch (e2) { /* ignore */ } eng = null; running = false;
  }
});
$('liteBtn').addEventListener('click', async function () {
  lite = !lite; setLiteUi();
  try { localStorage.setItem('drift-lite2', lite ? '1' : '0'); } catch (e) { /* ignore */ }
  await rebuildEngine(lite ? 'Lite mode on: fewer voices and a lighter reverb.' : 'Lite mode off: full sound.');
});

// ------------------------------------------------------------ editor
function slider(label, min, max, step, val, on, fmt) {
  var wrap = document.createElement('div'); wrap.className = 'sl';
  var l = document.createElement('div'); l.className = 'l';
  var a = document.createElement('span'), b = document.createElement('b'); a.textContent = label; l.appendChild(a); l.appendChild(b);
  var inp = document.createElement('input'); inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step; inp.value = val;
  inp.setAttribute('aria-label', label);
  b.textContent = fmt(+val);
  inp.addEventListener('input', function () { var v = +inp.value; on(v); b.textContent = fmt(v); });
  wrap.appendChild(l); wrap.appendChild(inp); return wrap;
}
function subhead(t) { var p = document.createElement('p'); p.className = 'sub'; p.textContent = t; return p; }
function selZone() { return world.zones.filter(function (z) { return z.id === selId; })[0] || world.zones[0]; }
function selSub() { var z = selZone(); return z.subs.filter(function (s) { return s.id === subSelId; })[0] || z.subs[0] || null; }
function pct(v) { return String(Math.round(v * 100)); }
function signed(v) { var r = Math.round(v * 100); return (r > 0 ? '+' : '') + r; }
function fillZoneSelect() {
  var s = $('zsel'); s.innerHTML = '';
  world.zones.forEach(function (z) { var o = document.createElement('option'); o.value = z.id; o.textContent = z.name; s.appendChild(o); });
  s.value = selZone().id; selId = s.value;
}
function buildSliders() {
  var z = selZone(), box = $('zsliders'); box.innerHTML = ''; $('zname').value = z.name; $('zlayer').value = zlayer(z);
  box.appendChild(subhead('Character'));
  PK.forEach(function (k) {
    if (k === 'mode' || k === 'register') return;
    box.appendChild(slider(PLAB[k], 0, 1, 0.01, z.p[k], function (v) { z.p[k] = v; saveSoon(); }, pct));
  });
  box.appendChild(slider(PLAB.register, 0, 1, 0.01, z.p.register, function (v) { z.p.register = v; saveSoon(); }, pct));
  box.appendChild(slider('Mode, bright to dark', 0, 5, 0.05, z.p.mode, function (v) { z.p.mode = v; saveSoon(); }, modeText));
  box.appendChild(subhead('Which notes sound here'));
  TB.forEach(function (k) { box.appendChild(slider(TLAB[k], 0, 1, 0.01, z.timbre[k] || 0, function (v) { z.timbre[k] = v; saveSoon(); }, pct)); });
  box.appendChild(subhead('Area on the map'));
  box.appendChild(slider('Area size', 100, 320, 1, zrad(z), function (v) { z.rad = v; saveSoon(); }, String));
  box.appendChild(slider('How irregular the edge is', 0, 1.5, 0.05, z.irr == null ? 1 : z.irr, function (v) { z.irr = v; saveSoon(); }, function (v) { return v < 0.05 ? 'round' : Math.round(v * 100) + '%'; }));
  var rs = document.createElement('button'); rs.type = 'button'; rs.className = 'small'; rs.textContent = 'Reshape this area';
  rs.onclick = function () { z.seed = ((z.seed | 0) + 1) % 10000; saveSoon(); };
  var rw = document.createElement('div'); rw.className = 'row'; rw.appendChild(rs); box.appendChild(rw);
  buildExits(z, box);
}
function buildExits(z, box) {
  var xs = exitsOf(z), two = twoWayCount(z), ones = xs.length - two;
  box.appendChild(subhead('Exits · ' + two + ' of 3' + (ones ? ' (+ ' + ones + ' one-way)' : '')));
  xs.forEach(function (o) {
    var card = document.createElement('div'), head = document.createElement('div'); card.className = 'acc'; head.className = 'acc-h';
    var t = document.createElement('span'); t.className = 'note'; t.style.margin = '0';
    t.textContent = (o.out ? '→ ' : '← ') + o.z.name + ' · ' + o.e.name + (crossExit(o.e) ? (o.e.trail ? ' (trail between layers)' : ' (stairway)') : '') + (o.e.oneWay ? (o.out ? ' (one-way)' : ' (one-way, arrives here)') : '');
    var rm = document.createElement('button'); rm.type = 'button'; rm.className = 'danger small'; rm.textContent = 'Remove';
    rm.addEventListener('click', function () { world.exits.splice(world.exits.indexOf(o.e), 1); tour.stops = []; player.route = null; player.go = false; saveSoon(); buildSliders(); status('Closed the way between ' + z.name + ' and ' + o.z.name + '. They no longer affect each other.'); });
    head.appendChild(t); head.appendChild(rm); card.appendChild(head); box.appendChild(card);
    if (!crossExit(o.e) || o.e.trail) {      // a passage on one layer, or a trail between two, has a shape of its own; a stairway is just a spot
      var ee = o.e;
      card.appendChild(slider('Width', 56, 260, 2, ee.w, function (v) { ee.w = v; saveSoon(); }, String));
      card.appendChild(slider('How much it winds', 0, 1.5, 0.05, ee.bend == null ? 1 : ee.bend, function (v) { ee.bend = v; saveSoon(); }, function (v) { return v < 0.05 ? 'straight' : Math.round(v * 100) + '%'; }));
      var rp = document.createElement('button'); rp.type = 'button'; rp.className = 'small'; rp.textContent = 'Reshape this passage';
      rp.addEventListener('click', function () { ee.seed = ((ee.seed | 0) + 1) % 10000; saveSoon(); });
      var rr = document.createElement('div'); rr.className = 'row'; rr.appendChild(rp); card.appendChild(rr);
    }
    if (crossExit(o.e) && !o.e.oneWay && o.out) {      // between two layers a two-way exit is either a trail (half a path on each layer, meeting at the switch point) or a plain stairway
      var tg = document.createElement('button'), te = o.e; tg.type = 'button'; tg.className = 'small';
      tg.textContent = te.trail ? 'Make it a plain stairway' : 'Make it a trail between the layers';
      tg.addEventListener('click', function () {
        if (te.trail) { delete te.trail; delete te.seed; te.x = Math.round((zById(te.a).x + zById(te.b).x) / 2); te.y = Math.round((zById(te.a).y + zById(te.b).y) / 2); }
        else { te.trail = true; delete te.seed; if (te.w === 120) te.w = D.defaultExitWidth(te.id); }
        D.fitPaths(world); tour.stops = []; player.route = null; player.go = false; saveSoon(); buildSliders();
        status(te.trail ? te.name + ' is now a trail: a half on each layer, meeting where you change layers.' : te.name + ' is now a plain stairway.');
      });
      var tr2 = document.createElement('div'); tr2.className = 'row'; tr2.appendChild(tg); card.appendChild(tr2);
    }
  });
  var linked = {}; xs.forEach(function (o) { linked[o.z.id] = 1; });
  var p = document.createElement('p'); p.className = 'note';
  var cand = world.zones.filter(function (o) { return o !== z && !linked[o.id]; });
  if (!cand.length) { p.textContent = 'Every other zone is already joined to this one.'; box.appendChild(p); return; }
  var row = document.createElement('div'); row.className = 'acc-h';
  var sel = document.createElement('select'); sel.setAttribute('aria-label', 'Zone to open an exit to');
  cand.forEach(function (o) { var op = document.createElement('option'); op.value = o.id; op.textContent = o.name + ' · ' + layerDef(zlayer(o)).name; sel.appendChild(op); });
  var kind = document.createElement('select'); kind.setAttribute('aria-label', 'Two-way or one-way');
  [['two', 'Two-way'], ['one', 'One-way from here']].forEach(function (k) { var op = document.createElement('option'); op.value = k[0]; op.textContent = k[1]; kind.appendChild(op); });
  var add = document.createElement('button'); add.type = 'button'; add.className = 'small'; add.textContent = 'Add exit';
  add.addEventListener('click', function () {
    var o = zById(sel.value); if (!o) return;
    var one = kind.value === 'one';
    if (!one && (twoWayCount(z) >= 3 || twoWayCount(o) >= 3)) { status((twoWayCount(z) >= 3 ? z.name : o.name) + ' already has its three two-way exits. Remove one first, or make this a one-way exit.'); return; }
    var e = { id: 'x' + Date.now().toString(36), name: 'Path to ' + o.name, a: z.id, b: o.id, w: 120 }; if (one) e.oneWay = true; else if (zlayer(z) !== zlayer(o)) { e.trail = true; e.w = D.defaultExitWidth(e.id); } fixExitPos(e);      // a two-way way between layers is a trail by default: only a one-way drop is a stairway
    world.exits.push(e); D.fitPaths(world); tour.stops = []; saveSoon(); buildSliders();
    status(z.name + ' and ' + o.name + ' are now joined' + (one ? ' one-way: you can go from ' + z.name + ' to ' + o.name + ', not back' : '') + '. Drag them so the passage does not cross another zone.');
  });
  row.appendChild(sel); row.appendChild(kind); row.appendChild(add); box.appendChild(row);
}
$('zsel').addEventListener('change', function (e) { selId = e.target.value; subSelId = null; buildSliders(); fillSubSelect(); buildSubEditor(); });
$('zname').addEventListener('input', function (e) {
  var z = selZone(); z.name = e.target.value.slice(0, 40) || 'Zone';
  var o = $('zsel').querySelector('option[value="' + z.id + '"]'); if (o) o.textContent = z.name; saveSoon();
});
(function () { var s = $('zlayer'); LAYERS.forEach(function (L) { var o = document.createElement('option'); o.value = L.id; o.textContent = L.name; s.appendChild(o); }); })();
$('zlayer').addEventListener('change', function (e) {
  var z = selZone(); z.layer = validLayer(e.target.value, 'surface'); world.exits.forEach(fixExitPos); tour.stops = []; player.route = null; player.go = false;
  if (!zonesOn(player.layer).length) { player.layer = z.layer; player.x = player.tx = z.x; player.y = player.ty = z.y; }
  saveSoon(); setLayerUi(); buildSliders();
  status(z.name + ' now sits on the ' + layerDef(z.layer).name.toLowerCase() + ' layer. Exits to zones on another layer become stairways.');
});
$('dragz').addEventListener('change', function (e) { editDrag = e.target.checked; });
$('zadd').addEventListener('click', function () {
  var st = eng && eng.started ? eng.state() : rawState(curWeights()), id = 'z' + Date.now().toString(36);
  var z = { id: id, name: 'New zone ' + (world.zones.length + 1), x: Math.round(player.x), y: Math.round(player.y), core: 140, r: 250, rad: 190, subs: [], layer: player.layer,
    color: COLORS[world.zones.length % COLORS.length], p: Object.assign({}, st.params), timbre: Object.assign({}, st.timbre) };
  var near = null, nd = 1e18;
  world.zones.forEach(function (o) { var d = Math.hypot(o.x - z.x, o.y - z.y); if (zlayer(o) === z.layer && twoWayCount(o) < 3 && d < nd) { nd = d; near = o; } });
  world.zones.push(z);
  if (near) world.exits.push({ id: 'x' + Date.now().toString(36), name: 'Path to ' + z.name, a: near.id, b: z.id, w: 120 });
  tour.stops = []; selId = id; subSelId = null; fillZoneSelect(); buildSliders(); fillSubSelect(); buildSubEditor(); saveSoon();
  status('Added ' + z.name + ' at your position' + (near ? ', joined to ' + near.name + ' by a path. Move it so the two areas do not overlap.' : '. It has no exits yet: open one in its Exits list.'));
});
function twice(btn, label, action) {
  var armed = false, t = null;
  btn.addEventListener('click', function () {
    if (!armed) { armed = true; btn.textContent = 'Tap again to confirm'; t = setTimeout(function () { armed = false; btn.textContent = label; }, 3000); }
    else { clearTimeout(t); armed = false; btn.textContent = label; action(); }
  });
}
twice($('zdel'), 'Delete this zone', function () {
  if (world.zones.length < 2) { status('A world needs at least one zone.'); return; }
  var z = selZone(); world.zones.splice(world.zones.indexOf(z), 1);
  world.exits = world.exits.filter(function (e) { return e.a !== z.id && e.b !== z.id; }); tour.stops = []; player.route = null; player.go = false;
  if (!zonesOn(player.layer).length) { var z0 = world.zones[0]; player.layer = zlayer(z0); player.x = player.tx = z0.x; player.y = player.ty = z0.y; }
  selId = world.zones[0].id; subSelId = null; fillZoneSelect(); buildSliders(); fillSubSelect(); buildSubEditor(); saveSoon(); status('Deleted ' + z.name + ' and its sub-areas.');
});

// sub-areas: their own little sounds on top of the zone's sound
function fillSubSelect() {
  var s = $('subsel'), z = selZone(); s.innerHTML = '';
  if (!z.subs.length) {
    var o = document.createElement('option'); o.textContent = 'No sub-areas yet'; o.value = ''; s.appendChild(o); s.disabled = true; subSelId = null; return;
  }
  s.disabled = false;
  z.subs.forEach(function (b) { var o = document.createElement('option'); o.value = b.id; o.textContent = b.name; s.appendChild(o); });
  var cur = selSub(); s.value = cur.id; subSelId = cur.id;
}
function buildAccList(sub) {
  var box = $('acclist'); box.innerHTML = '';
  if (!sub) return;
  if (!sub.acc.length) { var p = document.createElement('p'); p.className = 'note'; p.textContent = 'None yet. This sub-area sounds exactly like its zone.'; box.appendChild(p); }
  sub.acc.forEach(function (a) {
    var card = document.createElement('div'); card.className = 'acc';
    var head = document.createElement('div'); head.className = 'acc-h';
    var sel = document.createElement('select'); sel.setAttribute('aria-label', 'Kind of little sound');
    ACC.forEach(function (k) { var o = document.createElement('option'); o.value = k; o.textContent = KLAB[k]; sel.appendChild(o); });
    sel.value = a.k;
    var rm = document.createElement('button'); rm.type = 'button'; rm.className = 'danger small'; rm.textContent = 'Remove';
    sel.addEventListener('change', function () { a.k = sel.value; saveSoon(); buildAccList(sub); });
    rm.addEventListener('click', function () { sub.acc.splice(sub.acc.indexOf(a), 1); saveSoon(); buildAccList(sub); });
    head.appendChild(sel); head.appendChild(rm); card.appendChild(head);
    card.appendChild(slider('How often', 0.01, 0.4, 0.005, Math.min(0.4, Math.max(0.01, a.rate)), function (v) { a.rate = v; saveSoon(); }, function (v) { return 'about every ' + Math.round(1 / v) + ' s'; }));
    card.appendChild(slider('Loudness', 0, 1.5, 0.05, a.lvl, function (v) { a.lvl = v; saveSoon(); }, pct));
    if (PITCHED[a.k]) card.appendChild(slider('Pitch height', 0, 1, 0.01, a.reg, function (v) { a.reg = v; saveSoon(); }, pct));
    card.appendChild(slider('Reverb', 0, 1, 0.01, a.wet, function (v) { a.wet = v; saveSoon(); }, pct));
    box.appendChild(card);
  });
}
function buildSubEditor() {
  var sub = selSub(), box = $('subsliders'); box.innerHTML = '';
  $('subname').disabled = !sub; $('subdel').disabled = !sub; $('accadd').disabled = !sub;
  if (!sub) { $('subname').value = ''; buildAccList(null); return; }
  $('subname').value = sub.name;
  box.appendChild(slider('Core size', 8, 140, 1, sub.core, function (v) { sub.core = v; saveSoon(); }, String));
  box.appendChild(slider('Blend width', 30, 300, 1, sub.r, function (v) { sub.r = v; saveSoon(); }, String));
  box.appendChild(subhead('Small shift to the zone sound'));
  DPK.forEach(function (k) {
    box.appendChild(slider(PLAB[k], -0.4, 0.4, 0.01, (sub.dp && sub.dp[k]) || 0, function (v) { if (Math.abs(v) < 0.005) delete sub.dp[k]; else sub.dp[k] = v; saveSoon(); }, signed));
  });
  buildAccList(sub);
}
$('subsel').addEventListener('change', function (e) { subSelId = e.target.value; buildSubEditor(); });
$('subname').addEventListener('input', function (e) {
  var s = selSub(); if (!s) return; s.name = e.target.value.slice(0, 40) || 'Sub-area';
  var o = $('subsel').querySelector('option[value="' + s.id + '"]'); if (o) o.textContent = s.name; saveSoon();
});
$('accadd').addEventListener('click', function () {
  var s = selSub(); if (!s) return;
  if (s.acc.length >= 8) { status('That is plenty of little sounds for one sub-area.'); return; }
  s.acc.push(fixAcc({ k: 'chime', rate: 0.06 })); saveSoon(); buildAccList(s);
});
$('subadd').addEventListener('click', function () {
  var z = selZone();
  if (z.subs.length >= 12) { status('A zone can hold twelve sub-areas.'); return; }
  var id = z.id + '-s' + Date.now().toString(36);
  var s = { id: id, name: 'New sub-area ' + (z.subs.length + 1), x: Math.round(player.x), y: Math.round(player.y), core: 45, r: 120, dp: {}, acc: [fixAcc({ k: 'chime', rate: 0.06 })], color: subColor(z.color, z.subs.length) };
  z.subs.push(s); subSelId = id; fillSubSelect(); buildSubEditor(); saveSoon();
  status('Added ' + s.name + ' to ' + z.name + ' at your position. Pick the little sounds it should have.');
});
twice($('subdel'), 'Delete this sub-area', function () {
  var z = selZone(), s = selSub(); if (!s) return;
  z.subs.splice(z.subs.indexOf(s), 1); subSelId = null; fillSubSelect(); buildSubEditor(); saveSoon(); status('Deleted ' + s.name + '.');
});

// ------------------------------------------------------------ settings
function buildSettings() {
  var ks = $('key'); ks.innerHTML = '';
  KEYS.forEach(function (k, i) { var o = document.createElement('option'); o.value = i; o.textContent = k; ks.appendChild(o); });
  ks.value = world.key;
  var box = $('ssliders'); box.innerHTML = '';
  box.appendChild(slider('Morph time, seconds', 0.5, 14, 0.5, world.tau, function (v) { world.tau = v; if (eng) eng.setTau(v); saveSoon(); }, function (v) { return v.toFixed(1); }));
  box.appendChild(subhead('Layer volumes'));
  (baked ? [['pad', 'Pads, drone and air'], ['notes', 'Notes'], ['accents', 'Little sounds']] : [['pad', 'Pads'], ['drone', 'Low drone'], ['air', 'Air and wind'], ['notes', 'Notes'], ['accents', 'Little sounds'], ['grit', 'Dust clicks (crackle)']]).forEach(function (p) {
    box.appendChild(slider(p[1], 0, 1.5, 0.05, world.mix[p[0]], function (v) { world.mix[p[0]] = v; saveSoon(); }, pct));
  });
}
$('key').addEventListener('change', function (e) { world.key = +e.target.value; if (eng) eng.setKey(world.key); saveSoon(); });
twice($('wreset'), 'Reset the world to the example', function () {
  world = fixWorld(D.defaultWorld());
  if (eng) { eng.world = world; eng.mix = world.mix; eng.setTau(world.tau); eng.setKey(world.key); }
  selId = world.zones[0].id; subSelId = null; tour.stops = []; player.route = null; player.go = false; player.layer = 'surface'; fillZoneSelect(); buildSliders(); fillSubSelect(); buildSubEditor(); buildSettings(); saveSoon(); buildLegend(); setLayerUi(); status('World reset to the example.');
});

// ------------------------------------------------------------ export
var sheetFocus = null;
function openSheet(title, text) {
  $('sheetT').textContent = title; $('sheetTa').value = text; $('sheet').hidden = false; sheetFocus = document.activeElement;
  var ta = $('sheetTa'); ta.focus(); try { ta.select(); } catch (e) { /* ignore */ }
}
$('sheetX').addEventListener('click', function () { $('sheet').hidden = true; if (sheetFocus && sheetFocus.focus) sheetFocus.focus(); });
async function copyText(label, text) {
  try { await navigator.clipboard.writeText(text); status(label + ' copied.'); return; } catch (e) { /* blocked, show the text instead */ }
  openSheet(label, text);
}
async function saveFile(name, data, label) {
  if (!dl) { await copyText(label, data); return; }
  try { await dl.save({ filename: name, data: data }); status('Saved ' + name + '.'); }
  catch (e) {
    if (e && e.code === 'declined') return;
    status('Saving did not work here, so the text is ready to copy instead.'); openSheet(label, data);
  }
}
function exportWorld() { var w = JSON.parse(JSON.stringify(world)); w.ver = WVER; return JSON.stringify(w, null, 1); }
function spot() {
  var w = curWeights(), st = eng && eng.started ? eng.state() : rawState(w), o = { layer: layerDef(player.layer).name, x: Math.round(player.x), y: Math.round(player.y), key: KEYS[world.key], mode: modeText(st.params.mode), mixing: {}, subAreas: {}, settings: {}, notes: {} };
  world.zones.forEach(function (z) { var x = w[z.id] || 0; if (x >= 0.02) o.mixing[z.name] = Math.round(x * 100) + '%'; });
  activeSubs(0.05).forEach(function (a) { o.subAreas[a.z.name + ' / ' + a.s.name] = Math.round(a.v * 100) + '% (' + (soundNames(a.s) || 'no little sounds') + ')'; });
  PK.forEach(function (k) { o.settings[k] = +st.params[k].toFixed(2); });
  TB.forEach(function (k) { o.notes[k] = +st.timbre[k].toFixed(2); });
  o.morphSeconds = world.tau; o.layers = world.mix; o.engine = eng && eng.backend && eng.backend.native ? 'C++ native (Android, Oboe)' : 'C++ in WebAssembly'; if (eng && eng.backend && eng.backend.info) o.nativeStream = eng.backend.info(); o.sampleRate = eng && eng.ctx ? eng.ctx.sampleRate : null; o.dropouts = { browser: drop.n, late: drop.late, byZone: drop.by };
  return JSON.stringify(o, null, 1);
}
$('cWorld').addEventListener('click', function () { copyText('World JSON', exportWorld()); });
$('sWorld').addEventListener('click', function () { saveFile('drift-world.json', exportWorld(), 'World JSON'); });
$('sEngine').addEventListener('click', function () { saveFile('drift-conductor.js.txt', document.getElementById('engine-src').textContent, 'Conductor code'); });
$('sCpp').addEventListener('click', function () { saveFile('drift-engine.cpp.txt', document.getElementById('cpp-src').textContent, 'C++ engine source'); });
$('cSpot').addEventListener('click', function () { copyText('This spot', spot()); });

// ------------------------------------------------------------ boot
function init(data) {
  var v = world.zones.filter(function (z) { return z.id === 'village'; })[0] || world.zones[0];
  if (data && typeof data.x === 'number' && typeof data.y === 'number') {
    player.layer = validLayer(data.layer, 'surface'); var c0 = clampToLayer(player.layer, data.x, data.y);
    player.x = player.tx = c0.x; player.y = player.ty = c0.y;
  } else { player.layer = zlayer(v); player.x = player.tx = v.x; player.y = player.ty = v.y; }
  cam.x = player.x; cam.y = player.y;
  try { lite = localStorage.getItem('drift-lite2') !== '0'; baked = false; devRate = localStorage.getItem('drift-rate') === '1'; } catch (e) { /* ignore */ }
  setBakeUi(); setRateUi(); setViewUi();
  try { var sv = parseFloat(localStorage.getItem('drift-vol')); if (sv >= 0 && sv <= 1) $('vol').value = sv; } catch (e) { /* ignore */ }
  buildLayerTabs(); buildLegend(); buildInfo(); fillZoneSelect(); buildSliders(); fillSubSelect(); buildSubEditor(); buildSettings(); resize();
  if (window.ResizeObserver) new ResizeObserver(resize).observe(cv); else window.addEventListener('resize', resize);
  try { if (window.claude && window.claude.hot && window.claude.hot.snapshot) window.claude.hot.snapshot(function () { return { x: player.x, y: player.y, layer: player.layer }; }); } catch (e) { /* ignore */ }
  try { if (window.claude && window.claude.use) window.claude.use('downloads').then(function (d) { dl = d || null; }, function () { dl = null; }); } catch (e) { /* ignore */ }
  requestAnimationFrame(frame);
}
var hot = window.claude && window.claude.hot;
if (hot && hot.ready) hot.ready(init); else init((hot && hot.data) || {});
})();
