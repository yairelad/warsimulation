import { ROUNDS } from '../data/rounds/index.js';
import * as SYS from '../data/systems.js';
import { SOURCES } from '../data/sources.js';
import { buildTracks, trackState, tally, roundWindow, distKm, interpolator } from './sim.js';
import { createRenderer, drawProfile, PRESET_NAMES, COLORS } from './render.js';
import { guideHTML } from './guide.js';
import { createTimeline, toDate } from './timeline.js';
import { loadIcons } from './sprites.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DIR_SIDE = { 'IR>IL': 'IR', 'IR>GULF': 'IR', 'IR>TR': 'IR', 'IR>IO': 'IR', 'IL>IR': 'IL', 'US>IR': 'US' };
const DIR_TEXT = { 'IR>IL': 'Iran → Israel', 'IR>GULF': 'Iran → Gulf', 'IR>TR': 'Iran → (over Turkey)', 'IR>IO': 'Iran → Indian Ocean', 'IL>IR': 'Israel → Iran', 'US>IR': 'US → Iran' };
const SHIP_AREAS = ['Eastern Mediterranean', 'Red Sea', 'Arabian Sea', 'Indian Ocean'];
const FATE_TEXT = { intercepted: 'Intercepted', impact: 'Impact', notEngaged: 'Not engaged — predicted to fall in open ground', failed: 'Failed in flight' };

const SPEEDS = [
  ['auto', 'Auto'], ['0.25', '15× (¼ min/s)'], ['1', '60× (1 min/s)'], ['5', '300× (5 min/s)'], ['30', '1,800× (30 min/s)'], ['240', '14,400× (4 h/s)'],
];
const LAYERS = [
  ['sites', 'Reported sites', true], ['sensors', 'Radars (schematic)', true], ['defence', 'Defended areas', false],
  ['interceptors', 'Interceptors', true], ['origins', 'Launch areas', true], ['markers', 'Intercept / miss marks', true], ['labels', 'Labels', true],
];

const state = {
  round: null, tracks: [], t: 0, t0: 0, t1: 1, playing: false, speed: 'auto', skip: true,
  layers: Object.fromEntries(LAYERS.map(([k, , v]) => [k, v])), selected: null,
  hover: { wave: null, site: null, track: null, id: null }, selWave: null, measuring: false, measure: null, follow: false, cursor: null,
  feed: [], feedShown: -1, tagsOn: new Set(Object.keys(SYS.DISCIPLINES)), siteFirstHit: {}, siteReveal: {},
  panels: { left: true, right: true }, ver: 0, mobile: false, sheetState: 'peek', sheetTab: 'now', scrubbing: false,
  autoCam: false, lastToastWave: null, hlFilter: null,
  trackById: new Map(), waveById: new Map(), waveTracks: new Map(), origins: new Set(),
};
let renderer, timeline;
const d3 = window.d3;
const fmtDate = (t, f = '%-d %b %Y, %H:%M') => d3.utcFormat(f)(toDate(state.round, t));
const bump = () => { state.ver++; };
const html = new Map();
/** Set innerHTML only when it changed (avoids needless layout work). */
function setHTML(el, s) { if (html.get(el) !== s) { html.set(el, s); el.innerHTML = s; } }

// ---------- boot
async function boot() {
  const [c50, c110, icons] = await Promise.all([
    fetch('vendor/countries-50m.json').then((r) => r.json()),
    fetch('vendor/countries-110m.json').then((r) => r.json()),
    loadIcons(),
  ]);
  renderer = createRenderer($('#map'), { c50, c110 }, SYS, icons);
  buildChrome();
  state.panels.left = innerWidth >= 1280; state.panels.right = true;
  state.autoCam = MQ.matches; $('#autoCam').checked = state.autoCam;
  applyLayout();
  MQ.addEventListener('change', applyLayout);
  renderer.resize();
  new ResizeObserver(() => { renderer.resize(); updateInsets(); bump(); }).observe($('#map'));
  new ResizeObserver(() => updateInsets()).observe($('#dock'));
  new ResizeObserver(() => updateInsets()).observe($('#toolbar'));
  updateInsets();
  loadRound(ROUNDS[0]);
  requestAnimationFrame(loop);
}

// ---------- responsive layout: side drawers on wide screens, one bottom sheet on phones
const MQ = window.matchMedia('(max-width: 760px)');
const PEEK = 46;
function applyLayout() {
  const m = MQ.matches;
  state.mobile = m;
  document.body.classList.toggle('mobile', m);
  $('#sheet').hidden = !m;
  const pane = (k) => $(`#sheetBody [data-pane=${k}]`);
  if (m) {
    pane('now').append($('#secSelected'), $('#secChain'), $('#secLayerUse'));
    pane('waves').append($('#secWaves'));
    pane('feed').append($('#secFeed'));
    pane('about').append($('#roundInfo'), $('#secStats'));
    setSheetTab(state.sheetTab); setSheet(state.sheetState);
  } else {
    $('#leftDrawer').append($('#roundInfo'), $('#secWaves'), $('#secStats'));
    $('#rightDrawer').append($('#secSelected'), $('#secChain'), $('#secLayerUse'), $('#secFeed'));
    document.documentElement.style.removeProperty('--sheetH');
  }
  applyPanels(); updateInsets(); renderDetail(); bump();
}
function sheetHeights() {
  const dockH = $('#dock').getBoundingClientRect().height;
  return { peek: PEEK, half: Math.round(innerHeight * 0.46), full: Math.max(PEEK, innerHeight - dockH - 64) };
}
function setSheet(st, h) {
  state.sheetState = st;
  const H = h ?? sheetHeights()[st];
  document.documentElement.style.setProperty('--sheetH', H + 'px');
  $('#sheet').dataset.state = st;
}
/** Phone: shrink the bottom sheet back to its tab bar so the map is free. */
function collapseSheet() { if (state.mobile && state.sheetState !== 'peek') setSheet('peek'); }
function setSheetTab(tab) {
  state.sheetTab = tab;
  for (const b of $('#sheetTabs').children) b.setAttribute('aria-selected', b.dataset.tab === tab);
  for (const d of $('#sheetBody').children) d.classList.toggle('on', d.dataset.pane === tab);
}
/** On phones, bring the "Now" tab up so a selection is visible. */
function showNowOnPhone() {
  if (!state.mobile) return;
  setSheetTab('now');
  if (state.sheetState === 'peek') setSheet('half');
  $('#sheetBody').scrollTop = 0;
}
function initSheet() {
  const sheet = $('#sheet');
  let drag = null, ignoreClick = false;
  const down = (e) => {
    // Don't capture the pointer yet: capturing on pointerdown would retarget the tap's click
    // to the tab bar itself, so the pressed tab would never open.
    drag = { y: e.clientY, h: sheet.getBoundingClientRect().height, moved: false, onGrip: !!e.target.closest('#sheetGrip'), el: e.currentTarget, id: e.pointerId };
  };
  const move = (e) => {
    if (!drag) return;
    const dy = drag.y - e.clientY;
    if (!drag.moved && Math.abs(dy) > 6) { drag.moved = true; try { drag.el.setPointerCapture(drag.id); } catch {} }
    if (!drag.moved) return;
    const hs = sheetHeights();
    sheet.classList.add('dragging');
    document.documentElement.style.setProperty('--sheetH', Math.max(hs.peek, Math.min(hs.full, drag.h + dy)) + 'px');
  };
  const up = (e) => {
    if (!drag) return;
    sheet.classList.remove('dragging');
    if (drag.moved) {
      const h = sheet.getBoundingClientRect().height, hs = sheetHeights();
      const best = Object.entries(hs).sort((a, b) => Math.abs(a[1] - h) - Math.abs(b[1] - h))[0][0];
      setSheet(best); ignoreClick = true; setTimeout(() => { ignoreClick = false; }, 0);
    } else if (drag.onGrip) setSheet({ peek: 'half', half: 'full', full: 'peek' }[state.sheetState]);
    drag = null;
  };
  for (const el of [$('#sheetGrip'), $('#sheetTabs')]) {
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  $('#sheetTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]'); if (!b || ignoreClick) return;
    // tapping the open tab again tucks the sheet away; any other tap opens the sheet on that tab
    if (b.dataset.tab === state.sheetTab && state.sheetState !== 'peek') { setSheet('peek'); return; }
    setSheetTab(b.dataset.tab);
    if (state.sheetState === 'peek') setSheet('half');
    $('#sheetBody').scrollTop = 0;
  });
}

