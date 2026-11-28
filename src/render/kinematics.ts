import * as THREE from 'three';
import { KART_DIMENSIONS, KART_WHEEL_GEOMETRY } from '../simulation/kart-parameters';

const DEG_TO_RAD = Math.PI / 180;

const STEERING_WHEEL_HUB_X = 0.185;
const STEERING_WHEEL_HUB_Y = 0.36;
const STEERING_WHEEL_TILT_RAD = 0.35;
const UPPER_SHAFT_LENGTH_METERS = 0.064;
const U_JOINT_X = STEERING_WHEEL_HUB_X + UPPER_SHAFT_LENGTH_METERS * Math.cos(STEERING_WHEEL_TILT_RAD);
const U_JOINT_Y = STEERING_WHEEL_HUB_Y + UPPER_SHAFT_LENGTH_METERS * Math.sin(STEERING_WHEEL_TILT_RAD);

/** Calibrated OTL Superleggero cockpit, steering 4-bar, drivetrain, and driver anchor configuration. */
export const OTL_RIG_CONFIG = {
  wheelbaseMeters: KART_DIMENSIONS.wheelbaseMeters,
  kingpinHalfTrackMeters: 0.185,
  frontTireHalfWidthMeters: 0.056, // 112 mm indoor front slick
  rearTireHalfWidthMeters: 0.078, // 156 mm indoor rear slick
  casterAngleRad: 10 * DEG_TO_RAD,
  kpiAngleRad: 7 * DEG_TO_RAD,
  rearGearRatio: 3.2,
  steeringWheelHub: {
    x: STEERING_WHEEL_HUB_X,
    y: STEERING_WHEEL_HUB_Y,
    z: 0.0,
    tiltRad: STEERING_WHEEL_TILT_RAD,
  },
  steeringUJointCenter: [U_JOINT_X, U_JOINT_Y, 0.0] as const,
  dashBinnacle: { x: 0.262, y: 0.483 },
  pitmanPivot: [0.458, 0.192, 0.0] as const,
  pitmanBallLocal: [0.004, -0.056, 0.014] as const,
  knuckleArmBallLocal: [-0.086, 0.044, -0.014] as const,
  pedalPivot: [0.428, 0.095, 0.075] as const,
  brakeMasterPistonTarget: [0.382, 0.124, -0.122] as const,
  throttleSensorPivot: [0.416, 0.124, 0.122] as const,
  brakeClevisLocal: [0.0, 0.038, -0.047] as const,
  throttleClevisLocal: [0.0, 0.038, 0.047] as const,
  driverHipPivot: [-0.220, 0.205, 0.0] as const,
  driverNeckPivot: [-0.326, 0.585, 0.0] as const,
  driverShoulder: [-0.335, 0.485, 0.138] as const,
  driverHipJoint: [-0.175, 0.197, 0.078] as const,
  driverUpperArmLength: 0.305,
  driverForearmLength: 0.285,
  driverThighLength: 0.300,
  driverShinLength: 0.265,
  driverMaxTorsoLeanRad: 3.5 * DEG_TO_RAD,
  driverLookToApexGain: 0.25,
  gloveGripOffset: [-0.01, 0.0, 0.105] as const,
  gloveWristLocal: [
    -0.032 * Math.cos(STEERING_WHEEL_TILT_RAD),
    -0.032 * Math.sin(STEERING_WHEEL_TILT_RAD),
    0.0,
  ] as const,
  pedalTravelAngleRad: 0.24,
  pedalSoleLocal: [-0.017, 0.068, 0.0] as const,
  pedalAnkleOffset: [-0.047, -0.015, 0.0] as const,
  pedalSlideTangentialMeters: 0.014,
} as const;

export interface SteeringSideSolution {
  steerRad: number;
  /** Signed rotation around upward kingpinAxis (positive = turns front toward -Z left). */
  knuckleRotationRad: number;
  kingpinAxis: THREE.Vector3;
  knuckleQuat: THREE.Quaternion;
  tieRodStart: THREE.Vector3;
  tieRodEnd: THREE.Vector3;
  rodLength: number;
}

