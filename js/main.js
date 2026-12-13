import { ROUNDS } from '../data/rounds/index.js';
import * as SYS from '../data/systems.js';
import { SOURCES } from '../data/sources.js';
import { buildTracks, trackState, tally, roundWindow, distKm, interpolator } from './sim.js';
import { createRenderer, drawProfile, PRESET_NAMES, COLORS } from './render.js';
import { guideHTML } from './guide.js';
import { createTimeline, toDate } from './timeline.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DIR_SIDE = { 'IR>IL': 'IR', 'IR>GULF': 'IR', 'IR>TR': 'IR', 'IR>IO': 'IR', 'IL>IR': 'IL', 'US>IR': 'US' };
const DIR_TEXT = { 'IR>IL': 'Iran → Israel', 'IR>GULF': 'Iran → Gulf', 'IR>TR': 'Iran → (over Turkey)', 'IR>IO': 'Iran → Indian Ocean', 'IL>IR': 'Israel → Iran', 'US>IR': 'US → Iran' };
const FATE_TEXT = { intercepted: 'Intercepted', impact: 'Impact', notEngaged: 'Not engaged — predicted to fall in open ground', failed: 'Failed in flight' };

const SPEEDS = [
  ['auto', 'Auto'], ['0.25', '15× (¼ min/s)'], ['1', '60× (1 min/s)'], ['5', '300× (5 min/s)'], ['30', '1,800× (30 min/s)'], ['240', '14,400× (4 h/s)'],
];
const LAYERS = [
  ['sites', 'Sites', true], ['sensors', 'Radars & IR', true], ['satellites', 'Satellites', true], ['defence', 'Defended areas', false],
  ['interceptors', 'Interceptors', true], ['origins', 'Launch areas', true], ['markers', 'Intercept/miss marks', true], ['labels', 'Labels', true],
];

const state = {
  round: null, tracks: [], t: 0, t0: 0, t1: 1, playing: false, speed: 'auto', skip: true,
  layers: Object.fromEntries(LAYERS.map(([k, , v]) => [k, v])), selected: null,
  hover: { wave: null, site: null }, selWave: null, measuring: false, measure: null, follow: false, cursor: null,
  feed: [], feedShown: -1, tagsOn: new Set(Object.keys(SYS.DISCIPLINES)), siteFirstHit: {}, siteReveal: {}, tRef: 0,
};
let renderer, timeline;
const fmtDate = (t, f = '%-d %b %Y, %H:%M') => d3.utcFormat(f)(toDate(state.round, t));
const d3 = window.d3;

// ---------- boot
async function boot() {
  const [c50, c110] = await Promise.all([
    fetch('vendor/countries-50m.json').then((r) => r.json()),
    fetch('vendor/countries-110m.json').then((r) => r.json()),
  ]);
  renderer = createRenderer($('#map'), { c50, c110 }, SYS);
  buildChrome();
  new ResizeObserver(() => renderer.resize()).observe($('#map'));
  renderer.resize();
  loadRound(ROUNDS[0]);
  requestAnimationFrame(loop);
}

