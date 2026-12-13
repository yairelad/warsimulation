// Canvas renderer: one canvas, two projections (orthographic globe / mercator map).
import { interceptorState, satPosition, destination, posAt, distKm, interpolator } from './sim.js';

const d3 = window.d3;
const topojson = window.topojson;
const DEG = Math.PI / 180;

export const COLORS = {
  IR: '#ffa24c', IL: '#5cb8ff', US: '#5cb8ff',
  hit: '#ff5757', open: '#9aa5b1', fail: '#6d7782', intercept: '#7ee8c7',
  sensor: '#a9b8ff', sat: '#ffd36b', land: '#18222d', land2: '#1d2935', ocean: '#0a121b',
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

// Altitudes are exaggerated / compressed on the globe so both missiles and GEO satellites fit.
const visAlt = (h) => 0.35 * Math.log10(1 + Math.max(0, h) / 600);

export function createRenderer(canvas, world, systems) {
  let ctx = canvas.getContext('2d');
  const baseCanvas = document.createElement('canvas');
  const baseCtx = baseCanvas.getContext('2d');
  let baseKey = '';
  const f50 = topojson.feature(world.c50, world.c50.objects.countries);
  const f110 = topojson.feature(world.c110, world.c110.objects.countries);
  const b50 = topojson.mesh(world.c50, world.c50.objects.countries, (a, b) => a !== b);
  const b110 = topojson.mesh(world.c110, world.c110.objects.countries, (a, b) => a !== b);
  const pick50 = (id) => f50.features.find((f) => f.id === id);
  const pick110 = (id) => f110.features.find((f) => f.id === id);
  const hl = { il50: pick50('376'), ir50: pick50('364'), il110: pick110('376'), ir110: pick110('364') };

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

  const zoom = d3.zoom().scaleExtent([0.6, 60]).clickDistance(4).on('zoom', (e) => {
    const t = e.transform;
    if (view === 'globe') {
      if (e.sourceEvent && DRAG.has(e.sourceEvent.type) && last) {
        rot[0] += ((t.x - last.x) * 0.25) / gk;
        rot[1] = Math.max(-85, Math.min(85, rot[1] - ((t.y - last.y) * 0.25) / gk));
      }
      gk = t.k;
    } else zt = t;
    last = t;
    if (e.sourceEvent) listeners.forEach((f) => f());
  });
  sel.call(zoom);

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = Math.max(50, r.width); H = Math.max(50, r.height);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    base = d3.geoMercator().fitExtent([[0, 0], [W, H]], WORLD);
    if (!zt) zt = presetTransform(preset);
  }

  function presetTransform(name) {
    const b = PRESETS[name].bbox;
    const p0 = base([b[0][0], b[1][1]]), p1 = base([b[1][0], b[0][1]]);
    const k = Math.min((W - 28) / (p1[0] - p0[0]), (H - 28) / (p1[1] - p0[1]));
    const cx = (p0[0] + p1[0]) / 2, cy = (p0[1] + p1[1]) / 2;
    return d3.zoomIdentity.translate(W / 2 - k * cx, H / 2 - k * cy).scale(k);
  }

  function setupProjection() {
    if (view === 'globe') {
      proj = d3.geoOrthographic().clipAngle(90).precision(0.4)
        .rotate(rot).scale(Math.min(W, H) * 0.42 * gk).translate([W / 2, H / 2]);
      rotFn = d3.geoRotation(proj.rotate());
    } else {
      const s = base.scale(), [tx, ty] = base.translate();
      proj = d3.geoMercator().scale(s * zt.k).translate([tx * zt.k + zt.x, ty * zt.k + zt.y]);
    }
  }

  // Globe zoom factor / map transform that shows about `km` across the view at lon/lat.
  function globeKFor(km) { return Math.max(0.6, Math.min(60, (W * 6371) / (km * Math.min(W, H) * 0.42))); }
  function mapTransformFor(lon, lat, km) {
    const deg = km / 111.2 / Math.max(0.2, Math.cos(lat * DEG));
    const a = base([lon - deg / 2, lat]), b = base([lon + deg / 2, lat]), c = base([lon, lat]);
    const k = Math.max(0.8, Math.min(600, W / Math.max(1e-6, b[0] - a[0])));
    return d3.zoomIdentity.translate(W / 2 - k * c[0], H / 2 - k * c[1]).scale(k);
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

  function drawBase() {
    const path = d3.geoPath(proj, ctx);
    const g = view === 'globe' && gk < 3; // coarse coastlines only when the whole globe is in view
    ctx.fillStyle = '#070b10'; ctx.fillRect(0, 0, W, H);
    ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = COLORS.ocean; ctx.fill();
    ctx.beginPath(); path(d3.geoGraticule10()); ctx.strokeStyle = COLORS.grat; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); path(g ? f110 : f50); ctx.fillStyle = COLORS.land; ctx.fill();
    ctx.beginPath(); path(g ? hl.il110 : hl.il50); ctx.fillStyle = COLORS.il; ctx.fill();
    ctx.beginPath(); path(g ? hl.ir110 : hl.ir50); ctx.fillStyle = COLORS.ir; ctx.fill();
    ctx.beginPath(); path(g ? b110 : b50); ctx.strokeStyle = COLORS.border; ctx.lineWidth = 0.6; ctx.stroke();
    if (view === 'globe') {
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.strokeStyle = 'rgba(140,170,200,0.35)'; ctx.lineWidth = 1; ctx.stroke();
    }
  }

  function geoCirclePath(lon, lat, rKm) {
    const path = d3.geoPath(proj, ctx);
    ctx.beginPath(); path(d3.geoCircle().center([lon, lat]).radius(rKm / 111.2).precision(3)());
  }

  function drawDefence(scene) {
    for (const a of systems.DEFENCE_AREAS) {
      geoCirclePath(a.lon, a.lat, a.rKm);
      ctx.fillStyle = a.tier === 'upper' ? 'rgba(126,232,199,0.05)' : 'rgba(126,232,199,0.10)';
      ctx.fill();
      ctx.setLineDash(a.tier === 'upper' ? [6, 5] : [2, 3]);
      ctx.strokeStyle = 'rgba(126,232,199,0.45)'; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
    }
  }

  function drawRadars(scene) {
    for (const [id, s] of Object.entries(systems.SENSORS)) {
      if (s.kind !== 'radar') continue;
      const c = [s.lon, s.lat];
      const pts = [];
      if (s.width < 360) pts.push(P(...c));
      const n = 48;
      for (let k = 0; k <= n; k++) {
        const b = s.width >= 360 ? (360 * k) / n : s.az - s.width / 2 + (s.width * k) / n;
        pts.push(P(...destination(c, b, s.rangeKm)));
      }
      if (s.width < 360) pts.push(P(...c));
      if (!pts.every((p) => p[2])) continue;
      polyline(pts);
      const sel = scene.selected && scene.selected.id === id;
      ctx.fillStyle = sel ? 'rgba(169,184,255,0.16)' : 'rgba(169,184,255,0.06)'; ctx.fill();
      ctx.strokeStyle = sel ? 'rgba(169,184,255,0.9)' : 'rgba(169,184,255,0.35)'; ctx.lineWidth = sel ? 1.5 : 1; ctx.stroke();
      const p = P(...c);
      if (p[2]) {
        ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(Math.PI / 4);
        ctx.fillStyle = COLORS.sensor; ctx.fillRect(-4, -4, 8, 8); ctx.restore();
        hits.push({ x: p[0], y: p[1], kind: 'sensor', id, label: s.name });
      }
    }
  }

  function drawSatellites(scene) {
    const t = scene.t;
    for (const [id, s] of Object.entries(systems.SENSORS)) {
      if (s.kind === 'leo') {
        const sp = satPosition(s, t, scene.tRef);
        const half = sp.periodMin * 0.5;
        const pts = [];
        for (let k = -40; k <= 40; k++) {
          const q = satPosition(s, t + (half * k) / 40, scene.tRef).pos;
          pts.push(P(q[0], q[1], view === 'globe' ? s.altKm : 0));
        }
        // break at the antimeridian on the map
        if (view !== 'globe') for (let k = 1; k < pts.length; k++) if (Math.abs(pts[k][0] - pts[k - 1][0]) > W * 0.5) pts[k][2] = false;
        polyline(pts);
        ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(255,211,107,0.45)'; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
        const p = P(sp.pos[0], sp.pos[1], view === 'globe' ? s.altKm : 0);
        if (p[2]) { satIcon(p[0], p[1]); hits.push({ x: p[0], y: p[1], kind: 'sensor', id, label: s.name }); }
      } else if (s.kind === 'opir' && view === 'globe') {
        const p = P(s.lon, s.lat, s.altKm);
        if (!p[2]) continue;
        satIcon(p[0], p[1], 1.3);
        hits.push({ x: p[0], y: p[1], kind: 'sensor', id, label: s.name });
        ctx.strokeStyle = 'rgba(255,211,107,0.55)'; ctx.lineWidth = 0.8; ctx.setLineDash([2, 3]);
        for (const tr of scene.active) {
          if (tr.st.phase !== 'boost' || tr.irT == null || t < tr.irT) continue;
          const q = P(tr.st.pos[0], tr.st.pos[1], tr.st.altKm);
          if (!q[2]) continue;
          ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }
  }

  function satIcon(x, y, k = 1) {
    ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
    ctx.fillStyle = COLORS.sat; ctx.fillRect(-2.5, -2.5, 5, 5);
    ctx.fillStyle = 'rgba(255,211,107,0.7)'; ctx.fillRect(-9, -1.5, 5, 3); ctx.fillRect(4, -1.5, 5, 3);
    ctx.restore();
  }

  function drawOrigins(scene) {
    const used = new Set(scene.round.waves.flatMap((w) => w.origin));
    for (const id of used) {
      const o = systems.ORIGINS[id];
      if (o.r < 0.1) continue;
      geoCirclePath(o.lon, o.lat, o.r * 111);
      ctx.setLineDash([3, 3]); ctx.strokeStyle = o.side === 'IR' ? 'rgba(255,162,76,0.55)' : 'rgba(92,184,255,0.55)';
      ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
    }
  }

  function trackColor(tr) { return COLORS[tr.side] || COLORS.IR; }

  function flownPath(tr, upTo) {
    const pts = [];
    for (let k = 0; k <= 24; k++) { const s = posAt(tr, (upTo * k) / 24); pts.push(P(s.pos[0], s.pos[1], view === 'globe' ? s.altKm : 0)); }
    return pts;
  }

  function drawTracks(scene) {
    const t = scene.t, g = view === 'globe';
    const H_ = scene.highlight || {};
    const any = !!(H_.wave || H_.site);
    const isHl = (tr) => (H_.wave && tr.wave === H_.wave) || (H_.site && tr.siteId === H_.site);
    // full paths of highlighted, finished tracks
    if (any) {
      for (const tr of scene.tracks) {
        if (!isHl(tr) || t < tr.t0) continue;
        const done = t >= tr.tEnd;
        const upTo = done ? (tr.fate === 'intercepted' ? tr.pI : tr.fate === 'failed' ? tr.pF : 1) : (t - tr.t0) / tr.dur;
        polyline(flownPath(tr, upTo));
        ctx.strokeStyle = trackColor(tr); ctx.globalAlpha = 0.35; ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = 1;
      }
    }
    // finished markers
    for (const tr of scene.tracks) {
      if (t < tr.tEnd) continue;
      const p = P(tr.endPos[0], tr.endPos[1], g && tr.fate === 'intercepted' ? tr.ialt : 0);
      if (!p[2]) continue;
      const age = t - tr.tEnd;
      if (tr.fate === 'intercepted') {
        if (age < 0.6) { ctx.beginPath(); ctx.arc(p[0], p[1], 3 + age * 22, 0, 7); ctx.strokeStyle = `rgba(230,255,245,${1 - age / 0.6})`; ctx.lineWidth = 1.5; ctx.stroke(); }
        if (scene.layers.markers) { ctx.beginPath(); ctx.arc(p[0], p[1], 1.6, 0, 7); ctx.strokeStyle = 'rgba(126,232,199,0.55)'; ctx.lineWidth = 1; ctx.stroke(); }
      } else if (tr.fate === 'impact') {
        if (age < 0.8) { ctx.beginPath(); ctx.arc(p[0], p[1], 3 + age * 26, 0, 7); ctx.strokeStyle = `rgba(255,87,87,${1 - age / 0.8})`; ctx.lineWidth = 2; ctx.stroke(); }
        if (tr.unlocated) { ctx.beginPath(); ctx.arc(p[0], p[1], 2.4, 0, 7); ctx.strokeStyle = COLORS.hit; ctx.lineWidth = 1; ctx.stroke(); }
        else dot(p[0], p[1], 2.2, COLORS.hit);
      } else if (tr.fate === 'notEngaged') {
        if (scene.layers.markers) dot(p[0], p[1], 1.8, COLORS.open);
      } else if (scene.layers.markers) {
        ctx.strokeStyle = COLORS.fail; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(p[0] - 2.5, p[1] - 2.5); ctx.lineTo(p[0] + 2.5, p[1] + 2.5); ctx.moveTo(p[0] + 2.5, p[1] - 2.5); ctx.lineTo(p[0] - 2.5, p[1] + 2.5); ctx.stroke();
      }
    }
    // in flight
    for (const tr of scene.active) {
      const st = tr.st;
      ctx.globalAlpha = any && !isHl(tr) ? 0.18 : 1;
      const p0 = tr.kind === 'ballistic' ? 0 : Math.max(0, st.progress - 0.25);
      const pts = [];
      const n = 16;
      for (let k = 0; k <= n; k++) {
        const q = p0 + ((st.progress - p0) * k) / n;
        const s = posAt(tr, q);
        pts.push(P(s.pos[0], s.pos[1], g ? s.altKm : 0));
      }
      if (st.phase === 'failing') pts.push(P(st.pos[0], st.pos[1], g ? st.altKm : 0));
      polyline(pts);
      const col = st.phase === 'failing' ? COLORS.fail : trackColor(tr);
      const ga = ctx.globalAlpha;
      ctx.strokeStyle = col; ctx.globalAlpha = ga * 0.45; ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = ga;
      const h = P(st.pos[0], st.pos[1], g ? st.altKm : 0);
      if (h[2]) {
        dot(h[0], h[1], scene.selected && scene.selected.id === tr.id ? 4 : 2.3, col);
        if (st.phase === 'boost' && tr.irT != null && scene.t >= tr.irT && scene.layers.sensors) {
          ctx.beginPath(); ctx.arc(h[0], h[1], 6 + ((scene.t * 60) % 1) * 6, 0, 7); ctx.strokeStyle = 'rgba(255,211,107,0.6)'; ctx.lineWidth = 1; ctx.stroke();
        }
        hits.push({ x: h[0], y: h[1], kind: 'track', id: tr.id, label: `${systems.WEAPONS[tr.weapon].name} · ${st.phase}${st.altKm > 0.5 ? ' · ' + Math.round(st.altKm) + ' km up' : ''}` });
      }
      // interceptor
      if (scene.layers.interceptors) {
        const is = interceptorState(tr, scene.t);
        if (is) {
          const L = systems.INTERCEPTORS[tr.interceptor];
          const a = P(tr.launcher[0], tr.launcher[1], g ? tr.launcherAlt : 0), b = P(is.pos[0], is.pos[1], g ? is.altKm : 0);
          if (a[2] && b[2]) {
            ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
            ctx.strokeStyle = L.color; ctx.globalAlpha = 0.7; ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = 1;
            dot(b[0], b[1], 1.8, L.color);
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
      const sel = scene.selected && scene.selected.id === s.id;
      ctx.lineWidth = sel ? 2 : 1.2;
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
      if (sel) { ctx.beginPath(); ctx.arc(p[0], p[1], 11, 0, 7); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); }
      hits.push({ x: p[0], y: p[1], kind: 'site', id: s.id, label: s.name, revealed, prio: revealed ? 2 : 1 });
    }
  }

  function drawLabels(scene) {
    const boxes = [];
    const fits = (x, y, w, h) => {
      if (x < 2 || y < 2 || x + w > W - 2 || y + h > H - 2) return false;
      for (const b of boxes) if (x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]) return false;
      boxes.push([x, y, w, h]); return true;
    };
    ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    const items = hits.filter((h) => h.kind === 'site').sort((a, b) => (b.prio || 0) - (a.prio || 0));
    for (const h of items) {
      const w = ctx.measureText(h.label).width + 4;
      if (fits(h.x + 8, h.y - 7, w, 14)) {
        ctx.fillStyle = h.revealed ? COLORS.text : COLORS.muted; ctx.fillText(h.label, h.x + 10, h.y + 4);
      }
    }
    if (view !== 'globe') {
      ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
      for (const [name, lon, lat] of systems.CITIES) {
        const p = P(lon, lat);
        const w = ctx.measureText(name).width + 4;
        if (p[2] && fits(p[0] - w / 2, p[1] - 6, w, 12)) {
          ctx.fillStyle = 'rgba(160,175,192,0.55)'; ctx.fillText(name, p[0] - w / 2 + 2, p[1] + 3);
        }
      }
    }
  }

  function drawMeasure(m) {
    const pts = m.pts.slice();
    if (pts.length === 1 && m.cursor) pts.push(m.cursor);
    ctx.fillStyle = '#fff';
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
    ctx.fillStyle = '#b9c4cf'; ctx.font = '11px ui-sans-serif, system-ui, sans-serif'; ctx.fillText(text[1], mid[0] + 15, mid[1] - 4);
  }

  function drawScaleBar() {
    const y = H - 22, x1 = W - 20;
    const a = proj.invert([W / 2 - 50, H / 2]), b = proj.invert([W / 2 + 50, H / 2]);
    if (!a || !b) return;
    const kmPer100 = distKm(a, b);
    const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((n) => (n / kmPer100) * 100 >= 60) || 5000;
    const px = (nice / kmPer100) * 100;
    ctx.strokeStyle = '#cfd6de'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x1 - px, y - 4); ctx.lineTo(x1 - px, y); ctx.lineTo(x1, y); ctx.lineTo(x1, y - 4); ctx.stroke();
    ctx.fillStyle = '#cfd6de'; ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(`${nice.toLocaleString()} km`, x1 - px, y - 7);
  }

  return {
    resize,
    get view() { return view; },
    get preset() { return preset; },
    setView(v) {
      sel.interrupt();
      view = v; last = null;
      if (v === 'globe') { zoom.scaleExtent([0.6, 60]); sel.call(zoom.transform, d3.zoomIdentity.scale(gk)); }
      else { zoom.scaleExtent([0.8, 600]); sel.call(zoom.transform, zt); }
    },
    /** Jump (or glide) to a named area. */
    setPreset(p, animate = true) {
      preset = p;
      const b = PRESETS[p].bbox;
      const c = [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
      if (view === 'globe') { this.flyTo(c[0], c[1], distKm(b[0], [b[1][0], b[0][1]]) * 1.3, animate); return; }
      const t = presetTransform(p);
      last = null;
      (animate ? sel.transition().duration(850) : sel.interrupt()).call(zoom.transform, t);
    },
    focusGlobe(lon, lat, k) { rot = [-lon, -lat, 0]; if (k) { gk = k; if (view === 'globe') { last = null; sel.call(zoom.transform, d3.zoomIdentity.scale(gk)); } } },
    /** Glide so that about `km` is visible across the view, centred on lon/lat. */
    flyTo(lon, lat, km = 400, animate = true) {
      if (view === 'globe') {
        const r0 = rot.slice(), k0 = gk, k1 = globeKFor(km);
        const r1 = [-lon, -lat, 0];
        if (r1[0] - r0[0] > 180) r1[0] -= 360; if (r0[0] - r1[0] > 180) r1[0] += 360;
        const done = () => { last = null; sel.call(zoom.transform, d3.zoomIdentity.scale(gk)); };
        if (!animate) { rot = r1; gk = k1; done(); return; }
        sel.interrupt().transition().duration(900).tween('fly', () => {
          const ir = d3.interpolate(r0, r1);
          return (t) => { rot = ir(t); gk = k0 * Math.pow(k1 / k0, t); };
        }).on('end', done);
        return;
      }
      last = null;
      const t = mapTransformFor(lon, lat, km);
      (animate ? sel.interrupt().transition().duration(900) : sel.interrupt()).call(zoom.transform, t);
    },
    /** Keep the camera on a point without changing zoom (used to follow a missile). */
    centerOn(lon, lat) {
      if (view === 'globe') { rot = [-lon, -lat, 0]; return; }
      const c = base([lon, lat]);
      last = null;
      sel.call(zoom.transform, d3.zoomIdentity.translate(W / 2 - zt.k * c[0], H / 2 - zt.k * c[1]).scale(zt.k));
    },
    zoomBy(f) { sel.interrupt().transition().duration(280).call(zoom.scaleBy, f); },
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
      // The coastline layer is expensive: redraw it only when the projection changes.
      const key = [view, preset, W, H, dpr, rot.map((x) => x.toFixed(2)), gk.toFixed(3), zt.k, zt.x, zt.y].join('|');
      if (key !== baseKey) {
        baseCanvas.width = canvas.width; baseCanvas.height = canvas.height;
        const main = ctx; ctx = baseCtx;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawBase();
        ctx = main; baseKey = key;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(baseCanvas, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (scene.layers.defence) drawDefence(scene);
      if (scene.layers.sensors) drawRadars(scene);
      if (scene.layers.origins) drawOrigins(scene);
      if (scene.layers.sites) drawSites(scene);
      drawTracks(scene);
      if (scene.layers.satellites) drawSatellites(scene);
      if (scene.layers.labels) drawLabels(scene);
      if (scene.measure) drawMeasure(scene.measure);
      if (view !== 'globe') drawScaleBar();
    },
    /** Nearest visible object under (x, y) in CSS pixels, or null. */
    pick(x, y) {
      let best = null, bd = 12 * 12;
      for (const h of hits) {
        const d = (h.x - x) ** 2 + (h.y - y) ** 2;
        if (d < bd) { bd = d; best = h; }
      }
      return best ? { kind: best.kind, id: best.id, label: best.label } : null;
    },
  };
}

// ---------- altitude profile (ballistic flights only)
export function drawProfile(canvas, scene, systems) {
  const ctx = canvas.getContext('2d');
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const W = r.width, H = r.height;
  if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0b1118'; ctx.fillRect(0, 0, W, H);
  const L = 44, R = 10, T = 8, B = 18;
  const maxKm = 2100, maxAlt = 500;
  const x = (km) => L + ((W - L - R) * Math.min(km, maxKm)) / maxKm;
  const y = (alt) => H - B - (H - T - B) * Math.sqrt(Math.max(0, alt) / maxAlt);
  // interceptor altitude bands
  const bands = ['arrow3', 'thaad', 'arrow2', 'dsling', 'irondome'];
  ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
  bands.forEach((id, i) => {
    const I = systems.INTERCEPTORS[id];
    const y0 = y(I.altKm[1]), y1 = y(I.altKm[0]);
    const x0 = W - R - 64 - i * 30;
    ctx.fillStyle = I.color + '22'; ctx.fillRect(x0, y0, 26, y1 - y0);
    ctx.strokeStyle = I.color + '88'; ctx.strokeRect(x0 + 0.5, y0 + 0.5, 25, y1 - y0 - 1);
    ctx.save(); ctx.translate(x0 + 16, y1 - 3); ctx.rotate(-Math.PI / 2); ctx.fillStyle = I.color; ctx.fillText(I.name, 0, 0); ctx.restore();
  });
  // axes
  ctx.strokeStyle = 'rgba(140,160,180,0.25)'; ctx.fillStyle = '#7f8e9f';
  for (const a of [0, 10, 50, 100, 200, 400]) {
    ctx.beginPath(); ctx.moveTo(L, y(a)); ctx.lineTo(W - R, y(a)); ctx.stroke();
    ctx.fillText(a + ' km', 4, y(a) + 3);
  }
  ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.moveTo(L, y(100)); ctx.lineTo(W - R, y(100)); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#9fb0c2'; ctx.fillText('≈100 km: edge of space', L + 4, y(100) - 3);
  for (const km of [0, 500, 1000, 1500, 2000]) ctx.fillText(km + ' km downrange', x(km) + 2, H - 5);
  // tracks
  for (const tr of scene.active) {
    if (tr.kind !== 'ballistic') continue;
    const km = tr.st.progress * tr.rangeKm;
    ctx.beginPath(); ctx.arc(x(km), y(tr.st.altKm), 2.2, 0, 7);
    ctx.fillStyle = tr.st.phase === 'failing' ? COLORS.fail : COLORS[tr.side] || COLORS.IR; ctx.fill();
    const is = interceptorState(tr, scene.t);
    if (is) {
      const ikm = tr.pI * tr.rangeKm;
      ctx.beginPath(); ctx.arc(x(ikm), y(is.altKm), 1.8, 0, 7);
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