function updateInsets() {
  const m = state.mobile;
  const top = $('#toolbar').getBoundingClientRect().bottom + (m ? 6 : 10);
  const dockH = $('#dock').getBoundingClientRect().height;
  const l = state.panels.left && !m ? $('#leftDrawer').offsetWidth + 20 : 0;
  const r = state.panels.right && !m ? $('#rightDrawer').offsetWidth + 20 : 0;
  renderer.setInsets({ l, r, t: top, b: dockH + (m ? PEEK + 8 : 20) });
  const st = document.documentElement.style;
  st.setProperty('--insetL', l + 'px'); st.setProperty('--insetR', r + 'px');
  st.setProperty('--insetT', top + 'px'); st.setProperty('--dockH', dockH + 'px');
}
function applyPanels() {
  $('#leftDrawer').classList.toggle('closed', !state.panels.left);
  $('#rightDrawer').classList.toggle('closed', !state.panels.right);
  $('#leftBtn').setAttribute('aria-pressed', state.panels.left);
  $('#rightBtn').setAttribute('aria-pressed', state.panels.right);
}
function togglePanel(side, on = !state.panels[side]) {
  if (state.mobile) return;
  state.panels[side] = on;
  applyPanels(); updateInsets();
}

function buildChrome() {
  $('#rounds').innerHTML = ROUNDS.map((r, i) => `<button data-id="${r.id}" title="Key ${i + 1}">${esc(r.title.split(' — ')[0])}<small>${esc(r.dates)}</small></button>`).join('');
  $('#rounds').onclick = (e) => { const b = e.target.closest('button'); if (b) loadRound(ROUNDS.find((r) => r.id === b.dataset.id)); };

  $('#viewSeg').onclick = (e) => { const b = e.target.closest('button'); if (b) switchView(b.dataset.v); };
  $('#presetSeg').innerHTML = Object.entries(PRESET_NAMES).map(([k, n]) => `<button data-p="${k}">${n}</button>`).join('');
  $('#presetSeg').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; renderer.setPreset(b.dataset.p); syncSeg(); };

  $('#layers').innerHTML = LAYERS.map(([k, n]) => `<label><input type="checkbox" data-k="${k}" ${state.layers[k] ? 'checked' : ''}> ${n}</label>`).join('')
    + '<hr><label title="While playing, the camera glides to each new wave"><input type="checkbox" id="autoCam"> Camera flies to each new wave</label>';
  $('#layers').onchange = (e) => {
    if (e.target.id === 'autoCam') { state.autoCam = e.target.checked; return; }
    state.layers[e.target.dataset.k] = e.target.checked; bump();
  };
  initSheet();
  // phone scrubber
  const scrub = $('#scrubIn');
  scrub.addEventListener('pointerdown', () => { state.scrubbing = true; });
  scrub.addEventListener('pointerup', () => { state.scrubbing = false; });
  scrub.addEventListener('input', () => seek(state.t0 + (+scrub.value / 1000) * (state.t1 - state.t0)));
  // kill-chain and interceptor rows highlight matching tracks on the map
  $('#chain').addEventListener('click', (e) => { const el = e.target.closest('[data-f]'); if (el) toggleFilter(el.dataset.f); });
  $('#layerUse').addEventListener('click', (e) => { const el = e.target.closest('[data-f]'); if (el) toggleFilter(el.dataset.f); });
  $('#toast').addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.act; if (!a) return;
    const id = $('#toast').dataset.wave;
    if (a === 'show') focusWave(state.waveById.get(id), true);
    if (a === 'details') { selectWave(id, false); showNowOnPhone(); }
    hideToast();
  });
  $('#toast').addEventListener('pointerenter', () => clearTimeout(toastTimer));
  $('#toast').addEventListener('pointerleave', () => { toastTimer = setTimeout(hideToast, 2500); });
  $('#layersBtn').onclick = (e) => { e.stopPropagation(); const p = $('#layers'); p.hidden = !p.hidden; $('#layersBtn').setAttribute('aria-expanded', !p.hidden); };
  document.addEventListener('click', (e) => { if (!e.target.closest('.pop')) { $('#layers').hidden = true; $('#layersBtn').setAttribute('aria-expanded', false); } });

  $('#leftBtn').onclick = () => togglePanel('left');
  $('#rightBtn').onclick = () => togglePanel('right');

  $('#speed').innerHTML = SPEEDS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
  $('#speed').onchange = (e) => { state.speed = e.target.value; };
  $('#skip').onchange = (e) => { state.skip = e.target.checked; };
  $('#play').onclick = togglePlay;
  $('#restart').onclick = () => seek(state.t0);
  $('#next').onclick = nextWave;
  $('#zIn').onclick = () => renderer.zoomBy(1.8);
  $('#zOut').onclick = () => renderer.zoomBy(1 / 1.8);
  $('#zFit').onclick = () => renderer.setPreset(renderer.preset);
  $('#spin').onclick = () => setSpin(!renderer.spinning);
  $('#measure').onclick = () => setMeasuring(!state.measuring);
  $('#follow').onclick = () => setFollow(!state.follow);
  $('#profileBtn').onclick = () => toggleProfile();
  $('#tlBtn').onclick = () => toggleTimeline();
  renderer.onUserMove(() => { if (state.follow) setFollow(false); if (renderer.spinning) setSpin(false); collapseSheet(); });
  $('#find').addEventListener('change', (e) => { findPlace(e.target.value); e.target.value = ''; e.target.blur(); });

  timeline = createTimeline($('#timeline'), {
    disciplines: SYS.DISCIPLINES, colors: COLORS,
    onSeek: (t) => seek(t),
    onWave: (id) => selectWave(id, true),
    onHoverWave: (id) => { if (state.hover.wave !== id) { state.hover.wave = id; bump(); } },
  });

  $('#feedFilter').innerHTML = Object.entries(SYS.DISCIPLINES).map(([k, d]) =>
    `<button data-k="${k}" aria-pressed="true" style="color:${d.color};border-color:${d.color}55" title="${esc(d.what)}">${esc(d.name)}</button>`).join('');
  $('#feedFilter').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.k;
    if (state.tagsOn.has(k)) state.tagsOn.delete(k); else state.tagsOn.add(k);
    b.setAttribute('aria-pressed', state.tagsOn.has(k)); state.feedShown = -1; renderPanels();
  };
  $('#feed').onclick = (e) => { const li = e.target.closest('li[data-t]'); if (li) seek(+li.dataset.t); };
  $('#waves').onclick = (e) => { const li = e.target.closest('li'); if (li) selectWave(li.dataset.id, true); };
  $('#waves').onmouseover = (e) => { const li = e.target.closest('li'); const id = li ? li.dataset.id : null; if (state.hover.wave !== id) { state.hover.wave = id; bump(); } };
  $('#waves').onmouseleave = () => { state.hover.wave = null; bump(); };

  const ico = (name, c) => `<i class="ico" style="background:${c};-webkit-mask-image:url(assets/icons/${name}.svg);mask-image:url(assets/icons/${name}.svg)"></i>`;
  const dotI = (c) => `<i style="background:${c}"></i>`;
  $('#legend').innerHTML = [
    [ico('missile', COLORS.IR), 'Iranian missile'], [ico('drone', COLORS.IR), 'Drone'], [ico('plane', COLORS.IL), 'Aircraft / Israeli-US strike'],
    [ico('launcher', COLORS.IR), 'Launch area'], [ico('radar', COLORS.sensor), 'Radar'], [ico('ship', '#c9e7ff'), 'Ship'],
    [dotI(COLORS.intercept), 'Interceptor'], [dotI(COLORS.hit), 'Impact'], [dotI(COLORS.open), 'Not engaged'],
  ].map(([i, n]) => `<span>${i}${n}</span>`).join('');

  $('#guideBtn').onclick = openGuide;
  $('#guideClose').onclick = () => { $('#guide').hidden = true; };
  $('#guide').onclick = (e) => { if (e.target.id === 'guide') $('#guide').hidden = true; };

  // ---------- map pointer interaction
  const canvas = $('#map');
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  let moveQueued = null;
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return; // no hover on touch screens; a tap selects
    // coalesce to one hover update per frame
    if (!moveQueued) requestAnimationFrame(() => { const ev = moveQueued; moveQueued = null; hoverAt(...local(ev)); });
    moveQueued = e;
  });
  canvas.addEventListener('pointerleave', () => {
    $('#tip').hidden = true; state.cursor = null; $('#coords').textContent = '';
    setHover(null); canvas.classList.remove('pointing');
  });
  canvas.addEventListener('click', (e) => {
    const [x, y] = local(e);
    if (state.measuring) {
      const ll = renderer.invert(x, y); if (!ll) return;
      if (!state.measure || state.measure.length >= 2) state.measure = [ll]; else state.measure.push(ll);
      bump(); return;
    }
    const h = renderer.pick(x, y, state.mobile ? 18 : 12); // bigger target for fingers
    if (!h) collapseSheet(); // tapping empty map tucks the phone sheet away
    select(h);
  });
  // touching the map closes the Layers menu (d3-zoom may swallow the click on touch)
  canvas.addEventListener('pointerdown', () => { $('#layers').hidden = true; $('#layersBtn').setAttribute('aria-expanded', false); });
  canvas.addEventListener('dblclick', (e) => {
    e.preventDefault();
    const [x, y] = local(e);
    const h = state.measuring ? null : renderer.pick(x, y);
    if (h && h.kind === 'track') { select(h); setFollow(true); const p = placeOf(h); if (p) renderer.flyTo(p[0], p[1], 500); }
    else if (h) { select(h); zoomToSelected(); }
    else renderer.zoomAt(x, y, 2);
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (k === 'Escape') { $('#guide').hidden = true; setMeasuring(false); setFollow(false); select(null); setFilter(null); hideToast(); }
    else if (k === '+' || k === '=') renderer.zoomBy(1.8);
    else if (k === '-' || k === '_') renderer.zoomBy(1 / 1.8);
    else if (k === '0') renderer.setPreset(renderer.preset);
    else if (k === 'm' || k === 'M') setMeasuring(!state.measuring);
    else if ((k === 'f' || k === 'F') && !$('#follow').disabled) setFollow(!state.follow);
    else if (k === 'g' || k === 'G') switchView(renderer.view === 'globe' ? 'map' : 'globe');
    else if (k === 'n' || k === 'N') nextWave();
    else if (k === 'r' || k === 'R') setSpin(!renderer.spinning);
    else if (k === 'p' || k === 'P') toggleProfile();
    else if (k === 't' || k === 'T') toggleTimeline();
    else if (k === '[') togglePanel('left');
    else if (k === ']') togglePanel('right');
    else if (k === '?') openGuide();
    else if (k >= '1' && k <= String(ROUNDS.length)) loadRound(ROUNDS[+k - 1]);
    else if (k === 'ArrowRight') { e.preventDefault(); seek(state.t + (e.shiftKey ? 60 : 1)); }
    else if (k === 'ArrowLeft') { e.preventDefault(); seek(state.t - (e.shiftKey ? 60 : 1)); }
  });

  $('#detail').addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.act; if (!a) return;
    if (a === 'zoom') zoomToSelected();
    if (a === 'follow') setFollow(!state.follow);
    if (a === 'wavezoom' && state.selWave) focusWave(state.waveById.get(state.selWave), true);
    if (a === 'jump' && state.selected?.kind === 'track') { const tr = state.trackById.get(state.selected.id); seek(tr.t0 - 0.2); }
    if (a === 'clear') select(null);
  });
}

