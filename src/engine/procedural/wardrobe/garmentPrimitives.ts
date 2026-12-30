import { MeshBounds, MeshData } from '../../types';
import { computeVertexNormals } from '../../geometry/meshBuilder';
import { clamp, hexToLinearRgb } from '../../geometry/math';
import { BONE_INDEX_BY_ID } from '../skinning';
import type { AnatomicalLandmarkId } from '../conventions';

export interface GarmentGeometryPart {
  positions: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
  skinIndices: number[];
  skinWeights: number[];
}

export function createEmptyPart(): GarmentGeometryPart {
  return {
    positions: [],
    uvs: [],
    colors: [],
    indices: [],
    skinIndices: [],
    skinWeights: [],
  };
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

export type SkinWeightTuple = {
  indices: [number, number, number, number];
  weights: [number, number, number, number];
};

export function boneWeight(
  primary: AnatomicalLandmarkId,
  secondary?: AnatomicalLandmarkId,
  secondaryW = 0
): SkinWeightTuple {
  const i0 = BONE_INDEX_BY_ID[primary];
  if (!secondary || secondaryW <= 1e-4) {
    return { indices: [i0, 0, 0, 0], weights: [1, 0, 0, 0] };
  }
  const w1 = clamp(secondaryW, 0, 1);
  const w0 = 1 - w1;
  return {
    indices: [i0, BONE_INDEX_BY_ID[secondary], 0, 0],
    weights: [w0, w1, 0, 0],
  };
}

export function blendThreeBones(
  a: AnatomicalLandmarkId,
  wa: number,
  b: AnatomicalLandmarkId,
  wb: number,
  c: AnatomicalLandmarkId,
  wc: number
): SkinWeightTuple {
  const sum = Math.max(1e-6, wa + wb + wc);
  return {
    indices: [BONE_INDEX_BY_ID[a], BONE_INDEX_BY_ID[b], BONE_INDEX_BY_ID[c], 0],
    weights: [wa / sum, wb / sum, wc / sum, 0],
  };
}

export function finalizeMergedPart(
  id: string,
  parts: GarmentGeometryPart[]
): {
  mesh: MeshData;
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
} | null {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const p of parts) {
    totalVerts += p.positions.length / 3;
    totalIdx += p.indices.length;
  }
  if (totalVerts === 0 || totalIdx === 0) return null;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);
  const skinIndices = new Uint16Array(totalVerts * 4);
  const skinWeights = new Float32Array(totalVerts * 4);
  const indices = new Uint32Array(totalIdx);

  let vCursor = 0;
  let iCursor = 0;
  for (const p of parts) {
    const pvCount = p.positions.length / 3;
    positions.set(p.positions, vCursor * 3);
    uvs.set(p.uvs, vCursor * 2);
    colors.set(p.colors, vCursor * 3);
    skinIndices.set(p.skinIndices, vCursor * 4);
    skinWeights.set(p.skinWeights, vCursor * 4);
    for (let i = 0; i < p.indices.length; i++) {
      indices[iCursor + i] = p.indices[i] + vCursor;
    }
    vCursor += pvCount;
    iCursor += p.indices.length;
  }

  const normals = computeVertexNormals(positions, indices);
  return {
    mesh: {
      positions,
      normals,
      uvs,
      colors,
      indices,
      bounds: computeMeshBounds(positions),
      partName: id,
    },
    skinIndices,
    skinWeights,
  };
}

export interface SliceEnvelope {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  rx: number;
  rz: number;
  /** Angular max radius bins (indexed by angle 0..2pi from +X toward +Z) */
  bins: Float32Array;
}

/**
 * Samples the horizontal cross-section envelope of the actual body mesh around height `y`,
 * optionally filtered by regionIds and/or X hemisphere so collars, belts, cuffs, skirts,
 * and boot shafts conform closely to all 8 body presets.
 */
