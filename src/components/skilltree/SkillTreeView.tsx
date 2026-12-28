import React, { useState, useRef } from 'react';
import { SkillBranch, SkillNode, RPGForgeState } from '../../types/rpg';
import { SkillDetailModal } from './SkillDetailModal';
import {
  RotateCcw,
  Sparkles,
  Zap,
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
    // At least one prerequisite must have rank >= 1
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
    // Check if any child depends on this skill having rank >= 1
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
      const target = prev.skillNodes.find((s) => s.id === skillId);
      if (!target || target.currentRank <= 0) return prev;

      const nextSkills = prev.skillNodes.map((node) => {
        if (node.id === skillId) {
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
    onUpdateState((prev) => {
      let refundedPoints = 0;
      const resetNodes = prev.skillNodes.map((node) => {
        refundedPoints += node.currentRank;
        return { ...node, currentRank: 0 };
      });

      return {
        ...prev,
        skillNodes: resetNodes,
        progression: {
          ...prev.progression,
          skillPoints: prev.progression.skillPoints + refundedPoints,
        },
      };
    });
  };

  // Filter skills to display
  const displayedSkills = state.skillNodes.filter((skill) => {
    if (selectedBranch === 'all') return true;
    return skill.branch === selectedBranch;
  });

  return (
    <div className="bg-[#18202d] rounded-2xl border border-[#2b374a] shadow-lg overflow-hidden flex flex-col">
      {/* Top Toolbar */}
      <div className="p-4 border-b border-[#2b374a] bg-[#141b26] flex flex-wrap items-center justify-between gap-3">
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
                      ? 'bg-cyan-900/70 text-cyan-200 border border-cyan-500/50 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 bg-[#1c2432]'
                  }`}
                >
                  <span>{b}</span>
                  {count !== null && (
                    <span className="text-[10px] bg-[#12161f] text-cyan-400 px-1.5 py-0.2 rounded font-bold">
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
          <div className="flex items-center gap-2 bg-[#12161f] px-3 py-1.5 rounded-lg border border-[#303e54]">
            <span className="text-xs text-slate-300 font-medium">Unspent SP:</span>
            <span
              className={`text-sm font-mono font-bold px-2 py-0.5 rounded ${
                state.progression.skillPoints > 0
                  ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40 animate-pulse'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {state.progression.skillPoints}
            </span>
          </div>

          <div className="flex items-center gap-1 bg-[#1c2432] p-1 rounded-lg border border-[#2d384c]">
            <button
              onClick={() => setZoomLevel((z) => Math.max(0.7, z - 0.1))}
              className="p-1 text-slate-400 hover:text-white"
              title="Zoom Out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10px] font-mono text-slate-300 px-1">
              {Math.round(zoomLevel * 100)}%
            </span>
            <button
              onClick={() => setZoomLevel((z) => Math.min(1.4, z + 0.1))}
              className="p-1 text-slate-400 hover:text-white"
              title="Zoom In"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setZoomLevel(1)}
              className="p-1 text-slate-400 hover:text-white"
              title="Reset Zoom"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            onClick={handleResetSkillTree}
            className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 bg-[#212c3d] hover:bg-[#2b3a50] px-3 py-1.5 rounded-lg border border-[#3b4b66] transition"
            title="Refund all invested skill points"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reset Tree</span>
          </button>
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

                // Adjust positions based on branch view offset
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
                          ? '#478cbf'
                          : isPathUnlocked
                          ? '#2a638e'
                          : '#253246'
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
                        ? 'bg-gradient-to-br from-[#274b68] to-[#1d3347] border-amber-400 shadow-amber-950/40 text-amber-300'
                        : 'bg-gradient-to-br from-[#1b3d5c] to-[#162a3f] border-cyan-400 shadow-cyan-950/50 text-cyan-300'
                      : isAvailableToLearn
                      ? 'bg-[#1e2736] border-dashed border-cyan-400/80 shadow-md text-cyan-200'
                      : 'bg-[#151c27] border-slate-700 text-slate-500'
                  }`}
                >
                  {skill.branch === 'martial' && '⚔️'}
                  {skill.branch === 'sorcery' && '✨'}
                  {skill.branch === 'rogue' && '🗡️'}
                  {skill.branch === 'divine' && '☀️'}

                  {/* Lock icon if prerequisites not met */}
                  {isLocked && (
                    <div className="absolute inset-0 bg-black/60 rounded-2xl flex items-center justify-center">
                      <Lock className="w-4 h-4 text-slate-400" />
                    </div>
                  )}

                  {/* Mastered badge checkmark */}
                  {isMaxRank && (
                    <div className="absolute -top-1.5 -right-1.5 bg-amber-500 text-slate-900 rounded-full p-0.5 shadow">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </div>
                  )}
                </div>

                {/* Rank Pill */}
                <span
                  className={`mt-1 text-[9px] font-mono font-bold px-1.5 py-0.2 rounded-full border shadow-sm ${
                    isMaxRank
                      ? 'bg-amber-950 text-amber-300 border-amber-600/50'
                      : isUnlocked
                      ? 'bg-cyan-950 text-cyan-300 border-cyan-600/50'
                      : 'bg-[#12161f] text-slate-400 border-slate-700'
                  }`}
                >
                  {skill.currentRank} / {skill.maxRank}
                </span>

                {/* Name Label */}
                <span className="text-[10px] font-bold text-slate-300 text-center line-clamp-1 w-20 leading-tight mt-0.5 group-hover:text-cyan-300">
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
