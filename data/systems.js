// Weapons, interceptors, sensors and places shared by every round.
// Performance figures are public estimates (rounded); positions marked "schematic"
// are illustrative only and do not show real deployments.

export const WEAPONS = {
  // ----- Iranian
  bm_liquid: { name: 'Liquid-fuel MRBM (Emad / Ghadr family)', side: 'IR', model: 'ballistic', rangeKm: [1600, 2000],
    note: 'Single-stage liquid MRBMs; Emad has a manoeuvrable re-entry vehicle. Flight time to Israel ≈ 12 min.', source: ['csis'] },
  bm_solid: { name: 'Solid-fuel MRBM (Kheibar Shekan / Haj Qassem / Fattah-1)', side: 'IR', model: 'ballistic', rangeKm: [1400, 1450],
    note: 'Solid motors launch faster from mobile launchers. Fattah-1 “hypersonic” claims are disputed.', source: ['csis', 'irgc'] },
  bm_heavy: { name: 'Heavy MRBM (Khorramshahr-4 / Sejjil, claimed)', side: 'IR', model: 'ballistic', rangeKm: [2000, 2000],
    note: 'Iran claimed first combat use in June 2025 (Sejjil 18 Jun; Khorramshahr-4 22 Jun).', source: ['irgc', 'csis'] },
  bm_cluster: { name: 'MRBM with cluster (submunition) warhead', side: 'IR', model: 'ballistic', rangeKm: [1400, 2000],
    note: 'Warhead opens at altitude and scatters bomblets over kilometres — hits are possible even when the main body is not engaged.', source: ['idf', 'wiki_2026_tl'] },
  uav_shahed: { name: 'One-way attack UAV (Shahed-136 family)', side: 'IR', model: 'cruise', speedKmh: 185, altKm: 2, rangeKm: [1000, 2500],
    note: 'Slow (~185 km/h): 6–9 hours to reach Israel, giving defenders hours of warning.', source: ['csis'] },
  cm_paveh: { name: 'Land-attack cruise missile (Paveh family)', side: 'IR', model: 'cruise', speedKmh: 800, altKm: 0.1, rangeKm: [1650, 1650],
    note: 'Flies low, below ground-radar horizon until late; airborne radar helps.', source: ['csis'] },
  // ----- Israeli / US
  strike_pkg: { name: 'Strike aircraft package (stand-off munitions)', side: 'IL', model: 'cruise', speedKmh: 900, altKm: 10, rangeKm: [1500, 2300],
    note: 'Fighters with aerial refuelling; route is schematic.', source: ['idf'] },
  albm: { name: 'Air-launched ballistic missile (reported)', side: 'IL', model: 'ballistic', apogeeFactor: 0.12, apogeeMax: 150, rangeKm: [800, 1500],
    note: 'Fired from aircraft far from the target; type not officially confirmed.', source: ['wires'] },
  b2_mop: { name: 'B-2 bomber with GBU-57 MOP', side: 'US', model: 'cruise', speedKmh: 600, altKm: 12, rangeKm: [11000, 11000],
    note: '≈18-hour flight from Missouri with refuelling; 13,600 kg penetrator. Route schematic.', source: ['dod'] },
  tlam: { name: 'Tomahawk land-attack missile', side: 'US', model: 'cruise', speedKmh: 880, altKm: 0.05, rangeKm: [1600, 1600],
    note: 'Launched from a submarine / ship; low-altitude cruise.', source: ['dod'] },
};