function buildChrome() {
  $('#rounds').innerHTML = ROUNDS.map((r) => `<button data-id="${r.id}">${esc(r.title.split(' — ')[0])}<small>${esc(r.dates)}</small></button>`).join('');
  $('#rounds').onclick = (e) => { const b = e.target.closest('button'); if (b) loadRound(ROUNDS.find((r) => r.id === b.dataset.id)); };

  $('#viewSeg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b || b.dataset.v === renderer.view) return;
    const c = viewCenter();
    setView(b.dataset.v);
    if (c) renderer.flyTo(c.center[0], c.center[1], c.km, false);
  };
  $('#presetSeg').innerHTML = Object.entries(PRESET_NAMES).map(([k, n]) => `<button data-p="${k}">${n}</button>`).join('');
  $('#presetSeg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    renderer.setPreset(b.dataset.p); syncSeg();
  };
  $('#layers').innerHTML = LAYERS.map(([k, n]) => `<label><input type="checkbox" data-k="${k}" ${state.layers[k] ? 'checked' : ''}> ${n}</label>`).join('');
  $('#layers').onchange = (e) => { state.layers[e.target.dataset.k] = e.target.checked; };

  $('#speed').innerHTML = SPEEDS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
  $('#speed').onchange = (e) => { state.speed = e.target.value; };
  $('#skip').onchange = (e) => { state.skip = e.target.checked; };
  $('#play').onclick = togglePlay;
  $('#restart').onclick = () => seek(state.t0);
  $('#next').onclick = nextWave;
  $('#zIn').onclick = () => renderer.zoomBy(1.8);
  $('#zOut').onclick = () => renderer.zoomBy(1 / 1.8);
  $('#zFit').onclick = () => renderer.setPreset(renderer.preset);
  $('#measure').onclick = () => setMeasuring(!state.measuring);
  $('#follow').onclick = () => setFollow(!state.follow);
  renderer.onUserMove(() => { if (state.follow) setFollow(false); });
  $('#find').addEventListener('change', (e) => { findPlace(e.target.value); e.target.value = ''; e.target.blur(); });
  timeline = createTimeline($('#timeline'), {
    disciplines: SYS.DISCIPLINES, colors: COLORS,
    onSeek: (t) => seek(t),
    onWave: (id) => selectWave(id, true),
    onHoverWave: (id) => { state.hover.wave = id; },
  });

  $('#feedFilter').innerHTML = Object.entries(SYS.DISCIPLINES).map(([k, d]) =>
    `<button data-k="${k}" aria-pressed="true" style="color:${d.color};border-color:${d.color}55" title="${esc(d.what)}">${esc(d.name)}</button>`).join('');
  $('#feedFilter').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.k;
    if (state.tagsOn.has(k)) state.tagsOn.delete(k); else state.tagsOn.add(k);
    b.setAttribute('aria-pressed', state.tagsOn.has(k)); state.feedShown = -1;
  };
  $('#feed').onclick = (e) => { const li = e.target.closest('li'); if (li) seek(+li.dataset.t); };
  $('#waves').onclick = (e) => { const li = e.target.closest('li'); if (li) selectWave(li.dataset.id, true); };
  $('#waves').onmouseover = (e) => { const li = e.target.closest('li'); state.hover.wave = li ? li.dataset.id : null; };
  $('#waves').onmouseleave = () => { state.hover.wave = null; };

  $('#legend').innerHTML = [
    [COLORS.IR, 'Iranian missile / drone'], [COLORS.IL, 'Israeli / US strike'], [COLORS.intercept, 'Interceptor & kill'],
    [COLORS.hit, 'Impact (reported site = ring)'], [COLORS.open, 'Not engaged (open ground)'], [COLORS.sat, 'Satellite / IR detection'], [COLORS.sensor, 'Radar (schematic sector)'],
  ].map(([c, n]) => `<span><i style="background:${c}"></i>${n}</span>`).join('');

  $('#guideBtn').onclick = () => { $('#guideBody').innerHTML = guideHTML(SYS, SOURCES, ROUNDS); $('#guide').hidden = false; };
  $('#guideClose').onclick = () => { $('#guide').hidden = true; };
  $('#guide').onclick = (e) => { if (e.target.id === 'guide') $('#guide').hidden = true; };

  const canvas = $('#map');
  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const ll = renderer.invert(x, y);
    state.cursor = ll;
    $('#coords').textContent = ll ? `${Math.abs(ll[1]).toFixed(2)}°${ll[1] >= 0 ? 'N' : 'S'}  ${Math.abs(ll[0]).toFixed(2)}°${ll[0] >= 0 ? 'E' : 'W'}` : '';
    const h = state.measuring ? null : renderer.pick(x, y);
    state.hover.site = h && h.kind === 'site' ? h.id : null;
    const tip = $('#tip');
    if (h) { tip.hidden = false; tip.textContent = h.label; tip.style.left = x + 14 + 'px'; tip.style.top = y + 10 + 'px'; }
    else tip.hidden = true;
  });
  canvas.addEventListener('mouseleave', () => { $('#tip').hidden = true; state.hover.site = null; state.cursor = null; $('#coords').textContent = ''; });
  canvas.addEventListener('click', (e) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (state.measuring) {
      const ll = renderer.invert(x, y); if (!ll) return;
      if (!state.measure || state.measure.length >= 2) state.measure = [ll]; else state.measure.push(ll);
      return;
    }
    const h = renderer.pick(x, y);
    state.selected = h;
    if (!h || h.kind !== 'track') setFollow(false);
    renderDetail();
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'Escape') { $('#guide').hidden = true; setMeasuring(false); setFollow(false); state.selected = null; state.selWave = null; renderDetail(); }
    else if (e.key === '+' || e.key === '=') renderer.zoomBy(1.8);
    else if (e.key === '-' || e.key === '_') renderer.zoomBy(1 / 1.8);
    else if (e.key === '0') renderer.setPreset(renderer.preset);
    else if (e.key === 'm' || e.key === 'M') setMeasuring(!state.measuring);
    else if ((e.key === 'f' || e.key === 'F') && !$('#follow').disabled) setFollow(!state.follow);
    else if (e.key === 'ArrowRight') seek(state.t + (e.shiftKey ? 60 : 1));
    else if (e.key === 'ArrowLeft') seek(state.t - (e.shiftKey ? 60 : 1));
  });
  $('#detail').addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.act; if (!a) return;
    const sel = state.selected;
    if (a === 'zoom' && sel) { const p = placeOf(sel); if (p) renderer.flyTo(p[0], p[1], sel.kind === 'sensor' && SYS.SENSORS[sel.id].rangeKm ? SYS.SENSORS[sel.id].rangeKm * 2.6 : 120); }
    if (a === 'follow') setFollow(!state.follow);
    if (a === 'wavezoom' && state.selWave) focusWave(state.round.waves.find((w) => w.id === state.selWave), true);
    if (a === 'clear') { state.selected = null; state.selWave = null; setFollow(false); renderDetail(); }
  });
}

