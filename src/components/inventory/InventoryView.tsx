import React from 'react';
import { EquipmentPaperdoll } from './EquipmentPaperdoll';
import { InventoryGrid } from './InventoryGrid';
import { EquipmentSlot, Item, RPGForgeState } from '../../types/rpg';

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
    const targetSlot = item.slot;

    onUpdateState((prev) => {
      const previouslyEquipped = prev.equipment[targetSlot];
      // remove this item instance from inventory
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
    onUpdateState((prev) => {
      // decrement or remove consumable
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
  );
};
