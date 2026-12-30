import { AnatomicalLandmark, MeshBounds, MeshData } from '../../types';
import { computeVertexNormals } from '../../geometry/meshBuilder';
import { clamp, hexToLinearRgb, smoothstep } from '../../geometry/math';
import {
  SUBTAG_EAR_CONCHA,
  SUBTAG_EAR_LOOP0,
  SUBTAG_NOSE,
} from '../quadAnatomy/params';
import { BONE_INDEX_BY_ID } from '../skinning';

export type ProceduralHairStyleId =
  | 'bald'
  | 'short-crop'
  | 'side-part'
  | 'bob-waves'
  | 'ponytail'
  | 'long-flowing';

export interface HairStyleOption {
  id: ProceduralHairStyleId;
  label: string;
}

export const PROCEDURAL_HAIR_STYLES: readonly HairStyleOption[] = [
  { id: 'bald', label: 'None / Bald' },
  { id: 'short-crop', label: 'Short Crop' },
  { id: 'side-part', label: 'Side Part' },
  { id: 'bob-waves', label: 'Bob Waves' },
  { id: 'ponytail', label: 'High Ponytail' },
  { id: 'long-flowing', label: 'Long Flowing' },
] as const;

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
}

function computeMeshBounds(positions: Float32Array): MeshBounds {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
  };
}

interface MeshAccumulator {
  positions: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
  skinIndices: number[];
  skinWeights: number[];
}

function addStrandRibbon(
  acc: MeshAccumulator,
  rings: Array<{
    cx: number;
    cy: number;
    cz: number;
    rx: number;
    rz: number;
    tangent: [number, number, number];
    normalHint: [number, number, number];
  }>,
  radialSegs: number,
  baseRgb: [number, number, number],
  headWeightFn: (y: number, ringIdx: number) => {
    headW: number;
    neckW: number;
    chestW: number;
  }
): void {
  const baseVert = acc.positions.length / 3;
  const R = rings.length;

  for (let r = 0; r < R; r++) {
    const ring = rings[r];
    const vFrac = r / Math.max(1, R - 1);
    const [tx, ty, tz] = ring.tangent;
    const [nx0, ny0, nz0] = ring.normalHint;
    // Orthogonal basis (uVec, nVec) perpendicular to tangent
    let bx = ny0 * tz - nz0 * ty;
    let by = nz0 * tx - nx0 * tz;
    let bz = nx0 * ty - ny0 * tx;
    const bLen = Math.hypot(bx, by, bz) || 1;
    bx /= bLen;
    by /= bLen;
    bz /= bLen;

    const nx = ty * bz - tz * by;
    const ny = tz * bx - tx * bz;
    const nz = tx * by - ty * bx;

    const taper = r === R - 1 ? 0.12 : r === 0 ? 0.72 : 1.0;
    const { headW, neckW, chestW } = headWeightFn(ring.cy, r);

    for (let s = 0; s < radialSegs; s++) {
      const ang = (s / radialSegs) * Math.PI * 2;
      const cs = Math.cos(ang);
      const sn = Math.sin(ang);
      const groove = 1 + 0.08 * Math.cos(ang * 3 + vFrac * 2.2);
      const offB = cs * ring.rx * taper * groove;
      const offN = sn * ring.rz * taper * groove;

      const px = ring.cx + bx * offB + nx * offN;
      const py = ring.cy + by * offB + ny * offN;
      const pz = ring.cz + bz * offB + nz * offN;

      acc.positions.push(px, py, pz);
      acc.uvs.push(s / radialSegs, vFrac);

      const shade = clamp(0.76 + 0.28 * (1 - vFrac) + 0.12 * Math.cos(ang * 3), 0.48, 1.18);
      acc.colors.push(
        clamp(baseRgb[0] * shade, 0, 1),
        clamp(baseRgb[1] * shade, 0, 1),
        clamp(baseRgb[2] * shade, 0, 1)
      );

      acc.skinIndices.push(
        BONE_INDEX_BY_ID.head,
        BONE_INDEX_BY_ID.neck,
        BONE_INDEX_BY_ID.chest,
        0
      );
      acc.skinWeights.push(headW, neckW, chestW, 0);
    }
  }

  for (let r = 0; r < R - 1; r++) {
    for (let s = 0; s < radialSegs; s++) {
      const sn = (s + 1) % radialSegs;
      const a = baseVert + r * radialSegs + s;
      const b = baseVert + r * radialSegs + sn;
      const c = baseVert + (r + 1) * radialSegs + sn;
      const d = baseVert + (r + 1) * radialSegs + s;
      acc.indices.push(a, b, c, a, c, d);
    }
  }

  // Cap start and tip centers
  const tipCenterIdx = acc.positions.length / 3;
  const last = rings[R - 1];
  acc.positions.push(last.cx, last.cy, last.cz);
  acc.uvs.push(0.5, 1);
  acc.colors.push(
    clamp(baseRgb[0] * 0.78, 0, 1),
    clamp(baseRgb[1] * 0.78, 0, 1),
    clamp(baseRgb[2] * 0.78, 0, 1)
  );
  const lastW = headWeightFn(last.cy, R - 1);
  acc.skinIndices.push(BONE_INDEX_BY_ID.head, BONE_INDEX_BY_ID.neck, BONE_INDEX_BY_ID.chest, 0);
  acc.skinWeights.push(lastW.headW, lastW.neckW, lastW.chestW, 0);

  const lastStart = baseVert + (R - 1) * radialSegs;
  for (let s = 0; s < radialSegs; s++) {
    const sn = (s + 1) % radialSegs;
    acc.indices.push(lastStart + s, lastStart + sn, tipCenterIdx);
  }

  const rootCenterIdx = acc.positions.length / 3;
  const first = rings[0];
  acc.positions.push(first.cx, first.cy, first.cz);
  acc.uvs.push(0.5, 0);
  acc.colors.push(baseRgb[0] * 0.85, baseRgb[1] * 0.85, baseRgb[2] * 0.85);
  const firstW = headWeightFn(first.cy, 0);
  acc.skinIndices.push(BONE_INDEX_BY_ID.head, BONE_INDEX_BY_ID.neck, BONE_INDEX_BY_ID.chest, 0);
  acc.skinWeights.push(firstW.headW, firstW.neckW, firstW.chestW, 0);

  for (let s = 0; s < radialSegs; s++) {
    const sn = (s + 1) % radialSegs;
    acc.indices.push(baseVert + sn, baseVert + s, rootCenterIdx);
  }
}

