import React, { useState, useEffect } from 'react';
import { RPGForgeState, Item } from './types/rpg';
import { INITIAL_STATE } from './data/initialState';
import { RPGPreset } from './data/presets';
import { Header } from './components/Header';
import { Navigation } from './components/Navigation';
import { CharacterSheet } from './components/character/CharacterSheet';
import { SkillTreeView } from './components/skilltree/SkillTreeView';
import { InventoryView } from './components/inventory/InventoryView';
import { CombatArena } from './components/combat/CombatArena';
import { ItemForgeModal } from './components/forge/ItemForgeModal';
import { GodotExporterView } from './components/exporter/GodotExporterView';
import { PresetManagerModal } from './components/exporter/PresetManagerModal';
import { FoundryView } from './components/foundry/FoundryView';
import { SkinStudioView } from './components/foundry/SkinStudioView';
import { SandboxView } from './components/sandbox/SandboxView';
import { ResourcesView } from './components/resources/ResourcesView';

const STORAGE_KEY = 'rpgforge_app_state_v1';

export function App() {
  const [state, setState] = useState<RPGForgeState>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch {
      // fallback to initial
    }
    return INITIAL_STATE;
  });

  const [isPresetsOpen, setIsPresetsOpen] = useState(false);
  const [isForgeOpen, setIsForgeOpen] = useState(false);

  // Sync to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }, [state]);

  const handleTabChange = (tab: RPGForgeState['activeTab']) => {
    if (tab === 'forge') {
      setIsForgeOpen(true);
      return;
    }
    setState((prev) => ({ ...prev, activeTab: tab }));
  };

  const handleResetToDefault = () => {
    if (window.confirm('Reset RPGForge to the default Hero of the Dawn template?')) {
      setState(JSON.parse(JSON.stringify(INITIAL_STATE)));
    }
  };

  const handleLoadPreset = (preset: RPGPreset) => {
    setState(JSON.parse(JSON.stringify(preset.state)));
  };

  const handleImportState = (imported: RPGForgeState) => {
    setState(imported);
  };

  const handleAddForgedItem = (item: Item) => {
    setState((prev) => ({
      ...prev,
      inventory: [item, ...prev.inventory],
    }));
  };

  return (
    <div className="min-h-screen text-[#E0DED9] flex flex-col selection:bg-[#B29670]/30 selection:text-[#D4B68C]">
      {/* Top Header */}
      <Header
        state={state}
        onOpenPresets={() => setIsPresetsOpen(true)}
        onOpenGodotExport={() => setState((prev) => ({ ...prev, activeTab: 'godot' }))}
        onReset={handleResetToDefault}
      />

      {/* Main Navigation */}
      <Navigation
        activeTab={state.activeTab}
        onTabChange={handleTabChange}
        unspentAttributePoints={state.progression.attributePoints}
        unspentSkillPoints={state.progression.skillPoints}
        inventoryCount={state.inventory.length}
      />

      {/* Primary Tab Viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {state.activeTab === 'foundry' && <FoundryView />}

        {state.activeTab === 'skin-studio' && <SkinStudioView />}

        {state.activeTab === 'character' && (
          <CharacterSheet state={state} onUpdateState={setState} />
        )}

        {state.activeTab === 'skills' && (
          <SkillTreeView state={state} onUpdateState={setState} />
        )}

        {state.activeTab === 'inventory' && (
          <InventoryView
            state={state}
            onUpdateState={setState}
            onOpenForge={() => setIsForgeOpen(true)}
          />
        )}

        {state.activeTab === 'combat' && (
          <CombatArena state={state} onUpdateState={setState} />
        )}

        {state.activeTab === 'godot' && (
          <GodotExporterView state={state} onImportState={handleImportState} />
        )}

        {state.activeTab === 'sandbox' && <SandboxView />}

        {state.activeTab === 'resources' && <ResourcesView />}
      </main>

      {/* Footer */}
      <footer className="border-t border-[#323840] panel-gradient py-4 text-center text-xs text-[#969BA1] font-mono">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            RPGForge v0.1 Alpha for Godot 4.2+ • MIT License • Offline Ready
          </span>
          <span className="text-[#B29670]">
            Professional Free Open-Source RPG Development Toolkit
          </span>
        </div>
      </footer>

      {/* Modals */}
      {isPresetsOpen && (
        <PresetManagerModal
          onClose={() => setIsPresetsOpen(false)}
          onSelectPreset={handleLoadPreset}
        />
      )}

      {isForgeOpen && (
        <ItemForgeModal
          onClose={() => setIsForgeOpen(false)}
          onAddItem={handleAddForgedItem}
        />
      )}
    </div>
  );
}

export default App;
