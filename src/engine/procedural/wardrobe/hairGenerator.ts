import { AnatomicalLandmark, MeshData } from '../../types';
import { computeVertexNormals } from '../../geometry/meshBuilder';
import { SUBTAG_EAR_CONCHA, SUBTAG_EAR_LOOP0 } from '../quadAnatomy/params';
import {
  getHairStyleOption,
  getHairStylesForGroup,
  HairMotionProfile,
  HairStyleGroup,
  HairStyleOption,
  normalizeHairStyleId,
  PROCEDURAL_HAIR_STYLES,
  ProceduralHairStyleId,
} from './hairCatalog';
import {
  computeMeshBounds,
  createHairBuildContext,
  deriveHairSheenHex,
} from './hairPrimitives';
import { buildMaleHairStyle } from './hairStylesMale';
import { buildFemaleHairStyle } from './hairStylesFemale';

export {
  getHairStyleOption,
  getHairStylesForGroup,
  normalizeHairStyleId,
  PROCEDURAL_HAIR_STYLES,
};
export type {
  HairMotionProfile,
  HairStyleGroup,
  HairStyleOption,
  ProceduralHairStyleId,
};

export interface HairCoverageReport {
  crownCoverage: number;
  templeCoverage: number;
  napeCoverage: number;
  earClearanceMm: number;
  maxGapMm: number;
  stage1BaseOk: boolean;
  stage2LocksOk: boolean;
  ok: boolean;
}

export interface WardrobePieceResult {
  id: string;
  label: string;
  slot: 'hair' | 'top' | 'bottom' | 'boots' | 'gloves' | 'cape';
  mesh: MeshData;
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
  roughness: number;
  metalness: number;
  clearcoat?: number;
  sheen?: number;
  sheenColorHex?: string;
  anisotropy?: number;
  motionProfile?: HairMotionProfile;
  coverageReport?: HairCoverageReport;
}

/**
 * Generates a head-conformal sculpted hairstyle (`WardrobePieceResult`) fitted directly to
 * the character mesh's cranial vertices (`regionId === 0`) and rigged to `head` (+ `neck`/`chest` for long locks).
 *
 * Implements principles from both `toyxyz/Anime-Character-AI-Guide` (`HAIR-0` solid thickness,
 * `HAIR-3` two-stage scalp/ear coverage validation, `SHD-0` hair material sheen/anisotropy)
 * and `maravillalabs/mazat` (stable IDs with `normalizeHairStyleId`, per-cut `motionProfile`,
 * optional root-to-tip dye gradient).
 */
export function generateProceduralHair(
  bodyMesh: MeshData,
  landmarks: AnatomicalLandmark[],
  styleId: ProceduralHairStyleId,
  hairColorHex = '#4a3222',
  subTags?: ArrayLike<number>,
  hairTipColorHex?: string,
  hairTipBlend = 0
): WardrobePieceResult | null {
  const resolvedId = normalizeHairStyleId(styleId, 'bald');
  if (resolvedId === 'bald') return null;

  const styleOpt = getHairStyleOption(resolvedId);
  const ctx = createHairBuildContext(
    bodyMesh,
    landmarks,
    styleOpt,
    hairColorHex,
    subTags,
    hairTipColorHex,
    hairTipBlend
  );

  const built =
    buildMaleHairStyle(ctx, resolvedId) || buildFemaleHairStyle(ctx, resolvedId);
  if (!built || ctx.acc.indices.length === 0) return null;

  const positions = new Float32Array(ctx.acc.positions);
  const indices = new Uint32Array(ctx.acc.indices);
  const normals = computeVertexNormals(positions, indices);
  const uvs = new Float32Array(ctx.acc.uvs);
  const colors = new Float32Array(ctx.acc.colors);
  const skinIndices = new Uint16Array(ctx.acc.skinIndices);
  const skinWeights = new Float32Array(ctx.acc.skinWeights);

  const piece: WardrobePieceResult = {
    id: `hair_${resolvedId}`,
    label: styleOpt.label,
    slot: 'hair',
    mesh: {
      positions,
      normals,
      uvs,
      colors,
      indices,
      bounds: computeMeshBounds(positions),
      partName: `hair_${resolvedId}`,
    },
    skinIndices,
    skinWeights,
    roughness: styleOpt.roughness,
    metalness: 0.04,
    clearcoat: styleOpt.clearcoat,
    sheen: styleOpt.sheen,
    sheenColorHex: deriveHairSheenHex(hairTipBlend > 0.35 && hairTipColorHex ? hairTipColorHex : hairColorHex),
    anisotropy: styleOpt.anisotropy,
    motionProfile: styleOpt.motionProfile,
  };
  piece.coverageReport = validateHairCoverage(piece, bodyMesh, landmarks, subTags);
  return piece;
}

