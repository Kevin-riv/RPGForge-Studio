import * as THREE from 'three';
import { clamp } from '../../geometry/math';
import { QuadMeshData } from '../../geometry/quadMesh';
import { EarParams, EarStyleId, NoseParams, SUBTAG_NOSE } from './params';

/**
 * Shared analytical 3D SDF primitives, C1 Catmull-Rom spline chains, and sculpted
 * anatomical Nose & Ear generators derived from `anatomical_3d_sculpt_nose_ears_only`.
 *
 * - Nose SDF evaluates sleek beveled nasal dorsum with radix dip & supratip break,
 *   paired-dome lobule, continuous C-shaped alar wings (zero cheek gouges),
 *   gull-wing columella, and smooth C1 teardrop nostril tunnels.
 * - Ear SDF + Surface Nets extractor produces a watertight, anatomical external ear
 *   with helix crus dividing cymba/cavum concha, Y-bifurcated antihelix crura,
 *   deep scaphoid trough & triangular fossa, tragus/antitragus & intertragic notch,
 *   exact SDF gradient normals, and 5-probe volumetric clay/skin ambient occlusion.
 */

export interface SplineSegment {
  ax: number;
  ay: number;
  az: number;
  bax: number;
  bay: number;
  baz: number;
  invBaLenSq: number;
  r1: number;
  dr: number;
}

export interface NoseRefSdfParams {
  bridgeHeight: number; // [0..1], default 0.5
  widthScale: number; // multiplier around 1.0
  projScale: number; // multiplier around 1.0
  tipTilt: number; // [-0.4..+0.4] HTML unit tilt around 0
  nostrilDepth: number; // [0..1], default 0.75
  /** Softens internal tunnel transition for finite-resolution pure-quad meshes. */
  quadSafe?: boolean;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-8) return x >= edge1 ? 1.0 : 0.0;
  const t = clamp((x - edge0) / denom, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

/** Polynomial smooth minimum (organic clay union) */
export function smin(a: number, b: number, k: number): number {
  const kk = k > 1e-6 ? k : 1e-6;
  const h = Math.max(kk - Math.abs(a - b), 0.0) / kk;
  return Math.min(a, b) - h * h * kk * 0.25;
}

/** Polynomial smooth maximum (smooth intersection / clipping) */
export function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

/** Smooth subtraction: carves volume b out of volume a */
export function ssub(a: number, b: number, k: number): number {
  return smax(a, -b, k);
}

/** Smooth gradient-preserving ellipsoid SDF */
export function sdEllipsoid(
  px: number,
  py: number,
  pz: number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number
): number {
  const x = px - cx;
  const y = py - cy;
  const z = pz - cz;
  const qx = x / rx;
  const qy = y / ry;
  const qz = z / rz;
  const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const qx2 = qx / rx;
  const qy2 = qy / ry;
  const qz2 = qz / rz;
  const k1 = Math.sqrt(qx2 * qx2 + qy2 * qy2 + qz2 * qz2);
  return (k0 * (k0 - 1.0)) / (k1 > 1e-6 ? k1 : 1e-6);
}

/** Tapered capsule SDF between points A (radius r1) and B (radius r2) */
export function sdTaperedCapsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r1: number,
  r2: number
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const baLenSq = bax * bax + bay * bay + baz * baz;
  let h = baLenSq > 1e-10 ? (pax * bax + pay * bay + paz * baz) / baLenSq : 0.0;
  if (h < 0.0) h = 0.0;
  else if (h > 1.0) h = 1.0;
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  const r = r1 + (r2 - r1) * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

/** Subdivides 4D [x, y, z, r] control points via C1 Catmull-Rom into fast capsule segments */
export function buildSmoothSplineSegments(
  ctrlPts: ReadonlyArray<readonly [number, number, number, number]>,
  subSteps = 3
): SplineSegment[] {
  const n = ctrlPts.length;
  const samples: Array<[number, number, number, number]> = [];

  function getPt(idx: number): readonly [number, number, number, number] {
    if (idx < 0) {
      const a = ctrlPts[0];
      const b = ctrlPts[1];
      return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2], a[3]];
    }
    if (idx >= n) {
      const a = ctrlPts[n - 1];
      const b = ctrlPts[n - 2];
      return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2], a[3]];
    }
    return ctrlPts[idx];
  }

  for (let i = 0; i < n - 1; i++) {
    const p0 = getPt(i - 1);
    const p1 = getPt(i);
    const p2 = getPt(i + 1);
    const p3 = getPt(i + 2);

    for (let s = 0; s < subSteps; s++) {
      if (i > 0 && s === 0) continue;
      const t = s / subSteps;
      const t2 = t * t;
      const t3 = t2 * t;
      const out: [number, number, number, number] = [0, 0, 0, 0];
      for (let c = 0; c < 4; c++) {
        out[c] =
          0.5 *
          (2.0 * p1[c] +
            (-p0[c] + p2[c]) * t +
            (2.0 * p0[c] - 5.0 * p1[c] + 4.0 * p2[c] - p3[c]) * t2 +
            (-p0[c] + 3.0 * p1[c] - 3.0 * p2[c] + p3[c]) * t3);
      }
      out[3] = Math.max(0.01, out[3]);
      samples.push(out);
    }
  }
  const last = ctrlPts[n - 1];
  samples.push([last[0], last[1], last[2], last[3]]);

  const segs: SplineSegment[] = [];
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const bax = b[0] - a[0];
    const bay = b[1] - a[1];
    const baz = b[2] - a[2];
    const baLenSq = bax * bax + bay * bay + baz * baz;
    segs.push({
      ax: a[0],
      ay: a[1],
      az: a[2],
      bax,
      bay,
      baz,
      invBaLenSq: baLenSq > 1e-10 ? 1.0 / baLenSq : 0.0,
      r1: a[3],
      dr: b[3] - a[3],
    });
  }
  return segs;
}

/** Evaluates the minimum distance to a smooth subdivided capsule spline chain */
export function evalSplineChain(
  px: number,
  py: number,
  pz: number,
  segs: readonly SplineSegment[]
): number {
  let minD = 1e9;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const pax = px - s.ax;
    const pay = py - s.ay;
    const paz = pz - s.az;
    let h = (pax * s.bax + pay * s.bay + paz * s.baz) * s.invBaLenSq;
    if (h < 0.0) h = 0.0;
    else if (h > 1.0) h = 1.0;
    const dx = pax - s.bax * h;
    const dy = pay - s.bay * h;
    const dz = paz - s.baz * h;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - (s.r1 + s.dr * h);
    if (d < minD) minD = d;
  }
  return minD;
}

// ============================================================================
// 1. REFERENCE-MATCHED ANALYTICAL NOSE SDF
// ============================================================================
// Canonical unit space: Subnasale at facial plane (0, 0, 0)
//   y: 0 (subnasale) -> ~3.05 (radix) -> 3.45 (glabella fade)
//   x: |x| <= 1.20 (alar wing breadth)
//   z: 0 (facial plane) -> ~2.14 (nasal tip)

const NOSE_NOSTRIL_SEGS = buildSmoothSplineSegments(
  [
    [0.24, 0.05, 1.36, 0.075], // Anterior teardrop apex tucked cleanly under tip
    [0.44, -0.02, 1.00, 0.155], // Smooth central underside aperture
    [0.49, 0.16, 0.76, 0.165], // Continuous upward bend into inner vestibule
    [0.43, 0.66, 0.66, 0.135], // Blind inner nasal vault
  ],
  4
);

