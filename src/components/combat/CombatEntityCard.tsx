import React from 'react';
import { StatusEffect } from '../../types/rpg';
import { Heart, Zap, Shield, Flame, Biohazard, Activity } from 'lucide-react';

interface CombatEntityCardProps {
  name: string;
  subtitle: string;
  avatar: string;
  level: number;
  currentHp: number;
  maxHp: number;
  currentMp: number;
  maxMp: number;
  physicalAttack: number;
  defense: number;
  statusEffects: StatusEffect[];
  isAttacking?: boolean;
  isHit?: boolean;
}

export const CombatEntityCard: React.FC<CombatEntityCardProps> = ({
  name,
  subtitle,
  avatar,
  level,
  currentHp,
  maxHp,
  currentMp,
  maxMp,
  physicalAttack,
  defense,
  statusEffects,
  isAttacking = false,
  isHit = false,
}) => {
  const hpPercent = Math.max(0, Math.min(100, Math.round((currentHp / maxHp) * 100)));
  const mpPercent = Math.max(0, Math.min(100, Math.round((currentMp / maxMp) * 100)));

  let hpBarColor = 'from-emerald-500 to-green-600';
  if (hpPercent < 50) hpBarColor = 'from-amber-500 to-orange-600';
  if (hpPercent < 25) hpBarColor = 'from-rose-500 to-red-600';

  return (
    <div
      className={`bg-[#18202d] rounded-2xl border border-[#2b374a] p-5 shadow-xl transition-all duration-200 relative overflow-hidden ${
        isHit ? 'ring-2 ring-rose-500 scale-[0.98] bg-rose-950/20' : ''
      }`}
    >
      {/* Header Info */}
      <div className="flex items-center gap-3.5 mb-4">
        <div
          className={`w-16 h-16 rounded-2xl bg-[#141a24] border-2 border-cyan-500/40 flex items-center justify-center text-3xl shadow-lg transition-transform ${
            isAttacking ? 'scale-110' : ''
          }`}
        >
          {avatar}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-white font-rpg truncate">{name}</h3>
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#24334a] text-cyan-300 shrink-0">
              Lv. {level}
            </span>
          </div>
          <p className="text-xs text-slate-400 font-mono truncate">{subtitle}</p>
        </div>
      </div>

      {/* HP Bar */}
      <div className="space-y-1 mb-3">
        <div className="flex items-center justify-between text-xs font-mono">
          <span className="text-slate-300 font-bold flex items-center gap-1">
            <Heart className="w-3.5 h-3.5 text-rose-400" />
            <span>HP</span>
          </span>
          <span className="text-slate-200">
            {currentHp} / {maxHp} ({hpPercent}%)
          </span>
        </div>
        <div className="w-full bg-[#12161f] h-3 rounded-full overflow-hidden border border-slate-800">
          <div
            className={`h-full bg-gradient-to-r ${hpBarColor} rounded-full transition-all duration-300`}
            style={{ width: `${hpPercent}%` }}
          />
        </div>
      </div>

      {/* MP Bar */}
      <div className="space-y-1 mb-4">
        <div className="flex items-center justify-between text-xs font-mono">
          <span className="text-slate-300 font-bold flex items-center gap-1">
            <Zap className="w-3.5 h-3.5 text-sky-400" />
            <span>MP</span>
          </span>
          <span className="text-slate-200">
            {currentMp} / {maxMp}
          </span>
        </div>
        <div className="w-full bg-[#12161f] h-2 rounded-full overflow-hidden border border-slate-800">
          <div
            className="h-full bg-gradient-to-r from-sky-500 to-blue-600 rounded-full transition-all duration-300"
            style={{ width: `${mpPercent}%` }}
          />
        </div>
      </div>

      {/* Stats Summary & Status Effects */}
      <div className="flex items-center justify-between pt-3 border-t border-[#2b374a] text-xs font-mono">
        <div className="flex items-center gap-3">
          <span className="text-amber-400">ATK: {physicalAttack}</span>
          <span className="text-blue-400">DEF: {defense}</span>
        </div>

        {/* Status Badges */}
        <div className="flex items-center gap-1">
          {statusEffects.map((eff, i) => (
            <span
              key={i}
              className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-800/40 font-bold"
              title={`${eff.name} (${eff.duration} turns left)`}
            >
              {eff.type === 'burning' && '🔥'}
              {eff.type === 'poisoned' && '☠️'}
              {eff.type === 'stunned' && '⚡'}
              {eff.type === 'shielded' && '🛡️'}
              {eff.type === 'bleeding' && '🩸'}
              {eff.duration}t
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
