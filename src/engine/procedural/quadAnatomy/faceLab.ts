import * as THREE from 'three';
import { AnatomicalLandmark, MeshData } from '../../types';
import { clamp, smoothstep } from '../../geometry/math';
import {
  EarParams,
  FaceLabParams,
  resolveBlendedEyeShape,
  ResolvedEyeShape,
  SUBTAG_EAR_CONCHA,
  SUBTAG_EAR_LOOP0,
  SUBTAG_EYELID_RIM,
  SUBTAG_LIP_SEAM,
  SUBTAG_NOSE,
} from './params';
import { buildSculptedEarSurfaceNetsGeometry } from './noseEarSculptSdf';

export interface FaceValidationReport {
  /** Maximum angular normal jump (degrees) across the bilateral temple junction (75-95% half-width). */
  templeMaxDeltaDeg: number;
  /** Mean angular normal delta (degrees) across the bilateral temple band. */
  templeMeanDeltaDeg: number;
  /** Whether temple normal continuity passes the smooth shading threshold (<= 28 deg mean). */
  templeSmooth: boolean;
  /** Nose-tip forward projection relative to face height (0.10-0.20 realistic range). */
  noseToFaceRatio: number;
  /** Bilateral symmetry error across face vertices in mm. */
  faceSymErrMm: number;
  /** Estimated orbital half-width and eye level height in metres. */
  eyeLevelY: number;
  halfWidthAtEye: number;
}

export interface HeadFrameMetrics {
  centerX: number;
  yChin: number;
  yCrown: number;
  headH: number;
  headCenterY: number;
  headCenterZ: number;
  eyeY: number;
  browY: number;
  halfWidthAtEye: number;
  eyeSpacingX: number;
  eyeFrontZ: number;
  noseTipY: number;
  noseTipZ: number;
  noseBaseY: number;
  mouthY: number;
  foreheadFrontZ: number;
  earCenterX: number;
  earCenterY: number;
  earCenterZ: number;
}

/** Samples maximum anterior Z near `(targetX, targetY)` on the head mesh so brows & eyes hug the true curved skull. */
export function sampleAnteriorSurfaceZ(
  mesh: MeshData,
  targetX: number,
  targetY: number,
  fallbackZ: number,
  radiusX = 0.011,
  radiusY = 0.009
): number {
  const pos = mesh.positions;
  const vCount = pos.length / 3;
  let bestZ = -Infinity;
  let sumZ = 0;
  let wSum = 0;
  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (z < 0.02) continue;
    const dx = (x - targetX) / radiusX;
    const dy = (y - targetY) / radiusY;
    const d2 = dx * dx + dy * dy;
    if (d2 > 2.25) continue;
    if (z > bestZ) bestZ = z;
    const w = Math.exp(-d2 * 1.4);
    sumZ += z * w;
    wSum += w;
  }
  if (wSum > 0.05) return sumZ / wSum;
  return Number.isFinite(bestZ) ? bestZ : fallbackZ;
}

/** Samples lateral cranial wall half-width `|X|` near `(targetY, targetZ)` excluding ear portals so separate ears seat flush. */
function sampleSkullSideX(
  mesh: MeshData,
  targetY: number,
  targetZ: number,
  subTags: ArrayLike<number> | undefined,
  fallbackX: number
): number {
  const pos = mesh.positions;
  const vCount = pos.length / 3;
  let sumX = 0;
  let wSum = 0;
  for (let i = 0; i < vCount; i++) {
    if (subTags && subTags[i] >= SUBTAG_EAR_LOOP0 && subTags[i] <= SUBTAG_EAR_CONCHA) {
      continue;
    }
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    const ax = Math.abs(pos[i * 3]);
    if (ax < 0.045) continue;
    const dy = (y - targetY) / 0.018;
    const dz = (z - targetZ) / 0.022;
    const d2 = dy * dy + dz * dz;
    if (d2 > 2.0) continue;
    const w = Math.exp(-d2 * 1.5);
    sumX += ax * w;
    wSum += w;
  }
  return wSum > 0.05 ? sumX / wSum : fallbackX;
}

/**
 * Computes robust head/face landmark framing directly from the actual generated body mesh
 * (reading true `SUBTAG_EYELID_RIM`, `SUBTAG_NOSE`, `SUBTAG_LIP_SEAM` when supplied) so
 * eyes, 3D lashes, 3D eyebrows, separate sculpted ears, smooth normals, and skin blush
 * share one exact millimeter-accurate coordinate frame on both F (v21) and M presets.
 */
