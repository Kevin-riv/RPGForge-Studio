import {
  CombatLogEntry,
  CombatState,
  DamageType,
  DerivedStats,
  Enemy,
  EnemySkill,
  Item,
  RPGForgeState,
  SkillNode,
  StatusEffect,
} from '../types/rpg';
import { calculateDamageMitigation, calculateTotalStats } from './statCalculator';

export function initializeCombat(
  playerState: RPGForgeState,
  enemy: Enemy
): CombatState {
  const { derivedStats } = calculateTotalStats(
    playerState.attributes,
    playerState.equipment,
    playerState.skillNodes
  );

  return {
    inCombat: true,
    turn: 1,
    activeEntity: 'player',
    playerHp: derivedStats.maxHp,
    playerMp: derivedStats.maxMp,
    playerStatusEffects: [],
    selectedEnemy: JSON.parse(JSON.stringify(enemy)),
    result: 'ongoing',
    logs: [
      {
        id: `log_${Date.now()}_start`,
        timestamp: new Date().toLocaleTimeString(),
        actor: 'system',
        actorName: 'Combat Engine',
        action: 'attack',
        text: `Encounter initiated! ${playerState.characterName} engages ${enemy.name} (${enemy.title}).`,
      },
    ],
  };
}

/**
 * Execute player basic attack
 */
export function executePlayerAttack(
  state: CombatState,
  playerState: RPGForgeState
): { nextState: CombatState; isVictory: boolean } {
  if (!state.selectedEnemy || state.result !== 'ongoing') {
    return { nextState: state, isVictory: false };
  }

  const { derivedStats } = calculateTotalStats(
    playerState.attributes,
    playerState.equipment,
    playerState.skillNodes
  );

  const enemy = { ...state.selectedEnemy };
  const isDodged = Math.random() * 100 < (enemy.speed * 0.4);
  const logs = [...state.logs];

  if (isDodged) {
    logs.unshift({
      id: `log_${Date.now()}`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'player',
      actorName: playerState.characterName,
      targetName: enemy.name,
      action: 'dodge',
      text: `${enemy.name} evaded ${playerState.characterName}'s strike!`,
    });
  } else {
    const isCrit = Math.random() * 100 < derivedStats.critChance;
    const baseDamage = derivedStats.physicalAttack * (0.9 + Math.random() * 0.2);
    const critBonus = isCrit ? derivedStats.critMultiplier : 1.0;
    const mitigation = calculateDamageMitigation(enemy.physicalDefense);
    const finalDamage = Math.max(1, Math.round(baseDamage * critBonus * (1 - mitigation)));

    enemy.currentHp = Math.max(0, enemy.currentHp - finalDamage);

    logs.unshift({
      id: `log_${Date.now()}`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'player',
      actorName: playerState.characterName,
      targetName: enemy.name,
      action: 'attack',
      damage: finalDamage,
      isCrit,
      damageType: 'physical',
      text: `${playerState.characterName} strikes ${enemy.name} for ${finalDamage} physical damage${isCrit ? ' (CRITICAL HIT!)' : ''}.`,
    });
  }

  const isVictory = enemy.currentHp <= 0;
  if (isVictory) {
    logs.unshift({
      id: `log_${Date.now()}_win`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'system',
      actorName: 'Victory',
      action: 'defeat',
      text: `${enemy.name} was vanquished! Gained +${enemy.experienceReward} XP and +${enemy.goldReward} Gold!`,
    });
  }

  const nextState: CombatState = {
    ...state,
    selectedEnemy: enemy,
    logs,
    result: isVictory ? 'victory' : 'ongoing',
    activeEntity: isVictory ? 'player' : 'enemy',
  };

  return { nextState, isVictory };
}

/**
 * Execute player skill cast
 */