const NOSE_NOSTRIL_SEGS_QUAD = buildSmoothSplineSegments(
  [
    [0.33, 0.07, 1.18, 0.068],
    [0.45, 0.08, 0.92, 0.108],
    [0.47, 0.20, 0.80, 0.102],
    [0.43, 0.34, 0.76, 0.082],
  ],
  3
);

/**
 * Evaluates the anatomical sculpted nose SDF in canonical reference coordinates
 * (`(0,0,0)` = subnasale on anterior face plane, `y ≈ 3.05` = radix).
 */
export function evalReferenceNoseUnitSdf(
  xIn: number,
  yIn: number,
  zIn: number,
  params: NoseRefSdfParams
): number {
  const ax = Math.abs(xIn) / Math.max(0.65, params.widthScale);
  const y = yIn;
  const z = zIn / Math.max(0.65, params.projScale);

  // Fast outer bounding cull
  const bdx = ax - 0.25;
  const bdy = y - 1.68;
  const bdz = z - 0.85;
  const rough = Math.sqrt(bdx * bdx + bdy * bdy + bdz * bdz) - 2.85;
  if (rough > 0.55) return rough;

  // 1. Sleek Unified Analytical Nasal Pyramid
  const yc = clamp(y, 0.30, 3.55);
  const tSlope = (yc - 0.56) / 2.44;
  let zBridge = 2.02 - 1.36 * tSlope;
  // Soft concave radix dip between the eyes
  const dRad = (yc - 2.94) / 0.68;
  zBridge -= 0.13 * Math.exp(-dRad * dRad);
  // Delicate supratip micro-dip right above the rounded tip lobule
  const dSup = (yc - 1.12) / 0.32;
  zBridge -= 0.04 * Math.exp(-dSup * dSup);
  // Parametric bridge height modulation along upper-mid dorsum
  const bridgeMask = smoothstep(0.65, 2.35, yc) * (1.0 - smoothstep(2.75, 3.48, yc));
  zBridge += (params.bridgeHeight - 0.5) * 0.34 * bridgeMask;
  // Smooth curve-back at upper glabella
  zBridge -= 0.42 * smoothstep(3.10, 3.60, yc);

  // Sleek anatomical nasal width envelope (narrower mid-bridge tapering cleanly above C-alae)
  const qSafe = Boolean(params.quadSafe);
  const tW = clamp((yc - 0.48) / 2.65, 0.0, 1.0);
  const wBase = qSafe
    ? 0.86 - 0.28 * smoothstep(0.0, 0.74, tW) + 0.10 * smoothstep(0.74, 1.0, tW)
    : 0.96 - 0.34 * smoothstep(0.0, 0.78, tW) + 0.08 * smoothstep(0.78, 1.0, tW);

  const u = ax / wBase;
  const zSurf = zBridge * Math.exp(-1.48 * Math.pow(u, 1.85)) - 0.24 * u * u;
  const dPyramid = (z - zSurf) * 0.58;

  const dTopCap = (y - 3.44) * 0.85 + Math.max(0.0, z - 0.35) * 0.30;
  const dBotCap = (0.36 - y) * 0.82 - Math.max(0.0, 1.30 - z) * 0.16;
  let d = smax(dPyramid, smax(dTopCap, dBotCap, 0.36), 0.32);

  // 2. Soft Cohesive Nasal Tip Lobule (paired-dome rounded tip + tilt adjustment)
  const tipShiftY = params.tipTilt * 0.24;
  const tipShiftZ = params.tipTilt * 0.06;
  const dTipMain = sdEllipsoid(
    ax,
    y,
    z,
    0.0,
    0.54 + tipShiftY,
    1.62 + tipShiftZ,
    0.52,
    0.44,
    0.54
  );
  const dTipDomes = sdEllipsoid(
    ax,
    y,
    z,
    0.16,
    0.56 + tipShiftY,
    1.70 + tipShiftZ,
    0.36,
    0.34,
    0.42
  );
  const dTip = smin(dTipMain, dTipDomes, params.quadSafe ? 0.29 : 0.26);
  d = smin(d, dTip, params.quadSafe ? 0.38 : 0.34);

  // 3. Plump Continuous Alae (natural alar-facial groove via tight organic union)
  const dAlaMain = sdEllipsoid(
    ax,
    y,
    z,
    qSafe ? 0.81 : 0.78,
    qSafe ? 0.35 : 0.34,
    qSafe ? 0.82 : 0.78,
    qSafe ? 0.43 : 0.40,
    qSafe ? 0.36 : 0.33,
    qSafe ? 0.52 : 0.48
  );
  const dAlaArch = sdTaperedCapsule(
    ax,
    y,
    z,
    0.42,
    0.44 + tipShiftY * 0.3,
    1.52,
    qSafe ? 0.95 : 0.92,
    0.31,
    qSafe ? 0.77 : 0.74,
    qSafe ? 0.26 : 0.24,
    qSafe ? 0.28 : 0.26
  );
  const dAlaReturn = sdTaperedCapsule(
    ax,
    y,
    z,
    qSafe ? 0.95 : 0.92,
    0.31,
    qSafe ? 0.77 : 0.74,
    0.74,
    0.12,
    0.38,
    qSafe ? 0.26 : 0.25,
    0.22
  );
  const dAlaSill = sdTaperedCapsule(ax, y, z, 0.74, 0.12, 0.38, 0.20, 0.05, 0.42, 0.21, 0.20);
  const dAla = smin(
    smin(dAlaMain, dAlaArch, qSafe ? 0.25 : 0.22),
    smin(dAlaReturn, dAlaSill, 0.22),
    qSafe ? 0.24 : 0.20
  );
  d = smin(d, dAla, qSafe ? 0.20 : 0.13);

  // 4. Delicate Gull-Wing Columella & Infratip (~103 deg nasolabial angle)
  const dInfratip = sdTaperedCapsule(
    ax,
    y,
    z,
    0.0,
    (qSafe ? 0.36 : 0.38) + tipShiftY * 0.65,
    (qSafe ? 1.72 : 1.76) + tipShiftZ,
    0.0,
    (qSafe ? 0.08 : 0.09) + tipShiftY * 0.2,
    qSafe ? 1.02 : 1.16,
    0.27,
    0.21
  );
  const dColumella = sdTaperedCapsule(
    ax,
    y,
    z,
    0.0,
    (qSafe ? 0.08 : 0.09) + tipShiftY * 0.2,
    qSafe ? 1.02 : 1.16,
    0.0,
    qSafe ? -0.02 : 0.02,
    qSafe ? 0.26 : 0.32,
    0.21,
    qSafe ? 0.23 : 0.25
  );
  const dCol = smin(dInfratip, dColumella, qSafe ? 0.24 : 0.20);
  d = smin(d, dCol, qSafe ? 0.28 : 0.22);

  // 5. Continuous Teardrop 3D Nostrils
  const nosDepth = clamp(params.nostrilDepth, 0.25, 1.0);
  const nostrilSegs = qSafe ? NOSE_NOSTRIL_SEGS_QUAD : NOSE_NOSTRIL_SEGS;
  const dNostrilTube = evalSplineChain(ax, y, z, nostrilSegs) + (1.0 - nosDepth) * 0.065;
  const dNostrilMouth = sdTaperedCapsule(
    ax,
    y,
    z,
    qSafe ? 0.32 : 0.27,
    qSafe ? 0.01 : -0.05,
    qSafe ? 1.18 : 1.28,
    0.47,
    qSafe ? -0.03 : -0.12,
    0.84,
    (qSafe ? 0.070 : 0.075) * (0.7 + 0.3 * nosDepth),
    (qSafe ? 0.112 : 0.145) * (0.7 + 0.3 * nosDepth)
  );
  const dNostril = smin(dNostrilTube, dNostrilMouth, qSafe ? 0.15 : 0.12);
  d = ssub(d, dNostril, qSafe ? 0.16 : 0.065);

  return d * 0.92;
}