export function sampleBodySlice(
  bodyMesh: MeshData,
  y: number,
  yTol: number,
  opts?: {
    regions?: readonly number[];
    minX?: number;
    maxX?: number;
    centerX?: number;
    centerZ?: number;
    angleBins?: number;
    fallbackRx?: number;
    fallbackRz?: number;
  }
): SliceEnvelope {
  const pos = bodyMesh.positions;
  const regs = bodyMesh.regionIds;
  const allowed = opts?.regions ? new Set(opts.regions) : null;
  const nBins = opts?.angleBins ?? 24;
  const bins = new Float32Array(nBins);

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let sumX = 0;
  let sumZ = 0;
  let count = 0;

  const matched: number[] = [];
  for (let v = 0; v < pos.length; v += 3) {
    const py = pos[v + 1];
    if (Math.abs(py - y) > yTol) continue;
    if (allowed && regs && !allowed.has(regs[v / 3])) continue;
    const px = pos[v];
    if (opts?.minX !== undefined && px < opts.minX) continue;
    if (opts?.maxX !== undefined && px > opts.maxX) continue;
    const pz = pos[v + 2];
    matched.push(px, pz);
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
    sumX += px;
    sumZ += pz;
    count++;
  }

  const fRx = opts?.fallbackRx ?? 0.14;
  const fRz = opts?.fallbackRz ?? 0.10;
  if (count < 4) {
    const cx = opts?.centerX ?? 0;
    const cz = opts?.centerZ ?? 0;
    for (let i = 0; i < nBins; i++) {
      const th = (i / nBins) * Math.PI * 2;
      const ex = Math.cos(th) * fRx;
      const ez = Math.sin(th) * fRz;
      bins[i] = Math.hypot(ex, ez);
    }
    return {
      minX: cx - fRx,
      maxX: cx + fRx,
      minZ: cz - fRz,
      maxZ: cz + fRz,
      centerX: cx,
      centerZ: cz,
      rx: fRx,
      rz: fRz,
      bins,
    };
  }

  const centerX = opts?.centerX ?? (minX + maxX) * 0.5;
  const centerZ = opts?.centerZ ?? (minZ + maxZ) * 0.5;
  const rx = Math.max(0.015, (maxX - minX) * 0.5);
  const rz = Math.max(0.015, (maxZ - minZ) * 0.5);

  for (let i = 0; i < matched.length; i += 2) {
    const dx = matched[i] - centerX;
    const dz = matched[i + 1] - centerZ;
    let th = Math.atan2(dz, dx);
    if (th < 0) th += Math.PI * 2;
    const bin = Math.min(nBins - 1, Math.floor((th / (Math.PI * 2)) * nBins));
    const r = Math.hypot(dx, dz);
    if (r > bins[bin]) bins[bin] = r;
  }

  // Fill empty bins smoothly using ellipse radius
  for (let i = 0; i < nBins; i++) {
    if (bins[i] <= 1e-4) {
      const th = (i / nBins) * Math.PI * 2;
      const prev = bins[(i - 1 + nBins) % nBins];
      const next = bins[(i + 1) % nBins];
      const neighbor = prev > 0 && next > 0 ? (prev + next) * 0.5 : Math.max(prev, next);
      bins[i] = neighbor > 0 ? neighbor : Math.hypot(Math.cos(th) * rx, Math.sin(th) * rz);
    }
  }
  // Light 3-tap circular smooth so rings stay crisp without sharp spikes
  const smoothed = new Float32Array(nBins);
  for (let i = 0; i < nBins; i++) {
    const a = bins[(i - 1 + nBins) % nBins];
    const b = bins[i];
    const c = bins[(i + 1) % nBins];
    smoothed[i] = a * 0.22 + b * 0.56 + c * 0.22;
  }

  return { minX, maxX, minZ, maxZ, centerX, centerZ, rx, rz, bins: smoothed };
}

