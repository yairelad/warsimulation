# Iran ⇄ Israel missile exchanges, 2024–2026 — educational simulation

A local web app that replays four rounds of the Iran–Israel exchanges on a 3D globe and a zoomable map,
built from public reporting:

| Round | Dates | Contents |
|---|---|---|
| April 2024 | 13–19 Apr 2024 | “True Promise” I: drones, cruise and ballistic missiles; Israel's Isfahan strike |
| October 2024 | 1–26 Oct 2024 | “True Promise” II: ≈180–200 ballistic missiles; Israel's three-wave response |
| June 2025 | 13–24 Jun 2025 | Twelve-Day War, US “Midnight Hammer”, Al Udeid |
| 2026 | 28 Feb – 8 Apr 2026, renewed 7 Jun | Israel, Gulf states, Turkey, Diego Garcia; cluster warheads |

## Run

Double-click `start.cmd`, or:

```powershell
node server.mjs
```

Then open http://localhost:8642/. Everything (d3, coastlines) is in `vendor/`, so it works offline.
ES modules need the local server; opening `index.html` directly from disk will not work.

## What you can do

- Play, pause, jump to the next wave, change pace (Auto slows down while ballistic missiles fly).
- **Timeline per round**: lanes for Iranian fire, Israeli/US strikes and intelligence events, with real dates (Israel time).
  Scroll to zoom (down to minutes), drag to pan, click to jump; hover for details; “Zoom to current wave”, “Whole round”, “Follow playhead”.
- **Map and globe**: glide between Region / Israel / Iran / Gulf in either view; scroll, double-click or +/− to zoom (map down to street-level scale,
  globe down to a single country with detailed coastlines); drag to pan or rotate. Switching globe ↔ map keeps the same place in view.
- Find a place or sensor by name; click a site, sensor, satellite, missile or wave for details, “Zoom here”, or “Follow” a missile with the camera.
- Hovering a site or wave highlights its tracks and dims the rest; the Measure tool (M) gives great-circle distance and flight times
  for a ballistic missile, cruise missile and drone. Cursor coordinates and a scale bar are shown on the map.
- Keyboard: Space play/pause · ←/→ step a minute (Shift: an hour) · +/− zoom · 0 fit · M measure · F follow · Esc clear.
- Turn layers on and off: reported sites, radars & infrared detection, satellites (Ofek-type and commercial imaging, GEO infrared),
  schematic defended areas, interceptors, launch areas.
- Click a site, sensor, satellite or missile for details: what was reported, sources, coverage, and why hits happen inside defended areas.
- The X-INT feed shows the intelligence and sensor side (infrared, radar, SIGINT, ELINT, imagery, HUMINT, open sources) and can be filtered.
- The altitude profile shows ballistic missiles in flight against the interceptor layers.

## Honesty rules (from the design spec)

- Reported figures carry a source and a label: reported, disputed or illustrative. A figure with no public value shows “Not published”.
- Individual tracks are illustrative: they are generated so each wave adds up to the reported totals.
- Impact sites are city-level and only where publicly reported. Sensor coverage and interceptor positions are schematic. No gap analysis.
- The 2026 round relies mostly on press reports collected on Wikipedia.

## Layout

- `data/rounds/*.js` one file per round · `data/systems.js` weapons, interceptors, sensors, places · `data/sources.js`
- `js/sim.js` pure simulation (tracks, state at time t, tallies, detections, satellite passes)
- `js/render.js` canvas renderer (globe + map, altitude profile) · `js/timeline.js` zoomable timeline · `js/main.js` UI · `js/guide.js` Guide & sources
- `test/` run with `npm test` (Node's built-in runner)

## Host it on Render (Static Site)

No build step is needed: the site is plain files, and `vendor/` carries d3 and the coastlines.

1. Put this folder in a GitHub (or GitLab) repository and push it.
2. In Render: **New + → Blueprint**, pick the repository. `render.yaml` creates a Static Site with
   build command `npm test` and publish directory `.`.
   To set it up by hand instead: **New + → Static Site**, same repo, Build Command `npm test` (or leave empty), Publish Directory `.`.
3. Each push to the branch redeploys. The site is served at `https://<name>.onrender.com/`.

All paths are relative, so it also works under a sub-path or on any other static host (GitHub Pages, Netlify, Cloudflare Pages).
