import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUNDS } from '../data/rounds/index.js';
import * as SYS from '../data/systems.js';
import { buildTracks, trackState, tally, posAt, detections, satPosition, interceptorState, distKm, roundWindow } from '../js/sim.js';

const strip = (tracks) => tracks.map(({ interp, ...rest }) => rest);

test('buildTracks is deterministic', () => {
  for (const r of ROUNDS) assert.deepEqual(strip(buildTracks(r, SYS)), strip(buildTracks(r, SYS)));
});

test('track count equals shown tracks and fates match the data', () => {
  for (const r of ROUNDS) {
    const tr = buildTracks(r, SYS);
    assert.equal(tr.length, r.waves.reduce((a, w) => a + w.shown, 0));
    for (const w of r.waves) {
      const mine = tr.filter((x) => x.wave === w.id);
      assert.equal(mine.filter((x) => x.fate === 'impact').length, w.impacts);
      assert.equal(mine.filter((x) => x.fate === 'failed').length, w.failed);
    }
  }
});

test('impacts at reported sites land within a few km of the site', () => {
  for (const r of ROUNDS) {
    for (const tr of buildTracks(r, SYS).filter((x) => x.siteId)) {
      const s = r.sites.find((x) => x.id === tr.siteId);
      assert.ok(distKm(tr.to, [s.lon, s.lat]) < 3, `${tr.id} far from ${s.id}`);
    }
  }
});

test('state is a pure function of t: seeking forward then back gives the same state', () => {
  const r = ROUNDS[1];
  const tracks = buildTracks(r, SYS);
  const tA = 8, tB = 40;
  const a1 = tracks.map((x) => trackState(x, tA));
  tracks.forEach((x) => trackState(x, tB));
  const a2 = tracks.map((x) => trackState(x, tA));
  assert.deepEqual(a1, a2);
  assert.deepEqual(tally(tracks, tA), tally(tracks, tA));
});

test('altitude is zero at both ends of every flight', () => {
  for (const r of ROUNDS) for (const tr of buildTracks(r, SYS)) {
    assert.ok(Math.abs(posAt(tr, 0).altKm) < 1e-6);
    assert.ok(Math.abs(posAt(tr, 1).altKm) < 1e-6);
  }
});

test('tally sums: launched = inFlight + intercepted + impacted + notEngaged + failed', () => {
  for (const r of ROUNDS) {
    const tracks = buildTracks(r, SYS);
    const [t0, t1] = roundWindow(r, tracks);
    for (let k = 0; k <= 40; k++) {
      const t = t0 + ((t1 - t0) * k) / 40;
      const s = tally(tracks, t);
      assert.equal(s.launched, s.inFlight + s.intercepted + s.impacted + s.notEngaged + s.failed);
    }
    const end = tally(tracks, t1);
    assert.equal(end.inFlight, 0);
    assert.equal(end.launched, tracks.length);
  }
});

test('an intercept freezes the position', () => {
  const tracks = buildTracks(ROUNDS[0], SYS);
  const tr = tracks.find((x) => x.fate === 'intercepted');
  const s1 = trackState(tr, tr.tI + 0.01), s2 = trackState(tr, tr.tI + 500);
  assert.equal(s1.phase, 'intercepted');
  assert.deepEqual(s1.pos, s2.pos);
  assert.equal(interceptorState(tr, tr.tI + 0.01), null);
  assert.ok(interceptorState(tr, tr.tI - tr.flyMin / 2));
});

test('ballistic flights take roughly 10–14 minutes from Iran to Israel', () => {
  const tr = buildTracks(ROUNDS[1], SYS).filter((x) => x.kind === 'ballistic' && x.side === 'IR');
  for (const x of tr) assert.ok(x.dur > 9 && x.dur < 16, `${x.id}: ${x.dur}`);
});

test('ballistic launches toward Israel are seen by infrared, and most by a radar', () => {
  const tracks = buildTracks(ROUNDS[1], SYS).filter((x) => x.fate !== 'failed' && x.side === 'IR');
  assert.ok(tracks.every((x) => x.irT != null));
  const tracked = tracks.filter((x) => x.trackT != null).length;
  assert.ok(tracked / tracks.length > 0.9, `tracked ${tracked}/${tracks.length}`);
  const x = tracks[0];
  assert.ok(detections(x, SYS.SENSORS, x.irT + 0.01).includes('opir'));
});

test('satellite passes over its reference point at the reference time', () => {
  const s = SYS.SENSORS.ofek;
  const p = satPosition(s, 100, 100);
  assert.ok(distKm(p.pos, s.pass) < 1);
  assert.ok(p.periodMin > 90 && p.periodMin < 100);
});
