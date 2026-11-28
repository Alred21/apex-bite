# Electric rental Kart presentation

Iteration 6 replaces procedural Three.js primitive batches with a UV-unwrapped, studio-grade K1 Speed OTL Superleggero Kart and articulated driver authored in Blender 5.2 (`tools/build-kart-model.py` -> `assets/otl-superleggero.blend` -> `public/models/otl-superleggero.glb`), driven by exact rigid kinematics in `src/render/kinematics.ts`, `src/render/kart.ts`, and `src/render/driver.ts`, and preloaded cleanly at boot via `src/render/assets.ts`. Headless Node unit tests retain a synchronous fallback rig inside `src/render/kart.ts` with identical calibrated joint/wheel bounds.

## True physical mechanical movement & zero-overlap rig

- **Steering & front suspension geometry**: A continuous 1-piece steering column, upper U-joint, and lower Pitman arm drive rigid fixed-length tie rods (`solveSteeringFourBar`, exact circle-sphere intersection with unit scale `[1, 1, 1]`) attached to tilted kingpin knuckles (`10°` caster, `7°` KPI) carrying staggered `112 mm` front and `156 mm` rear indoor slicks.
- **Drivetrain & pedals**: The rear live axle, ventilated brake rotor, toothed rear sprocket, and motor pinion spin smoothly with wheel distance while `Kart_Drive_Belt` scrolls its toothed UV cleanly. Coaxial brake pushrod and throttle TPS linkages track live pedal travel (`-0.24 rad`).
- **Articulated driver**: Nomex suit, molded rib protector, anchored 4-point harness, gloves, and karting boots driven by `solveTwoBoneIK` arms/wrists gripped to the F1 steering yoke and pedal-tracking boots, plus subtle lateral-G torso lean and look-to-apex helmet yaw (head/helmet hidden automatically in `Helmet Cam`, fully visible in `Chase Cam` and Ghost Karts).
- **Clearcoat PBR & Grounded Contact AO**: Livery paint (`ApexBite_Livery`), pearl-white helmet, iridium visor, and `Molded_Carbon` use indoor-tuned clearcoat `MeshPhysicalMaterial` (`src/render/kart.ts`). Five grounded contact AO ovals (`Kart_Contact_AO_*`) sit cleanly under the chassis and all four wheels (with front decals tracking Ackermann steer yaw) across all quality tiers.
- **Ghost Kart parity & strict isolation**: Both Gold (`Reference Lap`, `#facc15`) and Emerald (`Personal Best`, `#22c55e`) Ghost Karts clone the shared GLB geometry with independent materials (`{ isGhost: true }`), omitting shadows, contact AO decals, and particles and keeping emissive intensity `<= 0.15` (`outsideGhostPixels === 0` in `ghost-model-check.mjs`).

## Verification & audit summary

- **Blender `BVHTree` 20-state overlap audit** (`tools/audit-model-overlaps.py`): Evaluates 5 steering angles (`-0.46..+0.46 rad`) × 2 throttle × 2 brake inputs -> **0** static/dynamic or dynamic/dynamic overlaps, max tie-rod length error `1.67e-08 m`, min tire-to-bodywork clearance `20.9 mm`, strict envelope `X ∈ [-0.795, 0.870]`, `Y ∈ [-0.012, 0.875]`, `|Z| <= 0.432`.
- **Browser verification**: `tests/browser/steering-direction-check.mjs`, `ghost-model-check.mjs`, `ghost-overlap-check.mjs`, and `ghost-steering-check.mjs` all pass across `Chase Cam` and `Helmet Cam` with `0` console/page errors.
