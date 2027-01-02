import * as THREE from 'three';
import { AnatomicalLandmark, MeshData } from '../types';
import { clamp, smoothstep } from '../geometry/math';
import {
  BodyPhysicsParams,
  SUBTAG_CHEST_APEX,
  SUBTAG_CHEST_LOOP0,
  SUBTAG_CHEST_RING_BASE,
} from './quadAnatomy/params';

/**
 * 8 active soft-tissue secondary bones appended right after the 26 core
 * `LANDMARK_SPECS` bones (indices 26..33 in `EXTENDED_BONE_ORDER`).
 */
export const SOFT_BODY_ACTIVE_BONE_IDS = [
  'bust1_L',
  'bust2_L',
  'bust1_R',
  'bust2_R',
  'glute_L',
  'glute_R',
  'thigh_L',
  'thigh_R',
] as const;

export type SoftBodyBoneId = (typeof SOFT_BODY_ACTIVE_BONE_IDS)[number];

/**
 * 6 fixed-length end-tip leaf nodes used as Verlet tail targets and
 * `VRMC_springBone` 1.0 terminal joints (not weighted to vertices).
 */
export const SOFT_BODY_TIP_NODE_IDS = [
  'bust2_end_L',
  'bust2_end_R',
  'glute_end_L',
  'glute_end_R',
  'thigh_end_L',
  'thigh_end_R',
] as const;

export type SoftBodyTipNodeId = (typeof SOFT_BODY_TIP_NODE_IDS)[number];

export interface SoftBodyBoneNodeSpec {
  id: SoftBodyBoneId;
  parentId: string;
  tipId?: SoftBodyTipNodeId;
  region: 'bust' | 'glute' | 'thigh';
  side: 'left' | 'right';
}

export const SOFT_BODY_BONE_SPECS: readonly SoftBodyBoneNodeSpec[] = [
  { id: 'bust1_L', parentId: 'chest', region: 'bust', side: 'left' },
  { id: 'bust2_L', parentId: 'bust1_L', tipId: 'bust2_end_L', region: 'bust', side: 'left' },
  { id: 'bust1_R', parentId: 'chest', region: 'bust', side: 'right' },
  { id: 'bust2_R', parentId: 'bust1_R', tipId: 'bust2_end_R', region: 'bust', side: 'right' },
  { id: 'glute_L', parentId: 'pelvis', tipId: 'glute_end_L', region: 'glute', side: 'left' },
  { id: 'glute_R', parentId: 'pelvis', tipId: 'glute_end_R', region: 'glute', side: 'right' },
  { id: 'thigh_L', parentId: 'hip_L', tipId: 'thigh_end_L', region: 'thigh', side: 'left' },
  { id: 'thigh_R', parentId: 'hip_R', tipId: 'thigh_end_R', region: 'thigh', side: 'right' },
] as const;

export const DEFAULT_LIVELY_BODY_PHYSICS: BodyPhysicsParams = {
  enabled: true,
  intensity: 0.85,
  stiffness: 0.45,
  damping: 0.36,
  bustScale: 1.0,
  gluteScale: 1.0,
  thighScale: 1.0,
};

export type BodyPhysicsMotionPresetId = 'subtle' | 'default' | 'lively' | 'extra';

export interface BodyPhysicsMotionPreset {
  id: BodyPhysicsMotionPresetId;
  label: string;
  intensity: number;
  stiffness: number;
  damping: number;
}

/**
 * Stepped motion presets centered on the current verified Default (0.85 / 0.45 / 0.36)
 * so users can quickly dial soft-body secondary motion down or push it higher.
 */
export const BODY_PHYSICS_MOTION_PRESETS: readonly BodyPhysicsMotionPreset[] = [
  { id: 'subtle', label: 'Subtle', intensity: 0.45, stiffness: 0.60, damping: 0.56 },
  { id: 'default', label: 'Default', intensity: 0.85, stiffness: 0.45, damping: 0.36 },
  { id: 'lively', label: 'Lively', intensity: 1.25, stiffness: 0.36, damping: 0.28 },
  { id: 'extra', label: 'Extra', intensity: 1.65, stiffness: 0.28, damping: 0.22 },
] as const;

