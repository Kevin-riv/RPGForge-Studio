import React from 'react';

export const SandboxView: React.FC = () => {
  return (
    <div className="w-full h-[calc(100vh-140px)] bg-[#0b0907] border border-[#3d2f1c] rounded-xl overflow-hidden shadow-2xl flex flex-col">
      <div className="bg-[#17120c] px-4 py-2 border-b border-[#3d2f1c] flex items-center justify-between text-xs text-[#a8977a]">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#e5a93c]"></span>
          <span className="font-semibold text-[#e5d5b5]">Playable RPG Sandbox (Polished v3)</span>
          <span className="text-[10px] bg-[#211a12] px-2 py-0.5 rounded text-[#e5a93c] border border-[#3d2f1c]">3D Voxel World & Combat Prototype</span>
        </div>
        <div>
          <a
            href="/rpgforge_polished_v3.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#e5a93c] hover:underline flex items-center gap-1"
          >
            Open Fullscreen ↗
          </a>
        </div>
      </div>
      <iframe
        src="/rpgforge_polished_v3.html"
        title="RPG Sandbox"
        className="w-full flex-1 border-0 bg-[#0b0907]"
      />
    </div>
  );
};
