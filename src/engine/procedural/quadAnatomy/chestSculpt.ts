import { QuadControlCage, rectBoundaryLoop } from '../../geometry/quadMesh';
import { clamp, smoothstep, softMinClamp } from '../../geometry/math';
import {
  ChestSculptParams,
  SUBTAG_CHEST_APEX,
  SUBTAG_CHEST_LOOP0,
  SUBTAG_CHEST_RING_BASE,
} from './params';

export interface ChestBuildInput {
  cage: QuadControlCage;
  trunkGrid: readonly (readonly number[])[];
  trunkCols: number;
  rBreast0: number;
  side: 1 | -1; // +1 = anatomical left (+X), -1 = anatomical right (-X)
  sexBlend: number; // 0 = masculine pectoral shield, 1 = feminine breast contour
  muscularity: number; // 0..1
  bodyFat: number; // 0..1
  heightScale: number; // totalHeightMetres / 1.75
  chest: ChestSculptParams;
  concentricRings?: number; // 6 for hero/medium, 2 for npc-low
  regionId?: number; // canonical RPGForge regionId (2 = Upper Torso)
}

export interface ChestBuildMetrics {
  baseZ: number;
  midZ: number;
  apexZ: number;
  cleavageZ: number;
  maxProjectionDelta: number;
}

/**
 * Builds cross-sex topology-invariant concentric breast / pectoral geometry
 * inside a 4×4 rectangular portal window on the torso quad cage.
 *
 * Designed as a clean, neutral game-development anatomical base mesh:
 * - Female branch: asymmetric teardrop contour, gravity settle, independent
 *   upper slope & lower fullness exponents, subtle lateral splay, softplus cleavage guard.
 * - Male branch: conformal superelliptic pectoralis major shield, xiphoid notch,
 *   deltopectoral sweep, lower shelf ridge, and sternal/clavicular head division.
 * - Neutral smooth apex cap without overly explicit anatomical detail.
 */
