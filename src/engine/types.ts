import type { QuadAnatomyControls } from './procedural/quadAnatomy/params';

export type EngineId = 'voxel' | 'procedural-mesh';
export type ProceduralEngineVersion = 'm02.5' | 'm04.2';

export type BiologicalSex = 'male' | 'female';
export type BodyBuildArchetype = 'standard' | 'slender' | 'broad' | 'athletic' | 'heavy';
export type SpeciesArchetype = 'human';

export type BodyPresetId =
  | 'masculine-slim'
  | 'masculine-average'
  | 'masculine-athletic'
  | 'masculine-heavy'
  | 'feminine-slim'
  | 'feminine-average'
  | 'feminine-athletic'
  | 'feminine-heavy';

export type LodProfileId = 'npc-low' | 'player-medium' | 'hero-high';

export interface CharacterIdentity {
  id: string;
  name: string;
  profession: string;
  sex: BiologicalSex;
  build: BodyBuildArchetype;
  species?: SpeciesArchetype;
  presetId?: BodyPresetId;
}

export interface BodyProportions {
  torsoHeight: number;       // metres, pelvis floor to neck base (e.g. 0.56)
  shoulderWidth: number;     // metres, full acromion width (e.g. 0.44)
  shoulderSlope: number;     // 0..1 downward slope toward acromion (default ~0.35)
  chestWidth: number;        // metres, full ribcage width at bust/pectoral line
  chestDepth: number;        // metres, front-to-back chest depth
  waistWidth: number;        // metres, narrowest waist width
  hipWidth: number;          // metres, widest pelvis/hip width
  neckRadius: number;        // metres, base neck radius
  armLength: number;         // metres, shoulder pivot to wrist pivot
  upperArmThickness: number; // metres, upper-arm diameter at mid-bicep
  forearmThickness: number;  // metres, forearm diameter at proximal muscle belly
  wristWidth: number;        // metres, wrist width
  handSize: number;          // dimensionless scale around 1.0 (0.78 .. 1.25)
  legLength: number;         // metres, ground floor to hip joint center
  thighThickness: number;    // metres, upper-thigh diameter
  calfThickness: number;     // metres, calf belly diameter
  kneeWidth: number;         // metres, knee joint diameter
  ankleWidth: number;        // metres, ankle diameter
  footLength: number;        // metres, heel to big toe tip
  footWidth: number;         // metres, metatarsal ball width
}

export interface HeightAndMass {
  totalHeightMetres: number; // 1.48 .. 2.08
  bodyMassScale: number;     // 0.75 (slender) .. 1.35 (heavy)
  muscularity: number;       // 0..1 muscle definition factor
  bodyFat: number;           // 0..1 adipose distribution factor
  anatomicalRefinement?: number; // 0..1 layered sculpting & surface detail strength (default 1.0)
}

export interface HeadProportions {
  headScale: number;         // 0.85 .. 1.20
  craniumWidthRatio: number; // width/height ratio
  jawTaper: number;          // 0..1 (higher = slimmer chin/jaw)
  // Optional Milestone 04.2 craniofacial controls (all normalized 0..1 except earAngleDeg)
  headWidth?: number;
  headDepth?: number;
  jawWidth?: number;
  chinProjection?: number;
  browProminence?: number;
  cheekboneWidth?: number;
  facialFullness?: number;
  noseProjection?: number;
  noseWidth?: number;
  noseLength?: number;
  noseBridgeHeight?: number;
  earSize?: number;
  earAngleDeg?: number;
  earLobe?: number;
}

export interface SkinAndHairParams {
  skinToneHex: string;
  hairStyleId: string;
  hairColorHex: string;
  eyeColorHex: string;
}

export interface ClothingAndEquipmentParams {
  outfitArchetype: string;
  underlayer: string;
  topGarment: string;
  bottomGarment: string;
  footwear: string;
  waistGear: string;
  headgear: string;
  backgear: string;
  facegear: string;
  apron: string;
  gloves: string;
  weapon: string;
  clothColorHex: string;
  dyeColorHex: string;
  trimColorHex: string;
}

export interface SkeletonConfig {
  rigProfile: 'rpgforge-humanoid-20' | 'extended-humanoid';
  enableIkGrips: boolean;
}

export interface AnimationConfig {
  defaultActionIndex: number;
  defaultActionName: string;
  playbackFps: number;
  secondarySpringIntensity: number; // 0..1.85
}

export interface MaterialConfig {
  primarySurface: 'skin' | 'linen' | 'leather' | 'plate';
  roughness: number;
  unlit: boolean;
}

/**
 * Common engine-agnostic character definition consumed by both the
 * stable Voxel/Foundry pipeline and the experimental Procedural Mesh engine.
 */
export interface CharacterDefinition {
  schemaVersion: '1.0.0';
  seed: number;
  identity: CharacterIdentity;
  bodyProportions: BodyProportions;
  heightAndMass: HeightAndMass;
  headProportions: HeadProportions;
  skinAndHair: SkinAndHairParams;
  clothingAndEquipment: ClothingAndEquipmentParams;
  skeleton: SkeletonConfig;
  animation: AnimationConfig;
  materials: MaterialConfig;
  /** Optional Milestone 04.2 pure-quad anatomical sculpting controls. */
  quadControls?: Partial<QuadAnatomyControls>;
}

export interface MeshBounds {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

export interface MeshData {
  positions: Float32Array; // 3 floats per vertex
  normals: Float32Array;   // 3 floats per vertex (unit length)
  uvs: Float32Array;       // 2 floats per vertex
  colors?: Float32Array;   // 3 floats per vertex (linear RGB 0..1)
  regionIds?: Uint8Array;  // 1 anatomical region ID (0..11) per vertex
  indices: Uint32Array;    // 3 indices per CCW triangle
  bounds: MeshBounds;
  partName: string;
}

export interface AnatomicalLandmark {
  id: string;
  label: string;
  side: 'center' | 'left' | 'right';
  parentId: string | null;
  position: [number, number, number];
  radiusHint: number;
}

export interface GenerationStats {
  engineId: EngineId;
  experimental: boolean;
  vertexCount: number;
  triangleCount: number;
  generationMs: number;
  radialSegments?: number;
  heightSegments?: number;
  lodProfile?: LodProfileId | 'custom';
  isWatertight?: boolean;
  isManifold?: boolean;
  connectedComponents?: number;
  actualHeightMetres?: number;
}

export interface GenerationResult {
  mesh: MeshData;
  stats: GenerationStats;
  landmarks?: AnatomicalLandmark[];
  warnings: string[];
}

export interface CharacterGeometryAdapter<TOptions = Record<string, unknown>> {
  readonly engineId: EngineId;
  readonly label: string;
  readonly experimental: boolean;
  generate(definition: CharacterDefinition, options?: TOptions): GenerationResult;
}
