import { QuadMeshData } from './quadMesh';

export interface QuadTopologyAudit {
  totalVertices: number;
  activeVertices: number;
  unusedVertices: number;
  quadCount: number;
  uniqueEdgeCount: number;
  boundaryEdgeCount: number;
  nonManifoldEdgeCount: number;
  inconsistentOrientationEdgeCount: number;
  degenerateQuadCount: number;
  duplicateQuadCount: number;
  outOfBoundsIndexCount: number;
  hasInvalidNumbers: boolean;
  connectedComponentCount: number;
  eulerCharacteristic: number; // Calculated over active vertices ONLY: V_active - E + F
  signedVolume: number;
  volumeLitres: number;
  n3MinusN5: number; // Gauss–Bonnet balance (8 on pure-quad genus-0 with only 3/4/5 valence poles)
  isWatertight: boolean;
  isManifold: boolean;
  isConsistentlyOriented: boolean;
  symmetryErrorMm: number;
  groundErrorMetres: number;
  issues: string[];
}

export interface UnusedVertexRemovalResult {
  mesh: QuadMeshData;
  removedCount: number;
  oldToNew: Int32Array;
}

export interface OrientationRepairResult {
  mesh: QuadMeshData;
  flippedQuadCount: number;
  inconsistentEdgesBefore: number;
  inconsistentEdgesAfter: number;
  nonOrientableEdgeCount: number;
  flippedComponentsForVolume: number;
}

/**
 * Removes all unreferenced/orphan vertices (e.g. interior cutout vertices from
 * window ports on torsos, arm sockets, nose, ears, or heels) and deterministically
 * remaps positions, UVs, colors, regionIds, subTags, quads, and highlight loops.
 */
export function removeUnusedVertices(quadMesh: QuadMeshData): UnusedVertexRemovalResult {
  const vCount = quadMesh.positions.length / 3;
  const used = new Uint8Array(vCount);
  for (let i = 0; i < quadMesh.quads.length; i++) {
    const idx = quadMesh.quads[i];
    if (idx < vCount) used[idx] = 1;
  }

  const oldToNew = new Int32Array(vCount);
  oldToNew.fill(-1);
  let newCount = 0;
  for (let i = 0; i < vCount; i++) {
    if (used[i]) {
      oldToNew[i] = newCount++;
    }
  }

  const removedCount = vCount - newCount;
  if (removedCount === 0) {
    return { mesh: quadMesh, removedCount: 0, oldToNew };
  }

  const positions = new Float32Array(newCount * 3);
  const uvs = new Float32Array(newCount * 2);
  const colors = new Float32Array(newCount * 3);
  const regionIds = new Uint8Array(newCount);
  const subTags = new Uint8Array(newCount);
  const sculptLockIds = quadMesh.sculptLockIds ? new Uint8Array(newCount) : undefined;

  for (let oldIdx = 0; oldIdx < vCount; oldIdx++) {
    const nIdx = oldToNew[oldIdx];
    if (nIdx < 0) continue;
    positions[nIdx * 3] = quadMesh.positions[oldIdx * 3];
    positions[nIdx * 3 + 1] = quadMesh.positions[oldIdx * 3 + 1];
    positions[nIdx * 3 + 2] = quadMesh.positions[oldIdx * 3 + 2];
    uvs[nIdx * 2] = quadMesh.uvs[oldIdx * 2];
    uvs[nIdx * 2 + 1] = quadMesh.uvs[oldIdx * 2 + 1];
    colors[nIdx * 3] = quadMesh.colors[oldIdx * 3];
    colors[nIdx * 3 + 1] = quadMesh.colors[oldIdx * 3 + 1];
    colors[nIdx * 3 + 2] = quadMesh.colors[oldIdx * 3 + 2];
    regionIds[nIdx] = quadMesh.regionIds[oldIdx];
    subTags[nIdx] = quadMesh.subTags[oldIdx];
    if (sculptLockIds && quadMesh.sculptLockIds) {
      sculptLockIds[nIdx] = quadMesh.sculptLockIds[oldIdx];
    }
  }

  const quads = new Uint32Array(quadMesh.quads.length);
  for (let i = 0; i < quadMesh.quads.length; i++) {
    quads[i] = oldToNew[quadMesh.quads[i]];
  }

  const highlightLoops = quadMesh.highlightLoops
    ?.map((loop) => {
      const mapped: number[] = [];
      for (let i = 0; i < loop.vertices.length; i++) {
        const nv = oldToNew[loop.vertices[i]];
        if (nv >= 0) mapped.push(nv);
      }
      return { id: loop.id, colorHex: loop.colorHex, vertices: Uint32Array.from(mapped) };
    })
    .filter((l) => l.vertices.length >= 3);

  return {
    mesh: {
      positions,
      uvs,
      colors,
      regionIds,
      subTags,
      sculptLockIds,
      quads,
      highlightLoops,
      partName: quadMesh.partName,
    },
    removedCount,
    oldToNew,
  };
}