/**
 * Two-stage hair coverage & clearance validator inspired by HAIR-3:
 * - Stage 1 checks crown/temple/nape scalp base coverage against head vertices.
 * - Stage 2 verifies outer lock clearance around ears and max uncovered gap distance.
 */
export function validateHairCoverage(
  hairPiece: WardrobePieceResult,
  bodyMesh: MeshData,
  landmarks: readonly AnatomicalLandmark[],
  subTags?: ArrayLike<number>
): HairCoverageReport {
  const bPos = bodyMesh.positions;
  const bRegs = bodyMesh.regionIds;
  const bvCount = bPos.length / 3;
  const hPos = hairPiece.mesh.positions;
  const hvCount = hPos.length / 3;

  const headLm = landmarks.find((l) => l.id === 'head');
  const neckLm = landmarks.find((l) => l.id === 'neck');
  const crownY = bodyMesh.bounds.max[1] || 1.75;
  const headY = headLm?.position[1] ?? crownY - 0.11;
  const headZ = headLm?.position[2] ?? 0.015;
  const neckY = neckLm?.position[1] ?? crownY - 0.24;
  const headH = Math.max(0.08, crownY - headY);

  let crownTotal = 0;
  let crownHit = 0;
  let templeTotal = 0;
  let templeHit = 0;
  let napeTotal = 0;
  let napeHit = 0;
  let maxGap = 0;
  let earMinDist = Infinity;

  // Use exact scan (no stride aliasing against regular scalp-dome grid rings).
  const sampleStep = 1;

  for (let v = 0; v < bvCount; v++) {
    if (bRegs && bRegs[v] !== 0) continue;
    const x = bPos[v * 3];
    const y = bPos[v * 3 + 1];
    const z = bPos[v * 3 + 2];
    const ax = Math.abs(x);
    const zRel = z - headZ;

    const isEar =
      subTags !== undefined &&
      subTags[v] >= SUBTAG_EAR_LOOP0 &&
      subTags[v] <= SUBTAG_EAR_CONCHA;

    const isCrown = y >= headY + headH * 0.54;
    const isTemple =
      !isEar &&
      y >= headY + headH * 0.22 &&
      y < headY + headH * 0.50 &&
      ax >= 0.056 &&
      zRel >= -0.032 &&
      zRel <= 0.022;
    const isNape =
      !isEar &&
      y >= neckY + (headY - neckY) * 0.55 &&
      y < headY + headH * 0.48 &&
      zRel < -0.032;

    if (!isCrown && !isTemple && !isNape && !isEar) continue;

    let minD2 = Infinity;
    for (let hv = 0; hv < hvCount; hv += sampleStep) {
      const dx = hPos[hv * 3] - x;
      const dy = hPos[hv * 3 + 1] - y;
      const dz = hPos[hv * 3 + 2] - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < minD2) minD2 = d2;
    }
    const minD = Math.sqrt(minD2);

    if (isEar) {
      if (minD < earMinDist) earMinDist = minD;
      continue;
    }

    if (minD > maxGap) maxGap = minD;
    const covered = minD <= 0.024;
    if (isCrown) {
      crownTotal++;
      if (covered) crownHit++;
    } else if (isTemple) {
      templeTotal++;
      if (covered) templeHit++;
    } else if (isNape) {
      napeTotal++;
      if (covered) napeHit++;
    }
  }

  const crownCoverage = crownTotal > 0 ? crownHit / crownTotal : 1;
  const templeCoverage = templeTotal > 0 ? templeHit / templeTotal : 1;
  const napeCoverage = napeTotal > 0 ? napeHit / napeTotal : 1;
  const earClearanceMm = Number.isFinite(earMinDist) ? earMinDist * 1000 : 12;
  const maxGapMm = maxGap * 1000;

  const stage1BaseOk = crownCoverage >= 0.85 && napeCoverage >= 0.70;
  const stage2LocksOk = templeCoverage >= 0.65 && maxGapMm <= 36;

  return {
    crownCoverage,
    templeCoverage,
    napeCoverage,
    earClearanceMm,
    maxGapMm,
    stage1BaseOk,
    stage2LocksOk,
    ok: stage1BaseOk && stage2LocksOk,
  };
}
