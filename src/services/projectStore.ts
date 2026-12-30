import { CHARACTER_CLASSES } from '../data/classes';
import { DEFAULT_SKILL_NODES } from '../data/defaultSkills';
import { RPG_PRESETS } from '../data/presets';
import {
  DEFAULT_WARDROBE_CONFIG,
  ProceduralWardrobeConfig,
  WARDROBE_PRESETS,
} from '../engine/procedural/wardrobe/clothingGenerator';
import {
  DEFAULT_SKIN_PBR_PARAMS,
  SkinPbrParams,
} from '../engine/renderer/skinLayer';
import { BodyPresetId } from '../engine/types';
import {
  FoundryAppearanceConfig,
  PROJECT_SCHEMA_VERSION,
  ProjectCharacterRecord,
  ProjectHistoryState,
  RPGForgeProject,
  SavedSkinPreset,
} from '../types/project';
import { RPGForgeState } from '../types/rpg';
import { sanitizeSkinPbrParams } from '../components/foundry/useSharedSkinParams';

const DB_NAME = 'rpgforge_project_db_v1';
const DB_VERSION = 1;
const STORE_NAME = 'projects';
const ACTIVE_PROJECT_KEY = 'active_project';
const FALLBACK_STORAGE_KEY = 'rpgforge_project_v1';
const LEGACY_STATE_KEY = 'rpgforge_app_state_v1';
const LEGACY_SKIN_KEY = 'rpgforge_skin_pbr_v1';

const VALID_TABS: readonly RPGForgeState['activeTab'][] = [
  'foundry',
  'character',
  'skills',
  'inventory',
  'combat',
  'forge',
  'godot',
  'sandbox',
  'resources',
];

const VALID_BODY_PRESETS: readonly BodyPresetId[] = [
  'masculine-slim',
  'masculine-average',
  'masculine-athletic',
  'masculine-heavy',
  'feminine-slim',
  'feminine-average',
  'feminine-athletic',
  'feminine-heavy',
];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createEntityId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function createDefaultAppearanceForClass(
  className: string,
  opts?: {
    bodyPresetId?: BodyPresetId;
    skinParams?: Partial<SkinPbrParams>;
    hairStyle?: ProceduralWardrobeConfig['hairStyle'];
  }
): FoundryAppearanceConfig {
  const lower = className.toLowerCase();
  let presetId = opts?.bodyPresetId;
  let outfitId = 'adventurer';
  let hairStyle: ProceduralWardrobeConfig['hairStyle'] = opts?.hairStyle ?? 'short-crop';

  if (lower.includes('mage') || lower.includes('wizard') || lower.includes('sorcerer')) {
    presetId = presetId ?? 'feminine-slim';
    outfitId = 'mage';
    hairStyle = opts?.hairStyle ?? 'long-flowing';
  } else if (lower.includes('paladin') || lower.includes('warrior') || lower.includes('knight')) {
    presetId = presetId ?? 'masculine-athletic';
    outfitId = 'knight';
    hairStyle = opts?.hairStyle ?? 'side-part';
  } else if (lower.includes('rogue') || lower.includes('ranger') || lower.includes('assassin')) {
    presetId = presetId ?? 'feminine-athletic';
    outfitId = 'ranger';
    hairStyle = opts?.hairStyle ?? 'ponytail';
  } else {
    presetId = presetId ?? 'masculine-average';
    outfitId = 'adventurer';
  }

  const outfitPreset =
    WARDROBE_PRESETS.find((p) => p.id === outfitId) ?? WARDROBE_PRESETS[0];
  const wardrobeConfig: ProceduralWardrobeConfig = {
    ...DEFAULT_WARDROBE_CONFIG,
    ...outfitPreset.config,
    hairStyle,
  };

  return {
    bodyPresetId: presetId,
    engineVersion: 'm04.2',
    quadLod: 'hero-high',
    skinParams: sanitizeSkinPbrParams(opts?.skinParams, DEFAULT_SKIN_PBR_PARAMS),
    wardrobeConfig,
    v21Enabled: true,
    armAbductionDeg: 22,
  };
}

/**
 * Derives a recommended Foundry wardrobe preset directly from an RPG character's class & chest gear.
 */
