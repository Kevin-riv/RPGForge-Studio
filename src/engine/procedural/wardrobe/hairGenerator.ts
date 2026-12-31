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
  anisotropy?: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface StrandControlPoint {
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
  twist?: number;
}

interface MeshAccumulator {
  positions: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
  skinIndices: number[];
  skinWeights: number[];
}

function vNorm(x: number, y: number, z: number): Vec3 {
  const len = Math.hypot(x, y, z);
  if (len < 1e-8) return { x: 0, y: 1, z: 0 };
  return { x: x / len, y: y / len, z: z / len };
}

function vCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function vDot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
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
  if (!Number.isFinite(minX)) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
  };
}

/** Lightens a hex color toward warm sheen highlights for realistic anisotropic hair specular. */
function deriveHairSheenHex(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#d8c2a6';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return '#d8c2a6';
  const lr = Math.min(255, Math.round(r + (255 - r) * 0.42 + 16));
  const lg = Math.min(255, Math.round(g + (255 - g) * 0.36 + 10));
  const lb = Math.min(255, Math.round(b + (255 - b) * 0.28 + 4));
  return `#${lr.toString(16).padStart(2, '0')}${lg.toString(16).padStart(2, '0')}${lb.toString(16).padStart(2, '0')}`;
}

/**
 * Evaluates a C1-continuous Catmull-Rom spline with phantom end tangents so multi-point hair
 * curves remain silky-smooth across forelocks, S-waves, and cascading locks.
 */
function sampleCatmullRomStrand(
  pts: readonly StrandControlPoint[],
  samples: number
): Array<{ pos: Vec3; rx: number; rz: number; twist: number }> {
  const n = pts.length;
  if (n === 0) return [];
  if (n === 1) {
    return [{ pos: { x: pts[0].x, y: pts[0].y, z: pts[0].z }, rx: pts[0].rx, rz: pts[0].rz, twist: pts[0].twist ?? 0 }];
  }

  const getPt = (idx: number): StrandControlPoint => {
    if (idx < 0) {
      return {
        x: 2 * pts[0].x - pts[1].x,
        y: 2 * pts[0].y - pts[1].y,
        z: 2 * pts[0].z - pts[1].z,
        rx: pts[0].rx,
        rz: pts[0].rz,
        twist: pts[0].twist ?? 0,
      };
    }
    if (idx >= n) {
      return {
        x: 2 * pts[n - 1].x - pts[n - 2].x,
        y: 2 * pts[n - 1].y - pts[n - 2].y,
        z: 2 * pts[n - 1].z - pts[n - 2].z,
        rx: pts[n - 1].rx,
        rz: pts[n - 1].rz,
        twist: pts[n - 1].twist ?? 0,
      };
    }
    return pts[idx];
  };

  const catmull = (a: number, b: number, c: number, d: number, t: number): number => {
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      0.5 *
      (2 * b +
        (-a + c) * t +
        (2 * a - 5 * b + 4 * c - d) * t2 +
        (-a + 3 * b - 3 * c + d) * t3)
    );
  };

  const out: Array<{ pos: Vec3; rx: number; rz: number; twist: number }> = [];
  const segCount = n - 1;
  for (let i = 0; i < samples; i++) {
    const u = i / Math.max(1, samples - 1);
    const scaled = u * segCount;
    const seg = Math.min(segCount - 1, Math.floor(scaled));
    const localT = scaled - seg;
    const p0 = getPt(seg - 1);
    const p1 = getPt(seg);
    const p2 = getPt(seg + 1);
    const p3 = getPt(seg + 2);

    out.push({
      pos: {
        x: catmull(p0.x, p1.x, p2.x, p3.x, localT),
        y: catmull(p0.y, p1.y, p2.y, p3.y, localT),
        z: catmull(p0.z, p1.z, p2.z, p3.z, localT),
      },
      rx: Math.max(0.0015, catmull(p0.rx, p1.rx, p2.rx, p3.rx, localT)),
      rz: Math.max(0.0012, catmull(p0.rz, p1.rz, p2.rz, p3.rz, localT)),
      twist: catmull(p0.twist ?? 0, p1.twist ?? 0, p2.twist ?? 0, p3.twist ?? 0, localT),
    });
  }
  return out;
}

/**
 * Generates a twist-free, keel-ridged crescent hair lock using Rotation-Minimizing Parallel
 * Transport Frames (Bishop frames) along an interpolated Catmull-Rom curve.
 */