export interface SteeringFourBarSolution {
  steeringWheelAngleRad: number;
  pitmanQuat: THREE.Quaternion;
  left: SteeringSideSolution;
  right: SteeringSideSolution;
}

export interface TwoBoneIKSolution {
  mid: THREE.Vector3;
  end: THREE.Vector3;
}

function mirroredTuple(triple: readonly [number, number, number], side: -1 | 1): THREE.Vector3 {
  return new THREE.Vector3(triple[0], triple[1], side * triple[2]);
}

function computeKingpinAxis(side: -1 | 1): THREE.Vector3 {
  const caster = OTL_RIG_CONFIG.casterAngleRad;
  const kpi = OTL_RIG_CONFIG.kpiAngleRad;
  return new THREE.Vector3(
    -Math.sin(caster) * Math.cos(kpi),
    Math.cos(caster) * Math.cos(kpi),
    -side * Math.sin(kpi),
  ).normalize();
}

function wrapAngleRad(angleRad: number): number {
  let a = (angleRad + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

const PITMAN_PIVOT_VEC = new THREE.Vector3(...OTL_RIG_CONFIG.pitmanPivot);
const U_JOINT_VEC = new THREE.Vector3(...OTL_RIG_CONFIG.steeringUJointCenter);
/** Driver-facing lower column axis (-X, +Y): rotating by -steeringWheelAngleRad equals +steeringWheelAngleRad forward. */
export const LOWER_STEERING_COLUMN_AXIS_BACK = U_JOINT_VEC.clone().sub(PITMAN_PIVOT_VEC).normalize();
export const UPPER_STEERING_COLUMN_AXIS_BACK = new THREE.Vector3(
  -Math.cos(OTL_RIG_CONFIG.steeringWheelHub.tiltRad),
  -Math.sin(OTL_RIG_CONFIG.steeringWheelHub.tiltRad),
  0,
).normalize();

interface SidePrecomputed {
  side: -1 | 1;
  kingpinPivot: THREE.Vector3;
  kingpinAxis: THREE.Vector3;
  pitmanBallRest: THREE.Vector3;
  knuckleBallRest: THREE.Vector3;
  circleCenter: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  uSq: number;
  rodLength: number;
}

function buildSidePrecomputed(side: -1 | 1): SidePrecomputed {
  const kingpinPivot = new THREE.Vector3(
    KART_WHEEL_GEOMETRY.frontAxleMeters,
    KART_WHEEL_GEOMETRY.tireRadiusMeters,
    side * OTL_RIG_CONFIG.kingpinHalfTrackMeters,
  );
  const kingpinAxis = computeKingpinAxis(side);
  const pitmanBallRest = mirroredTuple(OTL_RIG_CONFIG.pitmanBallLocal, side);
  const knuckleBallRest = mirroredTuple(OTL_RIG_CONFIG.knuckleArmBallLocal, side);
  const pitmanWorldRest = PITMAN_PIVOT_VEC.clone().add(pitmanBallRest);
  const knuckleWorldRest = kingpinPivot.clone().add(knuckleBallRest);
  const rodLength = pitmanWorldRest.distanceTo(knuckleWorldRest);

  const proj = knuckleBallRest.dot(kingpinAxis);
  const u = knuckleBallRest.clone().addScaledVector(kingpinAxis, -proj);
  const v = new THREE.Vector3().crossVectors(kingpinAxis, u);
  const circleCenter = kingpinPivot.clone().addScaledVector(kingpinAxis, proj);

  return {
    side,
    kingpinPivot,
    kingpinAxis,
    pitmanBallRest,
    knuckleBallRest,
    circleCenter,
    u,
    v,
    uSq: u.lengthSq(),
    rodLength,
  };
}

const SIDE_LEFT = buildSidePrecomputed(-1);
const SIDE_RIGHT = buildSidePrecomputed(1);

const tmpFourBarDiff = new THREE.Vector3();
const tmpIkToTarget = new THREE.Vector3();
const tmpIkDir = new THREE.Vector3();
const tmpIkBend = new THREE.Vector3();
const tmpArmShoulder = new THREE.Vector3();
const tmpArmSteerQuat = new THREE.Quaternion();
const tmpLegHip = new THREE.Vector3();
const tmpLegPivot = new THREE.Vector3();
const tmpLegQuat = new THREE.Quaternion();
const tmpLegSole = new THREE.Vector3();
const tmpLegOffset = new THREE.Vector3();

function createSideSolutionScratch(side: -1 | 1): SteeringSideSolution {
  const prep = side < 0 ? SIDE_LEFT : SIDE_RIGHT;
  return {
    steerRad: 0,
    knuckleRotationRad: 0,
    kingpinAxis: prep.kingpinAxis.clone(),
    knuckleQuat: new THREE.Quaternion(),
    tieRodStart: new THREE.Vector3(),
    tieRodEnd: new THREE.Vector3(),
    rodLength: prep.rodLength,
  };
}

/** Allocates a reusable destination struct for `solveSteeringFourBarInto`. */
export function createSteeringFourBarScratch(): SteeringFourBarSolution {
  return {
    steeringWheelAngleRad: 0,
    pitmanQuat: new THREE.Quaternion(),
    left: createSideSolutionScratch(-1),
    right: createSideSolutionScratch(1),
  };
}

function solveSideFourBarInto(
  prep: SidePrecomputed,
  pitmanQuat: THREE.Quaternion,
  out: SteeringSideSolution,
): SteeringSideSolution {
  out.tieRodStart.copy(prep.pitmanBallRest).applyQuaternion(pitmanQuat).add(PITMAN_PIVOT_VEC);
  tmpFourBarDiff.copy(out.tieRodStart).sub(prep.circleCenter);
  const A = 2 * tmpFourBarDiff.dot(prep.u);
  const B = 2 * tmpFourBarDiff.dot(prep.v);
  const C = prep.uSq + tmpFourBarDiff.lengthSq() - prep.rodLength * prep.rodLength;
  const R = Math.hypot(A, B);

  let knuckleRotationRad = 0;
  if (R > 1e-9) {
    const ratio = THREE.MathUtils.clamp(C / R, -1, 1);
    const base = Math.atan2(B, A);
    const delta = Math.acos(ratio);
    const t1 = wrapAngleRad(base + delta);
    const t2 = wrapAngleRad(base - delta);
    knuckleRotationRad = Math.abs(t1) <= Math.abs(t2) ? t1 : t2;
  }

  out.tieRodEnd
    .copy(prep.circleCenter)
    .addScaledVector(prep.u, Math.cos(knuckleRotationRad))
    .addScaledVector(prep.v, Math.sin(knuckleRotationRad));

  out.knuckleQuat.setFromAxisAngle(prep.kingpinAxis, knuckleRotationRad);
  out.steerRad = -knuckleRotationRad;
  out.knuckleRotationRad = knuckleRotationRad;
  out.kingpinAxis.copy(prep.kingpinAxis);
  out.rodLength = prep.rodLength;
  return out;
}

/**
 * Computes true Ackermann left/right front spindle steering angles for a given
 * virtual center steering angle (`steerAngleRad`, where negative = left, positive = right).
 */
export function ackermannSteeringAngles(steerAngleRad: number): {
  leftRad: number;
  rightRad: number;
} {
  const tanS = Math.tan(steerAngleRad);
  const L = OTL_RIG_CONFIG.wheelbaseMeters;
  const kHalf = OTL_RIG_CONFIG.kingpinHalfTrackMeters;
  return {
    leftRad: Math.atan((L * tanS) / (L + kHalf * tanS)),
    rightRad: Math.atan((L * tanS) / (L - kHalf * tanS)),
  };
}

/** Zero-allocation in-place 4-bar solver writing directly into `out`. */
export function solveSteeringFourBarInto(
  steeringWheelAngleRad: number,
  out: SteeringFourBarSolution,
): SteeringFourBarSolution {
  out.steeringWheelAngleRad = steeringWheelAngleRad;
  out.pitmanQuat.setFromAxisAngle(LOWER_STEERING_COLUMN_AXIS_BACK, -steeringWheelAngleRad);
  solveSideFourBarInto(SIDE_LEFT, out.pitmanQuat, out.left);
  solveSideFourBarInto(SIDE_RIGHT, out.pitmanQuat, out.right);
  return out;
}

/**
 * Solves the exact 3D rigid circle-sphere 4-bar steering linkage driven by the
 * steering column & welded Pitman arm rotating by `-steeringWheelAngleRad`
 * around the driver-facing column axis (`LOWER_STEERING_COLUMN_AXIS_BACK`).
 */
export function solveSteeringFourBar(steeringWheelAngleRad: number): SteeringFourBarSolution {
  return solveSteeringFourBarInto(steeringWheelAngleRad, createSteeringFourBarScratch());
}

function solveTwoBoneIKInto(
  root: THREE.Vector3,
  target: THREE.Vector3,
  upperLength: number,
  lowerLength: number,
  poleDirection: THREE.Vector3,
  midOut: THREE.Vector3,
  endOut: THREE.Vector3,
): void {
  tmpIkToTarget.copy(target).sub(root);
  const rawDist = tmpIkToTarget.length();
  if (rawDist > 1e-6) {
    tmpIkDir.copy(tmpIkToTarget).divideScalar(rawDist);
  } else {
    tmpIkDir.set(1, 0, 0);
  }

  const minReach = Math.abs(upperLength - lowerLength) + 1e-5;
  const maxReach = upperLength + lowerLength - 1e-5;
  const clampedDist = THREE.MathUtils.clamp(rawDist, minReach, maxReach);

  tmpIkBend.copy(poleDirection).addScaledVector(tmpIkDir, -poleDirection.dot(tmpIkDir));
  if (tmpIkBend.lengthSq() < 1e-8) {
    tmpIkBend.set(0, 1, 0).addScaledVector(tmpIkDir, -tmpIkDir.y);
    if (tmpIkBend.lengthSq() < 1e-8) tmpIkBend.set(0, 0, 1);
  }
  tmpIkBend.normalize();

  const cosAlpha = THREE.MathUtils.clamp(
    (upperLength * upperLength + clampedDist * clampedDist - lowerLength * lowerLength) /
      (2 * upperLength * clampedDist),
    -1,
    1,
  );
  const along = upperLength * cosAlpha;
  const perp = Math.sqrt(Math.max(0, upperLength * upperLength - along * along));

  midOut.copy(root).addScaledVector(tmpIkDir, along).addScaledVector(tmpIkBend, perp);
  endOut.copy(root).addScaledVector(tmpIkDir, clampedDist);
}

/**
 * Analytical 2-bone inverse kinematics solver placing the mid-joint (elbow/knee)
 * in the plane spanned by (target - root) and poleDirection, clamping cleanly
 * without NaN when the target is outside reachable bounds.
 */
export function solveTwoBoneIK(
  root: THREE.Vector3,
  target: THREE.Vector3,
  upperLength: number,
  lowerLength: number,
  poleDirection: THREE.Vector3,
): TwoBoneIKSolution {
  const mid = new THREE.Vector3();
  const end = new THREE.Vector3();
  solveTwoBoneIKInto(root, target, upperLength, lowerLength, poleDirection, mid, end);
  return { mid, end };
}

export interface DriverArmPose {
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  wristTarget: THREE.Vector3;
  pole: THREE.Vector3;
}

export interface DriverLegPose {
  hip: THREE.Vector3;
  knee: THREE.Vector3;
  ankle: THREE.Vector3;
  ankleTarget: THREE.Vector3;
  soleContact: THREE.Vector3;
  bootPitchRad: number;
  pole: THREE.Vector3;
}

const HIP_PIVOT_VEC = new THREE.Vector3(...OTL_RIG_CONFIG.driverHipPivot);
const STEER_HUB_VEC = new THREE.Vector3(
  OTL_RIG_CONFIG.steeringWheelHub.x,
  OTL_RIG_CONFIG.steeringWheelHub.y,
  OTL_RIG_CONFIG.steeringWheelHub.z,
);
const X_AXIS_UNIT = new THREE.Vector3(1, 0, 0);
const Z_AXIS_UNIT = new THREE.Vector3(0, 0, 1);

/**
 * Subtle lateral-G torso lean around pelvis pivot (`±3.5°` max):
 * left turn (`lateralAccelMps2 < 0`) leans outward (`+X` roll -> `+Z` right bolster).
 */
export function computeDriverTorsoLeanRad(lateralAccelMps2: number): number {
  const norm = THREE.MathUtils.clamp(-lateralAccelMps2 / 12, -1, 1);
  return norm === 0 ? 0 : norm * OTL_RIG_CONFIG.driverMaxTorsoLeanRad;
}

/**
 * Subtle look-to-apex neck yaw (`-steerAngleRad * 0.25`):
 * left turn (`steerAngleRad < 0`) produces positive `+Y` yaw toward `-Z` left apex.
 */
export function computeDriverHeadYawRad(steerAngleRad: number): number {
  const yaw = -steerAngleRad * OTL_RIG_CONFIG.driverLookToApexGain;
  return yaw === 0 ? 0 : yaw;
}

/** Allocates a reusable `DriverArmPose` struct for `solveDriverArmPoseInto`. */
export function createDriverArmPoseScratch(): DriverArmPose {
  return {
    shoulder: new THREE.Vector3(),
    elbow: new THREE.Vector3(),
    wrist: new THREE.Vector3(),
    wristTarget: new THREE.Vector3(),
    pole: new THREE.Vector3(),
  };
}

/** Zero-allocation in-place 2-bone arm IK solver writing into `out`. */
export function solveDriverArmPoseInto(
  side: -1 | 1,
  steeringWheelAngleRad: number,
  torsoLeanRad: number,
  out: DriverArmPose,
): DriverArmPose {
  tmpArmShoulder
    .set(
      OTL_RIG_CONFIG.driverShoulder[0],
      OTL_RIG_CONFIG.driverShoulder[1],
      side * OTL_RIG_CONFIG.driverShoulder[2],
    )
    .sub(HIP_PIVOT_VEC);
  if (torsoLeanRad !== 0) {
    tmpArmShoulder.applyAxisAngle(X_AXIS_UNIT, torsoLeanRad);
  }
  out.shoulder.copy(tmpArmShoulder).add(HIP_PIVOT_VEC);

  const tilt = OTL_RIG_CONFIG.steeringWheelHub.tiltRad;
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const [gx, gy, gz] = OTL_RIG_CONFIG.gloveGripOffset;
  out.wristTarget.set(
    gx * ct - gy * st + OTL_RIG_CONFIG.gloveWristLocal[0],
    gx * st + gy * ct + OTL_RIG_CONFIG.gloveWristLocal[1],
    side * gz + OTL_RIG_CONFIG.gloveWristLocal[2],
  );
  tmpArmSteerQuat.setFromAxisAngle(UPPER_STEERING_COLUMN_AXIS_BACK, -steeringWheelAngleRad);
  out.wristTarget.applyQuaternion(tmpArmSteerQuat).add(STEER_HUB_VEC);

  out.pole.set(-0.05, -0.15, side * 0.99).normalize();
  solveTwoBoneIKInto(
    out.shoulder,
    out.wristTarget,
    OTL_RIG_CONFIG.driverUpperArmLength,
    OTL_RIG_CONFIG.driverForearmLength,
    out.pole,
    out.elbow,
    out.wrist,
  );
  return out;
}

/**
 * Solves 2-bone arm IK from the lateral-G-leaned shoulder socket to the
 * rotated F1 steering-wheel wrist target (`side: -1 = left, +1 = right`).
 */
export function solveDriverArmPose(
  side: -1 | 1,
  steeringWheelAngleRad: number,
  torsoLeanRad = 0,
): DriverArmPose {
  return solveDriverArmPoseInto(side, steeringWheelAngleRad, torsoLeanRad, createDriverArmPoseScratch());
}

/** Allocates a reusable `DriverLegPose` struct for `solveDriverLegPoseInto`. */
export function createDriverLegPoseScratch(): DriverLegPose {
  return {
    hip: new THREE.Vector3(),
    knee: new THREE.Vector3(),
    ankle: new THREE.Vector3(),
    ankleTarget: new THREE.Vector3(),
    soleContact: new THREE.Vector3(),
    bootPitchRad: 0,
    pole: new THREE.Vector3(),
  };
}

/** Zero-allocation in-place 2-bone leg IK solver writing into `out`. */
export function solveDriverLegPoseInto(
  side: -1 | 1,
  pedalInput: number,
  torsoLeanRad: number,
  out: DriverLegPose,
): DriverLegPose {
  const clamped = THREE.MathUtils.clamp(pedalInput, 0, 1);
  const bootPitchRad = clamped === 0 ? 0 : -clamped * OTL_RIG_CONFIG.pedalTravelAngleRad;

  tmpLegHip
    .set(
      OTL_RIG_CONFIG.driverHipJoint[0],
      OTL_RIG_CONFIG.driverHipJoint[1],
      side * OTL_RIG_CONFIG.driverHipJoint[2],
    )
    .sub(HIP_PIVOT_VEC);
  if (torsoLeanRad !== 0) {
    tmpLegHip.applyAxisAngle(X_AXIS_UNIT, torsoLeanRad);
  }
  out.hip.copy(tmpLegHip).add(HIP_PIVOT_VEC);

  tmpLegPivot.set(
    OTL_RIG_CONFIG.pedalPivot[0],
    OTL_RIG_CONFIG.pedalPivot[1],
    side * OTL_RIG_CONFIG.pedalPivot[2],
  );
  tmpLegQuat.setFromAxisAngle(Z_AXIS_UNIT, bootPitchRad);

  tmpLegSole.set(
    OTL_RIG_CONFIG.pedalSoleLocal[0],
    OTL_RIG_CONFIG.pedalSoleLocal[1] - clamped * OTL_RIG_CONFIG.pedalSlideTangentialMeters,
    0,
  );
  out.soleContact.copy(tmpLegSole).applyQuaternion(tmpLegQuat).add(tmpLegPivot);

  tmpLegOffset
    .set(
      OTL_RIG_CONFIG.pedalAnkleOffset[0],
      OTL_RIG_CONFIG.pedalAnkleOffset[1],
      OTL_RIG_CONFIG.pedalAnkleOffset[2],
    )
    .applyQuaternion(tmpLegQuat);
  out.ankleTarget.copy(out.soleContact).add(tmpLegOffset);

  out.pole.set(0.0, 0.72, side * 0.69).normalize();
  solveTwoBoneIKInto(
    out.hip,
    out.ankleTarget,
    OTL_RIG_CONFIG.driverThighLength,
    OTL_RIG_CONFIG.driverShinLength,
    out.pole,
    out.knee,
    out.ankle,
  );
  out.bootPitchRad = bootPitchRad;
  return out;
}

/**
 * Solves 2-bone leg IK and live boot pitch tracking `Kart_Pedal_Brake` (`side = -1`)
 * or `Kart_Pedal_Throttle` (`side = 1`) across `pedalInput ∈ [0, 1]`.
 */
export function solveDriverLegPose(
  side: -1 | 1,
  pedalInput: number,
  torsoLeanRad = 0,
): DriverLegPose {
  return solveDriverLegPoseInto(side, pedalInput, torsoLeanRad, createDriverLegPoseScratch());
}
