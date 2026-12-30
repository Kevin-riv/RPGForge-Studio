import React from 'react';
import { 
  Sparkles, 
  Palette,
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
    { id: 'skin-studio' as const, label: 'Skin Studio', icon: Palette },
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
    <nav className="header-gradient border-b border-[#323840] px-3 sm:px-6 sticky top-16 z-30 shadow-sm">
      <div className="max-w-7xl mx-auto flex items-center gap-1.5 overflow-x-auto py-2.5 scrollbar-none [-webkit-overflow-scrolling:touch]">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium whitespace-nowrap transition-all shrink-0 ${
                isActive
                  ? 'bg-[#1d2126] text-[#E0DED9] border border-[#B29670]/60 shadow-md ring-1 ring-[#B29670]/30'
                  : 'text-[#969BA1] hover:text-[#E0DED9] hover:bg-[#191b1e] border border-transparent'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-[#B29670]' : 'text-[#969BA1]'}`} />
              <span>{tab.label}</span>
              {tab.badge && (
                <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-[#26292d] text-[#B29670] border border-[#323840]">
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