function setView(v) { renderer.setView(v); syncSeg(); }
function viewCenter() {
  const c = $('#map').getBoundingClientRect();
  const center = renderer.invert(c.width / 2, c.height / 2);
  if (!center) return null;
  const a = renderer.invert(c.width * 0.1, c.height / 2), b = renderer.invert(c.width * 0.9, c.height / 2);
  return { center, km: a && b ? distKm(a, b) / 0.8 : 9000 };
}
function setMeasuring(on) {
  state.measuring = on; if (!on) state.measure = null;
  $('#measure').setAttribute('aria-pressed', on);
  $('#modeHint').hidden = !on;
  $('#modeHint').textContent = 'Measuring: click two points · Esc to stop';
}
function setFollow(on) {
  on = on && state.selected?.kind === 'track';
  state.follow = on;
  $('#follow').setAttribute('aria-pressed', on);
  $('#follow').disabled = state.selected?.kind !== 'track';
}
function placeOf(sel) {
  if (sel.kind === 'site') { const s = state.round.sites.find((x) => x.id === sel.id); return s && [s.lon, s.lat]; }
  if (sel.kind === 'sensor') { const s = SYS.SENSORS[sel.id]; return s.lon != null ? [s.lon, s.lat] : s.pass; }
  if (sel.kind === 'track') { const tr = state.tracks.find((x) => x.id === sel.id); return tr && trackState(tr, state.t).pos; }
  return null;
}
function findPlace(q) {
  q = q.trim().toLowerCase(); if (!q) return;
  const site = state.round.sites.find((s) => s.name.toLowerCase() === q) || state.round.sites.find((s) => s.name.toLowerCase().includes(q));
  if (site) { state.selected = { kind: 'site', id: site.id, label: site.name }; renderer.flyTo(site.lon, site.lat, 120); renderDetail(); return; }
  const sen = Object.entries(SYS.SENSORS).find(([, s]) => s.name.toLowerCase().includes(q));
  if (sen) { state.selected = { kind: 'sensor', id: sen[0], label: sen[1].name }; const p = placeOf(state.selected); renderer.flyTo(p[0], p[1], (sen[1].rangeKm || 1500) * 2.6); renderDetail(); return; }
  const city = SYS.CITIES.find(([n]) => n.toLowerCase().includes(q));
  if (city) renderer.flyTo(city[1], city[2], 150);
}
function selectWave(id, jump) {
  const w = state.round.waves.find((x) => x.id === id); if (!w) return;
  state.selWave = id; state.selected = { kind: 'wave', id };
  setFollow(false);
  if (jump) { seek(w.t - 0.5); focusWave(w, true); }
  renderDetail();
}
function syncSeg() {
  for (const b of $('#viewSeg').children) b.setAttribute('aria-pressed', b.dataset.v === renderer.view);
  for (const b of $('#presetSeg').children) b.setAttribute('aria-pressed', renderer.view === 'map' && b.dataset.p === renderer.preset);
}

