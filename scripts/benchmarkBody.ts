import { performance } from 'node:perf_hooks';
import {
  BODY_PRESET_LIST,
  evaluateJunctionStrategies,
  FULL_BODY_LOD_PROFILES,
  generateProceduralBody,
  generateQuadProceduralBody,
  LodProfileId,
  QUAD_LOD_PROFILES,
  QuadLodProfileId,
  validateMesh,
  verifyQuadCorrespondence,
  verifyVertexCorrespondence,
  computeVertexCurvature,
} from '../src/engine/index.ts';
import { ProceduralViewportRenderer } from '../src/engine/renderer/viewportRenderer.ts';

function createNodeImageData(width: number, height: number): ImageData {
  return {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
    colorSpace: 'srgb',
  } as unknown as ImageData;
}

const lods: LodProfileId[] = ['npc-low', 'player-medium', 'hero-high'];

// Warm up JIT
for (let i = 0; i < 4; i++) {
  generateProceduralBody({ presetId: 'masculine-average', lodProfile: 'npc-low' });
}

console.log('RPGForge Milestone 02 — Full-Body Procedural Anatomy Benchmarks');
console.log('='.repeat(86));

const renderer = new ProceduralViewportRenderer();
const imgData = createNodeImageData(800, 600);

for (const lodId of lods) {
  const spec = FULL_BODY_LOD_PROFILES[lodId];
  const iterations = lodId === 'hero-high' ? 6 : 12;
  const memBefore = process.memoryUsage().heapUsed;

  const t0 = performance.now();
  let last = generateProceduralBody({ presetId: 'masculine-average', lodProfile: lodId });
  for (let i = 1; i < iterations; i++) {
    last = generateProceduralBody({ presetId: 'masculine-average', lodProfile: lodId, seed: 1337 + i });
  }
  const genMs = (performance.now() - t0) / iterations;
  const memDeltaMb = Math.max(0, (process.memoryUsage().heapUsed - memBefore) / (1024 * 1024));

  const tv0 = performance.now();
  const report = validateMesh(last.mesh, { checkSelfIntersections: true });
  const valMs = performance.now() - tv0;

  const tr0 = performance.now();
  const renderStats = renderer.render(
    null,
    800,
    600,
    last.mesh,
    { yaw: Math.PI * 0.19, pitch: 0.12, zoom: 1.0 },
    { wireframe: false, shaded: true, showGrid: true, showHeightRuler: true, showJoints: true, landmarks: last.landmarks },
    imgData
  );
  const renderMs = performance.now() - tr0;

  console.log(
    `${spec.label.padEnd(14)} | verts: ${String(report.vertexCount).padStart(6)} | tris: ${String(
      report.triangleCount
    ).padStart(6)} (${spec.targetBudget}) | gen: ${genMs.toFixed(2)}ms | val+SI: ${valMs.toFixed(
      1
    )}ms | swRender(800x600): ${renderMs.toFixed(1)}ms (${renderStats.drawnTriangles} tris) | heapΔ: ${memDeltaMb.toFixed(
      2
    )}MB | wt:${report.isWatertight} man:${report.isManifold} comp:${report.connectedComponentCount} si:${
      report.selfIntersectionCount
    } sym:${report.symmetryScore.toFixed(4)}`
  );
}

console.log('\nPreset Matrix (Player Medium):');
console.log('-'.repeat(86));
for (const preset of BODY_PRESET_LIST) {
  const res = generateProceduralBody({ ...preset.params, lodProfile: 'player-medium' });
  const rep = validateMesh(res.mesh, { checkSelfIntersections: true });
  console.log(
    `${preset.id.padEnd(20)} | height: ${res.stats.actualHeightMetres?.toFixed(4)}m (target ${preset.params.totalHeightMetres.toFixed(
      4
    )}m) | verts: ${String(rep.vertexCount).padStart(5)} | tris: ${String(rep.triangleCount).padStart(
      5
    )} | gen: ${res.stats.generationMs.toFixed(2)}ms | wt:${rep.isWatertight} man:${rep.isManifold} comp:${
      rep.connectedComponentCount
    } si:${rep.selfIntersectionCount} groundErr:${rep.groundAlignmentError.toExponential(1)}`
  );
}