export function sampleSliceRadius(slice: SliceEnvelope, theta: number): number {
  const n = slice.bins.length;
  let t = theta % (Math.PI * 2);
  if (t < 0) t += Math.PI * 2;
  const f = (t / (Math.PI * 2)) * n;
  const i0 = Math.floor(f) % n;
  const i1 = (i0 + 1) % n;
  const frac = f - Math.floor(f);
  return slice.bins[i0] * (1 - frac) + slice.bins[i1] * frac;
}

export interface LoftRingLayer {
  y: number;
  cx: number;
  cz: number;
  /** Function returning [x, y, z] for outer surface at angle theta (0..2pi). */
  sample: (theta: number) => {
    rx: number;
    rz: number;
    dy?: number;
    colorHex: string;
    shade?: number;
  };
  thickness: number;
  weights: (theta: number) => SkinWeightTuple;
}

/**
 * Builds a closed, solidified 3D lofted ring/skirt/collar/sleeve/boot-cuff
 * with outer wall, inner wall, top rim cap, and bottom rim cap.
 */
export function appendSolidLoft(
  part: GarmentGeometryPart,
  layers: readonly LoftRingLayer[],
  segments = 28
): void {
  if (layers.length < 2) return;
  const nRings = layers.length;
  const stride = segments + 1;
  const outerBase = part.positions.length / 3;

  const pushVert = (
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    rgb: [number, number, number],
    shade: number,
    sw: SkinWeightTuple
  ) => {
    part.positions.push(x, y, z);
    part.uvs.push(u, v);
    part.colors.push(
      clamp(rgb[0] * shade, 0, 1),
      clamp(rgb[1] * shade, 0, 1),
      clamp(rgb[2] * shade, 0, 1)
    );
    part.skinIndices.push(sw.indices[0], sw.indices[1], sw.indices[2], sw.indices[3]);
    part.skinWeights.push(sw.weights[0], sw.weights[1], sw.weights[2], sw.weights[3]);
  };

  // Outer surface
  for (let r = 0; r < nRings; r++) {
    const layer = layers[r];
    const vCoord = r / (nRings - 1);
    for (let s = 0; s <= segments; s++) {
      const uCoord = s / segments;
      const th = uCoord * Math.PI * 2;
      const pt = layer.sample(th);
      const rgb = hexToLinearRgb(pt.colorHex);
      const x = layer.cx + Math.cos(th) * pt.rx;
      const y = layer.y + (pt.dy ?? 0);
      const z = layer.cz + Math.sin(th) * pt.rz;
      pushVert(x, y, z, uCoord, vCoord, rgb, pt.shade ?? 1.0, layer.weights(th));
    }
  }

  // Inner surface (reversed winding so rims form a solid closed shell)
  const innerBase = part.positions.length / 3;
  for (let r = 0; r < nRings; r++) {
    const layer = layers[r];
    const vCoord = r / (nRings - 1);
    for (let s = 0; s <= segments; s++) {
      const uCoord = s / segments;
      const th = uCoord * Math.PI * 2;
      const pt = layer.sample(th);
      const rgb = hexToLinearRgb(pt.colorHex);
      const inRx = Math.max(0.008, pt.rx - layer.thickness);
      const inRz = Math.max(0.008, pt.rz - layer.thickness);
      const x = layer.cx + Math.cos(th) * inRx;
      const y = layer.y + (pt.dy ?? 0);
      const z = layer.cz + Math.sin(th) * inRz;
      pushVert(x, y, z, uCoord, vCoord, rgb, (pt.shade ?? 1.0) * 0.72, layer.weights(th));
    }
  }

  for (let r = 0; r < nRings - 1; r++) {
    for (let s = 0; s < segments; s++) {
      const a = outerBase + r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // Outer CCW outward
      part.indices.push(a, c, b, b, c, d);

      const ia = innerBase + r * stride + s;
      const ib = ia + 1;
      const ic = ia + stride;
      const id = ic + 1;
      // Inner reversed
      part.indices.push(ia, ib, ic, ib, id, ic);
    }
  }

  // Cap top & bottom rims cleanly
  for (let s = 0; s < segments; s++) {
    // Ring 0 rim
    const o0a = outerBase + s;
    const o0b = o0a + 1;
    const i0a = innerBase + s;
    const i0b = i0a + 1;
    part.indices.push(o0a, o0b, i0a, o0b, i0b, i0a);

    // Last ring rim
    const off = (nRings - 1) * stride;
    const o1a = outerBase + off + s;
    const o1b = o1a + 1;
    const i1a = innerBase + off + s;
    const i1b = i1a + 1;
    part.indices.push(o1a, i1a, o1b, o1b, i1a, i1b);
  }
}