// ---------- round
function loadRound(round) {
  state.round = round;
  state.tracks = buildTracks(round, SYS);
  [state.t0, state.t1] = roundWindow(round, state.tracks);
  state.t = state.t0; state.playing = false; state.selected = null; state.feedShown = -1;
  state.siteFirstHit = {};
  for (const tr of state.tracks) if (tr.siteId) state.siteFirstHit[tr.siteId] = Math.min(state.siteFirstHit[tr.siteId] ?? Infinity, tr.tEnd);
  state.siteReveal = {};
  for (const s of round.sites) {
    const w = round.waves.find((x) => x.id === s.wave) || round.waves.find((x) => x.target === s.id);
    const mine = w ? state.tracks.filter((x) => x.wave === w.id) : [];
    state.siteReveal[s.id] = mine.length ? Math.min(...mine.map((x) => x.tEnd)) : state.t0;
  }
  const firstIr = round.waves.find((w) => DIR_SIDE[w.dir] === 'IR');
  state.tRef = firstIr ? firstIr.t + 8 : round.waves[0].t + 8;
  state.feed = buildFeed(round, state.tracks);

  for (const b of $('#rounds').children) b.setAttribute('aria-pressed', b.dataset.id === round.id);
  $('#roundInfo').innerHTML = `<h2>${esc(round.title)}</h2><div class="dates">${esc(round.dates)} · clock starts ${esc(round.startLabel)}</div><p>${esc(round.summary)}</p>`;
  $('#stats').innerHTML = round.stats.map((s) => `<div><dt>${esc(s.label)}${conf(s.confidence)}</dt>
    <dd>${s.value === null ? '<span class="muted">Not published</span>' : esc(s.value)}</dd>
    ${s.note ? `<dd class="src">${esc(s.note)}</dd>` : ''}<dd class="src">${srcLinks(s.source)}</dd></div>`).join('');
  $('#waves').innerHTML = round.waves.map((w) => {
    const side = DIR_SIDE[w.dir];
    return `<li data-id="${w.id}"><div class="wl"><span class="dir ${side}">${esc(DIR_TEXT[w.dir])}</span><span>${esc(w.label)}</span></div>
      <div class="meta">${esc(fmtDate(w.t, '%-d %b %H:%M'))} · ${esc(SYS.WEAPONS[w.weapon].name)} · reported ${w.count ? esc(w.count) : 'not published'} · ${w.shown} drawn ${conf(w.confidence)}</div></li>`;
  }).join('');
  $('#places').innerHTML = [...round.sites.map((s) => s.name), ...Object.values(SYS.SENSORS).map((s) => s.name), ...SYS.CITIES.map((c) => c[0])]
    .map((n) => `<option value="${esc(n)}">`).join('');
  const waveInfo = round.waves.map((w) => {
    const mine = state.tracks.filter((x) => x.wave === w.id);
    return { id: w.id, t: w.t, end: Math.max(w.t + 1, ...mine.map((x) => x.tEnd)), side: DIR_SIDE[w.dir] === 'IR' ? 'IR' : 'IL', label: w.label, count: w.count, shown: w.shown };
  });
  timeline.setRound(round, waveInfo, state.feed, state.t0, state.t1, state.t);
  state.selWave = null; state.hover = { wave: null, site: null }; setMeasuring(false); setFollow(false);
  const isRegional = round.waves.every((w) => w.weapon !== 'b2_mop' && w.target !== 'diegogarcia');
  renderer.focusGlobe(isRegional ? 44 : 20, isRegional ? 29 : 25, isRegional ? 2.4 : 1);
  setView(round.id === '2024-04' || !isRegional ? 'globe' : 'map');
  renderer.setPreset('region', false); syncSeg();
  renderDetail(); updatePlayButton();
}

