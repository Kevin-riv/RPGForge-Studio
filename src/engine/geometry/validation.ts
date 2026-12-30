import { MeshData } from '../types';
import { crossVec3, dotVec3, lengthVec3, subVec3, Vec3 } from './math';

export interface MeshValidationReport {
  valid: boolean;
  vertexCount: number;
  triangleCount: number;
  hasInvalidNumbers: boolean;
  outOfBoundsIndexCount: number;
  degenerateTriangleCount: number;
  duplicateTriangleCount: number;
  inconsistentWindingCount: number;
  boundaryEdgeCount: number;
  nonManifoldEdgeCount: number;
  connectedComponentCount: number;
  selfIntersectionCount: number;
  isWatertight: boolean;
  isManifold: boolean;
  signedVolume: number;
  groundAlignmentError: number;
  symmetryScore: number; // 0..1 (1 = perfectly mirrored left/right centroid symmetry)
  issues: string[];
}

export interface ValidateMeshOptions {
  checkSelfIntersections?: boolean;
  expectedMinHeight?: number;
}

function vertexAt(positions: Float32Array, index: number): Vec3 {
  const o = index * 3;
  return {
    x: positions[o],
    y: positions[o + 1],
    z: positions[o + 2],
  };
}

/**
 * Exact segment vs triangle interior intersection test (returns true if segment (p, q)
 * strictly pierces the interior of triangle (a, b, c) away from endpoints).
 */
function segmentIntersectsTriangle(
  p: Vec3,
  q: Vec3,
  a: Vec3,
  b: Vec3,
  c: Vec3
): boolean {
  const dir = subVec3(q, p);
  const e1 = subVec3(b, a);
  const e2 = subVec3(c, a);
  const h = crossVec3(dir, e2);
  const det = dotVec3(e1, h);
  if (Math.abs(det) < 1e-11) return false;
  const invDet = 1 / det;
  const s = subVec3(p, a);
  const u = invDet * dotVec3(s, h);
  if (u <= 1e-4 || u >= 1 - 1e-4) return false;
  const r = crossVec3(s, e1);
  const v = invDet * dotVec3(dir, r);
  if (v <= 1e-4 || u + v >= 1 - 1e-4) return false;
  const t = invDet * dotVec3(e2, r);
  return t > 1e-4 && t < 1 - 1e-4;
}

function trianglesProperlyIntersect(
  a0: Vec3,
  a1: Vec3,
  a2: Vec3,
  b0: Vec3,
  b1: Vec3,
  b2: Vec3
): boolean {
  return (
    segmentIntersectsTriangle(a0, a1, b0, b1, b2) ||
    segmentIntersectsTriangle(a1, a2, b0, b1, b2) ||
    segmentIntersectsTriangle(a2, a0, b0, b1, b2) ||
    segmentIntersectsTriangle(b0, b1, a0, a1, a2) ||
    segmentIntersectsTriangle(b1, b2, a0, a1, a2) ||
    segmentIntersectsTriangle(b2, b0, a0, a1, a2)
  );
}

/**
 * Validates vertex numerical integrity, index bounds, degenerate/duplicate triangles,
 * consistent CCW winding across welded 3D positions, manifold edge sharing,
 * watertightness, connected components, spatial self-intersection check, and symmetry.
 */
