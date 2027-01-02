import { clamp, mix } from '../geometry/math';
import {
  BiologicalSex,
  BodyBuildArchetype,
  BodyPresetId,
  LodProfileId,
  SpeciesArchetype,
} from '../types';

export interface FullBodyParams {
  presetId: BodyPresetId;
  species: SpeciesArchetype;
  sex: BiologicalSex;
  build: BodyBuildArchetype;

  // Global stature & composition
  totalHeightMetres: number; // 1.48 .. 2.08
  bodyMassScale: number;     // 0.72 .. 1.38
  muscularity: number;       // 0 .. 1
  bodyFat: number;           // 0 .. 1
  anatomicalRefinement: number; // 0 .. 1 layered sculpting strength (0 = base M02 volumes, 1 = sculpted M02.5)

  // Torso
  torsoHeight: number;       // 0.40 .. 0.72
  shoulderWidth: number;     // 0.28 .. 0.62
  shoulderSlope: number;     // 0.05 .. 0.90
  chestWidth: number;        // 0.23 .. 0.52
  chestDepth: number;        // 0.16 .. 0.38
  waistWidth: number;        // 0.17 .. 0.48
  hipWidth: number;          // 0.24 .. 0.54
  neckRadius: number;        // 0.036 .. 0.088

  // Upper limbs & hands
  armLength: number;         // 0.46 .. 0.76
  upperArmThickness: number; // 0.068 .. 0.148 (diameter)
  forearmThickness: number;  // 0.056 .. 0.124 (diameter)
  wristWidth: number;        // 0.042 .. 0.088
  handSize: number;          // 0.78 .. 1.28

  // Lower limbs & feet
  legLength: number;         // 0.68 .. 1.12
  thighThickness: number;    // 0.12 .. 0.26 (diameter)
  calfThickness: number;     // 0.082 .. 0.175 (diameter)
  kneeWidth: number;         // 0.085 .. 0.165
  ankleWidth: number;        // 0.054 .. 0.105
  footLength: number;        // 0.20 .. 0.32
  footWidth: number;         // 0.072 .. 0.125

  // Head
  headScale: number;         // 0.85 .. 1.20
  craniumWidthRatio: number; // 0.76 .. 0.92
  jawTaper: number;          // 0.20 .. 0.88

  // Appearance & sampling
  skinToneHex: string;
  seed: number;
  lodProfile: LodProfileId | 'custom';
  detailScale: number;       // 0.5 .. 2.2 (controls ring/radial density directly in custom mode)
}

export interface LodProfileSpec {
  id: LodProfileId;
  label: string;
  targetBudget: string;
  torsoRadial: number;       // Must be multiple of 4 (front/left/back/right symmetry)
  torsoRings: number;
  limbRadial: number;        // Must match shoulder/hip loop vertex counts
  armRings: number;
  legRings: number;
  footRings: number;
  neckRings: number;
  headRings: number;
  fingerMode: 'mitten' | 'index-split' | 'five-digit';
  detailScale: number;
}

export const FULL_BODY_LOD_PROFILES: Record<LodProfileId, LodProfileSpec> = {
  'npc-low': {
    id: 'npc-low',
    label: 'NPC Low',
    targetBudget: '1,500–4,000 tris',
    torsoRadial: 16,
    torsoRings: 16,
    limbRadial: 8,
    armRings: 14,
    legRings: 16,
    footRings: 7,
    neckRings: 5,
    headRings: 8,
    fingerMode: 'mitten',
    detailScale: 0.65,
  },
  'player-medium': {
    id: 'player-medium',
    label: 'Player Medium',
    targetBudget: '6,000–15,000 tris',
    torsoRadial: 28,
    torsoRings: 30,
    limbRadial: 16,
    armRings: 26,
    legRings: 30,
    footRings: 12,
    neckRings: 8,
    headRings: 14,
    fingerMode: 'index-split',
    detailScale: 1.0,
  },
  'hero-high': {
    id: 'hero-high',
    label: 'Hero High',
    targetBudget: '20,000–40,000 tris',
    torsoRadial: 52,
    torsoRings: 52,
    limbRadial: 24,
    armRings: 44,
    legRings: 52,
    footRings: 16,
    neckRings: 13,
    headRings: 24,
    fingerMode: 'five-digit',
    detailScale: 1.5,
  },
};

