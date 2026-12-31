import React, { useEffect, useRef, useState } from 'react';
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

  const enemyTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const actionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (enemyTimerRef.current !== null) {
        window.clearTimeout(enemyTimerRef.current);
        enemyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!showSkillDropdown && !showItemDropdown) return;
    const onMouseDown = (e: MouseEvent) => {
      if (actionMenuRef.current && !actionMenuRef.current.contains(e.target as Node)) {
        setShowSkillDropdown(false);
        setShowItemDropdown(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSkillDropdown(false);
        setShowItemDropdown(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showSkillDropdown, showItemDropdown]);

  const { derivedStats } = calculateTotalStats(
    state.attributes,
    state.equipment,
    state.skillNodes
  );

  const activeSkills = state.skillNodes.filter(
    (s) => s.type === 'active' && s.currentRank > 0
  );

  const consumableItems = state.inventory.filter((i) => i.type === 'consumable');

  const clearPendingEnemyTurn = () => {
    if (enemyTimerRef.current !== null) {
      window.clearTimeout(enemyTimerRef.current);
      enemyTimerRef.current = null;
    }
    setIsEnemyThinking(false);
  };

  const startNewEncounter = (enemy: Enemy) => {
    clearPendingEnemyTurn();
    setShowSkillDropdown(false);
    setShowItemDropdown(false);
    setCombatState(initializeCombat(latestStateRef.current, enemy));
  };

  const processEnemyResponse = (currentCombat: CombatState) => {
    if (currentCombat.result !== 'ongoing' || !currentCombat.selectedEnemy) return;
    clearPendingEnemyTurn();
    setIsEnemyThinking(true);
    enemyTimerRef.current = window.setTimeout(() => {
      enemyTimerRef.current = null;
      const { nextState } = executeEnemyTurn(currentCombat, latestStateRef.current);
      setCombatState(nextState);
      setIsEnemyThinking(false);
    }, 600);
  };

  const handlePlayerAttack = () => {
    if (isEnemyThinking || combatState.result !== 'ongoing') return;

    const { nextState, isVictory } = executePlayerAttack(combatState, state);
    setCombatState(nextState);

    if (isVictory && nextState.selectedEnemy) {
      handleVictoryReward(nextState.selectedEnemy);
    } else {
      processEnemyResponse(nextState);
    }
  };

  const handlePlayerSkill = (skill: SkillNode) => {
    if (isEnemyThinking || combatState.result !== 'ongoing') return;
    setShowSkillDropdown(false);

    const { nextState, isVictory, error } = executePlayerSkill(combatState, state, skill);
    if (error) {
      return;
    }

    setCombatState(nextState);
    if (isVictory && nextState.selectedEnemy) {
      handleVictoryReward(nextState.selectedEnemy);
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
      while (totalXp >= experienceToNext) {
        totalXp -= experienceToNext;
        level += 1;
        attributePoints += 5;
        skillPoints += 1;
        experienceToNext = calculateXpRequired(level, curve);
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
      <div className="panel-gradient rounded-2xl border border-[#323840] p-4 shadow-xl flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-[#E0DED9] flex items-center gap-2">
            <Swords className="w-4 h-4 text-[#B29670]" />
            <span>Tactical Battle Simulator</span>
          </h3>
          <p className="text-xs text-[#969BA1] font-mono">
            Test character progression, active skills, and item synergy in real combat
          </p>
        </div>

        {/* Enemy Selector */}
        <div className="flex items-center gap-2">
          <span className="text-xs text-[#969BA1] font-mono">Select Opponent:</span>
          <select
            value={selectedEnemyIndex}
            onChange={(e) => {
              const idx = Number(e.target.value);
              setSelectedEnemyIndex(idx);
              startNewEncounter(DEFAULT_ENEMIES[idx]);
            }}
            className="bg-[#0d0e11] text-xs font-mono text-[#D4B68C] font-semibold px-3 py-1.5 rounded-lg border border-[#323840] focus:outline-none focus:ring-1 focus:ring-[#B29670]"
          >
            {DEFAULT_ENEMIES.map((enemy, idx) => (
              <option key={enemy.id} value={idx}>
                Lv. {enemy.level} - {enemy.name} ({enemy.title})
              </option>
            ))}
          </select>

          <button
            onClick={() => startNewEncounter(DEFAULT_ENEMIES[selectedEnemyIndex])}
            className="p-1.5 bg-[#1d2126] hover:bg-[#26292d] text-[#969BA1] hover:text-[#E0DED9] rounded-lg border border-[#323840] transition"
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
              : state.characterClass.id === 'necro'
              ? '💀'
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
      <div className="panel-gradient rounded-2xl border border-[#323840] p-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-[#969BA1]">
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
              <span className="text-xs font-mono text-[#B29670] font-semibold">
                Player Turn — Choose Action
              </span>
            )}
          </div>

          {/* Action Buttons */}
          <div ref={actionMenuRef} className="flex flex-wrap items-center gap-2">
            {/* Basic Strike */}
            <button
              onClick={handlePlayerAttack}
              disabled={isEnemyThinking || combatState.result !== 'ongoing'}
              className="flex items-center gap-1.5 text-xs font-semibold bg-[#1d2126] hover:bg-[#26292d] disabled:opacity-40 text-[#E0DED9] px-3.5 py-2 rounded-xl border border-[#323840] transition shadow-sm"
            >
              <Swords className="w-4 h-4 text-[#B29670]" />
              <span>Basic Strike</span>
            </button>

            {/* Cast Active Skill Menu */}
            <div className="relative">
              <button
                onClick={() => setShowSkillDropdown(!showSkillDropdown)}
                disabled={isEnemyThinking || combatState.result !== 'ongoing' || activeSkills.length === 0}
                className="flex items-center gap-1.5 text-xs font-semibold bg-[#26292d] hover:bg-[#323840] disabled:opacity-40 text-[#E0DED9] px-3.5 py-2 rounded-xl transition shadow border border-[#B29670]/60"
              >
                <Zap className="w-4 h-4 text-[#B29670]" />
                <span>Cast Skill ({activeSkills.length})</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {showSkillDropdown && (
                <div className="absolute bottom-full right-0 mb-2 w-72 panel-gradient border border-[#323840] rounded-xl shadow-2xl z-50 p-2 space-y-1">
                  <div className="text-[11px] font-mono text-[#969BA1] px-2 py-1">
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
                            ? 'hover:bg-[#1d2126] text-[#E0DED9]'
                            : 'opacity-40 text-[#969BA1]'
                        }`}
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span className="text-[#B29670]">{skill.name}</span>
                          <span className="font-mono text-[10px] text-sky-400">
                            {skill.manaCost} MP
                          </span>
                        </div>
                        <span className="text-[10px] text-[#969BA1] line-clamp-1 mt-0.5">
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
                className="flex items-center gap-1.5 text-xs font-semibold bg-[#1d2126] hover:bg-[#26292d] disabled:opacity-40 text-[#E0DED9] px-3.5 py-2 rounded-xl border border-[#323840] transition shadow-sm"
              >
                <Sparkles className="w-4 h-4 text-emerald-400" />
                <span>Use Item ({consumableItems.length})</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {showItemDropdown && (
                <div className="absolute bottom-full right-0 mb-2 w-64 panel-gradient border border-[#323840] rounded-xl shadow-2xl z-50 p-2 space-y-1">
                  <div className="text-[11px] font-mono text-[#969BA1] px-2 py-1">
                    Select Consumable:
                  </div>
                  {consumableItems.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => handleUseItemInCombat(item)}
                      className="w-full text-left p-2 rounded-lg text-xs hover:bg-[#1d2126] text-[#E0DED9] transition flex items-center justify-between"
                    >
                      <div>
                        <span className="font-bold text-[#E0DED9]">{item.name}</span>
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
                        <span className="text-[10px] font-mono bg-[#141619] px-1.5 py-0.5 rounded text-[#969BA1] border border-[#323840]">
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
              className="flex items-center gap-1.5 text-xs font-semibold bg-[#1d2126] hover:bg-[#26292d] disabled:opacity-40 text-[#E0DED9] px-3.5 py-2 rounded-xl border border-[#323840] transition shadow-sm"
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
