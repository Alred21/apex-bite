import { MAX_STEER_ANGLE_RAD } from './kart-parameters';
import { barrierImpactSeverity } from './kart-world';
import type { CameraMode, CameraSettings, CameraState, KartState } from './types';

export const HELMET_CAM_EYE_HEIGHT_METERS = 0.75;

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

function clampRange(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Camera settings and pose are presentation state, never an input to dynamics. */
export function createCameraPresentation() {
  let settings: CameraSettings = { fieldOfViewDegrees: 64, motionStrength: 0.35 };
  let longitudinal = 0;
  let lateral = 0;
  let impact = 0;
  let lookToApex = 0;
  let chaseYawLag = 0;
  let vibPhase = 0;
  let vibActive = false;
  let lastContactCount = 0;

  function reset(kart: KartState): void {
    longitudinal = lateral = impact = lookToApex = chaseYawLag = vibPhase = 0;
    vibActive = false;
    lastContactCount = kart.barrierContactCount;
  }

  function step(kart: KartState, dt: number): void {
    const blend = 1 - Math.exp(-dt / 0.18);
    longitudinal += (clampUnit(kart.forwardAccelMps2 / 8) - longitudinal) * blend;
    lateral += (clampUnit(kart.lateralAccelMps2 / 10) - lateral) * blend;
    const lookAlpha = 1 - Math.exp(-dt / 0.16);
    const speedGate = clampRange((Math.abs(kart.speedMps) - 0.6) / 3.0, 0, 1);
    const targetLookToApex =
      clampUnit(
        0.65 * (kart.steerAngleRad / MAX_STEER_ANGLE_RAD) +
          0.35 * clampUnit(kart.yawRateRadPerSecond / 2.2),
      ) * speedGate;
    lookToApex += (targetLookToApex - lookToApex) * lookAlpha;
    const lagAlpha = 1 - Math.exp(-dt / 0.24);
    chaseYawLag += (clampUnit(kart.yawRateRadPerSecond / 2.6) - chaseYawLag) * lagAlpha;
    if (dt > 0) {
      vibPhase = (vibPhase + dt * (28 + Math.abs(kart.speedMps) * 2.2)) % (Math.PI * 2);
      vibActive = true;
    }
    // One short displacement per new contact, scaled by normal impact severity.
    impact *= Math.exp(-dt / 0.1);
    if (kart.barrierContactCount > lastContactCount) {
      const normalSeverity = barrierImpactSeverity(kart.barrierImpactSpeedMps);
      impact = Math.min(1, Math.max(normalSeverity, Math.abs(kart.forwardAccelMps2) / 20));
    }
    lastContactCount = kart.barrierContactCount;
  }

  function setSettings(next: Partial<CameraSettings>): void {
    if (Number.isFinite(next.fieldOfViewDegrees)) {
      settings.fieldOfViewDegrees = Math.max(50, Math.min(90, next.fieldOfViewDegrees!));
    }
    if (Number.isFinite(next.motionStrength)) {
      settings.motionStrength = Math.max(0, Math.min(1, next.motionStrength!));
    }
  }

  function getState(kart: KartState, mode: CameraMode): CameraState {
    const forwardX = Math.cos(kart.headingRad);
    const forwardZ = Math.sin(kart.headingRad);
    const helmet = mode === 'Helmet Cam';
    const strength = settings.motionStrength;
    const vibGate =
      helmet && vibActive
        ? clampRange((Math.abs(kart.speedMps) - 0.8) / 10.0, 0, 1) *
          (1 + Math.min(1, Math.max(kart.axleScrub, kart.slipRatio)) * 1.35) *
          strength
        : 0;
    const vibY = Math.sin(vibPhase) * 0.0018 * vibGate;
    const vibLat = Math.cos(vibPhase * 1.7) * 0.0011 * vibGate;
    const vibRoll = Math.sin(vibPhase * 1.3) * 0.0016 * vibGate;
    const eyeDistance = (helmet ? -0.27 : -4.2) - longitudinal * strength * (helmet ? 0.016 : 0.065);
    const lookDistance = helmet ? 4.27 : 3.5;
    const sideOffset = -lateral * strength * (helmet ? 0.016 : 0.04) + vibLat;
    const lagAngle = helmet ? 0 : -chaseYawLag * 0.018 * strength;
    const camAngle = kart.headingRad + lagAngle;
    const camForwardX = helmet ? forwardX : Math.cos(camAngle);
    const camForwardZ = helmet ? forwardZ : Math.sin(camAngle);
    const position = {
      x: kart.position.x + camForwardX * eyeDistance - camForwardZ * sideOffset,
      y: (helmet ? HELMET_CAM_EYE_HEIGHT_METERS : 2.1) + impact * strength * 0.012 + vibY,
      z: kart.position.z + camForwardZ * eyeDistance + camForwardX * sideOffset,
    };
    const yawShift = helmet ? lookToApex * 0.095 * strength : 0;
    const lookForwardX = Math.cos(kart.headingRad + yawShift);
    const lookForwardZ = Math.sin(kart.headingRad + yawShift);
    return {
      mode,
      settings: { ...settings },
      rollRad: (-lateral * strength * (helmet ? 0.018 : 0.009) + vibRoll) || 0,
      position,
      // A reclined seated-eye sightline includes hands and F1 rim in the lower frame.
      lookAt: helmet
        ? {
            x: position.x + lookForwardX * lookDistance,
            y: -0.44 + longitudinal * strength * 0.12,
            z: position.z + lookForwardZ * lookDistance,
          }
        : {
            x: kart.position.x + forwardX * lookDistance,
            y: 0.4 + longitudinal * strength * 0.12,
            z: kart.position.z + forwardZ * lookDistance,
          },
    };
  }
  return { getState, setSettings, step, reset };
}