export interface QuadLodSpec {
  id: LodProfileId | 'sculpting-preview';
  label: string;
  targetBudget: string;
  minTris: number;
  maxTris: number;
  subdivisionLevels: number;
  expectedTris: number;
}

export const QUAD_LOD_PROFILES: Record<LodProfileId | 'sculpting-preview', QuadLodSpec> = {
  'npc-low': {
    id: 'npc-low',
    label: 'NPC Low',
    targetBudget: '2,000–4,000 tris',
    minTris: 2000,
    maxTris: 4000,
    subdivisionLevels: 0,
    expectedTris: 2696,
  },
  'player-medium': {
    id: 'player-medium',
    label: 'Player Medium',
    targetBudget: '8,000–16,000 tris',
    minTris: 8000,
    maxTris: 16000,
    subdivisionLevels: 0,
    expectedTris: 8084,
  },
  'hero-high': {
    id: 'hero-high',
    label: 'Hero High',
    targetBudget: '25,000–40,000 tris',
    minTris: 25000,
    maxTris: 40000,
    subdivisionLevels: 1,
    expectedTris: 32336,
  },
  'sculpting-preview': {
    id: 'sculpting-preview',
    label: 'Sculpting Preview',
    targetBudget: '100,000+ tris',
    minTris: 100000,
    maxTris: 200000,
    subdivisionLevels: 2,
    expectedTris: 129344,
  },
};

export interface BodyPresetSpec {
  id: BodyPresetId;
  label: string;
  shortLabel: string;
  sex: BiologicalSex;
  build: BodyBuildArchetype;
  description: string;
  params: FullBodyParams;
}

function makePresetParams(
  presetId: BodyPresetId,
  sex: BiologicalSex,
  build: BodyBuildArchetype,
  overrides: Partial<FullBodyParams>
): FullBodyParams {
  const base: FullBodyParams = {
    presetId,
    species: 'human',
    sex,
    build,
    totalHeightMetres: sex === 'female' ? 1.67 : 1.79,
    bodyMassScale: 1.0,
    muscularity: 0.5,
    bodyFat: 0.28,
    anatomicalRefinement: 1.0,
    torsoHeight: sex === 'female' ? 0.51 : 0.555,
    shoulderWidth: sex === 'female' ? 0.394 : 0.445,
    shoulderSlope: sex === 'female' ? 0.34 : 0.33,
    chestWidth: sex === 'female' ? 0.305 : 0.350,
    chestDepth: sex === 'female' ? 0.222 : 0.240,
    waistWidth: sex === 'female' ? 0.225 : 0.285,
    hipWidth: sex === 'female' ? 0.350 : 0.322,
    neckRadius: sex === 'female' ? 0.049 : 0.056,
    armLength: sex === 'female' ? 0.545 : 0.595,
    upperArmThickness: sex === 'female' ? 0.088 : 0.106,
    forearmThickness: sex === 'female' ? 0.074 : 0.088,
    wristWidth: sex === 'female' ? 0.052 : 0.060,
    handSize: sex === 'female' ? 0.94 : 1.02,
    legLength: sex === 'female' ? 0.855 : 0.915,
    thighThickness: sex === 'female' ? 0.172 : 0.178,
    calfThickness: sex === 'female' ? 0.110 : 0.120,
    kneeWidth: sex === 'female' ? 0.104 : 0.114,
    ankleWidth: sex === 'female' ? 0.068 : 0.074,
    footLength: sex === 'female' ? 0.236 : 0.264,
    footWidth: sex === 'female' ? 0.089 : 0.098,
    headScale: 1.0,
    craniumWidthRatio: 0.83,
    jawTaper: sex === 'female' ? 0.72 : 0.44,
    skinToneHex: '#bf8b63',
    seed: 1337,
    lodProfile: 'player-medium',
    detailScale: 1.0,
  };

  return { ...base, ...overrides, presetId, sex, build };
}

