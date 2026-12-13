// Canvas renderer: one full-window canvas, two projections (orthographic globe / mercator map).
// Smoothness:
//  - the coastline layer is cached on an offscreen canvas;
//  - on the flat map, panning/zooming reuses that bitmap with an affine transform and
//    re-renders it sharply once the camera rests;
//  - on the globe, only countries near the visible cap are drawn, coarse while moving and
//    detailed when still;
//  - static overlay geometry (radar sectors, circles, label widths) is computed once.
import { interceptorState, destination, posAt, distKm, interpolator } from './sim.js';
import { spriteCache, ICON_HEADING } from './sprites.js';

const d3 = window.d3;
const topojson = window.topojson;
const DEG = Math.PI / 180;

export const COLORS = {
  IR: '#ffa24c', IL: '#5cb8ff', US: '#5cb8ff',
  hit: '#ff5757', open: '#9aa5b1', fail: '#6d7782', intercept: '#7ee8c7',
  sensor: '#a9b8ff', land: '#18222d', ocean: '#0a121b',
  border: '#34475a', grat: 'rgba(120,150,180,0.08)', il: 'rgba(92,184,255,0.22)', ir: 'rgba(255,162,76,0.16)',
  text: '#d9e1ea', muted: '#8796a7',
};

const PRESETS = {
  region: { name: 'Region', bbox: [[25, 12], [64, 42]] },
  israel: { name: 'Israel', bbox: [[33.9, 29.35], [36.1, 33.45]] },
  iran: { name: 'Iran', bbox: [[43, 24.5], [64, 40]] },
  gulf: { name: 'Gulf', bbox: [[46, 23], [57.5, 30.5]] },
};
export const PRESET_NAMES = Object.fromEntries(Object.entries(PRESETS).map(([k, v]) => [k, v.name]));

// Altitudes are compressed on the globe so a 400 km apogee is visible but not absurd.
const visAlt = (h) => 0.35 * Math.log10(1 + Math.max(0, h) / 600);
const FONT_S = '11px ui-sans-serif, system-ui, sans-serif';
const FONT_XS = '10px ui-sans-serif, system-ui, sans-serif';

// lon intervals may wrap the antimeridian (lo > hi)
const lonParts = (lo, hi) => (lo <= hi ? [[lo, hi]] : [[lo, 180], [-180, hi]]);
function boxHits(b, view) {
  if (b[1][1] < view.lat0 || b[0][1] > view.lat1) return false;
  if (view.allLon) return true;
  for (const [a0, a1] of lonParts(b[0][0], b[1][0])) for (const [c0, c1] of view.lon) if (a0 <= c1 && a1 >= c0) return true;
  return false;
}

// Which icon stands for which weapon / origin.
const WEAPON_ICON = { uav_shahed: 'drone', strike_pkg: 'plane', b2_mop: 'plane' };
const ORIGIN_ICON = { israel: 'plane', iraq_rel: 'plane', whiteman: 'plane', arabian_sea: 'ship' };

