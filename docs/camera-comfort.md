# View comfort

Helmet Cam and Chase Cam share vertical field of view (`50–90°`, default `64°`) and camera motion (`0–100%`, default `35%`) controls in **Driving and view settings**, alongside Keyboard steering sensitivity and an optional default-off **Helmet Cam visor periphery** toggle (`src/ui/helmet-visor.ts`, stored under `apex-bite:helmet-visor-overlay` independently of portable training records).

## Iteration 6 immersion enhancements within comfort bounds

- **Strict `0%` disable & comfort limits**: At `0%` camera motion (`motionStrength === 0`), all feedback (longitudinal/lateral offset, roll, look-to-apex yaw, Chase Cam yaw-lag, contact impulse, and micro-vibration) is strictly disabled. At `100%`, 3D camera displacement stays `< 0.15 m`, roll stays `< π/90`, and Barrier-contact vertical impulse decays cleanly without oscillating (`tests/camera-comfort.test.ts`, `10/10` passing).
- **Helmet Cam (`HELMET_CAM_EYE_HEIGHT_METERS = 0.75 m`)**:
  - **Bounded look-to-apex yaw**: Low-pass-filtered look yaw (`±0.095 rad` at `100%`) driven by steering & yaw rate, smoothly speed-gated (`0` below `0.6 m/s`) so stopped steering keeps the wheel centered.
  - **Speed & scrub-gated micro-vibration**: Subtle deterministic vibration scaled by speed, tire scrub (`max(axleScrub, slipRatio)`), and `motionStrength`, strictly `0` when stopped or at `0%`.
  - **Optional visor periphery overlay**: Subtle translucent peripheral brow/corner frame visible only in `Helmet Cam` when enabled, leaving `Chase Cam` and the lower-center steering wheel sightline completely clear.
- **Chase Cam dynamic yaw-lag**: Smooth `0.24 s` low-pass tail swing (`±0.018 rad` at `100%`) tracking cornering yaw rate while keeping total displacement strictly `< 0.15 m`.
- **Clean state isolation**: Switching cameras or calling `reset()` immediately clears all residual look-to-apex, yaw-lag, and vibration states. Camera presentation never feeds back into `kart-v2` physics, Ghost Karts, or training records.