export const BODY_PRESETS: Record<BodyPresetId, BodyPresetSpec> = {
  'masculine-slim': {
    id: 'masculine-slim',
    label: 'Masculine Slim',
    shortLabel: 'M · Slim',
    sex: 'male',
    build: 'slender',
    description: 'Lean ectomorph male with narrow waist and light limb mass',
    params: makePresetParams('masculine-slim', 'male', 'slender', {
      totalHeightMetres: 1.77,
      bodyMassScale: 0.82,
      muscularity: 0.34,
      bodyFat: 0.14,
      torsoHeight: 0.545,
      shoulderWidth: 0.405,
      shoulderSlope: 0.42,
      chestWidth: 0.305,
      chestDepth: 0.205,
      waistWidth: 0.238,
      hipWidth: 0.295,
      neckRadius: 0.05,
      armLength: 0.59,
      upperArmThickness: 0.086,
      forearmThickness: 0.074,
      wristWidth: 0.055,
      handSize: 0.96,
      legLength: 0.915,
      thighThickness: 0.148,
      calfThickness: 0.102,
      kneeWidth: 0.104,
      ankleWidth: 0.068,
      footLength: 0.256,
      footWidth: 0.092,
      jawTaper: 0.56,
    }),
  },
  'masculine-average': {
    id: 'masculine-average',
    label: 'Masculine Average',
    shortLabel: 'M · Average',
    sex: 'male',
    build: 'standard',
    description: 'Balanced adult male hero baseline with natural posture',
    params: makePresetParams('masculine-average', 'male', 'standard', {}),
  },
  'masculine-athletic': {
    id: 'masculine-athletic',
    label: 'Masculine Athletic',
    shortLabel: 'M · Athletic',
    sex: 'male',
    build: 'athletic',
    description: 'Broad shoulder girdle, pronounced V-taper, muscular limbs',
    params: makePresetParams('masculine-athletic', 'male', 'athletic', {
      totalHeightMetres: 1.83,
      bodyMassScale: 1.08,
      muscularity: 0.86,
      bodyFat: 0.14,
      torsoHeight: 0.575,
      shoulderWidth: 0.505,
      shoulderSlope: 0.22,
      chestWidth: 0.395,
      chestDepth: 0.268,
      waistWidth: 0.275,
      hipWidth: 0.335,
      neckRadius: 0.062,
      armLength: 0.615,
      upperArmThickness: 0.124,
      forearmThickness: 0.102,
      wristWidth: 0.064,
      handSize: 1.05,
      legLength: 0.935,
      thighThickness: 0.198,
      calfThickness: 0.132,
      kneeWidth: 0.12,
      ankleWidth: 0.077,
      footLength: 0.27,
      footWidth: 0.102,
      jawTaper: 0.32,
    }),
  },
  'masculine-heavy': {
    id: 'masculine-heavy',
    label: 'Masculine Heavy',
    shortLabel: 'M · Heavy',
    sex: 'male',
    build: 'heavy',
    description: 'Stocky heavy-set build with thick trunk, glutes, and strong legs',
    params: makePresetParams('masculine-heavy', 'male', 'heavy', {
      totalHeightMetres: 1.80,
      bodyMassScale: 1.28,
      muscularity: 0.54,
      bodyFat: 0.72,
      torsoHeight: 0.575,
      shoulderWidth: 0.525,
      shoulderSlope: 0.36,
      chestWidth: 0.435,
      chestDepth: 0.315,
      waistWidth: 0.385,
      hipWidth: 0.405,
      neckRadius: 0.069,
      armLength: 0.59,
      upperArmThickness: 0.132,
      forearmThickness: 0.108,
      wristWidth: 0.068,
      handSize: 1.08,
      legLength: 0.905,
      thighThickness: 0.222,
      calfThickness: 0.146,
      kneeWidth: 0.128,
      ankleWidth: 0.084,
      footLength: 0.274,
      footWidth: 0.108,
      jawTaper: 0.24,
    }),
  },
  'feminine-slim': {
    id: 'feminine-slim',
    label: 'Feminine Slim',
    shortLabel: 'F · Slim',
    sex: 'female',
    build: 'slender',
    description: 'Slender feminine frame with delicate clavicles and tapered limbs',
    params: makePresetParams('feminine-slim', 'female', 'slender', {
      totalHeightMetres: 1.65,
      bodyMassScale: 0.80,
      muscularity: 0.24,
      bodyFat: 0.18,
      torsoHeight: 0.505,
      shoulderWidth: 0.345,
      shoulderSlope: 0.52,
      chestWidth: 0.275,
      chestDepth: 0.195,
      waistWidth: 0.196,
      hipWidth: 0.312,
      neckRadius: 0.043,
      armLength: 0.535,
      upperArmThickness: 0.075,
      forearmThickness: 0.062,
      wristWidth: 0.047,
      handSize: 0.88,
      legLength: 0.855,
      thighThickness: 0.146,
      calfThickness: 0.095,
      kneeWidth: 0.095,
      ankleWidth: 0.061,
      footLength: 0.225,
      footWidth: 0.082,
      jawTaper: 0.8,
    }),
  },
  'feminine-average': {
    id: 'feminine-average',
    label: 'Feminine Average',
    shortLabel: 'F · Average',
    sex: 'female',
    build: 'standard',
    description: 'Natural adult female silhouette with balanced bust-waist-hip curve',
    params: makePresetParams('feminine-average', 'female', 'standard', {}),
  },
  'feminine-athletic': {
    id: 'feminine-athletic',
    label: 'Feminine Athletic',
    shortLabel: 'F · Athletic',
    sex: 'female',
    build: 'athletic',
    description: 'Toned athletic female build with defined shoulders, back, and thighs',
    params: makePresetParams('feminine-athletic', 'female', 'athletic', {
      totalHeightMetres: 1.71,
      bodyMassScale: 1.02,
      muscularity: 0.78,
      bodyFat: 0.18,
      torsoHeight: 0.535,
      shoulderWidth: 0.41,
      shoulderSlope: 0.34,
      chestWidth: 0.328,
      chestDepth: 0.235,
      waistWidth: 0.236,
      hipWidth: 0.358,
      neckRadius: 0.05,
      armLength: 0.565,
      upperArmThickness: 0.098,
      forearmThickness: 0.08,
      wristWidth: 0.055,
      handSize: 0.95,
      legLength: 0.88,
      thighThickness: 0.184,
      calfThickness: 0.122,
      kneeWidth: 0.11,
      ankleWidth: 0.07,
      footLength: 0.244,
      footWidth: 0.092,
      jawTaper: 0.64,
    }),
  },
  'feminine-heavy': {
    id: 'feminine-heavy',
    label: 'Feminine Heavy',
    shortLabel: 'F · Heavy',
    sex: 'female',
    build: 'heavy',
    description: 'Full-figured heavy feminine build with soft contours and fuller hip mass',
    params: makePresetParams('feminine-heavy', 'female', 'heavy', {
      totalHeightMetres: 1.68,
      bodyMassScale: 1.25,
      muscularity: 0.34,
      bodyFat: 0.76,
      torsoHeight: 0.53,
      shoulderWidth: 0.415,
      shoulderSlope: 0.48,
      chestWidth: 0.365,
      chestDepth: 0.285,
      waistWidth: 0.315,
      hipWidth: 0.435,
      neckRadius: 0.056,
      armLength: 0.545,
      upperArmThickness: 0.116,
      forearmThickness: 0.094,
      wristWidth: 0.06,
      handSize: 0.97,
      legLength: 0.855,
      thighThickness: 0.214,
      calfThickness: 0.138,
      kneeWidth: 0.12,
      ankleWidth: 0.078,
      footLength: 0.242,
      footWidth: 0.096,
      jawTaper: 0.52,
    }),
  },
};

