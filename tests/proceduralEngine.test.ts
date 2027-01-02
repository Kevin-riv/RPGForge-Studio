import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import {
  ANATOMICAL_COORDINATE_CONVENTIONS,
  auditQuadTopology,
  BODY_PRESET_LIST,
  BODY_PRESETS,
  buildLoftedMesh,
  buildMonotoneSpline,
  catmullClarkSubdivide,
  computeAnatomicalProportions,
  computeQuadVertexNormals,
  computeVertexCurvature,
  computeVertexNormals,
  createCharacterDefinitionFromPreset,
  createDefaultQuadAnatomyControls,
  createEllipticalCrossSection,
  DualCharacterEngineRouter,
  evaluateJunctionStrategies,
  extractQuadWireframePositions,
  fromFoundrySnapshot,
  fromRPGForgeState,
  FULL_BODY_LOD_PROFILES,
  generateProceduralBody,
  generateProceduralTorso,
  generateQuadProceduralBody,
  hermiteTable,
  interpolateCrossSections,
  LANDMARK_SPECS,
  mapDefinitionToQuadBodyParams,
  mapLegacyHtmlSlidersToControls,
  orientQuadFacesConsistently,
  QUAD_LOD_PROFILES,
  QuadControlCage,
  rectBoundaryLoop,
  removeDegenerateQuads,
  removeUnusedVertices,
  repairQuadTopology,
  sanitizeFullBodyParams,
  sanitizeTorsoParams,
  SeededRng,
  softMinClamp,
  TORSO_RESOLUTION_PRESETS,
  triangulateQuadMesh,
  validateMesh,
  verifyQuadCorrespondence,
  verifyVertexCorrespondence,
} from '../src/engine/index';
import { SUBTAG_NOSE } from '../src/engine/procedural/quadAnatomy/params';
import {
  DEFAULT_LIVELY_BODY_PHYSICS,
  resolveSoftBodyContextFromControls,
  SOFT_BODY_ACTIVE_BONE_IDS,
  SoftBodySpringController,
  VrmcSpringBoneExtension,
} from '../src/engine/procedural/softBodyPhysics';
import { ProceduralViewportRenderer } from '../src/engine/renderer/viewportRenderer';
import * as THREE from 'three';
import {
  assembleCharacterWardrobe,
  BONE_INDEX_BY_ID,
  buildGodotSpriteFramesTres,
  CORE_RPG_ANIMATION_NAMES,
  buildCoreHumanoidAnimationClips,
  buildThreeSkeletonFromLandmarks,
  computeHumanoidSkinWeights,
  DEFAULT_WARDROBE_CONFIG,
  EIGHT_DIRECTIONS,
  evaluateCpuLinearBlendSkinning,
  exportCharacterToGlb,
  generateProceduralHair,
  hasAnyClothingEquipped,
  parseGlbBinaryJson,
  PROCEDURAL_HAIR_STYLES,
  render8DirSpriteSheetSoftware,
  stripAllClothing,
  stripAllWardrobe,
  WARDROBE_PRESETS,
} from '../src/engine/index';
import {
  SKIN_PROFILES,
  SkinProfileId,
  applyTriplanarSkinShader,
  computeAnatomicalSkinColors,
  createProceduralSkinTextures,
} from '../src/engine/renderer/skinLayer';
import { sanitizeSkinPbrParams } from '../src/components/foundry/useSharedSkinParams';
import { buildEyeAndLashGlbParts, computeEyeRadius, measureHeadFrame } from '../src/engine/procedural/quadAnatomy/faceLab';
import { buildProceduralMouthAssembly } from '../src/engine/procedural/quadAnatomy/mouthAssembly';
import { INITIAL_STATE } from '../src/data/initialState';
import { RPG_PRESETS } from '../src/data/presets';

describe('Foundational Geometry Utilities', () => {
  it('generates elliptical cross-sections with exact vertex count and radius bounds', () => {
    const ring = createEllipticalCrossSection({
      y: 0.5,
      rx: 0.2,
      rz: 0.12,
      segments: 24,
    });
    assert.equal(ring.vertices.length, 24);
    for (const v of ring.vertices) {
      assert.ok(Number.isFinite(v.position.x));
      assert.ok(Number.isFinite(v.position.y));
      assert.ok(Number.isFinite(v.position.z));
      assert.equal(v.position.y, 0.5);
      const normRadius =
        (v.position.x / 0.2) ** 2 + (v.position.z / 0.12) ** 2;
      assert.ok(Math.abs(normRadius - 1) < 1e-6);
    }
  });

  it('interpolates cross-sections smoothly and builds a watertight manifold loft', () => {
    const low = createEllipticalCrossSection({ y: 0, rx: 0.16, rz: 0.11, segments: 20, v: 0 });
    const high = createEllipticalCrossSection({ y: 0.5, rx: 0.22, rz: 0.13, segments: 20, v: 1 });
    const mid = interpolateCrossSections(low, high, 0.5);
    assert.ok(Math.abs(mid.y - 0.25) < 1e-9);

    const mesh = buildLoftedMesh([low, mid, high], {
      capBottom: true,
      capTop: true,
      duplicateUvSeam: true,
    });
    const report = validateMesh(mesh);
    assert.equal(report.valid, true, report.issues.join('; '));
    assert.equal(report.isWatertight, true);
    assert.equal(report.isManifold, true);
    assert.equal(report.degenerateTriangleCount, 0);
    assert.equal(report.inconsistentWindingCount, 0);
    assert.equal(report.boundaryEdgeCount, 0);
    assert.equal(report.nonManifoldEdgeCount, 0);
    assert.ok(report.signedVolume > 0);
  });

  it('welds vertex normals seamlessly across UV seam duplicates', () => {
    const r0 = createEllipticalCrossSection({ y: 0, rx: 0.2, rz: 0.2, segments: 16, v: 0 });
    const r1 = createEllipticalCrossSection({ y: 0.4, rx: 0.2, rz: 0.2, segments: 16, v: 1 });
    const mesh = buildLoftedMesh([r0, r1], { capBottom: true, capTop: true, duplicateUvSeam: true });
    // Vertex 0 (u=0) and vertex 16 (u=1) share identical 3D positions
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(mesh.normals[k] - mesh.normals[16 * 3 + k]) < 1e-5);
    }
    const recomputed = computeVertexNormals(mesh.positions, mesh.indices);
    assert.equal(recomputed.length, mesh.normals.length);
  });

  it('hermiteTable clamps endpoints and interpolates interior values smoothly', () => {
    const rows = [
      [0, 1],
      [1, 3],
      [2, 2],
    ];
    assert.equal(hermiteTable(rows, -5, 1), 1);
    assert.equal(hermiteTable(rows, 5, 1), 2);
    const mid = hermiteTable(rows, 0.5, 1);
    assert.ok(mid > 1 && mid < 3);
  });
});

describe('Experimental Procedural Torso Prototype', () => {
  it('produces valid, watertight, manifold indexed geometry for default parameters', () => {
    const res = generateProceduralTorso();
    const report = validateMesh(res.mesh);
    assert.equal(report.valid, true, report.issues.join('; '));
    assert.equal(report.isWatertight, true);
    assert.equal(report.isManifold, true);
    assert.equal(report.degenerateTriangleCount, 0);
    assert.equal(report.hasInvalidNumbers, false);
    assert.equal(report.outOfBoundsIndexCount, 0);
    assert.equal(res.warnings.length, 0);
    assert.ok(res.stats.vertexCount > 100);
    assert.ok(res.stats.triangleCount > 100);
  });

  it('is strictly deterministic for identical inputs and seed', () => {
    const a = generateProceduralTorso({ seed: 4242, torsoHeight: 0.61, chestWidth: 0.37 });
    const b = generateProceduralTorso({ seed: 4242, torsoHeight: 0.61, chestWidth: 0.37 });

    assert.deepEqual(Array.from(a.mesh.positions), Array.from(b.mesh.positions));
    assert.deepEqual(Array.from(a.mesh.normals), Array.from(b.mesh.normals));
    assert.deepEqual(Array.from(a.mesh.uvs), Array.from(b.mesh.uvs));
    assert.deepEqual(Array.from(a.mesh.indices), Array.from(b.mesh.indices));
  });

  it('modifies vertex geometry measurably when body parameters change', () => {
    const narrow = generateProceduralTorso({
      torsoHeight: 0.45,
      shoulderWidth: 0.3,
      chestWidth: 0.25,
      chestDepth: 0.18,
      waistWidth: 0.2,
      hipWidth: 0.26,
    });
    const wide = generateProceduralTorso({
      torsoHeight: 0.72,
      shoulderWidth: 0.58,
      chestWidth: 0.46,
      chestDepth: 0.34,
      waistWidth: 0.38,
      hipWidth: 0.48,
    });

    assert.ok(wide.mesh.bounds.size[0] > narrow.mesh.bounds.size[0] + 0.15);
    assert.ok(wide.mesh.bounds.size[1] > narrow.mesh.bounds.size[1] + 0.2);
    assert.ok(wide.mesh.bounds.size[2] > narrow.mesh.bounds.size[2] + 0.08);
  });

  it('remains watertight and valid under extreme and invalid parameter values', () => {
    const extremeCases = [
      { torsoHeight: 0.35, shoulderWidth: 0.24, chestWidth: 0.2, chestDepth: 0.14, waistWidth: 0.15, hipWidth: 0.2 },
      { torsoHeight: 0.85, shoulderWidth: 0.72, chestWidth: 0.62, chestDepth: 0.44, waistWidth: 0.56, hipWidth: 0.64 },
      { torsoHeight: 0.8, shoulderWidth: 0.7, chestWidth: 0.5, chestDepth: 0.35, waistWidth: 0.15, hipWidth: 0.6 },
      sanitizeTorsoParams({
        torsoHeight: Number.NaN,
        shoulderWidth: Number.POSITIVE_INFINITY,
        chestWidth: -50,
        waistWidth: 999,
        radialSegments: 2,
        heightSegments: 1,
      }),
    ];

    for (const cfg of extremeCases) {
      const res = generateProceduralTorso(cfg);
      const report = validateMesh(res.mesh);
      assert.equal(report.valid, true, `Extreme config failed: ${report.issues.join('; ')}`);
      assert.equal(report.isWatertight, true);
      assert.equal(report.isManifold, true);
      assert.equal(report.degenerateTriangleCount, 0);
    }
  });

  it('scales triangle count cleanly across NPC Low, Player Medium, and Hero High resolutions', () => {
    const low = generateProceduralTorso(TORSO_RESOLUTION_PRESETS['npc-low']);
    const med = generateProceduralTorso(TORSO_RESOLUTION_PRESETS['player-medium']);
    const high = generateProceduralTorso(TORSO_RESOLUTION_PRESETS['hero-high']);

    assert.ok(low.stats.triangleCount < med.stats.triangleCount);
    assert.ok(med.stats.triangleCount < high.stats.triangleCount);
    assert.equal(validateMesh(low.mesh).isWatertight, true);
    assert.equal(validateMesh(med.mesh).isWatertight, true);
    assert.equal(validateMesh(high.mesh).isWatertight, true);
  });

  it('validateMesh catches injected NaN values, bad indices, and inverted winding', () => {
    const base = generateProceduralTorso({ radialSegments: 12, heightSegments: 8 });
    const badPosMesh = {
      ...base.mesh,
      positions: Float32Array.from(base.mesh.positions),
    };
    badPosMesh.positions[0] = Number.NaN;
    assert.equal(validateMesh(badPosMesh).hasInvalidNumbers, true);
    assert.equal(validateMesh(badPosMesh).valid, false);

    const badWindingMesh = {
      ...base.mesh,
      indices: Uint32Array.from(base.mesh.indices),
    };
    // Flip first triangle only -> breaks shared edge winding consistency
    const tmp = badWindingMesh.indices[1];
    badWindingMesh.indices[1] = badWindingMesh.indices[2];
    badWindingMesh.indices[2] = tmp;
    const wReport = validateMesh(badWindingMesh);
    assert.ok(wReport.inconsistentWindingCount > 0);
    assert.equal(wReport.valid, false);
  });
});

describe('Dual-Engine Architecture & RPGForge Data Compatibility', () => {
  it('maps existing RPGForge Studio state and presets to both engines cleanly', () => {
    const router = new DualCharacterEngineRouter();
    const states = [INITIAL_STATE, ...RPG_PRESETS.map((p) => p.state)];

    for (const studioState of states) {
      const def = fromRPGForgeState(studioState);
      assert.equal(def.schemaVersion, '1.0.0');

      const voxelRes = router.generate('voxel', def);
      assert.equal(voxelRes.stats.engineId, 'voxel');
      assert.equal(voxelRes.stats.experimental, false);
      assert.equal(validateMesh(voxelRes.mesh).valid, true);

      const procRes = router.generate('procedural-mesh', def);
      assert.equal(procRes.stats.engineId, 'procedural-mesh');
      assert.equal(procRes.stats.experimental, true);
      assert.equal(validateMesh(procRes.mesh).valid, true);
    }
  });

  it('maps Foundry v0.47 field snapshots cleanly via common adapter', () => {
    const def = fromFoundrySnapshot({
      job: 'Blacksmith / Craftsman',
      sex: 'Female',
      body: 'Broad',
      skin: '#a9744f',
      cloth: '#6b635b',
      action: 'Work / Hammer',
      physics: 'Natural',
    });
    assert.equal(def.identity.sex, 'female');
    assert.equal(def.identity.build, 'broad');
    assert.equal(def.skinAndHair.skinToneHex, '#a9744f');

    const router = new DualCharacterEngineRouter();
    const procRes = router.generate('procedural-mesh', def);
    assert.equal(validateMesh(procRes.mesh).isWatertight, true);
  });

  it('preserves RPGForge Character Foundry v0.47 HTML and real voxel hull carver intact', () => {
    const srcHtmlPath = path.resolve('src/rpgforge_character_foundry_v0_47.html');
    const pubHtmlPath = path.resolve('public/rpgforge_character_foundry_v0_47.html');

    assert.equal(fs.existsSync(srcHtmlPath), true);
    assert.equal(fs.existsSync(pubHtmlPath), true);
    const srcHtml = fs.readFileSync(srcHtmlPath, 'utf8');
    const pubHtml = fs.readFileSync(pubHtmlPath, 'utf8');
    assert.equal(srcHtml, pubHtml, 'src and public Foundry HTML copies should match');

    // Verify essential preserved Foundry modules
    assert.ok(srcHtml.includes('id="glbWorkerSrc"'));
    assert.ok(srcHtml.includes('const GLB_CORE ='));
    assert.ok(srcHtml.includes('const GLB_FOUNDRY ='));
    assert.ok(srcHtml.includes('const PROFESSIONS ='));
    assert.ok(srcHtml.includes('function poseFor('));
    assert.ok(srcHtml.includes('function solvePhysics('));

    // Extract & execute the real glbWorkerSrc voxel carver headlessly on an 8-view silhouette
    const match = srcHtml.match(/<script\s+type="text\/plain"\s+id="glbWorkerSrc">([\s\S]*?)<\/script>/);
    assert.ok(match && match[1], 'glbWorkerSrc script block must exist');

    const sandbox: { self: Record<string, unknown> } = { self: {} };
    vm.createContext(sandbox);
    vm.runInContext(match[1], sandbox);
    const carveSync = sandbox.self.GLB_CARVE_SYNC as (req: unknown) => {
      positions: Float32Array;
      normals: Float32Array;
      colors: Float32Array;
      indices: Uint32Array;
      stats: { solidVoxels: number; triCount: number };
    };
    assert.equal(typeof carveSync, 'function');

    // Construct a small 64x64 synthetic silhouette circle across 8 views to verify real carver
    const W = 64, H = 64;
    const yaws = [180, 135, 90, 45, 0, -45, -90, -135].map((d) => (d * Math.PI) / 180);
    const frames = yaws.map(() => {
      const buf = new Uint8ClampedArray(W * H * 4);
      for (let y = 16; y < 48; y++) {
        for (let x = 20; x < 44; x++) {
          const i = (y * W + x) * 4;
          buf[i] = 178;
          buf[i + 1] = 150;
          buf[i + 2] = 112;
          buf[i + 3] = 255;
        }
      }
      return buf.buffer;
    });

    const carved = carveSync({
      W,
      H,
      frames,
      yaws,
      elevation: Math.asin(0.5),
      anchors: yaws.map(() => [32, 48]),
      scale: 30,
      grid: { dims: [24, 28, 24], min: [-0.4, -0.1, -0.4], size: 1 / 30 },
      alphaThreshold: 128,
      minViews: 8,
      dilate: false,
      removeIslands: true,
      minComponentRatio: 0.02,
      greedy: true,
      creviceAO: 0.16,
      flatTop: false,
      exportScale: 1.8,
      pivot: 'bottom',
    });

    assert.ok(carved.stats.solidVoxels > 0);
    assert.ok(carved.stats.triCount > 0);
    assert.equal(carved.indices.length, carved.stats.triCount * 3);
  });
});