function openGuide() { $('#guideBody').innerHTML = guideHTML(SYS, SOURCES, ROUNDS); $('#guide').hidden = false; }

function hoverAt(x, y) {
  const ll = renderer.invert(x, y);
  state.cursor = ll;
  $('#coords').textContent = ll ? `${Math.abs(ll[1]).toFixed(2)}°${ll[1] >= 0 ? 'N' : 'S'}  ${Math.abs(ll[0]).toFixed(2)}°${ll[0] >= 0 ? 'E' : 'W'}` : '';
  if (state.measuring) { bump(); return; }
  const h = renderer.pick(x, y);
  setHover(h);
  $('#map').classList.toggle('pointing', !!h);
  const tip = $('#tip');
  if (!h) { tip.hidden = true; return; }
  tip.innerHTML = tipHTML(h);
  tip.hidden = false;
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = Math.min(x + 16, innerWidth - tw - 8) + 'px';
  tip.style.top = (y + 14 + th > innerHeight - 8 ? y - th - 10 : y + 14) + 'px';
}
function setHover(h) {
  const nh = { wave: state.hover.wave, site: h?.kind === 'site' ? h.id : null, track: h?.kind === 'track' ? h.id : null, id: h ? h.id : null, kind: h ? h.kind : null };
  if (nh.site !== state.hover.site || nh.track !== state.hover.track || nh.id !== state.hover.id || nh.kind !== state.hover.kind) { state.hover = nh; bump(); }
}

