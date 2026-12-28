import React, { useState } from 'react';
import { SkillNode } from '../../types/rpg';
import {
  X,
  Plus,
  Minus,
  Sparkles,
  Zap,
  Clock,
  Code,
  Check,
  Copy,
  Shield,
  Layers,
} from 'lucide-react';

interface SkillDetailModalProps {
  skill: SkillNode;
  availableSkillPoints: number;
  canUpgrade: boolean;
  canDowngrade: boolean;
  onUpgrade: (skillId: string) => void;
  onDowngrade: (skillId: string) => void;
  onClose: () => void;
}

export const SkillDetailModal: React.FC<SkillDetailModalProps> = ({
  skill,
  availableSkillPoints,
  canUpgrade,
  canDowngrade,
  onUpgrade,
  onDowngrade,
  onClose,
}) => {
  const [copiedCode, setCopiedCode] = useState(false);

  const handleCopyCode = () => {
    if (skill.gdscriptSnippet) {
      navigator.clipboard.writeText(skill.gdscriptSnippet);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="w-full max-w-lg bg-[#18202d] border border-[#37455d] rounded-2xl shadow-2xl p-5 space-y-4 relative">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#253246] transition"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header */}
        <div className="flex items-start gap-3.5 pr-8">
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center text-xl shadow-lg border-2 ${
              skill.currentRank > 0
                ? 'bg-cyan-950/80 border-cyan-400 text-cyan-300'
                : 'bg-[#141a24] border-slate-600 text-slate-500'
            }`}
          >
            {skill.branch === 'martial' && '⚔️'}
            {skill.branch === 'sorcery' && '✨'}
            {skill.branch === 'rogue' && '🗡️'}
            {skill.branch === 'divine' && '☀️'}
          </div>

          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-white font-rpg">{skill.name}</h3>
              <span className="text-[10px] uppercase font-mono font-bold px-2 py-0.5 rounded bg-[#253247] text-cyan-300 border border-cyan-700/40">
                Tier {skill.tier} {skill.type}
              </span>
            </div>
            <p className="text-xs text-slate-400 font-mono capitalize">
              Branch: <span className="text-slate-300">{skill.branch}</span> • Rank {skill.currentRank} of {skill.maxRank}
            </p>
          </div>
        </div>

        {/* Description */}
        <p className="text-xs text-slate-300 leading-relaxed bg-[#12161f] p-3 rounded-xl border border-[#273244]">
          {skill.description}
        </p>

        {/* Cost & Spec Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
          <div className="bg-[#1e2736] p-2.5 rounded-lg border border-[#2f3d54]">
            <span className="text-slate-400 block text-[10px]">MANA COST</span>
            <span className="text-sky-400 font-bold flex items-center gap-1 mt-0.5">
              <Zap className="w-3.5 h-3.5" />
              {skill.manaCost > 0 ? `${skill.manaCost} MP` : 'Passive (0)'}
            </span>
          </div>

          <div className="bg-[#1e2736] p-2.5 rounded-lg border border-[#2f3d54]">
            <span className="text-slate-400 block text-[10px]">COOLDOWN</span>
            <span className="text-amber-400 font-bold flex items-center gap-1 mt-0.5">
              <Clock className="w-3.5 h-3.5" />
              {skill.cooldown > 0 ? `${skill.cooldown} turns` : 'None'}
            </span>
          </div>

          <div className="bg-[#1e2736] p-2.5 rounded-lg border border-[#2f3d54] col-span-2 sm:col-span-1">
            <span className="text-slate-400 block text-[10px]">BRANCH POINTS REQ</span>
            <span className="text-emerald-400 font-bold flex items-center gap-1 mt-0.5">
              <Layers className="w-3.5 h-3.5" />
              {skill.requiredBranchPoints} Pts
            </span>
          </div>
        </div>

        {/* Effects breakdown */}
        <div className="space-y-1.5 bg-[#12161f] p-3 rounded-xl border border-[#273244] text-xs font-mono">
          <span className="text-[10px] text-slate-400 uppercase font-bold tracking-wider block mb-1">
            Combat Mechanics
          </span>
          {skill.effects.damageMultiplier && (
            <div className="flex items-center justify-between text-slate-300">
              <span>Damage Multiplier:</span>
              <span className="text-rose-400 font-bold">
                {Math.round(skill.effects.damageMultiplier * 100)}% ({skill.effects.damageType || 'physical'})
              </span>
            </div>
          )}
          {skill.effects.healMultiplier && (
            <div className="flex items-center justify-between text-slate-300">
              <span>Healing Scaling:</span>
              <span className="text-emerald-400 font-bold">
                {Math.round(skill.effects.healMultiplier * 100)}% of Magic Power
              </span>
            </div>
          )}
          {skill.effects.statusEffect && (
            <div className="flex items-center justify-between text-slate-300">
              <span>Status Affliction:</span>
              <span className="text-purple-400 font-bold uppercase">
                {skill.effects.statusEffect} ({Math.round((skill.effects.statusChance || 0.5) * 100)}% chance)
              </span>
            </div>
          )}
          {skill.effects.statModifiers && (
            <div className="pt-1 border-t border-slate-700/40">
              <span className="text-slate-400 block text-[10px]">Passive Stat Buffs (Per Rank):</span>
              {Object.entries(skill.effects.statModifiers).map(([stat, val]) => (
                <div key={stat} className="flex items-center justify-between text-cyan-300">
                  <span className="capitalize">{stat.replace(/([A-Z])/g, ' $1')}:</span>
                  <span className="font-bold">+{val} / rank (Total: +{(val || 0) * skill.currentRank})</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Godot 4 GDScript Snippet preview */}
        {skill.gdscriptSnippet && (
          <div className="bg-[#121721] rounded-xl border border-[#263345] p-3 text-xs">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] font-mono text-cyan-400 font-semibold flex items-center gap-1">
                <Code className="w-3.5 h-3.5" />
                Godot 4.2+ GDScript Preview
              </span>
              <button
                onClick={handleCopyCode}
                className="text-[10px] font-mono text-slate-400 hover:text-cyan-300 flex items-center gap-1 transition"
              >
                {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCode ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="text-[11px] font-mono text-slate-300 bg-[#0d1117] p-2.5 rounded-lg overflow-x-auto max-h-28 border border-slate-800">
              {skill.gdscriptSnippet}
            </pre>
          </div>
        )}

        {/* Upgrade / Downgrade Controls */}
        <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#2b374a]">
          <div className="text-xs font-mono text-slate-400">
            Available SP: <span className="text-cyan-400 font-bold">{availableSkillPoints}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => onDowngrade(skill.id)}
              disabled={!canDowngrade}
              className="flex items-center gap-1 text-xs bg-[#243144] hover:bg-[#2e3e56] disabled:opacity-30 disabled:hover:bg-[#243144] text-slate-200 px-3 py-2 rounded-lg font-mono transition border border-[#3b4b66]"
            >
              <Minus className="w-3.5 h-3.5" />
              <span>Refund Rank</span>
            </button>

            <button
              onClick={() => onUpgrade(skill.id)}
              disabled={!canUpgrade}
              className="flex items-center gap-1.5 text-xs font-semibold bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 disabled:opacity-30 disabled:hover:from-cyan-600 text-white px-4 py-2 rounded-lg font-mono transition shadow border border-cyan-400/40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Upgrade Rank</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
