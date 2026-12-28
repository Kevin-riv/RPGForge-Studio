import { Attributes, DerivedStats, EquippedGear, Item, Progression, ProgressionCurve, SkillNode } from '../types/rpg';

/**
 * Calculates XP required to reach the next level based on curve formula
 */
export function calculateXpRequired(level: number, curve: ProgressionCurve): number {
  const base = 100;
  switch (curve) {
    case 'linear':
      return base * level * 1.5;
    case 'exponential':
      return Math.round(base * Math.pow(1.22, level - 1));
    case 'quadratic':
    default:
      return Math.round(base * Math.pow(level, 1.8) + 50 * level);
  }
}

/**
 * Calculates sum of stats granted by equipped gear
 */
export function calculateGearBonuses(equipment: EquippedGear): Partial<Record<keyof Attributes | keyof DerivedStats, number>> {
  const bonuses: Record<string, number> = {};

  (Object.values(equipment) as (Item | null)[]).forEach((item) => {
    if (!item || !item.stats) return;
    Object.entries(item.stats).forEach(([stat, val]) => {
      bonuses[stat] = (bonuses[stat] || 0) + (val || 0);
    });
  });

  return bonuses;
}

/**
 * Calculates passive bonuses from unlocked skill tree nodes
 */
export function calculatePassiveSkillBonuses(skillNodes: SkillNode[]): Partial<Record<keyof Attributes | keyof DerivedStats, number>> {
  const bonuses: Record<string, number> = {};

  skillNodes.forEach((node) => {
    if (node.type === 'passive' && node.currentRank > 0 && node.effects.statModifiers) {
      Object.entries(node.effects.statModifiers).forEach(([stat, val]) => {
        const totalMod = (val || 0) * node.currentRank;
        bonuses[stat] = (bonuses[stat] || 0) + totalMod;
      });
    }
  });

  return bonuses;
}

/**
 * Computes full final attributes and derived combat statistics
 */
export function calculateTotalStats(
  baseAttributes: Attributes,
  equipment: EquippedGear,
  skillNodes: SkillNode[]
): { finalAttributes: Attributes; derivedStats: DerivedStats } {
  const gearBonuses = calculateGearBonuses(equipment);
  const passiveBonuses = calculatePassiveSkillBonuses(skillNodes);

  // Combine primary attributes
  const finalAttributes: Attributes = {
    strength: Math.max(1, baseAttributes.strength + (gearBonuses.strength || 0) + (passiveBonuses.strength || 0)),
    dexterity: Math.max(1, baseAttributes.dexterity + (gearBonuses.dexterity || 0) + (passiveBonuses.dexterity || 0)),
    vitality: Math.max(1, baseAttributes.vitality + (gearBonuses.vitality || 0) + (passiveBonuses.vitality || 0)),
    intelligence: Math.max(1, baseAttributes.intelligence + (gearBonuses.intelligence || 0) + (passiveBonuses.intelligence || 0)),
    wisdom: Math.max(1, baseAttributes.wisdom + (gearBonuses.wisdom || 0) + (passiveBonuses.wisdom || 0)),
    agility: Math.max(1, baseAttributes.agility + (gearBonuses.agility || 0) + (passiveBonuses.agility || 0)),
  };

  // Base derived calculations inspired by Godot 4 RPGForge engine
  const baseHp = 120 + finalAttributes.vitality * 15 + finalAttributes.strength * 4;
  const baseMp = 60 + finalAttributes.intelligence * 12 + finalAttributes.wisdom * 6;
  const basePhysAtk = 15 + finalAttributes.strength * 3.2 + finalAttributes.dexterity * 1.1;
  const baseMagicAtk = 12 + finalAttributes.intelligence * 3.5 + finalAttributes.wisdom * 1.5;
  const basePhysDef = finalAttributes.vitality * 1.8 + finalAttributes.strength * 0.6;
  const baseMagicDef = finalAttributes.wisdom * 1.8 + finalAttributes.intelligence * 0.9;
  
  // Percentages and secondary metrics
  const rawCrit = 5 + finalAttributes.dexterity * 0.4 + finalAttributes.agility * 0.2;
  const rawCritMult = 1.5 + (finalAttributes.dexterity * 0.006);
  const rawDodge = finalAttributes.agility * 0.35 + finalAttributes.dexterity * 0.15;
  const rawCdr = finalAttributes.wisdom * 0.3 + finalAttributes.agility * 0.1;

  const derivedStats: DerivedStats = {
    maxHp: Math.round(baseHp + (gearBonuses.maxHp || 0) + (passiveBonuses.maxHp || 0)),
    maxMp: Math.round(baseMp + (gearBonuses.maxMp || 0) + (passiveBonuses.maxMp || 0)),
    physicalAttack: Math.round(basePhysAtk + (gearBonuses.physicalAttack || 0) + (passiveBonuses.physicalAttack || 0)),
    magicPower: Math.round(baseMagicAtk + (gearBonuses.magicPower || 0) + (passiveBonuses.magicPower || 0)),
    physicalDefense: Math.round(basePhysDef + (gearBonuses.physicalDefense || 0) + (passiveBonuses.physicalDefense || 0)),
    magicDefense: Math.round(baseMagicDef + (gearBonuses.magicDefense || 0) + (passiveBonuses.magicDefense || 0)),
    critChance: Math.min(80, Math.round((rawCrit + (gearBonuses.critChance || 0) + (passiveBonuses.critChance || 0)) * 10) / 10),
    critMultiplier: Math.round((rawCritMult + (gearBonuses.critMultiplier || 0) + (passiveBonuses.critMultiplier || 0)) * 100) / 100,
    dodgeChance: Math.min(50, Math.round((rawDodge + (gearBonuses.dodgeChance || 0) + (passiveBonuses.dodgeChance || 0)) * 10) / 10),
    cooldownReduction: Math.min(45, Math.round((rawCdr + (gearBonuses.cooldownReduction || 0) + (passiveBonuses.cooldownReduction || 0)) * 10) / 10),
    initiative: Math.round(10 + finalAttributes.agility * 2.2 + finalAttributes.dexterity * 1.2 + (gearBonuses.initiative || 0)),
    healthRegen: Math.round((1.5 + finalAttributes.vitality * 0.2 + (gearBonuses.healthRegen || 0)) * 10) / 10,
    manaRegen: Math.round((2.0 + finalAttributes.wisdom * 0.25 + (gearBonuses.manaRegen || 0)) * 10) / 10,
  };

  return { finalAttributes, derivedStats };
}

/**
 * Calculates armor damage mitigation percentage for combat log & engine
 * formula: mitigation = defense / (defense + 150)
 */
export function calculateDamageMitigation(defense: number): number {
  return defense / (defense + 150);
}