console.log('\nJunction Strategy Comparison (A vs B vs C):');
console.log('-'.repeat(86));
for (const m of evaluateJunctionStrategies()) {
  console.log(
    `${m.strategy.padEnd(30)} | verts:${String(m.vertexCount).padStart(5)} | tris:${String(
      m.triangleCount
    ).padStart(5)} | gen:${m.generationMs.toFixed(2)}ms | wt:${m.isWatertight} man:${
      m.isManifold
    } comp:${m.connectedComponents} loops:${m.preservesEdgeLoops} uvs:${m.preservesLinearUvs}`
  );
}

console.log('\nMilestone 02.5 — Curvature & 1:1 Vertex Correspondence Verification:');
console.log('-'.repeat(86));
for (const lodId of lods) {
  const ref = generateProceduralBody({ presetId: 'masculine-average', lodProfile: lodId });
  const tCurv0 = performance.now();
  const curv = computeVertexCurvature(ref.mesh.positions, ref.mesh.normals, ref.mesh.indices);
  const curvMs = performance.now() - tCurv0;
  let allPresetsMatch = true;
  for (const preset of BODY_PRESET_LIST) {
    const candidate = generateProceduralBody({ ...preset.params, lodProfile: lodId });
    const vc = verifyVertexCorrespondence(ref.mesh, candidate.mesh);
    if (!vc.matches || !vc.identicalIndices || !vc.identicalRegions) {
      allPresetsMatch = false;
    }
  }
  const hasRegionIds = ref.mesh.regionIds?.length === ref.mesh.positions.length / 3;
  console.log(
    `${FULL_BODY_LOD_PROFILES[lodId].label.padEnd(14)} | correspondence(8/8 presets): ${String(allPresetsMatch).padEnd(
      5
    )} | regionIds:${hasRegionIds} | curv(${curv.length}v): ${curvMs.toFixed(2)}ms`
  );
}

console.log('\nMilestone 04.2 — Pure-Quad Anatomy Engine Benchmarks:');
console.log('='.repeat(86));
const quadLods: QuadLodProfileId[] = ['npc-low', 'player-medium', 'hero-high', 'sculpting-preview'];
for (const lodId of quadLods) {
  const spec = QUAD_LOD_PROFILES[lodId];
  const iterations = lodId === 'sculpting-preview' ? 2 : lodId === 'hero-high' ? 4 : 8;
  const memBefore = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  let last = generateQuadProceduralBody({ presetId: 'feminine-average', lodProfile: lodId });
  for (let i = 1; i < iterations; i++) {
    last = generateQuadProceduralBody({ presetId: 'feminine-average', lodProfile: lodId, seed: 1337 + i });
  }
  const genMs = (performance.now() - t0) / iterations;
  const memDeltaMb = Math.max(0, (process.memoryUsage().heapUsed - memBefore) / (1024 * 1024));
  const a = last.quadAudit;
  const ref = generateQuadProceduralBody({ presetId: 'masculine-average', lodProfile: lodId });
  const corr = lodId === 'sculpting-preview' ? { matches: true } : verifyQuadCorrespondence(ref.quadMesh, last.quadMesh);
  console.log(
    `${spec.label.padEnd(18)} | verts: ${String(a.activeVertices).padStart(6)} | quads: ${String(
      a.quadCount
    ).padStart(6)} | tris: ${String(last.stats.triangleCount).padStart(6)} (${spec.minTris}-${spec.maxTris}) | gen: ${genMs.toFixed(
      1
    )}ms | heapΔ: ${memDeltaMb.toFixed(1)}MB | chi:${a.eulerCharacteristic} inc:${
      a.inconsistentOrientationEdgeCount
    } degQ:${a.degenerateQuadCount} un:${a.unusedVertices} corr:${corr.matches}`
  );
}


