import * as THREE from 'three';
import { AnatomicalLandmark } from '../types';
import { AnatomicalLandmarkId, LANDMARK_SPECS } from './conventions';

export const CORE_RPG_ANIMATION_NAMES = [
  'Rest (A-Pose)',
  'Idle',
  'Walk',
  'Run',
  'Slash (1H)',
  'Two-Hand Strike',
  'Cast',
  'Block',
] as const;

export type CoreRpgAnimationName = (typeof CORE_RPG_ANIMATION_NAMES)[number];

export interface BuiltThreeSkeleton {
  rootBone: THREE.Bone;
  bones: THREE.Bone[];
  skeleton: THREE.Skeleton;
  boneById: Map<AnatomicalLandmarkId, THREE.Bone>;
}

/**
 * Constructs a Three.js `Skeleton` whose bones exactly match `LANDMARK_SPECS` order (0..23),
 * right-handed `+Y`-up / `+Z`-forward coordinates, and parent-relative bind translations.
 */
export function buildThreeSkeletonFromLandmarks(
  landmarks: AnatomicalLandmark[]
): BuiltThreeSkeleton {
  const landmarkById = new Map(landmarks.map((l) => [l.id, l]));
  const bones: THREE.Bone[] = [];
  const boneById = new Map<AnatomicalLandmarkId, THREE.Bone>();

  for (const spec of LANDMARK_SPECS) {
    const bone = new THREE.Bone();
    bone.name = spec.id;
    bones.push(bone);
    boneById.set(spec.id, bone);
  }

  for (let i = 0; i < LANDMARK_SPECS.length; i++) {
    const spec = LANDMARK_SPECS[i];
    const bone = bones[i];
    const lm = landmarkById.get(spec.id);
    const pos = lm ? lm.position : ([0, 0, 0] as [number, number, number]);

    if (spec.parentId) {
      const parentBone = boneById.get(spec.parentId);
      const parentLm = landmarkById.get(spec.parentId);
      const pPos = parentLm ? parentLm.position : ([0, 0, 0] as [number, number, number]);
      bone.position.set(pos[0] - pPos[0], pos[1] - pPos[1], pos[2] - pPos[2]);
      parentBone?.add(bone);
    } else {
      bone.position.set(pos[0], pos[1], pos[2]);
    }
    bone.quaternion.identity();
    bone.scale.set(1, 1, 1);
  }

  const rootBone = bones[0];
  rootBone.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  return {
    rootBone,
    bones,
    skeleton,
    boneById,
  };
}

function quatTrack(
  boneId: AnatomicalLandmarkId,
  times: number[],
  eulersXYZ: ReadonlyArray<readonly [number, number, number]>
): THREE.QuaternionKeyframeTrack {
  const values = new Float32Array(times.length * 4);
  const e = new THREE.Euler(0, 0, 0, 'YXZ');
  const q = new THREE.Quaternion();
  for (let i = 0; i < times.length; i++) {
    const [rx, ry, rz] = eulersXYZ[i];
    e.set(rx, ry, rz, 'YXZ');
    q.setFromEuler(e);
    values[i * 4] = q.x;
    values[i * 4 + 1] = q.y;
    values[i * 4 + 2] = q.z;
    values[i * 4 + 3] = q.w;
  }
  return new THREE.QuaternionKeyframeTrack(`${boneId}.quaternion`, times, Array.from(values));
}

function vecTrack(
  boneId: AnatomicalLandmarkId,
  times: number[],
  offsets: ReadonlyArray<readonly [number, number, number]>
): THREE.VectorKeyframeTrack {
  const values: number[] = [];
  for (let i = 0; i < times.length; i++) {
    values.push(offsets[i][0], offsets[i][1], offsets[i][2]);
  }
  return new THREE.VectorKeyframeTrack(`${boneId}.position`, times, values);
}

/**
 * Estimates natural arm-relax angle (rad) to bring A-Pose arms closer to sides during locomotion/idle
 * regardless of the character's arm abduction slider setting.
 */
function computeArmRelaxAngle(landmarks: AnatomicalLandmark[]): number {
  const byId = new Map(landmarks.map((l) => [l.id, l.position]));
  const shL = byId.get('shoulder_L');
  const elL = byId.get('elbow_L');
  if (!shL || !elL) return 0.24;
  const dx = Math.abs(elL[0] - shL[0]);
  const dy = Math.max(0.05, shL[1] - elL[1]);
  const currentAbd = Math.atan2(dx, dy);
  return Math.max(0.05, Math.min(0.42, currentAbd - 0.14));
}

