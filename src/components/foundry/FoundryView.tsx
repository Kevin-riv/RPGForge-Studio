import React from 'react';

export const FoundryView: React.FC = () => {
  return (
    <div className="w-full h-[calc(100vh-140px)] bg-[#151817] border border-[#393d35] rounded-xl overflow-hidden shadow-2xl flex flex-col">
      <div className="bg-[#1d211e] px-4 py-2 border-b border-[#393d35] flex items-center justify-between text-xs text-[#a7ab9e]">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#c5ab7c]"></span>
          <span className="font-semibold text-[#e5dfd1]">Character & Sprite Foundry v0.47</span>
          <span className="text-[10px] bg-[#292e28] px-2 py-0.5 rounded text-[#c5ab7c] border border-[#494d42]">Procedural Generator & 8-Dir Exporter</span>
        </div>
        <div>
          <a
            href="/rpgforge_character_foundry_v0_47.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#c5ab7c] hover:underline flex items-center gap-1"
          >
            Open Fullscreen ↗
          </a>
        </div>
      </div>
      <iframe
        src="/rpgforge_character_foundry_v0_47.html"
        title="Character Foundry"
        className="w-full flex-1 border-0 bg-[#151817]"
      />
    </div>
  );
};
