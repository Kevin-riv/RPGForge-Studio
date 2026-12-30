import {
  createAnatomicalCrossSection,
  CrossSectionRing,
} from '../geometry/crossSection';
import {
  clamp,
  hermiteTable,
  hexToLinearRgb,
  mix,
  SeededRng,
  smoothstep,
} from '../geometry/math';
import { buildLoftedMesh } from '../geometry/meshBuilder';
import { validateMesh } from '../geometry/validation';
import { BiologicalSex, GenerationResult } from '../types';

export type ResolutionPresetId = 'npc-low' | 'player-medium' | 'hero-high';

export interface TorsoPrototypeParams {
  torsoHeight: number;    // metres (0.35 .. 0.85)
  shoulderWidth: number;  // metres (0.24 .. 0.72)
  chestWidth: number;     // metres (0.20 .. 0.62)
  chestDepth: number;     // metres (0.14 .. 0.44)
  waistWidth: number;     // metres (0.15 .. 0.56)
  hipWidth: number;       // metres (0.20 .. 0.64)
  neckRadius: number;     // metres (0.035 .. 0.095)
  radialSegments: number; // ring subdivisions around circumference (12 .. 64)
  heightSegments: number; // vertical ring subdivisions (8 .. 64)
  sex: BiologicalSex;
  muscularity: number;    // 0 .. 1
  skinColorHex: string;
  seed: number;
}

export const DEFAULT_TORSO_PARAMS: TorsoPrototypeParams = {
  torsoHeight: 0.56,
  shoulderWidth: 0.44,
  chestWidth: 0.34,
  chestDepth: 0.24,
  waistWidth: 0.26,
  hipWidth: 0.33,
  neckRadius: 0.056,
  radialSegments: 28,
  heightSegments: 24,
  sex: 'male',
  muscularity: 0.5,
  skinColorHex: '#bf8b63',
  seed: 1337,
};

export const TORSO_RESOLUTION_PRESETS: Record<
  ResolutionPresetId,
  { label: string; radialSegments: number; heightSegments: number; budgetNote: string }
> = {
  'npc-low': {
    label: 'NPC Low',
    radialSegments: 16,
    heightSegments: 12,
    budgetNote: 'Background NPCs & crowd LODs',
  },
  'player-medium': {
    label: 'Player Medium',
    radialSegments: 28,
    heightSegments: 24,
    budgetNote: 'Balanced hero gameplay budget',
  },
  'hero-high': {
    label: 'Hero High',
    radialSegments: 48,
    heightSegments: 40,
    budgetNote: 'Dialogue close-ups & cinematics',
  },
};

export const TORSO_PARAM_RANGES = {
  torsoHeight: { min: 0.35, max: 0.85, step: 0.01, unit: 'm' },
  shoulderWidth: { min: 0.24, max: 0.72, step: 0.01, unit: 'm' },
  chestWidth: { min: 0.2, max: 0.62, step: 0.01, unit: 'm' },
  chestDepth: { min: 0.14, max: 0.44, step: 0.01, unit: 'm' },
  waistWidth: { min: 0.15, max: 0.56, step: 0.01, unit: 'm' },
  hipWidth: { min: 0.2, max: 0.64, step: 0.01, unit: 'm' },
  radialSegments: { min: 12, max: 64, step: 2, unit: 'seg' },
  heightSegments: { min: 8, max: 64, step: 2, unit: 'rings' },
} as const;

