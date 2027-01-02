import { MeshData, AnatomicalLandmark } from '../types';
import { AnatomicalLandmarkId, LANDMARK_SPECS } from './conventions';
import {
  applySoftBodySkinWeights,
  SOFT_BODY_ACTIVE_BONE_IDS,
  SoftBodyBoneId,
  SoftBodyWeightContext,
} from './softBodyPhysics';

export const BONE_ORDER: readonly AnatomicalLandmarkId[] = LANDMARK_SPECS.map((s) => s.id);
export const BONE_INDEX_BY_ID: Readonly<Record<AnatomicalLandmarkId, number>> = Object.fromEntries(
  BONE_ORDER.map((id, idx) => [id, idx])
) as Readonly<Record<AnatomicalLandmarkId, number>>;

export type ExtendedBoneId = AnatomicalLandmarkId | SoftBodyBoneId;

export const EXTENDED_BONE_ORDER: readonly ExtendedBoneId[] = [
  ...BONE_ORDER,
  ...SOFT_BODY_ACTIVE_BONE_IDS,
];
export const EXTENDED_BONE_INDEX_BY_ID: Readonly<Record<ExtendedBoneId, number>> = Object.fromEntries(
  EXTENDED_BONE_ORDER.map((id, idx) => [id, idx])
) as Readonly<Record<ExtendedBoneId, number>>;

export interface SkinningAudit {
  vertexCount: number;
  boneCount: number;
  zeroWeightVertexCount: number;
  maxWeightSumError: number;
  maxInfluencesPerVertex: number;
  boneVertexCoverage: Record<ExtendedBoneId, number>;
}

export interface SkinningData {
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
  boneOrder: readonly ExtendedBoneId[];
  audit: SkinningAudit;
}

interface BoneCapsule {
  boneIndex: number;
  id: AnatomicalLandmarkId;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
  bias: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): { distSq: number; t: number } {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-10) {
    return { distSq: apx * apx + apy * apy + apz * apz, t: 0 };
  }
  const t = clamp((apx * abx + apy * aby + apz * abz) / lenSq, 0, 1);
  const dx = apx - abx * t;
  const dy = apy - aby * t;
  const dz = apz - abz * t;
  return { distSq: dx * dx + dy * dy + dz * dz, t };
}

/**
 * Region-constrained candidate bone sets (by index in BONE_ORDER):
 * Prevents arms from pulling hips/ribs across empty air gaps and isolates left/right limbs.
 */
