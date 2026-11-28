# Electric Kart audio

Audio is original Web Audio synthesis authored for Apex Bite (`src/audio/kart-audio.ts`) with zero runtime node allocations during driving updates, resets, mode switches, or Barrier contacts. No external sound samples or third-party recordings are bundled.

## Iteration 6 warehouse & electric powertrain architecture

- **Procedural indoor concrete-hall reverb**: Built once at initialization inside `buildGraph(ctx)` using a deterministic seeded stereo impulse response (`0.85 s` concrete early reflections + damped diffuse warehouse tail) powering a `ConvolverNode` (`dryBus` + low-pass-filtered `wetSend`, gracefully guarded if `createConvolver` is unavailable).
- **Multi-layer electric OTL powertrain & braking**: Combines fundamental motor tone (`sine`), warm stator harmonic (`triangle`), inverter PWM switching whine (`sine`), toothed drive belt texture (`bandpass` noise), off-throttle regenerative braking pitch sweep (active while rolling forward off-throttle), and hydraulic brake rotor hiss scaled by `brakeInput * rolling` (Reverse keeps positive finite pitch from `Math.abs(speedMps)`).
- **Modulated tire scrub & hollow HDPE Barrier acoustics**: Dual-band tire scrub (low concrete rumble + mid/high rubber scrub subtly modulated by an internal LFO) plus high-slip squeal; resonant hollow HDPE plastic Barrier impact thud (pre-allocated body oscillator + burst envelope triggered once per `barrierContactCount` increment) and continuous hollow wall-rubbing texture while scraping a Barrier.
- **Lifecycle safety**: One lazy `AudioContext` starts only on explicit user gesture (**Sound: Enable**). Mute, `0%` volume, pause, window blur, hidden visibility, open dialogs, Time Trial `'Finished'`, resets, and idempotent double `dispose()` silence output cleanly.

## Verification — 2026-11-28

- **Unit suite** (`tests/kart-audio.test.ts`): `7/7` tests pass against a deterministic mock `AudioContext`, confirming `ConvolverNode` IR creation, zero additional node allocations across 120 updates / 25 resets / mode switches / Barrier contacts, distinct regen / rotor hiss / scrub / reverse responses, one-shot Barrier impact suppression, and clean disposal.
- **Browser harness** (`tests/browser/kart-audio.html`, Chrome `158.0.8127.89`, evidence in `docs/iteration-6-review/final-kart-audio-check.json`):
  - Before gesture: `Off`, RMS `0`
  - Activated electric motor (`35%`): `Running`, RMS `0.045176`
  - `10%` vs `50%` volume: RMS `0.01242` vs `0.069664`
  - `Muted` & `Paused`: RMS `0` (`Unmuted` `0.066984`, `Resumed` `0.068109`)
  - Reverse recovery & after `25` resets: `Running`, RMS `0.05157`
  - Barrier contact & `50×` repeated snapshot observation: contact count remained `1`, RMS `0.052814`
  - Double `dispose()`: `Closed`, RMS `0`, `0` browser errors.
