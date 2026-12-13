// Zoomable round timeline (SVG): wave bars by side, intelligence events, playhead.
// Scroll to zoom, drag to pan, click to jump.
const d3 = window.d3;

const LANES = [
  { key: 'IR', label: 'Iranian fire', y: 8 },
  { key: 'ILUS', label: 'Israeli / US strikes', y: 34 },
  { key: 'EV', label: 'Intel & events', y: 60 },
];
const LANE_H = 20, LEFT = 118, RIGHT = 12, AXIS_Y = 86, HEIGHT = 108;

export function startMs(round) { return Date.parse(round.startISO + ':00Z'); } // wall time stored as UTC
export const toDate = (round, t) => new Date(startMs(round) + t * 60000);

const fmtAxis = (d) => {
  const f = d.getUTCMinutes() ? '%H:%M' : d.getUTCHours() ? '%H:00' : '%-d %b';
  return d3.utcFormat(f)(d);
};

export function createTimeline(root, { disciplines, colors, onSeek, onWave, onHoverWave }) {
  root.innerHTML = `
    <div class="tlHead">
      <span class="tlTitle">Timeline</span>
      <span class="tlRange" aria-live="polite"></span>
      <span class="tlHint">scroll to zoom · drag to pan · click to jump</span>
      <span class="tlBtns">
        <button class="btn sm" data-a="wave">Zoom to current wave</button>
        <button class="btn sm" data-a="fit">Whole round</button>
        <label class="chk"><input type="checkbox" data-a="follow" checked> Follow playhead</label>
      </span>
    </div>
    <div class="tlBody"><svg class="tlSvg" height="${HEIGHT}"></svg><div class="tlTip" hidden></div></div>`;
  const svg = d3.select(root).select('svg');
  const tip = root.querySelector('.tlTip');
  const rangeEl = root.querySelector('.tlRange');
  let W = 600;
  let round = null, waves = [], events = [], t0 = 0, t1 = 1, curT = 0, follow = true, zt = d3.zoomIdentity, curWave = undefined, passed = -1;
  let x = d3.scaleUtc(), xz = x;

  const gLanes = svg.append('g');
  const gClip = svg.append('defs').append('clipPath').attr('id', 'tlclip').append('rect');
  const gPlot = svg.append('g').attr('clip-path', 'url(#tlclip)');
  const gGrid = gPlot.append('g');
  const gBars = gPlot.append('g');
  const gEv = gPlot.append('g');
  const gHead = gPlot.append('g').attr('class', 'tlPlayhead');
  const gAxis = svg.append('g').attr('class', 'tlAxis').attr('transform', `translate(0,${AXIS_Y})`);
  const zoomRect = svg.insert('rect', ':first-child').attr('fill', 'transparent');

  gHead.append('line').attr('y1', 0).attr('y2', AXIS_Y).attr('stroke', '#fff').attr('stroke-width', 1.5);
  gHead.append('path').attr('d', 'M-5,0 L5,0 L0,6 Z').attr('fill', '#fff');

  for (const l of LANES) {
    gLanes.append('rect').attr('x', LEFT).attr('y', l.y).attr('height', LANE_H).attr('class', 'lane').attr('fill', '#0f1821');
    gLanes.append('text').attr('x', LEFT - 8).attr('y', l.y + 14).attr('text-anchor', 'end').attr('class', 'laneLabel').text(l.label);
  }

  const zoom = d3.zoom().scaleExtent([1, 1]).on('zoom', (e) => {
    zt = e.transform; xz = zt.rescaleX(x); draw();
  });
  svg.call(zoom).on('dblclick.zoom', null);
  svg.on('click', (e) => {
    if (e.defaultPrevented) return;
    const [mx] = d3.pointer(e);
    if (mx < LEFT) return;
    const tgt = e.target.closest('[data-wave]');
    if (tgt) { onWave(tgt.getAttribute('data-wave')); return; }
    const ev = e.target.closest('[data-ev]');
    if (ev) { onSeek(events[+ev.getAttribute('data-ev')].t); return; }
    onSeek(dToT(xz.invert(mx)));
  });
  svg.on('mousemove', (e) => {
    const [mx, my] = d3.pointer(e, root.querySelector('.tlBody'));
    const w = e.target.closest('[data-wave]'), ev = e.target.closest('[data-ev]');
    let html = '';
    if (w) {
      const wv = waves.find((q) => q.id === w.getAttribute('data-wave'));
      html = `<b>${esc(wv.label)}</b><br>${esc(fmtDate(wv.t))} – ${esc(fmtDate(wv.end))}<br>${wv.count ? 'reported ' + esc(wv.count) + ' · ' : ''}${wv.shown} drawn`;
      onHoverWave(wv.id);
    } else {
      onHoverWave(null);
      if (ev) {
        const it = events[+ev.getAttribute('data-ev')];
        html = `<b style="color:${disciplines[it.tag].color}">${esc(disciplines[it.tag].name)}</b> · ${esc(fmtDate(it.t))}<br>${esc(it.text)}`;
      } else if (mx > LEFT) html = esc(fmtDate(dToT(xz.invert(d3.pointer(e)[0]))));
    }
    if (html) {
      tip.hidden = false; tip.innerHTML = html;
      tip.style.left = Math.min(mx + 12, W - 260) + 'px'; tip.style.top = my + 14 + 'px';
    } else tip.hidden = true;
  });
  svg.on('mouseleave', () => { tip.hidden = true; onHoverWave(null); });

  root.querySelector('.tlBtns').addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'fit') fit(true);
    if (a === 'wave') {
      const w = [...waves].reverse().find((q) => q.t <= curT + 0.01) || waves[0];
      if (w) zoomTo(w.t - Math.max(3, (w.end - w.t) * 0.15), w.end + Math.max(3, (w.end - w.t) * 0.15), true);
    }
  });
  root.querySelector('[data-a=follow]').addEventListener('change', (e) => { follow = e.target.checked; });

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tToD = (t) => toDate(round, t);
  const dToT = (d) => (d.getTime() - startMs(round)) / 60000;
  const fmtDate = (t) => d3.utcFormat('%-d %b %Y, %H:%M')(tToD(t));

  function layout() {
    W = Math.max(300, root.querySelector('.tlBody').clientWidth);
    svg.attr('width', W);
    x.range([LEFT, W - RIGHT]);
    gLanes.selectAll('.lane').attr('width', W - RIGHT - LEFT);
    gClip.attr('x', LEFT).attr('y', 0).attr('width', W - RIGHT - LEFT).attr('height', HEIGHT);
    zoomRect.attr('x', LEFT).attr('width', W - RIGHT - LEFT).attr('height', HEIGHT);
    zoom.extent([[LEFT, 0], [W - RIGHT, HEIGHT]]).translateExtent([[LEFT, 0], [W - RIGHT, HEIGHT]]);
    xz = zt.rescaleX(x);
  }

  function draw() {
    if (!round) return;
    const [d0, d1] = xz.domain();
    rangeEl.textContent = `${d3.utcFormat('%-d %b %Y %H:%M')(d0)} → ${d3.utcFormat('%-d %b %H:%M')(d1)}`;
    gAxis.call(d3.axisBottom(xz).ticks(Math.max(3, Math.floor((W - LEFT) / 95))).tickFormat(fmtAxis).tickSizeOuter(0));
    // day grid
    const days = d3.utcDay.range(d0, d1);
    gGrid.selectAll('line').data(days.length < 120 ? days : []).join('line')
      .attr('x1', (d) => xz(d)).attr('x2', (d) => xz(d)).attr('y1', 0).attr('y2', AXIS_Y).attr('stroke', 'rgba(255,255,255,0.06)');

    gBars.selectAll('g.bar').data(waves, (d) => d.id).join((en) => {
      const g = en.append('g').attr('class', 'bar').attr('data-wave', (d) => d.id);
      g.append('rect').attr('rx', 3);
      g.append('text').attr('class', 'barText');
      return g;
    }).each(function (d) {
      const xa = xz(tToD(d.t)), xb = Math.max(xa + 4, xz(tToD(d.end)));
      const y = d.side === 'IR' ? LANES[0].y : LANES[1].y;
      const g = d3.select(this);
      g.select('rect').attr('x', xa).attr('y', y + 2).attr('width', xb - xa).attr('height', LANE_H - 4)
        .attr('fill', d.side === 'IR' ? colors.IR : colors.IL).attr('fill-opacity', d.current ? 0.85 : 0.45)
        .attr('stroke', d.current ? '#fff' : 'none');
      const label = d.label;
      g.select('text').attr('x', xa + 5).attr('y', y + 14).text(xb - xa > label.length * 6 + 10 ? label : '');
    });

    gEv.selectAll('circle').data(events).join('circle').attr('data-ev', (d, i) => i)
      .attr('cx', (d) => xz(tToD(d.t))).attr('cy', LANES[2].y + LANE_H / 2).attr('r', 4)
      .attr('fill', (d) => disciplines[d.tag].color).attr('fill-opacity', (d) => (d.t <= curT ? 0.95 : 0.3))
      .attr('stroke', '#0b1118');
    gHead.attr('transform', `translate(${xz(tToD(curT))},0)`);
  }

  function zoomTo(a, b, animate) {
    const xa = x(tToD(a)), xb = x(tToD(b));
    const k = Math.max(1, Math.min(zoom.scaleExtent()[1], (W - RIGHT - LEFT) / Math.max(1, xb - xa)));
    const t = d3.zoomIdentity.translate(LEFT - k * xa, 0).scale(k);
    (animate ? svg.transition().duration(600) : svg).call(zoom.transform, t);
  }
  function fit(animate) { (animate ? svg.transition().duration(600) : svg).call(zoom.transform, d3.zoomIdentity); }

  new ResizeObserver(() => { if (root.offsetParent === null) return; layout(); draw(); }).observe(root.querySelector('.tlBody'));

  return {
    setRound(r, waveInfo, feed, a, b, t) {
      round = r; t0 = a; t1 = b; curT = t; curWave = undefined; passed = -1;
      waves = waveInfo; events = feed;
      x = d3.scaleUtc().domain([tToD(t0), tToD(t1)]);
      layout();
      zoom.scaleExtent([1, Math.max(2, (t1 - t0) / 4)]);
      zt = d3.zoomIdentity; svg.call(zoom.transform, zt);
      // long rounds open on the first days, short ones whole
      if (t1 - t0 > 3 * 1440) zoomTo(t0, Math.min(t1, t0 + 2 * 1440), false);
      draw();
    },
    /** Cheap per-frame update: moves the playhead; redraws bars/events only when something changed. */
    update(t, playing, currentWaveId) {
      if (!round) return;
      curT = t;
      if (currentWaveId !== curWave) {
        curWave = currentWaveId;
        for (const w of waves) w.current = w.id === currentWaveId;
        draw();
      }
      if (follow && playing) {
        const px = xz(tToD(t));
        if (px < LEFT || px > W - RIGHT - 10) {
          const k = zt.k;
          const target = LEFT + (W - RIGHT - LEFT) * 0.15;
          svg.call(zoom.transform, d3.zoomIdentity.translate(target - k * x(tToD(t)), 0).scale(k));
        }
      }
      let n = 0;
      for (const e of events) if (e.t <= t) n++;
      if (n !== passed) { passed = n; gEv.selectAll('circle').attr('fill-opacity', (d) => (d.t <= curT ? 0.95 : 0.3)); }
      gHead.attr('transform', `translate(${xz(tToD(curT))},0)`);
    },
    zoomTo,
  };
}