export const INTERCEPTORS = {
  arrow3: { name: 'Arrow 3', operator: 'Israel', tier: 'Upper — exo-atmospheric (>100 km)', altKm: [100, 250], phase: [0.58, 0.8], flyMin: 2.0, base: 'il', color: '#7ee8c7', source: ['iai_rafael'] },
  arrow2: { name: 'Arrow 2', operator: 'Israel', tier: 'Upper — high endo-atmospheric', altKm: [15, 60], phase: [0.88, 0.94], flyMin: 0.9, base: 'il', color: '#5fd3e6', source: ['iai_rafael'] },
  thaad: { name: 'THAAD', operator: 'US Army (in Israel from Oct 2024)', tier: 'Upper — terminal high altitude', altKm: [40, 150], phase: [0.85, 0.92], flyMin: 1.1, base: 'il', color: '#9fc7ff', source: ['mda', 'dod'] },
  sm3: { name: 'SM-3', operator: 'US Navy Aegis destroyers', tier: 'Upper — exo-atmospheric, ship-based', altKm: [100, 500], phase: [0.5, 0.72], flyMin: 2.8, base: 'ship', color: '#b9d4ff', source: ['mda', 'dod'] },
  dsling: { name: "David's Sling", operator: 'Israel', tier: 'Middle — lower-tier ballistic / cruise', altKm: [5, 30], phase: [0.93, 0.97], flyMin: 0.6, base: 'il', color: '#a7f0a0', source: ['iai_rafael'] },
  irondome: { name: 'Iron Dome', operator: 'Israel', tier: 'Lower — rockets, UAVs, cruise', altKm: [0, 10], phase: [0.965, 0.99], flyMin: 0.3, base: 'near', color: '#d8f59a', source: ['iai_rafael'] },
  fighters: { name: 'Fighter aircraft', operator: 'Israel, US, UK, France, Jordan (varies by round)', tier: 'Air-to-air vs UAVs & cruise missiles', altKm: [0, 12], phase: [0.35, 0.88], flyMin: 0.8, base: 'air', color: '#e8e4a0', source: ['dod', 'idf'] },
  patriot: { name: 'Patriot', operator: 'US / Gulf states', tier: 'Lower-tier ballistic & air defence', altKm: [3, 25], phase: [0.9, 0.97], flyMin: 0.75, base: 'near', color: '#c9e7ff', source: ['dod'] },
  gulf_ad: { name: 'Gulf / regional air defences', operator: 'UAE, Bahrain, Qatar, Kuwait, Saudi Arabia, Jordan', tier: 'Mixed (Patriot, THAAD, fighters)', altKm: [0, 150], phase: [0.82, 0.97], flyMin: 0.8, base: 'near', color: '#c9e7ff', source: ['wiki_2026_tl'] },
};

// Sensors. Coverage drawn from these is schematic (round numbers, simple sectors).
export const SENSORS = {
  opir: { name: 'Space-based infrared early warning (SBIRS/OPIR-type, GEO)', kind: 'opir', discipline: 'MASINT',
    lon: 50, lat: 0, altKm: 35786, schematic: true,
    note: 'Sees the hot rocket plume during boost (first ~1–3 min). Gives launch point, time and rough heading within seconds; cues radars. Position shown is notional.', source: ['sbirs'] },
  tpy2_keren: { name: 'AN/TPY-2 X-band radar — Mount Keren, Negev (US-operated since 2008)', kind: 'radar', discipline: 'RADAR',
    lon: 34.50, lat: 30.99, rangeKm: 1000, az: 70, width: 120, heightM: 500, schematic: true,
    note: 'Publicly reported US radar site. Precise tracking & discrimination of ballistic targets; range shown is a round public estimate.', source: ['mda', 'wires'] },
  tpy2_kurecik: { name: 'AN/TPY-2 — Kürecik, Turkey (NATO BMD)', kind: 'radar', discipline: 'RADAR',
    lon: 37.90, lat: 38.25, rangeKm: 1000, az: 100, width: 120, heightM: 1500, schematic: true,
    note: 'NATO missile-defence radar facing Iran. Whether its data reaches Israel is publicly disputed; shown for geometry only.', source: ['nato_kurecik'] },
  green_pine: { name: 'EL/M-2080 (Super) Green Pine — Arrow radar (notional location)', kind: 'radar', discipline: 'RADAR',
    lon: 34.95, lat: 31.85, rangeKm: 800, az: 70, width: 120, heightM: 100, schematic: true,
    note: 'L-band early-warning / fire-control radar of the Arrow system. Location is notional.', source: ['iai_rafael'] },
  aegis: { name: 'Aegis SPY-1 radar — US destroyer, Eastern Med (notional)', kind: 'radar', discipline: 'RADAR',
    lon: 33.3, lat: 33.2, rangeKm: 450, az: 90, width: 360, heightM: 25, schematic: true,
    note: 'Ship radars track and engage with SM-3 / SM-6. Position is notional.', source: ['mda'] },
  patriot_gulf: { name: 'Patriot radar — Gulf air base (notional)', kind: 'radar', discipline: 'RADAR',
    lon: 51.31, lat: 25.12, rangeKm: 170, az: 30, width: 120, heightM: 10, schematic: true,
    note: 'Defends Al Udeid and similar bases. Position is notional.', source: ['dod'] },
  ofek: { name: 'Ofek-type imaging satellite (Israel, retrograde LEO)', kind: 'leo', discipline: 'IMINT',
    incDeg: 142, altKm: 500, pass: [52, 32], schematic: true,
    note: 'Israel launches its reconnaissance satellites westward (retrograde) over the sea. Pass shown is notional.', source: ['ofek'] },
  eo_comm: { name: 'Commercial imaging satellite (sun-synchronous)', kind: 'leo', discipline: 'IMINT',
    incDeg: 97.5, altKm: 620, pass: [35, 31.5], schematic: true,
    note: 'Planet / Maxar-type imagery is how the public sees damage at Nevatim, Natanz, Fordow etc.', source: ['sat'] },
};