/**
 * Projects subdivided pure-quad `SUBTAG_NOSE` vertices smoothly onto the analytical
 * sculpted nose SDF while anchoring the nasal base flush against the host mesh's
 * peri-nasal cheek/glabella/philtrum perimeter.
 */
export function sculptQuadNoseToRefSdf(args: {
  mesh: QuadMeshData;
  nose: NoseParams;
  sexBlend: number;
  headH: number;
  yChin: number;
  sH: number;
  strength: number; // 0..1 (combined refHead * (1 - headStrength) weighting)
}): void {
  const { mesh, nose, sexBlend, headH, yChin, sH, strength } = args;
  if (strength <= 0.01) return;

  const pos = mesh.positions;
  const subTags = mesh.subTags;
  const quads = mesh.quads;
  const vCount = pos.length / 3;

  // Build local adjacency on SUBTAG_NOSE & 1-ring peri-nasal border
  const noseList: number[] = [];
  const isNose = new Uint8Array(vCount);
  for (let i = 0; i < vCount; i++) {
    if (subTags[i] === SUBTAG_NOSE) {
      isNose[i] = 1;
      noseList.push(i);
    }
  }
  if (noseList.length < 12) return;

  const adj: number[][] = Array.from({ length: vCount }, () => []);
  for (let q = 0; q < quads.length; q += 4) {
    const a = quads[q];
    const b = quads[q + 1];
    const c = quads[q + 2];
    const d = quads[q + 3];
    if (isNose[a] || isNose[b] || isNose[c] || isNose[d]) {
      adj[a].push(b, d);
      adj[b].push(a, c);
      adj[c].push(b, d);
      adj[d].push(c, a);
    }
  }

  // BFS border distance inside SUBTAG_NOSE from non-nose boundary ring (0 = non-nose, 1 = seam-adjacent, 2 = transition, 3+ = core)
  const hopDist = new Uint8Array(vCount);
  const queue: number[] = [];
  for (let idx = 0; idx < noseList.length; idx++) {
    const v = noseList[idx];
    const nbs = adj[v];
    let touchesOutside = false;
    for (let j = 0; j < nbs.length; j++) {
      if (!isNose[nbs[j]]) {
        touchesOutside = true;
        break;
      }
    }
    if (touchesOutside) {
      hopDist[v] = 1;
      queue.push(v);
    }
  }
  for (let qHead = 0; qHead < queue.length; qHead++) {
    const v = queue[qHead];
    const nextD = hopDist[v] + 1;
    if (nextD > 3) continue;
    const nbs = adj[v];
    for (let j = 0; j < nbs.length; j++) {
      const nb = nbs[j];
      if (isNose[nb] && hopDist[nb] === 0) {
        hopDist[nb] = nextD;
        queue.push(nb);
      }
    }
  }

  // Sample actual 3D host-face contour from non-nose peri-nasal perimeter vertices
  // across lower alar/philtrum, mid-bridge cheek, and upper radix/glabella bands
  const subnasaleY = yChin + headH * (0.398 - 0.012 * (nose.length - 0.5));
  const radixY = yChin + headH * (0.562 + 0.010 * (nose.length - 0.5));
  const lowCutY = subnasaleY + (radixY - subnasaleY) * 0.32;
  const highCutY = subnasaleY + (radixY - subnasaleY) * 0.72;

  const seamOutsideSet = new Set<number>();
  const bandSum = [0, 0, 0];
  const bandCnt = [0, 0, 0];
  let radMidZSum = 0;
  let radMidZCnt = 0;
  for (let idx = 0; idx < noseList.length; idx++) {
    const v = noseList[idx];
    if (hopDist[v] !== 1) continue;
    const nbs = adj[v];
    for (let j = 0; j < nbs.length; j++) {
      const nb = nbs[j];
      if (isNose[nb] || seamOutsideSet.has(nb)) continue;
      seamOutsideSet.add(nb);
      const nbx = Math.abs(pos[nb * 3]);
      const nby = pos[nb * 3 + 1];
      const nbz = pos[nb * 3 + 2];
      // Compensate gently for medial orbital hollow at mid-upper corners so bridge doesn't sink
      const correctedZ = nbz + (nby > lowCutY ? Math.min(0.005 * sH, nbx * 0.32) : 0);
      const band = nby < lowCutY ? 0 : nby < highCutY ? 1 : 2;
      bandSum[band] += correctedZ;
      bandCnt[band]++;
      if (nby >= highCutY && nbx < 0.0045 * sH) {
        radMidZSum += nbz;
        radMidZCnt++;
      }
    }
  }
  const zFaceSub = bandCnt[0] > 0 ? bandSum[0] / bandCnt[0] : 0.088 * sH;
  const zFaceMid = bandCnt[1] > 0 ? bandSum[1] / bandCnt[1] : zFaceSub - 0.003 * sH;
  const zFaceRad =
    radMidZCnt > 0
      ? radMidZSum / radMidZCnt
      : bandCnt[2] > 0
        ? bandSum[2] / bandCnt[2]
        : zFaceSub - 0.006 * sH;

  // Map meters <-> canonical nose units
  const spanY = Math.max(0.032 * sH, radixY - subnasaleY);
  const scaleY = spanY / 3.05;
  const scaleX = scaleY * 0.96 * (0.84 + 0.32 * nose.width) * (1.05 - 0.07 * sexBlend);
  const scaleZ = scaleY * 0.78 * (0.74 + 0.60 * nose.projection) * (1.06 - 0.06 * sexBlend);

  const sdfParams: NoseRefSdfParams = {
    bridgeHeight: nose.bridgeHeight,
    widthScale: 1.0,
    projScale: 1.0,
    tipTilt: (nose.tipTilt - 0.5) * 0.34 + 0.04 * sexBlend,
    nostrilDepth: 0.76,
    quadSafe: true,
  };

  // Smooth C1 backing reference matching 3D peri-nasal face curvature (subnasale -> mid -> radix + cheek slope)
  const zFaceAtUnit = (nx: number, ny: number): number => {
    const t = clamp(ny / 3.05, 0.0, 1.0);
    const zCenter =
      t < 0.5
        ? zFaceSub + (zFaceMid - zFaceSub) * smoothstep(0.0, 0.5, t)
        : zFaceMid + (zFaceRad - zFaceMid) * smoothstep(0.5, 1.0, t);
    const cheekCurve = 0.0014 * sH * nx * nx;
    return zCenter - (0.0005 + 0.0009 * t) * sH - cheekCurve;
  };

  const evalMeterSdf = (mx: number, my: number, mz: number): number => {
    const nx = mx / scaleX;
    const ny = (my - subnasaleY) / scaleY;
    const nz = (mz - zFaceAtUnit(nx, ny)) / scaleZ;
    return evalReferenceNoseUnitSdf(nx, ny, nz, sdfParams) * scaleZ;
  };

  // Precompute local quad normals & minimum edge lengths on SUBTAG_NOSE to prevent alar wall punch-through
  const preNormals = new Float32Array(vCount * 3);
  const minEdgeLen = new Float32Array(vCount);
  minEdgeLen.fill(0.01 * sH);
  for (let q = 0; q < quads.length; q += 4) {
    const qa = quads[q];
    const qb = quads[q + 1];
    const qc = quads[q + 2];
    const qd = quads[q + 3];
    if (!isNose[qa] && !isNose[qb] && !isNose[qc] && !isNose[qd]) continue;
    const vs = [qa, qb, qc, qd];
    for (let k = 0; k < 4; k++) {
      const a = vs[k];
      const b = vs[(k + 1) & 3];
      const el = Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
      if (el < minEdgeLen[a]) minEdgeLen[a] = el;
      if (el < minEdgeLen[b]) minEdgeLen[b] = el;
    }
    const ux = pos[qc * 3] - pos[qa * 3];
    const uy = pos[qc * 3 + 1] - pos[qa * 3 + 1];
    const uz = pos[qc * 3 + 2] - pos[qa * 3 + 2];
    const vx = pos[qd * 3] - pos[qb * 3];
    const vy = pos[qd * 3 + 1] - pos[qb * 3 + 1];
    const vz = pos[qd * 3 + 2] - pos[qb * 3 + 2];
    const fnx = uy * vz - uz * vy;
    const fny = uz * vx - ux * vz;
    const fnz = ux * vy - uy * vx;
    for (const v of vs) {
      preNormals[v * 3] += fnx;
      preNormals[v * 3 + 1] += fny;
      preNormals[v * 3 + 2] += fnz;
    }
  }
  for (let idx = 0; idx < noseList.length; idx++) {
    const v = noseList[idx];
    const l = Math.hypot(preNormals[v * 3], preNormals[v * 3 + 1], preNormals[v * 3 + 2]) || 1;
    preNormals[v * 3] /= l;
    preNormals[v * 3 + 1] /= l;
    preNormals[v * 3 + 2] /= l;
  }

  const projectNoseVertex = (
    px0: number,
    py0: number,
    pz0: number,
    iters: number,
    maxStep: number,
    refN?: readonly [number, number, number]
  ): [number, number, number] => {
    let px = px0;
    let py = py0;
    let pz = pz0;
    const h = 0.00026 * sH;
    const minUndersideY = subnasaleY - 0.0014 * sH;
    for (let it = 0; it < iters; it++) {
      const d = evalMeterSdf(px, py, pz);
      if (Math.abs(d) < 0.00008 * sH) break;
      const gx = evalMeterSdf(px + h, py, pz) - evalMeterSdf(px - h, py, pz);
      const gy = evalMeterSdf(px, py + h, pz) - evalMeterSdf(px, py - h, pz);
      const gz = evalMeterSdf(px, py, pz + h) - evalMeterSdf(px, py, pz - h);
      const gLen = Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-8;
      const nx = gx / gLen;
      const ny = gy / gLen;
      const nz = gz / gLen;
      if (refN) {
        const align = refN[0] * nx + refN[1] * ny + refN[2] * nz;
        if (align < 0.12 && Math.abs(d) > 0.0018 * sH) break;
      }
      const step = clamp(d * 0.72, -maxStep, maxStep);
      px -= nx * step;
      py = Math.max(minUndersideY, py - ny * step);
      pz -= nz * step;
    }
    return [px, py, pz];
  };

  // Preserve original positions for smooth border blending
  const origNose = new Float32Array(noseList.length * 3);
  for (let idx = 0; idx < noseList.length; idx++) {
    const v = noseList[idx];
    origNose[idx * 3] = pos[v * 3];
    origNose[idx * 3 + 1] = pos[v * 3 + 1];
    origNose[idx * 3 + 2] = pos[v * 3 + 2];
  }

  // Pass 1: Guarded projection onto analytical nose SDF while keeping hop 1 flush to host seam
  const refVec: [number, number, number] = [0, 0, 1];
  for (let idx = 0; idx < noseList.length; idx++) {
    const v = noseList[idx];
    const hd = hopDist[v];
    const oy = origNose[idx * 3 + 1];
    const hop1W = oy < lowCutY ? 0.28 : 0.14;
    const hopW = hd === 1 ? hop1W : hd === 2 ? 0.78 : 1.0;
    const w = strength * hopW;
    const ox = origNose[idx * 3];
    const oz = origNose[idx * 3 + 2];
    const stepCap = Math.min(0.0028 * sH, Math.max(0.0009 * sH, minEdgeLen[v] * 0.48));
    refVec[0] = preNormals[v * 3];
    refVec[1] = preNormals[v * 3 + 1];
    refVec[2] = preNormals[v * 3 + 2];
    const [tx, ty, tz] = projectNoseVertex(ox, oy, oz, 6, stepCap, refVec);
    pos[v * 3] = Math.abs(ox) < 1e-5 ? 0 : ox + (tx - ox) * w;
    pos[v * 3 + 1] = oy + (ty - oy) * w;
    pos[v * 3 + 2] = oz + (tz - oz) * w;
  }

  // Pass 2: 4-pass tangent-plane Laplacian relaxation + guarded damped re-snap
  const hG = 0.0003 * sH;
  for (let relax = 0; relax < 4; relax++) {
    const snap = Float32Array.from(pos);
    for (let idx = 0; idx < noseList.length; idx++) {
      const v = noseList[idx];
      if (hopDist[v] === 1) continue;
      const nbs = adj[v];
      if (nbs.length === 0) continue;
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        ax += snap[nb * 3];
        ay += snap[nb * 3 + 1];
        az += snap[nb * 3 + 2];
      }
      const inv = 1.0 / nbs.length;
      const px = snap[v * 3];
      const py = snap[v * 3 + 1];
      const pz = snap[v * 3 + 2];
      const dx = ax * inv - px;
      const dy = ay * inv - py;
      const dz = az * inv - pz;

      const gx = evalMeterSdf(px + hG, py, pz) - evalMeterSdf(px - hG, py, pz);
      const gy = evalMeterSdf(px, py + hG, pz) - evalMeterSdf(px, py - hG, pz);
      const gz = evalMeterSdf(px, py, pz + hG) - evalMeterSdf(px, py, pz - hG);
      const gLen = Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-8;
      const nx = gx / gLen;
      const ny = gy / gLen;
      const nz = gz / gLen;
      const dotN = dx * nx + dy * ny + dz * nz;

      const rw = (hopDist[v] === 2 ? 0.24 : 0.32) * strength;
      const rx = px + (dx - dotN * nx) * rw;
      const ry = py + (dy - dotN * ny) * rw;
      const rz = pz + (dz - dotN * nz) * rw;

      refVec[0] = preNormals[v * 3];
      refVec[1] = preNormals[v * 3 + 1];
      refVec[2] = preNormals[v * 3 + 2];
      const [fx, fy, fz] = projectNoseVertex(rx, ry, rz, 2, Math.min(0.0018 * sH, minEdgeLen[v] * 0.42), refVec);
      const hopW = hopDist[v] === 2 ? 0.78 : 1.0;
      pos[v * 3] = Math.abs(origNose[idx * 3]) < 1e-5 ? 0 : rx + (fx - rx) * hopW * strength;
      pos[v * 3 + 1] = ry + (fy - ry) * hopW * strength;
      pos[v * 3 + 2] = rz + (fz - rz) * hopW * strength;
    }
  }

  // Pass 2.5: Localized anti-fold relaxation strictly targeting acute quad folds (>52 deg) inside SUBTAG_NOSE
  const noseQuads: number[] = [];
  for (let q = 0; q < quads.length; q += 4) {
    if (isNose[quads[q]] || isNose[quads[q + 1]] || isNose[quads[q + 2]] || isNose[quads[q + 3]]) {
      noseQuads.push(q);
    }
  }
  const fNormals = new Float32Array(noseQuads.length * 3);
  const eMap = new Map<number, [number, number]>();
  for (let fi = 0; fi < noseQuads.length; fi++) {
    const q = noseQuads[fi];
    const vs = [quads[q], quads[q + 1], quads[q + 2], quads[q + 3]];
    for (let k = 0; k < 4; k++) {
      const a = vs[k];
      const b = vs[(k + 1) & 3];
      if (!isNose[a] && !isNose[b]) continue;
      const key = a < b ? a * vCount + b : b * vCount + a;
      const pair = eMap.get(key);
      if (pair) pair[1] = fi;
      else eMap.set(key, [fi, -1]);
    }
  }
  const foldW = new Float32Array(vCount);
  for (let pass = 0; pass < 6; pass++) {
    for (let fi = 0; fi < noseQuads.length; fi++) {
      const q = noseQuads[fi];
      const a = quads[q] * 3;
      const b = quads[q + 1] * 3;
      const c = quads[q + 2] * 3;
      const d = quads[q + 3] * 3;
      const ux = pos[c] - pos[a];
      const uy = pos[c + 1] - pos[a + 1];
      const uz = pos[c + 2] - pos[a + 2];
      const vx = pos[d] - pos[b];
      const vy = pos[d + 1] - pos[b + 1];
      const vz = pos[d + 2] - pos[b + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      fNormals[fi * 3] = nx / len;
      fNormals[fi * 3 + 1] = ny / len;
      fNormals[fi * 3 + 2] = nz / len;
    }
    foldW.fill(0);
    let anyFold = false;
    for (const [key, pair] of eMap) {
      if (pair[1] < 0) continue;
      const f0 = pair[0];
      const f1 = pair[1];
      const dot =
        fNormals[f0 * 3] * fNormals[f1 * 3] +
        fNormals[f0 * 3 + 1] * fNormals[f1 * 3 + 1] +
        fNormals[f0 * 3 + 2] * fNormals[f1 * 3 + 2];
      if (dot >= 0.65) continue; // ~49.5 deg
      anyFold = true;
      const a = Math.floor(key / vCount);
      const b = key - a * vCount;
      const wE = (0.28 + 0.30 * clamp((0.65 - dot) / 0.85, 0.15, 1.0)) * strength;
      if (isNose[a] && foldW[a] < wE) foldW[a] = wE;
      if (isNose[b] && foldW[b] < wE) foldW[b] = wE;
    }
    if (!anyFold) break;
    const snapF = Float32Array.from(pos);
    for (let idx = 0; idx < noseList.length; idx++) {
      const v = noseList[idx];
      const fw = foldW[v];
      if (fw <= 0) continue;
      const nbs = adj[v];
      if (nbs.length === 0) continue;
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        ax += snapF[nb * 3];
        ay += snapF[nb * 3 + 1];
        az += snapF[nb * 3 + 2];
      }
      const inv = 1.0 / nbs.length;
      if (Math.abs(origNose[idx * 3]) > 1e-5) {
        pos[v * 3] = snapF[v * 3] * (1 - fw) + ax * inv * fw;
      }
      pos[v * 3 + 1] = snapF[v * 3 + 1] * (1 - fw) + ay * inv * fw;
      pos[v * 3 + 2] = snapF[v * 3 + 2] * (1 - fw) + az * inv * fw;
    }
  }

  // Pass 3: Smooth the peri-nasal seam collar (hop 1 + 1-ring facial neighbors) so nasal
  // sidewalls, radix, and alar-facial base blend seamlessly into cheek, orbit, and philtrum
  const seamList: number[] = [];
  for (let idx = 0; idx < noseList.length; idx++) {
    if (hopDist[noseList[idx]] === 1) seamList.push(noseList[idx]);
  }
  for (const nb of seamOutsideSet) seamList.push(nb);

  for (let pass = 0; pass < 2; pass++) {
    const snapS = Float32Array.from(pos);
    for (let k = 0; k < seamList.length; k++) {
      const v = seamList[k];
      const nbs = adj[v];
      if (nbs.length === 0) continue;
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        ax += snapS[nb * 3];
        ay += snapS[nb * 3 + 1];
        az += snapS[nb * 3 + 2];
      }
      const inv = 1.0 / nbs.length;
      const px = snapS[v * 3];
      const py = snapS[v * 3 + 1];
      const pz = snapS[v * 3 + 2];
      const sw = (isNose[v] ? 0.28 : 0.22) * strength;
      if (Math.abs(px) > 1e-5) {
        pos[v * 3] = px * (1 - sw * 0.45) + ax * inv * (sw * 0.45);
      }
      pos[v * 3 + 1] = py * (1 - sw * 0.35) + ay * inv * (sw * 0.35);
      pos[v * 3 + 2] = pz * (1 - sw) + az * inv * sw;
    }
  }
}