export function buildConcentricChest(input: ChestBuildInput): ChestBuildMetrics {
  const {
    cage,
    trunkGrid,
    trunkCols,
    rBreast0,
    side,
    sexBlend,
    muscularity,
    bodyFat,
    heightScale: sH,
    chest,
    concentricRings = 6,
    regionId = 2,
  } = input;

  const c0 = side === 1 ? 1 : trunkCols - 5;
  const loop0 = rectBoundaryLoop(trunkGrid, rBreast0, rBreast0 + 4, c0, c0 + 4, trunkCols);
  cage.addHighlightLoop(side === 1 ? 'chest_portal_L' : 'chest_portal_R', '#f43f5e', loop0);

  let cx = 0;
  let cy = 0;
  let cz = 0;
  let czMax = -Infinity;
  for (let k = 0; k < 16; k++) {
    const p = cage.getPosition(loop0[k]);
    cx += p.x;
    cy += p.y;
    cz += p.z;
    if (p.z > czMax) czMax = p.z;
    cage.subTags[loop0[k]] = SUBTAG_CHEST_LOOP0;
  }
  cx /= 16;
  cy /= 16;
  cz /= 16;

  const czWallCenter = cz * 0.52 + czMax * 0.48;
  const sternumIdx = trunkGrid[rBreast0 + 2][0];
  const cleavageZ = cage.getPosition(sternumIdx).z;

  let maxDx = 0.048 * sH;
  let maxDy = 0.056 * sH;
  for (let k = 0; k < 16; k++) {
    const p = cage.getPosition(loop0[k]);
    maxDx = Math.max(maxDx, Math.abs(p.x - cx));
    maxDy = Math.max(maxDy, Math.abs(p.y - cy));
  }
  const baseR = (maxDx + maxDy) * 0.5;

  const loop0Angles = new Float32Array(16);
  const loop0WallZ = new Float32Array(16);
  for (let k = 0; k < 16; k++) {
    const vi = loop0[k];
    const p = cage.getPosition(vi);
    const dxLocal = side * (p.x - cx);
    const dyLocal = p.y - cy;
    const vAng = Math.atan2(dyLocal / maxDy, dxLocal / maxDx);
    loop0Angles[k] = vAng;
    loop0WallZ[k] = p.z;

    // Female: wide soft rounded teardrop anchored smoothly into sternum/clavicle (avoids narrow tall egg).
    // Male: broad horizontal pectoralis plate spanning sternum toward anterior deltoid.
    const isMedial = dxLocal < -maxDx * 0.35;
    const isUpper = dyLocal > maxDy * 0.25;
    const circBlend = isMedial ? 0.16 + 0.10 * sexBlend : 0.22 + 0.26 * sexBlend;
    const cosV = Math.cos(vAng);
    const sinV = Math.sin(vAng);
    const targetDx = cosV * maxDx * (1.10 + 0.10 * (1 - sexBlend) + 0.06 * Math.abs(cosV) * sexBlend);
    const targetDy = sinV * maxDy * (1.0 - 0.04 * sexBlend + (isUpper ? 0.06 * sexBlend : 0.0));
    const blendedX = p.x * (1 - circBlend) + (cx + side * targetDx) * circBlend;
    const medialShift = (0.026 * sexBlend + 0.014 * (1 - sexBlend)) * sH;
    const lateralStretch = !isMedial ? (isUpper ? 0.014 : 0.008) * sH : 0;
    const safeShiftedX = softMinClamp(Math.abs(blendedX) - medialShift + lateralStretch, 0.005 * sH, 80.0 / sH);
    cage.setPosition(
      vi,
      side * safeShiftedX,
      p.y * (1 - circBlend) + (cy + targetDy) * circBlend,
      p.z
    );
  }

  // Independent parametric coefficients (female natural gentle teardrop matching hm08 reference)
  const volFactor = 0.45 + 0.85 * chest.volume;
  const projFactor = 0.45 + 0.90 * chest.projection;
  const fProj = baseR * (0.22 + 0.52 * volFactor * projFactor + 0.12 * bodyFat);
  const fSag = baseR * (0.06 + 0.20 * chest.verticalPosition) * (0.50 + 0.45 * chest.volume);
  const fUpperLen = clamp(1.68 - 0.36 * chest.upperFullness - 0.10 * chest.shape, 1.25, 2.05);
  const fLowerPow = clamp(1.30 - 0.22 * chest.lowerFullness - 0.08 * chest.shape, 1.05, 1.50);
  const fSplay = -baseR * (0.015 + 0.018 * chest.volume);

  // Independent parametric coefficients (male broad flat horizontal pectoralis major slab)
  const mThick =
    baseR *
    (0.12 + 0.16 * chest.volume * projFactor + 0.16 * muscularity * (0.4 + 0.6 * chest.pectoralDefinition) + 0.04 * bodyFat);
  const pecP = 2.85 + 1.15 * chest.shape;
  const shelfGain = 0.18 + 0.22 * chest.pectoralDefinition;
  const mVertShift = (0.5 - chest.verticalPosition) * baseR * 0.08;

  const evalChestSurface = (u: number, vAng: number, wallZ: number): [number, number, number] => {
    const cosV = Math.cos(vAng);
    const sinV = Math.sin(vAng);
    const phi = u * Math.PI * 0.5;
    const radialSin = Math.sin(phi);

    // Pure function of u^2: guaranteed f'(0) = 0 (ZERO cone/pyramid tip!) AND f'(1) = 0 (ZERO perimeter seam!)
    const u2 = Math.min(1.0, u * u);
    const s2 = Math.max(0.0, 1.0 - u2);
    const roundDome = s2 * s2 * (3.0 - 2.0 * s2); // 1 at apex, 0.84 at u=0.5, 0 at u=1, flat tangent at both ends!

    // 1. Feminine natural teardrop dome: gradual straight-to-soft upper slope, plush lower fullness
    const rxF = maxDx * (1.18 + (cosV < 0 ? -0.26 * cosV : 0.05 * cosV));
    const ryF = maxDy * (1.04 + 0.05 * sinV);
    let xF = rxF * radialSin * cosV;
    let yF = ryF * radialSin * sinV;

    // Subtle teardrop gravity settle centered smoothly with u^2
    const droopFactor = roundDome * (0.86 + 0.14 * (1.0 - sinV));
    yF -= fSag * droopFactor;
    xF += fSplay * roundDome;

    // Upper pole slopes gently up to clavicle without bulbous hemisphere top; lower pole stays soft & round
    const upperBlend = smoothstep(-0.20, 0.86, sinV);
    const lowerProfile = Math.pow(s2, fLowerPow) * (1.04 + 0.36 * u2);
    const upperProfile = Math.pow(s2, fUpperLen) * (0.84 + 0.26 * s2);
    const zF = fProj * (lowerProfile * (1.0 - upperBlend) + upperProfile * upperBlend);

    // 2. Masculine broad flat-fronted horizontal pectoralis major slab
    const seDenom =
      Math.pow(Math.pow(Math.abs(cosV), pecP) + Math.pow(Math.abs(sinV), pecP), 1.0 / pecP) || 1.0;
    const us = u * (cosV / seDenom);
    const vs = u * (sinV / seDenom);

    const xiphoidNotch = 0.14 * smoothstep(-0.28, -1.0, us) * smoothstep(-0.25, -1.0, vs);
    const deltoidSweep = 0.28 * smoothstep(0.04, 1.0, us) * smoothstep(0.02, 1.0, vs);
    const xM = (us + xiphoidNotch) * maxDx * 1.20;
    let yM = (vs + deltoidSweep - 0.025 * us * us * smoothstep(0.0, -1.0, vs)) * maxDy * 0.98;

    const lowerShelfW = smoothstep(0.04, -0.76, vs);
    const upperTaperW = smoothstep(-0.10, 0.90, vs);
    // Broad flat plateau using s2 (ZERO center pyramid!) merging flush into clavicle above & ribcage below
    const flatSlab = Math.pow(s2, 1.28) * (1.0 + 0.74 * u2 * (1.0 - upperTaperW * 0.70));
    const headDiv =
      -0.022 *
      chest.pectoralDefinition *
      Math.exp(-Math.pow((vs - (0.34 - 0.12 * us)) / 0.20, 2)) *
      roundDome;
    const shelfRidge =
      shelfGain *
      smoothstep(-0.08, -0.65, vs) *
      Math.pow(s2, 1.15) *
      (1.0 - 0.20 * us * us);
    const zM = mThick * (flatSlab * 0.88 + shelfRidge + headDiv);
    yM += mVertShift * roundDome - 0.035 * mThick * roundDome * lowerShelfW;

    // 3. Cross-sex blend + softplus cleavage guard (prevents sternum interpenetration)
    const xLocal = xM * (1 - sexBlend) + xF * sexBlend;
    const yLocal = yM * (1 - sexBlend) + yF * sexBlend;
    const zDome = zM * (1 - sexBlend) + zF * sexBlend;

    const medialBias = (0.026 * sexBlend + 0.012 * (1 - sexBlend)) * sH;
    const rawAbsX = Math.abs(cx) + xLocal - medialBias;
    const safeAbsX = softMinClamp(rawAbsX, 0.005 * sH, 80.0 / sH);

    const zBase = czWallCenter * (1.0 - u * u) + wallZ * (u * u);
    return [side * safeAbsX, cy + yLocal, zBase + zDome];
  };

  // Concentric quad rings (always deterministic ring counts per LOD)
  const uRingSchedule =
    concentricRings <= 2
      ? [0.68, 0.32]
      : concentricRings <= 4
      ? [0.80, 0.56, 0.34, 0.14]
      : [0.86, 0.70, 0.54, 0.38, 0.22, 0.10];

  let midZ = czWallCenter;
  let apexZ = czWallCenter;
  let prevL = loop0;

  for (let r = 0; r < uRingSchedule.length; r++) {
    const u = uRingSchedule[r];
    const nextL: number[] = [];
    for (let k = 0; k < 16; k++) {
      const pt = evalChestSurface(u, loop0Angles[k], loop0WallZ[k]);
      if (r === Math.floor(uRingSchedule.length / 2) && Math.abs(Math.cos(loop0Angles[k])) < 0.35) {
        midZ = Math.max(midZ, pt[2]);
      }
      nextL.push(
        cage.addVertex(
          pt[0],
          pt[1],
          pt[2],
          regionId,
          SUBTAG_CHEST_RING_BASE + Math.min(5, r),
          [0.5 + side * (0.14 + 0.08 * u * Math.cos(loop0Angles[k])), 0.72 + 0.06 * u * Math.sin(loop0Angles[k])]
        )
      );
    }
    for (let k = 0; k < 16; k++) {
      const kn = (k + 1) % 16;
      cage.addQuad(prevL[k], prevL[kn], nextL[kn], nextL[k]);
    }
    prevL = nextL;
  }

  // Curved 4×4 pure-quad apex dome cap (zero poles, smooth neutral base contour)
  const B: number[][] = Array.from({ length: 5 }, () => new Array(5).fill(-1));
  for (let i = 0; i <= 4; i++) B[i][0] = prevL[i];
  for (let j = 1; j <= 4; j++) B[4][j] = prevL[4 + j];
  for (let i = 3; i >= 0; i--) B[i][4] = prevL[12 - i];
  for (let j = 3; j >= 1; j--) B[0][j] = prevL[16 - j];

  const capURad = uRingSchedule[uRingSchedule.length - 1];
  for (let ix = 1; ix <= 3; ix++) {
    for (let iy = 1; iy <= 3; iy++) {
      const gu = (ix - 2) / 2;
      const gv = (iy - 2) / 2;
      const uCap = Math.min(capURad * 0.85, Math.hypot(gu, gv) * capURad);
      const vCap = Math.atan2(gv, side * gu);
      const pt = evalChestSurface(uCap, vCap, czWallCenter);
      if (ix === 2 && iy === 2) apexZ = Math.max(apexZ, pt[2]);
      B[ix][iy] = cage.addVertex(
        pt[0],
        pt[1],
        pt[2],
        regionId,
        SUBTAG_CHEST_APEX,
        [0.5 + side * 0.14, 0.72]
      );
    }
  }
  for (let ix = 0; ix < 4; ix++) {
    for (let iy = 0; iy < 4; iy++) {
      cage.addQuad(B[ix][iy], B[ix + 1][iy], B[ix + 1][iy + 1], B[ix][iy + 1]);
    }
  }

  return {
    baseZ: czWallCenter,
    midZ,
    apexZ,
    cleavageZ,
    maxProjectionDelta: Math.max(0, apexZ - czWallCenter),
  };
}
