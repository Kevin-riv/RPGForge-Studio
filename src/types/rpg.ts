export type AttributeType = 'strength' | 'dexterity' | 'vitality' | 'intelligence' | 'wisdom' | 'agility';

export interface Attributes {
  strength: number;
  dexterity: number;
  vitality: number;
  intelligence: number;
  wisdom: number;
  agility: number;
}

export interface DerivedStats {
  maxHp: number;
  maxMp: number;
  physicalAttack: number;
  magicPower: number;
  physicalDefense: number;
  magicDefense: number;
  critChance: number;
  critMultiplier: number;
  dodgeChance: number;
  cooldownReduction: number;
  initiative: number;
  healthRegen: number;
  manaRegen: number;
}

export type ProgressionCurve = 'linear' | 'exponential' | 'quadratic';

export interface Progression {
  level: number;
  experience: number;
  experienceToNext: number;
  attributePoints: number;
  skillPoints: number;
  curve: ProgressionCurve;
}

export type SkillBranch = 'martial' | 'sorcery' | 'rogue' | 'divine';
export type SkillType = 'active' | 'passive';
export type DamageType = 'physical' | 'fire' | 'frost' | 'lightning' | 'holy' | 'void';
export type StatusEffectType = 'burning' | 'frostbite' | 'poisoned' | 'stunned' | 'shielded' | 'empowered' | 'bleeding';

export interface StatusEffect {
  type: StatusEffectType;
  duration: number; // turns remaining
  potency: number;
  name: string;
}

export interface SkillEffect {
  damageMultiplier?: number;
  healMultiplier?: number;
  damageType?: DamageType;
  statusEffect?: StatusEffectType;
  statusDuration?: number;
  statusChance?: number;
  statModifiers?: Partial<Record<keyof Attributes | keyof DerivedStats, number>>;
  descriptionOverride?: string;
}

export interface SkillNode {
  id: string;
  name: string;
  description: string;
  icon: string;
  branch: SkillBranch;
  tier: number;
  type: SkillType;
  maxRank: number;
  currentRank: number;
  position: { x: number; y: number };
  prerequisites: string[]; // parent node IDs
  requiredBranchPoints: number;
  manaCost: number;
  cooldown: number; // in turns/seconds
  currentCooldown?: number;
  effects: SkillEffect;
  gdscriptSnippet?: string;
}

export type ItemRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
export type ItemType = 'weapon' | 'armor' | 'accessory' | 'consumable' | 'material';
export type EquipmentSlot = 'head' | 'chest' | 'mainHand' | 'offHand' | 'gloves' | 'boots' | 'ring1' | 'ring2' | 'amulet';

export interface Item {
  id: string;
  name: string;
  description: string;
  icon: string;
  type: ItemType;
  rarity: ItemRarity;
  slot?: EquipmentSlot;
  levelRequirement: number;
  stats: Partial<Record<keyof Attributes | keyof DerivedStats, number>>;
  specialEffect?: string;
  value: number;
  quantity?: number;
  maxStack?: number;
  consumableAction?: {
    healHp?: number;
    restoreMp?: number;
    cleanseStatus?: boolean;
    temporaryBuff?: {
      stat: string;
      amount: number;
      turns: number;
    };
  };
}

export type EquippedGear = Record<EquipmentSlot, Item | null>;

export interface CharacterClass {
  id: string;
  name: string;
  description: string;
  icon: string;
  primaryAttribute: AttributeType;
  baseAttributes: Attributes;
  classPerk: string;
}

export interface EnemySkill {
  id: string;
  name: string;
  damageMultiplier: number;
  damageType: DamageType;
  statusEffect?: StatusEffectType;
  statusChance?: number;
  cooldown: number;
  currentCooldown?: number;
  description: string;
}

export type CombatEntity = Enemy;

export interface Enemy {
  id: string;
  name: string;
  title: string;
  avatar: string;
  level: number;
  maxHp: number;
  currentHp: number;
  maxMp: number;
  currentMp: number;
  physicalAttack: number;
  magicPower: number;
  physicalDefense: number;
  magicDefense: number;
  speed: number;
  critChance: number;
  experienceReward: number;
  goldReward: number;
  skills: EnemySkill[];
  statusEffects: StatusEffect[];
}

export interface CombatLogEntry {
  id: string;
  timestamp: string;
  actor: 'player' | 'enemy' | 'system';
  actorName: string;
  targetName?: string;
  action: 'attack' | 'skill' | 'item' | 'status' | 'defeat' | 'dodge' | 'level_up';
  text: string;
  damage?: number;
  isCrit?: boolean;
  damageType?: DamageType;
  isHeal?: boolean;
}

export interface CombatState {
  inCombat: boolean;
  turn: number;
  activeEntity: 'player' | 'enemy';
  playerHp: number;
  playerMp: number;
  playerStatusEffects: StatusEffect[];
  selectedEnemy: Enemy | null;
  logs: CombatLogEntry[];
  result: 'ongoing' | 'victory' | 'defeat' | null;
}

export interface RPGForgeState {
  characterName: string;
  characterClass: CharacterClass;
  attributes: Attributes;
  progression: Progression;
  equipment: EquippedGear;
  inventory: Item[];
  gold: number;
  skillNodes: SkillNode[];
  activeTab: 'foundry' | 'skin-studio' | 'character' | 'skills' | 'inventory' | 'combat' | 'forge' | 'godot' | 'sandbox' | 'resources';
}