/**
 * Generates a head-conformal sculpted hairstyle (`WardrobePieceResult`) fitted directly to
 * the character mesh's cranial vertices (`regionId === 0`) and rigged to `head` (+ `neck`/`chest` for long locks).
 */
export function generateProceduralHair(
  bodyMesh: MeshData,
  landmarks: AnatomicalLandmark[],
  styleId: ProceduralHairStyleId,
  hairColorHex = '#4a3222',
  subTags?: ArrayLike<number>
): WardrobePieceResult | null {
  if (styleId === 'bald') return null;

  const headLm = landmarks.find((l) => l.id === 'head');
  const neckLm = landmarks.find((l) => l.id === 'neck');
  const chestLm = landmarks.find((l) => l.id === 'chest');
  const crownY = bodyMesh.bounds.max[1] || 1.75;
  const headY = headLm?.position[1] ?? crownY - 0.11;
  const headZ = headLm?.position[2] ?? 0.015;
  const neckY = neckLm?.position[1] ?? crownY - 0.24;
  const chestY = chestLm?.position[1] ?? crownY - 0.42;

  const baseRgb = hexToLinearRgb(hairColorHex);
  const pos = bodyMesh.positions;
  const nrm = bodyMesh.normals;
  const regs = bodyMesh.regionIds;
  const idx = bodyMesh.indices;
  const vCount = pos.length / 3;

  // Measure skull bounding radii around head center for styled bangs/waves/tails
  let skullRx = 0.082;
  let skullRz = 0.102;
  for (let v = 0; v < vCount; v++) {
    if (regs && regs[v] !== 0) continue;
    const x = Math.abs(pos[v * 3]);
    const y = pos[v * 3 + 1];
    const z = pos[v * 3 + 2] - headZ;
    if (y > headY - 0.02) {
      if (x > skullRx) skullRx = x;
      if (Math.abs(z) > skullRz) skullRz = Math.abs(z);
    }
  }
  skullRx = clamp(skullRx, 0.068, 0.125);
  skullRz = clamp(skullRz, 0.082, 0.145);

  const acc: MeshAccumulator = {
    positions: [],
    uvs: [],
    colors: [],
    indices: [],
    skinIndices: [],
    skinWeights: [],
  };

  // 1. Extract cranial scalp cap from body triangles (excludes face, nose, ears)
  const capVertMap = new Int32Array(vCount).fill(-1);
  const isScalpVertex = new Uint8Array(vCount);
  const hairlineFrontY = headY + (crownY - headY) * 0.28;
  const templeMinY = headY - (crownY - headY) * 0.18;
  const napeMinY = neckY + (headY - neckY) * 0.35;

  for (let v = 0; v < vCount; v++) {
    if (regs && regs[v] !== 0) continue;
    if (subTags) {
      const st = subTags[v];
      if (st === SUBTAG_NOSE || (st >= SUBTAG_EAR_LOOP0 && st <= SUBTAG_EAR_CONCHA)) {
        continue;
      }
    }
    const px = pos[v * 3];
    const py = pos[v * 3 + 1];
    const pz = pos[v * 3 + 2] - headZ;

    // Smooth scalp hairline curve from forehead back over ears down to nape
    const frontFactor = clamp((pz + 0.015) / skullRz, 0, 1);
    const earClearance = smoothstep(skullRx * 0.62, skullRx * 0.96, Math.abs(px)) * (1 - frontFactor) * smoothstep(-0.02, 0.03, pz + 0.02);
    const minCutY =
      napeMinY +
      frontFactor * (hairlineFrontY - napeMinY) +
      earClearance * ((templeMinY - napeMinY) * 0.85);

    if (py >= minCutY) {
      isScalpVertex[v] = 1;
    }
  }

  const thickBase =
    styleId === 'ponytail'
      ? 0.0045
      : styleId === 'short-crop'
      ? 0.0085
      : styleId === 'side-part'
      ? 0.0095
      : styleId === 'bob-waves'
      ? 0.011
      : 0.010;

  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t];
    const ib = idx[t + 1];
    const ic = idx[t + 2];
    if (!isScalpVertex[ia] || !isScalpVertex[ib] || !isScalpVertex[ic]) continue;

    for (const v of [ia, ib, ic]) {
      if (capVertMap[v] === -1) {
        const py = pos[v * 3 + 1];
        const pz = pos[v * 3 + 2] - headZ;
        const crownBlend = smoothstep(headY, crownY, py);
        const volume = thickBase * (0.65 + 0.55 * crownBlend);
        const nx = nrm[v * 3];
        const ny = nrm[v * 3 + 1];
        const nz = nrm[v * 3 + 2];
        const ox = pos[v * 3] + nx * volume;
        const oy = py + ny * volume * (styleId === 'short-crop' ? 1.3 : 1.0);
        const oz = pos[v * 3 + 2] + nz * volume;

        capVertMap[v] = acc.positions.length / 3;
        acc.positions.push(ox, oy, oz);
        acc.uvs.push(clamp(0.5 + pos[v * 3] * 3.5, 0, 1), clamp((py - neckY) / Math.max(0.05, crownY - neckY), 0, 1));

        const ridgeNoise = 0.92 + 0.14 * Math.sin(pos[v * 3] * 95 + pz * 45);
        const capShade = (0.72 + 0.34 * crownBlend) * ridgeNoise;
        acc.colors.push(
          clamp(baseRgb[0] * capShade, 0, 1),
          clamp(baseRgb[1] * capShade, 0, 1),
          clamp(baseRgb[2] * capShade, 0, 1)
        );
        acc.skinIndices.push(BONE_INDEX_BY_ID.head, 0, 0, 0);
        acc.skinWeights.push(1, 0, 0, 0);
      }
    }
    acc.indices.push(capVertMap[ia], capVertMap[ib], capVertMap[ic]);
  }

  const rigidHeadWeight = () => ({ headW: 1, neckW: 0, chestW: 0 });
  const longLockWeight = (y: number) => {
    if (y >= neckY + 0.03) return { headW: 1, neckW: 0, chestW: 0 };
    const tNeck = clamp((neckY + 0.03 - y) / Math.max(0.06, neckY + 0.03 - chestY), 0, 1);
    const chestW = tNeck * 0.45;
    const neckW = tNeck * 0.35;
    const headW = Math.max(0, 1 - chestW - neckW);
    return { headW, neckW, chestW };
  };

  // 2. Sculpted Volumetric Strands / Tails / Waves per style
  if (styleId === 'short-crop' || styleId === 'side-part') {
    const tuftCount = styleId === 'side-part' ? 7 : 6;
    for (let k = 0; k < tuftCount; k++) {
      const f = k / (tuftCount - 1) - 0.5;
      const sideBias = styleId === 'side-part' ? 0.14 : 0;
      const angle = (f * 0.85 + sideBias) * Math.PI * 0.65;
      const sx = Math.sin(angle) * skullRx * 0.68;
      const sy = crownY - 0.022;
      const sz = headZ + Math.cos(angle) * skullRz * 0.62;
      const tipDrop = styleId === 'side-part' ? 0.055 : 0.032;
      const tipSide = styleId === 'side-part' ? (f >= -0.15 ? 0.026 : -0.018) : f * 0.012;
      addStrandRibbon(
        acc,
        [
          {
            cx: sx * 0.65,
            cy: crownY - 0.008,
            cz: headZ + skullRz * 0.28,
            rx: 0.022,
            rz: 0.012,
            tangent: [tipSide * 0.3, -0.5, 0.86],
            normalHint: [0, 1, 0],
          },
          {
            cx: sx,
            cy: sy - tipDrop * 0.35,
            cz: sz + 0.015,
            rx: 0.024,
            rz: 0.014,
            tangent: [tipSide * 0.6, -0.82, 0.45],
            normalHint: [0, 0.4, 0.9],
          },
          {
            cx: sx + tipSide,
            cy: sy - tipDrop,
            cz: sz + 0.026,
            rx: 0.014,
            rz: 0.008,
            tangent: [tipSide, -0.95, 0.2],
            normalHint: [0, 0, 1],
          },
        ],
        8,
        baseRgb,
        rigidHeadWeight
      );
    }
  } else if (styleId === 'bob-waves') {
    // 10 sculpted wavy cheek-and-nape locks wrapping left/back/right around cranium
    const lockCount = 10;
    for (let k = 0; k < lockCount; k++) {
      const ang = (0.28 + (k / (lockCount - 1)) * 1.44) * Math.PI; // wrap from right-front around back to left-front
      const sx = Math.sin(ang) * (skullRx + 0.012);
      const sz = headZ + Math.cos(ang) * (skullRz + 0.01);
      const drop = headY - 0.068 - 0.015 * Math.sin(ang);
      addStrandRibbon(
        acc,
        [
          {
            cx: sx * 0.52,
            cy: crownY - 0.015,
            cz: headZ + Math.cos(ang) * skullRz * 0.45,
            rx: 0.024,
            rz: 0.014,
            tangent: [Math.sin(ang) * 0.6, -0.75, Math.cos(ang) * 0.6],
            normalHint: [Math.sin(ang), 0.3, Math.cos(ang)],
          },
          {
            cx: sx * 1.04,
            cy: headY + 0.012,
            cz: sz * 1.03,
            rx: 0.026,
            rz: 0.016,
            tangent: [Math.sin(ang) * 0.15, -0.98, Math.cos(ang) * 0.15],
            normalHint: [Math.sin(ang), 0, Math.cos(ang)],
          },
          {
            cx: sx * 0.94,
            cy: drop,
            cz: sz * 0.95,
            rx: 0.020,
            rz: 0.013,
            tangent: [-Math.sin(ang) * 0.25, -0.95, -Math.cos(ang) * 0.25],
            normalHint: [Math.sin(ang), 0, Math.cos(ang)],
          },
        ],
        8,
        baseRgb,
        rigidHeadWeight
      );
    }
  } else if (styleId === 'ponytail') {
    const knotY = headY + (crownY - headY) * 0.45;
    const knotZ = headZ - skullRz - 0.018;
    // Sculpted ponytail arc descending behind neck/upper back
    const tailPts = 7;
    const rings = [];
    for (let i = 0; i < tailPts; i++) {
      const t = i / (tailPts - 1);
      const y = knotY + Math.sin(t * Math.PI * 0.6) * 0.02 - t * 0.28;
      const z = knotZ - Math.sin(t * Math.PI * 0.72) * 0.068 - t * 0.025;
      const r = i === 0 ? 0.018 : (0.036 * Math.sin(Math.min(1, t * 1.2) * Math.PI * 0.55) + 0.012) * (1 - t * 0.45);
      rings.push({
        cx: 0,
        cy: y,
        cz: z,
        rx: r * 1.15,
        rz: r * 0.95,
        tangent: [0, -0.88, -0.45 + t * 0.35] as [number, number, number],
        normalHint: [0, 0.35, -0.92] as [number, number, number],
      });
    }
    addStrandRibbon(acc, rings, 12, baseRgb, longLockWeight);
  } else if (styleId === 'long-flowing') {
    const lockCount = 12;
    for (let k = 0; k < lockCount; k++) {
      const ang = (0.34 + (k / (lockCount - 1)) * 1.32) * Math.PI; // back + sides behind ears
      const isSide = Math.abs(Math.cos(ang)) < 0.35;
      const sx = Math.sin(ang) * (skullRx + 0.014);
      const sz = headZ + Math.cos(ang) * (skullRz + 0.012);
      const bottomY = chestY + (isSide ? 0.04 : -0.04);
      const flareOut = isSide ? 0.022 : 0.016;
      addStrandRibbon(
        acc,
        [
          {
            cx: sx * 0.5,
            cy: crownY - 0.014,
            cz: headZ + Math.cos(ang) * skullRz * 0.42,
            rx: 0.025,
            rz: 0.015,
            tangent: [Math.sin(ang) * 0.55, -0.8, Math.cos(ang) * 0.55],
            normalHint: [Math.sin(ang), 0.3, Math.cos(ang)],
          },
          {
            cx: sx * 1.04,
            cy: headY + 0.005,
            cz: sz,
            rx: 0.028,
            rz: 0.016,
            tangent: [Math.sin(ang) * 0.12, -0.99, Math.cos(ang) * 0.12],
            normalHint: [Math.sin(ang), 0, Math.cos(ang)],
          },
          {
            cx: sx * 1.08 + Math.sin(ang) * flareOut,
            cy: neckY - 0.02,
            cz: sz - 0.012,
            rx: 0.029,
            rz: 0.016,
            tangent: [Math.sin(ang) * 0.08, -0.99, -0.1],
            normalHint: [Math.sin(ang), 0, Math.cos(ang)],
          },
          {
            cx: sx * 1.06 + Math.sin(ang) * flareOut * 1.4,
            cy: bottomY,
            cz: sz - 0.018,
            rx: 0.022,
            rz: 0.012,
            tangent: [0, -1, 0],
            normalHint: [Math.sin(ang), 0, Math.cos(ang)],
          },
        ],
        8,
        baseRgb,
        longLockWeight
      );
    }
  }

  if (acc.indices.length === 0) return null;

  const positions = new Float32Array(acc.positions);
  const indices = new Uint32Array(acc.indices);
  const normals = computeVertexNormals(positions, indices);
  const uvs = new Float32Array(acc.uvs);
  const colors = new Float32Array(acc.colors);
  const skinIndices = new Uint16Array(acc.skinIndices);
  const skinWeights = new Float32Array(acc.skinWeights);

  const label =
    PROCEDURAL_HAIR_STYLES.find((s) => s.id === styleId)?.label ?? styleId;

  return {
    id: `hair_${styleId}`,
    label,
    slot: 'hair',
    mesh: {
      positions,
      normals,
      uvs,
      colors,
      indices,
      bounds: computeMeshBounds(positions),
      partName: `hair_${styleId}`,
    },
    skinIndices,
    skinWeights,
    roughness: 0.56,
    metalness: 0.04,
    clearcoat: 0.25,
  };
}