export function validateMesh(
  mesh: MeshData,
  options: ValidateMeshOptions = {}
): MeshValidationReport {
  const issues: string[] = [];
  const vertexCount = mesh.positions.length / 3;
  const triangleCount = mesh.indices.length / 3;

  let hasInvalidNumbers = false;
  for (let i = 0; i < mesh.positions.length; i++) {
    if (!Number.isFinite(mesh.positions[i])) {
      hasInvalidNumbers = true;
      break;
    }
  }
  if (!hasInvalidNumbers) {
    for (let i = 0; i < mesh.normals.length; i++) {
      if (!Number.isFinite(mesh.normals[i])) {
        hasInvalidNumbers = true;
        break;
      }
    }
  }
  if (!hasInvalidNumbers) {
    for (let i = 0; i < mesh.uvs.length; i++) {
      if (!Number.isFinite(mesh.uvs[i])) {
        hasInvalidNumbers = true;
        break;
      }
    }
  }
  if (hasInvalidNumbers) {
    issues.push('Mesh contains NaN or Infinity numerical values.');
  }

  let outOfBoundsIndexCount = 0;
  for (let i = 0; i < mesh.indices.length; i++) {
    const idx = mesh.indices[i];
    if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
      outOfBoundsIndexCount++;
    }
  }
  if (outOfBoundsIndexCount > 0) {
    issues.push(`${outOfBoundsIndexCount} triangle indices are out of bounds.`);
  }

  // Canonical positional ID so UV seam duplicates are treated as welded geometry edges
  const canonOf = new Int32Array(vertexCount);
  const canonMap = new Map<string, number>();
  let canonCount = 0;
  for (let i = 0; i < vertexCount; i++) {
    const x = mesh.positions[i * 3];
    const y = mesh.positions[i * 3 + 1];
    const z = mesh.positions[i * 3 + 2];
    const key = Number.isFinite(x + y + z)
      ? `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`
      : `invalid:${i}`;
    let id = canonMap.get(key);
    if (id === undefined) {
      id = canonCount++;
      canonMap.set(key, id);
    }
    canonOf[i] = id;
  }

  interface EdgeStat {
    total: number;
    forward: number;
    backward: number;
  }
  const edges = new Map<string, EdgeStat>();
  const adj: number[][] = Array.from({ length: canonCount }, () => []);
  const seenTriKeys = new Set<string>();
  const activeCanons = new Set<number>();

  let degenerateTriangleCount = 0;
  let duplicateTriangleCount = 0;
  let signedVolume = 0;

  // For fast optional self-intersection spatial hashing
  const checkSI = options.checkSelfIntersections ?? triangleCount <= 25000;
  const spatialCells = checkSI ? new Map<string, number[]>() : null;
  const triCanons = checkSI ? new Int32Array(triangleCount * 3) : null;
  const triVerts = checkSI ? new Float32Array(triangleCount * 9) : null;
  const triBoxes = checkSI ? new Float32Array(triangleCount * 6) : null;
  const validTriFlags = checkSI ? new Uint8Array(triangleCount) : null;
  const cellSize = 0.045;

  if (outOfBoundsIndexCount === 0 && !hasInvalidNumbers) {
    for (let ti = 0; ti < triangleCount; ti++) {
      const t = ti * 3;
      const i0 = mesh.indices[t];
      const i1 = mesh.indices[t + 1];
      const i2 = mesh.indices[t + 2];

      const c0 = canonOf[i0];
      const c1 = canonOf[i1];
      const c2 = canonOf[i2];

      if (c0 === c1 || c1 === c2 || c2 === c0) {
        degenerateTriangleCount++;
        continue;
      }

      const sortedKey = [c0, c1, c2].sort((a, b) => a - b).join(':');
      if (seenTriKeys.has(sortedKey)) {
        duplicateTriangleCount++;
      } else {
        seenTriKeys.add(sortedKey);
      }

      const p0 = vertexAt(mesh.positions, i0);
      const p1 = vertexAt(mesh.positions, i1);
      const p2 = vertexAt(mesh.positions, i2);

      const edgeCross = crossVec3(subVec3(p1, p0), subVec3(p2, p0));
      const areaDoubled = lengthVec3(edgeCross);
      if (areaDoubled < 1e-12) {
        degenerateTriangleCount++;
        continue;
      }

      signedVolume += dotVec3(p0, crossVec3(p1, p2)) / 6;

      activeCanons.add(c0);
      activeCanons.add(c1);
      activeCanons.add(c2);
      adj[c0].push(c1, c2);
      adj[c1].push(c0, c2);
      adj[c2].push(c0, c1);

      const pairs: [number, number][] = [
        [c0, c1],
        [c1, c2],
        [c2, c0],
      ];
      for (const [u, v] of pairs) {
        const lo = Math.min(u, v);
        const hi = Math.max(u, v);
        const key = `${lo}:${hi}`;
        let stat = edges.get(key);
        if (!stat) {
          stat = { total: 0, forward: 0, backward: 0 };
          edges.set(key, stat);
        }
        stat.total++;
        if (u < v) stat.forward++;
        else stat.backward++;
      }

      if (spatialCells && triCanons && triVerts && triBoxes && validTriFlags) {
        validTriFlags[ti] = 1;
        triCanons[ti * 3] = c0;
        triCanons[ti * 3 + 1] = c1;
        triCanons[ti * 3 + 2] = c2;
        triVerts[ti * 9] = p0.x;
        triVerts[ti * 9 + 1] = p0.y;
        triVerts[ti * 9 + 2] = p0.z;
        triVerts[ti * 9 + 3] = p1.x;
        triVerts[ti * 9 + 4] = p1.y;
        triVerts[ti * 9 + 5] = p1.z;
        triVerts[ti * 9 + 6] = p2.x;
        triVerts[ti * 9 + 7] = p2.y;
        triVerts[ti * 9 + 8] = p2.z;

        const minX = Math.min(p0.x, p1.x, p2.x);
        const maxX = Math.max(p0.x, p1.x, p2.x);
        const minY = Math.min(p0.y, p1.y, p2.y);
        const maxY = Math.max(p0.y, p1.y, p2.y);
        const minZ = Math.min(p0.z, p1.z, p2.z);
        const maxZ = Math.max(p0.z, p1.z, p2.z);
        triBoxes[ti * 6] = minX;
        triBoxes[ti * 6 + 1] = minY;
        triBoxes[ti * 6 + 2] = minZ;
        triBoxes[ti * 6 + 3] = maxX;
        triBoxes[ti * 6 + 4] = maxY;
        triBoxes[ti * 6 + 5] = maxZ;

        const cx0 = Math.floor(minX / cellSize);
        const cx1 = Math.floor(maxX / cellSize);
        const cy0 = Math.floor(minY / cellSize);
        const cy1 = Math.floor(maxY / cellSize);
        const cz0 = Math.floor(minZ / cellSize);
        const cz1 = Math.floor(maxZ / cellSize);
        for (let cx = cx0; cx <= cx1; cx++) {
          for (let cy = cy0; cy <= cy1; cy++) {
            for (let cz = cz0; cz <= cz1; cz++) {
              const cellKey = `${cx},${cy},${cz}`;
              let arr = spatialCells.get(cellKey);
              if (!arr) {
                arr = [];
                spatialCells.set(cellKey, arr);
              }
              arr.push(ti);
            }
          }
        }
      }
    }
  }

  // Connected components count across active vertices
  let connectedComponentCount = 0;
  const visited = new Uint8Array(canonCount);
  const queue: number[] = [];
  for (const startC of activeCanons) {
    if (visited[startC]) continue;
    connectedComponentCount++;
    visited[startC] = 1;
    queue.length = 0;
    queue.push(startC);
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const nbrs = adj[cur];
      for (let i = 0; i < nbrs.length; i++) {
        const nb = nbrs[i];
        if (!visited[nb]) {
          visited[nb] = 1;
          queue.push(nb);
        }
      }
    }
  }

  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  let inconsistentWindingCount = 0;

  for (const stat of edges.values()) {
    if (stat.total === 1) {
      boundaryEdgeCount++;
    } else if (stat.total > 2) {
      nonManifoldEdgeCount++;
    } else if (stat.total === 2 && (stat.forward !== 1 || stat.backward !== 1)) {
      inconsistentWindingCount++;
    }
  }

  // Check spatial triangle self-intersections between non-adjacent triangles
  let selfIntersectionCount = 0;
  if (spatialCells && triCanons && triVerts && triBoxes && validTriFlags) {
    const testedPairs = new Set<number>();
    for (const bucket of spatialCells.values()) {
      if (bucket.length < 2) continue;
      for (let aIdx = 0; aIdx < bucket.length; aIdx++) {
        const ta = bucket[aIdx];
        const aC0 = triCanons[ta * 3];
        const aC1 = triCanons[ta * 3 + 1];
        const aC2 = triCanons[ta * 3 + 2];
        for (let bIdx = aIdx + 1; bIdx < bucket.length; bIdx++) {
          const tb = bucket[bIdx];
          const pairKey = ta < tb ? ta * triangleCount + tb : tb * triangleCount + ta;
          if (testedPairs.has(pairKey)) continue;
          testedPairs.add(pairKey);

          const bC0 = triCanons[tb * 3];
          const bC1 = triCanons[tb * 3 + 1];
          const bC2 = triCanons[tb * 3 + 2];
          if (
            aC0 === bC0 || aC0 === bC1 || aC0 === bC2 ||
            aC1 === bC0 || aC1 === bC1 || aC1 === bC2 ||
            aC2 === bC0 || aC2 === bC1 || aC2 === bC2
          ) {
            continue; // adjacent triangles share edge or vertex
          }

          if (
            triBoxes[ta * 6 + 3] < triBoxes[tb * 6] ||
            triBoxes[ta * 6] > triBoxes[tb * 6 + 3] ||
            triBoxes[ta * 6 + 4] < triBoxes[tb * 6 + 1] ||
            triBoxes[ta * 6 + 1] > triBoxes[tb * 6 + 4] ||
            triBoxes[ta * 6 + 5] < triBoxes[tb * 6 + 2] ||
            triBoxes[ta * 6 + 2] > triBoxes[tb * 6 + 5]
          ) {
            continue;
          }

          const ao = ta * 9;
          const bo = tb * 9;
          if (
            trianglesProperlyIntersect(
              { x: triVerts[ao], y: triVerts[ao + 1], z: triVerts[ao + 2] },
              { x: triVerts[ao + 3], y: triVerts[ao + 4], z: triVerts[ao + 5] },
              { x: triVerts[ao + 6], y: triVerts[ao + 7], z: triVerts[ao + 8] },
              { x: triVerts[bo], y: triVerts[bo + 1], z: triVerts[bo + 2] },
              { x: triVerts[bo + 3], y: triVerts[bo + 4], z: triVerts[bo + 5] },
              { x: triVerts[bo + 6], y: triVerts[bo + 7], z: triVerts[bo + 8] }
            )
          ) {
            selfIntersectionCount++;
          }
        }
      }
    }
  }

  // Bilateral L/R symmetry check around x = 0 (first-moment / bounding check)
  let leftWeightX = 0;
  let rightWeightX = 0;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i];
    if (x > 1e-4) leftWeightX += x;
    else if (x < -1e-4) rightWeightX += -x;
  }
  const denomSym = Math.max(1e-6, leftWeightX + rightWeightX);
  const symmetryScore = 1 - Math.abs(leftWeightX - rightWeightX) / denomSym;

  const groundAlignmentError = Number.isFinite(mesh.bounds.min[1])
    ? Math.abs(mesh.bounds.min[1])
    : Infinity;

  if (degenerateTriangleCount > 0) {
    issues.push(`${degenerateTriangleCount} degenerate triangles detected.`);
  }
  if (duplicateTriangleCount > 0) {
    issues.push(`${duplicateTriangleCount} duplicate triangles detected.`);
  }
  if (boundaryEdgeCount > 0) {
    issues.push(`${boundaryEdgeCount} open boundary edges detected (mesh is not watertight).`);
  }
  if (nonManifoldEdgeCount > 0) {
    issues.push(`${nonManifoldEdgeCount} non-manifold edges detected.`);
  }
  if (inconsistentWindingCount > 0) {
    issues.push(`${inconsistentWindingCount} shared edges have inconsistent winding.`);
  }
  if (selfIntersectionCount > 0) {
    issues.push(`${selfIntersectionCount} non-adjacent triangle self-intersections detected.`);
  }
  if (signedVolume <= 0 && triangleCount > 0 && !hasInvalidNumbers) {
    issues.push(`Enclosed signed volume is non-positive (${signedVolume.toFixed(6)}), indicating inverted winding.`);
  }

  let badNormals = 0;
  for (let i = 0; i < mesh.normals.length; i += 3) {
    const l = Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]);
    if (!Number.isFinite(l) || Math.abs(l - 1) > 1e-2) {
      badNormals++;
    }
  }
  if (badNormals > 0) {
    issues.push(`${badNormals} vertex normals are not normalized.`);
  }

  const isWatertight = boundaryEdgeCount === 0 && nonManifoldEdgeCount === 0 && triangleCount > 0;
  const isManifold = nonManifoldEdgeCount === 0 && inconsistentWindingCount === 0;
  const valid =
    !hasInvalidNumbers &&
    outOfBoundsIndexCount === 0 &&
    degenerateTriangleCount === 0 &&
    duplicateTriangleCount === 0 &&
    inconsistentWindingCount === 0 &&
    nonManifoldEdgeCount === 0 &&
    signedVolume > 0 &&
    badNormals === 0 &&
    triangleCount > 0;

  return {
    valid,
    vertexCount,
    triangleCount,
    hasInvalidNumbers,
    outOfBoundsIndexCount,
    degenerateTriangleCount,
    duplicateTriangleCount,
    inconsistentWindingCount,
    boundaryEdgeCount,
    nonManifoldEdgeCount,
    connectedComponentCount,
    selfIntersectionCount,
    isWatertight,
    isManifold,
    signedVolume,
    groundAlignmentError,
    symmetryScore,
    issues,
  };
}