export const BODY_PRESET_LIST: BodyPresetSpec[] = Object.values(BODY_PRESETS);

export const DEFAULT_FULL_BODY_PARAMS: FullBodyParams =
  BODY_PRESETS['masculine-average'].params;

export interface ParamRangeMeta {
  key: keyof FullBodyParams;
  label: string;
  group: 'overall' | 'torso' | 'arms' | 'legs' | 'head';
  min: number;
  max: number;
  step: number;
  unit: string;
}

export const FULL_BODY_PARAM_META: ParamRangeMeta[] = [
  // Overall
  { key: 'totalHeightMetres', label: 'Overall Height', group: 'overall', min: 1.48, max: 2.08, step: 0.01, unit: 'm' },
  { key: 'bodyMassScale', label: 'Body Mass', group: 'overall', min: 0.72, max: 1.38, step: 0.01, unit: 'x' },
  { key: 'muscularity', label: 'Muscularity', group: 'overall', min: 0, max: 1, step: 0.02, unit: '%' },
  { key: 'bodyFat', label: 'Body Fat Dist.', group: 'overall', min: 0, max: 1, step: 0.02, unit: '%' },
  { key: 'anatomicalRefinement', label: 'Sculpt Refinement', group: 'overall', min: 0, max: 1, step: 0.02, unit: '%' },

  // Torso
  { key: 'torsoHeight', label: 'Torso Length', group: 'torso', min: 0.4, max: 0.72, step: 0.005, unit: 'm' },
  { key: 'shoulderWidth', label: 'Shoulder Width', group: 'torso', min: 0.28, max: 0.62, step: 0.005, unit: 'm' },
  { key: 'shoulderSlope', label: 'Shoulder Slope', group: 'torso', min: 0.05, max: 0.9, step: 0.02, unit: '' },
  { key: 'chestWidth', label: 'Chest Width', group: 'torso', min: 0.23, max: 0.52, step: 0.005, unit: 'm' },
  { key: 'chestDepth', label: 'Chest Depth', group: 'torso', min: 0.16, max: 0.38, step: 0.005, unit: 'm' },
  { key: 'waistWidth', label: 'Waist Width', group: 'torso', min: 0.17, max: 0.48, step: 0.005, unit: 'm' },
  { key: 'hipWidth', label: 'Hip Width', group: 'torso', min: 0.24, max: 0.54, step: 0.005, unit: 'm' },
  { key: 'neckRadius', label: 'Neck Thickness', group: 'torso', min: 0.036, max: 0.088, step: 0.002, unit: 'm' },

  // Upper Limbs
  { key: 'armLength', label: 'Arm Length', group: 'arms', min: 0.46, max: 0.76, step: 0.005, unit: 'm' },
  { key: 'upperArmThickness', label: 'Upper Arm', group: 'arms', min: 0.068, max: 0.148, step: 0.002, unit: 'm' },
  { key: 'forearmThickness', label: 'Forearm', group: 'arms', min: 0.056, max: 0.124, step: 0.002, unit: 'm' },
  { key: 'wristWidth', label: 'Wrist Width', group: 'arms', min: 0.042, max: 0.088, step: 0.002, unit: 'm' },
  { key: 'handSize', label: 'Hand Size', group: 'arms', min: 0.78, max: 1.28, step: 0.01, unit: 'x' },

  // Lower Limbs
  { key: 'legLength', label: 'Leg Length', group: 'legs', min: 0.68, max: 1.12, step: 0.005, unit: 'm' },
  { key: 'thighThickness', label: 'Thigh Thickness', group: 'legs', min: 0.12, max: 0.26, step: 0.004, unit: 'm' },
  { key: 'calfThickness', label: 'Calf Thickness', group: 'legs', min: 0.082, max: 0.175, step: 0.003, unit: 'm' },
  { key: 'kneeWidth', label: 'Knee Width', group: 'legs', min: 0.085, max: 0.165, step: 0.003, unit: 'm' },
  { key: 'ankleWidth', label: 'Ankle Width', group: 'legs', min: 0.054, max: 0.105, step: 0.002, unit: 'm' },
  { key: 'footLength', label: 'Foot Length', group: 'legs', min: 0.20, max: 0.32, step: 0.005, unit: 'm' },
  { key: 'footWidth', label: 'Foot Width', group: 'legs', min: 0.072, max: 0.125, step: 0.002, unit: 'm' },

  // Head
  { key: 'headScale', label: 'Head Scale', group: 'head', min: 0.85, max: 1.20, step: 0.01, unit: 'x' },
  { key: 'craniumWidthRatio', label: 'Cranium Width', group: 'head', min: 0.76, max: 0.92, step: 0.01, unit: 'w/h' },
  { key: 'jawTaper', label: 'Jaw Taper', group: 'head', min: 0.2, max: 0.88, step: 0.02, unit: '%' },
];

