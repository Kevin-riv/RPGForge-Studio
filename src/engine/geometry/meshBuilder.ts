import { CrossSectionRing } from './crossSection';
import { MeshBounds, MeshData } from '../types';
import { crossVec3, hexToLinearRgb, normalizeVec3, subVec3, Vec3 } from './math';

export interface LoftMeshOptions {
  partName?: string;
  capBottom?: boolean;
  capTop?: boolean;
  baseColorHex?: string;
  colorAt?: (pos: Vec3, u: number, v: number) => [number, number, number];
  /** If true, duplicate the u=0/u=1 seam column for continuous cylindrical UV wrapping. */
  duplicateUvSeam?: boolean;
}

export interface MutableMeshBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

export function createMutableBuffers(): MutableMeshBuffers {
  return {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    indices: [],
  };
}

export function appendVertex(
  buf: MutableMeshBuffers,
  pos: Vec3,
  uv: [number, number],
  color: [number, number, number],
  normal: Vec3 = { x: 0, y: 1, z: 0 }
): number {
  const index = buf.positions.length / 3;
  buf.positions.push(pos.x, pos.y, pos.z);
  buf.normals.push(normal.x, normal.y, normal.z);
  buf.uvs.push(uv[0], uv[1]);
  buf.colors.push(color[0], color[1], color[2]);
  return index;
}

/**
 * Connects two adjacent closed rings of equal vertex count with outward CCW triangles.
 * Ring A is lower (y0), Ring B is upper (y1).
 * Ring vertices wrap CCW around +Y (+Z -> +X -> -Z -> -X).
 */
export function bridgeRings(
  indices: number[],
  ringAIndices: readonly number[],
  ringBIndices: readonly number[],
  hasSeamDuplicate: boolean
): void {
  const count = ringAIndices.length;
  if (count !== ringBIndices.length) {
    throw new Error(`Ring mismatch: ${count} vs ${ringBIndices.length}`);
  }
  const quads = hasSeamDuplicate ? count - 1 : count;
  for (let i = 0; i < quads; i++) {
    const next = hasSeamDuplicate ? i + 1 : (i + 1) % count;
    const a = ringAIndices[i];
    const b = ringAIndices[next];
    const c = ringBIndices[next];
    const d = ringBIndices[i];
    // Outward CCW: (a, b, c) and (a, c, d)
    indices.push(a, b, c, a, c, d);
  }
}

/**
 * Adds a watertight triangle-fan cap to a closed ring.
 * Uses outward CCW winding matching `bridgeRings`:
 * - Top cap (+Y normal): (center, ring[i], ring[next])
 * - Bottom cap (-Y normal): (center, ring[next], ring[i])
 */
export function capRing(
  buf: MutableMeshBuffers,
  ring: CrossSectionRing,
  ringIndices: readonly number[],
  side: 'bottom' | 'top',
  color: [number, number, number],
  hasSeamDuplicate: boolean
): number {
  const centerIndex = appendVertex(
    buf,
    ring.center,
    [0.5, side === 'top' ? 1 : 0],
    color,
    { x: 0, y: side === 'top' ? 1 : -1, z: 0 }
  );

  const count = ringIndices.length;
  const quads = hasSeamDuplicate ? count - 1 : count;
  for (let i = 0; i < quads; i++) {
    const next = hasSeamDuplicate ? i + 1 : (i + 1) % count;
    const r0 = ringIndices[i];
    const r1 = ringIndices[next];
    if (side === 'top') {
      buf.indices.push(centerIndex, r0, r1);
    } else {
      buf.indices.push(centerIndex, r1, r0);
    }
  }
  return centerIndex;
}

/**
 * Computes area-weighted smooth vertex normals over an indexed triangle mesh.
 * Welds split UV seam vertices by quantized 3D position so normal shading is
 * completely continuous across the UV wrap seam!
 */
