import { clamp, mix } from '../geometry/math';
import { ANATOMICAL_COORDINATE_CONVENTIONS } from './conventions';
import type { FullBodyParams } from './presets';

/**
 * Landmark-driven anatomical proportion targets computed prior to mesh synthesis.
 * Grounds stature into ~7.0 - 8.1 adult head lengths (canon starting range),
 * aligning elbow ~ waist/lower ribcage, wrist ~ greater trochanter, fingertips ~ upper-mid thigh,
 * and knee cleanly mid-way along leg column.
 */
export interface AnatomicalProportionTargets {
  totalHeight: number;
  headUnits: number;          // Effective stature in head lengths (~7.2..8.1)
  headHeight: number;
  neckHeight: number;
  torsoHeight: number;
  legLength: number;
  ankleHeight: number;

  // Vertical Y landmarks (metres from y = 0 sole)
  yFloor: number;
  yAnkle: number;
  yCalfPeak: number;
  yKnee: number;
  yCrotchSaddle: number;
  yHipJoint: number;
  yIliacCrest: number;
  yWaist: number;
  yRibLower: number;
  yChestLine: number;
  yShoulderPivot: number;
  yTorsoTop: number;
  yNeckTop: number;
  yHeadTop: number;

  // Lateral & limb proportions
  hipHalf: number;
  waistHalf: number;
  chestHalf: number;
  shoulderHalf: number;
  hipJointX: number;
  ankleX: number;
  kneeX: number;
  upperArmLength: number;
  forearmLength: number;
  palmLength: number;
  handTotalLength: number;
  elbowYCheck: number;
  wristYCheck: number;
  fingertipYCheck: number;
}

export function computeAnatomicalProportions(
  params: FullBodyParams
): AnatomicalProportionTargets {
  const totalHeight = clamp(params.totalHeightMetres, 1.48, 2.08);
  const heightRatio = totalHeight / 1.76;

  // Base adult head-to-height ratio: ~7.45 (heavy/shorter) .. ~7.95 (athletic/tall), modulated by headScale
  const baseHeadCount = mix(
    7.45,
    7.92,
    clamp((totalHeight - 1.56) / 0.36, 0, 1) * 0.55 + params.muscularity * 0.25 + (1 - params.bodyFat) * 0.2
  );
  const headHeight = clamp(
    (totalHeight / baseHeadCount) * params.headScale,
    totalHeight / 8.5,
    totalHeight / 6.75
  );
  const headUnits = totalHeight / headHeight;

  const ankleHeight = clamp(0.068 * heightRatio, 0.054, 0.088);
  const neckHeight = clamp(0.086 * heightRatio, 0.068, 0.114);

  // Reconcile leg + torso vertically inside exact totalHeight
  const trunkLegBudget = Math.max(1.06, totalHeight - neckHeight - headHeight);
  const rawLegFrac = clamp(
    params.legLength / Math.max(0.45, params.legLength + params.torsoHeight),
    0.545,
    0.665
  );
  const legLength = trunkLegBudget * rawLegFrac;
  const torsoHeight = trunkLegBudget * (1 - rawLegFrac);

  const yFloor = 0;
  const yAnkle = ankleHeight;
  const yHipJoint = legLength;
  const yCrotchSaddle = Math.max(yAnkle + 0.28, yHipJoint - 0.036 * heightRatio);
  const yTorsoTop = yHipJoint + torsoHeight;
  const yNeckTop = yTorsoTop + neckHeight;
  const yHeadTop = totalHeight;

  const torsoSpan = Math.max(0.32, yTorsoTop - yCrotchSaddle);
  const yIliacCrest = yCrotchSaddle + torsoSpan * 0.22;
  const yWaist = yCrotchSaddle + torsoSpan * 0.37;
  const yRibLower = yCrotchSaddle + torsoSpan * 0.52;
  const yChestLine = yCrotchSaddle + torsoSpan * 0.67;
  const shoulderDropShift = (params.shoulderSlope - 0.34) * 0.022;
  const yShoulderPivot = yCrotchSaddle + torsoSpan * (0.83 - shoulderDropShift * 0.45);

  // Knee sits ~52% up from ankle to hip joint (human tibial-femoral ratio ~0.46 : 0.54)
  const yKnee = yAnkle + (yHipJoint - yAnkle) * 0.475;
  const yCalfPeak = yAnkle + (yHipJoint - yAnkle) * 0.315;

  const hipHalf = params.hipWidth * 0.5;
  const waistHalf = params.waistWidth * 0.5;
  const chestHalf = params.chestWidth * 0.5;
  const shoulderHalf = params.shoulderWidth * 0.5;

  const thighR = params.thighThickness * 0.5;
  const hipJointX = Math.max(thighR * 0.90 + 0.022, hipHalf * 0.56);
  const ankleX = clamp(
    Math.max(
      hipJointX * ANATOMICAL_COORDINATE_CONVENTIONS.restStanceWidthFactor * 1.48,
      thighR * 0.65 + params.footWidth * 0.55 + 0.014
    ),
    params.footWidth * 0.78 + 0.016,
    hipJointX * 0.98
  );
  const kneeX = mix(hipJointX, ankleX, 0.56);

  // Arm proportions bounded to torso + thigh landmarks
  const idealArmLen = torsoHeight * 0.54 + headHeight * 1.24;
  const armLen = clamp(params.armLength, idealArmLen * 0.84, idealArmLen * 1.14);
  const upperArmLength = armLen * 0.525; // humerus slightly longer than radius/ulna
  const forearmLength = armLen * 0.475;
  const palmLength = clamp(0.092 * heightRatio * params.handSize, 0.072, 0.125);
  const handTotalLength = palmLength * 1.94;

  const armAngleRad = (ANATOMICAL_COORDINATE_CONVENTIONS.restArmAngleDeg * Math.PI) / 180;
  const sinA = Math.sin(armAngleRad);
  const elbowYCheck = yShoulderPivot - upperArmLength * sinA;
  const wristYCheck = elbowYCheck - forearmLength * (sinA + 0.03);
  const fingertipYCheck = wristYCheck - handTotalLength * (sinA + 0.04);

  return {
    totalHeight,
    headUnits,
    headHeight,
    neckHeight,
    torsoHeight,
    legLength,
    ankleHeight,
    yFloor,
    yAnkle,
    yCalfPeak,
    yKnee,
    yCrotchSaddle,
    yHipJoint,
    yIliacCrest,
    yWaist,
    yRibLower,
    yChestLine,
    yShoulderPivot,
    yTorsoTop,
    yNeckTop,
    yHeadTop,
    hipHalf,
    waistHalf,
    chestHalf,
    shoulderHalf,
    hipJointX,
    ankleX,
    kneeX,
    upperArmLength,
    forearmLength,
    palmLength,
    handTotalLength,
    elbowYCheck,
    wristYCheck,
    fingertipYCheck,
  };
}
