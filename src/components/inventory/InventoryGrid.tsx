import React, { useState } from 'react';
import { Item, ItemRarity, ItemType } from '../../types/rpg';
import { getRarityBorderColor, ItemTooltip } from './ItemTooltip';
import { Search, Filter, Coins, Check, Trash2, Sparkles } from 'lucide-react';

interface InventoryGridProps {
  inventory: Item[];
  characterLevel: number;
  onEquipItem: (item: Item) => void;
  onUseItem: (item: Item) => void;
  onSellItem: (item: Item) => void;
  onOpenForge: () => void;
}

export const InventoryGrid: React.FC<InventoryGridProps> = ({
  inventory,
  characterLevel,
  onEquipItem,
  onUseItem,
  onSellItem,
  onOpenForge,
}) => {
  const [filterType, setFilterType] = useState<ItemType | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'rarity' | 'value' | 'name'>('rarity');
  const [hoveredItem, setHoveredItem] = useState<{ item: Item; x: number; y: number } | null>(null);

  const rarityRank: Record<ItemRarity, number> = {
    mythic: 6,
    legendary: 5,
    epic: 4,
    rare: 3,
    uncommon: 2,
    common: 1,
  };

  const filteredItems = inventory
    .filter((item) => {
      if (filterType !== 'all' && item.type !== filterType) return false;
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        return (
          item.name.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query)
        );
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'rarity') {
        return rarityRank[b.rarity] - rarityRank[a.rarity];
      }
      if (sortBy === 'value') {
        return b.value - a.value;
      }
      return a.name.localeCompare(b.name);
    });

  return (
    <div className="bg-[#18202d] rounded-2xl border border-[#2b374a] p-5 shadow-lg flex flex-col justify-between">
      {/* Header & Controls */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-[#2b374a]">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <span>Inventory Bag</span>
            </h3>
            <p className="text-xs text-slate-400 font-mono">
              Slots occupied: {inventory.length} / 32
            </p>
          </div>

          <button
            onClick={onOpenForge}
            className="flex items-center gap-1.5 text-xs font-semibold bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white px-3 py-1.5 rounded-lg shadow transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Forge Custom Item</span>
          </button>
        </div>

        {/* Filter and Search Bar */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search items..."
              className="w-full bg-[#12161f] text-xs text-white pl-8 pr-3 py-1.5 rounded-lg border border-[#2b374a] focus:outline-none focus:ring-1 focus:ring-cyan-500 font-mono"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {(['all', 'weapon', 'armor', 'accessory', 'consumable'] as (ItemType | 'all')[]).map(
              (type) => (
                <button
                  key={type}
                  onClick={() => setFilterType(type)}
                  className={`text-[11px] font-mono px-2.5 py-1 rounded-md capitalize transition ${
                    filterType === type
                      ? 'bg-cyan-900/60 text-cyan-300 font-bold border border-cyan-600/40'
                      : 'text-slate-400 hover:text-slate-200 bg-[#212c3d]'
                  }`}
                >
                  {type}
                </button>
              )
            )}
          </div>
        </div>

        {/* Item Grid */}
        {filteredItems.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-xs font-mono border-2 border-dashed border-[#242e3d] rounded-xl my-4">
            No items matching your filter in inventory
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[460px] overflow-y-auto pr-1">
            {filteredItems.map((item) => {
              const isEquippable = item.type !== 'consumable' && Boolean(item.slot);
              const isConsumable = item.type === 'consumable';
              const canEquip = isEquippable && characterLevel >= item.levelRequirement;

              return (
                <div
                  key={item.id}
                  onMouseEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHoveredItem({ item, x: rect.left - 280, y: rect.top });
                  }}
                  onMouseLeave={() => setHoveredItem(null)}
                  className={`p-3 rounded-xl bg-[#1d2636] border-2 ${getRarityBorderColor(
                    item.rarity
                  )} flex flex-col justify-between hover:scale-[1.01] hover:bg-[#253246] transition-all`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-[#141a24] flex items-center justify-center text-lg">
                        {item.type === 'weapon' && '⚔️'}
                        {item.type === 'armor' && '🛡️'}
                        {item.type === 'accessory' && '💍'}
                        {item.type === 'consumable' && '🧪'}
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-slate-200 line-clamp-1">
                          {item.name}
                        </h4>
                        <span className="text-[10px] font-mono text-slate-400 capitalize">
                          {item.rarity} {item.slot || item.type}
                        </span>
                      </div>
                    </div>

                    {item.quantity && item.quantity > 1 && (
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#2b374a] text-slate-200">
                        x{item.quantity}
                      </span>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#2b374a]/60">
                    <span className="text-[10px] font-mono text-amber-300 flex items-center gap-0.5">
                      <Coins className="w-2.5 h-2.5 text-amber-400" />
                      {item.value}g
                    </span>

                    <div className="flex items-center gap-1.5">
                      {isEquippable && (
                        <button
                          onClick={() => onEquipItem(item)}
                          disabled={!canEquip}
                          className="text-[10px] font-semibold bg-[#3272a0] hover:bg-[#478cbf] disabled:opacity-40 disabled:hover:bg-[#3272a0] text-white px-2 py-0.5 rounded transition font-mono"
                        >
                          Equip
                        </button>
                      )}

                      {isConsumable && (
                        <button
                          onClick={() => onUseItem(item)}
                          className="text-[10px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white px-2 py-0.5 rounded transition font-mono"
                        >
                          Use
                        </button>
                      )}

                      <button
                        onClick={() => onSellItem(item)}
                        className="text-[10px] text-slate-400 hover:text-amber-300 hover:bg-[#2b374a] p-1 rounded transition"
                        title={`Sell for ${item.value} gold`}
                      >
                        Sell
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating item tooltip */}
      {hoveredItem && (
        <div
          className="fixed z-50 pointer-events-none"
          style={{ top: hoveredItem.y, left: hoveredItem.x }}
        >
          <ItemTooltip item={hoveredItem.item} characterLevel={characterLevel} />
        </div>
      )}
    </div>
  );
};
