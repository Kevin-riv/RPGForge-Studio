import React from 'react';
import { CombatLogEntry } from '../../types/rpg';
import { Swords } from 'lucide-react';

interface CombatLogProps {
  logs: CombatLogEntry[];
}

export const CombatLog: React.FC<CombatLogProps> = ({ logs }) => {
  return (
    <div className="panel-gradient rounded-2xl border border-[#323840] p-4 flex flex-col h-[280px] shadow-xl">
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-[#323840]">
        <h4 className="text-xs font-bold text-[#E0DED9] font-mono flex items-center gap-1.5">
          <Swords className="w-3.5 h-3.5 text-[#B29670]" />
          <span>Real-time Battle Log</span>
        </h4>
        <span className="text-[10px] text-[#969BA1] font-mono">{logs.length} events</span>
      </div>

      <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 font-mono text-xs">
        {logs.map((log) => {
          let badgeColor = 'bg-[#141619] text-[#969BA1] border-[#323840]';
          if (log.action === 'attack') badgeColor = 'bg-amber-950/40 text-amber-300 border-amber-800/40';
          if (log.action === 'skill') badgeColor = 'bg-[#1d2126] text-[#B29670] border-[#323840]';
          if (log.action === 'defeat') badgeColor = 'bg-emerald-950/40 text-emerald-300 border-emerald-800/40';
          if (log.action === 'dodge') badgeColor = 'bg-teal-950/40 text-teal-300 border-teal-800/40';
          if (log.action === 'status') badgeColor = 'bg-purple-950/40 text-purple-300 border-purple-800/40';

          return (
            <div
              key={log.id}
              className="p-2 rounded-lg bg-[#141619] border border-[#323840] flex items-start gap-2 hover:bg-[#1d2126] transition"
            >
              <span className="text-[10px] text-[#969BA1] shrink-0">{log.timestamp}</span>
              <span className={`text-[9px] uppercase px-1 rounded border font-semibold shrink-0 ${badgeColor}`}>
                {log.action}
              </span>
              <span className="text-[11px] text-[#E0DED9] flex-1 leading-relaxed">
                {log.text}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