export function matchBodyPhysicsMotionPreset(
  params: Pick<BodyPhysicsParams, 'intensity' | 'stiffness' | 'damping'>
): BodyPhysicsMotionPresetId | 'custom' {
  for (const preset of BODY_PHYSICS_MOTION_PRESETS) {
    if (
      Math.abs(params.intensity - preset.intensity) < 0.015 &&
      Math.abs(params.stiffness - preset.stiffness) < 0.015 &&
      Math.abs(params.damping - preset.damping) < 0.015
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

/**
 * Volume & sex context used to continuously scale soft-tissue weights,
 * spring frequency, and peak inertia across all body presets.
 */
export interface SoftBodyWeightContext {
  sexBlend: number; // 0 = masculine, 1 = feminine
  chestVolume: number; // 0..1
  chestProjection: number; // 0..1
  gluteVolume: number; // 0..1
  thighVolume: number; // 0..1
  subTags?: ArrayLike<number>;
}

export interface SoftBodyAnchorSet {
  boneWorldPositions: Record<SoftBodyBoneId, [number, number, number]>;
  tipWorldPositions: Record<SoftBodyTipNodeId, [number, number, number]>;
  bustCenterL: [number, number, number];
  bustCenterR: [number, number, number];
  bustRx: number;
  bustRy: number;
  bustRz: number;
  gluteCenterL: [number, number, number];
  gluteCenterR: [number, number, number];
  gluteRx: number;
  gluteRy: number;
  gluteRz: number;
  thighCenterL: [number, number, number];
  thighCenterR: [number, number, number];
  thighRx: number;
  thighRy: number;
  thighRz: number;
  heightScale: number;
}

export interface SoftBodySpringJointSpec {
  boneId: SoftBodyBoneId;
  childId: SoftBodyBoneId | SoftBodyTipNodeId;
  region: 'bust' | 'glute' | 'thigh';
  /** Natural oscillation frequency (Hz) for the length-normalized harmonic Verlet solver. */
  baseFreqHz: number;
  /** Dimensionless damping ratio ζ (0.20..0.38 = lively athletic underdamped bounce). */
  baseDampingRatio: number;
  /** Lively `VRMC_springBone` 1.0 stiffness exported into .GLB files. */
  baseStiffness: number;
  /** Lively `VRMC_springBone` 1.0 dragForce exported into .GLB files. */
  baseDragForce: number;
  hitRadius: number;
  maxConeAngleRad: number;
}

export interface SoftBodySpringChainSpec {
  name: string;
  region: 'bust' | 'glute' | 'thigh';
  side: 'left' | 'right';
  centerId: 'root';
  colliderGroupNames: readonly string[];
  joints: readonly SoftBodySpringJointSpec[];
  tipId: SoftBodyTipNodeId;
}

/**
 * Expressive lively baseline calibrated for clear, natural secondary bounce and
 * follow-through across Walk (~2.0 Hz), Run (~2.78 Hz), Slash, and Two-Hand Strike
 * while staying calm on Idle and respecting physiological cone limits.
 */
export const SOFT_BODY_SPRING_CHAINS: readonly SoftBodySpringChainSpec[] = [
  {
    name: 'Bust_L',
    region: 'bust',
    side: 'left',
    centerId: 'root',
    colliderGroupNames: ['spine', 'chest', 'shoulder_L', 'shoulder_R', 'elbow_L', 'elbow_R'],
    tipId: 'bust2_end_L',
    joints: [
      {
        boneId: 'bust1_L',
        childId: 'bust2_L',
        region: 'bust',
        baseFreqHz: 3.45,
        baseDampingRatio: 0.30,
        baseStiffness: 1.15,
        baseDragForce: 0.24,
        hitRadius: 0.020,
        maxConeAngleRad: (18 * Math.PI) / 180,
      },
      {
        boneId: 'bust2_L',
        childId: 'bust2_end_L',
        region: 'bust',
        baseFreqHz: 3.15,
        baseDampingRatio: 0.28,
        baseStiffness: 1.35,
        baseDragForce: 0.26,
        hitRadius: 0.018,
        maxConeAngleRad: (20 * Math.PI) / 180,
      },
    ],
  },
  {
    name: 'Bust_R',
    region: 'bust',
    side: 'right',
    centerId: 'root',
    colliderGroupNames: ['spine', 'chest', 'shoulder_L', 'shoulder_R', 'elbow_L', 'elbow_R'],
    tipId: 'bust2_end_R',
    joints: [
      {
        boneId: 'bust1_R',
        childId: 'bust2_R',
        region: 'bust',
        baseFreqHz: 3.45,
        baseDampingRatio: 0.30,
        baseStiffness: 1.15,
        baseDragForce: 0.24,
        hitRadius: 0.020,
        maxConeAngleRad: (18 * Math.PI) / 180,
      },
      {
        boneId: 'bust2_R',
        childId: 'bust2_end_R',
        region: 'bust',
        baseFreqHz: 3.15,
        baseDampingRatio: 0.28,
        baseStiffness: 1.35,
        baseDragForce: 0.26,
        hitRadius: 0.018,
        maxConeAngleRad: (20 * Math.PI) / 180,
      },
    ],
  },
  {
    name: 'Glute_L',
    region: 'glute',
    side: 'left',
    centerId: 'root',
    colliderGroupNames: ['pelvis_back', 'hip_R'],
    tipId: 'glute_end_L',
    joints: [
      {
        boneId: 'glute_L',
        childId: 'glute_end_L',
        region: 'glute',
        baseFreqHz: 2.35,
        baseDampingRatio: 0.25,
        baseStiffness: 1.10,
        baseDragForce: 0.25,
        hitRadius: 0.015,
        maxConeAngleRad: (16 * Math.PI) / 180,
      },
    ],
  },
  {
    name: 'Glute_R',
    region: 'glute',
    side: 'right',
    centerId: 'root',
    colliderGroupNames: ['pelvis_back', 'hip_L'],
    tipId: 'glute_end_R',
    joints: [
      {
        boneId: 'glute_R',
        childId: 'glute_end_R',
        region: 'glute',
        baseFreqHz: 2.35,
        baseDampingRatio: 0.25,
        baseStiffness: 1.10,
        baseDragForce: 0.25,
        hitRadius: 0.015,
        maxConeAngleRad: (16 * Math.PI) / 180,
      },
    ],
  },
  {
    name: 'Thigh_L',
    region: 'thigh',
    side: 'left',
    centerId: 'root',
    colliderGroupNames: ['hip_R'],
    tipId: 'thigh_end_L',
    joints: [
      {
        boneId: 'thigh_L',
        childId: 'thigh_end_L',
        region: 'thigh',
        baseFreqHz: 3.45,
        baseDampingRatio: 0.30,
        baseStiffness: 1.35,
        baseDragForce: 0.24,
        hitRadius: 0.012,
        maxConeAngleRad: (15 * Math.PI) / 180,
      },
    ],
  },
  {
    name: 'Thigh_R',
    region: 'thigh',
    side: 'right',
    centerId: 'root',
    colliderGroupNames: ['hip_L'],
    tipId: 'thigh_end_R',
    joints: [
      {
        boneId: 'thigh_R',
        childId: 'thigh_end_R',
        region: 'thigh',
        baseFreqHz: 3.45,
        baseDampingRatio: 0.30,
        baseStiffness: 1.35,
        baseDragForce: 0.24,
        hitRadius: 0.012,
        maxConeAngleRad: (15 * Math.PI) / 180,
      },
    ],
  },
] as const;

export interface SoftBodyColliderSpec {
  groupName: string;
  boneId: string;
  offset: [number, number, number];
  tail?: [number, number, number];
  radius: number;
}

export function resolveSoftBodyContextFromControls(args: {
  sex: 'male' | 'female';
  chestVolume?: number;
  chestProjection?: number;
  gluteVolume?: number;
  thighVolume?: number;
  subTags?: ArrayLike<number>;
}): SoftBodyWeightContext {
  const isF = args.sex === 'female';
  return {
    sexBlend: isF ? 1 : 0,
    chestVolume: clamp(args.chestVolume ?? (isF ? 0.56 : 0.42), 0, 1),
    chestProjection: clamp(args.chestProjection ?? (isF ? 0.58 : 0.42), 0, 1),
    gluteVolume: clamp(args.gluteVolume ?? (isF ? 0.60 : 0.46), 0, 1),
    thighVolume: clamp(args.thighVolume ?? (isF ? 0.54 : 0.48), 0, 1),
    subTags: args.subTags,
  };
}

function getLm(
  byId: Map<string, [number, number, number]>,
  id: string,
  fb: [number, number, number]
): [number, number, number] {
  return byId.get(id) ?? fb;
}

/**
 * Measures anatomical soft-tissue pivots directly from the landmarks (and
 * optionally actual mesh vertices when available) so secondary bone anchors
 * stay centered inside the real sculpted breasts, glutes, and upper thighs.
 */
export function computeSoftBodyAnchors(
  landmarks: readonly AnatomicalLandmark[],
  mesh?: MeshData,
  ctx?: SoftBodyWeightContext
): SoftBodyAnchorSet {
  const byId = new Map<string, [number, number, number]>();
  for (const lm of landmarks) byId.set(lm.id, lm.position);

  const head = getLm(byId, 'head', [0, 1.56, 0.015]);
  const chest = getLm(byId, 'chest', [0, 1.24, 0]);
  const spine = getLm(byId, 'spine', [0, 1.06, 0.008]);
  const pelvis = getLm(byId, 'pelvis', [0, 0.90, 0]);
  const hipL = getLm(byId, 'hip_L', [0.092, 0.89, 0]);
  const hipR = getLm(byId, 'hip_R', [-0.092, 0.89, 0]);
  const kneeL = getLm(byId, 'knee_L', [0.092, 0.48, 0.008]);
  const kneeR = getLm(byId, 'knee_R', [-0.092, 0.48, 0.008]);

  const estHeight = Math.max(1.2, Math.min(2.3, head[1] + 0.14));
  const sH = estHeight / 1.72;
  const sexBlend = ctx?.sexBlend ?? 1.0;
  const chestVol = ctx?.chestVolume ?? 0.56;
  const chestProj = ctx?.chestProjection ?? 0.58;
  const gluteVol = ctx?.gluteVolume ?? 0.60;
  const thighVol = ctx?.thighVolume ?? 0.54;

  // Baseline parametric anatomical anchors in world space (+X left, +Y up, +Z front)
  const chestBandY = chest[1] - 0.028 * sH;
  const bustX = (0.068 + 0.010 * (1 - sexBlend)) * sH;
  let bustBaseZ = chest[2] + (0.048 + 0.012 * chestVol) * sH;
  let bustApexZ = chest[2] + (0.118 + 0.042 * chestVol * (0.45 + 0.55 * chestProj) * (0.55 + 0.45 * sexBlend)) * sH;
  let bustY = chestBandY;

  let gluteX = Math.max(0.056 * sH, Math.abs(hipL[0]) * 0.72);
  let gluteY = pelvis[1] - 0.045 * sH;
  let gluteBaseZ = pelvis[2] - 0.036 * sH;
  let glutePeakZ = pelvis[2] - (0.105 + 0.036 * gluteVol * (0.65 + 0.35 * sexBlend)) * sH;

  // Refine breast & glute surface depths from actual sculpted mesh geometry
  if (mesh && mesh.positions.length >= 30) {
    const pos = mesh.positions;
    const regs = mesh.regionIds;
    const subTags = ctx?.subTags;
    const vCount = pos.length / 3;

    let bSumX = 0, bSumY = 0, bMaxZ = -Infinity, bCnt = 0;
    let apexSumX = 0, apexSumY = 0, apexSumZ = 0, apexCnt = 0;
    let gSumX = 0, gSumY = 0, gSumW = 0, gMinZ = Infinity, gCnt = 0;

    for (let v = 0; v < vCount; v++) {
      const px = pos[v * 3];
      const py = pos[v * 3 + 1];
      const pz = pos[v * 3 + 2];
      const reg = regs ? regs[v] : 255;

      // Sample left-side chest/breast apex
      if (subTags && subTags[v] === SUBTAG_CHEST_APEX && px > 0.015 * sH) {
        apexSumX += px;
        apexSumY += py;
        apexSumZ += pz;
        apexCnt++;
      } else if (
        px > 0.025 * sH &&
        px < 0.14 * sH &&
        pz > chest[2] + 0.045 * sH &&
        py > spine[1] + 0.02 * sH &&
        py < chest[1] + 0.06 * sH &&
        (reg === 2 || reg === 255)
      ) {
        if (pz > bMaxZ) bMaxZ = pz;
        bSumX += px;
        bSumY += py;
        bCnt++;
      }

      // Sample left-side posterior glute peak weighted strongly toward maximum projection
      // so the anchor sits on the real buttock apex rather than drooping into the hamstring.
      if (
        px > 0.028 * sH &&
        px < 0.155 * sH &&
        pz < pelvis[2] - 0.04 * sH &&
        py > pelvis[1] - 0.16 * sH &&
        py < pelvis[1] + 0.08 * sH &&
        (reg === 4 || reg === 9 || reg === 255)
      ) {
        if (pz < gMinZ) gMinZ = pz;
        const depth = pelvis[2] - 0.06 * sH - pz;
        if (depth > 0) {
          const w = depth * depth * depth;
          gSumX += px * w;
          gSumY += py * w;
          gSumW += w;
          gCnt++;
        }
      }
    }

    if (apexCnt > 0) {
      bustApexZ = apexSumZ / apexCnt;
      bustY = apexSumY / apexCnt;
      bustBaseZ = Math.min(bustBaseZ, bustApexZ - 0.062 * sH);
    } else if (bCnt > 0 && Number.isFinite(bMaxZ)) {
      bustApexZ = Math.max(chest[2] + 0.08 * sH, bMaxZ);
      bustY = bSumY / bCnt;
      bustBaseZ = Math.min(bustBaseZ, bustApexZ - 0.062 * sH);
      void bSumX;
    }

    if (gCnt > 0 && gSumW > 0 && Number.isFinite(gMinZ)) {
      gluteX = clamp(gSumX / gSumW, 0.055 * sH, 0.105 * sH);
      gluteY = clamp(gSumY / gSumW, pelvis[1] - 0.095 * sH, pelvis[1] + 0.02 * sH);
      glutePeakZ = Math.min(pelvis[2] - 0.08 * sH, gMinZ);
      gluteBaseZ = Math.max(glutePeakZ + 0.055 * sH, pelvis[2] - 0.042 * sH);
    }
  }

  const bustSpanZ = Math.max(0.05 * sH, bustApexZ - bustBaseZ);
  const bust1Z = bustBaseZ;
  const bust2Z = bustBaseZ + bustSpanZ * 0.56;
  const bustEndZ = bustBaseZ + bustSpanZ * 1.12;

  const gluteSpanZ = Math.max(0.055 * sH, gluteBaseZ - glutePeakZ);
  const gluteEndZ = gluteBaseZ - gluteSpanZ * 1.05;

  // Place thigh bone pivot proximally for a natural pendulum lever arm while
  // keeping the skin-weight envelope centered squarely on the fleshy mid-thigh.
  const thighPivotFrac = 0.34;
  const thighY_L = hipL[1] + (kneeL[1] - hipL[1]) * thighPivotFrac;
  const thighY_R = hipR[1] + (kneeR[1] - hipR[1]) * thighPivotFrac;
  const thighX_L = hipL[0] + (kneeL[0] - hipL[0]) * thighPivotFrac + 0.008 * sH;
  const thighX_R = hipR[0] + (kneeR[0] - hipR[0]) * thighPivotFrac - 0.008 * sH;
  const thighZ_L = hipL[2] + (kneeL[2] - hipL[2]) * thighPivotFrac + 0.006 * sH;
  const thighZ_R = hipR[2] + (kneeR[2] - hipR[2]) * thighPivotFrac + 0.006 * sH;
  const thighLen = 0.072 * sH;

  const thighEnvFrac = 0.48;
  const thighEnvY_L = hipL[1] + (kneeL[1] - hipL[1]) * thighEnvFrac;
  const thighEnvY_R = hipR[1] + (kneeR[1] - hipR[1]) * thighEnvFrac;
  const thighEnvX_L = hipL[0] + (kneeL[0] - hipL[0]) * thighEnvFrac + 0.008 * sH;
  const thighEnvX_R = hipR[0] + (kneeR[0] - hipR[0]) * thighEnvFrac - 0.008 * sH;
  const thighEnvZ_L = hipL[2] + (kneeL[2] - hipL[2]) * thighEnvFrac + 0.006 * sH;
  const thighEnvZ_R = hipR[2] + (kneeR[2] - hipR[2]) * thighEnvFrac + 0.006 * sH;

  const bustRx = (0.078 + 0.020 * chestVol) * sH;
  const bustRy = (0.080 + 0.022 * chestVol) * sH;
  const bustRz = (0.074 + 0.026 * chestVol) * sH;

  const gluteRx = (0.090 + 0.022 * gluteVol) * sH;
  const gluteRy = (0.112 + 0.022 * gluteVol) * sH;
  const gluteRz = (0.092 + 0.028 * gluteVol) * sH;

  const thighRx = (0.092 + 0.024 * thighVol) * sH;
  const thighRy = (0.132 + 0.022 * thighVol) * sH;
  const thighRz = (0.098 + 0.024 * thighVol) * sH;

  const boneWorldPositions: Record<SoftBodyBoneId, [number, number, number]> = {
    bust1_L: [bustX, bustY, bust1Z],
    bust2_L: [bustX * 1.04, bustY - 0.006 * sH, bust2Z],
    bust1_R: [-bustX, bustY, bust1Z],
    bust2_R: [-bustX * 1.04, bustY - 0.006 * sH, bust2Z],
    glute_L: [gluteX, gluteY, gluteBaseZ],
    glute_R: [-gluteX, gluteY, gluteBaseZ],
    thigh_L: [thighX_L, thighY_L, thighZ_L],
    thigh_R: [thighX_R, thighY_R, thighZ_R],
  };

  const tipWorldPositions: Record<SoftBodyTipNodeId, [number, number, number]> = {
    bust2_end_L: [bustX * 1.08, bustY - 0.012 * sH, bustEndZ],
    bust2_end_R: [-bustX * 1.08, bustY - 0.012 * sH, bustEndZ],
    glute_end_L: [gluteX * 1.06, gluteY - 0.018 * sH, gluteEndZ],
    glute_end_R: [-gluteX * 1.06, gluteY - 0.018 * sH, gluteEndZ],
    thigh_end_L: [thighX_L + 0.010 * sH, thighY_L - 0.014 * sH, thighZ_L + thighLen],
    thigh_end_R: [thighX_R - 0.010 * sH, thighY_R - 0.014 * sH, thighZ_R + thighLen],
  };

  return {
    boneWorldPositions,
    tipWorldPositions,
    bustCenterL: [bustX * 1.04, bustY, (bust1Z + bustApexZ) * 0.52],
    bustCenterR: [-bustX * 1.04, bustY, (bust1Z + bustApexZ) * 0.52],
    bustRx,
    bustRy,
    bustRz,
    gluteCenterL: [gluteX, gluteY, (gluteBaseZ + glutePeakZ) * 0.56],
    gluteCenterR: [-gluteX, gluteY, (gluteBaseZ + glutePeakZ) * 0.56],
    gluteRx,
    gluteRy,
    gluteRz,
    thighCenterL: [thighEnvX_L, thighEnvY_L, thighEnvZ_L],
    thighCenterR: [thighEnvX_R, thighEnvY_R, thighEnvZ_R],
    thighRx,
    thighRy,
    thighRz,
    heightScale: sH,
  };
}

/**
 * Re-normalizes and blends a single vertex's 4-slot skinning array with
 * 1 or 2 soft-tissue secondary bones, strictly preserving `sum === 1.0`
 * and `<= 4` influences per vertex.
 */
function injectSoftWeights(
  skinIndices: Uint16Array,
  skinWeights: Float32Array,
  v: number,
  additions: ReadonlyArray<readonly [number, number]>
): void {
  const base = v * 4;
  let totalAdd = 0;
  for (let i = 0; i < additions.length; i++) totalAdd += additions[i][1];
  if (totalAdd <= 0.004) return;
  const clampedAdd = Math.min(0.90, totalAdd);
  const scaleAdd = clampedAdd / totalAdd;
  const keepScale = 1.0 - clampedAdd;

  const entries: Array<[number, number]> = [];
  for (let k = 0; k < 4; k++) {
    const w = skinWeights[base + k];
    if (w > 1e-5) {
      entries.push([skinIndices[base + k], w * keepScale]);
    }
  }
  for (let i = 0; i < additions.length; i++) {
    const [bIdx, w] = additions[i];
    if (w <= 0.003) continue;
    const scaled = w * scaleAdd;
    const existing = entries.find((e) => e[0] === bIdx);
    if (existing) existing[1] += scaled;
    else entries.push([bIdx, scaled]);
  }

  entries.sort((a, b) => b[1] - a[1]);
  const keep = Math.min(4, entries.length);
  let sum = 0;
  for (let k = 0; k < keep; k++) sum += entries[k][1];
  if (sum <= 0) return;

  for (let k = 0; k < 4; k++) {
    if (k < keep) {
      skinIndices[base + k] = entries[k][0];
      skinWeights[base + k] = entries[k][1] / sum;
    } else {
      skinIndices[base + k] = 0;
      skinWeights[base + k] = 0;
    }
  }
  // Eliminate Float32 rounding drift
  const fSum =
    skinWeights[base] + skinWeights[base + 1] + skinWeights[base + 2] + skinWeights[base + 3];
  if (fSum > 0) skinWeights[base] += 1 - fSum;
}

/**
 * Applies volume-scaled procedural soft-tissue weights onto `JOINTS_0` / `WEIGHTS_0`
 * for breasts (`bust1_L/R`, `bust2_L/R`), glutes (`glute_L/R`), and upper thighs
 * (`thigh_L/R`), while strictly pinning the sternum cleavage midline, gluteal cleft,
 * perineal saddle, and knee/hip hinges to the core skeleton.
 */
export function applySoftBodySkinWeights(
  mesh: MeshData,
  landmarks: readonly AnatomicalLandmark[],
  skinIndices: Uint16Array,
  skinWeights: Float32Array,
  boneIndexById: Readonly<Record<string, number>>,
  ctx?: SoftBodyWeightContext
): Record<SoftBodyBoneId, number> {
  const coverage: Record<SoftBodyBoneId, number> = {
    bust1_L: 0,
    bust2_L: 0,
    bust1_R: 0,
    bust2_R: 0,
    glute_L: 0,
    glute_R: 0,
    thigh_L: 0,
    thigh_R: 0,
  };

  const sexBlend = ctx?.sexBlend ?? 1.0;
  const chestVol = ctx?.chestVolume ?? 0.56;
  const chestProj = ctx?.chestProjection ?? 0.58;
  const gluteVol = ctx?.gluteVolume ?? 0.60;
  const thighVol = ctx?.thighVolume ?? 0.54;
  const subTags = ctx?.subTags;

  const anchors = computeSoftBodyAnchors(landmarks, mesh, ctx);
  const sH = anchors.heightScale;

  const byId = new Map(landmarks.map((l) => [l.id, l.position]));
  const pelvis = getLm(byId, 'pelvis', [0, 0.90, 0]);
  const kneeL = getLm(byId, 'knee_L', [0.092, 0.48, 0.008]);
  const hipL = getLm(byId, 'hip_L', [0.092, 0.89, 0]);
  const chest = getLm(byId, 'chest', [0, 1.24, 0]);
  const neck = getLm(byId, 'neck', [0, 1.44, 0]);

  // Coherent soft-tissue peak weights scaled continuously by sculpted volume & sex blend.
  // Designed so the mesh ACTUALLY tracks the moving soft-body bones (65–88% on breasts,
  // 50–68% on glutes, 38–52% on upper thighs) instead of leaving bones shearing through
  // rigid core-weighted skin. Sternum, gluteal cleft, perineum, hip seam & knees stay pinned.
  const bustMassFactor = (0.20 + 0.80 * sexBlend) * (0.58 + 0.42 * chestVol) * (0.76 + 0.24 * chestProj);
  const bust1Peak = clamp(0.84 * bustMassFactor, 0.08, 0.68);
  const bust2Peak = clamp(0.32 * bustMassFactor, 0.025, 0.24);

  const gluteMassFactor = (0.30 + 0.70 * sexBlend) * (0.58 + 0.42 * gluteVol);
  const glutePeak = clamp(0.76 * gluteMassFactor, 0.08, 0.68);

  const thighMassFactor = (0.42 + 0.58 * sexBlend) * (0.58 + 0.42 * thighVol);
  const thighPeak = clamp(0.56 * thighMassFactor, 0.06, 0.52);

  const bBust1L = boneIndexById.bust1_L;
  const bBust2L = boneIndexById.bust2_L;
  const bBust1R = boneIndexById.bust1_R;
  const bBust2R = boneIndexById.bust2_R;
  const bGluteL = boneIndexById.glute_L;
  const bGluteR = boneIndexById.glute_R;
  const bThighL = boneIndexById.thigh_L;
  const bThighR = boneIndexById.thigh_R;

  const pos = mesh.positions;
  const regs = mesh.regionIds;
  const vCount = pos.length / 3;
  const isDefaultRegion = !regs;

  for (let v = 0; v < vCount; v++) {
    const px = pos[v * 3];
    const py = pos[v * 3 + 1];
    const pz = pos[v * 3 + 2];
    const ax = Math.abs(px);
    const isLeft = px >= 0;
    const reg = regs ? regs[v] : 255;

    // 1. BREAST / PECTORAL ENVELOPE (upper torso anterior only; protects sternum midline & back)
    if (
      (reg === 2 || reg === 3 || isDefaultRegion) &&
      pz > chest[2] + 0.02 * sH &&
      py > anchors.bustCenterL[1] - anchors.bustRy * 1.18 &&
      py < Math.min(neck[1] - 0.04 * sH, anchors.bustCenterL[1] + anchors.bustRy * 1.18)
    ) {
      const bc = isLeft ? anchors.bustCenterL : anchors.bustCenterR;
      const dx = (px - bc[0]) / anchors.bustRx;
      const dy = (py - bc[1]) / anchors.bustRy;
      const dz = (pz - bc[2]) / anchors.bustRz;
      const r2 = dx * dx + dy * dy + dz * dz;

      // Sub-tag boost on concentric breast portal rings (still smoothly faded at loop0 & sternum)
      let portalBoost = 1.0;
      if (subTags) {
        const st = subTags[v];
        if (st === SUBTAG_CHEST_APEX) portalBoost = 1.12;
        else if (st >= SUBTAG_CHEST_RING_BASE && st < SUBTAG_CHEST_APEX) portalBoost = 1.04;
        else if (st === SUBTAG_CHEST_LOOP0) portalBoost = 0.25;
      }

      const env = smoothstep(1.25, 0.22, Math.sqrt(r2));
      const sternumGuard = smoothstep(0.011 * sH, 0.034 * sH, ax);
      const frontGuard = smoothstep(chest[2] + 0.024 * sH, chest[2] + 0.060 * sH, pz);
      const baseMask = env * sternumGuard * frontGuard * portalBoost;

      if (baseMask > 0.015) {
        const w1 = bust1Peak * clamp(baseMask, 0, 1);
        const apexZStart = anchors.boneWorldPositions.bust1_L[2] + 0.024 * sH;
        const apexZFull = anchors.tipWorldPositions.bust2_end_L[2] - 0.016 * sH;
        const distalMask = smoothstep(apexZStart, Math.max(apexZStart + 0.02 * sH, apexZFull), pz);
        const w2 = bust2Peak * clamp(baseMask * distalMask, 0, 1);

        if (w1 > 0.008 || w2 > 0.008) {
          if (isLeft) {
            injectSoftWeights(skinIndices, skinWeights, v, [
              [bBust1L, w1],
              [bBust2L, w2],
            ]);
            if (w1 > 0.01) coverage.bust1_L++;
            if (w2 > 0.01) coverage.bust2_L++;
          } else {
            injectSoftWeights(skinIndices, skinWeights, v, [
              [bBust1R, w1],
              [bBust2R, w2],
            ]);
            if (w1 > 0.01) coverage.bust1_R++;
            if (w2 > 0.01) coverage.bust2_R++;
          }
        }
      }
    }

    // 2. GLUTEAL CUSHION ENVELOPE (posterior pelvis only; protects gluteal cleft & perineal saddle)
    if (
      (reg === 4 || reg === 9 || isDefaultRegion) &&
      pz < pelvis[2] - 0.03 * sH &&
      py > pelvis[1] - 0.175 * sH &&
      py < pelvis[1] + 0.095 * sH
    ) {
      const gc = isLeft ? anchors.gluteCenterL : anchors.gluteCenterR;
      const dx = (px - gc[0]) / anchors.gluteRx;
      const dy = (py - gc[1]) / anchors.gluteRy;
      const dz = (pz - gc[2]) / anchors.gluteRz;
      const r = Math.sqrt(dx * dx + dy * dy + dz * dz);

      const env = smoothstep(1.28, 0.25, r);
      const cleftGuard = smoothstep(0.014 * sH, 0.038 * sH, ax);
      const backGuard = smoothstep(pelvis[2] - 0.034 * sH, pelvis[2] - 0.072 * sH, pz);
      const perinealGuard = smoothstep(pelvis[1] - 0.165 * sH, pelvis[1] - 0.105 * sH, py);
      const wG = glutePeak * env * cleftGuard * backGuard * perinealGuard;

      if (wG > 0.008) {
        injectSoftWeights(skinIndices, skinWeights, v, [[isLeft ? bGluteL : bGluteR, wG]]);
        if (isLeft) coverage.glute_L++;
        else coverage.glute_R++;
      }
    }

    // 3. UPPER THIGH MASS ENVELOPE (cylindrical sleeve around mid-proximal thigh; protects inguinal fold, inner seam, hands & knee)
    if (
      (reg === 9 || (reg === 4 && ax < 0.22 * sH) || isDefaultRegion) &&
      py > kneeL[1] + 0.065 * sH &&
      py < hipL[1] - 0.055 * sH
    ) {
      const tc = isLeft ? anchors.thighCenterL : anchors.thighCenterR;
      const dx = (px - tc[0]) / anchors.thighRx;
      const dy = (py - tc[1]) / anchors.thighRy;
      const dz = (pz - tc[2]) / anchors.thighRz;
      // Separate vertical sleeve bell from outer radial guard so fuller thighs
      // receive higher volume-scaled weights rather than falling outside the bone core.
      const rRadial = Math.sqrt(dx * dx + dz * dz);
      const bandEnv = smoothstep(1.18, 0.08, Math.abs(dy));
      const radialEnv = smoothstep(1.42, 0.65, rRadial);
      const innerSeamGuard = smoothstep(0.018 * sH, 0.048 * sH, ax);
      const kneeGuard = smoothstep(kneeL[1] + 0.068 * sH, kneeL[1] + 0.15 * sH, py);
      const groinGuard = smoothstep(hipL[1] - 0.055 * sH, hipL[1] - 0.135 * sH, py);
      const wT = thighPeak * bandEnv * radialEnv * innerSeamGuard * kneeGuard * groinGuard;

      if (wT > 0.008) {
        injectSoftWeights(skinIndices, skinWeights, v, [[isLeft ? bThighL : bThighR, wT]]);
        if (isLeft) coverage.thigh_L++;
        else coverage.thigh_R++;
      }
    }
  }

  return coverage;
}

/**
 * Strips soft-tissue secondary bone weights from rigid armor shells (e.g. steel
 * plate cuirass, buckles, trim belts) and renormalizes cleanly onto core bones.
 */
export function stripSoftBodyWeightsToCore(
  skinIndices: number[] | Uint16Array,
  skinWeights: number[] | Float32Array,
  coreBoneCount: number,
  fallbackBoneIndex: number
): void {
  const vCount = skinIndices.length / 4;
  for (let v = 0; v < vCount; v++) {
    const base = v * 4;
    let sum = 0;
    let hasSoft = false;
    for (let k = 0; k < 4; k++) {
      if (skinIndices[base + k] >= coreBoneCount && skinWeights[base + k] > 0) {
        skinIndices[base + k] = 0;
        skinWeights[base + k] = 0;
        hasSoft = true;
      } else {
        sum += skinWeights[base + k];
      }
    }
    if (!hasSoft) continue;
    if (sum <= 1e-6) {
      skinIndices[base] = fallbackBoneIndex;
      skinWeights[base] = 1;
      for (let k = 1; k < 4; k++) {
        skinIndices[base + k] = 0;
        skinWeights[base + k] = 0;
      }
    } else {
      for (let k = 0; k < 4; k++) {
        skinWeights[base + k] /= sum;
      }
    }
  }
}

/**
 * Builds anatomical sphere/capsule collider specs preventing breasts from
 * collapsing into the ribcage or clipping with crossing arms, and preventing
 * glutes/thighs from interpenetrating opposite limbs during strides.
 */
export function buildSoftBodyColliders(
  landmarks: readonly AnatomicalLandmark[]
): SoftBodyColliderSpec[] {
  const byId = new Map(landmarks.map((l) => [l.id, l.position]));
  const head = getLm(byId, 'head', [0, 1.56, 0.015]);
  const sH = Math.max(1.2, Math.min(2.3, head[1] + 0.14)) / 1.72;

  const shL = getLm(byId, 'shoulder_L', [0.18, 1.38, 0]);
  const elL = getLm(byId, 'elbow_L', [0.30, 1.13, 0]);
  const shR = getLm(byId, 'shoulder_R', [-0.18, 1.38, 0]);
  const elR = getLm(byId, 'elbow_R', [-0.30, 1.13, 0]);
  const wrL = getLm(byId, 'wrist_L', [0.40, 0.88, 0.02]);
  const wrR = getLm(byId, 'wrist_R', [-0.40, 0.88, 0.02]);
  const hipL = getLm(byId, 'hip_L', [0.09, 0.89, 0]);
  const knL = getLm(byId, 'knee_L', [0.09, 0.48, 0.008]);
  const hipR = getLm(byId, 'hip_R', [-0.09, 0.89, 0]);
  const knR = getLm(byId, 'knee_R', [-0.09, 0.48, 0.008]);

  const rel = (a: [number, number, number], b: [number, number, number], scale = 1): [number, number, number] => [
    (a[0] - b[0]) * scale,
    (a[1] - b[1]) * scale,
    (a[2] - b[2]) * scale,
  ];

  return [
    { groupName: 'spine', boneId: 'spine', offset: [0, 0, -0.012 * sH], radius: 0.086 * sH },
    { groupName: 'chest', boneId: 'chest', offset: [0, 0.01 * sH, -0.018 * sH], radius: 0.080 * sH },
    { groupName: 'pelvis_back', boneId: 'pelvis', offset: [0, -0.02 * sH, 0.022 * sH], radius: 0.086 * sH },
    {
      groupName: 'shoulder_L',
      boneId: 'shoulder_L',
      offset: [0, 0, 0],
      tail: rel(elL, shL, 0.85),
      radius: 0.044 * sH,
    },
    {
      groupName: 'shoulder_R',
      boneId: 'shoulder_R',
      offset: [0, 0, 0],
      tail: rel(elR, shR, 0.85),
      radius: 0.044 * sH,
    },
    {
      groupName: 'elbow_L',
      boneId: 'elbow_L',
      offset: [0, 0, 0],
      tail: rel(wrL, elL, 0.85),
      radius: 0.032 * sH,
    },
    {
      groupName: 'elbow_R',
      boneId: 'elbow_R',
      offset: [0, 0, 0],
      tail: rel(wrR, elR, 0.85),
      radius: 0.032 * sH,
    },
    {
      groupName: 'hip_L',
      boneId: 'hip_L',
      offset: [0, -0.04 * sH, 0],
      tail: rel(knL, hipL, 0.65),
      radius: 0.068 * sH,
    },
    {
      groupName: 'hip_R',
      boneId: 'hip_R',
      offset: [0, -0.04 * sH, 0],
      tail: rel(knR, hipR, 0.65),
      radius: 0.068 * sH,
    },
  ];
}

interface RuntimeCollider {
  groupName: string;
  bone: THREE.Object3D;
  offset: THREE.Vector3;
  tail: THREE.Vector3 | null;
  radius: number;
}

interface RuntimeSpringJoint {
  bone: THREE.Bone;
  child: THREE.Object3D;
  region: 'bust' | 'glute' | 'thigh';
  restQuat: THREE.Quaternion;
  restLocalMatrix: THREE.Matrix4;
  restChildOffset: THREE.Vector3;
  restAxis: THREE.Vector3;
  center: THREE.Object3D | null;
  colliders: RuntimeCollider[];
  baseFreqHz: number;
  baseDampingRatio: number;
  baseStiffness: number;
  baseDragForce: number;
  hitRadius: number;
  maxConeAngleRad: number;
  restLength: number;
  tailInCenter: THREE.Vector3;
  priorInCenter: THREE.Vector3;
  targetWorld: THREE.Vector3;
}

const FIXED_SUBSTEP = 1 / 120;
const MAX_FRAME_DT = 0.05;

/**
 * Frame-rate-independent `VRMC_springBone` 1.0 Verlet solver upgraded with:
 * - Fixed 1/120 s sub-stepping & exponential damping (identical feel at 30/60/120+ Hz)
 * - Center-frame (`root`) tracking so world locomotion causes zero false drag
 * - Snapshot-first animated target lengths so parent springs never corrupt child lengths
 * - Physiological angular cone clamps preventing inversion on teleports/clip jumps
 * - Sphere & capsule collider push-out with fixed-length re-projection
 */
export class SoftBodySpringController {
  private readonly joints: RuntimeSpringJoint[] = [];
  private readonly centers = new Map<THREE.Object3D, THREE.Matrix4>();
  private accumulator = 0;
  private initialized = false;
  private lastClipTag = '';

  // Pre-allocated scratch math objects (zero per-frame GC allocations)
  private readonly tmpFrame = new THREE.Matrix4();
  private readonly tmpInvFrame = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpAim = new THREE.Vector3();
  private readonly tmpCurr = new THREE.Vector3();
  private readonly tmpNext = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpColA = new THREE.Vector3();
  private readonly tmpColB = new THREE.Vector3();
  private readonly tmpColDelta = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpClampAxis = new THREE.Vector3();

  constructor(
    skeleton: THREE.Skeleton,
    nodeById: ReadonlyMap<string, THREE.Object3D>,
    landmarks: readonly AnatomicalLandmark[]
  ) {
    const rootNode = nodeById.get('root') ?? skeleton.bones[0] ?? null;
    if (rootNode) this.centers.set(rootNode, new THREE.Matrix4());

    const colliderSpecs = buildSoftBodyColliders(landmarks);
    const collidersByGroup = new Map<string, RuntimeCollider[]>();
    for (const c of colliderSpecs) {
      const bone = nodeById.get(c.boneId);
      if (!bone) continue;
      const rc: RuntimeCollider = {
        groupName: c.groupName,
        bone,
        offset: new THREE.Vector3(...c.offset),
        tail: c.tail ? new THREE.Vector3(...c.tail) : null,
        radius: c.radius,
      };
      const arr = collidersByGroup.get(c.groupName) ?? [];
      arr.push(rc);
      collidersByGroup.set(c.groupName, arr);
    }

    rootNode?.updateMatrixWorld(true);

    for (const chain of SOFT_BODY_SPRING_CHAINS) {
      const obstacles: RuntimeCollider[] = [];
      for (const gName of chain.colliderGroupNames) {
        const list = collidersByGroup.get(gName);
        if (list) obstacles.push(...list);
      }
      for (const jSpec of chain.joints) {
        const bone = nodeById.get(jSpec.boneId);
        const child = nodeById.get(jSpec.childId);
        if (!(bone instanceof THREE.Bone) || !child) continue;
        const restChildWorld = child.getWorldPosition(new THREE.Vector3());
        const offset = bone.worldToLocal(restChildWorld);
        if (offset.lengthSq() < 1e-8) continue;

        this.joints.push({
          bone,
          child,
          region: jSpec.region,
          restQuat: bone.quaternion.clone(),
          restLocalMatrix: bone.matrix.clone(),
          restChildOffset: offset.clone(),
          restAxis: offset.clone().normalize(),
          center: rootNode,
          colliders: obstacles,
          baseFreqHz: jSpec.baseFreqHz,
          baseDampingRatio: jSpec.baseDampingRatio,
          baseStiffness: jSpec.baseStiffness,
          baseDragForce: jSpec.baseDragForce,
          hitRadius: jSpec.hitRadius,
          maxConeAngleRad: jSpec.maxConeAngleRad,
          restLength: offset.length(),
          tailInCenter: new THREE.Vector3(),
          priorInCenter: new THREE.Vector3(),
          targetWorld: new THREE.Vector3(),
        });
      }
    }

    this.reset();
  }

  get jointCount(): number {
    return this.joints.length;
  }

  getActiveBoneWorldOffset(boneId: SoftBodyBoneId): THREE.Vector3 | null {
    const j = this.joints.find((e) => e.bone.name === boneId);
    if (!j) return null;
    return j.child.getWorldPosition(new THREE.Vector3());
  }

  reset(): void {
    this.accumulator = 0;
    for (const j of this.joints) {
      j.bone.quaternion.copy(j.restQuat);
      j.bone.updateMatrix();
      j.bone.updateWorldMatrix(false, true);
    }
    this.updateCenterInverses();
    for (const j of this.joints) {
      j.tailInCenter.setFromMatrixPosition(j.child.matrixWorld);
      if (j.center) {
        j.tailInCenter.applyMatrix4(this.centers.get(j.center)!);
      }
      j.priorInCenter.copy(j.tailInCenter);
    }
    this.initialized = true;
  }

  /**
   * Notifies the solver when the active animation clip changes so large pose
   * discontinuities re-anchor smoothly without explosive velocity spikes.
   */
  notifyClipChange(clipName: string): void {
    if (clipName !== this.lastClipTag) {
      this.lastClipTag = clipName;
      this.reset();
    }
  }

  private updateCenterInverses(): void {
    for (const [node, inv] of this.centers) {
      node.updateMatrixWorld(true);
      inv.copy(node.matrixWorld).invert();
    }
  }

  private projectCollider(col: RuntimeCollider, tip: THREE.Vector3, hitRadius: number): boolean {
    this.tmpColA.copy(col.offset).applyMatrix4(col.bone.matrixWorld);
    this.tmpColDelta.subVectors(tip, this.tmpColA);
    if (col.tail) {
      this.tmpColB.copy(col.tail).applyMatrix4(col.bone.matrixWorld).sub(this.tmpColA);
      const lenSq = this.tmpColB.lengthSq();
      const t = lenSq > 1e-10 ? clamp(this.tmpColDelta.dot(this.tmpColB) / lenSq, 0, 1) : 0;
      this.tmpColDelta.addScaledVector(this.tmpColB, -t);
    }
    const minDist = col.radius + hitRadius;
    const distSq = this.tmpColDelta.lengthSq();
    if (distSq >= minDist * minDist) return false;
    const d = Math.sqrt(distSq);
    if (d > 1e-6) tip.addScaledVector(this.tmpColDelta, (minDist - d) / d);
    else tip.y += minDist;
    return true;
  }

  step(rawDt: number, params: BodyPhysicsParams): void {
    if (this.joints.length === 0) return;
    if (!params.enabled || params.intensity <= 0.001) {
      if (this.initialized) {
        this.reset();
        this.initialized = false;
      }
      return;
    }
    if (!this.initialized) {
      this.reset();
    }

    const clampedDt = clamp(rawDt, 0, MAX_FRAME_DT);
    if (clampedDt <= 0) return;

    // Ensure world matrices reflect latest AnimationMixer pose before snapshot
    for (const [node] of this.centers) node.updateMatrixWorld(true);
    for (const j of this.joints) {
      j.targetWorld.setFromMatrixPosition(j.child.matrixWorld);
    }

    this.accumulator += clampedDt;
    // Cap catch-up sub-steps to 6 (50 ms max) for guaranteed smooth frame budgets
    const subSteps = Math.min(6, Math.max(1, Math.floor(this.accumulator / FIXED_SUBSTEP)));
    const dt = FIXED_SUBSTEP;
    this.accumulator = Math.max(0, this.accumulator - subSteps * FIXED_SUBSTEP);

    // Map normalized 0..1 UI sliders cleanly around the lively athletic baseline
    const freqMul = 0.60 + params.stiffness * 0.90; // 0.60..1.50 (default 0.45 -> ~1.005)
    const dampMul = 0.45 + params.damping * 1.50;   // 0.45..1.95 (default 0.36 -> ~0.99)
    const intensity = clamp(params.intensity, 0, 1.8);

    for (let s = 0; s < subSteps; s++) {
      this.updateCenterInverses();
      for (const j of this.joints) {
        const regionScale =
          j.region === 'bust'
            ? clamp(params.bustScale, 0, 1.5)
            : j.region === 'glute'
            ? clamp(params.gluteScale, 0, 1.5)
            : clamp(params.thighScale, 0, 1.5);
        const effIntensity = clamp(intensity * regionScale, 0, 2.0);
        if (effIntensity <= 0.005) {
          j.bone.quaternion.copy(j.restQuat);
          j.bone.updateWorldMatrix(false, true);
          j.tailInCenter.setFromMatrixPosition(j.child.matrixWorld);
          if (j.center) j.tailInCenter.applyMatrix4(this.centers.get(j.center)!);
          j.priorInCenter.copy(j.tailInCenter);
          continue;
        }

        // Compose the bone's animated rest frame in world space
        this.tmpFrame.copy(j.restLocalMatrix);
        if (j.bone.parent) this.tmpFrame.premultiply(j.bone.parent.matrixWorld);
        this.tmpPos.setFromMatrixPosition(this.tmpFrame);

        const len = Math.max(1e-4, j.restLength);
        // Animated rest tip position in world space (target equilibrium for harmonic spring)
        this.tmpAim.copy(j.restChildOffset).applyMatrix4(this.tmpFrame);

        this.tmpCurr.copy(j.tailInCenter);
        this.tmpNext.copy(j.priorInCenter);
        if (j.center) {
          this.tmpCurr.applyMatrix4(j.center.matrixWorld);
          this.tmpNext.applyMatrix4(j.center.matrixWorld);
        }

        // Length-normalized 2nd-order damped harmonic oscillator (frame-rate independent):
        //   ẍ + 2ζω_n ẋ + ω_n² (x - x_rest) = 0
        // Scales restoring force proportionally to actual displacement rather than
        // raw bone-length-distorting unit vectors, giving clear natural follow-through
        // across Walk, Run, Slash, and Two-Hand Strike.
        const omega = Math.PI * 2 * j.baseFreqHz * freqMul;
        const zeta = clamp(j.baseDampingRatio * dampMul, 0.08, 0.95);
        const dampFactor = Math.exp(-2 * zeta * omega * dt);
        const springK = Math.min(0.45, omega * omega * dt * dt);

        // Velocity term
        this.tmpNext
          .subVectors(this.tmpCurr, this.tmpNext)
          .multiplyScalar(dampFactor)
          .add(this.tmpCurr);
        // Restoring harmonic spring term (tmpAim holds restTipWorld - curr)
        this.tmpAim.sub(this.tmpCurr);
        this.tmpNext.addScaledVector(this.tmpAim, springK);

        // Enforce fixed rest bone length
        this.tmpNext.sub(this.tmpPos).setLength(len).add(this.tmpPos);

        // Project outside torso, arm, and opposite-leg colliders
        for (let c = 0; c < j.colliders.length; c++) {
          if (this.projectCollider(j.colliders[c], this.tmpNext, j.hitRadius)) {
            this.tmpNext.sub(this.tmpPos).setLength(len).add(this.tmpPos);
          }
        }

        // Convert solved world tail direction into bone-local direction & apply soft-knee cone barrier
        this.tmpInvFrame.copy(this.tmpFrame).invert();
        this.tmpDir.copy(this.tmpNext).applyMatrix4(this.tmpInvFrame).normalize();
        const maxAngle = j.maxConeAngleRad;
        const kneeStart = maxAngle * 0.68;
        const kneeHeadroom = Math.max(1e-4, maxAngle - kneeStart);
        const dot = clamp(j.restAxis.dot(this.tmpDir), -1, 1);
        const rawAngle = Math.acos(dot);

        // Smooth tanh barrier prevents harsh flat-top pinning on high-energy Run / Strike peaks
        let solvedAngle = rawAngle;
        if (rawAngle > kneeStart && rawAngle > 1e-5) {
          solvedAngle = kneeStart + kneeHeadroom * Math.tanh((rawAngle - kneeStart) / kneeHeadroom);
        }

        if (rawAngle > 1e-5) {
          this.tmpClampAxis.crossVectors(j.restAxis, this.tmpDir);
          if (this.tmpClampAxis.lengthSq() > 1e-8) {
            this.tmpClampAxis.normalize();
            // Store constrained physical direction in Verlet history so zero rebound energy builds up
            if (solvedAngle < rawAngle) {
              this.tmpQuat.setFromAxisAngle(this.tmpClampAxis, solvedAngle);
              this.tmpDir.copy(j.restAxis).applyQuaternion(this.tmpQuat).normalize();
              this.tmpNext.copy(this.tmpDir).multiplyScalar(len).applyMatrix4(this.tmpFrame);
            }
            // Linear visual amplitude scaling via effIntensity (keeps spring phase natural).
            // Smoothly expands cone headroom above 1.0x so Lively/Extra visibly increase
            // motion while preserving physiological limits (zero inversion or blowup).
            const coneScale = effIntensity > 1 ? Math.min(1.55, 1 + (effIntensity - 1) * 0.55) : 1.0;
            const appliedAngle = Math.min(maxAngle * 1.15 * coneScale, solvedAngle * effIntensity);
            this.tmpQuat.setFromAxisAngle(this.tmpClampAxis, appliedAngle);
            this.tmpDir.copy(j.restAxis).applyQuaternion(this.tmpQuat).normalize();
          } else {
            this.tmpDir.copy(j.restAxis);
          }
        } else {
          this.tmpDir.copy(j.restAxis);
        }

        j.priorInCenter.copy(j.tailInCenter);
        j.tailInCenter.copy(this.tmpNext);
        if (j.center) j.tailInCenter.applyMatrix4(this.centers.get(j.center)!);

        this.tmpQuat.setFromUnitVectors(j.restAxis, this.tmpDir);
        j.bone.quaternion.copy(j.restQuat).multiply(this.tmpQuat);
        j.bone.updateWorldMatrix(false, true);
      }
    }
  }
}

export interface VrmcSpringBoneExtension {
  specVersion: '1.0';
  colliders: Array<{
    node: number;
    shape: {
      sphere?: { offset: [number, number, number]; radius: number };
      capsule?: { offset: [number, number, number]; tail: [number, number, number]; radius: number };
    };
  }>;
  colliderGroups: Array<{
    name: string;
    colliders: number[];
  }>;
  springs: Array<{
    name: string;
    center: number;
    colliderGroups: number[];
    joints: Array<{
      node: number;
      stiffness?: number;
      dragForce?: number;
      gravityPower?: number;
      gravityDir?: [number, number, number];
      hitRadius?: number;
    }>;
  }>;
}

/**
 * Builds a valid `VRMC_springBone` 1.0 JSON extension referencing the exported
 * glTF node indices by name.
 */
export function buildVrmcSpringBoneExtension(
  gltfJson: Record<string, unknown>,
  landmarks: readonly AnatomicalLandmark[],
  params: BodyPhysicsParams = DEFAULT_LIVELY_BODY_PHYSICS
): VrmcSpringBoneExtension | null {
  const nodes = (gltfJson.nodes as Array<{ name?: string }> | undefined) ?? [];
  const nodeIndexByName = new Map<string, number>();
  for (let i = 0; i < nodes.length; i++) {
    const name = nodes[i]?.name;
    if (name && !nodeIndexByName.has(name)) nodeIndexByName.set(name, i);
  }

  const stiffMul = 0.60 + params.stiffness * 0.90;
  const dragMul = 0.45 + params.damping * 1.50;

  const colliders: VrmcSpringBoneExtension['colliders'] = [];
  const colliderGroups: VrmcSpringBoneExtension['colliderGroups'] = [];
  const groupIdxByName = new Map<string, number>();

  for (const spec of buildSoftBodyColliders(landmarks)) {
    const nodeIdx = nodeIndexByName.get(spec.boneId);
    if (nodeIdx === undefined) continue;
    const colIdx = colliders.length;
    colliders.push({
      node: nodeIdx,
      shape: spec.tail
        ? { capsule: { offset: spec.offset, tail: spec.tail, radius: spec.radius } }
        : { sphere: { offset: spec.offset, radius: spec.radius } },
    });
    const gIdx = groupIdxByName.get(spec.groupName);
    if (gIdx === undefined) {
      groupIdxByName.set(spec.groupName, colliderGroups.length);
      colliderGroups.push({ name: spec.groupName, colliders: [colIdx] });
    } else {
      colliderGroups[gIdx].colliders.push(colIdx);
    }
  }

  const springs: VrmcSpringBoneExtension['springs'] = [];
  const rootIdx = nodeIndexByName.get('root') ?? 0;

  for (const chain of SOFT_BODY_SPRING_CHAINS) {
    const tipIdx = nodeIndexByName.get(chain.tipId);
    if (tipIdx === undefined) continue;

    const jointEntries: VrmcSpringBoneExtension['springs'][number]['joints'] = [];
    let valid = true;
    for (const j of chain.joints) {
      const nIdx = nodeIndexByName.get(j.boneId);
      if (nIdx === undefined) {
        valid = false;
        break;
      }
      jointEntries.push({
        node: nIdx,
        stiffness: Number((j.baseStiffness * stiffMul).toFixed(4)),
        dragForce: Number(clamp(j.baseDragForce * dragMul, 0.04, 0.92).toFixed(4)),
        gravityPower: 0,
        gravityDir: [0, -1, 0],
        hitRadius: j.hitRadius,
      });
    }
    if (!valid || jointEntries.length === 0) continue;
    jointEntries.push({ node: tipIdx });

    const groupIndices: number[] = [];
    for (const gName of chain.colliderGroupNames) {
      const idx = groupIdxByName.get(gName);
      if (idx !== undefined) groupIndices.push(idx);
    }

    springs.push({
      name: chain.name,
      center: rootIdx,
      colliderGroups: groupIndices,
      joints: jointEntries,
    });
  }

  if (springs.length === 0) return null;
  return {
    specVersion: '1.0',
    colliders,
    colliderGroups,
    springs,
  };
}

/**
 * Injects the `VRMC_springBone` 1.0 extension cleanly into a glTF 2.0 binary `.glb`
 * ArrayBuffer while keeping strict 4-byte chunk alignment and header integrity.
 */
export function injectVrmcSpringBoneIntoGlb(
  glbBuffer: ArrayBuffer,
  landmarks: readonly AnatomicalLandmark[],
  params: BodyPhysicsParams = DEFAULT_LIVELY_BODY_PHYSICS
): ArrayBuffer {
  const view = new DataView(glbBuffer);
  if (glbBuffer.byteLength < 20) return glbBuffer;
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  if (magic !== 0x46546c67 || version !== 2) return glbBuffer;

  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== 0x4e4f534a) return glbBuffer;

  const jsonBytes = new Uint8Array(glbBuffer, 20, jsonLen);
  const doc = JSON.parse(new TextDecoder().decode(jsonBytes)) as Record<string, unknown>;
  const ext = buildVrmcSpringBoneExtension(doc, landmarks, params);
  if (!ext) return glbBuffer;

  const used = Array.isArray(doc.extensionsUsed) ? [...(doc.extensionsUsed as string[])] : [];
  if (!used.includes('VRMC_springBone')) used.push('VRMC_springBone');
  doc.extensionsUsed = used;

  const exts = (doc.extensions as Record<string, unknown> | undefined) ?? {};
  exts.VRMC_springBone = ext;
  doc.extensions = exts;

  const encoded = new TextEncoder().encode(JSON.stringify(doc));
  const paddedLen = (encoded.byteLength + 3) & ~3;
  const restOffset = 20 + jsonLen;
  const restBytes = new Uint8Array(glbBuffer, restOffset);
  const totalLen = 12 + 8 + paddedLen + restBytes.byteLength;

  const out = new Uint8Array(totalLen);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, 0x46546c67, true);
  outView.setUint32(4, 2, true);
  outView.setUint32(8, totalLen, true);
  outView.setUint32(12, paddedLen, true);
  outView.setUint32(16, 0x4e4f534a, true);
  out.set(encoded, 20);
  // glTF 2.0 spec requires trailing padding bytes in JSON chunk to be ASCII spaces (0x20)
  for (let i = encoded.byteLength; i < paddedLen; i++) {
    out[20 + i] = 0x20;
  }
  out.set(restBytes, 20 + paddedLen);
  return out.buffer;
}
