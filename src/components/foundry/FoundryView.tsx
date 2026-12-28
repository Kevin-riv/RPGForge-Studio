import React from 'react';

export const FoundryView: React.FC = () => {
  return (
    <div className="w-full h-[calc(100vh-140px)] panel-gradient border border-[#323840] rounded-xl overflow-hidden shadow-2xl flex flex-col">
      <div className="header-gradient px-4 py-2.5 border-b border-[#323840] flex items-center justify-between text-xs text-[#969BA1]">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#B29670]"></span>
          <span className="font-semibold text-[#E0DED9]">Character & Sprite Foundry v0.47</span>
          <span className="text-[10px] bg-[#1d2126] px-2 py-0.5 rounded text-[#B29670] border border-[#323840]">Procedural Generator & 8-Dir Exporter</span>
        </div>
        <div>
          <a
            href="/rpgforge_character_foundry_v0_47.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#B29670] hover:underline flex items-center gap-1 font-medium"
          >
            Open Fullscreen ↗
          </a>
        </div>
      </div>
      <iframe
        src="/rpgforge_character_foundry_v0_47.html"
        title="Character Foundry"
        className="w-full flex-1 border-0 bg-[#0d0e11]"
      />
    </div>
  );
};