/**
 * Adds a solid beveled 3D rectangular plate (buckles, clasps, pouches, badges, sole heel blocks).
 */
export function appendSolidBox(
  part: GarmentGeometryPart,
  opts: {
    center: [number, number, number];
    size: [number, number, number];
    colorHex: string;
    weights: SkinWeightTuple;
    rotX?: number;
    rotY?: number;
    rotZ?: number;
    shade?: number;
  }
): void {
  const [hx, hy, hz] = [opts.size[0] * 0.5, opts.size[1] * 0.5, opts.size[2] * 0.5];
  const rgb = hexToLinearRgb(opts.colorHex);
  const sh = opts.shade ?? 1.0;
  const rx = opts.rotX ?? 0;
  const ry = opts.rotY ?? 0;
  const rz = opts.rotZ ?? 0;
  const [cx, cy, cz] = opts.center;

  const transform = (lx: number, ly: number, lz: number): [number, number, number] => {
    // Rotate Z -> X -> Y
    const cz0 = Math.cos(rz), sz0 = Math.sin(rz);
    let x = lx * cz0 - ly * sz0;
    let y = lx * sz0 + ly * cz0;
    let z = lz;

    const cx0 = Math.cos(rx), sx0 = Math.sin(rx);
    const y2 = y * cx0 - z * sx0;
    const z2 = y * sx0 + z * cx0;
    y = y2;
    z = z2;

    const cy0 = Math.cos(ry), sy0 = Math.sin(ry);
    const x3 = x * cy0 + z * sy0;
    const z3 = -x * sy0 + z * cy0;
    return [cx + x3, cy + y, cz + z3];
  };

  const corners: [number, number, number][] = [
    transform(-hx, -hy, -hz), // 0
    transform(hx, -hy, -hz),  // 1
    transform(hx, hy, -hz),   // 2
    transform(-hx, hy, -hz),  // 3
    transform(-hx, -hy, hz),  // 4
    transform(hx, -hy, hz),   // 5
    transform(hx, hy, hz),    // 6
    transform(-hx, hy, hz),   // 7
  ];

  const faces: [number, number, number, number, number][] = [
    [4, 5, 6, 7, 1.06], // front
    [1, 0, 3, 2, 0.85], // back
    [5, 1, 2, 6, 0.94], // +X
    [0, 4, 7, 3, 0.94], // -X
    [7, 6, 2, 3, 1.10], // top
    [0, 1, 5, 4, 0.72], // bottom
  ];

  for (const [i0, i1, i2, i3, fShade] of faces) {
    const base = part.positions.length / 3;
    const quad = [corners[i0], corners[i1], corners[i2], corners[i3]];
    const fUvs: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (let k = 0; k < 4; k++) {
      part.positions.push(quad[k][0], quad[k][1], quad[k][2]);
      part.uvs.push(fUvs[k][0], fUvs[k][1]);
      part.colors.push(
        clamp(rgb[0] * sh * fShade, 0, 1),
        clamp(rgb[1] * sh * fShade, 0, 1),
        clamp(rgb[2] * sh * fShade, 0, 1)
      );
      part.skinIndices.push(
        opts.weights.indices[0],
        opts.weights.indices[1],
        opts.weights.indices[2],
        opts.weights.indices[3]
      );
      part.skinWeights.push(
        opts.weights.weights[0],
        opts.weights.weights[1],
        opts.weights.weights[2],
        opts.weights.weights[3]
      );
    }
    part.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/**
 * Adds a curved solid arched armor plate (layered shoulder pauldrons, knee cops/poleyns, tassets).
 */
export function appendCurvedShellPlate(
  part: GarmentGeometryPart,
  opts: {
    uSegs: number;
    vSegs: number;
    thickness: number;
    colorHex: string;
    trimHex: string;
    weights: SkinWeightTuple;
    samplePoint: (u: number, v: number) => {
      pos: [number, number, number];
      out: [number, number, number];
      isTrim?: number;
      shade?: number;
    };
  }
): void {
  const { uSegs, vSegs, thickness } = opts;
  const baseRgb = hexToLinearRgb(opts.colorHex);
  const trimRgb = hexToLinearRgb(opts.trimHex);
  const stride = uSegs + 1;
  const outerBase = part.positions.length / 3;

  const pushVert = (
    px: number,
    py: number,
    pz: number,
    u: number,
    v: number,
    trimT: number,
    shade: number
  ) => {
    part.positions.push(px, py, pz);
    part.uvs.push(u, v);
    const t = clamp(trimT, 0, 1);
    part.colors.push(
      clamp((baseRgb[0] * (1 - t) + trimRgb[0] * t) * shade, 0, 1),
      clamp((baseRgb[1] * (1 - t) + trimRgb[1] * t) * shade, 0, 1),
      clamp((baseRgb[2] * (1 - t) + trimRgb[2] * t) * shade, 0, 1)
    );
    part.skinIndices.push(
      opts.weights.indices[0],
      opts.weights.indices[1],
      opts.weights.indices[2],
      opts.weights.indices[3]
    );
    part.skinWeights.push(
      opts.weights.weights[0],
      opts.weights.weights[1],
      opts.weights.weights[2],
      opts.weights.weights[3]
    );
  };

  for (let vi = 0; vi <= vSegs; vi++) {
    const v = vi / vSegs;
    for (let ui = 0; ui <= uSegs; ui++) {
      const u = ui / uSegs;
      const pt = opts.samplePoint(u, v);
      const len = Math.hypot(pt.out[0], pt.out[1], pt.out[2]) || 1;
      const ox = pt.out[0] / len;
      const oy = pt.out[1] / len;
      const oz = pt.out[2] / len;
      pushVert(
        pt.pos[0] + ox * thickness,
        pt.pos[1] + oy * thickness,
        pt.pos[2] + oz * thickness,
        u,
        v,
        pt.isTrim ?? 0,
        pt.shade ?? 1.0
      );
    }
  }

  const innerBase = part.positions.length / 3;
  for (let vi = 0; vi <= vSegs; vi++) {
    const v = vi / vSegs;
    for (let ui = 0; ui <= uSegs; ui++) {
      const u = ui / uSegs;
      const pt = opts.samplePoint(u, v);
      pushVert(pt.pos[0], pt.pos[1], pt.pos[2], u, v, pt.isTrim ?? 0, (pt.shade ?? 1.0) * 0.72);
    }
  }

  for (let vi = 0; vi < vSegs; vi++) {
    for (let ui = 0; ui < uSegs; ui++) {
      const a = outerBase + vi * stride + ui;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      part.indices.push(a, b, c, b, d, c);

      const ia = innerBase + vi * stride + ui;
      const ib = ia + 1;
      const ic = ia + stride;
      const id = ic + 1;
      part.indices.push(ia, ic, ib, ib, ic, id);
    }
  }

  // Close perimeter edges
  for (let ui = 0; ui < uSegs; ui++) {
    const a = outerBase + ui;
    const ia = innerBase + ui;
    part.indices.push(a, ia, a + 1, a + 1, ia, ia + 1);

    const off = vSegs * stride;
    const b = outerBase + off + ui;
    const ib = innerBase + off + ui;
    part.indices.push(b, b + 1, ib, b + 1, ib + 1, ib);
  }
  for (let vi = 0; vi < vSegs; vi++) {
    const l = outerBase + vi * stride;
    const il = innerBase + vi * stride;
    part.indices.push(l, l + stride, il, l + stride, il + stride, il);

    const r = outerBase + vi * stride + uSegs;
    const ir = innerBase + vi * stride + uSegs;
    part.indices.push(r, ir, r + stride, r + stride, ir, ir + stride);
  }
}

/**
 * Adds a real draped cloth cape/mantle sheet hanging smoothly behind the shoulders and back,
 * anchored to chest/spine/pelvis so it moves naturally during Walk/Run/Idle animations.
 */
export function appendDrapedCloakSheet(
  part: GarmentGeometryPart,
  opts: {
    topY: number;
    bottomY: number;
    shoulderHalfW: number;
    bottomHalfW: number;
    backZAtTop: number;
    backZAtBottom: number;
    thickness: number;
    colorHex: string;
    trimHex: string;
    pleats: number;
    isLong: boolean;
  }
): void {
  const uSegs = 20;
  const vSegs = opts.isLong ? 12 : 7;

  appendCurvedShellPlate(part, {
    uSegs,
    vSegs,
    thickness: opts.thickness,
    colorHex: opts.colorHex,
    trimHex: opts.trimHex,
    weights: boneWeight('chest', opts.isLong ? 'pelvis' : 'spine', opts.isLong ? 0.35 : 0.2),
    samplePoint: (u, v) => {
      // u in [0..1] across back width (-1..1), v in [0..1] top -> bottom
      const s = u * 2 - 1;
      const halfW = opts.shoulderHalfW + (opts.bottomHalfW - opts.shoulderHalfW) * Math.pow(v, 0.85);
      const x = s * halfW;
      const y = opts.topY + (opts.bottomY - opts.topY) * v - Math.pow(Math.abs(s), 1.8) * (0.015 + v * 0.02);
      const drapeArc = (1 - s * s) * 0.022;
      const pleatWave = Math.sin(u * Math.PI * opts.pleats) * (0.008 + v * 0.022);
      const z =
        opts.backZAtTop +
        (opts.backZAtBottom - opts.backZAtTop) * Math.pow(v, 0.92) -
        drapeArc +
        pleatWave;
      const isEdge = Math.min(u, 1 - u) < 0.07 || v > 0.88;
      return {
        pos: [x, y, z],
        out: [s * 0.25, 0.04, -1.0],
        isTrim: isEdge ? 0.9 : 0,
        shade: 0.95 + Math.sin(u * Math.PI * opts.pleats) * 0.07 - v * 0.08,
      };
    },
  });
}

/**
 * Adds a tube/ring oriented around an arbitrary axis (for sleeves & cuffs along angled A-pose arms!).
 */
export function appendAngledCuffTube(
  part: GarmentGeometryPart,
  opts: {
    startCenter: [number, number, number];
    endCenter: [number, number, number];
    startRadius: number;
    endRadius: number;
    thickness: number;
    colorHex: string;
    trimHex: string;
    weights: SkinWeightTuple;
    segments?: number;
    rings?: number;
  }
): void {
  const segs = opts.segments ?? 20;
  const rings = opts.rings ?? 4;
  const baseRgb = hexToLinearRgb(opts.colorHex);
  const trimRgb = hexToLinearRgb(opts.trimHex);

  const ax = opts.endCenter[0] - opts.startCenter[0];
  const ay = opts.endCenter[1] - opts.startCenter[1];
  const az = opts.endCenter[2] - opts.startCenter[2];
  const aLen = Math.hypot(ax, ay, az) || 1;
  const tx = ax / aLen, ty = ay / aLen, tz = az / aLen;

  // Orthonormal frame (U, V) perpendicular to axis T
  const refX = Math.abs(tz) < 0.8 ? 0 : 1;
  const refZ = Math.abs(tz) < 0.8 ? 1 : 0;
  let ux = ty * refZ - tz * 0;
  let uy = tz * refX - tx * refZ;
  let uz = tx * 0 - ty * refX;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen; uy /= uLen; uz /= uLen;
  const vx = ty * uz - tz * uy;
  const vy = tz * ux - tx * uz;
  const vz = tx * uy - ty * ux;

  const stride = segs + 1;
  const outerBase = part.positions.length / 3;

  const pushVert = (
    px: number,
    py: number,
    pz: number,
    u: number,
    v: number,
    trimT: number,
    shade: number
  ) => {
    part.positions.push(px, py, pz);
    part.uvs.push(u, v);
    part.colors.push(
      clamp((baseRgb[0] * (1 - trimT) + trimRgb[0] * trimT) * shade, 0, 1),
      clamp((baseRgb[1] * (1 - trimT) + trimRgb[1] * trimT) * shade, 0, 1),
      clamp((baseRgb[2] * (1 - trimT) + trimRgb[2] * trimT) * shade, 0, 1)
    );
    part.skinIndices.push(
      opts.weights.indices[0],
      opts.weights.indices[1],
      opts.weights.indices[2],
      opts.weights.indices[3]
    );
    part.skinWeights.push(
      opts.weights.weights[0],
      opts.weights.weights[1],
      opts.weights.weights[2],
      opts.weights.weights[3]
    );
  };

  for (let r = 0; r <= rings; r++) {
    const f = r / rings;
    const cx = opts.startCenter[0] + ax * f;
    const cy = opts.startCenter[1] + ay * f;
    const cz = opts.startCenter[2] + az * f;
    const rad = opts.startRadius + (opts.endRadius - opts.startRadius) * f;
    const trimBand = f > 0.8 || f < 0.14 ? 0.9 : 0;
    for (let s = 0; s <= segs; s++) {
      const th = (s / segs) * Math.PI * 2;
      const co = Math.cos(th), si = Math.sin(th);
      const nx = ux * co + vx * si;
      const ny = uy * co + vy * si;
      const nz = uz * co + vz * si;
      pushVert(cx + nx * (rad + opts.thickness), cy + ny * (rad + opts.thickness), cz + nz * (rad + opts.thickness), s / segs, f, trimBand, 1.0);
    }
  }

  const innerBase = part.positions.length / 3;
  for (let r = 0; r <= rings; r++) {
    const f = r / rings;
    const cx = opts.startCenter[0] + ax * f;
    const cy = opts.startCenter[1] + ay * f;
    const cz = opts.startCenter[2] + az * f;
    const rad = Math.max(0.01, opts.startRadius + (opts.endRadius - opts.startRadius) * f);
    for (let s = 0; s <= segs; s++) {
      const th = (s / segs) * Math.PI * 2;
      const co = Math.cos(th), si = Math.sin(th);
      const nx = ux * co + vx * si;
      const ny = uy * co + vy * si;
      const nz = uz * co + vz * si;
      pushVert(cx + nx * rad, cy + ny * rad, cz + nz * rad, s / segs, f, 0, 0.72);
    }
  }

  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = outerBase + r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      part.indices.push(a, c, b, b, c, d);

      const ia = innerBase + r * stride + s;
      const ib = ia + 1;
      const ic = ia + stride;
      const id = ic + 1;
      part.indices.push(ia, ib, ic, ib, id, ic);
    }
  }

  for (let s = 0; s < segs; s++) {
    const o0a = outerBase + s;
    const i0a = innerBase + s;
    part.indices.push(o0a, o0a + 1, i0a, o0a + 1, i0a + 1, i0a);

    const off = rings * stride;
    const o1a = outerBase + off + s;
    const i1a = innerBase + off + s;
    part.indices.push(o1a, i1a, o1a + 1, o1a + 1, i1a, i1a + 1);
  }
}
