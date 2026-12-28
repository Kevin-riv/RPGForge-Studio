import React, { useState } from 'react';
import { SkillNode } from '../../types/rpg';
import {
  X,
  Plus,
  Minus,
  Zap,
  Clock,
  Code,
  Check,
  Copy,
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="w-full max-w-lg panel-gradient border border-[#323840] rounded-2xl shadow-2xl p-5 space-y-4 relative">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-[#969BA1] hover:text-[#E0DED9] hover:bg-[#1d2126] transition"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header */}
        <div className="flex items-start gap-3.5 pr-8">
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center text-xl shadow-lg border-2 ${
              skill.currentRank > 0
                ? 'bg-[#1d2126] border-[#B29670] text-[#D4B68C]'
                : 'bg-[#141619] border-[#323840] text-[#969BA1]'
            }`}
          >
            {skill.branch === 'martial' && '⚔️'}
            {skill.branch === 'sorcery' && '✨'}
            {skill.branch === 'rogue' && '🗡️'}
            {skill.branch === 'divine' && '☀️'}
          </div>

          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-[#E0DED9] font-serif">{skill.name}</h3>
              <span className="text-[10px] uppercase font-mono font-bold px-2 py-0.5 rounded bg-[#1d2126] text-[#B29670] border border-[#323840]">
                Tier {skill.tier} {skill.type}
              </span>
            </div>
            <p className="text-xs text-[#969BA1] font-mono capitalize">
              Branch: <span className="text-[#E0DED9]">{skill.branch}</span> • Rank {skill.currentRank} of {skill.maxRank}
            </p>
          </div>
        </div>

        {/* Description */}
        <p className="text-xs text-[#E0DED9] leading-relaxed bg-[#0d0e11] p-3 rounded-xl border border-[#323840]">
          {skill.description}
        </p>

        {/* Cost & Spec Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
          <div className="bg-[#141619] p-2.5 rounded-lg border border-[#323840]">
            <span className="text-[#969BA1] block text-[10px]">MANA COST</span>
            <span className="text-sky-400 font-bold flex items-center gap-1 mt-0.5">
              <Zap className="w-3.5 h-3.5" />
              {skill.manaCost > 0 ? `${skill.manaCost} MP` : 'Passive (0)'}
            </span>
          </div>

          <div className="bg-[#141619] p-2.5 rounded-lg border border-[#323840]">
            <span className="text-[#969BA1] block text-[10px]">COOLDOWN</span>
            <span className="text-amber-400 font-bold flex items-center gap-1 mt-0.5">
              <Clock className="w-3.5 h-3.5" />
              {skill.cooldown > 0 ? `${skill.cooldown} turns` : 'None'}
            </span>
          </div>

          <div className="bg-[#141619] p-2.5 rounded-lg border border-[#323840] col-span-2 sm:col-span-1">
            <span className="text-[#969BA1] block text-[10px]">BRANCH REQ</span>
            <span className="text-emerald-400 font-bold flex items-center gap-1 mt-0.5">
              <Layers className="w-3.5 h-3.5" />
              {skill.requiredBranchPoints} Pts
            </span>
          </div>
        </div>

        {/* Effects breakdown */}
        <div className="space-y-1.5 bg-[#0d0e11] p-3 rounded-xl border border-[#323840] text-xs font-mono">
          <span className="text-[10px] text-[#969BA1] uppercase font-bold tracking-wider block mb-1">
            Combat Mechanics
          </span>
          {skill.effects.damageMultiplier && (
            <div className="flex items-center justify-between text-[#E0DED9]">
              <span>Damage Multiplier:</span>
              <span className="text-rose-400 font-bold">
                {Math.round(skill.effects.damageMultiplier * 100)}% ({skill.effects.damageType || 'physical'})
              </span>
            </div>
          )}
          {skill.effects.healMultiplier && (
            <div className="flex items-center justify-between text-[#E0DED9]">
              <span>Healing Scaling:</span>
              <span className="text-emerald-400 font-bold">
                {Math.round(skill.effects.healMultiplier * 100)}% of Magic Power
              </span>
            </div>
          )}
          {skill.effects.statusEffect && (
            <div className="flex items-center justify-between text-[#E0DED9]">
              <span>Status Affliction:</span>
              <span className="text-purple-400 font-bold uppercase">
                {skill.effects.statusEffect} ({Math.round((skill.effects.statusChance || 0.5) * 100)}% chance)
              </span>
            </div>
          )}
          {skill.effects.statModifiers && (
            <div className="pt-1 border-t border-[#323840]">
              <span className="text-[#969BA1] block text-[10px]">Passive Stat Buffs (Per Rank):</span>
              {Object.entries(skill.effects.statModifiers).map(([stat, val]) => (
                <div key={stat} className="flex items-center justify-between text-[#D4B68C]">
                  <span className="capitalize">{stat.replace(/([A-Z])/g, ' $1')}:</span>
                  <span className="font-bold">+{val} / rank (Total: +{(val || 0) * skill.currentRank})</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Godot 4 GDScript Snippet preview */}
        {skill.gdscriptSnippet && (
          <div className="bg-[#141619] rounded-xl border border-[#323840] p-3 text-xs">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] font-mono text-[#B29670] font-semibold flex items-center gap-1">
                <Code className="w-3.5 h-3.5" />
                Godot 4.2+ GDScript Preview
              </span>
              <button
                onClick={handleCopyCode}
                className="text-[10px] font-mono text-[#969BA1] hover:text-[#D4B68C] flex items-center gap-1 transition"
              >
                {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCode ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="text-[11px] font-mono text-[#E0DED9] bg-[#0d0e11] p-2.5 rounded-lg overflow-x-auto max-h-28 border border-[#323840]">
              {skill.gdscriptSnippet}
            </pre>
          </div>
        )}

        {/* Upgrade / Downgrade Controls */}
        <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#323840]">
          <div className="text-xs font-mono text-[#969BA1]">
            Available SP: <span className="text-[#B29670] font-bold">{availableSkillPoints}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => onDowngrade(skill.id)}
              disabled={!canDowngrade}
              className="flex items-center gap-1 text-xs bg-[#1d2126] hover:bg-[#26292d] disabled:opacity-35 disabled:hover:bg-[#1d2126] text-[#E0DED9] px-3 py-2 rounded-lg font-mono transition border border-[#323840]"
            >
              <Minus className="w-3.5 h-3.5" />
              <span>Refund Rank</span>
            </button>

            <button
              onClick={() => onUpgrade(skill.id)}
              disabled={!canUpgrade}
              className="flex items-center gap-1.5 text-xs font-semibold bg-[#26292d] hover:bg-[#323840] disabled:opacity-35 text-[#f4ecd8] px-4 py-2 rounded-lg font-mono transition shadow border border-[#B29670]/60"
            >
              <Plus className="w-3.5 h-3.5 text-[#B29670]" />
              <span>Upgrade Rank</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
