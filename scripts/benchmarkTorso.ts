import {
  generateProceduralTorso,
  TORSO_RESOLUTION_PRESETS,
  validateMesh,
} from '../src/engine/index.ts';

interface BenchmarkCase {
  name: string;
  radialSegments: number;
  heightSegments: number;
}

const cases: BenchmarkCase[] = [
  {
    name: 'NPC Low (16x12)',
    radialSegments: TORSO_RESOLUTION_PRESETS['npc-low'].radialSegments,
    heightSegments: TORSO_RESOLUTION_PRESETS['npc-low'].heightSegments,
  },
  {
    name: 'Player Medium (28x24)',
    radialSegments: TORSO_RESOLUTION_PRESETS['player-medium'].radialSegments,
    heightSegments: TORSO_RESOLUTION_PRESETS['player-medium'].heightSegments,
  },
  {
    name: 'Hero High (48x40)',
    radialSegments: TORSO_RESOLUTION_PRESETS['hero-high'].radialSegments,
    heightSegments: TORSO_RESOLUTION_PRESETS['hero-high'].heightSegments,
  },
  {
    name: 'Stress Ultra (64x64)',
    radialSegments: 64,
    heightSegments: 64,
  },
];

// Warmup JIT
for (let i = 0; i < 10; i++) {
  generateProceduralTorso({ radialSegments: 24, heightSegments: 20 });
}

console.log('RPGForge Milestone 01 — Procedural Torso Performance Benchmarks');
console.log('='.repeat(78));
for (const c of cases) {
  const iterations = 50;
  const t0 = performance.now();
  let last = generateProceduralTorso({
    radialSegments: c.radialSegments,
    heightSegments: c.heightSegments,
  });
  for (let i = 1; i < iterations; i++) {
    last = generateProceduralTorso({
      radialSegments: c.radialSegments,
      heightSegments: c.heightSegments,
    });
  }
  const t1 = performance.now();
  const avgMs = (t1 - t0) / iterations;
  const report = validateMesh(last.mesh);

  console.log(
    `${c.name.padEnd(24)} | verts: ${String(last.stats.vertexCount).padStart(5)} | tris: ${String(
      last.stats.triangleCount
    ).padStart(5)} | avg: ${avgMs.toFixed(3)} ms | watertight: ${report.isWatertight}`
  );
}
