import React from 'react';
import { RPGForgeState } from '../types/rpg';
import { calculateTotalStats } from '../services/statCalculator';
import { Coins, RefreshCw, Download, Layers } from 'lucide-react';

interface HeaderProps {
  state: RPGForgeState;
  onOpenPresets: () => void;
  onOpenGodotExport: () => void;
  onReset: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  state,
  onOpenPresets,
  onOpenGodotExport,
  onReset,
}) => {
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
              <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-[#1d2126] text-[#B29670] border border-[#323840] hidden xs:inline-block">
                v0.1
              </span>
            </div>
          </div>
        </div>

        {/* Character Quick Info Banner (Responsive) */}
        <div className="hidden lg:flex items-center gap-3 bg-[#141619]/90 px-3 py-1.5 rounded-lg border border-[#323840] text-xs shadow-inner">
          <div className="flex items-center gap-2">
            <span className="font-medium text-[#E0DED9]">{state.characterName}</span>
            <span className="text-[#969BA1] font-mono text-[10px]">({state.characterClass.name})</span>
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
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            onClick={onOpenPresets}
            className="flex items-center gap-1 text-xs font-medium bg-[#1d2126] hover:bg-[#26292d] text-[#E0DED9] px-2.5 py-1.5 rounded-md border border-[#323840] transition shadow-sm"
            title="Presets"
          >
            <Layers className="w-3.5 h-3.5 text-[#B29670]" />
            <span className="hidden sm:inline">Presets</span>
          </button>

          <button
            onClick={onOpenGodotExport}
            className="flex items-center gap-1 text-xs font-semibold bg-[#26292d] hover:bg-[#323840] text-[#E0DED9] px-2.5 sm:px-3 py-1.5 rounded-md border border-[#B29670]/50 transition shadow-sm"
          >
            <Download className="w-3.5 h-3.5 text-[#B29670]" />
            <span>Godot</span>
          </button>

          <button
            onClick={onReset}
            className="p-1.5 text-[#969BA1] hover:text-[#E0DED9] hover:bg-[#1d2126] rounded-md border border-transparent transition"
            title="Reset"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
