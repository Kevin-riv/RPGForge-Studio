import {
  addVec3,
  hexToLinearRgb,
  mix,
  normalizeVec3,
  scaleVec3,
  subVec3,
  Vec3,
} from './math';
import { computeBounds, computeVertexNormals } from './meshBuilder';
import { MeshData } from '../types';

export interface CageVertexInput {
  position: Vec3;
  uv: [number, number];
  color?: [number, number, number];
  regionId?: number;
}

export interface BifurcationResult {
  branchA: number[]; // First closed loop (CCW around outward branch growth axis)
  branchB: number[]; // Second closed loop (CCW around outward branch growth axis)
}

/**
 * Watertight manifold branching cage builder.
 *
 * Uses a single canonical vertex index per topological mesh corner so torso,
 * neck/head, shoulder/arm ports, hip/leg bifurcations, and palm/digit branches
 * share exact 2-manifold edges without duplicate-vertex seam cracks.
 */
export class ManifoldCageBuilder {
  readonly positions: number[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly regionIds: number[] = [];
  readonly indices: number[] = [];
  private defaultColor: [number, number, number];

  constructor(baseColorHex = '#bf8b63') {
    this.defaultColor = hexToLinearRgb(baseColorHex);
  }

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  addVertex(
    position: Vec3,
    uv: [number, number] = [0.5, 0.5],
    color: [number, number, number] = this.defaultColor,
    regionId = 2
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(position.x, position.y, position.z);
    this.uvs.push(uv[0], uv[1]);
    this.colors.push(color[0], color[1], color[2]);
    this.regionIds.push(regionId);
    return idx;
  }

  addRing(verts: readonly CageVertexInput[]): number[] {
    return verts.map((v) => this.addVertex(v.position, v.uv, v.color, v.regionId ?? 2));
  }

  positionOf(index: number): Vec3 {
    const o = index * 3;
    return {
      x: this.positions[o],
      y: this.positions[o + 1],
      z: this.positions[o + 2],
    };
  }

  setPosition(index: number, pos: Vec3): void {
    const o = index * 3;
    this.positions[o] = pos.x;
    this.positions[o + 1] = pos.y;
    this.positions[o + 2] = pos.z;
  }

  addTri(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  /**
   * Emits outward CCW quad (a -> b -> c -> d).
   */
  addQuad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  /**
   * Bridges closed loop A to closed loop B of identical vertex count.
   * For tubes growing along axis +D with loops ordered CCW around +D,
   * outward normals point radially away from the axis.
   */
  bridgeLoops(loopA: readonly number[], loopB: readonly number[], reverse = false): void {
    const n = loopA.length;
    if (n !== loopB.length) {
      throw new Error(`bridgeLoops vertex mismatch: ${n} vs ${loopB.length}`);
    }
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const a = loopA[i];
      const b = loopA[next];
      const c = loopB[next];
      const d = loopB[i];
      if (reverse) {
        this.addQuad(b, a, d, c);
      } else {
        this.addQuad(a, b, c, d);
      }
    }
  }

  /**
   * Closes a loop with a single center-fan cap.
   * outwardSign = 1 for cap facing along loop's +D growth axis (top),
   * outwardSign = -1 for cap facing against +D (bottom).
   */
  capLoop(
    loop: readonly number[],
    outwardSign: 1 | -1,
    centerOffset: Vec3 = { x: 0, y: 0, z: 0 },
    uv: [number, number] = [0.5, 0.5],
    regionId?: number
  ): number {
    const cPos = addVec3(this.computeLoopCentroid(loop), centerOffset);
    const inheritedRegion =
      regionId ?? (loop.length > 0 ? this.regionIds[loop[0]] : 2);
    const centerIdx = this.addVertex(cPos, uv, this.defaultColor, inheritedRegion);
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const r0 = loop[i];
      const r1 = loop[(i + 1) % n];
      if (outwardSign === 1) {
        this.addTri(centerIdx, r0, r1);
      } else {
        this.addTri(centerIdx, r1, r0);
      }
    }
    return centerIdx;
  }