export function measureHeadFrame(
  mesh: MeshData,
  landmarks?: readonly AnatomicalLandmark[],
  subTags?: ArrayLike<number>
): HeadFrameMetrics {
  const pos = mesh.positions;
  const vCount = pos.length / 3;
  const maxY = mesh.bounds?.max[1] ?? 1.72;
  const headLm = landmarks?.find((l) => l.id === 'head');
  const neckLm = landmarks?.find((l) => l.id === 'neck');

  const yCrown = maxY;
  const estHeadH = clamp(
    headLm ? (yCrown - headLm.position[1]) * 2.02 : maxY * 0.132,
    0.18,
    0.29
  );
  const yChin = Math.max(
    neckLm ? neckLm.position[1] + 0.012 : yCrown - estHeadH,
    yCrown - estHeadH
  );
  const headH = Math.max(0.17, yCrown - yChin);

  // Measure actual subtag centroids when present so features NEVER drift off the sculpted mesh
  let eyeSumY = 0;
  let eyeSumX = 0;
  let eyeCnt = 0;
  let lipSumY = 0;
  let lipCnt = 0;
  let noseMinY = Infinity;
  let noseMaxY = -Infinity;
  let nosePeakZ = -Infinity;
  let nosePeakY = 0;
  let noseCnt = 0;
  let earSumY = 0;
  let earSumZ = 0;
  let earCnt = 0;

  if (subTags && subTags.length >= vCount) {
    for (let i = 0; i < vCount; i++) {
      const st = subTags[i];
      const x = pos[i * 3];
      const y = pos[i * 3 + 1];
      const z = pos[i * 3 + 2];
      if (st === SUBTAG_EYELID_RIM && Math.abs(x) > 0.012) {
        eyeSumY += y;
        eyeSumX += Math.abs(x);
        eyeCnt++;
      } else if (st === SUBTAG_LIP_SEAM && z > 0.03) {
        lipSumY += y;
        lipCnt++;
      } else if (st === SUBTAG_NOSE) {
        if (y < noseMinY) noseMinY = y;
        if (y > noseMaxY) noseMaxY = y;
        if (z > nosePeakZ) {
          nosePeakZ = z;
          nosePeakY = y;
        }
        noseCnt++;
      } else if (st === SUBTAG_EAR_LOOP0) {
        earSumY += y;
        earSumZ += z;
        earCnt++;
      }
    }
  }

  let headMinZ = Infinity;
  let headMaxZ = -Infinity;
  let halfWAtEye = 0.068;
  let foreheadFrontZ = 0.088;

  // True eye vertical center: prefer actual EYELID_RIM centroid
  let eyeY = yChin + headH * 0.54;
  if (eyeCnt >= 4) {
    eyeY = eyeSumY / eyeCnt - headH * 0.008;
  }

  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (y < yChin + headH * 0.05 || y > yCrown + 0.005) continue;
    if (z < headMinZ) headMinZ = z;
    if (z > headMaxZ) headMaxZ = z;
    const ax = Math.abs(x);

    const isEar =
      subTags !== undefined &&
      subTags[i] >= SUBTAG_EAR_LOOP0 &&
      subTags[i] <= SUBTAG_EAR_CONCHA;

    if (!isEar && Math.abs(y - eyeY) < headH * 0.085 && ax > halfWAtEye && ax < headH * 0.55) {
      halfWAtEye = ax;
    }
    if (y > eyeY + headH * 0.14 && y < eyeY + headH * 0.30 && ax < 0.032 && z > foreheadFrontZ) {
      foreheadFrontZ = z;
    }
  }

  if (!Number.isFinite(headMinZ) || !Number.isFinite(headMaxZ)) {
    headMinZ = -0.095;
    headMaxZ = 0.095;
  }

  const eyeSpacingX =
    eyeCnt >= 4
      ? clamp((eyeSumX / eyeCnt) * 1.00, 0.0310, 0.0375)
      : clamp(halfWAtEye * 0.425, 0.0310, 0.0375);

  // Sample actual orbital Z directly at eye center (not biased toward lateral cheekbone)
  const eyeFrontZ = sampleAnteriorSurfaceZ(
    mesh,
    eyeSpacingX,
    eyeY,
    Math.max(0.06, headMaxZ * 0.84),
    0.012,
    0.010
  );

  // True mouth, nose & brow coordinates derived from actual mesh surface
  const mouthY =
    lipCnt >= 4 ? lipSumY / lipCnt : yChin + headH * 0.255;

  let noseTipZ = noseCnt >= 6 ? nosePeakZ : eyeFrontZ + 0.020;
  let noseTipY = noseCnt >= 6 ? nosePeakY : yChin + headH * 0.415;
  let noseBaseY = noseCnt >= 6 ? Math.min(noseMinY + 0.002, nosePeakY - 0.004) : yChin + headH * 0.37;

  // Fallback sagittal scan for nose peak in case SDF shifted nose slightly off subtag vertices
  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (Math.abs(x) < 0.012 && y > mouthY + 0.012 && y < eyeY - 0.004 && z > noseTipZ) {
      noseTipZ = z;
      noseTipY = y;
    }
  }
  noseBaseY = Math.min(noseBaseY, noseTipY - 0.006);

  const browY = eyeY + headH * 0.085;
  const earCenterY = earCnt >= 4 ? (earSumY / earCnt) * 0.55 + ((noseBaseY + browY) * 0.5) * 0.45 : (noseBaseY + browY) * 0.5;
  const earCenterZ = earCnt >= 4 ? earSumZ / earCnt : (headMinZ + headMaxZ) * 0.32 - headH * 0.065;
  const earCenterX = sampleSkullSideX(
    mesh,
    earCenterY,
    earCenterZ,
    subTags,
    clamp(halfWAtEye * 0.94, 0.062, 0.098)
  );

  return {
    centerX: 0,
    yChin,
    yCrown,
    headH,
    headCenterY: yChin + headH * 0.54,
    headCenterZ: (headMinZ + headMaxZ) * 0.46,
    eyeY,
    browY,
    halfWidthAtEye: clamp(halfWAtEye, 0.058, 0.112),
    eyeSpacingX,
    eyeFrontZ,
    noseTipY,
    noseTipZ: Math.max(eyeFrontZ + 0.012, noseTipZ),
    noseBaseY,
    mouthY,
    foreheadFrontZ,
    earCenterX,
    earCenterY,
    earCenterZ,
  };
}

/**
 * Blends raw sculpted normals smoothly toward a realistic cranial-egg target normal
 * across broad facial planes (forehead, cheeks, temple, jaw) while preserving crispness
 * on high-definition landmarks (nose tip/bridge, lip parting line, ears).
 * Works cleanly on BOTH feminine (v21-active) and masculine presets.
 */
export function applyRealisticSmoothFaceNormals(
  mesh: MeshData,
  landmarks: readonly AnatomicalLandmark[] | undefined,
  smoothBlend: number
): void {
  const blend = clamp(smoothBlend, 0, 1);
  if (blend <= 0.005) return;

  const frame = measureHeadFrame(mesh, landmarks);
  const pos = mesh.positions;
  const nrm = mesh.normals;
  const vCount = pos.length / 3;

  const rx = frame.halfWidthAtEye * 1.02;
  const ry = frame.headH * 0.50;
  const rz = Math.max(0.082, frame.eyeFrontZ - frame.headCenterZ + 0.012);

  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const x = pos[o];
    const y = pos[o + 1];
    const z = pos[o + 2];

    if (y < frame.yChin - 0.005 || y > frame.yCrown + 0.005) continue;
    // Skip posterior occiput behind ears so hair/nape shading stays natural
    if (z < frame.headCenterZ - 0.025) continue;

    const ax = Math.abs(x);
    // Keep ears completely crisp
    if (ax > frame.halfWidthAtEye * 0.94 && z < frame.headCenterZ + 0.032) continue;

    // Gentle cranial-egg gradient normal
    const ex = (x - frame.centerX) / (rx * rx);
    const ey = (y - frame.headCenterY) / (ry * ry);
    const ez = (z - frame.headCenterZ) / (rz * rz);
    const eLen = Math.hypot(ex, ey, ez);
    if (eLen < 1e-6) continue;
    const enx = ex / eLen;
    const eny = ey / eLen;
    const enz = ez / eLen;

    // Feature-preservation mask: reduce egg-normal pull over nose tip, lip seam & deep inner corner
    const noseMask =
      Math.exp(-Math.pow(ax / 0.017, 2)) *
      Math.exp(-Math.pow((y - (frame.noseBaseY + frame.headH * 0.055)) / (frame.headH * 0.085), 2)) *
      smoothstep(frame.eyeFrontZ - 0.008, frame.eyeFrontZ + 0.012, z);
    const lipMask =
      Math.exp(-Math.pow(ax / 0.028, 2)) *
      Math.exp(-Math.pow((y - (frame.yChin + frame.headH * 0.225)) / (frame.headH * 0.048), 2)) *
      smoothstep(frame.eyeFrontZ - 0.018, frame.eyeFrontZ + 0.002, z);
    const cheekTempleEnv =
      smoothstep(frame.yChin - 0.004, frame.yChin + frame.headH * 0.14, y) *
      smoothstep(frame.yCrown + 0.004, frame.yCrown - frame.headH * 0.08, y) *
      smoothstep(frame.headCenterZ - 0.022, frame.headCenterZ + 0.025, z);

    // Stronger smoothing on broad cheek/temple/forehead planes, preserving crisp nose, lips & brow relief
    const w = blend * cheekTempleEnv * (1.0 - 0.88 * noseMask) * (1.0 - 0.84 * lipMask) * 0.56;
    if (w <= 0.004) continue;

    const nx = nrm[o] * (1 - w) + enx * w;
    const ny = nrm[o + 1] * (1 - w) + eny * w;
    const nz = nrm[o + 2] * (1 - w) + enz * w;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nrm[o] = nx / nl;
    nrm[o + 1] = ny / nl;
    nrm[o + 2] = nz / nl;
  }
}

