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

- **The map / globe fills the window.** The Round panel (left), the Intel panel (right) and the timeline dock float over it and
  slide away ([ and ] or the ☰ buttons, T for the timeline); the camera always centres on the part of the map you can see.
- Play, pause, jump to the next wave, change pace (Auto slows down while ballistic missiles fly).
- **Phones (≤ 760 px wide)** get a simpler layout: full-screen map, a compact play bar with a time scrubber
  (coloured ticks mark the waves), and one bottom sheet with Now / Waves / Feed / Round tabs that you drag or tap to resize.
  Tap a missile, site or radar to see it in the Now tab; pinch to zoom. The camera flies to each new wave by default.
- When a new wave starts during playback a card pops up with “Show on map” and “Details”. Layers ▾ → “Camera flies to each
  new wave” turns automatic camera moves on or off.
- **Map icons**: missiles (turned to face their direction of travel), drones, aircraft, launchers, radar stations and ships.
  They are drawn once into small cached bitmaps, so frames stay at about 2 ms with 85 missiles in the air. Credits: `assets/icons/CREDITS.md`.
- On phones, touching the map tucks the bottom sheet away and closes the Layers menu.
- Click a kill-chain row (e.g. Intercepted, Impacts, In flight) or an interceptor in “Kills by layer” to highlight just those tracks.
- **Timeline per round**: lanes for Iranian fire, Israeli/US strikes and intelligence events, with real dates (Israel time).
  Scroll to zoom (down to minutes), drag to pan, click to jump; hover for details; “Zoom to current wave”, “Whole round”, “Follow playhead”.
- **Map and globe**: glide between Region / Israel / Iran / Gulf in either view; scroll, +/− or double-click empty map to zoom toward a point
  (map down to street-level scale, globe down to a single country with detailed coastlines). Drag to pan; the globe keeps spinning
  briefly after a flick, and ↻ (R) spins it. Switching globe ↔ map (G) keeps the same place in view.
- **Hover anything** for a quick card: a missile shows its weapon, launch area → target area, phase, altitude and time since launch.
  The hovered or selected missile's whole route is drawn (dashed ahead of it) and other tracks dim.
- **Click** a missile, impact mark, site or radar for details; **double-click** a missile to follow it with the camera, or a site to zoom to it.
- Each wave in the list has a live bar of how its drawn tracks ended (intercepted / impact / not engaged / failed).
- Find a place or radar by name; the Measure tool (M) gives great-circle distance and flight times for a ballistic missile,
  cruise missile and drone. Cursor coordinates and a scale bar are shown.
- Keyboard: Space play/pause · ←/→ step a minute (Shift: an hour) · N next wave · G globe/map · +/− zoom · 0 reset area · R spin ·
  M measure · F follow · P altitude profile · T timeline · [ ] panels · 1–4 rounds · Esc clear.
- Layers (Layers ▾): reported sites, radars (schematic sectors), defended areas, interceptors, launch areas, intercept/miss marks, labels.
- The X-INT feed shows the sensor and intelligence side (radar, SIGINT, ELINT, imagery, HUMINT, open sources) and can be filtered.
- The altitude profile (P) shows ballistic missiles in flight against the interceptor layers.
- Rendering is tuned to stay smooth: coastlines are cached and only re-projected when the camera moves, flat-map panning reuses the
  cached image, and the globe draws only the coastline near the visible area.

## Honesty rules (from the design spec)

- Reported figures carry a source and a label: reported, disputed or illustrative. A figure with no public value shows “Not published”.
- Individual tracks are illustrative: they are generated so each wave adds up to the reported totals.
- Impact sites are city-level and only where publicly reported. Sensor coverage and interceptor positions are schematic. No gap analysis.
- The 2026 round relies mostly on press reports collected on Wikipedia.

## Layout

- `data/rounds/*.js` one file per round · `data/systems.js` weapons, interceptors, sensors, places · `data/sources.js`
- `js/sim.js` pure simulation (tracks, state at time t, tallies, radar detections)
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