function buildAllowedBonesForVertex(
  regionId: number,
  x: number,
  y: number,
  landmarkMap: Map<AnatomicalLandmarkId, [number, number, number]>
): number[] {
  const neckY = landmarkMap.get('neck')?.[1] ?? 1.48;
  const clavicleY = landmarkMap.get('clavicle_L')?.[1] ?? 1.44;
  const chestY = landmarkMap.get('chest')?.[1] ?? 1.28;
  const spineY = landmarkMap.get('spine')?.[1] ?? 1.10;
  const pelvisY = landmarkMap.get('pelvis')?.[1] ?? 0.92;
  const isLeft = x >= 0.0;
  const nearMidline = Math.abs(x) < 0.045;

  const shoulderIdx = isLeft ? BONE_INDEX_BY_ID.shoulder_L : BONE_INDEX_BY_ID.shoulder_R;
  const clavicleIdx = isLeft ? BONE_INDEX_BY_ID.clavicle_L : BONE_INDEX_BY_ID.clavicle_R;
  const elbowIdx = isLeft ? BONE_INDEX_BY_ID.elbow_L : BONE_INDEX_BY_ID.elbow_R;
  const wristIdx = isLeft ? BONE_INDEX_BY_ID.wrist_L : BONE_INDEX_BY_ID.wrist_R;
  const handIdx = isLeft ? BONE_INDEX_BY_ID.hand_L : BONE_INDEX_BY_ID.hand_R;
  const hipIdx = isLeft ? BONE_INDEX_BY_ID.hip_L : BONE_INDEX_BY_ID.hip_R;
  const kneeIdx = isLeft ? BONE_INDEX_BY_ID.knee_L : BONE_INDEX_BY_ID.knee_R;
  const ankleIdx = isLeft ? BONE_INDEX_BY_ID.ankle_L : BONE_INDEX_BY_ID.ankle_R;
  const footIdx = isLeft ? BONE_INDEX_BY_ID.foot_L : BONE_INDEX_BY_ID.foot_R;

  switch (regionId) {
    case 0: // Head & Cranium
      if (Math.abs(x) < 0.045 && y > neckY + 0.11 && y < neckY + 0.18) {
        return [
          BONE_INDEX_BY_ID.head,
          y > neckY + 0.145 ? BONE_INDEX_BY_ID.lip_upper : BONE_INDEX_BY_ID.lip_lower,
        ];
      }
      if (y > neckY + 0.080) {
        return [BONE_INDEX_BY_ID.head];
      }
      return [BONE_INDEX_BY_ID.head, BONE_INDEX_BY_ID.neck];
    case 1: // Neck & Traps
      if (y < clavicleY + 0.015 && !nearMidline) {
        return [BONE_INDEX_BY_ID.neck, BONE_INDEX_BY_ID.chest, clavicleIdx];
      }
      return [BONE_INDEX_BY_ID.neck, BONE_INDEX_BY_ID.head, BONE_INDEX_BY_ID.chest];
    case 2: { // Upper Torso & Thorax
      const out = [BONE_INDEX_BY_ID.chest, BONE_INDEX_BY_ID.spine];
      if (y > chestY - 0.04) out.push(BONE_INDEX_BY_ID.neck);
      if (y > chestY - 0.02 && Math.abs(x) > 0.055) out.push(clavicleIdx, shoulderIdx);
      return out;
    }
    case 3: // Abdomen & Obliques
      if (y > spineY + 0.03) {
        return [BONE_INDEX_BY_ID.spine, BONE_INDEX_BY_ID.chest, BONE_INDEX_BY_ID.pelvis];
      }
      return [BONE_INDEX_BY_ID.pelvis, BONE_INDEX_BY_ID.spine, BONE_INDEX_BY_ID.chest];
    case 4: { // Pelvis & Glutes
      const out = [BONE_INDEX_BY_ID.pelvis, BONE_INDEX_BY_ID.spine];
      if (!nearMidline && y < pelvisY + 0.04) out.push(hipIdx);
      return out;
    }
    case 5: // Shoulders & Deltoids
      return [clavicleIdx, shoulderIdx, BONE_INDEX_BY_ID.chest];
    case 6: // Upper Arms
      return [shoulderIdx, clavicleIdx, elbowIdx];
    case 7: // Elbows & Forearms
      return [elbowIdx, shoulderIdx, wristIdx];
    case 8: // Hands & Digits
      return [handIdx, wristIdx, elbowIdx];
    case 9: // Thighs & Hip Junction
      return [hipIdx, BONE_INDEX_BY_ID.pelvis, kneeIdx];
    case 10: // Knees & Calves
      return [kneeIdx, hipIdx, ankleIdx];
    case 11: // Ankles & Feet
      return [ankleIdx, footIdx, kneeIdx];
    default: {
      // Fallback for un-tagged meshes: height/lateral heuristic
      if (y >= neckY + 0.05) return [BONE_INDEX_BY_ID.head, BONE_INDEX_BY_ID.neck];
      if (y >= pelvisY) return [BONE_INDEX_BY_ID.pelvis, BONE_INDEX_BY_ID.spine, BONE_INDEX_BY_ID.chest];
      return [hipIdx, kneeIdx, ankleIdx, footIdx];
    }
  }
}

