import React, { useRef, useState } from 'react';
import { Layers, Box, Palette } from 'lucide-react';
import { FoundryFieldSnapshot } from '../../engine/adapters/characterAdapter';
import {
  detectProfileFromHex,
  SkinPbrParams,
  SkinProfileId,
} from '../../engine/renderer/skinLayer';
import { ExperimentalMeshPreview } from './ExperimentalMeshPreview';

type FoundryTabMode = 'voxel' | 'procedural-mesh' | 'skin-studio';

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

const VALID_SKIN_PROFILES: readonly SkinProfileId[] = [
  'human',
  'elf',
  'green',
  'blue',
  'demon',
];

export const FoundryView: React.FC = () => {
  const [activeMode, setActiveMode] = useState<FoundryTabMode>('voxel');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const skinStudioIframeRef = useRef<HTMLIFrameElement | null>(null);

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

  const readSkinStudioSnapshot = (): Partial<SkinPbrParams> | null => {
    try {
      const doc = skinStudioIframeRef.current?.contentDocument;
      if (!doc) return null;

      const readString = (id: string): string | undefined => {
        const el = doc.getElementById(id) as
          | HTMLInputElement
          | HTMLSelectElement
          | null;
        return el && typeof el.value === 'string' && el.value.length > 0
          ? el.value
          : undefined;
      };

      const readNumber = (id: string): number | undefined => {
        const raw = readString(id);
        if (raw === undefined) return undefined;
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? parsed : undefined;
      };

      const colorHex = readString('paramColor');
      if (!colorHex) return null;

      const activePreset = doc.querySelector(
        '.skin-preset.border-amber-500\\/60'
      ) as HTMLElement | null;
      const rawProfile = activePreset?.dataset?.profile;
      const skinProfile: SkinProfileId =
        rawProfile &&
        (VALID_SKIN_PROFILES as readonly string[]).includes(rawProfile)
          ? (rawProfile as SkinProfileId)
          : detectProfileFromHex(colorHex);

      const snapshot: Partial<SkinPbrParams> = {
        colorHex,
        skinProfile,
      };

      const luminosity = readNumber('paramLuminosity');
      if (luminosity !== undefined) snapshot.luminosity = luminosity;
      const grooveScale = readNumber('paramScale');
      if (grooveScale !== undefined) snapshot.grooveScale = grooveScale;
      const diffuseStrength = readNumber('paramDiffuse');
      if (diffuseStrength !== undefined)
        snapshot.diffuseStrength = diffuseStrength;
      const normalStrength = readNumber('paramNormal');
      if (normalStrength !== undefined)
        snapshot.normalStrength = normalStrength;
      const furrowWidth = readNumber('paramFurrow');
      if (furrowWidth !== undefined) snapshot.furrowWidth = furrowWidth;
      const aniso = readNumber('paramAniso');
      if (aniso !== undefined) snapshot.aniso = aniso;
      const macroFolds = readNumber('paramFolds');
      if (macroFolds !== undefined) snapshot.macroFolds = macroFolds;
      const warp = readNumber('paramWarp');
      if (warp !== undefined) snapshot.warp = warp;
      const poreDepth = readNumber('paramPores');
      if (poreDepth !== undefined) snapshot.poreDepth = poreDepth;
      const smoothBase = readNumber('paramSmooth');
      if (smoothBase !== undefined) snapshot.smoothBase = smoothBase;
      const lightAngle = readNumber('paramLightAngle');
      if (lightAngle !== undefined) snapshot.lightAngle = lightAngle;
      const repeat = readNumber('paramRepeat');
      if (repeat !== undefined) snapshot.repeat = repeat;
      const seed = readNumber('paramSeed');
      if (seed !== undefined) snapshot.seed = Math.round(seed);

      return snapshot;
    } catch {
      return null;
    }
  };

  const modeSubtitle =
    activeMode === 'voxel'
      ? 'Stable Voxel & 8-Dir Sprite Engine'
      : activeMode === 'procedural-mesh'
        ? 'Procedural Anatomy & PBR Skin Engine'
        : 'Standalone 7-Channel PBR Skin Texture Studio';

  const fullscreenHref =
    activeMode === 'skin-studio'
      ? '/procedural_pbr_skin_studio.html'
      : '/rpgforge_character_foundry_v0_47.html';

  return (
    <div className="w-full h-[calc(100vh-140px)] min-h-[580px] panel-gradient border border-[#323840] rounded-xl overflow-hidden shadow-2xl flex flex-col">
      <div className="header-gradient px-4 py-2 border-b border-[#323840] flex flex-wrap items-center justify-between gap-3 text-xs text-[#969BA1]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-[#E0DED9] whitespace-nowrap">
            Character Foundry v0.47
          </span>
          <span aria-hidden="true" className="text-[#41454A]">
            ·
          </span>
          <span className="text-[#969BA1] whitespace-nowrap">
            {modeSubtitle}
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
              aria-selected={activeMode === 'voxel'}
              onClick={() => setActiveMode('voxel')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                activeMode === 'voxel'
                  ? 'bg-[#26292D] text-[#E0DED9] border border-[#41454A]'
                  : 'text-[#969BA1] hover:text-[#E0DED9]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-[#B29670]" />
              <span>Voxel Engine (Default)</span>
            </button>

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
              <span>Procedural Mesh (Experimental)</span>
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
          </div>

          <a
            href={fullscreenHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#B29670] hover:underline flex items-center gap-1 font-medium whitespace-nowrap shrink-0"
          >
            Open Fullscreen ↗
          </a>
        </div>
      </div>

      {/* Preserved Foundry v0.47 Iframe (kept mounted so user session persists across toggles) */}
      <iframe
        ref={iframeRef}
        src="/rpgforge_character_foundry_v0_47.html"
        title="Character Foundry"
        className={
          activeMode === 'voxel'
            ? 'w-full flex-1 border-0 bg-[#0d0e11]'
            : 'hidden'
        }
      />

      {/* Standalone PBR Skin Studio Iframe (kept mounted so user tweaks persist & can be pulled into 3D mesh) */}
      <iframe
        ref={skinStudioIframeRef}
        src="/procedural_pbr_skin_studio.html"
        title="Procedural PBR Skin Texture Studio"
        className={
          activeMode === 'skin-studio'
            ? 'w-full flex-1 border-0 bg-[#020617]'
            : 'hidden'
        }
      />

      {/* Non-Destructive Experimental Procedural Mesh Preview with Integrated PBR Skin Engine */}
      {activeMode === 'procedural-mesh' && (
        <ExperimentalMeshPreview
          onReadFoundrySnapshot={readFoundrySnapshot}
          onReadSkinStudioSnapshot={readSkinStudioSnapshot}
          onOpenSkinStudioTab={() => setActiveMode('skin-studio')}
        />
      )}
    </div>
  );
};

