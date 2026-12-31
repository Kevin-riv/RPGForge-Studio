import { QuadMeshData } from './quadMesh';
import { orientQuadFacesConsistently } from './topologyRepair';

export interface SubdivisionOptions {
  /** Number of Catmull–Clark iterations (default 1). */
  levels?: number;
  /** Keep open boundary edges sharp using classic Catmull–Clark boundary rules (default true). */
  preserveBoundaries?: boolean;
  /** Optional per-region smoothing weight [0..1] (0 = pinned, 1 = full smooth Catmull–Clark). */
  regionSmoothWeights?: ReadonlyMap<number, number>;
  /** Optional per-edge crease map keyed by `min(a,b) * vertexCount + max(a,b)` with weight [0..1]. */
  edgeCreases?: ReadonlyMap<number, number>;
  /** Re-verify local face winding consistency via BFS after subdivision (default true). */
  verifyOrientation?: boolean;
}

interface SubdivEdge {
  a: number;
  b: number;
  f1: number;
  f2: number;
  crease: number;
}

/**
 * Performs a single Catmull–Clark subdivision step on an indexed pure-quad mesh.
 *
 * Guarantees:
 * - Numeric canonical edge keys (no string-key collisions or GC churn)
 * - Boundary-aware smoothing (midpoint on boundary edges, 1/8-3/4-1/8 on boundary chains)
 * - Regional smoothing masks (`regionSmoothWeights`) & edge creases
 * - Deterministic interpolation of UVs, colors, regionIds, and subTags
 * - Exact outward winding preservation matching parent quad orientation
 */