export interface VertexCorrespondenceReport {
  matches: boolean;
  vertexCountA: number;
  vertexCountB: number;
  indexCountA: number;
  indexCountB: number;
  identicalIndices: boolean;
  identicalRegions: boolean;
  maxDisplacementMetres: number;
  rmsDisplacementMetres: number;
}

/**
 * Verifies topology-preserving 1:1 vertex and index correspondence between two meshes
 * generated at the same LOD tier across different presets or muscle/fat morph parameters.
 */
export function verifyVertexCorrespondence(
  meshA: MeshData,
  meshB: MeshData
): VertexCorrespondenceReport {
  const vertexCountA = meshA.positions.length / 3;
  const vertexCountB = meshB.positions.length / 3;
  const indexCountA = meshA.indices.length;
  const indexCountB = meshB.indices.length;

  let identicalIndices = indexCountA === indexCountB;
  if (identicalIndices) {
    for (let i = 0; i < indexCountA; i++) {
      if (meshA.indices[i] !== meshB.indices[i]) {
        identicalIndices = false;
        break;
      }
    }
  }

  let identicalRegions = true;
  if (meshA.regionIds && meshB.regionIds) {
    if (meshA.regionIds.length !== meshB.regionIds.length) {
      identicalRegions = false;
    } else {
      for (let i = 0; i < meshA.regionIds.length; i++) {
        if (meshA.regionIds[i] !== meshB.regionIds[i]) {
          identicalRegions = false;
          break;
        }
      }
    }
  }

  let maxSq = 0;
  let sumSq = 0;
  if (vertexCountA === vertexCountB && vertexCountA > 0) {
    for (let i = 0; i < meshA.positions.length; i += 3) {
      const dx = meshA.positions[i] - meshB.positions[i];
      const dy = meshA.positions[i + 1] - meshB.positions[i + 1];
      const dz = meshA.positions[i + 2] - meshB.positions[i + 2];
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq > maxSq) maxSq = dSq;
      sumSq += dSq;
    }
  }

  const matches = vertexCountA === vertexCountB && identicalIndices && identicalRegions;
  return {
    matches,
    vertexCountA,
    vertexCountB,
    indexCountA,
    indexCountB,
    identicalIndices,
    identicalRegions,
    maxDisplacementMetres: Math.sqrt(maxSq),
    rmsDisplacementMetres: vertexCountA > 0 ? Math.sqrt(sumSq / vertexCountA) : 0,
  };
}

