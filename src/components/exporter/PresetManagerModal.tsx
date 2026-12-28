import React from 'react';
import { RPGPreset, RPG_PRESETS } from '../../data/presets';
import { RPGForgeState } from '../../types/rpg';
import { X, Layers, Check, Sparkles } from 'lucide-react';

interface PresetManagerModalProps {
  onClose: () => void;
  onSelectPreset: (preset: RPGPreset) => void;
}

export const PresetManagerModal: React.FC<PresetManagerModalProps> = ({
  onClose,
  onSelectPreset,
}) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="w-full max-w-xl bg-[#18202d] border border-[#37455d] rounded-2xl shadow-2xl p-6 space-y-4 relative">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#253246] transition"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 border-b border-[#2b374a] pb-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-950/70 border border-cyan-600/50 flex items-center justify-center text-xl text-cyan-400">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-white font-rpg">RPG Game Presets</h3>
            <p className="text-xs text-slate-400 font-mono">
              Instantly load archetype configurations and test different playstyles
            </p>
          </div>
        </div>

        <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
          {RPG_PRESETS.map((preset) => (
            <div
              key={preset.id}
              className="p-4 rounded-xl bg-[#141a24] border border-[#2b384c] hover:border-[#478cbf] transition-all flex flex-col justify-between gap-3 group"
            >
              <div>
                <div className="flex items-center justify-between mb-1">
                  <h4 className="text-sm font-bold text-white font-rpg group-hover:text-cyan-300">
                    {preset.name}
                  </h4>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#20293a] text-cyan-400 border border-cyan-800/40">
                    Lv. {preset.state.progression.level} {preset.state.characterClass.name}
                  </span>
                </div>
                <p className="text-xs text-cyan-300/80 font-mono mb-1">{preset.tagline}</p>
                <p className="text-xs text-slate-400 leading-relaxed">{preset.description}</p>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs font-mono">
                <span className="text-amber-400 font-semibold">{preset.state.gold} Gold</span>

                <button
                  onClick={() => {
                    onSelectPreset(preset);
                    onClose();
                  }}
                  className="flex items-center gap-1.5 text-xs font-bold bg-[#3272a0] hover:bg-[#478cbf] text-white px-3.5 py-1.5 rounded-lg transition shadow border border-cyan-400/40"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Load Preset</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
