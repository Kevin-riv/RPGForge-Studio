import React from 'react';
import { CombatLogEntry } from '../../types/rpg';
import { Shield, Sparkles, Swords, Zap, Skull, Award } from 'lucide-react';

interface CombatLogProps {
  logs: CombatLogEntry[];
}

export const CombatLog: React.FC<CombatLogProps> = ({ logs }) => {
  return (
    <div className="bg-[#12161f] rounded-xl border border-[#273244] p-3 flex flex-col h-[280px]">
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-[#242e3d]">
        <h4 className="text-xs font-bold text-slate-300 font-mono flex items-center gap-1.5">
          <Swords className="w-3.5 h-3.5 text-cyan-400" />
          <span>Real-time Battle Log</span>
        </h4>
        <span className="text-[10px] text-slate-400 font-mono">{logs.length} events</span>
      </div>

      <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 font-mono text-xs">
        {logs.map((log) => {
          let badgeColor = 'bg-slate-800 text-slate-300 border-slate-700';
          if (log.action === 'attack') badgeColor = 'bg-amber-950/40 text-amber-300 border-amber-800/40';
          if (log.action === 'skill') badgeColor = 'bg-cyan-950/40 text-cyan-300 border-cyan-800/40';
          if (log.action === 'defeat') badgeColor = 'bg-emerald-950/40 text-emerald-300 border-emerald-800/40';
          if (log.action === 'dodge') badgeColor = 'bg-teal-950/40 text-teal-300 border-teal-800/40';
          if (log.action === 'status') badgeColor = 'bg-purple-950/40 text-purple-300 border-purple-800/40';

          return (
            <div
              key={log.id}
              className="p-1.5 rounded-lg bg-[#18202d] border border-[#232d3d] flex items-start gap-2 hover:bg-[#20293a] transition"
            >
              <span className="text-[10px] text-slate-400 shrink-0">{log.timestamp}</span>
              <span className={`text-[9px] uppercase px-1 rounded border font-semibold shrink-0 ${badgeColor}`}>
                {log.action}
              </span>
              <span className="text-[11px] text-slate-200 flex-1 leading-relaxed">
                {log.text}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