function buildBoneCapsules(landmarks: AnatomicalLandmark[]): {
  capsulesByBone: Map<number, BoneCapsule>;
  landmarkMap: Map<AnatomicalLandmarkId, [number, number, number]>;
} {
  const landmarkMap = new Map<AnatomicalLandmarkId, [number, number, number]>();
  for (const lm of landmarks) {
    landmarkMap.set(lm.id as AnatomicalLandmarkId, lm.position);
  }

  const get = (id: AnatomicalLandmarkId): [number, number, number] =>
    landmarkMap.get(id) ?? [0, 0, 0];

  const pelvis = get('pelvis');
  const spine = get('spine');
  const chest = get('chest');
  const neck = get('neck');
  const head = get('head');
  const clL = get('clavicle_L');
  const clR = get('clavicle_R');
  const shL = get('shoulder_L');
  const shR = get('shoulder_R');
  const elL = get('elbow_L');
  const elR = get('elbow_R');
  const wrL = get('wrist_L');
  const wrR = get('wrist_R');
  const haL = get('hand_L');
  const haR = get('hand_R');
  const hipL = get('hip_L');
  const hipR = get('hip_R');
  const knL = get('knee_L');
  const knR = get('knee_R');
  const anL = get('ankle_L');
  const anR = get('ankle_R');
  const ftL = get('foot_L');
  const ftR = get('foot_R');

  const lerp3 = (
    a: [number, number, number],
    b: [number, number, number],
    t: number
  ): [number, number, number] => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];

  const addSpec = (
    id: AnatomicalLandmarkId,
    a: [number, number, number],
    b: [number, number, number],
    radius: number,
    bias = 1.0
  ): BoneCapsule => ({
    boneIndex: BONE_INDEX_BY_ID[id],
    id,
    ax: a[0],
    ay: a[1],
    az: a[2],
    bx: b[0],
    by: b[1],
    bz: b[2],
    radius,
    bias,
  });

  const haTipL: [number, number, number] = [
    haL[0] + (haL[0] - wrL[0]) * 1.1,
    haL[1] + (haL[1] - wrL[1]) * 1.1,
    haL[2] + (haL[2] - wrL[2]) * 1.1,
  ];
  const haTipR: [number, number, number] = [
    haR[0] + (haR[0] - wrR[0]) * 1.1,
    haR[1] + (haR[1] - wrR[1]) * 1.1,
    haR[2] + (haR[2] - wrR[2]) * 1.1,
  ];

  const ftTipL: [number, number, number] = [
    ftL[0],
    ftL[1],
    ftL[2] + Math.max(0.06, (ftL[2] - anL[2]) * 0.65),
  ];
  const ftTipR: [number, number, number] = [
    ftR[0],
    ftR[1],
    ftR[2] + Math.max(0.06, (ftR[2] - anR[2]) * 0.65),
  ];

  const specs: BoneCapsule[] = [
    addSpec('pelvis', [pelvis[0], pelvis[1] - 0.08, pelvis[2]], lerp3(pelvis, spine, 0.72), 0.145, 1.15),
    addSpec('spine', lerp3(pelvis, spine, 0.65), lerp3(spine, chest, 0.85), 0.135, 1.0),
    addSpec('chest', lerp3(spine, chest, 0.72), lerp3(chest, neck, 0.82), 0.145, 1.12),
    addSpec('neck', lerp3(chest, neck, 0.88), lerp3(neck, head, 0.55), 0.068, 0.96),
    addSpec('head', lerp3(neck, head, 0.62), [head[0], head[1] + 0.12, head[2]], 0.125, 1.25),
    addSpec('lip_upper', [head[0], head[1] - 0.038, head[2] + 0.056], [head[0], head[1] - 0.032, head[2] + 0.058], 0.022, 1.40),
    addSpec('lip_lower', [head[0], head[1] - 0.048, head[2] + 0.052], [head[0], head[1] - 0.054, head[2] + 0.048], 0.022, 1.40),

    addSpec('clavicle_L', clL, lerp3(clL, shL, 0.88), 0.072, 0.92),
    addSpec('clavicle_R', clR, lerp3(clR, shR, 0.88), 0.072, 0.92),
    addSpec('shoulder_L', shL, lerp3(shL, elL, 0.92), 0.068, 1.05),
    addSpec('shoulder_R', shR, lerp3(shR, elR, 0.92), 0.068, 1.05),
    addSpec('elbow_L', elL, lerp3(elL, wrL, 0.94), 0.056, 1.05),
    addSpec('elbow_R', elR, lerp3(elR, wrR, 0.94), 0.056, 1.05),
    addSpec('wrist_L', wrL, lerp3(wrL, haL, 0.42), 0.042, 0.95),
    addSpec('wrist_R', wrR, lerp3(wrR, haR, 0.42), 0.042, 0.95),
    addSpec('hand_L', lerp3(wrL, haL, 0.48), haTipL, 0.058, 1.18),
    addSpec('hand_R', lerp3(wrR, haR, 0.48), haTipR, 0.058, 1.18),

    addSpec('hip_L', hipL, lerp3(hipL, knL, 0.92), 0.095, 1.08),
    addSpec('hip_R', hipR, lerp3(hipR, knR, 0.92), 0.095, 1.08),
    addSpec('knee_L', knL, lerp3(knL, anL, 0.94), 0.072, 1.05),
    addSpec('knee_R', knR, lerp3(knR, anR, 0.94), 0.072, 1.05),
    addSpec('ankle_L', anL, [anL[0], anL[1] * 0.25, anL[2] + 0.02], 0.058, 0.98),
    addSpec('ankle_R', anR, [anR[0], anR[1] * 0.25, anR[2] + 0.02], 0.058, 0.98),
    addSpec('foot_L', lerp3(anL, ftL, 0.38), ftTipL, 0.068, 1.18),
    addSpec('foot_R', lerp3(anR, ftR, 0.38), ftTipR, 0.068, 1.18),
  ];

  const capsulesByBone = new Map<number, BoneCapsule>();
  for (const s of specs) {
    capsulesByBone.set(s.boneIndex, s);
  }
  return { capsulesByBone, landmarkMap };
}

