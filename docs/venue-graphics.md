# Indoor venue and graphics

Iteration 6 upgrades the K1 Speed Toronto indoor Circuit venue with UV-mapped `.glb` prop geometry, locally baked `1024 × 1024` PBR texture maps, seamless spline-mitered Protex HDPE Barriers, continuous dual rear-tire skid ribbons, an enclosed arena shell (start/finish steel truss gantry with live five-pod LED light tree and timing scoreboard, three-bay pit/staging apron with charging stanchions and parked driverless Karts, spectator mezzanine with safety glass, roof trusses, HVAC ducts, corner tire stacks, infield drain grates, and live Turn 1/3/8/10 LED corner marshal panels), custom HDR indoor-arena image-based lighting (`createIndoorArenaEnvironment` in `src/render/environment.ts`, replacing `RoomEnvironment`), clearcoat PBR surfaces, grounded contact ambient occlusion decals across all quality tiers, and `High`-tier selective HDR bloom + pooled rubber scrub / Barrier graze particles (`src/render/effects.ts`).

All arena structures, props, and Barriers remain strictly outside the drivable Circuit corridor and leave `kart-v2` simulation dimensions, Turn geometry, Barrier collision chords, physics, and recorded timing completely unchanged. No third-party CDN or external runtime requests are made.

## Quality choices

| Setting | Pixel-ratio cap | Dynamic shadows | Decorative props & particles | Post-processing |
| --- | ---: | --- | --- | --- |
| Performance | 1 | Off | Hidden / disabled (contact AO kept) | None |
| Balanced (default) | 1.25 | 1024 × 1024 | Enabled (`128`-particle pool) | None |
| High | 2 | 2048 × 2048 | Enabled (`128`-particle pool) | Selective `UnrealBloomPass` (`threshold: 1.05`) + `OutputPass` |

Barriers (`src/render/barriers.ts`) build seamless spline-mitered Protex HDPE modules aligned to `circuit.samples` with alternating red/white bodies, flush black rubber rub-rails, vertical interlock pins, and outer shock-mount brackets. Track surface shader extensions (`src/render/materials.ts`) render rubbered-in Racing Line groove polish and contraction joints. Lighting (`src/render/scene.ts`, `src/render/venue.ts`) configures `ACESFilmicToneMapping` (`exposure: 1.06`) with cool-white linear overhead LED strip banks in the PMREM IBL (`src/render/environment.ts`) and HDR emissive intensity (`>= 1.35`) restricted to lit start pods, marshal LEDs, high-bay fixtures, and braking/reversing Kart tail LEDs so non-emissive bodywork never blooms.

## Local production evidence — 2026-11-28 (Iteration 6 Integrated)

Hardware: Apple M5 Pro (`ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)`). Browser: Chrome `158.0.8127.89`. Viewport: `1920 × 936` CSS pixels, `devicePixelRatio: 2`. Scenario: `tests/browser/recovery.html` with Full Racing Line, Both separated Ghost Karts visible (`Reference Lap` and earned `Personal Best`), active Web Audio, ~4 s warmup, and `600` measured `requestAnimationFrame` frames per view (recorded in `docs/iteration-6-review/integration-separated.json` and `docs/iteration-6-review/final-high-performance.json`):

| Quality | View | Average FPS | Median / p95 / p99 frame interval (ms) | Frames > 25 ms | Scene / Post status |
| --- | --- | ---: | --- | ---: | --- |
| Balanced | Chase Cam | 118.26 | 8.30 / 9.10 / 16.60 | 0 | Direct render (`1,480–1,484` draw calls, `~528,996` tris, `1024²` shadows) |
| Balanced | Helmet Cam | 115.81 | 8.30 / 9.30 / 16.70 | 0 | Direct render (`1,315–1,319` draw calls, `~503,874` tris, `1024²` shadows) |
| High | Chase Cam | 105.62 | 8.30 / 16.70 / 17.30 | 0 | `EffectComposer` + `UnrealBloomPass` + `OutputPass` (`2048²` shadows, DPR 2)* |
| High | Helmet Cam | 111.36 | 8.30 / 16.60 / 16.80 | 0 | `EffectComposer` + `UnrealBloomPass` + `OutputPass` (`2048²` shadows, DPR 2)* |

*\*Note: On `High`, `renderer.info.render` resets on each composer pass so `getDiagnostics().calls` (`1`) reflects only the final `OutputPass` quad; scene geometry matches `Balanced` plus the bloom/output passes.*