function quadSignedVolume6(
  positions: Float32Array,
  a: number,
  b: number,
  c: number,
  d: number
): number {
  const ax = positions[a * 3];
  const ay = positions[a * 3 + 1];
  const az = positions[a * 3 + 2];
  const bx = positions[b * 3];
  const by = positions[b * 3 + 1];
  const bz = positions[b * 3 + 2];
  const cx = positions[c * 3];
  const cy = positions[c * 3 + 1];
  const cz = positions[c * 3 + 2];
  const dx = positions[d * 3];
  const dy = positions[d * 3 + 1];
  const dz = positions[d * 3 + 2];
  return (
    ax * (by * cz - bz * cy) +
    ay * (bz * cx - bx * cz) +
    az * (bx * cy - by * cx) +
    ax * (cy * dz - cz * dy) +
    ay * (cz * dx - cx * dz) +
    az * (cx * dy - cy * dx)
  );
}

interface EdgeAdjacencyEntry {
  q1: number;
  dir1: 1 | -1; // +1 if q1 traverses lo -> hi, -1 if hi -> lo
  q2: number;
  dir2: 1 | -1;
  extraCount: number;
}

function buildEdgeAdjacency(quads: Uint32Array, vCount: number): Map<number, EdgeAdjacencyEntry> {
  const qCount = quads.length / 4;
  const edgeMap = new Map<number, EdgeAdjacencyEntry>();

  for (let q = 0; q < qCount; q++) {
    const o = q * 4;
    const verts = [quads[o], quads[o + 1], quads[o + 2], quads[o + 3]];
    for (let e = 0; e < 4; e++) {
      const u = verts[e];
      const v = verts[(e + 1) & 3];
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      const dir: 1 | -1 = u < v ? 1 : -1;
      const key = lo * vCount + hi;
      const entry = edgeMap.get(key);
      if (!entry) {
        edgeMap.set(key, { q1: q, dir1: dir, q2: -1, dir2: 1, extraCount: 0 });
      } else if (entry.q2 < 0) {
        entry.q2 = q;
        entry.dir2 = dir;
      } else {
        entry.extraCount++;
      }
    }
  }
  return edgeMap;
}

/**
 * Repairs local face orientation via BFS propagation across shared manifold edges
 * (ensuring adjacent faces traverse shared edges in opposite directions), then
 * verifies outward CCW winding per connected component using signed volume.
 */
