/* Drift engine: ambient music that morphs with the player's position.

   const eng = new DriftEngine(world);   // world = {key, zones:[...]}, see DriftEngine.defaultWorld()
   await eng.start();                    // call from a tap or click (browsers need a gesture)
   eng.setPosition(x, y);                // call whenever the player moves; nothing else is needed

   Every zone is a set of sliders (brightness, density, space, tension, air, depth, shimmer,
   motion, grit, register, mode) plus a mix of five note sounds. The engine blends all zones by
   distance and smooths the result, so the harmony, the sounds and the mix slide from one place
   to the next. There are no tracks and no switching. */
(function (root) {
'use strict';

// Modes ordered from brightest to darkest. Neighbours differ by exactly one note,
// so sliding along this ladder changes the harmony one step at a time.
var LADDER = [
  { name: 'Lydian',     o: [0, 2, 4, 6, 7, 9, 11] },
  { name: 'Ionian',     o: [0, 2, 4, 5, 7, 9, 11] },
  { name: 'Mixolydian', o: [0, 2, 4, 5, 7, 9, 10] },
  { name: 'Dorian',     o: [0, 2, 3, 5, 7, 9, 10] },
  { name: 'Aeolian',    o: [0, 2, 3, 5, 7, 8, 10] },
  { name: 'Phrygian',   o: [0, 1, 3, 5, 7, 8, 10] }
];
var DEGW = [1, 0.5, 0.8, 0.45, 0.9, 0.55, 0.5];            // how often each scale degree is played
var TIMBRES = ['bell', 'pluck', 'glass', 'breath', 'drop'];
var PKEYS = ['bright', 'density', 'space', 'tension', 'air', 'depth', 'shimmer', 'motion', 'grit', 'register', 'mode'];
var DEFAULT_P = { bright: 0.5, density: 0.4, space: 0.6, tension: 0.25, air: 0.3, depth: 0.4, shimmer: 0.2, motion: 0.4, grit: 0, register: 0.5, mode: 1 };
var FLAVORS = [[0, 4, 7, 8, 11], [0, 4, 6, 8, 9], [0, 1, 4, 6, 8]];   // open, warm, tense (scale steps above the chord root)
var ROOTW = [0.30, 0.10, 0.07, 0.19, 0.14, 0.17, 0.03];            // how likely each degree is to be a chord root
var TRIM = { bell: 0.33, pluck: 0.48, glass: 0.23, breath: 0.27, drop: 0.44 };
// Small one-shot sounds that sub-areas add on top of their zone's sound.
var ACCENTS = ['chime', 'chirp', 'wood', 'bubble', 'drip', 'gust', 'swell', 'thump', 'sparkle', 'farbell', 'call'];
var AC_TRIM = { chime: 0.12, chirp: 0.41, wood: 0.36, bubble: 0.45, drip: 0.25, gust: 0.88, swell: 0.18, thump: 0.42, sparkle: 0.17, farbell: 0.21, call: 0.133 };

function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
function mulberry(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    var t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// How strongly a zone claims a point. Flat on top (core), then a smooth fall-off over r.
function zoneWeight(z, x, y) {
  var d = Math.hypot(x - z.x, y - z.y);
  var s = Math.max(0, d - (z.core || 0)) / (z.r || 200);
  var u = 1.6 * s;
  return Math.exp(-u * u * u);
}
// How strongly a sub-area is present at a point (1 at its centre, fading to 0 over r).
function subPresence(s, x, y) {
  var d = Math.hypot(x - s.x, y - s.y), q = Math.max(0, d - (s.core || 0)) / (s.r || 100), u = 1.6 * q;
  return Math.exp(-u * u * u);
}
function makeCtx(AC, rate) {
  // 24 kHz is plenty for this music (everything above 9 kHz is filtered out anyway) and costs about a third as much CPU.
  // rate 0 asks for the phone's own rate, which avoids the browser resampling the output.
  var tries = rate === 0 ? [{ latencyHint: 'playback' }, null] : [{ latencyHint: 'playback', sampleRate: rate || 24000 }, { latencyHint: 'playback' }, null];
  for (var i = 0; i < tries.length; i++) { try { return tries[i] ? new AC(tries[i]) : new AC(); } catch (e) { /* try the next option */ } }
}
function layerOf(z) { return z.layer || 'surface'; }
function zrad(z) { return z.rad || 200; }
// Each area has its own lumpy outline: its size (rad) times a smooth bumpy factor that depends on the direction from its centre.
// The bumps come from the area's id and its `seed` (the editor's "Reshape" button changes the seed); `irr` scales how uneven it is.
function hashStr(s) { var h = 2166136261, i; for (i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; }
var SHAPE_PH = {};
function shapeAt(z, a) {
  var k = z.id + '|' + ((z.seed | 0)), ph = SHAPE_PH[k], i;
  if (!ph) { ph = SHAPE_PH[k] = []; for (i = 0; i < 6; i++) ph.push(hashStr(k + '#' + i) * 6.2832); }
  var irr = z.irr == null ? 1 : z.irr;
  var s = 0.20 * Math.sin(2 * a + ph[0]) + 0.15 * Math.sin(3 * a + ph[1]) + 0.10 * Math.sin(4 * a + ph[2]) + 0.07 * Math.sin(5 * a + ph[3]) + 0.05 * Math.sin(7 * a + ph[4]) + 0.035 * Math.sin(9 * a + ph[5]);
  return Math.max(0.5, Math.min(1.5, 1 + irr * s));
}
function zR(z, a) { return zrad(z) * shapeAt(z, a); }                 // how far the edge is from the centre in direction a (radians)
function zRto(z, x, y) { return zR(z, Math.atan2(y - z.y, x - z.x)); }  // ...in the direction of a point
// how far apart the outlines of two areas are (negative = they overlap by that much), sampled around the edge of each
function shapeGap(A, B) {
  var best = 1e9, i, a, px, py, d;
  for (i = 0; i < 48; i++) {
    a = i / 48 * 6.2832; px = A.x + Math.cos(a) * zR(A, a); py = A.y + Math.sin(a) * zR(A, a);
    d = Math.hypot(px - B.x, py - B.y) - zRto(B, px, py); if (d < best) best = d;
    a = i / 48 * 6.2832; px = B.x + Math.cos(a) * zR(B, a); py = B.y + Math.sin(a) * zR(B, a);
    d = Math.hypot(px - A.x, py - A.y) - zRto(A, px, py); if (d < best) best = d;
  }
  return best;
}
// Picks a seed for each area that has none, so that areas on the same layer keep clear of each other (at least GAP apart where possible).
var SHAPE_GAP = 26;
DriftEngine.fitShapes = function (world, force) {
  var zs = world.zones, pass, i, j, s, bestS, bestP, pen, z, o;
  function penalty(zi) {
    var p = 0, A = zs[zi];
    for (var q = 0; q < zs.length; q++) { if (q === zi) continue; o = zs[q]; if (layerOf(o) !== layerOf(A)) continue; var dd = Math.hypot(o.x - A.x, o.y - A.y); if (dd > zrad(A) * 1.6 + zrad(o) * 1.6) continue; var g = shapeGap(A, o); if (g < SHAPE_GAP) p += (SHAPE_GAP - g) * (SHAPE_GAP - g); }
    (world.exits || []).forEach(function (x) {      // a stairway has to stay well inside the outline of both areas it joins
      if (x.x == null || (x.a !== A.id && x.b !== A.id)) return;
      var m = zRto(A, x.x, x.y) - Math.hypot(x.x - A.x, x.y - A.y); if (m < 40) p += (40 - m) * (40 - m) * 2;
    });
    return p;
  }
  for (i = 0; i < zs.length; i++) if (force || zs[i].seed == null) zs[i].seed = 0, zs[i]._fit = true;
  for (pass = 0; pass < 2; pass++) for (i = 0; i < zs.length; i++) {
    z = zs[i]; if (!z._fit) continue;
    bestS = z.seed; bestP = 1e18;
    for (s = 0; s < 40; s++) { z.seed = s; pen = penalty(i) + s * 0.01; if (pen < bestP) { bestP = pen; bestS = s; } }
    z.seed = bestS;
  }
  for (i = 0; i < zs.length; i++) delete zs[i]._fit;
  return world;
};
DriftEngine.shapeAt = shapeAt; DriftEngine.shapeR = zR; DriftEngine.shapeGap = shapeGap;

// ---------------------------------------------------------------- passages
// A passage between two zones on one layer is a path from the centre of one to the centre of the other. Its style (straight, bowed, S-bend,
// wiggle or switchback) comes from the exit's id and its `seed`; `bend` scales how far it wanders (0 = straight) and `w` is how wide it is.
// The mouths flare out where the passage meets a zone, so it opens into the area instead of ending at its edge.
var FLARE_LEN = 110, FLARE_ADD = 55;
function catmull(P, step) {
  var out = [], i, j, p0, p1, p2, p3, n, t, t2, t3;
  for (i = 0; i < P.length - 1; i++) {
    p0 = P[Math.max(0, i - 1)]; p1 = P[i]; p2 = P[i + 1]; p3 = P[Math.min(P.length - 1, i + 2)];
    n = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step));
    for (j = 0; j < n; j++) {
      t = j / n; t2 = t * t; t3 = t2 * t;
      out.push({
        x: 0.5 * (2 * p1.x + (p2.x - p0.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (3 * p1.x - p0.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (p2.y - p0.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (3 * p1.y - p0.y - 3 * p2.y + p3.y) * t3)
      });
    }
  }
  out.push({ x: P[P.length - 1].x, y: P[P.length - 1].y });
  return out;
}
function exitKey(A, B, e) { return [A.x, A.y, zrad(A), A.seed | 0, A.irr == null ? 1 : A.irr, B.x, B.y, zrad(B), B.seed | 0, B.irr == null ? 1 : B.irr, e.seed | 0, e.bend == null ? 1 : e.bend, e.w || 120, e.style == null ? -1 : e.style]; }
function exitGeom(A, B, e) {
  var key = exitKey(A, B, e), g = e._g, i;
  if (g) { for (i = 0; i < key.length; i++) if (g.key[i] !== key[i]) { g = null; break; } if (g) { if (e.trail) { var mp0 = pathPt(g, g.sM); e.x = Math.round(mp0.x); e.y = Math.round(mp0.y); } return g; } }
  var dx = B.x - A.x, dy = B.y - A.y, L0 = Math.hypot(dx, dy) || 1, ux = dx / L0, uy = dy / L0, nx = -uy, ny = ux;
  var id = e.id + '|' + (e.seed | 0), h = hashStr(id + 's'), h2 = hashStr(id + 'd'), h3 = hashStr(id + 'm'), bend = e.bend == null ? 1 : e.bend, w0 = e.w || 120;
  var sg = h2 < 0.5 ? -1 : 1, mag = 0.75 + 0.5 * h3, st = e.style != null ? Math.max(0, Math.min(5, e.style | 0)) : Math.floor(hashStr(e.id + '|style') * 6), ctl = [];      // which kind of path it is belongs to the passage; the seed only changes which way it leans and how far
  if (st === 5 && 0.3 * L0 < w0 + 130) st = 3;                       // not enough room for a switchback
  if (bend > 0.02) {
    if (st === 1 || st === 2) ctl = [[0.5, sg * 0.17 * L0 * mag]];
    else if (st === 3) ctl = [[0.27, sg * 0.12 * L0 * mag], [0.73, -sg * 0.12 * L0 * mag]];
    else if (st === 4) ctl = [[0.18, sg * 0.07 * L0 * mag], [0.5, -sg * 0.07 * L0 * mag], [0.82, sg * 0.07 * L0 * mag]];
    else if (st === 5) {      // hairpins packed into the open ground between the two areas: back and forth across the way, a little further along each time
      var rA = zRto(A, B.x, B.y), rB = zRto(B, A.x, A.y), span = Math.max(1, L0 - rA - rB), n = Math.max(2, Math.min(7, Math.floor(span / (w0 + 130)))), sp = span / n, a = 0.55 * sp * (0.9 + 0.2 * h3), k;
      for (k = 0; k < n; k++) ctl.push([(rA + (k + 0.5) * sp) / L0, (k % 2 ? -sg : sg) * a]);
    }
  }
  var P = [{ x: A.x, y: A.y }];
  ctl.forEach(function (c) { P.push({ x: A.x + ux * L0 * c[0] + nx * c[1] * bend, y: A.y + uy * L0 * c[0] + ny * c[1] * bend }); });
  P.push({ x: B.x, y: B.y });
  var pts = catmull(P, 12), s = 0;
  pts[0].s = 0; for (i = 1; i < pts.length; i++) { s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); pts[i].s = s; }
  var L = s, sA = L * 0.3, sB = L * 0.3, p;
  for (i = 0; i < pts.length; i++) { p = pts[i]; if (Math.hypot(p.x - A.x, p.y - A.y) >= zRto(A, p.x, p.y)) { sA = p.s; break; } }
  for (i = pts.length - 1; i >= 0; i--) { p = pts[i]; if (Math.hypot(p.x - B.x, p.y - B.y) >= zRto(B, p.x, p.y)) { sB = L - p.s; break; } }
  g = { key: key, pts: pts, L: L, sA: sA, sB: sB, w0: w0, style: st, straight: L0, sM: (sA + L - sB) / 2 };      // sM: the middle of the open ground between the two zones
  if (e.trail) { var mp = pathPt(g, g.sM); e.x = Math.round(mp.x); e.y = Math.round(mp.y); }      // a trail between layers: its two halves meet here, and this is where you pass from one layer to the other
  Object.defineProperty(e, '_g', { value: g, writable: true, enumerable: false, configurable: true });    // cached on the exit, never saved
  return g;
}
function trailRange(A, e, g, layer) {      // the part of a trail that lies on this layer: the half from the zone on this layer up to where the halves meet
  return layerOf(A) === layer ? [0, g.sM] : [g.sM, g.L];
}
function exitWidthAt(g, s) {
  var fa = Math.max(0, Math.min(1, 1 - (s - g.sA) / FLARE_LEN)), fb = Math.max(0, Math.min(1, 1 - ((g.L - g.sB) - s) / FLARE_LEN)), f = Math.max(fa, fb);
  return g.w0 + FLARE_ADD * f * f;
}
function pathNear(g, x, y, r0, r1) {      // r0, r1 (optional): only look at the part of the path between those arc lengths
  var p = g.pts, n = p.length, best = 1e18, bx = 0, by = 0, bs = 0, i, ax, ay, vx, vy, l2, t, qx, qy, d2, ranged = r0 != null, t0, t1, sl;
  for (i = 0; i < n - 1; i++) {
    if (ranged && (p[i + 1].s < r0 || p[i].s > r1)) continue;
    ax = p[i].x; ay = p[i].y; vx = p[i + 1].x - ax; vy = p[i + 1].y - ay; l2 = vx * vx + vy * vy;
    t = l2 > 0 ? ((x - ax) * vx + (y - ay) * vy) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    if (ranged) { sl = p[i + 1].s - p[i].s; if (sl > 0) { t0 = (r0 - p[i].s) / sl; t1 = (r1 - p[i].s) / sl; if (t < t0) t = Math.max(0, t0); if (t > t1) t = Math.min(1, t1); } }
    qx = ax + vx * t; qy = ay + vy * t; d2 = (x - qx) * (x - qx) + (y - qy) * (y - qy);
    if (d2 < best) { best = d2; bx = qx; by = qy; bs = p[i].s + t * (p[i + 1].s - p[i].s); }
  }
  return { d: Math.sqrt(best), x: bx, y: by, s: bs };
}
function pathPt(g, s) {         // the point at arc length s along the path, and which way it is heading
  var p = g.pts, lo = 0, hi = p.length - 1, m, t, a, b;
  s = Math.max(0, Math.min(g.L, s));
  while (hi - lo > 1) { m = (lo + hi) >> 1; if (p[m].s <= s) lo = m; else hi = m; }
  a = p[lo]; b = p[hi]; t = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
  var dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
  return { x: a.x + dx * t, y: a.y + dy * t, tx: dx / d, ty: dy / d };
}
// Picks a seed for each passage that has none, so that it keeps clear of the zones it does not join and of other passages.
var WORLD_W = 5700, WORLD_H = 5700;
DriftEngine.fitPaths = function (world, force) {
  var zs = world.zones, ex = world.exits || [], byId = {}, pass, k, s, e, A, B;
  zs.forEach(function (z) { byId[z.id] = z; });
  function same(f) { var a = byId[f.a], b = byId[f.b]; return a && b && layerOf(a) === layerOf(b); }
  function fits(f) { return same(f) || (f.trail && byId[f.a] && byId[f.b]); }
  function penalty(e) {
    var A = byId[e.a], B = byId[e.b], g = exitGeom(A, B, e), pen = 0, sgt, p, q, i, O, hw, f, gf, m, dc;
    for (sgt = g.sA; sgt <= g.L - g.sB; sgt += 16) {
      p = pathPt(g, sgt); hw = exitWidthAt(g, sgt) / 2;
      if (p.x < hw + 25 || p.x > WORLD_W - hw - 25 || p.y < hw + 25 || p.y > WORLD_H - hw - 25) pen += 4000;
      for (var s2 = sgt + 100; s2 <= g.L - g.sB; s2 += 16) {      // a passage folding back near itself would make the nearest point jump between folds
        q = pathPt(g, s2); m = hw + exitWidthAt(g, s2) / 2 + 100 - Math.hypot(p.x - q.x, p.y - q.y); if (m > 0) pen += m * m * 3;
      }
      var lyr = layerOf(A) === layerOf(B) || sgt <= g.sM ? layerOf(A) : layerOf(B);      // a trail between layers is on the first zone's layer for its first half and the other's for the second
      for (i = 0; i < zs.length; i++) {
        O = zs[i]; if (O === A || O === B || layerOf(O) !== lyr) continue;
        m = zRto(O, p.x, p.y) + hw + 18 - Math.hypot(p.x - O.x, p.y - O.y); if (m > 0) pen += m * m;
      }
      for (i = 0; i < ex.length; i++) {
        f = ex[i]; if (f === e || !byId[f.a] || !byId[f.b]) continue;
        var fr = null;      // the part of the other exit that lies on this layer
        if (same(f)) { if (layerOf(byId[f.a]) !== lyr) continue; }
        else if (f.trail) { if (layerOf(byId[f.a]) !== lyr && layerOf(byId[f.b]) !== lyr) continue; }
        else continue;
        gf = exitGeom(byId[f.a], byId[f.b], f); if (f.trail && !same(f)) fr = trailRange(byId[f.a], f, gf, lyr);
        q = fr ? pathNear(gf, p.x, p.y, fr[0], fr[1]) : pathNear(gf, p.x, p.y);
        var shared = (f.a === e.a || f.a === e.b) ? byId[f.a] : (f.b === e.a || f.b === e.b) ? byId[f.b] : null;
        if (shared) { dc = Math.hypot(p.x - shared.x, p.y - shared.y) - zRto(shared, p.x, p.y); if (dc < 90) continue; }
        m = hw + exitWidthAt(gf, q.s) / 2 + 24 - q.d; if (m > 0) pen += m * m;
      }
    }
    [pathPt(g, g.sA), pathPt(g, g.L - g.sB)].forEach(function (gp) {      // keep the point where a passage opens out of an area away from that area's stairways, so a stairway is only ever heard as its own two areas
      for (var j = 0; j < ex.length; j++) { var st = ex[j]; if (st.x == null || st.trail || layerOf(byId[st.a]) !== layerOf(A) && layerOf(byId[st.b]) !== layerOf(A)) continue; var dd2 = Math.hypot(gp.x - st.x, gp.y - st.y); if (dd2 < 330) pen += (330 - dd2) * (330 - dd2); }
    });
    return pen;
  }
  ex.forEach(function (f) { if (fits(f) && (force || f.seed == null)) { f.seed = 0; f._fit = true; } });
  for (pass = 0; pass < 2; pass++) ex.forEach(function (f) {
    if (!f._fit) return;
    var bestS = f.seed, bestP = 1e18, pen;
    for (s = 0; s < 40; s++) { f.seed = s; pen = penalty(f) + s * 0.01; if (pen < bestP) { bestP = pen; bestS = s; } }
    f.seed = bestS;
  });
  ex.forEach(function (f) { delete f._fit; if (f.trail && byId[f.a] && byId[f.b]) exitGeom(byId[f.a], byId[f.b], f); });      // and put each trail's meeting point where its path now says
  return world;
};
DriftEngine.exitGeom = function (world, e) {
  var A = null, B = null; world.zones.forEach(function (z) { if (z.id === e.a) A = z; if (z.id === e.b) B = z; });
  return A && B ? exitGeom(A, B, e) : null;
};
DriftEngine.defaultExitWidth = function (id) { return [62, 70, 80, 96, 118, 140, 170, 200][Math.floor(hashStr(id + 'w') * 8)]; };
DriftEngine.exitGeomZ = exitGeom; DriftEngine.trailRange = trailRange; DriftEngine.pathNear = pathNear; DriftEngine.pathPt = pathPt; DriftEngine.exitWidthAt = exitWidthAt;
// Monster-Hunter-style world: every zone is an area with a few exits to the zones next to it. Inside an area you hear that zone;
// near an exit a little of the zone beyond it leaks through, and in the passage between two zones you hear the two of them cross over.
// A zone is never affected by a zone it has no exit to, however close it sits on the map.
var LEAK_C = 0.45, LEAK_X = 1.0, LEAK_SPAN = 170, LEAK_SPAN_X = 125;   // how hard the zone beyond an exit pulls at its gate (a stairway pulls as hard as the zone you are in)
function graphWeights(world, x, y, layer) {
  var zs = world.zones, n = zs.length, ex = world.exits || [], byId = {}, i, k, e, A, B;
  for (i = 0; i < n; i++) byId[zs[i].id] = i;
  var own = -1, br = 1e18;
  for (i = 0; i < n; i++) { if (layerOf(zs[i]) !== layer) continue; var r = Math.hypot(x - zs[i].x, y - zs[i].y) / zRto(zs[i], x, y); if (r < br) { br = r; own = i; } }
  if (own < 0) return null;
  // what you hear when you are in zone zi: that zone, plus a share of each zone it exits into that grows as you near the exit
  function vec(zi) {
    var Z = zs[zi], v = [], tot = 1, j;
    for (j = 0; j < n; j++) v.push(0); v[zi] = 1;
    for (var q = 0; q < ex.length; q++) {
      var f = ex[q], oi;
      if (f.a === Z.id) oi = byId[f.b]; else if (f.b === Z.id) { if (f.oneWay) continue; oi = byId[f.a]; } else continue;   // a one-way exit only counts for the zone it leaves
      if (oi == null) continue;
      var O = zs[oi], gx, gy, c, sp;
      if (layerOf(O) !== layerOf(Z) && !f.trail) { gx = f.x; gy = f.y; c = f.oneWay ? LEAK_C : LEAK_X; sp = LEAK_SPAN_X; }
      else {
        var fg = exitGeom(zs[byId[f.a]], zs[byId[f.b]], f), gp = pathPt(fg, f.a === Z.id ? fg.sA : fg.L - fg.sB);   // the gate is where the passage leaves this zone's edge
        gx = gp.x; gy = gp.y; c = LEAK_C; sp = Math.min(LEAK_SPAN, Math.hypot(gx - Z.x, gy - Z.y) * 0.92);   // the leak never reaches the zone's own centre, however short the edge is there
      }
      var dg = Math.hypot(x - gx, y - gy) / sp;          // reaches LEAK_SPAN from the gate and not a step further
      if (dg < 1) { var lk = c * (1 - dg * dg) * (1 - dg * dg); v[oi] += lk; tot += lk; }
    }
    for (j = 0; j < n; j++) v[j] /= tot;
    return v;
  }
  if (br > 1) {      // out in a passage between two zones: cross over from the sound of one to the sound of the other
    var bd = 1e18, be = null, bq = null, bg = null;
    for (k = 0; k < ex.length; k++) {
      e = ex[k]; if (byId[e.a] == null || byId[e.b] == null) continue; A = zs[byId[e.a]]; B = zs[byId[e.b]];
      var trail = e.trail && layerOf(A) !== layerOf(B);
      if (!trail && (layerOf(A) !== layer || layerOf(B) !== layer)) continue;
      if (trail && layerOf(A) !== layer && layerOf(B) !== layer) continue;
      var g = exitGeom(A, B, e), rg = trail ? trailRange(A, e, g, layer) : null, q = rg ? pathNear(g, x, y, rg[0], rg[1]) : pathNear(g, x, y), edge = q.d - exitWidthAt(g, q.s) / 2;      // how far outside the passage's own edge; a trail only counts for its half on this layer
      if (edge < bd) { bd = edge; be = e; bq = q; bg = g; }
    }
    if (be && bd <= 40) {
      var ia = byId[be.a], ib = byId[be.b], span = bg.L - bg.sA - bg.sB, u = span > 1 ? (bq.s - bg.sA) / span : 0.5;
      u = Math.max(0, Math.min(1, u));
      var s = u * u * (3 - 2 * u), va = vec(ia), vb = vec(ib), out = [];
      for (i = 0; i < n; i++) out.push(va[i] * (1 - s) + vb[i] * s);
      return out;
    }
  }
  return vec(own);
}
function weightsAt(world, x, y, layer) {
  if (layer != null && world.exits && world.exits.length) { var g = graphWeights(world, x, y, layer); if (g) return g; }
  var zs = world.zones, raw = [], tot = 0, i;
  for (i = 0; i < zs.length; i++) { var w = zoneWeight(zs[i], x, y); raw.push(w); tot += w; }
  if (!(tot > 1e-9)) {
    var bi = 0, bd2 = 1e18;
    for (i = 0; i < zs.length; i++) { var d = Math.hypot(zs[i].x - x, zs[i].y - y); if (d < bd2) { bd2 = d; bi = i; } }
    return raw.map(function (_, k) { return k === bi ? 1 : 0; });
  }
  return raw.map(function (w) { return w / tot; });
}
function normT(t) {
  var o = {}, s = 0;
  TIMBRES.forEach(function (k) { o[k] = Math.max(0, (t && t[k]) || 0); s += o[k]; });
  if (s <= 0) { TIMBRES.forEach(function (k) { o[k] = 1 / TIMBRES.length; }); return o; }
  TIMBRES.forEach(function (k) { o[k] /= s; });
  return o;
}

function DriftEngine(world, opts) {
  opts = opts || {};
  this.world = world;
  this.rng = mulberry(opts.seed == null ? (Math.random() * 4294967296) >>> 0 : opts.seed);
  this.lite = false; this.baked = false; this.bank = null;
  this.backend = opts.backend;                    // where the C++ engine runs: an audio worklet in the browser, or a plain loop in tests
  this.ctx = this.backend.ctx || { sampleRate: this.backend.sampleRate, state: 'running' };
  this.offline = !!this.backend.offline;
  this._q = [];
  this.autoTick = opts.autoTick !== false;
  this.tau = opts.tau || world.tau || 3;
  this.master = opts.master == null ? 0.65 : opts.master;
  this.key = world.key == null ? 2 : world.key;
  this.baseMidi = 48 + this.key;
  this.x = world.zones.length ? world.zones[0].x : 0;
  this.y = world.zones.length ? world.zones[0].y : 0;
  this.ws = {}; this.sw = {}; this.eff = {}; this.acc = {};
  this.cur = {}; PKEYS.forEach(function (k) { this.cur[k] = DEFAULT_P[k]; }, this);
  this.curT = normT(null);
  this.modeIdx = 1;
  this.chord = null;
  this.recent = [];
  this.mix = { pad: 1, drone: 1, air: 1, notes: 1, accents: 1 };      // layer volumes, 0 to 1.5
  this.log = opts.log ? [] : null;
  this.onNote = null;
  this.layer = opts.layer == null ? null : opts.layer;
  this.started = false;
  this._osc = []; this._src = [];
  this.lastTick = null; this.lastApply = -1;
  this.nextMote = 0; this.nextChord = 0; this.nextGrit = 0;
  this._build();
}

DriftEngine.LADDER = LADDER;
DriftEngine.TIMBRES = TIMBRES;
DriftEngine.PKEYS = PKEYS;
DriftEngine.DEFAULT_P = DEFAULT_P;
DriftEngine.ACCENTS = ACCENTS;
DriftEngine.makeContext = function (rate) { return makeCtx(root.AudioContext || root.webkitAudioContext, rate); };
DriftEngine.subPresence = subPresence;
DriftEngine.zoneWeight = zoneWeight;
DriftEngine.weightsAt = weightsAt;
DriftEngine.layerOf = layerOf;
DriftEngine.mulberry = mulberry;

var P = DriftEngine.prototype;

// ---------------------------------------------------------------- the C++ engine's events and parameters
var E = { SET: 0, NOTE: 1, TONE: 2, KNOCK: 3, GUST: 4, SWELL: 5, FARBELL: 6, CALL: 7, GRIT: 8, IMPULSE: 9 };
var ID = { MASTER: 0, EQHI: 1, EQLO: 2, WETS: 3, WETL: 4, DLYWET: 5, MOTEBUS: 6, ACCBUS: 7, PADBUS: 8, DRONEBUS: 9, TEXBUS: 10, DRONELP: 11,
  GSUB: 12, GSINE: 13, GSAW: 14, DSINE: 15, DSAW: 16, DFIFTH: 17, DSUB: 18, PADLP: 19, PADSG: 24, SUBF: 29, SUBXF: 39, SUBSX: 49, WG: 59, WBP: 61 };
var TIMB_ID = { bell: 0, pluck: 1, glass: 2, breath: 3, drop: 4 };

P._ev = function (t, type, a, b, c, d, e, f, g, h, i, j) {
  this._q.push(t, type, a || 0, b || 0, c || 0, d || 0, e || 0, f || 0, g || 0, h || 0, i || 0, j || 0);
};
P._flush = function () { if (this._q.length) { this.backend.send(this._q); this._q = []; } };
P._set = function (t, id, v, tc) { this._ev(t, E.SET, id, v, tc || 0); };

P._build = function () {
  this.pad = []; this.wind = [{ mul: 0.9 }, { mul: 1.7 }];
  for (var i = 0; i < 5; i++) this.pad.push({ midi: null, cur: 0 });
  this.an = null;
};

// ---------------------------------------------------------------- control

P.setPosition = function (x, y, layer) { this.x = x; this.y = y; if (layer !== undefined) this.layer = layer; };
P.setTau = function (s) { this.tau = Math.max(0.05, s); };
P.setMaster = function (v) {
  this.master = v;
  if (this.started) { this._set(this.backend.now(), ID.MASTER, v, 0.1); this._flush(); }
};
P.setKey = function (k) {
  this.key = ((k % 12) + 12) % 12; this.baseMidi = 48 + this.key;
  var t = this.backend.now(), f0 = mtof(36 + this.key), tc = 1.5;
  this._set(t, ID.DSINE, f0, tc); this._set(t, ID.DSAW, f0, tc); this._set(t, ID.DFIFTH, mtof(55 + this.key), tc); this._set(t, ID.DSUB, f0 / 2, tc);
  if (this.chord) this._newChord(t, this.chord.root, 6);
  this._flush();
};

P.start = function () {
  var self = this, b = this.backend;
  var go = function () {
    if (!self.started) {
      var t0 = b.now();
      self.started = true;
      self.lastTick = null;
      self.nextMote = t0 + 2.5; self.nextChord = t0 + 20; self.nextGrit = t0 + 1;
      var f0 = mtof(36 + self.key);
      self._set(t0, ID.DSINE, f0, 0); self._set(t0, ID.DSAW, f0, 0); self._set(t0, ID.DFIFTH, mtof(55 + self.key), 0); self._set(t0, ID.DSUB, f0 / 2, 0);
      self._blend(0.05);
      self._newChord(t0, 0, 0);
      self._apply(t0, true);
      self._flush();
    }
    self._set(b.now(), ID.MASTER, self.master, 1.6); self._flush();
    if (self.autoTick && !self._timer) self._timer = setInterval(function () { self.tick(b.now()); }, 50);
    return self;
  };
  if (b.resume) return Promise.resolve(b.resume()).then(go);
  return Promise.resolve(go());
};

P.stop = function () {
  var b = this.backend;
  this._set(b.now(), ID.MASTER, 0, 0.25); this._flush();
  if (this._timer) { clearInterval(this._timer); this._timer = null; }
  if (b.suspend) { var self = this; setTimeout(function () { if (!self._timer) b.suspend(); }, 1200); }
};

P.state = function () {
  var w = {}, k; for (k in this.ws) w[k] = this.ws[k];
  var p = {}; PKEYS.forEach(function (q) { p[q] = this.cur[q]; }, this);
  var t = {}; TIMBRES.forEach(function (q) { t[q] = this.curT[q]; }, this);
  var sb = {}; for (k in this.eff) sb[k] = this.eff[k];
  return { x: this.x, y: this.y, weights: w, subs: sb, params: p, timbre: t, mode: LADDER[this.modeIdx].name, chord: this.chord ? { root: this.chord.root, midis: this.chord.midis.slice() } : null, key: this.key };
};

// Advance the engine to audio time `now`. Called by a timer in the browser, or by hand for offline renders.
P.tick = function (now) {
  if (!this.started) return;
  var dt = this.lastTick == null ? 0.05 : Math.min(0.5, Math.max(0, now - this.lastTick));
  this.lastTick = now;
  var oldMode = this.modeIdx;
  this._blend(dt);
  if (now - this.lastApply >= 0.1) { this.lastApply = now; this._apply(now, false); }
  if (this.baked) { this._bakedBeds(now); this._bakedChord(now); }
  else if (this.modeIdx !== oldMode && this.chord) this._newChord(now, this.chord.root, 7);
  else if (now >= this.nextChord) this._newChord(now, null, 5);
  var LA = 1.5;
  while (this.nextMote < now + LA) {
    var t = Math.max(this.nextMote, now + 0.03);
    this._mote(t);
    var dens = this.cur.density, mean = 9 - 8.2 * Math.pow(dens, 0.7);
    this.nextMote = t + Math.max(0.5, mean * 0.45 - Math.log(1 - this.rng()) * mean * 0.55);
  }
  this._gritRun(now, LA);
  this._accentsRun(now, LA);
  this._flush();
};

// ---------------------------------------------------------------- blending

P._blend = function (dt) {
  var zs = this.world.zones, n = zs.length, i, k;
  if (!n) return;
  var tw = weightsAt(this.world, this.x, this.y, this.layer);
  var a = 1 - Math.exp(-dt / Math.max(0.05, this.tau)), ws = this.ws, seen = {}, s2 = 0;
  for (i = 0; i < n; i++) {
    var id = zs[i].id;
    ws[id] = ws[id] == null ? tw[i] : ws[id] + (tw[i] - ws[id]) * a;
    s2 += ws[id]; seen[id] = 1;
  }
  for (k in ws) if (!seen[k]) delete ws[k];
  if (!(s2 > 0)) s2 = 1;
  var cur = this.cur, T = this.curT;
  PKEYS.forEach(function (q) { cur[q] = 0; });
  TIMBRES.forEach(function (q) { T[q] = 0; });
  for (i = 0; i < n; i++) {
    var z = zs[i], w = ws[z.id] / s2, zp = z.p || {}, zt = normT(z.timbre);
    PKEYS.forEach(function (q) { cur[q] += w * (zp[q] != null ? zp[q] : DEFAULT_P[q]); });
    TIMBRES.forEach(function (q) { T[q] += w * zt[q]; });
  }
  // sub-areas: smoothed presence inside their zone, plus small nudges to the blended settings
  var eff = this.eff, sw = this.sw, seenS = {}, j, key;
  for (i = 0; i < n; i++) {
    var zz = zs[i], zw = ws[zz.id] / s2, subs = zz.subs || [];
    for (j = 0; j < subs.length; j++) {
      var sb = subs[j], tg = subPresence(sb, this.x, this.y);
      sw[sb.id] = sw[sb.id] == null ? tg : sw[sb.id] + (tg - sw[sb.id]) * a;
      eff[sb.id] = sw[sb.id] * zw; seenS[sb.id] = 1;
      if (sb.dp) for (key in sb.dp) if (key !== 'mode' && cur[key] != null) cur[key] += eff[sb.id] * sb.dp[key];
    }
  }
  for (k in sw) if (!seenS[k]) { delete sw[k]; delete eff[k]; }
  PKEYS.forEach(function (q) { cur[q] = q === 'mode' ? clamp(cur[q], 0, 5) : clamp(cur[q], 0, 1); });
  // the pad follows the mode with a little hysteresis so it never flutters at a boundary
  if (Math.abs(cur.mode - this.modeIdx) > 0.62) this.modeIdx = clamp(Math.round(cur.mode), 0, 5);
};

// Push the blended settings onto the audio graph.
P._apply = function (now, snap) {
  var P_ = this.cur, tc = snap ? 0.001 : 0.28, self = this, M = this.mix;
  var st = function (id, v) { self._set(now, id, v, tc); };
  var cut = 700 * Math.pow(2, P_.bright * 3.5);
  st(ID.EQHI, lerp(-8, 6, P_.bright)); st(ID.EQLO, lerp(-5, 4, P_.depth));
  for (var i = 0; i < 5; i++) { st(ID.PADLP + i, cut * (0.86 + 0.07 * i)); st(ID.PADSG + i, 1.0 * P_.shimmer * P_.shimmer); }
  st(ID.PADBUS, 0.175 * M.pad); st(ID.DRONEBUS, 0.22 * M.drone); st(ID.TEXBUS, M.air);
  st(ID.DRONELP, 110 + 560 * P_.bright);
  st(ID.GSUB, 0.04 + 0.2 * P_.depth); st(ID.GSINE, 0.14 + 0.16 * P_.depth); st(ID.GSAW, 0.08 + 0.06 * P_.depth);
  for (var k = 0; k < 2; k++) { st(ID.WG + k, (k ? 0.48 : 0.64) * P_.air); st(ID.WBP + k, this.wind[k].mul * (260 + 900 * P_.bright)); }
  st(ID.WETL, 0.12 + 0.95 * Math.pow(P_.space, 1.3)); st(ID.WETS, 0.5 * (1 - 0.6 * P_.space));
  st(ID.DLYWET, 0.1 + 0.55 * P_.space);
  st(ID.MOTEBUS, 1.2 * M.notes);
  st(ID.ACCBUS, 0.9 * (M.accents == null ? 1 : M.accents));
};

// ---------------------------------------------------------------- harmony

P._validRoots = function (scale) {
  var out = [];
  for (var d = 0; d < 7; d++) {
    var up = d + 4, fifth = scale[up % 7] + (up >= 7 ? 12 : 0) - scale[d];
    if (fifth === 7) out.push(d);
  }
  return out;
};
function degSemi(scale, deg) { return scale[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7); }

// Give each pad slot the chord tone that needs the least movement, so shared notes simply keep sounding.
function assignVoices(old, nw) {
  var n = nw.length, best = nw.slice(), bc = 1e9, used = [], arr = [];
  (function rec(i, cost) {
    if (cost >= bc) return;
    if (i === n) { bc = cost; best = arr.slice(); return; }
    for (var k = 0; k < n; k++) {
      if (used[k]) continue;
      var d = old[i] == null ? 0 : Math.abs(nw[k] - old[i]);
      used[k] = 1; arr[i] = nw[k];
      rec(i + 1, cost + (d === 0 ? 0 : 3 + d));
      used[k] = 0;
    }
  })(0, 0);
  return best;
}

P._voiceSlot = function (slot, i, midi, t, first, xfade) {
  var f = mtof(midi), A = slot.cur, self = this;
  var tc = Math.max(0.05, xfade / 3);
  if (first || slot.midi == null) { this._set(t, ID.SUBF + i * 2, f, 0); this._set(t, ID.SUBF + i * 2 + 1, f, 0); }
  else if (midi === slot.midi) return;
  else if (Math.abs(midi - slot.midi) <= 2) { this._set(t, ID.SUBF + i * 2 + A, f, tc); }
  else {
    var N = 1 - A;
    this._set(t, ID.SUBF + i * 2 + N, f, 0);
    this._set(t, ID.SUBXF + i * 2 + N, 1, tc); this._set(t, ID.SUBSX + i * 2 + N, 1, tc);
    this._set(t, ID.SUBXF + i * 2 + A, 0, tc); this._set(t, ID.SUBSX + i * 2 + A, 0, tc);
    slot.cur = N;
  }
  slot.midi = midi;
};

P._newChord = function (t, forceRoot, glide) {
  var self = this, Pm = this.cur, scale = LADDER[this.modeIdx].o, valid = this._validRoots(scale), root = 0, i;
  if (forceRoot != null && valid.indexOf(forceRoot) >= 0) root = forceRoot;
  else {
    var wts = valid.map(function (d) {
      var w = ROOTW[d];
      if (d === 1 || d === 2 || d === 6) w *= 1 + 2 * Pm.tension;
      if (self.chord && self.chord.root === d) w *= 0.25;
      return w;
    });
    var tot = wts.reduce(function (a, b) { return a + b; }, 0), r = this.rng() * tot;
    root = valid[valid.length - 1];
    for (i = 0; i < valid.length; i++) { r -= wts[i]; if (r <= 0) { root = valid[i]; break; } }
  }
  var flav = Pm.tension < 0.28 ? 0 : Pm.tension < 0.62 ? 1 : 2;
  var offs = FLAVORS[flav].map(function (s) { return degSemi(scale, root + s); });
  var base = this.baseMidi;
  var midis = offs.map(function (o) { var m = base + o; while (m > 80) m -= 12; while (m < 53) m += 12; return m; }).sort(function (a, b) { return a - b; });
  if (this.pad.length < midis.length) midis = [midis[0], midis[2], midis[4]];   // lite: low, middle and top voice only
  var first = glide === 0, xfade = (glide || 5) * (0.8 + 0.5 * this.rng());
  var slots = assignVoices(this.pad.map(function (v) { return v.midi; }), midis);
  this.pad.forEach(function (v, k) { self._voiceSlot(v, k, slots[k], t, first, xfade); });
  var pcs = [];
  offs.forEach(function (o) { var q = ((o % 12) + 12) % 12; if (pcs.indexOf(q) < 0) pcs.push(q); });
  this.chord = { root: root, flav: flav, pcs: pcs, midis: midis };
  this.nextChord = t + lerp(52, 16, Pm.motion) * (0.8 + 0.5 * this.rng());
  if (this.log) this.log.push({ t: t, type: 'chord', root: root, flav: flav, mode: LADDER[this.modeIdx].name, midis: midis.slice(), pcs: pcs.slice() });
};

// Pitch-class weights for the next note: blend of the two nearest modes, chord tones favoured,
// notes a semitone away from a chord tone discouraged.
P._pcw = function () {
  var m = clamp(this.cur.mode, 0, 5), lo = Math.floor(m), hi = Math.min(5, lo + 1), f = m - lo, w = [], pc;
  for (pc = 0; pc < 12; pc++) w.push(0);
  [[lo, 1 - f], [hi, f]].forEach(function (pr) {
    var sc = LADDER[pr[0]].o;
    for (var k = 0; k < 7; k++) w[sc[k]] += pr[1] * DEGW[k];
  });
  var ch = this.chord;
  if (ch) {
    var T = this.cur.tension;
    for (pc = 0; pc < 12; pc++) {
      if (w[pc] <= 0) continue;
      if (ch.pcs.indexOf(pc) >= 0) { w[pc] *= 3.2; continue; }
      var clash = ch.pcs.some(function (q) { var d = (pc - q + 12) % 12; return d === 1 || d === 11; });
      if (clash) w[pc] *= 0.12 + 0.35 * T;
    }
  }
  return w;
};

P._pickPitch = function (center, prev) {
  var w = this._pcw(), base = this.baseMidi, lo = prev == null ? center - 9 : prev - 5, hi = prev == null ? center + 9 : prev + 5;
  var cands = [], tot = 0;
  for (var m = Math.ceil(lo); m <= hi; m++) {
    if (m < 48 || m > 96) continue;
    var ww = w[((m - base) % 12 + 12) % 12];
    if (ww <= 0) continue;
    ww *= prev == null ? Math.exp(-Math.pow((m - center) / 6, 2)) : Math.exp(-Math.pow((m - prev) / 3.2, 2));
    if (prev != null && m === prev) ww *= 0.35;
    cands.push([m, ww]); tot += ww;
  }
  if (!tot) return Math.round(center);
  var r = this.rng() * tot;
  for (var i = 0; i < cands.length; i++) { r -= cands[i][1]; if (r <= 0) return cands[i][0]; }
  return cands[cands.length - 1][0];
};

P._pickTimbre = function () {
  var r = this.rng(), T = this.curT;
  for (var i = 0; i < TIMBRES.length; i++) { r -= T[TIMBRES[i]]; if (r <= 0) return TIMBRES[i]; }
  return TIMBRES[TIMBRES.length - 1];
};

// One gesture: a note, sometimes followed by a short stepwise answer, sometimes an echo of something recent.
P._mote = function (t) {
  var Pm = this.cur, rng = this.rng, timbre = this._pickTimbre(), center = 50 + 34 * Pm.register;
  var n = 1; if (rng() < 0.1 + 0.5 * Pm.density) n += 1 + Math.floor(rng() * 2);
  var prev = null, tt = t;
  for (var i = 0; i < n; i++) {
    var m;
    if (i === 0 && this.recent.length > 2 && rng() < 0.28) {
      m = this.recent[Math.floor(rng() * this.recent.length)];
      var w = this._pcw(), mx = Math.max.apply(null, w);
      if (w[((m - this.baseMidi) % 12 + 12) % 12] < 0.35 * mx) m = this._pickPitch(center, null);
    } else m = this._pickPitch(center, prev);
    this._note(tt, m, 0.5 + 0.4 * rng(), timbre);
    prev = m; tt += 0.38 + rng() * 0.55;
    this.recent.push(m); if (this.recent.length > 6) this.recent.shift();
  }
};

// ---------------------------------------------------------------- voices

P._note = function (t, m, vel, timbre) {
  var f = mtof(m);
  var level = vel * TRIM[timbre] * clamp(1.1 - (m - 60) / 110, 0.7, 1.15);
  var pan = this.rng() * 1.5 - 0.75, noff = timbre === 'breath' ? this.rng() * 3 : 0;
  this._ev(t, E.NOTE, TIMB_ID[timbre], f, level, pan, noff);
  if (this.log) this.log.push({ t: t, type: 'note', midi: m, timbre: timbre, vel: vel, modeF: this.cur.mode, chordPcs: this.chord ? this.chord.pcs.slice() : [], base: this.baseMidi });
  if (this.onNote) { try { this.onNote(t, m, timbre, vel); } catch (e) { /* UI callback failed, ignore */ } }
};

// Sparse dust: tiny filtered clicks, more of them where the grit setting is high.
P._gritRun = function (now, la) {
  var rate = this.cur.grit * 8 * (this.mix.grit == null ? 1 : this.mix.grit);
  if (rate < 0.05) { this.nextGrit = Math.max(this.nextGrit, now); return; }
  while (this.nextGrit < now + la) {
    var t = Math.max(this.nextGrit, now), r = this.rng;
    var f = 1500 + r() * 5000, q = 3 + r() * 4, pan = r() * 1.8 - 0.9, amp = 0.05 + 0.12 * r(), dur = 0.012 + 0.03 * r(), off = r() * 3;
    this._ev(t, E.GRIT, f, q, amp, dur, pan, off);
    this.nextGrit = t + (-Math.log(1 - r()) / rate);
  }
};


// ---------------------------------------------------------------- baked sound (played from pre-rendered audio)

function bedPos(v, now) { return (v.pos + (now - v.tp) * v.rate) % v.len; }

// Pitch shift that moves the rendered key (D) to the chosen key, kept within a tritone either way.
P._bedShift = function () { return ((this.key - 2 + 6) % 12 + 12) % 12 - 6; };
P._bedRetune = function (now) {
  this.bedRate = Math.pow(2, this._bedShift() / 12);
  for (var id in this.beds) {
    var v = this.beds[id]; v.pos = bedPos(v, now); v.tp = now; v.rate = this.bedRate;
    v.src.playbackRate.setTargetAtTime(this.bedRate, now, 1.2);
  }
};

// Keep a looping bed playing for every zone you can hear, each at the volume of its blend weight.
P._bakedBeds = function (now) {
  var B = this.bank.beds, zs = this.world.zones, c = this.ctx, i, id, w = {}, tot = 0, first = null;
  for (i = 0; i < zs.length; i++) {
    id = zs[i].id; if (!B.zones[id]) continue;
    if (first == null) first = id;
    var x = this.ws[id] || 0; if (x >= 0.01) { w[id] = x; tot += x; }
  }
  if (tot <= 0 && first != null) { w[first] = 1; tot = 1; }
  for (id in w) {
    var g = Math.sqrt(w[id] / tot), v = this.beds[id], z = B.zones[id];
    if (!v) {
      var src = c.createBufferSource(), gn = this._G(0), dl = c.createDelay(0.1), mg = c.createChannelMerger(2);
      src.buffer = B.buffer; src.loop = true; src.loopStart = z.start; src.loopEnd = z.start + z.len; src.playbackRate.value = this.bedRate;
      dl.delayTime.value = 0.016 + 0.004 * this.rng();
      src.connect(gn); gn.connect(mg, 0, 0); gn.connect(dl); dl.connect(mg, 0, 1); mg.connect(this.bedBus);
      var p0 = this.rng() * z.len;
      src.start(now, z.start + p0);
      v = this.beds[id] = { src: src, g: gn, dl: dl, mg: mg, len: z.len, pos: p0, tp: now, rate: this.bedRate, low: null };
    }
    v.g.gain.setTargetAtTime(g, now, 0.2); v.low = null;
  }
  for (id in this.beds) {
    if (w[id] != null) continue;
    var u = this.beds[id];
    u.g.gain.setTargetAtTime(0, now, 0.2);
    if (u.low == null) u.low = now;
    else if (now - u.low > 2.5) { try { u.src.stop(); u.src.disconnect(); u.g.disconnect(); u.dl.disconnect(); u.mg.disconnect(); } catch (e) { /* gone */ } delete this.beds[id]; }
  }
};

// The notes follow the chord that is actually sounding in the loudest bed.
P._bakedChord = function (now) {
  var B = this.bank.beds, best = null, bw = -1, id;
  for (id in this.beds) { var x = this.ws[id] || 0; if (x > bw) { bw = x; best = id; } }
  if (best == null) return;
  var list = B.zones[best].chords, v = this.beds[best], p = bedPos(v, now), k = list.length - 1, i;
  for (i = 0; i < list.length; i++) if (list[i].t <= p) k = i; else break;
  var tag = best + '#' + k;
  if (tag === this.chordTag) return;
  this.chordTag = tag;
  var ch = list[k];
  this.chord = { root: ch.root, flav: ch.flav, pcs: ch.pcs.slice(), midis: ch.midis.slice() };
  if (this.log) this.log.push({ t: now, type: 'chord', root: ch.root, flav: ch.flav, mode: LADDER[this.modeIdx].name, midis: ch.midis.slice(), pcs: ch.pcs.slice() });
};

// A little sound: the same dice and the same note choices as the synthesised version, played from a rendered sample.
P._accentBaked = function (t, a, eff, subId) {
  var c = this.ctx, rng = this.rng, self = this, kind = a.k, A = this.bank.acc, list = A.items[kind];
  if (!list || !list.length) return;
  var lvl = (a.lvl == null ? 1 : a.lvl) * Math.sqrt(clamp(eff, 0, 1));
  var reg = a.reg == null ? 0.6 : a.reg, center = 50 + 34 * reg;
  var pn = this._pan(rng() * 1.6 - 0.8); pn.connect(this.accBus);
  var live = 0;
  function play(m, t0, gain) {
    var best = 1e9, cand = [], i, d;
    for (i = 0; i < list.length; i++) {
      d = m == null ? 0 : Math.abs(list[i].midi - m);
      if (d < best - 0.01) { best = d; cand = [list[i]]; } else if (Math.abs(d - best) <= 0.01) cand.push(list[i]);
    }
    var smp = cand[Math.floor(rng() * cand.length)];
    var src = c.createBufferSource(), g = self._G(gain * (0.85 + 0.3 * rng()));
    src.buffer = A.buffer; src.playbackRate.value = (m == null ? 1 : clamp(Math.pow(2, (m - smp.midi) / 12), 0.7, 1.42)) * Math.pow(2, (rng() - 0.5) * 30 / 1200);
    src.connect(g); g.connect(pn); live++;
    src.onended = function () { try { g.disconnect(); } catch (e) { /* gone */ } if (--live <= 0) { try { pn.disconnect(); } catch (e) { /* gone */ } } };
    src.start(t0, smp.start, smp.dur);
  }
  var n, prev, t0, m, i, k;
  switch (kind) {
    case 'chime': n = 1 + Math.floor(rng() * 3); prev = null; t0 = t;
      for (i = 0; i < n; i++) { m = this._pickPitch(center, prev); prev = m; play(m, t0, lvl); t0 += 0.16 + rng() * 0.4; } break;
    case 'chirp': n = 2 + Math.floor(rng() * 3); prev = null; t0 = t;
      for (i = 0; i < n; i++) { m = this._pickPitch(center, prev); prev = m; play(m, t0, lvl); t0 += 0.1 + rng() * 0.1; } break;
    case 'wood': n = 1 + Math.floor(rng() * 3); prev = null; t0 = t;
      for (i = 0; i < n; i++) { m = this._pickPitch(center, prev); prev = m; play(m, t0, lvl); t0 += 0.2 + rng() * 0.35; } break;
    case 'bubble': n = 2 + Math.floor(rng() * 4); prev = null; t0 = t;
      for (i = 0; i < n; i++) { m = this._pickPitch(center, prev); prev = m; play(m, t0, lvl); t0 += 0.06 + rng() * 0.16; } break;
    case 'drip': n = 1 + Math.floor(rng() * 2); t0 = t;
      for (i = 0; i < n; i++) { play(this._pickPitch(center, null), t0, lvl); t0 += 0.4 + rng() * 0.8; } break;
    case 'sparkle': n = 4 + Math.floor(rng() * 3); prev = null; t0 = t;
      for (i = 0; i < n; i++) {
        m = this._pickPitch(center, prev);
        for (k = 0; k < 4 && prev != null && m <= prev; k++) m = this._pickPitch(center, prev);
        m = Math.min(100, m); prev = m; play(m, t0, lvl * (1 - i * 0.07)); t0 += 0.07 + rng() * 0.05;
      } break;
    case 'call': {
      var c1 = this._pickPitch(center, null), c2 = c1 - 3;
      for (k = 0; k < 6; k++) { var cd = this._pickPitch(c1 - 4, c1); if (cd < c1) { c2 = cd; break; } }
      play(c1, t, lvl); play(c2, t + 0.55, lvl); break;
    }
    case 'farbell': {
      var pcs2 = this.chord ? this.chord.pcs : [0, 7], mb = this.baseMidi + pcs2[Math.floor(rng() * pcs2.length)];
      while (mb < 55) mb += 12; while (mb > 70) mb -= 12;
      play(mb, t, lvl); break;
    }
    case 'swell': {
      var pcs = this.chord ? this.chord.pcs : [0, 7], ms = this.baseMidi - 12 + pcs[Math.floor(rng() * pcs.length)];
      if (ms < 40) ms += 12;
      play(ms, t, lvl); break;
    }
    case 'thump': play(this.baseMidi - 12, t, lvl); break;
    case 'gust': play(null, t, lvl); break;
    default: break;
  }
  if (this.log) this.log.push({ t: t, type: 'accent', kind: kind, eff: eff, sub: subId || null });
  if (this.onAccent) { try { this.onAccent(t, kind, eff, subId); } catch (e) { /* UI callback failed, ignore */ } }
};

// ---------------------------------------------------------------- sub-area sounds

// Every sound a sub-area owns rolls dice at its own rate. The roll only succeeds in proportion to how present
// the sub-area is, so walking out of one area fades its sounds away while the next area's sounds fade in.
P._accentsRun = function (now, la) {
  var zs = this.world.zones, i, j, q, rng = this.rng;
  for (i = 0; i < zs.length; i++) {
    var subs = zs[i].subs || [];
    for (j = 0; j < subs.length; j++) {
      var sb = subs[j], eff = this.eff[sb.id] || 0, list = sb.acc || [];
      for (q = 0; q < list.length; q++) {
        var a = list[q], rate = Math.max(0.005, (a.rate || 0.05) * (this.lite ? 0.7 : 1)), key = sb.id + ':' + q, st = this.acc[key];
        if (!st) st = this.acc[key] = { next: now + rng() / rate };
        while (st.next < now + la) {
          var t = Math.max(st.next, now + 0.03), e = this.eff[sb.id] || 0;
          if (e > 0.05 && rng() < Math.min(1, e * 1.2)) this._accent(t, a, e, sb.id);
          st.next = t + Math.max(0.4, -Math.log(1 - rng()) / rate);
        }
      }
    }
  }
};

P._accent = function (t, a, eff, subId) {
  var rng = this.rng, self = this, kind = a.k;
  var lvl = (a.lvl == null ? 1 : a.lvl) * Math.sqrt(clamp(eff, 0, 1)) * (AC_TRIM[kind] || 0.4);
  var reg = a.reg == null ? 0.6 : a.reg, center = 50 + 34 * reg, wet = a.wet == null ? 0.4 : a.wet;
  var pan = a._pan != null ? a._pan : rng() * 1.6 - 0.8, send = wet > 0.02 ? wet * 0.8 : 0;
  function pick(prev) { return a._midi != null ? a._midi : self._pickPitch(center, prev); }
  // one pitched blip: soft attack, exponential tail, optional glide
  function tone(type, f, t0, att, tc, peak, f2, glideT) { self._ev(t0, E.TONE, type === 'triangle' ? 1 : 0, f, att, tc, peak, f2 || 0, glideT || 0, pan, send); }
  // a tiny soft knock of filtered noise
  function knock(t0, f, peak, type) { self._ev(t0, E.KNOCK, f, peak, type === 'lowpass' ? 1 : 0, pan, send, rng() * 3); }
  var n, prev, t0, m, f, k, i;
  switch (kind) {
    case 'chime':
      n = a._n || (1 + Math.floor(rng() * 3)); prev = null; t0 = t;
      for (i = 0; i < n; i++) {
        m = pick(prev); prev = m; f = mtof(m);
        tone('sine', f, t0, 0.003, 1.0, lvl, 0, 0); tone('sine', f * 2.76, t0, 0.003, 0.35, lvl * 0.3, 0, 0);
        t0 += 0.16 + rng() * 0.4;
      }
      break;
    case 'chirp':
      n = a._n || (2 + Math.floor(rng() * 3)); prev = null; t0 = t;
      for (i = 0; i < n; i++) {
        m = pick(prev); prev = m; f = mtof(m);
        tone('sine', f, t0, 0.01, 0.03, lvl, f * (1.1 + 0.15 * rng()), 0.08);
        t0 += 0.1 + rng() * 0.1;
      }
      break;
    case 'wood':
      n = a._n || (1 + Math.floor(rng() * 3)); prev = null; t0 = t;
      for (i = 0; i < n; i++) {
        m = pick(prev); prev = m; f = mtof(m);
        tone('triangle', f, t0, 0.002, 0.045, lvl, 0, 0); tone('sine', f * 2.4, t0, 0.002, 0.02, lvl * 0.4, 0, 0); knock(t0, f * 3, lvl * 0.5);
        t0 += 0.2 + rng() * 0.35;
      }
      break;
    case 'bubble':
      n = a._n || (2 + Math.floor(rng() * 4)); prev = null; t0 = t;
      for (i = 0; i < n; i++) {
        m = pick(prev); prev = m; f = mtof(m) * 0.5;
        tone('sine', f, t0, 0.004, 0.03, lvl, f * 2.2, 0.05);
        t0 += 0.06 + rng() * 0.16;
      }
      break;
    case 'drip':
      n = a._n || (1 + Math.floor(rng() * 2)); t0 = t;
      for (i = 0; i < n; i++) {
        f = mtof(pick(null));
        tone('sine', f * 1.5, t0, 0.003, 0.11, lvl, f, 0.07); tone('sine', f * 3, t0, 0.003, 0.05, lvl * 0.15, 0, 0);
        t0 += 0.4 + rng() * 0.8;
      }
      break;
    case 'gust': {
      var g0 = 350 * (0.8 + 0.4 * rng()), g1 = 1300 * (0.8 + 0.4 * rng()), go = rng() * 3;
      this._ev(t, E.GUST, lvl, g0, g1, -0.6, 0.6, send, go);
      break;
    }
    case 'swell': {
      var pcs = this.chord ? this.chord.pcs : [0, 7], ms = a._midi != null ? a._midi : this.baseMidi - 12 + pcs[Math.floor(rng() * pcs.length)];
      if (ms < 40) ms += 12;
      this._ev(t, E.SWELL, mtof(ms), lvl, pan, send);
      break;
    }
    case 'thump': {
      var ft = mtof(a._midi != null ? a._midi : this.baseMidi - 12);
      tone('sine', ft * 1.7, t, 0.004, 0.2, lvl, ft, 0.14); tone('sine', ft * 3, t, 0.004, 0.08, lvl * 0.25, 0, 0); knock(t, 260, lvl * 0.5, 'lowpass');
      break;
    }
    case 'sparkle':
      n = a._n || (4 + Math.floor(rng() * 3)); prev = null; t0 = t;
      for (i = 0; i < n; i++) {
        m = pick(prev);
        for (k = 0; k < 4 && prev != null && m <= prev; k++) m = pick(prev);
        m = Math.min(100, m); prev = m; f = mtof(m);
        tone('sine', f, t0, 0.004, 0.22, lvl * (1 - i * 0.07), 0, 0); tone('sine', f * 2, t0, 0.004, 0.1, lvl * 0.25, 0, 0);
        t0 += 0.07 + rng() * 0.05;
      }
      break;
    case 'farbell': {
      var pcs2 = this.chord ? this.chord.pcs : [0, 7], mb = a._midi != null ? a._midi : this.baseMidi + pcs2[Math.floor(rng() * pcs2.length)];
      while (mb < 55) mb += 12; while (mb > 70) mb -= 12;
      this._ev(t, E.FARBELL, mtof(mb), lvl, pan, send);
      break;
    }
    case 'call': {
      var c1 = pick(null), c2 = c1 - 3;
      for (k = 0; k < 6; k++) { var cand = self._pickPitch(c1 - 4, c1); if (cand < c1) { c2 = cand; break; } }
      [[c1, t, 0.5], [c2, t + 0.55, 0.8]].slice(0, a._n === 1 ? 1 : 2).forEach(function (nn) {
        self._ev(nn[1], E.CALL, mtof(nn[0]), lvl, nn[2], pan, send);
      });
      break;
    }
    default: break;
  }
  if (this.log) this.log.push({ t: t, type: 'accent', kind: kind, eff: eff, sub: subId || null });
  if (this.onAccent) { try { this.onAccent(t, kind, eff, subId); } catch (e) { /* UI callback failed, ignore */ } }
};

// ---------------------------------------------------------------- example world

function A(k, rate, reg, wet, lvl) { return { k: k, rate: Math.round(rate * 1.6 * 1000) / 1000, reg: reg, wet: wet == null ? 0.4 : wet, lvl: lvl == null ? 1 : lvl }; }
function Z(id, name, x, y, color, p, timbre, subs) {
  return {
    id: id, name: name, x: x, y: y, core: 140, r: 250, color: color, p: p, timbre: timbre,
    subs: subs.map(function (s, i) { return { id: id + '-' + (i + 1), name: s[0], x: x + s[1], y: y + s[2], core: 45, r: 120, dp: s[4] || {}, acc: s[3] }; })
  };
}
function P_(bright, density, space, tension, air, depth, shimmer, motion, grit, register, mode) {
  return { bright: bright, density: density, space: space, tension: tension, air: air, depth: depth, shimmer: shimmer, motion: motion, grit: grit, register: register, mode: mode };
}
function T_(bell, pluck, glass, breath, drop) { return { bell: bell, pluck: pluck, glass: glass, breath: breath, drop: drop }; }

DriftEngine.defaultWorld = function () {
  var world = {
    key: 2, tau: 3, width: WORLD_W, height: WORLD_H,
    zones: [
      Z('village', 'Quiet Village', 1190, 830, '#e9b872', P_(0.50, 0.30, 0.30, 0.15, 0.20, 0.35, 0.10, 0.30, 0.00, 0.45, 1), T_(0.10, 0.45, 0.15, 0.30, 0.00), [
        ['Market Square', 155, -56, [A('wood', 0.12, 0.55), A('chime', 0.06, 0.7)], { density: 0.08 }],
        ['Well Garden', -89, 155, [A('drip', 0.07, 0.6, 0.5), A('chirp', 0.08, 0.9)], { air: 0.1 }],
        ['Chapel Hill', -89, -127, [A('farbell', 0.045, 0.45, 1), A('swell', 0.03, 0.3, 0.6)], { space: 0.15 }]]),
      Z('meadow', 'Sunlit Meadow', 650, 300, '#a6d46f', P_(0.75, 0.45, 0.45, 0.10, 0.45, 0.15, 0.35, 0.45, 0.00, 0.65, 0), T_(0.20, 0.35, 0.35, 0.10, 0.00), [
        ['Wildflower Rise', -146, 77, [A('chirp', 0.13, 0.95), A('sparkle', 0.04, 0.85, 0.6)], { shimmer: 0.1 }],
        ['Hay Fields', -40, -174, [A('gust', 0.045, 0.5, 0.5), A('wood', 0.06, 0.7), A('chime', 0.05, 0.75)]],
        ['Windmill Knoll', 138, 70, [A('chime', 0.10, 0.8), A('farbell', 0.03, 0.55, 1), A('gust', 0.04, 0.5, 0.5)]]]),
      Z('lake', 'Moonlit Lake', 1250, 330, '#6f8fe8', P_(0.55, 0.28, 0.85, 0.10, 0.50, 0.30, 0.50, 0.25, 0.00, 0.60, 1), T_(0.20, 0.00, 0.40, 0.20, 0.20), [
        ['Still Shallows', -126, 106, [A('drip', 0.12, 0.7, 0.7), A('bubble', 0.06, 0.55, 0.5)]],
        ['Reed Banks', -89, -155, [A('call', 0.05, 0.6, 0.7), A('gust', 0.04, 0.5, 0.5), A('chirp', 0.05, 0.85)]],
        ['Moon Pier', 146, -53, [A('farbell', 0.04, 0.5, 1), A('sparkle', 0.05, 0.8, 0.8), A('chime', 0.06, 0.75)]]]),
      Z('peaks', 'Frozen Peaks', 2030, 270, '#9adcf5', P_(0.95, 0.15, 0.85, 0.20, 0.35, 0.10, 0.90, 0.25, 0.00, 0.85, 0), T_(0.35, 0.10, 0.55, 0.00, 0.00), [
        ['Ice Fields', -169, -141, [A('sparkle', 0.08, 0.95, 0.8), A('gust', 0.05, 0.6, 0.6)]],
        ['Summit Needle', 179, -150, [A('chime', 0.12, 0.95, 0.7), A('farbell', 0.03, 0.6, 1)]],
        ['Avalanche Pass', 105, 182, [A('thump', 0.03, 0.3, 0.6), A('gust', 0.07, 0.5, 0.5), A('swell', 0.03, 0.3, 0.6)]]]),
      Z('cave', 'Deep Cave', 270, 790, '#7a6ad8', P_(0.12, 0.22, 1.00, 0.45, 0.10, 0.90, 0.10, 0.15, 0.35, 0.25, 5), T_(0.30, 0.00, 0.10, 0.10, 0.50), [
        ['Dripstone Hall', 6, 165, [A('drip', 0.20, 0.5, 0.8), A('bubble', 0.05, 0.4, 0.7)]],
        ['Bone Gallery', -177, -25, [A('thump', 0.05, 0.3, 0.6), A('call', 0.03, 0.3, 0.8), A('swell', 0.04, 0.3, 0.7)]],
        ['Echo Throat', 48, -147, [A('farbell', 0.05, 0.35, 1), A('gust', 0.04, 0.35, 0.6), A('swell', 0.03, 0.25, 0.7)]]]),
      Z('grotto', 'Crystal Grotto', 1680, 560, '#c9a7ff', P_(0.80, 0.30, 0.95, 0.20, 0.15, 0.40, 0.85, 0.20, 0.00, 0.80, 0), T_(0.35, 0.00, 0.50, 0.00, 0.15), [
        ['Quartz Vault', -17, -164, [A('sparkle', 0.10, 0.9, 0.8), A('chime', 0.08, 0.9, 0.7)]],
        ['Glow Pool', 148, 100, [A('drip', 0.10, 0.75, 0.8), A('bubble', 0.06, 0.6, 0.6)]],
        ['Prism Stair', -139, 68, [A('chime', 0.10, 1.0, 0.8), A('farbell', 0.03, 0.6, 1)]]]),
      Z('dune', 'Dune Sea', 2130, 970, '#f2a65a', P_(0.65, 0.25, 0.55, 0.20, 0.85, 0.35, 0.20, 0.35, 0.00, 0.45, 2), T_(0.25, 0.30, 0.10, 0.35, 0.00), [
        ['Singing Dunes', -72, -148, [A('swell', 0.05, 0.3, 0.7), A('gust', 0.07, 0.5, 0.5)]],
        ['Bone Oasis', 174, 43, [A('drip', 0.08, 0.6, 0.6), A('call', 0.05, 0.6, 0.7), A('chirp', 0.05, 0.9)]],
        ['Caravan Road', -108, 111, [A('wood', 0.10, 0.45), A('farbell', 0.03, 0.5, 1), A('chime', 0.05, 0.7)]]]),
      Z('shore', 'Salt Shore', 2130, 1430, '#4fb0e0', P_(0.60, 0.30, 0.75, 0.15, 0.80, 0.30, 0.45, 0.50, 0.00, 0.55, 2), T_(0.20, 0.20, 0.35, 0.25, 0.00), [
        ['Tide Flats', 161, -34, [A('bubble', 0.12, 0.5, 0.6), A('chirp', 0.06, 0.9)]],
        ['Gull Rocks', 6, 179, [A('chirp', 0.12, 0.9), A('call', 0.04, 0.65, 0.7), A('gust', 0.05, 0.5, 0.5)]],
        ['Lighthouse Point', -153, -22, [A('farbell', 0.05, 0.5, 1), A('swell', 0.03, 0.3, 0.7), A('chime', 0.05, 0.75)]]]),
      Z('forest', 'Whispering Forest', 480, 1380, '#46a883', P_(0.35, 0.38, 0.55, 0.25, 0.75, 0.45, 0.05, 0.35, 0.10, 0.40, 3), T_(0.00, 0.30, 0.15, 0.45, 0.10), [
        ['Birch Grove', 62, 153, [A('chirp', 0.12, 0.9), A('wood', 0.06, 0.65)]],
        ['Fern Hollow', -175, 37, [A('drip', 0.10, 0.6, 0.6), A('bubble', 0.04, 0.5, 0.6), A('call', 0.04, 0.55, 0.8)]],
        ['Old Pines', -5, -155, [A('swell', 0.04, 0.3, 0.7), A('gust', 0.06, 0.45, 0.6), A('wood', 0.05, 0.35)]]]),
      Z('marsh', 'Sunken Marsh', 1000, 1430, '#9aa84a', P_(0.25, 0.35, 0.60, 0.40, 0.55, 0.70, 0.05, 0.30, 0.30, 0.30, 3), T_(0.10, 0.15, 0.00, 0.40, 0.35), [
        ['Reed Maze', 92, -137, [A('call', 0.07, 0.5, 0.7), A('chirp', 0.05, 0.85), A('drip', 0.06, 0.55, 0.6)]],
        ['Black Pool', 129, 124, [A('bubble', 0.12, 0.4, 0.6), A('thump', 0.03, 0.3, 0.6), A('swell', 0.03, 0.3, 0.7)]],
        ['Frog Lane', -125, 91, [A('wood', 0.09, 0.5), A('bubble', 0.08, 0.45, 0.6), A('drip', 0.05, 0.5, 0.6)]]]),
      Z('ruins', 'Old Ruins', 1530, 1430, '#d08a62', P_(0.30, 0.20, 0.80, 0.55, 0.30, 0.55, 0.20, 0.20, 0.60, 0.35, 4), T_(0.55, 0.00, 0.15, 0.15, 0.15), [
        ['Fallen Colonnade', 159, 45, [A('farbell', 0.06, 0.5, 1), A('wood', 0.05, 0.4)]],
        ['Sunken Crypt', -78, 161, [A('thump', 0.05, 0.3, 0.6), A('swell', 0.05, 0.3, 0.7), A('drip', 0.06, 0.5, 0.8)]],
        ['Watchtower Top', -125, -91, [A('call', 0.05, 0.7, 0.7), A('gust', 0.07, 0.5, 0.5), A('chime', 0.04, 0.7, 0.7)]]]),
      Z('foothills', 'Amber Foothills', 730, 840, '#c98f3d', P_(0.50, 0.30, 0.50, 0.25, 0.40, 0.40, 0.10, 0.35, 0.00, 0.50, 3), T_(0.25, 0.35, 0.00, 0.30, 0.10), [
        ['Goat Trail', -133, 97, [A('wood', 0.10, 0.5), A('call', 0.04, 0.6, 0.7)]],
        ['Copper Cut', 43, -174, [A('chime', 0.08, 0.7), A('drip', 0.06, 0.55, 0.6)]],
        ['Lookout Rock', 120, 98, [A('gust', 0.06, 0.5, 0.5), A('farbell', 0.03, 0.5, 1), A('chirp', 0.05, 0.9)]]]),
      Z('cave-entrance', 'Cave Entrance', 240, 1460, '#b88a9a', P_(0.30, 0.25, 0.80, 0.35, 0.45, 0.65, 0.10, 0.25, 0.20, 0.35, 4), T_(0.20, 0.10, 0.10, 0.35, 0.45), [
        ['Dripping Mouth', 0, 90, [A('drip', 0.14, 0.55, 0.8), A('gust', 0.05, 0.5, 0.5)]],
        ['Bat Roost', -120, -70, [A('chirp', 0.06, 0.9), A('call', 0.04, 0.6, 0.8)]],
        ['Lantern Ledge', 120, -60, [A('wood', 0.07, 0.45), A('farbell', 0.03, 0.4, 1)]]]),
      Z('moor', 'Windswept Moor', 1670, 1010, '#8fa6a0', P_(0.40, 0.22, 0.65, 0.30, 0.90, 0.40, 0.10, 0.30, 0.05, 0.40, 3), T_(0.15, 0.20, 0.10, 0.45, 0.10), [
        ['Standing Stones', 72, 148, [A('farbell', 0.05, 0.45, 1), A('swell', 0.04, 0.3, 0.7)]],
        ['Peat Bog', -174, -43, [A('bubble', 0.08, 0.4, 0.6), A('drip', 0.06, 0.5, 0.7), A('call', 0.04, 0.55, 0.8)]],
        ['Heather Ridge', 108, -111, [A('gust', 0.08, 0.5, 0.5), A('chirp', 0.06, 0.85), A('wood', 0.04, 0.5)]]]),
      // ---- the depths, and the sea above the deep ocean
      Z('crypts', 'The Crypts', 390, 780, '#9b5b6e', P_(0.12, 0.12, 0.88, 0.62, 0.10, 0.80, 0.10, 0.10, 0.40, 0.22, 5), T_(0.50, 0.00, 0.05, 0.30, 0.15), [
        ['Burial Niches', -130, 70, [A('drip', 0.05, 0.4, 0.8), A('swell', 0.04, 0.3, 0.7)]],
        ['Stone Sarcophagi', 140, 60, [A('thump', 0.04, 0.3, 0.6), A('farbell', 0.03, 0.35, 1)]],
        ['Candle Alcove', 0, -150, [A('wood', 0.05, 0.35), A('chime', 0.03, 0.5, 0.8)]]]),
      Z('well', 'Under Well', 930, 960, '#7f8fa0', P_(0.20, 0.16, 0.95, 0.38, 0.15, 0.88, 0.20, 0.15, 0.20, 0.30, 4), T_(0.40, 0.00, 0.15, 0.10, 0.60), [
        ['Rope Landing', 0, -140, [A('drip', 0.12, 0.55, 0.8), A('wood', 0.04, 0.4)]],
        ['Echo Shaft', -140, 80, [A('farbell', 0.04, 0.5, 1), A('gust', 0.04, 0.4, 0.6)]],
        ['Coin Pool', 130, 90, [A('sparkle', 0.04, 0.85, 0.8), A('drip', 0.08, 0.7, 0.8)]]]),
      Z('sunken', 'Sunken Ruins', 1510, 860, '#5fa6a0', P_(0.26, 0.24, 0.90, 0.40, 0.20, 0.78, 0.30, 0.20, 0.15, 0.35, 4), T_(0.45, 0.00, 0.30, 0.15, 0.35), [
        ['Drowned Colonnade', -140, -60, [A('farbell', 0.05, 0.5, 1), A('bubble', 0.05, 0.45, 0.6)]],
        ['Silted Stairs', 120, -80, [A('drip', 0.09, 0.5, 0.8), A('swell', 0.03, 0.3, 0.7)]],
        ['Broken Arch', 10, 150, [A('thump', 0.03, 0.3, 0.6), A('sparkle', 0.04, 0.7, 0.8)]]]),
      Z('sunlit', 'Sunlit Cave', 1720, 1410, '#dbe38a', P_(0.62, 0.32, 0.80, 0.10, 0.30, 0.55, 0.60, 0.30, 0.00, 0.70, 0), T_(0.35, 0.05, 0.45, 0.10, 0.10), [
        ['Light Shaft', 0, -140, [A('sparkle', 0.09, 0.9, 0.8), A('chime', 0.07, 0.85, 0.7)]],
        ['Moss Bank', -140, 80, [A('drip', 0.10, 0.6, 0.7), A('bubble', 0.04, 0.5, 0.6)]],
        ['Skylight Pool', 130, 90, [A('farbell', 0.03, 0.6, 1), A('drip', 0.08, 0.7, 0.8)]]]),
      Z('flooded', 'Flooded Caves', 1890, 400, '#3f8fa8', P_(0.30, 0.38, 0.82, 0.30, 0.25, 0.72, 0.30, 0.30, 0.00, 0.40, 3), T_(0.10, 0.10, 0.35, 0.15, 0.55), [
        ['Waist-deep Hall', -140, 40, [A('bubble', 0.12, 0.5, 0.6), A('drip', 0.08, 0.6, 0.7)]],
        ['Siphon Passage', 130, -70, [A('gust', 0.06, 0.4, 0.6), A('bubble', 0.07, 0.4, 0.6)]],
        ['Stalactite Reef', 20, 150, [A('drip', 0.12, 0.65, 0.8), A('sparkle', 0.04, 0.8, 0.8)]]]),
      Z('cove', 'Hidden Cove', 2080, 950, '#d9b98a', P_(0.52, 0.30, 0.62, 0.12, 0.62, 0.35, 0.40, 0.40, 0.00, 0.55, 2), T_(0.15, 0.35, 0.25, 0.20, 0.15), [
        ['Smuggler Beach', -130, 80, [A('wood', 0.08, 0.5), A('chirp', 0.06, 0.85)]],
        ['Tide Pool', 140, 60, [A('bubble', 0.10, 0.5, 0.6), A('drip', 0.06, 0.6, 0.7)]],
        ['Driftwood Cache', 0, -150, [A('wood', 0.07, 0.45), A('chime', 0.04, 0.7, 0.7)]]]),
      Z('city', 'Underwater City', 2400, 1430, '#6fd0e0', P_(0.55, 0.30, 0.92, 0.18, 0.20, 0.68, 0.75, 0.30, 0.00, 0.65, 0), T_(0.30, 0.00, 0.55, 0.15, 0.20), [
        ['Glass Spires', 0, -150, [A('sparkle', 0.09, 0.9, 0.8), A('chime', 0.07, 0.9, 0.7)]],
        ['Coral Plaza', -140, 80, [A('bubble', 0.08, 0.5, 0.6), A('farbell', 0.03, 0.6, 1)]],
        ['Sunken Market', 140, 70, [A('wood', 0.06, 0.4), A('bubble', 0.06, 0.45, 0.6)]]]),
      Z('ocean', 'Deep Ocean', 2780, 930, '#27408f', P_(0.14, 0.10, 1.00, 0.34, 0.15, 1.00, 0.25, 0.12, 0.05, 0.20, 4), T_(0.20, 0.00, 0.10, 0.55, 0.30), [
        ['Abyssal Trench', 0, 170, [A('swell', 0.05, 0.25, 0.7), A('thump', 0.03, 0.25, 0.6)]],
        ['Whale Path', -160, -60, [A('call', 0.035, 0.35, 0.8), A('swell', 0.04, 0.3, 0.8)]],
        ['Bioluminescent Drift', 150, -80, [A('sparkle', 0.06, 0.8, 0.9), A('bubble', 0.05, 0.5, 0.6)]]]),
      Z('sea', 'The Sea', 2790, 860, '#2f7fcf', P_(0.66, 0.28, 0.85, 0.10, 0.82, 0.30, 0.50, 0.45, 0.00, 0.58, 1), T_(0.20, 0.10, 0.30, 0.40, 0.10), [
        ['Open Swell', 0, -170, [A('swell', 0.05, 0.35, 0.7), A('gust', 0.07, 0.5, 0.5)]],
        ['Gull Wake', -160, 90, [A('chirp', 0.10, 0.9), A('call', 0.04, 0.65, 0.7)]],
        ['Calm Lagoon', 150, 100, [A('bubble', 0.08, 0.5, 0.6), A('chime', 0.06, 0.8, 0.7)]]]),
      // ---- the way up to the peaks
      Z('mtn', 'Mountain Entrance', 2470, 330, '#a79ad4', P_(0.72, 0.22, 0.72, 0.22, 0.82, 0.25, 0.50, 0.32, 0.00, 0.70, 0), T_(0.25, 0.20, 0.25, 0.35, 0.05), [
        ['Trailhead Camp', -130, 95, [A('wood', 0.07, 0.5), A('chirp', 0.05, 0.8), A('call', 0.03, 0.55, 0.8)]],
        ['Cairn Ridge', 135, 70, [A('farbell', 0.04, 0.55, 1), A('gust', 0.06, 0.5, 0.5)]],
        ['Frostgate Arch', 0, -165, [A('chime', 0.08, 0.85, 0.7), A('sparkle', 0.04, 0.8, 0.8), A('gust', 0.05, 0.5, 0.6)]]])
    ]
  };

  // The map: every zone is an area with a few exits. Zones on the same layer are joined by a passage; zones on different layers by a stairway
  // or shaft where their areas overlap. No zone has more than three exits.
  var SPREAD = 1.45, AREA_GROW = 1.12, X_SHIFT = 700, Y_SHIFT = 1660;      // the shifts just centre the same layout inside the larger border
  var POS = {
    village: [950, 790, 215], meadow: [650, 260, 205], lake: [1250, 260, 205], peaks: [2650, 560, 230],
    foothills: [370, 920, 205], 'cave-entrance': [240, 1460, 175], forest: [790, 1370, 205], marsh: [1390, 1440, 205],
    ruins: [1990, 1440, 205], shore: [2140, 860, 205], dune: [1850, 330, 205], moor: [1540, 850, 205], sea: [2790, 860, 240],
    cave: [440, 1380, 220], grotto: [1120, 1420, 210], crypts: [390, 780, 190], well: [930, 960, 190], sunken: [1510, 860, 205],
    sunlit: [1720, 1410, 200], flooded: [1890, 400, 200], cove: [2080, 950, 185], city: [2400, 1430, 205], ocean: [2780, 930, 230], mtn: [2470, 330, 185]
  };
  var LAY = { peaks: 'summit', cave: 'depths', grotto: 'depths', crypts: 'depths', well: 'depths', sunken: 'depths', sunlit: 'depths', flooded: 'depths', cove: 'depths', city: 'depths', ocean: 'depths' };
  world.zones.forEach(function (z) {
    var p = POS[z.id], ox = z.x, oy = z.y;
    var nx = Math.round(p[0] * SPREAD + X_SHIFT), ny = Math.round(p[1] * SPREAD + Y_SHIFT);      // the areas sit further apart, so the passages between them have room to wander
    z.layer = LAY[z.id] || 'surface'; z.x = nx; z.y = ny; z.rad = Math.round(p[2] * AREA_GROW);
    z.subs.forEach(function (s) { s.x = Math.round(nx + (s.x - ox) * 0.62); s.y = Math.round(ny + (s.y - oy) * 0.62); s.core = 35; s.r = 90; });
  });
  var byId = {}; world.zones.forEach(function (z) { byId[z.id] = z; });
  function X(id, name, a, b, sx, sy, oneWay, style, trail) {      // a stairway sits where the two areas overlap (sx, sy), by default halfway between their centres
    var ex = { id: id, name: name, a: a, b: b, w: 120 };
    if (trail) ex.trail = true;      // a path between two layers: half of it leaves each end, and the two halves meet where you pass across
    if ((LAY[a] || 'surface') !== (LAY[b] || 'surface') && !trail) {
      if (sx != null) {      // an explicit stair spot was given for the old layout: keep it the same fraction of the way between the two areas, and the same sideways offset
        var oa = POS[a], ob = POS[b], odx = ob[0] - oa[0], ody = ob[1] - oa[1], ol2 = odx * odx + ody * ody || 1, tt = ((sx - oa[0]) * odx + (sy - oa[1]) * 0);
        tt = ((sx - oa[0]) * odx + (sy - oa[1]) * ody) / ol2;
        ex.x = Math.round(byId[a].x + (byId[b].x - byId[a].x) * tt + (sx - oa[0] - odx * tt));
        ex.y = Math.round(byId[a].y + (byId[b].y - byId[a].y) * tt + (sy - oa[1] - ody * tt));
      } else { ex.x = Math.round((byId[a].x + byId[b].x) / 2); ex.y = Math.round((byId[a].y + byId[b].y) / 2); }
    }
    else ex.w = DriftEngine.defaultExitWidth(id);      // some skinny, some stout
    if (style != null) ex.style = style;      // a passage whose shape is chosen (5 = switchbacks)
    if (oneWay) ex.oneWay = true;     // you can only go from a to b
    return ex;
  }
  world.exits = [
    // the surface and the summit
    X('meadow-path', 'Meadow Path', 'village', 'meadow'), X('foothill-trail', 'Foothill Trail', 'village', 'foothills'), X('moor-road', 'Moor Road', 'village', 'moor'),
    X('lakeside-track', 'Lakeside Track', 'meadow', 'lake'), X('frost-trail', 'Frost Trail', 'mtn', 'peaks', null, null, false, 3, true),
    X('rockfall-pass', 'Rockfall Pass', 'foothills', 'cave-entrance', null, null, false, 1), X('pine-trail', 'Pine Trail', 'foothills', 'forest'),
    X('boardwalk', 'Boardwalk', 'forest', 'marsh'), X('causeway', 'Causeway', 'marsh', 'ruins'), X('salt-road', 'Salt Road', 'ruins', 'shore'),
    X('dune-pass', 'Dune Pass', 'shore', 'dune'), X('sand-track', 'Sand Track', 'dune', 'moor'), X('snowline-track', 'Snowline Track', 'dune', 'mtn', null, null, false, 5), X('fishing-pier', 'Fishing Pier', 'shore', 'sea', null, null, false, 3),
    // the depths
    X('cave-mouth', 'Cave Mouth', 'cave-entrance', 'cave', null, null, false, 3, true), X('long-tunnel', 'Long Tunnel', 'cave', 'grotto'),
    X('ossuary-passage', 'Ossuary Passage', 'cave', 'crypts'), X('weeping-passage', 'Weeping Passage', 'crypts', 'well'),
    X('old-well', 'Old Well', 'village', 'well', 895, 886, true),        // a drop from the village: there is no way back up
    X('drowned-steps', 'Drowned Steps', 'well', 'sunken'), X('prism-passage', 'Prism Passage', 'grotto', 'sunlit'), X('lightfall-run', 'Lightfall Run', 'sunlit', 'sunken'),
    X('silt-channel', 'Silt Channel', 'sunken', 'flooded'), X('tidewater-passage', 'Tidewater Passage', 'flooded', 'cove'),
    X('pearl-passage', 'Pearl Passage', 'cove', 'city'), X('abyss-gate', 'Abyss Gate', 'city', 'ocean'),
    X('surfacing-current', 'Surfacing Current', 'ocean', 'sea', null, null, false, 4, true)
  ];
  (function () {      // the Mountain Entrance sits north of Moonlit Lake, with the Frozen Peaks tucked just beside it; Snowline Track switches back between it and the Dune Sea
    var m = byId.mtn, pk = byId.peaks, lk = byId.lake, dx, dy;
    dx = lk.x - m.x; dy = lk.y - 760 - m.y; m.x += dx; m.y += dy; m.subs.forEach(function (s) { s.x += dx; s.y += dy; });
    dx = m.x - 170 - pk.x; dy = m.y - 230 - pk.y; pk.x += dx; pk.y += dy; pk.subs.forEach(function (s) { s.x += dx; s.y += dy; });
    world.exits.forEach(function (x) { if (x.id === 'snowline-track') x.w = 66; if (x.id === 'frost-trail') x.w = 110; if (x.id === 'cave-mouth') x.w = 96; if (x.id === 'surfacing-current') x.w = 80; });
  })();
  DriftEngine.prevLayout = {}; world.zones.forEach(function (z) { DriftEngine.prevLayout[z.id] = [z.x, z.y]; });      // where every area sat before the layer trails (older saved worlds are recognised by it)
  (function () {      // the three ways between layers are trails, each with half a path off the surface area and half off the area on the other layer; the halves need open ground between the two areas
    function put(z, x, y) { var dx = x - z.x, dy = y - z.y; z.x = x; z.y = y; z.subs.forEach(function (s) { s.x += dx; s.y += dy; }); }
    var m = byId.mtn;
    put(byId.peaks, m.x + 900, m.y - 800);
    put(byId['cave-entrance'], 260, 4300);
    put(byId.sea, 5300, 1900);
    put(byId.ocean, 5350, 3150);
  })();
  DriftEngine.oldLayout = POS;
  DriftEngine.fitShapes(world, true);
  DriftEngine.fitPaths(world, true);
  return world;
};

// ---------------------------------------------------------------- browser backend: the C++ engine runs inside an audio worklet
var WORKLET_SRC = "class DE extends AudioWorkletProcessor{constructor(o){super();var po=o.processorOptions,self=this;" +
  "var imp={m:{sin:Math.sin,cos:Math.cos,pow:Math.pow,exp:Math.exp,log:Math.log}};" +
  "this.x=new WebAssembly.Instance(new WebAssembly.Module(po.wasm),imp).exports;" +
  "var p=po.init;this.x.init(sampleRate,p[0],p[1],p[2],p[3],p[4],p[5]);" +
  "this.L=new Float32Array(this.x.memory.buffer,this.x.hostOutL(),4096);this.R=new Float32Array(this.x.memory.buffer,this.x.hostOutR(),4096);" +
  "this.now=typeof Date!=='undefined'?Date.now:function(){return 0;};this.l=this.now();this.g=[];this.w=0;this.c=0;this.blk=0;" +
  "this.port.onmessage=function(e){var q=e.data,x=self.x;for(var i=0;i+11<q.length;i+=12)x.ev(q[i],q[i+1],q[i+2],q[i+3],q[i+4],q[i+5],q[i+6],q[i+7],q[i+8],q[i+9],q[i+10],q[i+11]);};" +
  "this.port.postMessage('ready');}" +
  "process(i,o){var t0=this.now(),n=o[0][0].length;this.x.render(currentFrame,n);o[0][0].set(this.L.subarray(0,n));if(o[0][1])o[0][1].set(this.R.subarray(0,n));" +
  "var t1=this.now(),d=t0-this.l;this.l=t0;" +
  "if(d>=3){this.g.push(d);if(this.g.length>48)this.g.shift();if(this.g.length>=12){var s=this.g.slice().sort(function(a,b){return a-b;}),m=s[s.length>>1];if(d-m>=15)this.port.postMessage({late:d-m,typical:m});}}" +
  "this.w+=t1-t0;this.c++;this.blk=n/sampleRate*1000;if(this.c>=375){this.port.postMessage({cpu:this.w/this.c,block:this.blk});this.w=0;this.c=0;}" +
  "return true;}}" +
  "registerProcessor('drift-engine',DE);";
DriftEngine.REVERB_INIT = [1.65, 4.8, 0.6, 0.65, 0.31, 0.41];     // rt60 short/long, damping short/long, output gain short/long
// ---------------------------------------------------------------- Android backend: the same C++ engine, run natively and played through Oboe
// The Android app puts a `DriftNative` object on the page. It has the same shape as the browser backend, so the conductor does not know the difference.
DriftEngine.createNativeBackend = function (N, init) {
  var p = init || DriftEngine.REVERB_INIT;
  var sr = N.create(48000, p[0], p[1], p[2], p[3], p[4], p[5]);
  if (!(sr > 0)) throw new Error('the native audio engine could not start (code ' + sr + ')');
  var ctx = { sampleRate: sr, native: true, state: 'running', close: function () { try { N.destroy(); } catch (e) { /* ignore */ } } };
  Object.defineProperty(ctx, 'currentTime', { get: function () { return N.now(); } });
  Object.defineProperty(ctx, 'baseLatency', { get: function () { return undefined; } });
  // the same shape as Chrome's playoutStats, filled from Oboe's underrun counter (the count only: it does not say how long)
  Object.defineProperty(ctx, 'playoutStats', { get: function () { var n = N.underruns(); return { native: true, fallbackFramesEvents: n < 0 ? 0 : n, fallbackFramesDuration: 0 }; } });
  var be = { ctx: ctx, node: null, sampleRate: sr, onStat: null, native: true };
  be.send = function (q) { N.send(q.join(',')); };
  be.now = function () { return N.now(); };
  be.resume = function () { return Promise.resolve(N.start()); };
  be.suspend = function () { try { N.pause(); } catch (e) { /* ignore */ } return Promise.resolve(); };
  be.info = function () { try { return String(N.info()); } catch (e) { return ''; } };
  // once a second: how much of the audio budget the engine uses (average milliseconds per callback against the callback's length)
  var poll = setInterval(function () {
    if (!be.onStat) return;
    try { var c = N.cpuMs(), b = N.blockMs(); if (c >= 0 && b > 0) be.onStat({ cpu: c, block: b }); } catch (e) { /* ignore */ }
  }, 1000);
  var close = ctx.close; ctx.close = function () { clearInterval(poll); close(); };
  return be;
};
DriftEngine.createBackend = async function (wasmBytes, rate, init) {
  if (root.DriftNative) return DriftEngine.createNativeBackend(root.DriftNative, init);
  var ctx = makeCtx(root.AudioContext || root.webkitAudioContext, rate);
  try { ctx.resume(); } catch (e) { /* resumed again when the engine starts */ }   // still inside the tap that started everything
  var url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
  await ctx.audioWorklet.addModule(url);
  var node = new AudioWorkletNode(ctx, 'drift-engine', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { wasm: wasmBytes, init: init || DriftEngine.REVERB_INIT } });
  var be = { ctx: ctx, node: node, sampleRate: ctx.sampleRate, onStat: null };
  var ready = new Promise(function (res, rej) {
    var tm = setTimeout(function () { rej(new Error('the audio worklet did not answer within 6 s')); }, 6000);
    node.port.onmessage = function (m) { if (m.data === 'ready') { clearTimeout(tm); res(); } else if (be.onStat) be.onStat(m.data); };
    if (node.onprocessorerror !== undefined) node.onprocessorerror = function () { clearTimeout(tm); rej(new Error('the audio worklet could not start the engine')); };
  });
  node.connect(ctx.destination);
  await ready;
  be.send = function (q) { node.port.postMessage(new Float64Array(q)); };
  be.now = function () { return ctx.currentTime; };
  be.resume = function () { return ctx.resume(); };
  be.suspend = function () { return ctx.suspend(); };
  return be;
};

root.DriftEngine = DriftEngine;
})(typeof window !== 'undefined' ? window : globalThis);