export function sanitizeTorsoParams(
  input: Partial<TorsoPrototypeParams>
): TorsoPrototypeParams {
  const num = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return clamp(n, min, max);
  };

  return {
    torsoHeight: num(input.torsoHeight, DEFAULT_TORSO_PARAMS.torsoHeight, 0.28, 1.1),
    shoulderWidth: num(input.shoulderWidth, DEFAULT_TORSO_PARAMS.shoulderWidth, 0.18, 0.9),
    chestWidth: num(input.chestWidth, DEFAULT_TORSO_PARAMS.chestWidth, 0.15, 0.8),
    chestDepth: num(input.chestDepth, DEFAULT_TORSO_PARAMS.chestDepth, 0.1, 0.6),
    waistWidth: num(input.waistWidth, DEFAULT_TORSO_PARAMS.waistWidth, 0.12, 0.75),
    hipWidth: num(input.hipWidth, DEFAULT_TORSO_PARAMS.hipWidth, 0.16, 0.85),
    neckRadius: num(input.neckRadius, DEFAULT_TORSO_PARAMS.neckRadius, 0.03, 0.14),
    radialSegments: Math.round(num(input.radialSegments, DEFAULT_TORSO_PARAMS.radialSegments, 8, 96)),
    heightSegments: Math.round(num(input.heightSegments, DEFAULT_TORSO_PARAMS.heightSegments, 6, 96)),
    sex: input.sex === 'female' ? 'female' : 'male',
    muscularity: num(input.muscularity, DEFAULT_TORSO_PARAMS.muscularity, 0, 1),
    skinColorHex:
      typeof input.skinColorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(input.skinColorHex)
        ? input.skinColorHex
        : DEFAULT_TORSO_PARAMS.skinColorHex,
    seed:
      typeof input.seed === 'number' && Number.isFinite(input.seed)
        ? Math.floor(Math.abs(input.seed)) || 1
        : DEFAULT_TORSO_PARAMS.seed,
  };
}

/**
 * Generates a continuous, watertight, indexed procedural humanoid torso prototype
 * using Hermite spline cross-section lofting.
 *
 * Vertical coordinate convention:
 *   y = 0 at pelvis floor -> y = torsoHeight at upper neck base
 *   +Z = anterior (front), +X = character left, +Y = up
 */
