import React from 'react';
import { Attributes, AttributeType, EquippedGear, SkillNode } from '../../types/rpg';
import { calculateGearBonuses, calculatePassiveSkillBonuses } from '../../services/statCalculator';
import { Plus, Minus, RotateCcw } from 'lucide-react';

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
  }[] = [
    {
      key: 'strength',
      name: 'Strength (STR)',
      description: 'Physical prowess, muscle density, and weapon swinging force.',
      impact: '+3.2 Phys Attack, +4 Max HP, +0.6 Phys Defense per point',
      color: 'text-[#D4B68C]',
      borderColor: 'border-[#323840]',
    },
    {
      key: 'dexterity',
      name: 'Dexterity (DEX)',
      description: 'Hand-eye coordination, precision striking, and critical finesse.',
      impact: '+0.4% Crit Chance, +0.6% Crit Damage, +1.1 Phys Attack',
      color: 'text-[#E0DED9]',
      borderColor: 'border-[#323840]',
    },
    {
      key: 'vitality',
      name: 'Vitality (VIT)',
      description: 'Constitutional endurance, blood volume, and natural armor.',
      impact: '+15 Max HP, +1.8 Phys Defense, +0.2 HP/turn regen',
      color: 'text-[#D4B68C]',
      borderColor: 'border-[#323840]',
    },
    {
      key: 'intelligence',
      name: 'Intelligence (INT)',
      description: 'Arcane scholarship, runic mastery, and destructive spell energy.',
      impact: '+3.5 Magic Power, +12 Max MP, +0.9 Magic Defense',
      color: 'text-[#E0DED9]',
      borderColor: 'border-[#323840]',
    },
    {
      key: 'wisdom',
      name: 'Wisdom (WIS)',
      description: 'Spiritual equilibrium, mental stamina, and elemental wards.',
      impact: '+1.5 Magic Power, +1.8 Magic Defense, +0.3% CDR, +0.25 MP regen',
      color: 'text-[#B29670]',
      borderColor: 'border-[#323840]',
    },
    {
      key: 'agility',
      name: 'Agility (AGI)',
      description: 'Kinetic reflexes, evasion speed, and combat initiative.',
      impact: '+0.35% Dodge, +2.2 Turn Initiative, +0.1% CDR, +0.2% Crit',
      color: 'text-[#B29670]',
      borderColor: 'border-[#323840]',
    },
  ];

  return (
    <div className="panel-gradient rounded-2xl border border-[#323840] p-5 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-[#323840]">
        <div>
          <h3 className="text-base font-bold text-[#E0DED9] flex items-center gap-2">
            <span>Primary Attributes</span>
          </h3>
          <p className="text-xs text-[#969BA1] font-mono">
            Invest character attribute points to customize your build
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-[#0d0e11] px-3 py-1.5 rounded-lg border border-[#323840]">
            <span className="text-xs text-[#969BA1] font-medium">Unallocated Points:</span>
            <span
              className={`text-sm font-mono font-bold px-2 py-0.5 rounded ${
                availablePoints > 0
                  ? 'bg-[#1d2126] text-[#B29670] border border-[#B29670]/60 animate-pulse'
                  : 'bg-[#141619] text-[#969BA1]'
              }`}
            >
              {availablePoints}
            </span>
          </div>

          <button
            onClick={onResetAttributes}
            className="flex items-center gap-1.5 text-xs text-[#969BA1] hover:text-[#E0DED9] bg-[#1d2126] hover:bg-[#26292d] px-3 py-1.5 rounded-lg border border-[#323840] transition"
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
              className={`p-3.5 rounded-xl bg-[#141619] border ${cfg.borderColor} hover:border-[#B29670] transition-all`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <div>
                  <h4 className={`text-sm font-bold ${cfg.color}`}>{cfg.name}</h4>
                  <p className="text-[11px] text-[#969BA1]">{cfg.description}</p>
                </div>

                {/* Counter & Action buttons */}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onModifyAttribute(cfg.key, -1)}
                    disabled={!canDecrease}
                    className="w-7 h-7 rounded bg-[#1d2126] hover:bg-[#26292d] disabled:opacity-35 disabled:hover:bg-[#1d2126] flex items-center justify-center text-[#E0DED9] font-bold transition border border-[#323840]"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>

                  <div className="text-center min-w-[50px]">
                    <span className="text-lg font-bold font-mono text-[#E0DED9] block leading-none">
                      {totalVal}
                    </span>
                    <span className="text-[10px] font-mono text-[#969BA1]">
                      base: {currentVal}
                    </span>
                  </div>

                  <button
                    onClick={() => onModifyAttribute(cfg.key, 1)}
                    disabled={availablePoints <= 0}
                    className="w-7 h-7 rounded bg-[#26292d] hover:bg-[#323840] disabled:opacity-35 disabled:hover:bg-[#26292d] flex items-center justify-center text-[#E0DED9] font-bold transition shadow-sm border border-[#B29670]/60"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#B29670]" />
                  </button>
                </div>
              </div>

              {/* Bonus tag badges */}
              <div className="flex items-center gap-2 mt-2 pt-2 border-t border-[#323840] text-[10px] font-mono">
                <span className="text-[#969BA1]">Class: {classBase}</span>
                {gearBonus > 0 && (
                  <span className="text-amber-300 bg-[#1d2126] px-1.5 py-0.5 rounded border border-[#323840]">
                    +{gearBonus} Gear
                  </span>
                )}
                {passiveBonus > 0 && (
                  <span className="text-[#B29670] bg-[#1d2126] px-1.5 py-0.5 rounded border border-[#323840]">
                    +{passiveBonus} Passive
                  </span>
                )}
              </div>

              {/* Impact formula note */}
              <div className="mt-1.5 text-[10px] text-[#969BA1] font-mono">
                {cfg.impact}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
