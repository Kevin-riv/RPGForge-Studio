import React, { useState } from 'react';
import { RPGForgeState } from './types/rpg';
import { RPGPreset } from './data/presets';
import { useProjectStore } from './hooks/useProjectStore';
import { Header } from './components/Header';
import { Navigation } from './components/Navigation';
import { CharacterSheet } from './components/character/CharacterSheet';
import { SkillTreeView } from './components/skilltree/SkillTreeView';
import { InventoryView } from './components/inventory/InventoryView';
import { CombatArena } from './components/combat/CombatArena';
import { ItemForgeModal } from './components/forge/ItemForgeModal';
import { GodotExporterView } from './components/exporter/GodotExporterView';
import { PresetManagerModal } from './components/exporter/PresetManagerModal';
import { ProjectManagerModal } from './components/project/ProjectManagerModal';
import { FoundryView } from './components/foundry/FoundryView';
import { SandboxView } from './components/sandbox/SandboxView';
import { ResourcesView } from './components/resources/ResourcesView';

export function App() {
  const {
    project,
    activeCharacter,
    activeState,
    canUndo,
    canRedo,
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
  } = useProjectStore();

  const [isPresetsOpen, setIsPresetsOpen] = useState(false);
  const [isForgeOpen, setIsForgeOpen] = useState(false);
  const [isProjectOpen, setIsProjectOpen] = useState(false);

  const handleTabChange = (tab: RPGForgeState['activeTab']) => {
    if (tab === 'forge') {
      setIsForgeOpen(true);
      return;
    }
    setActiveTab(tab);
  };

  const handleResetToDefault = () => {
    if (window.confirm('Reset RPGForgeProject to default heroes and library?')) {
      resetProject();
    }
  };

  const handleLoadPreset = (preset: RPGPreset) => {
    updateActiveState(JSON.parse(JSON.stringify(preset.state)));
  };

  return (
    <div className="min-h-screen text-[#E0DED9] flex flex-col selection:bg-[#B29670]/30 selection:text-[#D4B68C]">
      {/* Top Header */}
      <Header
        state={activeState}
        projectName={project.name}
        characters={project.characters}
        activeCharacterId={project.activeCharacterId}
        canUndo={canUndo}
        canRedo={canRedo}
        onSwitchCharacter={switchCharacter}
        onOpenProjectManager={() => setIsProjectOpen(true)}
        onUndo={undo}
        onRedo={redo}
        onOpenPresets={() => setIsPresetsOpen(true)}
        onOpenGodotExport={() => setActiveTab('godot')}
        onReset={handleResetToDefault}
      />

      {/* Main Navigation */}
      <Navigation
        activeTab={project.activeTab}
        onTabChange={handleTabChange}
        unspentAttributePoints={activeState.progression.attributePoints}
        unspentSkillPoints={activeState.progression.skillPoints}
        inventoryCount={activeState.inventory.length}
      />

      {/* Primary Tab Viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {project.activeTab === 'foundry' && (
          <FoundryView
            activeCharacter={activeCharacter}
            onUpdateAppearance={updateActiveAppearance}
            skinPresets={project.sharedLibrary.skinPresets}
            onSaveSkinPreset={saveSkinPreset}
          />
        )}

        {project.activeTab === 'character' && (
          <CharacterSheet state={activeState} onUpdateState={updateActiveState} />
        )}

        {project.activeTab === 'skills' && (
          <SkillTreeView state={activeState} onUpdateState={updateActiveState} />
        )}

        {project.activeTab === 'inventory' && (
          <InventoryView
            state={activeState}
            onUpdateState={updateActiveState}
            onOpenForge={() => setIsForgeOpen(true)}
          />
        )}

        {project.activeTab === 'combat' && (
          <CombatArena state={activeState} onUpdateState={updateActiveState} />
        )}

        {project.activeTab === 'godot' && (
          <GodotExporterView
            state={activeState}
            project={project}
            onImportState={importProjectOrState}
          />
        )}

        {project.activeTab === 'sandbox' && <SandboxView />}

        {project.activeTab === 'resources' && <ResourcesView />}
      </main>

      {/* Footer */}
      <footer className="border-t border-[#323840] panel-gradient py-4 text-center text-xs text-[#969BA1] font-mono">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            RPGForge v0.65 Alpha for Godot 4.2+ • MIT License • Offline IndexedDB Ready
          </span>
          <span className="text-[#B29670]">
            {project.name} · {project.characters.length} Linked Characters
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
          onAddItem={addForgedItem}
        />
      )}

      {isProjectOpen && (
        <ProjectManagerModal
          project={project}
          onClose={() => setIsProjectOpen(false)}
          onRenameProject={renameProject}
          onSwitchCharacter={switchCharacter}
          onCreateCharacter={createCharacter}
          onDuplicateCharacter={duplicateCharacter}
          onDeleteCharacter={deleteCharacter}
          onGrantLibraryItem={grantLibraryItemToActive}
          onApplySkinPreset={(skinParams) => updateActiveAppearance({ skinParams }, true)}
          onDeleteSkinPreset={deleteSkinPreset}
          onExportProjectJson={exportProjectJson}
          onImportProjectJson={importJsonText}
        />
      )}
    </div>
  );
}

export default App;