/**
 * Computes deterministic, watertight-safe glTF `JOINTS_0` (Uint16 × 4) and
 * `WEIGHTS_0` (Float32 × 4) linear-blend skinning attributes bound to the
 * 26-landmark skeleton (`LANDMARK_SPECS` order).
 *
 * Uses anatomical `regionIds` + sagittal side partitioning to prevent cross-gap
 * limb weight leakage (hands near thighs, inner thigh crosstalk) and smooth
 * Gaussian capsule distance weighting across up to 4 influencing bones,
 * plus dedicated spatial 2-bone facial/mouthbag weighting for `lip_lower` (TMJ)
 * and `lip_upper` (maxilla).
 */
export function computeHumanoidSkinWeights(
  mesh: MeshData,
  landmarks: AnatomicalLandmark[],
  softBodyContext?: SoftBodyWeightContext
): SkinningData {
  const vCount = mesh.positions.length / 3;
  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);

  const coverage: Record<ExtendedBoneId, number> = Object.fromEntries(
    EXTENDED_BONE_ORDER.map((id) => [id, 0])
  ) as Record<ExtendedBoneId, number>;

  if (landmarks.length === 0) {
    for (let i = 0; i < vCount; i++) {
      skinIndices[i * 4] = 0;
      skinWeights[i * 4] = 1;
    }
    return {
      skinIndices,
      skinWeights,
      boneOrder: EXTENDED_BONE_ORDER,
      audit: {
        vertexCount: vCount,
        boneCount: EXTENDED_BONE_ORDER.length,
        zeroWeightVertexCount: 0,
        maxWeightSumError: 0,
        maxInfluencesPerVertex: 1,
        boneVertexCoverage: coverage,
      },
    };
  }

  const { capsulesByBone, landmarkMap } = buildBoneCapsules(landmarks);
  const pos = mesh.positions;
  const regions = mesh.regionIds;

  const headLm = landmarkMap.get('head') ?? [0, 1.55, 0.015];
  const neckLm = landmarkMap.get('neck') ?? [0, 1.44, 0];
  const lipLowerLm = landmarkMap.get('lip_lower');
  const maxY = mesh.bounds?.max[1] ?? headLm[1] + 0.115;
  const headH = clamp((maxY - headLm[1]) * 2.0, 0.18, 0.30);
  const sH = headH / 0.230;
  const yChin = maxY - headH;
  const seamY = yChin + headH * 0.240;
  const tmjPivotZ = lipLowerLm ? lipLowerLm[2] : 0.012 * sH;
  const smoothstep01 = (e0: number, e1: number, x: number): number => {
    const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  let zeroWeightVertexCount = 0;
  let maxWeightSumError = 0;
  let maxInfluencesPerVertex = 0;

  const candBone: number[] = new Array(8);
  const candWeight: number[] = new Array(8);

  for (let v = 0; v < vCount; v++) {
    const px = pos[v * 3];
    const py = pos[v * 3 + 1];
    const pz = pos[v * 3 + 2];
    const reg = regions ? regions[v] : 255;

    // Dedicated spatial 2-bone mouth skinning (adapted from Talking Head V3 rig):
    // Binds lower lip, chin, mandible & anterior lower mouthbag floor to `lip_lower` (TMJ)
    // with graceful oval commissure corner tapering (`tLipX^1.75`) and upper lip vermilion to
    // `lip_upper`, while keeping upper face, nose, eyes, and deep pharynx pinned to `head`.
    if (reg === 0 && py > yChin - 0.018 * sH && py < seamY + 0.042 * sH && pz > tmjPivotZ - 0.02 * sH) {
      const ax = Math.abs(px);
      const tLipX = clamp(ax / (0.0255 * sH), 0, 1);
      const inLipBand = smoothstep01(seamY - 0.032 * sH, seamY - 0.012 * sH, py);
      const cornerArchTaper = 1.0 - inLipBand * 0.72 * Math.pow(tLipX, 1.85);
      const mouthCenterY = seamY + 0.0008 * sH;
      const cornerFeather = 0.0012 * sH + 0.0078 * sH * Math.pow(tLipX, 1.8);
      const yFade = 1.0 - smoothstep01(mouthCenterY - cornerFeather, mouthCenterY + cornerFeather * 1.15, py);
      const neckKeep = smoothstep01(neckLm[1] - 0.004 * sH, yChin + 0.010 * sH, py);
      const zFront = smoothstep01(tmjPivotZ - 0.012 * sH, tmjPivotZ + 0.036 * sH, pz);
      const xCheek = 1.0 - smoothstep01(0.030 * sH, headH * 0.36, ax);
      const bagWallKeep =
        pz < 0.052 * sH && py > seamY - 0.004 * sH
          ? smoothstep01(0.036 * sH, 0.054 * sH, pz)
          : 1.0;
      const wJaw = clamp(
        yFade * neckKeep * zFront * cornerArchTaper * bagWallKeep * (0.16 + 0.84 * xCheek),
        0,
        1
      );

      const upY =
        smoothstep01(seamY - 0.0015 * sH, seamY + 0.0055 * sH, py) *
        (1.0 - smoothstep01(seamY + 0.018 * sH, yChin + headH * 0.352, py));
      const upX = 1.0 - smoothstep01(0.010 * sH, 0.024 * sH, ax);
      const upZ = smoothstep01(0.052 * sH, 0.080 * sH, pz);
      const wUpper = clamp(upY * upX * upZ * 0.88 * (1.0 - wJaw), 0, 1);

      if (wJaw > 0.01 || wUpper > 0.01) {
        const neckBlend = py < yChin + 0.014 * sH ? (1.0 - smoothstep01(neckLm[1], yChin + 0.014 * sH, py)) * 0.32 : 0;
        const wOralTotal = (wJaw + wUpper) * (1.0 - neckBlend);
        const wJ = wJaw * (1.0 - neckBlend);
        const wU = wUpper * (1.0 - neckBlend);
        const wH = Math.max(0, 1.0 - neckBlend - wOralTotal);

        const pairs: Array<[number, number]> = [];
        if (wH > 0.005) pairs.push([BONE_INDEX_BY_ID.head, wH]);
        if (wJ > 0.005) pairs.push([BONE_INDEX_BY_ID.lip_lower, wJ]);
        if (wU > 0.005) pairs.push([BONE_INDEX_BY_ID.lip_upper, wU]);
        if (neckBlend > 0.005) pairs.push([BONE_INDEX_BY_ID.neck, neckBlend]);
        pairs.sort((a, b) => b[1] - a[1]);

        let sum = 0;
        const keep = Math.min(4, pairs.length);
        for (let k = 0; k < keep; k++) sum += pairs[k][1];
        const base = v * 4;
        for (let k = 0; k < 4; k++) {
          if (k < keep && sum > 0) {
            skinIndices[base + k] = pairs[k][0];
            skinWeights[base + k] = pairs[k][1] / sum;
            if (k === 0) coverage[BONE_ORDER[pairs[k][0]]]++;
          } else {
            skinIndices[base + k] = 0;
            skinWeights[base + k] = 0;
          }
        }
        const fSum = skinWeights[base] + skinWeights[base + 1] + skinWeights[base + 2] + skinWeights[base + 3];
        if (fSum > 0) skinWeights[base] += 1 - fSum;
        maxInfluencesPerVertex = Math.max(maxInfluencesPerVertex, keep);
        continue;
      }
    }

    const allowed = buildAllowedBonesForVertex(reg, px, py, landmarkMap);
    let candCount = 0;

    for (let c = 0; c < allowed.length; c++) {
      const bIdx = allowed[c];
      const cap = capsulesByBone.get(bIdx);
      if (!cap) continue;
      const { distSq } = pointToSegmentDistSq(
        px,
        py,
        pz,
        cap.ax,
        cap.ay,
        cap.az,
        cap.bx,
        cap.by,
        cap.bz
      );
      const rNorm = distSq / (cap.radius * cap.radius);
      const w = cap.bias * Math.exp(-Math.pow(rNorm, 1.15) * 1.45);
      candBone[candCount] = bIdx;
      candWeight[candCount] = Math.max(1e-6, w);
      candCount++;
    }

    if (candCount === 0) {
      zeroWeightVertexCount++;
      skinIndices[v * 4] = BONE_INDEX_BY_ID.pelvis;
      skinWeights[v * 4] = 1;
      coverage.pelvis++;
      maxInfluencesPerVertex = Math.max(maxInfluencesPerVertex, 1);
      continue;
    }

    // Selection sort descending up to 4 top influences
    for (let i = 0; i < Math.min(4, candCount); i++) {
      let best = i;
      for (let j = i + 1; j < candCount; j++) {
        if (candWeight[j] > candWeight[best]) best = j;
      }
      if (best !== i) {
        const tb = candBone[i];
        candBone[i] = candBone[best];
        candBone[best] = tb;
        const tw = candWeight[i];
        candWeight[i] = candWeight[best];
        candWeight[best] = tw;
      }
    }

    const keep = Math.min(4, candCount);
    const maxW = candWeight[0];
    let wSum = 0;
    let activeCount = 0;

    for (let k = 0; k < keep; k++) {
      // Prune negligible (< 1.5%) tail weights to keep vertex skinning clean and crisp
      const w = candWeight[k] >= maxW * 0.015 ? candWeight[k] : 0;
      candWeight[k] = w;
      if (w > 0) {
        wSum += w;
        activeCount++;
      }
    }

    if (wSum <= 0) {
      zeroWeightVertexCount++;
      skinIndices[v * 4] = candBone[0];
      skinWeights[v * 4] = 1;
      coverage[BONE_ORDER[candBone[0]]]++;
      maxInfluencesPerVertex = Math.max(maxInfluencesPerVertex, 1);
      continue;
    }

    const base = v * 4;
    let finalSum = 0;
    for (let k = 0; k < 4; k++) {
      if (k < keep && candWeight[k] > 0) {
        const normW = candWeight[k] / wSum;
        skinIndices[base + k] = candBone[k];
        skinWeights[base + k] = normW;
        finalSum += normW;
        if (k === 0) {
          coverage[BONE_ORDER[candBone[k]]]++;
        }
      } else {
        skinIndices[base + k] = 0;
        skinWeights[base + k] = 0;
      }
    }

    // Rebalance slot 0 if Float32 rounding left micro-drift
    const fSum =
      skinWeights[base] + skinWeights[base + 1] + skinWeights[base + 2] + skinWeights[base + 3];
    if (fSum > 0) {
      skinWeights[base] += 1 - fSum;
    }
    const err = Math.abs(finalSum - 1);
    if (err > maxWeightSumError) maxWeightSumError = err;
    if (activeCount > maxInfluencesPerVertex) maxInfluencesPerVertex = activeCount;
  }

  // Overlay volume-scaled soft-tissue secondary bone weights (breasts, glutes, upper thighs)
  const softCoverage = applySoftBodySkinWeights(
    mesh,
    landmarks,
    skinIndices,
    skinWeights,
    EXTENDED_BONE_INDEX_BY_ID,
    softBodyContext
  );
  for (const id of SOFT_BODY_ACTIVE_BONE_IDS) {
    coverage[id] = softCoverage[id];
  }

  // Re-measure worst weight sum error after soft-tissue overlay
  for (let v = 0; v < vCount; v++) {
    const b = v * 4;
    const sum = skinWeights[b] + skinWeights[b + 1] + skinWeights[b + 2] + skinWeights[b + 3];
    const err = Math.abs(sum - 1);
    if (err > maxWeightSumError) maxWeightSumError = err;
  }

  return {
    skinIndices,
    skinWeights,
    boneOrder: EXTENDED_BONE_ORDER,
    audit: {
      vertexCount: vCount,
      boneCount: EXTENDED_BONE_ORDER.length,
      zeroWeightVertexCount,
      maxWeightSumError,
      maxInfluencesPerVertex,
      boneVertexCoverage: coverage,
    },
  };
}