function tipHTML(h) {
  if (h.kind === 'track') {
    const tr = state.trackById.get(h.id), w = state.waveById.get(tr.wave), W = SYS.WEAPONS[tr.weapon];
    const st = trackState(tr, state.t);
    const line = state.t < tr.tEnd
      ? `${st.phase}${st.altKm > 0.5 ? ` · ${Math.round(st.altKm)} km up` : ''} · ${fmtDur(state.t - tr.t0)} since launch`
      : outcomeOf(tr);
    return `<b>${esc(W.name)}</b><br><span class="k">${esc(SYS.ORIGINS[tr.origin]?.name || '')} → ${esc(targetName(w))}</span><br>${esc(line)}
      <span class="hint">Click for details · double-click to follow</span>`;
  }
  if (h.kind === 'site') {
    const s = state.round.sites.find((x) => x.id === h.id);
    const n = s.hits.reduce((a, x) => a + x.n, 0);
    return `<b>${esc(s.name)}</b><br><span class="k">${{ impact: 'Reported impact site', debris: 'Debris / shrapnel casualties', target: 'Struck target', context: 'Location of note' }[s.kind]}${n ? ` · ${n} drawn hit${n > 1 ? 's' : ''}` : ''}</span>
      <span class="hint">Click for details · double-click to zoom</span>`;
  }
  if (h.kind === 'ship') return `<b>US Navy destroyer — ${SHIP_AREAS[+h.id]} (schematic)</b><br><span class="k">Fires SM-3 interceptors; area is notional</span><span class="hint">Click for details</span>`;
  const s = SYS.SENSORS[h.id];
  return `<b>${esc(s.name)}</b><br><span class="k">Schematic coverage ${s.rangeKm} km${s.width < 360 ? `, ${s.width}° sector` : ''}</span><span class="hint">Click for details</span>`;
}
function targetName(w) { return SYS.ZONES[w.target]?.name || state.round.sites.find((s) => s.id === w.target)?.name || w.target; }
function fmtDur(m) { return m < 1 ? `${Math.round(m * 60)} s` : m < 90 ? `${m.toFixed(1)} min` : `${(m / 60).toFixed(1)} h`; }
function outcomeOf(tr) {
  let o = FATE_TEXT[tr.fate];
  if (tr.fate === 'intercepted') o += ` by ${SYS.INTERCEPTORS[tr.interceptor].name} at ≈${Math.round(tr.ialt)} km altitude`;
  if (tr.fate === 'impact') o += tr.siteId ? ` — ${state.round.sites.find((s) => s.id === tr.siteId).name}` : ' (location not individually reported)';
  return o;
}

function select(h) {
  state.selected = h ? { kind: h.kind, id: h.id, label: h.label } : null;
  if (!h || h.kind !== 'track') setFollow(false);
  if (!h) state.selWave = null;
  if (h && !state.panels.right && !state.mobile) togglePanel('right', true);
  if (h) showNowOnPhone();
  renderDetail(); syncFollowBtn(); bump();
}
function zoomToSelected() {
  const sel = state.selected; if (!sel) return;
  const p = placeOf(sel); if (!p) return;
  renderer.flyTo(p[0], p[1], sel.kind === 'sensor' ? SYS.SENSORS[sel.id].rangeKm * 2.6 : sel.kind === 'track' ? 600 : sel.kind === 'ship' ? 900 : 120);
}

