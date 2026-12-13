// Pure simulation: given round data, build illustrative tracks; given time t (minutes),
// return the state of every object. No DOM, no d3 — runs in the browser and in Node tests.

export const RE = 6371; // km
const DEG = Math.PI / 180;

// ---------- geometry
export function toVec([lon, lat]) {
  const l = lon * DEG, f = lat * DEG;
  return [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)];
}
export function toLonLat([x, y, z]) {
  return [Math.atan2(y, x) / DEG, Math.atan2(z, Math.hypot(x, y)) / DEG];
}
export function angDist(a, b) {
  const va = toVec(a), vb = toVec(b);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  return Math.acos(dot);
}
export const distKm = (a, b) => angDist(a, b) * RE;

export function interpolator(a, b) {
  const va = toVec(a), vb = toVec(b), d = angDist(a, b);
  if (d < 1e-9) return () => [a[0], a[1]];
  const s = Math.sin(d);
  return (p) => {
    const k1 = Math.sin((1 - p) * d) / s, k2 = Math.sin(p * d) / s;
    return toLonLat([k1 * va[0] + k2 * vb[0], k1 * va[1] + k2 * vb[1], k1 * va[2] + k2 * vb[2]]);
  };
}
export function bearing(a, b) {
  const [l1, f1] = [a[0] * DEG, a[1] * DEG], [l2, f2] = [b[0] * DEG, b[1] * DEG];
  const y = Math.sin(l2 - l1) * Math.cos(f2);
  const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(l2 - l1);
  return (Math.atan2(y, x) / DEG + 360) % 360;
}
export function destination(a, brg, km) {
  const d = km / RE, b = brg * DEG, f1 = a[1] * DEG, l1 = a[0] * DEG;
  const f2 = Math.asin(Math.sin(f1) * Math.cos(d) + Math.cos(f1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(f1), Math.cos(d) - Math.sin(f1) * Math.sin(f2));
  return [((l2 / DEG + 540) % 360) - 180, f2 / DEG];
}

// ---------- deterministic randomness
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function rng32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
function jitter(ll, r, rnd) {
  const a = rnd() * 2 * Math.PI, d = Math.sqrt(rnd()) * r;
  return [ll[0] + (d * Math.cos(a)) / Math.max(0.2, Math.cos(ll[1] * DEG)), ll[1] + d * Math.sin(a)];
}

// ---------- flight model
export function flightModel(weapon, rangeKm) {
  if (weapon.model === 'ballistic') {
    return {
      kind: 'ballistic',
      dur: 4 + rangeKm * 0.0053,
      apogee: Math.min(weapon.apogeeMax ?? 480, rangeKm * (weapon.apogeeFactor ?? 0.22)),
    };
  }
  return { kind: 'cruise', dur: (rangeKm / weapon.speedKmh) * 60, cruiseAlt: weapon.altKm };
}

/** Position and altitude of a track at progress p (0..1) along its flight path. */
export function posAt(track, p) {
  const q = Math.max(0, Math.min(1, p));
  const pos = track.interp(q);
  let altKm;
  if (track.kind === 'ballistic') altKm = track.apogee * Math.sin(Math.PI * q);
  else {
    const k = Math.max(10, track.rangeKm / 50);
    altKm = track.cruiseAlt * Math.min(1, q * k, (1 - q) * k);
  }
  return { pos, altKm };
}

export function resolveTarget(id, round, systems) {
  const site = round.sites.find((s) => s.id === id);
  if (site) return { lon: site.lon, lat: site.lat, r: 0.02 };
  const z = systems.ZONES[id];
  if (z) return z;
  throw new Error(`Unknown target "${id}" in round ${round.id}`);
}

const FALL_MIN = 1.0;

// ---------- build
/** Deterministic illustrative tracks for a round. */
export function buildTracks(round, systems) {
  const tracks = [];
  for (const w of round.waves) {
    const rnd = rng32(hashStr(round.id + ':' + w.id));
    const weapon = systems.WEAPONS[w.weapon];
    const target = resolveTarget(w.target, round, systems);
    // Fate list for the wave.
    const fates = [];
    const siteHits = [];
    for (const s of round.sites) for (const h of s.hits || []) if (h.wave === w.id) for (let i = 0; i < h.n; i++) siteHits.push(s);
    for (let i = 0; i < w.impacts; i++) fates.push({ fate: 'impact', site: siteHits[i] || null });
    for (const [iid, n] of Object.entries(w.intercept || {})) for (let i = 0; i < n; i++) fates.push({ fate: 'intercepted', interceptor: iid });
    for (let i = 0; i < (w.notEngaged || 0); i++) fates.push({ fate: 'notEngaged' });
    for (let i = 0; i < (w.failed || 0); i++) fates.push({ fate: 'failed' });
    shuffle(fates, rnd);

    fates.forEach((f, i) => {
      const t0 = w.t + (w.spreadMin || 0) * ((i + rnd()) / fates.length);
      const oid = w.origin[Math.floor(rnd() * w.origin.length)];
      const o = systems.ORIGINS[oid];
      const from = jitter([o.lon, o.lat], o.r, rnd);
      let to;
      if (f.fate === 'impact' && f.site) to = jitter([f.site.lon, f.site.lat], 0.008, rnd);
      else if (f.fate === 'notEngaged') {
        if (w.dir === 'IR>IL') { const z = systems.ZONES.negev; to = jitter([z.lon, z.lat], z.r, rnd); }
        else to = jitter([target.lon, target.lat], 0.4, rnd);
      } else to = jitter([target.lon, target.lat], target.r, rnd);

      const rangeKm = distKm(from, to);
      const fm = flightModel(weapon, rangeKm);
      const dur = fm.dur * (0.97 + rnd() * 0.06);
      const tr = {
        id: `${w.id}-${i}`, wave: w.id, weapon: w.weapon, dir: w.dir, side: weapon.side,
        kind: fm.kind, from, to, rangeKm, t0, dur, apogee: fm.apogee || 0, cruiseAlt: fm.cruiseAlt || 0,
        fate: f.fate, siteId: f.site ? f.site.id : null, unlocated: f.fate === 'impact' && !f.site,
        interp: interpolator(from, to),
      };
      if (f.fate === 'intercepted') {
        const L = systems.INTERCEPTORS[f.interceptor];
        tr.interceptor = f.interceptor;
        tr.pI = L.phase[0] + rnd() * (L.phase[1] - L.phase[0]);
        tr.tI = t0 + dur * tr.pI;
        const ip = posAt(tr, tr.pI);
        tr.ipos = ip.pos; tr.ialt = ip.altKm;
        tr.flyMin = L.flyMin * (0.8 + rnd() * 0.4);
        tr.launcher = launcherFor(L, tr, systems, rnd);
        tr.launcherAlt = L.base === 'air' ? 9 : 0;
        tr.tEnd = tr.tI;
        tr.endPos = tr.ipos;
      } else if (f.fate === 'failed') {
        tr.pF = 0.03 + rnd() * 0.27;
        tr.tF = t0 + dur * tr.pF;
        tr.tEnd = tr.tF + FALL_MIN;
        tr.endPos = posAt(tr, tr.pF + (FALL_MIN / dur) * 0.4).pos;
      } else {
        tr.tEnd = t0 + dur;
        tr.endPos = to;
      }
      computeDetection(tr, systems.SENSORS, rnd);
      tracks.push(tr);
    });
  }
  tracks.sort((a, b) => a.t0 - b.t0);
  return tracks;
}

function launcherFor(L, tr, systems, rnd) {
  if (L.base === 'il') {
    const a = systems.LAUNCH_AREAS.il;
    return jitter(a[Math.floor(rnd() * a.length)], 0.1, rnd);
  }
  if (L.base === 'ship') {
    let best = null, bd = Infinity;
    for (const s of systems.LAUNCH_AREAS.ship) { const d = distKm(s, tr.ipos); if (d < bd) { bd = d; best = s; } }
    return jitter(best, 0.3, rnd);
  }
  if (L.base === 'air') return jitter(tr.ipos, 0.6, rnd);
  return jitter(tr.to, 0.12, rnd); // 'near'
}

/** Can a radar sensor see a point at altitude altKm? (schematic: range, sector, radar horizon) */
export function radarSees(s, pos, altKm) {
  const c = [s.lon, s.lat];
  const d = distKm(c, pos);
  if (d > s.rangeKm) return false;
  if (s.width < 360) {
    const diff = Math.abs(((bearing(c, pos) - s.az + 540) % 360) - 180);
    if (diff > s.width / 2) return false;
  }
  const horizon = 4.12 * (Math.sqrt(s.heightM) + Math.sqrt(Math.max(1, altKm * 1000)));
  return d <= horizon;
}

function computeDetection(tr, sensors, rnd) {
  if (tr.kind === 'ballistic' && tr.side === 'IR') tr.irT = tr.t0 + 0.25 + rnd() * 0.35;
  const steps = 80;
  for (let k = 0; k <= steps; k++) {
    const p = k / steps;
    const t = tr.t0 + tr.dur * p;
    if (t > tr.tEnd) break;
    const { pos, altKm } = posAt(tr, p);
    for (const [id, s] of Object.entries(sensors)) {
      if (s.kind !== 'radar') continue;
      if (tr.side !== 'IR') continue; // only defensive radars are modelled
      if (radarSees(s, pos, altKm)) { tr.trackT = t; tr.trackBy = id; return; }
    }
  }
}

// ---------- state at time t
export function trackState(tr, t) {
  if (t < tr.t0) return { phase: 'pending', progress: 0, pos: tr.from, altKm: 0 };
  if (tr.fate === 'intercepted' && t >= tr.tI) return { phase: 'intercepted', progress: tr.pI, pos: tr.ipos, altKm: tr.ialt };
  if (tr.fate === 'failed') {
    if (t >= tr.tEnd) return { phase: 'fell', progress: tr.pF, pos: tr.endPos, altKm: 0 };
    if (t >= tr.tF) {
      const s = (t - tr.tF) / FALL_MIN;
      const p = tr.pF + ((t - tr.tF) / tr.dur) * 0.4;
      const a = posAt(tr, tr.pF).altKm;
      return { phase: 'failing', progress: p, pos: posAt(tr, p).pos, altKm: a * (1 - s) };
    }
  }
  if ((tr.fate === 'impact' || tr.fate === 'notEngaged') && t >= tr.tEnd) return { phase: 'impact', progress: 1, pos: tr.to, altKm: 0 };
  const progress = (t - tr.t0) / tr.dur;
  const { pos, altKm } = posAt(tr, progress);
  let phase = 'midcourse';
  if (tr.kind === 'ballistic') phase = progress < 0.12 ? 'boost' : progress < 0.8 ? 'midcourse' : 'terminal';
  else phase = progress < 0.85 ? 'midcourse' : 'terminal';
  return { phase, progress, pos, altKm };
}

/** Interceptor in flight for track tr at t, or null. */
export function interceptorState(tr, t) {
  if (tr.fate !== 'intercepted') return null;
  const ts = tr.tI - tr.flyMin;
  if (t < ts || t >= tr.tI) return null;
  const f = (t - ts) / tr.flyMin;
  const e = 1 - (1 - f) * (1 - f);
  return {
    pos: [tr.launcher[0] + (tr.ipos[0] - tr.launcher[0]) * f, tr.launcher[1] + (tr.ipos[1] - tr.launcher[1]) * f],
    altKm: tr.launcherAlt + (tr.ialt - tr.launcherAlt) * e,
    frac: f,
  };
}

export const isDone = (tr, t) => t >= tr.tEnd;

export function tally(tracks, t) {
  const r = { launched: 0, inFlight: 0, intercepted: 0, impacted: 0, notEngaged: 0, failed: 0,
    detectedIR: 0, tracked: 0, engaged: 0, byInterceptor: {} };
  for (const tr of tracks) {
    if (t < tr.t0) continue;
    r.launched++;
    if (tr.irT != null && t >= tr.irT) r.detectedIR++;
    if (tr.trackT != null && t >= tr.trackT) r.tracked++;
    if (tr.fate === 'intercepted' && t >= tr.tI - tr.flyMin) r.engaged++;
    if (t < tr.tEnd) { r.inFlight++; continue; }
    if (tr.fate === 'intercepted') { r.intercepted++; r.byInterceptor[tr.interceptor] = (r.byInterceptor[tr.interceptor] || 0) + 1; }
    else if (tr.fate === 'impact') r.impacted++;
    else if (tr.fate === 'notEngaged') r.notEngaged++;
    else r.failed++;
  }
  return r;
}

/** Sensors that see track tr at time t (schematic). */
export function detections(tr, sensors, t) {
  const st = trackState(tr, t);
  if (!['boost', 'midcourse', 'terminal', 'failing'].includes(st.phase)) return [];
  const out = [];
  for (const [id, s] of Object.entries(sensors)) {
    if (s.kind === 'opir') { if (tr.irT != null && t >= tr.irT && st.phase === 'boost') out.push(id); }
    else if (s.kind === 'radar' && tr.side === 'IR' && radarSees(s, st.pos, st.altKm)) out.push(id);
  }
  return out;
}

// ---------- satellites (schematic circular orbits)
const MU = 398600.4418, OMEGA_E = 360 / 86164; // deg per second
/** Sub-satellite point of a LEO sensor at tMin, arranged to pass over sensor.pass at tRefMin. */
export function satPosition(s, tMin, tRefMin) {
  if (s.kind === 'opir') return { pos: [s.lon, s.lat], altKm: s.altKm };
  const a = RE + s.altKm;
  const periodS = 2 * Math.PI * Math.sqrt((a * a * a) / MU);
  const i = s.incDeg * DEG;
  const [lonT, latT] = s.pass;
  const sinTh = Math.max(-1, Math.min(1, Math.sin(latT * DEG) / Math.sin(i)));
  const th0 = Math.asin(sinTh);
  const lonI0 = Math.atan2(Math.sin(th0) * Math.cos(i), Math.cos(th0)) / DEG;
  const dt = (tMin - tRefMin) * 60;
  const omega = lonT - lonI0; // RAAN at tRef in the Earth-fixed frame
  const th = th0 + (2 * Math.PI * dt) / periodS;
  const x = Math.cos(th), y = Math.sin(th) * Math.cos(i), z = Math.sin(th) * Math.sin(i);
  const lat = Math.asin(z) / DEG;
  const lon = (((Math.atan2(y, x) / DEG + omega - OMEGA_E * dt) % 360) + 540) % 360 - 180;
  return { pos: [lon, lat], altKm: s.altKm, periodMin: periodS / 60 };
}

/** Time window of a round. */
export function roundWindow(round, tracks) {
  const t0 = Math.min(...round.waves.map((w) => w.t), ...round.events.map((e) => e.t)) - 5;
  const t1 = Math.max(...tracks.map((x) => x.tEnd), ...round.events.map((e) => e.t)) + 10;
  return [t0, t1];
}
