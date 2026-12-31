import { MeshData } from '../types';
import { hexToLinearRgb, normalizeVec3, Vec3 } from './math';
import { computeBounds, computeVertexNormals } from './meshBuilder';

/**
 * Indexed pure-quadrilateral mesh representation serving as the control cage
 * for Catmull–Clark subdivision, true-quad wireframe rendering, and deterministic
 * triangulation into `MeshData`.
 */
export interface QuadMeshData {
  /** Packed XYZ vertex coordinates (3 floats per vertex). */
  positions: Float32Array;
  /** Packed UV coordinates (2 floats per vertex). */
  uvs: Float32Array;
  /** Linear RGB vertex colors (3 floats per vertex). */
  colors: Float32Array;
  /** Anatomical region ID per vertex (matches `AnatomicalRegionId`). */
  regionIds: Uint8Array;
  /** Optional fine-grained semantic vertex tag (e.g. breast ring, ear ring, seam loop). */
  subTags: Uint8Array;
  /** Optional fine-grained SDF lock region ID for REG_RANK subdivision inheritance (preserves regionIds 0..11). */
  sculptLockIds?: Uint8Array;
  /** Packed quadrilateral vertex indices (4 indices per CCW outward quad). */
  quads: Uint32Array;
  /** Optional named closed vertex loops for diagnostic overlays & rigging guides. */
  highlightLoops?: Array<{ id: string; colorHex: string; vertices: Uint32Array }>;
  /** Semantic metadata label for this mesh part. */
  partName: string;
}

/**
 * Mutable builder for constructing watertight pure-quad control cages with
 * stable vertex ordering and rich anatomical region/tag metadata.
 */
export class QuadControlCage {
  readonly positions: number[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly regionIds: number[] = [];
  readonly subTags: number[] = [];
  readonly sculptLockIds: number[] = [];
  private hasExplicitSculptLocks = false;
  readonly quads: number[] = [];
  readonly highlightLoops: Array<{ id: string; colorHex: string; vertices: number[] }> = [];
  private readonly defaultColor: [number, number, number];

  constructor(baseColorHex = '#bf8b63') {
    this.defaultColor = hexToLinearRgb(baseColorHex);
  }

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  get quadCount(): number {
    return this.quads.length / 4;
  }

  addVertex(
    x: number,
    y: number,
    z: number,
    regionId = 2,
    subTag = 0,
    uv: [number, number] = [0.5, 0.5],
    color: [number, number, number] = this.defaultColor
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(
      Number.isFinite(x) ? x : 0,
      Number.isFinite(y) ? y : 0,
      Number.isFinite(z) ? z : 0
    );
    this.uvs.push(
      Number.isFinite(uv[0]) ? uv[0] : 0.5,
      Number.isFinite(uv[1]) ? uv[1] : 0.5
    );
    this.colors.push(color[0], color[1], color[2]);
    this.regionIds.push(regionId);
    this.subTags.push(subTag);
    this.sculptLockIds.push(0);
    return idx;
  }

  setSculptLock(index: number, lockId: number): void {
    if (index >= 0 && index < this.sculptLockIds.length) {
      this.sculptLockIds[index] = lockId;
      if (lockId !== 0) this.hasExplicitSculptLocks = true;
    }
  }

  addVec(
    pos: Vec3,
    regionId = 2,
    subTag = 0,
    uv: [number, number] = [0.5, 0.5],
    color: [number, number, number] = this.defaultColor
  ): number {
    return this.addVertex(pos.x, pos.y, pos.z, regionId, subTag, uv, color);
  }

  getPosition(index: number): Vec3 {
    const o = index * 3;
    return {
      x: this.positions[o],
      y: this.positions[o + 1],
      z: this.positions[o + 2],
    };
  }

  setPosition(index: number, x: number, y: number, z: number): void {
    const o = index * 3;
    this.positions[o] = Number.isFinite(x) ? x : 0;
    this.positions[o + 1] = Number.isFinite(y) ? y : 0;
    this.positions[o + 2] = Number.isFinite(z) ? z : 0;
  }

  addQuad(a: number, b: number, c: number, d: number): void {
    this.quads.push(a, b, c, d);
  }

  addHighlightLoop(id: string, colorHex: string, vertices: readonly number[]): void {
    this.highlightLoops.push({ id, colorHex, vertices: [...vertices] });
  }

  toQuadMesh(partName = 'QuadControlCage'): QuadMeshData {
    return {
      positions: Float32Array.from(this.positions),
      uvs: Float32Array.from(this.uvs),
      colors: Float32Array.from(this.colors),
      regionIds: Uint8Array.from(this.regionIds),
      subTags: Uint8Array.from(this.subTags),
      sculptLockIds: this.hasExplicitSculptLocks ? Uint8Array.from(this.sculptLockIds) : undefined,
      quads: Uint32Array.from(this.quads),
      highlightLoops: this.highlightLoops.map((l) => ({
        id: l.id,
        colorHex: l.colorHex,
        vertices: Uint32Array.from(l.vertices),
      })),
      partName,
    };
  }
}

/**
 * Extracts the exact closed boundary vertex loop of a rectangular cutout window
 * `[r0..r1] x [c0..c1]` on a periodic row-major grid of column width `cols`.
 */
export function rectBoundaryLoop(
  grid: readonly (readonly number[])[],
  r0: number,
  r1: number,
  c0: number,
  c1: number,
  cols: number
): number[] {
  const mod = (c: number) => ((c % cols) + cols) % cols;
  const loop: number[] = [];
  for (let c = c0; c < c1; c++) loop.push(grid[r0][mod(c)]);
  for (let r = r0; r < r1; r++) loop.push(grid[r][mod(c1)]);
  for (let c = c1; c > c0; c--) loop.push(grid[r1][mod(c)]);
  for (let r = r1; r > r0; r--) loop.push(grid[r][mod(c0)]);
  return loop;
}

/**
 * Computes area-weighted smooth vertex normals directly from quadrilateral faces
 * using the diagonal cross product `(c - a) × (d - b)`.
 */
export function computeQuadVertexNormals(
  positions: Float32Array,
  quads: Uint32Array
): Float32Array {
  const vCount = positions.length / 3;
  const normals = new Float32Array(positions.length);
  const qCount = quads.length / 4;

  for (let q = 0; q < qCount; q++) {
    const o = q * 4;
    const a = quads[o];
    const b = quads[o + 1];
    const c = quads[o + 2];
    const d = quads[o + 3];

    const ux = positions[c * 3] - positions[a * 3];
    const uy = positions[c * 3 + 1] - positions[a * 3 + 1];
    const uz = positions[c * 3 + 2] - positions[a * 3 + 2];
    const vx = positions[d * 3] - positions[b * 3];
    const vy = positions[d * 3 + 1] - positions[b * 3 + 1];
    const vz = positions[d * 3 + 2] - positions[b * 3 + 2];

    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;

    for (const vi of [a, b, c, d]) {
      normals[vi * 3] += nx;
      normals[vi * 3 + 1] += ny;
      normals[vi * 3 + 2] += nz;
    }
  }

  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const n = normalizeVec3({ x: normals[o], y: normals[o + 1], z: normals[o + 2] });
    normals[o] = n.x;
    normals[o + 1] = n.y;
    normals[o + 2] = n.z;
  }
  return normals;
}