/**
 * Applies soft pigment/AO nostril & alar-crease shading directly to vertex colors
 * so realistic nostril depth reads cleanly without harsh carved mesh folds.
 */
export function applyNostrilShadeVertexColors(
  mesh: MeshData,
  colors: Float32Array,
  landmarks: readonly AnatomicalLandmark[] | undefined,
  nostrilShade: number,
  subTags?: ArrayLike<number>,
  precomputedFrame?: HeadFrameMetrics
): void {
  const strength = clamp(nostrilShade, 0, 1);
  if (strength <= 0.01) return;
  const frame = precomputedFrame ?? measureHeadFrame(mesh, landmarks, subTags);
  const pos = mesh.positions;
  const vCount = pos.length / 3;

  const nostrilY = frame.noseBaseY + frame.headH * 0.008;
  const nostrilZ = frame.noseTipZ - 0.013;
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const y = pos[o + 1];
    if (Math.abs(y - nostrilY) > 0.020) continue;
    const z = pos[o + 2];
    if (z < frame.eyeFrontZ - 0.010) continue;
    const ax = Math.abs(pos[o]);
    if (ax > 0.024) continue;

    const dHole = Math.hypot((ax - 0.0068) / 0.0046, (y - nostrilY) / 0.0038, (z - nostrilZ) / 0.0090);
    const dAlar = Math.hypot((ax - 0.0148) / 0.0046, (y - (nostrilY + 0.004)) / 0.0066, (z - (nostrilZ - 0.003)) / 0.0095);
    const dUnder = Math.hypot(ax / 0.0110, (y - (nostrilY - 0.0045)) / 0.0060, (z - (nostrilZ - 0.002)) / 0.0110);
    const shade =
      Math.exp(-dHole * dHole * 1.35) * 0.72 +
      Math.exp(-dAlar * dAlar * 1.5) * 0.24 +
      Math.exp(-dUnder * dUnder * 1.4) * 0.26;
    if (shade <= 0.01) continue;
    const mul = 1.0 - shade * strength * 0.82;
    colors[o] *= Math.max(0.18, mul);
    colors[o + 1] *= Math.max(0.12, mul * (1.0 - shade * strength * 0.10));
    colors[o + 2] *= Math.max(0.11, mul * (1.0 - shade * strength * 0.12));
  }
}

/**
 * Automated bilateral temple-junction normal continuity check adapted from
 * Face Lab (`check_temple.cjs`): inspects surface normals inside the 72–96%
 * half-width temple band at eye level plus nose-to-face ratio & face X-symmetry.
 */
export function checkTempleNormals(
  mesh: MeshData,
  landmarks?: readonly AnatomicalLandmark[],
  subTags?: ArrayLike<number>
): FaceValidationReport {
  const frame = measureHeadFrame(mesh, landmarks, subTags);
  const pos = mesh.positions;
  const nrm = mesh.normals;
  const vCount = pos.length / 3;

  const bandMinX = frame.halfWidthAtEye * 0.72;
  const bandMaxX = frame.halfWidthAtEye * 0.96;
  const leftIdx: number[] = [];
  const rightIdx: number[] = [];

  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (y < frame.eyeY - frame.headH * 0.08 || y > frame.eyeY + frame.headH * 0.16) continue;
    if (z < frame.headCenterZ + 0.01) continue;
    const ax = Math.abs(x);
    if (ax < bandMinX || ax > bandMaxX) continue;
    if (x >= 0) leftIdx.push(i);
    else rightIdx.push(i);
  }

  let maxDeltaDeg = 0;
  let sumDeltaDeg = 0;
  let count = 0;

  for (const sideIdx of [leftIdx, rightIdx]) {
    if (sideIdx.length < 2) continue;
    // Reference mean normal across the temple band
    let mx = 0;
    let my = 0;
    let mz = 0;
    for (const vi of sideIdx) {
      mx += nrm[vi * 3];
      my += nrm[vi * 3 + 1];
      mz += nrm[vi * 3 + 2];
    }
    const ml = Math.hypot(mx, my, mz) || 1;
    mx /= ml;
    my /= ml;
    mz /= ml;
    for (const vi of sideIdx) {
      const dot = clamp(nrm[vi * 3] * mx + nrm[vi * 3 + 1] * my + nrm[vi * 3 + 2] * mz, -1, 1);
      const deg = (Math.acos(dot) * 180) / Math.PI;
      if (deg > maxDeltaDeg) maxDeltaDeg = deg;
      sumDeltaDeg += deg;
      count++;
    }
  }

  // Bilateral symmetry residual across facial front vertices
  let faceSymErr = 0;
  const fLeft: number[] = [];
  const fRight: number[] = [];
  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (y < frame.yChin || y > frame.yCrown || z < frame.headCenterZ) continue;
    if (x > 0.002) fLeft.push(i);
    else if (x < -0.002) fRight.push(i);
  }
  for (const li of fLeft) {
    let best = Infinity;
    const lx = pos[li * 3];
    const ly = pos[li * 3 + 1];
    const lz = pos[li * 3 + 2];
    for (const ri of fRight) {
      const d = Math.hypot(pos[ri * 3] + lx, pos[ri * 3 + 1] - ly, pos[ri * 3 + 2] - lz);
      if (d < best) best = d;
    }
    if (best < Infinity && best > faceSymErr) faceSymErr = best;
  }

  const meanDeltaDeg = count > 0 ? sumDeltaDeg / count : 0;
  const noseToFaceRatio = (frame.noseTipZ - frame.eyeFrontZ) / Math.max(0.15, frame.headH);

  return {
    templeMaxDeltaDeg: maxDeltaDeg,
    templeMeanDeltaDeg: meanDeltaDeg,
    templeSmooth: meanDeltaDeg <= 28.0,
    noseToFaceRatio,
    faceSymErrMm: faceSymErr * 1000,
    eyeLevelY: frame.eyeY,
    halfWidthAtEye: frame.halfWidthAtEye,
  };
}

// =========================================================================
// DEDICATED PROCEDURAL SHADER EYES & 3D EYELASH STRIPS
// =========================================================================