export function matchWardrobeToRpgState(
  state: RPGForgeState,
  current: ProceduralWardrobeConfig
): ProceduralWardrobeConfig {
  const cls = state.characterClass.name.toLowerCase();
  const chestName = state.equipment.chest?.name.toLowerCase() ?? '';

  let outfitId = 'adventurer';
  if (cls.includes('mage') || chestName.includes('robe')) {
    outfitId = 'mage';
  } else if (
    cls.includes('paladin') ||
    cls.includes('warrior') ||
    chestName.includes('cuirass') ||
    chestName.includes('plate') ||
    chestName.includes('dragonscale')
  ) {
    outfitId = 'knight';
  } else if (cls.includes('rogue') || cls.includes('ranger') || chestName.includes('leather')) {
    outfitId = 'ranger';
  } else if (!state.equipment.chest) {
    outfitId = 'unarmored';
  }

  const preset = WARDROBE_PRESETS.find((w) => w.id === outfitId) ?? WARDROBE_PRESETS[0];
  return {
    ...current,
    ...preset.config,
    boots: state.equipment.boots
      ? outfitId === 'knight'
        ? 'plate-sabatons'
        : 'leather-boots'
      : current.boots,
    gloves: state.equipment.gloves
      ? outfitId === 'knight'
        ? 'plate-gauntlets'
        : 'leather-gloves'
      : current.gloves,
  };
}

export function createCharacterRecord(
  name: string,
  classId: string,
  bodyPresetId?: BodyPresetId,
  baseState?: RPGForgeState,
  appearanceOverrides?: Partial<FoundryAppearanceConfig>
): ProjectCharacterRecord {
  const cls =
    CHARACTER_CLASSES.find((c) => c.id === classId) ?? CHARACTER_CLASSES[0];
  const rpgState: RPGForgeState = baseState
    ? clone({ ...baseState, characterName: name.trim() || baseState.characterName })
    : {
        characterName: name.trim() || 'Adventurer',
        characterClass: clone(cls),
        attributes: { ...cls.baseAttributes },
        progression: {
          level: 1,
          experience: 0,
          experienceToNext: 200,
          attributePoints: 5,
          skillPoints: 2,
          curve: 'quadratic',
        },
        equipment: {
          head: null,
          chest: null,
          mainHand: null,
          offHand: null,
          gloves: null,
          boots: null,
          ring1: null,
          ring2: null,
          amulet: null,
        },
        inventory: [],
        gold: 150,
        skillNodes: clone(DEFAULT_SKILL_NODES),
        activeTab: 'foundry',
      };

  const baseAppearance = createDefaultAppearanceForClass(rpgState.characterClass.name, {
    bodyPresetId,
  });

  return {
    id: createEntityId('char'),
    name: rpgState.characterName,
    updatedAt: new Date().toISOString(),
    rpgState,
    appearance: {
      ...baseAppearance,
      ...appearanceOverrides,
      skinParams: sanitizeSkinPbrParams(
        appearanceOverrides?.skinParams ?? baseAppearance.skinParams
      ),
      wardrobeConfig: {
        ...baseAppearance.wardrobeConfig,
        ...(appearanceOverrides?.wardrobeConfig ?? {}),
      },
    },
  };
}

export function createDefaultProject(
  seedState?: RPGForgeState,
  seedSkin?: Partial<SkinPbrParams>
): RPGForgeProject {
  const now = new Date().toISOString();
  const primaryState = seedState
    ? clone(seedState)
    : clone(RPG_PRESETS[0].state);
  const primaryChar: ProjectCharacterRecord = {
    id: 'char_primary',
    name: primaryState.characterName,
    updatedAt: now,
    rpgState: primaryState,
    appearance: createDefaultAppearanceForClass(primaryState.characterClass.name, {
      skinParams: seedSkin,
    }),
  };

  // Seed a second contrasting archetype so multi-character switching works out of the box
  const secondaryPreset =
    primaryState.characterClass.id === RPG_PRESETS[1].state.characterClass.id
      ? RPG_PRESETS[0]
      : RPG_PRESETS[1];
  const secondaryState = clone(secondaryPreset.state);
  const secondaryChar: ProjectCharacterRecord = {
    id: 'char_secondary',
    name: secondaryState.characterName,
    updatedAt: now,
    rpgState: secondaryState,
    appearance: createDefaultAppearanceForClass(secondaryState.characterClass.name),
  };

  const tab = normalizeTab(primaryState.activeTab);
  primaryState.activeTab = tab;

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: 'proj_default',
    name: 'RPGForge Chronicles',
    updatedAt: now,
    activeCharacterId: primaryChar.id,
    activeTab: tab,
    characters: [primaryChar, secondaryChar],
    sharedLibrary: {
      customItems: [],
      skinPresets: [
        {
          id: 'skin_default_warm',
          name: 'Warm Human',
          params: sanitizeSkinPbrParams({
            ...DEFAULT_SKIN_PBR_PARAMS,
            skinProfile: 'human',
            colorHex: '#d8ab8c',
          }),
          createdAt: now,
        },
        {
          id: 'skin_elven_pale',
          name: 'Moon Elf',
          params: sanitizeSkinPbrParams({
            ...DEFAULT_SKIN_PBR_PARAMS,
            skinProfile: 'elf',
            colorHex: '#e2d8d0',
            poreDepth: 0.16,
          }),
          createdAt: now,
        },
        {
          id: 'skin_orc_emerald',
          name: 'Highland Orc',
          params: sanitizeSkinPbrParams({
            ...DEFAULT_SKIN_PBR_PARAMS,
            skinProfile: 'green',
            colorHex: '#6c8760',
            macroFolds: 0.65,
          }),
          createdAt: now,
        },
      ],
    },
  };
}