function switchView(v) {
  if (v === renderer.view) return;
  const c = viewCenter();
  renderer.setView(v);
  if (c) renderer.flyTo(c.center[0], c.center[1], c.km, false);
  syncSeg(); bump();
}
function viewCenter() {
  const r = $('#map').getBoundingClientRect();
  const l = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--insetL')) || 0;
  const rr = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--insetR')) || 0;
  const cx = l + (r.width - l - rr) / 2;
  const center = renderer.invert(cx, r.height / 2);
  if (!center) return null;
  const a = renderer.invert(cx - (r.width - l - rr) * 0.4, r.height / 2), b = renderer.invert(cx + (r.width - l - rr) * 0.4, r.height / 2);
  return { center, km: a && b ? distKm(a, b) / 0.8 : 9000 };
}
function setMeasuring(on) {
  state.measuring = on; if (!on) state.measure = null;
  $('#measure').setAttribute('aria-pressed', on);
  $('#map').classList.toggle('measuring', on);
  $('#modeHint').hidden = !on;
  $('#modeHint').textContent = 'Measuring: click two points · Esc to stop';
  if (on) $('#tip').hidden = true;
  bump();
}
function setFollow(on) {
  on = on && state.selected?.kind === 'track';
  state.follow = on;
  if (on && renderer.spinning) setSpin(false);
  syncFollowBtn(); bump();
}
function syncFollowBtn() {
  $('#follow').setAttribute('aria-pressed', state.follow);
  $('#follow').disabled = state.selected?.kind !== 'track';
  const fb = $('#detail').querySelector('[data-act=follow]'); if (fb) fb.textContent = state.follow ? 'Stop following' : 'Follow';
}
function setSpin(on) { renderer.setSpin(on); $('#spin').setAttribute('aria-pressed', renderer.spinning); }
function toggleProfile() {
  const w = $('#profileWrap'); w.hidden = !w.hidden;
  $('#profileBtn').setAttribute('aria-pressed', !w.hidden); bump();
}
function toggleTimeline() {
  const t = $('#timeline'); t.hidden = !t.hidden;
  $('#tlBtn').setAttribute('aria-pressed', !t.hidden);
}
function placeOf(sel) {
  if (sel.kind === 'site') { const s = state.round.sites.find((x) => x.id === sel.id); return s && [s.lon, s.lat]; }
  if (sel.kind === 'sensor') { const s = SYS.SENSORS[sel.id]; return [s.lon, s.lat]; }
  if (sel.kind === 'ship') return SYS.LAUNCH_AREAS.ship[+sel.id];
  if (sel.kind === 'track') { const tr = state.trackById.get(sel.id); return tr && (state.t < tr.tEnd ? trackState(tr, state.t).pos : tr.endPos); }
  return null;
}
function findPlace(q) {
  q = q.trim().toLowerCase(); if (!q) return;
  const site = state.round.sites.find((s) => s.name.toLowerCase() === q) || state.round.sites.find((s) => s.name.toLowerCase().includes(q));
  if (site) { select({ kind: 'site', id: site.id, label: site.name }); renderer.flyTo(site.lon, site.lat, 120); return; }
  const sen = Object.entries(SYS.SENSORS).find(([, s]) => s.name.toLowerCase().includes(q));
  if (sen) { select({ kind: 'sensor', id: sen[0], label: sen[1].name }); zoomToSelected(); return; }
  const city = SYS.CITIES.find(([n]) => n.toLowerCase().includes(q));
  if (city) renderer.flyTo(city[1], city[2], 150);
}
function selectWave(id, jump) {
  const w = state.waveById.get(id); if (!w) return;
  select({ kind: 'wave', id });
  state.selWave = id;
  if (jump) { seek(w.t - 0.5); focusWave(w, true); }
  renderDetail(); bump();
}
function syncSeg() {
  for (const b of $('#viewSeg').children) b.setAttribute('aria-pressed', b.dataset.v === renderer.view);
  for (const b of $('#presetSeg').children) b.setAttribute('aria-pressed', renderer.view === 'map' && b.dataset.p === renderer.preset);
  $('#spin').disabled = renderer.view !== 'globe';
  $('#spin').setAttribute('aria-pressed', renderer.spinning);
}

// ---------- round
function loadRound(round) {
  state.round = round;
  state.tracks = buildTracks(round, SYS);
  state.trackById = new Map(state.tracks.map((x) => [x.id, x]));
  state.waveById = new Map(round.waves.map((w) => [w.id, w]));
  state.waveTracks = new Map(round.waves.map((w) => [w.id, state.tracks.filter((x) => x.wave === w.id)]));
  state.origins = new Set(round.waves.flatMap((w) => w.origin));
  state.shipAreas = state.tracks.some((x) => x.interceptor && SYS.INTERCEPTORS[x.interceptor].base === 'ship');
  [state.t0, state.t1] = roundWindow(round, state.tracks);
  state.t = state.t0; state.playing = false; state.selected = null; state.feedShown = -1;
  state.siteFirstHit = {};
  for (const tr of state.tracks) if (tr.siteId) state.siteFirstHit[tr.siteId] = Math.min(state.siteFirstHit[tr.siteId] ?? Infinity, tr.tEnd);
  state.siteReveal = {};
  for (const s of round.sites) {
    const w = round.waves.find((x) => x.id === s.wave) || round.waves.find((x) => x.target === s.id);
    const mine = w ? state.waveTracks.get(w.id) : [];
    state.siteReveal[s.id] = mine.length ? Math.min(...mine.map((x) => x.tEnd)) : state.t0;
  }
  state.feed = buildFeed(round, state.tracks);

  for (const b of $('#rounds').children) b.setAttribute('aria-pressed', b.dataset.id === round.id);
  $('#roundInfo').innerHTML = `<h2>${esc(round.title)}</h2><div class="dates">${esc(round.dates)} · clock starts ${esc(round.startLabel)}</div><p>${esc(round.summary)}</p>`;
  $('#stats').innerHTML = round.stats.map((s) => `<div><dt>${esc(s.label)}${conf(s.confidence)}</dt>
    <dd>${s.value === null ? '<span class="muted">Not published</span>' : esc(s.value)}</dd>
    ${s.note ? `<dd class="src">${esc(s.note)}</dd>` : ''}<dd class="src">${srcLinks(s.source)}</dd></div>`).join('');
  $('#waves').innerHTML = round.waves.map((w) => {
    const side = DIR_SIDE[w.dir];
    return `<li data-id="${w.id}"><div class="wl"><span class="dir ${side}">${esc(DIR_TEXT[w.dir])}</span><span>${esc(w.label)}</span></div>
      <div class="meta">${esc(fmtDate(w.t, '%-d %b %H:%M'))} · ${esc(SYS.WEAPONS[w.weapon].name)} · reported ${w.count ? esc(w.count) : 'not published'} · ${w.shown} drawn ${conf(w.confidence)}</div>
      <div class="prog" title="Drawn tracks so far: intercepted / impact / not engaged / failed"></div></li>`;
  }).join('');
  $('#places').innerHTML = [...round.sites.map((s) => s.name), ...Object.values(SYS.SENSORS).map((s) => s.name), ...SYS.CITIES.map((c) => c[0])]
    .map((n) => `<option value="${esc(n)}">`).join('');
  const waveInfo = round.waves.map((w) => {
    const mine = state.waveTracks.get(w.id);
    return { id: w.id, t: w.t, end: Math.max(w.t + 1, ...mine.map((x) => x.tEnd)), side: DIR_SIDE[w.dir] === 'IR' ? 'IR' : 'IL', label: w.label, count: w.count, shown: w.shown };
  });
  timeline.setRound(round, waveInfo, state.feed, state.t0, state.t1, state.t);
  $('#ticks').innerHTML = round.waves.map((w) => `<i style="left:${(100 * (w.t - state.t0)) / (state.t1 - state.t0)}%;background:${DIR_SIDE[w.dir] === 'IR' ? COLORS.IR : COLORS.IL}"></i>`).join('');
  state.lastToastWave = null; state.hlFilter = null; hideToast();
  state.selWave = null; state.hover = { wave: null, site: null, track: null, id: null }; setMeasuring(false); setFollow(false); setSpin(false);
  const isRegional = round.waves.every((w) => w.weapon !== 'b2_mop' && w.target !== 'diegogarcia');
  renderer.setView(round.id === '2024-04' || !isRegional ? 'globe' : 'map');
  renderer.focusGlobe(isRegional ? 44 : 20, isRegional ? 29 : 25, isRegional ? 2.4 : 1);
  if (renderer.view === 'map') renderer.setPreset('region', false);
  syncSeg();
  html.clear();
  renderDetail(); updatePlayButton(); renderPanels(); bump();
}

