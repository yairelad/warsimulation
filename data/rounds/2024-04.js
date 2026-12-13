// Round 1 — 13–14 April 2024 ("True Promise" I) and Israel's 19 April response.
// t = minutes from the first reported UAV launches (evening of 13 April, Israel time).
// "shown" = illustrative tracks drawn. Intercept / impact splits are illustrative
// unless a wave's confidence says otherwise; reported totals are in `stats`.
export default {
  id: '2024-04',
  title: 'April 2024 — “True Promise” I',
  dates: '13–19 Apr 2024',
  startLabel: '13 Apr 2024, ≈23:00 (Israel time)',
  startISO: '2024-04-13T23:00',
  summary: 'Iran’s first direct attack on Israel, after the 1 April strike on its consular building in Damascus. ' +
    'Slow drones launched first, cruise missiles next and ballistic missiles last, timed to arrive together. ' +
    'Israel, the US, UK, France and Jordan shot down nearly everything; a few ballistic missiles struck Nevatim airbase. ' +
    'On 19 April Israel struck an air-defence radar at Isfahan.',
  stats: [
    { label: 'Launched', value: '≈170 UAVs · ≈30 cruise missiles · ≈120 ballistic missiles', confidence: 'reported', source: ['idf'] },
    { label: 'Intercepted', value: '≈99% overall; no UAV or cruise missile reached Israel', confidence: 'reported', source: ['idf', 'dod'] },
    { label: 'Ballistic launch failures', value: '“About half” failed or crashed (US officials, anonymous)', confidence: 'disputed', source: ['wsj_fail'] },
    { label: 'Casualties in Israel', value: '1 child seriously injured by shrapnel near Arad', confidence: 'reported', source: ['wires'] },
    { label: 'Israeli response (19 Apr)', value: 'S-300 engagement radar damaged at Isfahan; Iran played it down', confidence: 'reported', source: ['sat', 'wires'] },
  ],
  waves: [
    { id: 'a1', t: 0, spreadMin: 60, label: 'UAV wave', dir: 'IR>IL', weapon: 'uav_shahed',
      origin: ['kermanshah', 'khorramabad', 'tabriz', 'isfahan_l'], target: 'nevatim',
      count: '≈170', shown: 170, intercept: { fighters: 160, irondome: 10 }, impacts: 0, notEngaged: 0, failed: 0,
      confidence: 'illustrative', source: ['idf', 'dod'] },
    { id: 'a2', t: 100, spreadMin: 15, label: 'Cruise-missile wave', dir: 'IR>IL', weapon: 'cm_paveh',
      origin: ['kermanshah', 'khorramabad'], target: 'nevatim',
      count: '≈30', shown: 30, intercept: { fighters: 27, dsling: 3 }, impacts: 0, notEngaged: 0, failed: 0,
      confidence: 'illustrative', source: ['idf'] },
    { id: 'a3', t: 150, spreadMin: 20, label: 'Ballistic-missile wave', dir: 'IR>IL', weapon: 'bm_liquid',
      origin: ['kermanshah', 'khorramabad', 'tabriz', 'isfahan_l'], target: 'nevatim',
      count: '≈120', shown: 120, intercept: { arrow3: 50, sm3: 6, arrow2: 4, dsling: 1 }, impacts: 5, notEngaged: 4, failed: 50,
      confidence: 'illustrative', source: ['idf', 'dod', 'wsj_fail'] },
    { id: 'a4', t: 7530, spreadMin: 2, label: 'Israeli strike on Isfahan air defence', dir: 'IL>IR', weapon: 'albm',
      origin: ['iraq_rel'], target: 'shekari',
      count: null, shown: 3, intercept: {}, impacts: 3, notEngaged: 0, failed: 0,
      confidence: 'illustrative', source: ['wires', 'sat'] },
  ],
  sites: [
    { id: 'nevatim', name: 'Nevatim Airbase', lon: 35.01, lat: 31.21, kind: 'impact', side: 'IL', hits: [{ wave: 'a3', n: 5 }],
      what: 'A handful of ballistic missiles struck the base; light damage to a taxiway and a structure. The base stayed operational.',
      why: 'Concentrated salvo on one point; military base rather than a population centre.', confidence: 'reported', source: ['idf', 'sat'] },
    { id: 'arad', wave: 'a3', name: 'al-Fura’a, near Arad', lon: 35.15, lat: 31.25, kind: 'debris', side: 'IL', hits: [],
      what: 'A 7-year-old girl was seriously injured by shrapnel.', why: 'Fragments from interceptions fall over a wide area.',
      confidence: 'reported', source: ['wires'] },
    { id: 'shekari', name: 'Isfahan — 8th Shekari airbase', lon: 51.86, lat: 32.75, kind: 'target', side: 'IR', hits: [{ wave: 'a4', n: 3 }],
      what: 'Satellite imagery showed damage to an S-300 engagement radar. Iran said only small drones were involved.',
      confidence: 'reported', source: ['sat', 'wires', 'irgc'] },
  ],
  events: [
    { t: -120, tag: 'OSINT', text: 'Iran publicly vows retaliation for the 1 Apr Damascus strike; US and Israeli officials say an attack is expected.', source: ['wires'] },
    { t: 5, tag: 'C2', text: 'IDF announces UAV launches from Iran — drones need hours to arrive, so there is time to prepare.', source: ['idf'] },
    { t: 60, tag: 'RADAR', text: 'Airborne and regional radars track the slow UAV swarm over Iraq, Syria and Jordan.', source: ['dod'] },
    { t: 90, tag: 'C2', text: 'Coalition aircraft (US, UK, France, Jordan, Israel) begin shooting down UAVs far from Israel.', source: ['dod', 'wires'] },
    { t: 150, tag: 'MASINT', text: 'Space-based infrared sensors register the ballistic-missile launches in boost phase.', source: ['sbirs'] },
    { t: 154, tag: 'C2', text: 'Home Front Command sirens in the south and the Golan; population to shelters.', source: ['hfc'] },
    { t: 1440, tag: 'IMINT', text: 'Commercial imagery shows limited damage at Nevatim.', source: ['sat'] },
    { t: 7540, tag: 'IMINT', text: 'Imagery after 19 Apr shows the damaged S-300 radar at Isfahan.', source: ['sat'] },
  ],
};
