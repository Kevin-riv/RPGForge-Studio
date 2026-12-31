import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Box,
  Download,
  Grid2x2,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import {
  DEFAULT_SKIN_PBR_PARAMS,
  ProceduralSkinTextureSet,
  SKIN_MAP_CHANNELS,
  SKIN_PROFILES,
  SkinMapChannelId,
  createProceduralSkinTextures,
  downloadSkinMapPng,
} from '../../engine/renderer/skinLayer';
import { SkinInspectorPanel } from './SkinInspectorPanel';
import { sanitizeSkinPbrParams, useSharedSkinParams } from './useSharedSkinParams';
import type { SavedSkinPreset } from '../../types/project';
import type { SkinPbrParams } from '../../engine/renderer/skinLayer';

export interface SkinStudioViewProps {
  /** Compact height/layout when nested inside FoundryView vs standalone top tab. */
  embedded?: boolean;
  /** Optional button to jump straight to the full 3D character mesh with current skin applied. */
  onApplyToCharacter?: () => void;
  activeCharacterName?: string;
  initialSkinParams?: SkinPbrParams;
  skinPresets?: SavedSkinPreset[];
  onSaveSkinPreset?: (name: string, params: SkinPbrParams) => void;
  onSkinChanged?: (params: SkinPbrParams) => void;
}

type SkinStageMode = '3d' | '2d' | 'all';