function buildFeed(round, tracks) {
  const items = round.events.map((e) => ({ t: e.t, tag: e.tag, text: e.text, source: e.source }));
  for (const w of round.waves) {
    const mine = tracks.filter((x) => x.wave === w.id);
    if (!mine.length) continue;
    const side = DIR_SIDE[w.dir];
    const minBy = (arr, f) => arr.reduce((b, x) => (f(x) != null && (b == null || f(x) < f(b)) ? x : b), null);
    if (side === 'IR') {
      const rt = minBy(mine, (x) => x.trackT);
      if (rt) items.push({ t: rt.trackT, tag: 'RADAR', text: `${w.label}: ${SYS.SENSORS[rt.trackBy].name.split(' — ')[0]} holds the first track; predicted impact areas drive alerts.` });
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
  state.lastToastWave = currentWave(state.t)?.id ?? null;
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
  for (const tr of state.tracks) { if (tr.t0 > t) { n = tr.t0; break; } } // tracks are sorted by t0
  for (const e of state.feed) if (e.t > t) { if (e.t < n) n = e.t; break; }
  return n;
}

function step(dtSec, active) {
  if (!state.playing) return;
  const t = state.t;
  let recent = false, recentBallistic = false;
  for (const x of state.tracks) {
    if (t >= x.tEnd && t - x.tEnd < 0.6) { recent = true; if (x.kind === 'ballistic') recentBallistic = true; }
  }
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
let lastFrame = performance.now(), lastPanel = 0, lastSig = '', panelSig = '';
function activeAt(t) {
  const out = [];
  for (const tr of state.tracks) {
    if (tr.t0 > t) break; // sorted by t0
    if (t < tr.tEnd) out.push(tr);
  }
  return out;
}
function loop(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
  step(dt, activeAt(state.t));
  renderer.tick(dt);
  const t = state.t;
  let active = null;
  if (state.follow) {
    const tr = state.trackById.get(state.selected.id);
    if (tr) renderer.centerOn(...(t < tr.tEnd ? trackState(tr, t).pos : tr.endPos));
  }
  const sig = t + '|' + state.ver;
  if (sig !== lastSig || renderer.busy()) {
    active = activeAt(t);
    for (const tr of active) tr.st = trackState(tr, t);
    const selTrack = state.selected?.kind === 'track' ? state.selected.id : null;
    const scene = {
      round: state.round, tracks: state.tracks, active, t, layers: state.layers, selected: state.selected,
      siteFirstHit: state.siteFirstHit, siteReveal: state.siteReveal, origins: state.origins, hoverId: state.hover.id, hoverKind: state.hover.kind, shipAreas: state.shipAreas,
      highlight: {
        wave: state.hover.wave || state.selWave,
        site: state.hover.site || (state.selected?.kind === 'site' ? state.selected.id : null),
        track: state.hover.track || selTrack,
        pred: state.hlFilter ? (tr) => FILTERS[state.hlFilter.key](tr, t) : null,
      },
      measure: state.measuring && state.measure ? { pts: state.measure, cursor: state.cursor } : null,
    };
    const t0 = performance.now();
    renderer.draw(scene);
    if (window.__perf) window.__perf.push(performance.now() - t0); // set window.__perf = [] in devtools to sample draw times
    if (sig !== lastSig && !$('#profileWrap').hidden) drawProfile($('#profile'), scene, SYS);
    lastSig = sig;
  }
  const cw = currentWave(t);
  timeline.update(t, state.playing, cw?.id ?? null);
  if (state.playing && cw && cw.id !== state.lastToastWave && t - cw.t < 3) {
    state.lastToastWave = cw.id;
    showToast(cw);
    if (state.autoCam && !state.follow) focusWave(cw, true);
  }
  if (!state.scrubbing) {
    const v = String(Math.round((1000 * (t - state.t0)) / Math.max(1e-9, state.t1 - state.t0)));
    const sc = $('#scrubIn'); if (sc.value !== v) sc.value = v;
  }
  if (now - lastPanel > 250 && panelSig !== sig) { lastPanel = now; panelSig = sig; renderPanels(); }
  requestAnimationFrame(loop);
}

function currentWave(t) {
  let cur = null;
  for (const w of state.round.waves) if (w.t <= t + 0.01) cur = w;
  return cur;
}

function fmtT(t) {
  const sign = t < 0 ? '−' : '+';
  const a = Math.abs(t);
  const d = Math.floor(a / 1440), h = Math.floor((a % 1440) / 60), m = Math.floor(a % 60), s = Math.floor((a * 60) % 60);
  return `${sign}${d ? d + 'd ' : ''}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}${d ? '' : ':' + String(s).padStart(2, '0')}`;
}

function renderPanels() {
  const t = state.t;
  const active = activeAt(t);
  const cur = currentWave(t);
  const frac = (t - state.t0) / Math.max(1, state.t1 - state.t0);
  setHTML($('#clock'), `<div class="big">${esc(fmtDate(t))}</div><div>T${fmtT(t)} · Israel time${state.round.id === '2026' ? '' : ' (≈)'}</div>
    <div class="wave">${cur ? esc(cur.label) : 'Before the first launch'} · ${active.length} in flight</div><div class="bar"><b style="width:${(frac * 100).toFixed(1)}%"></b></div>`);

  for (const li of $('#waves').children) {
    const id = li.dataset.id;
    li.classList.toggle('current', !!cur && id === cur.id);
    li.classList.toggle('sel', id === state.selWave);
    const s = tally(state.waveTracks.get(id), t);
    const n = state.waveById.get(id).shown || 1;
    const seg = (v, c) => (v ? `<b style="width:${(100 * v) / n}%;background:${c}"></b>` : '');
    setHTML(li.querySelector('.prog'), seg(s.intercepted, COLORS.intercept) + seg(s.impacted, COLORS.hit) + seg(s.notEngaged, COLORS.open) + seg(s.failed, COLORS.fail) + seg(s.inFlight, '#ffffff55'));
  }

  // kill chain (Iranian fire only)
  const irTracks = state.tracks.filter((x) => x.side === 'IR');
  const s = tally(irTracks, t);
  const strikes = tally(state.tracks.filter((x) => x.side !== 'IR'), t);
  const rows = [
    ['launched', 'Launched', 'Iranian missiles & drones drawn', s.launched],
    ['tracked', 'Tracked by radar', 'within schematic coverage', s.tracked],
    ['engaged', 'Engaged', 'interceptor on its way', s.engaged],
    ['intercepted', 'Intercepted', '', s.intercepted],
    ['notEngaged', 'Not engaged', 'predicted to land in open ground', s.notEngaged],
    ['failed', 'Failed in flight', '', s.failed],
    ['impacted', 'Impacts', 'reported sites', s.impacted],
    ['inFlight', 'In flight now', '', s.inFlight],
  ];
  if (strikes.launched) rows.push(['delivered', 'Israeli / US weapons delivered', 'illustrative count', strikes.impacted]);
  const on = (f) => (state.hlFilter?.key === f ? ' on' : '');
  setHTML($('#chain'), rows.map(([f, k, sub, n]) => `<div class="k${on(f)}" data-f="${f}" title="Highlight these tracks on the map">${k}${sub ? `<small>${sub}</small>` : ''}</div><div class="n" data-f="${f}">${n}</div>`).join('')
    + (state.hlFilter ? `<div class="hlNote" style="grid-column:1/-1">Highlighting: ${esc(state.hlFilter.label)}<button class="btn sm" data-f="${state.hlFilter.key}">Clear</button></div>` : ''));

  const max = Math.max(1, ...Object.values(s.byInterceptor));
  const used = [...new Set(irTracks.filter((x) => x.interceptor).map((x) => x.interceptor))];
  setHTML($('#layerUse'), used.length ? used.map((id) => {
    const I = SYS.INTERCEPTORS[id], n = s.byInterceptor[id] || 0;
    return `<div class="row${state.hlFilter?.key === 'i:' + id ? ' on' : ''}" data-f="i:${id}" title="Highlight this layer's kills"><span title="${esc(I.tier)}">${esc(I.name)}</span><div class="bar"><b style="width:${(100 * n) / max}%;background:${I.color}"></b></div><span class="n">${n}</span></div>`;
  }).join('') + '<p class="src">One interceptor per kill is drawn; real practice often fires two at a target.</p>' : '<p class="muted">No interceptions in this round.</p>');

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

// ---------- highlight by outcome (kill-chain rows, interceptor rows)
const FILTERS = {
  launched: (tr, t) => tr.side === 'IR' && t >= tr.t0,
  tracked: (tr, t) => tr.side === 'IR' && tr.trackT != null && t >= tr.trackT,
  engaged: (tr, t) => tr.side === 'IR' && tr.fate === 'intercepted' && t >= tr.tI - tr.flyMin,
  intercepted: (tr, t) => tr.side === 'IR' && tr.fate === 'intercepted' && t >= tr.tEnd,
  notEngaged: (tr, t) => tr.side === 'IR' && tr.fate === 'notEngaged' && t >= tr.tEnd,
  failed: (tr, t) => tr.side === 'IR' && tr.fate === 'failed' && t >= tr.tEnd,
  impacted: (tr, t) => tr.side === 'IR' && tr.fate === 'impact' && t >= tr.tEnd,
  inFlight: (tr, t) => tr.side === 'IR' && t >= tr.t0 && t < tr.tEnd,
  delivered: (tr, t) => tr.side !== 'IR' && tr.fate === 'impact' && t >= tr.tEnd,
};
const FILTER_LABEL = { launched: 'launched', tracked: 'tracked by radar', engaged: 'engaged', intercepted: 'intercepted', notEngaged: 'not engaged',
  failed: 'failed in flight', impacted: 'impacts', inFlight: 'in flight now', delivered: 'Israeli / US weapons delivered' };
function setFilter(key) {
  if (!key) state.hlFilter = null;
  else if (key.startsWith('i:')) {
    const id = key.slice(2);
    if (!FILTERS[key]) FILTERS[key] = (tr, t) => tr.fate === 'intercepted' && tr.interceptor === id && t >= tr.tEnd;
    state.hlFilter = { key, label: `kills by ${SYS.INTERCEPTORS[id].name}` };
  } else state.hlFilter = { key, label: FILTER_LABEL[key] };
  bump(); renderPanels();
}
function toggleFilter(key) { setFilter(state.hlFilter?.key === key ? null : key); }

// ---------- new-wave pop-up
let toastTimer = 0;
function showToast(w) {
  const el = $('#toast');
  const side = DIR_SIDE[w.dir];
  el.dataset.wave = w.id;
  el.innerHTML = `<div class="tt"><span class="dir ${side}" style="font:10px var(--mono);padding:0 4px;border-radius:3px">${esc(DIR_TEXT[w.dir])}</span><b>${esc(w.label)}</b><button class="x" data-act="close" aria-label="Close">×</button></div>
    <div class="meta">${esc(fmtDate(w.t, '%-d %b %H:%M'))} · ${esc(SYS.WEAPONS[w.weapon].name)} · reported ${w.count ? esc(w.count) : 'not published'} · toward ${esc(targetName(w))}</div>
    <div class="actions"><button class="btn sm" data-act="show">Show on map</button><button class="btn sm" data-act="details">Details</button></div>`;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, 7000);
}
function hideToast() {
  const el = $('#toast'); el.classList.remove('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { if (!el.classList.contains('show')) el.hidden = true; }, 260);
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
  if (!sel) { setHTML(el, state.mobile
    ? '<p class="muted">Tap a missile, site or radar for details. Pinch to zoom, drag to move. Tap a kill-chain row to highlight those tracks.</p>'
    : '<p class="muted">Hover anything on the map for a quick look; click a missile, site or radar for details. Double-click a missile to follow it.</p>'); return; }
  if (sel.kind === 'wave') {
    const w = state.waveById.get(sel.id);
    const s = tally(state.waveTracks.get(w.id), state.t);
    const sites = state.round.sites.filter((x) => x.hits.some((h) => h.wave === w.id)).map((x) => x.name);
    setHTML(el, `<h4>${esc(w.label)} ${conf(w.confidence)}</h4>${btns('<button class="btn sm" data-act="wavezoom">Show on map</button>')}
      <div class="kv"><span>Direction</span><span>${esc(DIR_TEXT[w.dir])}</span><span>Starts</span><span>${esc(fmtDate(w.t))}</span>
      <span>Weapon</span><span>${esc(SYS.WEAPONS[w.weapon].name)}</span><span>Target area</span><span>${esc(targetName(w))}</span>
      <span>Reported</span><span>${w.count ? esc(w.count) : 'not published'}</span>
      <span>Drawn</span><span>${w.shown} tracks</span><span>So far</span><span>${s.launched} launched · ${s.intercepted} intercepted · ${s.impacted} impacts · ${s.notEngaged} not engaged · ${s.failed} failed</span>
      ${sites.length ? `<span>Reported sites</span><span>${esc(sites.join(', '))}</span>` : ''}</div>
      <p class="src">Its tracks are highlighted on the map. ${srcLinks(w.source)}</p>`);
    return;
  }
  if (sel.kind === 'site') {
    const s = state.round.sites.find((x) => x.id === sel.id);
    const hits = s.hits.map((h) => `${h.n} × ${esc(state.waveById.get(h.wave).label)}`).join('<br>');
    setHTML(el, `<h4>${esc(s.name)} ${conf(s.confidence)}</h4>${btns(zoomBtn)}
      <div class="kv"><span>Type</span><span>${{ impact: 'Reported impact site', debris: 'Debris / shrapnel casualties', target: 'Struck target', context: 'Location of note' }[s.kind]}</span>
      <span>Location</span><span>${s.lat.toFixed(2)}°, ${s.lon.toFixed(2)}° (city level)</span>${hits ? `<span>Drawn hits</span><span>${hits}</span>` : ''}</div>
      <p>${esc(s.what)}</p>${s.why ? `<p class="why">${esc(s.why)}</p>` : ''}${coverageText(s)}<p class="src">${srcLinks(s.source)}</p>`);
  } else if (sel.kind === 'sensor') {
    const s = SYS.SENSORS[sel.id];
    const d = SYS.DISCIPLINES[s.discipline];
    setHTML(el, `<h4>${esc(s.name)}</h4>${btns(zoomBtn)}<div class="kv"><span>Discipline</span><span style="color:${d.color}">${esc(d.name)}</span>
      <span>Drawn range</span><span>${s.rangeKm} km${s.width < 360 ? `, ${s.width}° sector` : ''}</span></div>
      <p>${esc(s.note)}</p><p class="src">Schematic position and coverage. ${srcLinks(s.source)}</p>`);
  } else if (sel.kind === 'ship') {
    const n = state.tracks.filter((x) => x.interceptor === 'sm3' && x.fate === 'intercepted' && state.t >= x.tEnd && distKm(x.launcher, SYS.LAUNCH_AREAS.ship[+sel.id]) < 200).length;
    setHTML(el, `<h4>US Navy destroyer — ${SHIP_AREAS[+sel.id]}</h4>${btns(zoomBtn)}
      <div class="kv"><span>Interceptor</span><span>${esc(SYS.INTERCEPTORS.sm3.name)}</span><span>Layer</span><span>${esc(SYS.INTERCEPTORS.sm3.tier)}</span>
      <span>Drawn kills so far</span><span>${n}</span></div>
      <p>Each SM-3 kill is drawn from the nearest of these schematic ship areas. Real ship positions were not published.</p>
      <p class="src">Schematic position. ${srcLinks(SYS.INTERCEPTORS.sm3.source)}</p>`);
  } else if (sel.kind === 'track') {
    const tr = state.trackById.get(sel.id);
    if (!tr) { setHTML(el, ''); return; }
    const w = state.waveById.get(tr.wave);
    const W = SYS.WEAPONS[tr.weapon];
    const st = trackState(tr, state.t);
    const outcome = state.t < tr.t0 ? 'Not launched yet' : state.t < tr.tEnd ? 'Still in flight' : outcomeOf(tr);
    setHTML(el, `<h4>${esc(W.name)}</h4>${btns(`<button class="btn sm" data-act="follow">${state.follow ? 'Stop following' : 'Follow'}</button>`, zoomBtn, '<button class="btn sm" data-act="jump">Replay launch</button>')}
      <div class="kv"><span>Wave</span><span>${esc(w.label)}</span>
      <span>From</span><span>${esc(SYS.ORIGINS[tr.origin]?.name || '')}</span><span>Toward</span><span>${esc(targetName(w))}</span>
      <span>Range</span><span>${Math.round(tr.rangeKm).toLocaleString()} km</span><span>Flight time</span><span>${fmtDur(tr.dur)}</span>
      <span>Now</span><span>${st.phase}${st.altKm > 0.5 ? `, ${Math.round(st.altKm)} km up` : ''}</span>
      ${tr.trackT != null ? `<span>Radar track</span><span>${(tr.trackT - tr.t0).toFixed(1)} min after launch (${esc(SYS.SENSORS[tr.trackBy].name.split(' — ')[0])})</span>` : ''}
      <span>Outcome</span><span>${esc(outcome)}</span></div><p>${esc(W.note)}</p>
      <p class="src">This track is illustrative: drawn to match the wave's reported totals.</p>`);
  } else setHTML(el, '');
}

boot().catch((e) => { console.error(e); document.body.insertAdjacentHTML('afterbegin', `<p style="color:#f77;padding:10px;position:fixed;z-index:20">Failed to start: ${esc(e.message)}. Run it through the local server (start.cmd).</p>`); });