describe('Milestone 02: Anatomical Conventions, 24-Joint Landmarks & Junction Evaluation', () => {
  it('defines coherent glTF/Godot Y-up, +Z-forward, +X-left conventions and 24-joint hierarchy', () => {
    assert.equal(ANATOMICAL_COORDINATE_CONVENTIONS.units, 'metres');
    assert.equal(ANATOMICAL_COORDINATE_CONVENTIONS.handedness, 'right-handed');
    assert.equal(ANATOMICAL_COORDINATE_CONVENTIONS.verticalAxis, '+Y');
    assert.equal(ANATOMICAL_COORDINATE_CONVENTIONS.forwardAxis, '+Z');
    assert.equal(ANATOMICAL_COORDINATE_CONVENTIONS.leftAxis, '+X');
    assert.equal(ANATOMICAL_COORDINATE_CONVENTIONS.groundPlaneY, 0);

    const res = generateProceduralBody({ presetId: 'masculine-average', lodProfile: 'player-medium' });
    const lms = res.landmarks ?? [];
    assert.equal(lms.length, LANDMARK_SPECS.length);
    assert.equal(lms.length, 26);

    const byId = new Map(lms.map((l) => [l.id, l]));
    const root = byId.get('root')!;
    const head = byId.get('head')!;
    assert.deepEqual(root.position, [0, 0, 0]);
    assert.ok(head.position[1] > 1.5);
    assert.ok(head.position[2] > 0); // +Z forward facial reference

    for (const lm of lms) {
      assert.ok(lm.position.every((v) => Number.isFinite(v)), `Non-finite landmark ${lm.id}`);
      if (lm.parentId) {
        assert.ok(byId.has(lm.parentId), `Missing parent ${lm.parentId} for ${lm.id}`);
      }
      if (lm.id.endsWith('_L')) {
        const rightId = `${lm.id.slice(0, -2)}_R` as typeof lm.id;
        const right = byId.get(rightId)!;
        assert.ok(lm.position[0] > 0, `${lm.id} should be on +X anatomical left`);
        assert.ok(right.position[0] < 0, `${rightId} should be on -X anatomical right`);
        assert.ok(Math.abs(lm.position[0] + right.position[0]) < 1e-4);
        assert.ok(Math.abs(lm.position[1] - right.position[1]) < 1e-4);
        assert.ok(Math.abs(lm.position[2] - right.position[2]) < 1e-4);
      }
    }
  });

  it('evaluates Junction Strategies A, B, and C cleanly with Strategy C watertight & topology-preserving', () => {
    const metrics = evaluateJunctionStrategies();
    assert.equal(metrics.length, 3);
    const stratA = metrics.find((m) => m.strategy === 'A-topological-ring-stitch')!;
    const stratB = metrics.find((m) => m.strategy === 'B-implicit-sdf-surface-nets')!;
    const stratC = metrics.find((m) => m.strategy === 'C-hybrid-cage-contour')!;

    assert.equal(stratA.isWatertight, true);
    assert.equal(stratB.isWatertight, true);
    assert.equal(stratB.preservesEdgeLoops, false);
    assert.equal(stratC.isWatertight, true);
    assert.equal(stratC.isManifold, true);
    assert.equal(stratC.connectedComponents, 1);
    assert.equal(stratC.preservesEdgeLoops, true);
    assert.equal(stratC.preservesLinearUvs, true);
  });
});

describe('Milestone 02: Full-Body Anatomy Presets, LODs & Dimorphism', () => {
  it('generates watertight, manifold, single-component, 0-SI geometry across all 8 presets', () => {
    assert.equal(BODY_PRESET_LIST.length, 8);
    const volumes = new Map<string, number>();

    for (const preset of BODY_PRESET_LIST) {
      const res = generateProceduralBody({ ...preset.params, lodProfile: 'player-medium' });
      const report = validateMesh(res.mesh, { checkSelfIntersections: true });

      assert.equal(report.valid, true, `${preset.id} invalid: ${report.issues.join('; ')}`);
      assert.equal(report.isWatertight, true, `${preset.id} must be watertight`);
      assert.equal(report.isManifold, true, `${preset.id} must be manifold`);
      assert.equal(report.connectedComponentCount, 1, `${preset.id} must be 1 connected component`);
      assert.equal(report.degenerateTriangleCount, 0, `${preset.id} zero degenerate tris`);
      assert.equal(report.duplicateTriangleCount, 0, `${preset.id} zero duplicate tris`);
      assert.equal(report.inconsistentWindingCount, 0, `${preset.id} consistent winding`);
      assert.equal(report.selfIntersectionCount, 0, `${preset.id} zero self-intersections`);
      assert.ok(report.groundAlignmentError < 1e-4, `${preset.id} grounded at y=0`);
      assert.ok(report.symmetryScore > 0.995, `${preset.id} high symmetry (${report.symmetryScore})`);
      assert.ok(
        Math.abs((res.stats.actualHeightMetres ?? 0) - preset.params.totalHeightMetres) < 0.002,
        `${preset.id} stature matches ${preset.params.totalHeightMetres}m`
      );
      volumes.set(preset.id, report.signedVolume);
    }

    assert.ok(volumes.get('masculine-slim')! < volumes.get('masculine-athletic')!);
    assert.ok(volumes.get('masculine-athletic')! < volumes.get('masculine-heavy')!);
    assert.ok(volumes.get('feminine-slim')! < volumes.get('feminine-athletic')!);
    assert.ok(volumes.get('feminine-athletic')! < volumes.get('feminine-heavy')!);
  });

  it('produces anatomically dimorphic male vs female silhouettes', () => {
    const male = generateProceduralBody({ ...BODY_PRESETS['masculine-average'].params, lodProfile: 'player-medium' });
    const female = generateProceduralBody({ ...BODY_PRESETS['feminine-average'].params, lodProfile: 'player-medium' });
    // Male average taller and broader shoulder span than female average
    assert.ok(male.mesh.bounds.size[1] > female.mesh.bounds.size[1] + 0.08);
    assert.ok(male.mesh.bounds.size[0] > female.mesh.bounds.size[0] + 0.04);

    // Inspect female vs male chest anterior (+Z) projection around upper bust level (~76% stature)
    const maxAnteriorZ = (mesh: typeof male.mesh, yMin: number, yMax: number) => {
      let maxZ = -Infinity;
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const y = mesh.positions[i + 1];
        if (y >= yMin && y <= yMax) {
          maxZ = Math.max(maxZ, mesh.positions[i + 2]);
        }
      }
      return maxZ;
    };
    const fChestZ = maxAnteriorZ(female.mesh, female.mesh.bounds.size[1] * 0.70, female.mesh.bounds.size[1] * 0.76);
    const fWaistZ = maxAnteriorZ(female.mesh, female.mesh.bounds.size[1] * 0.59, female.mesh.bounds.size[1] * 0.63);
    const bustProjectionDelta = fChestZ - fWaistZ;
    assert.ok(bustProjectionDelta > 0.025, `Female bust forward relief should be pronounced (${bustProjectionDelta})`);
  });

  it('meets all three LOD polygon budgets with watertight manifold topology', () => {
    const low = generateProceduralBody({ presetId: 'masculine-average', lodProfile: 'npc-low' });
    const med = generateProceduralBody({ presetId: 'masculine-average', lodProfile: 'player-medium' });
    const high = generateProceduralBody({ presetId: 'masculine-average', lodProfile: 'hero-high' });

    assert.ok(low.stats.triangleCount >= 1500 && low.stats.triangleCount <= 4000);
    assert.ok(med.stats.triangleCount >= 6000 && med.stats.triangleCount <= 15000);
    assert.ok(high.stats.triangleCount >= 20000 && high.stats.triangleCount <= 40000);
    assert.ok(low.stats.triangleCount < med.stats.triangleCount);
    assert.ok(med.stats.triangleCount < high.stats.triangleCount);

    for (const res of [low, med, high]) {
      const r = validateMesh(res.mesh, { checkSelfIntersections: true });
      assert.equal(r.valid, true, r.issues.join('; '));
      assert.equal(r.isWatertight, true);
      assert.equal(r.isManifold, true);
      assert.equal(r.connectedComponentCount, 1);
      assert.equal(r.selfIntersectionCount, 0);
    }

    assert.ok(FULL_BODY_LOD_PROFILES['hero-high'].fingerMode === 'five-digit');
  });

  it('is strictly deterministic and responds measurably to limb, head, shoulder, and mass parameters', () => {
    const a = generateProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'npc-low', seed: 7777 });
    const b = generateProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'npc-low', seed: 7777 });
    assert.deepEqual(Array.from(a.mesh.positions), Array.from(b.mesh.positions));
    assert.deepEqual(Array.from(a.mesh.indices), Array.from(b.mesh.indices));

    const shortLimb = generateProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'npc-low',
      totalHeightMetres: 1.56,
      shoulderWidth: 0.34,
      armLength: 0.50,
      footLength: 0.21,
      headScale: 0.88,
    });
    const tallBroad = generateProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'npc-low',
      totalHeightMetres: 1.98,
      shoulderWidth: 0.56,
      armLength: 0.70,
      footLength: 0.30,
      headScale: 1.15,
    });
    assert.ok(tallBroad.mesh.bounds.size[1] > shortLimb.mesh.bounds.size[1] + 0.35);
    assert.ok(tallBroad.mesh.bounds.size[0] > shortLimb.mesh.bounds.size[0] + 0.18);
    assert.ok(tallBroad.mesh.bounds.size[2] > shortLimb.mesh.bounds.size[2] + 0.04);
  });

  it('survives extreme individual and 10 seeded randomized parameter configurations cleanly', () => {
    const extremeConfigs = [
      sanitizeFullBodyParams({
        presetId: 'masculine-heavy',
        totalHeightMetres: 2.08,
        bodyMassScale: 1.38,
        muscularity: 1,
        bodyFat: 1,
        shoulderWidth: 0.62,
        waistWidth: 0.48,
        hipWidth: 0.54,
        lodProfile: 'npc-low',
      }),
      sanitizeFullBodyParams({
        presetId: 'feminine-slim',
        totalHeightMetres: 1.48,
        bodyMassScale: 0.72,
        muscularity: 0,
        bodyFat: 0,
        shoulderWidth: 0.28,
        waistWidth: 0.17,
        hipWidth: 0.24,
        armLength: 0.46,
        legLength: 0.68,
        lodProfile: 'npc-low',
      }),
      sanitizeFullBodyParams({
        totalHeightMetres: Number.NaN,
        chestWidth: Number.POSITIVE_INFINITY,
        thighThickness: -5,
        footLength: 99,
        lodProfile: 'npc-low',
      }),
    ];

    for (const cfg of extremeConfigs) {
      const res = generateProceduralBody(cfg);
      const rep = validateMesh(res.mesh, { checkSelfIntersections: true });
      assert.equal(rep.valid, true, rep.issues.join('; '));
      assert.equal(rep.isWatertight, true);
      assert.equal(rep.isManifold, true);
      assert.equal(rep.connectedComponentCount, 1);
      assert.equal(rep.hasInvalidNumbers, false);
      assert.ok(rep.groundAlignmentError < 1e-4);
    }

    const rng = new SeededRng(20261229);
    for (let i = 0; i < 10; i++) {
      const isF = i % 2 === 1;
      const cfg = sanitizeFullBodyParams({
        presetId: isF ? 'feminine-average' : 'masculine-average',
        sex: isF ? 'female' : 'male',
        totalHeightMetres: rng.range(1.52, 2.02),
        bodyMassScale: rng.range(0.75, 1.32),
        muscularity: rng.range(0, 1),
        bodyFat: rng.range(0, 1),
        shoulderWidth: rng.range(0.32, 0.58),
        chestWidth: rng.range(0.26, 0.46),
        waistWidth: rng.range(0.19, 0.40),
        hipWidth: rng.range(0.27, 0.48),
        armLength: rng.range(0.48, 0.72),
        legLength: rng.range(0.74, 1.05),
        thighThickness: rng.range(0.13, 0.23),
        footLength: rng.range(0.21, 0.30),
        headScale: rng.range(0.88, 1.16),
        lodProfile: 'npc-low',
        seed: 100 + i * 37,
      });
      const res = generateProceduralBody(cfg);
      const rep = validateMesh(res.mesh, { checkSelfIntersections: true });
      assert.equal(rep.valid, true, `Random stress #${i} failed: ${rep.issues.join('; ')}`);
      assert.equal(rep.isWatertight, true);
      assert.equal(rep.isManifold, true);
      assert.equal(rep.connectedComponentCount, 1);
      assert.equal(rep.selfIntersectionCount, 0);
    }
  });

  it('connects expanded CharacterDefinition and DualCharacterEngineRouter without breaking defaults', () => {
    const def = createCharacterDefinitionFromPreset('feminine-athletic');
    assert.equal(def.identity.species, 'human');
    assert.equal(def.identity.presetId, 'feminine-athletic');

    const router = new DualCharacterEngineRouter();
    const res = router.generate('procedural-mesh', def, { lodProfile: 'hero-high' });
    assert.equal(res.stats.engineId, 'procedural-mesh');
    assert.equal(res.stats.lodProfile, 'hero-high');
    assert.equal(res.stats.isWatertight, true);
    assert.equal(res.stats.isManifold, true);
    assert.equal(res.stats.connectedComponents, 1);
    assert.equal(res.landmarks?.length ?? 0, LANDMARK_SPECS.length);
  });

  it('produces reproducible non-empty offline QA visual captures via software Z-buffer renderer', async () => {
    const { runOfflineQaCaptures } = await import('../scripts/qaCapture');
    const qa = runOfflineQaCaptures({ width: 140, height: 180 });
    assert.equal(qa.hasBrowserBinary, false);
    assert.equal(qa.visualApprovalStatus, 'pending-browser-or-human-review');
    assert.equal(qa.captures.length, 43); // 8*2 presets + 2*9 compass + 3 LOD + 6 closeups
    for (const c of qa.captures) {
      assert.ok(c.foregroundPixels > 250, `${c.name} must render visible pixels`);
      assert.ok(c.drawnTriangles > 0, `${c.name} must rasterize triangles`);
    }
  });
});

describe('Milestone 02.5: Landmark Proportions, Layered Sculpting, Correspondence & Viewport Shaders', () => {
  it('computes adult head-unit proportions (7.0-8.2 heads) with interlocked anatomical landmarks', () => {
    for (const preset of BODY_PRESET_LIST) {
      const p = computeAnatomicalProportions(preset.params);
      assert.ok(
        p.headUnits >= 7.0 && p.headUnits <= 8.2,
        `${preset.id} headUnits (${p.headUnits.toFixed(2)}) out of realistic range`
      );
      assert.ok(p.yCrotchSaddle > p.yKnee && p.yKnee > p.yAnkle);
      assert.ok(p.yShoulderPivot > p.elbowYCheck && p.elbowYCheck > p.wristYCheck);
      // Elbow rests near waist/lower ribcage level; wrist rests near hip/pelvis level; knee ~mid-leg
      assert.ok(Math.abs(p.elbowYCheck - p.yWaist) < 0.14);
      assert.ok(Math.abs(p.wristYCheck - p.yHipJoint) < 0.14);
      const kneeRatio = (p.yKnee - p.yAnkle) / (p.yHipJoint - p.yAnkle);
      assert.ok(kneeRatio > 0.44 && kneeRatio < 0.56);
    }
  });

  it('separates muscularity, bodyFat, and anatomicalRefinement cleanly while maintaining exact topology', () => {
    const base = generateProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'player-medium',
      muscularity: 0,
      bodyFat: 0,
      anatomicalRefinement: 1,
    });
    const muscular = generateProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'player-medium',
      muscularity: 1,
      bodyFat: 0,
      anatomicalRefinement: 1,
    });
    const heavyFat = generateProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'player-medium',
      muscularity: 0,
      bodyFat: 1,
      anatomicalRefinement: 1,
    });
    const unrefined = generateProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'player-medium',
      muscularity: 0.75,
      bodyFat: 0.25,
      anatomicalRefinement: 0,
    });
    const refined = generateProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'player-medium',
      muscularity: 0.75,
      bodyFat: 0.25,
      anatomicalRefinement: 1,
    });

    const maxDelta = (a: Float32Array, b: Float32Array) => {
      let d = 0;
      for (let i = 0; i < a.length; i++) {
        d = Math.max(d, Math.abs(a[i] - b[i]));
      }
      return d;
    };

    assert.ok(maxDelta(base.mesh.positions, muscular.mesh.positions) > 0.008);
    assert.ok(maxDelta(base.mesh.positions, heavyFat.mesh.positions) > 0.008);
    assert.ok(maxDelta(muscular.mesh.positions, heavyFat.mesh.positions) > 0.01);
    assert.ok(maxDelta(unrefined.mesh.positions, refined.mesh.positions) > 0.006);

    for (const candidate of [muscular, heavyFat, unrefined, refined]) {
      const vc = verifyVertexCorrespondence(base.mesh, candidate.mesh);
      assert.equal(vc.matches, true);
      assert.equal(vc.identicalIndices, true);
      assert.equal(vc.identicalRegions, true);
    }
  });

  it('guarantees 1:1 vertex, index, and regionIds correspondence across all 8 presets at all 3 LODs', () => {
    for (const lodId of ['npc-low', 'player-medium', 'hero-high'] as const) {
      const ref = generateProceduralBody({ ...BODY_PRESET_LIST[0].params, lodProfile: lodId });
      for (const preset of BODY_PRESET_LIST) {
        const res = generateProceduralBody({ ...preset.params, lodProfile: lodId });
        const vc = verifyVertexCorrespondence(ref.mesh, res.mesh);
        assert.equal(
          vc.matches,
          true,
          `${lodId}/${preset.id}: vA=${vc.vertexCountA} vB=${vc.vertexCountB} idx=${vc.identicalIndices} reg=${vc.identicalRegions}`
        );
        assert.equal(vc.identicalIndices, true);
        assert.equal(vc.identicalRegions, true);
      }
    }
  });

  it('assigns valid anatomical regionIds (0..11) and finite discrete vertex curvature in [-1, 1]', () => {
    const res = generateProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'player-medium' });
    const vCount = res.mesh.positions.length / 3;
    assert.ok(res.mesh.regionIds, 'mesh.regionIds must be populated');
    assert.equal(res.mesh.regionIds.length, vCount);

    const seenRegions = new Set<number>();
    for (let i = 0; i < vCount; i++) {
      const r = res.mesh.regionIds[i];
      assert.ok(r >= 0 && r <= 11, `Unexpected regionId ${r}`);
      seenRegions.add(r);
    }
    assert.equal(seenRegions.size, 12, 'All 12 anatomical region IDs should be represented');

    const curvature = computeVertexCurvature(res.mesh.positions, res.mesh.normals, res.mesh.indices);
    assert.equal(curvature.length, vCount);
    let nonZero = 0;
    for (let i = 0; i < vCount; i++) {
      assert.ok(Number.isFinite(curvature[i]));
      assert.ok(curvature[i] >= -1 && curvature[i] <= 1);
      if (Math.abs(curvature[i]) > 0.01) nonZero++;
    }
    assert.ok(nonZero > vCount * 0.5);
  });

  it('renders Clay, Skin, Regions, Curvature modes and Symmetry guide cleanly', () => {
    const res = generateProceduralBody({ presetId: 'masculine-athletic', lodProfile: 'npc-low' });
    const renderer = new ProceduralViewportRenderer();
    const img = {
      width: 140,
      height: 180,
      data: new Uint8ClampedArray(140 * 180 * 4),
      colorSpace: 'srgb',
    } as unknown as ImageData;

    const checksums = new Map<string, number>();
    for (const colorMode of ['clay', 'skin', 'region', 'curvature'] as const) {
      const stats = renderer.render(
        null,
        140,
        180,
        res.mesh,
        { yaw: 0.35, pitch: 0.08, zoom: 1.0 },
        {
          wireframe: false,
          shaded: true,
          showGrid: true,
          showHeightRuler: true,
          showSymmetryGuide: true,
          colorMode,
          projection: 'orthographic',
          landmarks: res.landmarks,
        },
        img
      );
      assert.ok(stats.drawnTriangles > 0);
      let hash = 2166136261;
      for (let i = 0; i < img.data.length; i += 8) {
        hash = Math.imul(hash ^ img.data[i] ^ (img.data[i + 1] << 3) ^ (img.data[i + 2] << 6), 16777619) >>> 0;
      }
      checksums.set(colorMode, hash);
    }

    assert.equal(new Set(checksums.values()).size, 4, 'All 4 shader modes must produce distinct outputs');
  });
});