export function orientQuadFacesConsistently(quadMesh: QuadMeshData): OrientationRepairResult {
  const vCount = quadMesh.positions.length / 3;
  const qCount = quadMesh.quads.length / 4;
  const quads = Uint32Array.from(quadMesh.quads);
  const edgeMap = buildEdgeAdjacency(quads, vCount);

  let inconsistentEdgesBefore = 0;
  const neighbors: Array<Array<{ to: number; sameDir: boolean }>> = Array.from(
    { length: qCount },
    () => []
  );

  for (const e of edgeMap.values()) {
    if (e.q2 < 0 || e.extraCount > 0) continue;
    const sameDir = e.dir1 === e.dir2;
    if (sameDir) inconsistentEdgesBefore++;
    neighbors[e.q1].push({ to: e.q2, sameDir });
    neighbors[e.q2].push({ to: e.q1, sameDir });
  }

  // BFS parity propagation: -1 unvisited, 0 keep, 1 flip
  const flipState = new Int8Array(qCount);
  flipState.fill(-1);
  let nonOrientableEdgeCount = 0;
  let flippedComponentsForVolume = 0;
  const queue = new Int32Array(qCount);

  for (let start = 0; start < qCount; start++) {
    if (flipState[start] !== -1) continue;
    const compFaces: number[] = [];
    let qh = 0;
    let qt = 0;
    flipState[start] = 0;
    queue[qt++] = start;

    while (qh < qt) {
      const f = queue[qh++];
      compFaces.push(f);
      const nbList = neighbors[f];
      for (let i = 0; i < nbList.length; i++) {
        const nb = nbList[i];
        const required = nb.sameDir ? flipState[f] ^ 1 : flipState[f];
        if (flipState[nb.to] === -1) {
          flipState[nb.to] = required;
          queue[qt++] = nb.to;
        } else if (flipState[nb.to] !== required) {
          nonOrientableEdgeCount++;
        }
      }
    }

    // Apply tentative flips to check signed volume of this connected component
    let vol6 = 0;
    for (let i = 0; i < compFaces.length; i++) {
      const f = compFaces[i];
      const o = f * 4;
      const a = quads[o];
      const b = flipState[f] ? quads[o + 3] : quads[o + 1];
      const c = quads[o + 2];
      const d = flipState[f] ? quads[o + 1] : quads[o + 3];
      vol6 += quadSignedVolume6(quadMesh.positions, a, b, c, d);
    }

    // Ensure outward CCW (+volume) for this component
    if (vol6 < 0) {
      flippedComponentsForVolume++;
      for (let i = 0; i < compFaces.length; i++) {
        flipState[compFaces[i]] ^= 1;
      }
    }
  }

  let flippedQuadCount = 0;
  for (let q = 0; q < qCount; q++) {
    if (flipState[q]) {
      const o = q * 4;
      const tmp = quads[o + 1];
      quads[o + 1] = quads[o + 3];
      quads[o + 3] = tmp;
      flippedQuadCount++;
    }
  }

  // Re-count inconsistent shared edges after repair
  const postEdgeMap = buildEdgeAdjacency(quads, vCount);
  let inconsistentEdgesAfter = 0;
  for (const e of postEdgeMap.values()) {
    if (e.q2 >= 0 && e.extraCount === 0 && e.dir1 === e.dir2) {
      inconsistentEdgesAfter++;
    }
  }

  return {
    mesh: {
      ...quadMesh,
      quads,
    },
    flippedQuadCount,
    inconsistentEdgesBefore,
    inconsistentEdgesAfter,
    nonOrientableEdgeCount,
    flippedComponentsForVolume,
  };
}

/**
 * Performs a real, un-hardcoded mathematical audit of a pure-quad mesh.
 */
