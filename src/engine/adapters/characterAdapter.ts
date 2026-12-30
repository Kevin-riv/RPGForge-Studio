import { RPGForgeState } from '../../types/rpg';
import {
  BiologicalSex,
  BodyBuildArchetype,
  BodyPresetId,
  BodyProportions,
  CharacterDefinition,
  CharacterGeometryAdapter,
  EngineId,
  GenerationResult,
  LodProfileId,
  ProceduralEngineVersion,
} from '../types';
import {
  DEFAULT_TORSO_PARAMS,
  generateProceduralTorso,
  TorsoPrototypeParams,
} from '../procedural/torsoPrototype';
import { generateProceduralBody } from '../procedural/bodyGenerator';
import {
  generateQuadProceduralBody,
  QuadBodyGenerationParams,
  QuadLodProfileId,
} from '../procedural/quadAnatomy/quadBodyGenerator';
import {
  createDefaultQuadAnatomyControls,
  QuadAnatomyControls,
  sanitizeQuadAnatomyControls,
} from '../procedural/quadAnatomy/params';
import {
  BODY_PRESETS,
  FullBodyParams,
  sanitizeFullBodyParams,
} from '../procedural/presets';
import { VoxelEngineAdapter } from '../voxel/voxelEngineAdapter';

/**
 * Raw serialized field structure matching Character Foundry v0.47 `fields` array.
 */
export interface FoundryFieldSnapshot {
  job?: string;
  sex?: string;
  body?: string;
  outfit?: string;
  underlayer?: string;
  top?: string;
  bottom?: string;
  boots?: string;
  waistgear?: string;
  headgear?: string;
  backgear?: string;
  facegear?: string;
  apron?: string;
  gloves?: string;
  weapon?: string;
  hair?: string;
  iris?: string;
  skin?: string;
  cloth?: string;
  dye?: string;
  hairColor?: string;
  trim?: string;
  action?: string;
  speed?: string | number;
  physics?: string;
  size?: string | number;
}

function buildProportionsFromPreset(presetId: BodyPresetId): BodyProportions {
  const p = BODY_PRESETS[presetId].params;
  return {
    torsoHeight: p.torsoHeight,
    shoulderWidth: p.shoulderWidth,
    shoulderSlope: p.shoulderSlope,
    chestWidth: p.chestWidth,
    chestDepth: p.chestDepth,
    waistWidth: p.waistWidth,
    hipWidth: p.hipWidth,
    neckRadius: p.neckRadius,
    armLength: p.armLength,
    upperArmThickness: p.upperArmThickness,
    forearmThickness: p.forearmThickness,
    wristWidth: p.wristWidth,
    handSize: p.handSize,
    legLength: p.legLength,
    thighThickness: p.thighThickness,
    calfThickness: p.calfThickness,
    kneeWidth: p.kneeWidth,
    ankleWidth: p.ankleWidth,
    footLength: p.footLength,
    footWidth: p.footWidth,
  };
}

export function resolvePresetId(
  sex: BiologicalSex,
  build: BodyBuildArchetype
): BodyPresetId {
  if (sex === 'female') {
    if (build === 'slender') return 'feminine-slim';
    if (build === 'athletic') return 'feminine-athletic';
    if (build === 'broad' || build === 'heavy') return 'feminine-heavy';
    return 'feminine-average';
  }
  if (build === 'slender') return 'masculine-slim';
  if (build === 'athletic') return 'masculine-athletic';
  if (build === 'broad' || build === 'heavy') return 'masculine-heavy';
  return 'masculine-average';
}

