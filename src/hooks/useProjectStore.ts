import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FoundryAppearanceConfig,
  ProjectCharacterRecord,
  ProjectHistoryState,
  RPGForgeProject,
  SavedSkinPreset,
} from '../types/project';
import { Item, RPGForgeState } from '../types/rpg';
import { BodyPresetId } from '../engine/types';
import { SkinPbrParams } from '../engine/renderer/skinLayer';
import {
  createCharacterRecord,
  createDefaultProject,
  createEntityId,
  createHistoryState,
  getActiveCharacter,
  loadProjectFromIndexedDb,
  loadProjectFromSyncFallback,
  parseProjectJson,
  pushProjectHistory,
  redoProjectHistory,
  sanitizeProject,
  saveProjectToStorage,
  serializeProjectJson,
  undoProjectHistory,
} from '../services/projectStore';
import { sanitizeSkinPbrParams } from '../components/foundry/useSharedSkinParams';

const SKIN_STORAGE_KEY = 'rpgforge_skin_pbr_v1';
const SKIN_SYNC_EVENT = 'rpgforge-skin-pbr-updated';

interface StoreEnvelope {
  project: RPGForgeProject;
  history: ProjectHistoryState;
  /** Monotonic token bumped only when active skin should broadcast to mounted Skin Studio listeners. */
  skinSyncToken: number;
}

function broadcastSkinParams(next: SkinPbrParams): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SKIN_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota limits
  }
  window.dispatchEvent(new CustomEvent<SkinPbrParams>(SKIN_SYNC_EVENT, { detail: next }));
}

