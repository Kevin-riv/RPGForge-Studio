import React from 'react';
import { Attributes, AttributeType, DerivedStats, EquippedGear, SkillNode } from '../../types/rpg';
import { calculateGearBonuses, calculatePassiveSkillBonuses } from '../../services/statCalculator';
import { Plus, Minus, Info, RotateCcw } from 'lucide-react';

interface AttributeEditorProps {
  attributes: Attributes;
  baseClassAttributes: Attributes;
  equipment: EquippedGear;
  skillNodes: SkillNode[];
  availablePoints: number;
  onModifyAttribute: (attr: AttributeType, delta: number) => void;
  onResetAttributes: () => void;
}

export const AttributeEditor: React.FC<AttributeEditorProps> = ({
  attributes,
  baseClassAttributes,
  equipment,
  skillNodes,
  availablePoints,
  onModifyAttribute,
  onResetAttributes,
}) => {
  const gearBonuses = calculateGearBonuses(equipment);
  const passiveBonuses = calculatePassiveSkillBonuses(skillNodes);

  const attributeConfigs: {
    key: AttributeType;
    name: string;
    description: string;
    impact: string;
    color: string;
    borderColor: string;
    barColor: string;
  }[] = [
    {
      key: 'strength',
      name: 'Strength (STR)',
      description: 'Physical prowess, muscle density, and weapon swinging force.',
      impact: '+3.2 Phys Attack, +4 Max HP, +0.6 Phys Defense per point',
      color: 'text-amber-400',
      borderColor: 'border-amber-500/30',
      barColor: 'from-amber-500 to-orange-600',
    },
    {
      key: 'dexterity',
      name: 'Dexterity (DEX)',
      description: 'Hand-eye coordination, precision striking, and critical finesse.',
      impact: '+0.4% Crit Chance, +0.6% Crit Damage, +1.1 Phys Attack',
      color: 'text-emerald-400',
      borderColor: 'border-emerald-500/30',
      barColor: 'from-emerald-500 to-teal-600',
    },
    {
      key: 'vitality',
      name: 'Vitality (VIT)',
      description: 'Constitutional endurance, blood volume, and natural armor.',
      impact: '+15 Max HP, +1.8 Phys Defense, +0.2 HP/turn regen',
      color: 'text-rose-400',
      borderColor: 'border-rose-500/30',
      barColor: 'from-rose-500 to-red-600',
    },
    {
      key: 'intelligence',
      name: 'Intelligence (INT)',
      description: 'Arcane scholarship, runic mastery, and destructive spell energy.',
      impact: '+3.5 Magic Power, +12 Max MP, +0.9 Magic Defense',
      color: 'text-purple-400',
      borderColor: 'border-purple-500/30',
      barColor: 'from-purple-500 to-indigo-600',
    },
    {
      key: 'wisdom',
      name: 'Wisdom (WIS)',
      description: 'Spiritual equilibrium, mental stamina, and elemental wards.',
      impact: '+1.5 Magic Power, +1.8 Magic Defense, +0.3% CDR, +0.25 MP regen',
      color: 'text-cyan-400',
      borderColor: 'border-cyan-500/30',
      barColor: 'from-cyan-500 to-blue-600',
    },
    {
      key: 'agility',
      name: 'Agility (AGI)',
      description: 'Kinetic reflexes, evasion speed, and combat initiative.',
      impact: '+0.35% Dodge, +2.2 Turn Initiative, +0.1% CDR, +0.2% Crit',
      color: 'text-teal-400',
      borderColor: 'border-teal-500/30',
      barColor: 'from-teal-500 to-emerald-600',
    },
  ];

  return (
    <div className="bg-[#18202d] rounded-2xl border border-[#2b374a] p-5 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-[#2b374a]">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <span>Primary Attributes</span>
          </h3>
          <p className="text-xs text-slate-400 font-mono">
            Invest character attribute points to customize your build
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-[#12161f] px-3 py-1.5 rounded-lg border border-[#303e54]">
            <span className="text-xs text-slate-300 font-medium">Unallocated Points:</span>
            <span
              className={`text-sm font-mono font-bold px-2 py-0.5 rounded ${
                availablePoints > 0
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 animate-pulse'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {availablePoints}
            </span>
          </div>

          <button
            onClick={onResetAttributes}
            className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 bg-[#212c3d] hover:bg-[#2b3a50] px-3 py-1.5 rounded-lg border border-[#3b4b66] transition"
            title="Reset allocated points"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reset</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {attributeConfigs.map((cfg) => {
          const currentVal = attributes[cfg.key];
          const classBase = baseClassAttributes[cfg.key];
          const gearBonus = gearBonuses[cfg.key] || 0;
          const passiveBonus = passiveBonuses[cfg.key] || 0;
          const totalVal = currentVal + gearBonus + passiveBonus;
          const canDecrease = currentVal > classBase;

          return (
            <div
              key={cfg.key}
              className={`p-3.5 rounded-xl bg-[#1d2636] border ${cfg.borderColor} hover:border-[#478cbf] transition-all`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <div>
                  <h4 className={`text-sm font-bold ${cfg.color}`}>{cfg.name}</h4>
                  <p className="text-[11px] text-slate-400">{cfg.description}</p>
                </div>

                {/* Counter & Action buttons */}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onModifyAttribute(cfg.key, -1)}
                    disabled={!canDecrease}
                    className="w-7 h-7 rounded bg-[#2a374c] hover:bg-[#364761] disabled:opacity-30 disabled:hover:bg-[#2a374c] flex items-center justify-center text-slate-200 font-bold transition border border-[#3e4f6d]"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>

                  <div className="text-center min-w-[50px]">
                    <span className="text-lg font-bold font-mono text-white block leading-none">
                      {totalVal}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      base: {currentVal}
                    </span>
                  </div>

                  <button
                    onClick={() => onModifyAttribute(cfg.key, 1)}
                    disabled={availablePoints <= 0}
                    className="w-7 h-7 rounded bg-[#3272a0] hover:bg-[#478cbf] disabled:opacity-30 disabled:hover:bg-[#3272a0] flex items-center justify-center text-white font-bold transition shadow-sm border border-cyan-400/40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Bonus tag badges */}
              <div className="flex items-center gap-2 mt-2 pt-2 border-t border-slate-700/30 text-[10px] font-mono">
                <span className="text-slate-400">Class: {classBase}</span>
                {gearBonus > 0 && (
                  <span className="text-amber-300 bg-amber-950/40 px-1.5 py-0.5 rounded border border-amber-800/30">
                    +{gearBonus} Gear
                  </span>
                )}
                {passiveBonus > 0 && (
                  <span className="text-cyan-300 bg-cyan-950/40 px-1.5 py-0.5 rounded border border-cyan-800/30">
                    +{passiveBonus} Passive
                  </span>
                )}
              </div>

              {/* Impact formula note */}
              <div className="mt-1.5 text-[10px] text-slate-400 font-mono">
                {cfg.impact}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