export function verifyQuadCorrespondence(
  meshA: import('./quadMesh').QuadMeshData,
  meshB: import('./quadMesh').QuadMeshData
): {
  matches: boolean;
  vertexCountA: number;
  vertexCountB: number;
  quadCountA: number;
  quadCountB: number;
  identicalQuads: boolean;
  identicalRegions: boolean;
  identicalSubTags: boolean;
  maxDisplacementMetres: number;
  rmsDisplacementMetres: number;
} {
  const vertexCountA = meshA.positions.length / 3;
  const vertexCountB = meshB.positions.length / 3;
  const quadCountA = meshA.quads.length / 4;
  const quadCountB = meshB.quads.length / 4;

  let identicalQuads = meshA.quads.length === meshB.quads.length;
  if (identicalQuads) {
    for (let i = 0; i < meshA.quads.length; i++) {
      if (meshA.quads[i] !== meshB.quads[i]) {
        identicalQuads = false;
        break;
      }
    }
  }

  let identicalRegions = meshA.regionIds.length === meshB.regionIds.length;
  if (identicalRegions) {
    for (let i = 0; i < meshA.regionIds.length; i++) {
      if (meshA.regionIds[i] !== meshB.regionIds[i]) {
        identicalRegions = false;
        break;
      }
    }
  }

  let identicalSubTags = meshA.subTags.length === meshB.subTags.length;
  if (identicalSubTags) {
    for (let i = 0; i < meshA.subTags.length; i++) {
      if (meshA.subTags[i] !== meshB.subTags[i]) {
        identicalSubTags = false;
        break;
      }
    }
  }

  let maxSq = 0;
  let sumSq = 0;
  if (vertexCountA === vertexCountB && vertexCountA > 0) {
    for (let i = 0; i < meshA.positions.length; i += 3) {
      const dx = meshA.positions[i] - meshB.positions[i];
      const dy = meshA.positions[i + 1] - meshB.positions[i + 1];
      const dz = meshA.positions[i + 2] - meshB.positions[i + 2];
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq > maxSq) maxSq = dSq;
      sumSq += dSq;
    }
  }

  const matches =
    vertexCountA === vertexCountB &&
    identicalQuads &&
    identicalRegions &&
    identicalSubTags;

  return {
    matches,
    vertexCountA,
    vertexCountB,
    quadCountA,
    quadCountB,
    identicalQuads,
    identicalRegions,
    identicalSubTags,
    maxDisplacementMetres: Math.sqrt(maxSq),
    rmsDisplacementMetres: vertexCountA > 0 ? Math.sqrt(sumSq / vertexCountA) : 0,
  };
}