export interface EyeLashAssembly {
  group: THREE.Group;
  eyeMaterials: THREE.ShaderMaterial[];
  browMaterial: THREE.MeshStandardMaterial;
  earMaterial?: THREE.MeshPhysicalMaterial;
  leftEyePivot: THREE.Group;
  rightEyePivot: THREE.Group;
  leftUpperLid: THREE.Mesh;
  rightUpperLid: THREE.Mesh;
  leftUpperLash: THREE.Mesh;
  rightUpperLash: THREE.Mesh;
  leftBrow: THREE.Mesh;
  rightBrow: THREE.Mesh;
  leftEar?: THREE.Mesh;
  rightEar?: THREE.Mesh;
  upperLashBaseY: number;
  eyeRadius: number;
  dispose: () => void;
}

export interface EyeLashGlbPart {
  name: string;
  geometry: THREE.BufferGeometry;
  kind: 'eye' | 'lid' | 'lash' | 'brow' | 'ear';
}

/** Computes canonical 3D eyeball radius (+30% larger expressive eyes scaled cleanly with head height). */
export function computeEyeRadius(headH: number): number {
  return clamp(headH * 0.0728, 0.0148, 0.0193);
}

function buildSingleEyeGlobeGeo(radius: number): THREE.BufferGeometry {
  // Orient SphereGeometry pole toward +Z so iris UVs sit centered straight ahead with zero seam
  const geo = new THREE.SphereGeometry(radius, 28, 22);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

function evalAlmondRimPoint(
  side: 1 | -1,
  radius: number,
  eyeShape: ResolvedEyeShape,
  cT: number,
  isUpper: boolean
): { x: number; y: number; z: number } {
  // cT: -1 = inner canthus, +1 = outer canthus
  const t = (cT + 1) * 0.5;
  const halfW = radius * 1.08 * eyeShape.widthScale;
  const openH =
    radius *
    (isUpper
      ? 0.37 * eyeShape.openingHeight
      : 0.26 * (0.80 + 0.20 * eyeShape.openingHeight));
  const baseAng = cT * 0.76;
  const x = side * Math.sin(baseAng) * halfW;
  const tiltLift = cT * eyeShape.canthalTilt * radius * 0.68;
  const innerDrop = (1 - t) * (1 - t) * eyeShape.innerDrop * radius * 0.10;
  // Exact 0 at both corners (cT = ±1) so upper & lower lids/lashes meet cleanly with zero gap
  const arch = Math.sqrt(Math.max(0, 1 - cT * cT));
  const y = (isUpper ? openH * arch : -openH * arch) + tiltLift - innerDrop;
  const r2 = Math.max(0.00002, radius * radius - Math.min(radius * radius * 0.92, x * x + y * y));
  const z = Math.sqrt(r2);
  return { x, y, z };
}

function buildLashRibbonGeometry(args: {
  side: 1 | -1;
  radius: number;
  eyeShape: ResolvedEyeShape;
  isUpper: boolean;
  thickness: number;
  wingOut: number;
  segments?: number;
  zOffset?: number;
  yOffset?: number;
  curlUp?: number;
}): THREE.BufferGeometry {
  const {
    side,
    radius,
    eyeShape,
    isUpper,
    thickness,
    wingOut,
    segments = 16,
    zOffset = 0.0012,
    yOffset = 0,
    curlUp = 0,
  } = args;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments; // 0 = inner canthus, 1 = outer canthus
    const u = -1 + 2 * t; // -1..+1
    const rim = evalAlmondRimPoint(side, radius * 1.045, eyeShape, u, isUpper);
    const xBase = rim.x + side * Math.max(0, t - 0.68) * wingOut * 1.65;
    const yBase = rim.y + yOffset;
    const r2 = Math.max(
      0.00003,
      radius * radius * 1.095 - Math.min(radius * radius * 0.94, xBase * xBase + yBase * yBase)
    );
    const zBase = Math.sqrt(r2) + zOffset;

    // Taper width cleanly at inner corner, thicken across center/outer sweep
    const taper = isUpper
      ? Math.sin(Math.min(1, t * 1.04) * Math.PI * 0.94) * (0.72 + 0.45 * t)
      : Math.sin(t * Math.PI) * 0.62;
    const w = Math.max(0.00020, thickness * taper);
    const outX = side * w * 0.18 * (t > 0.64 ? 1.5 : 0.4);
    const outY = isUpper ? w * 0.82 + (t > 0.72 ? (t - 0.72) * curlUp * 2.4 : 0) : -w * 0.65;
    const outZ = zBase + w * (isUpper ? 0.55 : 0.28);

    positions.push(xBase, yBase, zBase);
    positions.push(xBase + outX, yBase + outY, outZ);

    const nl = Math.hypot(xBase, yBase, zBase) || 1;
    normals.push(xBase / nl, yBase / nl, zBase / nl);
    normals.push(xBase / nl, (yBase + outY) / nl, outZ / nl);

    uvs.push(t, 0);
    uvs.push(t, 1);

    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (side === 1) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single continuous, 100% watertight 360° orbital eyelid shell enclosing
 * the entire eyeball (front margin, lateral/medial corners, upper/lower lids, AND
 * closed rear pole) so zero open white sclera is ever exposed from front, 3/4,
 * side profile, top, or bottom views.
 */
function buildOrbitalEyelidShellGeometry(
  side: 1 | -1,
  radius: number,
  eyeShape: ResolvedEyeShape,
  isClay = false
): THREE.BufferGeometry {
  const uSegs = 40;
  // Ring cross-section profile from inner corneal waterline -> fleshy lid edge -> tarsal lid -> orbital socket -> closed rear pole
  const ringProfile: ReadonlyArray<{ s: number; rMul: number }> = [
    { s: -0.018, rMul: 1.006 }, // 0: crisp inner corneal waterline (hugs globe tightly)
    { s: 0.0, rMul: 1.052 },    // 1: rounded fleshy lid margin (~0.60 mm visible 3D lid thickness)
    { s: 0.075, rMul: 1.074 },  // 2: gentle tarsal lid fullness
    { s: 0.165, rMul: 1.064 },  // 3: subtle supratarsal crease / tear-trough
    { s: 0.28, rMul: 1.074 },   // 4: orbital wrap front-lateral
    { s: 0.42, rMul: 1.076 },   // 5: equatorial wrap (seals side profile completely)
    { s: 0.58, rMul: 1.072 },   // 6: post-equatorial socket wrap
    { s: 0.74, rMul: 1.068 },   // 7: rear socket taper
    { s: 0.88, rMul: 1.066 },   // 8: near-rear seal
    { s: 1.0, rMul: 1.066 },    // 9: closed rear pole (0, 0, -1.066 * r)
  ];
  const vCount = ringProfile.length;

  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv < vCount; iv++) {
    const { s, rMul } = ringProfile[iv];
    const R = radius * rMul;
    const v = iv / (vCount - 1);

    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      const th = u * Math.PI * 2;
      const cT = Math.cos(th); // -1 = inner canthus, +1 = outer canthus
      const sT = Math.sin(th); // +1 = upper lid, -1 = lower lid

      // Smoothly select upper/lower opening profile without any corner jump
      const upperBlend = smoothstep(-0.18, 0.18, sT);
      const pUp = evalAlmondRimPoint(side, radius, eyeShape, cT, true);
      const pLo = evalAlmondRimPoint(side, radius, eyeShape, cT, false);
      const rx = pLo.x * (1 - upperBlend) + pUp.x * upperBlend;
      const ry = pLo.y * (1 - upperBlend) + pUp.y * upperBlend;
      const rz = pLo.z * (1 - upperBlend) + pUp.z * upperBlend;
      const rLen = Math.hypot(rx, ry, rz) || 1;
      const dx0 = rx / rLen;
      const dy0 = ry / rLen;
      const dz0 = rz / rLen;

      // Exact unit-sphere great-circle slerp from almond rim direction toward closed rear pole (0, 0, -1)
      const cosA = clamp(-dz0, -1, 1);
      const alpha = Math.acos(cosA);
      const sinA = Math.sin(alpha);
      let ux: number;
      let uy: number;
      let uz: number;
      if (sinA < 1e-4 || s >= 0.9999) {
        ux = 0;
        uy = 0;
        uz = -1;
      } else {
        const a0 = Math.sin((1 - s) * alpha) / sinA;
        const a1 = Math.sin(s * alpha) / sinA;
        ux = a0 * dx0;
        uy = a0 * dy0;
        uz = a0 * dz0 - a1;
      }

      // Subtle fleshy rounding right along the almond margin on upper/lower arch
      const marginBump =
        iv === 1 || iv === 2
          ? Math.abs(sT) * radius * (sT > 0 ? 0.012 : 0.008) * (iv === 2 ? 1.0 : 0.6)
          : 0;
      const rad = R + marginBump;
      // Gently tuck upper/lower hidden socket hemisphere vertically so +30% eye shells stay clear of brow & cheek
      const socketVertTuck = 1.0 - 0.18 * smoothstep(0.16, 0.65, s);
      positions.push(ux * rad, uy * rad * socketVertTuck, uz * rad);
      uvs.push(u, v);

      // Subtle vertex colors: crisp waterline depth, soft upper-lid fold AO, gentle tear-trough, soft inner caruncle pink
      const isWaterline = iv === 0 ? 1 : 0;
      const isMargin = iv === 1 ? 1 : 0;
      const isCrease = iv === 3 ? 1 : 0;
      const upperMask = smoothstep(0.05, 0.55, sT);
      const lowerMask = smoothstep(-0.05, -0.55, sT);
      const innerCorner = smoothstep(-0.68, -0.98, cT) * (iv <= 1 ? 1 : 0.35);

      let cr = 1.0;
      let cg = 1.0;
      let cb = 1.0;

      if (isWaterline) {
        if (isClay) {
          cr = 0.42;
          cg = 0.40;
          cb = 0.39;
        } else {
          cr = 0.40;
          cg = 0.28;
          cb = 0.26;
        }
      } else if (isMargin) {
        if (isClay) {
          cr = 0.78;
          cg = 0.76;
          cb = 0.75;
        } else {
          cr = 0.80;
          cg = 0.69;
          cb = 0.66;
        }
      } else if (isCrease) {
        const ao = upperMask * 0.28 + lowerMask * 0.14;
        cr = 1.0 - ao * 0.74;
        cg = 1.0 - ao * 1.06;
        cb = 1.0 - ao * 1.12;
      } else if (iv >= 4) {
        // Soft orbital recess tint where the shell tucks smoothly into the shaded socket cavity
        const sockAO = 0.18 + 0.10 * upperMask;
        cr = 1.0 - sockAO * 0.72;
        cg = 1.0 - sockAO * 0.96;
        cb = 1.0 - sockAO * 1.02;
      }

      if (!isClay && innerCorner > 0.01) {
        cr = cr * (1 - innerCorner * 0.35) + 0.88 * innerCorner * 0.35;
        cg = cg * (1 - innerCorner * 0.35) + 0.54 * innerCorner * 0.35;
        cb = cb * (1 - innerCorner * 0.35) + 0.52 * innerCorner * 0.35;
      }

      colors.push(clamp(cr, 0, 1), clamp(cg, 0, 1), clamp(cb, 0, 1));
    }
  }

  const stride = uSegs + 1;
  for (let iv = 0; iv < vCount - 1; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // Verified outward normal winding for both sides (side=+1 uses (a,c,b), side=-1 uses (a,b,c))
      if (side === 1) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildUpperEyelidCapGeometry(
  side: 1 | -1,
  radius: number,
  eyeShape: ResolvedEyeShape
): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(
    radius * 1.05,
    24,
    14,
    Math.PI * 0.14,
    Math.PI * 0.72,
    Math.PI * 0.14,
    Math.PI * 0.46
  );
  geo.scale(1.0 + 0.08 * (eyeShape.widthScale - 1), 1.0, 1.02);
  geo.rotateZ(side * eyeShape.canthalTilt * 0.25);
  return geo;
}

export function createProceduralEyeShaderMaterial(
  irisHex: string,
  skinHex: string
): THREE.ShaderMaterial {
  const irisCol = new THREE.Color(irisHex);
  const skinCol = new THREE.Color(skinHex);
  return new THREE.ShaderMaterial({
    uniforms: {
      uIrisColor: { value: irisCol },
      uSkinColor: { value: skinCol },
      uBlink: { value: 0.0 },
      uGaze: { value: new THREE.Vector2(0, 0) },
      uLightDir: { value: new THREE.Vector3(0.45, 0.55, 0.7).normalize() },
      uOpeningHeight: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      void main() {
        vLocalPos = normalize(position);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uIrisColor;
      uniform vec3 uSkinColor;
      uniform float uBlink;
      uniform vec2 uGaze;
      uniform vec3 uLightDir;
      uniform float uOpeningHeight;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 n = normalize(vLocalPos);
        // Apply subtle gaze shift strictly on the front hemisphere
        vec2 p = n.xy - uGaze * 0.14;
        float frontMask = smoothstep(-0.08, 0.18, n.z);

        // Warm realistic sclera base with subtle corner redness and upper-lid shadow
        vec3 sclera = vec3(0.91, 0.89, 0.87);
        float edgeVignette = smoothstep(0.32, 0.78, length(n.xy));
        sclera = mix(sclera, vec3(0.84, 0.73, 0.70), edgeVignette * 0.42);

        // Smooth iris, radial fibers, collarette ring & limbal border
        float r = length(p);
        float ang = atan(p.y, p.x);
        float irisR = 0.45;
        float pupilR = 0.175;

        float fiberA = sin(ang * 34.0 + r * 12.0) * 0.5 + 0.5;
        float fiberB = sin(ang * 58.0 - r * 8.0) * 0.5 + 0.5;
        float fibers = mix(fiberA, fiberB, 0.45);
        float collarette = exp(-pow((r - 0.25) / 0.045, 2.0));
        float lowerBright = smoothstep(-0.18, 0.22, -p.y);

        vec3 irisDeep = uIrisColor * 0.50;
        vec3 irisMid = uIrisColor * (0.86 + 0.34 * fibers);
        vec3 irisGlow = mix(uIrisColor * 1.28, vec3(0.92, 0.90, 0.84), 0.18);
        vec3 irisCol = mix(irisDeep, irisMid, smoothstep(pupilR, irisR * 0.82, r));
        irisCol = mix(irisCol, irisGlow, lowerBright * smoothstep(pupilR, irisR * 0.72, r) * 0.55);
        irisCol += collarette * irisGlow * 0.16;

        // Crisp dark limbal ring framing the iris
        float limbus = smoothstep(irisR - 0.055, irisR - 0.008, r);
        irisCol = mix(irisCol, uIrisColor * 0.14, limbus * 0.88);

        // Soft pupil core
        float pupilMask = 1.0 - smoothstep(pupilR - 0.022, pupilR + 0.015, r);
        irisCol = mix(irisCol, vec3(0.02, 0.022, 0.026), pupilMask);

        float irisMask = (1.0 - smoothstep(irisR - 0.012, irisR + 0.015, r)) * frontMask;
        vec3 col = mix(sclera, irisCol, irisMask);

        // Realistic key/fill shading across world normal
        vec3 wn = normalize(vWorldNormal);
        float ndl = max(0.0, dot(wn, normalize(uLightDir)));
        col *= 0.62 + 0.42 * ndl;

        // Upper-eyelid ambient occlusion shadow cast smoothly onto sclera/iris
        float lidShadowY = mix(0.36 * uOpeningHeight, -0.22, uBlink);
        float upperAO = smoothstep(lidShadowY - 0.28, lidShadowY + 0.08, n.y);
        col *= mix(1.0, 0.58, upperAO * frontMask);

        // Crisp dual corneal catchlights (primary studio softbox + delicate secondary rim glint)
        vec2 glint1 = p - vec2(0.11, 0.14);
        vec2 glint2 = p + vec2(0.14, 0.13);
        float c1 = exp(-dot(glint1, glint1) / 0.0038) * 0.92;
        float c2 = exp(-dot(glint2, glint2) / 0.0012) * 0.45;
        col += vec3(c1 + c2) * frontMask * (1.0 - smoothstep(0.40, 0.85, uBlink));

        // Eyelid wipe curtain matches active skin tone cleanly in 1:1 sync with eyelash descent
        float lidEdgeOpen = 0.38 * uOpeningHeight + 0.02;
        float lidEdgeClosed = -0.22 * (0.80 + 0.20 * uOpeningHeight);
        float lidEdge = mix(lidEdgeOpen, lidEdgeClosed, uBlink);
        float closedMask = smoothstep(lidEdge - 0.025, lidEdge + 0.025, n.y);
        vec3 lidTone = uSkinColor * (0.64 + 0.36 * ndl);
        col = mix(col, lidTone, closedMask * smoothstep(0.0, 0.05, uBlink));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Generates a crisp 256×256 procedural iris/sclera texture for binary GLB export so
 * Godot/Blender receive realistic eyes even without the real-time GLSL ShaderMaterial.
 */
export function createBakedEyeCanvasTexture(irisHex: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#e7e2dd';
  ctx.fillRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;
  const irisR = size * 0.175;

  const baseGrad = ctx.createRadialGradient(cx, cy, irisR * 0.25, cx, cy, irisR);
  baseGrad.addColorStop(0, '#07080a');
  baseGrad.addColorStop(0.32, '#0b0d10');
  baseGrad.addColorStop(0.38, irisHex);
  baseGrad.addColorStop(0.84, irisHex);
  baseGrad.addColorStop(1, '#101418');
  ctx.fillStyle = baseGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
  ctx.fill();

  // Subtle iris fiber lines
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * irisR * 0.38, cy + Math.sin(a) * irisR * 0.38);
    ctx.lineTo(cx + Math.cos(a) * irisR * 0.88, cy + Math.sin(a) * irisR * 0.88);
    ctx.stroke();
  }

  // Catchlight
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.beginPath();
  ctx.arc(cx + irisR * 0.28, cy - irisR * 0.30, irisR * 0.16, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function resolveLashDimensions(
  faceLab: Pick<FaceLabParams, 'lashPreset' | 'branchPreset' | 'lowerLashWidth'>,
  radius: number
): { upperThick: number; wingOut: number; curlUp: number; lowerThick: number } {
  const presetMap: Record<FaceLabParams['lashPreset'], { thick: number; curl: number }> = {
    subtle: { thick: 0.0008, curl: 0.0003 },
    natural: { thick: 0.0012, curl: 0.0006 },
    defined: { thick: 0.0017, curl: 0.0010 },
    swept: { thick: 0.0022, curl: 0.0015 },
  };
  const branchMap: Record<FaceLabParams['branchPreset'], number> = {
    minimal: 0.0005,
    classic: 0.0011,
    wispy: 0.0018,
    winged: 0.0026,
  };
  const p = presetMap[faceLab.lashPreset] ?? presetMap.natural;
  const wing = branchMap[faceLab.branchPreset] ?? 0.0011;
  const spanScale = radius / 0.0120;
  const thickScale = Math.pow(spanScale, 0.70);
  return {
    upperThick: p.thick * 1.38 * thickScale,
    wingOut: wing * 1.15 * spanScale,
    curlUp: p.curl * thickScale,
    lowerThick: Math.max(0, faceLab.lowerLashWidth) * 1.10 * 0.0009 * thickScale,
  };
}

/**
 * Builds curved, tapered 3D eyebrow ribbons hugging the actual forehead/brow ridge
 * surface Z sampled straight from the head mesh so brows never float or bury.
 */
function buildEyebrowRibbonGeometry(args: {
  side: 1 | -1;
  mesh: MeshData;
  frame: HeadFrameMetrics;
  faceLab: FaceLabParams;
}): THREE.BufferGeometry {
  const { side, mesh, frame, faceLab } = args;
  const segs = 16;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const innerX = Math.max(0.0115, frame.eyeSpacingX * 0.42);
  const outerX = Math.min(frame.halfWidthAtEye * 0.72, frame.eyeSpacingX + frame.headH * 0.115);

  const stylePreset: Record<FaceLabParams['browStyle'], { arch: number; thick: number; tilt: number }> = {
    natural: { arch: 0.56, thick: 0.96, tilt: 0.0014 },
    arched: { arch: 0.82, thick: 0.86, tilt: 0.0018 },
    straight: { arch: 0.22, thick: 0.92, tilt: 0.0004 },
    thick: { arch: 0.44, thick: 1.28, tilt: 0.0008 },
  };
  const st = stylePreset[faceLab.browStyle] ?? stylePreset.natural;
  const baseY = frame.browY + (faceLab.browHeight - 0.5) * 0.010;
  const archAmp = (0.0020 + faceLab.browArch * 0.0044) * st.arch;
  const maxHalfH = (0.0016 + faceLab.browThickness * 0.0028) * st.thick;
  const depth = 0.0012 + faceLab.browThickness * 0.0010;

  // Build 3-row solid pillowed ribbon (top rim, raised center ridge, bottom rim) for realistic volume
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0 = inner glabella, 1 = outer tail
    const ax = innerX + (outerX - innerX) * t;
    const x = side * ax;

    // Natural graceful eyebrow arch peaking around t = 0.64 (never a floating straight ruler!)
    const archCurve = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const yCenter = baseY + archCurve * archAmp + (t - 0.45) * st.tilt;

    // Rounded soft inner head -> fuller body -> slender tapered outer tail
    const headEase = smoothstep(0.0, 0.16, t);
    const tailEase = 1.0 - Math.pow(smoothstep(0.50, 1.0, t), 1.45);
    const halfH = maxHalfH * (0.52 + 0.48 * headEase) * (0.16 + 0.84 * tailEase);

    const surfZ = sampleAnteriorSurfaceZ(mesh, x, yCenter, frame.eyeFrontZ + 0.003, 0.009, 0.008);
    const zBack = surfZ - 0.0006;
    const zFront = surfZ + depth * (0.42 + 0.58 * (1 - t * 0.45));

    // Bottom edge, raised mid ridge, top edge
    positions.push(x, yCenter - halfH, zBack);
    uvs.push(t, 0);
    positions.push(x, yCenter, zFront);
    uvs.push(t, 0.5);
    positions.push(x, yCenter + halfH, zBack);
    uvs.push(t, 1);
  }

  for (let i = 0; i < segs; i++) {
    const a = i * 3;
    const b = (i + 1) * 3;
    // Lower half face & upper half face (outward +Z facing)
    if (side === 1) {
      indices.push(a, b, a + 1, b, b + 1, a + 1);
      indices.push(a + 1, b + 1, a + 2, b + 1, b + 2, a + 2);
    } else {
      indices.push(a, a + 1, b, b, a + 1, b + 1);
      indices.push(a + 1, a + 2, b + 1, b + 1, a + 2, b + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a 100% SOLID, CLOSED, anatomically sculpted external ear mesh using
 * high-resolution 3D Surface Nets over `earSDF` with:
 * - Rolled outer helix rim originating from a tapered helix crus dividing cymba & cavum concha
 * - Y-bifurcated antihelix crura framing a sculpted triangular fossa & shadowed scapha groove
 * - Pre-auricular skin bridge, triangular tragus flap, antitragus & crisp intertragic notch
 * - Analytical SDF gradient normals & 5-probe volumetric 3D Ambient Occlusion vertex colors
 */
function buildDetailedEarGeometry(args: {
  side: 1 | -1;
  frame: HeadFrameMetrics;
  earStyle: FaceLabParams['earStyle'];
  earParams?: EarParams;
}): THREE.BufferGeometry {
  const { side, frame, earStyle, earParams } = args;
  return buildSculptedEarSurfaceNetsGeometry({
    side,
    headH: frame.headH,
    earCenterX: frame.earCenterX,
    earCenterY: frame.earCenterY,
    earCenterZ: frame.earCenterZ,
    earStyle,
    earParams,
  });
}

/**
 * Builds the head-bone-relative eye globes, moving upper eyelid folds, 3D lash strips,
 * sculpted 3D eyebrows, and optional high-detail separate anatomical ears positioned
 * directly from the active character's measured facial subTag frame.
 */
export function buildEyeAndLashAssembly(args: {
  mesh: MeshData;
  landmarks?: readonly AnatomicalLandmark[];
  subTags?: ArrayLike<number>;
  faceLab: FaceLabParams;
  earParams?: EarParams;
  skinHex: string;
  clippingPlanes?: THREE.Plane[];
  isClay?: boolean;
}): EyeLashAssembly {
  const {
    mesh,
    landmarks,
    subTags,
    faceLab,
    earParams,
    skinHex,
    clippingPlanes = [],
    isClay = false,
  } = args;
  const frame = measureHeadFrame(mesh, landmarks, subTags);
  const eyeShape = resolveBlendedEyeShape(faceLab);
  const radius = computeEyeRadius(frame.headH);
  // Recess eyeballs cleanly inside the orbital hollow while keeping medial & lateral canthi unoccluded
  const eyeCenterZ = frame.eyeFrontZ - radius * 0.74;
  const lashDims = resolveLashDimensions(faceLab, radius);

  const group = new THREE.Group();
  group.name = 'rpgforge-face-eyes-lashes';

  const eyeMaterials: THREE.ShaderMaterial[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const extraMats: THREE.Material[] = [];

  const lashMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0x2c2824 : 0x171412,
    roughness: 0.66,
    metalness: 0.04,
    side: THREE.DoubleSide,
    clippingPlanes,
  });
  extraMats.push(lashMat);

  const browMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(isClay ? '#4d463e' : faceLab.browColorHex),
    roughness: 0.78,
    metalness: 0.02,
    side: THREE.DoubleSide,
    clippingPlanes,
  });
  extraMats.push(browMaterial);

  const lidMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(isClay ? '#b8ab9c' : skinHex),
    vertexColors: true,
    roughness: 0.64,
    metalness: 0.02,
    side: THREE.DoubleSide,
    clippingPlanes,
  });
  extraMats.push(lidMat);

  let earMaterial: THREE.MeshPhysicalMaterial | undefined;
  if (faceLab.separateEars) {
    earMaterial = new THREE.MeshPhysicalMaterial({
      color: isClay
        ? new THREE.Color(0.72, 0.67, 0.61)
        : new THREE.Color(skinHex),
      vertexColors: true,
      roughness: isClay ? 0.62 : 0.64,
      metalness: 0.02,
      sheen: 0,
      sheenRoughness: 0.68,
      clearcoat: 0,
      clearcoatRoughness: 0.38,
      side: THREE.FrontSide,
      clippingPlanes,
    });
    extraMats.push(earMaterial);
  }

  const makeSide = (side: 1 | -1) => {
    const pivot = new THREE.Group();
    pivot.name = side === 1 ? 'eye_assembly_L' : 'eye_assembly_R';
    pivot.position.set(side * frame.eyeSpacingX, frame.eyeY, eyeCenterZ);

    const globeGeo = buildSingleEyeGlobeGeo(radius);
    geos.push(globeGeo);
    const globeMat = createProceduralEyeShaderMaterial(
      isClay ? '#7d756b' : faceLab.eyeColorHex,
      isClay ? '#b8ab9c' : skinHex
    );
    globeMat.uniforms.uOpeningHeight.value = eyeShape.openingHeight;
    eyeMaterials.push(globeMat);

    const globe = new THREE.Mesh(globeGeo, globeMat);
    globe.name = side === 1 ? 'eye_globe_L' : 'eye_globe_R';
    pivot.add(globe);

    const lidGeo = buildUpperEyelidCapGeometry(side, radius, eyeShape);
    geos.push(lidGeo);
    const lidMesh = new THREE.Mesh(lidGeo, lidMat);
    lidMesh.name = side === 1 ? 'eyelid_upper_L' : 'eyelid_upper_R';
    lidMesh.rotation.x = -0.36;
    lidMesh.visible = false;
    pivot.add(lidMesh);

    // Always-visible 360° watertight orbital eyelid shell sealing front, sides, top, bottom & rear sclera
    const lidShellGeo = buildOrbitalEyelidShellGeometry(side, radius, eyeShape, isClay);
    geos.push(lidShellGeo);
    const lidShell = new THREE.Mesh(lidShellGeo, lidMat);
    lidShell.name = side === 1 ? 'lid_shell_L' : 'lid_shell_R';
    pivot.add(lidShell);

    const upperGeo = buildLashRibbonGeometry({
      side,
      radius,
      eyeShape,
      isUpper: true,
      thickness: lashDims.upperThick,
      wingOut: lashDims.wingOut,
      curlUp: lashDims.curlUp,
    });
    geos.push(upperGeo);
    const upperLash = new THREE.Mesh(upperGeo, lashMat);
    upperLash.name = side === 1 ? 'lash_upper_L' : 'lash_upper_R';
    pivot.add(upperLash);

    if (faceLab.branchPreset !== 'minimal') {
      const branchGeo = buildLashRibbonGeometry({
        side,
        radius,
        eyeShape,
        isUpper: true,
        thickness: lashDims.upperThick * 0.62,
        wingOut: lashDims.wingOut * 1.48,
        curlUp: lashDims.curlUp * 1.35,
        zOffset: 0.0018,
        yOffset: 0.0005,
        segments: 12,
      });
      geos.push(branchGeo);
      const branchLash = new THREE.Mesh(branchGeo, lashMat);
      branchLash.name = side === 1 ? 'lash_branch_L' : 'lash_branch_R';
      upperLash.add(branchLash);
    }

    if (lashDims.lowerThick > 0.00018) {
      const lowerGeo = buildLashRibbonGeometry({
        side,
        radius,
        eyeShape,
        isUpper: false,
        thickness: lashDims.lowerThick,
        wingOut: lashDims.wingOut * 0.35,
        zOffset: 0.0012,
        segments: 12,
      });
      geos.push(lowerGeo);
      const lowerLash = new THREE.Mesh(lowerGeo, lashMat);
      lowerLash.name = side === 1 ? 'lash_lower_L' : 'lash_lower_R';
      pivot.add(lowerLash);
    }

    group.add(pivot);

    // 3D Sculpted Eyebrow hugging the forehead/brow surface Z directly above true eye socket
    const browGeo = buildEyebrowRibbonGeometry({ side, mesh, frame, faceLab });
    geos.push(browGeo);
    const brow = new THREE.Mesh(browGeo, browMaterial);
    brow.name = side === 1 ? 'eyebrow_L' : 'eyebrow_R';
    group.add(brow);

    // Separate High-Detail Anatomical Ear seated flush onto the smooth cranial side wall
    let ear: THREE.Mesh | undefined;
    if (faceLab.separateEars && earMaterial) {
      const earGeo = buildDetailedEarGeometry({
        side,
        frame,
        earStyle: faceLab.earStyle,
        earParams,
      });
      geos.push(earGeo);
      ear = new THREE.Mesh(earGeo, earMaterial);
      ear.name = side === 1 ? 'ear_detail_L' : 'ear_detail_R';
      group.add(ear);
    }

    return { pivot, lidMesh, upperLash, brow, ear };
  };

  const L = makeSide(1);
  const R = makeSide(-1);

  return {
    group,
    eyeMaterials,
    browMaterial,
    earMaterial,
    leftEyePivot: L.pivot,
    rightEyePivot: R.pivot,
    leftUpperLid: L.lidMesh,
    rightUpperLid: R.lidMesh,
    leftUpperLash: L.upperLash,
    rightUpperLash: R.upperLash,
    leftBrow: L.brow,
    rightBrow: R.brow,
    leftEar: L.ear,
    rightEar: R.ear,
    upperLashBaseY: 0,
    eyeRadius: radius,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of eyeMaterials) m.dispose();
      for (const m of extraMats) m.dispose();
    },
  };
}

/**
 * Generates export-ready eye globe, 3D lash, 3D eyebrow & optional separate ear BufferGeometries
 * in world rest coordinates so binary GLB export binds them cleanly to the head bone.
 */
export function buildEyeAndLashGlbParts(args: {
  mesh: MeshData;
  landmarks?: readonly AnatomicalLandmark[];
  subTags?: ArrayLike<number>;
  faceLab: FaceLabParams;
  earParams?: EarParams;
}): EyeLashGlbPart[] {
  const { mesh, landmarks, subTags, faceLab, earParams } = args;
  const frame = measureHeadFrame(mesh, landmarks, subTags);
  const eyeShape = resolveBlendedEyeShape(faceLab);
  const radius = computeEyeRadius(frame.headH);
  const eyeCenterZ = frame.eyeFrontZ - radius * 0.74;
  const lashDims = resolveLashDimensions(faceLab, radius);
  const parts: EyeLashGlbPart[] = [];

  for (const side of [1, -1] as const) {
    const tag = side === 1 ? 'L' : 'R';
    const px = side * frame.eyeSpacingX;
    const py = frame.eyeY;
    const pz = eyeCenterZ;

    const gEye = buildSingleEyeGlobeGeo(radius);
    gEye.translate(px, py, pz);
    parts.push({ name: `eye_${tag}`, geometry: gEye, kind: 'eye' });

    const gLidShell = buildOrbitalEyelidShellGeometry(side, radius, eyeShape, false);
    gLidShell.translate(px, py, pz);
    parts.push({ name: `lid_shell_${tag}`, geometry: gLidShell, kind: 'lid' });

    const gUpper = buildLashRibbonGeometry({
      side,
      radius,
      eyeShape,
      isUpper: true,
      thickness: lashDims.upperThick,
      wingOut: lashDims.wingOut,
      curlUp: lashDims.curlUp,
    });
    gUpper.translate(px, py, pz);
    parts.push({ name: `lash_upper_${tag}`, geometry: gUpper, kind: 'lash' });

    if (lashDims.lowerThick > 0.00018) {
      const gLower = buildLashRibbonGeometry({
        side,
        radius,
        eyeShape,
        isUpper: false,
        thickness: lashDims.lowerThick,
        wingOut: lashDims.wingOut * 0.35,
        zOffset: 0.0012,
        segments: 12,
      });
      gLower.translate(px, py, pz);
      parts.push({ name: `lash_lower_${tag}`, geometry: gLower, kind: 'lash' });
    }

    const gBrow = buildEyebrowRibbonGeometry({ side, mesh, frame, faceLab });
    parts.push({ name: `eyebrow_${tag}`, geometry: gBrow, kind: 'brow' });

    if (faceLab.separateEars) {
      const gEar = buildDetailedEarGeometry({
        side,
        frame,
        earStyle: faceLab.earStyle,
        earParams,
      });
      parts.push({ name: `ear_detail_${tag}`, geometry: gEar, kind: 'ear' });
    }
  }
  return parts;
}