export const DISCIPLINES = {
  MASINT: { name: 'MASINT / OPIR', color: '#ffd36b', what: 'Measurement & signature intelligence — e.g. infrared launch detection from space.' },
  RADAR: { name: 'Radar tracking', color: '#8fb8ff', what: 'Active sensors: track, predict impact point, guide interceptors.' },
  SIGINT: { name: 'SIGINT', color: '#c4a3ff', what: 'Signals intelligence — intercepted communications and emissions; often the source of “hours of warning”.' },
  ELINT: { name: 'ELINT', color: '#b48cff', what: 'Electronic intelligence — locating radars to suppress air defences.' },
  IMINT: { name: 'IMINT / GEOINT', color: '#7fe0b0', what: 'Imagery & geospatial intelligence — satellites and aircraft; damage assessment (BDA).' },
  HUMINT: { name: 'HUMINT', color: '#ff9fb0', what: 'Human intelligence — agents and covert operations inside the target country.' },
  OSINT: { name: 'OSINT', color: '#cfd6de', what: 'Open sources — geolocated videos, statements, commercial imagery.' },
  C2: { name: 'Command & control', color: '#e7ecf2', what: 'Alerts, engagement decisions, coordination between forces.' },
};

// Launch / departure areas. Radius r in degrees is the jitter used for illustrative tracks.
export const ORIGINS = {
  tabriz: { name: 'Tabriz area (NW Iran)', lon: 46.3, lat: 38.08, r: 0.35, side: 'IR' },
  kermanshah: { name: 'Kermanshah area (W Iran)', lon: 47.07, lat: 34.33, r: 0.35, side: 'IR' },
  khorramabad: { name: 'Khorramabad area (Lorestan)', lon: 48.35, lat: 33.48, r: 0.35, side: 'IR' },
  isfahan_l: { name: 'Isfahan area (central Iran)', lon: 51.6, lat: 32.7, r: 0.4, side: 'IR' },
  shiraz: { name: 'Shiraz area (S Iran)', lon: 52.55, lat: 29.6, r: 0.4, side: 'IR' },
  tehran_l: { name: 'Tehran area', lon: 51.2, lat: 35.5, r: 0.3, side: 'IR' },
  israel: { name: 'Israel (schematic departure)', lon: 34.9, lat: 31.5, r: 0.2, side: 'IL' },
  iraq_rel: { name: 'Release area west of Iran (schematic)', lon: 43.0, lat: 33.2, r: 0.6, side: 'IL' },
  whiteman: { name: 'Whiteman AFB, Missouri', lon: -93.55, lat: 38.73, r: 0.05, side: 'US' },
  arabian_sea: { name: 'Arabian Sea (schematic submarine area)', lon: 62.0, lat: 21.5, r: 0.5, side: 'US' },
};