export function auditQuadTopology(quadMesh: QuadMeshData): QuadTopologyAudit {
  const { positions, quads } = quadMesh;
  const totalVertices = positions.length / 3;
  const quadCount = quads.length / 4;
  const issues: string[] = [];

  let hasInvalidNumbers = false;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) {
      hasInvalidNumbers = true;
      break;
    }
  }

  let outOfBoundsIndexCount = 0;
  const used = new Uint8Array(totalVertices);
  for (let i = 0; i < quads.length; i++) {
    const idx = quads[i];
    if (idx >= totalVertices) {
      outOfBoundsIndexCount++;
    } else {
      used[idx] = 1;
    }
  }

  let activeVertices = 0;
  for (let i = 0; i < totalVertices; i++) {
    if (used[i]) {
      activeVertices++;
      const px = positions[i * 3];
      const py = positions[i * 3 + 1];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
    }
  }
  const unusedVertices = totalVertices - activeVertices;

  let degenerateQuadCount = 0;
  let duplicateQuadCount = 0;
  let signedVolume6 = 0;
  const seenQuadKeys = new Set<string>();
  const edgeStats = new Map<number, { count: number; forward: number; backward: number }>();
  const adj: number[][] = Array.from({ length: totalVertices }, () => []);

  if (!hasInvalidNumbers && outOfBoundsIndexCount === 0) {
    for (let q = 0; q < quadCount; q++) {
      const o = q * 4;
      const a = quads[o];
      const b = quads[o + 1];
      const c = quads[o + 2];
      const d = quads[o + 3];

      if (a === b || b === c || c === d || d === a || a === c || b === d) {
        degenerateQuadCount++;
        continue;
      }

      const key = [a, b, c, d].sort((x, y) => x - y).join(':');
      if (seenQuadKeys.has(key)) duplicateQuadCount++;
      else seenQuadKeys.add(key);

      // Check area of both constituent triangles `(a,b,c)` and `(a,c,d)`
      const area2 = (i0: number, i1: number, i2: number): number => {
        const e1x = positions[i1 * 3] - positions[i0 * 3];
        const e1y = positions[i1 * 3 + 1] - positions[i0 * 3 + 1];
        const e1z = positions[i1 * 3 + 2] - positions[i0 * 3 + 2];
        const e2x = positions[i2 * 3] - positions[i0 * 3];
        const e2y = positions[i2 * 3 + 1] - positions[i0 * 3 + 1];
        const e2z = positions[i2 * 3 + 2] - positions[i0 * 3 + 2];
        return Math.hypot(
          e1y * e2z - e1z * e2y,
          e1z * e2x - e1x * e2z,
          e1x * e2y - e1y * e2x
        );
      };
      if (area2(a, b, c) < 1e-12 || area2(a, c, d) < 1e-12) {
        degenerateQuadCount++;
      }

      signedVolume6 += quadSignedVolume6(positions, a, b, c, d);

      const edges: [number, number][] = [
        [a, b],
        [b, c],
        [c, d],
        [d, a],
      ];
      for (const [u, v] of edges) {
        const lo = u < v ? u : v;
        const hi = u < v ? v : u;
        const eKey = lo * totalVertices + hi;
        let st = edgeStats.get(eKey);
        if (!st) {
          st = { count: 0, forward: 0, backward: 0 };
          edgeStats.set(eKey, st);
          adj[lo].push(hi);
          adj[hi].push(lo);
        }
        st.count++;
        if (u < v) st.forward++;
        else st.backward++;
      }
    }
  }

  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  let inconsistentOrientationEdgeCount = 0;
  for (const st of edgeStats.values()) {
    if (st.count === 1) boundaryEdgeCount++;
    else if (st.count > 2) nonManifoldEdgeCount++;
    else if (st.forward !== 1 || st.backward !== 1) inconsistentOrientationEdgeCount++;
  }

  const visited = new Uint8Array(totalVertices);
  let connectedComponentCount = 0;
  const queue = new Int32Array(totalVertices);
  for (let i = 0; i < totalVertices; i++) {
    if (!used[i] || visited[i]) continue;
    connectedComponentCount++;
    let qh = 0;
    let qt = 0;
    visited[i] = 1;
    queue[qt++] = i;
    while (qh < qt) {
      const u = queue[qh++];
      const nb = adj[u];
      for (let j = 0; j < nb.length; j++) {
        const v = nb[j];
        if (!visited[v]) {
          visited[v] = 1;
          queue[qt++] = v;
        }
      }
    }
  }

  let n3Count = 0;
  let n5Count = 0;
  for (let i = 0; i < totalVertices; i++) {
    if (!used[i]) continue;
    const deg = adj[i].length;
    if (deg === 3) n3Count++;
    else if (deg === 5) n5Count++;
  }
  const n3MinusN5 = n3Count - n5Count;

  const uniqueEdgeCount = edgeStats.size;
  const eulerCharacteristic = activeVertices - uniqueEdgeCount + quadCount;
  const signedVolume = signedVolume6 / 6;
  const volumeLitres = Math.abs(signedVolume) * 1000;
  const symmetryErrorMm = Number.isFinite(minX) && Number.isFinite(maxX)
    ? Math.abs(maxX + minX) * 1000
    : 0;
  const groundErrorMetres = Number.isFinite(minY) ? Math.abs(minY) : 0;

  if (hasInvalidNumbers) issues.push('Non-finite vertex positions detected');
  if (outOfBoundsIndexCount > 0) issues.push(`${outOfBoundsIndexCount} out-of-bounds quad indices`);
  if (unusedVertices > 0) issues.push(`${unusedVertices} unused/orphan vertices`);
  if (degenerateQuadCount > 0) issues.push(`${degenerateQuadCount} degenerate quads`);
  if (duplicateQuadCount > 0) issues.push(`${duplicateQuadCount} duplicate quads`);
  if (boundaryEdgeCount > 0) issues.push(`${boundaryEdgeCount} boundary edges`);
  if (nonManifoldEdgeCount > 0) issues.push(`${nonManifoldEdgeCount} non-manifold edges`);
  if (inconsistentOrientationEdgeCount > 0) {
    issues.push(`${inconsistentOrientationEdgeCount} inconsistently oriented shared edges`);
  }

  const isWatertight =
    !hasInvalidNumbers && outOfBoundsIndexCount === 0 && boundaryEdgeCount === 0 && quadCount > 0;
  const isManifold =
    isWatertight &&
    nonManifoldEdgeCount === 0 &&
    inconsistentOrientationEdgeCount === 0;

  return {
    totalVertices,
    activeVertices,
    unusedVertices,
    quadCount,
    uniqueEdgeCount,
    boundaryEdgeCount,
    nonManifoldEdgeCount,
    inconsistentOrientationEdgeCount,
    degenerateQuadCount,
    duplicateQuadCount,
    outOfBoundsIndexCount,
    hasInvalidNumbers,
    connectedComponentCount,
    eulerCharacteristic,
    signedVolume,
    volumeLitres,
    n3MinusN5,
    isWatertight,
    isManifold,
    isConsistentlyOriented: inconsistentOrientationEdgeCount === 0,
    symmetryErrorMm,
    groundErrorMetres,
    issues,
  };
}