describe('Step 1: Quad Geometry, Topology Repair, Subdivision & Monotone Spline', () => {
  function buildClosedQuadCube(withOrphans = 0, flipFaceIndex = -1): ReturnType<QuadControlCage['toQuadMesh']> {
    const cage = new QuadControlCage('#c29472');
    const coords: Array<[number, number, number]> = [
      [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
      [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
    ];
    for (let i = 0; i < coords.length; i++) {
      cage.addVertex(coords[i][0], coords[i][1], coords[i][2], i % 4, i, [i / 7, 0.5]);
    }
    for (let k = 0; k < withOrphans; k++) {
      cage.addVertex(99 + k, 99, 99, 11, 99, [0, 0]);
    }
    const faces: Array<[number, number, number, number]> = [
      [4, 5, 6, 7], // +Z
      [1, 0, 3, 2], // -Z
      [5, 1, 2, 6], // +X
      [0, 4, 7, 3], // -X
      [7, 6, 2, 3], // +Y
      [0, 1, 5, 4], // -Y
    ];
    for (let f = 0; f < faces.length; f++) {
      const [a, b, c, d] = faces[f];
      if (f === flipFaceIndex) cage.addQuad(a, d, c, b);
      else cage.addQuad(a, b, c, d);
    }
    cage.addHighlightLoop('top', '#ff0000', [7, 6, 2, 3]);
    return cage.toQuadMesh('TestCube');
  }

  it('buildMonotoneSpline interpolates knots exactly without overshoot and softMinClamp stays smooth', () => {
    const xs = [0, 0.3, 0.6, 1.0];
    const ys = [0.2, 0.2, 0.85, 0.85];
    const spline = buildMonotoneSpline(xs, ys);
    for (let i = 0; i < xs.length; i++) {
      assert.ok(Math.abs(spline(xs[i]) - ys[i]) < 1e-6);
    }
    for (let t = 0; t <= 1; t += 0.02) {
      const v = spline(t);
      assert.ok(v >= 0.2 - 1e-6 && v <= 0.85 + 1e-6, `Overshoot at ${t}: ${v}`);
    }
    assert.ok(softMinClamp(-1, 0.01, 40) > 0);
    assert.ok(softMinClamp(0.5, 0.01, 40) > 0.49);
  });

  it('removes unused orphan vertices, remaps highlight loops, and computes true active-vertex Euler chi=2', () => {
    const cubeWithOrphans = buildClosedQuadCube(100);
    const rawAudit = auditQuadTopology(cubeWithOrphans);
    assert.equal(rawAudit.unusedVertices, 100);
    assert.equal(rawAudit.activeVertices, 8);
    assert.equal(rawAudit.eulerCharacteristic, 2); // V_active(8) - E(12) + F(6) = 2, NOT 102!

    const cleaned = removeUnusedVertices(cubeWithOrphans);
    assert.equal(cleaned.removedCount, 100);
    const cleanAudit = auditQuadTopology(cleaned.mesh);
    assert.equal(cleanAudit.totalVertices, 8);
    assert.equal(cleanAudit.unusedVertices, 0);
    assert.equal(cleanAudit.eulerCharacteristic, 2);
    assert.equal(cleaned.mesh.highlightLoops?.length, 1);
    assert.equal(cleaned.mesh.highlightLoops![0].vertices.length, 4);
  });

  it('repairs deliberately inverted local faces via BFS half-edge adjacency and drops degenerate quads', () => {
    const broken = buildClosedQuadCube(12, 2); // flip +X face only
    const beforeAudit = auditQuadTopology(broken);
    assert.equal(beforeAudit.inconsistentOrientationEdgeCount, 4);
    assert.equal(beforeAudit.unusedVertices, 12);

    const degCage = new QuadControlCage();
    for (let i = 0; i < broken.positions.length; i += 3) {
      degCage.addVertex(broken.positions[i], broken.positions[i + 1], broken.positions[i + 2]);
    }
    for (let q = 0; q < broken.quads.length; q += 4) {
      degCage.addQuad(broken.quads[q], broken.quads[q + 1], broken.quads[q + 2], broken.quads[q + 3]);
    }
    degCage.addQuad(0, 0, 1, 2); // degenerate collapsed quad
    const noDeg = removeDegenerateQuads(degCage.toQuadMesh('DegTest'));
    assert.equal(noDeg.removedQuads, 1);

    const repaired = orientQuadFacesConsistently(removeUnusedVertices(broken).mesh);
    assert.equal(repaired.inconsistentEdgesBefore, 4);
    assert.equal(repaired.inconsistentEdgesAfter, 0);
    assert.equal(repaired.flippedQuadCount, 1);

    const full = repairQuadTopology(degCage.toQuadMesh('FullRepair'));
    assert.equal(full.removedQuads, 1);
    assert.equal(full.removedVertices, 12);
    assert.equal(full.audit.isWatertight, true);
    assert.equal(full.audit.isManifold, true);
    assert.equal(full.audit.inconsistentOrientationEdgeCount, 0);
    assert.equal(full.audit.eulerCharacteristic, 2);
    assert.ok(full.audit.signedVolume > 0);
  });

  it('subdivides quad meshes with boundary preservation, creases, regional weights & 1:1 correspondence', () => {
    const cube = buildClosedQuadCube();
    const s1 = catmullClarkSubdivide(cube, { levels: 1 });
    const s2 = catmullClarkSubdivide(cube, { levels: 2 });

    assert.equal(s1.quads.length / 4, 24);
    assert.equal(s2.quads.length / 4, 96);

    for (const sm of [s1, s2]) {
      const a = auditQuadTopology(sm);
      assert.equal(a.isWatertight, true);
      assert.equal(a.isManifold, true);
      assert.equal(a.unusedVertices, 0);
      assert.equal(a.inconsistentOrientationEdgeCount, 0);
      assert.equal(a.degenerateQuadCount, 0);
      assert.equal(a.eulerCharacteristic, 2);
      assert.ok(a.signedVolume > 0);

      const wire = extractQuadWireframePositions(sm);
      assert.equal(wire.length, a.uniqueEdgeCount * 6);
      const qNormals = computeQuadVertexNormals(sm.positions, sm.quads);
      assert.equal(qNormals.length, sm.positions.length);

      const tri = triangulateQuadMesh(sm, { clampGroundY: true, quadSmoothNormals: true });
      const triRep = validateMesh(tri.mesh);
      assert.equal(triRep.valid, true, triRep.issues.join('; '));
      assert.equal(triRep.isWatertight, true);
      assert.equal(triRep.isManifold, true);
      assert.ok(triRep.groundAlignmentError < 1e-5);
    }

    // Open single-quad patch tests boundary preservation
    const patch = new QuadControlCage();
    patch.addVertex(-1, 0, -1, 0, 0);
    patch.addVertex(1, 0, -1, 0, 0);
    patch.addVertex(1, 0, 1, 0, 0);
    patch.addVertex(-1, 0, 1, 0, 0);
    patch.addQuad(0, 1, 2, 3);
    const subPatch = catmullClarkSubdivide(patch.toQuadMesh('Patch'), { levels: 1, preserveBoundaries: true });
    // Corner vertex 0 stays pinned at (-1,0,-1)
    assert.equal(subPatch.positions[0], -1);
    assert.equal(subPatch.positions[2], -1);

    // Regional weight=0 pins vertices of region 0
    const pinned = catmullClarkSubdivide(cube, {
      levels: 1,
      regionSmoothWeights: new Map([[0, 0]]),
    });
    assert.equal(pinned.positions[0], cube.positions[0]);
    assert.equal(pinned.positions[1], cube.positions[1]);
    assert.equal(pinned.positions[2], cube.positions[2]);

    // Quad correspondence check matches identical topology & flags changed positions
    const moved = {
      ...s1,
      positions: Float32Array.from(s1.positions),
    };
    moved.positions[0] += 0.05;
    const qc = verifyQuadCorrespondence(s1, moved);
    assert.equal(qc.matches, true);
    assert.equal(qc.identicalQuads, true);
    assert.ok(qc.maxDisplacementMetres > 0.049);

    // rectBoundaryLoop returns closed perimeter of rectangular cutout
    const grid = [
      [0, 1, 2, 3],
      [4, 5, 6, 7],
      [8, 9, 10, 11],
    ];
    assert.deepEqual(rectBoundaryLoop(grid, 0, 2, 1, 3, 4), [1, 2, 3, 7, 11, 10, 9, 5]);
  });
});

describe('Milestone 04.2: Pure-Quad Anatomy Engine, Adapter & LODs', () => {
  it('generates watertight, manifold, euler=2, zero-degenerate quad meshes across all 8 presets × 3 LODs + sculpting-preview', () => {
    for (const lod of ['npc-low', 'player-medium', 'hero-high'] as const) {
      const budget = QUAD_LOD_PROFILES[lod];
      const ref = generateQuadProceduralBody({ presetId: BODY_PRESET_LIST[0].id, lodProfile: lod });
      for (const preset of BODY_PRESET_LIST) {
        const res = generateQuadProceduralBody({ presetId: preset.id, lodProfile: lod });
        const a = res.quadAudit;
        const tri = validateMesh(res.mesh, { checkSelfIntersections: lod === 'npc-low' });

        assert.equal(res.engineVersion, 'm04.2-quad');
        assert.ok(
          res.stats.triangleCount >= budget.minTris && res.stats.triangleCount <= budget.maxTris,
          `${lod}/${preset.id}: tris=${res.stats.triangleCount} outside [${budget.minTris}, ${budget.maxTris}]`
        );
        assert.equal(a.unusedVertices, 0);
        assert.equal(a.inconsistentOrientationEdgeCount, 0);
        assert.equal(a.boundaryEdgeCount, 0);
        assert.equal(a.nonManifoldEdgeCount, 0);
        assert.equal(a.degenerateQuadCount, 0);
        assert.equal(tri.degenerateTriangleCount, 0);
        assert.equal(a.connectedComponentCount, 1);
        assert.equal(a.eulerCharacteristic, 2);
        assert.ok(a.signedVolume > 0.03);
        assert.ok(tri.groundAlignmentError < 1e-4);
        assert.equal(res.landmarks?.length, LANDMARK_SPECS.length);
        assert.equal(res.weaponGripL.length, 3);
        assert.equal(res.weaponGripR.length, 3);
        if (lod === 'npc-low') {
          assert.equal(tri.selfIntersectionCount, 0, `${lod}/${preset.id} has SI`);
        }

        const corr = verifyQuadCorrespondence(ref.quadMesh, res.quadMesh);
        assert.equal(corr.matches, true, `${lod}/${preset.id} broke quad correspondence`);
        assert.equal(corr.identicalQuads, true);
        assert.equal(corr.identicalRegions, true);
        assert.equal(corr.identicalSubTags, true);
      }
    }

    const sculpt = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'sculpting-preview',
    });
    assert.ok(sculpt.stats.triangleCount >= 100000);
    assert.equal(sculpt.quadAudit.eulerCharacteristic, 2);
    assert.equal(sculpt.quadAudit.inconsistentOrientationEdgeCount, 0);
    assert.equal(sculpt.quadAudit.degenerateQuadCount, 0);
  });

  it('produces measurable anatomical morph deltas for chest, craniofacial, nose, ear, and hand/foot controls with 1:1 topology', () => {
    const baseCtrl = createDefaultQuadAnatomyControls('female');
    const base = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'player-medium',
      quadControls: baseCtrl,
    });
    const maxDelta = (a: Float32Array, b: Float32Array) => {
      let d = 0;
      for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
      return d;
    };

    const fullerChest = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'player-medium',
      quadControls: { ...baseCtrl, chest: { ...baseCtrl.chest, volume: 0.95, projection: 0.92 } },
    });
    const widerFace = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'player-medium',
      quadControls: {
        ...baseCtrl,
        craniofacial: { ...baseCtrl.craniofacial, headWidth: 0.92, jawWidth: 0.88, chinProjection: 0.85 },
      },
    });
    const largerNoseEar = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'player-medium',
      quadControls: {
        ...baseCtrl,
        nose: { ...baseCtrl.nose, projection: 0.95, width: 0.88 },
        ear: { ...baseCtrl.ear, size: 0.92, protrusion: 0.90 },
      },
    });
    const posedHands = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'player-medium',
      quadControls: {
        ...baseCtrl,
        handFoot: { ...baseCtrl.handFoot, fingerCurl: 0.9, fingerSpread: 0.95, thumbOpposition: 0.9 },
      },
    });

    assert.ok(fullerChest.chestMetrics.apexZ > base.chestMetrics.apexZ + 0.008);
    assert.ok(maxDelta(base.mesh.positions, widerFace.mesh.positions) > 0.006);
    assert.ok(largerNoseEar.noseMetrics.tipZ > base.noseMetrics.tipZ + 0.004);
    assert.ok(largerNoseEar.earMetrics.helixX > base.earMetrics.helixX + 0.004);
    assert.ok(maxDelta(base.mesh.positions, posedHands.mesh.positions) > 0.008);

    for (const c of [fullerChest, widerFace, largerNoseEar, posedHands]) {
      assert.equal(verifyQuadCorrespondence(base.quadMesh, c.quadMesh).matches, true);
      assert.equal(c.quadAudit.eulerCharacteristic, 2);
      assert.equal(c.quadAudit.inconsistentOrientationEdgeCount, 0);
    }
  });

  it('opens the mouth via anatomical TMJ mandible hinge + dark oral pocket while keeping nose pinned and Euler=2', () => {
    for (const [presetId, sex] of [
      ['feminine-average', 'female'],
      ['masculine-average', 'male'],
    ] as const) {
      const closedCtrl = createDefaultQuadAnatomyControls(sex);
      closedCtrl.faceLab.mouthOpen = 0;
      const openCtrl = createDefaultQuadAnatomyControls(sex);
      openCtrl.faceLab.mouthOpen = 0.8;

      const closed = generateQuadProceduralBody({
        presetId,
        lodProfile: 'hero-high',
        quadControls: closedCtrl,
      });
      const open = generateQuadProceduralBody({
        presetId,
        lodProfile: 'hero-high',
        quadControls: openCtrl,
      });

      assert.equal(open.quadAudit.eulerCharacteristic, 2);
      assert.equal(open.quadAudit.isWatertight, true);
      assert.equal(open.quadAudit.degenerateQuadCount, 0);
      assert.equal(verifyQuadCorrespondence(closed.quadMesh, open.quadMesh).matches, true);

      // Upper nose tip remains stationary while lower lip/chin hinges downward
      assert.ok(Math.abs(open.noseMetrics.tipZ - closed.noseMetrics.tipZ) < 1e-4);

      const closedCols = computeAnatomicalSkinColors(closed.mesh, closed.landmarks, undefined, {
        colorHex: '#dabca8',
        mouthOpen: 0,
        subTags: closed.quadMesh.subTags,
        faceFrame: closed.faceFrame,
      });
      const openCols = computeAnatomicalSkinColors(open.mesh, open.landmarks, undefined, {
        colorHex: '#dabca8',
        mouthOpen: 0.8,
        subTags: open.quadMesh.subTags,
        faceFrame: open.faceFrame,
      });

      let maxRecessZ = 0;
      let maxDropY = 0;
      let minOralRed = 1;
      for (let i = 0; i < open.mesh.positions.length / 3; i++) {
        const dy = closed.mesh.positions[i * 3 + 1] - open.mesh.positions[i * 3 + 1];
        const dz = closed.mesh.positions[i * 3 + 2] - open.mesh.positions[i * 3 + 2];
        if (dy > maxDropY) maxDropY = dy;
        if (dz > maxRecessZ) maxRecessZ = dz;
        if (dz > 0.012 && Math.abs(open.mesh.positions[i * 3]) < 0.01) {
          minOralRed = Math.min(minOralRed, openCols[i * 3]);
        }
      }
      assert.ok(maxDropY > 0.010, `${presetId}: mandible should hinge down (${maxDropY})`);
      assert.ok(maxRecessZ > 0.012, `${presetId}: oral pocket should recess (${maxRecessZ})`);
      assert.ok(minOralRed < closedCols[0] * 0.6, `${presetId}: oral cavity should shade darker (${minOralRed})`);
    }
  });

  it('maps legacy HTML 0..100 sliders cleanly and routes DualCharacterEngineRouter with m02.5 fallback intact', () => {
    const mapped = mapLegacyHtmlSlidersToControls({
      chest: 80,
      bRound: 75,
      jaw: 60,
      brow: 65,
      ear: 55,
      curl: 40,
      splay: 30,
    });
    assert.ok(Math.abs(mapped.chest.volume - 0.8) < 1e-6);
    assert.ok(Math.abs(mapped.chest.shape - 0.75) < 1e-6);
    assert.ok(Math.abs(mapped.craniofacial.jawWidth - 0.6) < 1e-6);
    assert.ok(Math.abs(mapped.craniofacial.browProminence - 0.65) < 1e-6);
    assert.ok(Math.abs(mapped.ear.size - 0.55) < 1e-6);
    assert.ok(Math.abs(mapped.handFoot.fingerCurl - 0.4) < 1e-6);
    assert.ok(Math.abs(mapped.handFoot.fingerSpread - 0.3) < 1e-6);

    const def = createCharacterDefinitionFromPreset('masculine-athletic', {
      headProportions: {
        headScale: 1.0,
        craniumWidthRatio: 0.84,
        jawTaper: 0.35,
        headWidth: 0.62,
        noseProjection: 0.72,
      },
    });
    const quadParams = mapDefinitionToQuadBodyParams(def, { lodProfile: 'player-medium' });
    assert.ok(Math.abs(quadParams.quadControls!.craniofacial!.headWidth! - 0.62) < 1e-6);
    assert.ok(Math.abs(quadParams.quadControls!.nose!.projection! - 0.72) < 1e-6);

    const router = new DualCharacterEngineRouter();
    const resM042 = router.generate('procedural-mesh', def, { lodProfile: 'npc-low' });
    const resM025 = router.generate('procedural-mesh', def, {
      engineVersion: 'm02.5',
      lodProfile: 'npc-low',
    });
    const resVoxel = router.generate('voxel', def);

    assert.equal((resM042 as { engineVersion?: string }).engineVersion, 'm04.2-quad');
    assert.equal((resM025 as { engineVersion?: string }).engineVersion, undefined);
    assert.equal(resM025.stats.isWatertight, true);
    assert.equal(resVoxel.stats.engineId, 'voxel');
  });

  it('survives extreme and seeded randomized M04.2 parameter combinations with finite grounded Euler=2 output', () => {
    const rng = new SeededRng(4242);
    for (let i = 0; i < 6; i++) {
      const sex = i % 2 === 0 ? 'male' : 'female';
      const presetId = sex === 'male' ? 'masculine-average' : 'feminine-average';
      const res = generateQuadProceduralBody({
        presetId,
        lodProfile: 'player-medium',
        totalHeightMetres: 1.50 + rng.next() * 0.56,
        muscularity: rng.next(),
        bodyFat: rng.next(),
        quadControls: {
          armAbductionDeg: 14 + rng.next() * 16,
          gluteVolume: rng.next(),
          chest: {
            volume: rng.next(),
            projection: rng.next(),
            shape: rng.next(),
            verticalPosition: rng.next(),
            upperFullness: rng.next(),
            lowerFullness: rng.next(),
            pectoralDefinition: rng.next(),
          },
          craniofacial: {
            headWidth: rng.next(),
            headDepth: rng.next(),
            jawWidth: rng.next(),
            chinProjection: rng.next(),
            browProminence: rng.next(),
            cheekboneWidth: rng.next(),
            facialFullness: rng.next(),
          },
          nose: {
            projection: rng.next(),
            width: rng.next(),
            length: rng.next(),
            bridgeHeight: rng.next(),
            tipTilt: rng.next(),
          },
          ear: {
            size: rng.next(),
            protrusion: rng.next(),
            tilt: rng.next(),
            lobeLength: rng.next(),
          },
          handFoot: {
            palmWidth: rng.next(),
            fingerLengthScale: rng.next(),
            fingerCurl: rng.next(),
            fingerSpread: rng.next(),
            thumbOpposition: rng.next(),
            toeCurl: rng.next(),
            toeSpread: rng.next(),
          },
        },
      });
      assert.equal(res.quadAudit.isWatertight, true);
      assert.equal(res.quadAudit.inconsistentOrientationEdgeCount, 0);
      assert.equal(res.quadAudit.eulerCharacteristic, 2);
      assert.equal(res.quadAudit.degenerateQuadCount, 0);
      assert.ok(Math.abs(res.mesh.bounds.min[1]) < 1e-4);
    }
  });

  it('projects C² v21 Head & Torso SDF cleanly with baked normals, 1:1 correspondence, and Euler=2 topology', () => {
    const baseCtrl = createDefaultQuadAnatomyControls('female');
    const off = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'player-medium',
      quadControls: {
        ...baseCtrl,
        v21Sculpt: { ...baseCtrl.v21Sculpt, enabled: false },
      },
    });
    const on = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'player-medium',
      quadControls: {
        ...baseCtrl,
        v21Sculpt: {
          ...baseCtrl.v21Sculpt,
          enabled: true,
          headStrength: 1.0,
          torsoStrength: 1.0,
          normalTransfer: 0.85,
        },
      },
    });

    assert.equal(off.v21Metrics?.enabled, false);
    assert.equal(on.v21Metrics?.enabled, true);
    assert.ok((on.v21Metrics?.projectedVertexCount ?? 0) > 800);
    assert.ok(
      (on.v21Metrics?.meanResidualError ?? 1) < 0.0015,
      `Expected sub-1.5mm v21 surface fidelity, got ${on.v21Metrics?.meanResidualError}`
    );
    assert.equal(on.quadAudit.isWatertight, true);
    assert.equal(on.quadAudit.inconsistentOrientationEdgeCount, 0);
    assert.equal(on.quadAudit.eulerCharacteristic, 2);
    assert.equal(on.quadAudit.degenerateQuadCount, 0);
    assert.ok(on.quadAudit.volumeLitres > 25 && on.quadAudit.volumeLitres < 120);
    assert.ok((on.v21Metrics?.maxSymErrMm ?? 99) < 0.01, `Expected <0.01mm symmetry error, got ${on.v21Metrics?.maxSymErrMm}`);
    assert.ok(on.quadMesh.sculptLockIds && on.quadMesh.sculptLockIds.length === on.quadMesh.regionIds.length);
    assert.equal(verifyQuadCorrespondence(off.quadMesh, on.quadMesh).matches, true);

    let maxHeadDelta = 0;
    let maxTorsoDelta = 0;
    let maxNormalDiff = 0;
    const vCount = on.mesh.positions.length / 3;
    for (let i = 0; i < vCount; i++) {
      const reg = on.quadMesh.regionIds[i];
      const d = Math.hypot(
        on.mesh.positions[i * 3] - off.mesh.positions[i * 3],
        on.mesh.positions[i * 3 + 1] - off.mesh.positions[i * 3 + 1],
        on.mesh.positions[i * 3 + 2] - off.mesh.positions[i * 3 + 2]
      );
      if (reg === 0) maxHeadDelta = Math.max(maxHeadDelta, d);
      if (reg === 2 || reg === 3 || reg === 4) maxTorsoDelta = Math.max(maxTorsoDelta, d);

      const nLen = Math.hypot(
        on.mesh.normals[i * 3],
        on.mesh.normals[i * 3 + 1],
        on.mesh.normals[i * 3 + 2]
      );
      assert.ok(nLen > 0.99 && nLen < 1.01, `Non-unit normal at vertex ${i}: ${nLen}`);
      const nd = Math.hypot(
        on.mesh.normals[i * 3] - off.mesh.normals[i * 3],
        on.mesh.normals[i * 3 + 1] - off.mesh.normals[i * 3 + 1],
        on.mesh.normals[i * 3 + 2] - off.mesh.normals[i * 3 + 2]
      );
      maxNormalDiff = Math.max(maxNormalDiff, nd);
    }

    assert.ok(maxHeadDelta > 0.008, `Expected measurable v21 head delta, got ${maxHeadDelta}`);
    assert.ok(maxTorsoDelta > 0.010, `Expected measurable v21 torso delta, got ${maxTorsoDelta}`);
    assert.ok(maxNormalDiff > 0.15, `Expected measurable v21 normal bake delta, got ${maxNormalDiff}`);
  });

  it('scales eyes +30% with brow clearance and shapes female-only tapered oval chin/jawline while keeping upper face pinned on mouthOpen', () => {
    const fem = generateQuadProceduralBody({ presetId: 'feminine-average', lodProfile: 'hero-high' });
    const masc = generateQuadProceduralBody({ presetId: 'masculine-average', lodProfile: 'hero-high' });

    const femCtrlOpen = createDefaultQuadAnatomyControls('female');
    femCtrlOpen.faceLab.mouthOpen = 0.8;
    const femOpen = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'hero-high',
      quadControls: femCtrlOpen,
    });

    const measure = (res: typeof fem) => {
      const ff = res.faceFrame!;
      const rad = computeEyeRadius(ff.headH);
      const frame = measureHeadFrame(res.mesh, res.landmarks, res.quadMesh.subTags);
      const pos = res.mesh.positions;
      let jawLowHalfW = 0;
      let cheekHalfW = 0;
      let chinMaxZ = -Infinity;
      let lipMaxZ = -Infinity;
      for (let i = 0; i < pos.length / 3; i++) {
        const x = pos[i * 3];
        const y = pos[i * 3 + 1];
        const z = pos[i * 3 + 2];
        const yf = (y - ff.yChin) / ff.headH;
        if (yf >= 0.04 && yf <= 0.14 && z > 0.02) {
          jawLowHalfW = Math.max(jawLowHalfW, Math.abs(x));
          if (Math.abs(x) < 0.015) chinMaxZ = Math.max(chinMaxZ, z);
        }
        if (yf >= 0.20 && yf <= 0.34 && Math.abs(x) < 0.018) {
          lipMaxZ = Math.max(lipMaxZ, z);
        }
        if (yf >= 0.42 && yf <= 0.56 && z > 0.01) {
          cheekHalfW = Math.max(cheekHalfW, Math.abs(x));
        }
      }
      return { ff, rad, frame, jawLowHalfW, cheekHalfW, chinMaxZ, lipMaxZ };
    };

    const mFem = measure(fem);
    const mMasc = measure(masc);

    // 30% enlarged eye radius band & clean brow clearance on both female and male
    assert.ok(mFem.rad >= 0.0148 && mFem.rad <= 0.0193, `Female eye radius out of +30% range: ${mFem.rad}`);
    assert.ok(mMasc.rad >= 0.0148 && mMasc.rad <= 0.0193, `Male eye radius out of +30% range: ${mMasc.rad}`);
    assert.ok(mFem.frame.browY > mFem.frame.eyeY + mFem.rad, 'Female brow must clear enlarged eye');
    assert.ok(mMasc.frame.browY > mMasc.frame.eyeY + mMasc.rad, 'Male brow must clear enlarged eye');

    // Female-only tapered chin & sleek diagonal jawline vs preserved broad male jaw
    assert.ok(mFem.jawLowHalfW < mFem.cheekHalfW * 0.65, `Female jaw should taper smoothly (${mFem.jawLowHalfW} vs cheek ${mFem.cheekHalfW})`);
    assert.ok(mFem.jawLowHalfW < mMasc.jawLowHalfW - 0.015, `Male jaw (${mMasc.jawLowHalfW}) must remain noticeably broader than female (${mFem.jawLowHalfW})`);
    assert.ok(mFem.chinMaxZ < mFem.lipMaxZ - 0.004, `Female pogonion (${mFem.chinMaxZ}) should tuck behind upper lip (${mFem.lipMaxZ})`);

    // Upper face stays completely pinned when mouth opens on female
    let upperFaceMaxDelta = 0;
    for (let i = 0; i < fem.mesh.positions.length / 3; i++) {
      const y = fem.mesh.positions[i * 3 + 1];
      const z = fem.mesh.positions[i * 3 + 2];
      if (y > mFem.ff.yChin + mFem.ff.headH * 0.30 && z > 0) {
        const d = Math.hypot(
          femOpen.mesh.positions[i * 3] - fem.mesh.positions[i * 3],
          femOpen.mesh.positions[i * 3 + 1] - y,
          femOpen.mesh.positions[i * 3 + 2] - z
        );
        upperFaceMaxDelta = Math.max(upperFaceMaxDelta, d);
      }
    }
    assert.ok(upperFaceMaxDelta < 1e-4, `Upper face moved during mouthOpen: ${upperFaceMaxDelta}`);
  });

  it('sculpts smooth radix-to-tip nose bridge with darkened nostril pockets and parted lip cushions across M & F meshes', () => {
    for (const presetId of ['feminine-average', 'masculine-average'] as const) {
      const res = generateQuadProceduralBody({ presetId, lodProfile: 'hero-high' });
      const ff = res.faceFrame!;
      const cols = computeAnatomicalSkinColors(res.mesh, res.landmarks, undefined, {
        colorHex: '#dabca8',
        mouthOpen: 0,
        subTags: res.quadMesh.subTags,
        faceFrame: ff,
      });
      const pos = res.mesh.positions;
      const st = res.quadMesh.subTags;

      let radixZ = Infinity;
      let upperLipZ = -Infinity;
      let lowerLipZ = -Infinity;
      let seamZ = Infinity;
      let minNostrilRed = 1;
      let maxColumellaRed = 0;

      for (let i = 0; i < pos.length / 3; i++) {
        const x = pos[i * 3];
        const y = pos[i * 3 + 1];
        const z = pos[i * 3 + 2];
        const yf = (y - ff.yChin) / ff.headH;
        const ax = Math.abs(x);
        if (z < 0.04) continue;

        if (ax < 0.003 && yf >= 0.545 && yf <= 0.59) {
          radixZ = Math.min(radixZ, z);
        }
        if (ax < 0.003 && yf >= 0.195 && yf <= 0.232) {
          lowerLipZ = Math.max(lowerLipZ, z);
        }
        if (ax < 0.003 && yf >= 0.240 && yf <= 0.256) {
          seamZ = Math.min(seamZ, z);
        }
        if (ax < 0.003 && yf >= 0.260 && yf <= 0.285) {
          upperLipZ = Math.max(upperLipZ, z);
        }
        if (st[i] === 20 && yf >= 0.415 && yf <= 0.435) {
          if (ax < 0.002) maxColumellaRed = Math.max(maxColumellaRed, cols[i * 3]);
          if (ax >= 0.0055 && ax <= 0.011 && z < res.noseMetrics.tipZ - 0.004) {
            minNostrilRed = Math.min(minNostrilRed, cols[i * 3]);
          }
        }
      }

      assert.equal(res.quadAudit.eulerCharacteristic, 2);
      assert.equal(res.quadAudit.isWatertight, true);
      assert.equal(res.quadAudit.degenerateQuadCount, 0);
      assert.ok(res.noseMetrics.tipZ > radixZ + 0.016, `${presetId}: tip must project cleanly forward from radix`);
      assert.ok(minNostrilRed < maxColumellaRed * 0.90, `${presetId}: nostrils should shade darker than columella (${minNostrilRed} vs ${maxColumellaRed})`);
      assert.ok(seamZ < upperLipZ - 0.004, `${presetId}: mouth parting line (${seamZ}) must recess beneath upper lip (${upperLipZ})`);
      assert.ok(seamZ < lowerLipZ - 0.0035, `${presetId}: mouth parting line (${seamZ}) must recess beneath lower lip (${lowerLipZ})`);
    }
  });

  it('maintains balanced cranial egg proportions widest at temples/parietal with deep occiput and rounded crown dome', () => {
    for (const presetId of ['feminine-average', 'masculine-average'] as const) {
      const res = generateQuadProceduralBody({ presetId, lodProfile: 'hero-high' });
      const ff = res.faceFrame!;
      const pos = res.mesh.positions;
      const st = res.quadMesh.subTags;

      let cheekW = 0;
      let templeW = 0;
      let crownCapW = 0;
      let occiputMinZ = Infinity;
      let browFrontMaxZ = -Infinity;
      for (let i = 0; i < pos.length / 3; i++) {
        if ((st[i] >= 10 && st[i] <= 15) || st[i] === 20) continue;
        const x = pos[i * 3];
        const y = pos[i * 3 + 1];
        const z = pos[i * 3 + 2];
        const yf = (y - ff.yChin) / ff.headH;
        const ax = Math.abs(x);
        if (yf >= 0.36 && yf <= 0.44) cheekW = Math.max(cheekW, ax * 2);
        if (yf >= 0.64 && yf <= 0.74) {
          templeW = Math.max(templeW, ax * 2);
          occiputMinZ = Math.min(occiputMinZ, z);
          browFrontMaxZ = Math.max(browFrontMaxZ, z);
        }
        if (yf >= 0.96 && yf <= 1.005) crownCapW = Math.max(crownCapW, ax * 2);
      }

      const depthRatio = (browFrontMaxZ - occiputMinZ) / ff.headH;
      const widthRatio = templeW / ff.headH;
      assert.ok(templeW > cheekW, `${presetId}: cranium temples (${templeW}) must be wider than mid-cheeks (${cheekW})`);
      assert.ok(widthRatio >= 0.65 && widthRatio <= 0.78, `${presetId}: cranial width ratio out of range: ${widthRatio}`);
      assert.ok(depthRatio >= 0.85 && depthRatio <= 0.98, `${presetId}: cranial depth ratio out of range: ${depthRatio}`);
      assert.ok(Math.abs(occiputMinZ) > browFrontMaxZ, `${presetId}: occiput should sweep farther behind center than brow projects forward`);
      assert.ok(crownCapW < templeW * 0.46, `${presetId}: crown cap should taper smoothly rather than form a flat lid (${crownCapW} vs ${templeW})`);
    }
  });

  it('maintains poised cylindrical neck, horizontal shoulder shelf, smooth upper-back S-curve, and balanced head stature', () => {
    for (const presetId of ['feminine-average', 'masculine-average'] as const) {
      const res = generateQuadProceduralBody({ presetId, lodProfile: 'player-medium' });
      const ff = res.faceFrame!;
      const pos = res.mesh.positions;
      const regs = res.mesh.regionIds;
      const st = res.quadMesh.subTags;
      const lm = Object.fromEntries(res.landmarks.map((l) => [l.id, l.position]));
      const H = res.mesh.bounds.size[1];

      const headRatio = H / ff.headH;
      assert.ok(headRatio >= 7.2 && headRatio <= 7.8, `${presetId}: stature/head ratio out of range: ${headRatio}`);

      let neckMidW = 0;
      let neckBaseW = 0;
      let upperNeckW = 0;
      let skullBaseW = 0;
      let templeW = 0;
      let shW = 0;
      let hipW = 0;
      let earLobeZ = -Infinity;
      let earApexZ = Infinity;
      for (let i = 0; i < pos.length / 3; i++) {
        const r = regs[i];
        const x = Math.abs(pos[i * 3]);
        const y = pos[i * 3 + 1];
        const z = pos[i * 3 + 2];
        const s = st[i];
        if (r === 1) {
          const tn = (y - lm.neck[1]) / (ff.yChin - lm.neck[1]);
          if (tn > 0.35 && tn < 0.75) neckMidW = Math.max(neckMidW, x * 2);
          if (tn < 0.15) neckBaseW = Math.max(neckBaseW, x * 2);
          if (y > ff.yChin - 0.012 && y <= ff.yChin) upperNeckW = Math.max(upperNeckW, x * 2);
        }
        if (r === 0 && !((s >= 10 && s <= 15) || s === 20)) {
          const yf = (y - ff.yChin) / ff.headH;
          if (yf >= 0.64 && yf <= 0.74) templeW = Math.max(templeW, x * 2);
          if (y >= ff.yChin && y < ff.yChin + 0.015) skullBaseW = Math.max(skullBaseW, x * 2);
        }
        if (pos[i * 3] > 0 && s >= 10 && s <= 15) {
          if (y < ff.earCenterY - 0.015) earLobeZ = Math.max(earLobeZ, z);
          if (y > ff.earCenterY + 0.015) earApexZ = Math.min(earApexZ, z);
        }
        if ((r === 2 || r === 5) && Math.abs(y - lm.shoulder_L[1]) < 0.025) shW = Math.max(shW, x * 2);
        if (r === 4 && Math.abs(y - lm.pelvis[1]) < 0.03) hipW = Math.max(hipW, x * 2);
      }

      const neckToTemple = neckMidW / templeW;
      const baseToMid = neckBaseW / neckMidW;
      assert.ok(neckToTemple >= 0.56 && neckToTemple <= 0.72, `${presetId}: neck/temple ratio out of range: ${neckToTemple}`);
      assert.ok(baseToMid < 1.65, `${presetId}: neck base flares into a tent cone (${baseToMid})`);
      assert.ok(shW > hipW, `${presetId}: shoulder span (${shW}) should exceed hip span (${hipW})`);

      // Seamless craniocervical union: skull base matches or exceeds cervical neck width (zero amphora/lightbulb waist pinch)
      assert.ok(
        skullBaseW >= upperNeckW * 0.98,
        `${presetId}: skull base (${skullBaseW.toFixed(4)}m) constricted narrower than neck column (${upperNeckW.toFixed(4)}m)`
      );

      // Realistic human ear backward tilt: lobule is pitched forward and apex is pitched backward (~15° angle)
      assert.ok(
        earLobeZ > earApexZ + 0.030,
        `${presetId}: ear should tilt posteriorly by ~15 deg (lobeZ=${earLobeZ.toFixed(4)} vs apexZ=${earApexZ.toFixed(4)})`
      );

      // Clavicle-to-neck-base slope stays poised rather than drooping steeply
      const slopeClavDeg =
        (Math.atan2(pos[702 * 3 + 1] - pos[670 * 3 + 1], pos[670 * 3] - pos[702 * 3]) * 180) / Math.PI;
      assert.ok(slopeClavDeg > 8 && slopeClavDeg < 30, `${presetId}: clavicle slope out of poised range: ${slopeClavDeg}`);

      // Upper-back midline S-curve has no sharp shelf cliff (> 18mm z-step per 22mm height)
      let prevZ: number | null = null;
      for (let ty = lm.chest[1] + 0.04; ty <= ff.yChin - 0.01; ty += 0.022) {
        let minZ = Infinity;
        for (let i = 0; i < pos.length / 3; i++) {
          if (Math.abs(pos[i * 3]) < 0.025 && pos[i * 3 + 2] < 0 && Math.abs(pos[i * 3 + 1] - ty) < 0.012 && regs[i] <= 2) {
            minZ = Math.min(minZ, pos[i * 3 + 2]);
          }
        }
        if (minZ < Infinity) {
          if (prevZ !== null) {
            assert.ok(
              Math.abs(minZ - prevZ) < 0.018,
              `${presetId}: sharp upper-back cliff (${Math.abs(minZ - prevZ) * 1000}mm) near y=${(ty * 1000).toFixed(0)}mm`
            );
          }
          prevZ = minZ;
        }
      }

      assert.equal(res.quadAudit.eulerCharacteristic, 2);
      assert.equal(res.quadAudit.isWatertight, true);
      assert.equal(res.quadAudit.degenerateQuadCount, 0);
    }
  });

  it('assembles procedural dental arches, tongue, and pharyngeal cavity with anatomical TMJ hinge kinematics', () => {
    const res = generateQuadProceduralBody({
      presetId: 'feminine-athletic',
      lodProfile: 'player-medium',
    });
    const controls = createDefaultQuadAnatomyControls('female');
    controls.faceLab.mouthOpen = 0.5;
    controls.faceLab.autoTalk = true;

    const mouth = buildProceduralMouthAssembly({
      mesh: res.mesh,
      landmarks: res.landmarks,
      subTags: res.subTags,
      faceLab: controls.faceLab,
    });

    assert.ok(mouth.group instanceof THREE.Group);
    assert.ok(mouth.upperTeethMesh instanceof THREE.Mesh);
    assert.ok(mouth.lowerTeethMesh instanceof THREE.Mesh);
    assert.ok(mouth.tongueMesh instanceof THREE.Mesh);
    assert.ok(mouth.pharynxMesh instanceof THREE.Mesh);

    // Verify finite geometry positions and vertex counts
    const upPos = mouth.upperTeethMesh.geometry.getAttribute('position');
    const loPos = mouth.lowerTeethMesh.geometry.getAttribute('position');
    const tPos = mouth.tongueMesh.geometry.getAttribute('position');
    const phPos = mouth.pharynxMesh.geometry.getAttribute('position');

    assert.ok(upPos.count > 100);
    assert.ok(loPos.count > 100);
    assert.ok(tPos.count > 100);
    assert.ok(phPos.count > 100);

    for (let i = 0; i < upPos.count; i++) {
      assert.ok(Number.isFinite(upPos.getX(i)));
      assert.ok(Number.isFinite(upPos.getY(i)));
      assert.ok(Number.isFinite(upPos.getZ(i)));
    }

    // Verify TMJ rotation angle matches mouthOpen * 0.36
    assert.ok(
      Math.abs(mouth.jawPivot.rotation.x - 0.5 * 0.36) < 1e-4,
      `expected jawPivot.rotation.x to be ~${(0.5 * 0.36).toFixed(4)}, got ${mouth.jawPivot.rotation.x}`
    );

    // Clean disposal
    mouth.dispose();
  });
});

