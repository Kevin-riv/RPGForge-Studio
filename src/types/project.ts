import type { BodyPresetId, ProceduralEngineVersion } from '../engine/types';
import type { QuadLodProfileId } from '../engine/procedural/quadAnatomy/quadBodyGenerator';
import type { ProceduralWardrobeConfig } from '../engine/procedural/wardrobe/clothingGenerator';
import type { SkinPbrParams } from '../engine/renderer/skinLayer';
import type { Item, RPGForgeState } from './rpg';

export const PROJECT_SCHEMA_VERSION = '1.0.0' as const;

export interface FoundryAppearanceConfig {
  bodyPresetId: BodyPresetId;
  engineVersion: ProceduralEngineVersion;
  quadLod: QuadLodProfileId;
  skinParams: SkinPbrParams;
  wardrobeConfig: ProceduralWardrobeConfig;
  v21Enabled: boolean;
  armAbductionDeg: number;
}

export interface ProjectCharacterRecord {
  id: string;
  name: string;
  updatedAt: string;
  rpgState: RPGForgeState;
  appearance: FoundryAppearanceConfig;
}

export interface SavedSkinPreset {
  id: string;
  name: string;
  params: SkinPbrParams;
  createdAt: string;
}

export interface ProjectSharedLibrary {
  customItems: Item[];
  skinPresets: SavedSkinPreset[];
}

export interface RPGForgeProject {
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  id: string;
  name: string;
  updatedAt: string;
  activeCharacterId: string;
  activeTab: RPGForgeState['activeTab'];
  characters: ProjectCharacterRecord[];
  sharedLibrary: ProjectSharedLibrary;
}

export interface ProjectHistoryState {
  past: RPGForgeProject[];
  future: RPGForgeProject[];
  maxEntries: number;
}