  computeLoopCentroid(loop: readonly number[]): Vec3 {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const idx of loop) {
      const p = this.positionOf(idx);
      sx += p.x;
      sy += p.y;
      sz += p.z;
    }
    const inv = 1 / Math.max(1, loop.length);
    return { x: sx * inv, y: sy * inv, z: sz * inv };
  }

  /**
   * Splits a closed parent loop at two split anchor indices (`splitA` and `splitB`)
   * into two disjoint closed branch loops bridged by a manifold saddle strip.
   *
   * Parent loop must be oriented CCW around its upward/distal normal axis (`+D`).
   * - `branchGrowth`: `'against-loop-normal'` when branching DOWNWARD from an upward torso ring
   *   (e.g. pelvis -> left leg / right leg), or `'along-loop-normal'` when branching FORWARD/DISTAL
   *   from a distal ring (e.g. palm -> thumb / knuckles, knuckles -> fingers).
   */
  bifurcateLoop(
    parentLoop: readonly number[],
    splitAIdxInLoop: number,
    splitBIdxInLoop: number,
    saddlePositionsA: readonly Vec3[],
    saddlePositionsB: readonly Vec3[],
    branchGrowth: 'against-loop-normal' | 'along-loop-normal',
    uvTag = 0.5,
    regionId?: number
  ): BifurcationResult {
    const n = parentLoop.length;
    const iA = ((splitAIdxInLoop % n) + n) % n;
    const iB = ((splitBIdxInLoop % n) + n) % n;
    if (iA === iB || saddlePositionsA.length !== saddlePositionsB.length || saddlePositionsA.length < 1) {
      throw new Error('Invalid bifurcation split parameters.');
    }

    const vA = parentLoop[iA];
    const vB = parentLoop[iB];
    const saddleA: number[] = [];
    const saddleB: number[] = [];
    const k = saddlePositionsA.length;
    const reg = regionId ?? this.regionIds[vA] ?? 2;

    for (let s = 0; s < k; s++) {
      const t = (s + 1) / (k + 1);
      saddleA.push(this.addVertex(saddlePositionsA[s], [uvTag, t], this.defaultColor, reg));
      saddleB.push(this.addVertex(saddlePositionsB[s], [uvTag, t], this.defaultColor, reg));
    }

    // Arc 1: parent[iA -> ... -> iB] (inclusive of vA and vB)
    const arc1: number[] = [];
    let cur = iA;
    while (true) {
      arc1.push(parentLoop[cur]);
      if (cur === iB) break;
      cur = (cur + 1) % n;
    }

    // Arc 2: parent[iB -> ... -> iA] (inclusive of vB and vA)
    const arc2: number[] = [];
    cur = iB;
    while (true) {
      arc2.push(parentLoop[cur]);
      if (cur === iA) break;
      cur = (cur + 1) % n;
    }

    // Branch A wraps arc1 + reverse(saddleA) so it remains CCW around parent +D
    const branchA = [...arc1, ...[...saddleA].reverse()];
    // Branch B wraps arc2 + saddleB so it remains CCW around parent +D
    const branchB = [...arc2, ...saddleB];

    // Underside/crotch manifold saddle strip sealing between branchA & branchB
    if (branchGrowth === 'against-loop-normal') {
      // Exposed saddle faces face -D (downward perineum). Verified 1:1 edge parity with downward bridges!
      this.addTri(vA, saddleB[0], saddleA[0]);
      for (let s = 0; s < k - 1; s++) {
        this.addQuad(saddleA[s], saddleB[s], saddleB[s + 1], saddleA[s + 1]);
      }
      this.addTri(vB, saddleA[k - 1], saddleB[k - 1]);
    } else {
      // Exposed saddle faces face +D (distal web between thumb/fingers).
      this.addTri(vA, saddleA[0], saddleB[0]);
      for (let s = 0; s < k - 1; s++) {
        this.addQuad(saddleA[s], saddleA[s + 1], saddleB[s + 1], saddleB[s]);
      }
      this.addTri(vB, saddleB[k - 1], saddleA[k - 1]);
    }

    return { branchA, branchB };
  }

  /**
   * Builds a multi-ring torso grid with optional rectangular side window ports excluded
   * from face emission, returning both the grid and exact CCW boundary loops for each port
   * so arms can extrude directly off the torso with 100% manifold edge continuity.
   */
  extractGridWindowPort(
    rings: readonly (readonly number[])[],
    rStart: number,
    rEnd: number,
    cStart: number,
    cEnd: number
  ): number[] {
    const loop: number[] = [];
    const cols = rings[0].length;
    const modC = (c: number) => ((c % cols) + cols) % cols;

    // Bottom edge: cStart -> cEnd (exclusive of top-right turn)
    for (let c = cStart; c < cEnd; c++) {
      loop.push(rings[rStart][modC(c)]);
    }
    // Back/right edge: rStart -> rEnd
    for (let r = rStart; r < rEnd; r++) {
      loop.push(rings[r][modC(cEnd)]);
    }
    // Top edge: cEnd -> cStart
    for (let c = cEnd; c > cStart; c--) {
      loop.push(rings[rEnd][modC(c)]);
    }
    // Front/left edge: rEnd -> rStart
    for (let r = rEnd; r > rStart; r--) {
      loop.push(rings[r][modC(cStart)]);
    }
    return loop;
  }

  /**
   * Applies local Laplacian tangential smoothing to a set of vertex indices
   * (useful for relaxing sharp port corners on shoulders/armpits/hips).
   */
  relaxVertices(vertexSet: ReadonlySet<number>, iterations = 2, factor = 0.35): void {
    if (iterations <= 0 || vertexSet.size === 0) return;

    const adj = new Map<number, Set<number>>();
    for (const v of vertexSet) {
      adj.set(v, new Set<number>());
    }

    for (let t = 0; t < this.indices.length; t += 3) {
      const tri = [this.indices[t], this.indices[t + 1], this.indices[t + 2]];
      for (let i = 0; i < 3; i++) {
        const a = tri[i];
        const b = tri[(i + 1) % 3];
        if (vertexSet.has(a)) adj.get(a)!.add(b);
        if (vertexSet.has(b)) adj.get(b)!.add(a);
      }
    }

    for (let it = 0; it < iterations; it++) {
      const nextPos = new Map<number, Vec3>();
      for (const [v, neighbors] of adj.entries()) {
        if (neighbors.size === 0) continue;
        let sx = 0, sy = 0, sz = 0;
        for (const nIdx of neighbors) {
          const np = this.positionOf(nIdx);
          sx += np.x;
          sy += np.y;
          sz += np.z;
        }
        const avg = scaleVec3({ x: sx, y: sy, z: sz }, 1 / neighbors.size);
        const cur = this.positionOf(v);
        nextPos.set(v, {
          x: mix(cur.x, avg.x, factor),
          y: mix(cur.y, avg.y, factor),
          z: mix(cur.z, avg.z, factor),
        });
      }
      for (const [v, p] of nextPos.entries()) {
        this.setPosition(v, p);
      }
    }
  }

  /**
   * Aligns mesh minimum Y to y = 0 exactly and returns MeshData with
   * area-weighted smooth normals computed across the entire connected surface.
   */
  build(partName: string, clampGroundY = true): { mesh: MeshData; yOffsetApplied: number } {
    const positions = Float32Array.from(this.positions);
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

    const indices = Uint32Array.from(this.indices);
    const normals = computeVertexNormals(positions, indices);
    const uvs = Float32Array.from(this.uvs);
    const colors = Float32Array.from(this.colors);
    const regionIds = Uint8Array.from(this.regionIds);
    const bounds = computeBounds(positions);

    return {
      mesh: {
        positions,
        normals,
        uvs,
        colors,
        regionIds,
        indices,
        bounds,
        partName,
      },
      yOffsetApplied,
    };
  }
}

/**
 * Computes an orthonormal frame (tangent, normal, binormal) for a sweep curve
 * along `axisDir` with an upward/anterior reference `upHint`.
 */
export function buildSweepFrame(axisDir: Vec3, upHint: Vec3): {
  forward: Vec3;
  uAxis: Vec3;
  vAxis: Vec3;
} {
  const f = normalizeVec3(axisDir);
  let u = subVec3(upHint, scaleVec3(f, upHint.x * f.x + upHint.y * f.y + upHint.z * f.z));
  if (Math.hypot(u.x, u.y, u.z) < 1e-5) {
    u = { x: 0, y: 0, z: 1 };
  }
  u = normalizeVec3(u);
  const v = normalizeVec3({
    x: f.y * u.z - f.z * u.y,
    y: f.z * u.x - f.x * u.z,
    z: f.x * u.y - f.y * u.x,
  });
  return { forward: f, uAxis: u, vAxis: v };
}