function normalizeTab(rawTab: unknown): RPGForgeState['activeTab'] {
  if (rawTab === 'skin-studio') return 'foundry';
  if (typeof rawTab === 'string' && (VALID_TABS as readonly string[]).includes(rawTab)) {
    return rawTab as RPGForgeState['activeTab'];
  }
  return 'foundry';
}

export function sanitizeProject(raw: unknown): RPGForgeProject {
  if (!raw || typeof raw !== 'object') {
    return createDefaultProject();
  }
  const obj = raw as Record<string, unknown>;

  // Transparently migrate legacy single-character RPGForgeState JSON
  if (
    !Array.isArray(obj.characters) &&
    typeof obj.characterName === 'string' &&
    obj.attributes &&
    obj.progression
  ) {
    return createDefaultProject(obj as unknown as RPGForgeState);
  }

  const rawChars = Array.isArray(obj.characters) ? obj.characters : [];
  const characters: ProjectCharacterRecord[] = rawChars
    .filter(
      (c): c is Record<string, unknown> =>
        Boolean(c) &&
        typeof c === 'object' &&
        typeof (c as Record<string, unknown>).id === 'string' &&
        Boolean((c as Record<string, unknown>).rpgState)
    )
    .map((c) => {
      const state = c.rpgState as RPGForgeState;
      const appRaw = (c.appearance ?? {}) as Partial<FoundryAppearanceConfig>;
      const fallbackApp = createDefaultAppearanceForClass(
        state.characterClass?.name ?? 'Adventurer'
      );
      const bodyPresetId: BodyPresetId =
        appRaw.bodyPresetId &&
        (VALID_BODY_PRESETS as readonly string[]).includes(appRaw.bodyPresetId)
          ? appRaw.bodyPresetId
          : fallbackApp.bodyPresetId;

      return {
        id: String(c.id),
        name: typeof c.name === 'string' && c.name.trim() ? c.name : state.characterName,
        updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : new Date().toISOString(),
        rpgState: {
          ...clone(state),
          activeTab: normalizeTab(state.activeTab),
        },
        appearance: {
          bodyPresetId,
          engineVersion: appRaw.engineVersion === 'm02.5' ? 'm02.5' : 'm04.2',
          quadLod:
            appRaw.quadLod === 'npc-low' ||
            appRaw.quadLod === 'player-medium' ||
            appRaw.quadLod === 'hero-high' ||
            appRaw.quadLod === 'sculpting-preview'
              ? appRaw.quadLod
              : 'hero-high',
          skinParams: sanitizeSkinPbrParams(appRaw.skinParams, fallbackApp.skinParams),
          wardrobeConfig: {
            ...fallbackApp.wardrobeConfig,
            ...(appRaw.wardrobeConfig ?? {}),
          },
          v21Enabled: typeof appRaw.v21Enabled === 'boolean' ? appRaw.v21Enabled : true,
          armAbductionDeg:
            typeof appRaw.armAbductionDeg === 'number' && Number.isFinite(appRaw.armAbductionDeg)
              ? Math.max(10, Math.min(34, appRaw.armAbductionDeg))
              : 22,
        },
      };
    });

  if (characters.length === 0) {
    return createDefaultProject();
  }

  const activeId =
    typeof obj.activeCharacterId === 'string' &&
    characters.some((c) => c.id === obj.activeCharacterId)
      ? obj.activeCharacterId
      : characters[0].id;

  const libRaw = (obj.sharedLibrary ?? {}) as Record<string, unknown>;
  const customItems = Array.isArray(libRaw.customItems) ? clone(libRaw.customItems) : [];
  const skinPresets: SavedSkinPreset[] = Array.isArray(libRaw.skinPresets)
    ? libRaw.skinPresets
        .filter((sp): sp is SavedSkinPreset => Boolean(sp && typeof sp === 'object' && sp.id && sp.name))
        .map((sp) => ({
          id: String(sp.id),
          name: String(sp.name),
          params: sanitizeSkinPbrParams(sp.params),
          createdAt: typeof sp.createdAt === 'string' ? sp.createdAt : new Date().toISOString(),
        }))
    : createDefaultProject().sharedLibrary.skinPresets;

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: typeof obj.id === 'string' && obj.id ? obj.id : 'proj_default',
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'RPGForge Chronicles',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
    activeCharacterId: activeId,
    activeTab: normalizeTab(obj.activeTab),
    characters,
    sharedLibrary: {
      customItems,
      skinPresets,
    },
  };
}