const ChannelCard: React.FC<{
  channelId: SkinMapChannelId;
  label: string;
  title: string;
  desc: string;
  canvas?: HTMLCanvasElement;
  selected: boolean;
  onSelect: () => void;
  onExport: () => void;
}> = ({ label, title, desc, canvas, selected, onSelect, onExport }) => {
  const dstRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const dst = dstRef.current;
    if (!dst || !canvas) return;
    const ctx = dst.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, dst.width, dst.height);
    ctx.drawImage(canvas, 0, 0, dst.width, dst.height);
  }, [canvas]);

  return (
    <div
      className={`rounded-xl border p-2.5 flex flex-col gap-2 transition ${
        selected
          ? 'bg-[#B29670]/12 border-[#B29670]'
          : 'bg-[#121418] border-[#323840] hover:border-[#4b525c]'
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        className="w-full text-left cursor-pointer group"
      >
        <canvas
          ref={dstRef}
          width={256}
          height={256}
          className="w-full aspect-square rounded-lg bg-[#090a0d] border border-[#23272e] block group-hover:border-[#B29670]/60 transition"
        />
      </button>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#E0DED9] truncate">{label}</div>
          <div className="text-[10px] text-[#969BA1] truncate" title={desc}>
            {title}
          </div>
        </div>
        <button
          type="button"
          onClick={onExport}
          title={`Download ${label} PNG`}
          className="p-1.5 rounded bg-[#1d2126] hover:bg-[#26292D] border border-[#323840] text-[#B29670] shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

export const SkinStudioView: React.FC<SkinStudioViewProps> = ({
  embedded = false,
  onApplyToCharacter,
  activeCharacterName,
  initialSkinParams,
  skinPresets,
  onSaveSkinPreset,
  onSkinChanged,
}) => {
  const { skinParams, updateSkinParams, resetSkinParams } = useSharedSkinParams();
  const [presetNameInput, setPresetNameInput] = useState('');
  const [stageMode, setStageMode] = useState<SkinStageMode>('3d');
  const [activeChannel, setActiveChannel] = useState<SkinMapChannelId>('diffuse');
  const [resolution, setResolution] = useState<256 | 512 | 1024>(512);
  const [autoRotate, setAutoRotate] = useState<boolean>(true);
  const [webglUnavailable, setWebglUnavailable] = useState<boolean>(false);

  const lastExternalSkinSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialSkinParams) return;
    const sig = JSON.stringify(initialSkinParams);
    if (lastExternalSkinSigRef.current === sig) return;
    lastExternalSkinSigRef.current = sig;
    updateSkinParams(initialSkinParams);
  }, [initialSkinParams, updateSkinParams]);

  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const stage2dCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const threeStateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshPhysicalMaterial>;
    keyLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    pmrem: THREE.PMREMGenerator;
    envRT: THREE.WebGLRenderTarget;
    yaw: number;
    pitch: number;
    distance: number;
    autoSpin: boolean;
  } | null>(null);

  // Synthesize full 7-channel PBR texture suite in TypeScript whenever parameters or resolution change
  const textureSet: ProceduralSkinTextureSet = useMemo(() => {
    return createProceduralSkinTextures(resolution, {
      ...skinParams,
      size: resolution,
    });
  }, [skinParams, resolution]);

  useEffect(() => {
    return () => {
      textureSet.dispose();
    };
  }, [textureSet]);

  // Initialize hardware-accelerated Three.js 3D PBR preview sphere
  useEffect(() => {
    const host = stageHostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setWebglUnavailable(true);
      setStageMode('all');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.setSize(
      Math.max(300, host.clientWidth),
      Math.max(300, host.clientHeight)
    );
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090b0f');

    const camera = new THREE.PerspectiveCamera(
      34,
      Math.max(300, host.clientWidth) / Math.max(300, host.clientHeight),
      0.1,
      20
    );

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.72;

    const hemi = new THREE.HemisphereLight(0xfff4e8, 0x1b1e24, 0.42);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.9);
    keyLight.position.set(1.8, 1.6, 2.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xffcfb3, 0.9);
    rimLight.position.set(-2.0, 0.9, -2.2);
    scene.add(rimLight);

    const geometry = new THREE.SphereGeometry(0.82, 96, 64);
    const material = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.0,
      clearcoat: 0.44,
      clearcoatRoughness: 0.45,
      sheen: 0.28,
      sheenRoughness: 0.72,
      sheenColor: new THREE.Color('#f7c6ae'),
    });
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);

    const state = {
      renderer,
      scene,
      camera,
      mesh,
      keyLight,
      rimLight,
      pmrem,
      envRT,
      yaw: 0.4,
      pitch: 0.14,
      distance: 2.85,
      autoSpin: true,
    };
    threeStateRef.current = state;

    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const dom = renderer.domElement;

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      dom.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      state.yaw -= (e.clientX - lastX) * 0.008;
      state.pitch = Math.max(-1.1, Math.min(1.1, state.pitch + (e.clientY - lastY) * 0.007));
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      dragging = false;
      if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      state.distance = Math.max(1.7, Math.min(4.6, state.distance + e.deltaY * 0.002));
    };

    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('pointermove', onMove);
    dom.addEventListener('pointerup', onUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      const w = Math.max(200, host.clientWidth);
      const h = Math.max(200, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(host);

    let rafId = 0;
    const tick = () => {
      rafId = window.requestAnimationFrame(tick);
      if (state.autoSpin && !dragging) {
        state.yaw += 0.004;
      }
      const cP = Math.cos(state.pitch);
      camera.position.set(
        state.distance * Math.sin(state.yaw) * cP,
        state.distance * Math.sin(state.pitch),
        state.distance * Math.cos(state.yaw) * cP
      );
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('wheel', onWheel);
      geometry.dispose();
      material.dispose();
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
      threeStateRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (threeStateRef.current) {
      threeStateRef.current.autoSpin = autoRotate;
    }
  }, [autoRotate]);

  // Ensure WebGL camera & canvas size are refreshed when toggling back to 3D mode after container was display:none
  useEffect(() => {
    if (stageMode !== '3d' || webglUnavailable) return;
    const raf = window.requestAnimationFrame(() => {
      const host = stageHostRef.current;
      const st = threeStateRef.current;
      if (!host || !st) return;
      const w = Math.max(200, host.clientWidth);
      const h = Math.max(200, host.clientHeight);
      st.camera.aspect = w / h;
      st.camera.updateProjectionMatrix();
      st.renderer.setSize(w, h);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [stageMode, webglUnavailable]);

  // Apply synthesized 7-channel maps & lighting onto 3D sphere material
  useEffect(() => {
    const st = threeStateRef.current;
    if (!st) return;

    const repeat = Math.max(1, Math.round(skinParams.repeat));
    const maps = [
      textureSet.diffuseMap,
      textureSet.normalMap,
      textureSet.roughnessMap,
      textureSet.aoMap,
      textureSet.clearcoatMap,
    ];
    for (const m of maps) {
      if (m) m.repeat.set(repeat, repeat);
    }

    const mat = st.mesh.material;
    mat.map = textureSet.diffuseMap ?? null;
    mat.normalMap = textureSet.normalMap ?? null;
    mat.normalScale.set(skinParams.normalStrength * 0.72, skinParams.normalStrength * 0.72);
    mat.roughnessMap = textureSet.roughnessMap ?? null;
    mat.aoMap = textureSet.aoMap ?? null;
    mat.aoMapIntensity = 0.55 + skinParams.diffuseStrength * 0.35;
    mat.clearcoat = textureSet.profile?.clearcoat ?? 0.44;
    mat.clearcoatRoughnessMap = textureSet.clearcoatMap ?? null;
    mat.needsUpdate = true;

    const profile = SKIN_PROFILES[skinParams.skinProfile] ?? SKIN_PROFILES.human;
    st.rimLight.color.setHex(profile.rimHex);
    st.renderer.toneMappingExposure = profile.exposure;

    const rad = (skinParams.lightAngle * Math.PI) / 180;
    st.keyLight.position.set(Math.sin(rad) * 3.1, 1.75, Math.cos(rad) * 2.8);
  }, [textureSet, skinParams]);

  // Render enlarged 2D channel preview when in 2D mode
  useEffect(() => {
    if (stageMode !== '2d') return;
    const dst = stage2dCanvasRef.current;
    const src = textureSet.canvases?.[activeChannel];
    if (!dst || !src) return;
    const ctx = dst.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, dst.width, dst.height);
    ctx.drawImage(src, 0, 0, dst.width, dst.height);
  }, [stageMode, activeChannel, textureSet]);

  const activeMeta =
    SKIN_MAP_CHANNELS.find((c) => c.id === activeChannel) ?? SKIN_MAP_CHANNELS[0];

  const handleExportAll = () => {
    const hi = createProceduralSkinTextures(1024, { ...skinParams, size: 1024 });
    try {
      for (const ch of SKIN_MAP_CHANNELS) {
        const c = hi.canvases?.[ch.id];
        if (c) downloadSkinMapPng(c, `rpgforge_skin_${ch.id}_1024.png`);
      }
    } finally {
      hi.dispose();
    }
  };

  return (
    <div
      className={
        embedded
          ? 'flex-1 min-h-0 flex flex-col bg-[#0d0e11] text-[#E0DED9]'
          : 'w-full h-[calc(100vh-140px)] min-h-[580px] panel-gradient border border-[#323840] rounded-xl overflow-hidden shadow-2xl flex flex-col text-[#E0DED9]'
      }
    >
      {/* Top Toolbar */}
      <div className="header-gradient px-4 py-2.5 border-b border-[#323840] flex flex-wrap items-center justify-between gap-3 text-xs text-[#969BA1]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-semibold text-[#E0DED9] whitespace-nowrap">
            Native PBR Skin Studio
          </span>
          <span className="text-[10px] bg-[#1d2126] px-2 py-0.5 rounded text-[#B29670] border border-[#323840] whitespace-nowrap hidden sm:inline">
            7-Channel Seamless Voronoi · Synced to Procedural Mesh
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Stage Mode Switcher */}
          <div className="flex items-center gap-1 p-0.5 bg-[#0d0e11] border border-[#323840] rounded-md">
            {!webglUnavailable && (
              <button
                type="button"
                onClick={() => setStageMode('3d')}
                className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 cursor-pointer transition ${
                  stageMode === '3d'
                    ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                    : 'text-[#969BA1] hover:text-[#E0DED9]'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                <span>3D PBR</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setStageMode('2d')}
              className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 cursor-pointer transition ${
                stageMode === '2d'
                  ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                  : 'text-[#969BA1] hover:text-[#E0DED9]'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>2D Channel</span>
            </button>
            <button
              type="button"
              onClick={() => setStageMode('all')}
              className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 cursor-pointer transition ${
                stageMode === 'all'
                  ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                  : 'text-[#969BA1] hover:text-[#E0DED9]'
              }`}
            >
              <Grid2x2 className="w-3.5 h-3.5" />
              <span>All 7 Maps</span>
            </button>
          </div>

          <select
            aria-label="Preview Resolution"
            value={resolution}
            onChange={(e) => setResolution(Number(e.target.value) as 256 | 512 | 1024)}
            className="bg-[#0d0e11] border border-[#323840] rounded-md px-2 py-1 text-xs font-mono text-[#E0DED9] cursor-pointer"
          >
            <option value={256}>256×256 Fast</option>
            <option value={512}>512×512 Crisp</option>
            <option value={1024}>1024×1024 1K</option>
          </select>

          <button
            type="button"
            onClick={handleExportAll}
            className="px-2.5 py-1 rounded-md bg-[#B29670]/15 hover:bg-[#B29670]/25 border border-[#B29670]/40 text-xs font-semibold text-[#D4B68C] flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export 7 PNGs (1K)</span>
          </button>

          {onApplyToCharacter && (
            <button
              type="button"
              onClick={onApplyToCharacter}
              className="px-2.5 py-1 rounded-md bg-[#26292D] hover:bg-[#323840] border border-[#B29670]/50 text-xs font-semibold text-[#E0DED9] cursor-pointer"
            >
              View on 3D Character →
            </button>
          )}
        </div>
      </div>

      {/* Main Split Stage + Inspector */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left Stage */}
        <div className="flex-1 min-h-[340px] relative bg-[#090b0f] flex flex-col overflow-hidden">
          {/* 3D WebGL Sphere Viewport (kept mounted to avoid WebGL context churn) */}
          <div
            className={
              stageMode === '3d' && !webglUnavailable
                ? 'relative flex-1 w-full h-full'
                : 'hidden'
            }
          >
            <div
              ref={stageHostRef}
              className="w-full h-full cursor-grab active:cursor-grabbing"
            />
            <div className="absolute bottom-3 left-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAutoRotate((v) => !v)}
                className="px-2.5 py-1 rounded bg-[#14171d]/90 border border-[#323840] text-xs text-[#E0DED9] flex items-center gap-1.5 cursor-pointer hover:border-[#B29670]"
              >
                {autoRotate ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                <span>{autoRotate ? 'Pause Spin' : 'Auto Spin'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (threeStateRef.current) {
                    threeStateRef.current.yaw = 0.4;
                    threeStateRef.current.pitch = 0.14;
                    threeStateRef.current.distance = 2.85;
                  }
                }}
                className="px-2 py-1 rounded bg-[#14171d]/90 border border-[#323840] text-xs text-[#969BA1] hover:text-[#E0DED9] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset View</span>
              </button>
            </div>
          </div>

          {/* 2D Single Channel Enlarged View */}
          {stageMode === '2d' && (
            <div className="flex-1 p-5 flex flex-col items-center justify-center gap-3 overflow-auto">
              <div className="flex flex-wrap items-center gap-1.5">
                {SKIN_MAP_CHANNELS.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setActiveChannel(ch.id)}
                    className={`px-2.5 py-1 rounded text-xs cursor-pointer border transition ${
                      activeChannel === ch.id
                        ? 'bg-[#B29670] text-[#0d0e11] border-[#B29670] font-semibold'
                        : 'bg-[#14171d] text-[#969BA1] border-[#323840] hover:text-[#E0DED9]'
                    }`}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>
              <canvas
                ref={stage2dCanvasRef}
                width={512}
                height={512}
                className="w-full max-w-[440px] aspect-square rounded-xl border border-[#323840] bg-[#090a0d] shadow-2xl"
              />
              <div className="text-center max-w-md">
                <div className="text-xs font-semibold text-[#E0DED9]">
                  {activeMeta.title} ({resolution}×{resolution})
                </div>
                <div className="text-[11px] text-[#969BA1] mt-0.5">{activeMeta.desc}</div>
              </div>
            </div>
          )}

          {/* All 7 Channels Grid View */}
          {stageMode === 'all' && (
            <div className="flex-1 p-4 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 content-start">
              {SKIN_MAP_CHANNELS.map((ch) => (
                <ChannelCard
                  key={ch.id}
                  channelId={ch.id}
                  label={ch.label}
                  title={ch.title}
                  desc={ch.desc}
                  canvas={textureSet.canvases?.[ch.id]}
                  selected={activeChannel === ch.id}
                  onSelect={() => {
                    setActiveChannel(ch.id);
                    setStageMode('2d');
                  }}
                  onExport={() => {
                    const hi = createProceduralSkinTextures(1024, {
                      ...skinParams,
                      size: 1024,
                    });
                    try {
                      const c = hi.canvases?.[ch.id];
                      if (c) downloadSkinMapPng(c, `rpgforge_skin_${ch.id}_1024.png`);
                    } finally {
                      hi.dispose();
                    }
                  }}
                />
              ))}
            </div>
          )}
        </div>

        {/* Right Controls Inspector */}
        <aside className="w-full lg:w-[340px] xl:w-[360px] border-t lg:border-t-0 lg:border-l border-[#323840] bg-[#14161a] p-4 overflow-y-auto max-h-[420px] lg:max-h-none space-y-4">
          {onSaveSkinPreset && (
            <div className="p-2.5 rounded-lg bg-[#101215] border border-[#323840] space-y-2">
              <div className="text-[11px] font-semibold text-[#E0DED9]">
                Project Skin Library{activeCharacterName ? ` · ${activeCharacterName}` : ''}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  placeholder="Preset name…"
                  value={presetNameInput}
                  onChange={(e) => setPresetNameInput(e.target.value)}
                  className="flex-1 bg-[#141619] border border-[#323840] rounded px-2 py-1 text-xs text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const label = presetNameInput.trim() || `${skinParams.skinProfile} ${skinParams.colorHex}`;
                    onSaveSkinPreset(label, skinParams);
                    setPresetNameInput('');
                  }}
                  className="px-2.5 py-1 text-xs font-semibold bg-[#B29670] hover:bg-[#D4B68C] text-[#0d0e11] rounded cursor-pointer"
                >
                  Save
                </button>
              </div>
              {skinPresets && skinPresets.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {skinPresets.slice(0, 6).map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => {
                        updateSkinParams(sp.params);
                        onSkinChanged?.(sp.params);
                      }}
                      className="px-2 py-0.5 text-[11px] rounded bg-[#191B1E] border border-[#323840] text-[#E0DED9] hover:border-[#B29670] flex items-center gap-1 cursor-pointer"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-xs border border-black/30"
                        style={{ backgroundColor: sp.params.colorHex }}
                      />
                      <span>{sp.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <SkinInspectorPanel
            skinParams={skinParams}
            textureSet={textureSet}
            onChangeParams={(patch) => {
              const next = sanitizeSkinPbrParams({ ...skinParams, ...patch }, skinParams);
              lastExternalSkinSigRef.current = JSON.stringify(next);
              updateSkinParams(patch);
              onSkinChanged?.(next);
            }}
            onResetParams={() => {
              const resetNext = { ...DEFAULT_SKIN_PBR_PARAMS };
              lastExternalSkinSigRef.current = JSON.stringify(resetNext);
              resetSkinParams();
              onSkinChanged?.(resetNext);
            }}
          />
        </aside>
      </div>
    </div>
  );
};
