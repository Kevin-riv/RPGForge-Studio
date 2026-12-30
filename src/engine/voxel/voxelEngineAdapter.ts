import {
  CharacterDefinition,
  CharacterGeometryAdapter,
  GenerationResult,
} from '../types';
import { hermiteTable } from '../geometry/math';
import { createAnatomicalCrossSection } from '../geometry/crossSection';
import { buildLoftedMesh } from '../geometry/meshBuilder';
import { validateMesh } from '../geometry/validation';

export interface VoxelAdapterOptions {
  voxelResolution?: 32 | 48 | 64 | 96;
  targetHeightMetres?: number;
}

/**
 * Compatibility adapter representing Character Foundry v0.47's stable
 * Voxel/Direct-Profile engine inside the unified dual-engine contract.
 *
 * Full 8-direction canvas rasterization and Web Worker silhouette hull carving
 * execute inside `public/rpgforge_character_foundry_v0_47.html` (`GLB_CORE` / `GLB_FOUNDRY`).
 * This adapter preserves shared character definition parity and provides a fast
 * deterministic volumetric proxy when inspected headlessly in TypeScript tests.
 */
export class VoxelEngineAdapter implements CharacterGeometryAdapter<VoxelAdapterOptions> {
  readonly engineId = 'voxel' as const;
  readonly label = 'Voxel / Foundry v0.47 (Stable Default)';
  readonly experimental = false;

  generate(
    definition: CharacterDefinition,
    options: VoxelAdapterOptions = {}
  ): GenerationResult {
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const res = options.voxelResolution ?? 64;
    const scale =
      (options.targetHeightMetres ?? definition.heightAndMass.totalHeightMetres) / 1.8;

    // Sample simplified discrete Foundry trunk profile (matching Foundry v0.47 trunk rows)
    const female = definition.identity.sex === 'female';
    const buildWidth =
      definition.identity.build === 'slender'
        ? 0.85
        : definition.identity.build === 'broad'
          ? 1.16
          : 1.0;

    const unitScale = (scale * 1.8) / 240;
    const rows: number[][] = female
      ? [
          [99, 8 * buildWidth, 6],
          [116, 23.2 * buildWidth, 13.3],
          [140, 15.6 * buildWidth, 11],
          [164, 18.6 * buildWidth, 12.4],
          [180, 22 * buildWidth, 10.8],
          [193, 6, 6],
        ]
      : [
          [102, 16 * buildWidth, 10],
          [110, 22 * buildWidth, 14],
          [137, 19 * buildWidth, 13],
          [161, 25 * buildWidth, 16],
          [174, 28 * buildWidth, 16],
          [191, 10, 8],
        ];

    const zStart = rows[0][0];
    const zEnd = rows[rows.length - 1][0];
    const rings = [];
    const ringSteps = Math.max(8, Math.round(res / 4));
    for (let i = 0; i <= ringSteps; i++) {
      const zUnit = zStart + ((zEnd - zStart) * i) / ringSteps;
      const w = hermiteTable(rows, zUnit, 1) * unitScale;
      const d = hermiteTable(rows, zUnit, 2) * unitScale;
      rings.push(
        createAnatomicalCrossSection({
          y: (zUnit - zStart) * unitScale,
          v: i / ringSteps,
          halfWidth: Math.max(0.02, w),
          frontDepth: Math.max(0.02, d),
          backDepth: Math.max(0.02, d),
          segments: 16,
          superellipsePower: 2,
        })
      );
    }

    const mesh = buildLoftedMesh(rings, {
      partName: `FoundryVoxelTrunk_${res}`,
      capBottom: true,
      capTop: true,
      baseColorHex: definition.skinAndHair.skinToneHex,
    });

    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const report = validateMesh(mesh);

    return {
      mesh,
      stats: {
        engineId: 'voxel',
        experimental: false,
        vertexCount: mesh.positions.length / 3,
        triangleCount: mesh.indices.length / 3,
        generationMs: Math.max(0, end - start),
        isWatertight: report.isWatertight,
      },
      warnings: report.issues,
    };
  }
}
