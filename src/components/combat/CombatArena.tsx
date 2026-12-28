import React, { useState, useEffect } from 'react';
import confetti from 'canvas-confetti';
import {
  CombatState,
  Enemy,
  Item,
  RPGForgeState,
  SkillNode,
} from '../../types/rpg';
import { DEFAULT_ENEMIES } from '../../data/defaultEnemies';
import {
  initializeCombat,
  executePlayerAttack,
  executePlayerSkill,
  executeEnemyTurn,
} from '../../services/combatEngine';
import { calculateTotalStats, calculateXpRequired } from '../../services/statCalculator';
import { CombatEntityCard } from './CombatEntityCard';
import { CombatLog } from './CombatLog';
import {
  Swords,
  Shield,
  Zap,
  Sparkles,
  RefreshCw,
  Trophy,
  Skull,
  Coins,
  ChevronDown,
} from 'lucide-react';

interface CombatArenaProps {
  state: RPGForgeState;
  onUpdateState: (updater: (prev: RPGForgeState) => RPGForgeState) => void;
}

export const CombatArena: React.FC<CombatArenaProps> = ({
  state,
  onUpdateState,
}) => {
  const [selectedEnemyIndex, setSelectedEnemyIndex] = useState(0);
  const [combatState, setCombatState] = useState<CombatState>(() =>
    initializeCombat(state, DEFAULT_ENEMIES[0])
  );
  const [isEnemyThinking, setIsEnemyThinking] = useState(false);
  const [showSkillDropdown, setShowSkillDropdown] = useState(false);
  const [showItemDropdown, setShowItemDropdown] = useState(false);

  const { derivedStats } = calculateTotalStats(
    state.attributes,
    state.equipment,
    state.skillNodes
  );

  // Unlocked active skills
  const activeSkills = state.skillNodes.filter(
    (s) => s.type === 'active' && s.currentRank > 0
  );

  // Consumables in inventory
  const consumableItems = state.inventory.filter((i) => i.type === 'consumable');

  const startNewEncounter = (enemy: Enemy) => {
    setCombatState(initializeCombat(state, enemy));
  };

  // Turn management: execute enemy turn after player action if fight ongoing
  const processEnemyResponse = (currentCombat: CombatState) => {
    if (currentCombat.result !== 'ongoing' || !currentCombat.selectedEnemy) return;

    setIsEnemyThinking(true);
    setTimeout(() => {
      const { nextState, isDefeat } = executeEnemyTurn(currentCombat, state);
      setCombatState(nextState);
      setIsEnemyThinking(false);
    }, 600);
  };

  const handlePlayerAttack = () => {
    if (isEnemyThinking || combatState.result !== 'ongoing') return;

    const { nextState, isVictory } = executePlayerAttack(combatState, state);
    setCombatState(nextState);

    if (isVictory) {
      handleVictoryReward(combatState.selectedEnemy!);
    } else {
      processEnemyResponse(nextState);
    }
  };

  const handlePlayerSkill = (skill: SkillNode) => {
    if (isEnemyThinking || combatState.result !== 'ongoing') return;
    setShowSkillDropdown(false);

    const { nextState, isVictory, error } = executePlayerSkill(combatState, state, skill);
    if (error) {
      // flash or log error
      return;
    }

    setCombatState(nextState);
    if (isVictory) {
      handleVictoryReward(combatState.selectedEnemy!);
    } else {
      processEnemyResponse(nextState);
    }
  };

  const handleUseItemInCombat = (item: Item) => {
    if (isEnemyThinking || combatState.result !== 'ongoing') return;
    setShowItemDropdown(false);

    let nextPlayerHp = combatState.playerHp;
    let nextPlayerMp = combatState.playerMp;

    if (item.consumableAction?.healHp) {
      nextPlayerHp = Math.min(derivedStats.maxHp, nextPlayerHp + item.consumableAction.healHp);
    }
    if (item.consumableAction?.restoreMp) {
      nextPlayerMp = Math.min(derivedStats.maxMp, nextPlayerMp + item.consumableAction.restoreMp);
    }

    // decrement inventory item
    onUpdateState((prev) => {
      let nextInv = [...prev.inventory];
      const idx = nextInv.findIndex((i) => i.id === item.id);
      if (idx >= 0) {
        if (nextInv[idx].quantity && nextInv[idx].quantity! > 1) {
          nextInv[idx] = { ...nextInv[idx], quantity: nextInv[idx].quantity! - 1 };
        } else {
          nextInv = nextInv.filter((_, i) => i !== idx);
        }
      }
      return { ...prev, inventory: nextInv };
    });

    const nextCombat: CombatState = {
      ...combatState,
      playerHp: nextPlayerHp,
      playerMp: nextPlayerMp,
      logs: [
        {
          id: `log_${Date.now()}`,
          timestamp: new Date().toLocaleTimeString(),
          actor: 'player',
          actorName: state.characterName,
          action: 'item',
          text: `${state.characterName} used [${item.name}]!`,
        },
        ...combatState.logs,
      ],
    };

    setCombatState(nextCombat);
    processEnemyResponse(nextCombat);
  };

  const handlePlayerDefend = () => {
    if (isEnemyThinking || combatState.result !== 'ongoing') return;

    const mpRestore = Math.round(derivedStats.maxMp * 0.15);
    const nextCombat: CombatState = {
      ...combatState,
      playerMp: Math.min(derivedStats.maxMp, combatState.playerMp + mpRestore),
      logs: [
        {
          id: `log_${Date.now()}`,
          timestamp: new Date().toLocaleTimeString(),
          actor: 'player',
          actorName: state.characterName,
          action: 'status',
          text: `${state.characterName} took a defensive stance, fortifying armor and recovering +${mpRestore} MP!`,
        },
        ...combatState.logs,
      ],
    };

    setCombatState(nextCombat);
    processEnemyResponse(nextCombat);
  };

  const handleVictoryReward = (enemy: Enemy) => {
    try {
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
      });
    } catch {
      // ignore
    }

    onUpdateState((prev) => {
      let { level, experience, experienceToNext, attributePoints, skillPoints, curve } =
        prev.progression;
      let totalXp = experience + enemy.experienceReward;
      let leveledUp = false;

      while (totalXp >= experienceToNext) {
        totalXp -= experienceToNext;
        level += 1;
        attributePoints += 5;
        skillPoints += 1;
        experienceToNext = calculateXpRequired(level, curve);
        leveledUp = true;
      }

      return {
        ...prev,
        gold: prev.gold + enemy.goldReward,
        progression: {
          ...prev.progression,
          level,
          experience: totalXp,
          experienceToNext,
          attributePoints,
          skillPoints,
        },
      };
    });
  };

  const currentEnemy = combatState.selectedEnemy || DEFAULT_ENEMIES[selectedEnemyIndex];

  return (
    <div className="space-y-6">
      {/* Arena Header & Enemy Switcher */}
      <div className="bg-[#18202d] rounded-2xl border border-[#2b374a] p-4 shadow-lg flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Swords className="w-4 h-4 text-rose-400" />
            <span>Tactical Battle Simulator</span>
          </h3>
          <p className="text-xs text-slate-400 font-mono">
            Test character progression, active skills, and item synergy in real combat
          </p>
        </div>

        {/* Enemy Selector */}
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400 font-mono">Select Opponent:</span>
          <select
            value={selectedEnemyIndex}
            onChange={(e) => {
              const idx = Number(e.target.value);
              setSelectedEnemyIndex(idx);
              startNewEncounter(DEFAULT_ENEMIES[idx]);
            }}
            className="bg-[#12161f] text-xs font-mono text-cyan-300 font-semibold px-3 py-1.5 rounded-lg border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500"
          >
            {DEFAULT_ENEMIES.map((enemy, idx) => (
              <option key={enemy.id} value={idx}>
                Lv. {enemy.level} - {enemy.name} ({enemy.title})
              </option>
            ))}
          </select>

          <button
            onClick={() => startNewEncounter(DEFAULT_ENEMIES[selectedEnemyIndex])}
            className="p-1.5 bg-[#212c3d] hover:bg-[#2b3a50] text-slate-300 hover:text-white rounded-lg border border-[#374760] transition"
            title="Restart Encounter"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Combatants Arena Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {/* Player Fighter Card */}
        <CombatEntityCard
          name={state.characterName}
          subtitle={`${state.characterClass.name} (Player)`}
          avatar={
            state.characterClass.id === 'warrior'
              ? '⚔️'
              : state.characterClass.id === 'mage'
              ? '🔥'
              : state.characterClass.id === 'rogue'
              ? '🗡️'
              : state.characterClass.id === 'paladin'
              ? '🛡️'
              : '🏹'
          }
          level={state.progression.level}
          currentHp={combatState.playerHp}
          maxHp={derivedStats.maxHp}
          currentMp={combatState.playerMp}
          maxMp={derivedStats.maxMp}
          physicalAttack={derivedStats.physicalAttack}
          defense={derivedStats.physicalDefense}
          statusEffects={combatState.playerStatusEffects}
        />

        {/* Enemy Fighter Card */}
        <CombatEntityCard
          name={currentEnemy.name}
          subtitle={currentEnemy.title}
          avatar={currentEnemy.avatar}
          level={currentEnemy.level}
          currentHp={currentEnemy.currentHp}
          maxHp={currentEnemy.maxHp}
          currentMp={currentEnemy.currentMp}
          maxMp={currentEnemy.maxMp}
          physicalAttack={currentEnemy.physicalAttack}
          defense={currentEnemy.physicalDefense}
          statusEffects={currentEnemy.statusEffects}
        />
      </div>

      {/* Combat Controls & Action Bar */}
      <div className="bg-[#18202d] rounded-2xl border border-[#2b374a] p-4 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-slate-400">
              Turn {combatState.turn}:
            </span>
            {isEnemyThinking ? (
              <span className="text-xs font-mono text-amber-400 animate-pulse font-semibold">
                {currentEnemy.name} is preparing action...
              </span>
            ) : combatState.result === 'victory' ? (
              <span className="text-xs font-mono text-emerald-400 font-bold flex items-center gap-1">
                <Trophy className="w-3.5 h-3.5" />
                Victory achieved!
              </span>
            ) : combatState.result === 'defeat' ? (
              <span className="text-xs font-mono text-rose-400 font-bold flex items-center gap-1">
                <Skull className="w-3.5 h-3.5" />
                Defeat!
              </span>
            ) : (
              <span className="text-xs font-mono text-cyan-300 font-semibold">
                Player Turn — Choose Action
              </span>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Basic Strike */}
            <button
              onClick={handlePlayerAttack}
              disabled={isEnemyThinking || combatState.result !== 'ongoing'}
              className="flex items-center gap-1.5 text-xs font-semibold bg-[#2a374c] hover:bg-[#35455e] disabled:opacity-40 text-slate-200 px-3.5 py-2 rounded-xl border border-[#3e4f6d] transition shadow-sm"
            >
              <Swords className="w-4 h-4 text-amber-400" />
              <span>Basic Strike</span>
            </button>

            {/* Cast Active Skill Menu */}
            <div className="relative">
              <button
                onClick={() => setShowSkillDropdown(!showSkillDropdown)}
                disabled={isEnemyThinking || combatState.result !== 'ongoing' || activeSkills.length === 0}
                className="flex items-center gap-1.5 text-xs font-semibold bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 disabled:opacity-40 text-white px-3.5 py-2 rounded-xl transition shadow border border-cyan-400/40"
              >
                <Zap className="w-4 h-4 text-cyan-200" />
                <span>Cast Skill ({activeSkills.length})</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {showSkillDropdown && (
                <div className="absolute bottom-full right-0 mb-2 w-72 bg-[#1b2331] border border-[#37455d] rounded-xl shadow-2xl z-50 p-2 space-y-1">
                  <div className="text-[11px] font-mono text-slate-400 px-2 py-1">
                    Select Active Skill to Cast:
                  </div>
                  {activeSkills.map((skill) => {
                    const canAfford = combatState.playerMp >= skill.manaCost;
                    return (
                      <button
                        key={skill.id}
                        disabled={!canAfford}
                        onClick={() => handlePlayerSkill(skill)}
                        className={`w-full text-left p-2 rounded-lg text-xs transition flex flex-col ${
                          canAfford
                            ? 'hover:bg-[#253246] text-slate-200'
                            : 'opacity-40 text-slate-500'
                        }`}
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span className="text-cyan-300">{skill.name}</span>
                          <span className="font-mono text-[10px] text-sky-400">
                            {skill.manaCost} MP
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 line-clamp-1 mt-0.5">
                          {skill.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Use Item Menu */}
            <div className="relative">
              <button
                onClick={() => setShowItemDropdown(!showItemDropdown)}
                disabled={isEnemyThinking || combatState.result !== 'ongoing' || consumableItems.length === 0}
                className="flex items-center gap-1.5 text-xs font-semibold bg-[#212c3d] hover:bg-[#2b3a50] disabled:opacity-40 text-slate-200 px-3.5 py-2 rounded-xl border border-[#3b4b66] transition shadow-sm"
              >
                <Sparkles className="w-4 h-4 text-emerald-400" />
                <span>Use Item ({consumableItems.length})</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {showItemDropdown && (
                <div className="absolute bottom-full right-0 mb-2 w-64 bg-[#1b2331] border border-[#37455d] rounded-xl shadow-2xl z-50 p-2 space-y-1">
                  <div className="text-[11px] font-mono text-slate-400 px-2 py-1">
                    Select Consumable:
                  </div>
                  {consumableItems.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => handleUseItemInCombat(item)}
                      className="w-full text-left p-2 rounded-lg text-xs hover:bg-[#253246] text-slate-200 transition flex items-center justify-between"
                    >
                      <div>
                        <span className="font-bold text-slate-200">{item.name}</span>
                        {item.consumableAction?.healHp && (
                          <span className="text-[10px] text-emerald-400 block font-mono">
                            Heal +{item.consumableAction.healHp} HP
                          </span>
                        )}
                        {item.consumableAction?.restoreMp && (
                          <span className="text-[10px] text-sky-400 block font-mono">
                            Restore +{item.consumableAction.restoreMp} MP
                          </span>
                        )}
                      </div>
                      {item.quantity && item.quantity > 1 && (
                        <span className="text-[10px] font-mono bg-slate-800 px-1.5 py-0.5 rounded text-slate-400">
                          x{item.quantity}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Defend */}
            <button
              onClick={handlePlayerDefend}
              disabled={isEnemyThinking || combatState.result !== 'ongoing'}
              className="flex items-center gap-1.5 text-xs font-semibold bg-[#212c3d] hover:bg-[#2b3a50] disabled:opacity-40 text-slate-200 px-3.5 py-2 rounded-xl border border-[#3b4b66] transition shadow-sm"
            >
              <Shield className="w-4 h-4 text-blue-400" />
              <span>Guard (+MP)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Combat Log */}
      <CombatLog logs={combatState.logs} />
    </div>
  );
};