export function createRenderer(canvas, world, systems, iconImages = null) {
  const sprite = iconImages ? spriteCache(iconImages) : null;
  const mainCtx = canvas.getContext('2d');
  let ctx = mainCtx;
  const cacheCanvas = document.createElement('canvas');
  const cacheCtx = cacheCanvas.getContext('2d');
  let cache = { key: '', view: '', zt: null, M: 0, w: 0, h: 0 };

  const f50 = topojson.feature(world.c50, world.c50.objects.countries);
  const f110 = topojson.feature(world.c110, world.c110.objects.countries);
  const b50 = topojson.mesh(world.c50, world.c50.objects.countries, (a, b) => a !== b);
  const b110 = topojson.mesh(world.c110, world.c110.objects.countries, (a, b) => a !== b);
  const pick = (fc, id) => fc.features.find((f) => f.id === id);
  const hl = { il50: pick(f50, '376'), ir50: pick(f50, '364'), il110: pick(f110, '376'), ir110: pick(f110, '364') };
  const grat = d3.geoGraticule10();
  const SPHERE = { type: 'Sphere' };

  let W = 0, H = 0, dpr = 1;
  let view = 'globe', preset = 'region';
  let rot = [-46, -27, 0], gk = 2.2, zt = null, last = null;
  let proj = d3.geoOrthographic();
  let rotFn = d3.geoRotation(rot);
  let base = d3.geoMercator();
  let hits = [];
  const WORLD = { type: 'MultiPoint', coordinates: [[-30, -32], [92, 62]] };
  const sel = d3.select(canvas);
  const DRAG = new Set(['mousemove', 'pointermove', 'touchmove']);
  const listeners = [];

  // camera motion bookkeeping
  let lastMove = 0, inertia = null, spinning = false, dragging = false, refined = false;
  let lastDrag = { t: 0, x: 0, y: 0 }, vel = [0, 0];
  const insT = { l: 0, r: 0, t: 0, b: 0 }, ins = { l: 0, r: 0, t: 0, b: 0 };
  const now = () => performance.now();
  const moved = () => { lastMove = now(); refined = false; };

  const zoom = d3.zoom().scaleExtent([0.6, 60]).clickDistance(4)
    .on('start', (e) => {
      inertia = null;
      if (e.sourceEvent && e.sourceEvent.type !== 'wheel') { dragging = true; canvas.classList.add('grabbing'); }
    })
    .on('zoom', (e) => {
      const t = e.transform;
      if (view === 'globe') {
        if (e.sourceEvent && DRAG.has(e.sourceEvent.type) && last) {
          const dx = ((t.x - last.x) * 0.25) / gk, dy = ((t.y - last.y) * 0.25) / gk;
          rot[0] += dx;
          rot[1] = Math.max(-85, Math.min(85, rot[1] - dy));
          const n = now(), dt = Math.max(1, n - lastDrag.t);
          vel = [vel[0] * 0.5 + (dx / dt) * 0.5, vel[1] * 0.5 + (-dy / dt) * 0.5];
          lastDrag.t = n;
        }
        gk = t.k;
      } else zt = t;
      last = t;
      moved();
      if (e.sourceEvent) listeners.forEach((f) => f());
    })
    .on('end', (e) => {
      canvas.classList.remove('grabbing');
      if (view === 'globe' && dragging && now() - lastDrag.t < 80 && Math.hypot(vel[0], vel[1]) > 0.004) inertia = vel.slice();
      dragging = false; vel = [0, 0];
    });
  sel.call(zoom).on('dblclick.zoom', null); // double-click is handled by the app

  // ---------- geometry of the visible part of the window (panels cover the rest)
  const vw = () => Math.max(120, W - ins.l - ins.r), vh = () => Math.max(120, H - ins.t - ins.b);
  const vcx = () => ins.l + vw() / 2, vcy = () => ins.t + vh() / 2;
  const tvw = () => Math.max(120, W - insT.l - insT.r), tvh = () => Math.max(120, H - insT.t - insT.b);
  const globeR = () => Math.min(vw(), vh()) * 0.47;

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(50, r.width); H = Math.max(50, r.height);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    base = d3.geoMercator().fitExtent([[0, 0], [W, H]], WORLD);
    if (!zt) zt = presetTransform(preset);
    mapPaths = null; cache.key = ''; moved();
    warmSprites();
  }

  /** Map transform that fits a bbox into the uncovered part of the window (uses target insets). */
  function presetTransform(name) {
    const b = PRESETS[name].bbox;
    const p0 = base([b[0][0], b[1][1]]), p1 = base([b[1][0], b[0][1]]);
    const k = Math.min((tvw() - 40) / (p1[0] - p0[0]), (tvh() - 40) / (p1[1] - p0[1]));
    const cx = (p0[0] + p1[0]) / 2, cy = (p0[1] + p1[1]) / 2;
    return d3.zoomIdentity.translate(insT.l + tvw() / 2 - k * cx, insT.t + tvh() / 2 - k * cy).scale(k);
  }

  function setupProjection() {
    if (view === 'globe') {
      proj = d3.geoOrthographic().clipAngle(90).precision(0.6)
        .rotate(rot).scale(globeR() * gk).translate([vcx(), vcy()]);
      rotFn = d3.geoRotation(proj.rotate());
    } else {
      const s = base.scale(), [tx, ty] = base.translate();
      proj = d3.geoMercator().scale(s * zt.k).translate([tx * zt.k + zt.x, ty * zt.k + zt.y]);
    }
  }

  // Globe zoom factor / map transform that shows about `km` across the view at lon/lat.
  function globeKFor(km) {
    const r = Math.min(tvw(), tvh()) * 0.47;
    return Math.max(0.6, Math.min(60, (tvw() * 6371) / (km * r)));
  }
  function mapTransformFor(lon, lat, km) {
    const deg = km / 111.2 / Math.max(0.2, Math.cos(lat * DEG));
    const a = base([lon - deg / 2, lat]), b = base([lon + deg / 2, lat]), c = base([lon, lat]);
    const k = Math.max(0.8, Math.min(600, tvw() / Math.max(1e-6, b[0] - a[0])));
    return d3.zoomIdentity.translate(insT.l + tvw() / 2 - k * c[0], insT.t + tvh() / 2 - k * c[1]).scale(k);
  }

  /** Project lon/lat/alt to screen; returns [x, y, visible]. */
  function P(lon, lat, alt = 0) {
    if (view === 'globe') {
      const r = rotFn([lon, lat]);
      const l = r[0] * DEG, f = r[1] * DEG;
      const x = Math.cos(f) * Math.sin(l), y = Math.sin(f), z = Math.cos(f) * Math.cos(l);
      const k = 1 + visAlt(alt);
      const s = proj.scale(), [tx, ty] = proj.translate();
      return [tx + s * k * x, ty - s * k * y, z > 0 || k * Math.hypot(x, y) > 1];
    }
    const p = proj([lon, lat]);
    return p ? [p[0], p[1], true] : [0, 0, false];
  }

  function polyline(pts) {
    let pen = false;
    ctx.beginPath();
    for (const p of pts) {
      if (!p[2]) { pen = false; continue; }
      if (!pen) { ctx.moveTo(p[0], p[1]); pen = true; } else ctx.lineTo(p[0], p[1]);
    }
  }
  function dot(x, y, r, fill) { ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fillStyle = fill; ctx.fill(); }
  /** Prepare every icon bitmap the map uses up front, so the first frames never stall. */
  function warmSprites() {
    if (!sprite) return;
    const sets = [
      ['missile', [COLORS.IR, COLORS.IL, COLORS.fail], [13, 17]], ['drone', [COLORS.IR, COLORS.fail], [13, 17]],
      ['plane', [COLORS.IL, COLORS.IR, COLORS.fail], [13, 17, 17]], ['launcher', [COLORS.IR], [17]], ['plane', [COLORS.IL], [17]],
      ['radar', [COLORS.sensor, '#ffffff'], [16, 19]], ['ship', [COLORS.sensor, '#ffffff', '#c9e7ff', COLORS.IL], [16, 19, 17]],
    ];
    for (const [n, cols, sizes] of sets) for (const c of cols) for (const z of sizes) sprite(n, c, z, dpr);
    for (const L of Object.values(systems.INTERCEPTORS)) sprite('plane', L.color, 11, dpr);
  }
  /** Stamp a cached icon bitmap centred on (x, y); `angle` = screen direction of travel (radians). */
  function icon(name, color, x, y, size, angle = null) {
    const sp = sprite(name, color, size, dpr);
    const h = ICON_HEADING[name];
    const a = h == null || angle == null ? 0 : angle - h;
    const c = Math.cos(a) * dpr, s_ = Math.sin(a) * dpr;
    ctx.setTransform(c, s_, -s_, c, x * dpr, y * dpr);
    ctx.drawImage(sp.c, -sp.w / 2, -sp.w / 2, sp.w, sp.w);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ---------- base layer (land, borders) — drawn into the cache canvas
  // Globe: vertices are converted to unit vectors once; each frame only rotates them (much
  // cheaper than d3's general clipping/resampling). Points behind the globe are pushed onto
  // the limb, which closes land shapes that cross the horizon.
  function ringsOf(geo) {
    const out = [];
    const add = (coords) => {
      const v = new Float64Array(coords.length * 3);
      coords.forEach(([lon, lat], i) => {
        const l = lon * DEG, f = lat * DEG;
        v[i * 3] = Math.cos(f) * Math.sin(l); v[i * 3 + 1] = Math.sin(f); v[i * 3 + 2] = Math.cos(f) * Math.cos(l);
      });
      out.push({ v, b: d3.geoBounds({ type: 'LineString', coordinates: coords }) });
    };
    const walk = (g) => {
      if (g.type === 'FeatureCollection') g.features.forEach((f) => walk(f.geometry));
      else if (g.type === 'Feature') walk(g.geometry);
      else if (g.type === 'Polygon' || g.type === 'MultiLineString') g.coordinates.forEach(add);
      else if (g.type === 'MultiPolygon') g.coordinates.forEach((p) => p.forEach(add));
      else if (g.type === 'LineString') add(g.coordinates);
    };
    walk(geo);
    return out;
  }
  const G110 = { land: ringsOf(f110), borders: ringsOf(b110), il: ringsOf(hl.il110), ir: ringsOf(hl.ir110), grat: ringsOf(grat) };
  let G50 = null, mapPaths = null;

  function globeView() {
    // lon/lat box around the visible cap, for culling detailed rings
    const lon0 = -rot[0], lat0 = -rot[1];
    const s = proj.scale(), cx = vcx(), cy = vcy();
    const far = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy));
    const R = far >= s ? 90 : Math.asin(far / s) / DEG + 2;
    const v = { lat0: lat0 - R, lat1: lat0 + R, allLon: true, lon: [] };
    if (R < 80 && Math.abs(lat0) + R < 88) {
      const dl = R / Math.cos(Math.min(89, Math.abs(lat0) + R) * DEG);
      if (dl < 180) {
        v.allLon = false;
        v.lon = lonParts(((lon0 - dl + 540) % 360) - 180, ((lon0 + dl + 540) % 360) - 180);
      }
    }
    return v;
  }

  function globeMatrix() {
    const f = (lon, lat) => { const r = rotFn([lon, lat]); const l = r[0] * DEG, p = r[1] * DEG; return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)]; };
    return [f(90, 0), f(0, 90), f(0, 0)]; // images of the x, y, z axes
  }

  function traceRings(rings, M, fill, cull) {
    const s = proj.scale(), [tx, ty] = proj.translate();
    const [a, b, c] = M;
    for (const r of rings) {
      if (cull && !boxHits(r.b, cull)) continue;
      const v = r.v, n = v.length;
      if (fill) {
        let any = false;
        for (let i = 0; i < n; i += 3) if (a[2] * v[i] + b[2] * v[i + 1] + c[2] * v[i + 2] > 0) { any = true; break; }
        if (!any) continue;
      }
      let pen = false;
      for (let i = 0; i < n; i += 3) {
        const x0 = v[i], y0 = v[i + 1], z0 = v[i + 2];
        let X = a[0] * x0 + b[0] * y0 + c[0] * z0, Y = a[1] * x0 + b[1] * y0 + c[1] * z0;
        const Z = a[2] * x0 + b[2] * y0 + c[2] * z0;
        if (Z < 0) {
          if (!fill) { pen = false; continue; }
          const h = Math.hypot(X, Y) || 1; X /= h; Y /= h;
        }
        const sx = tx + s * X, sy = ty - s * Y;
        if (pen) ctx.lineTo(sx, sy); else { ctx.moveTo(sx, sy); pen = true; }
      }
      if (fill && pen) ctx.closePath();
    }
  }

  function drawGlobeBase(detail, x0, y0, w, h) {
    let G = G110, cull = null;
    if (detail) {
      if (!G50) G50 = { land: ringsOf(f50), borders: ringsOf(b50), il: ringsOf(hl.il50), ir: ringsOf(hl.ir50) };
      G = G50; cull = globeView();
    }
    const M = globeMatrix();
    const [tx, ty] = proj.translate(), r = proj.scale();
    ctx.fillStyle = '#070b10'; ctx.fillRect(x0, y0, w, h);
    // soft atmosphere rim, only when the edge of the globe is on screen
    const far = Math.hypot(Math.max(tx, W - tx), Math.max(ty, H - ty));
    if (r * 0.98 < far) {
      const g = ctx.createRadialGradient(tx, ty, r * 0.98, tx, ty, r * 1.06);
      g.addColorStop(0, 'rgba(92,184,255,0.18)'); g.addColorStop(1, 'rgba(92,184,255,0)');
      ctx.beginPath(); ctx.arc(tx, ty, r * 1.06, 0, 7); ctx.fillStyle = g; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(tx, ty, r, 0, 7); ctx.fillStyle = COLORS.ocean; ctx.fill();
    ctx.beginPath(); traceRings(G110.grat, M, false); ctx.strokeStyle = COLORS.grat; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); traceRings(G.land, M, true, cull); ctx.fillStyle = COLORS.land; ctx.fill();
    ctx.beginPath(); traceRings(G.il, M, true); ctx.fillStyle = COLORS.il; ctx.fill();
    ctx.beginPath(); traceRings(G.ir, M, true); ctx.fillStyle = COLORS.ir; ctx.fill();
    ctx.beginPath(); traceRings(G.borders, M, false, cull); ctx.strokeStyle = COLORS.border; ctx.lineWidth = 0.6; ctx.stroke();
    if (r < far) { ctx.beginPath(); ctx.arc(tx, ty, r, 0, 7); ctx.strokeStyle = 'rgba(140,170,200,0.35)'; ctx.lineWidth = 1; ctx.stroke(); }
  }

  function drawBase(detail, x0, y0, w, h) {
    if (view === 'globe') { drawGlobeBase(detail, x0, y0, w, h); return; }
    // Map: the projected outlines are built once as Path2D in base-map units and drawn
    // through the zoom transform, so a re-render costs only rasterising.
    if (!mapPaths) {
      const pth = (g) => new Path2D(d3.geoPath(base)(g) || '');
      mapPaths = {
        sphere: pth(SPHERE), grat: pth(grat),
        d50: { land: pth(f50), borders: pth(b50), il: pth(hl.il50), ir: pth(hl.ir50) },
        d110: { land: pth(f110), borders: pth(b110), il: pth(hl.il110), ir: pth(hl.ir110) },
      };
    }
    const g = detail ? mapPaths.d50 : mapPaths.d110, k = zt.k;
    ctx.fillStyle = '#070b10'; ctx.fillRect(x0, y0, w, h);
    ctx.save();
    ctx.transform(k, 0, 0, k, zt.x, zt.y);
    ctx.fillStyle = COLORS.ocean; ctx.fill(mapPaths.sphere);
    ctx.strokeStyle = COLORS.grat; ctx.lineWidth = 1 / k; ctx.stroke(mapPaths.grat);
    ctx.fillStyle = COLORS.land; ctx.fill(g.land);
    ctx.fillStyle = COLORS.il; ctx.fill(g.il);
    ctx.fillStyle = COLORS.ir; ctx.fill(g.ir);
    ctx.strokeStyle = COLORS.border; ctx.lineWidth = 0.6 / k; ctx.stroke(g.borders);
    ctx.restore();
  }

  function renderCache(detail) {
    const M = view === 'map' ? Math.round(Math.max(W, H) * 0.3) : 0;
    const cw = Math.round((W + 2 * M) * dpr), ch = Math.round((H + 2 * M) * dpr);
    if (cacheCanvas.width !== cw || cacheCanvas.height !== ch) { cacheCanvas.width = cw; cacheCanvas.height = ch; }
    ctx = cacheCtx;
    ctx.setTransform(dpr, 0, 0, dpr, M * dpr, M * dpr);
    drawBase(detail, -M, -M, W + 2 * M, H + 2 * M);
    ctx = mainCtx;
    cache = { key: cache.key, view, zt: zt && { k: zt.k, x: zt.x, y: zt.y }, M, w: W, h: H };
  }

  function blitBase() {
    const t = now(), moving = t - lastMove < 160;
    if (view === 'globe') {
      // close in, the culled detailed coastline is cheap enough to keep while moving (no popping)
      const detail = gk >= 3;
      const key = ['g', W, H, dpr, rot[0].toFixed(3), rot[1].toFixed(3), gk.toFixed(4), vcx().toFixed(1), vcy().toFixed(1), globeR().toFixed(1), detail].join('|');
      if (key !== cache.key) { cache.key = key; renderCache(detail); }
      refined = !moving;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(cacheCanvas, 0, 0);
      return;
    }
    const detail = zt.k >= 1.6;
    const key = ['m', W, H, dpr, zt.k.toFixed(5), zt.x.toFixed(2), zt.y.toFixed(2), detail].join('|');
    let c = cache;
    const usable = () => {
      if (c.view !== 'map' || c.w !== W || c.h !== H || !c.zt) return false;
      const s = zt.k / c.zt.k;
      if (s < 0.7 || s > 1.45) return false;
      const ox = zt.x - s * (c.M + c.zt.x), oy = zt.y - s * (c.M + c.zt.y);
      return ox <= 0 && oy <= 0 && ox + s * (W + 2 * c.M) >= W && oy + s * (H + 2 * c.M) >= H;
    };
    if (key !== c.key && (!moving || !usable())) { cache.key = key; renderCache(detail); c = cache; }
    refined = cache.key === key;
    const s = zt.k / c.zt.k;
    const ox = zt.x - s * (c.M + c.zt.x), oy = zt.y - s * (c.M + c.zt.y);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(cacheCanvas, 0, 0, W + 2 * c.M, H + 2 * c.M);
  }

  // ---------- static overlay geometry, computed once
  const circleCache = new Map();
  function circleGeo(lon, lat, rKm) {
    const k = `${lon},${lat},${rKm}`;
    let g = circleCache.get(k);
    if (!g) { g = d3.geoCircle().center([lon, lat]).radius(rKm / 111.2).precision(3)(); circleCache.set(k, g); }
    return g;
  }
  function circlePath(lon, lat, rKm) { ctx.beginPath(); d3.geoPath(proj, ctx)(circleGeo(lon, lat, rKm)); }

  const radarRings = {};
  for (const [id, s] of Object.entries(systems.SENSORS)) {
    if (s.kind !== 'radar') continue;
    const c = [s.lon, s.lat], ring = [];
    if (s.width < 360) ring.push(c);
    for (let k = 0; k <= 48; k++) {
      const b = s.width >= 360 ? (360 * k) / 48 : s.az - s.width / 2 + (s.width * k) / 48;
      ring.push(destination(c, b, s.rangeKm));
    }
    if (s.width < 360) ring.push(c);
    radarRings[id] = ring;
  }

  const widths = new Map();
  function textW(text, font) {
    const k = font + text;
    let w = widths.get(k);
    if (w == null) { ctx.font = font; w = ctx.measureText(text).width; widths.set(k, w); }
    return w;
  }

  function drawDefence() {
    for (const a of systems.DEFENCE_AREAS) {
      circlePath(a.lon, a.lat, a.rKm);
      ctx.fillStyle = a.tier === 'upper' ? 'rgba(126,232,199,0.05)' : 'rgba(126,232,199,0.10)';
      ctx.fill();
      ctx.setLineDash(a.tier === 'upper' ? [6, 5] : [2, 3]);
      ctx.strokeStyle = 'rgba(126,232,199,0.45)'; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
    }
  }

  function drawRadars(scene) {
    for (const [id, ring] of Object.entries(radarRings)) {
      const s = systems.SENSORS[id];
      const pts = ring.map((q) => P(q[0], q[1]));
      if (!pts.every((p) => p[2])) continue;
      polyline(pts);
      const on = (scene.selected && scene.selected.id === id) || scene.hoverId === id;
      ctx.fillStyle = on ? 'rgba(169,184,255,0.16)' : 'rgba(169,184,255,0.06)'; ctx.fill();
      ctx.strokeStyle = on ? 'rgba(169,184,255,0.9)' : 'rgba(169,184,255,0.35)'; ctx.lineWidth = on ? 1.5 : 1; ctx.stroke();
      const p = P(s.lon, s.lat);
      if (p[2]) {
        if (sprite) icon(id === 'aegis' ? 'ship' : 'radar', on ? '#ffffff' : COLORS.sensor, p[0], p[1], on ? 19 : 16);
        else { ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(Math.PI / 4); ctx.fillStyle = COLORS.sensor; ctx.fillRect(-4, -4, 8, 8); ctx.restore(); }
        hits.push({ x: p[0], y: p[1], kind: 'sensor', id, label: s.name, prio: 1 });
      }
    }
  }

  function drawOrigins(scene) {
    for (const id of scene.origins) {
      const o = systems.ORIGINS[id];
      if (o.r < 0.1) continue;
      circlePath(o.lon, o.lat, o.r * 111);
      ctx.setLineDash([3, 3]); ctx.strokeStyle = o.side === 'IR' ? 'rgba(255,162,76,0.55)' : 'rgba(92,184,255,0.55)';
      ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
    }
    if (!sprite) return;
    for (const id of scene.origins) {
      const o = systems.ORIGINS[id];
      const p = P(o.lon, o.lat);
      if (p[2]) icon(o.side === 'IR' ? 'launcher' : ORIGIN_ICON[id] || 'plane', o.side === 'IR' ? COLORS.IR : COLORS.IL, p[0], p[1], 17);
    }
    // ships that fire SM-3 (schematic areas), when this round uses them
    if (scene.layers.interceptors && scene.shipAreas) {
      systems.LAUNCH_AREAS.ship.forEach((q, i) => {
        // the Eastern Med ship is already drawn as the Aegis radar: don't draw it twice
        const ae = systems.SENSORS.aegis;
        if (ae && distKm(q, [ae.lon, ae.lat]) < 150) return;
        const p = P(q[0], q[1]);
        if (!p[2]) return;
        const on = (scene.selected && scene.selected.kind === 'ship' && scene.selected.id === String(i)) || scene.hoverId === String(i) && scene.hoverKind === 'ship';
        icon('ship', on ? '#ffffff' : '#c9e7ff', p[0], p[1], on ? 19 : 16);
        hits.push({ x: p[0], y: p[1], kind: 'ship', id: String(i), prio: 1 });
      });
    }
  }

  const trackColor = (tr) => COLORS[tr.side] || COLORS.IR;
  function pathPts(tr, from, upTo, n) {
    const pts = [];
    for (let k = 0; k <= n; k++) { const s = posAt(tr, from + ((upTo - from) * k) / n); pts.push(P(s.pos[0], s.pos[1], view === 'globe' ? s.altKm : 0)); }
    return pts;
  }
  const endProgress = (tr) => (tr.fate === 'intercepted' ? tr.pI : tr.fate === 'failed' ? tr.pF : 1);

  function drawTracks(scene) {
    const t = scene.t, g = view === 'globe';
    const H_ = scene.highlight || {};
    const any = !!(H_.wave || H_.site || H_.track || H_.pred);
    const isHl = (tr) => (H_.wave && tr.wave === H_.wave) || (H_.site && tr.siteId === H_.site) || (H_.track && tr.id === H_.track) || (H_.pred && H_.pred(tr));
    // full paths of highlighted tracks (flown part solid, remaining part dashed)
    if (any) {
      for (const tr of scene.tracks) {
        if (!isHl(tr) || t < tr.t0) continue;
        const done = t >= tr.tEnd;
        const now_ = done ? endProgress(tr) : (t - tr.t0) / tr.dur;
        polyline(pathPts(tr, 0, now_, 28));
        ctx.strokeStyle = trackColor(tr); ctx.globalAlpha = H_.track === tr.id ? 0.8 : 0.35; ctx.lineWidth = H_.track === tr.id ? 1.6 : 1; ctx.stroke(); ctx.globalAlpha = 1;
        if (H_.track === tr.id && !done) {
          polyline(pathPts(tr, now_, endProgress(tr), 20));
          ctx.setLineDash([4, 4]); ctx.strokeStyle = trackColor(tr); ctx.globalAlpha = 0.5; ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        }
      }
    }
    // finished markers
    for (const tr of scene.tracks) {
      if (t < tr.tEnd) continue;
      const p = P(tr.endPos[0], tr.endPos[1], g && tr.fate === 'intercepted' ? tr.ialt : 0);
      if (!p[2]) continue;
      const age = t - tr.tEnd;
      const hl = H_.track === tr.id;
      if (tr.fate === 'intercepted') {
        if (age < 0.6) { ctx.beginPath(); ctx.arc(p[0], p[1], 3 + age * 22, 0, 7); ctx.strokeStyle = `rgba(230,255,245,${1 - age / 0.6})`; ctx.lineWidth = 1.5; ctx.stroke(); }
        if (scene.layers.markers || hl) { ctx.beginPath(); ctx.arc(p[0], p[1], hl ? 3.5 : 1.6, 0, 7); ctx.strokeStyle = 'rgba(126,232,199,0.7)'; ctx.lineWidth = 1; ctx.stroke(); }
      } else if (tr.fate === 'impact') {
        if (age < 0.8) { ctx.beginPath(); ctx.arc(p[0], p[1], 3 + age * 26, 0, 7); ctx.strokeStyle = `rgba(255,87,87,${1 - age / 0.8})`; ctx.lineWidth = 2; ctx.stroke(); }
        if (tr.unlocated) { ctx.beginPath(); ctx.arc(p[0], p[1], 2.4, 0, 7); ctx.strokeStyle = COLORS.hit; ctx.lineWidth = 1; ctx.stroke(); }
        else dot(p[0], p[1], hl ? 3.5 : 2.2, COLORS.hit);
      } else if (tr.fate === 'notEngaged') {
        if (scene.layers.markers || hl) dot(p[0], p[1], hl ? 3 : 1.8, COLORS.open);
      } else if (scene.layers.markers || hl) {
        ctx.strokeStyle = COLORS.fail; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(p[0] - 2.5, p[1] - 2.5); ctx.lineTo(p[0] + 2.5, p[1] + 2.5); ctx.moveTo(p[0] + 2.5, p[1] - 2.5); ctx.lineTo(p[0] - 2.5, p[1] + 2.5); ctx.stroke();
      }
      if (scene.layers.markers || tr.fate === 'impact') hits.push({ x: p[0], y: p[1], kind: 'track', id: tr.id, prio: 0 });
    }
    // in flight
    for (const tr of scene.active) {
      const st = tr.st;
      const hl = isHl(tr);
      ctx.globalAlpha = any && !hl ? 0.18 : 1;
      const p0 = tr.kind === 'ballistic' ? 0 : Math.max(0, st.progress - 0.25);
      const pts = pathPts(tr, p0, st.progress, 16);
      if (st.phase === 'failing') pts.push(P(st.pos[0], st.pos[1], g ? st.altKm : 0));
      polyline(pts);
      const col = st.phase === 'failing' ? COLORS.fail : trackColor(tr);
      const ga = ctx.globalAlpha;
      ctx.strokeStyle = col; ctx.globalAlpha = ga * 0.45; ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = ga;
      const h = P(st.pos[0], st.pos[1], g ? st.altKm : 0);
      if (h[2]) {
        const big = (scene.selected && scene.selected.id === tr.id) || H_.track === tr.id;
        if (sprite) {
          // heading on screen: from the head toward where it will be a moment later
          const q = posAt(tr, Math.min(1, st.progress + 0.006));
          const n = P(q.pos[0], q.pos[1], g ? q.altKm : 0);
          const ang = Math.atan2(n[1] - h[1], n[0] - h[0]);
          if (big) { ctx.beginPath(); ctx.arc(h[0], h[1], 11, 0, 7); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); }
          icon(WEAPON_ICON[tr.weapon] || 'missile', col, h[0], h[1], big ? 17 : 13, ang);
        } else {
          if (big) { ctx.beginPath(); ctx.arc(h[0], h[1], 7, 0, 7); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); }
          dot(h[0], h[1], big ? 3.6 : 2.3, col);
        }
        hits.push({ x: h[0], y: h[1], kind: 'track', id: tr.id, prio: 3 });
      }
      if (scene.layers.interceptors) {
        const is = interceptorState(tr, scene.t);
        if (is) {
          const L = systems.INTERCEPTORS[tr.interceptor];
          const a = P(tr.launcher[0], tr.launcher[1], g ? tr.launcherAlt : 0), b = P(is.pos[0], is.pos[1], g ? is.altKm : 0);
          if (a[2] && b[2]) {
            ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
            ctx.strokeStyle = L.color; ctx.globalAlpha = 0.7 * (any && !hl ? 0.3 : 1); ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = 1;
            if (sprite && tr.interceptor === 'fighters') icon('plane', L.color, b[0], b[1], 11, Math.atan2(b[1] - a[1], b[0] - a[0]));
            else dot(b[0], b[1], 1.8, L.color);
          }
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawSites(scene) {
    const t = scene.t, firstHit = scene.siteFirstHit;
    for (const s of scene.round.sites) {
      const p = P(s.lon, s.lat);
      if (!p[2]) continue;
      const ft = firstHit[s.id];
      const revealed = s.kind === 'debris' || s.kind === 'context' ? t >= scene.siteReveal[s.id] : ft != null && t >= ft;
      const sel_ = (scene.selected && scene.selected.id === s.id) || scene.hoverId === s.id;
      ctx.lineWidth = sel_ ? 2 : 1.2;
      if (s.kind === 'target') {
        ctx.strokeStyle = revealed ? COLORS.hit : 'rgba(255,87,87,0.35)';
        ctx.strokeRect(p[0] - 5, p[1] - 5, 10, 10);
      } else if (s.kind === 'impact') {
        ctx.beginPath(); ctx.arc(p[0], p[1], 6, 0, 7); ctx.strokeStyle = revealed ? COLORS.hit : 'rgba(255,87,87,0.35)'; ctx.stroke();
      } else if (s.kind === 'debris') {
        ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, 7); ctx.setLineDash([2, 2]); ctx.strokeStyle = revealed ? '#ffb27a' : 'rgba(255,178,122,0.35)'; ctx.stroke(); ctx.setLineDash([]);
      } else {
        ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, 7); ctx.strokeStyle = revealed ? COLORS.text : 'rgba(217,225,234,0.35)'; ctx.stroke();
      }
      if (sel_) { ctx.beginPath(); ctx.arc(p[0], p[1], 11, 0, 7); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); }
      hits.push({ x: p[0], y: p[1], kind: 'site', id: s.id, label: s.name, revealed, prio: revealed ? 2 : 1 });
    }
  }

  function drawLabels() {
    const boxes = [];
    const fits = (x, y, w, h) => {
      if (x < ins.l + 2 || y < 2 || x + w > W - ins.r - 2 || y + h > H - 2) return false;
      for (const b of boxes) if (x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]) return false;
      boxes.push([x, y, w, h]); return true;
    };
    ctx.font = FONT_S;
    const items = hits.filter((h) => h.kind === 'site').sort((a, b) => (b.prio || 0) - (a.prio || 0));
    for (const h of items) {
      const w = textW(h.label, FONT_S) + 4;
      if (fits(h.x + 8, h.y - 7, w, 14)) { ctx.fillStyle = h.revealed ? COLORS.text : COLORS.muted; ctx.fillText(h.label, h.x + 10, h.y + 4); }
    }
    if (view !== 'globe' || gk > 4) {
      ctx.font = FONT_XS;
      for (const [name, lon, lat] of systems.CITIES) {
        const p = P(lon, lat);
        if (!p[2]) continue;
        const w = textW(name, FONT_XS) + 4;
        if (fits(p[0] - w / 2, p[1] - 6, w, 12)) { ctx.fillStyle = 'rgba(160,175,192,0.55)'; ctx.fillText(name, p[0] - w / 2 + 2, p[1] + 3); }
      }
    }
  }

  function drawMeasure(m) {
    const pts = m.pts.slice();
    if (pts.length === 1 && m.cursor) pts.push(m.cursor);
    for (const p of m.pts) { const q = P(p[0], p[1]); if (q[2]) dot(q[0], q[1], 3.5, '#fff'); }
    if (pts.length < 2) return;
    const ip = interpolator(pts[0], pts[1]);
    const line = [];
    for (let k = 0; k <= 64; k++) { const q = ip(k / 64); line.push(P(q[0], q[1])); }
    polyline(line);
    ctx.setLineDash([6, 4]); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
    const km = distKm(pts[0], pts[1]);
    const mid = line[32];
    if (!mid[2]) return;
    const bm = 4 + km * 0.0053, uav = km / 185, cm = km / 800;
    const text = [`${Math.round(km).toLocaleString()} km`, `ballistic ≈ ${bm.toFixed(0)} min · cruise ≈ ${cm < 1 ? Math.round(cm * 60) + ' min' : cm.toFixed(1) + ' h'} · drone ≈ ${uav < 1 ? Math.round(uav * 60) + ' min' : uav.toFixed(1) + ' h'}`];
    ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
    const w = Math.max(...text.map((x) => ctx.measureText(x).width)) + 14;
    ctx.fillStyle = 'rgba(7,11,16,0.88)'; ctx.fillRect(mid[0] + 8, mid[1] - 34, w, 38);
    ctx.strokeStyle = '#3b5168'; ctx.strokeRect(mid[0] + 8.5, mid[1] - 33.5, w - 1, 37);
    ctx.fillStyle = '#fff'; ctx.fillText(text[0], mid[0] + 15, mid[1] - 18);
    ctx.fillStyle = '#b9c4cf'; ctx.font = FONT_S; ctx.fillText(text[1], mid[0] + 15, mid[1] - 4);
  }

  function drawScaleBar() {
    const y = H - ins.b - 14, x1 = W - ins.r - 20;
    const a = proj.invert([vcx() - 50, vcy()]), b = proj.invert([vcx() + 50, vcy()]);
    if (!a || !b) return;
    const kmPer100 = distKm(a, b);
    const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((n) => (n / kmPer100) * 100 >= 60) || 5000;
    const px = (nice / kmPer100) * 100;
    ctx.strokeStyle = '#cfd6de'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x1 - px, y - 4); ctx.lineTo(x1 - px, y); ctx.lineTo(x1, y); ctx.lineTo(x1, y - 4); ctx.stroke();
    ctx.fillStyle = '#cfd6de'; ctx.font = FONT_S;
    ctx.fillText(`${nice.toLocaleString()} km`, x1 - px, y - 7);
  }

  function syncZoom() { last = null; sel.call(zoom.transform, view === 'globe' ? d3.zoomIdentity.scale(gk) : zt); }

  return {
    resize,
    get view() { return view; },
    get preset() { return preset; },
    get spinning() { return spinning; },
    setView(v) {
      sel.interrupt();
      view = v; last = null; inertia = null; if (v !== 'globe') spinning = false;
      zoom.scaleExtent(v === 'globe' ? [0.6, 60] : [0.8, 600]);
      syncZoom(); cache.key = ''; moved();
    },
    /** Area of the window covered by panels; the camera centres on the rest. */
    setInsets(o) { Object.assign(insT, o); },
    /** Jump (or glide) to a named area. */
    setPreset(p, animate = true) {
      preset = p;
      const b = PRESETS[p].bbox;
      const c = [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
      if (view === 'globe') { this.flyTo(c[0], c[1], distKm(b[0], [b[1][0], b[0][1]]) * 1.3, animate); return; }
      last = null;
      (animate ? sel.interrupt().transition().duration(850).ease(d3.easeCubicInOut) : sel.interrupt()).call(zoom.transform, presetTransform(p));
    },
    focusGlobe(lon, lat, k) { rot = [-lon, -lat, 0]; if (k) gk = k; if (view === 'globe') syncZoom(); moved(); },
    /** Glide so that about `km` is visible across the view, centred on lon/lat. */
    flyTo(lon, lat, km = 400, animate = true) {
      inertia = null;
      if (view === 'globe') {
        const r0 = rot.slice(), k0 = gk, k1 = globeKFor(km);
        const r1 = [-lon, -lat, 0];
        while (r1[0] - r0[0] > 180) r1[0] -= 360;
        while (r0[0] - r1[0] > 180) r1[0] += 360;
        if (!animate) { rot = r1; gk = k1; syncZoom(); moved(); return; }
        // pull back a little mid-flight on long hops, like a camera
        const hop = d3.geoDistance([-r0[0], -r0[1]], [lon, lat]);
        const dip = Math.min(1.2, hop * 0.8);
        sel.interrupt().transition().duration(900 + hop * 300).ease(d3.easeCubicInOut).tween('fly', () => {
          const ir = d3.interpolate(r0, r1);
          return (t) => {
            rot = ir(t);
            gk = Math.max(0.6, Math.exp(Math.log(k0) * (1 - t) + Math.log(k1) * t - dip * Math.sin(Math.PI * t)));
            // keep d3-zoom's stored transform in step without firing zoom events
            canvas.__zoom = d3.zoomIdentity.scale(gk); last = null;
            moved();
          };
        });
        return;
      }
      last = null;
      const t = mapTransformFor(lon, lat, km);
      (animate ? sel.interrupt().transition().duration(900).ease(d3.easeCubicInOut) : sel.interrupt()).call(zoom.transform, t);
    },
    /** Keep the camera on a point without changing zoom (used to follow a missile). */
    centerOn(lon, lat) {
      if (view === 'globe') { rot = [-lon, -lat, 0]; moved(); return; }
      const c = base([lon, lat]);
      last = null;
      sel.call(zoom.transform, d3.zoomIdentity.translate(vcx() - zt.k * c[0], vcy() - zt.k * c[1]).scale(zt.k));
    },
    /** Zoom by f toward a screen point (the globe also turns to face it). */
    zoomAt(x, y, f) {
      if (view === 'globe') {
        const ll = this.invert(x, y);
        const r = Math.min(tvw(), tvh()) * 0.47, k1 = Math.min(60, gk * f);
        if (ll) this.flyTo(ll[0], ll[1], (tvw() * 6371) / (k1 * r));
        return;
      }
      sel.interrupt().transition().duration(380).ease(d3.easeCubicOut).call(zoom.scaleBy, f, [x, y]);
    },
    zoomBy(f) { sel.interrupt().transition().duration(320).ease(d3.easeCubicOut).call(zoom.scaleBy, f, [vcx(), vcy()]); },
    setSpin(on) { spinning = on && view === 'globe'; inertia = null; moved(); },
    /** Advance camera animation (inertia, spin, panel insets). dt in seconds. */
    tick(dt) {
      if (view === 'globe' && !dragging) {
        if (inertia) {
          rot[0] += inertia[0] * dt * 1000;
          rot[1] = Math.max(-85, Math.min(85, rot[1] + inertia[1] * dt * 1000));
          const f = Math.exp(-dt * 3.2);
          inertia = [inertia[0] * f, inertia[1] * f];
          if (Math.hypot(inertia[0], inertia[1]) < 0.0004) inertia = null;
          moved();
        }
        if (spinning) { rot[0] += (8 / Math.max(1, gk)) * dt; moved(); }
      }
      let anim = false;
      for (const k of ['l', 'r', 't', 'b']) {
        const d = insT[k] - ins[k];
        if (Math.abs(d) > 0.3) { ins[k] += d * Math.min(1, dt * 10); anim = true; } else ins[k] = insT[k];
      }
      if (anim && view === 'globe') moved();
    },
    /** True while the camera is moving or the base layer still needs its sharp re-render. */
    busy() { return now() - lastMove < 400 || !!inertia || spinning || !refined; },
    /** Screen (CSS px) to lon/lat, or null if off the globe. */
    invert(x, y) {
      if (view === 'globe') {
        const [tx, ty] = proj.translate();
        if (Math.hypot(x - tx, y - ty) > proj.scale()) return null;
      }
      const p = proj.invert([x, y]);
      return p && isFinite(p[0]) ? p : null;
    },
    onUserMove(f) { listeners.push(f); },
    draw(scene) {
      setupProjection();
      hits = [];
      blitBase();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (scene.layers.defence) drawDefence(scene);
      if (scene.layers.sensors) drawRadars(scene);
      if (scene.layers.origins) drawOrigins(scene);
      if (scene.layers.sites) drawSites(scene);
      drawTracks(scene);
      if (scene.layers.labels) drawLabels(scene);
      if (scene.measure) drawMeasure(scene.measure);
      if (view !== 'globe') drawScaleBar();
    },
    /** Nearest visible object under (x, y) in CSS pixels, or null. Live missiles win ties. */
    pick(x, y, r = 12) {
      let best = null, bs = Infinity;
      for (const h of hits) {
        const d = (h.x - x) ** 2 + (h.y - y) ** 2;
        if (d > r * r) continue;
        const score = d - (h.prio || 0) * 30;
        if (score < bs) { bs = score; best = h; }
      }
      return best ? { kind: best.kind, id: best.id, label: best.label } : null;
    },
  };
}

