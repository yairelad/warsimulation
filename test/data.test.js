import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUNDS } from '../data/rounds/index.js';
import * as SYS from '../data/systems.js';
import { SOURCES } from '../data/sources.js';

const CONF = new Set(['reported', 'disputed', 'illustrative']);
const sourced = (x, where) => {
  assert.ok(Array.isArray(x.source) && x.source.length > 0, `${where}: needs a source`);
  for (const s of x.source) assert.ok(SOURCES[s], `${where}: unknown source "${s}"`);
};

test('four rounds, unique ids', () => {
  assert.deepEqual(ROUNDS.map((r) => r.id), ['2024-04', '2024-10', '2025-06', '2026']);
});

for (const r of ROUNDS) {
  test(`${r.id}: stats carry confidence and sources; missing values are null, never 0`, () => {
    for (const s of r.stats) {
      assert.ok(CONF.has(s.confidence), `${s.label}: confidence`);
      sourced(s, `${r.id} stat ${s.label}`);
      assert.notEqual(s.value, 0);
      if (s.value === null) assert.ok(s.note, `${s.label}: null value needs a note`);
    }
  });

  test(`${r.id}: waves resolve and add up`, () => {
    const siteIds = new Set(r.sites.map((s) => s.id));
    let prev = -Infinity;
    for (const w of r.waves) {
      assert.ok(w.t >= prev, `${w.id}: waves sorted by t`); prev = w.t;
      assert.ok(SYS.WEAPONS[w.weapon], `${w.id}: weapon`);
      for (const o of w.origin) assert.ok(SYS.ORIGINS[o], `${w.id}: origin ${o}`);
      assert.ok(SYS.ZONES[w.target] || siteIds.has(w.target), `${w.id}: target ${w.target}`);
      for (const i of Object.keys(w.intercept)) assert.ok(SYS.INTERCEPTORS[i], `${w.id}: interceptor ${i}`);
      assert.ok(CONF.has(w.confidence));
      sourced(w, `${r.id} wave ${w.id}`);
      const intercepted = Object.values(w.intercept).reduce((a, b) => a + b, 0);
      assert.equal(intercepted + w.impacts + w.notEngaged + w.failed, w.shown, `${w.id}: fates must sum to shown`);
      const siteHits = r.sites.flatMap((s) => s.hits).filter((h) => h.wave === w.id).reduce((a, h) => a + h.n, 0);
      assert.ok(siteHits <= w.impacts, `${w.id}: site hits (${siteHits}) exceed impacts (${w.impacts})`);
    }
  });

  test(`${r.id}: sites valid`, () => {
    const waveIds = new Set(r.waves.map((w) => w.id));
    const ids = new Set();
    for (const s of r.sites) {
      assert.ok(!ids.has(s.id), `duplicate site ${s.id}`); ids.add(s.id);
      assert.ok(s.lat >= -90 && s.lat <= 90 && s.lon >= -180 && s.lon <= 180, `${s.id}: lat/lon`);
      assert.ok(['impact', 'debris', 'target', 'context'].includes(s.kind), `${s.id}: kind`);
      assert.ok(CONF.has(s.confidence));
      sourced(s, `${r.id} site ${s.id}`);
      for (const h of s.hits) assert.ok(waveIds.has(h.wave), `${s.id}: wave ${h.wave}`);
    }
  });

  test(`${r.id}: events sorted, tagged and sourced`, () => {
    let prev = -Infinity;
    for (const e of r.events) {
      assert.ok(e.t >= prev, `event at ${e.t} out of order`); prev = e.t;
      assert.ok(SYS.DISCIPLINES[e.tag], `tag ${e.tag}`);
      sourced(e, `${r.id} event ${e.t}`);
    }
  });
}

test('systems reference known sources', () => {
  for (const group of [SYS.WEAPONS, SYS.INTERCEPTORS, SYS.SENSORS])
    for (const [id, x] of Object.entries(group)) sourced(x, id);
});

test('every round has a parseable start time (wall clock, Israel time)', () => {
  for (const r of ROUNDS) {
    assert.match(r.startISO, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, r.id);
    assert.ok(!Number.isNaN(Date.parse(r.startISO + ':00Z')), r.id);
  }
});