function buildFeed(round, tracks) {
  const items = round.events.map((e) => ({ t: e.t, tag: e.tag, text: e.text, source: e.source }));
  for (const w of round.waves) {
    const mine = tracks.filter((x) => x.wave === w.id);
    if (!mine.length) continue;
    const side = DIR_SIDE[w.dir];
    const minBy = (arr, f) => arr.reduce((b, x) => (f(x) != null && (b == null || f(x) < f(b)) ? x : b), null);
    if (side === 'IR') {
      const ir = minBy(mine, (x) => x.irT);
      if (ir) items.push({ t: ir.irT, tag: 'MASINT', text: `Infrared launch detection: ${w.label} — launches from ${[...new Set(w.origin.map((o) => SYS.ORIGINS[o].name))].join(', ')}.` });
      const rt = minBy(mine, (x) => x.trackT);
      if (rt) items.push({ t: rt.trackT, tag: 'RADAR', text: `${SYS.SENSORS[rt.trackBy].name.split(' — ')[0]} holds the first track; predicted impact areas drive alerts.` });
      const byI = {};
      for (const x of mine) if (x.fate === 'intercepted') { const s = x.tI - x.flyMin; if (!(x.interceptor in byI) || s < byI[x.interceptor]) byI[x.interceptor] = s; }
      for (const [iid, t] of Object.entries(byI)) items.push({ t, tag: 'C2', text: `${SYS.INTERCEPTORS[iid].name} engagements begin (${SYS.INTERCEPTORS[iid].tier.toLowerCase()}).` });
      const hit = minBy(mine.filter((x) => x.fate === 'impact'), (x) => x.tEnd);
      if (hit) {
        const names = [...new Set(mine.filter((x) => x.siteId).map((x) => round.sites.find((s) => s.id === x.siteId).name))];
        items.push({ t: hit.tEnd, tag: 'OSINT', text: `Impacts reported${names.length ? ': ' + names.join(', ') : ''}. Geolocated videos follow within minutes.` });
      }
    } else {
      const first = minBy(mine, (x) => x.tEnd);
      items.push({ t: first.tEnd, tag: 'C2', text: `${w.label}: weapons reach their targets.` });
    }
  }
  return items.sort((a, b) => a.t - b.t);
}

// ---------- time
function seek(t) {
  state.t = Math.max(state.t0, Math.min(state.t1, t));
  state.feedShown = -1;
}
function togglePlay() {
  if (!state.playing && state.t >= state.t1 - 0.01) seek(state.t0);
  state.playing = !state.playing; updatePlayButton();
}
function updatePlayButton() { $('#play').textContent = state.playing ? '❚❚ Pause' : '▶ Play'; }
function nextWave() {
  const w = state.round.waves.find((x) => x.t > state.t + 0.6);
  if (w) { seek(w.t - 0.5); focusWave(w, true); }
}
function focusWave(w, animate = false) {
  if (!w) return;
  const o = SYS.ORIGINS[w.origin[0]];
  const tgt = SYS.ZONES[w.target] || state.round.sites.find((s) => s.id === w.target);
  if (!o || !tgt) return;
  const d = distKm([o.lon, o.lat], [tgt.lon, tgt.lat]);
  const mid = interpolator([o.lon, o.lat], [tgt.lon, tgt.lat])(0.5);
  renderer.flyTo(mid[0], mid[1], Math.max(900, d * 1.35), animate || renderer.view !== 'globe');
}

function nextActivity(t) {
  let n = Infinity;
  for (const tr of state.tracks) {
    if (tr.t0 > t && tr.t0 < n) n = tr.t0;
  }
  for (const e of state.feed) if (e.t > t && e.t < n) { n = e.t; break; }
  return n;
}

function step(dtSec) {
  if (!state.playing) return;
  const t = state.t;
  const active = state.tracks.filter((x) => x.t0 <= t && t < x.tEnd);
  const recent = state.tracks.some((x) => t >= x.tEnd && t - x.tEnd < 0.6);
  const recentBallistic = state.tracks.some((x) => x.kind === 'ballistic' && t >= x.tEnd && t - x.tEnd < 0.6);
  if (state.skip && !active.length && !recent) {
    const n = nextActivity(t);
    if (n === Infinity) { state.t = state.t1; state.playing = false; updatePlayButton(); return; }
    if (n - t > 1.5) { state.t = n - 0.5; return; }
  }
  let rate;
  if (state.speed !== 'auto') rate = +state.speed;
  else {
    const fast = active.some((x) => x.kind === 'ballistic' && x.side === 'IR') || recentBallistic;
    if (fast) rate = 0.4;
    else {
      // aim to reach the next thing that happens in about 5 seconds
      let n = Infinity;
      for (const x of active) {
        for (const tt of [x.tEnd, x.fate === 'intercepted' ? x.tI - x.flyMin : Infinity]) if (tt > t && tt < n) n = tt;
      }
      const na = nextActivity(t);
      if (na < n) n = na;
      rate = n === Infinity ? 2 : Math.max(1, Math.min(400, (n - t) / 5));
      if (active.some((x) => x.kind === 'ballistic')) rate = Math.min(rate, 1.5);
    }
  }
  state.t = Math.min(state.t1, t + rate * dtSec);
  if (state.t >= state.t1) { state.playing = false; updatePlayButton(); }
}