// Aim zones used when a track is not tied to a specific reported site.
export const ZONES = {
  gushdan: { name: 'Tel Aviv metro (Gush Dan)', lon: 34.81, lat: 32.07, r: 0.07 },
  haifa: { name: 'Haifa Bay', lon: 35.03, lat: 32.79, r: 0.05 },
  jerusalem: { name: 'Jerusalem area', lon: 35.1, lat: 31.77, r: 0.08 },
  beersheba: { name: 'Beersheba area', lon: 34.8, lat: 31.25, r: 0.06 },
  nevatim: { name: 'Nevatim airbase area', lon: 35.01, lat: 31.21, r: 0.03 },
  negev: { name: 'Negev (open areas)', lon: 34.85, lat: 30.85, r: 0.3 },
  golan: { name: 'Golan / north', lon: 35.75, lat: 33.0, r: 0.12 },
  gulf: { name: 'Gulf bases and cities', lon: 51.5, lat: 25.6, r: 1.2 },
  udeid: { name: 'Al Udeid Air Base, Qatar', lon: 51.31, lat: 25.12, r: 0.02 },
  iran_ad: { name: 'Air-defence sites, Tehran region (schematic)', lon: 51.4, lat: 35.6, r: 0.25 },
  iran_w: { name: 'Missile bases, western Iran (schematic)', lon: 47.2, lat: 34.3, r: 0.6 },
};

// Schematic defended areas: shown only to explain layering, not real battery locations.
export const DEFENCE_AREAS = [
  { name: 'Upper tier (Arrow / THAAD) — nationwide footprint, schematic', lon: 34.95, lat: 31.4, rKm: 260, tier: 'upper' },
  { name: 'Lower tier — Tel Aviv metro, schematic', lon: 34.81, lat: 32.07, rKm: 35, tier: 'lower' },
  { name: 'Lower tier — Haifa, schematic', lon: 35.03, lat: 32.79, rKm: 30, tier: 'lower' },
  { name: 'Lower tier — Jerusalem, schematic', lon: 35.2, lat: 31.78, rKm: 30, tier: 'lower' },
  { name: 'Lower tier — Beersheba, schematic', lon: 34.8, lat: 31.25, rKm: 30, tier: 'lower' },
];

// Schematic interceptor departure points (no real battery locations).
export const LAUNCH_AREAS = {
  il: [[34.85, 31.95], [34.75, 31.2], [35.1, 32.75], [35.05, 31.75]],
  // Eastern Med, Red Sea, Arabian Sea, Indian Ocean — the nearest one to the intercept is used.
  ship: [[33.4, 33.6], [36.2, 24.5], [60.0, 20.0], [71.5, -4.5]],
};

export const CITIES = [
  ['Tehran', 51.39, 35.69], ['Isfahan', 51.67, 32.65], ['Tabriz', 46.29, 38.08], ['Shiraz', 52.58, 29.59],
  ['Kermanshah', 47.07, 34.31], ['Baghdad', 44.37, 33.31], ['Amman', 35.93, 31.95], ['Damascus', 36.29, 33.51],
  ['Beirut', 35.5, 33.89], ['Riyadh', 46.72, 24.69], ['Doha', 51.53, 25.29], ['Cairo', 31.24, 30.04],
  ['Ankara', 32.85, 39.93], ['Kuwait', 47.98, 29.37], ['Manama', 50.58, 26.23], ['Dubai', 55.27, 25.2],
  ['Tel Aviv', 34.78, 32.08], ['Jerusalem', 35.21, 31.77], ['Haifa', 34.99, 32.79], ['Beersheba', 34.79, 31.25], ['Eilat', 34.95, 29.56],
];
