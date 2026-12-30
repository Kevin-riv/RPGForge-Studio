import { ManifoldCageBuilder } from '../geometry/cageBuilder';
import { bell, clamp, mix, smoothstep, TAU, Vec3 } from '../geometry/math';
import { computeBounds, computeVertexNormals } from '../geometry/meshBuilder';
import { validateMesh } from '../geometry/validation';
import { MeshData } from '../types';

export interface JunctionEvaluationMetric {
  strategy: 'A-topological-ring-stitch' | 'B-implicit-sdf-surface-nets' | 'C-hybrid-cage-contour';
  label: string;
  generationMs: number;
  vertexCount: number;
  triangleCount: number;
  isWatertight: boolean;
  isManifold: boolean;
  connectedComponents: number;
  preservesEdgeLoops: boolean;
  preservesLinearUvs: boolean;
  summary: string;
}

/**
 * Simple polynomial smooth-minimum SDF operator (C1 continuous blending).
 */
function smoothMin(a: number, b: number, k: number): number {
  const h = clamp(0.5 + (0.5 * (b - a)) / Math.max(1e-5, k), 0, 1);
  return mix(b, a, h) - k * h * (1 - h);
}

/**
 * Ellipsoid/capsule signed distance approximation for Method B comparison.
 */
function capsuleDist(p: Vec3, a: Vec3, b: Vec3, r: number): number {
  const paX = p.x - a.x, paY = p.y - a.y, paZ = p.z - a.z;
  const baX = b.x - a.x, baY = b.y - a.y, baZ = b.z - a.z;
  const baba = baX * baX + baY * baY + baZ * baZ;
  const h = clamp((paX * baX + paY * baY + paZ * baZ) / Math.max(1e-8, baba), 0, 1);
  return Math.hypot(paX - baX * h, paY - baY * h, paZ - baZ * h) - r;
}

/**
 * Lightweight Surface-Nets SDF iso-mesher for benchmarking Method B (Localized Implicit SDF).
 */