const RANGE_BY_KEY = new Map<keyof FullBodyParams, ParamRangeMeta>(
  FULL_BODY_PARAM_META.map((m) => [m.key, m])
);

export function getParamRange(key: keyof FullBodyParams): ParamRangeMeta | undefined {
  return RANGE_BY_KEY.get(key);
}

/**
 * Sanitizes NaN/Inf/out-of-range inputs and enforces coherent anatomical
 * coupling constraints so extreme combinations remain manifold and non-intersecting.
 */
export function sanitizeFullBodyParams(
  raw: Partial<FullBodyParams> = {}
): FullBodyParams {
  const presetId: BodyPresetId =
    raw.presetId && raw.presetId in BODY_PRESETS
      ? raw.presetId
      : raw.sex === 'female'
      ? 'feminine-average'
      : 'masculine-average';
  const base = BODY_PRESETS[presetId].params;

  const num = (key: keyof FullBodyParams, fallback: number, min: number, max: number) => {
    const val = raw[key];
    const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
    return clamp(n, min, max);
  };

  const sex: BiologicalSex =
    raw.sex === 'female' ? 'female' : raw.sex === 'male' ? 'male' : base.sex;

  const totalHeightMetres = num('totalHeightMetres', base.totalHeightMetres, 1.48, 2.08);
  const bodyMassScale = num('bodyMassScale', base.bodyMassScale, 0.72, 1.38);
  const muscularity = num('muscularity', base.muscularity, 0, 1);
  const bodyFat = num('bodyFat', base.bodyFat, 0, 1);
  const anatomicalRefinement = num('anatomicalRefinement', base.anatomicalRefinement, 0, 1);

  let chestWidth = num('chestWidth', base.chestWidth, 0.23, 0.52);
  let shoulderWidth = num('shoulderWidth', base.shoulderWidth, 0.28, 0.62);
  let waistWidth = num('waistWidth', base.waistWidth, 0.17, 0.48);
  let hipWidth = num('hipWidth', base.hipWidth, 0.24, 0.54);
  let chestDepth = num('chestDepth', base.chestDepth, 0.16, 0.38);
  const shoulderSlope = num('shoulderSlope', base.shoulderSlope, 0.05, 0.9);

  // Enforce anatomical coherence: shoulders stay at least subtly wider than narrow chest,
  // waist stays narrower than extreme hip + chest envelope, neck fits cleanly inside collar.
  shoulderWidth = Math.max(shoulderWidth, chestWidth * 1.06 + 0.02);
  waistWidth = clamp(waistWidth, 0.17, Math.max(chestWidth * 1.12, hipWidth * 1.08));
  chestDepth = clamp(chestDepth, chestWidth * 0.52, chestWidth * 0.92);

  const neckRadius = clamp(
    num('neckRadius', base.neckRadius, 0.036, 0.088),
    0.036,
    Math.min(0.088, shoulderWidth * 0.22)
  );

  let upperArmThickness = num('upperArmThickness', base.upperArmThickness, 0.068, 0.148);
  let forearmThickness = num('forearmThickness', base.forearmThickness, 0.056, 0.124);
  let wristWidth = num('wristWidth', base.wristWidth, 0.042, 0.088);

  upperArmThickness = clamp(upperArmThickness, 0.068, chestDepth * 0.64);
  forearmThickness = clamp(forearmThickness, 0.054, upperArmThickness * 0.96);
  wristWidth = clamp(wristWidth, 0.04, forearmThickness * 0.84);

  let thighThickness = num('thighThickness', base.thighThickness, 0.12, 0.26);
  let kneeWidth = num('kneeWidth', base.kneeWidth, 0.085, 0.165);
  let calfThickness = num('calfThickness', base.calfThickness, 0.082, 0.175);
  let ankleWidth = num('ankleWidth', base.ankleWidth, 0.054, 0.105);

  // Prevent inner thigh overlap across sagittal midline based on hipWidth & stance separation
  const maxThighForHip = Math.max(0.145, hipWidth * 0.62);
  thighThickness = clamp(thighThickness, 0.12, maxThighForHip);
  kneeWidth = clamp(kneeWidth, 0.082, thighThickness * 0.88);
  calfThickness = clamp(calfThickness, 0.08, thighThickness * 0.92);
  ankleWidth = clamp(ankleWidth, 0.05, calfThickness * 0.82);

  const footLength = clamp(
    num('footLength', base.footLength, 0.20, 0.32),
    Math.max(0.2, totalHeightMetres * 0.125),
    0.34
  );
  const footWidth = clamp(
    num('footWidth', base.footWidth, 0.072, 0.125),
    ankleWidth * 1.06,
    footLength * 0.45
  );

  // Ensure vertical segments reconcile cleanly inside totalHeightMetres
  const headScale = num('headScale', base.headScale, 0.85, 1.20);
  const heightRatio = totalHeightMetres / base.totalHeightMetres;
  const torsoHeightRaw = num('torsoHeight', base.torsoHeight * heightRatio, 0.38, 0.78);
  const legLengthRaw = num('legLength', base.legLength * heightRatio, 0.64, 1.18);

  const nominalNeckH = clamp(0.082 * (totalHeightMetres / 1.76), 0.066, 0.112);
  const nominalHeadH = clamp(0.230 * (totalHeightMetres / 1.76) * headScale, 0.180, 0.300);
  const trunkLegBudget = Math.max(1.05, totalHeightMetres - nominalNeckH - nominalHeadH);
  const legRatio = clamp(legLengthRaw / Math.max(0.5, legLengthRaw + torsoHeightRaw), 0.54, 0.69);

  const legLength = trunkLegBudget * legRatio;
  const torsoHeight = trunkLegBudget * (1 - legRatio);

  // Ensure arms don't extend below knee cap
  const rawArmLen = num('armLength', base.armLength * heightRatio, 0.44, 0.82);
  const armLength = clamp(rawArmLen, torsoHeight * 0.85, torsoHeight + legLength * 0.42);

  const lodProfile: LodProfileId | 'custom' =
    raw.lodProfile === 'npc-low' ||
    raw.lodProfile === 'player-medium' ||
    raw.lodProfile === 'hero-high' ||
    raw.lodProfile === 'custom'
      ? raw.lodProfile
      : base.lodProfile;

  const detailScale =
    lodProfile === 'custom'
      ? num('detailScale', base.detailScale, 0.5, 2.2)
      : FULL_BODY_LOD_PROFILES[lodProfile].detailScale;

  const skinToneHex =
    typeof raw.skinToneHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.skinToneHex)
      ? raw.skinToneHex
      : base.skinToneHex;

  const seed =
    typeof raw.seed === 'number' && Number.isFinite(raw.seed)
      ? Math.floor(Math.abs(raw.seed)) || 1
      : base.seed;

  // Mild mass modulation blended cleanly (without overwriting explicit presets awkwardly)
  const softFatFactor = mix(1.0, 1.0 + bodyFat * 0.04, 0.5);
  void softFatFactor;

  return {
    presetId,
    species: 'human',
    sex,
    build: raw.build ?? base.build,
    totalHeightMetres,
    bodyMassScale,
    muscularity,
    bodyFat,
    anatomicalRefinement,
    torsoHeight,
    shoulderWidth,
    shoulderSlope,
    chestWidth,
    chestDepth,
    waistWidth,
    hipWidth,
    neckRadius,
    armLength,
    upperArmThickness,
    forearmThickness,
    wristWidth,
    handSize: num('handSize', base.handSize, 0.78, 1.28),
    legLength,
    thighThickness,
    calfThickness,
    kneeWidth,
    ankleWidth,
    footLength,
    footWidth,
    headScale,
    craniumWidthRatio: num('craniumWidthRatio', base.craniumWidthRatio, 0.76, 0.92),
    jawTaper: num('jawTaper', base.jawTaper, 0.2, 0.88),
    skinToneHex,
    seed,
    lodProfile,
    detailScale,
  };
}
