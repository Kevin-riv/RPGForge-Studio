import React, { useEffect, useState } from 'react';
import { EquipmentPaperdoll } from './EquipmentPaperdoll';
import { InventoryGrid } from './InventoryGrid';
import { EquipmentSlot, Item, RPGForgeState } from '../../types/rpg';
import { Info, X } from 'lucide-react';

interface InventoryViewProps {
  state: RPGForgeState;
  onUpdateState: (updater: (prev: RPGForgeState) => RPGForgeState) => void;
  onOpenForge: () => void;
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  state,
  onUpdateState,
  onOpenForge,
}) => {
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleUnequip = (slot: EquipmentSlot) => {
    onUpdateState((prev) => {
      const itemToUnequip = prev.equipment[slot];
      if (!itemToUnequip) return prev;

      return {
        ...prev,
        equipment: {
          ...prev.equipment,
          [slot]: null,
        },
        inventory: [...prev.inventory, itemToUnequip],
      };
    });
  };

  const handleEquipItem = (item: Item) => {
    if (!item.slot) return;
    if (state.progression.level < item.levelRequirement) {
      setNotice(`Requires Level ${item.levelRequirement} to equip ${item.name}.`);
      return;
    }
    const targetSlot = item.slot;

    onUpdateState((prev) => {
      if (prev.progression.level < item.levelRequirement) return prev;
      const previouslyEquipped = prev.equipment[targetSlot];
      const nextInventory = prev.inventory.filter((i) => i.id !== item.id);
      if (previouslyEquipped) {
        nextInventory.push(previouslyEquipped);
      }

      return {
        ...prev,
        equipment: {
          ...prev.equipment,
          [targetSlot]: item,
        },
        inventory: nextInventory,
      };
    });
  };

  const handleUseItem = (item: Item) => {
    const effects: string[] = [];
    if (item.consumableAction?.healHp) effects.push(`+${item.consumableAction.healHp} HP`);
    if (item.consumableAction?.restoreMp) effects.push(`+${item.consumableAction.restoreMp} MP`);
    setNotice(
      `Consumed [${item.name}]${effects.length ? ` (${effects.join(', ')})` : ''} — Tip: use potions in Combat Arena for active battle healing.`
    );

    onUpdateState((prev) => {
      let nextInventory = [...prev.inventory];
      const targetIndex = nextInventory.findIndex((i) => i.id === item.id);

      if (targetIndex >= 0) {
        const target = nextInventory[targetIndex];
        if (target.quantity && target.quantity > 1) {
          nextInventory[targetIndex] = { ...target, quantity: target.quantity - 1 };
        } else {
          nextInventory = nextInventory.filter((_, idx) => idx !== targetIndex);
        }
      }

      return {
        ...prev,
        inventory: nextInventory,
      };
    });
  };

  const handleSellItem = (item: Item) => {
    onUpdateState((prev) => {
      const salePrice = item.value || 10;
      let nextInventory = [...prev.inventory];
      const targetIndex = nextInventory.findIndex((i) => i.id === item.id);

      if (targetIndex >= 0) {
        const target = nextInventory[targetIndex];
        if (target.quantity && target.quantity > 1) {
          nextInventory[targetIndex] = { ...target, quantity: target.quantity - 1 };
        } else {
          nextInventory = nextInventory.filter((_, idx) => idx !== targetIndex);
        }
      }

      return {
        ...prev,
        inventory: nextInventory,
        gold: prev.gold + salePrice,
      };
    });
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#1d2126] border border-[#B29670]/60 text-xs font-mono text-[#E0DED9] shadow-lg">
          <span className="flex items-center gap-2">
            <Info className="w-4 h-4 text-[#B29670] shrink-0" />
            <span>{notice}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[#969BA1] hover:text-white cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5">
          <EquipmentPaperdoll
            equipment={state.equipment}
            characterLevel={state.progression.level}
            onUnequip={handleUnequip}
          />
        </div>

        <div className="lg:col-span-7">
          <InventoryGrid
            inventory={state.inventory}
            characterLevel={state.progression.level}
            onEquipItem={handleEquipItem}
            onUseItem={handleUseItem}
            onSellItem={handleSellItem}
            onOpenForge={onOpenForge}
          />
        </div>
      </div>
    </div>
  );
};