function appendSculptedHairLock(
  acc: MeshAccumulator,
  controlPoints: readonly StrandControlPoint[],
  opts: {
    steps?: number;
    radialSegs?: number;
    outwardHint: Vec3;
    baseRgb: [number, number, number];
    toneBias?: number;
    rootTaper?: number;
    tipTaper?: number;
    keelStrength?: number;
    concaveUnderside?: number;
    headWeightFn: (y: number, vFrac: number) => {
      headW: number;
      neckW: number;
      chestW: number;
    };
  }
): void {
  const steps = Math.max(5, opts.steps ?? 11);
  const radialSegs = Math.max(6, opts.radialSegs ?? 8);
  const toneBias = opts.toneBias ?? 1.0;
  const rootTaper = opts.rootTaper ?? 0.68;
  const tipTaper = opts.tipTaper ?? 0.08;
  const keelStrength = opts.keelStrength ?? 0.22;
  const concaveUnderside = opts.concaveUnderside ?? 0.62;

  const samples = sampleCatmullRomStrand(controlPoints, steps);
  const R = samples.length;
  if (R < 2) return;

  // Compute smooth tangents along polyline
  const tangents: Vec3[] = [];
  for (let i = 0; i < R; i++) {
    const prev = samples[Math.max(0, i - 1)].pos;
    const next = samples[Math.min(R - 1, i + 1)].pos;
    tangents.push(vNorm(next.x - prev.x, next.y - prev.y, next.z - prev.z));
  }

  // Build initial frame at station 0 using outwardHint projected perpendicular to tangent[0]
  const t0 = tangents[0];
  let nVec = vNorm(opts.outwardHint.x, opts.outwardHint.y, opts.outwardHint.z);
  const proj = vDot(nVec, t0);
  nVec = {
    x: nVec.x - t0.x * proj,
    y: nVec.y - t0.y * proj,
    z: nVec.z - t0.z * proj,
  };
  if (Math.hypot(nVec.x, nVec.y, nVec.z) < 1e-4) {
    const fallback = Math.abs(t0.y) < 0.85 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
    nVec = vNorm(vCross(fallback, t0).x, vCross(fallback, t0).y, vCross(fallback, t0).z);
  } else {
    nVec = vNorm(nVec.x, nVec.y, nVec.z);
  }
  let bVec = vNorm(vCross(nVec, t0).x, vCross(nVec, t0).y, vCross(nVec, t0).z);
  nVec = vNorm(vCross(t0, bVec).x, vCross(t0, bVec).y, vCross(t0, bVec).z);

  const baseVert = acc.positions.length / 3;
  const stride = radialSegs + 1;

  for (let r = 0; r < R; r++) {
    const t = tangents[r];
    if (r > 0) {
      // Parallel-transport previous normal onto plane perpendicular to current tangent
      const dotNT = vDot(nVec, t);
      const projN = {
        x: nVec.x - t.x * dotNT,
        y: nVec.y - t.y * dotNT,
        z: nVec.z - t.z * dotNT,
      };
      if (Math.hypot(projN.x, projN.y, projN.z) > 1e-5) {
        nVec = vNorm(projN.x, projN.y, projN.z);
      }
      bVec = vNorm(vCross(nVec, t).x, vCross(nVec, t).y, vCross(nVec, t).z);
      nVec = vNorm(vCross(t, bVec).x, vCross(t, bVec).y, vCross(t, bVec).z);
    }

    const st = samples[r];
    const vFrac = r / (R - 1);

    // Smooth silhouette envelope: tucked root -> voluptuous midshaft -> razor-tapered tip
    const rootEase = smoothstep(0, 0.24, vFrac);
    const tipEase = 1 - Math.pow(smoothstep(0.62, 1.0, vFrac), 1.55);
    const widthScale = (rootTaper + (1 - rootTaper) * rootEase) * (tipTaper + (1 - tipTaper) * tipEase);
    const depthScale = (0.72 + 0.28 * rootEase) * (tipTaper * 0.8 + (1 - tipTaper * 0.8) * tipEase);

    // Apply optional twist roll around tangent
    const cosTw = Math.cos(st.twist);
    const sinTw = Math.sin(st.twist);
    const bx = bVec.x * cosTw + nVec.x * sinTw;
    const by = bVec.y * cosTw + nVec.y * sinTw;
    const bz = bVec.z * cosTw + nVec.z * sinTw;
    const nx = nVec.x * cosTw - bVec.x * sinTw;
    const ny = nVec.y * cosTw - bVec.y * sinTw;
    const nz = nVec.z * cosTw - bVec.z * sinTw;

    const { headW, neckW, chestW } = opts.headWeightFn(st.pos.y, vFrac);

    // Root ambient occlusion + midshaft brilliance + sculpted outer spine highlight
    const rootAo = 0.62 + 0.38 * smoothstep(0, 0.30, vFrac);
    const tipGradient = 1.0 - 0.14 * smoothstep(0.75, 1.0, vFrac);

    for (let s = 0; s <= radialSegs; s++) {
      const uFrac = s / radialSegs;
      const ang = uFrac * Math.PI * 2;
      const cs = Math.cos(ang);
      const sn = Math.sin(ang);

      // Stylized crescent/keel profile:
      // - Outer apex (sn > 0) rises into a crisp central spine keel + secondary lateral facets
      // - Underside (sn < 0) flattens/cups softly toward scalp so strands don't bulge inward
      const outerApex = Math.max(0, sn);
      const keel = Math.pow(outerApex, 2.2) * keelStrength;
      const dualFlank = Math.pow(Math.max(0, Math.abs(cs) * Math.max(0, sn + 0.25)), 1.6) * 0.08;
      const thicknessProfile = sn < 0 ? concaveUnderside : 1.0 + keel + dualFlank;

      const offB = cs * st.rx * widthScale * (1 + 0.06 * Math.abs(sn));
      const offN = sn * st.rz * depthScale * thicknessProfile;

      const px = st.pos.x + bx * offB + nx * offN;
      const py = st.pos.y + by * offB + ny * offN;
      const pz = st.pos.z + bz * offB + nz * offN;

      acc.positions.push(px, py, pz);
      acc.uvs.push(uFrac, vFrac);

      const ridgeHighlight = 0.88 + outerApex * 0.22 - Math.max(0, -sn) * 0.22;
      const shade = clamp(rootAo * tipGradient * ridgeHighlight * toneBias, 0.42, 1.22);
      acc.colors.push(
        clamp(opts.baseRgb[0] * shade, 0, 1),
        clamp(opts.baseRgb[1] * shade, 0, 1),
        clamp(opts.baseRgb[2] * shade, 0, 1)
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
      const a = baseVert + r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      acc.indices.push(a, b, c, b, d, c);
    }
  }

  // Watertight root cap & tapered tip point
  const first = samples[0];
  const rootCenterIdx = acc.positions.length / 3;
  acc.positions.push(first.pos.x, first.pos.y, first.pos.z);
  acc.uvs.push(0.5, 0);
  acc.colors.push(
    clamp(opts.baseRgb[0] * 0.62 * toneBias, 0, 1),
    clamp(opts.baseRgb[1] * 0.62 * toneBias, 0, 1),
    clamp(opts.baseRgb[2] * 0.62 * toneBias, 0, 1)
  );
  const firstW = opts.headWeightFn(first.pos.y, 0);
  acc.skinIndices.push(BONE_INDEX_BY_ID.head, BONE_INDEX_BY_ID.neck, BONE_INDEX_BY_ID.chest, 0);
  acc.skinWeights.push(firstW.headW, firstW.neckW, firstW.chestW, 0);

  for (let s = 0; s < radialSegs; s++) {
    acc.indices.push(baseVert + s + 1, baseVert + s, rootCenterIdx);
  }

  const last = samples[R - 1];
  const tipExtend = 0.008 * clamp(last.rx * 55, 0.4, 1.4);
  const lastT = tangents[R - 1];
  const tipCenterIdx = acc.positions.length / 3;
  acc.positions.push(
    last.pos.x + lastT.x * tipExtend,
    last.pos.y + lastT.y * tipExtend,
    last.pos.z + lastT.z * tipExtend
  );
  acc.uvs.push(0.5, 1);
  acc.colors.push(
    clamp(opts.baseRgb[0] * 0.86 * toneBias, 0, 1),
    clamp(opts.baseRgb[1] * 0.86 * toneBias, 0, 1),
    clamp(opts.baseRgb[2] * 0.86 * toneBias, 0, 1)
  );
  const lastW = opts.headWeightFn(last.pos.y, 1);
  acc.skinIndices.push(BONE_INDEX_BY_ID.head, BONE_INDEX_BY_ID.neck, BONE_INDEX_BY_ID.chest, 0);
  acc.skinWeights.push(lastW.headW, lastW.neckW, lastW.chestW, 0);

  const lastStart = baseVert + (R - 1) * stride;
  for (let s = 0; s < radialSegs; s++) {
    acc.indices.push(lastStart + s, lastStart + s + 1, tipCenterIdx);
  }
}

/**
 * Adds a sculpted torus hairband ring around the ponytail root tie point.
 */
function appendHairbandTie(
  acc: MeshAccumulator,
  center: Vec3,
  axisTangent: Vec3,
  majorRx: number,
  majorRz: number,
  tubeR: number,
  tieHex: string
): void {
  const tieRgb = hexToLinearRgb(tieHex);
  const ax = vNorm(axisTangent.x, axisTangent.y, axisTangent.z);
  const up = Math.abs(ax.x) < 0.85 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const uVec = vNorm(vCross(up, ax).x, vCross(up, ax).y, vCross(up, ax).z);
  const vVec = vNorm(vCross(ax, uVec).x, vCross(ax, uVec).y, vCross(ax, uVec).z);

  const majSegs = 18;
  const minSegs = 8;
  const stride = minSegs + 1;
  const baseVert = acc.positions.length / 3;

  for (let i = 0; i <= majSegs; i++) {
    const phi = (i / majSegs) * Math.PI * 2;
    const cP = Math.cos(phi);
    const sP = Math.sin(phi);
    const ringX = center.x + uVec.x * (cP * majorRx) + vVec.x * (sP * majorRz);
    const ringY = center.y + uVec.y * (cP * majorRx) + vVec.y * (sP * majorRz);
    const ringZ = center.z + uVec.z * (cP * majorRx) + vVec.z * (sP * majorRz);
    const radDir = vNorm(
      uVec.x * cP + vVec.x * sP,
      uVec.y * cP + vVec.y * sP,
      uVec.z * cP + vVec.z * sP
    );

    for (let j = 0; j <= minSegs; j++) {
      const th = (j / minSegs) * Math.PI * 2;
      const cT = Math.cos(th);
      const sT = Math.sin(th);
      const px = ringX + (radDir.x * cT + ax.x * sT) * tubeR;
      const py = ringY + (radDir.y * cT + ax.y * sT) * tubeR;
      const pz = ringZ + (radDir.z * cT + ax.z * sT) * tubeR;

      acc.positions.push(px, py, pz);
      acc.uvs.push(i / majSegs, j / minSegs);
      const shade = 0.84 + 0.24 * Math.max(0, cT);
      acc.colors.push(
        clamp(tieRgb[0] * shade, 0, 1),
        clamp(tieRgb[1] * shade, 0, 1),
        clamp(tieRgb[2] * shade, 0, 1)
      );
      acc.skinIndices.push(BONE_INDEX_BY_ID.head, 0, 0, 0);
      acc.skinWeights.push(1, 0, 0, 0);
    }
  }

  for (let i = 0; i < majSegs; i++) {
    for (let j = 0; j < minSegs; j++) {
      const a = baseVert + i * stride + j;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      acc.indices.push(a, c, b, b, c, d);
    }
  }
}

/**
 * Generates a head-conformal sculpted hairstyle (`WardrobePieceResult`) fitted directly to
 * the character mesh's cranial vertices (`regionId === 0`) and rigged to `head` (+ `neck`/`chest` for long locks).
 *
 * Features C1 Catmull-Rom lock splines, Rotation-Minimizing Parallel Transport Frames (RMF),
 * stylized keel-ridged crescent strands, tapered hairline integration, ear & shoulder clearance,
 * and anisotropic/sheen-ready physical material attributes.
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
  const shLLm = landmarks.find((l) => l.id === 'shoulder_L');
  const crownY = bodyMesh.bounds.max[1] || 1.75;
  const headY = headLm?.position[1] ?? crownY - 0.11;
  const headZ = headLm?.position[2] ?? 0.015;
  const neckY = neckLm?.position[1] ?? crownY - 0.24;
  const chestY = chestLm?.position[1] ?? crownY - 0.42;
  const shoulderY = shLLm?.position[1] ?? neckY - 0.04;
  const shoulderHalfW = Math.max(0.14, Math.abs(shLLm?.position[0] ?? 0.17));

  const baseRgb = hexToLinearRgb(hairColorHex);
  const pos = bodyMesh.positions;
  const nrm = bodyMesh.normals;
  const regs = bodyMesh.regionIds;
  const idx = bodyMesh.indices;
  const vCount = pos.length / 3;

  // Measure actual cranium & back-chest envelope directly from the generated body mesh
  let skullRx = 0.078;
  let skullRz = 0.096;
  let earClearX = 0.088;
  let chestBackZ = headZ - 0.09;

  for (let v = 0; v < vCount; v++) {
    const rId = regs ? regs[v] : 0;
    const x = Math.abs(pos[v * 3]);
    const y = pos[v * 3 + 1];
    const zRel = pos[v * 3 + 2] - headZ;

    if (rId === 0) {
      if (subTags && subTags[v] >= SUBTAG_EAR_LOOP0 && subTags[v] <= SUBTAG_EAR_CONCHA) {
        if (x > earClearX) earClearX = x;
        continue;
      }
      if (y > headY - 0.015) {
        if (x > skullRx) skullRx = x;
        if (Math.abs(zRel) > skullRz) skullRz = Math.abs(zRel);
      }
    } else if (y >= chestY - 0.05 && y <= shoulderY + 0.03 && x < shoulderHalfW * 0.72) {
      if (pos[v * 3 + 2] < chestBackZ) chestBackZ = pos[v * 3 + 2];
    }
  }
  skullRx = clamp(skullRx, 0.068, 0.125);
  skullRz = clamp(skullRz, 0.082, 0.142);
  const sideEarClearX = Math.max(skullRx + 0.014, earClearX + 0.008);
  const headH = Math.max(0.08, crownY - headY);

  const acc: MeshAccumulator = {
    positions: [],
    uvs: [],
    colors: [],
    indices: [],
    skinIndices: [],
    skinWeights: [],
  };

  // 1. Conformal tapered cranial scalp under-volume (prevents bare gaps between locks while
  //    softly feathering boundary rim thickness into the skull to avoid jagged steps)
  const hairlineFrontY = headY + headH * 0.30;
  const templeMinY = headY - headH * 0.12;
  const napeMinY = neckY + (headY - neckY) * 0.44;

  const hairlineHeightAt = (px: number, pzRel: number): number => {
    const frontFactor = smoothstep(-0.02, skullRz * 0.85, pzRel);
    const earArch =
      smoothstep(skullRx * 0.56, skullRx * 0.96, Math.abs(px)) *
      (1 - frontFactor * 0.65) *
      smoothstep(-0.04, 0.035, pzRel);
    return (
      napeMinY +
      frontFactor * (hairlineFrontY - napeMinY) +
      earArch * (templeMinY - napeMinY) * 0.88
    );
  };

  const capVertMap = new Int32Array(vCount).fill(-1);
  const isScalpVertex = new Uint8Array(vCount);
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
    const pzRel = pos[v * 3 + 2] - headZ;
    if (py >= hairlineHeightAt(px, pzRel)) {
      isScalpVertex[v] = 1;
    }
  }

  const thickBase =
    styleId === 'ponytail'
      ? 0.0042
      : styleId === 'short-crop'
      ? 0.0072
      : styleId === 'side-part'
      ? 0.0085
      : styleId === 'bob-waves'
      ? 0.0092
      : 0.0085;

  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t];
    const ib = idx[t + 1];
    const ic = idx[t + 2];
    if (!isScalpVertex[ia] || !isScalpVertex[ib] || !isScalpVertex[ic]) continue;

    for (const v of [ia, ib, ic]) {
      if (capVertMap[v] === -1) {
        const px = pos[v * 3];
        const py = pos[v * 3 + 1];
        const pzRel = pos[v * 3 + 2] - headZ;
        const cutY = hairlineHeightAt(px, pzRel);
        const edgeFade = smoothstep(0.0, 0.022, py - cutY);
        const crownBlend = smoothstep(headY, crownY, py);

        // Soft edge feather: rim hugs close (+0.0012m) so no jagged ledge shows on forehead/nape
        const volume = thickBase * (0.18 + 0.82 * edgeFade) * (0.72 + 0.44 * crownBlend);
        const nx = nrm[v * 3];
        const ny = nrm[v * 3 + 1];
        const nz = nrm[v * 3 + 2];

        capVertMap[v] = acc.positions.length / 3;
        acc.positions.push(
          px + nx * volume,
          py + ny * volume * (styleId === 'short-crop' ? 1.25 : 1.0),
          pos[v * 3 + 2] + nz * volume
        );
        acc.uvs.push(
          clamp(0.5 + px * 3.5, 0, 1),
          clamp((py - napeMinY) / Math.max(0.05, crownY - napeMinY), 0, 1)
        );

        const strandGroove = 0.90 + 0.12 * Math.sin(px * 115 + pzRel * 55);
        const capShade = clamp((0.56 + 0.34 * crownBlend) * (0.82 + 0.18 * edgeFade) * strandGroove, 0.42, 1.05);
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

  // Bone weighting helpers
  const rigidHeadWeight = () => ({ headW: 1, neckW: 0, chestW: 0 });
  const longLockWeight = (y: number) => {
    if (y >= neckY + 0.03) return { headW: 1, neckW: 0, chestW: 0 };
    const tNeck = clamp((neckY + 0.03 - y) / Math.max(0.06, neckY + 0.03 - chestY), 0, 1);
    const chestW = tNeck * 0.46;
    const neckW = tNeck * 0.34;
    const headW = Math.max(0, 1 - chestW - neckW);
    return { headW, neckW, chestW };
  };

  // Helper projecting radial skull directions outward smoothly
  const crownPoint = (xFrac: number, zFrac: number, yDrop: number, lift = 0.006): Vec3 => {
    const r2 = clamp(xFrac * xFrac + zFrac * zFrac, 0, 1.35);
    const domeY = crownY + lift - Math.pow(r2, 0.9) * headH * 0.42 - yDrop;
    return {
      x: xFrac * skullRx,
      y: domeY,
      z: headZ + zFrac * skullRz,
    };
  };

  // 2. Sculpted Multi-Tier Hair Locks per Style
  if (styleId === 'short-crop') {
    // Tier A: 9 directional layered crown-to-brow tufts
    const crownCount = 9;
    for (let k = 0; k < crownCount; k++) {
      const f = k / (crownCount - 1) - 0.5; // -0.5 .. +0.5
      const tone = 0.94 + ((k % 3) - 1) * 0.055;
      const root = crownPoint(f * 0.72, -0.18 + Math.abs(f) * 0.14, 0.003, 0.007);
      const midZ = headZ + skullRz * (0.48 - Math.abs(f) * 0.16);
      const tipX = f * skullRx * 1.18 + 0.012 * Math.sin(k * 1.7);
      const tipY = hairlineFrontY - 0.006 + Math.abs(f) * 0.012;
      const tipZ = headZ + skullRz * (1.01 - Math.abs(f) * 0.28);

      appendSculptedHairLock(
        acc,
        [
          { x: root.x * 0.85, y: root.y - 0.002, z: root.z, rx: 0.016, rz: 0.008 },
          { x: f * skullRx * 0.95, y: crownY - headH * 0.14, z: midZ, rx: 0.020, rz: 0.011 },
          { x: tipX * 0.98, y: (crownY - headH * 0.14 + tipY) * 0.5, z: (midZ + tipZ) * 0.5 + 0.006, rx: 0.017, rz: 0.009 },
          { x: tipX, y: tipY, z: tipZ, rx: 0.008, rz: 0.004 },
        ],
        {
          steps: 9,
          radialSegs: 8,
          outwardHint: { x: f * 0.45, y: 0.78, z: 0.55 },
          baseRgb,
          toneBias: tone,
          headWeightFn: rigidHeadWeight,
        }
      );
    }

    // Tier B: 4 crisp tapered temple sideburns & 5 contoured occipital nape locks
    for (const side of [-1, 1] as const) {
      for (let t = 0; t < 2; t++) {
        const zOff = headZ + skullRz * (0.36 - t * 0.26);
        appendSculptedHairLock(
          acc,
          [
            { x: side * skullRx * 0.94, y: headY + headH * 0.36, z: zOff, rx: 0.013, rz: 0.006 },
            { x: side * (skullRx + 0.005), y: headY + headH * 0.10, z: zOff + 0.004, rx: 0.011, rz: 0.005 },
            { x: side * skullRx * 0.98, y: templeMinY + 0.014, z: zOff + 0.006, rx: 0.005, rz: 0.003 },
          ],
          {
            steps: 7,
            radialSegs: 6,
            outwardHint: { x: side, y: 0.1, z: 0.2 },
            baseRgb,
            toneBias: t === 0 ? 0.96 : 0.89,
            headWeightFn: rigidHeadWeight,
          }
        );
      }
    }

    const napeCount = 5;
    for (let k = 0; k < napeCount; k++) {
      const f = k / (napeCount - 1) - 0.5;
      const sx = f * skullRx * 1.15;
      const backZ = headZ - Math.sqrt(Math.max(0.15, 1 - f * f * 1.8)) * (skullRz + 0.007);
      appendSculptedHairLock(
        acc,
        [
          { x: sx * 0.72, y: headY + headH * 0.55, z: backZ + 0.015, rx: 0.018, rz: 0.009 },
          { x: sx * 0.92, y: headY - 0.005, z: backZ - 0.002, rx: 0.017, rz: 0.008 },
          { x: sx * 0.82, y: napeMinY + 0.01, z: backZ + 0.012, rx: 0.008, rz: 0.004 },
        ],
        {
          steps: 7,
          radialSegs: 7,
          outwardHint: { x: f * 0.4, y: 0.15, z: -1 },
          baseRgb,
          toneBias: k % 2 === 0 ? 0.92 : 0.99,
          headWeightFn: rigidHeadWeight,
        }
      );
    }
  } else if (styleId === 'side-part') {
    // Explicit left-side part crease around x = +0.36 * skullRx
    const partX = skullRx * 0.36;

    // Tier A: 7 voluminous right-sweeping arched forelocks rising from the part crease across the brow
    const sweepCount = 7;
    for (let k = 0; k < sweepCount; k++) {
      const t = k / (sweepCount - 1); // front-to-crown order
      const zStart = headZ + skullRz * (0.58 - t * 0.92);
      const liftY = 0.016 * (1 - t * 0.45);
      const destX = -skullRx * (0.58 + (1 - t) * 0.52);
      const destZ = headZ + skullRz * (0.88 - t * 0.95);
      const tipDrop = 0.028 + (1 - Math.abs(t - 0.3)) * 0.028;

      appendSculptedHairLock(
        acc,
        [
          { x: partX * (0.95 - t * 0.25), y: crownY - 0.006 - t * 0.016, z: zStart, rx: 0.016, rz: 0.008 },
          { x: partX * 0.15 - skullRx * 0.18, y: crownY + liftY - t * 0.020, z: zStart + 0.014, rx: 0.023, rz: 0.013, twist: -0.18 },
          { x: destX * 0.78, y: hairlineFrontY + 0.022 - t * 0.018, z: destZ + 0.012, rx: 0.020, rz: 0.011, twist: -0.12 },
          { x: destX, y: hairlineFrontY + 0.015 - tipDrop, z: destZ + 0.004, rx: 0.009, rz: 0.005 },
        ],
        {
          steps: 11,
          radialSegs: 8,
          outwardHint: { x: -0.25, y: 0.85, z: 0.48 - t * 0.55 },
          baseRgb,
          toneBias: 0.95 + ((k % 3) - 1) * 0.055,
          headWeightFn: rigidHeadWeight,
        }
      );
    }

    // Tier B: 4 sleek left-combed side locks draping neatly from the left side of the part crease
    for (let k = 0; k < 4; k++) {
      const t = k / 3;
      const zLoc = headZ + skullRz * (0.52 - t * 0.85);
      const outX = skullRx * 1.03 + 0.006;
      appendSculptedHairLock(
        acc,
        [
          { x: partX + 0.004, y: crownY - 0.012 - t * 0.012, z: zLoc, rx: 0.015, rz: 0.008 },
          { x: outX, y: headY + headH * 0.34, z: zLoc + 0.006, rx: 0.016, rz: 0.008 },
          { x: outX * 0.96, y: templeMinY + 0.012 + t * 0.01, z: zLoc - 0.004, rx: 0.007, rz: 0.004 },
        ],
        {
          steps: 9,
          radialSegs: 7,
          outwardHint: { x: 0.95, y: 0.3, z: 0 },
          baseRgb,
          toneBias: k % 2 === 0 ? 0.92 : 1.02,
          headWeightFn: rigidHeadWeight,
        }
      );
    }

    // Tier C: 5 tapered occipital & nape layers
    for (let k = 0; k < 5; k++) {
      const f = k / 4 - 0.5;
      const sx = f * skullRx * 1.18;
      const backZ = headZ - skullRz - 0.006 + f * f * 0.04;
      appendSculptedHairLock(
        acc,
        [
          { x: sx * 0.6, y: crownY - headH * 0.25, z: backZ + 0.025, rx: 0.020, rz: 0.010 },
          { x: sx * 0.92, y: headY + 0.005, z: backZ - 0.004, rx: 0.019, rz: 0.009 },
          { x: sx * 0.80, y: napeMinY + 0.006, z: backZ + 0.014, rx: 0.009, rz: 0.005 },
        ],
        {
          steps: 8,
          radialSegs: 7,
          outwardHint: { x: f * 0.45, y: 0.1, z: -1 },
          baseRgb,
          toneBias: k % 2 === 0 ? 0.90 : 0.98,
          headWeightFn: rigidHeadWeight,
        }
      );
    }
  } else if (styleId === 'bob-waves') {
    const chinDrop = neckY + (headY - neckY) * 0.22;
    // Tier A: Sculpted cheek-framing front S-curve bangs (clearing ears cleanly down to jaw)
    for (const side of [-1, 1] as const) {
      appendSculptedHairLock(
        acc,
        [
          { x: side * 0.008, y: crownY - 0.004, z: headZ + skullRz * 0.42, rx: 0.015, rz: 0.008 },
          { x: side * skullRx * 0.90, y: hairlineFrontY + 0.012, z: headZ + skullRz * 0.86, rx: 0.017, rz: 0.009, twist: side * 0.18 },
          { x: side * (skullRx * 1.12), y: headY - 0.022, z: headZ + skullRz * 0.56, rx: 0.015, rz: 0.008 },
          { x: side * (skullRx * 0.90), y: chinDrop + 0.006, z: headZ + skullRz * 0.66, rx: 0.007, rz: 0.004 },
        ],
        {
          steps: 12,
          radialSegs: 8,
          outwardHint: { x: side * 0.72, y: 0.25, z: 0.64 },
          baseRgb,
          toneBias: 1.04,
          headWeightFn: rigidHeadWeight,
        }
      );
    }

    // Tier B: 12 wavy sculpted bob locks curving over cranium, bowing gracefully past ears, and J-curling inward at jawline/nape
    const lockCount = 12;
    for (let k = 0; k < lockCount; k++) {
      const u = k / (lockCount - 1);
      const ang = (0.28 + u * 1.44) * Math.PI; // wrap from right-temple around occipital back to left-temple
      const sA = Math.sin(ang);
      const cA = Math.cos(ang);
      const isEarZone = Math.abs(cA) < 0.42;
      const radX = isEarZone ? sideEarClearX + 0.008 : skullRx + 0.014;
      const radZ = skullRz + 0.015;
      const jawDrop = chinDrop - 0.028 * Math.max(0, -cA);
      const waveOffset = Math.sin(k * 1.35) * 0.008;

      appendSculptedHairLock(
        acc,
        [
          { x: sA * skullRx * 0.28, y: crownY - 0.004, z: headZ + cA * skullRz * 0.24, rx: 0.018, rz: 0.009 },
          { x: sA * (radX + 0.004), y: headY + headH * 0.42, z: headZ + cA * (radZ + 0.004), rx: 0.023, rz: 0.012 },
          { x: sA * (radX + 0.016 + waveOffset), y: headY - 0.012, z: headZ + cA * (radZ + 0.012 + waveOffset), rx: 0.025, rz: 0.013 },
          { x: sA * (radX - 0.002), y: (headY + jawDrop) * 0.50, z: headZ + cA * (radZ - 0.002), rx: 0.021, rz: 0.011 },
          { x: sA * (radX * 0.85), y: jawDrop, z: headZ + cA * (radZ * 0.85), rx: 0.010, rz: 0.005 },
        ],
        {
          steps: 13,
          radialSegs: 8,
          outwardHint: { x: sA, y: 0.25, z: cA },
          baseRgb,
          toneBias: 0.93 + ((k % 3) - 1) * 0.06,
          keelStrength: 0.26,
          headWeightFn: rigidHeadWeight,
        }
      );
    }
  } else if (styleId === 'ponytail') {
    const knotY = headY + headH * 0.44;
    const knotZ = headZ - skullRz - 0.020;

    // Tier A: 10 brushed-back crown & temple ribbons converging cleanly into the occipital tie
    const gatherCount = 10;
    for (let k = 0; k < gatherCount; k++) {
      const ang = ((k / (gatherCount - 1)) - 0.5) * Math.PI * 1.45; // across top + both temples
      const sA = Math.sin(ang);
      const cA = Math.cos(ang);
      const startX = sA * skullRx * 0.92;
      const startY = headY + headH * (0.28 + 0.34 * Math.max(0, cA));
      const startZ = headZ + skullRz * (0.72 * cA + 0.08);
      const midX = sA * skullRx * 0.68;
      const midY = crownY - (1 - Math.max(0, cA)) * headH * 0.25 + 0.006;
      const midZ = headZ - skullRz * 0.36;

      appendSculptedHairLock(
        acc,
        [
          { x: startX, y: startY, z: startZ, rx: 0.015, rz: 0.007 },
          { x: midX, y: midY, z: midZ, rx: 0.017, rz: 0.008 },
          { x: sA * 0.011, y: knotY + 0.003, z: knotZ + 0.008, rx: 0.011, rz: 0.006 },
        ],
        {
          steps: 9,
          radialSegs: 7,
          outwardHint: { x: sA * 0.6, y: 0.72, z: -0.35 },
          baseRgb,
          toneBias: 0.94 + (k % 2) * 0.07,
          rootTaper: 0.78,
          tipTaper: 0.62,
          headWeightFn: rigidHeadWeight,
        }
      );
    }

    // Tier B: Sculpted hairband tie cuff at ponytail root
    appendHairbandTie(
      acc,
      { x: 0, y: knotY, z: knotZ },
      { x: 0, y: -0.45, z: -0.89 },
      0.024,
      0.022,
      0.0075,
      '#8f6d46'
    );

    // Tier C: Multi-strand cascading ponytail waterfall (1 full core + 6 layered sweeping arcs)
    appendSculptedHairLock(
      acc,
      [
        { x: 0, y: knotY + 0.004, z: knotZ + 0.006, rx: 0.021, rz: 0.017 },
        { x: 0, y: knotY + 0.018, z: knotZ - 0.050, rx: 0.034, rz: 0.026 },
        { x: 0, y: knotY - 0.085, z: knotZ - 0.076, rx: 0.031, rz: 0.023 },
        { x: 0, y: knotY - 0.215, z: knotZ - 0.068, rx: 0.022, rz: 0.016 },
        { x: 0, y: knotY - 0.305, z: knotZ - 0.048, rx: 0.008, rz: 0.006 },
      ],
      {
        steps: 14,
        radialSegs: 10,
        outwardHint: { x: 0, y: 0.45, z: -0.89 },
        baseRgb,
        toneBias: 0.96,
        rootTaper: 0.85,
        tipTaper: 0.10,
        keelStrength: 0.18,
        concaveUnderside: 0.85,
        headWeightFn: longLockWeight,
      }
    );

    const wispCount = 6;
    for (let w = 0; w < wispCount; w++) {
      const ang = (w / wispCount) * Math.PI * 2 + 0.32;
      const sx = Math.cos(ang);
      const sz = Math.sin(ang);
      const lenScale = 0.88 + (w % 3) * 0.10;
      appendSculptedHairLock(
        acc,
        [
          { x: sx * 0.008, y: knotY + 0.004, z: knotZ + 0.002 + sz * 0.006, rx: 0.012, rz: 0.007 },
          { x: sx * 0.028, y: knotY + 0.024, z: knotZ - 0.056 + sz * 0.012, rx: 0.018, rz: 0.010, twist: sx * 0.22 },
          { x: sx * 0.036, y: knotY - 0.10 * lenScale, z: knotZ - 0.084 + sz * 0.014, rx: 0.016, rz: 0.009 },
          { x: sx * 0.022, y: knotY - 0.24 * lenScale, z: knotZ - 0.072 + sz * 0.010, rx: 0.011, rz: 0.006 },
          { x: sx * 0.010, y: knotY - 0.33 * lenScale, z: knotZ - 0.044, rx: 0.004, rz: 0.003 },
        ],
        {
          steps: 14,
          radialSegs: 8,
          outwardHint: { x: sx * 0.7, y: 0.35, z: -0.75 + sz * 0.3 },
          baseRgb,
          toneBias: 0.92 + (w % 3) * 0.065,
          keelStrength: 0.28,
          headWeightFn: longLockWeight,
        }
      );
    }
  } else if (styleId === 'long-flowing') {
    // Tier A: 2 soft face-framing temple wisps curling gracefully down past jawline
    for (const side of [-1, 1] as const) {
      appendSculptedHairLock(
        acc,
        [
          { x: side * 0.010, y: crownY - 0.005, z: headZ + skullRz * 0.38, rx: 0.015, rz: 0.008 },
          { x: side * (skullRx * 0.96), y: hairlineFrontY + 0.006, z: headZ + skullRz * 0.80, rx: 0.016, rz: 0.009, twist: side * 0.16 },
          { x: side * (sideEarClearX * 0.98), y: headY - 0.025, z: headZ + skullRz * 0.48, rx: 0.014, rz: 0.008 },
          { x: side * (skullRx * 1.04), y: neckY + 0.01, z: headZ + skullRz * 0.42, rx: 0.012, rz: 0.006 },
          { x: side * (skullRx * 0.92), y: chestY + 0.06, z: headZ + skullRz * 0.28, rx: 0.005, rz: 0.003 },
        ],
        {
          steps: 14,
          radialSegs: 8,
          outwardHint: { x: side * 0.75, y: 0.22, z: 0.62 },
          baseRgb,
          toneBias: 1.04,
          headWeightFn: longLockWeight,
        }
      );
    }

    // Tier B: 14 multi-layered cascading locks behind ears & shoulders down to mid-back / chest
    const lockCount = 14;
    for (let k = 0; k < lockCount; k++) {
      const u = k / (lockCount - 1);
      const ang = (0.34 + u * 1.32) * Math.PI; // wrap cleanly behind ears around back
      const sA = Math.sin(ang);
      const cA = Math.cos(ang);
      const isSideShoulder = Math.abs(cA) < 0.38;
      const isUpperSplit = k % 2 === 1;

      const radX = Math.max(sideEarClearX + 0.008, skullRx + 0.016);
      const radZ = skullRz + 0.016;

      // Guarantee shoulder & upper back clearance on all body presets
      const drapeX = sA * (radX + (isSideShoulder ? 0.026 : 0.022));
      const shoulderSplayX = sA * Math.max(radX + 0.032, isSideShoulder ? shoulderHalfW * 0.66 : radX + 0.026);
      const neckBackZ = Math.min(headZ + cA * (radZ + 0.015), chestBackZ - 0.014);
      const waveA = Math.sin(k * 1.4) * 0.008;
      const bottomY = chestY + (isSideShoulder ? 0.03 : isUpperSplit ? -0.045 : -0.095);

      appendSculptedHairLock(
        acc,
        [
          { x: sA * skullRx * 0.30, y: crownY - 0.004, z: headZ + cA * skullRz * 0.22, rx: 0.018, rz: 0.009 },
          { x: sA * (radX + 0.006), y: headY + headH * 0.38, z: headZ + cA * (radZ + 0.006), rx: 0.023, rz: 0.012 },
          { x: drapeX + waveA, y: neckY + 0.025, z: neckBackZ - (isUpperSplit ? 0.008 : 0.0), rx: 0.025, rz: 0.013, twist: sA * 0.12 },
          { x: shoulderSplayX - waveA, y: shoulderY - 0.035, z: chestBackZ - 0.026 - (isUpperSplit ? 0.008 : 0), rx: 0.023, rz: 0.012 },
          { x: shoulderSplayX * 0.96, y: bottomY, z: chestBackZ - 0.030 - (isUpperSplit ? 0.006 : 0), rx: 0.009, rz: 0.005 },
        ],
        {
          steps: 15,
          radialSegs: 8,
          outwardHint: { x: sA * 0.68, y: 0.18, z: Math.min(-0.35, cA) },
          baseRgb,
          toneBias: 0.92 + ((k % 3) - 1) * 0.06,
          keelStrength: 0.26,
          headWeightFn: longLockWeight,
        }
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
    roughness: 0.44,
    metalness: 0.04,
    clearcoat: 0.16,
    sheen: 0.36,
    sheenColorHex: deriveHairSheenHex(hairColorHex),
    anisotropy: 0.68,
  };
}