export function executePlayerSkill(
  state: CombatState,
  playerState: RPGForgeState,
  skill: SkillNode
): { nextState: CombatState; isVictory: boolean; error?: string } {
  if (!state.selectedEnemy || state.result !== 'ongoing') {
    return { nextState: state, isVictory: false };
  }

  if (state.playerMp < skill.manaCost) {
    return { nextState: state, isVictory: false, error: 'Insufficient Mana!' };
  }

  const { derivedStats } = calculateTotalStats(
    playerState.attributes,
    playerState.equipment,
    playerState.skillNodes
  );

  const enemy = { ...state.selectedEnemy };
  const logs = [...state.logs];
  let playerHp = state.playerHp;
  const playerMp = state.playerMp - skill.manaCost;

  // Healing skill check
  if (skill.effects.healMultiplier) {
    const healAmount = Math.round(derivedStats.magicPower * skill.effects.healMultiplier);
    playerHp = Math.min(derivedStats.maxHp, playerHp + healAmount);
    logs.unshift({
      id: `log_${Date.now()}`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'player',
      actorName: playerState.characterName,
      action: 'skill',
      isHeal: true,
      text: `${playerState.characterName} cast [${skill.name}], restoring +${healAmount} HP!`,
    });
  }

  // Damage skill check
  let finalDamage = 0;
  if (skill.effects.damageMultiplier) {
    const isMagic = skill.effects.damageType !== 'physical';
    const baseStat = isMagic ? derivedStats.magicPower : derivedStats.physicalAttack;
    const isCrit = Math.random() * 100 < derivedStats.critChance;
    const critBonus = isCrit ? derivedStats.critMultiplier : 1.0;
    const defense = isMagic ? enemy.magicDefense : enemy.physicalDefense;
    const mitigation = calculateDamageMitigation(defense);

    finalDamage = Math.max(1, Math.round(baseStat * skill.effects.damageMultiplier * critBonus * (1 - mitigation)));
    enemy.currentHp = Math.max(0, enemy.currentHp - finalDamage);

    logs.unshift({
      id: `log_${Date.now()}`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'player',
      actorName: playerState.characterName,
      targetName: enemy.name,
      action: 'skill',
      damage: finalDamage,
      isCrit,
      damageType: skill.effects.damageType || 'physical',
      text: `${playerState.characterName} channeled [${skill.name}] on ${enemy.name} for ${finalDamage} ${skill.effects.damageType || 'physical'} damage${isCrit ? ' (CRITICAL!)' : ''}!`,
    });
  }

  // Status effect application
  if (skill.effects.statusEffect && Math.random() < (skill.effects.statusChance || 0.5)) {
    const statusType = skill.effects.statusEffect;
    enemy.statusEffects = [
      ...enemy.statusEffects.filter((s) => s.type !== statusType),
      {
        type: statusType,
        name: statusType.toUpperCase(),
        duration: skill.effects.statusDuration || 2,
        potency: Math.round(finalDamage * 0.2),
      },
    ];
    logs.unshift({
      id: `log_${Date.now()}_status`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'system',
      actorName: 'Status Affliction',
      action: 'status',
      text: `${enemy.name} is now inflicted with [${statusType.toUpperCase()}]!`,
    });
  }

  const isVictory = enemy.currentHp <= 0;
  if (isVictory) {
    logs.unshift({
      id: `log_${Date.now()}_win`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'system',
      actorName: 'Victory',
      action: 'defeat',
      text: `${enemy.name} collapsed! Victory achieved! (+${enemy.experienceReward} XP, +${enemy.goldReward} Gold)`,
    });
  }

  const nextState: CombatState = {
    ...state,
    playerHp,
    playerMp,
    selectedEnemy: enemy,
    logs,
    result: isVictory ? 'victory' : 'ongoing',
    activeEntity: isVictory ? 'player' : 'enemy',
  };

  return { nextState, isVictory };
}

/**
 * Enemy turn logic
 */