// ============================================================================
// 2. REFERENCE-MATCHED LEFT EAR SDF + SURFACE NETS + SDF AO EXTRACTOR
// ============================================================================
// Head-aligned ear local coordinates (ex, ey, ez):
//   ex = w (Lateral / Outward = +ex, Skull = -ex)
//   ey = v (Superior / Top Helix = +1.95, Inferior / Lobe = -1.85)
//   ez = u (Anterior / Face-Tragus = +ez, Posterior / Back Helix = -ez)

const EAR_HELIX_SEGS = buildSmoothSplineSegments(
  [
    [0.02, 0.18, 0.10, 0.085], // Helix crus tapering gently out of concha floor
    [0.36, 0.34, 0.18, 0.12], // Smooth rising crus bridge
    [0.68, 0.66, 0.25, 0.15], // Anterior ascending helix root
    [0.82, 1.08, 0.31, 0.168], // Upper-anterior curve
    [0.64, 1.62, 0.36, 0.18], // Superior-anterior arch
    [0.12, 1.92, 0.39, 0.19], // Top apex of helix
    [-0.46, 1.86, 0.39, 0.19], // Superior-posterior curve
    [-0.92, 1.42, 0.37, 0.18], // Upper posterior rim
    [-1.06, 0.76, 0.34, 0.17], // Mid posterior rim
    [-0.96, 0.02, 0.30, 0.16], // Lower posterior taper
    [-0.74, -0.68, 0.26, 0.15], // Tail of helix
    [-0.46, -1.24, 0.22, 0.16], // Seamless blend into earlobe
  ],
  4
);