// ---------- frame
let lastFrame = performance.now(), lastPanel = 0;
function loop(now) {
  const dt = Math.min(0.25, (now - lastFrame) / 1000); lastFrame = now;
  step(dt);
  const t = state.t;
  const active = [];
  for (const tr of state.tracks) if (tr.t0 <= t && t < tr.tEnd) { tr.st = trackState(tr, t); active.push(tr); }
  const scene = {
    round: state.round, tracks: state.tracks, active, t, layers: state.layers, selected: state.selected,
    siteFirstHit: state.siteFirstHit, siteReveal: state.siteReveal, tRef: state.tRef,
    highlight: {
      wave: state.hover.wave || state.selWave,
      site: state.hover.site || (state.selected?.kind === 'site' ? state.selected.id : null),
    },
    measure: state.measuring && state.measure ? { pts: state.measure, cursor: state.cursor } : null,
  };
  if (state.follow) {
    const tr = state.tracks.find((x) => x.id === state.selected.id);
    if (tr) renderer.centerOn(...(tr.st && t < tr.tEnd ? tr.st.pos : tr.endPos));
  }
  renderer.draw(scene);
  drawProfile($('#profile'), scene, SYS);
  if (now - lastPanel > 150) { lastPanel = now; renderPanels(active); }
  requestAnimationFrame(loop);
}

function fmtT(t) {
  const sign = t < 0 ? '−' : '+';
  const a = Math.abs(t);
  const d = Math.floor(a / 1440), h = Math.floor((a % 1440) / 60), m = Math.floor(a % 60), s = Math.floor((a * 60) % 60);
  return `${sign}${d ? d + 'd ' : ''}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}${d ? '' : ':' + String(s).padStart(2, '0')}`;
}

function renderPanels(active) {
  const t = state.t;
  const cur = [...state.round.waves].reverse().find((w) => w.t <= t + 0.01);
  $('#clock').innerHTML = `<div class="big">${esc(fmtDate(t))}</div><div>T${fmtT(t)} · Israel time${state.round.id === '2026' ? '' : ' (≈)'}</div>
    <div class="wave">${cur ? esc(cur.label) : 'Before the first launch'} · ${active.length} in flight</div>`;
  timeline.update(t, state.playing, cur ? cur.id : null);
  for (const li of $('#waves').children) li.classList.toggle('current', cur && li.dataset.id === cur.id);

  // kill chain (Iranian fire only)
  const irTracks = state.tracks.filter((x) => x.side === 'IR');
  const s = tally(irTracks, t);
  const strikes = tally(state.tracks.filter((x) => x.side !== 'IR'), t);
  const rows = [
    ['Launched', 'Iranian missiles & drones drawn', s.launched],
    ['Detected by infrared', 'boost-phase plume, ballistic only', s.detectedIR],
    ['Tracked by radar', 'within schematic coverage', s.tracked],
    ['Engaged', 'interceptor on its way', s.engaged],
    ['Intercepted', '', s.intercepted],
    ['Not engaged', 'predicted to land in open ground', s.notEngaged],
    ['Failed in flight', '', s.failed],
    ['Impacts', 'reported sites', s.impacted],
    ['In flight now', '', s.inFlight],
  ];
  if (strikes.launched) rows.push(['Israeli / US weapons delivered', 'illustrative count', strikes.impacted]);
  $('#chain').innerHTML = rows.map(([k, sub, n]) => `<div class="k">${k}${sub ? `<small>${sub}</small>` : ''}</div><div class="n">${n}</div>`).join('');

  const max = Math.max(1, ...Object.values(s.byInterceptor));
  const used = [...new Set(irTracks.filter((x) => x.interceptor).map((x) => x.interceptor))];
  $('#layerUse').innerHTML = used.length ? used.map((id) => {
    const I = SYS.INTERCEPTORS[id], n = s.byInterceptor[id] || 0;
    return `<div class="row"><span title="${esc(I.tier)}">${esc(I.name)}</span><div class="bar"><b style="width:${(100 * n) / max}%;background:${I.color}"></b></div><span class="n">${n}</span></div>`;
  }).join('') + '<p class="src">One interceptor per kill is drawn; real practice often fires two at a target.</p>' : '<p class="muted">No interceptions in this round.</p>';

  const visible = state.feed.filter((e) => e.t <= t && state.tagsOn.has(e.tag));
  if (visible.length !== state.feedShown) {
    const isNew = state.feedShown >= 0 && visible.length === state.feedShown + 1;
    state.feedShown = visible.length;
    $('#feed').innerHTML = visible.slice(-60).reverse().map((e, i) => {
      const d = SYS.DISCIPLINES[e.tag];
      return `<li data-t="${e.t}" style="border-color:${d.color}" class="${isNew && i === 0 ? 'new' : ''}"><div><span class="tag" style="color:${d.color}">${esc(d.name)}</span><span class="ft">T${fmtT(e.t)}</span></div>
        ${esc(e.text)}${e.source ? `<div class="src">${srcLinks(e.source)}</div>` : ''}</li>`;
    }).join('') || '<li style="border-color:transparent" class="muted">Nothing yet — press Play.</li>';
  }
  if (state.selected && (state.selected.kind === 'track' || state.selected.kind === 'wave')) renderDetail();
}