describe('Procedural PBR Skin Layer', () => {
  it('generates finite multi-zone SSS/vascular skin colors distinct from raw base tone', () => {
    const res = generateQuadProceduralBody({
      presetId: 'feminine-athletic',
      lodProfile: 'player-medium',
    });
    const skinColors = computeAnatomicalSkinColors(res.mesh, res.landmarks);
    const vCount = res.mesh.positions.length / 3;
    assert.equal(skinColors.length, vCount * 3);

    let maxDelta = 0;
    let totalDelta = 0;
    for (let i = 0; i < skinColors.length; i++) {
      assert.ok(Number.isFinite(skinColors[i]), `Non-finite skin color at ${i}`);
      assert.ok(skinColors[i] >= 0 && skinColors[i] <= 1, `Out-of-range skin color ${skinColors[i]}`);
      if (res.mesh.colors) {
        const d = Math.abs(skinColors[i] - res.mesh.colors[i]);
        if (d > maxDelta) maxDelta = d;
        totalDelta += d;
      }
    }
    assert.ok(maxDelta > 0.04, `Expected noticeable regional skin variation, got maxDelta=${maxDelta}`);
    assert.ok(totalDelta / skinColors.length > 0.005, 'Expected widespread subtle tonal shading');
  });

  it('synthesizes seamless RGBA dermal micro-normal and roughness DataTextures with clean disposal', () => {
    const texSet = createProceduralSkinTextures(64);
    try {
      const micro = texSet.microMap.image.data as Uint8Array;
      const normal = texSet.normalMap.image.data as Uint8Array;
      const rough = texSet.roughnessMap.image.data as Uint8Array;
      assert.equal(micro.length, 64 * 64 * 4);
      assert.equal(normal.length, 64 * 64 * 4);
      assert.equal(rough.length, 64 * 64 * 4);

      let minRough = 255;
      let maxRough = 0;
      for (let i = 0; i < 64 * 64; i++) {
        const o = i * 4;
        const rVal = rough[o + 1];
        if (rVal < minRough) minRough = rVal;
        if (rVal > maxRough) maxRough = rVal;

        const nx = normal[o] / 127.5 - 1;
        const ny = normal[o + 1] / 127.5 - 1;
        const nz = normal[o + 2] / 127.5 - 1;
        const len = Math.hypot(nx, ny, nz);
        assert.ok(len > 0.9 && len < 1.1, `Invalid normal length ${len}`);
        assert.ok(nz > 0.4, `Tangent-space normal Z should face outward, got ${nz}`);
      }
      assert.ok(minRough >= 100 && maxRough <= 205, `Roughness byte range [${minRough}, ${maxRough}] out of natural skin band`);
      assert.ok(maxRough - minRough >= 20, 'Roughness map should exhibit meaningful pore/ridge variation');
    } finally {
      texSet.dispose();
    }
  });

  it('patches MeshPhysicalMaterial without undeclared variables before normal and metalness definitions', () => {
    const texSet = createProceduralSkinTextures(32);
    try {
      const mat = new THREE.MeshPhysicalMaterial({ color: 0xbf8b63 });
      applyTriplanarSkinShader(mat, texSet, { characterHeight: 1.72 });
      assert.ok(typeof mat.onBeforeCompile === 'function');
      assert.ok(typeof mat.customProgramCacheKey === 'function');
      assert.ok(mat.customProgramCacheKey().includes('rpgforge-skin-triplanar-v4'));

      // Assemble mock shader using Three.js ShaderLib
      const shader = {
        uniforms: {} as Record<string, { value: unknown }>,
        vertexShader: THREE.ShaderLib.physical.vertexShader,
        fragmentShader: THREE.ShaderLib.physical.fragmentShader,
      } as unknown as THREE.WebGLProgramParametersWithUniforms;
      mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);

      assert.ok(shader.uniforms.uSkinMicroMap);
      assert.ok(shader.uniforms.uSkinTileScale);

      // Verify that normal and metalnessFactor appear before the SSS dot(normal, ...) computation
      const normalDefIdx = shader.fragmentShader.indexOf('#include <normal_fragment_begin>');
      const metalnessDefIdx = shader.fragmentShader.indexOf('#include <metalnessmap_fragment>');
      const sssIdx = shader.fragmentShader.indexOf('vSkinSssFringe');

      assert.ok(normalDefIdx !== -1, 'Shader should contain normal_fragment_begin');
      assert.ok(metalnessDefIdx !== -1, 'Shader should contain metalnessmap_fragment');
      assert.ok(sssIdx !== -1, 'Shader should contain SSS fringe calculation');
      assert.ok(normalDefIdx < sssIdx, 'normal must be declared BEFORE SSS calculation');
      assert.ok(metalnessDefIdx < sssIdx, 'metalnessFactor must be declared BEFORE SSS calculation');
    } finally {
      texSet.dispose();
    }
  });

  it('sanitizes shared SkinPbrParams and synthesizes all 7 PBR channels across all skin profiles', () => {
    const sanitized = sanitizeSkinPbrParams({
      colorHex: 'not-a-hex',
      luminosity: 999,
      grooveScale: -5,
      repeat: 12,
      seed: -10,
      skinProfile: 'elf',
    });
    assert.match(sanitized.colorHex, /^#[0-9a-fA-F]{6}$/);
    assert.equal(sanitized.luminosity, 50);
    assert.equal(sanitized.grooveScale, 0.5);
    assert.equal(sanitized.repeat, 4);
    assert.equal(sanitized.seed, 1);
    assert.equal(sanitized.skinProfile, 'elf');

    for (const profileId of Object.keys(SKIN_PROFILES) as SkinProfileId[]) {
      const tex = createProceduralSkinTextures(32, {
        ...sanitized,
        skinProfile: profileId,
        size: 32,
      });
      try {
        assert.ok(tex.diffuseMap && tex.normalMap && tex.heightMap && tex.aoMap);
        assert.ok(tex.edgeMap && tex.smoothnessMap && tex.metallicMap && tex.clearcoatMap);
        assert.equal(tex.profile?.id, profileId);
      } finally {
        tex.dispose();
      }
    }
  });
});