const EAR_SCAPHA_SEGS = buildSmoothSplineSegments(
  [
    [0.34, 1.6, 0.41, 0.15],
    [-0.28, 1.6, 0.42, 0.16],
    [-0.72, 1.16, 0.4, 0.15],
    [-0.79, 0.42, 0.37, 0.14],
    [-0.64, -0.34, 0.34, 0.13],
  ],
  3
);

const EAR_ANTIHELIX_MAIN_SEGS = buildSmoothSplineSegments(
  [
    [0.14, -0.78, 0.3, 0.16],
    [-0.3, -0.54, 0.34, 0.18],
    [-0.52, -0.02, 0.37, 0.2],
    [-0.46, 0.58, 0.37, 0.21],
    [-0.24, 1.16, 0.34, 0.2],
    [0.02, 1.54, 0.27, 0.17],
  ],
  3
);

const EAR_ANTIHELIX_INF_SEGS = buildSmoothSplineSegments(
  [
    [-0.44, 0.62, 0.35, 0.16],
    [-0.02, 0.9, 0.33, 0.15],
    [0.42, 0.98, 0.25, 0.13],
  ],
  3
);

function evalReferenceEarSdf(
  ex: number,
  ey: number,
  ez: number,
  lobeStretch: number,
  apexPull: number,
  apexLift: number
): number {
  let w = ex; // Lateral outward (+), Skull (-)
  let v = ey; // Up (+), Down (-)
  let u = ez; // Anterior/Face (+), Posterior (-)

  // Smooth inverse domain warp for Elf-Pointed / High-Fae ear silhouettes
  if (apexPull > 0.001) {
    const tPoint = smoothstep(-0.10, -1.35, u) * smoothstep(0.65, 1.85, v);
    u += apexPull * tPoint;
    v -= apexLift * tPoint;
  }
  // Smooth lobe elongation warp for attached vs hanging earlobe
  if (Math.abs(lobeStretch - 1.0) > 0.005 && v < -0.90) {
    const lobeBand = smoothstep(-0.90, -1.45, v);
    v = -0.90 + (v + 0.90) / (1.0 + (lobeStretch - 1.0) * 0.55 * lobeBand);
  }

  const rough = Math.sqrt(u * u + v * v + w * w) - 2.68;
  if (rough > 0.50) return rough;

  const wCup = 0.06 - 0.09 * u + 0.02 * v;

  // 1. Sleek Organic Base Pinna Shell
  const dUpperPinna = sdEllipsoid(u, v, w, -0.10, 0.56, wCup + 0.02, 1.04, 1.48, 0.25);
  const dLowerPinna = sdEllipsoid(u, v, w, 0.06, -0.82, wCup + 0.04, 0.72, 0.96, 0.23);
  let d = smin(dUpperPinna, dLowerPinna, 0.38);

  // 2. Ultra-Smooth Rolled Outer Helix Rim
  const dHelix = evalSplineChain(u, v, w, EAR_HELIX_SEGS);
  d = smin(d, dHelix, 0.16);

  // 3. Soft Shadowed Scapha Groove
  const dScapha = evalSplineChain(u, v, w, EAR_SCAPHA_SEGS);
  d = ssub(d, dScapha, 0.13);

  // 4. Pillowy Y-Shaped Antihelix
  const dAntiMain = evalSplineChain(u, v, w, EAR_ANTIHELIX_MAIN_SEGS);
  const dAntiInf = evalSplineChain(u, v, w, EAR_ANTIHELIX_INF_SEGS);
  const dAntihelix = smin(dAntiMain, dAntiInf, 0.15);
  d = smin(d, dAntihelix, 0.19);

  // 5. Soft Triangular Fossa
  const dTriFossa = sdEllipsoid(u, v, w, 0.18, 1.26, 0.38, 0.30, 0.22, 0.22);
  d = ssub(d, dTriFossa, 0.11);

  // 6. Deep Smooth Concha Bowl (Cymba & Cavum) + Blind Auditory Meatus Pocket
  const dCymba = sdEllipsoid(u, v, w, 0.04, 0.54, 0.26, 0.37, 0.24, 0.30);
  const dCavum = sdEllipsoid(u, v, w, 0.16, -0.22, 0.24, 0.45, 0.48, 0.39);
  const dCanal = sdTaperedCapsule(u, v, w, 0.28, -0.24, 0.16, 0.34, -0.24, -0.16, 0.22, 0.16);
  const dConcha = smin(smin(dCymba, dCavum, 0.14), dCanal, 0.12);
  d = ssub(d, dConcha, 0.11);

  // 7. Re-assert Smooth Tapered Helix Crus dividing cymba & cavum concha
  const dCrus = sdTaperedCapsule(u, v, w, 0.02, 0.18, 0.10, 0.56, 0.48, 0.23, 0.085, 0.125);
  d = smin(d, dCrus, 0.12);

  // 8. Anterior Pre-Auricular Bridge, Tragus, Antitragus & Intertragic Notch
  const dAnteriorBridge = sdTaperedCapsule(u, v, w, 0.72, 0.62, 0.14, 0.72, -0.35, 0.16, 0.20, 0.22);
  const dLowerBridge = sdTaperedCapsule(u, v, w, 0.72, -0.35, 0.16, 0.44, -1.32, 0.15, 0.22, 0.23);
  const dPreAuric = smin(dAnteriorBridge, dLowerBridge, 0.18);

  const dTragus = sdEllipsoid(u, v, w, 0.67, -0.26, 0.25, 0.21, 0.27, 0.17);
  const dTragusTip = sdTaperedCapsule(u, v, w, 0.74, -0.16, 0.22, 0.56, -0.32, 0.25, 0.14, 0.12);
  const dAntitragus = sdEllipsoid(u, v, w, 0.12, -0.80, 0.31, 0.19, 0.18, 0.17);
  d = smin(d, smin(dPreAuric, smin(dTragus, dTragusTip, 0.14), 0.16), 0.16);
  d = smin(d, dAntitragus, 0.12);

  const dNotch = sdTaperedCapsule(u, v, w, 0.40, -0.66, 0.34, 0.36, -0.80, 0.16, 0.115, 0.105);
  d = ssub(d, dNotch, 0.085);

  // 9. Compact, Soft Fleshy Earlobe
  const dLobeBody = sdEllipsoid(u, v, w, 0.04, -1.40, 0.19, 0.49, 0.50, 0.23);
  const dLobeTip = sdEllipsoid(u, v, w, 0.14, -1.68, 0.16, 0.34, 0.26, 0.19);
  const dLobe = smin(dLobeBody, dLobeTip, 0.22);
  d = smin(d, dLobe, 0.20);

  // 10. Watertight Cranial Backing Shield & Smooth Anterior Root Collar
  // Flares the anterior helix root, tragus, and attached lobe gradually inward (-w) so
  // the ear seats inside the temporal/cheek contour with a continuous C2 fillet.
  const dBackShield = sdEllipsoid(u, v, w, 0.06, -0.14, wCup - 0.22, 0.64, 0.98, 0.20);
  const dBackUpper = sdEllipsoid(u, v, w, -0.16, 0.58, wCup - 0.12, 0.84, 1.22, 0.14);
  const dAntRoot = sdEllipsoid(u, v, w, 0.62, -0.10, -0.10, 0.42, 1.48, 0.30);
  let dShield = smin(dBackShield, dBackUpper, 0.26);
  dShield = smin(dShield, dAntRoot, 0.24);
  d = smin(d, dShield, 0.24);

  // 11. Smooth Tapered Anterior Margin (sloped into the skull rather than flat-clipped)
  const antBackSlope = 0.18 * smoothstep(-0.35, 0.20, w);
  const dFrontClip = u - (1.06 - antBackSlope - 0.04 * (v + 0.15) * (v + 0.15));
  d = smax(d, dFrontClip, 0.28);

  return d;
}

