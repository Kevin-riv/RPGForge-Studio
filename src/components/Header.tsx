import React, { useEffect, useState } from 'react';
import { RPGForgeState } from '../types/rpg';
import { ProjectCharacterRecord } from '../types/project';
import { calculateTotalStats } from '../services/statCalculator';
import { Coins, RefreshCw, Download, Layers, FolderKanban, Undo2, Redo2 } from 'lucide-react';

interface HeaderProps {
  state: RPGForgeState;
  projectName?: string;
  characters?: ProjectCharacterRecord[];
  activeCharacterId?: string;
  canUndo?: boolean;
  canRedo?: boolean;
  onSwitchCharacter?: (id: string) => void;
  onOpenProjectManager?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onOpenPresets: () => void;
  onOpenGodotExport: () => void;
  onReset: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  state,
  projectName,
  characters,
  activeCharacterId,
  canUndo = false,
  canRedo = false,
  onSwitchCharacter,
  onOpenProjectManager,
  onUndo,
  onRedo,
  onOpenPresets,
  onOpenGodotExport,
  onReset,
}) => {
  const [confirmingReset, setConfirmingReset] = useState(false);

  useEffect(() => {
    if (!confirmingReset) return;
    const timer = window.setTimeout(() => setConfirmingReset(false), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmingReset]);

  const { derivedStats } = calculateTotalStats(
    state.attributes,
    state.equipment,
    state.skillNodes
  );

  return (
    <header className="header-gradient border-b border-[#323840] sticky top-0 z-40 shadow-md">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2">
        {/* Brand */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-[#1d2126] border border-[#323840] flex items-center justify-center shadow-inner shrink-0">
            <svg
              className="w-4 h-4 text-[#B29670]"
              viewBox="0 0 100 100"
              fill="currentColor"
            >
              <polygon points="50,15 90,85 10,85" />
              <circle cx="50" cy="62" r="12" fill="#141619" />
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <h1 className="text-sm sm:text-base font-bold tracking-tight text-[#E0DED9] font-serif">
                RPG<span className="text-[#B29670]">Forge</span>
              </h1>
              <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-[#1d2126] text-[#B29670] border border-[#323840] hidden sm:inline-block">
                v0.65
              </span>
            </div>
            {projectName && (
              <div className="text-[10px] font-mono text-[#969BA1] truncate max-w-[140px] hidden xl:block">
                {projectName}
              </div>
            )}
          </div>
        </div>

        {/* Compact Character Switcher for mobile / tablet viewports */}
        {characters && characters.length > 0 && onSwitchCharacter && (
          <div className="lg:hidden min-w-0 max-w-[165px] sm:max-w-[220px]">
            <select
              aria-label="Active character mobile"
              value={activeCharacterId ?? characters[0].id}
              onChange={(e) => onSwitchCharacter(e.target.value)}
              className="w-full bg-[#101215] border border-[#323840] rounded px-2 py-1 text-[11px] font-medium text-[#E0DED9] focus:outline-none focus:border-[#B29670] cursor-pointer truncate"
            >
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (Lv.{c.rpgState.progression.level})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Character Switcher & Quick Stats Banner (Desktop) */}
        <div className="hidden lg:flex items-center gap-3 bg-[#141619]/90 px-3 py-1.5 rounded-lg border border-[#323840] text-xs shadow-inner">
          <div className="flex items-center gap-2">
            {characters && characters.length > 0 && onSwitchCharacter ? (
              <select
                aria-label="Active character"
                value={activeCharacterId ?? characters[0].id}
                onChange={(e) => onSwitchCharacter(e.target.value)}
                className="bg-[#101215] border border-[#323840] rounded px-2 py-0.5 text-xs font-medium text-[#E0DED9] focus:outline-none focus:border-[#B29670] cursor-pointer"
              >
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.rpgState.characterClass.name})
                  </option>
                ))}
              </select>
            ) : (
              <>
                <span className="font-medium text-[#E0DED9]">{state.characterName}</span>
                <span className="text-[#969BA1] font-mono text-[10px]">({state.characterClass.name})</span>
              </>
            )}
            <span className="bg-[#1d2126] text-[#B29670] font-mono px-1.5 py-0.5 rounded text-[10px] font-bold border border-[#323840]">
              Lv.{state.progression.level}
            </span>
          </div>

          <div className="h-4 w-[1px] bg-[#323840]" />

          <div className="flex items-center gap-3 font-mono text-[11px]">
            <span className="text-[#969BA1]">HP <strong className="text-emerald-400">{derivedStats.maxHp}</strong></span>
            <span className="text-[#969BA1]">MP <strong className="text-sky-400">{derivedStats.maxMp}</strong></span>
            <div className="flex items-center gap-1 text-amber-300">
              <Coins className="w-3 h-3 text-amber-400" />
              <span>{state.gold}</span>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {onUndo && onRedo && (
            <div className="hidden sm:flex items-center gap-0.5 mr-0.5">
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                title="Undo (Ctrl+Z)"
                className="p-1.5 text-[#969BA1] hover:text-[#E0DED9] hover:bg-[#1d2126] rounded-md border border-transparent disabled:opacity-30 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                title="Redo (Ctrl+Y)"
                className="p-1.5 text-[#969BA1] hover:text-[#E0DED9] hover:bg-[#1d2126] rounded-md border border-transparent disabled:opacity-30 cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {onOpenProjectManager && (
            <button
              type="button"
              onClick={onOpenProjectManager}
              className="flex items-center gap-1 text-xs font-medium bg-[#1d2126] hover:bg-[#26292d] text-[#E0DED9] px-2.5 py-1.5 rounded-md border border-[#323840] transition shadow-sm cursor-pointer"
              title="Project Store & Character Roster"
            >
              <FolderKanban className="w-3.5 h-3.5 text-[#729780]" />
              <span className="hidden md:inline">Project</span>
            </button>
          )}

          <button
            onClick={onOpenPresets}
            className="flex items-center gap-1 text-xs font-medium bg-[#1d2126] hover:bg-[#26292d] text-[#E0DED9] px-2.5 py-1.5 rounded-md border border-[#323840] transition shadow-sm cursor-pointer"
            title="Presets"
          >
            <Layers className="w-3.5 h-3.5 text-[#B29670]" />
            <span className="hidden sm:inline">Presets</span>
          </button>

          <button
            onClick={onOpenGodotExport}
            className="flex items-center gap-1 text-xs font-semibold bg-[#26292d] hover:bg-[#323840] text-[#E0DED9] px-2.5 sm:px-3 py-1.5 rounded-md border border-[#B29670]/50 transition shadow-sm cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#B29670]" />
            <span>Godot</span>
          </button>

          {confirmingReset ? (
            <button
              type="button"
              onClick={() => {
                setConfirmingReset(false);
                onReset();
              }}
              className="px-2 py-1 text-[11px] font-mono font-semibold bg-rose-900/60 hover:bg-rose-800/80 text-rose-200 rounded-md border border-rose-500/60 transition cursor-pointer"
              title="Click again to confirm full project reset"
            >
              Confirm?
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingReset(true)}
              className="p-1.5 text-[#969BA1] hover:text-[#E0DED9] hover:bg-[#1d2126] rounded-md border border-transparent transition cursor-pointer"
              title="Reset Project"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