describe('Update 2 (v0.55): Procedural Skinning, RPG Animations & GLB Export', () => {
  it('computes normalized 24-bone JOINTS_0 / WEIGHTS_0 skin weights without cross-limb leakage', () => {
    for (const presetId of ['masculine-athletic', 'feminine-average'] as const) {
      const res = generateQuadProceduralBody({ presetId, lodProfile: 'player-medium' });
      const lms = res.landmarks ?? [];
      assert.equal(lms.length, LANDMARK_SPECS.length);

      const skin = computeHumanoidSkinWeights(res.mesh, lms);
      const vCount = res.mesh.positions.length / 3;

      assert.equal(skin.audit.vertexCount, vCount);
      assert.equal(skin.audit.boneCount, 34);
      assert.equal(skin.audit.zeroWeightVertexCount, 0);
      assert.ok(skin.audit.maxWeightSumError < 1e-4);

      const regs = res.mesh.regionIds!;
      const pos = res.mesh.positions;
      const neckY = lms.find((l) => l.id === 'neck')!.position[1];
      const ankleY = lms.find((l) => l.id === 'ankle_R')!.position[1];

      for (let v = 0; v < vCount; v++) {
        const b = v * 4;
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const jIdx = skin.skinIndices[b + k];
          const w = skin.skinWeights[b + k];
          assert.ok(jIdx < 34, `Out-of-range joint index ${jIdx}`);
          assert.ok(Number.isFinite(w) && w >= 0 && w <= 1.0001);
          sum += w;
        }
        assert.ok(Math.abs(sum - 1) < 1e-4, `Vertex ${v} weight sum ${sum}`);

        // Verify primary bone affinity on key anatomical zones
        const primary = skin.skinIndices[b];
        if (regs[v] === 0 && pos[v * 3 + 1] > neckY + 0.08) {
          assert.ok(
            primary === BONE_INDEX_BY_ID.head || primary === BONE_INDEX_BY_ID.lip_upper || primary === BONE_INDEX_BY_ID.lip_lower,
            'Crown/face vertices should bind to head or lip bones'
          );
        }
        if (regs[v] === 8 && pos[v * 3] > 0.1) {
          assert.ok(
            primary === BONE_INDEX_BY_ID.hand_L || primary === BONE_INDEX_BY_ID.wrist_L,
            'Left hand vertices must bind to wrist_L/hand_L'
          );
        }
        if (regs[v] === 11 && pos[v * 3] < -0.04 && pos[v * 3 + 1] < ankleY - 0.005) {
          assert.ok(
            primary === BONE_INDEX_BY_ID.foot_R || primary === BONE_INDEX_BY_ID.ankle_R,
            'Right foot vertices below ankle must bind to ankle_R/foot_R'
          );
        }
      }
    }
  });

  it('deforms limbs smoothly via CPU Linear Blend Skinning while keeping stationary regions pinned', () => {
    const res = generateQuadProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'npc-low',
    });
    const lms = res.landmarks!;
    const skin = computeHumanoidSkinWeights(res.mesh, lms);
    const built = buildThreeSkeletonFromLandmarks(lms);

    try {
      // Rotate left elbow 90 deg forward (+Z)
      const elL = built.boneById.get('elbow_L')!;
      elL.rotation.x = -Math.PI / 2;
      built.rootBone.updateMatrixWorld(true);
      built.skeleton.update();

      const deformed = evaluateCpuLinearBlendSkinning(
        res.mesh.positions,
        skin.skinIndices,
        skin.skinWeights,
        built.skeleton.boneMatrices!
      );

      let maxHandDelta = 0;
      let maxHeadDelta = 0;
      let maxRightFootDelta = 0;
      const regs = res.mesh.regionIds!;
      const vCount = res.mesh.positions.length / 3;

      for (let v = 0; v < vCount; v++) {
        const d = Math.hypot(
          deformed[v * 3] - res.mesh.positions[v * 3],
          deformed[v * 3 + 1] - res.mesh.positions[v * 3 + 1],
          deformed[v * 3 + 2] - res.mesh.positions[v * 3 + 2]
        );
        assert.ok(Number.isFinite(d));
        if (regs[v] === 8 && res.mesh.positions[v * 3] > 0.1) {
          maxHandDelta = Math.max(maxHandDelta, d);
        } else if (regs[v] === 0) {
          maxHeadDelta = Math.max(maxHeadDelta, d);
        } else if (regs[v] === 11 && res.mesh.positions[v * 3] < -0.04) {
          maxRightFootDelta = Math.max(maxRightFootDelta, d);
        }
      }

      assert.ok(maxHandDelta > 0.15, `Expected left hand to move when elbow_L bends, got ${maxHandDelta}`);
      assert.ok(maxHeadDelta < 1e-4, `Head must stay stationary during elbow bend, got ${maxHeadDelta}`);
      assert.ok(maxRightFootDelta < 1e-4, `Right foot must stay stationary, got ${maxRightFootDelta}`);
    } finally {
      built.skeleton.dispose();
    }
  });

  it('synthesizes all 9 finite RPG AnimationClips and exports valid Godot-ready binary .GLB', async () => {
    const res = generateQuadProceduralBody({
      presetId: 'feminine-athletic',
      lodProfile: 'npc-low',
    });
    const lms = res.landmarks!;
    const clips = buildCoreHumanoidAnimationClips(lms);

    assert.equal(clips.length, CORE_RPG_ANIMATION_NAMES.length);
    for (let i = 0; i < clips.length; i++) {
      assert.equal(clips[i].name, CORE_RPG_ANIMATION_NAMES[i]);
      assert.ok(clips[i].tracks.length >= 1);
      for (const track of clips[i].tracks) {
        assert.ok(track.values.every((val) => Number.isFinite(val)), `Non-finite keyframe in ${clips[i].name}:${track.name}`);
      }
    }

    const exported = await exportCharacterToGlb(res.mesh, lms, {
      characterName: 'Elara Test',
      includeAnimations: true,
    });
    assert.ok(exported.byteLength > 20000);
    assert.equal(exported.boneCount, 34);
    assert.equal(exported.animationCount, 9);
    assert.equal(exported.filename, 'elara_test.glb');

    const glb = parseGlbBinaryJson(exported.buffer);
    assert.equal(glb.magic, 0x46546c67);
    assert.equal(glb.version, 2);

    const skins = glb.json.skins as Array<{ joints: number[] }>;
    assert.ok(Array.isArray(skins) && skins.length === 1);
    assert.equal(skins[0].joints.length, 34);

    const meshes = glb.json.meshes as Array<{ primitives: Array<{ attributes: Record<string, number> }> }>;
    const attrs = meshes[0].primitives[0].attributes;
    for (const req of ['POSITION', 'NORMAL', 'TEXCOORD_0', 'COLOR_0', 'JOINTS_0', 'WEIGHTS_0']) {
      assert.ok(req in attrs, `Missing glTF vertex attribute ${req}`);
    }

    const anims = glb.json.animations as Array<{ name: string }>;
    assert.equal(anims.length, 9);
    assert.deepEqual(
      anims.map((a) => a.name),
      Array.from(CORE_RPG_ANIMATION_NAMES)
    );
  });
});