export function useProjectStore() {
  const [store, setStore] = useState<StoreEnvelope>(() => ({
    project: loadProjectFromSyncFallback(),
    history: createHistoryState(30),
    skinSyncToken: 0,
  }));
  const hydratedRef = useRef(false);
  const lastBroadcastTokenRef = useRef(0);

  const { project, history, skinSyncToken } = store;

  // Hydrate from IndexedDB asynchronously on mount
  useEffect(() => {
    let cancelled = false;
    loadProjectFromIndexedDb().then((stored) => {
      if (cancelled) return;
      hydratedRef.current = true;
      if (stored) {
        setStore((prev) => ({
          ...prev,
          project: stored,
          skinSyncToken: prev.skinSyncToken + 1,
        }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Broadcast skin updates outside state updaters (StrictMode safe)
  useEffect(() => {
    if (skinSyncToken === 0 || skinSyncToken === lastBroadcastTokenRef.current) return;
    lastBroadcastTokenRef.current = skinSyncToken;
    broadcastSkinParams(getActiveCharacter(project).appearance.skinParams);
  }, [skinSyncToken, project]);

  // Debounced IndexedDB persistence on project mutations
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void saveProjectToStorage(project);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [project]);

  const activeCharacter = useMemo(
    () => getActiveCharacter(project),
    [project]
  );

  const undo = useCallback(() => {
    setStore((prev) => {
      const result = undoProjectHistory(prev.history, prev.project);
      if (!result) return prev;
      return {
        project: result.project,
        history: result.history,
        skinSyncToken: prev.skinSyncToken + 1,
      };
    });
  }, []);

  const redo = useCallback(() => {
    setStore((prev) => {
      const result = redoProjectHistory(prev.history, prev.project);
      if (!result) return prev;
      return {
        project: result.project,
        history: result.history,
        skinSyncToken: prev.skinSyncToken + 1,
      };
    });
  }, []);

  // Global Ctrl/Cmd+Z and Ctrl/Cmd+Y undo/redo shortcuts (ignoring form inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (
        e.key.toLowerCase() === 'y' ||
        (e.key.toLowerCase() === 'z' && e.shiftKey)
      ) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  const mutateProject = useCallback(
    (
      updater: (prev: RPGForgeProject) => RPGForgeProject,
      recordUndo = true,
      broadcastSkin = false
    ) => {
      setStore((prev) => {
        const nextProject = updater(prev.project);
        if (nextProject === prev.project) return prev;
        return {
          project: {
            ...nextProject,
            updatedAt: new Date().toISOString(),
          },
          history: recordUndo
            ? pushProjectHistory(prev.history, prev.project)
            : prev.history,
          skinSyncToken: broadcastSkin ? prev.skinSyncToken + 1 : prev.skinSyncToken,
        };
      });
    },
    []
  );

  const setActiveTab = useCallback(
    (tab: RPGForgeState['activeTab']) => {
      mutateProject(
        (prev) => ({
          ...prev,
          activeTab: tab,
          characters: prev.characters.map((c) =>
            c.id === prev.activeCharacterId
              ? { ...c, rpgState: { ...c.rpgState, activeTab: tab } }
              : c
          ),
        }),
        false
      );
    },
    [mutateProject]
  );

  const updateActiveState = useCallback(
    (updater: RPGForgeState | ((prev: RPGForgeState) => RPGForgeState)) => {
      mutateProject((prev) => {
        const currChar = getActiveCharacter(prev);
        const nextState =
          typeof updater === 'function' ? updater(currChar.rpgState) : updater;
        const now = new Date().toISOString();
        return {
          ...prev,
          activeTab: nextState.activeTab ?? prev.activeTab,
          characters: prev.characters.map((c) =>
            c.id === currChar.id
              ? {
                  ...c,
                  name: nextState.characterName || c.name,
                  updatedAt: now,
                  rpgState: nextState,
                }
              : c
          ),
        };
      }, true);
    },
    [mutateProject]
  );

  const updateActiveAppearance = useCallback(
    (patch: Partial<FoundryAppearanceConfig>, recordUndo = false) => {
      mutateProject((prev) => {
        const currChar = getActiveCharacter(prev);
        const nextSkin = patch.skinParams
          ? sanitizeSkinPbrParams(patch.skinParams, currChar.appearance.skinParams)
          : currChar.appearance.skinParams;
        const nextApp: FoundryAppearanceConfig = {
          ...currChar.appearance,
          ...patch,
          skinParams: nextSkin,
          wardrobeConfig: patch.wardrobeConfig
            ? { ...currChar.appearance.wardrobeConfig, ...patch.wardrobeConfig }
            : currChar.appearance.wardrobeConfig,
        };
        return {
          ...prev,
          characters: prev.characters.map((c) =>
            c.id === currChar.id
              ? { ...c, updatedAt: new Date().toISOString(), appearance: nextApp }
              : c
          ),
        };
      }, recordUndo);
    },
    [mutateProject]
  );

  const switchCharacter = useCallback(
    (characterId: string) => {
      mutateProject(
        (prev) => {
          const target = prev.characters.find((c) => c.id === characterId);
          if (!target || target.id === prev.activeCharacterId) return prev;
          return {
            ...prev,
            activeCharacterId: target.id,
          };
        },
        true,
        true
      );
    },
    [mutateProject]
  );

  const createCharacter = useCallback(
    (name: string, classId: string, bodyPresetId?: BodyPresetId) => {
      const record = createCharacterRecord(name, classId, bodyPresetId);
      mutateProject(
        (prev) => ({
          ...prev,
          activeCharacterId: record.id,
          characters: [...prev.characters, record],
        }),
        true,
        true
      );
      return record;
    },
    [mutateProject]
  );

  const duplicateCharacter = useCallback(
    (characterId: string) => {
      mutateProject(
        (prev) => {
          const src = prev.characters.find((c) => c.id === characterId);
          if (!src) return prev;
          const copy: ProjectCharacterRecord = {
            ...JSON.parse(JSON.stringify(src)),
            id: createEntityId('char'),
            name: `${src.name} (Copy)`,
            updatedAt: new Date().toISOString(),
          };
          copy.rpgState.characterName = copy.name;
          return {
            ...prev,
            activeCharacterId: copy.id,
            characters: [...prev.characters, copy],
          };
        },
        true,
        true
      );
    },
    [mutateProject]
  );

  const deleteCharacter = useCallback(
    (characterId: string) => {
      mutateProject(
        (prev) => {
          if (prev.characters.length <= 1) return prev;
          const remaining = prev.characters.filter((c) => c.id !== characterId);
          const nextActiveId =
            prev.activeCharacterId === characterId
              ? remaining[0].id
              : prev.activeCharacterId;
          return {
            ...prev,
            activeCharacterId: nextActiveId,
            characters: remaining,
          };
        },
        true,
        true
      );
    },
    [mutateProject]
  );

  const renameProject = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      mutateProject((prev) => ({ ...prev, name: trimmed }), true);
    },
    [mutateProject]
  );

  const addForgedItem = useCallback(
    (item: Item) => {
      mutateProject((prev) => {
        const curr = getActiveCharacter(prev);
        return {
          ...prev,
          sharedLibrary: {
            ...prev.sharedLibrary,
            customItems: [
              item,
              ...prev.sharedLibrary.customItems.filter((i) => i.id !== item.id),
            ],
          },
          characters: prev.characters.map((c) =>
            c.id === curr.id
              ? {
                  ...c,
                  updatedAt: new Date().toISOString(),
                  rpgState: {
                    ...c.rpgState,
                    inventory: [item, ...c.rpgState.inventory],
                  },
                }
              : c
          ),
        };
      }, true);
    },
    [mutateProject]
  );

  const grantLibraryItemToActive = useCallback(
    (item: Item) => {
      mutateProject((prev) => {
        const curr = getActiveCharacter(prev);
        const copy: Item = {
          ...JSON.parse(JSON.stringify(item)),
          id: createEntityId('item'),
        };
        return {
          ...prev,
          characters: prev.characters.map((c) =>
            c.id === curr.id
              ? {
                  ...c,
                  updatedAt: new Date().toISOString(),
                  rpgState: {
                    ...c.rpgState,
                    inventory: [copy, ...c.rpgState.inventory],
                  },
                }
              : c
          ),
        };
      }, true);
    },
    [mutateProject]
  );

  const saveSkinPreset = useCallback(
    (name: string, params: SkinPbrParams) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const preset: SavedSkinPreset = {
        id: createEntityId('skin'),
        name: trimmed,
        params: sanitizeSkinPbrParams(params),
        createdAt: new Date().toISOString(),
      };
      mutateProject(
        (prev) => ({
          ...prev,
          sharedLibrary: {
            ...prev.sharedLibrary,
            skinPresets: [preset, ...prev.sharedLibrary.skinPresets],
          },
        }),
        true
      );
    },
    [mutateProject]
  );

  const deleteSkinPreset = useCallback(
    (presetId: string) => {
      mutateProject(
        (prev) => ({
          ...prev,
          sharedLibrary: {
            ...prev.sharedLibrary,
            skinPresets: prev.sharedLibrary.skinPresets.filter(
              (p) => p.id !== presetId
            ),
          },
        }),
        true
      );
    },
    [mutateProject]
  );

  const importJsonText = useCallback(
    (jsonText: string) => {
      const parsed = parseProjectJson(jsonText);
      mutateProject(() => parsed, true, true);
      return parsed;
    },
    [mutateProject]
  );

  const importProjectOrState = useCallback(
    (raw: unknown) => {
      const next = sanitizeProject(raw);
      mutateProject(() => next, true, true);
    },
    [mutateProject]
  );

  const exportProjectJson = useCallback(
    () => serializeProjectJson(project),
    [project]
  );

  const resetProject = useCallback(() => {
    const fresh = createDefaultProject();
    setStore((prev) => ({
      project: fresh,
      history: createHistoryState(30),
      skinSyncToken: prev.skinSyncToken + 1,
    }));
  }, []);

  return {
    project,
    activeCharacter,
    activeState: activeCharacter.rpgState,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    undo,
    redo,
    setActiveTab,
    updateActiveState,
    updateActiveAppearance,
    switchCharacter,
    createCharacter,
    duplicateCharacter,
    deleteCharacter,
    renameProject,
    addForgedItem,
    grantLibraryItemToActive,
    saveSkinPreset,
    deleteSkinPreset,
    importJsonText,
    importProjectOrState,
    exportProjectJson,
    resetProject,
  };
}
