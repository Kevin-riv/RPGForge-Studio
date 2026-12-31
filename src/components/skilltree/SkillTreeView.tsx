import React, { useEffect, useState, useRef } from 'react';
import { SkillBranch, SkillNode, RPGForgeState } from '../../types/rpg';
import { SkillDetailModal } from './SkillDetailModal';
import {
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Lock,
  CheckCircle2,
} from 'lucide-react';

interface SkillTreeViewProps {
  state: RPGForgeState;
  onUpdateState: (updater: (prev: RPGForgeState) => RPGForgeState) => void;
}

export const SkillTreeView: React.FC<SkillTreeViewProps> = ({
  state,
  onUpdateState,
}) => {
  const [selectedBranch, setSelectedBranch] = useState<SkillBranch | 'all'>('all');
  const [inspectingSkillId, setInspectingSkillId] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [confirmingReset, setConfirmingReset] = useState(false);

  useEffect(() => {
    if (!confirmingReset) return;
    const timer = window.setTimeout(() => setConfirmingReset(false), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmingReset]);

  const containerRef = useRef<HTMLDivElement>(null);

  const skillMap = new Map<string, SkillNode>(
    state.skillNodes.map((s) => [s.id, s])
  );

  // Compute points spent in each branch
  const branchPoints: Record<SkillBranch, number> = {
    martial: 0,
    sorcery: 0,
    rogue: 0,
    divine: 0,
  };
  state.skillNodes.forEach((s) => {
    branchPoints[s.branch] += s.currentRank;
  });

  const inspectingSkill = inspectingSkillId ? skillMap.get(inspectingSkillId) || null : null;

  const isPrerequisiteMet = (skill: SkillNode): boolean => {
    if (skill.prerequisites.length === 0) return true;
    return skill.prerequisites.some((prereqId) => {
      const parent = skillMap.get(prereqId);
      return parent ? parent.currentRank > 0 : false;
    });
  };

  const isBranchThresholdMet = (skill: SkillNode): boolean => {
    return branchPoints[skill.branch] >= skill.requiredBranchPoints;
  };

  const canUpgradeSkill = (skill: SkillNode): boolean => {
    if (state.progression.skillPoints <= 0) return false;
    if (skill.currentRank >= skill.maxRank) return false;
    return isPrerequisiteMet(skill) && isBranchThresholdMet(skill);
  };

  const canDowngradeSkill = (skill: SkillNode): boolean => {
    if (skill.currentRank <= 0) return false;
    if (skill.currentRank === 1) {
      const hasDependentChildren = state.skillNodes.some(
        (child) =>
          child.prerequisites.includes(skill.id) && child.currentRank > 0
      );
      if (hasDependentChildren) return false;
    }
    return true;
  };

  const handleUpgradeSkill = (skillId: string) => {
    onUpdateState((prev) => {
      if (prev.progression.skillPoints <= 0) return prev;

      const nextSkills = prev.skillNodes.map((node) => {
        if (node.id === skillId && node.currentRank < node.maxRank) {
          return { ...node, currentRank: node.currentRank + 1 };
        }
        return node;
      });

      return {
        ...prev,
        skillNodes: nextSkills,
        progression: {
          ...prev.progression,
          skillPoints: prev.progression.skillPoints - 1,
        },
      };
    });
  };

  const handleDowngradeSkill = (skillId: string) => {
    onUpdateState((prev) => {
      const target = prev.skillNodes.find((n) => n.id === skillId);
      if (!target || target.currentRank <= 0) return prev;

      const nextSkills = prev.skillNodes.map((node) => {
        if (node.id === skillId && node.currentRank > 0) {
          return { ...node, currentRank: node.currentRank - 1 };
        }
        return node;
      });

      return {
        ...prev,
        skillNodes: nextSkills,
        progression: {
          ...prev.progression,
          skillPoints: prev.progression.skillPoints + 1,
        },
      };
    });
  };

  const handleResetSkillTree = () => {
    setConfirmingReset(false);
    onUpdateState((prev) => {
      let refunded = 0;
      const nextSkills = prev.skillNodes.map((node) => {
        refunded += node.currentRank;
        return { ...node, currentRank: 0 };
      });

      return {
        ...prev,
        skillNodes: nextSkills,
        progression: {
          ...prev.progression,
          skillPoints: prev.progression.skillPoints + refunded,
        },
      };
    });
  };

  const displayedSkills = state.skillNodes.filter(
    (skill) => selectedBranch === 'all' || skill.branch === selectedBranch
  );

  return (
    <div className="panel-gradient rounded-2xl border border-[#323840] shadow-xl overflow-hidden flex flex-col">
      {/* Top Toolbar */}
      <div className="p-4 border-b border-[#323840] bg-[#141619] flex flex-wrap items-center justify-between gap-3">
        {/* Branch Selector Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(['all', 'martial', 'sorcery', 'rogue', 'divine'] as (SkillBranch | 'all')[]).map(
            (b) => {
              const count = b === 'all' ? null : branchPoints[b];
              return (
                <button
                  key={b}
                  onClick={() => setSelectedBranch(b)}
                  className={`text-xs font-mono font-semibold px-3 py-1.5 rounded-lg capitalize transition flex items-center gap-1.5 ${
                    selectedBranch === b
                      ? 'bg-[#1d2126] text-[#E0DED9] border border-[#B29670]/60 shadow-sm'
                      : 'text-[#969BA1] hover:text-[#E0DED9] bg-[#141619]'
                  }`}
                >
                  <span>{b}</span>
                  {count !== null && (
                    <span className="text-[10px] bg-[#0d0e11] text-[#B29670] px-1.5 py-0.2 rounded font-bold border border-[#323840]">
                      {count} pts
                    </span>
                  )}
                </button>
              );
            }
          )}
        </div>

        {/* Skill Points & Controls */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-[#0d0e11] px-3 py-1.5 rounded-lg border border-[#323840]">
            <span className="text-xs text-[#969BA1] font-medium">Unspent SP:</span>
            <span
              className={`text-sm font-mono font-bold px-2 py-0.5 rounded ${
                state.progression.skillPoints > 0
                  ? 'bg-[#1d2126] text-[#B29670] border border-[#B29670]/60 animate-pulse'
                  : 'bg-[#141619] text-[#969BA1]'
              }`}
            >
              {state.progression.skillPoints}
            </span>
          </div>

          <div className="flex items-center gap-1 bg-[#141619] p-1 rounded-lg border border-[#323840]">
            <button
              onClick={() => setZoomLevel((z) => Math.max(0.7, z - 0.1))}
              className="p-1 text-[#969BA1] hover:text-[#E0DED9]"
              title="Zoom Out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10px] font-mono text-[#E0DED9] px-1">
              {Math.round(zoomLevel * 100)}%
            </span>
            <button
              onClick={() => setZoomLevel((z) => Math.min(1.4, z + 0.1))}
              className="p-1 text-[#969BA1] hover:text-[#E0DED9]"
              title="Zoom In"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setZoomLevel(1)}
              className="p-1 text-[#969BA1] hover:text-[#E0DED9]"
              title="Reset Zoom"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {confirmingReset ? (
            <button
              type="button"
              onClick={handleResetSkillTree}
              className="flex items-center gap-1.5 text-xs font-semibold text-rose-200 bg-rose-900/60 hover:bg-rose-800/80 px-3 py-1.5 rounded-lg border border-rose-500/60 transition cursor-pointer"
              title="Click again to refund all invested skill points"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Confirm Reset?</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingReset(true)}
              className="flex items-center gap-1.5 text-xs text-[#969BA1] hover:text-[#E0DED9] bg-[#1d2126] hover:bg-[#26292d] px-3 py-1.5 rounded-lg border border-[#323840] transition cursor-pointer"
              title="Refund all invested skill points"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset Tree</span>
            </button>
          )}
        </div>
      </div>

      {/* Interactive Visual Canvas */}
      <div
        ref={containerRef}
        className="canvas-grid-pattern relative min-h-[580px] overflow-auto p-8 flex items-center justify-center select-none"
      >
        <div
          className="relative transition-transform duration-150 origin-center"
          style={{
            width: selectedBranch === 'all' ? '980px' : '400px',
            height: '600px',
            transform: `scale(${zoomLevel})`,
          }}
        >
          {/* SVG Connection Lines */}
          <svg className="absolute inset-0 w-full h-full pointer-events-none z-0">
            {displayedSkills.map((child) => {
              return child.prerequisites.map((parentId) => {
                const parent = skillMap.get(parentId);
                if (!parent) return null;
                if (selectedBranch !== 'all' && parent.branch !== selectedBranch) return null;

                const offsetX = selectedBranch === 'all' ? 0 : child.branch === 'sorcery' ? -240 : child.branch === 'rogue' ? -480 : child.branch === 'divine' ? -720 : 0;

                const x1 = parent.position.x + 36 + offsetX;
                const y1 = parent.position.y + 36;
                const x2 = child.position.x + 36 + offsetX;
                const y2 = child.position.y + 36;

                const isPathUnlocked = parent.currentRank > 0;
                const isFullyMastered = child.currentRank > 0;

                return (
                  <g key={`${parentId}->${child.id}`}>
                    <path
                      d={`M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={
                        isFullyMastered
                          ? '#B29670'
                          : isPathUnlocked
                          ? '#735e41'
                          : '#323840'
                      }
                      strokeWidth={isFullyMastered ? 3.5 : 2}
                      strokeDasharray={isPathUnlocked ? undefined : '4 4'}
                      className="transition-all duration-300"
                    />
                  </g>
                );
              });
            })}
          </svg>

          {/* Skill Nodes */}
          {displayedSkills.map((skill) => {
            const prereqMet = isPrerequisiteMet(skill);
            const thresholdMet = isBranchThresholdMet(skill);
            const isUnlocked = skill.currentRank > 0;
            const isAvailableToLearn = !isUnlocked && prereqMet && thresholdMet && state.progression.skillPoints > 0;
            const isLocked = !prereqMet || !thresholdMet;
            const isMaxRank = skill.currentRank === skill.maxRank;

            const offsetX = selectedBranch === 'all' ? 0 : skill.branch === 'sorcery' ? -240 : skill.branch === 'rogue' ? -480 : skill.branch === 'divine' ? -720 : 0;
            const posX = skill.position.x + offsetX;
            const posY = skill.position.y;

            return (
              <div
                key={skill.id}
                onClick={() => setInspectingSkillId(skill.id)}
                style={{ left: `${posX}px`, top: `${posY}px` }}
                className={`absolute w-[72px] h-[72px] cursor-pointer flex flex-col items-center justify-center transition-all duration-200 z-10 group ${
                  isUnlocked
                    ? 'hover:scale-110'
                    : isAvailableToLearn
                    ? 'hover:scale-105 animate-pulse-subtle'
                    : 'opacity-60 hover:opacity-90'
                }`}
              >
                {/* Node Box */}
                <div
                  className={`w-14 h-14 rounded-2xl flex items-center justify-center text-2xl shadow-xl transition-all relative border-2 ${
                    isUnlocked
                      ? isMaxRank
                        ? 'bg-gradient-to-br from-[#26292d] to-[#141619] border-[#D4B68C] shadow-amber-950/40 text-[#D4B68C]'
                        : 'bg-gradient-to-br from-[#1d2126] to-[#141619] border-[#B29670] shadow-amber-950/30 text-[#E0DED9]'
                      : isAvailableToLearn
                      ? 'bg-[#141619] border-dashed border-[#B29670]/80 shadow-md text-[#B29670]'
                      : 'bg-[#0d0e11] border-[#323840] text-[#969BA1]'
                  }`}
                >
                  {skill.branch === 'martial' && '⚔️'}
                  {skill.branch === 'sorcery' && '✨'}
                  {skill.branch === 'rogue' && '🗡️'}
                  {skill.branch === 'divine' && '☀️'}

                  {/* Lock icon if prerequisites not met */}
                  {isLocked && (
                    <div className="absolute inset-0 bg-black/65 rounded-2xl flex items-center justify-center">
                      <Lock className="w-4 h-4 text-[#969BA1]" />
                    </div>
                  )}

                  {/* Mastered badge checkmark */}
                  {isMaxRank && (
                    <div className="absolute -top-1.5 -right-1.5 bg-[#B29670] text-[#0d0e11] rounded-full p-0.5 shadow">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </div>
                  )}
                </div>

                {/* Rank Pill */}
                <span
                  className={`mt-1 text-[9px] font-mono font-bold px-1.5 py-0.2 rounded-full border shadow-sm ${
                    isMaxRank
                      ? 'bg-[#26292d] text-[#D4B68C] border-[#B29670]'
                      : isUnlocked
                      ? 'bg-[#1d2126] text-[#B29670] border-[#323840]'
                      : 'bg-[#0d0e11] text-[#969BA1] border-[#323840]'
                  }`}
                >
                  {skill.currentRank} / {skill.maxRank}
                </span>

                {/* Name Label */}
                <span className="text-[10px] font-bold text-[#969BA1] text-center line-clamp-1 w-20 leading-tight mt-0.5 group-hover:text-[#E0DED9]">
                  {skill.name}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Skill Detail / Inspector Modal */}
      {inspectingSkill && (
        <SkillDetailModal
          skill={inspectingSkill}
          availableSkillPoints={state.progression.skillPoints}
          canUpgrade={canUpgradeSkill(inspectingSkill)}
          canDowngrade={canDowngradeSkill(inspectingSkill)}
          onUpgrade={handleUpgradeSkill}
          onDowngrade={handleDowngradeSkill}
          onClose={() => setInspectingSkillId(null)}
        />
      )}
    </div>
  );
};
