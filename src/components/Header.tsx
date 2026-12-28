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

  const xpPercent = Math.min(
    100,
    Math.round((state.progression.experience / state.progression.experienceToNext) * 100)
  );

  return (
    <header className="bg-[#151817] border-b border-[#393d35] sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-[#292e28] border border-[#494d42] flex items-center justify-center">
            <svg
              className="w-4 h-4 text-[#c5ab7c]"
              viewBox="0 0 100 100"
              fill="currentColor"
            >
              <polygon points="50,15 90,85 10,85" />
              <circle cx="50" cy="62" r="12" fill="#151817" />
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-[#e5dfd1] font-serif">
                RPG<span className="text-[#c5ab7c]">Forge</span>
              </h1>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#20241f] text-[#c5ab7c] border border-[#393d35]">
                v0.1 Alpha
              </span>
            </div>
          </div>
        </div>

        {/* Character Quick Info Banner */}
        <div className="hidden md:flex items-center gap-4 bg-[#1b1f1d] px-3.5 py-1.5 rounded-lg border border-[#393d35] text-xs">
          <div className="flex items-center gap-2">
            <span className="font-medium text-[#e5dfd1]">{state.characterName}</span>
            <span className="text-[#a7ab9e] font-mono text-[11px]">({state.characterClass.name})</span>
            <span className="bg-[#292e28] text-[#c5ab7c] font-mono px-1.5 py-0.5 rounded text-[10px] font-bold border border-[#494d42]">
              Lv. {state.progression.level}
            </span>
          </div>

          <div className="h-4 w-[1px] bg-[#393d35]" />

          {/* HP / Gold */}
          <div className="flex items-center gap-3 font-mono text-[11px]">
            <span className="text-[#a7ab9e]">HP <strong className="text-emerald-400">{derivedStats.maxHp}</strong></span>
            <span className="text-[#a7ab9e]">MP <strong className="text-sky-400">{derivedStats.maxMp}</strong></span>
            <div className="flex items-center gap-1 text-amber-300">
              <Coins className="w-3 h-3 text-amber-400" />
              <span>{state.gold}</span>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={onOpenPresets}
            className="flex items-center gap-1.5 text-xs font-medium bg-[#20241f] hover:bg-[#292e28] text-[#e5dfd1] px-3 py-1.5 rounded-md border border-[#393d35] transition"
            title="Load Pre-configured RPG Archetypes"
          >
            <Layers className="w-3.5 h-3.5 text-[#c5ab7c]" />
            <span className="hidden sm:inline">Presets</span>
          </button>

          <button
            onClick={onOpenGodotExport}
            className="flex items-center gap-1.5 text-xs font-semibold bg-[#2b302a] hover:bg-[#343a33] text-[#f4ecd8] px-3 py-1.5 rounded-md border border-[#c5ab7c]/40 transition"
          >
            <Download className="w-3.5 h-3.5 text-[#c5ab7c]" />
            <span>Export Godot</span>
          </button>

          <button
            onClick={onReset}
            className="p-1.5 text-[#a7ab9e] hover:text-[#e5dfd1] hover:bg-[#20241f] rounded-md border border-transparent transition"
            title="Reset to default"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
