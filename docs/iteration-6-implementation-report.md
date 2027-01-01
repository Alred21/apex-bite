# Iteration 6 Implementation Report

**Target:** GRID Legends-inspired visual, biomechanical, arena, camera, HUD, and audio realism over unchanged `kart-v2` simulation physics ([Specification #50](https://github.com/Alred21/apex-bite/issues/50), [ADR-0006](adr/0006-glb-pbr-real-kinematics-pipeline.md))
**Branch:** `feat/iteration-6` (Draft PR `#62` -> `main`)

---

## 1. Delivered Slices (`#51`–`#61`)

| Ticket | Slice | Key Deliverables |
| --- | --- | --- |
| `#51` | Asset Preloader & Ghost Parity | `src/render/assets.ts` startup preloading + synchronous unit fallback, `#boot-loader`, independent per-instance Ghost Kart materials |
| `#52` | OTL Superleggero Kart & Rigid Kinematics | Blender 5.2 `otl-superleggero.glb` + 8 PBR maps, `src/render/kinematics.ts` exact circle-sphere `solveSteeringFourBar`, live drivetrain/pedals/LED |
| `#53` | Articulated Driver & 2-Bone IK | Sculpted Nomex suit/helmet/gloves/boots (`4` driver PBR maps), `src/render/driver.ts` 2-bone arm & leg IK, apex helmet yaw, torso lean |
| `#54` | Seamless Barriers & Track Surface | `src/render/barriers.ts` spline-mitered Protex HDPE Barriers, `src/render/skid-marks.ts` continuous ribbons, rubbered-in track shader & `7` venue PBR maps |
| `#55` | Indoor Arena, Gantry, Pit Bay & Marshals | `tools/build-venue-props.py` -> `venue-props.glb`, `src/render/arena-layout.ts`, live 5-pod gantry + scoreboard, pit charging bay + 3 parked Karts, T1/T3/T8/T10 marshal LEDs |
| `#56` | Midpoint Visual & Zero-Overlap Gate | `docs/iteration-6-review/midpoint-review.md`, 20-state BVH audit + 5 Cycles close-up fixes (flush suit stripes, curved helmet lip, smooth joints/knee pads, clean inner sidepods, crisp nose tip, grommeted HV cables) |
| `#57` | GRID Legends IBL, Clearcoat, AO, Bloom & FX | `src/render/environment.ts` HDR indoor PMREM, clearcoat PBR, 5 grounded contact AO decals (omitted on Ghosts), `High`-tier `SelectiveBloomPipeline` & `128`-particle `KartParticleSystem` |
| `#58` | Immersion-Tuned Cameras & Visor Periphery | `src/simulation/camera.ts` speed-gated Helmet Cam look-to-apex & micro-vibration, Chase Cam yaw-lag within `< 0.15 m` / `< π/90`, optional default-off `src/ui/helmet-visor.ts` |
| `#59` | Motorsport HUD Restyle & `[H]` Minimal Mode | Sleek low-profile GRID carbon-glass HUD (`src/styles.css`, `src/ui/hud.ts`), `PB`/`REFERENCE` spacing fix, `[H]` toggle (`src/ui/driver-controls.ts`) without interrupting inputs |
| `#60` | Warehouse Audio & Electric Kart Synthesis | `src/audio/kart-audio.ts` 0.85 s concrete-hall `ConvolverNode` reverb, PWM whine/belt/regen/rotor hiss, LFO tire scrub, hollow HDPE Barrier impact & rub |
| `#61` | Integrated Verification, QA & Docs | Full typecheck, 30 unit suites, 8 browser QA checks, `Balanced` & `High` ≥ 60 FPS benchmarks, showcase captures, updated technical & license docs |

---

## 2. Physics & Simulation Integrity

Checked via `git diff --name-only main...HEAD -- src/simulation/`:
- **Only** `src/simulation/camera.ts` (presentation-only camera controller) was modified under `src/simulation/`.
- `kart-dynamics.ts`, `kart-world.ts`, `kart-parameters.ts`, `circuit.ts`, `barrier-geometry.ts`, `reference-lap.ts`, and `racing-line.ts` remain completely untouched.

---

## 3. Verification Summary

| Suite / Tool | Scope | Result |
| --- | --- | --- |
| `npm run typecheck` | Full TypeScript compilation (`tsc --noEmit`) | **PASS** |
| `npm test` | All **30** unit & integration test files (**141** tests) | **PASS** |
| `npm run build` & `venue-qa` Vite build | Production app + 6 QA entry bundles | **PASS** |
| `tools/audit-model-overlaps.py` (Blender 5.2) | 20 kinematic states (`steer × throttle × brake`) `BVHTree` check | **PASS** (`0` overlaps, `max_rod_err=1.67e-08 m`, `min_tire_gap=20.9 mm`, `X∈[-0.795, 0.870]`, `Y∈[-0.012, 0.875]`, `|Z|≤0.432`) |
| `steering-direction-check.mjs` | 6 Helmet/Chase steering/return/reverse pixel samples | **PASS** (`0` errors) |
| `ghost-model-check.mjs` | 4 both-camera Reference / PB Ghost parity cases | **PASS** (`outsideGhostPixels = 0`, `0` errors) |
| `ghost-overlap-check.mjs` | 16 both-camera Ghost overlap suppression cases | **PASS** (`0` errors) |
| `ghost-steering-check.mjs` | 2 both-camera Ghost replay steering comparisons | **PASS** (`0` errors) |
| `hud-layout-check.mjs` | 1440×900 / 1280×800 Helmet & Chase bounds + `[H]` Minimal toggle | **PASS** (`0` errors) |
| `controls-check.mjs` | 31 remapping, alias, dialog focus & reverse checks | **PASS** (`0` errors) |
| `tests/browser/kart-audio.html` | Gesture start, 10%/50% RMS, mute/pause, reverse, 25 resets, Barrier impact, 2× dispose | **PASS** (`0` errors, [`final-kart-audio-check.json`](./iteration-6-review/final-kart-audio-check.json)) |

---

## 4. Warmed 60 FPS Production Benchmarks (`2026-11-28`)

Measured in Chrome `158.0.8127.89` (`ANGLE Metal: Apple M5 Pro`) at `1920 × 936`, `devicePixelRatio: 2`, with Full Racing Line, Both separated Ghost Karts visible, and active Web Audio (`docs/iteration-6-review/integration-separated.json` & `final-high-performance.json`):

| Quality | Camera View | Average FPS | Median / p95 / p99 (ms) | Frames > 25 ms |
| --- | --- | ---: | --- | ---: |
| Balanced (default) | Chase Cam | **118.26** | 8.30 / 9.10 / 16.60 | 0 |
| Balanced (default) | Helmet Cam | **115.81** | 8.30 / 9.30 / 16.70 | 0 |
| High (`2048²` shadows + Bloom) | Chase Cam | **105.62** | 8.30 / 16.70 / 17.30 | 0 |
| High (`2048²` shadows + Bloom) | Helmet Cam | **111.36** | 8.30 / 16.60 / 16.80 | 0 |

---

## 5. Showcase Evidence (`docs/iteration-6-review/`)

- [`final-chase-high.png`](./iteration-6-review/final-chase-high.png) — High quality Chase Cam with both separated Ghost Karts & HDR indoor arena reflections
- [`final-helmet-high.png`](./iteration-6-review/final-helmet-high.png) — High quality Helmet Cam cockpit view
- [`final-helmet-visor.png`](./iteration-6-review/final-helmet-visor.png) — High quality Helmet Cam with optional visor periphery overlay enabled
- [`final-minimal-hud.png`](./iteration-6-review/final-minimal-hud.png) — `[H]` Minimal driving HUD mode
- [`final-gantry-bloom-high.png`](./iteration-6-review/final-gantry-bloom-high.png) — Start/Finish truss gantry, pit charging bay, & selective HDR bloom
- [`final-chase-performance.png`](./iteration-6-review/final-chase-performance.png) — Performance tier preserving grounded contact AO decals