const CUBE_EDGES: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

const CORNER_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
];

function extractSurfaceNetsGeometry(
  sdf: (x: number, y: number, z: number) => number,
  minB: readonly [number, number, number],
  maxB: readonly [number, number, number],
  dims: readonly [number, number, number]
): THREE.BufferGeometry {
  const [nx, ny, nz] = dims;
  const [minX, minY, minZ] = minB;
  const dx = (maxB[0] - minX) / (nx - 1);
  const dy = (maxB[1] - minY) / (ny - 1);
  const dz = (maxB[2] - minZ) / (nz - 1);

  const totalPts = nx * ny * nz;
  const field = new Float32Array(totalPts);
  const strideY = nx;
  const strideZ = nx * ny;

  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + iz * dz;
    const zOff = iz * strideZ;
    for (let iy = 0; iy < ny; iy++) {
      const y = minY + iy * dy;
      const yzOff = zOff + iy * strideY;
      for (let ix = 0; ix < nx; ix++) {
        field[yzOff + ix] = sdf(minX + ix * dx, y, z);
      }
    }
  }

  const cnx = nx - 1;
  const cny = ny - 1;
  const cnz = nz - 1;
  const cellVerts = new Int32Array(cnx * cny * cnz);
  cellVerts.fill(-1);

  const positions: number[] = [];
  const cVals = new Float32Array(8);
  const cellStrideY = cnx;
  const cellStrideZ = cnx * cny;

  for (let iz = 0; iz < cnz; iz++) {
    const zBase = minZ + iz * dz;
    const fz0 = iz * strideZ;
    const fz1 = (iz + 1) * strideZ;
    const czOff = iz * cellStrideZ;

    for (let iy = 0; iy < cny; iy++) {
      const yBase = minY + iy * dy;
      const fy0 = iy * strideY;
      const fy1 = (iy + 1) * strideY;
      const cyzOff = czOff + iy * cellStrideY;

      for (let ix = 0; ix < cnx; ix++) {
        const v0 = field[fz0 + fy0 + ix];
        const v1 = field[fz0 + fy0 + ix + 1];
        const v2 = field[fz0 + fy1 + ix];
        const v3 = field[fz0 + fy1 + ix + 1];
        const v4 = field[fz1 + fy0 + ix];
        const v5 = field[fz1 + fy0 + ix + 1];
        const v6 = field[fz1 + fy1 + ix];
        const v7 = field[fz1 + fy1 + ix + 1];

        const mask =
          (v0 < 0 ? 1 : 0) |
          (v1 < 0 ? 2 : 0) |
          (v2 < 0 ? 4 : 0) |
          (v3 < 0 ? 8 : 0) |
          (v4 < 0 ? 16 : 0) |
          (v5 < 0 ? 32 : 0) |
          (v6 < 0 ? 64 : 0) |
          (v7 < 0 ? 128 : 0);

        if (mask === 0 || mask === 255) continue;

        cVals[0] = v0;
        cVals[1] = v1;
        cVals[2] = v2;
        cVals[3] = v3;
        cVals[4] = v4;
        cVals[5] = v5;
        cVals[6] = v6;
        cVals[7] = v7;

        let sx = 0;
        let sy = 0;
        let sz = 0;
        let count = 0;
        for (let e = 0; e < 12; e++) {
          const a = CUBE_EDGES[e][0];
          const b = CUBE_EDGES[e][1];
          const va = cVals[a];
          const vb = cVals[b];
          if ((va < 0) !== (vb < 0)) {
            let t = va / (va - vb);
            if (t < 0) t = 0;
            else if (t > 1) t = 1;
            const oa = CORNER_OFFSETS[a];
            const ob = CORNER_OFFSETS[b];
            sx += oa[0] + t * (ob[0] - oa[0]);
            sy += oa[1] + t * (ob[1] - oa[1]);
            sz += oa[2] + t * (ob[2] - oa[2]);
            count++;
          }
        }

        const invC = 1.0 / count;
        cellVerts[cyzOff + ix] = positions.length / 3;
        positions.push(
          minX + (ix + sx * invC) * dx,
          yBase + sy * invC * dy,
          zBase + sz * invC * dz
        );
      }
    }
  }

  const indices: number[] = [];
  const emitQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (!flip) {
      indices.push(a, b, c, a, c, d);
    } else {
      indices.push(a, d, c, a, c, b);
    }
  };

  for (let z = 1; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const va = field[z * strideZ + y * strideY + x];
        const vb = field[z * strideZ + y * strideY + (x + 1)];
        if ((va < 0) === (vb < 0)) continue;
        const v0 = cellVerts[(z - 1) * cellStrideZ + (y - 1) * cellStrideY + x];
        const v1 = cellVerts[(z - 1) * cellStrideZ + y * cellStrideY + x];
        const v2 = cellVerts[z * cellStrideZ + y * cellStrideY + x];
        const v3 = cellVerts[z * cellStrideZ + (y - 1) * cellStrideY + x];
        emitQuad(v0, v1, v2, v3, !(va < 0));
      }
    }
  }

  for (let z = 1; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const va = field[z * strideZ + y * strideY + x];
        const vb = field[z * strideZ + (y + 1) * strideY + x];
        if ((va < 0) === (vb < 0)) continue;
        const v0 = cellVerts[(z - 1) * cellStrideZ + y * cellStrideY + (x - 1)];
        const v1 = cellVerts[z * cellStrideZ + y * cellStrideY + (x - 1)];
        const v2 = cellVerts[z * cellStrideZ + y * cellStrideY + x];
        const v3 = cellVerts[(z - 1) * cellStrideZ + y * cellStrideY + x];
        emitQuad(v0, v1, v2, v3, !(va < 0));
      }
    }
  }

  for (let z = 0; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const va = field[z * strideZ + y * strideY + x];
        const vb = field[(z + 1) * strideZ + y * strideY + x];
        if ((va < 0) === (vb < 0)) continue;
        const v0 = cellVerts[z * cellStrideZ + (y - 1) * cellStrideY + (x - 1)];
        const v1 = cellVerts[z * cellStrideZ + (y - 1) * cellStrideY + x];
        const v2 = cellVerts[z * cellStrideZ + y * cellStrideY + x];
        const v3 = cellVerts[z * cellStrideZ + y * cellStrideY + (x - 1)];
        emitQuad(v0, v1, v2, v3, !(va < 0));
      }
    }
  }

  // Volume-Preserving Taubin Smoothing
  const vertCount = positions.length / 3;
  const posArr = new Float32Array(positions);
  const smoothAcc = new Float32Array(positions.length);
  const smoothCnt = new Uint16Array(vertCount);

  const taubinPass = (factor: number) => {
    smoothAcc.fill(0);
    smoothCnt.fill(0);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i];
      const b = indices[i + 1];
      const c = indices[i + 2];
      const ax = posArr[a * 3];
      const ay = posArr[a * 3 + 1];
      const az = posArr[a * 3 + 2];
      const bx = posArr[b * 3];
      const by = posArr[b * 3 + 1];
      const bz = posArr[b * 3 + 2];
      const cx = posArr[c * 3];
      const cy = posArr[c * 3 + 1];
      const cz = posArr[c * 3 + 2];

      smoothAcc[a * 3] += bx + cx;
      smoothAcc[a * 3 + 1] += by + cy;
      smoothAcc[a * 3 + 2] += bz + cz;
      smoothCnt[a] += 2;
      smoothAcc[b * 3] += ax + cx;
      smoothAcc[b * 3 + 1] += ay + cy;
      smoothAcc[b * 3 + 2] += az + cz;
      smoothCnt[b] += 2;
      smoothAcc[c * 3] += ax + bx;
      smoothAcc[c * 3 + 1] += ay + by;
      smoothAcc[c * 3 + 2] += az + bz;
      smoothCnt[c] += 2;
    }
    for (let v = 0; v < vertCount; v++) {
      const cnt = smoothCnt[v];
      if (cnt > 0) {
        const inv = 1.0 / cnt;
        posArr[v * 3] += (smoothAcc[v * 3] * inv - posArr[v * 3]) * factor;
        posArr[v * 3 + 1] += (smoothAcc[v * 3 + 1] * inv - posArr[v * 3 + 1]) * factor;
        posArr[v * 3 + 2] += (smoothAcc[v * 3 + 2] * inv - posArr[v * 3 + 2]) * factor;
      }
    }
  };

  for (let iter = 0; iter < 3; iter++) {
    taubinPass(0.36);
    taubinPass(-0.37);
  }

  // Exact Newton Projection + SDF Gradient Normals + 5-Probe Volumetric AO + Planar UVs
  const normals = new Float32Array(positions.length);
  const colors = new Float32Array(positions.length);
  const uvs = new Float32Array(vertCount * 2);
  const eps = 0.008;
  const aoSteps = [0.06, 0.14, 0.28, 0.48, 0.80];

  const invSpanZ = 1.0 / Math.max(0.1, maxB[2] - minZ);
  const invSpanY = 1.0 / Math.max(0.1, maxB[1] - minY);

  for (let v = 0; v < vertCount; v++) {
    let px = posArr[v * 3];
    let py = posArr[v * 3 + 1];
    let pz = posArr[v * 3 + 2];

    let gx = 0;
    let gy = 0;
    let gz = 1;

    for (let step = 0; step < 3; step++) {
      const val = sdf(px, py, pz);
      gx = sdf(px + eps, py, pz) - sdf(px - eps, py, pz);
      gy = sdf(px, py + eps, pz) - sdf(px, py - eps, pz);
      gz = sdf(px, py, pz + eps) - sdf(px, py, pz - eps);
      const gLen = Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-8;
      const invG = 1.0 / gLen;
      gx *= invG;
      gy *= invG;
      gz *= invG;

      const move = clamp(val, -dx * 0.55, dx * 0.55);
      px -= gx * move;
      py -= gy * move;
      pz -= gz * move;
    }

    posArr[v * 3] = px;
    posArr[v * 3 + 1] = py;
    posArr[v * 3 + 2] = pz;

    normals[v * 3] = gx;
    normals[v * 3 + 1] = gy;
    normals[v * 3 + 2] = gz;

    let occ = 0.0;
    let weight = 0.48;
    for (let s = 0; s < aoSteps.length; s++) {
      const hr = aoSteps[s];
      const dSample = sdf(px + gx * hr, py + gy * hr, pz + gz * hr);
      occ += (Math.max(0.0, hr - dSample) * weight) / hr;
      weight *= 0.65;
    }
    // Fade AO smoothly along the anterior root seam so the junction merges cleanly with the cheek
    const antFade = smoothstep(0.32, 0.82, pz);
    const ao = clamp(1.0 - occ * 0.56 * (1.0 - 0.72 * antFade), 0.26, 1.0);
    // Neutral subtle cartilaginous AO multiplier matching the head skin/clay shader (<= 1.0)
    const warmth = 1.0 - antFade;
    colors[v * 3] = ao;
    colors[v * 3 + 1] = ao * (1.0 - 0.015 * warmth);
    colors[v * 3 + 2] = ao * (1.0 - 0.022 * warmth);

    uvs[v * 2] = clamp((pz - minZ) * invSpanZ, 0, 1);
    uvs[v * 2 + 1] = clamp((py - minY) * invSpanY, 0, 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeBoundingSphere();
  return geom;
}

const unitEarGeoCache = new Map<string, THREE.BufferGeometry>();

function getOrBuildUnitLeftEarGeometry(
  lobeLength: number,
  earStyle: EarStyleId
): THREE.BufferGeometry {
  const lobeBucket = Math.round(clamp(lobeLength, 0, 1) * 16);
  const key = `${earStyle}:${lobeBucket}`;
  const cached = unitEarGeoCache.get(key);
  if (cached) return cached;

  const lobeStretch = 0.80 + (lobeBucket / 16) * 0.44;
  const isElf = earStyle === 'elf-pointed';
  const isFae = earStyle === 'high-fae';
  const apexPull = isFae ? 1.40 : isElf ? 0.85 : 0.0;
  const apexLift = isFae ? 0.92 : isElf ? 0.50 : 0.0;

  const minB: [number, number, number] = isFae
    ? [-0.85, -2.35, -2.75]
    : isElf
      ? [-0.85, -2.30, -2.25]
      : [-0.85, -2.30, -1.45];
  const maxB: [number, number, number] = isFae
    ? [0.95, 3.25, 1.35]
    : isElf
      ? [0.90, 2.85, 1.35]
      : [0.85, 2.35, 1.35];
  const dims: [number, number, number] = isFae
    ? [36, 78, 62]
    : isElf
      ? [36, 74, 56]
      : [36, 70, 50];

  const geo = extractSurfaceNetsGeometry(
    (ex, ey, ez) => evalReferenceEarSdf(ex, ey, ez, lobeStretch, apexPull, apexLift),
    minB,
    maxB,
    dims
  );

  if (unitEarGeoCache.size >= 16) {
    const oldest = unitEarGeoCache.keys().next().value;
    if (oldest !== undefined) {
      unitEarGeoCache.get(oldest)?.dispose();
      unitEarGeoCache.delete(oldest);
    }
  }
  unitEarGeoCache.set(key, geo);
  return geo;
}

/**
 * Builds a high-resolution, 100% watertight sculpted anatomical ear BufferGeometry
 * using Surface Nets over `evalReferenceEarSdf` with volumetric 3D AO and SDF normals.
 */
export function buildSculptedEarSurfaceNetsGeometry(args: {
  side: 1 | -1;
  headH: number;
  earCenterX: number;
  earCenterY: number;
  earCenterZ: number;
  earStyle: EarStyleId;
  earParams?: EarParams;
}): THREE.BufferGeometry {
  const {
    side,
    headH,
    earCenterX,
    earCenterY,
    earCenterZ,
    earStyle,
    earParams,
  } = args;
  const size = earParams?.size ?? 0.48;
  const prot = earParams?.protrusion ?? 0.40;
  const tiltParam = earParams?.tilt ?? 0.50;
  const lobeParam = earParams?.lobeLength ?? 0.50;

  const earH = clamp(headH * 0.258 * (0.80 + 0.40 * size), 0.044, 0.082);
  const unitScale = earH / 3.80;

  // Anatomical orientation calibrated from reference Front, Profile & 3/4 views:
  //   X-rot (~-18°): tilts superior helix posteriorly
  //   Y-rot (~-21°): flares posterior helix outward while tucking tragus into cheek
  //   Z-rot (~ -8°): gently flares upper apex outward while tucking lobe along mandible
  const pitchRad = -((14 + 10 * tiltParam) * Math.PI) / 180;
  const yawRad = -((14 + 16 * prot) * Math.PI) / 180;
  const rollRad = -((6 + 4 * prot) * Math.PI) / 180;

  const baseUnit = getOrBuildUnitLeftEarGeometry(lobeParam, earStyle);
  const geo = baseUnit.clone();

  const euler = new THREE.Euler(pitchRad, yawRad, rollRad, 'YXZ');
  const mat = new THREE.Matrix4()
    .makeRotationFromEuler(euler)
    .scale(new THREE.Vector3(unitScale, unitScale, unitScale));
  geo.applyMatrix4(mat);

  // Mirror across X = 0 for right ear (side = -1) with reversed winding
  if (side === -1) {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setX(i, -pos.getX(i));
      norm.setX(i, -norm.getX(i));
    }
    const idx = geo.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i += 3) {
        const b = idx.getX(i + 1);
        const c = idx.getX(i + 2);
        idx.setX(i + 1, c);
        idx.setX(i + 2, b);
      }
      idx.needsUpdate = true;
    }
    pos.needsUpdate = true;
    norm.needsUpdate = true;
  }

  // Seat cranial backing shield and anterior root collar cleanly flush inside temporal skull wall
  const mountX = earCenterX - 0.0008 + (prot - 0.40) * 0.0022;
  const earAnchorY = earCenterY - earH * 0.03;
  geo.translate(side * mountX, earAnchorY, earCenterZ);
  geo.computeBoundingSphere();
  return geo;
}
