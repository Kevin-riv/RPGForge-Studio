import React, { useRef, useState } from 'react';
import { Layers, Box, Palette } from 'lucide-react';
import { FoundryFieldSnapshot } from '../../engine/adapters/characterAdapter';
import {
  FoundryAppearanceConfig,
  ProjectCharacterRecord,
  SavedSkinPreset,
} from '../../types/project';
import { SkinPbrParams } from '../../engine/renderer/skinLayer';
import { ExperimentalMeshPreview } from './ExperimentalMeshPreview';
import { SkinStudioView } from './SkinStudioView';

type FoundryTabMode = 'voxel' | 'procedural-mesh' | 'skin-studio';

export interface FoundryViewProps {
  activeCharacter?: ProjectCharacterRecord;
  onUpdateAppearance?: (patch: Partial<FoundryAppearanceConfig>) => void;
  skinPresets?: SavedSkinPreset[];
  onSaveSkinPreset?: (name: string, params: SkinPbrParams) => void;
}

const FOUNDRY_FIELD_IDS = [
  'job',
  'sex',
  'body',
  'outfit',
  'underlayer',
  'top',
  'bottom',
  'boots',
  'waistgear',
  'headgear',
  'backgear',
  'facegear',
  'apron',
  'gloves',
  'weapon',
  'hair',
  'iris',
  'skin',
  'cloth',
  'dye',
  'hairColor',
  'trim',
  'action',
  'speed',
  'physics',
  'size',
] as const;

export const FoundryView: React.FC<FoundryViewProps> = ({
  activeCharacter,
  onUpdateAppearance,
  skinPresets,
  onSaveSkinPreset,
}) => {
  const [activeMode, setActiveMode] = useState<FoundryTabMode>('procedural-mesh');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const readFoundrySnapshot = (): FoundryFieldSnapshot | null => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) return null;
      const snap: Record<string, string> = {};
      for (const id of FOUNDRY_FIELD_IDS) {
        const el = doc.getElementById(id) as
          | HTMLInputElement
          | HTMLSelectElement
          | null;
        if (el && typeof el.value === 'string') {
          snap[id] = el.value;
        }
      }
      return snap as FoundryFieldSnapshot;
    } catch {
      return null;
    }
  };

  const modeSubtitle =
    activeMode === 'voxel'
      ? 'Stable Voxel & 8-Dir Sprite Engine'
      : activeMode === 'procedural-mesh'
        ? 'Procedural Pure-Quad Anatomy & PBR Skin Engine'
        : 'Native 7-Channel PBR Skin Texture Studio';

  return (
    <div className="w-full h-[calc(100vh-140px)] min-h-[580px] panel-gradient border border-[#323840] rounded-xl overflow-hidden shadow-2xl flex flex-col">
      <div className="header-gradient px-4 py-2 border-b border-[#323840] flex flex-wrap items-center justify-between gap-3 text-xs text-[#969BA1]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-[#E0DED9] whitespace-nowrap">
            Character Foundry v0.65
          </span>
          <span aria-hidden="true" className="text-[#41454A]">
            ·
          </span>
          <span className="text-[#969BA1] whitespace-nowrap">
            {activeCharacter ? `${activeCharacter.name} — ${modeSubtitle}` : modeSubtitle}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {/* Foundry Sub-Mode Switcher */}
          <div
            role="tablist"
            aria-label="Character foundry studio mode"
            className="flex items-center gap-1 p-0.5 bg-[#0d0e11] border border-[#323840] rounded-md overflow-x-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'procedural-mesh'}
              onClick={() => setActiveMode('procedural-mesh')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                activeMode === 'procedural-mesh'
                  ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                  : 'text-[#969BA1] hover:text-[#E0DED9]'
              }`}
            >
              <Box className="w-3.5 h-3.5" />
              <span>Procedural Character</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'skin-studio'}
              onClick={() => setActiveMode('skin-studio')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                activeMode === 'skin-studio'
                  ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                  : 'text-[#969BA1] hover:text-[#E0DED9]'
              }`}
            >
              <Palette className="w-3.5 h-3.5" />
              <span>PBR Skin Studio</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'voxel'}
              onClick={() => setActiveMode('voxel')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                activeMode === 'voxel'
                  ? 'bg-[#26292D] text-[#E0DED9] border border-[#41454A]'
                  : 'text-[#969BA1] hover:text-[#E0DED9]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-[#B29670]" />
              <span>Legacy Voxel</span>
            </button>
          </div>

          {activeMode === 'voxel' && (
            <a
              href="/rpgforge_character_foundry_v0_47.html"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#B29670] hover:underline flex items-center gap-1 font-medium whitespace-nowrap shrink-0"
            >
              Open Fullscreen ↗
            </a>
          )}
        </div>
      </div>

      {/* Legacy Foundry v0.47 Iframe (only mounted when explicitly selected) */}
      {activeMode === 'voxel' && (
        <iframe
          ref={iframeRef}
          src="/rpgforge_character_foundry_v0_47.html"
          title="Character Foundry Legacy Voxel"
          className="w-full flex-1 border-0 bg-[#0d0e11]"
        />
      )}

      {/* Native TypeScript / Three.js PBR Skin Studio (zero iframe, live shared state) */}
      {activeMode === 'skin-studio' && (
        <SkinStudioView
          embedded
          activeCharacterName={activeCharacter?.name}
          initialSkinParams={activeCharacter?.appearance.skinParams}
          skinPresets={skinPresets}
          onSaveSkinPreset={onSaveSkinPreset}
          onSkinChanged={(skinParams) => onUpdateAppearance?.({ skinParams })}
          onApplyToCharacter={() => setActiveMode('procedural-mesh')}
        />
      )}

      {/* Native TypeScript Pure-Quad Procedural Mesh, Wardrobe & Sprite Preview */}
      {activeMode === 'procedural-mesh' && (
        <ExperimentalMeshPreview
          activeCharacter={activeCharacter}
          onUpdateAppearance={onUpdateAppearance}
          onReadFoundrySnapshot={readFoundrySnapshot}
          onOpenSkinStudioTab={() => setActiveMode('skin-studio')}
        />
      )}
    </div>
  );
};