export function catmullClarkStep(
  mesh: QuadMeshData,
  options: Omit<SubdivisionOptions, 'levels'> = {}
): QuadMeshData {
  const preserveBoundaries = options.preserveBoundaries ?? true;
  const regionWeights = options.regionSmoothWeights;
  const edgeCreases = options.edgeCreases;

  const { positions, uvs, colors, regionIds, subTags, sculptLockIds, quads } = mesh;
  const vCount = positions.length / 3;
  const fCount = quads.length / 4;

  // 1. Face points (centroid + averaged attributes)
  const facePos = new Float32Array(fCount * 3);
  const faceUv = new Float32Array(fCount * 2);
  const faceCol = new Float32Array(fCount * 3);

  for (let f = 0; f < fCount; f++) {
    const o = f * 4;
    const a = quads[o];
    const b = quads[o + 1];
    const c = quads[o + 2];
    const d = quads[o + 3];
    for (let k = 0; k < 3; k++) {
      facePos[f * 3 + k] =
        (positions[a * 3 + k] + positions[b * 3 + k] + positions[c * 3 + k] + positions[d * 3 + k]) * 0.25;
      faceCol[f * 3 + k] =
        (colors[a * 3 + k] + colors[b * 3 + k] + colors[c * 3 + k] + colors[d * 3 + k]) * 0.25;
    }
    faceUv[f * 2] = (uvs[a * 2] + uvs[b * 2] + uvs[c * 2] + uvs[d * 2]) * 0.25;
    faceUv[f * 2 + 1] = (uvs[a * 2 + 1] + uvs[b * 2 + 1] + uvs[c * 2 + 1] + uvs[d * 2 + 1]) * 0.25;
  }

  // 2. Canonical edge registry
  const edgeMap = new Map<number, number>();
  const edges: SubdivEdge[] = [];
  const quadEdges = new Uint32Array(fCount * 4);

  const registerEdge = (u: number, v: number, fIdx: number): number => {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = a * vCount + b;
    let eIdx = edgeMap.get(key);
    if (eIdx === undefined) {
      eIdx = edges.length;
      edges.push({ a, b, f1: fIdx, f2: -1, crease: edgeCreases?.get(key) ?? 0 });
      edgeMap.set(key, eIdx);
    } else if (edges[eIdx].f2 < 0) {
      edges[eIdx].f2 = fIdx;
    }
    return eIdx;
  };

  for (let f = 0; f < fCount; f++) {
    const o = f * 4;
    const a = quads[o];
    const b = quads[o + 1];
    const c = quads[o + 2];
    const d = quads[o + 3];
    quadEdges[o] = registerEdge(a, b, f);
    quadEdges[o + 1] = registerEdge(b, c, f);
    quadEdges[o + 2] = registerEdge(c, d, f);
    quadEdges[o + 3] = registerEdge(d, a, f);
  }

  const eCount = edges.length;
  const totalV = vCount + fCount + eCount;
  const newPos = new Float32Array(totalV * 3);
  const newUv = new Float32Array(totalV * 2);
  const newCol = new Float32Array(totalV * 3);
  const newReg = new Uint8Array(totalV);
  const newTag = new Uint8Array(totalV);
  const newLock = sculptLockIds ? new Uint8Array(totalV) : undefined;
  const pickLock = (a: number, b: number): number => {
    if (a === 0) return b;
    if (b === 0) return a;
    return a <= b ? a : b;
  };

  // Copy face points
  for (let f = 0; f < fCount; f++) {
    const vi = vCount + f;
    const o = f * 4;
    const a = quads[o];
    const b = quads[o + 1];
    const c = quads[o + 2];
    const d = quads[o + 3];

    newPos[vi * 3] = facePos[f * 3];
    newPos[vi * 3 + 1] = facePos[f * 3 + 1];
    newPos[vi * 3 + 2] = facePos[f * 3 + 2];
    newUv[vi * 2] = faceUv[f * 2];
    newUv[vi * 2 + 1] = faceUv[f * 2 + 1];
    newCol[vi * 3] = faceCol[f * 3];
    newCol[vi * 3 + 1] = faceCol[f * 3 + 1];
    newCol[vi * 3 + 2] = faceCol[f * 3 + 2];

    // Deterministic region assignment: prefer maximum count among the 4 corners, tie-break by quads[0]
    const regs = [regionIds[a], regionIds[b], regionIds[c], regionIds[d]];
    let bestReg = regs[0];
    let bestCnt = 0;
    for (let i = 0; i < 4; i++) {
      let cnt = 0;
      for (let j = 0; j < 4; j++) if (regs[j] === regs[i]) cnt++;
      if (cnt > bestCnt) {
        bestCnt = cnt;
        bestReg = regs[i];
      }
    }
    newReg[vi] = bestReg;
    newTag[vi] = Math.max(subTags[a], subTags[b], subTags[c], subTags[d]);
    if (newLock && sculptLockIds) {
      newLock[vi] = pickLock(
        pickLock(sculptLockIds[a], sculptLockIds[b]),
        pickLock(sculptLockIds[c], sculptLockIds[d])
      );
    }
  }

  // Accumulators for original vertices
  const avgF = new Float32Array(vCount * 3);
  const avgR = new Float32Array(vCount * 3);
  const fValence = new Uint16Array(vCount);
  const eValence = new Uint16Array(vCount);
  const boundarySum = new Float32Array(vCount * 3);
  const boundaryDeg = new Uint16Array(vCount);

  for (let f = 0; f < fCount; f++) {
    const o = f * 4;
    for (let k = 0; k < 4; k++) {
      const vi = quads[o + k];
      avgF[vi * 3] += facePos[f * 3];
      avgF[vi * 3 + 1] += facePos[f * 3 + 1];
      avgF[vi * 3 + 2] += facePos[f * 3 + 2];
      fValence[vi]++;
    }
  }

  // 3. Edge points (smooth interior vs sharp boundary/crease)
  for (let e = 0; e < eCount; e++) {
    const { a, b, f1, f2, crease } = edges[e];
    const vi = vCount + fCount + e;

    const mx = (positions[a * 3] + positions[b * 3]) * 0.5;
    const my = (positions[a * 3 + 1] + positions[b * 3 + 1]) * 0.5;
    const mz = (positions[a * 3 + 2] + positions[b * 3 + 2]) * 0.5;

    avgR[a * 3] += mx;
    avgR[a * 3 + 1] += my;
    avgR[a * 3 + 2] += mz;
    avgR[b * 3] += mx;
    avgR[b * 3 + 1] += my;
    avgR[b * 3 + 2] += mz;
    eValence[a]++;
    eValence[b]++;

    const isBoundary = f2 < 0;
    if (isBoundary) {
      boundarySum[a * 3] += positions[b * 3];
      boundarySum[a * 3 + 1] += positions[b * 3 + 1];
      boundarySum[a * 3 + 2] += positions[b * 3 + 2];
      boundaryDeg[a]++;
      boundarySum[b * 3] += positions[a * 3];
      boundarySum[b * 3 + 1] += positions[a * 3 + 1];
      boundarySum[b * 3 + 2] += positions[a * 3 + 2];
      boundaryDeg[b]++;
    }

    if ((isBoundary && preserveBoundaries) || crease >= 1) {
      newPos[vi * 3] = mx;
      newPos[vi * 3 + 1] = my;
      newPos[vi * 3 + 2] = mz;
    } else if (f2 >= 0) {
      const sx = (positions[a * 3] + positions[b * 3] + facePos[f1 * 3] + facePos[f2 * 3]) * 0.25;
      const sy = (positions[a * 3 + 1] + positions[b * 3 + 1] + facePos[f1 * 3 + 1] + facePos[f2 * 3 + 1]) * 0.25;
      const sz = (positions[a * 3 + 2] + positions[b * 3 + 2] + facePos[f1 * 3 + 2] + facePos[f2 * 3 + 2]) * 0.25;
      newPos[vi * 3] = sx + (mx - sx) * crease;
      newPos[vi * 3 + 1] = sy + (my - sy) * crease;
      newPos[vi * 3 + 2] = sz + (mz - sz) * crease;
    } else {
      newPos[vi * 3] = mx;
      newPos[vi * 3 + 1] = my;
      newPos[vi * 3 + 2] = mz;
    }

    newUv[vi * 2] = (uvs[a * 2] + uvs[b * 2]) * 0.5;
    newUv[vi * 2 + 1] = (uvs[a * 2 + 1] + uvs[b * 2 + 1]) * 0.5;
    for (let k = 0; k < 3; k++) {
      newCol[vi * 3 + k] = (colors[a * 3 + k] + colors[b * 3 + k]) * 0.5;
    }
    newReg[vi] = regionIds[a] <= regionIds[b] ? regionIds[a] : regionIds[b];
    newTag[vi] = Math.max(subTags[a], subTags[b]);
    if (newLock && sculptLockIds) {
      newLock[vi] = pickLock(sculptLockIds[a], sculptLockIds[b]);
    }
  }

  // 4. Updated original vertices with boundary & regional smoothing mask support
  for (let i = 0; i < vCount; i++) {
    const ox = positions[i * 3];
    const oy = positions[i * 3 + 1];
    const oz = positions[i * 3 + 2];
    const n = fValence[i];
    const rWeight = regionWeights ? (regionWeights.get(regionIds[i]) ?? 1) : 1;

    let tx = ox;
    let ty = oy;
    let tz = oz;

    if (boundaryDeg[i] > 0 && preserveBoundaries) {
      if (boundaryDeg[i] === 2 && n >= 2) {
        tx = 0.75 * ox + 0.125 * boundarySum[i * 3];
        ty = 0.75 * oy + 0.125 * boundarySum[i * 3 + 1];
        tz = 0.75 * oz + 0.125 * boundarySum[i * 3 + 2];
      }
      // Patch corners (fValence === 1 or boundaryDeg !== 2) stay pinned
    } else if (n >= 3 && eValence[i] === n) {
      const invN = 1 / n;
      tx = (avgF[i * 3] * invN + 2 * avgR[i * 3] * invN + (n - 3) * ox) * invN;
      ty = (avgF[i * 3 + 1] * invN + 2 * avgR[i * 3 + 1] * invN + (n - 3) * oy) * invN;
      tz = (avgF[i * 3 + 2] * invN + 2 * avgR[i * 3 + 2] * invN + (n - 3) * oz) * invN;
    }

    newPos[i * 3] = ox + (tx - ox) * rWeight;
    newPos[i * 3 + 1] = oy + (ty - oy) * rWeight;
    newPos[i * 3 + 2] = oz + (tz - oz) * rWeight;

    newUv[i * 2] = uvs[i * 2];
    newUv[i * 2 + 1] = uvs[i * 2 + 1];
    newCol[i * 3] = colors[i * 3];
    newCol[i * 3 + 1] = colors[i * 3 + 1];
    newCol[i * 3 + 2] = colors[i * 3 + 2];
    newReg[i] = regionIds[i];
    newTag[i] = subTags[i];
    if (newLock && sculptLockIds) {
      newLock[i] = sculptLockIds[i];
    }
  }

  // 5. Emit 4 child quads per parent quad (preserving parent CCW winding)
  const newQuads = new Uint32Array(fCount * 16);
  for (let f = 0; f < fCount; f++) {
    const o = f * 4;
    const a = quads[o];
    const b = quads[o + 1];
    const c = quads[o + 2];
    const d = quads[o + 3];
    const fv = vCount + f;
    const ev0 = vCount + fCount + quadEdges[o];
    const ev1 = vCount + fCount + quadEdges[o + 1];
    const ev2 = vCount + fCount + quadEdges[o + 2];
    const ev3 = vCount + fCount + quadEdges[o + 3];

    const outO = f * 16;
    newQuads[outO] = a; newQuads[outO + 1] = ev0; newQuads[outO + 2] = fv; newQuads[outO + 3] = ev3;
    newQuads[outO + 4] = ev0; newQuads[outO + 5] = b; newQuads[outO + 6] = ev1; newQuads[outO + 7] = fv;
    newQuads[outO + 8] = fv; newQuads[outO + 9] = ev1; newQuads[outO + 10] = c; newQuads[outO + 11] = ev2;
    newQuads[outO + 12] = ev3; newQuads[outO + 13] = fv; newQuads[outO + 14] = ev2; newQuads[outO + 15] = d;
  }

  const out: QuadMeshData = {
    positions: newPos,
    uvs: newUv,
    colors: newCol,
    regionIds: newReg,
    subTags: newTag,
    sculptLockIds: newLock,
    quads: newQuads,
    partName: mesh.partName,
  };

  if (options.verifyOrientation) {
    return orientQuadFacesConsistently(out).mesh;
  }
  return out;
}

/**
 * Applies `levels` iterations of Catmull–Clark subdivision.
 */
export function catmullClarkSubdivide(
  mesh: QuadMeshData,
  options: SubdivisionOptions = {}
): QuadMeshData {
  const levels = Math.max(0, Math.floor(options.levels ?? 1));
  let current = mesh;
  for (let i = 0; i < levels; i++) {
    current = catmullClarkStep(current, {
      preserveBoundaries: options.preserveBoundaries,
      regionSmoothWeights: options.regionSmoothWeights,
      edgeCreases: i === 0 ? options.edgeCreases : undefined,
      verifyOrientation: options.verifyOrientation ?? (i === levels - 1),
    });
  }
  return current;
}
