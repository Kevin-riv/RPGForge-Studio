import React, { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  AttributeType,
  CharacterClass,
  ProgressionCurve,
  RPGForgeState,
} from '../../types/rpg';
import { CHARACTER_CLASSES } from '../../data/classes';
import { AttributeEditor } from './AttributeEditor';
import { DerivedStatsPanel } from './DerivedStatsPanel';
import { calculateTotalStats, calculateXpRequired } from '../../services/statCalculator';
import {
  Award,
  TrendingUp,
  Shield,
  Edit2,
  Check,
  ChevronDown,
} from 'lucide-react';

interface CharacterSheetProps {
  state: RPGForgeState;
  onUpdateState: (updater: (prev: RPGForgeState) => RPGForgeState) => void;
}

export const CharacterSheet: React.FC<CharacterSheetProps> = ({
  state,
  onUpdateState,
}) => {
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(state.characterName);
  const [isClassDropdownOpen, setIsClassDropdownOpen] = useState(false);
  const classDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setNameInput(state.characterName);
    setIsEditingName(false);
  }, [state.characterName]);

  useEffect(() => {
    if (!isClassDropdownOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (classDropdownRef.current && !classDropdownRef.current.contains(e.target as Node)) {
        setIsClassDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsClassDropdownOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isClassDropdownOpen]);

  const { derivedStats } = calculateTotalStats(
    state.attributes,
    state.equipment,
    state.skillNodes
  );

  const handleNameSave = () => {
    if (nameInput.trim()) {
      onUpdateState((prev) => ({ ...prev, characterName: nameInput.trim() }));
    }
    setIsEditingName(false);
  };

  const handleClassSelect = (cls: CharacterClass) => {
    onUpdateState((prev) => {
      const prevBase = prev.characterClass.baseAttributes;
      let spentPoints = 0;
      (Object.keys(prevBase) as AttributeType[]).forEach((key) => {
        spentPoints += Math.max(0, prev.attributes[key] - prevBase[key]);
      });

      return {
        ...prev,
        characterClass: cls,
        attributes: { ...cls.baseAttributes },
        progression: {
          ...prev.progression,
          attributePoints: prev.progression.attributePoints + spentPoints,
        },
      };
    });
    setIsClassDropdownOpen(false);
  };

  const handleCurveChange = (curve: ProgressionCurve) => {
    onUpdateState((prev) => {
      const nextXp = calculateXpRequired(prev.progression.level, curve);
      return {
        ...prev,
        progression: {
          ...prev.progression,
          curve,
          experienceToNext: nextXp,
        },
      };
    });
  };

  const handleAddExperience = (xpGained: number) => {
    onUpdateState((prev) => {
      let { level, experience, experienceToNext, attributePoints, skillPoints, curve } =
        prev.progression;
      let totalXp = experience + xpGained;
      let leveledUp = false;

      while (totalXp >= experienceToNext) {
        totalXp -= experienceToNext;
        level += 1;
        attributePoints += 5;
        skillPoints += 1;
        experienceToNext = calculateXpRequired(level, curve);
        leveledUp = true;
      }

      if (leveledUp) {
        try {
          confetti({
            particleCount: 70,
            spread: 60,
            origin: { y: 0.6 },
          });
        } catch {
          // ignore
        }
      }

      return {
        ...prev,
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

  const handleModifyAttribute = (attr: AttributeType, delta: number) => {
    onUpdateState((prev) => {
      const currentVal = prev.attributes[attr];
      const classBase = prev.characterClass.baseAttributes[attr];
      if (delta < 0 && currentVal <= classBase) return prev;
      if (delta > 0 && prev.progression.attributePoints <= 0) return prev;

      return {
        ...prev,
        attributes: {
          ...prev.attributes,
          [attr]: currentVal + delta,
        },
        progression: {
          ...prev.progression,
          attributePoints: prev.progression.attributePoints - delta,
        },
      };
    });
  };

  const handleResetAttributes = () => {
    onUpdateState((prev) => {
      const classBase = prev.characterClass.baseAttributes;
      let pointsToRefund = 0;
      (Object.keys(classBase) as AttributeType[]).forEach((key) => {
        pointsToRefund += prev.attributes[key] - classBase[key];
      });

      return {
        ...prev,
        attributes: { ...classBase },
        progression: {
          ...prev.progression,
          attributePoints: prev.progression.attributePoints + pointsToRefund,
        },
      };
    });
  };

  const xpProgress = Math.min(
    100,
    Math.round(
      (state.progression.experience / Math.max(1, state.progression.experienceToNext)) * 100
    )
  );

  return (
    <div className="space-y-6">
      {/* Top Banner: Character Overview & Identity */}
      <div className="panel-gradient rounded-2xl border border-[#323840] p-5 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          {/* Identity & Class Selector */}
          <div className="flex items-start gap-4">
            <div className="w-16 h-16 rounded-2xl bg-[#1d2126] border-2 border-[#B29670] flex items-center justify-center text-3xl shadow-lg shrink-0">
              {state.characterClass.id === 'warrior' && '⚔️'}
              {state.characterClass.id === 'mage' && '🔥'}
              {state.characterClass.id === 'rogue' && '🗡️'}
              {state.characterClass.id === 'paladin' && '🛡️'}
              {state.characterClass.id === 'ranger' && '🏹'}
              {state.characterClass.id === 'necro' && '💀'}
            </div>

            <div>
              {/* Name Editor */}
              <div className="flex items-center gap-2">
                {isEditingName ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleNameSave()}
                      className="bg-[#0d0e11] text-[#E0DED9] px-2.5 py-1 text-lg font-bold rounded border border-[#B29670] focus:outline-none focus:ring-1 focus:ring-[#B29670] font-serif"
                      autoFocus
                    />
                    <button
                      onClick={handleNameSave}
                      className="p-1.5 bg-[#B29670] hover:bg-[#D4B68C] rounded text-[#0d0e11]"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 group">
                    <h2 className="text-2xl font-bold text-[#E0DED9] font-serif">
                      {state.characterName}
                    </h2>
                    <button
                      onClick={() => {
                        setNameInput(state.characterName);
                        setIsEditingName(true);
                      }}
                      className="opacity-40 group-hover:opacity-100 text-[#969BA1] hover:text-[#D4B68C] transition"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Class Dropdown */}
              <div ref={classDropdownRef} className="relative mt-1">
                <button
                  onClick={() => setIsClassDropdownOpen(!isClassDropdownOpen)}
                  className="flex items-center gap-1.5 text-xs text-[#B29670] bg-[#1d2126] hover:bg-[#26292d] px-2.5 py-1 rounded-md border border-[#323840] transition font-medium"
                >
                  <span>{state.characterClass.name}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#B29670]" />
                </button>

                {isClassDropdownOpen && (
                  <div className="absolute top-full left-0 mt-2 w-72 panel-gradient border border-[#323840] rounded-xl shadow-2xl z-50 p-2 space-y-1">
                    <div className="text-[11px] font-mono text-[#969BA1] px-2 py-1">
                      Choose RPG Class Archetype:
                    </div>
                    {CHARACTER_CLASSES.map((cls) => (
                      <button
                        key={cls.id}
                        onClick={() => handleClassSelect(cls)}
                        className={`w-full text-left p-2 rounded-lg text-xs transition flex flex-col ${
                          state.characterClass.id === cls.id
                            ? 'bg-[#1d2126] text-[#E0DED9] border border-[#B29670]'
                            : 'hover:bg-[#1d2126] text-[#969BA1]'
                        }`}
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span>{cls.name}</span>
                          <span className="text-[10px] uppercase font-mono text-[#B29670]">
                            {cls.primaryAttribute}
                          </span>
                        </div>
                        <span className="text-[10px] text-[#969BA1] line-clamp-1 mt-0.5">
                          {cls.classPerk}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Class Perk Banner */}
              <p className="text-xs text-[#969BA1] mt-2 font-mono flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-[#B29670] shrink-0" />
                <span>
                  <strong className="text-[#E0DED9]">Class Perk:</strong>{' '}
                  {state.characterClass.classPerk}
                </span>
              </p>
            </div>
          </div>

          {/* Leveling & Progression Box */}
          <div className="bg-[#141619] p-4 rounded-xl border border-[#323840] min-w-[320px]">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-[#B29670]" />
                <span className="text-xs font-semibold text-[#E0DED9] uppercase tracking-wider font-mono">
                  Level {state.progression.level}
                </span>
              </div>
              <div className="text-xs font-mono text-[#969BA1]">
                {state.progression.experience} / {state.progression.experienceToNext} XP ({xpProgress}%)
              </div>
            </div>

            {/* XP Bar */}
            <div className="w-full bg-[#1d2126] h-2.5 rounded-full overflow-hidden mb-3 border border-[#323840]">
              <div
                className="bg-gradient-to-r from-[#B29670] to-[#D4B68C] h-full rounded-full transition-all duration-300"
                style={{ width: `${xpProgress}%` }}
              />
            </div>

            {/* Controls: XP Curve & Level Up Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#323840]">
              <div className="flex items-center gap-1">
                <span className="text-[10px] text-[#969BA1] font-mono">Curve:</span>
                {(['linear', 'exponential', 'quadratic'] as ProgressionCurve[]).map((c) => (
                  <button
                    key={c}
                    onClick={() => handleCurveChange(c)}
                    className={`text-[10px] font-mono px-2 py-0.5 rounded capitalize transition ${
                      state.progression.curve === c
                        ? 'bg-[#1d2126] text-[#D4B68C] font-bold border border-[#B29670]'
                        : 'text-[#969BA1] hover:text-[#E0DED9]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => handleAddExperience(100)}
                  className="text-[11px] font-mono bg-[#1d2126] hover:bg-[#26292d] text-[#E0DED9] px-2 py-1 rounded border border-[#323840] transition"
                  title="Add 100 XP to test leveling curve"
                >
                  +100 XP
                </button>
                <button
                  onClick={() => handleAddExperience(state.progression.experienceToNext - state.progression.experience)}
                  className="text-[11px] font-semibold bg-[#26292d] hover:bg-[#323840] text-[#E0DED9] px-2.5 py-1 rounded shadow transition flex items-center gap-1 border border-[#B29670]/50"
                >
                  <TrendingUp className="w-3 h-3 text-[#B29670]" />
                  <span>Level Up!</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Attributes Editor */}
      <AttributeEditor
        attributes={state.attributes}
        baseClassAttributes={state.characterClass.baseAttributes}
        equipment={state.equipment}
        skillNodes={state.skillNodes}
        availablePoints={state.progression.attributePoints}
        onModifyAttribute={handleModifyAttribute}
        onResetAttributes={handleResetAttributes}
      />

      {/* Derived Statistics Grid */}
      <DerivedStatsPanel stats={derivedStats} />
    </div>
  );
};