/**
 * Pure-TS CPU Linear Blend Skinning evaluator.
 * Given rest positions, `skinIndices`/`skinWeights`, and 4x4 column-major bone skinning matrices
 * (`worldMatrix * inverseBindMatrix`, length `boneCount * 16`), writes deformed positions to `outPositions`.
 */
export function evaluateCpuLinearBlendSkinning(
  restPositions: Float32Array,
  skinIndices: Uint16Array,
  skinWeights: Float32Array,
  boneMatrices: Float32Array,
  outPositions?: Float32Array
): Float32Array {
  const vCount = restPositions.length / 3;
  const out = outPositions ?? new Float32Array(restPositions.length);

  for (let v = 0; v < vCount; v++) {
    const px = restPositions[v * 3];
    const py = restPositions[v * 3 + 1];
    const pz = restPositions[v * 3 + 2];
    const base = v * 4;

    let ox = 0;
    let oy = 0;
    let oz = 0;

    for (let k = 0; k < 4; k++) {
      const w = skinWeights[base + k];
      if (w <= 0) continue;
      const mOff = skinIndices[base + k] * 16;
      const sx =
        boneMatrices[mOff] * px +
        boneMatrices[mOff + 4] * py +
        boneMatrices[mOff + 8] * pz +
        boneMatrices[mOff + 12];
      const sy =
        boneMatrices[mOff + 1] * px +
        boneMatrices[mOff + 5] * py +
        boneMatrices[mOff + 9] * pz +
        boneMatrices[mOff + 13];
      const sz =
        boneMatrices[mOff + 2] * px +
        boneMatrices[mOff + 6] * py +
        boneMatrices[mOff + 10] * pz +
        boneMatrices[mOff + 14];
      ox += sx * w;
      oy += sy * w;
      oz += sz * w;
    }

    out[v * 3] = ox;
    out[v * 3 + 1] = oy;
    out[v * 3 + 2] = oz;
  }

  return out;
}