/**
 * Extracts unique undirected quad edge line segments (2 vertices × 3 floats per edge)
 * for true-quad wireframe rendering without triangle diagonal clutter.
 */
export function extractQuadWireframePositions(quadMesh: QuadMeshData): Float32Array {
  const { positions, quads } = quadMesh;
  const qCount = quads.length / 4;
  const seen = new Set<number>();
  const vCount = positions.length / 3;
  const edgeList: number[] = [];

  for (let q = 0; q < qCount; q++) {
    const o = q * 4;
    const a = quads[o];
    const b = quads[o + 1];
    const c = quads[o + 2];
    const d = quads[o + 3];
    const pairs: [number, number][] = [
      [a, b],
      [b, c],
      [c, d],
      [d, a],
    ];
    for (const [u, v] of pairs) {
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      // Exact canonical numeric key (safe up to 67M vertices in JS Number double precision)
      const key = lo * vCount + hi;
      if (seen.has(key)) continue;
      seen.add(key);
      edgeList.push(
        positions[lo * 3],
        positions[lo * 3 + 1],
        positions[lo * 3 + 2],
        positions[hi * 3],
        positions[hi * 3 + 1],
        positions[hi * 3 + 2]
      );
    }
  }
  return Float32Array.from(edgeList);
}

/**
 * Deterministically triangulates a pure-quad mesh into `MeshData`.
 * Fixed `(a,b,c), (a,c,d)` diagonal split preserves 1:1 triangle index correspondence
 * across morphs and presets (never flipping diagonals dynamically based on shape).
 * Uses `quadSmoothNormals = true` for crisp organic shading or computes triangle normals.
 */
export function triangulateQuadMesh(
  quadMesh: QuadMeshData,
  options: { clampGroundY?: boolean; quadSmoothNormals?: boolean } = {}
): { mesh: MeshData; yOffsetApplied: number; quadWirePositions: Float32Array } {
  const { clampGroundY = false, quadSmoothNormals = false } = options;
  const positions = Float32Array.from(quadMesh.positions);
  let yOffsetApplied = 0;

  if (clampGroundY && positions.length >= 3) {
    let minY = Infinity;
    for (let i = 1; i < positions.length; i += 3) {
      if (positions[i] < minY) minY = positions[i];
    }
    if (Number.isFinite(minY) && Math.abs(minY) > 1e-7) {
      yOffsetApplied = -minY;
      for (let i = 1; i < positions.length; i += 3) {
        positions[i] += yOffsetApplied;
      }
    }
  }

  const qCount = quadMesh.quads.length / 4;
  const indices = new Uint32Array(qCount * 6);
  for (let q = 0; q < qCount; q++) {
    const qo = q * 4;
    const to = q * 6;
    const a = quadMesh.quads[qo];
    const b = quadMesh.quads[qo + 1];
    const c = quadMesh.quads[qo + 2];
    const d = quadMesh.quads[qo + 3];
    indices[to] = a;
    indices[to + 1] = b;
    indices[to + 2] = c;
    indices[to + 3] = a;
    indices[to + 4] = c;
    indices[to + 5] = d;
  }

  const normals = quadSmoothNormals
    ? computeQuadVertexNormals(positions, quadMesh.quads)
    : computeVertexNormals(positions, indices);

  const bounds = computeBounds(positions);
  const adjustedQuadMesh = yOffsetApplied !== 0 ? { ...quadMesh, positions } : quadMesh;

  return {
    mesh: {
      positions,
      normals,
      uvs: Float32Array.from(quadMesh.uvs),
      colors: Float32Array.from(quadMesh.colors),
      regionIds: Uint8Array.from(quadMesh.regionIds),
      indices,
      bounds,
      partName: quadMesh.partName,
    },
    yOffsetApplied,
    quadWirePositions: extractQuadWireframePositions(adjustedQuadMesh),
  };
}