/**
 * Removes degenerate zero-area/collapsed quads before compaction if any exist.
 */
export function removeDegenerateQuads(quadMesh: QuadMeshData): {
  mesh: QuadMeshData;
  removedQuads: number;
} {
  const { positions, quads } = quadMesh;
  const qCount = quads.length / 4;
  const kept: number[] = [];
  let removedQuads = 0;

  for (let q = 0; q < qCount; q++) {
    const o = q * 4;
    const a = quads[o];
    const b = quads[o + 1];
    const c = quads[o + 2];
    const d = quads[o + 3];
    if (a === b || b === c || c === d || d === a || a === c || b === d) {
      removedQuads++;
      continue;
    }
    const e1x = positions[c * 3] - positions[a * 3];
    const e1y = positions[c * 3 + 1] - positions[a * 3 + 1];
    const e1z = positions[c * 3 + 2] - positions[a * 3 + 2];
    const e2x = positions[d * 3] - positions[b * 3];
    const e2y = positions[d * 3 + 1] - positions[b * 3 + 1];
    const e2z = positions[d * 3 + 2] - positions[b * 3 + 2];
    const diagCross = Math.hypot(
      e1y * e2z - e1z * e2y,
      e1z * e2x - e1x * e2z,
      e1x * e2y - e1y * e2x
    );
    if (diagCross < 1e-12) {
      removedQuads++;
      continue;
    }
    kept.push(a, b, c, d);
  }

  if (removedQuads === 0) return { mesh: quadMesh, removedQuads: 0 };
  return {
    mesh: {
      ...quadMesh,
      quads: Uint32Array.from(kept),
    },
    removedQuads,
  };
}

/**
 * Full deterministic topology repair pass:
 * 1. Drops degenerate quads (if any)
 * 2. Compacts unused vertices & remaps metadata/loops
 * 3. Propagates consistent outward CCW orientation via BFS adjacency
 */
export function repairQuadTopology(quadMesh: QuadMeshData): {
  mesh: QuadMeshData;
  removedQuads: number;
  removedVertices: number;
  orientation: OrientationRepairResult;
  audit: QuadTopologyAudit;
} {
  const noDeg = removeDegenerateQuads(quadMesh);
  const compacted = removeUnusedVertices(noDeg.mesh);
  const orientation = orientQuadFacesConsistently(compacted.mesh);
  const audit = auditQuadTopology(orientation.mesh);
  return {
    mesh: orientation.mesh,
    removedQuads: noDeg.removedQuads,
    removedVertices: compacted.removedCount,
    orientation,
    audit,
  };
}
