import React, { useRef, useState } from 'react';
import {
  X,
  FolderKanban,
  Plus,
  Copy,
  Trash2,
  Download,
  Upload,
  User,
  Sparkles,
  Palette,
  Package,
  Check,
} from 'lucide-react';
import { CHARACTER_CLASSES } from '../../data/classes';
import { BODY_PRESET_LIST } from '../../engine/procedural/presets';
import { BodyPresetId } from '../../engine/types';
import { RPGForgeProject } from '../../types/project';
import { Item } from '../../types/rpg';
import { SkinPbrParams } from '../../engine/renderer/skinLayer';

interface ProjectManagerModalProps {
  project: RPGForgeProject;
  onClose: () => void;
  onRenameProject: (name: string) => void;
  onSwitchCharacter: (id: string) => void;
  onCreateCharacter: (name: string, classId: string, presetId: BodyPresetId) => void;
  onDuplicateCharacter: (id: string) => void;
  onDeleteCharacter: (id: string) => void;
  onGrantLibraryItem: (item: Item) => void;
  onApplySkinPreset: (params: SkinPbrParams) => void;
  onDeleteSkinPreset: (id: string) => void;
  onExportProjectJson: () => string;
  onImportProjectJson: (jsonText: string) => RPGForgeProject;
}

export const ProjectManagerModal: React.FC<ProjectManagerModalProps> = ({
  project,
  onClose,
  onRenameProject,
  onSwitchCharacter,
  onCreateCharacter,
  onDuplicateCharacter,
  onDeleteCharacter,
  onGrantLibraryItem,
  onApplySkinPreset,
  onDeleteSkinPreset,
  onExportProjectJson,
  onImportProjectJson,
}) => {
  const [projNameInput, setProjNameInput] = useState(project.name);
  const [newCharName, setNewCharName] = useState('');
  const [newCharClass, setNewCharClass] = useState(CHARACTER_CLASSES[0].id);
  const [newCharBody, setNewCharBody] = useState<BodyPresetId>('masculine-athletic');
  const [tab, setTab] = useState<'roster' | 'library' | 'io'>('roster');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSaveName = () => {
    if (projNameInput.trim()) {
      onRenameProject(projNameInput.trim());
      setNotice('Project renamed.');
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newCharName.trim() || `Hero ${project.characters.length + 1}`;
    onCreateCharacter(label, newCharClass, newCharBody);
    setNewCharName('');
    setNotice(`Created & switched to ${label}.`);
  };

  const handleExport = () => {
    const json = onExportProjectJson();
    const slug = project.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'rpgforge_project';
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.rpgforge.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`Exported ${slug}.rpgforge.json (${project.characters.length} characters).`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = onImportProjectJson(text);
      setProjNameInput(imported.name);
      setError(null);
      setNotice(`Imported "${imported.name}" (${imported.characters.length} characters).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse project file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
      <div className="w-full max-w-2xl bg-[#141619] border border-[#323840] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="header-gradient px-5 py-3.5 border-b border-[#323840] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#1d2126] border border-[#323840] flex items-center justify-center">
              <FolderKanban className="w-4.5 h-4.5 text-[#B29670]" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#E0DED9] font-serif">
                RPGForge Project Store
              </h3>
              <p className="text-[11px] font-mono text-[#969BA1]">
                Schema v{project.schemaVersion} · IndexedDB · {project.characters.length} characters
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#969BA1] hover:text-[#E0DED9] hover:bg-[#1d2126] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-Navigation */}
        <div className="px-5 pt-3 pb-2 border-b border-[#26292D] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 bg-[#101215] border border-[#323840] p-0.5 rounded-md">
            {(
              [
                { id: 'roster', label: `Characters (${project.characters.length})` },
                {
                  id: 'library',
                  label: `Shared Library (${project.sharedLibrary.customItems.length + project.sharedLibrary.skinPresets.length})`,
                },
                { id: 'io', label: 'Import / Export' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                  tab === t.id
                    ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                    : 'text-[#969BA1] hover:text-[#E0DED9]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={projNameInput}
              onChange={(e) => setProjNameInput(e.target.value)}
              aria-label="Project name"
              className="bg-[#101215] border border-[#323840] rounded px-2.5 py-1 text-xs text-[#E0DED9] w-44 focus:outline-none focus:border-[#B29670]"
            />
            <button
              type="button"
              onClick={handleSaveName}
              className="p-1.5 rounded bg-[#1d2126] hover:bg-[#26292D] border border-[#323840] text-[#B29670] cursor-pointer"
              title="Rename project"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {(notice || error) && (
          <div
            className={`px-5 py-2 text-xs font-mono border-b border-[#26292D] ${
              error ? 'text-[#BD6868] bg-[#1d1414]' : 'text-[#729780] bg-[#141d18]'
            }`}
          >
            {error ?? notice}
          </div>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {tab === 'roster' && (
            <>
              <div className="space-y-2">
                {project.characters.map((ch) => {
                  const isActive = ch.id === project.activeCharacterId;
                  return (
                    <div
                      key={ch.id}
                      className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-3 ${
                        isActive
                          ? 'bg-[#1d2126] border-[#B29670]'
                          : 'bg-[#101215] border-[#323840] hover:border-[#41454A]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-9 h-9 rounded-lg border border-[#323840] flex items-center justify-center shrink-0"
                          style={{ backgroundColor: ch.appearance.skinParams.colorHex }}
                        >
                          <User className="w-4 h-4 text-[#0d0e11]" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-[#E0DED9] truncate">
                              {ch.name}
                            </span>
                            {isActive && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#B29670]/20 text-[#D4B68C]">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-mono text-[#969BA1] truncate">
                            Lv.{ch.rpgState.progression.level} {ch.rpgState.characterClass.name} ·{' '}
                            {ch.appearance.bodyPresetId} · {ch.appearance.wardrobeConfig.top}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => {
                              onSwitchCharacter(ch.id);
                              setNotice(`Switched active character to ${ch.name}.`);
                            }}
                            className="px-2.5 py-1 text-xs font-semibold bg-[#B29670] hover:bg-[#D4B68C] text-[#0d0e11] rounded cursor-pointer"
                          >
                            Switch
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onDuplicateCharacter(ch.id);
                            setNotice(`Duplicated ${ch.name}.`);
                          }}
                          title="Duplicate character"
                          className="p-1.5 rounded bg-[#191B1E] hover:bg-[#26292D] border border-[#323840] text-[#969BA1] hover:text-[#E0DED9] cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={project.characters.length <= 1}
                          onClick={() => {
                            onDeleteCharacter(ch.id);
                            setNotice(`Removed ${ch.name}.`);
                          }}
                          title="Delete character"
                          className="p-1.5 rounded bg-[#191B1E] hover:bg-[#2b1a1a] border border-[#323840] text-[#969BA1] hover:text-[#BD6868] disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <form
                onSubmit={handleCreate}
                className="p-3.5 rounded-lg bg-[#101215] border border-[#323840] space-y-2.5"
              >
                <div className="text-xs font-semibold text-[#E0DED9] flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-[#B29670]" />
                  <span>Add New Character</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="Character name…"
                    value={newCharName}
                    onChange={(e) => setNewCharName(e.target.value)}
                    className="bg-[#141619] border border-[#323840] rounded px-2.5 py-1.5 text-xs text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
                  />
                  <select
                    value={newCharClass}
                    onChange={(e) => setNewCharClass(e.target.value)}
                    className="bg-[#141619] border border-[#323840] rounded px-2 py-1.5 text-xs text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
                  >
                    {CHARACTER_CLASSES.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newCharBody}
                    onChange={(e) => setNewCharBody(e.target.value as BodyPresetId)}
                    className="bg-[#141619] border border-[#323840] rounded px-2 py-1.5 text-xs text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
                  >
                    {BODY_PRESET_LIST.map((bp) => (
                      <option key={bp.id} value={bp.id}>
                        {bp.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-semibold bg-[#729780] hover:bg-[#84aa92] text-[#0d0e11] rounded flex items-center gap-1 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Create &amp; Link in Foundry</span>
                </button>
              </form>
            </>
          )}

          {tab === 'library' && (
            <div className="space-y-4">
              <section className="space-y-2">
                <h4 className="text-xs font-semibold text-[#E0DED9] flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-[#B29670]" />
                  <span>Saved PBR Skin Presets</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {project.sharedLibrary.skinPresets.map((sp) => (
                    <div
                      key={sp.id}
                      className="p-2.5 rounded-lg bg-[#101215] border border-[#323840] flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-6 h-6 rounded border border-[#323840] shrink-0"
                          style={{ backgroundColor: sp.params.colorHex }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#E0DED9] truncate">
                            {sp.name}
                          </div>
                          <div className="text-[10px] font-mono text-[#969BA1]">
                            {sp.params.skinProfile} · {sp.params.colorHex}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onApplySkinPreset(sp.params);
                            setNotice(`Applied skin "${sp.name}" to active character.`);
                          }}
                          className="px-2 py-1 text-[11px] font-medium bg-[#1d2126] hover:bg-[#26292D] border border-[#323840] text-[#D4B68C] rounded cursor-pointer"
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSkinPreset(sp.id)}
                          className="p-1 text-[#969BA1] hover:text-[#BD6868] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <h4 className="text-xs font-semibold text-[#E0DED9] flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-[#B29670]" />
                  <span>Forged Shared Items</span>
                </h4>
                {project.sharedLibrary.customItems.length === 0 ? (
                  <p className="text-xs text-[#969BA1]">
                    Items created in Item Forge are automatically archived here and can be granted to any character in the project.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {project.sharedLibrary.customItems.map((it) => (
                      <div
                        key={it.id}
                        className="p-2.5 rounded-lg bg-[#101215] border border-[#323840] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#E0DED9] truncate">
                            {it.name}
                          </div>
                          <div className="text-[10px] font-mono text-[#969BA1]">
                            {it.rarity} {it.type} · {it.value}g
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onGrantLibraryItem(it);
                            setNotice(`Granted ${it.name} to active character inventory.`);
                          }}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-[#729780] hover:bg-[#84aa92] text-[#0d0e11] rounded cursor-pointer"
                        >
                          Give Copy
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'io' && (
            <div className="space-y-3">
              <p className="text-xs text-[#969BA1]">
                Export the complete multi-character <code className="text-[#D4B68C]">.rpgforge.json</code> bundle (all characters, stats, skill trees, forged items, PBR skin presets, and Foundry 3D appearance configs) or import a saved project / legacy character JSON.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.rpgforge.json"
                onChange={handleImportFile}
                className="hidden"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExport}
                  className="px-4 py-2 text-xs font-semibold bg-[#B29670] hover:bg-[#D4B68C] text-[#0d0e11] rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export .rpgforge.json</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-medium bg-[#1d2126] hover:bg-[#26292D] border border-[#323840] text-[#E0DED9] rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-[#B29670]" />
                  <span>Import Project / Legacy JSON</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
