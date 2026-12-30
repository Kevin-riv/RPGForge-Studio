import React, { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, RotateCcw, Sparkles } from 'lucide-react';
import {
  DEFAULT_SKIN_PBR_PARAMS,
  ProceduralSkinTextureSet,
  SKIN_MAP_CHANNELS,
  SKIN_PROFILES,
  SKIN_SURFACE_PRESETS,
  SKIN_TONE_PRESETS,
  SkinMapChannelId,
  SkinPbrParams,
  SkinProfileId,
  SkinSurfacePresetId,
  applySkinLuminosity,
  createProceduralSkinTextures,
  detectProfileFromHex,
  downloadSkinMapPng,
  hexToRgb,
  rgbToHex,
} from '../../engine/renderer/skinLayer';

export interface SkinInspectorPanelProps {
  skinParams: SkinPbrParams;
  textureSet: ProceduralSkinTextureSet | null;
  onChangeParams: (next: Partial<SkinPbrParams>) => void;
  onResetParams: () => void;
  onSyncFromSkinStudio?: () => void;
  onOpenSkinStudioTab?: () => void;
}

interface SkinSliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  defaultValue: number;
  onChange: (val: number) => void;
}

const SkinSlider: React.FC<SkinSliderProps> = ({
  id,
  label,
  value,
  min,
  max,
  step,
  displayValue,
  defaultValue,
  onChange,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-xs gap-2">
      <label htmlFor={id} className="text-[#969BA1] truncate">
        {label}
      </label>
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="font-mono tabular-nums text-[#E0DED9]">{displayValue}</span>
        {Math.abs(value - defaultValue) > step * 0.25 && (
          <button
            type="button"
            onClick={() => onChange(defaultValue)}
            title={`Reset ${label}`}
            className="text-[#B29670] hover:text-[#D4B68C] p-0.5 rounded cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
    <input
      id={id}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      onDoubleClick={() => onChange(defaultValue)}
      className="w-full accent-[#B29670] cursor-pointer"
    />
  </div>
);

const ChannelThumbnail: React.FC<{
  sourceCanvas?: HTMLCanvasElement;
  label: string;
  active: boolean;
  onClick: () => void;
}> = ({ sourceCanvas, label, active, onClick }) => {
  const thumbRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const dst = thumbRef.current;
    if (!dst || !sourceCanvas) return;
    const ctx = dst.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, dst.width, dst.height);
    ctx.drawImage(sourceCanvas, 0, 0, dst.width, dst.height);
  }, [sourceCanvas]);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md p-1 border text-left transition flex flex-col gap-1 cursor-pointer ${
        active
          ? 'bg-[#B29670]/15 border-[#B29670] text-[#E0DED9]'
          : 'bg-[#0d0e11] border-[#323840] hover:border-[#555b66] text-[#969BA1]'
      }`}
    >
      <canvas
        ref={thumbRef}
        width={64}
        height={64}
        className="w-full aspect-square rounded bg-[#090a0d] block"
      />
      <span className="text-[9px] font-medium truncate w-full text-center">
        {label}
      </span>
    </button>
  );
};

export const SkinInspectorPanel: React.FC<SkinInspectorPanelProps> = ({
  skinParams,
  textureSet,
  onChangeParams,
  onResetParams,
  onSyncFromSkinStudio,
  onOpenSkinStudioTab,
}) => {
  const [activeChannel, setActiveChannel] = useState<SkinMapChannelId>('diffuse');
  const [activeSurface, setActiveSurface] = useState<SkinSurfacePresetId | 'custom'>('realistic');
  const [exporting, setExporting] = useState(false);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [adjR, adjG, adjB] = applySkinLuminosity(
    hexToRgb(skinParams.colorHex),
    skinParams.luminosity
  );
  const adjustedHex = rgbToHex(adjR, adjG, adjB);

  const humanPresets = SKIN_TONE_PRESETS.filter((p) => p.category === 'human');
  const fantasyPresets = SKIN_TONE_PRESETS.filter((p) => p.category === 'fantasy');
  const activeChannelMeta =
    SKIN_MAP_CHANNELS.find((c) => c.id === activeChannel) ?? SKIN_MAP_CHANNELS[0];
  const activeSourceCanvas = textureSet?.canvases?.[activeChannel];

  useEffect(() => {
    const dst = previewCanvasRef.current;
    if (!dst || !activeSourceCanvas) return;
    const ctx = dst.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, dst.width, dst.height);
    ctx.drawImage(activeSourceCanvas, 0, 0, dst.width, dst.height);
  }, [activeSourceCanvas, activeChannel]);

  const applySurfacePreset = (presetId: SkinSurfacePresetId) => {
    const spec = SKIN_SURFACE_PRESETS[presetId];
    setActiveSurface(presetId);
    onChangeParams({
      grooveScale: spec.grooveScale,
      diffuseStrength: spec.diffuseStrength,
      normalStrength: spec.normalStrength,
      furrowWidth: spec.furrowWidth,
      aniso: spec.aniso,
      macroFolds: spec.macroFolds,
      warp: spec.warp,
      poreDepth: spec.poreDepth,
      smoothBase: spec.smoothBase,
    });
  };

  const handleMicroChange = (patch: Partial<SkinPbrParams>) => {
    setActiveSurface('custom');
    onChangeParams(patch);
  };

  const exportHighResMaps = (channels: SkinMapChannelId[]) => {
    setExporting(true);
    window.setTimeout(() => {
      try {
        const hiRes = createProceduralSkinTextures({ ...skinParams, size: 1024 });
        try {
          channels.forEach((ch, idx) => {
            const c = hiRes.canvases?.[ch];
            if (c) {
              window.setTimeout(() => {
                downloadSkinMapPng(c, `rpgforge_skin_${skinParams.skinProfile}_1024_${ch}.png`);
              }, idx * 140);
            }
          });
        } finally {
          hiRes.dispose();
        }
      } finally {
        setExporting(false);
      }
    }, 16);
  };

  return (
    <section className="space-y-4">
      {/* Studio Bridge Row */}
      {(onSyncFromSkinStudio || onOpenSkinStudioTab) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {onSyncFromSkinStudio && (
            <button
              type="button"
              onClick={onSyncFromSkinStudio}
              className="flex-1 px-2.5 py-1.5 rounded bg-[#191b1e] hover:bg-[#23272e] border border-[#323840] text-[11px] font-medium text-[#E0DED9] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3 text-[#B29670]" />
              <span>Pull from Skin Studio</span>
            </button>
          )}
          {onOpenSkinStudioTab && (
            <button
              type="button"
              onClick={onOpenSkinStudioTab}
              className="px-2.5 py-1.5 rounded bg-[#B29670]/15 hover:bg-[#B29670]/25 border border-[#B29670]/40 text-[11px] font-medium text-[#D4B68C] flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              <span>Full Studio ↗</span>
            </button>
          )}
        </div>
      )}

      {/* 1. Base Complexion & Fantasy Profiles */}
      <div className="space-y-2.5 pb-3 border-b border-[#323840]">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#969BA1]">
            Base Complexion
          </span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#B29670]/15 text-[#D4B68C] border border-[#B29670]/30">
            {SKIN_PROFILES[skinParams.skinProfile].label}
          </span>
        </div>

        {/* Custom Color Picker + Readout */}
        <div className="flex items-center gap-2 bg-[#0d0e11] border border-[#323840] rounded-lg p-1.5">
          <input
            type="color"
            aria-label="Base skin color"
            value={skinParams.colorHex}
            onChange={(e) => {
              const hex = e.target.value;
              onChangeParams({
                colorHex: hex,
                skinProfile: detectProfileFromHex(hex),
              });
            }}
            className="w-8 h-8 rounded bg-transparent border-0 cursor-pointer shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-mono text-[#E0DED9] truncate">
              RGB({adjR}, {adjG}, {adjB})
            </div>
            <div className="text-[10px] font-mono text-[#969BA1] truncate">
              {skinParams.luminosity === 0
                ? skinParams.colorHex.toLowerCase()
                : `${adjustedHex} (${skinParams.luminosity > 0 ? '+' : ''}${Math.round(
                    skinParams.luminosity
                  )}% lum)`}
            </div>
          </div>
          {skinParams.luminosity !== 0 && (
            <span
              title="Luminosity-adjusted skin swatch"
              className="w-6 h-6 rounded border border-white/20 shrink-0"
              style={{ backgroundColor: adjustedHex }}
            />
          )}
        </div>

        {/* Human Tones */}
        <div>
          <div className="text-[10px] uppercase tracking-wider text-[#969BA1] mb-1">
            Human Tones
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {humanPresets.map((preset) => {
              const selected =
                skinParams.colorHex.toLowerCase() === preset.hex.toLowerCase() &&
                skinParams.skinProfile === preset.profile;
              return (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() =>
                    onChangeParams({
                      colorHex: preset.hex,
                      skinProfile: preset.profile,
                      luminosity: 0,
                    })
                  }
                  className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border transition cursor-pointer ${
                    selected
                      ? 'bg-[#26292D] border-[#B29670] text-[#E0DED9]'
                      : 'bg-[#0d0e11] border-[#323840] hover:border-[#555b66] text-[#969BA1]'
                  }`}
                >
                  <span
                    className="w-5 h-5 rounded-full border border-white/20"
                    style={{ backgroundColor: preset.hex }}
                  />
                  <span className="text-[10px] truncate w-full text-center">
                    {preset.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Fantasy & Creature Tones */}
        <div>
          <div className="text-[10px] uppercase tracking-wider text-[#969BA1] mb-1">
            Fantasy & Creature
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {fantasyPresets.map((preset) => {
              const selected =
                skinParams.colorHex.toLowerCase() === preset.hex.toLowerCase() &&
                skinParams.skinProfile === preset.profile;
              return (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() =>
                    onChangeParams({
                      colorHex: preset.hex,
                      skinProfile: preset.profile,
                      luminosity: 0,
                    })
                  }
                  className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border transition cursor-pointer ${
                    selected
                      ? 'bg-[#26292D] border-[#B29670] text-[#E0DED9]'
                      : 'bg-[#0d0e11] border-[#323840] hover:border-[#555b66] text-[#969BA1]'
                  }`}
                >
                  <span
                    className="w-5 h-5 rounded-full border border-white/25"
                    style={{ backgroundColor: preset.hex }}
                  />
                  <span className="text-[10px] truncate w-full text-center">
                    {preset.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Profile SSS Override */}
        <div>
          <label
            htmlFor="skin-profile-select"
            className="block text-[10px] uppercase tracking-wider text-[#969BA1] mb-1"
          >
            SSS & Chromophore Profile
          </label>
          <select
            id="skin-profile-select"
            value={skinParams.skinProfile}
            onChange={(e) =>
              onChangeParams({ skinProfile: e.target.value as SkinProfileId })
            }
            className="w-full rounded bg-[#0d0e11] border border-[#323840] px-2 py-1 text-xs text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
          >
            {(Object.keys(SKIN_PROFILES) as SkinProfileId[]).map((pid) => (
              <option key={pid} value={pid}>
                {SKIN_PROFILES[pid].label}
              </option>
            ))}
          </select>
        </div>

        {/* Color Luminosity */}
        <SkinSlider
          id="skin-luminosity"
          label="Color Luminosity"
          value={skinParams.luminosity}
          min={-50}
          max={50}
          step={1}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.luminosity}
          displayValue={`${skinParams.luminosity > 0 ? '+' : ''}${Math.round(
            skinParams.luminosity
          )}%`}
          onChange={(v) => onChangeParams({ luminosity: v })}
        />
      </div>

      {/* 2. Surface Realism Presets & Micro-Detail */}
      <div className="space-y-3 pb-3 border-b border-[#323840]">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#969BA1]">
            Micro-Detail & Scale
          </span>
          {textureSet && (
            <span className="text-[10px] font-mono text-[#969BA1]">
              ~{textureSet.pxPerFacet.toFixed(1)} px/facet
            </span>
          )}
        </div>

        {/* Surface Realism Presets */}
        <div className="grid grid-cols-2 gap-1.5">
          {(Object.keys(SKIN_SURFACE_PRESETS) as SkinSurfacePresetId[]).map((key) => {
            const spec = SKIN_SURFACE_PRESETS[key];
            const active = activeSurface === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => applySurfacePreset(key)}
                className={`py-1.5 px-2 rounded border text-[11px] font-medium transition cursor-pointer ${
                  active
                    ? 'bg-[#B29670]/20 border-[#B29670] text-[#E0DED9]'
                    : 'bg-[#0d0e11] border-[#323840] hover:border-[#555b66] text-[#969BA1]'
                }`}
              >
                {spec.label}
              </button>
            );
          })}
        </div>

        <SkinSlider
          id="skin-scale"
          label="Detail Scale"
          value={skinParams.grooveScale}
          min={0.5}
          max={2.5}
          step={0.1}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.grooveScale}
          displayValue={`${skinParams.grooveScale.toFixed(1)}×`}
          onChange={(v) => handleMicroChange({ grooveScale: v })}
        />
        <div className="grid grid-cols-4 gap-1">
          {[0.5, 1.0, 1.5, 2.0].map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => handleMicroChange({ grooveScale: z })}
              className={`py-1 rounded text-[10px] font-mono border cursor-pointer ${
                Math.abs(skinParams.grooveScale - z) < 0.05
                  ? 'bg-[#B29670]/20 border-[#B29670] text-[#D4B68C]'
                  : 'bg-[#0d0e11] border-[#323840] text-[#969BA1] hover:text-[#E0DED9]'
              }`}
            >
              {z.toFixed(1)}×
            </button>
          ))}
        </div>

        <SkinSlider
          id="skin-diffuse-str"
          label="Diffuse Detail Strength"
          value={skinParams.diffuseStrength}
          min={0}
          max={1}
          step={0.02}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.diffuseStrength}
          displayValue={`${Math.round(skinParams.diffuseStrength * 100)}%`}
          onChange={(v) => handleMicroChange({ diffuseStrength: v })}
        />

        <SkinSlider
          id="skin-normal"
          label="Normal Relief (3×3 Scharr)"
          value={skinParams.normalStrength}
          min={0.1}
          max={4.5}
          step={0.05}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.normalStrength}
          displayValue={skinParams.normalStrength.toFixed(2)}
          onChange={(v) => handleMicroChange({ normalStrength: v })}
        />

        <SkinSlider
          id="skin-furrow"
          label="V-Furrow Width"
          value={skinParams.furrowWidth}
          min={0.03}
          max={0.28}
          step={0.01}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.furrowWidth}
          displayValue={skinParams.furrowWidth.toFixed(2)}
          onChange={(v) => handleMicroChange({ furrowWidth: v })}
        />

        <SkinSlider
          id="skin-aniso"
          label="Tension Stretch (Langer)"
          value={skinParams.aniso}
          min={1.0}
          max={1.65}
          step={0.02}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.aniso}
          displayValue={`${skinParams.aniso.toFixed(2)}×`}
          onChange={(v) => handleMicroChange({ aniso: v })}
        />

        <SkinSlider
          id="skin-folds"
          label="Langer Macro Folds"
          value={skinParams.macroFolds}
          min={0}
          max={1}
          step={0.02}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.macroFolds}
          displayValue={`${Math.round(skinParams.macroFolds * 100)}%`}
          onChange={(v) => handleMicroChange({ macroFolds: v })}
        />

        <SkinSlider
          id="skin-warp"
          label="Organic Warp"
          value={skinParams.warp}
          min={0}
          max={0.6}
          step={0.02}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.warp}
          displayValue={skinParams.warp.toFixed(2)}
          onChange={(v) => handleMicroChange({ warp: v })}
        />

        <SkinSlider
          id="skin-pores"
          label="Junction Pores"
          value={skinParams.poreDepth}
          min={0}
          max={0.8}
          step={0.02}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.poreDepth}
          displayValue={`${Math.round(skinParams.poreDepth * 100)}%`}
          onChange={(v) => handleMicroChange({ poreDepth: v })}
        />

        <SkinSlider
          id="skin-smooth"
          label="Smoothness / Sebum"
          value={skinParams.smoothBase}
          min={25}
          max={125}
          step={1}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.smoothBase}
          displayValue={String(Math.round(skinParams.smoothBase))}
          onChange={(v) => handleMicroChange({ smoothBase: v })}
        />
      </div>

      {/* 3. Studio Lighting, Repeat & Seed */}
      <div className="space-y-3 pb-3 border-b border-[#323840]">
        <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#969BA1]">
          Lighting, Scale & Seed
        </span>

        <SkinSlider
          id="skin-light-angle"
          label="Key Light Angle"
          value={skinParams.lightAngle}
          min={-90}
          max={90}
          step={1}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.lightAngle}
          displayValue={`${Math.round(skinParams.lightAngle)}°`}
          onChange={(v) => onChangeParams({ lightAngle: v })}
        />

        <SkinSlider
          id="skin-repeat"
          label="3D Micro-Tile Scale"
          value={skinParams.repeat}
          min={1}
          max={4}
          step={1}
          defaultValue={DEFAULT_SKIN_PBR_PARAMS.repeat}
          displayValue={`${Math.round(skinParams.repeat)}×`}
          onChange={(v) => onChangeParams({ repeat: v })}
        />

        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label htmlFor="skin-seed" className="block text-[10px] text-[#969BA1] mb-1">
              Random Seed
            </label>
            <input
              id="skin-seed"
              type="number"
              min={1}
              max={99999}
              value={skinParams.seed}
              onChange={(e) => {
                const n = Math.max(
                  1,
                  Math.min(99999, parseInt(e.target.value, 10) || DEFAULT_SKIN_PBR_PARAMS.seed)
                );
                onChangeParams({ seed: n });
              }}
              className="w-full rounded bg-[#0d0e11] border border-[#323840] px-2 py-1 text-xs font-mono text-[#E0DED9]"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              onChangeParams({ seed: Math.floor(Math.random() * 90000) + 1000 })
            }
            className="px-2.5 py-1.5 rounded bg-[#191b1e] hover:bg-[#26292D] border border-[#323840] text-xs text-[#E0DED9] cursor-pointer"
          >
            New Seed
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setActiveSurface('realistic');
            onResetParams();
          }}
          className="w-full py-1.5 rounded bg-[#0d0e11] hover:bg-[#191b1e] border border-[#323840] text-xs text-[#969BA1] hover:text-[#D4B68C] transition cursor-pointer"
        >
          Reset to Realistic Defaults (Seed 42)
        </button>
      </div>

      {/* 4. 7-Channel PBR Map Inspector & 1K PNG Export */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#969BA1]">
            7-Channel PBR Maps
          </span>
          <span className="text-[10px] font-mono text-[#B29670]">
            {activeChannelMeta.label}
          </span>
        </div>

        {/* Active Channel Enlarged Preview */}
        <div className="rounded-lg bg-[#0d0e11] border border-[#323840] p-2 space-y-1.5">
          <canvas
            ref={previewCanvasRef}
            width={220}
            height={220}
            className="w-full aspect-square rounded border border-[#23272e] bg-[#090a0d] block"
          />
          <div className="text-[10px] text-[#969BA1] leading-snug">
            <span className="text-[#E0DED9] font-medium">{activeChannelMeta.title}:</span>{' '}
            {activeChannelMeta.desc}
          </div>
        </div>

        {/* 7-Channel Filmstrip */}
        <div className="grid grid-cols-4 gap-1.5">
          {SKIN_MAP_CHANNELS.map((ch) => (
            <ChannelThumbnail
              key={ch.id}
              sourceCanvas={textureSet?.canvases?.[ch.id]}
              label={ch.label}
              active={activeChannel === ch.id}
              onClick={() => setActiveChannel(ch.id)}
            />
          ))}
        </div>

        {/* 1024x1024 PNG Export Actions */}
        <div className="flex items-center gap-1.5 pt-1">
          <button
            type="button"
            disabled={exporting}
            onClick={() => exportHighResMaps([activeChannel])}
            className="flex-1 px-2.5 py-1.5 rounded bg-[#191b1e] hover:bg-[#26292D] border border-[#323840] text-[11px] text-[#E0DED9] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3 h-3 text-[#B29670]" />
            <span>Save {activeChannelMeta.label} (1K)</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => exportHighResMaps(SKIN_MAP_CHANNELS.map((c) => c.id))}
            className="px-2.5 py-1.5 rounded bg-[#B29670]/15 hover:bg-[#B29670]/25 border border-[#B29670]/40 text-[11px] font-semibold text-[#D4B68C] cursor-pointer disabled:opacity-50"
          >
            {exporting ? 'Exporting…' : 'All 7 PNGs'}
          </button>
        </div>
      </div>
    </section>
  );
};