export function computeVertexNormals(
  positions: Float32Array,
  indices: Uint32Array
): Float32Array {
  const vertexCount = positions.length / 3;
  const normals = new Float32Array(positions.length);

  // Map vertices at identical 3D positions to a shared accumulator bucket
  const bucketOf = new Int32Array(vertexCount);
  const bucketMap = new Map<string, number>();
  let bucketCount = 0;

  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const key = `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
    let bucket = bucketMap.get(key);
    if (bucket === undefined) {
      bucket = bucketCount++;
      bucketMap.set(key, bucket);
    }
    bucketOf[i] = bucket;
  }

  const accum = new Float32Array(bucketCount * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t];
    const i1 = indices[t + 1];
    const i2 = indices[t + 2];

    const p0: Vec3 = {
      x: positions[i0 * 3],
      y: positions[i0 * 3 + 1],
      z: positions[i0 * 3 + 2],
    };
    const p1: Vec3 = {
      x: positions[i1 * 3],
      y: positions[i1 * 3 + 1],
      z: positions[i1 * 3 + 2],
    };
    const p2: Vec3 = {
      x: positions[i2 * 3],
      y: positions[i2 * 3 + 1],
      z: positions[i2 * 3 + 2],
    };

    // Unnormalized cross product weights by 2 * triangle area
    const faceN = crossVec3(subVec3(p1, p0), subVec3(p2, p0));
    for (const v of [i0, i1, i2]) {
      const b = bucketOf[v] * 3;
      accum[b] += faceN.x;
      accum[b + 1] += faceN.y;
      accum[b + 2] += faceN.z;
    }
  }

  for (let i = 0; i < vertexCount; i++) {
    const b = bucketOf[i] * 3;
    const n = normalizeVec3({
      x: accum[b],
      y: accum[b + 1],
      z: accum[b + 2],
    });
    normals[i * 3] = n.x;
    normals[i * 3 + 1] = n.y;
    normals[i * 3 + 2] = n.z;
  }

  return normals;
}

export function computeBounds(positions: Float32Array): MeshBounds {
  if (positions.length === 0) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
  }
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const val = positions[i + k];
      if (val < min[k]) min[k] = val;
      if (val > max[k]) max[k] = val;
    }
  }
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

/**
 * Builds a complete indexed, outward-wound, smooth-normal lofted mesh from an
 * ordered sequence of cross-section rings (bottom to top).
 */
export function buildLoftedMesh(
  rings: readonly CrossSectionRing[],
  options: LoftMeshOptions = {}
): MeshData {
  if (rings.length < 2) {
    throw new Error('buildLoftedMesh requires at least 2 cross-section rings.');
  }

  const capBottom = options.capBottom ?? true;
  const capTop = options.capTop ?? true;
  const duplicateSeam = options.duplicateUvSeam ?? true;
  const defaultColor = hexToLinearRgb(options.baseColorHex ?? '#bf8b63');

  const buf = createMutableBuffers();
  const ringIndices: number[][] = [];

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    const row: number[] = [];
    for (let i = 0; i < ring.vertices.length; i++) {
      const vtx = ring.vertices[i];
      const col = options.colorAt
        ? options.colorAt(vtx.position, vtx.u, ring.v)
        : defaultColor;
      row.push(appendVertex(buf, vtx.position, [vtx.u, ring.v], col));
    }
    if (duplicateSeam && ring.vertices.length > 0) {
      const first = ring.vertices[0];
      const col = options.colorAt
        ? options.colorAt(first.position, 1, ring.v)
        : defaultColor;
      row.push(appendVertex(buf, first.position, [1, ring.v], col));
    }
    ringIndices.push(row);
  }

  for (let r = 0; r < ringIndices.length - 1; r++) {
    bridgeRings(buf.indices, ringIndices[r], ringIndices[r + 1], duplicateSeam);
  }

  if (capBottom) {
    const bottomCol = options.colorAt
      ? options.colorAt(rings[0].center, 0.5, 0)
      : defaultColor;
    capRing(buf, rings[0], ringIndices[0], 'bottom', bottomCol, duplicateSeam);
  }

  if (capTop) {
    const topRing = rings[rings.length - 1];
    const topCol = options.colorAt
      ? options.colorAt(topRing.center, 0.5, 1)
      : defaultColor;
    capRing(
      buf,
      topRing,
      ringIndices[ringIndices.length - 1],
      'top',
      topCol,
      duplicateSeam
    );
  }

  const positions = Float32Array.from(buf.positions);
  const indices = Uint32Array.from(buf.indices);
  const normals = computeVertexNormals(positions, indices);
  const uvs = Float32Array.from(buf.uvs);
  const colors = Float32Array.from(buf.colors);
  const bounds = computeBounds(positions);

  return {
    positions,
    normals,
    uvs,
    colors,
    indices,
    bounds,
    partName: options.partName ?? 'ProceduralLoft',
  };
}
