import React, { useState } from 'react';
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
  Sparkles,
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
    onUpdateState((prev) => ({
      ...prev,
      characterClass: cls,
      attributes: { ...cls.baseAttributes },
    }));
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
    Math.round((state.progression.experience / state.progression.experienceToNext) * 100)
  );

  return (
    <div className="space-y-6">
      {/* Top Banner: Character Overview & Identity */}
      <div className="bg-[#18202d] rounded-2xl border border-[#2b374a] p-5 shadow-lg">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          {/* Identity & Class Selector */}
          <div className="flex items-start gap-4">
            <div className="w-16 h-16 rounded-2xl bg-[#222c3c] border-2 border-cyan-500/50 flex items-center justify-center text-3xl shadow-lg shrink-0">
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
                      className="bg-[#12161f] text-white px-2.5 py-1 text-lg font-bold rounded border border-cyan-500/60 focus:outline-none focus:ring-1 focus:ring-cyan-500 font-rpg"
                      autoFocus
                    />
                    <button
                      onClick={handleNameSave}
                      className="p-1.5 bg-emerald-600 hover:bg-emerald-500 rounded text-white"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 group">
                    <h2 className="text-2xl font-bold text-white font-rpg">
                      {state.characterName}
                    </h2>
                    <button
                      onClick={() => {
                        setNameInput(state.characterName);
                        setIsEditingName(true);
                      }}
                      className="opacity-40 group-hover:opacity-100 text-slate-400 hover:text-cyan-400 transition"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Class Dropdown */}
              <div className="relative mt-1">
                <button
                  onClick={() => setIsClassDropdownOpen(!isClassDropdownOpen)}
                  className="flex items-center gap-1.5 text-xs text-cyan-300 bg-[#222e40] hover:bg-[#2b3a50] px-2.5 py-1 rounded-md border border-[#3b4b66] transition font-medium"
                >
                  <span>{state.characterClass.name}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-cyan-400" />
                </button>

                {isClassDropdownOpen && (
                  <div className="absolute top-full left-0 mt-2 w-72 bg-[#1b2331] border border-[#37455d] rounded-xl shadow-2xl z-50 p-2 space-y-1">
                    <div className="text-[11px] font-mono text-slate-400 px-2 py-1">
                      Choose RPG Class Archetype:
                    </div>
                    {CHARACTER_CLASSES.map((cls) => (
                      <button
                        key={cls.id}
                        onClick={() => handleClassSelect(cls)}
                        className={`w-full text-left p-2 rounded-lg text-xs transition flex flex-col ${
                          state.characterClass.id === cls.id
                            ? 'bg-cyan-950/60 text-cyan-200 border border-cyan-700/40'
                            : 'hover:bg-[#253246] text-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span>{cls.name}</span>
                          <span className="text-[10px] uppercase font-mono text-cyan-400">
                            {cls.primaryAttribute}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 line-clamp-1 mt-0.5">
                          {cls.classPerk}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Class Perk Banner */}
              <p className="text-xs text-slate-400 mt-2 font-mono flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>
                  <strong className="text-slate-300">Class Perk:</strong>{' '}
                  {state.characterClass.classPerk}
                </span>
              </p>
            </div>
          </div>

          {/* Leveling & Progression Box */}
          <div className="bg-[#12161f] p-4 rounded-xl border border-[#2b374a] min-w-[320px]">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-cyan-400" />
                <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider font-mono">
                  Level {state.progression.level}
                </span>
              </div>
              <div className="text-xs font-mono text-slate-400">
                {state.progression.experience} / {state.progression.experienceToNext} XP ({xpProgress}%)
              </div>
            </div>

            {/* XP Bar */}
            <div className="w-full bg-[#1e2736] h-2.5 rounded-full overflow-hidden mb-3">
              <div
                className="bg-gradient-to-r from-cyan-500 via-blue-500 to-indigo-500 h-full rounded-full transition-all duration-300"
                style={{ width: `${xpProgress}%` }}
              />
            </div>

            {/* Controls: XP Curve & Level Up Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#232d3d]">
              <div className="flex items-center gap-1">
                <span className="text-[10px] text-slate-400 font-mono">Curve:</span>
                {(['linear', 'exponential', 'quadratic'] as ProgressionCurve[]).map((c) => (
                  <button
                    key={c}
                    onClick={() => handleCurveChange(c)}
                    className={`text-[10px] font-mono px-2 py-0.5 rounded capitalize transition ${
                      state.progression.curve === c
                        ? 'bg-cyan-900/60 text-cyan-300 font-bold border border-cyan-600/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => handleAddExperience(100)}
                  className="text-[11px] font-mono bg-[#212c3d] hover:bg-[#2b3a50] text-slate-200 px-2 py-1 rounded border border-[#3b4b66] transition"
                  title="Add 100 XP to test leveling curve"
                >
                  +100 XP
                </button>
                <button
                  onClick={() => handleAddExperience(state.progression.experienceToNext - state.progression.experience)}
                  className="text-[11px] font-semibold bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white px-2.5 py-1 rounded shadow transition flex items-center gap-1"
                >
                  <TrendingUp className="w-3 h-3" />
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