export function executeEnemyTurn(
  state: CombatState,
  playerState: RPGForgeState
): { nextState: CombatState; isDefeat: boolean } {
  if (!state.selectedEnemy || state.result !== 'ongoing') {
    return { nextState: state, isDefeat: false };
  }

  const enemy = { ...state.selectedEnemy };
  const logs = [...state.logs];
  let playerHp = state.playerHp;

  // Check if enemy is stunned
  const stun = enemy.statusEffects.find((s) => s.type === 'stunned');
  if (stun) {
    logs.unshift({
      id: `log_${Date.now()}_stun`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'enemy',
      actorName: enemy.name,
      action: 'status',
      text: `${enemy.name} is stunned and unable to act!`,
    });
    // decrement status effects
    enemy.statusEffects = enemy.statusEffects
      .map((s) => ({ ...s, duration: s.duration - 1 }))
      .filter((s) => s.duration > 0);

    return {
      nextState: {
        ...state,
        selectedEnemy: enemy,
        turn: state.turn + 1,
        activeEntity: 'player',
        logs,
      },
      isDefeat: false,
    };
  }

  // Handle DoTs on enemy (burning, poison, bleed)
  let dotDamage = 0;
  enemy.statusEffects.forEach((eff) => {
    if (['burning', 'poisoned', 'bleeding'].includes(eff.type)) {
      dotDamage += eff.potency || 15;
    }
  });

  if (dotDamage > 0) {
    enemy.currentHp = Math.max(0, enemy.currentHp - dotDamage);
    logs.unshift({
      id: `log_${Date.now()}_dot`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'system',
      actorName: 'Status Damage',
      action: 'status',
      text: `${enemy.name} takes ${dotDamage} lingering status damage!`,
    });
  }

  if (enemy.currentHp <= 0) {
    logs.unshift({
      id: `log_${Date.now()}_win`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'system',
      actorName: 'Victory',
      action: 'defeat',
      text: `${enemy.name} succumbed to status afflictions! Victory!`,
    });
    return {
      nextState: {
        ...state,
        selectedEnemy: enemy,
        result: 'victory',
        activeEntity: 'player',
        logs,
      },
      isDefeat: false,
    };
  }

  // Pick skill or basic attack
  const availableSkills = enemy.skills.filter((s) => !s.currentCooldown);
  const chosenSkill = availableSkills.length > 0 ? availableSkills[Math.floor(Math.random() * availableSkills.length)] : null;

  const { derivedStats } = calculateTotalStats(
    playerState.attributes,
    playerState.equipment,
    playerState.skillNodes
  );

  // Dodge check
  const isDodged = Math.random() * 100 < derivedStats.dodgeChance;
  if (isDodged) {
    logs.unshift({
      id: `log_${Date.now()}_dodge`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'player',
      actorName: playerState.characterName,
      action: 'dodge',
      text: `${playerState.characterName} gracefully dodged ${enemy.name}'s attack!`,
    });
  } else {
    const isMagic = chosenSkill?.damageType && chosenSkill.damageType !== 'physical';
    const baseAtk = isMagic ? enemy.magicPower : enemy.physicalAttack;
    const mult = chosenSkill ? chosenSkill.damageMultiplier : 1.0;
    const defense = isMagic ? derivedStats.magicDefense : derivedStats.physicalDefense;
    const mitigation = calculateDamageMitigation(defense);
    const finalDamage = Math.max(1, Math.round(baseAtk * mult * (1 - mitigation)));

    playerHp = Math.max(0, playerHp - finalDamage);

    logs.unshift({
      id: `log_${Date.now()}_enemy_atk`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'enemy',
      actorName: enemy.name,
      targetName: playerState.characterName,
      action: chosenSkill ? 'skill' : 'attack',
      damage: finalDamage,
      text: `${enemy.name} unleashed ${chosenSkill ? `[${chosenSkill.name}]` : 'a brutal blow'} on ${playerState.characterName} for ${finalDamage} damage!`,
    });
  }

  // Decrement status effects
  enemy.statusEffects = enemy.statusEffects
    .map((s) => ({ ...s, duration: s.duration - 1 }))
    .filter((s) => s.duration > 0);

  // Health and mana regen for player at start of new turn
  playerHp = Math.min(derivedStats.maxHp, playerHp + Math.round(derivedStats.healthRegen));
  const playerMp = Math.min(derivedStats.maxMp, state.playerMp + Math.round(derivedStats.manaRegen));

  const isDefeat = playerHp <= 0;
  if (isDefeat) {
    logs.unshift({
      id: `log_${Date.now()}_defeat`,
      timestamp: new Date().toLocaleTimeString(),
      actor: 'system',
      actorName: 'Defeat',
      action: 'defeat',
      text: `${playerState.characterName} has fallen in battle! Retreat to safety to recover.`,
    });
  }

  const nextState: CombatState = {
    ...state,
    playerHp,
    playerMp,
    selectedEnemy: enemy,
    logs,
    turn: state.turn + 1,
    result: isDefeat ? 'defeat' : 'ongoing',
    activeEntity: 'player',
  };

  return { nextState, isDefeat };
}