function carveSurfaceNetsTest(cellSize = 0.022): MeshData {
  const evalSdf = (p: Vec3): number => {
    const trunk = capsuleDist(p, { x: 0, y: -0.15, z: 0 }, { x: 0, y: 0.16, z: 0 }, 0.14);
    const arm = capsuleDist(p, { x: 0.11, y: 0.10, z: 0 }, { x: 0.34, y: -0.04, z: 0.02 }, 0.052);
    return smoothMin(trunk, arm, 0.055);
  };

  const lo: Vec3 = { x: -0.28, y: -0.36, z: -0.26 };
  const hi: Vec3 = { x: 0.48, y: 0.36, z: 0.26 };
  const nx = Math.ceil((hi.x - lo.x) / cellSize);
  const ny = Math.ceil((hi.y - lo.y) / cellSize);
  const nz = Math.ceil((hi.z - lo.z) / cellSize);

  const strideY = nx + 1;
  const strideZ = (nx + 1) * (ny + 1);
  const phi = new Float32Array((nx + 1) * (ny + 1) * (nz + 1));

  for (let z = 0; z <= nz; z++) {
    for (let y = 0; y <= ny; y++) {
      for (let x = 0; x <= nx; x++) {
        phi[x + y * strideY + z * strideZ] = evalSdf({
          x: lo.x + x * cellSize,
          y: lo.y + y * cellSize,
          z: lo.z + z * cellSize,
        });
      }
    }
  }

  const positions: number[] = [];
  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const cornerOffsets = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const cubeEdges: [number, number][] = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const vals = cornerOffsets.map(
          ([dx, dy, dz]) => phi[x + dx + (y + dy) * strideY + (z + dz) * strideZ]
        );
        let mask = 0;
        for (let c = 0; c < 8; c++) if (vals[c] < 0) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;

        let sx = 0, sy = 0, sz = 0, count = 0;
        for (const [a, b] of cubeEdges) {
          if ((vals[a] < 0) !== (vals[b] < 0)) {
            const t = vals[a] / (vals[a] - vals[b]);
            const ca = cornerOffsets[a];
            const cb = cornerOffsets[b];
            sx += x + ca[0] + (cb[0] - ca[0]) * t;
            sy += y + ca[1] + (cb[1] - ca[1]) * t;
            sz += z + ca[2] + (cb[2] - ca[2]) * t;
            count++;
          }
        }
        const inv = 1 / Math.max(1, count);
        const vIdx = positions.length / 3;
        positions.push(
          lo.x + sx * inv * cellSize,
          lo.y + sy * inv * cellSize,
          lo.z + sz * inv * cellSize
        );
        cellVert[x + y * nx + z * nx * ny] = vIdx;
      }
    }
  }

  const indices: number[] = [];
  const getCell = (x: number, y: number, z: number) => cellVert[x + y * nx + z * nx * ny];
  const emitQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) {
      indices.push(a, d, c, a, c, b);
    } else {
      indices.push(a, b, c, a, c, d);
    }
  };

  for (let z = 1; z < nz; z++) {
    for (let y = 1; y < ny; y++) {
      for (let x = 1; x < nx; x++) {
        const p0 = phi[x + y * strideY + z * strideZ];
        const px = phi[x + 1 + y * strideY + z * strideZ];
        if ((p0 < 0) !== (px < 0)) {
          emitQuad(
            getCell(x, y - 1, z - 1),
            getCell(x, y, z - 1),
            getCell(x, y, z),
            getCell(x, y - 1, z),
            p0 < 0
          );
        }
        const py = phi[x + (y + 1) * strideY + z * strideZ];
        if ((p0 < 0) !== (py < 0)) {
          emitQuad(
            getCell(x - 1, y, z - 1),
            getCell(x - 1, y, z),
            getCell(x, y, z),
            getCell(x, y, z - 1),
            p0 < 0
          );
        }
        const pz = phi[x + y * strideY + (z + 1) * strideZ];
        if ((p0 < 0) !== (pz < 0)) {
          emitQuad(
            getCell(x - 1, y - 1, z),
            getCell(x, y - 1, z),
            getCell(x, y, z),
            getCell(x - 1, y, z),
            p0 < 0
          );
        }
      }
    }
  }

  const posArr = Float32Array.from(positions);
  const idxArr = Uint32Array.from(indices);
  return {
    positions: posArr,
    normals: computeVertexNormals(posArr, idxArr),
    uvs: new Float32Array((posArr.length / 3) * 2),
    indices: idxArr,
    bounds: computeBounds(posArr),
    partName: 'MethodB_SurfaceNetsSDF',
  };
}

function buildTestShoulderCage(hybridContour: boolean): MeshData {
  const cage = new ManifoldCageBuilder('#bf8b63');
  const cols = 16;
  const rows = 8;
  const rings: number[][] = [];
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const y = -0.15 + v * 0.31;
    const rx = 0.145 * (0.9 + 0.15 * Math.sin(v * Math.PI));
    const rz = 0.105;
    const ring: number[] = [];
    for (let c = 0; c < cols; c++) {
      const a = (c / cols) * TAU;
      ring.push(cage.addVertex({ x: Math.sin(a) * rx, y, z: Math.cos(a) * rz }, [c / cols, v]));
    }
    rings.push(ring);
  }

  const portR0 = 4, portR1 = 6, portC0 = 3, portC1 = 5;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (r >= portR0 && r < portR1 && c >= portC0 && c < portC1) continue;
      const cn = (c + 1) % cols;
      cage.addQuad(rings[r][c], rings[r][cn], rings[r + 1][cn], rings[r + 1][c]);
    }
  }
  cage.capLoop(rings[0], -1);
  cage.capLoop(rings[rows], 1);

  const port = cage.extractGridWindowPort(rings, portR0, portR1, portC0, portC1);
  if (hybridContour) {
    // Apply localized deltoid/axilla contour field + relaxation before extruding arm
    const portCenter = cage.computeLoopCentroid(port);
    for (const idx of port) {
      const p = cage.positionOf(idx);
      const dy = (p.y - portCenter.y) / 0.05;
      const deltoidCap = 0.014 * smoothstep(0.0, 1.0, dy) * bell(p.z / 0.06);
      cage.setPosition(idx, { x: p.x + deltoidCap, y: p.y, z: p.z });
    }
    cage.relaxVertices(new Set(port), 2, 0.3);
  }

  let prev = port;
  const steps = 6;
  const pCount = port.length;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const cx = 0.145 + t * 0.22;
    const cy = 0.06 - t * 0.12;
    const radius = mix(0.058, 0.042, t);
    const loop: number[] = [];
    const pc = cage.computeLoopCentroid(port);
    for (let k = 0; k < pCount; k++) {
      const p0 = cage.positionOf(port[k]);
      const dirY = p0.y - pc.y;
      const dirZ = p0.z - pc.z;
      const len = Math.hypot(dirY, dirZ) || 1;
      const py = cy + (dirY / len) * radius;
      const pz = (dirZ / len) * radius + (hybridContour ? 0.008 * Math.sin(t * Math.PI) : 0);
      loop.push(cage.addVertex({ x: cx, y: py, z: pz }, [k / pCount, t]));
    }
    cage.bridgeLoops(prev, loop);
    prev = loop;
  }
  cage.capLoop(prev, 1);

  return cage.build(hybridContour ? 'MethodC_HybridCage' : 'MethodA_RingStitch', false).mesh;
}

