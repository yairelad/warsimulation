# Israel–Iran Missile War Simulation Implementation Plan

> Executed natively in the authoring session. No git repository, so no commit steps.

**Goal:** A local web app that replays four rounds of Iran–Israel missile exchanges on a globe and a map.

**Architecture:** Static ES modules. Pure simulation functions over per-round data; one canvas renderer that
switches D3 projection between globe (orthographic) and map (mercator).

**Tech Stack:** HTML/CSS, vanilla JS, d3-geo and topojson-client (vendored), world-atlas coastlines, `node --test`, a small Node static server.

**Spec:** ../specs/2026-12-13-iran-israel-simulation-design.md

## Global Constraints
- Four rounds kept separate: `2024-04`, `2024-10`, `2025-06`, `2026`.
- Every figure has `source` ids and a confidence: `reported | disputed | illustrative`.
- Impact sites: city level, publicly reported only. Sensor coverage schematic, no gap analysis.
- Runs offline after setup.

## Review Focus
1. Scrubbing backwards shows the earlier state, with no leftover intercepts (sim is a pure function of t).
2. Switching rounds mid-playback resets clock, selection and tracks.
3. Points on the far side of the globe are hidden and not clickable.
4. A figure with no public value shows "not published", never 0.
5. Narrow window: panels stack, canvas stays usable.

## Task 1: Data
**Files:** `data/rounds/{2024-04,2024-10,2025-06,2026}.js`, `data/systems.js`, `data/sources.js`, `test/data.test.js`
**Produces:** round `{id,title,dates,summary,stats:[{label,value|null,confidence,source[]}],waves:[{id,t,label,origin,target,weapon,count,shown,intercept:{[interceptorId]:n},impacts:n}],sites:[{id,name,lat,lon,wave,what,confidence,source[]}],events:[{t,text,source[]}]}`; `t` = minutes from round start.
**Tests:** every source id resolves; every weapon/interceptor/origin id resolves; intercepted+impacts <= shown; lat/lon in range; events and waves sorted by t.

## Task 2: Simulation
**Files:** `js/sim.js`, `test/sim.test.js`
**Produces:** `buildTracks(round, systems) -> Track[]` (deterministic); `trackState(track, t) -> {phase:'pending'|'boost'|'midcourse'|'terminal'|'intercepted'|'impact'|'fell', progress, pos:[lon,lat], altKm}`; `tally(tracks, t) -> {launched,inFlight,intercepted,impacted}`; `detections(track, sensors, t) -> sensorId[]`.
**Tests:** determinism; same t gives same state after seeking later then back; altitude 0 at both ends; tally sums; intercept freezes position.

## Task 3: Rendering and UI
**Files:** `index.html`, `css/app.css`, `js/render.js`, `js/ui.js`, `js/main.js`, `server.mjs`, `start.cmd`, `README.md`
**Consumes:** Task 1 data, Task 2 functions.
**Produces:** `createRenderer(canvas, world) -> {draw(scene), setView('globe'|'map'), pick(x,y) -> {kind,id}|null}`.
**Verify:** `node --test` passes; in the browser, each of four rounds plays, scrubs, switches view, with no console errors; screenshot at desktop and mobile widths.