export function getActiveCharacter(project: RPGForgeProject): ProjectCharacterRecord {
  return (
    project.characters.find((c) => c.id === project.activeCharacterId) ??
    project.characters[0]
  );
}

export function serializeProjectJson(project: RPGForgeProject): string {
  return JSON.stringify(project, null, 2);
}

export function parseProjectJson(jsonText: string): RPGForgeProject {
  const parsed = JSON.parse(jsonText) as unknown;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSON file does not contain a valid RPGForge project or character.');
  }
  const obj = parsed as Record<string, unknown>;
  const isProject = Array.isArray(obj.characters) && obj.characters.length > 0;
  const isLegacyState =
    typeof obj.characterName === 'string' && Boolean(obj.attributes) && Boolean(obj.progression);
  if (!isProject && !isLegacyState) {
    throw new Error('Expected an RPGForgeProject (.rpgforge.json) or legacy RPGForgeState JSON.');
  }
  return sanitizeProject(parsed);
}

// ---------------------------------------------------------------------------
// Pure Undo / Redo History Stack
// ---------------------------------------------------------------------------

export function createHistoryState(maxEntries = 30): ProjectHistoryState {
  return { past: [], future: [], maxEntries };
}

export function pushProjectHistory(
  history: ProjectHistoryState,
  snapshot: RPGForgeProject
): ProjectHistoryState {
  const nextPast = [...history.past, clone(snapshot)];
  if (nextPast.length > history.maxEntries) {
    nextPast.splice(0, nextPast.length - history.maxEntries);
  }
  return {
    ...history,
    past: nextPast,
    future: [],
  };
}

export function undoProjectHistory(
  history: ProjectHistoryState,
  current: RPGForgeProject
): { project: RPGForgeProject; history: ProjectHistoryState } | null {
  if (history.past.length === 0) return null;
  const previous = history.past[history.past.length - 1];
  return {
    project: clone(previous),
    history: {
      ...history,
      past: history.past.slice(0, -1),
      future: [clone(current), ...history.future].slice(0, history.maxEntries),
    },
  };
}

export function redoProjectHistory(
  history: ProjectHistoryState,
  current: RPGForgeProject
): { project: RPGForgeProject; history: ProjectHistoryState } | null {
  if (history.future.length === 0) return null;
  const next = history.future[0];
  return {
    project: clone(next),
    history: {
      ...history,
      past: [...history.past, clone(current)].slice(-history.maxEntries),
      future: history.future.slice(1),
    },
  };
}

// ---------------------------------------------------------------------------
// IndexedDB Persistence Adapter (with graceful localStorage fallback)
// ---------------------------------------------------------------------------

function openProjectDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveProjectToStorage(project: RPGForgeProject): Promise<'indexeddb' | 'localstorage'> {
  // Always keep a fast synchronous fallback copy in localStorage if small enough
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(project));
    }
  } catch {
    // ignore quota limits
  }

  const db = await openProjectDb();
  if (!db) return 'localstorage';

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(project, ACTIVE_PROJECT_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve('indexeddb');
      };
      tx.onerror = () => {
        db.close();
        resolve('localstorage');
      };
    } catch {
      db.close();
      resolve('localstorage');
    }
  });
}

export function loadProjectFromSyncFallback(): RPGForgeProject {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createDefaultProject();
  }
  try {
    const storedProj = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (storedProj) {
      return sanitizeProject(JSON.parse(storedProj));
    }
    const legacyRaw = window.localStorage.getItem(LEGACY_STATE_KEY);
    const legacySkinRaw = window.localStorage.getItem(LEGACY_SKIN_KEY);
    const legacyState = legacyRaw ? (JSON.parse(legacyRaw) as RPGForgeState) : undefined;
    const legacySkin = legacySkinRaw
      ? (JSON.parse(legacySkinRaw) as Partial<SkinPbrParams>)
      : undefined;
    return createDefaultProject(legacyState, legacySkin);
  } catch {
    return createDefaultProject();
  }
}

export async function loadProjectFromIndexedDb(): Promise<RPGForgeProject | null> {
  const db = await openProjectDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(ACTIVE_PROJECT_KEY);
      req.onsuccess = () => {
        db.close();
        if (req.result) {
          resolve(sanitizeProject(req.result));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}
