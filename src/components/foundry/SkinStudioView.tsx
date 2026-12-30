import React from 'react';

export const SkinStudioView: React.FC = () => {
  return (
    <div className="w-full h-[calc(100vh-140px)] min-h-[580px] panel-gradient border border-[#323840] rounded-xl overflow-hidden shadow-2xl flex flex-col">
      <div className="header-gradient px-4 py-2.5 border-b border-[#323840] flex items-center justify-between gap-3 text-xs text-[#969BA1]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-[#B29670] shrink-0" />
          <span className="font-semibold text-[#E0DED9] whitespace-nowrap">
            Procedural PBR Skin Texture Studio
          </span>
          <span className="text-[10px] bg-[#1d2126] px-2 py-0.5 rounded text-[#B29670] border border-[#323840] whitespace-nowrap hidden sm:inline">
            7-Channel Rotated Voronoi PBR &amp; 3D Inspector
          </span>
        </div>
        <a
          href="/procedural_pbr_skin_studio.html"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#B29670] hover:underline flex items-center gap-1 font-medium whitespace-nowrap shrink-0"
        >
          Open Fullscreen ↗
        </a>
      </div>
      <iframe
        src="/procedural_pbr_skin_studio.html"
        title="Procedural PBR Skin Texture Studio"
        className="w-full flex-1 border-0 bg-[#020617]"
      />
    </div>
  );
};