// ---------- details
function conf(c) { return `<span class="conf ${c}">${c}</span>`; }
function srcLinks(ids = []) {
  return 'Source: ' + ids.map((id) => {
    const s = SOURCES[id];
    return s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.publisher)}</a>` : esc(s.publisher);
  }).join(' · ');
}

function coverageText(site) {
  if (site.side !== 'IL') return '';
  const upper = SYS.DEFENCE_AREAS.filter((a) => a.tier === 'upper' && distKm([a.lon, a.lat], [site.lon, site.lat]) <= a.rKm);
  const lower = SYS.DEFENCE_AREAS.filter((a) => a.tier === 'lower' && distKm([a.lon, a.lat], [site.lon, site.lat]) <= a.rKm);
  return `<p><b>Coverage (schematic):</b> ${upper.length ? 'inside the upper-tier footprint that covers all of Israel' : 'outside the schematic upper-tier footprint'}${lower.length ? '; inside a lower-tier metro area' : ''}.
    Being covered does not guarantee an intercept: salvo size, interceptor allocation, manoeuvring or cluster warheads, and falling debris all play a part. See the Guide.</p>`;
}

function renderDetail() {
  const el = $('#detail');
  const sel = state.selected;
  const btns = (...b) => `<div class="actions">${b.join('')}<button class="btn sm" data-act="clear">Clear</button></div>`;
  const zoomBtn = '<button class="btn sm" data-act="zoom">Zoom here</button>';
  if (!sel) { el.dataset.sel = ''; el.dataset.html = ''; el.innerHTML = '<p class="muted">Click a site, sensor, satellite or missile on the map, or a wave in the list or timeline.</p>'; return; }
  if (sel.kind !== 'track') el.dataset.sel = '';
  if (sel.kind !== 'wave') el.dataset.html = '';
  if (sel.kind === 'wave') {
    const w = state.round.waves.find((x) => x.id === sel.id);
    const mine = state.tracks.filter((x) => x.wave === w.id);
    const s = tally(mine, state.t);
    const sites = state.round.sites.filter((x) => x.hits.some((h) => h.wave === w.id)).map((x) => x.name);
    const html = `<h4>${esc(w.label)} ${conf(w.confidence)}</h4>${btns('<button class="btn sm" data-act="wavezoom">Show on map</button>')}
      <div class="kv"><span>Direction</span><span>${esc(DIR_TEXT[w.dir])}</span><span>Starts</span><span>${esc(fmtDate(w.t))}</span>
      <span>Weapon</span><span>${esc(SYS.WEAPONS[w.weapon].name)}</span><span>Reported</span><span>${w.count ? esc(w.count) : 'not published'}</span>
      <span>Drawn</span><span>${w.shown} tracks</span><span>So far</span><span>${s.launched} launched · ${s.intercepted} intercepted · ${s.impacted} impacts · ${s.notEngaged} not engaged · ${s.failed} failed</span>
      ${sites.length ? `<span>Reported sites</span><span>${esc(sites.join(', '))}</span>` : ''}</div>
      <p class="src">Its tracks are highlighted on the map. ${srcLinks(w.source)}</p>`;
    if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
    return;
  }
  if (sel.kind === 'site') {
    const s = state.round.sites.find((x) => x.id === sel.id);
    const hits = s.hits.map((h) => { const w = state.round.waves.find((x) => x.id === h.wave); return `${h.n} × ${esc(w.label)}`; }).join('<br>');
    el.innerHTML = `<h4>${esc(s.name)} ${conf(s.confidence)}</h4>${btns(zoomBtn)}
      <div class="kv"><span>Type</span><span>${{ impact: 'Reported impact site', debris: 'Debris / shrapnel casualties', target: 'Struck target', context: 'Location of note' }[s.kind]}</span>
      <span>Location</span><span>${s.lat.toFixed(2)}°, ${s.lon.toFixed(2)}° (city level)</span>${hits ? `<span>Drawn hits</span><span>${hits}</span>` : ''}</div>
      <p>${esc(s.what)}</p>${s.why ? `<p class="why">${esc(s.why)}</p>` : ''}${coverageText(s)}<p class="src">${srcLinks(s.source)}</p>`;
  } else if (sel.kind === 'sensor') {
    const s = SYS.SENSORS[sel.id];
    const d = SYS.DISCIPLINES[s.discipline];
    el.innerHTML = `<h4>${esc(s.name)}</h4>${btns(zoomBtn)}<div class="kv"><span>Discipline</span><span style="color:${d.color}">${esc(d.name)}</span>
      ${s.rangeKm ? `<span>Drawn range</span><span>${s.rangeKm} km${s.width < 360 ? `, ${s.width}° sector` : ''}</span>` : ''}
      ${s.altKm ? `<span>Altitude</span><span>${s.altKm.toLocaleString()} km</span>` : ''}</div>
      <p>${esc(s.note)}</p><p class="src">Schematic position and coverage. ${srcLinks(s.source)}</p>`;
  } else if (sel.kind === 'track') {
    const tr = state.tracks.find((x) => x.id === sel.id);
    if (!tr) { el.innerHTML = ''; return; }
    const w = state.round.waves.find((x) => x.id === tr.wave);
    const W = SYS.WEAPONS[tr.weapon];
    if (el.dataset.sel !== tr.id) {
      el.dataset.sel = tr.id;
      el.innerHTML = `<h4>${esc(W.name)}</h4>${btns(`<button class="btn sm" data-act="follow">${state.follow ? 'Stop following' : 'Follow'}</button>`, zoomBtn)}
        <div class="kv"><span>Wave</span><span>${esc(w.label)}</span><span>Range</span><span>${Math.round(tr.rangeKm).toLocaleString()} km</span>
        <span>Flight time</span><span>${tr.dur < 90 ? tr.dur.toFixed(1) + ' min' : (tr.dur / 60).toFixed(1) + ' h'}</span></div>
        <div class="kv" id="trackLive"></div><p>${esc(W.note)}</p>
        <p class="src">This track is illustrative: drawn to match the wave's reported totals.</p>`;
    }
    const fb = el.querySelector('[data-act=follow]'); if (fb) fb.textContent = state.follow ? 'Stop following' : 'Follow';
    const st = trackState(tr, state.t);
    const done = state.t >= tr.tEnd;
    let outcome = state.t < tr.t0 ? 'Not launched yet' : 'Still in flight';
    if (done) {
      outcome = FATE_TEXT[tr.fate];
      if (tr.fate === 'intercepted') outcome += ` by ${SYS.INTERCEPTORS[tr.interceptor].name} at ≈${Math.round(tr.ialt)} km altitude`;
      if (tr.fate === 'impact') outcome += tr.siteId ? ` — ${state.round.sites.find((s) => s.id === tr.siteId).name}` : ' (location not individually reported)';
    }
    const live = `<span>Now</span><span>${st.phase}${st.altKm > 0.5 ? `, ${Math.round(st.altKm)} km up` : ''}</span>
      ${tr.irT != null ? `<span>IR detection</span><span>${Math.round((tr.irT - tr.t0) * 60)} s after launch</span>` : ''}
      ${tr.trackT != null ? `<span>Radar track</span><span>${(tr.trackT - tr.t0).toFixed(1)} min after launch (${esc(SYS.SENSORS[tr.trackBy].name.split(' — ')[0])})</span>` : ''}
      <span>Outcome</span><span>${esc(outcome)}</span>`;
    const L = el.querySelector('#trackLive'); if (L && L.innerHTML !== live) L.innerHTML = live;
  } else el.innerHTML = '';
}

boot().catch((e) => { console.error(e); document.body.insertAdjacentHTML('afterbegin', `<p style="color:#f77;padding:10px">Failed to start: ${esc(e.message)}. Run it through the local server (start.cmd).</p>`); });
