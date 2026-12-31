import React, { useState } from 'react';
import { EquipmentSlot, EquippedGear, Item } from '../../types/rpg';
import { getRarityBorderColor, ItemTooltip } from './ItemTooltip';
import { calculateGearBonuses } from '../../services/statCalculator';
import {
  Shield,
  Sword,
  Crown,
  Shirt,
  Footprints,
  Hand,
  CircleDot,
  Heart,
  X,
} from 'lucide-react';

interface EquipmentPaperdollProps {
  equipment: EquippedGear;
  characterLevel: number;
  onUnequip: (slot: EquipmentSlot) => void;
}

export const EquipmentPaperdoll: React.FC<EquipmentPaperdollProps> = ({
  equipment,
  characterLevel,
  onUnequip,
}) => {
  const [hoveredItem, setHoveredItem] = useState<{ item: Item; x: number; y: number } | null>(null);

  const gearBonuses = calculateGearBonuses(equipment);

  const slotConfigs: {
    slot: EquipmentSlot;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    gridPos: string;
  }[] = [
    { slot: 'head', label: 'Headgear', icon: Crown, gridPos: 'col-start-2 row-start-1' },
    { slot: 'amulet', label: 'Amulet', icon: Heart, gridPos: 'col-start-2 row-start-2' },
    { slot: 'chest', label: 'Chest Armor', icon: Shirt, gridPos: 'col-start-2 row-start-3' },
    { slot: 'mainHand', label: 'Main Hand', icon: Sword, gridPos: 'col-start-1 row-start-2' },
    { slot: 'offHand', label: 'Off-Hand', icon: Shield, gridPos: 'col-start-3 row-start-2' },
    { slot: 'gloves', label: 'Gloves', icon: Hand, gridPos: 'col-start-1 row-start-3' },
    { slot: 'ring1', label: 'Ring 1', icon: CircleDot, gridPos: 'col-start-1 row-start-4' },
    { slot: 'ring2', label: 'Ring 2', icon: CircleDot, gridPos: 'col-start-3 row-start-4' },
    { slot: 'boots', label: 'Boots', icon: Footprints, gridPos: 'col-start-2 row-start-4' },
  ];

  return (
    <div className="panel-gradient rounded-2xl border border-[#323840] p-5 shadow-xl relative flex flex-col justify-between">
      {/* Header */}
      <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#323840]">
        <div>
          <h3 className="text-base font-bold text-[#E0DED9] flex items-center gap-2">
            <span>Equipped Gear</span>
          </h3>
          <p className="text-xs text-[#969BA1] font-mono">
            Click any item to unequip back to inventory
          </p>
        </div>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#1d2126] text-[#B29670] border border-[#323840]">
          9 Paperdoll Slots
        </span>
      </div>

      {/* Interactive Paperdoll Grid */}
      <div className="grid grid-cols-3 gap-3 max-w-[340px] mx-auto py-2 my-auto">
        {slotConfigs.map(({ slot, label, icon: Icon, gridPos }) => {
          const item = equipment[slot];

          return (
            <div
              key={slot}
              className={`${gridPos} relative flex flex-col items-center justify-center`}
            >
              <div
                onMouseEnter={(e) => {
                  if (item) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const preferRight = rect.right + 10;
                    const clampedX =
                      preferRight + 280 <= window.innerWidth
                        ? preferRight
                        : Math.max(12, rect.left - 280);
                    const clampedY = Math.max(12, Math.min(rect.top, window.innerHeight - 260));
                    setHoveredItem({ item, x: clampedX, y: clampedY });
                  }
                }}
                onMouseLeave={() => setHoveredItem(null)}
                onClick={() => item && onUnequip(slot)}
                className={`w-20 h-20 rounded-xl flex flex-col items-center justify-center p-2 text-center transition-all cursor-pointer relative group ${
                  item
                    ? `bg-[#1d2126] border-2 ${getRarityBorderColor(item.rarity)} shadow-md hover:scale-105 hover:bg-[#26292d]`
                    : 'bg-[#141619] border-2 border-dashed border-[#323840] hover:border-[#B29670] hover:bg-[#1d2126]'
                }`}
              >
                {item ? (
                  <>
                    <div className="text-2xl mb-1">
                      {item.type === 'weapon' && '⚔️'}
                      {item.slot === 'head' && '👑'}
                      {item.slot === 'chest' && '🛡️'}
                      {item.slot === 'offHand' && '🛡️'}
                      {item.slot === 'gloves' && '🧤'}
                      {item.slot === 'boots' && '👢'}
                      {item.slot === 'ring1' && '💍'}
                      {item.slot === 'ring2' && '💍'}
                      {item.slot === 'amulet' && '📿'}
                    </div>
                    <span className="text-[10px] font-bold text-[#E0DED9] line-clamp-1 leading-tight">
                      {item.name}
                    </span>

                    {/* Quick unequip overlay icon */}
                    <div className="absolute inset-0 bg-rose-950/80 rounded-xl opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                      <X className="w-5 h-5 text-rose-300" />
                    </div>
                  </>
                ) : (
                  <>
                    <Icon className="w-5 h-5 text-[#969BA1] mb-1 group-hover:text-[#B29670] transition" />
                    <span className="text-[10px] text-[#969BA1] font-mono font-medium">
                      {label}
                    </span>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Equipment Stat Summary */}
      <div className="mt-4 pt-3 border-t border-[#323840] bg-[#141619] p-3 rounded-xl border border-[#323840]">
        <h4 className="text-[11px] font-bold text-[#969BA1] uppercase tracking-wider mb-2 font-mono">
          Total Gear Bonuses
        </h4>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(gearBonuses).length > 0 ? (
            Object.entries(gearBonuses).map(([stat, val]) => (
              <span
                key={stat}
                className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#1d2126] text-[#D4B68C] border border-[#323840] font-semibold"
              >
                +{val} {stat.replace(/([A-Z])/g, ' $1')}
              </span>
            ))
          ) : (
            <span className="text-[11px] text-[#969BA1] italic">No gear equipped</span>
          )}
        </div>
      </div>

      {/* Hover Floating Tooltip */}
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
