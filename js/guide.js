// "Guide & sources" overlay: how to read the simulation, reference tables, sources.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function guideHTML(SYS, SOURCES, ROUNDS) {
  const src = (ids) => ids.map((i) => esc(SOURCES[i].publisher)).join(', ');
  const weapons = Object.values(SYS.WEAPONS).map((w) => `<tr><td>${esc(w.name)}</td><td>${w.side === 'IR' ? 'Iran' : w.side === 'US' ? 'US' : 'Israel'}</td>
    <td>${w.rangeKm[0] === w.rangeKm[1] ? w.rangeKm[0].toLocaleString() : w.rangeKm.map((x) => x.toLocaleString()).join('–')} km</td><td>${esc(w.note)}</td><td class="src">${src(w.source)}</td></tr>`).join('');
  const ints = Object.values(SYS.INTERCEPTORS).map((i) => `<tr><td style="color:${i.color}">${esc(i.name)}</td><td>${esc(i.operator)}</td><td>${esc(i.tier)}</td>
    <td>${i.altKm[0]}–${i.altKm[1]} km</td><td class="src">${src(i.source)}</td></tr>`).join('');
  const sensors = Object.values(SYS.SENSORS).map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(SYS.DISCIPLINES[s.discipline].name)}</td><td>${esc(s.note)}</td><td class="src">${src(s.source)}</td></tr>`).join('');
  const disc = Object.values(SYS.DISCIPLINES).map((d) => `<tr><td style="color:${d.color}">${esc(d.name)}</td><td>${esc(d.what)}</td></tr>`).join('');
  const sources = Object.values(SOURCES).map((s) => `<li>${esc(s.publisher)} — ${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>` : esc(s.title)}</li>`).join('');

  return `
  <h2>How to read this simulation</h2>
  <p>Each round replays what was publicly reported. The panel on the left lists the reported figures, each marked
  <span class="conf reported">reported</span>, <span class="conf disputed">disputed</span> or <span class="conf illustrative">illustrative</span>.
  Every dot on the map is an <em>illustrative</em> track: the number of tracks and how they end (intercepted, impact, not engaged, failed) are set so that each
  wave adds up to the reported totals. Launch points, exact timings, which interceptor got which missile, and interceptor launch areas are simulated.
  Impact sites are shown only at city level and only where they were publicly reported.</p>
  <p>The clock runs in simulation minutes. <b>Auto</b> pace slows to roughly 30× real time while ballistic missiles are in the air and speeds up while slow drones or bombers fly;
  “Skip quiet periods” jumps over the days between waves. Drag to rotate the globe or pan the map; scroll to zoom.</p>

  <h3>The kill chain, in five steps</h3>
  <div class="chainSteps"><span>1 · Detect — early-warning radars pick up the climbing missile</span><span>2 · Track — radars measure the trajectory</span>
  <span>3 · Predict — computers estimate where it will land; alerts go to that area</span><span>4 · Engage — the right layer fires, often two interceptors</span>
  <span>5 · Assess — imagery and open sources show what was hit</span></div>
  <p>A ballistic missile from western Iran reaches Israel in about 12 minutes. It climbs out of the atmosphere (apogee of a few hundred km), then falls back.
  The upper layers (Arrow 3, SM-3) try to destroy it in space; lower layers (Arrow 2, THAAD, David’s Sling) get later chances. Drones and cruise missiles are slow and low:
  they give hours of warning but hide below the ground-radar horizon, so aircraft and airborne radars do most of the work against them.</p>

  <h3>Why missiles still land inside defended areas</h3>
  <ul>
    <li><b>Salvo size.</b> Many missiles arriving together use up fire-control channels and interceptors.</li>
    <li><b>Choosing not to engage.</b> The defence predicts each impact point and may hold fire on missiles heading for open ground — or, analysts suggested at Nevatim, for hardened bases — to save interceptors.</li>
    <li><b>Manoeuvring and separating warheads.</b> Re-entry vehicles that steer or separate from the rocket body are harder to hit late in flight.</li>
    <li><b>Cluster warheads.</b> Bomblets released high up scatter over kilometres (Azor 2025; Yehud and Ramat Gan 2026).</li>
    <li><b>Debris.</b> Even a successful intercept drops fragments; several casualties (Arad 2024, Jericho 2024, Eilat 2026) were from debris.</li>
    <li><b>Stockpiles.</b> Interceptors are expensive and slow to build; reports in 2025 and 2026 described pressure on Arrow and THAAD inventories.</li>
  </ul>

  <h3>Intelligence disciplines (“X-INT”) shown in the feed</h3>
  <table><tr><th>Discipline</th><th>Role in these exchanges</th></tr>${disc}</table>

  <h3>Weapons</h3>
  <table><tr><th>Weapon</th><th>User</th><th>Range</th><th>Notes</th><th>Source</th></tr>${weapons}</table>

  <h3>Interceptor layers</h3>
  <table><tr><th>System</th><th>Operator</th><th>Layer</th><th>Altitude band (approx.)</th><th>Source</th></tr>${ints}</table>

  <h3>Sensors (positions and coverage schematic)</h3>
  <table><tr><th>Sensor</th><th>Discipline</th><th>Notes</th><th>Source</th></tr>${sensors}</table>

  <h3>Rounds</h3>
  <ul>${ROUNDS.map((r) => `<li><b>${esc(r.title)}</b> (${esc(r.dates)}) — ${esc(r.summary)}</li>`).join('')}</ul>

  <h3>Sources</h3>
  <p>Iranian and Israeli official figures are claims made in wartime; independent analysts and satellite imagery sometimes disagree with them.
  The 2026 round relies mainly on press reports gathered on Wikipedia and should be read with particular care.</p>
  <ul>${sources}</ul>
  <p class="src">Built for education. No live data. Coastlines: Natural Earth via world-atlas. Map icons: @icons (Valentin Fossati), Game Icons (GameIcons, CC BY 3.0), Lucide (ISC), Humbleicons (Jiří Zralý, MIT), Kubai Two-tone (Kubai087), UIX Icons (MD Rakib Shekh) — see assets/icons/CREDITS.md.</p>`;
}
