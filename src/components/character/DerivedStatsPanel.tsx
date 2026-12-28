import React from 'react';
import { DerivedStats } from '../../types/rpg';
import {
  Heart,
  Zap,
  Sword,
  Sparkles,
  Shield,
  ShieldCheck,
  Target,
  Crosshair,
  Wind,
  Clock,
  Gauge,
  Activity,
  Droplet,
} from 'lucide-react';

interface DerivedStatsPanelProps {
  stats: DerivedStats;
}

export const DerivedStatsPanel: React.FC<DerivedStatsPanelProps> = ({ stats }) => {
  const statCards = [
    {
      label: 'Max Health',
      value: stats.maxHp,
      unit: 'HP',
      formula: '120 + (Vitality × 15) + (Strength × 4) + Gear',
      icon: Heart,
      color: 'text-rose-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Max Mana',
      value: stats.maxMp,
      unit: 'MP',
      formula: '60 + (Intelligence × 12) + (Wisdom × 6) + Gear',
      icon: Zap,
      color: 'text-sky-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Physical Attack',
      value: stats.physicalAttack,
      unit: 'DMG',
      formula: '15 + (Strength × 3.2) + (Dexterity × 1.1) + Weapon',
      icon: Sword,
      color: 'text-[#D4B68C]',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Magic Power',
      value: stats.magicPower,
      unit: 'PWR',
      formula: '12 + (Intelligence × 3.5) + (Wisdom × 1.5) + Catalyst',
      icon: Sparkles,
      color: 'text-purple-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Physical Defense',
      value: stats.physicalDefense,
      unit: 'DEF',
      formula: '(Vitality × 1.8) + (Strength × 0.6) + Armor',
      icon: Shield,
      color: 'text-blue-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Magic Defense',
      value: stats.magicDefense,
      unit: 'RES',
      formula: '(Wisdom × 1.8) + (Intelligence × 0.9) + Wards',
      icon: ShieldCheck,
      color: 'text-cyan-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Critical Chance',
      value: `${stats.critChance}%`,
      unit: '',
      formula: '5% + (Dexterity × 0.4%) + (Agility × 0.2%)',
      icon: Target,
      color: 'text-emerald-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Critical Multiplier',
      value: `${Math.round(stats.critMultiplier * 100)}%`,
      unit: '',
      formula: '150% + (Dexterity × 0.6%)',
      icon: Crosshair,
      color: 'text-orange-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Dodge Chance',
      value: `${stats.dodgeChance}%`,
      unit: '',
      formula: '(Agility × 0.35%) + (Dexterity × 0.15%)',
      icon: Wind,
      color: 'text-teal-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Cooldown Reduction',
      value: `${stats.cooldownReduction}%`,
      unit: 'CDR',
      formula: '(Wisdom × 0.3%) + (Agility × 0.1%) [Max 45%]',
      icon: Clock,
      color: 'text-indigo-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Combat Initiative',
      value: stats.initiative,
      unit: 'INIT',
      formula: '10 + (Agility × 2.2) + (Dexterity × 1.2)',
      icon: Gauge,
      color: 'text-[#B29670]',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Health Regeneration',
      value: `${stats.healthRegen}/t`,
      unit: '',
      formula: '1.5 + (Vitality × 0.2) HP per turn',
      icon: Activity,
      color: 'text-green-400',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
    {
      label: 'Mana Regeneration',
      value: `${stats.manaRegen}/t`,
      unit: '',
      formula: '2.0 + (Wisdom × 0.25) MP per turn',
      icon: Droplet,
      color: 'text-sky-300',
      bgColor: 'bg-[#141619] border-[#323840]',
    },
  ];

  return (
    <div className="panel-gradient rounded-2xl border border-[#323840] p-5 shadow-xl">
      <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#323840]">
        <div>
          <h3 className="text-base font-bold text-[#E0DED9] flex items-center gap-2">
            <span>Derived Combat Statistics</span>
          </h3>
          <p className="text-xs text-[#969BA1] font-mono">
            Automatically recalculated from Primary Attributes, Equipped Gear, and Skill Passives
          </p>
        </div>
        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#1d2126] text-[#B29670] border border-[#323840]">
          Godot 4 Formulas Active
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {statCards.map((stat, i) => {
          const Icon = stat.icon;
          return (
            <div
              key={i}
              className={`p-3 rounded-xl border ${stat.bgColor} flex flex-col justify-between group hover:border-[#B29670] transition-all relative overflow-hidden`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-medium text-[#969BA1] truncate">
                  {stat.label}
                </span>
                <Icon className={`w-3.5 h-3.5 ${stat.color}`} />
              </div>

              <div className="flex items-baseline gap-1">
                <span className={`text-xl font-bold font-mono ${stat.color}`}>
                  {stat.value}
                </span>
                {stat.unit && (
                  <span className="text-[10px] font-mono text-[#969BA1] uppercase">
                    {stat.unit}
                  </span>
                )}
              </div>

              <div className="mt-2 text-[10px] text-[#969BA1] font-mono border-t border-[#323840] pt-1.5 truncate group-hover:text-[#E0DED9]">
                {stat.formula}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
