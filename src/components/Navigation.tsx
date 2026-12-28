import React from 'react';
import { 
  Sparkles, 
  User, 
  GitFork, 
  Backpack, 
  Swords, 
  Hammer, 
  Code2, 
  Gamepad2, 
  BookOpen 
} from 'lucide-react';
import { RPGForgeState } from '../types/rpg';

interface NavigationProps {
  activeTab: RPGForgeState['activeTab'];
  onTabChange: (tab: RPGForgeState['activeTab']) => void;
  unspentAttributePoints: number;
  unspentSkillPoints: number;
  inventoryCount: number;
}

export const Navigation: React.FC<NavigationProps> = ({
  activeTab,
  onTabChange,
  unspentAttributePoints,
  unspentSkillPoints,
  inventoryCount,
}) => {
  const tabs = [
    { id: 'foundry' as const, label: 'Character Foundry', icon: Sparkles },
    { id: 'character' as const, label: 'Attributes & Stats', icon: User, badge: unspentAttributePoints > 0 ? `+${unspentAttributePoints}` : null },
    { id: 'skills' as const, label: 'Skill Tree', icon: GitFork, badge: unspentSkillPoints > 0 ? `${unspentSkillPoints}` : null },
    { id: 'inventory' as const, label: 'Inventory & Gear', icon: Backpack },
    { id: 'combat' as const, label: 'Combat Arena', icon: Swords },
    { id: 'forge' as const, label: 'Item Forge', icon: Hammer },
    { id: 'godot' as const, label: 'Godot Export', icon: Code2 },
    { id: 'sandbox' as const, label: '3D Sandbox', icon: Gamepad2 },
    { id: 'resources' as const, label: 'Docs & Roadmap', icon: BookOpen },
  ];

  return (
    <nav className="bg-[#151817] border-b border-[#393d35] px-4">
      <div className="max-w-7xl mx-auto flex items-center gap-1 overflow-x-auto py-2 no-scrollbar">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-all ${
                isActive
                  ? 'bg-[#292e28] text-[#f4ecd8] border border-[#c5ab7c]/60 shadow-sm'
                  : 'text-[#a7ab9e] hover:text-[#e5dfd1] hover:bg-[#1d211e] border border-transparent'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-[#c5ab7c]' : 'text-[#a7ab9e]'}`} />
              <span>{tab.label}</span>
              {tab.badge && (
                <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-[#333830] text-[#c5ab7c]">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
};