describe('RPGForge Update 3 — Modular Hair, Conformal Clothing, 8-Dir Sprites & Tab Deduplication (v0.60)', () => {
  it('keeps PBR Skin Studio inside Character Foundry with zero duplicate top-level nav tab', () => {
    const rootDir = path.resolve(process.cwd());
    const navSrc = fs.readFileSync(path.join(rootDir, 'src/components/Navigation.tsx'), 'utf8');
    const typesSrc = fs.readFileSync(path.join(rootDir, 'src/types/rpg.ts'), 'utf8');
    const foundrySrc = fs.readFileSync(
      path.join(rootDir, 'src/components/foundry/FoundryView.tsx'),
      'utf8'
    );

    assert.equal(navSrc.includes("id: 'skin-studio'"), false);
    assert.equal(typesSrc.includes("'skin-studio'"), false);
    assert.ok(foundrySrc.includes("activeMode === 'skin-studio'"));
    assert.ok(foundrySrc.includes("activeMode === 'voxel' && ("));
  });

  it('generates finite rigged procedural hair meshes with smooth multi-strand geometry & anisotropy across all styles', () => {
    const res = generateQuadProceduralBody({
      presetId: 'feminine-average',
      lodProfile: 'npc-low',
    });
    const lms = res.landmarks!;

    const vertCounts = new Map<string, number>();
    const minYs = new Map<string, number>();

    for (const style of PROCEDURAL_HAIR_STYLES) {
      const piece = generateProceduralHair(
        res.mesh,
        lms,
        style.id,
        '#4a3222',
        res.quadMesh.subTags
      );
      if (style.id === 'bald') {
        assert.equal(piece, null);
        continue;
      }
      assert.ok(piece, `Expected geometry for hair style ${style.id}`);
      const vc = piece!.mesh.positions.length / 3;
      const tc = piece!.mesh.indices.length / 3;
      vertCounts.set(style.id, vc);
      minYs.set(style.id, piece!.mesh.bounds.min[1]);

      assert.ok(vc > 350, `Expected high-detail sculpted locks for ${style.id}, got ${vc} verts`);
      assert.ok(tc > 500, `Expected rich triangulated locks for ${style.id}, got ${tc} tris`);
      assert.ok(piece!.mesh.positions.every((v) => Number.isFinite(v)));
      assert.ok(piece!.mesh.normals.every((v) => Number.isFinite(v)));
      assert.ok(piece!.mesh.uvs.every((v) => Number.isFinite(v)));
      assert.ok((piece!.anisotropy ?? 0) > 0.5, `Expected anisotropic hair spec on ${style.id}`);
      assert.ok((piece!.sheen ?? 0) > 0.2, `Expected physical sheen on ${style.id}`);

      for (let v = 0; v < vc; v++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const j = piece!.skinIndices[v * 4 + k];
          const w = piece!.skinWeights[v * 4 + k];
          sum += w;
          if (w <= 1e-5) continue;
          assert.ok(
            j === BONE_INDEX_BY_ID.head ||
              j === BONE_INDEX_BY_ID.neck ||
              j === BONE_INDEX_BY_ID.chest,
            `Hair vertex bound to unexpected bone ${j}`
          );
        }
        assert.ok(Math.abs(sum - 1) < 1e-4, `Hair vertex ${v} weight sum ${sum}`);
      }
    }

    // Long-flowing and ponytail should drape lower than short-crop
    assert.ok(
      minYs.get('long-flowing')! < minYs.get('bob-waves')! &&
        minYs.get('bob-waves')! < minYs.get('short-crop')!,
      'Expected distinct vertical hair drape hierarchy across styles'
    );
    assert.ok(
      minYs.get('ponytail')! < minYs.get('short-crop')!,
      'Expected ponytail waterfall to descend below short-crop'
    );

    const maleStyles = PROCEDURAL_HAIR_STYLES.filter((s) => s.group === 'male');
    const femaleStyles = PROCEDURAL_HAIR_STYLES.filter((s) => s.group === 'female');
    assert.ok(maleStyles.length >= 20, `Expected >= 20 male hairstyles, got ${maleStyles.length}`);
    assert.ok(
      femaleStyles.length >= 20,
      `Expected >= 20 female hairstyles, got ${femaleStyles.length}`
    );
    for (const s of PROCEDURAL_HAIR_STYLES) {
      assert.ok(s.motionProfile, `Expected explicit motionProfile on ${s.id}`);
    }

    // Tip-dye gradient should tint strand tips distinctly from base-color-only output
    const solidPiece = generateProceduralHair(
      res.mesh,
      lms,
      'f-high-twintails',
      '#2a1f1a',
      res.quadMesh.subTags
    )!;
    const dyedPiece = generateProceduralHair(
      res.mesh,
      lms,
      'f-high-twintails',
      '#2a1f1a',
      res.quadMesh.subTags,
      '#d98ca8',
      0.85
    )!;
    let colorDiffSum = 0;
    for (let i = 0; i < solidPiece.mesh.colors!.length; i++) {
      colorDiffSum += Math.abs(solidPiece.mesh.colors![i] - dyedPiece.mesh.colors![i]);
    }
    assert.ok(colorDiffSum > 10, 'Expected tip-dye gradient to shift vertex colors');
  });

  it('assembles conformal clothing shells with boundary-safe anti-clip skin masking on M & F bodies', () => {
    for (const presetId of ['masculine-average', 'feminine-athletic'] as const) {
      const res = generateQuadProceduralBody({
        presetId,
        lodProfile: 'npc-low',
      });
      const lms = res.landmarks!;
      const knightPreset = WARDROBE_PRESETS.find((w) => w.id === 'knight')!;
      const bundle = assembleCharacterWardrobe(
        res.mesh,
        lms,
        {
          ...DEFAULT_WARDROBE_CONFIG,
          ...knightPreset.config,
          hairStyle: 'short-crop',
          hideCoveredSkin: true,
        },
        res.quadMesh.subTags
      );

      assert.equal(bundle.pieces.length, 6, 'Expected hair + top + bottom + boots + gloves + long cloak');
      assert.ok(
        bundle.hiddenBodyTriangleCount > 100,
        `Expected hidden interior body triangles > 100, got ${bundle.hiddenBodyTriangleCount}`
      );
      assert.equal(
        bundle.hiddenBodyTriangleCount + bundle.visibleBodyTriangleCount,
        res.mesh.indices.length / 3
      );

      for (const piece of bundle.pieces) {
        const vc = piece.mesh.positions.length / 3;
        assert.ok(vc > 0 && piece.mesh.indices.length > 0);
        assert.ok(piece.mesh.positions.every((v) => Number.isFinite(v)));
        for (const idxVal of piece.mesh.indices) {
          assert.ok(idxVal < vc);
        }
      }
    }
  });

  it('rasterizes an 8-direction transparent spritesheet & valid Godot 4 SpriteFrames .tres', () => {
    const res = generateQuadProceduralBody({
      presetId: 'masculine-athletic',
      lodProfile: 'npc-low',
    });
    const lms = res.landmarks!;
    const magePreset = WARDROBE_PRESETS.find((w) => w.id === 'mage')!;
    const bundle = assembleCharacterWardrobe(
      res.mesh,
      lms,
      {
        ...DEFAULT_WARDROBE_CONFIG,
        ...magePreset.config,
        hairStyle: 'long-flowing',
      },
      res.quadMesh.subTags
    );

    const spriteResult = render8DirSpriteSheetSoftware(res.mesh, lms, {
      characterName: 'Aric Mage',
      animationName: 'Walk',
      framesPerDirection: 4,
      cellSize: 64,
      wardrobe: bundle,
    });

    assert.equal(spriteResult.manifest.columns, 8);
    assert.equal(spriteResult.manifest.rows, 4);
    assert.equal(spriteResult.manifest.atlasWidth, 512);
    assert.equal(spriteResult.manifest.atlasHeight, 256);
    assert.equal(spriteResult.manifest.nonEmptyFrames, 32);
    assert.equal(spriteResult.pixels?.length, 512 * 256 * 4);

    assert.ok(spriteResult.tresContent.includes('[gd_resource type="SpriteFrames"'));
    for (const dir of EIGHT_DIRECTIONS) {
      assert.ok(
        spriteResult.tresContent.includes(`"name": &"walk_${dir.id.toLowerCase()}"`),
        `Missing animation direction ${dir.id}`
      );
    }

    const rebuildTres = buildGodotSpriteFramesTres(spriteResult.manifest);
    assert.equal(rebuildTres, spriteResult.tresContent);
  });

  it('exports equipped wardrobe SkinnedMeshes shared onto the 24-bone .GLB rig', async () => {
    const res = generateQuadProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'npc-low',
    });
    const lms = res.landmarks!;
    const knightPreset = WARDROBE_PRESETS.find((w) => w.id === 'knight')!;
    const bundle = assembleCharacterWardrobe(
      res.mesh,
      lms,
      {
        ...DEFAULT_WARDROBE_CONFIG,
        ...knightPreset.config,
        hairStyle: 'side-part',
      },
      res.quadMesh.subTags
    );

    const exported = await exportCharacterToGlb(res.mesh, lms, {
      characterName: 'Kael Knight',
      wardrobe: bundle,
      includeAnimations: true,
    });
    assert.equal(exported.meshCount, 7, 'Expected masked body + hair + 4 armor pieces + long cloak');
    assert.equal(exported.boneCount, 34);
    assert.equal(exported.animationCount, 9);

    const glb = parseGlbBinaryJson(exported.buffer);
    const meshes = glb.json.meshes as Array<{ name?: string }>;
    assert.equal(meshes.length, 7);
  });

  it('strips all clothing cleanly back to 100% unmasked bare anatomy mesh', () => {
    const res = generateQuadProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'npc-low',
    });
    const lms = res.landmarks!;
    const fullTris = res.mesh.indices.length / 3;
    const knightPreset = WARDROBE_PRESETS.find((w) => w.id === 'knight')!;
    const equippedCfg = {
      ...DEFAULT_WARDROBE_CONFIG,
      ...knightPreset.config,
      hairStyle: 'short-crop' as const,
      hideCoveredSkin: true,
    };
    assert.equal(hasAnyClothingEquipped(equippedCfg), true);

    const clothed = assembleCharacterWardrobe(res.mesh, lms, equippedCfg, res.quadMesh.subTags);
    assert.ok(clothed.pieces.length >= 6);
    assert.ok(clothed.hiddenBodyTriangleCount > 0);

    // Strip clothing only (hair remains, zero skin hidden!)
    const noClothCfg = stripAllClothing(equippedCfg);
    assert.equal(hasAnyClothingEquipped(noClothCfg), false);
    const hairOnly = assembleCharacterWardrobe(res.mesh, lms, noClothCfg, res.quadMesh.subTags);
    assert.equal(hairOnly.pieces.length, 1);
    assert.equal(hairOnly.pieces[0].slot, 'hair');
    assert.equal(hairOnly.hiddenBodyTriangleCount, 0);
    assert.equal(hairOnly.visibleBodyTriangleCount, fullTris);
    assert.equal(hairOnly.maskedBodyMesh.indices.length, res.mesh.indices.length);

    // Strip clothing + hair (completely bare mesh!)
    const bareCfg = stripAllWardrobe(equippedCfg);
    const bare = assembleCharacterWardrobe(res.mesh, lms, bareCfg, res.quadMesh.subTags);
    assert.equal(bare.pieces.length, 0);
    assert.equal(bare.hiddenBodyTriangleCount, 0);
    assert.equal(bare.visibleBodyTriangleCount, fullTris);
  });

  it('generates genuinely distinct 3D garment geometry across tops, skirt & cloaks (not just color swaps)', () => {
    const res = generateQuadProceduralBody({
      presetId: 'masculine-average',
      lodProfile: 'npc-low',
    });
    const lms = res.landmarks!;
    const sameColor = { clothColorHex: '#606870', trimColorHex: '#b89a64' };

    const builds = (['tunic', 'ranger-vest', 'plate-cuirass', 'arcane-robe'] as const).map((top) => {
      const b = assembleCharacterWardrobe(
        res.mesh,
        lms,
        { ...DEFAULT_WARDROBE_CONFIG, ...sameColor, top },
        res.quadMesh.subTags
      );
      assert.equal(b.pieces.length, 1);
      const piece = b.pieces[0];
      assert.ok(piece.mesh.normals.every((v) => Number.isFinite(v)));
      return {
        top,
        tris: piece.mesh.indices.length / 3,
        minY: piece.mesh.bounds.min[1],
        maxY: piece.mesh.bounds.max[1],
        width: piece.mesh.bounds.size[0],
      };
    });

    // Every top must have a strictly distinct triangle count (genuine geometry differences)
    const uniqueTris = new Set(builds.map((b) => b.tris));
    assert.equal(uniqueTris.size, 4, `Expected 4 distinct geometries, got ${JSON.stringify(builds)}`);

    const byTop = Object.fromEntries(builds.map((b) => [b.top, b]));
    // Arcane robe must drape much closer to the ground than tunic & plate cuirass
    assert.ok(
      byTop['arcane-robe'].minY < byTop['plate-cuirass'].minY - 0.35,
      `Expected arcane-robe skirt to extend well below plate-cuirass: ${JSON.stringify(byTop)}`
    );
    // Plate cuirass pauldrons & high gorget must stand taller & richer than fitted tunic
    assert.ok(
      byTop['plate-cuirass'].maxY > byTop['tunic'].maxY + 0.03,
      `Expected plate-cuirass gorget/pauldrons taller than tunic: ${JSON.stringify(byTop)}`
    );
    assert.ok(
      byTop['plate-cuirass'].tris > byTop['tunic'].tris + 500,
      `Expected plate-cuirass multi-part armor to exceed tunic geometry: ${JSON.stringify(byTop)}`
    );

    // Adventurer & Ranger presets must differ structurally, not just by color
    const advPreset = WARDROBE_PRESETS.find((w) => w.id === 'adventurer')!;
    const rngPreset = WARDROBE_PRESETS.find((w) => w.id === 'ranger')!;
    const advBundle = assembleCharacterWardrobe(
      res.mesh,
      lms,
      { ...DEFAULT_WARDROBE_CONFIG, ...advPreset.config, ...sameColor },
      res.quadMesh.subTags
    );
    const rngBundle = assembleCharacterWardrobe(
      res.mesh,
      lms,
      { ...DEFAULT_WARDROBE_CONFIG, ...rngPreset.config, ...sameColor },
      res.quadMesh.subTags
    );
    const advTotalTris = advBundle.pieces.reduce((s, p) => s + p.mesh.indices.length / 3, 0);
    const rngTotalTris = rngBundle.pieces.reduce((s, p) => s + p.mesh.indices.length / 3, 0);
    assert.notEqual(advTotalTris, rngTotalTris, 'Adventurer and Ranger must differ in geometry');

    // Standalone pleated skirt & cloak generate finite meshes
    const skirtBundle = assembleCharacterWardrobe(
      res.mesh,
      lms,
      { ...DEFAULT_WARDROBE_CONFIG, bottom: 'pleated-skirt', capeStyle: 'short-mantle' },
      res.quadMesh.subTags
    );
    assert.equal(skirtBundle.pieces.length, 2);
    for (const p of skirtBundle.pieces) {
      assert.ok(p.mesh.positions.every((v) => Number.isFinite(v)));
      assert.ok(p.mesh.normals.every((v) => Number.isFinite(v)));
    }
  });

  it('builds watertight mouthbag cavity, binds 2-bone LBS mouth weights, and includes lip tracks in Talk clip', () => {
    for (const presetId of ['feminine-average', 'masculine-average'] as const) {
      const res = generateQuadProceduralBody({ presetId, lodProfile: 'hero-high' });
      assert.equal(res.stats.isWatertight, true, `${presetId} mouthbag must stay watertight`);
      assert.equal(res.stats.isManifold, true, `${presetId} mouthbag must stay manifold`);
      assert.equal(res.quadAudit.eulerCharacteristic, 2, `${presetId} Euler chi must remain 2`);
      assert.equal(res.quadAudit.boundaryEdgeCount, 0, `${presetId} must have 0 open edges`);

      const subTags = res.quadMesh.subTags;
      let oralBagCount = 0;
      for (let i = 0; i < subTags.length; i++) {
        if (subTags[i] === 24) oralBagCount++;
      }
      assert.ok(oralBagCount >= 40, `Expected dense watertight SUBTAG_ORAL_BAG interior vertices, got ${oralBagCount}`);

      const lms = res.landmarks ?? [];
      const skin = computeHumanoidSkinWeights(res.mesh, lms);
      assert.ok(skin.audit.boneVertexCoverage.lip_lower > 10, 'lip_lower must bind lower lip/chin vertices');

      // CPU linear-blend skinning test: rotate lip_lower around TMJ pivot by +0.36 rad
      const lipLowerLm = lms.find((l) => l.id === 'lip_lower')!;
      const headLm = lms.find((l) => l.id === 'head')!;
      const lipUpperLm = lms.find((l) => l.id === 'lip_upper')!;
      const bJaw = BONE_INDEX_BY_ID.lip_lower;
      const bUp = BONE_INDEX_BY_ID.lip_upper;
      const angJaw = 0.36;
      const cj = Math.cos(angJaw);
      const sj = Math.sin(angJaw);
      const angUp = -0.16;
      const cu = Math.cos(angUp);
      const su = Math.sin(angUp);

      const pos = res.mesh.positions;
      const chinY = res.mesh.bounds.max[1] - 0.23;
      let maxLowerLipDrop = 0;
      let maxUpperFaceDrift = 0;

      for (let v = 0; v < pos.length / 3; v++) {
        const x = pos[v * 3];
        const y = pos[v * 3 + 1];
        const z = pos[v * 3 + 2];
        let nx = 0;
        let ny = 0;
        let nz = 0;
        for (let k = 0; k < 4; k++) {
          const j = skin.skinIndices[v * 4 + k];
          const w = skin.skinWeights[v * 4 + k];
          if (w <= 0) continue;
          if (j === bJaw) {
            const dy = y - lipLowerLm.position[1];
            const dz = z - lipLowerLm.position[2];
            nx += w * x;
            ny += w * (lipLowerLm.position[1] + dy * cj - dz * sj);
            nz += w * (lipLowerLm.position[2] + dy * sj + dz * cj);
          } else if (j === bUp) {
            const dy = y - lipUpperLm.position[1];
            const dz = z - lipUpperLm.position[2];
            nx += w * x;
            ny += w * (lipUpperLm.position[1] + dy * cu - dz * su);
            nz += w * (lipUpperLm.position[2] + dy * su + dz * cu);
          } else {
            nx += w * x;
            ny += w * y;
            nz += w * z;
          }
        }
        if (Math.abs(x) < 0.025 && y > chinY && y < chinY + 0.056 && z > 0.04) {
          maxLowerLipDrop = Math.max(maxLowerLipDrop, y - ny);
        }
        if (res.mesh.regionIds![v] === 0 && y > headLm.position[1] + 0.01) {
          maxUpperFaceDrift = Math.max(maxUpperFaceDrift, Math.hypot(nx - x, ny - y, nz - z));
        }
      }

      assert.ok(maxLowerLipDrop > 0.015, `Expected skeletal lip_lower drop > 15mm, got ${(maxLowerLipDrop * 1000).toFixed(1)}mm`);
      assert.ok(maxUpperFaceDrift < 1e-4, `Upper face/nose/eyes must remain immobile (${maxUpperFaceDrift})`);

      const clips = buildCoreHumanoidAnimationClips(lms);
      const talkClip = clips.find((c) => c.name === 'Talk');
      assert.ok(talkClip, 'Expected Talk animation clip');
      assert.ok(
        talkClip!.tracks.some((t) => t.name.startsWith('lip_lower.')),
        'Talk animation clip must drive lip_lower bone'
      );
      assert.ok(
        talkClip!.tracks.some((t) => t.name.startsWith('lip_upper.')),
        'Talk animation clip must drive lip_upper bone'
      );
    }
  });

  it('generates closed Surface Nets anatomical ears across human, elf-pointed, and high-fae styles', () => {
    const res = generateQuadProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'player-medium' });
    const controls = createDefaultQuadAnatomyControls('female');
    const styleBounds: Record<string, { maxY: number; minZ: number; tris: number }> = {};

    for (const earStyle of ['human', 'elf-pointed', 'high-fae'] as const) {
      const parts = buildEyeAndLashGlbParts({
        mesh: res.mesh,
        landmarks: res.landmarks,
        subTags: res.quadMesh.subTags,
        faceLab: { ...controls.faceLab, earStyle, separateEars: true },
        earParams: controls.ear,
      });

      const earL = parts.find((p) => p.name === 'ear_detail_L');
      const earR = parts.find((p) => p.name === 'ear_detail_R');
      assert.ok(earL && earR, `Expected left and right Surface Nets ears for ${earStyle}`);

      for (const earPart of [earL!, earR!]) {
        const g = earPart.geometry;
        const pos = g.getAttribute('position');
        const norm = g.getAttribute('normal');
        const col = g.getAttribute('color');
        const uv = g.getAttribute('uv');
        const idx = g.getIndex();
        assert.ok(pos && norm && col && uv && idx);
        const triCount = idx.count / 3;
        assert.ok(triCount > 2000, `Expected high-detail ear tris > 2000 for ${earStyle}, got ${triCount}`);
        for (let i = 0; i < pos.count * 3; i++) {
          assert.ok(Number.isFinite((pos.array as Float32Array)[i]));
          assert.ok(Number.isFinite((norm.array as Float32Array)[i]));
          assert.ok(Number.isFinite((col.array as Float32Array)[i]));
        }
        for (let i = 0; i < uv.count * 2; i++) {
          assert.ok(Number.isFinite((uv.array as Float32Array)[i]));
        }
      }

      const posL = earL!.geometry.getAttribute('position') as THREE.BufferAttribute;
      const posR = earR!.geometry.getAttribute('position') as THREE.BufferAttribute;
      let maxY = -Infinity;
      let minZ = Infinity;
      let minYLobeZ = 0;
      let minY = Infinity;
      let maxYApexZ = 0;
      for (let i = 0; i < posL.count; i++) {
        const lx = posL.getX(i);
        const ly = posL.getY(i);
        const lz = posL.getZ(i);
        assert.ok(lx > 0, 'Left ear vertices should reside on +X side');
        assert.ok(Math.abs(posR.getX(i) + lx) < 1e-4, 'Right ear must mirror left ear X symmetrically');
        if (ly > maxY) {
          maxY = ly;
          maxYApexZ = lz;
        }
        if (ly < minY) {
          minY = ly;
          minYLobeZ = lz;
        }
        if (lz < minZ) minZ = lz;
      }
      assert.ok(minYLobeZ > maxYApexZ, `Ear tilt should angle lobe anteriorly relative to superior helix (${earStyle})`);
      styleBounds[earStyle] = { maxY, minZ, tris: earL!.geometry.getIndex()!.count / 3 };

      for (const p of parts) p.geometry.dispose();
    }

    assert.ok(
      styleBounds['high-fae'].maxY > styleBounds['elf-pointed'].maxY &&
        styleBounds['elf-pointed'].maxY > styleBounds['human'].maxY,
      `Expected rising ear apex hierarchy across styles: ${JSON.stringify(styleBounds)}`
    );
    assert.ok(
      styleBounds['high-fae'].minZ < styleBounds['human'].minZ,
      `Expected swept posterior ear apex on high-fae: ${JSON.stringify(styleBounds)}`
    );
  });

  it('maintains smooth normal continuity across lower breast/axilla, inguinal crease, and separate-ear skull junction', () => {
    const res = generateQuadProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'hero-high' });
    assert.ok(res.v21Metrics?.enabled);
    assert.ok(
      (res.v21Metrics?.meanResidualError ?? 1) < 0.0015,
      `Expected <1.5mm v21 residual error after transition smoothing, got ${res.v21Metrics?.meanResidualError}`
    );
    assert.ok(
      (res.v21Metrics?.maxSymErrMm ?? 99) < 0.01,
      `Expected <0.01mm bilateral symmetry error, got ${res.v21Metrics?.maxSymErrMm}`
    );

    const pos = res.mesh.positions;
    const nrm = res.mesh.normals;
    const quads = res.quadMesh.quads;
    const lmMap = new Map(res.landmarks.map((l) => [l.id, l.position]));
    const chestY = lmMap.get('chest')?.[1] ?? 1.24;
    const waistY = lmMap.get('spine')?.[1] ?? 1.06;
    const pelvisY = lmMap.get('pelvis')?.[1] ?? 0.90;

    const measureEdgeNormalStats = (inZone: (x: number, y: number, z: number) => boolean) => {
      let sumDeg = 0;
      let maxDeg = 0;
      let count = 0;
      const seen = new Set<string>();
      for (let f = 0; f < quads.length; f += 4) {
        const vs = [quads[f], quads[f + 1], quads[f + 2], quads[f + 3]];
        for (let k = 0; k < 4; k++) {
          const a = vs[k];
          const b = vs[(k + 1) & 3];
          const key = a < b ? `${a}:${b}` : `${b}:${a}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const mx = 0.5 * (pos[a * 3] + pos[b * 3]);
          const my = 0.5 * (pos[a * 3 + 1] + pos[b * 3 + 1]);
          const mz = 0.5 * (pos[a * 3 + 2] + pos[b * 3 + 2]);
          if (!inZone(mx, my, mz)) continue;
          const dot = Math.max(
            -1,
            Math.min(
              1,
              nrm[a * 3] * nrm[b * 3] + nrm[a * 3 + 1] * nrm[b * 3 + 1] + nrm[a * 3 + 2] * nrm[b * 3 + 2]
            )
          );
          const deg = (Math.acos(dot) * 180) / Math.PI;
          sumDeg += deg;
          if (deg > maxDeg) maxDeg = deg;
          count++;
        }
      }
      return { count, meanDeg: count > 0 ? sumDeg / count : 0, maxDeg };
    };

    const breastFoldStats = measureEdgeNormalStats(
      (x, y, z) => z > 0.02 && y >= chestY - 0.14 && y <= chestY + 0.02 && Math.abs(x) > 0.015 && Math.abs(x) < 0.18
    );
    assert.ok(breastFoldStats.count > 40);
    assert.ok(
      breastFoldStats.meanDeg < 10 && breastFoldStats.maxDeg < 28,
      `Inframammary/axilla transition must be smooth: ${JSON.stringify(breastFoldStats)}`
    );

    const inguinalBandStats = measureEdgeNormalStats(
      (x, y, z) => z > 0.0 && y >= pelvisY - 0.12 && y <= waistY - 0.05 && Math.abs(x) < 0.16
    );
    const inguinalCreaseStats = measureEdgeNormalStats(
      (x, y, z) => z > 0.01 && y >= pelvisY - 0.12 && y <= waistY - 0.05 && Math.abs(x) > 0.022 && Math.abs(x) < 0.16
    );
    assert.ok(inguinalCreaseStats.count > 40);
    assert.ok(
      inguinalBandStats.meanDeg < 9 && inguinalCreaseStats.maxDeg < 28,
      `Inguinal hip-to-thigh transition must be smooth: band=${JSON.stringify(inguinalBandStats)} crease=${JSON.stringify(inguinalCreaseStats)}`
    );

    // Verify internal ear patch stays flush/recessed inside temporal skull wall when separateEars is active
    let maxLoop0X = 0;
    let maxConchaX = 0;
    for (let i = 0; i < res.quadMesh.subTags.length; i++) {
      const st = res.quadMesh.subTags[i];
      const ax = Math.abs(pos[i * 3]);
      if (st === 10) maxLoop0X = Math.max(maxLoop0X, ax);
      else if (st === 15) maxConchaX = Math.max(maxConchaX, ax);
    }
    if (maxLoop0X > 0 && maxConchaX > 0) {
      assert.ok(
        maxConchaX <= maxLoop0X + 0.001,
        `Separate-ear internal patch must not protrude past cranial boundary: conchaX=${maxConchaX} vs loop0X=${maxLoop0X}`
      );
    }
  });

  it('maintains smooth sculpted nose sides, tip/columella, nostril shading, and cheek continuity in both refHead and v21 modes', () => {
    for (const [presetId, sex] of [
      ['feminine-athletic', 'female'],
      ['masculine-athletic', 'male'],
    ] as const) {
      let prevQuadMesh: ReturnType<typeof generateQuadProceduralBody>['quadMesh'] | null = null;
      for (const hs of [0, 1]) {
        const qc = createDefaultQuadAnatomyControls(sex);
        qc.v21Sculpt.enabled = true;
        qc.v21Sculpt.headStrength = hs;
        const res = generateQuadProceduralBody({
          presetId,
          lodProfile: 'hero-high',
          quadControls: qc,
        });

        assert.equal(res.quadAudit.eulerCharacteristic, 2);
        assert.equal(res.quadAudit.boundaryEdgeCount, 0);
        assert.equal(res.quadAudit.degenerateQuadCount, 0);
        if (prevQuadMesh) {
          assert.equal(verifyQuadCorrespondence(prevQuadMesh, res.quadMesh).matches, true);
        }
        prevQuadMesh = res.quadMesh;

        if (hs === 1 && res.v21Metrics?.enabled) {
          assert.ok(
            res.v21Metrics.meanResidualError < 0.0015,
            `${presetId} hs=${hs} residual ${res.v21Metrics.meanResidualError}`
          );
          assert.ok(
            res.v21Metrics.maxSymErrMm < 0.01,
            `${presetId} hs=${hs} symErr ${res.v21Metrics.maxSymErrMm}`
          );
        }

        const pos = res.quadMesh.positions;
        const sub = res.quadMesh.subTags;
        const quads = res.quadMesh.quads;
        const nQuads = quads.length / 4;
        const qNorm = new Float32Array(nQuads * 3);
        const qIsNose = new Uint8Array(nQuads);
        for (let f = 0; f < nQuads; f++) {
          const i0 = quads[f * 4];
          const i1 = quads[f * 4 + 1];
          const i2 = quads[f * 4 + 2];
          const i3 = quads[f * 4 + 3];
          if (sub[i0] === SUBTAG_NOSE || sub[i1] === SUBTAG_NOSE || sub[i2] === SUBTAG_NOSE || sub[i3] === SUBTAG_NOSE) {
            qIsNose[f] = 1;
          }
          const ax = pos[i2 * 3] - pos[i0 * 3];
          const ay = pos[i2 * 3 + 1] - pos[i0 * 3 + 1];
          const az = pos[i2 * 3 + 2] - pos[i0 * 3 + 2];
          const bx = pos[i3 * 3] - pos[i1 * 3];
          const by = pos[i3 * 3 + 1] - pos[i1 * 3 + 1];
          const bz = pos[i3 * 3 + 2] - pos[i1 * 3 + 2];
          const nx = ay * bz - az * by;
          const ny = az * bx - ax * bz;
          const nz = ax * by - ay * bx;
          const len = Math.hypot(nx, ny, nz) || 1;
          qNorm[f * 3] = nx / len;
          qNorm[f * 3 + 1] = ny / len;
          qNorm[f * 3 + 2] = nz / len;
        }

        const edgeMap = new Map<string, number[]>();
        for (let f = 0; f < nQuads; f++) {
          const vs = [quads[f * 4], quads[f * 4 + 1], quads[f * 4 + 2], quads[f * 4 + 3]];
          for (let e = 0; e < 4; e++) {
            const a = vs[e];
            const b = vs[(e + 1) & 3];
            const key = a < b ? `${a}:${b}` : `${b}:${a}`;
            let arr = edgeMap.get(key);
            if (!arr) {
              arr = [];
              edgeMap.set(key, arr);
            }
            arr.push(f);
          }
        }

        let maxIntDeg = 0;
        let maxBoundDeg = 0;
        let sumBoundDeg = 0;
        let cntBound = 0;
        for (const qs of edgeMap.values()) {
          if (qs.length !== 2) continue;
          const n0 = qIsNose[qs[0]];
          const n1 = qIsNose[qs[1]];
          if (!n0 && !n1) continue;
          const dot = Math.max(
            -1,
            Math.min(
              1,
              qNorm[qs[0] * 3] * qNorm[qs[1] * 3] +
                qNorm[qs[0] * 3 + 1] * qNorm[qs[1] * 3 + 1] +
                qNorm[qs[0] * 3 + 2] * qNorm[qs[1] * 3 + 2]
            )
          );
          const deg = (Math.acos(dot) * 180) / Math.PI;
          if (n0 && n1) {
            if (deg > maxIntDeg) maxIntDeg = deg;
          } else {
            sumBoundDeg += deg;
            cntBound++;
            if (deg > maxBoundDeg) maxBoundDeg = deg;
          }
        }

        const meanBoundDeg = cntBound > 0 ? sumBoundDeg / cntBound : 0;
        assert.ok(
          maxIntDeg < 55,
          `${presetId} hs=${hs}: expected smooth interior nose quads (<55 deg), got ${maxIntDeg.toFixed(1)}`
        );
        assert.ok(
          maxBoundDeg < 58 && meanBoundDeg < 26,
          `${presetId} hs=${hs}: expected smooth nose-face seam, got max=${maxBoundDeg.toFixed(1)} mean=${meanBoundDeg.toFixed(1)}`
        );
        assert.ok(res.noseMetrics.tipZ > 0.10, `${presetId} hs=${hs}: nose tip must project proudly`);
        assert.ok(res.noseMetrics.wingWidth > 0.020 && res.noseMetrics.wingWidth < 0.042);

        // Verify bilateral nostril shading sits cleanly tucked inside nose base without lip smudge
        let shadedCount = 0;
        const baseRed = res.quadMesh.colors[0];
        for (let i = 0; i < sub.length; i++) {
          if (sub[i] === SUBTAG_NOSE && res.quadMesh.colors[i * 3] < baseRed * 0.82) {
            shadedCount++;
          }
        }
        assert.ok(shadedCount >= 2, `${presetId} hs=${hs}: expected bilateral nostril shading, got ${shadedCount}`);
      }
    }
  });

  it('maintains smooth rounded pelvis inside connection across female v21 and male presets', () => {
    for (const presetId of [
      'feminine-athletic',
      'feminine-average',
      'masculine-athletic',
      'masculine-average',
    ] as const) {
      const res = generateQuadProceduralBody({ presetId, lodProfile: 'hero-high' });
      assert.equal(res.quadAudit.eulerCharacteristic, 2, `${presetId}: Euler χ must remain 2`);
      assert.equal(res.quadAudit.boundaryEdgeCount, 0, `${presetId}: mesh must remain watertight`);
      assert.equal(res.quadAudit.degenerateQuadCount, 0, `${presetId}: no degenerate quads`);

      const isFemale = presetId.startsWith('feminine');
      if (isFemale) {
        assert.ok(
          (res.v21Metrics?.meanResidualError ?? 1) < 0.0015,
          `${presetId}: expected <1.5mm v21 residual error, got ${res.v21Metrics?.meanResidualError}`
        );
        assert.ok(
          (res.v21Metrics?.maxSymErrMm ?? 99) < 0.01,
          `${presetId}: expected <0.01mm bilateral symmetry error, got ${res.v21Metrics?.maxSymErrMm}`
        );
      }

      const pos = res.quadMesh.positions;
      const reg = res.quadMesh.regionIds;
      const quads = res.quadMesh.quads;
      const nrm = res.mesh.normals;
      const nVerts = pos.length / 3;
      const nQuads = quads.length / 4;

      let yCrotch = Infinity;
      for (let i = 0; i < nVerts; i++) {
        if (reg[i] === 4 && Math.abs(pos[i * 3]) < 0.025 && Math.abs(pos[i * 3 + 2]) < 0.05) {
          if (pos[i * 3 + 1] < yCrotch) yCrotch = pos[i * 3 + 1];
        }
      }

      const qNorm = new Float64Array(nQuads * 3);
      for (let q = 0; q < nQuads; q++) {
        const a = quads[q * 4];
        const b = quads[q * 4 + 1];
        const c = quads[q * 4 + 2];
        const d = quads[q * 4 + 3];
        const ax = pos[c * 3] - pos[a * 3];
        const ay = pos[c * 3 + 1] - pos[a * 3 + 1];
        const az = pos[c * 3 + 2] - pos[a * 3 + 2];
        const bx = pos[d * 3] - pos[b * 3];
        const by = pos[d * 3 + 1] - pos[b * 3 + 1];
        const bz = pos[d * 3 + 2] - pos[b * 3 + 2];
        const nx = ay * bz - az * by;
        const ny = az * bx - ax * bz;
        const nz = ax * by - ay * bx;
        const len = Math.hypot(nx, ny, nz) || 1;
        qNorm[q * 3] = nx / len;
        qNorm[q * 3 + 1] = ny / len;
        qNorm[q * 3 + 2] = nz / len;
      }

      const edgeMap = new Map<string, [number, number]>();
      for (let q = 0; q < nQuads; q++) {
        const vs = [quads[q * 4], quads[q * 4 + 1], quads[q * 4 + 2], quads[q * 4 + 3]];
        for (let k = 0; k < 4; k++) {
          const a = vs[k];
          const b = vs[(k + 1) & 3];
          const key = a < b ? `${a}:${b}` : `${b}:${a}`;
          const prev = edgeMap.get(key);
          if (prev) prev[1] = q;
          else edgeMap.set(key, [q, -1]);
        }
      }

      let maxFrontDeg = 0;
      let maxNrmJumpDeg = 0;
      let maxBackDeg = 0;
      for (const [key, [q0, q1]] of edgeMap.entries()) {
        if (q1 < 0) continue;
        const sep = key.indexOf(':');
        const u = Number(key.slice(0, sep));
        const v = Number(key.slice(sep + 1));
        if (reg[u] !== 4 && reg[v] !== 4) continue;
        const mx = 0.5 * (pos[u * 3] + pos[v * 3]);
        const my = 0.5 * (pos[u * 3 + 1] + pos[v * 3 + 1]);
        const mz = 0.5 * (pos[u * 3 + 2] + pos[v * 3 + 2]);
        if (Math.abs(mx) > 0.065 || my > yCrotch + 0.085 || my < yCrotch - 0.055) continue;

        const qDot = Math.max(
          -1,
          Math.min(
            1,
            qNorm[q0 * 3] * qNorm[q1 * 3] +
              qNorm[q0 * 3 + 1] * qNorm[q1 * 3 + 1] +
              qNorm[q0 * 3 + 2] * qNorm[q1 * 3 + 2]
          )
        );
        const deg = (Math.acos(qDot) * 180) / Math.PI;
        if (mz > -0.055) {
          if (deg > maxFrontDeg) maxFrontDeg = deg;
          const nDot = Math.max(
            -1,
            Math.min(
              1,
              nrm[u * 3] * nrm[v * 3] +
                nrm[u * 3 + 1] * nrm[v * 3 + 1] +
                nrm[u * 3 + 2] * nrm[v * 3 + 2]
            )
          );
          const nDeg = (Math.acos(nDot) * 180) / Math.PI;
          if (nDeg > maxNrmJumpDeg) maxNrmJumpDeg = nDeg;
        } else if (mz < -0.065 && deg > maxBackDeg) {
          maxBackDeg = deg;
        }
      }

      assert.ok(
        maxFrontDeg < 42,
        `${presetId}: expected smooth pelvis inside dihedral (<42 deg), got ${maxFrontDeg.toFixed(1)}`
      );
      assert.ok(
        maxNrmJumpDeg < 38,
        `${presetId}: expected smooth baked vertex normals (<38 deg), got ${maxNrmJumpDeg.toFixed(1)}`
      );
      if (isFemale) {
        assert.ok(
          maxBackDeg > 50,
          `${presetId}: posterior gluteal cleft should remain defined (>50 deg), got ${maxBackDeg.toFixed(1)}`
        );
      }
    }
  });
});

describe('Soft-Body Secondary Physics (Breasts, Glutes & Upper Thighs / VRMC_springBone 1.0)', () => {
  it('computes volume-scaled, midline-safe weights for all 8 soft-tissue bones', () => {
    const fRes = generateQuadProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'player-medium' });
    const mRes = generateQuadProceduralBody({ presetId: 'masculine-athletic', lodProfile: 'player-medium' });
    const fLms = fRes.landmarks ?? [];
    const mLms = mRes.landmarks ?? [];

    const fCtx = resolveSoftBodyContextFromControls({
      sex: 'female',
      chestVolume: 0.9,
      chestProjection: 0.85,
      gluteVolume: 0.88,
      thighVolume: 0.82,
      subTags: fRes.quadMesh.subTags,
    });
    const mCtx = resolveSoftBodyContextFromControls({
      sex: 'male',
      chestVolume: 0.25,
      chestProjection: 0.25,
      gluteVolume: 0.25,
      thighVolume: 0.25,
      subTags: mRes.quadMesh.subTags,
    });

    const fSkin = computeHumanoidSkinWeights(fRes.mesh, fLms, fCtx);
    const mSkin = computeHumanoidSkinWeights(mRes.mesh, mLms, mCtx);

    assert.equal(fSkin.audit.boneCount, 34);
    assert.equal(fSkin.audit.zeroWeightVertexCount, 0);
    assert.ok(fSkin.audit.maxWeightSumError < 1e-4);

    for (const id of SOFT_BODY_ACTIVE_BONE_IDS) {
      assert.ok(
        fSkin.audit.boneVertexCoverage[id] > 0,
        `Expected female ${id} to bind vertices, got ${fSkin.audit.boneVertexCoverage[id]}`
      );
    }

    const peakWeightFor = (skin: ReturnType<typeof computeHumanoidSkinWeights>, targetIdx: number): number => {
      let maxW = 0;
      for (let i = 0; i < skin.skinIndices.length; i++) {
        if (skin.skinIndices[i] === targetIdx && skin.skinWeights[i] > maxW) {
          maxW = skin.skinWeights[i];
        }
      }
      return maxW;
    };

    const fBust1 = peakWeightFor(fSkin, 26);
    const mBust1 = peakWeightFor(mSkin, 26);
    const fGlute = peakWeightFor(fSkin, 30);
    const mGlute = peakWeightFor(mSkin, 30);
    const fThigh = peakWeightFor(fSkin, 32);
    const mThigh = peakWeightFor(mSkin, 32);

    assert.ok(fBust1 > mBust1 * 2.0, `Expected higher female bust1 weight (${fBust1.toFixed(3)} vs ${mBust1.toFixed(3)})`);
    assert.ok(fGlute > mGlute * 1.8, `Expected higher female glute weight (${fGlute.toFixed(3)} vs ${mGlute.toFixed(3)})`);
    assert.ok(fThigh > mThigh * 1.5, `Expected higher female thigh weight (${fThigh.toFixed(3)} vs ${mThigh.toFixed(3)})`);

    // Verify strict midline pinning (sternum cleavage & gluteal cleft stay on core bones)
    const pos = fRes.mesh.positions;
    for (let v = 0; v < pos.length / 3; v++) {
      const ax = Math.abs(pos[v * 3]);
      if (ax >= 0.008) continue;
      for (let k = 0; k < 4; k++) {
        assert.ok(
          fSkin.skinIndices[v * 4 + k] < 26 || fSkin.skinWeights[v * 4 + k] < 1e-4,
          `Midline vertex ${v} (|x|=${ax.toFixed(4)}) must stay pinned to core bones`
        );
      }
    }
  });

  it('syncs soft-tissue weights onto fitted cloth garments while keeping rigid plate armor stiff', () => {
    const res = generateQuadProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'npc-low' });
    const lms = res.landmarks ?? [];
    const ctx = resolveSoftBodyContextFromControls({
      sex: 'female',
      chestVolume: 0.78,
      chestProjection: 0.75,
      gluteVolume: 0.78,
      thighVolume: 0.72,
      subTags: res.quadMesh.subTags,
    });

    const clothBundle = assembleCharacterWardrobe(
      res.mesh,
      lms,
      { ...DEFAULT_WARDROBE_CONFIG, top: 'tunic', bottom: 'trousers', boots: 'none', gloves: 'none', capeStyle: 'none', hairStyle: 'bald' },
      res.quadMesh.subTags,
      ctx
    );
    const plateBundle = assembleCharacterWardrobe(
      res.mesh,
      lms,
      { ...DEFAULT_WARDROBE_CONFIG, top: 'plate-cuirass', bottom: 'plate-greaves', boots: 'none', gloves: 'none', capeStyle: 'none', hairStyle: 'bald' },
      res.quadMesh.subTags,
      ctx
    );

    const countSoft = (piece: { skinIndices: Uint16Array; skinWeights: Float32Array }) => {
      let c = 0;
      for (let i = 0; i < piece.skinIndices.length; i++) {
        if (piece.skinIndices[i] >= 26 && piece.skinWeights[i] > 0.01) c++;
      }
      return c;
    };

    const tunic = clothBundle.pieces.find((p) => p.slot === 'top')!;
    const trousers = clothBundle.pieces.find((p) => p.slot === 'bottom')!;
    const cuirass = plateBundle.pieces.find((p) => p.slot === 'top')!;
    const greaves = plateBundle.pieces.find((p) => p.slot === 'bottom')!;

    assert.ok(countSoft(tunic) > 0, 'Fitted cloth tunic must inherit soft-tissue weights');
    assert.ok(countSoft(trousers) > 0, 'Fitted trousers must inherit soft-tissue weights');
    assert.equal(countSoft(cuirass), 0, 'Rigid plate cuirass must stay pinned to core bones');
    assert.equal(countSoft(greaves), 0, 'Rigid plate greaves must stay pinned to core bones');
  });

  it('steps stably and frame-rate independently across 30, 60, and 120 fps with cone clamping', () => {
    const res = generateQuadProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'npc-low' });
    const lms = res.landmarks ?? [];
    const ctx = resolveSoftBodyContextFromControls({
      sex: 'female',
      chestVolume: 0.8,
      chestProjection: 0.8,
      gluteVolume: 0.8,
      thighVolume: 0.75,
    });

    const simulateAtFps = (fps: number): number => {
      const built = buildThreeSkeletonFromLandmarks(lms, res.mesh, ctx);
      const ctrl = new SoftBodySpringController(built.skeleton, built.nodeById, lms);
      const pelvis = built.boneById.get('pelvis')!;
      const restPelvisY = pelvis.position.y;
      const dt = 1 / fps;
      let peakOffset = 0;
      const restTip = ctrl.getActiveBoneWorldOffset('bust1_L')!.clone();

      for (let i = 0; i < Math.round(fps * 0.45); i++) {
        const t = i * dt;
        pelvis.position.y = restPelvisY + Math.sin(t * 14) * 0.045;
        built.rootBone.updateMatrixWorld(true);
        ctrl.step(dt, DEFAULT_LIVELY_BODY_PHYSICS);
        const curTip = ctrl.getActiveBoneWorldOffset('bust1_L')!;
        const delta = curTip.distanceTo(restTip);
        assert.ok(Number.isFinite(delta), `Non-finite displacement at ${fps} fps`);
        if (delta > peakOffset) peakOffset = delta;
      }

      // Extreme teleport impulse must remain finite and cone-clamped
      pelvis.position.y = restPelvisY + 4.0;
      built.rootBone.updateMatrixWorld(true);
      ctrl.step(dt, DEFAULT_LIVELY_BODY_PHYSICS);
      const postImpulse = ctrl.getActiveBoneWorldOffset('bust1_L')!;
      assert.ok(Number.isFinite(postImpulse.x) && Number.isFinite(postImpulse.y) && Number.isFinite(postImpulse.z));

      ctrl.reset();
      built.skeleton.dispose();
      return peakOffset;
    };

    const p30 = simulateAtFps(30);
    const p60 = simulateAtFps(60);
    const p120 = simulateAtFps(120);
    assert.ok(p60 > 0.015, `Expected lively displacement at 60 fps, got ${p60.toFixed(4)}m`);
    assert.ok(
      Math.abs(p30 - p60) < 0.012 && Math.abs(p60 - p120) < 0.012,
      `Expected frame-rate independent motion: 30=${p30.toFixed(4)}m, 60=${p60.toFixed(4)}m, 120=${p120.toFixed(4)}m`
    );
  });

  it('embeds valid VRMC_springBone 1.0 extension with all 6 chains and colliders in exported .GLB', async () => {
    const res = generateQuadProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'npc-low' });
    const lms = res.landmarks ?? [];
    const ctx = resolveSoftBodyContextFromControls({
      sex: 'female',
      chestVolume: 0.72,
      chestProjection: 0.70,
      gluteVolume: 0.74,
      thighVolume: 0.68,
      subTags: res.quadMesh.subTags,
    });

    const exported = await exportCharacterToGlb(res.mesh, lms, {
      characterName: 'Luna SoftBody',
      includeAnimations: true,
      subTags: res.quadMesh.subTags,
      softBodyContext: ctx,
      bodyPhysics: DEFAULT_LIVELY_BODY_PHYSICS,
    });

    assert.equal(exported.boneCount, 34);
    const glb = parseGlbBinaryJson(exported.buffer);
    assert.equal(glb.totalBytes, exported.buffer.byteLength);

    const extUsed = (glb.json.extensionsUsed as string[] | undefined) ?? [];
    assert.ok(extUsed.includes('VRMC_springBone'), 'Missing VRMC_springBone in extensionsUsed');

    const sb = (glb.json.extensions as Record<string, unknown>)?.VRMC_springBone as VrmcSpringBoneExtension;
    assert.ok(sb, 'Missing extensions.VRMC_springBone object');
    assert.equal(sb.specVersion, '1.0');
    assert.ok(sb.colliders.length >= 9, `Expected >=9 anatomical colliders, got ${sb.colliders.length}`);
    assert.ok(sb.colliderGroups.length >= 7);
    assert.deepEqual(
      sb.springs.map((s) => s.name),
      ['Bust_L', 'Bust_R', 'Glute_L', 'Glute_R', 'Thigh_L', 'Thigh_R']
    );

    const nodes = glb.json.nodes as Array<{ name?: string }>;
    for (const sp of sb.springs) {
      assert.ok(sp.center >= 0 && sp.center < nodes.length);
      for (const j of sp.joints) {
        assert.ok(j.node >= 0 && j.node < nodes.length);
      }
      for (const gi of sp.colliderGroups) {
        assert.ok(gi >= 0 && gi < sb.colliderGroups.length);
      }
    }
  });
});