// ---------- altitude profile (ballistic flights only)
export function drawProfile(canvas, scene, systems) {
  const ctx = canvas.getContext('2d');
  const r = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = r.width, H = r.height;
  if (!W || !H) return;
  if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0b1118'; ctx.fillRect(0, 0, W, H);
  const L = 44, R = 10, T = 8, B = 18;
  const maxKm = 2100, maxAlt = 500;
  const x = (km) => L + ((W - L - R) * Math.min(km, maxKm)) / maxKm;
  const y = (alt) => H - B - (H - T - B) * Math.sqrt(Math.max(0, alt) / maxAlt);
  const bands = ['arrow3', 'thaad', 'arrow2', 'dsling', 'irondome'];
  ctx.font = FONT_XS;
  bands.forEach((id, i) => {
    const I = systems.INTERCEPTORS[id];
    const y0 = y(I.altKm[1]), y1 = y(I.altKm[0]);
    const x0 = W - R - 64 - i * 30;
    ctx.fillStyle = I.color + '22'; ctx.fillRect(x0, y0, 26, y1 - y0);
    ctx.strokeStyle = I.color + '88'; ctx.strokeRect(x0 + 0.5, y0 + 0.5, 25, y1 - y0 - 1);
    ctx.save(); ctx.translate(x0 + 16, y1 - 3); ctx.rotate(-Math.PI / 2); ctx.fillStyle = I.color; ctx.fillText(I.name, 0, 0); ctx.restore();
  });
  ctx.strokeStyle = 'rgba(140,160,180,0.25)'; ctx.fillStyle = '#7f8e9f';
  for (const a of [0, 10, 50, 100, 200, 400]) {
    ctx.beginPath(); ctx.moveTo(L, y(a)); ctx.lineTo(W - R, y(a)); ctx.stroke();
    ctx.fillText(a + ' km', 4, y(a) + 3);
  }
  ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.moveTo(L, y(100)); ctx.lineTo(W - R, y(100)); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#9fb0c2'; ctx.fillText('≈100 km: edge of space', L + 4, y(100) - 3);
  for (const km of [0, 500, 1000, 1500, 2000]) ctx.fillText(km + ' km downrange', x(km) + 2, H - 5);
  for (const tr of scene.active) {
    if (tr.kind !== 'ballistic') continue;
    const km = tr.st.progress * tr.rangeKm;
    ctx.beginPath(); ctx.arc(x(km), y(tr.st.altKm), 2.2, 0, 7);
    ctx.fillStyle = tr.st.phase === 'failing' ? COLORS.fail : COLORS[tr.side] || COLORS.IR; ctx.fill();
    const is = interceptorState(tr, scene.t);
    if (is) {
      ctx.beginPath(); ctx.arc(x(tr.pI * tr.rangeKm), y(is.altKm), 1.8, 0, 7);
      ctx.fillStyle = systems.INTERCEPTORS[tr.interceptor].color; ctx.fill();
    }
  }
  for (const tr of scene.tracks) {
    if (tr.kind !== 'ballistic' || tr.fate !== 'intercepted') continue;
    const age = scene.t - tr.tI;
    if (age < 0 || age > 0.6) continue;
    ctx.beginPath(); ctx.arc(x(tr.pI * tr.rangeKm), y(tr.ialt), 2 + age * 18, 0, 7);
    ctx.strokeStyle = `rgba(230,255,245,${1 - age / 0.6})`; ctx.stroke();
  }
}
