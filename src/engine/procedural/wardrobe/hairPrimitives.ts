import { AnatomicalLandmark, MeshBounds, MeshData } from '../../types';
import { clamp, hexToLinearRgb, smoothstep } from '../../geometry/math';
import {
  SUBTAG_EAR_CONCHA,
  SUBTAG_EAR_LOOP0,
  SUBTAG_NOSE,
} from '../quadAnatomy/params';
import { BONE_INDEX_BY_ID } from '../skinning';
import { HairStyleOption } from './hairCatalog';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface StrandControlPoint {
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
  twist?: number;
}

export interface MeshAccumulator {
  positions: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
  skinIndices: number[];
  skinWeights: number[];
}

export interface BoneWeightTriple {
  headW: number;
  neckW: number;
  chestW: number;
}

export interface HairBuildCtx {
  acc: MeshAccumulator;
  style: HairStyleOption;
  baseRgb: [number, number, number];
  tipRgb: [number, number, number];
  tipBlend: number;
  crownY: number;
  headY: number;
  headZ: number;
  headH: number;
  domeCenterY: number;
  neckY: number;
  chestY: number;
  shoulderY: number;
  shoulderHalfW: number;
  skullRx: number;
  skullRz: number;
  sideEarClearX: number;
  earCenterY: number;
  earFrontZ: number;
  chestBackZ: number;
  hairlineFrontY: number;
  templeMinY: number;
  napeMinY: number;
  thickBase: number;
  sampleSkullRadius: (az: number, el: number) => number;
  pushOutsideScalp: (p: StrandControlPoint, clearance?: number) => StrandControlPoint;
  crownPoint: (xFrac: number, zFrac: number, yDrop?: number, lift?: number) => Vec3;
  rigidHeadWeight: (y: number, vFrac: number) => BoneWeightTriple;
  longLockWeight: (y: number, vFrac: number) => BoneWeightTriple;
  tailLockWeight: (y: number, vFrac: number) => BoneWeightTriple;
}

export function vNorm(x: number, y: number, z: number): Vec3 {
  const len = Math.hypot(x, y, z);
  if (len < 1e-8) return { x: 0, y: 1, z: 0 };
  return { x: x / len, y: y / len, z: z / len };
}

export function vCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vDot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function computeMeshBounds(positions: Float32Array): MeshBounds {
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
export function deriveHairSheenHex(hex: string): string {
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
export function sampleCatmullRomStrand(
  pts: readonly StrandControlPoint[],
  samples: number
): Array<{ pos: Vec3; rx: number; rz: number; twist: number }> {
  const n = pts.length;
  if (n === 0) return [];
  if (n === 1) {
    return [
      {
        pos: { x: pts[0].x, y: pts[0].y, z: pts[0].z },
        rx: pts[0].rx,
        rz: pts[0].rz,
        twist: pts[0].twist ?? 0,
      },
    ];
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
      rx: Math.max(0.0014, catmull(p0.rx, p1.rx, p2.rx, p3.rx, localT)),
      rz: Math.max(0.0011, catmull(p0.rz, p1.rz, p2.rz, p3.rz, localT)),
      twist: catmull(p0.twist ?? 0, p1.twist ?? 0, p2.twist ?? 0, p3.twist ?? 0, localT),
    });
  }
  return out;
}

/**
 * Generates a twist-free, keel-ridged crescent hair lock using Rotation-Minimizing Parallel
 * Transport Frames (Bishop frames) along an interpolated Catmull-Rom curve.
 * Supports optional Mazat-style root-to-tip dye gradient shading.
 */
