import React from 'react';
import { Item, ItemRarity } from '../../types/rpg';
import { Coins, Sparkles, AlertCircle } from 'lucide-react';

interface ItemTooltipProps {
  item: Item;
  characterLevel?: number;
}

export const getRarityBorderColor = (rarity: ItemRarity): string => {
  switch (rarity) {
    case 'mythic':
      return 'border-rose-500 shadow-rose-900/40 text-rose-400';
    case 'legendary':
      return 'border-amber-500 shadow-amber-900/40 text-amber-400';
    case 'epic':
      return 'border-purple-500 shadow-purple-900/40 text-purple-400';
    case 'rare':
      return 'border-blue-500 shadow-blue-900/40 text-blue-400';
    case 'uncommon':
      return 'border-emerald-500 shadow-emerald-900/40 text-emerald-400';
    case 'common':
    default:
      return 'border-slate-500 shadow-slate-900/40 text-slate-300';
  }
};

export const getRarityBgBadge = (rarity: ItemRarity): string => {
  switch (rarity) {
    case 'mythic':
      return 'bg-rose-950/60 text-rose-300 border-rose-700/50';
    case 'legendary':
      return 'bg-amber-950/60 text-amber-300 border-amber-700/50';
    case 'epic':
      return 'bg-purple-950/60 text-purple-300 border-purple-700/50';
    case 'rare':
      return 'bg-blue-950/60 text-blue-300 border-blue-700/50';
    case 'uncommon':
      return 'bg-emerald-950/60 text-emerald-300 border-emerald-700/50';
    case 'common':
    default:
      return 'bg-slate-800/80 text-slate-300 border-slate-600/50';
  }
};

export const ItemTooltip: React.FC<ItemTooltipProps> = ({ item, characterLevel = 1 }) => {
  const isLevelTooLow = characterLevel < item.levelRequirement;

  return (
    <div className="w-68 bg-[#171f2b] border border-[#37455d] rounded-xl p-3.5 shadow-2xl text-xs space-y-2.5 z-50 pointer-events-none">
      {/* Title & Rarity */}
      <div className="border-b border-[#2b374a] pb-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className={`font-bold font-rpg text-sm leading-tight ${getRarityBorderColor(item.rarity).split(' ')[2]}`}>
            {item.name}
          </h4>
          <span className={`text-[9px] uppercase font-mono px-1.5 py-0.5 rounded border font-semibold ${getRarityBgBadge(item.rarity)}`}>
            {item.rarity}
          </span>
        </div>
        <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono mt-1">
          <span className="capitalize">{item.type} {item.slot ? `• ${item.slot}` : ''}</span>
          <span className={isLevelTooLow ? 'text-rose-400 font-bold flex items-center gap-0.5' : 'text-slate-400'}>
            Req. Lv. {item.levelRequirement}
          </span>
        </div>
      </div>

      {/* Description */}
      <p className="text-slate-300 text-[11px] italic leading-relaxed">
        "{item.description}"
      </p>

      {/* Stats list */}
      {item.stats && Object.keys(item.stats).length > 0 && (
        <div className="space-y-1 bg-[#12161f] p-2 rounded-lg border border-[#263142]">
          {Object.entries(item.stats).map(([stat, val]) => (
            <div key={stat} className="flex items-center justify-between font-mono text-[11px]">
              <span className="text-slate-400 capitalize">{stat.replace(/([A-Z])/g, ' $1')}:</span>
              <span className="text-emerald-400 font-bold">+{val}</span>
            </div>
          ))}
        </div>
      )}

      {/* Special effect */}
      {item.specialEffect && (
        <div className="flex items-start gap-1.5 text-amber-300 bg-amber-950/30 p-2 rounded-lg border border-amber-800/40 text-[11px]">
          <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span>{item.specialEffect}</span>
        </div>
      )}

      {/* Consumable action */}
      {item.consumableAction && (
        <div className="text-[11px] text-cyan-300 bg-cyan-950/30 p-2 rounded-lg border border-cyan-800/40 font-mono">
          {item.consumableAction.healHp && <div>Restores +{item.consumableAction.healHp} Health</div>}
          {item.consumableAction.restoreMp && <div>Restores +{item.consumableAction.restoreMp} Mana</div>}
          {item.consumableAction.temporaryBuff && (
            <div>
              +{item.consumableAction.temporaryBuff.amount} {item.consumableAction.temporaryBuff.stat} for {item.consumableAction.temporaryBuff.turns} turns
            </div>
          )}
        </div>
      )}

      {/* Value */}
      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 border-t border-[#2b374a] pt-2">
        <span>Sell Value</span>
        <span className="text-amber-300 font-semibold flex items-center gap-1">
          <Coins className="w-3 h-3 text-amber-400" />
          {item.value} Gold
        </span>
      </div>
    </div>
  );
};
