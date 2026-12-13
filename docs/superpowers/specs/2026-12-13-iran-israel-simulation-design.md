# Israel–Iran missile war: educational simulation (design)

Approved in chat on 2026-12-13 ("all rounds and separate each round").

## Intent
Teach how the exchanges between Iran and Israel unfolded: what was fired, how it was
detected, how it was intercepted, and where impacts were publicly reported.

## Goals
- Four separate rounds, each with its own data, timeline and summary:
  April 2024, October 2024, June 2025, February–April 2026 (plus later flare-ups noted).
- A 3D globe for flight geometry and a zoomable 2D map for detail, sharing one clock.
- Play, pause, scrub, speed control.
- Layers: missile types, interceptor tiers, early-warning satellites, X-band and other
  radars, intelligence disciplines (SIGINT, IMINT, ...), reported impact sites.
- Every figure carries a source and a confidence label: reported, disputed or illustrative.

## Non-goals
Operational analysis, predictive modelling, combat gameplay, live data.

## Anti-goals and limits
- No presenting illustrative trajectories as recorded ones.
- Impact sites only at city level and only where publicly reported.
- Sensor coverage is schematic. No gap analysis, no evasion or saturation optimisation.

## Approaches
1. Static web app, vanilla ES modules, D3-geo on canvas for both globe and map,
   bundled coastline data. Runs offline, small, one projection swap between views. **Picked.**
2. CesiumJS 3D globe: prettier terrain, but large, needs tokens/online tiles.
3. three.js globe plus Leaflet map: two rendering stacks to keep in sync, needs online tiles.

## Parts
- `data/` one file per round, plus systems (missiles, interceptors, sensors) and sources.
- `js/sim.js` pure functions: given round data and time t, the state of every object.
- `js/render.js` globe and map drawing. `js/ui.js` controls and side panels.
- `test/` Node's built-in test runner over sim and data integrity.

## Left to the builder
Visual style, panel layout, how salvos are sampled into individual illustrative tracks.