export function generateProceduralTorso(
  rawParams: Partial<TorsoPrototypeParams> = {}
): GenerationResult {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const params = sanitizeTorsoParams(rawParams);
  const rng = new SeededRng(params.seed);

  // Micro organic variation (~±1.2%) keyed from deterministic seed
  const postureJitter = rng.signed() * 0.0025;
  const depthScale = params.chestDepth / 0.24;
  const isFemale = params.sex === 'female';
  const muscle = params.muscularity;

  const hipHalf = params.hipWidth * 0.5;
  const waistHalf = params.waistWidth * 0.5;
  const chestHalf = params.chestWidth * 0.5;
  const shoulderHalf = params.shoulderWidth * 0.5;
  const neckHalf = clamp(params.neckRadius, 0.03, Math.min(shoulderHalf * 0.55, 0.12));

  // Anatomical stations: [vNorm, halfWidth, frontDepth, backDepth, centerZ, superellipseP, spineFurrow, sternum, pectoralLift]
  // Carefully spaced from pelvis base (v=0) through hip crown, waist, ribcage, pectoral crest, deltoid shelf, and neck taper.
  const hipMidDepth = 0.095 * depthScale * (isFemale ? 1.06 : 0.98);
  const waistDepthFront = 0.072 * depthScale * mix(0.88, 1.06, params.waistWidth / Math.max(0.18, params.chestWidth));
  const waistDepthBack = 0.068 * depthScale;
  const chestFront = 0.122 * depthScale * (isFemale ? 1.02 : 1.0);
  const chestBack = 0.118 * depthScale * (0.96 + muscle * 0.08);
  const neckDepth = clamp(neckHalf * 1.04, 0.032, 0.11);

  const stations: number[][] = [
    // v,    halfWidth,                         frontD,                backD,                centerZ,              superP, spine,                 sternum,                  pec
    [0.00, Math.max(0.055, hipHalf * 0.62),  hipMidDepth * 0.66,    hipMidDepth * 0.72,   0.006,                2.0,    0.0,                   0.0,                      0.0],
    [0.08, hipHalf * 0.94,                    hipMidDepth * 0.92,    hipMidDepth * 1.06,   0.004 + postureJitter,2.15,   0.001,                 0.0,                      0.0],
    [0.18, hipHalf * 1.0,                     hipMidDepth * 0.94,    hipMidDepth * 1.08,   0.006 + postureJitter,2.15,   0.002,                 0.0,                      0.0],
    [0.29, mix(hipHalf, waistHalf, 0.65),     waistDepthFront * 1.04,waistDepthBack * 1.02,0.012 + postureJitter,2.05,   0.003 * (0.6 + muscle),0.0,                      0.0],
    [0.41, waistHalf,                         waistDepthFront,       waistDepthBack,       0.015 + postureJitter,2.0,    0.004 * (0.6 + muscle),0.0,                      0.0],
    [0.54, mix(waistHalf, chestHalf, 0.52),   mix(waistDepthFront, chestFront, 0.55), mix(waistDepthBack, chestBack, 0.52), 0.009, 2.25, 0.0045 * (0.6 + muscle), 0.002 * muscle, 0.003 * muscle],
    [0.68, chestHalf * 0.99,                  chestFront,            chestBack,            0.002,                2.45,   0.0042 * (0.6 + muscle), 0.004 * (0.4 + muscle), (isFemale ? 0.018 : 0.010) * (0.55 + 0.45 * muscle)],
    [0.79, mix(chestHalf, shoulderHalf, 0.72),chestFront * 0.94,     chestBack * 0.98,     -0.005,               2.6,    0.0032 * (0.6 + muscle), 0.0025 * (0.4 + muscle), (isFemale ? 0.010 : 0.007) * (0.5 + 0.5 * muscle)],
    [0.86, shoulderHalf,                      chestFront * 0.76,     chestBack * 0.84,     -0.011,               2.75,   0.0018,                0.0,                      0.0],
    [0.92, mix(shoulderHalf, neckHalf, 0.62), neckDepth * 1.28,      neckDepth * 1.38,     -0.012,               2.2,    0.0,                   0.0,                      0.0],
    [0.97, neckHalf * 1.06,                   neckDepth * 1.02,      neckDepth * 1.05,     -0.009,               2.0,    0.0,                   0.0,                      0.0],
    [1.00, neckHalf,                          neckDepth * 0.96,      neckDepth * 0.98,     -0.007,               2.0,    0.0,                   0.0,                      0.0],
  ];

  const rings: CrossSectionRing[] = [];
  const stepCount = params.heightSegments;

  for (let r = 0; r <= stepCount; r++) {
    const v = r / stepCount;
    const y = v * params.torsoHeight;

    const halfWidth = Math.max(0.025, hermiteTable(stations, v, 1));
    const frontDepth = Math.max(0.02, hermiteTable(stations, v, 2));
    const backDepth = Math.max(0.02, hermiteTable(stations, v, 3));
    const centerZ = hermiteTable(stations, v, 4);
    const superellipsePower = clamp(hermiteTable(stations, v, 5), 1.6, 3.4);
    const spineFurrowDepth = Math.max(0, hermiteTable(stations, v, 6));
    const sternumContourDepth = Math.max(0, hermiteTable(stations, v, 7));
    const pectoralLift = Math.max(0, hermiteTable(stations, v, 8));

    rings.push(
      createAnatomicalCrossSection({
        y,
        v,
        halfWidth,
        frontDepth,
        backDepth,
        centerZ,
        segments: params.radialSegments,
        superellipsePower,
        spineFurrowDepth,
        sternumContourDepth,
        pectoralLift,
        flankFlatten: 0.04 * smoothstep(0.32, 0.72, v) * (1 - smoothstep(0.75, 0.9, v)),
      })
    );
  }

  const baseLin = hexToLinearRgb(params.skinColorHex);
  const mesh = buildLoftedMesh(rings, {
    partName: 'ExperimentalTorsoPrototype',
    capBottom: true,
    capTop: true,
    baseColorHex: params.skinColorHex,
    duplicateUvSeam: true,
    colorAt: (pos, _u, v) => {
      // Subtle anatomical tonal variation (clavicle warmth & lower shadow)
      const warmth = 0.94 + 0.07 * smoothstep(0.1, 0.85, v) + 0.03 * smoothstep(-0.04, 0.08, pos.z);
      return [
        clamp(baseLin[0] * warmth, 0, 1),
        clamp(baseLin[1] * warmth, 0, 1),
        clamp(baseLin[2] * warmth, 0, 1),
      ];
    },
  });

  const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const report = validateMesh(mesh);
  const warnings = [...report.issues];

  return {
    mesh,
    stats: {
      engineId: 'procedural-mesh',
      experimental: true,
      vertexCount: mesh.positions.length / 3,
      triangleCount: mesh.indices.length / 3,
      generationMs: Math.max(0, end - start),
      radialSegments: params.radialSegments,
      heightSegments: params.heightSegments,
      isWatertight: report.isWatertight,
    },
    warnings,
  };
}