export function createCharacterDefinitionFromPreset(
  presetId: BodyPresetId,
  overrides: Partial<CharacterDefinition> = {}
): CharacterDefinition {
  const spec = BODY_PRESETS[presetId];
  const baseProportions = buildProportionsFromPreset(presetId);

  return {
    schemaVersion: '1.0.0',
    seed: overrides.seed ?? spec.params.seed,
    identity: {
      id: overrides.identity?.id ?? `rpgforge-${presetId}`,
      name: overrides.identity?.name ?? spec.label,
      profession: overrides.identity?.profession ?? 'Knight / Paladin',
      sex: overrides.identity?.sex ?? spec.sex,
      build: overrides.identity?.build ?? spec.build,
      species: 'human',
      presetId,
    },
    bodyProportions: {
      ...baseProportions,
      ...overrides.bodyProportions,
    },
    heightAndMass: {
      totalHeightMetres: spec.params.totalHeightMetres,
      bodyMassScale: spec.params.bodyMassScale,
      muscularity: spec.params.muscularity,
      bodyFat: spec.params.bodyFat,
      ...overrides.heightAndMass,
    },
    headProportions: {
      headScale: spec.params.headScale,
      craniumWidthRatio: spec.params.craniumWidthRatio,
      jawTaper: spec.params.jawTaper,
      ...overrides.headProportions,
    },
    skinAndHair: {
      skinToneHex: spec.params.skinToneHex,
      hairStyleId: 'Short parted',
      hairColorHex: '#3b2b20',
      eyeColorHex: '#4f6d82',
      ...overrides.skinAndHair,
    },
    clothingAndEquipment: {
      outfitArchetype: 'Profession default',
      underlayer: 'Linen chemise',
      topGarment: 'Linen lace-up',
      bottomGarment: 'Fitted breeches',
      footwear: 'Folded cuff boots',
      waistGear: 'Simple leather belt',
      headgear: 'None',
      backgear: 'None',
      facegear: 'None',
      apron: 'None',
      gloves: 'None',
      weapon: 'Auto (by profession)',
      clothColorHex: '#6b635b',
      dyeColorHex: '#2f2d2b',
      trimColorHex: '#b29670',
      ...overrides.clothingAndEquipment,
    },
    skeleton: {
      rigProfile: 'rpgforge-humanoid-20',
      enableIkGrips: true,
      ...overrides.skeleton,
    },
    animation: {
      defaultActionIndex: 0,
      defaultActionName: 'Idle',
      playbackFps: 8,
      secondarySpringIntensity: 1.0,
      ...overrides.animation,
    },
    materials: {
      primarySurface: 'skin',
      roughness: 0.85,
      unlit: false,
      ...overrides.materials,
    },
  };
}

export function createDefaultCharacterDefinition(
  overrides: Partial<CharacterDefinition> = {}
): CharacterDefinition {
  const sex: BiologicalSex = overrides.identity?.sex ?? 'male';
  const build: BodyBuildArchetype = overrides.identity?.build ?? 'standard';
  const presetId = overrides.identity?.presetId ?? resolvePresetId(sex, build);
  return createCharacterDefinitionFromPreset(presetId, overrides);
}

function parseHex(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value
    : fallback;
}

function parseSex(value: unknown): BiologicalSex {
  return String(value ?? '').toLowerCase() === 'female' ? 'female' : 'male';
}

function parseBuild(value: unknown): BodyBuildArchetype {
  const lower = String(value ?? '').toLowerCase();
  if (lower === 'slender' || lower === 'slim') return 'slender';
  if (lower === 'athletic') return 'athletic';
  if (lower === 'broad') return 'broad';
  if (lower === 'heavy') return 'heavy';
  return 'standard';
}

/**
 * Maps a Foundry v0.47 HTML field snapshot into the unified CharacterDefinition.
 */