export function appendSculptedHairLock(
  acc: MeshAccumulator,
  controlPoints: readonly StrandControlPoint[],
  opts: {
    steps?: number;
    radialSegs?: number;
    outwardHint: Vec3;
    baseRgb: [number, number, number];
    tipRgb?: [number, number, number];
    tipBlend?: number;
    toneBias?: number;
    rootTaper?: number;
    tipTaper?: number;
    keelStrength?: number;
    concaveUnderside?: number;
    headWeightFn: (y: number, vFrac: number) => BoneWeightTriple;
  }
): void {
  const steps = Math.max(5, opts.steps ?? 10);
  const radialSegs = Math.max(6, opts.radialSegs ?? 8);
  const toneBias = opts.toneBias ?? 1.0;
  const rootTaper = opts.rootTaper ?? 0.68;
  const tipTaper = opts.tipTaper ?? 0.08;
  const keelStrength = opts.keelStrength ?? 0.22;
  const concaveUnderside = opts.concaveUnderside ?? 0.62;
  const tipRgb = opts.tipRgb ?? opts.baseRgb;
  const tipBlend = clamp(opts.tipBlend ?? 0, 0, 1);

  const samples = sampleCatmullRomStrand(controlPoints, steps);
  const R = samples.length;
  if (R < 2) return;

  const tangents: Vec3[] = [];
  for (let i = 0; i < R; i++) {
    const prev = samples[Math.max(0, i - 1)].pos;
    const next = samples[Math.min(R - 1, i + 1)].pos;
    tangents.push(vNorm(next.x - prev.x, next.y - prev.y, next.z - prev.z));
  }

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

  const lerpRgb = (vFrac: number): [number, number, number] => {
    if (tipBlend <= 0.001) return opts.baseRgb;
    const t = smoothstep(0.32, 0.96, vFrac) * tipBlend;
    return [
      opts.baseRgb[0] + (tipRgb[0] - opts.baseRgb[0]) * t,
      opts.baseRgb[1] + (tipRgb[1] - opts.baseRgb[1]) * t,
      opts.baseRgb[2] + (tipRgb[2] - opts.baseRgb[2]) * t,
    ];
  };

  for (let r = 0; r < R; r++) {
    const t = tangents[r];
    if (r > 0) {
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

    const rootEase = smoothstep(0, 0.24, vFrac);
    const tipEase = 1 - Math.pow(smoothstep(0.62, 1.0, vFrac), 1.55);
    const widthScale =
      (rootTaper + (1 - rootTaper) * rootEase) * (tipTaper + (1 - tipTaper) * tipEase);
    const depthScale =
      (0.28 + 0.72 * rootEase) * (tipTaper * 0.72 + (1 - tipTaper * 0.72) * tipEase);

    const cosTw = Math.cos(st.twist);
    const sinTw = Math.sin(st.twist);
    const bx = bVec.x * cosTw + nVec.x * sinTw;
    const by = bVec.y * cosTw + nVec.y * sinTw;
    const bz = bVec.z * cosTw + nVec.z * sinTw;
    const nx = nVec.x * cosTw - bVec.x * sinTw;
    const ny = nVec.y * cosTw - bVec.y * sinTw;
    const nz = nVec.z * cosTw - bVec.z * sinTw;

    const { headW, neckW, chestW } = opts.headWeightFn(st.pos.y, vFrac);
    const rootAo = 0.62 + 0.38 * smoothstep(0, 0.30, vFrac);
    const tipGradient = 1.0 - 0.14 * smoothstep(0.75, 1.0, vFrac);
    const rgb = lerpRgb(vFrac);

    for (let s = 0; s <= radialSegs; s++) {
      const uFrac = s / radialSegs;
      const ang = uFrac * Math.PI * 2;
      const cs = Math.cos(ang);
      const sn = Math.sin(ang);

      const outerApex = Math.max(0, sn);
      const keel = Math.pow(outerApex, 2.2) * keelStrength;
      const dualFlank =
        Math.pow(Math.max(0, Math.abs(cs) * Math.max(0, sn + 0.25)), 1.6) * 0.08;
      const thicknessProfile = sn < 0 ? concaveUnderside : 1.0 + keel + dualFlank;

      const offB = cs * st.rx * widthScale * (1 + 0.06 * Math.abs(sn));
      const offN = sn * st.rz * depthScale * thicknessProfile;

      acc.positions.push(
        st.pos.x + bx * offB + nx * offN,
        st.pos.y + by * offB + ny * offN,
        st.pos.z + bz * offB + nz * offN
      );
      acc.uvs.push(uFrac, vFrac);

      const ridgeHighlight = 0.88 + outerApex * 0.22 - Math.max(0, -sn) * 0.22;
      const shade = clamp(rootAo * tipGradient * ridgeHighlight * toneBias, 0.42, 1.22);
      acc.colors.push(
        clamp(rgb[0] * shade, 0, 1),
        clamp(rgb[1] * shade, 0, 1),
        clamp(rgb[2] * shade, 0, 1)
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

  // Watertight root cap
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

  // Watertight tapered tip point
  const last = samples[R - 1];
  const tipExtend = 0.008 * clamp(last.rx * 55, 0.4, 1.4);
  const lastT = tangents[R - 1];
  const tipRgbFinal = lerpRgb(1);
  const tipCenterIdx = acc.positions.length / 3;
  acc.positions.push(
    last.pos.x + lastT.x * tipExtend,
    last.pos.y + lastT.y * tipExtend,
    last.pos.z + lastT.z * tipExtend
  );
  acc.uvs.push(0.5, 1);
  acc.colors.push(
    clamp(tipRgbFinal[0] * 0.86 * toneBias, 0, 1),
    clamp(tipRgbFinal[1] * 0.86 * toneBias, 0, 1),
    clamp(tipRgbFinal[2] * 0.86 * toneBias, 0, 1)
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
 * Convenience wrapper that auto-pushes upper lock points outside the skull dome
 * and inherits tip dye colors from `HairBuildCtx`.
 */
export function addLock(
  ctx: HairBuildCtx,
  pts: readonly StrandControlPoint[],
  opts: {
    steps?: number;
    radialSegs?: number;
    outwardHint: Vec3;
    toneBias?: number;
    rootTaper?: number;
    tipTaper?: number;
    keelStrength?: number;
    concaveUnderside?: number;
    headWeightFn?: (y: number, vFrac: number) => BoneWeightTriple;
    pinScalp?: boolean;
    clearance?: number;
  }
): void {
  const safePts =
    opts.pinScalp === false
      ? pts
      : pts.map((p, idx) =>
          // Only push points on or near the cranium sphere (never distort lower hanging tips)
          idx < pts.length && p.y > ctx.neckY + 0.045
            ? ctx.pushOutsideScalp(p, opts.clearance ?? 0.0018)
            : p
        );
  appendSculptedHairLock(ctx.acc, safePts, {
    steps: opts.steps,
    radialSegs: opts.radialSegs,
    outwardHint: opts.outwardHint,
    baseRgb: ctx.baseRgb,
    tipRgb: ctx.tipRgb,
    tipBlend: ctx.tipBlend,
    toneBias: opts.toneBias,
    rootTaper: opts.rootTaper,
    tipTaper: opts.tipTaper,
    keelStrength: opts.keelStrength,
    concaveUnderside: opts.concaveUnderside,
    headWeightFn: opts.headWeightFn ?? ctx.rigidHeadWeight,
  });
}

/** Adds a sculpted torus hairband tie ring around a ponytail/braid/bun root. */
export function appendHairbandTie(
  acc: MeshAccumulator,
  center: Vec3,
  axisTangent: Vec3,
  majorRx: number,
  majorRz: number,
  tubeR: number,
  tieHex = '#8f6d46'
): void {
  const tieRgb = hexToLinearRgb(tieHex);
  const ax = vNorm(axisTangent.x, axisTangent.y, axisTangent.z);
  const up = Math.abs(ax.x) < 0.85 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const uVec = vNorm(vCross(up, ax).x, vCross(up, ax).y, vCross(up, ax).z);
  const vVec = vNorm(vCross(ax, uVec).x, vCross(ax, uVec).y, vCross(ax, uVec).z);

  const majSegs = 16;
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
      acc.positions.push(
        ringX + (radDir.x * cT + ax.x * sT) * tubeR,
        ringY + (radDir.y * cT + ax.y * sT) * tubeR,
        ringZ + (radDir.z * cT + ax.z * sT) * tubeR
      );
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
 * Adds a coiled sculpted hair bun (for Man Bun, Samurai Topknot, Messy Bun, Odango Double Buns).
 */
export function appendSculptedBun(
  ctx: HairBuildCtx,
  center: Vec3,
  normalDir: Vec3,
  radius: number,
  height: number,
  tieHex = '#8f6d46'
): void {
  const n = vNorm(normalDir.x, normalDir.y, normalDir.z);
  const ref = Math.abs(n.x) < 0.8 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 };
  const u = vNorm(vCross(ref, n).x, vCross(ref, n).y, vCross(ref, n).z);
  const v = vNorm(vCross(n, u).x, vCross(n, u).y, vCross(n, u).z);

  // Base tie cuff
  appendHairbandTie(ctx.acc, center, n, radius * 0.62, radius * 0.62, Math.max(0.004, radius * 0.14), tieHex);

  // 3 coiled concentric spiral wraps forming a rich layered bun
  for (let w = 0; w < 3; w++) {
    const pts: StrandControlPoint[] = [];
    const segs = 12;
    const turnOffset = (w / 3) * Math.PI * 2;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const ang = turnOffset + t * Math.PI * 1.95;
      const rRing = radius * (0.98 - 0.56 * t);
      const lift = height * (0.18 + 0.72 * Math.sin(t * Math.PI * 0.82));
      const cA = Math.cos(ang);
      const sA = Math.sin(ang);
      pts.push({
        x: center.x + (u.x * cA + v.x * sA) * rRing + n.x * lift,
        y: center.y + (u.y * cA + v.y * sA) * rRing + n.y * lift,
        z: center.z + (u.z * cA + v.z * sA) * rRing + n.z * lift,
        rx: radius * (0.42 - 0.12 * t),
        rz: radius * (0.30 - 0.08 * t),
      });
    }
    appendSculptedHairLock(ctx.acc, pts, {
      steps: 14,
      radialSegs: 7,
      outwardHint: n,
      baseRgb: ctx.baseRgb,
      tipRgb: ctx.tipRgb,
      tipBlend: ctx.tipBlend * 0.35,
      toneBias: 0.92 + w * 0.055,
      rootTaper: 0.55,
      tipTaper: 0.45,
      keelStrength: 0.20,
      concaveUnderside: 0.85,
      headWeightFn: ctx.rigidHeadWeight,
    });
  }
}

/**
 * Adds a smooth rounded coil sphere/puff (for Afro Coils & Afro Puff styles).
 */
export function appendCoilPuff(
  ctx: HairBuildCtx,
  center: Vec3,
  radius: number,
  toneBias: number,
  segs = 10,
  rings = 7
): void {
  const { acc, baseRgb, tipRgb, tipBlend } = ctx;
  const rgb = tipBlend > 0.05 && center.y > ctx.crownY - 0.01 ? tipRgb : baseRgb;
  const baseVert = acc.positions.length / 3;
  const stride = segs + 1;

  for (let r = 0; r <= rings; r++) {
    const tv = r / rings;
    const phi = tv * Math.PI;
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    for (let s = 0; s <= segs; s++) {
      const tu = s / segs;
      const th = tu * Math.PI * 2;
      const ripple = 1 + 0.09 * Math.sin(th * 4 + tv * 9);
      const dx = sp * Math.cos(th) * radius * ripple;
      const dy = cp * radius * ripple;
      const dz = sp * Math.sin(th) * radius * ripple;
      acc.positions.push(center.x + dx, center.y + dy, center.z + dz);
      acc.uvs.push(tu, tv);
      const shade = clamp((0.76 + 0.26 * (0.5 + 0.5 * cp)) * toneBias, 0.48, 1.15);
      acc.colors.push(
        clamp(rgb[0] * shade, 0, 1),
        clamp(rgb[1] * shade, 0, 1),
        clamp(rgb[2] * shade, 0, 1)
      );
      acc.skinIndices.push(BONE_INDEX_BY_ID.head, 0, 0, 0);
      acc.skinWeights.push(1, 0, 0, 0);
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = baseVert + r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      acc.indices.push(a, c, b, b, c, d);
    }
  }
}

/**
 * Adds a 3-strand alternating woven plait braid along a smooth spline path.
 */
export function appendWovenBraid(
  ctx: HairBuildCtx,
  spine: readonly Vec3[],
  width: number,
  opts?: {
    strands?: number;
    waves?: number;
    tieHex?: string;
    headWeightFn?: (y: number, vFrac: number) => BoneWeightTriple;
  }
): void {
  const strandCount = opts?.strands ?? 3;
  const waves = opts?.waves ?? 6.5;
  const wFn = opts?.headWeightFn ?? ctx.longLockWeight;
  const spinePts: StrandControlPoint[] = spine.map((p) => ({ ...p, rx: width, rz: width }));
  const sampled = sampleCatmullRomStrand(spinePts, 18);
  const N = sampled.length;
  if (N < 3) return;

  for (let sIdx = 0; sIdx < strandCount; sIdx++) {
    const phase = (sIdx / strandCount) * Math.PI * 2;
    const lockPts: StrandControlPoint[] = [];
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      const cur = sampled[i].pos;
      const prev = sampled[Math.max(0, i - 1)].pos;
      const next = sampled[Math.min(N - 1, i + 1)].pos;
      const tang = vNorm(next.x - prev.x, next.y - prev.y, next.z - prev.z);
      const sideRef = Math.abs(tang.x) < 0.85 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 };
      const b = vNorm(vCross(sideRef, tang).x, vCross(sideRef, tang).y, vCross(sideRef, tang).z);
      const nrm = vNorm(vCross(tang, b).x, vCross(tang, b).y, vCross(tang, b).z);
      const taper = 1.0 - 0.50 * smoothstep(0.55, 1.0, u);
      const ang = u * Math.PI * 2 * waves + phase;
      const offX = Math.sin(ang) * width * 0.58 * taper;
      const offN = Math.cos(ang) * width * 0.36 * taper;
      lockPts.push({
        x: cur.x + b.x * offX + nrm.x * offN,
        y: cur.y + b.y * offX + nrm.y * offN,
        z: cur.z + b.z * offX + nrm.z * offN,
        rx: width * 0.58 * taper,
        rz: width * 0.42 * taper,
      });
    }
    appendSculptedHairLock(ctx.acc, lockPts, {
      steps: 18,
      radialSegs: 6,
      outwardHint: { x: 0, y: 0.25, z: -1 },
      baseRgb: ctx.baseRgb,
      tipRgb: ctx.tipRgb,
      tipBlend: ctx.tipBlend,
      toneBias: 0.90 + sIdx * 0.06,
      rootTaper: 0.85,
      tipTaper: 0.22,
      keelStrength: 0.14,
      concaveUnderside: 0.82,
      headWeightFn: wFn,
    });
  }

  // Tie ring near bottom + tiny tassel tip
  const tieIdx = Math.max(1, N - 3);
  const pTie = sampled[tieIdx].pos;
  const pEnd = sampled[N - 1].pos;
  const tDir = vNorm(pEnd.x - pTie.x, pEnd.y - pTie.y, pEnd.z - pTie.z);
  appendHairbandTie(ctx.acc, pTie, tDir, width * 0.62, width * 0.52, Math.max(0.003, width * 0.22), opts?.tieHex ?? '#8f6d46');
  appendSculptedHairLock(
    ctx.acc,
    [
      { x: pTie.x, y: pTie.y, z: pTie.z, rx: width * 0.58, rz: width * 0.44 },
      { x: pEnd.x, y: pEnd.y - 0.032, z: pEnd.z, rx: width * 0.22, rz: width * 0.16 },
    ],
    {
      steps: 6,
      radialSegs: 6,
      outwardHint: { x: 0, y: 0, z: -1 },
      baseRgb: ctx.baseRgb,
      tipRgb: ctx.tipRgb,
      tipBlend: ctx.tipBlend,
      toneBias: 0.98,
      rootTaper: 0.9,
      tipTaper: 0.08,
      headWeightFn: wFn,
    }
  );
}

/**
 * Adds a helical twin-ribbon spiral drill ringlet (for Ojousama Drill Curls).
 */
export function appendSpiralDrill(
  ctx: HairBuildCtx,
  anchor: Vec3,
  dropLen: number,
  radiusTop: number,
  turns: number,
  sideSign: number
): void {
  const pts: StrandControlPoint[] = [];
  const segs = 26;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const ang = u * Math.PI * 2 * turns * sideSign;
    const rRing = radiusTop * (0.55 + 0.52 * Math.sin(u * Math.PI * 0.85)) * (1 - 0.55 * Math.pow(u, 2.2));
    pts.push({
      x: anchor.x + Math.cos(ang) * rRing,
      y: anchor.y - u * dropLen,
      z: anchor.z + Math.sin(ang) * rRing,
      rx: 0.015 * (1 - 0.45 * u),
      rz: 0.009 * (1 - 0.35 * u),
      twist: sideSign * 0.15,
    });
  }
  appendSculptedHairLock(ctx.acc, pts, {
    steps: 28,
    radialSegs: 8,
    outwardHint: { x: sideSign * 0.85, y: 0.15, z: 0.4 },
    baseRgb: ctx.baseRgb,
    tipRgb: ctx.tipRgb,
    tipBlend: ctx.tipBlend,
    toneBias: 1.0,
    rootTaper: 0.72,
    tipTaper: 0.12,
    keelStrength: 0.24,
    concaveUnderside: 0.82,
    headWeightFn: ctx.longLockWeight,
  });
}

/**
 * Builds the smooth parametric cranial scalp dome & anatomical measurement context
 * shared across all 44 hairstyles.
 */
export function createHairBuildContext(
  bodyMesh: MeshData,
  landmarks: readonly AnatomicalLandmark[],
  style: HairStyleOption,
  hairColorHex: string,
  subTags?: ArrayLike<number>,
  hairTipColorHex?: string,
  hairTipBlend = 0
): HairBuildCtx {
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
  const tipRgb = hairTipColorHex ? hexToLinearRgb(hairTipColorHex) : baseRgb;
  const tipBlend = hairTipColorHex ? clamp(hairTipBlend, 0, 1) : 0;

  const pos = bodyMesh.positions;
  const regs = bodyMesh.regionIds;
  const vCount = pos.length / 3;

  let skullRx = 0.078;
  let skullRz = 0.096;
  let earClearX = 0.088;
  let earSumY = 0;
  let earMaxZ = headZ;
  let earCnt = 0;
  let chestBackZ = headZ - 0.09;

  for (let v = 0; v < vCount; v++) {
    const rId = regs ? regs[v] : 0;
    const x = Math.abs(pos[v * 3]);
    const y = pos[v * 3 + 1];
    const z = pos[v * 3 + 2];
    const zRel = z - headZ;

    if (rId === 0) {
      if (subTags && subTags[v] >= SUBTAG_EAR_LOOP0 && subTags[v] <= SUBTAG_EAR_CONCHA) {
        if (x > earClearX) earClearX = x;
        earSumY += y;
        if (z > earMaxZ) earMaxZ = z;
        earCnt++;
        continue;
      }
      if (y > headY - 0.015) {
        if (x > skullRx) skullRx = x;
        if (Math.abs(zRel) > skullRz) skullRz = Math.abs(zRel);
      }
    } else if (y >= chestY - 0.05 && y <= shoulderY + 0.03 && x < shoulderHalfW * 0.72) {
      if (z < chestBackZ) chestBackZ = z;
    }
  }
  skullRx = clamp(skullRx, 0.068, 0.125);
  skullRz = clamp(skullRz, 0.082, 0.142);
  const sideEarClearX = Math.max(skullRx + 0.014, earClearX + 0.008);
  const earCenterY = earCnt > 0 ? earSumY / earCnt : headY + 0.005;
  const earFrontZ = earCnt > 0 ? earMaxZ : headZ + 0.005;
  const headH = Math.max(0.08, crownY - headY);

  const acc: MeshAccumulator = {
    positions: [],
    uvs: [],
    colors: [],
    indices: [],
    skinIndices: [],
    skinWeights: [],
  };

  // Sample non-ear, non-nose cranial hull in (azimuth x elevation) grid
  const domeCenterY = headY + headH * 0.06;
  const azBins = 36;
  const elBins = 16;
  const elMin = -Math.PI * 0.28;
  const elMax = Math.PI * 0.50;
  const radSum = new Float32Array(azBins * elBins);
  const radWgt = new Float32Array(azBins * elBins);
  const radGrid = new Float32Array(azBins * elBins);

  for (let v = 0; v < vCount; v++) {
    if (regs && regs[v] !== 0) continue;
    if (subTags) {
      const st = subTags[v];
      if (st === SUBTAG_NOSE || (st >= SUBTAG_EAR_LOOP0 && st <= SUBTAG_EAR_CONCHA)) continue;
    }
    const px = pos[v * 3];
    const py = pos[v * 3 + 1] - domeCenterY;
    const pz = pos[v * 3 + 2] - headZ;
    const r = Math.hypot(px, py, pz);
    if (r < 0.045 || r > 0.20) continue;
    let az = Math.atan2(px, pz);
    if (az < 0) az += Math.PI * 2;
    const el = Math.asin(clamp(py / r, -1, 1));
    if (el < elMin - 0.1) continue;
    const fAz = (az / (Math.PI * 2)) * azBins;
    const fEl = clamp((el - elMin) / (elMax - elMin), 0, 1) * (elBins - 1);
    const iAz = Math.floor(fAz) % azBins;
    const iEl = Math.round(fEl);
    const idxBin = iEl * azBins + iAz;
    const prev = radWgt[idxBin] > 0 ? radSum[idxBin] / radWgt[idxBin] : 0;
    if (r >= prev - 0.008) {
      radSum[idxBin] += r;
      radWgt[idxBin] += 1;
    }
  }
  for (let ie = 0; ie < elBins; ie++) {
    const tEl = ie / (elBins - 1);
    const el = elMin + tEl * (elMax - elMin);
    const cosE = Math.cos(el);
    const sinE = Math.sin(el);
    for (let ia = 0; ia < azBins; ia++) {
      const k = ie * azBins + ia;
      if (radWgt[k] > 0) {
        radGrid[k] = radSum[k] / radWgt[k];
      } else {
        const az = (ia / azBins) * Math.PI * 2;
        radGrid[k] = Math.hypot(
          Math.sin(az) * skullRx * cosE,
          sinE * (crownY - domeCenterY),
          Math.cos(az) * skullRz * cosE
        );
      }
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const copy = Float32Array.from(radGrid);
    for (let ie = 0; ie < elBins; ie++) {
      for (let ia = 0; ia < azBins; ia++) {
        let s = copy[ie * azBins + ia] * 2;
        let w = 2;
        const iaL = (ia + azBins - 1) % azBins;
        const iaR = (ia + 1) % azBins;
        s += copy[ie * azBins + iaL] + copy[ie * azBins + iaR];
        w += 2;
        if (ie > 0) {
          s += copy[(ie - 1) * azBins + ia];
          w++;
        }
        if (ie < elBins - 1) {
          s += copy[(ie + 1) * azBins + ia];
          w++;
        }
        radGrid[ie * azBins + ia] = Math.max(copy[ie * azBins + ia] * 0.995, s / w);
      }
    }
  }

  const sampleSkullRadius = (azIn: number, elIn: number): number => {
    let az = azIn % (Math.PI * 2);
    if (az < 0) az += Math.PI * 2;
    const fAz = (az / (Math.PI * 2)) * azBins;
    const ia0 = Math.floor(fAz) % azBins;
    const ia1 = (ia0 + 1) % azBins;
    const ta = fAz - Math.floor(fAz);
    const fEl = clamp((elIn - elMin) / (elMax - elMin), 0, 1) * (elBins - 1);
    const ie0 = Math.min(elBins - 1, Math.floor(fEl));
    const ie1 = Math.min(elBins - 1, ie0 + 1);
    const te = fEl - ie0;
    const r00 = radGrid[ie0 * azBins + ia0];
    const r10 = radGrid[ie0 * azBins + ia1];
    const r01 = radGrid[ie1 * azBins + ia0];
    const r11 = radGrid[ie1 * azBins + ia1];
    return (r00 * (1 - ta) + r10 * ta) * (1 - te) + (r01 * (1 - ta) + r11 * ta) * te;
  };

  const hairlineFrontY = headY + headH * 0.46 + (style.frontLineShift ?? 0);
  const templeMinY = headY + headH * 0.24 + (style.sideLineShift ?? 0);
  const napeMinY = neckY + (headY - neckY) * 0.44 + (style.napeLineShift ?? 0);
  const thickBase = style.scalpThickness > 0 ? style.scalpThickness : 0.0072;

  const hairlineElevAt = (az: number): number => {
    const c = Math.cos(az);
    const s = Math.abs(Math.sin(az));
    const frontFactor = smoothstep(-0.30, 0.55, c);
    const earArch = Math.exp(-Math.pow((c - 0.08) / 0.36, 2)) * s;
    const templeDip = Math.pow(s, 2.2) * frontFactor * 0.008;
    const targetY =
      napeMinY +
      frontFactor * (hairlineFrontY - napeMinY) +
      earArch * (templeMinY - napeMinY) * 0.88 -
      templeDip;
    const approxR = Math.hypot(Math.sin(az) * skullRx, Math.cos(az) * skullRz);
    return clamp(Math.atan2(targetY - domeCenterY, approxR * 0.86), elMin + 0.06, Math.PI * 0.32);
  };

  // Render smooth cranial scalp dome
  const capU = 44;
  const capV = 18;
  const capBaseIdx = acc.positions.length / 3;
  const capStride = capU + 1;

  for (let iv = 0; iv <= capV; iv++) {
    const tv = iv / capV;
    const tCurve = Math.pow(tv, 0.88);
    const edgeFade = smoothstep(0.0, 0.16, tv);
    for (let iu = 0; iu <= capU; iu++) {
      const tu = iu / capU;
      const az = tu * Math.PI * 2;
      const rimEl = hairlineElevAt(az);
      const el = rimEl + (Math.PI * 0.5 - rimEl) * tCurve;
      const cosE = Math.cos(el);
      const sinE = Math.sin(el);
      const dirX = Math.sin(az) * cosE;
      const dirY = sinE;
      const dirZ = Math.cos(az) * cosE;

      const baseR = sampleSkullRadius(az, el);
      // Fade/undercut styles smoothly shave lower sides closer to skin
      const fadeMul = style.isFade ? 0.32 + 0.68 * smoothstep(0.18, 0.65, tv) : 1.0;
      const pad =
        tv === 0
          ? -0.0008
          : thickBase * fadeMul * (0.14 + 0.86 * edgeFade) * (0.76 + 0.32 * tv);
      const rad = baseR + pad;
      acc.positions.push(dirX * rad, domeCenterY + dirY * rad, headZ + dirZ * rad);
      acc.uvs.push(tu, tv);

      const strandGroove = 0.93 + 0.07 * Math.sin(az * 28 + tv * 6);
      const rootContact = 0.72 + 0.28 * smoothstep(0.0, 0.18, tv);
      const fadeTone = style.isFade ? 0.76 + 0.24 * smoothstep(0.1, 0.55, tv) : 1.0;
      const capShade = clamp(
        (0.64 + 0.30 * tv) * rootContact * strandGroove * fadeTone,
        0.40,
        1.02
      );
      acc.colors.push(
        clamp(baseRgb[0] * capShade, 0, 1),
        clamp(baseRgb[1] * capShade, 0, 1),
        clamp(baseRgb[2] * capShade, 0, 1)
      );
      acc.skinIndices.push(BONE_INDEX_BY_ID.head, 0, 0, 0);
      acc.skinWeights.push(1, 0, 0, 0);
    }
  }
  for (let iv = 0; iv < capV; iv++) {
    for (let iu = 0; iu < capU; iu++) {
      const a = capBaseIdx + iv * capStride + iu;
      const b = a + 1;
      const c = a + capStride;
      const d = c + 1;
      acc.indices.push(a, b, c, b, d, c);
    }
  }

  const pushOutsideScalp = (p: StrandControlPoint, clearance = 0.0018): StrandControlPoint => {
    const dx = p.x;
    const dy = p.y - domeCenterY;
    const dz = p.z - headZ;
    const r = Math.hypot(dx, dy, dz);
    if (r < 1e-4) return p;
    const az = Math.atan2(dx, dz);
    const el = Math.asin(clamp(dy / r, -1, 1));
    const minR = sampleSkullRadius(az, el) + thickBase + clearance;
    if (r >= minR) return p;
    const sc = minR / r;
    return { ...p, x: dx * sc, y: domeCenterY + dy * sc, z: headZ + dz * sc };
  };

  const crownPoint = (xFrac: number, zFrac: number, yDrop = 0, lift = 0.006): Vec3 => {
    const r2 = clamp(xFrac * xFrac + zFrac * zFrac, 0, 1.35);
    return {
      x: xFrac * skullRx,
      y: crownY + lift - Math.pow(r2, 0.9) * headH * 0.42 - yDrop,
      z: headZ + zFrac * skullRz,
    };
  };

  const rigidHeadWeight = (): BoneWeightTriple => ({ headW: 1, neckW: 0, chestW: 0 });
  const longLockWeight = (y: number): BoneWeightTriple => {
    if (y >= neckY + 0.03) return { headW: 1, neckW: 0, chestW: 0 };
    const tNeck = clamp((neckY + 0.03 - y) / Math.max(0.06, neckY + 0.03 - chestY), 0, 1);
    const chestW = tNeck * 0.46;
    const neckW = tNeck * 0.34;
    return { headW: Math.max(0, 1 - chestW - neckW), neckW, chestW };
  };
  const tailLockWeight = (y: number, vFrac: number): BoneWeightTriple => {
    if (vFrac < 0.14 || y >= neckY + 0.04) return { headW: 1, neckW: 0, chestW: 0 };
    const tNeck = clamp((neckY + 0.04 - y) / Math.max(0.06, neckY + 0.04 - chestY), 0, 1);
    const chestW = tNeck * 0.38;
    const neckW = tNeck * 0.32;
    return { headW: Math.max(0, 1 - chestW - neckW), neckW, chestW };
  };

  return {
    acc,
    style,
    baseRgb,
    tipRgb,
    tipBlend,
    crownY,
    headY,
    headZ,
    headH,
    domeCenterY,
    neckY,
    chestY,
    shoulderY,
    shoulderHalfW,
    skullRx,
    skullRz,
    sideEarClearX,
    earCenterY,
    earFrontZ,
    chestBackZ,
    hairlineFrontY,
    templeMinY,
    napeMinY,
    thickBase,
    sampleSkullRadius,
    pushOutsideScalp,
    crownPoint,
    rigidHeadWeight,
    longLockWeight,
    tailLockWeight,
  };
}