/**
 * Synthesizes all 8 core RPG `THREE.AnimationClip`s tuned for RPGForge's 24-bone
 * Y-up / +Z-forward rig (`Rest`, `Idle`, `Walk`, `Run`, `Slash (1H)`, `Two-Hand Strike`, `Cast`, `Block`).
 */
export function buildCoreHumanoidAnimationClips(
  landmarks: AnatomicalLandmark[]
): THREE.AnimationClip[] {
  const byId = new Map(landmarks.map((l) => [l.id, l.position]));
  const pelvisWorld = byId.get('pelvis') ?? [0, 0.92, 0];
  const rootWorld = byId.get('root') ?? [0, 0, 0];
  const pelvisRestLocal: [number, number, number] = [
    pelvisWorld[0] - rootWorld[0],
    pelvisWorld[1] - rootWorld[1],
    pelvisWorld[2] - rootWorld[2],
  ];

  const relaxZ = computeArmRelaxAngle(landmarks);
  const pelvisAt = (dx: number, dy: number, dz: number): [number, number, number] => [
    pelvisRestLocal[0] + dx,
    pelvisRestLocal[1] + dy,
    pelvisRestLocal[2] + dz,
  ];

  // 1. Rest (A-Pose)
  const restClip = new THREE.AnimationClip('Rest (A-Pose)', 0.5, [
    quatTrack('pelvis', [0, 0.5], [
      [0, 0, 0],
      [0, 0, 0],
    ]),
  ]);

  // 2. Idle (2.4s seamless breathing + relaxed stance)
  const tIdle = [0, 0.6, 1.2, 1.8, 2.4];
  const idleClip = new THREE.AnimationClip('Idle', 2.4, [
    vecTrack('pelvis', tIdle, [
      pelvisAt(0, -0.006, 0),
      pelvisAt(0.004, -0.009, 0.002),
      pelvisAt(0, -0.004, 0),
      pelvisAt(-0.004, -0.009, 0.002),
      pelvisAt(0, -0.006, 0),
    ]),
    quatTrack('spine', tIdle, [
      [0.02, 0, 0],
      [0.032, 0.015, 0],
      [0.012, 0, 0],
      [0.032, -0.015, 0],
      [0.02, 0, 0],
    ]),
    quatTrack('chest', tIdle, [
      [-0.02, 0, 0],
      [-0.048, -0.012, 0],
      [-0.012, 0, 0],
      [-0.048, 0.012, 0],
      [-0.02, 0, 0],
    ]),
    quatTrack('head', tIdle, [
      [0.01, 0.02, 0],
      [0.02, -0.03, 0],
      [-0.005, -0.02, 0],
      [0.015, 0.035, 0],
      [0.01, 0.02, 0],
    ]),
    quatTrack('shoulder_L', tIdle, [
      [0.03, 0, -relaxZ],
      [0.045, 0.02, -relaxZ + 0.025],
      [0.02, 0, -relaxZ],
      [0.045, -0.02, -relaxZ + 0.025],
      [0.03, 0, -relaxZ],
    ]),
    quatTrack('shoulder_R', tIdle, [
      [0.03, 0, relaxZ],
      [0.045, -0.02, relaxZ - 0.025],
      [0.02, 0, relaxZ],
      [0.045, 0.02, relaxZ - 0.025],
      [0.03, 0, relaxZ],
    ]),
    quatTrack('elbow_L', tIdle, [
      [-0.18, 0, 0],
      [-0.21, 0, 0],
      [-0.16, 0, 0],
      [-0.21, 0, 0],
      [-0.18, 0, 0],
    ]),
    quatTrack('elbow_R', tIdle, [
      [-0.18, 0, 0],
      [-0.21, 0, 0],
      [-0.16, 0, 0],
      [-0.21, 0, 0],
      [-0.18, 0, 0],
    ]),
    quatTrack('hip_L', [0, 1.2, 2.4], [
      [-0.03, 0, 0.015],
      [-0.05, 0, 0.015],
      [-0.03, 0, 0.015],
    ]),
    quatTrack('hip_R', [0, 1.2, 2.4], [
      [-0.03, 0, -0.015],
      [-0.05, 0, -0.015],
      [-0.03, 0, -0.015],
    ]),
    quatTrack('knee_L', [0, 1.2, 2.4], [
      [0.05, 0, 0],
      [0.08, 0, 0],
      [0.05, 0, 0],
    ]),
    quatTrack('knee_R', [0, 1.2, 2.4], [
      [0.05, 0, 0],
      [0.08, 0, 0],
      [0.05, 0, 0],
    ]),
  ]);

  // 3. Walk (1.0s synchronized bipedal stride)
  const tWalk = [0, 0.25, 0.5, 0.75, 1.0];
  const walkClip = new THREE.AnimationClip('Walk', 1.0, [
    vecTrack('pelvis', tWalk, [
      pelvisAt(0, -0.032, 0),
      pelvisAt(0.014, 0.008, 0.01),
      pelvisAt(0, -0.032, 0),
      pelvisAt(-0.014, 0.008, 0.01),
      pelvisAt(0, -0.032, 0),
    ]),
    quatTrack('pelvis', tWalk, [
      [0.04, 0.08, -0.03],
      [0.02, 0, 0.03],
      [0.04, -0.08, 0.03],
      [0.02, 0, -0.03],
      [0.04, 0.08, -0.03],
    ]),
    quatTrack('spine', tWalk, [
      [0.05, -0.08, 0.02],
      [0.06, 0, -0.01],
      [0.05, 0.08, -0.02],
      [0.06, 0, 0.01],
      [0.05, -0.08, 0.02],
    ]),
    quatTrack('chest', tWalk, [
      [0.03, -0.10, 0.02],
      [0.02, 0, -0.01],
      [0.03, 0.10, -0.02],
      [0.02, 0, 0.01],
      [0.03, -0.10, 0.02],
    ]),
    quatTrack('head', tWalk, [
      [-0.04, 0.09, 0],
      [-0.02, 0, 0],
      [-0.04, -0.09, 0],
      [-0.02, 0, 0],
      [-0.04, 0.09, 0],
    ]),
    // Opposite arm & leg swing
    quatTrack('hip_L', tWalk, [
      [-0.44, 0, 0],
      [-0.05, 0, 0],
      [0.36, 0, 0],
      [-0.20, 0, 0],
      [-0.44, 0, 0],
    ]),
    quatTrack('knee_L', tWalk, [
      [0.18, 0, 0],
      [0.10, 0, 0],
      [0.24, 0, 0],
      [0.82, 0, 0],
      [0.18, 0, 0],
    ]),
    quatTrack('ankle_L', tWalk, [
      [-0.12, 0, 0],
      [0.04, 0, 0],
      [0.22, 0, 0],
      [-0.18, 0, 0],
      [-0.12, 0, 0],
    ]),
    quatTrack('hip_R', tWalk, [
      [0.36, 0, 0],
      [-0.20, 0, 0],
      [-0.44, 0, 0],
      [-0.05, 0, 0],
      [0.36, 0, 0],
    ]),
    quatTrack('knee_R', tWalk, [
      [0.24, 0, 0],
      [0.82, 0, 0],
      [0.18, 0, 0],
      [0.10, 0, 0],
      [0.24, 0, 0],
    ]),
    quatTrack('ankle_R', tWalk, [
      [0.22, 0, 0],
      [-0.18, 0, 0],
      [-0.12, 0, 0],
      [0.04, 0, 0],
      [0.22, 0, 0],
    ]),
    quatTrack('shoulder_L', tWalk, [
      [0.38, 0, -relaxZ],
      [0.02, 0, -relaxZ],
      [-0.36, 0, -relaxZ],
      [0.02, 0, -relaxZ],
      [0.38, 0, -relaxZ],
    ]),
    quatTrack('elbow_L', tWalk, [
      [-0.24, 0, 0],
      [-0.36, 0, 0],
      [-0.58, 0, 0],
      [-0.36, 0, 0],
      [-0.24, 0, 0],
    ]),
    quatTrack('shoulder_R', tWalk, [
      [-0.36, 0, relaxZ],
      [0.02, 0, relaxZ],
      [0.38, 0, relaxZ],
      [0.02, 0, relaxZ],
      [-0.36, 0, relaxZ],
    ]),
    quatTrack('elbow_R', tWalk, [
      [-0.58, 0, 0],
      [-0.36, 0, 0],
      [-0.24, 0, 0],
      [-0.36, 0, 0],
      [-0.58, 0, 0],
    ]),
  ]);

  // 4. Run (0.72s athletic sprint)
  const tRun = [0, 0.18, 0.36, 0.54, 0.72];
  const runClip = new THREE.AnimationClip('Run', 0.72, [
    vecTrack('pelvis', tRun, [
      pelvisAt(0, -0.065, 0.02),
      pelvisAt(0.012, 0.018, 0.03),
      pelvisAt(0, -0.065, 0.02),
      pelvisAt(-0.012, 0.018, 0.03),
      pelvisAt(0, -0.065, 0.02),
    ]),
    quatTrack('pelvis', tRun, [
      [0.14, 0.14, -0.04],
      [0.12, 0, 0.04],
      [0.14, -0.14, 0.04],
      [0.12, 0, -0.04],
      [0.14, 0.14, -0.04],
    ]),
    quatTrack('spine', tRun, [
      [0.18, -0.14, 0],
      [0.20, 0, 0],
      [0.18, 0.14, 0],
      [0.20, 0, 0],
      [0.18, -0.14, 0],
    ]),
    quatTrack('chest', tRun, [
      [0.08, -0.18, 0],
      [0.06, 0, 0],
      [0.08, 0.18, 0],
      [0.06, 0, 0],
      [0.08, -0.18, 0],
    ]),
    quatTrack('head', tRun, [
      [-0.22, 0.12, 0],
      [-0.20, 0, 0],
      [-0.22, -0.12, 0],
      [-0.20, 0, 0],
      [-0.22, 0.12, 0],
    ]),
    quatTrack('hip_L', tRun, [
      [-0.88, 0, 0],
      [-0.08, 0, 0],
      [0.58, 0, 0],
      [-0.55, 0, 0],
      [-0.88, 0, 0],
    ]),
    quatTrack('knee_L', tRun, [
      [0.52, 0, 0],
      [0.22, 0, 0],
      [0.64, 0, 0],
      [1.48, 0, 0],
      [0.52, 0, 0],
    ]),
    quatTrack('hip_R', tRun, [
      [0.58, 0, 0],
      [-0.55, 0, 0],
      [-0.88, 0, 0],
      [-0.08, 0, 0],
      [0.58, 0, 0],
    ]),
    quatTrack('knee_R', tRun, [
      [0.64, 0, 0],
      [1.48, 0, 0],
      [0.52, 0, 0],
      [0.22, 0, 0],
      [0.64, 0, 0],
    ]),
    quatTrack('shoulder_L', tRun, [
      [0.72, 0, -relaxZ * 0.8],
      [-0.05, 0, -relaxZ * 0.8],
      [-0.84, 0, -relaxZ * 0.8],
      [-0.05, 0, -relaxZ * 0.8],
      [0.72, 0, -relaxZ * 0.8],
    ]),
    quatTrack('elbow_L', tRun, [
      [-1.35, -0.15, 0],
      [-1.50, -0.20, 0],
      [-1.65, -0.24, 0],
      [-1.50, -0.20, 0],
      [-1.35, -0.15, 0],
    ]),
    quatTrack('shoulder_R', tRun, [
      [-0.84, 0, relaxZ * 0.8],
      [-0.05, 0, relaxZ * 0.8],
      [0.72, 0, relaxZ * 0.8],
      [-0.05, 0, relaxZ * 0.8],
      [-0.84, 0, relaxZ * 0.8],
    ]),
    quatTrack('elbow_R', tRun, [
      [-1.65, 0.24, 0],
      [-1.50, 0.20, 0],
      [-1.35, 0.15, 0],
      [-1.50, 0.20, 0],
      [-1.65, 0.24, 0],
    ]),
  ]);

  // 5. Slash (1H) (1.15s diagonal sword cut with torso coil & follow-through)
  const tSlash = [0, 0.28, 0.52, 0.78, 1.15];
  const slashClip = new THREE.AnimationClip('Slash (1H)', 1.15, [
    vecTrack('pelvis', tSlash, [
      pelvisAt(0, -0.02, 0),
      pelvisAt(-0.02, -0.04, -0.02),
      pelvisAt(0.02, -0.06, 0.04),
      pelvisAt(0.01, -0.03, 0.02),
      pelvisAt(0, -0.02, 0),
    ]),
    quatTrack('spine', tSlash, [
      [0.08, 0.10, 0],
      [0.05, -0.35, -0.08],
      [0.24, 0.44, 0.08],
      [0.14, 0.22, 0.04],
      [0.08, 0.10, 0],
    ]),
    quatTrack('chest', tSlash, [
      [0.04, 0.12, 0],
      [-0.06, -0.38, -0.08],
      [0.18, 0.48, 0.10],
      [0.08, 0.20, 0.04],
      [0.04, 0.12, 0],
    ]),
    quatTrack('shoulder_R', tSlash, [
      [-0.42, 0.15, relaxZ],
      [-1.55, -0.45, -0.78], // Wind up high right
      [-0.95, 0.92, -0.15],  // Cut diagonally across chest
      [-0.30, 0.55, 0.18],
      [-0.42, 0.15, relaxZ],
    ]),
    quatTrack('elbow_R', tSlash, [
      [-0.85, 0.2, 0],
      [-0.95, 0.1, 0],
      [-0.28, 0.35, 0],
      [-0.65, 0.25, 0],
      [-0.85, 0.2, 0],
    ]),
    quatTrack('wrist_R', tSlash, [
      [0, 0, 0],
      [-0.32, 0, -0.2],
      [0.36, 0, 0.2],
      [0.12, 0, 0.1],
      [0, 0, 0],
    ]),
    quatTrack('shoulder_L', tSlash, [
      [-0.55, -0.30, -relaxZ * 0.5],
      [-0.78, -0.48, -relaxZ * 0.4],
      [0.32, -0.10, -relaxZ],
      [-0.32, -0.25, -relaxZ * 0.6],
      [-0.55, -0.30, -relaxZ * 0.5],
    ]),
    quatTrack('elbow_L', tSlash, [
      [-1.05, -0.35, 0],
      [-1.15, -0.45, 0],
      [-0.62, -0.15, 0],
      [-0.95, -0.30, 0],
      [-1.05, -0.35, 0],
    ]),
    quatTrack('hip_L', tSlash, [
      [-0.18, 0.08, 0.05],
      [-0.24, 0.08, 0.08],
      [-0.42, 0.12, 0.08],
      [-0.24, 0.10, 0.05],
      [-0.18, 0.08, 0.05],
    ]),
    quatTrack('knee_L', tSlash, [
      [0.24, 0, 0],
      [0.30, 0, 0],
      [0.52, 0, 0],
      [0.30, 0, 0],
      [0.24, 0, 0],
    ]),
    quatTrack('hip_R', tSlash, [
      [0.10, -0.08, -0.05],
      [0.06, -0.08, -0.08],
      [0.26, -0.10, -0.06],
      [0.14, -0.08, -0.05],
      [0.10, -0.08, -0.05],
    ]),
    quatTrack('knee_R', tSlash, [
      [0.14, 0, 0],
      [0.26, 0, 0],
      [0.22, 0, 0],
      [0.18, 0, 0],
      [0.14, 0, 0],
    ]),
  ]);

  // 6. Two-Hand Strike (1.35s overhead cleave)
  const tHeavy = [0, 0.38, 0.65, 0.92, 1.35];
  const twoHandClip = new THREE.AnimationClip('Two-Hand Strike', 1.35, [
    vecTrack('pelvis', tHeavy, [
      pelvisAt(0, -0.03, 0),
      pelvisAt(0, 0.01, -0.02),
      pelvisAt(0, -0.09, 0.06),
      pelvisAt(0, -0.06, 0.04),
      pelvisAt(0, -0.03, 0),
    ]),
    quatTrack('spine', tHeavy, [
      [0.08, 0, 0],
      [-0.18, 0, 0],
      [0.38, 0, 0],
      [0.22, 0, 0],
      [0.08, 0, 0],
    ]),
    quatTrack('chest', tHeavy, [
      [0.04, 0, 0],
      [-0.22, 0, 0],
      [0.32, 0, 0],
      [0.14, 0, 0],
      [0.04, 0, 0],
    ]),
    quatTrack('shoulder_L', tHeavy, [
      [-0.65, -0.45, -0.1],
      [-2.35, -0.42, 0.32],
      [-0.62, -0.48, -0.15],
      [-0.45, -0.44, -0.12],
      [-0.65, -0.45, -0.1],
    ]),
    quatTrack('shoulder_R', tHeavy, [
      [-0.65, 0.45, 0.1],
      [-2.35, 0.42, -0.32],
      [-0.62, 0.48, 0.15],
      [-0.45, 0.44, 0.12],
      [-0.65, 0.45, 0.1],
    ]),
    quatTrack('elbow_L', tHeavy, [
      [-0.85, -0.38, 0],
      [-0.92, -0.32, 0],
      [-0.36, -0.40, 0],
      [-0.62, -0.38, 0],
      [-0.85, -0.38, 0],
    ]),
    quatTrack('elbow_R', tHeavy, [
      [-0.85, 0.38, 0],
      [-0.92, 0.32, 0],
      [-0.36, 0.40, 0],
      [-0.62, 0.38, 0],
      [-0.85, 0.38, 0],
    ]),
    quatTrack('hip_L', tHeavy, [
      [-0.22, 0, 0.06],
      [-0.12, 0, 0.06],
      [-0.48, 0, 0.08],
      [-0.32, 0, 0.06],
      [-0.22, 0, 0.06],
    ]),
    quatTrack('knee_L', tHeavy, [
      [0.34, 0, 0],
      [0.20, 0, 0],
      [0.68, 0, 0],
      [0.44, 0, 0],
      [0.34, 0, 0],
    ]),
    quatTrack('hip_R', tHeavy, [
      [0.08, 0, -0.06],
      [0.04, 0, -0.06],
      [0.28, 0, -0.08],
      [0.18, 0, -0.06],
      [0.08, 0, -0.06],
    ]),
    quatTrack('knee_R', tHeavy, [
      [0.20, 0, 0],
      [0.12, 0, 0],
      [0.34, 0, 0],
      [0.24, 0, 0],
      [0.20, 0, 0],
    ]),
  ]);

  // 7. Cast (1.6s arcane channeling loop)
  const tCast = [0, 0.4, 0.8, 1.2, 1.6];
  const castClip = new THREE.AnimationClip('Cast', 1.6, [
    vecTrack('pelvis', tCast, [
      pelvisAt(0, -0.02, 0),
      pelvisAt(0, -0.005, 0),
      pelvisAt(0, -0.025, 0),
      pelvisAt(0, -0.005, 0),
      pelvisAt(0, -0.02, 0),
    ]),
    quatTrack('spine', tCast, [
      [-0.04, 0, 0],
      [-0.08, 0.03, 0],
      [-0.02, 0, 0],
      [-0.08, -0.03, 0],
      [-0.04, 0, 0],
    ]),
    quatTrack('chest', tCast, [
      [-0.08, 0, 0],
      [-0.14, -0.03, 0],
      [-0.06, 0, 0],
      [-0.14, 0.03, 0],
      [-0.08, 0, 0],
    ]),
    quatTrack('head', tCast, [
      [-0.04, 0, 0],
      [-0.09, 0.04, 0],
      [-0.03, 0, 0],
      [-0.09, -0.04, 0],
      [-0.04, 0, 0],
    ]),
    quatTrack('shoulder_L', tCast, [
      [-1.08, -0.22, 0.08],
      [-1.22, -0.30, 0.16],
      [-1.04, -0.18, 0.06],
      [-1.18, -0.28, 0.14],
      [-1.08, -0.22, 0.08],
    ]),
    quatTrack('shoulder_R', tCast, [
      [-1.08, 0.22, -0.08],
      [-1.18, 0.28, -0.14],
      [-1.04, 0.18, -0.06],
      [-1.22, 0.30, -0.16],
      [-1.08, 0.22, -0.08],
    ]),
    quatTrack('elbow_L', tCast, [
      [-0.58, -0.15, 0],
      [-0.72, -0.22, 0],
      [-0.48, -0.12, 0],
      [-0.70, -0.20, 0],
      [-0.58, -0.15, 0],
    ]),
    quatTrack('elbow_R', tCast, [
      [-0.58, 0.15, 0],
      [-0.70, 0.20, 0],
      [-0.48, 0.12, 0],
      [-0.72, 0.22, 0],
      [-0.58, 0.15, 0],
    ]),
    quatTrack('wrist_L', tCast, [
      [0.24, 0, 0],
      [0.42, 0.15, 0],
      [0.18, -0.10, 0],
      [0.38, 0.12, 0],
      [0.24, 0, 0],
    ]),
    quatTrack('wrist_R', tCast, [
      [0.24, 0, 0],
      [0.38, -0.12, 0],
      [0.18, 0.10, 0],
      [0.42, -0.15, 0],
      [0.24, 0, 0],
    ]),
  ]);

  // 8. Block (1.2s braced off-hand shield guard)
  const tBlock = [0, 0.3, 0.6, 0.9, 1.2];
  const blockClip = new THREE.AnimationClip('Block', 1.2, [
    vecTrack('pelvis', tBlock, [
      pelvisAt(0, -0.055, 0),
      pelvisAt(0, -0.068, 0.01),
      pelvisAt(0, -0.055, 0),
      pelvisAt(0, -0.062, 0.005),
      pelvisAt(0, -0.055, 0),
    ]),
    quatTrack('spine', tBlock, [
      [0.14, 0.24, 0],
      [0.18, 0.28, 0],
      [0.14, 0.24, 0],
      [0.16, 0.26, 0],
      [0.14, 0.24, 0],
    ]),
    quatTrack('chest', tBlock, [
      [0.10, 0.20, 0],
      [0.14, 0.24, 0],
      [0.10, 0.20, 0],
      [0.12, 0.22, 0],
      [0.10, 0.20, 0],
    ]),
    quatTrack('head', tBlock, [
      [-0.10, -0.34, 0],
      [-0.12, -0.38, 0],
      [-0.10, -0.34, 0],
      [-0.11, -0.36, 0],
      [-0.10, -0.34, 0],
    ]),
    // Left arm across front chest holding shield
    quatTrack('shoulder_L', tBlock, [
      [-0.88, -0.62, 0.10],
      [-0.96, -0.68, 0.14],
      [-0.88, -0.62, 0.10],
      [-0.92, -0.65, 0.12],
      [-0.88, -0.62, 0.10],
    ]),
    quatTrack('elbow_L', tBlock, [
      [-1.18, -0.45, 0],
      [-1.28, -0.48, 0],
      [-1.18, -0.45, 0],
      [-1.22, -0.46, 0],
      [-1.18, -0.45, 0],
    ]),
    // Right arm cocked back slightly ready to counter
    quatTrack('shoulder_R', tBlock, [
      [0.18, 0.12, relaxZ],
      [0.24, 0.16, relaxZ],
      [0.18, 0.12, relaxZ],
      [0.20, 0.14, relaxZ],
      [0.18, 0.12, relaxZ],
    ]),
    quatTrack('elbow_R', tBlock, [
      [-0.92, 0.25, 0],
      [-0.98, 0.28, 0],
      [-0.92, 0.25, 0],
      [-0.95, 0.26, 0],
      [-0.92, 0.25, 0],
    ]),
    quatTrack('hip_L', tBlock, [
      [-0.36, 0.12, 0.08],
      [-0.42, 0.12, 0.08],
      [-0.36, 0.12, 0.08],
      [-0.39, 0.12, 0.08],
      [-0.36, 0.12, 0.08],
    ]),
    quatTrack('knee_L', tBlock, [
      [0.54, 0, 0],
      [0.64, 0, 0],
      [0.54, 0, 0],
      [0.58, 0, 0],
      [0.54, 0, 0],
    ]),
    quatTrack('hip_R', tBlock, [
      [0.16, -0.14, -0.08],
      [0.20, -0.14, -0.08],
      [0.16, -0.14, -0.08],
      [0.18, -0.14, -0.08],
      [0.16, -0.14, -0.08],
    ]),
    quatTrack('knee_R', tBlock, [
      [0.32, 0, 0],
      [0.38, 0, 0],
      [0.32, 0, 0],
      [0.34, 0, 0],
      [0.32, 0, 0],
    ]),
  ]);

  return [
    restClip,
    idleClip,
    walkClip,
    runClip,
    slashClip,
    twoHandClip,
    castClip,
    blockClip,
  ];
}