export function fromFoundrySnapshot(
  snapshot: FoundryFieldSnapshot
): CharacterDefinition {
  const sex = parseSex(snapshot.sex);
  const build = parseBuild(snapshot.body);
  const presetId = resolvePresetId(sex, build);
  const physicsMap: Record<string, number> = {
    Off: 0,
    Subtle: 0.55,
    Natural: 1.0,
    Lively: 1.4,
    Bouncy: 1.85,
  };

  return createCharacterDefinitionFromPreset(presetId, {
    identity: {
      id: `foundry-${(snapshot.job || 'character').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name: snapshot.job || 'Foundry Character',
      profession: snapshot.job || 'Farmer / Peasant',
      sex,
      build,
      species: 'human',
      presetId,
    },
    skinAndHair: {
      skinToneHex: parseHex(snapshot.skin, '#bf8b63'),
      hairStyleId: snapshot.hair || 'Short',
      hairColorHex: parseHex(snapshot.hairColor, '#3b2b20'),
      eyeColorHex: parseHex(snapshot.iris, '#4f6d82'),
    },
    clothingAndEquipment: {
      outfitArchetype: snapshot.outfit || 'Profession default',
      underlayer: snapshot.underlayer || 'None',
      topGarment: snapshot.top || 'Profession default',
      bottomGarment: snapshot.bottom || 'Profession default',
      footwear: snapshot.boots || 'Auto (by profession)',
      waistGear: snapshot.waistgear || 'Auto (simple belt)',
      headgear: snapshot.headgear || 'None',
      backgear: snapshot.backgear || 'None',
      facegear: snapshot.facegear || 'None',
      apron: snapshot.apron || 'None',
      gloves: snapshot.gloves || 'None',
      weapon: snapshot.weapon || 'Auto (by profession)',
      clothColorHex: parseHex(snapshot.cloth, '#8d8864'),
      dyeColorHex: parseHex(snapshot.dye, '#544638'),
      trimColorHex: parseHex(snapshot.trim, '#8a6d4b'),
    },
    animation: {
      defaultActionIndex: 0,
      defaultActionName: snapshot.action || 'Idle',
      playbackFps: Number(snapshot.speed) || 8,
      secondarySpringIntensity: physicsMap[snapshot.physics || 'Natural'] ?? 1.0,
    },
  });
}

/**
 * Maps RPGForge Studio application state into the unified CharacterDefinition.
 */
export function fromRPGForgeState(state: RPGForgeState): CharacterDefinition {
  const str = state.attributes.strength;
  const vit = state.attributes.vitality;
  const agi = state.attributes.agility;

  const build: BodyBuildArchetype =
    str + vit >= 30 ? 'broad' : agi >= 18 && str < 12 ? 'slender' : 'standard';
  const presetId = resolvePresetId('male', build);

  const classProfessionMap: Record<string, string> = {
    vanguard: 'Knight / Paladin',
    arcanist: 'Mage / Cleric',
    shadowblade: 'Rogue / Thief',
    warden: 'Archer / Ranger',
  };

  const profession =
    classProfessionMap[state.characterClass.id] || state.characterClass.name;

  return createCharacterDefinitionFromPreset(presetId, {
    seed:
      state.characterName
        .split('')
        .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 2147483647, 7) || 1337,
    identity: {
      id: `studio-${state.characterClass.id}`,
      name: state.characterName,
      profession,
      sex: 'male',
      build,
      species: 'human',
      presetId,
    },
    heightAndMass: {
      totalHeightMetres: build === 'broad' ? 1.84 : build === 'slender' ? 1.75 : 1.79,
      bodyMassScale: build === 'broad' ? 1.15 : build === 'slender' ? 0.88 : 1.0,
      muscularity: Math.min(1, Math.max(0.15, str / 25)),
      bodyFat: build === 'broad' ? 0.34 : build === 'slender' ? 0.16 : 0.25,
    },
    clothingAndEquipment: {
      outfitArchetype: 'Profession default',
      underlayer: 'Linen chemise',
      topGarment: state.equipment.chest?.name || 'Linen lace-up',
      bottomGarment: 'Fitted breeches',
      footwear: state.equipment.boots?.name || 'Folded cuff boots',
      waistGear: 'Simple leather belt',
      headgear: state.equipment.head?.name || 'None',
      backgear: 'None',
      facegear: 'None',
      apron: 'None',
      gloves: state.equipment.gloves?.name || 'None',
      weapon: state.equipment.mainHand?.name || 'Sword',
      clothColorHex: '#6b635b',
      dyeColorHex: '#2f2d2b',
      trimColorHex: '#b29670',
    },
  });
}

export function mapDefinitionToTorsoParams(
  def: CharacterDefinition,
  resolution: { radialSegments?: number; heightSegments?: number } = {}
): TorsoPrototypeParams {
  return {
    torsoHeight: def.bodyProportions.torsoHeight,
    shoulderWidth: def.bodyProportions.shoulderWidth,
    chestWidth: def.bodyProportions.chestWidth,
    chestDepth: def.bodyProportions.chestDepth,
    waistWidth: def.bodyProportions.waistWidth,
    hipWidth: def.bodyProportions.hipWidth,
    neckRadius: def.bodyProportions.neckRadius,
    radialSegments: resolution.radialSegments ?? DEFAULT_TORSO_PARAMS.radialSegments,
    heightSegments: resolution.heightSegments ?? DEFAULT_TORSO_PARAMS.heightSegments,
    sex: def.identity.sex,
    muscularity: def.heightAndMass.muscularity,
    skinColorHex: def.skinAndHair.skinToneHex,
    seed: def.seed,
  };
}

export function mapDefinitionToFullBodyParams(
  def: CharacterDefinition,
  options: { lodProfile?: LodProfileId | 'custom'; detailScale?: number } = {}
): FullBodyParams {
  const presetId =
    def.identity.presetId ?? resolvePresetId(def.identity.sex, def.identity.build);
  return sanitizeFullBodyParams({
    presetId,
    species: def.identity.species ?? 'human',
    sex: def.identity.sex,
    build: def.identity.build,
    totalHeightMetres: def.heightAndMass.totalHeightMetres,
    bodyMassScale: def.heightAndMass.bodyMassScale,
    muscularity: def.heightAndMass.muscularity,
    bodyFat: def.heightAndMass.bodyFat,
    anatomicalRefinement: def.heightAndMass.anatomicalRefinement ?? 1.0,
    torsoHeight: def.bodyProportions.torsoHeight,
    shoulderWidth: def.bodyProportions.shoulderWidth,
    shoulderSlope: def.bodyProportions.shoulderSlope,
    chestWidth: def.bodyProportions.chestWidth,
    chestDepth: def.bodyProportions.chestDepth,
    waistWidth: def.bodyProportions.waistWidth,
    hipWidth: def.bodyProportions.hipWidth,
    neckRadius: def.bodyProportions.neckRadius,
    armLength: def.bodyProportions.armLength,
    upperArmThickness: def.bodyProportions.upperArmThickness,
    forearmThickness: def.bodyProportions.forearmThickness,
    wristWidth: def.bodyProportions.wristWidth,
    handSize: def.bodyProportions.handSize,
    legLength: def.bodyProportions.legLength,
    thighThickness: def.bodyProportions.thighThickness,
    calfThickness: def.bodyProportions.calfThickness,
    kneeWidth: def.bodyProportions.kneeWidth,
    ankleWidth: def.bodyProportions.ankleWidth,
    footLength: def.bodyProportions.footLength,
    footWidth: def.bodyProportions.footWidth,
    headScale: def.headProportions.headScale,
    craniumWidthRatio: def.headProportions.craniumWidthRatio,
    jawTaper: def.headProportions.jawTaper,
    skinToneHex: def.skinAndHair.skinToneHex,
    seed: def.seed,
    lodProfile: options.lodProfile ?? 'player-medium',
    detailScale: options.detailScale ?? 1.0,
  });
}

export interface ProceduralTorsoAdapterOptions {
  radialSegments?: number;
  heightSegments?: number;
  torsoOverrides?: Partial<TorsoPrototypeParams>;
}

/**
 * Milestone 01 torso-only adapter preserved for regression & backward compatibility.
 */
export class ProceduralTorsoAdapter
  implements CharacterGeometryAdapter<ProceduralTorsoAdapterOptions>
{
  readonly engineId = 'procedural-mesh' as const;
  readonly label = 'Procedural Torso Prototype (Milestone 01)';
  readonly experimental = true;

  generate(
    definition: CharacterDefinition,
    options: ProceduralTorsoAdapterOptions = {}
  ): GenerationResult {
    const mapped = mapDefinitionToTorsoParams(definition, {
      radialSegments: options.radialSegments,
      heightSegments: options.heightSegments,
    });
    return generateProceduralTorso({
      ...mapped,
      ...options.torsoOverrides,
    });
  }
}

export function mapDefinitionToQuadBodyParams(
  def: CharacterDefinition,
  options: {
    lodProfile?: QuadLodProfileId | 'custom';
    quadControls?: Partial<QuadAnatomyControls>;
    subdivisionLevels?: number;
    sexBlend?: number;
  } = {}
): QuadBodyGenerationParams {
  const baseFull = mapDefinitionToFullBodyParams(def, {
    lodProfile:
      options.lodProfile === 'sculpting-preview'
        ? 'hero-high'
        : options.lodProfile ?? 'player-medium',
  });
  const defaults = createDefaultQuadAnatomyControls(def.identity.sex);
  const head = def.headProportions;
  const mergedControls = sanitizeQuadAnatomyControls(
    {
      ...defaults,
      ...def.quadControls,
      ...options.quadControls,
      chest: {
        ...defaults.chest,
        ...def.quadControls?.chest,
        ...options.quadControls?.chest,
      },
      craniofacial: {
        ...defaults.craniofacial,
        ...(head.headWidth !== undefined ? { headWidth: head.headWidth } : {}),
        ...(head.headDepth !== undefined ? { headDepth: head.headDepth } : {}),
        ...(head.jawWidth !== undefined ? { jawWidth: head.jawWidth } : {}),
        ...(head.chinProjection !== undefined ? { chinProjection: head.chinProjection } : {}),
        ...(head.browProminence !== undefined ? { browProminence: head.browProminence } : {}),
        ...(head.cheekboneWidth !== undefined ? { cheekboneWidth: head.cheekboneWidth } : {}),
        ...(head.facialFullness !== undefined ? { facialFullness: head.facialFullness } : {}),
        ...def.quadControls?.craniofacial,
        ...options.quadControls?.craniofacial,
      },
      nose: {
        ...defaults.nose,
        ...(head.noseProjection !== undefined ? { projection: head.noseProjection } : {}),
        ...(head.noseWidth !== undefined ? { width: head.noseWidth } : {}),
        ...(head.noseLength !== undefined ? { length: head.noseLength } : {}),
        ...(head.noseBridgeHeight !== undefined ? { bridgeHeight: head.noseBridgeHeight } : {}),
        ...def.quadControls?.nose,
        ...options.quadControls?.nose,
      },
      ear: {
        ...defaults.ear,
        ...(head.earSize !== undefined ? { size: head.earSize } : {}),
        ...(head.earAngleDeg !== undefined ? { angleDeg: head.earAngleDeg } : {}),
        ...(head.earLobe !== undefined ? { lobeSize: head.earLobe } : {}),
        ...def.quadControls?.ear,
        ...options.quadControls?.ear,
      },
      handFoot: {
        ...defaults.handFoot,
        ...def.quadControls?.handFoot,
        ...options.quadControls?.handFoot,
      },
    },
    def.identity.sex
  );

  return {
    ...baseFull,
    lodProfile: options.lodProfile ?? 'player-medium',
    quadControls: mergedControls,
    subdivisionLevels: options.subdivisionLevels,
    sexBlend: options.sexBlend,
  };
}

export interface ProceduralBodyAdapterOptions {
  /** Select 'm04.2' (pure-quad default) or legacy 'm02.5' fallback. */
  engineVersion?: ProceduralEngineVersion;
  lodProfile?: QuadLodProfileId | 'custom';
  detailScale?: number;
  bodyOverrides?: Partial<FullBodyParams>;
  quadControls?: Partial<QuadAnatomyControls>;
  subdivisionLevels?: number;
  sexBlend?: number;
}

/**
 * Full-Body Procedural Anatomy adapter supporting M04.2 pure-quad engine (default)
 * and M02.5 fallback (`engineVersion: 'm02.5'`).
 */
export class ProceduralBodyAdapter
  implements CharacterGeometryAdapter<ProceduralBodyAdapterOptions>
{
  readonly engineId = 'procedural-mesh' as const;
  readonly label = 'Procedural Full-Body Anatomy (Experimental)';
  readonly experimental = true;

  generate(
    definition: CharacterDefinition,
    options: ProceduralBodyAdapterOptions = {}
  ): GenerationResult {
    const version: ProceduralEngineVersion = options.engineVersion ?? 'm04.2';
    if (version === 'm02.5') {
      const m02Lod: LodProfileId | 'custom' =
        options.lodProfile === 'sculpting-preview'
          ? 'hero-high'
          : options.lodProfile ?? 'player-medium';
      const mapped = mapDefinitionToFullBodyParams(definition, {
        lodProfile: m02Lod,
        detailScale: options.detailScale,
      });
      return generateProceduralBody({
        ...mapped,
        ...options.bodyOverrides,
      });
    }

    const mappedQuad = mapDefinitionToQuadBodyParams(definition, {
      lodProfile: options.lodProfile,
      quadControls: options.quadControls,
      subdivisionLevels: options.subdivisionLevels,
      sexBlend: options.sexBlend,
    });
    return generateQuadProceduralBody({
      ...mappedQuad,
      ...options.bodyOverrides,
      lodProfile: options.lodProfile ?? mappedQuad.lodProfile,
    });
  }
}

export class DualCharacterEngineRouter {
  private readonly voxelAdapter = new VoxelEngineAdapter();
  private readonly proceduralAdapter = new ProceduralBodyAdapter();

  getAdapter(engineId: EngineId): CharacterGeometryAdapter {
    return engineId === 'procedural-mesh'
      ? this.proceduralAdapter
      : this.voxelAdapter;
  }

  generate(
    engineId: EngineId,
    definition: CharacterDefinition,
    options?: Record<string, unknown>
  ): GenerationResult {
    return this.getAdapter(engineId).generate(definition, options);
  }
}
