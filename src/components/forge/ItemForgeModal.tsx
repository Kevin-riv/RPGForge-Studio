import React, { useState } from 'react';
import { EquipmentSlot, Item, ItemRarity, ItemType } from '../../types/rpg';
import { getRarityBorderColor, getRarityBgBadge } from '../inventory/ItemTooltip';
import { X, Hammer, Sparkles, Plus, Trash2, Check } from 'lucide-react';

interface ItemForgeModalProps {
  onClose: () => void;
  onAddItem: (item: Item) => void;
}

export const ItemForgeModal: React.FC<ItemForgeModalProps> = ({
  onClose,
  onAddItem,
}) => {
  const [name, setName] = useState('Blade of the Astral Phoenix');
  const [description, setDescription] = useState('A radiant broadsword infused with starlight and mythical solar feathers.');
  const [type, setType] = useState<ItemType>('weapon');
  const [rarity, setRarity] = useState<ItemRarity>('legendary');
  const [slot, setSlot] = useState<EquipmentSlot>('mainHand');
  const [levelReq, setLevelReq] = useState(5);
  const [specialEffect, setSpecialEffect] = useState('Attacks ignite enemies, dealing +25% burn damage.');
  const [value, setValue] = useState(1500);

  // Custom stat bonuses
  const [stats, setStats] = useState<Record<string, number>>({
    physicalAttack: 45,
    strength: 12,
    critChance: 10,
  });

  const availableStats = [
    'physicalAttack',
    'magicPower',
    'physicalDefense',
    'magicDefense',
    'strength',
    'dexterity',
    'vitality',
    'intelligence',
    'wisdom',
    'agility',
    'maxHp',
    'maxMp',
    'critChance',
    'critMultiplier',
    'dodgeChance',
    'cooldownReduction',
  ];

  const handleStatChange = (stat: string, val: number) => {
    setStats((prev) => ({
      ...prev,
      [stat]: val,
    }));
  };

  const handleAddStat = (stat: string) => {
    if (!(stat in stats)) {
      setStats((prev) => ({ ...prev, [stat]: 10 }));
    }
  };

  const handleRemoveStat = (stat: string) => {
    setStats((prev) => {
      const copy = { ...prev };
      delete copy[stat];
      return copy;
    });
  };

  const handleForge = () => {
    if (!name.trim()) return;

    const newItem: Item = {
      id: `custom_${Date.now()}`,
      name: name.trim(),
      description: description.trim(),
      icon: type === 'weapon' ? 'Sword' : type === 'armor' ? 'Shield' : 'Sparkles',
      type,
      rarity,
      slot: type === 'consumable' ? undefined : slot,
      levelRequirement: levelReq,
      stats,
      specialEffect: specialEffect.trim() || undefined,
      value,
      quantity: type === 'consumable' ? 3 : 1,
      consumableAction:
        type === 'consumable'
          ? {
              healHp: 200,
              restoreMp: 100,
            }
          : undefined,
    };

    onAddItem(newItem);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="w-full max-w-xl bg-[#18202d] border border-[#37455d] rounded-2xl shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto relative">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#253246] transition"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 border-b border-[#2b374a] pb-3">
          <div className="w-10 h-10 rounded-xl bg-amber-950/60 border border-amber-600/50 flex items-center justify-center text-xl text-amber-400">
            <Hammer className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-white font-rpg">The Item Forge</h3>
            <p className="text-xs text-slate-400 font-mono">
              Craft custom weapons, armor, accessories, and consumables
            </p>
          </div>
        </div>

        {/* Basic Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="text-slate-300 font-semibold block mb-1 font-mono">
              Item Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-[#12161f] text-white px-3 py-2 rounded-lg border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500 font-medium"
            />
          </div>

          <div>
            <label className="text-slate-300 font-semibold block mb-1 font-mono">
              Item Rarity
            </label>
            <select
              value={rarity}
              onChange={(e) => setRarity(e.target.value as ItemRarity)}
              className="w-full bg-[#12161f] text-white px-3 py-2 rounded-lg border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500 font-mono capitalize"
            >
              {(['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'] as ItemRarity[]).map(
                (r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                )
              )}
            </select>
          </div>

          <div>
            <label className="text-slate-300 font-semibold block mb-1 font-mono">
              Category
            </label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as ItemType)}
              className="w-full bg-[#12161f] text-white px-3 py-2 rounded-lg border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500 font-mono capitalize"
            >
              {(['weapon', 'armor', 'accessory', 'consumable'] as ItemType[]).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          {type !== 'consumable' && (
            <div>
              <label className="text-slate-300 font-semibold block mb-1 font-mono">
                Equipment Slot
              </label>
              <select
                value={slot}
                onChange={(e) => setSlot(e.target.value as EquipmentSlot)}
                className="w-full bg-[#12161f] text-white px-3 py-2 rounded-lg border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500 font-mono capitalize"
              >
                {[
                  'mainHand',
                  'offHand',
                  'head',
                  'chest',
                  'gloves',
                  'boots',
                  'ring1',
                  'ring2',
                  'amulet',
                ].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="text-slate-300 font-semibold block mb-1 font-mono">
              Level Requirement
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={levelReq}
              onChange={(e) => setLevelReq(Number(e.target.value))}
              className="w-full bg-[#12161f] text-white px-3 py-2 rounded-lg border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500 font-mono"
            />
          </div>

          <div>
            <label className="text-slate-300 font-semibold block mb-1 font-mono">
              Gold Value
            </label>
            <input
              type="number"
              min={1}
              value={value}
              onChange={(e) => setValue(Number(e.target.value))}
              className="w-full bg-[#12161f] text-white px-3 py-2 rounded-lg border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500 font-mono"
            />
          </div>
        </div>

        <div>
          <label className="text-slate-300 font-semibold block mb-1 font-mono text-xs">
            Description
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            className="w-full bg-[#12161f] text-white px-3 py-2 rounded-lg border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500 text-xs"
          />
        </div>

        <div>
          <label className="text-slate-300 font-semibold block mb-1 font-mono text-xs">
            Special Perk / Passive Affix
          </label>
          <input
            type="text"
            value={specialEffect}
            onChange={(e) => setSpecialEffect(e.target.value)}
            placeholder="e.g. 10% chance to cast Chain Lightning on hit"
            className="w-full bg-[#12161f] text-white px-3 py-2 rounded-lg border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500 text-xs"
          />
        </div>

        {/* Stat Modifier Editor */}
        <div className="bg-[#12161f] p-3 rounded-xl border border-[#263142] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-300 font-mono">
              Stat Affixes
            </span>

            {/* Quick add stat dropdown */}
            <select
              onChange={(e) => {
                if (e.target.value) {
                  handleAddStat(e.target.value);
                  e.target.value = '';
                }
              }}
              defaultValue=""
              className="bg-[#1e2736] text-[11px] font-mono text-cyan-300 px-2 py-1 rounded border border-[#303f56]"
            >
              <option value="" disabled>
                + Add Stat Bonus
              </option>
              {availableStats
                .filter((s) => !(s in stats))
                .map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
            </select>
          </div>

          <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
            {Object.entries(stats).map(([stat, val]) => (
              <div
                key={stat}
                className="flex items-center justify-between bg-[#192230] px-2.5 py-1.5 rounded-lg border border-[#2a364a] text-xs font-mono"
              >
                <span className="text-slate-300 capitalize">
                  {stat.replace(/([A-Z])/g, ' $1')}
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    value={val}
                    onChange={(e) => handleStatChange(stat, Number(e.target.value))}
                    className="w-16 bg-[#12161f] text-emerald-400 font-bold px-2 py-0.5 rounded border border-slate-700 text-center"
                  />
                  <button
                    onClick={() => handleRemoveStat(stat)}
                    className="p-1 text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Forge Action */}
        <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#2b374a]">
          <button
            onClick={onClose}
            className="text-xs text-slate-400 hover:text-white px-4 py-2 rounded-lg font-mono"
          >
            Cancel
          </button>
          <button
            onClick={handleForge}
            className="flex items-center gap-2 text-xs font-bold bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white px-5 py-2.5 rounded-xl shadow-lg transition border border-amber-400/40 font-mono"
          >
            <Hammer className="w-4 h-4" />
            <span>Forge & Place in Inventory</span>
          </button>
        </div>
      </div>
    </div>
  );
};