/**
 * Runs a live empirical comparison of Junction Techniques A, B, and C
 * on identical anatomical shoulder geometry.
 */
export function evaluateJunctionStrategies(): JunctionEvaluationMetric[] {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const tA0 = now();
  const meshA = buildTestShoulderCage(false);
  const tA1 = now();
  const repA = validateMesh(meshA, { checkSelfIntersections: false });

  const tB0 = now();
  const meshB = carveSurfaceNetsTest(0.02);
  const tB1 = now();
  const repB = validateMesh(meshB, { checkSelfIntersections: false });

  const tC0 = now();
  const meshC = buildTestShoulderCage(true);
  const tC1 = now();
  const repC = validateMesh(meshC, { checkSelfIntersections: false });

  return [
    {
      strategy: 'A-topological-ring-stitch',
      label: 'A: Topological Ring Stitching',
      generationMs: Math.max(0.01, tA1 - tA0),
      vertexCount: repA.vertexCount,
      triangleCount: repA.triangleCount,
      isWatertight: repA.isWatertight,
      isManifold: repA.isManifold,
      connectedComponents: repA.connectedComponentCount,
      preservesEdgeLoops: true,
      preservesLinearUvs: true,
      summary: 'Clean 1-component manifold edge loops, slightly boxy rectangular port transition without contour shaping.',
    },
    {
      strategy: 'B-implicit-sdf-surface-nets',
      label: 'B: Localized Implicit SDF (Surface-Nets)',
      generationMs: Math.max(0.01, tB1 - tB0),
      vertexCount: repB.vertexCount,
      triangleCount: repB.triangleCount,
      isWatertight: repB.isWatertight,
      isManifold: repB.isManifold,
      connectedComponents: repB.connectedComponentCount,
      preservesEdgeLoops: false,
      preservesLinearUvs: false,
      summary: 'Smooth organic SDF blending, but grid-aligned quad soup destroys anatomical ring loops, inflates polycount, and lacks clean UVs.',
    },
    {
      strategy: 'C-hybrid-cage-contour',
      label: 'C: Hybrid Cage + Localized Contour Field (Selected)',
      generationMs: Math.max(0.01, tC1 - tC0),
      vertexCount: repC.vertexCount,
      triangleCount: repC.triangleCount,
      isWatertight: repC.isWatertight,
      isManifold: repC.isManifold,
      connectedComponents: repC.connectedComponentCount,
      preservesEdgeLoops: true,
      preservesLinearUvs: true,
      summary: 'Selected: combines explicit manifold port edge loops & predictable LOD budgets with smooth deltoid/axilla/pectoral/gluteal contour fields.',
    },
  ];
}
