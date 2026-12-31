import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RotateCcw,
  RefreshCw,
  Grid3x3,
  Box,
  Play,
  Pause,
  SlidersHorizontal,
  Ruler,
  Crosshair,
  Eye,
  SplitSquareVertical,
  Columns,
  Scissors,
  Upload,
  Download,
  Layers,
  X,
} from 'lucide-react';
import {
  AnatomicalLandmark,
  BodyPresetId,
  CharacterDefinition,
  ProceduralEngineVersion,
} from '../../engine/types';
import {
  createCharacterDefinitionFromPreset,
  DualCharacterEngineRouter,
  FoundryFieldSnapshot,
  fromFoundrySnapshot,
  mapDefinitionToFullBodyParams,
} from '../../engine/adapters/characterAdapter';
import {
  BODY_PRESET_LIST,
  BODY_PRESETS,
  DEFAULT_FULL_BODY_PARAMS,
  FULL_BODY_PARAM_META,
  FullBodyParams,
  ParamRangeMeta,
  QUAD_LOD_PROFILES,
} from '../../engine/procedural/presets';
import {
  createDefaultQuadAnatomyControls,
  QuadAnatomyControls,
} from '../../engine/procedural/quadAnatomy/params';
import {
  QuadBodyGenerationResult,
  QuadLodProfileId,
} from '../../engine/procedural/quadAnatomy/quadBodyGenerator';
import { computeAnatomicalProportions } from '../../engine/procedural/proportions';
import {
  ANATOMICAL_REGION_COLORS,
  ANATOMICAL_REGION_NAMES,
} from '../../engine/procedural/sculptFields';
import {
  ProceduralViewportRenderer,
  RenderColorMode,
} from '../../engine/renderer/viewportRenderer';
import {
  ThreeColorMode,
  ThreeComparisonMode,
  ThreeFocusRegion,
  ThreeProceduralViewport,
  ThreeProjectionMode,
  ThreeViewportStats,
} from '../../engine/renderer/threeViewport';
import {
  DEFAULT_SKIN_PBR_PARAMS,
  ProceduralSkinTextureSet,
  SkinPbrParams,
} from '../../engine/renderer/skinLayer';
import {
  CORE_RPG_ANIMATION_NAMES,
  CoreRpgAnimationName,
} from '../../engine/procedural/animations';
import {
  downloadGlbBlob,
  exportCharacterToGlb,
} from '../../engine/exporter/glbExporter';
import {
  downloadBlobFile,
  downloadTextFile,
  export8DirSpriteSheet,
} from '../../engine/exporter/spriteSheetExporter';
import {
  PROCEDURAL_HAIR_STYLES,
  ProceduralHairStyleId,
} from '../../engine/procedural/wardrobe/hairGenerator';
import {
  assembleCharacterWardrobe,
  BootsGarmentId,
  BottomGarmentId,
  CapeStyleId,
  DEFAULT_WARDROBE_CONFIG,
  GlovesGarmentId,
  hasAnyClothingEquipped,
  ProceduralWardrobeConfig,
  stripAllClothing,
  stripAllWardrobe,
  TopGarmentId,
  WARDROBE_PRESETS,
} from '../../engine/procedural/wardrobe/clothingGenerator';
import { SkinInspectorPanel } from './SkinInspectorPanel';
import { useSharedSkinParams } from './useSharedSkinParams';
import type { FoundryAppearanceConfig, ProjectCharacterRecord } from '../../types/project';
import { matchWardrobeToRpgState } from '../../services/projectStore';

export interface ExperimentalMeshPreviewProps {
  activeCharacter?: ProjectCharacterRecord;
  onUpdateAppearance?: (patch: Partial<FoundryAppearanceConfig>) => void;
  onReadFoundrySnapshot?: () => FoundryFieldSnapshot | null;
  onOpenSkinStudioTab?: () => void;
}

type DirectionId = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW' | '3/4';
type InspectorTab = 'body' | 'chest' | 'head' | 'handsfeet' | 'wardrobe' | 'skin' | 'lod';

const COLOR_MODES: { id: ThreeColorMode; label: string }[] = [
  { id: 'clay', label: 'Clay' },
  { id: 'skin', label: 'Skin' },
  { id: 'smooth', label: 'Smooth' },
  { id: 'region', label: 'Regions' },
  { id: 'curvature', label: 'Curvature' },
];

const DIRECTION_PRESETS: { id: DirectionId; label: string; yaw: number; pitch: number }[] = [
  { id: '3/4', label: '3/4', yaw: 0.56, pitch: 0.14 },
  { id: 'N', label: 'N', yaw: 0, pitch: 0.04 },
  { id: 'NE', label: 'NE', yaw: Math.PI * 0.25, pitch: 0.06 },
  { id: 'E', label: 'E', yaw: Math.PI * 0.5, pitch: 0.04 },
  { id: 'SE', label: 'SE', yaw: Math.PI * 0.75, pitch: 0.06 },
  { id: 'S', label: 'S', yaw: Math.PI, pitch: 0.04 },
  { id: 'SW', label: 'SW', yaw: -Math.PI * 0.75, pitch: 0.06 },
  { id: 'W', label: 'W', yaw: -Math.PI * 0.5, pitch: 0.04 },
  { id: 'NW', label: 'NW', yaw: -Math.PI * 0.25, pitch: 0.06 },
];

const FOCUS_REGIONS: { id: ThreeFocusRegion; label: string }[] = [
  { id: 'full', label: 'Full' },
  { id: 'head', label: 'Head/Ears' },
  { id: 'torso', label: 'Torso' },
  { id: 'shoulder', label: 'Shoulder' },
  { id: 'hip', label: 'Pelvis' },
  { id: 'hands', label: 'Hands' },
  { id: 'feet', label: 'Feet' },
];

const INSPECTOR_TABS: { id: InspectorTab; label: string }[] = [
  { id: 'body', label: 'Body' },
  { id: 'chest', label: 'Chest' },
  { id: 'head', label: 'Head' },
  { id: 'handsfeet', label: 'Digits' },
  { id: 'wardrobe', label: 'Gear' },
  { id: 'skin', label: 'Skin' },
  { id: 'lod', label: 'LOD' },
];

const QUAD_LOD_KEYS: QuadLodProfileId[] = [
  'npc-low',
  'player-medium',
  'hero-high',
  'sculpting-preview',
];

function linearArrToHex(rgb: readonly [number, number, number]): string {
  const byte = (c: number) =>
    Math.round(Math.max(0, Math.min(1, Math.pow(c, 1 / 2.2))) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${byte(rgb[0])}${byte(rgb[1])}${byte(rgb[2])}`;
}

function isQuadResult(res: unknown): res is QuadBodyGenerationResult {
  return (
    typeof res === 'object' &&
    res !== null &&
    'engineVersion' in res &&
    (res as QuadBodyGenerationResult).engineVersion === 'm04.2-quad'
  );
}

interface SliderRowProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  onChange: (val: number) => void;
  onReset?: () => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  id,
  label,
  value,
  min,
  max,
  step,
  displayValue,
  onChange,
  onReset,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-xs gap-2">
      <label htmlFor={id} className="text-[#969BA1] truncate">
        {label}
      </label>
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="font-mono tabular-nums text-[#E0DED9]">{displayValue}</span>
        {onReset && (
          <button
            type="button"
            onClick={onReset}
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
      className="w-full accent-[#B29670] cursor-pointer"
    />
  </div>
);

export const ExperimentalMeshPreview: React.FC<ExperimentalMeshPreviewProps> = ({
  activeCharacter,
  onUpdateAppearance,
  onReadFoundrySnapshot,
  onOpenSkinStudioTab,
}) => {
  const router = useMemo(() => new DualCharacterEngineRouter(), []);
  const swRenderer = useMemo(() => new ProceduralViewportRenderer(), []);

  const [engineVersion, setEngineVersion] = useState<ProceduralEngineVersion>('m04.2');
  const [rendererBackend, setRendererBackend] = useState<'webgl' | 'software'>('webgl');
  const [quadLod, setQuadLod] = useState<QuadLodProfileId>('hero-high');
  const [comparisonMode, setComparisonMode] = useState<ThreeComparisonMode>('single');
  const [definition, setDefinition] = useState<CharacterDefinition>(() =>
    createCharacterDefinitionFromPreset('masculine-average')
  );
  const [params, setParams] = useState<FullBodyParams>(DEFAULT_FULL_BODY_PARAMS);
  const [quadControls, setQuadControls] = useState<QuadAnatomyControls>(() =>
    createDefaultQuadAnatomyControls('male')
  );
  const {
    skinParams,
    updateSkinParams,
    resetSkinParams,
  } = useSharedSkinParams();
  const [skinTextureSet, setSkinTextureSet] = useState<ProceduralSkinTextureSet | null>(null);
  const [activeTab, setActiveTab] = useState<InspectorTab>('body');
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  // Viewport inspection controls
  const [direction, setDirection] = useState<DirectionId>('3/4');
  const [focusRegion, setFocusRegion] = useState<ThreeFocusRegion>('full');
  const [projection, setProjection] = useState<ThreeProjectionMode>('perspective');
  const [colorMode, setColorMode] = useState<ThreeColorMode>('skin');
  const [showWireframe, setShowWireframe] = useState<boolean>(false);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showHeightRuler, setShowHeightRuler] = useState<boolean>(true);
  const [showJoints, setShowJoints] = useState<boolean>(false);
  const [showSymmetryGuide, setShowSymmetryGuide] = useState<boolean>(false);
  const [autoSpin, setAutoSpin] = useState<boolean>(false);
  const [sliceEnabled, setSliceEnabled] = useState<boolean>(false);
  const [sliceHeightRatio, setSliceHeightRatio] = useState<number>(0.58);
  const [activeAnimation, setActiveAnimation] = useState<CoreRpgAnimationName>('Rest (A-Pose)');
  const [animPlaying, setAnimPlaying] = useState<boolean>(false);
  const [animSpeed, setAnimSpeed] = useState<number>(1.0);
  const [wardrobeConfig, setWardrobeConfig] = useState<ProceduralWardrobeConfig>(
    DEFAULT_WARDROBE_CONFIG
  );
  const [exportingGlb, setExportingGlb] = useState<boolean>(false);
  const [exportingSprites, setExportingSprites] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Optional isolated reference GLB state
  const [refLabel, setRefLabel] = useState<string | null>(null);
  const [showReferenceMesh, setShowReferenceMesh] = useState<boolean>(true);
  const [referenceOpacity, setReferenceOpacity] = useState<number>(0.45);
  const [referenceOffsetX, setReferenceOffsetX] = useState<number>(0.78);

  const [vpStats, setVpStats] = useState<ThreeViewportStats>({
    isSoftwareGl: false,
    renderMs: 0,
    sliceCircumferenceCm: null,
    referenceLoaded: false,
  });

  const threeMountRef = useRef<HTMLDivElement | null>(null);
  const threeRef = useRef<ThreeProceduralViewport | null>(null);
  const swCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const swContainerRef = useRef<HTMLDivElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);

  const generation = useMemo(() => {
    return router.generate('procedural-mesh', definition, {
      engineVersion,
      lodProfile: engineVersion === 'm02.5' && quadLod === 'sculpting-preview' ? 'hero-high' : quadLod,
      detailScale: params.detailScale,
      bodyOverrides: params,
      quadControls,
    });
  }, [router, definition, engineVersion, quadLod, params, quadControls]);

  const secondaryGeneration = useMemo(() => {
    if (comparisonMode === 'single') return null;
    if (comparisonMode === 'before-after') {
      return router.generate('procedural-mesh', definition, {
        engineVersion: 'm02.5',
        lodProfile: quadLod === 'sculpting-preview' ? 'hero-high' : quadLod,
        detailScale: params.detailScale,
        bodyOverrides: params,
      });
    }
    // M / F split comparison
    const oppPreset: BodyPresetId =
      params.sex === 'male' ? 'feminine-average' : 'masculine-average';
    const oppDef = createCharacterDefinitionFromPreset(oppPreset, { seed: params.seed });
    return router.generate('procedural-mesh', oppDef, {
      engineVersion,
      lodProfile: quadLod === 'sculpting-preview' ? 'hero-high' : quadLod,
      quadControls: createDefaultQuadAnatomyControls(oppDef.identity.sex),
    });
  }, [router, comparisonMode, definition, engineVersion, quadLod, params, quadControls]);

  const proportions = useMemo(() => computeAnatomicalProportions(params), [params]);
  const activePresetDefaults = BODY_PRESETS[params.presetId].params;
  const quadInfo = isQuadResult(generation) ? generation : null;

  const wardrobeBundle = useMemo(
    () =>
      assembleCharacterWardrobe(
        generation.mesh,
        (generation.landmarks as AnatomicalLandmark[] | undefined) ?? [],
        wardrobeConfig,
        quadInfo?.quadMesh.subTags
      ),
    [generation, quadInfo, wardrobeConfig]
  );

  const secondaryWardrobeBundle = useMemo(() => {
    if (!secondaryGeneration) return undefined;
    return assembleCharacterWardrobe(
      secondaryGeneration.mesh,
      (secondaryGeneration.landmarks as AnatomicalLandmark[] | undefined) ?? [],
      wardrobeConfig,
      isQuadResult(secondaryGeneration) ? secondaryGeneration.quadMesh.subTags : undefined
    );
  }, [secondaryGeneration, wardrobeConfig]);

  // Mount Three.js WebGL viewport once inside isolated ref container
  useEffect(() => {
    if (rendererBackend !== 'webgl') return;
    const mount = threeMountRef.current;
    if (!mount) return;
    try {
      const vp = new ThreeProceduralViewport(
        mount,
        {
          colorMode,
          projection,
          showWireframe,
          showGrid,
          showHeightRuler,
          showJoints,
          showSymmetryGuide,
          sliceEnabled,
          sliceHeightRatio,
          comparisonMode,
          showReferenceMesh,
          referenceOpacity,
          referenceOffsetX,
        },
        (stats) => setVpStats(stats)
      );
      threeRef.current = vp;
      setSkinTextureSet(vp.getSkinTextures());
      return () => {
        vp.dispose();
        threeRef.current = null;
      };
    } catch {
      setRendererBackend('software');
    }
  }, [rendererBackend]);

  // Push generated geometry updates without recreating WebGL context or resetting orbit
  useEffect(() => {
    const vp = threeRef.current;
    if (!vp) return;
    vp.setMeshes(
      {
        mesh: generation.mesh,
        quadWirePositions: quadInfo?.quadWirePositions,
        landmarks: generation.landmarks as AnatomicalLandmark[] | undefined,
        wardrobe: wardrobeBundle,
      },
      secondaryGeneration
        ? {
            mesh: secondaryGeneration.mesh,
            quadWirePositions: isQuadResult(secondaryGeneration)
              ? secondaryGeneration.quadWirePositions
              : undefined,
            landmarks: secondaryGeneration.landmarks as AnatomicalLandmark[] | undefined,
            wardrobe: secondaryWardrobeBundle,
          }
        : null
    );
  }, [generation, secondaryGeneration, quadInfo, wardrobeBundle, secondaryWardrobeBundle, rendererBackend]);

  // Push shading, overlay, slice, comparison, and reference options
  useEffect(() => {
    const vp = threeRef.current;
    if (!vp) return;
    vp.setOptions({
      colorMode,
      projection,
      showWireframe,
      showGrid,
      showHeightRuler,
      showJoints,
      showSymmetryGuide,
      sliceEnabled,
      sliceHeightRatio,
      comparisonMode,
      showReferenceMesh,
      referenceOpacity,
      referenceOffsetX,
    });
  }, [
    colorMode,
    projection,
    showWireframe,
    showGrid,
    showHeightRuler,
    showJoints,
    showSymmetryGuide,
    sliceEnabled,
    sliceHeightRatio,
    comparisonMode,
    showReferenceMesh,
    referenceOpacity,
    referenceOffsetX,
    rendererBackend,
  ]);

  useEffect(() => {
    threeRef.current?.setAutoSpin(autoSpin);
  }, [autoSpin]);

  useEffect(() => {
    threeRef.current?.setAnimation(activeAnimation, {
      playing: animPlaying,
      speed: animSpeed,
    });
  }, [activeAnimation, animPlaying, animSpeed, rendererBackend]);

  // Debounced live PBR skin texture synthesis & atmosphere update
  useEffect(() => {
    const vp = threeRef.current;
    if (!vp) return;
    const timer = window.setTimeout(() => {
      const nextSet = vp.updateSkin(skinParams);
      setSkinTextureSet(nextSet);
    }, 45);
    return () => window.clearTimeout(timer);
  }, [skinParams, rendererBackend]);

  const getAppearanceSig = (
    charId: string,
    app: NonNullable<ExperimentalMeshPreviewProps['activeCharacter']>['appearance']
  ) =>
    JSON.stringify({
      charId,
      bodyPresetId: app.bodyPresetId,
      engineVersion: app.engineVersion,
      quadLod: app.quadLod,
      v21Enabled: app.v21Enabled,
      armAbductionDeg: app.armAbductionDeg,
      wardrobeConfig: app.wardrobeConfig,
      skinParams: app.skinParams,
    });

  const handleSkinParamsChange = (patch: Partial<SkinPbrParams>) => {
    setColorMode('skin');
    updateSkinParams(patch);
    if (activeCharacter && onUpdateAppearance) {
      const nextSkin = { ...skinParams, ...patch };
      lastSyncedAppearanceSigRef.current = getAppearanceSig(activeCharacter.id, {
        ...activeCharacter.appearance,
        skinParams: nextSkin,
      });
      onUpdateAppearance({ skinParams: nextSkin });
    }
    if (patch.colorHex) {
      setParams((prev) => ({ ...prev, skinToneHex: patch.colorHex! }));
    }
  };

  // Sync Foundry geometry, skin, and modular wardrobe whenever active character OR external appearance (Undo/Redo/Reset/Preset) changes
  const lastSyncedAppearanceSigRef = useRef<string | null>(null);
  const skipInitialPersistRef = useRef<boolean>(true);
  useEffect(() => {
    if (!activeCharacter) return;
    const incomingSig = getAppearanceSig(activeCharacter.id, activeCharacter.appearance);
    if (lastSyncedAppearanceSigRef.current === incomingSig) return;
    lastSyncedAppearanceSigRef.current = incomingSig;

    const app = activeCharacter.appearance;
    const spec = BODY_PRESETS[app.bodyPresetId] ?? BODY_PRESETS['masculine-average'];
    const nextDef = createCharacterDefinitionFromPreset(app.bodyPresetId, {
      skinAndHair: {
        skinToneHex: app.skinParams.colorHex,
        hairColorHex: app.wardrobeConfig.hairColorHex,
        hairStyleId: app.wardrobeConfig.hairStyle,
        eyeColorHex: '#5b7288',
      },
    });
    setEngineVersion(app.engineVersion);
    setQuadLod(app.quadLod);
    setDefinition(nextDef);
    setParams({
      ...spec.params,
      skinToneHex: app.skinParams.colorHex,
      lodProfile: app.quadLod === 'sculpting-preview' ? 'hero-high' : app.quadLod,
    });
    const nextQuad = createDefaultQuadAnatomyControls(spec.sex);
    nextQuad.v21Sculpt.enabled = app.v21Enabled;
    nextQuad.armAbductionDeg = app.armAbductionDeg;
    setQuadControls(nextQuad);
    setWardrobeConfig(app.wardrobeConfig);
    updateSkinParams(app.skinParams);
    setSyncNotice(`Loaded ${activeCharacter.name} (${activeCharacter.rpgState.characterClass.name})`);
  }, [activeCharacter, updateSkinParams]);

  const appearanceSyncTargetRef = useRef({ activeCharacter, onUpdateAppearance });
  appearanceSyncTargetRef.current = { activeCharacter, onUpdateAppearance };

  // Persist user edits to wardrobe, LOD, engine version, v21 sculpt & pose back into RPGForgeProject
  useEffect(() => {
    const { activeCharacter: currChar, onUpdateAppearance: persistAppearance } =
      appearanceSyncTargetRef.current;
    if (!currChar || !persistAppearance) return;
    if (skipInitialPersistRef.current) {
      skipInitialPersistRef.current = false;
      return;
    }
    const candidateSig = getAppearanceSig(currChar.id, {
      ...currChar.appearance,
      engineVersion,
      quadLod,
      wardrobeConfig,
      v21Enabled: quadControls.v21Sculpt.enabled,
      armAbductionDeg: quadControls.armAbductionDeg,
    });
    if (candidateSig === lastSyncedAppearanceSigRef.current) return;

    const timer = window.setTimeout(() => {
      const latest = appearanceSyncTargetRef.current;
      if (!latest.activeCharacter || !latest.onUpdateAppearance) return;
      lastSyncedAppearanceSigRef.current = candidateSig;
      latest.onUpdateAppearance({
        engineVersion,
        quadLod,
        wardrobeConfig,
        v21Enabled: quadControls.v21Sculpt.enabled,
        armAbductionDeg: quadControls.armAbductionDeg,
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [
    engineVersion,
    quadLod,
    wardrobeConfig,
    quadControls.v21Sculpt.enabled,
    quadControls.armAbductionDeg,
  ]);

  // Offline software Z-buffer fallback renderer when user switches to SW Canvas or WebGL fails
  useEffect(() => {
    if (rendererBackend !== 'software') return;
    const canvas = swCanvasRef.current;
    const container = swContainerRef.current;
    if (!canvas || !container) return;

    const dir = DIRECTION_PRESETS.find((d) => d.id === direction) ?? DIRECTION_PRESETS[0];
    const swMode: RenderColorMode =
      colorMode === 'smooth' ? 'clay' : (colorMode as RenderColorMode);

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width));
      const h = Math.max(360, Math.floor(rect.height));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const stats = swRenderer.render(
        ctx,
        w,
        h,
        generation.mesh,
        { yaw: dir.yaw, pitch: dir.pitch, zoom: 1.0 },
        {
          wireframe: showWireframe,
          shaded: true,
          showGrid,
          showHeightRuler,
          showJoints,
          showSymmetryGuide,
          colorMode: swMode,
          projection,
          landmarks: generation.landmarks,
        }
      );
      setVpStats((prev) => ({ ...prev, isSoftwareGl: true, renderMs: stats.renderMs }));
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(container);
    return () => ro.disconnect();
  }, [
    rendererBackend,
    generation,
    direction,
    colorMode,
    showWireframe,
    showGrid,
    showHeightRuler,
    showJoints,
    showSymmetryGuide,
    projection,
    swRenderer,
  ]);

  const selectDirection = (dirId: DirectionId) => {
    setAutoSpin(false);
    setDirection(dirId);
    const d = DIRECTION_PRESETS.find((x) => x.id === dirId) ?? DIRECTION_PRESETS[0];
    threeRef.current?.focusCamera(d.yaw, d.pitch, focusRegion);
  };

  const selectFocus = (region: ThreeFocusRegion) => {
    setAutoSpin(false);
    setFocusRegion(region);
    const d = DIRECTION_PRESETS.find((x) => x.id === direction) ?? DIRECTION_PRESETS[0];
    threeRef.current?.focusCamera(d.yaw, d.pitch, region);
  };

  const resetView = () => {
    setAutoSpin(false);
    setDirection('3/4');
    setFocusRegion('full');
    setProjection('perspective');
    threeRef.current?.focusCamera(DIRECTION_PRESETS[0].yaw, DIRECTION_PRESETS[0].pitch, 'full');
  };

  const applyPreset = (presetId: BodyPresetId) => {
    const spec = BODY_PRESETS[presetId];
    const nextDef = createCharacterDefinitionFromPreset(presetId, {
      seed: params.seed,
      skinAndHair: { ...definition.skinAndHair, skinToneHex: params.skinToneHex },
    });
    setDefinition(nextDef);
    setParams({
      ...spec.params,
      skinToneHex: params.skinToneHex,
      seed: params.seed,
      lodProfile: quadLod === 'sculpting-preview' ? 'hero-high' : quadLod,
      detailScale: params.detailScale,
    });
    const nextQuad = createDefaultQuadAnatomyControls(spec.sex);
    setQuadControls(nextQuad);
    setSyncNotice(null);
    if (activeCharacter && onUpdateAppearance) {
      lastSyncedAppearanceSigRef.current = getAppearanceSig(activeCharacter.id, {
        ...activeCharacter.appearance,
        bodyPresetId: presetId,
        v21Enabled: nextQuad.v21Sculpt.enabled,
        armAbductionDeg: nextQuad.armAbductionDeg,
      });
      onUpdateAppearance({
        bodyPresetId: presetId,
        v21Enabled: nextQuad.v21Sculpt.enabled,
        armAbductionDeg: nextQuad.armAbductionDeg,
      });
    }
  };

  const syncFromProjectOrFoundry = () => {
    if (activeCharacter) {
      const matched = matchWardrobeToRpgState(activeCharacter.rpgState, wardrobeConfig);
      setWardrobeConfig(matched);
      onUpdateAppearance?.({ wardrobeConfig: matched });
      setSyncNotice(
        `Matched gear to ${activeCharacter.name} (${activeCharacter.rpgState.characterClass.name})`
      );
      return;
    }
    if (!onReadFoundrySnapshot) return;
    const snap = onReadFoundrySnapshot();
    if (!snap) {
      setSyncNotice('Foundry state unavailable yet.');
      return;
    }
    const nextDef = fromFoundrySnapshot(snap);
    setDefinition(nextDef);
    setParams((prev) =>
      mapDefinitionToFullBodyParams(nextDef, {
        lodProfile: quadLod === 'sculpting-preview' ? 'hero-high' : quadLod,
        detailScale: prev.detailScale,
      })
    );
    setQuadControls(createDefaultQuadAnatomyControls(nextDef.identity.sex));
    const prof = nextDef.identity.profession.toLowerCase();
    const matchedPreset =
      prof.includes('mage') || prof.includes('wizard') || prof.includes('cleric')
        ? WARDROBE_PRESETS.find((w) => w.id === 'mage')
        : prof.includes('knight') || prof.includes('paladin') || prof.includes('warrior')
        ? WARDROBE_PRESETS.find((w) => w.id === 'knight')
        : prof.includes('ranger') || prof.includes('rogue') || prof.includes('scout')
        ? WARDROBE_PRESETS.find((w) => w.id === 'ranger')
        : nextDef.clothingAndEquipment.topGarment &&
            nextDef.clothingAndEquipment.topGarment !== 'none'
        ? WARDROBE_PRESETS.find((w) => w.id === 'adventurer')
        : WARDROBE_PRESETS.find((w) => w.id === 'unarmored');
    setWardrobeConfig((prev) => ({
      ...prev,
      ...(matchedPreset?.config ?? {}),
      hairColorHex: nextDef.skinAndHair.hairColorHex || prev.hairColorHex,
    }));
    setSyncNotice(
      `Synced ${nextDef.identity.profession} (${BODY_PRESETS[nextDef.identity.presetId ?? 'masculine-average'].label})`
    );
  };

  const resetAllParams = () => {
    const nextDef = createCharacterDefinitionFromPreset(params.presetId);
    const nextQuad = createDefaultQuadAnatomyControls(BODY_PRESETS[params.presetId].sex);
    setDefinition(nextDef);
    setParams({
      ...BODY_PRESETS[params.presetId].params,
      lodProfile: quadLod === 'sculpting-preview' ? 'hero-high' : quadLod,
    });
    setQuadControls(nextQuad);
    setSyncNotice(null);
    if (activeCharacter && onUpdateAppearance) {
      lastSyncedAppearanceSigRef.current = getAppearanceSig(activeCharacter.id, {
        ...activeCharacter.appearance,
        bodyPresetId: params.presetId,
        v21Enabled: nextQuad.v21Sculpt.enabled,
        armAbductionDeg: nextQuad.armAbductionDeg,
      });
      onUpdateAppearance({
        bodyPresetId: params.presetId,
        v21Enabled: nextQuad.v21Sculpt.enabled,
        armAbductionDeg: nextQuad.armAbductionDeg,
      });
    }
  };

  const updateNumericParam = (key: keyof FullBodyParams, value: number) => {
    setParams((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'legLength' || key === 'torsoHeight') {
        const delta = value - (prev[key] as number);
        next.totalHeightMetres = Math.min(2.08, Math.max(1.48, prev.totalHeightMetres + delta));
      }
      return next;
    });
  };

  const handleReferenceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !threeRef.current) return;
    try {
      const info = await threeRef.current.loadReferenceGlb(file);
      setRefLabel(`${info.name} (${info.heightMetres.toFixed(2)}m)`);
      setShowReferenceMesh(true);
    } catch {
      setRefLabel('Failed to parse GLB/GLTF reference');
    } finally {
      e.target.value = '';
    }
  };

  const handleExportGlb = async () => {
    const lms = generation.landmarks as AnatomicalLandmark[] | undefined;
    if (!lms || lms.length === 0) {
      setExportNotice('Skeleton landmarks unavailable for current engine.');
      return;
    }
    setExportingGlb(true);
    setExportNotice(null);
    try {
      const charName = `${params.presetId}_${engineVersion.replace('.', '')}`;
      const res = await exportCharacterToGlb(generation.mesh, lms, {
        characterName: charName,
        skinParams,
        includeAnimations: true,
        wardrobe: wardrobeBundle,
      });
      downloadGlbBlob(res.blob, res.filename);
      const kb = Math.max(1, Math.round(res.byteLength / 1024));
      setExportNotice(
        `Exported ${res.filename} (${kb} KB · ${res.meshCount} meshes · ${res.boneCount} bones · ${res.animationCount} clips)`
      );
    } catch {
      setExportNotice('Failed to generate rigged .GLB file.');
    } finally {
      setExportingGlb(false);
    }
  };

  const handleExportSprites = async () => {
    const lms = generation.landmarks as AnatomicalLandmark[] | undefined;
    if (!lms || lms.length === 0) {
      setExportNotice('Skeleton landmarks unavailable for 8-dir sprite rasterization.');
      return;
    }
    setExportingSprites(true);
    setExportNotice(null);
    try {
      const charName = `${params.presetId}_${engineVersion.replace('.', '')}`;
      const anim = activeAnimation === 'Rest (A-Pose)' ? 'Walk' : activeAnimation;
      const res = await export8DirSpriteSheet(generation.mesh, lms, {
        characterName: charName,
        animationName: anim,
        framesPerDirection: 4,
        cellSize: 128,
        skinParams,
        wardrobe: wardrobeBundle,
      });
      if (res.pngBlob) {
        downloadBlobFile(res.pngBlob, `${res.manifest.characterName}_spritesheet.png`);
      }
      downloadTextFile(
        res.tresContent,
        `${res.manifest.characterName}_spriteframes.tres`,
        'text/plain'
      );
      setExportNotice(
        `Exported 8-dir ${res.manifest.atlasWidth}×${res.manifest.atlasHeight} PNG + Godot .tres (${res.manifest.nonEmptyFrames} frames)`
      );
    } catch {
      setExportNotice('Failed to rasterize 8-dir spritesheet.');
    } finally {
      setExportingSprites(false);
    }
  };

  const bodyControls: ParamRangeMeta[] = FULL_BODY_PARAM_META.filter(
    (m) => m.group === 'overall' || m.group === 'torso' || m.group === 'arms' || m.group === 'legs'
  ).slice(0, 12);

  const formatMetricVal = (meta: ParamRangeMeta, v: number) => {
    if (meta.unit === '%') return `${Math.round(v * 100)}%`;
    if (meta.unit === 'x' || meta.unit === 'w/h' || meta.unit === '') return v.toFixed(2);
    return `${v.toFixed(3)} ${meta.unit}`;
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row items-stretch bg-[#101215] overflow-hidden">
      {/* Primary Full-Body 3D Viewport */}
      <div className="relative flex-1 min-h-[480px] lg:min-h-0 bg-[#101215] select-none overflow-hidden">
        {rendererBackend === 'webgl' ? (
          <div
            ref={threeMountRef}
            aria-label="Hardware-accelerated Three.js procedural anatomy viewport"
            className="w-full h-full"
          />
        ) : (
          <div ref={swContainerRef} className="w-full h-full">
            <canvas
              ref={swCanvasRef}
              aria-label="Offline software Z-buffer fallback viewport"
              className="w-full h-full block"
            />
          </div>
        )}

        {/* Top-Left Direction Compass & Close-Up Focus (no backdrop-blur over WebGL) */}
        <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1 bg-[#141619]/92 border border-[#323840] rounded-md p-1">
            {DIRECTION_PRESETS.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => selectDirection(d.id)}
                className={`px-2 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                  direction === d.id
                    ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                    : 'text-[#E0DED9] hover:bg-[#1d2126]'
                }`}
              >
                {d.label}
              </button>
            ))}
            <button
              type="button"
              onClick={resetView}
              className="px-2 py-1 text-xs text-[#969BA1] hover:text-[#E0DED9] hover:bg-[#1d2126] rounded flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1 bg-[#141619]/92 border border-[#323840] rounded-md p-1 w-fit">
            {FOCUS_REGIONS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => selectFocus(f.id)}
                className={`px-2 py-1 text-xs rounded transition-colors cursor-pointer ${
                  focusRegion === f.id
                    ? 'bg-[#26292D] text-[#D4B68C] border border-[#41454A] font-medium'
                    : 'text-[#969BA1] hover:text-[#E0DED9]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {rendererBackend === 'webgl' && (
            <div className="flex flex-wrap items-center gap-1.5 bg-[#141619]/92 border border-[#323840] rounded-md p-1 w-fit">
              <label htmlFor="procedural-anim-select" className="text-[11px] font-medium text-[#969BA1] pl-1.5">
                Anim
              </label>
              <select
                id="procedural-anim-select"
                value={activeAnimation}
                disabled={sliceEnabled}
                onChange={(e) => {
                  const next = e.target.value as CoreRpgAnimationName;
                  setActiveAnimation(next);
                  setAnimPlaying(next !== 'Rest (A-Pose)');
                }}
                className="bg-[#101215] border border-[#323840] rounded px-2 py-1 text-xs text-[#E0DED9] focus:outline-none focus:border-[#B29670] disabled:opacity-45 cursor-pointer"
              >
                {CORE_RPG_ANIMATION_NAMES.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={sliceEnabled || activeAnimation === 'Rest (A-Pose)'}
                onClick={() => setAnimPlaying((p) => !p)}
                title={animPlaying ? 'Pause animation' : 'Play animation'}
                className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 disabled:opacity-40 cursor-pointer ${
                  animPlaying && activeAnimation !== 'Rest (A-Pose)'
                    ? 'bg-[#729780] text-[#0d0e11] font-semibold'
                    : 'bg-[#1d2126] text-[#E0DED9] border border-[#323840]'
                }`}
              >
                {animPlaying && activeAnimation !== 'Rest (A-Pose)' ? (
                  <Pause className="w-3 h-3" />
                ) : (
                  <Play className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                disabled={sliceEnabled}
                onClick={() =>
                  setAnimSpeed((s) => (s >= 1.5 ? 0.5 : s >= 1.0 ? 1.5 : 1.0))
                }
                title="Cycle animation speed (0.5x / 1.0x / 1.5x)"
                className="px-2 py-1 text-[11px] font-mono tabular-nums text-[#D4B68C] bg-[#191B1E] hover:bg-[#26292D] border border-[#323840] rounded disabled:opacity-40 cursor-pointer"
              >
                {animSpeed.toFixed(1)}x
              </button>
            </div>
          )}
        </div>

        {/* Top-Right Shaders, Comparison & Inspection Controls */}
        <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-1.5 max-w-[60%]">
          <div className="flex flex-wrap items-center justify-end gap-1 bg-[#141619]/92 border border-[#323840] rounded-md p-1">
            {COLOR_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setColorMode(m.id)}
                className={`px-2 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                  colorMode === m.id
                    ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                    : 'text-[#E0DED9] hover:bg-[#1d2126]'
                }`}
              >
                {m.label}
              </button>
            ))}
            <span aria-hidden="true" className="w-px h-4 bg-[#323840] mx-0.5" />
            <button
              type="button"
              onClick={() =>
                setComparisonMode((m) =>
                  m === 'single' ? 'before-after' : m === 'before-after' ? 'sex-split' : 'single'
                )
              }
              title="Cycle Single / Before (M02.5) vs After (M04.2) / M vs F split comparison"
              className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 cursor-pointer ${
                comparisonMode !== 'single'
                  ? 'bg-[#729780] text-[#0d0e11] font-semibold'
                  : 'bg-[#1d2126] text-[#D4B68C] border border-[#41454A] hover:bg-[#26292D]'
              }`}
            >
              <Columns className="w-3.5 h-3.5" />
              <span>
                {comparisonMode === 'single'
                  ? 'Compare'
                  : comparisonMode === 'before-after'
                  ? 'M02.5 | M04.2'
                  : 'M | F'}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1 bg-[#141619]/92 border border-[#323840] rounded-md p-1">
            <button
              type="button"
              onClick={() =>
                setProjection((p) => (p === 'perspective' ? 'orthographic' : 'perspective'))
              }
              className="px-2 py-1 text-xs rounded bg-[#1d2126] text-[#D4B68C] border border-[#323840] hover:bg-[#26292D] flex items-center gap-1 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{projection === 'perspective' ? 'Persp' : 'Ortho'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowWireframe((v) => !v)}
              className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 cursor-pointer ${
                showWireframe
                  ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                  : 'text-[#E0DED9] hover:bg-[#1d2126]'
              }`}
            >
              <Box className="w-3.5 h-3.5" />
              <span>Quad Wire</span>
            </button>
            <button
              type="button"
              onClick={() => setSliceEnabled((v) => !v)}
              className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 cursor-pointer ${
                sliceEnabled
                  ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                  : 'text-[#E0DED9] hover:bg-[#1d2126]'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>Slice</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSymmetryGuide((v) => !v)}
              className={`px-2 py-1 text-xs rounded flex items-center gap-1 cursor-pointer ${
                showSymmetryGuide
                  ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                  : 'text-[#E0DED9] hover:bg-[#1d2126]'
              }`}
            >
              <SplitSquareVertical className="w-3.5 h-3.5" />
              <span>Sym</span>
            </button>
            <button
              type="button"
              onClick={() => setShowJoints((v) => !v)}
              className={`px-2 py-1 text-xs rounded flex items-center gap-1 cursor-pointer ${
                showJoints
                  ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                  : 'text-[#E0DED9] hover:bg-[#1d2126]'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Joints</span>
            </button>
            <button
              type="button"
              onClick={() => setShowGrid((v) => !v)}
              className={`px-2 py-1 text-xs rounded flex items-center gap-1 cursor-pointer ${
                showGrid
                  ? 'bg-[#26292D] text-[#D4B68C] border border-[#41454A]'
                  : 'text-[#969BA1] hover:bg-[#1d2126]'
              }`}
            >
              <Grid3x3 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowHeightRuler((v) => !v)}
              className={`px-2 py-1 text-xs rounded flex items-center gap-1 cursor-pointer ${
                showHeightRuler
                  ? 'bg-[#26292D] text-[#D4B68C] border border-[#41454A]'
                  : 'text-[#969BA1] hover:bg-[#1d2126]'
              }`}
            >
              <Ruler className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setAutoSpin((v) => !v)}
              className={`px-2 py-1 text-xs rounded flex items-center gap-1 cursor-pointer ${
                autoSpin
                  ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                  : 'text-[#E0DED9] hover:bg-[#1d2126]'
              }`}
            >
              {autoSpin ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Section Slicing Height Bar */}
        {sliceEnabled && (
          <div className="absolute bottom-14 right-3 z-10 w-64 bg-[#141619]/92 border border-[#323840] rounded-md px-3 py-2 space-y-1">
            <div className="flex items-center justify-between text-xs text-[#E0DED9]">
              <span>Section Slice Height</span>
              <span className="font-mono tabular-nums text-[#D4B68C]">
                {vpStats.sliceCircumferenceCm !== null
                  ? `${vpStats.sliceCircumferenceCm.toFixed(1)} cm`
                  : '—'}
              </span>
            </div>
            <input
              type="range"
              min={0.04}
              max={0.96}
              step={0.01}
              value={sliceHeightRatio}
              onChange={(e) => setSliceHeightRatio(parseFloat(e.target.value))}
              className="w-full accent-[#B29670] cursor-pointer"
            />
          </div>
        )}

        {/* Region / Curvature Legend */}
        {colorMode === 'region' && (
          <div className="absolute bottom-14 left-3 z-10 pointer-events-none bg-[#141619]/92 border border-[#323840] rounded-md px-2.5 py-1.5 grid grid-cols-3 gap-x-3 gap-y-1 text-[11px] text-[#E0DED9]">
            {ANATOMICAL_REGION_NAMES.map((name, idx) => (
              <div key={name} className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: linearArrToHex(ANATOMICAL_REGION_COLORS[idx]) }}
                />
                <span className="truncate">{name}</span>
              </div>
            ))}
          </div>
        )}

        {/* Bottom Geometry Summary Strip */}
        <div className="absolute bottom-3 left-3 right-3 z-10 pointer-events-none flex flex-wrap items-center justify-between gap-2 text-xs text-[#E0DED9] bg-[#141619]/90 border border-[#323840] rounded-md px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <span className="text-[#D4B68C] font-semibold">
              {engineVersion === 'm04.2' ? 'M04.2 Quad' : 'M02.5 Legacy'}
            </span>
            <span aria-hidden="true" className="text-[#969BA1]">·</span>
            <span>{generation.stats.triangleCount.toLocaleString()} tris</span>
            {quadInfo && (
              <>
                <span aria-hidden="true" className="text-[#969BA1]">·</span>
                <span>{quadInfo.quadAudit.quadCount.toLocaleString()} quads</span>
                <span aria-hidden="true" className="text-[#969BA1]">·</span>
                <span>χ={quadInfo.quadAudit.eulerCharacteristic}</span>
              </>
            )}
            <span aria-hidden="true" className="text-[#969BA1]">·</span>
            <span>{proportions.headUnits.toFixed(1)}h</span>
            <span aria-hidden="true" className="text-[#969BA1]">·</span>
            <span>{generation.stats.generationMs.toFixed(1)} ms</span>
            <span aria-hidden="true" className="text-[#969BA1]">·</span>
            <span
              className={
                generation.stats.isWatertight && generation.stats.connectedComponents === 1
                  ? 'text-[#729780]'
                  : 'text-[#BD6868]'
              }
            >
              {generation.stats.isWatertight && generation.stats.connectedComponents === 1
                ? 'Watertight'
                : 'Check topology'}
            </span>
            {wardrobeBundle.pieces.length > 0 && (
              <>
                <span aria-hidden="true" className="text-[#969BA1]">·</span>
                <span className="text-[#D4B68C]">
                  +{wardrobeBundle.pieces.length} gear ({wardrobeBundle.hiddenBodyTriangleCount} masked)
                </span>
              </>
            )}
          </div>
          <span className="text-[#969BA1]">
            Y-up · +Z Front · {rendererBackend === 'webgl' ? (vpStats.isSoftwareGl ? 'SW WebGL' : 'WebGL') : 'SW Z-Buffer'}
          </span>
        </div>
      </div>

      {/* Right Parameter Inspector Sidebar */}
      <aside className="w-full lg:w-[400px] shrink-0 bg-[#141619] border-t lg:border-t-0 lg:border-l border-[#323840] flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-[#323840] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#E0DED9] flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#B29670] shrink-0" />
              <span className="truncate">Procedural Anatomy</span>
            </h2>
            <p className="text-xs text-[#969BA1] mt-0.5 truncate">
              24-bone rig · {quadInfo?.fingerCount ?? 0} fingers · {quadInfo?.toeCount ?? 0} toes
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={exportingGlb}
              onClick={handleExportGlb}
              title="Export rigged 24-bone SkinnedMesh + hair + armor + 8 animations as .GLB for Godot 4"
              className="px-2 py-1.5 text-xs font-semibold text-[#0d0e11] bg-[#B29670] hover:bg-[#D4B68C] rounded flex items-center gap-1 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingGlb ? 'Baking…' : '.GLB'}</span>
            </button>
            <button
              type="button"
              disabled={exportingSprites}
              onClick={handleExportSprites}
              title="Bake 8-direction transparent PNG spritesheet + Godot 4 SpriteFrames .tres"
              className="px-2 py-1.5 text-xs font-medium text-[#E0DED9] bg-[#1d2126] hover:bg-[#26292D] border border-[#323840] rounded flex items-center gap-1 disabled:opacity-50 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-[#729780]" />
              <span>{exportingSprites ? 'Baking…' : '8-Dir'}</span>
            </button>
            <button
              type="button"
              onClick={resetAllParams}
              className="px-2 py-1.5 text-xs font-medium text-[#E0DED9] bg-[#1d2126] hover:bg-[#26292D] border border-[#323840] rounded cursor-pointer"
            >
              Reset
            </button>
          </div>
        </div>
        {exportNotice && (
          <div className="px-4 py-1.5 bg-[#191B1E] border-b border-[#323840] text-[11px] font-mono text-[#729780] flex items-center justify-between gap-2">
            <span className="truncate">{exportNotice}</span>
            <button
              type="button"
              onClick={() => setExportNotice(null)}
              className="text-[#969BA1] hover:text-[#E0DED9] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          {/* Engine Version Switch + Presets */}
          <section className="space-y-2">
            <div className="grid grid-cols-2 gap-1 bg-[#101215] p-1 rounded border border-[#323840]">
              <button
                type="button"
                onClick={() => setEngineVersion('m04.2')}
                className={`px-2 py-1 text-xs font-medium rounded cursor-pointer ${
                  engineVersion === 'm04.2'
                    ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                    : 'text-[#969BA1] hover:text-[#E0DED9]'
                }`}
              >
                M04.2 Quad Engine
              </button>
              <button
                type="button"
                onClick={() => setEngineVersion('m02.5')}
                className={`px-2 py-1 text-xs font-medium rounded cursor-pointer ${
                  engineVersion === 'm02.5'
                    ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                    : 'text-[#969BA1] hover:text-[#E0DED9]'
                }`}
              >
                M02.5 Legacy
              </button>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs font-semibold text-[#E0DED9]">
                Body Presets (8 Adult Humanoids)
              </span>
              {(activeCharacter || onReadFoundrySnapshot) && (
                <button
                  type="button"
                  onClick={syncFromProjectOrFoundry}
                  className="text-xs text-[#D4B68C] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>{activeCharacter ? 'Sync RPG Gear' : 'Sync Foundry'}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {BODY_PRESET_LIST.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded border text-left truncate cursor-pointer ${
                    params.presetId === preset.id
                      ? 'bg-[#26292D] text-[#D4B68C] border-[#B29670]'
                      : 'bg-[#191B1E] text-[#969BA1] border-[#323840] hover:text-[#E0DED9]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {syncNotice && <p className="text-xs text-[#B29670]">{syncNotice}</p>}
          </section>

          <hr className="border-[#26292D]" />

          {/* Tab Selector */}
          <div
            role="tablist"
            aria-label="Anatomy parameter tabs"
            className="grid grid-cols-7 gap-1 bg-[#101215] p-1 rounded border border-[#323840]"
          >
            {INSPECTOR_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                onClick={() => {
                  setActiveTab(t.id);
                  if (t.id === 'skin') setColorMode('skin');
                }}
                className={`px-1 py-1 text-xs font-medium rounded truncate cursor-pointer ${
                  activeTab === t.id
                    ? 'bg-[#B29670] text-[#0d0e11] font-semibold'
                    : 'text-[#969BA1] hover:text-[#E0DED9]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {activeTab === 'body' && (
            <section className="space-y-3">
              {/* C² V21 Head & Torso SDF Shrinkwrap & Normal Bake Controls */}
              <div className="p-2.5 rounded-lg border border-[#323840] bg-[#101215] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={quadControls.v21Sculpt.enabled}
                      onClick={() =>
                        setQuadControls((p) => {
                          const nextEnabled = !p.v21Sculpt.enabled;
                          return {
                            ...p,
                            v21Sculpt: {
                              ...p.v21Sculpt,
                              enabled: nextEnabled,
                              headStrength: nextEnabled ? Math.max(0.85, p.v21Sculpt.headStrength) : p.v21Sculpt.headStrength,
                              torsoStrength: nextEnabled ? Math.max(0.85, p.v21Sculpt.torsoStrength) : p.v21Sculpt.torsoStrength,
                              normalTransfer: nextEnabled ? Math.max(0.85, p.v21Sculpt.normalTransfer) : p.v21Sculpt.normalTransfer,
                            },
                          };
                        })
                      }
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors cursor-pointer shrink-0 ${
                        quadControls.v21Sculpt.enabled
                          ? 'bg-[#B29670] text-[#0d0e11] border-[#D4B68C]'
                          : 'bg-[#191B1E] text-[#969BA1] border-[#323840] hover:text-[#E0DED9]'
                      }`}
                    >
                      {quadControls.v21Sculpt.enabled ? 'ON' : 'OFF'}
                    </button>
                    <span className="text-xs font-semibold text-[#E0DED9] truncate">
                      C² V21 Head &amp; Torso Sculpt
                    </span>
                  </div>
                  <a
                    href="/assets/aistudio/part_1_v21_refined_nose_jawline_youthful_features_52a00f56.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-[#B29670] hover:underline whitespace-nowrap shrink-0"
                  >
                    v21 Ref ↗
                  </a>
                </div>

                {quadControls.v21Sculpt.enabled && (
                  <div className="space-y-2.5 pt-1 border-t border-[#26292D]">
                    {quadLod !== 'hero-high' && quadLod !== 'sculpting-preview' && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#969BA1]">
                        <span>Higher quad density sharpens eyelids &amp; lips</span>
                        <button
                          type="button"
                          onClick={() => setQuadLod('hero-high')}
                          className="px-2 py-0.5 rounded bg-[#26292D] text-[#D4B68C] border border-[#41454A] hover:border-[#B29670] whitespace-nowrap cursor-pointer"
                        >
                          Use Hero High
                        </button>
                      </div>
                    )}
                    <SliderRow
                      id="v21-head-str"
                      label="V21 Head & Face Blend"
                      value={quadControls.v21Sculpt.headStrength}
                      min={0}
                      max={1}
                      step={0.02}
                      displayValue={`${Math.round(quadControls.v21Sculpt.headStrength * 100)}%`}
                      onChange={(v) =>
                        setQuadControls((p) => ({
                          ...p,
                          v21Sculpt: { ...p.v21Sculpt, headStrength: v },
                        }))
                      }
                    />
                    <SliderRow
                      id="v21-torso-str"
                      label="V21 Torso & Curves Blend"
                      value={quadControls.v21Sculpt.torsoStrength}
                      min={0}
                      max={1}
                      step={0.02}
                      displayValue={`${Math.round(quadControls.v21Sculpt.torsoStrength * 100)}%`}
                      onChange={(v) =>
                        setQuadControls((p) => ({
                          ...p,
                          v21Sculpt: { ...p.v21Sculpt, torsoStrength: v },
                        }))
                      }
                    />
                    <SliderRow
                      id="v21-norm-bake"
                      label="C² Normal Bake"
                      value={quadControls.v21Sculpt.normalTransfer}
                      min={0}
                      max={1}
                      step={0.02}
                      displayValue={`${Math.round(quadControls.v21Sculpt.normalTransfer * 100)}%`}
                      onChange={(v) =>
                        setQuadControls((p) => ({
                          ...p,
                          v21Sculpt: { ...p.v21Sculpt, normalTransfer: v },
                        }))
                      }
                    />
                    <div className="grid grid-cols-1 gap-2 pt-1 border-t border-[#26292D]">
                      <SliderRow
                        id="v21-waist"
                        label="Waist Pinch"
                        value={quadControls.v21Sculpt.waistPinch}
                        min={0.5}
                        max={1.5}
                        step={0.01}
                        displayValue={quadControls.v21Sculpt.waistPinch.toFixed(2)}
                        onChange={(v) =>
                          setQuadControls((p) => ({
                            ...p,
                            v21Sculpt: { ...p.v21Sculpt, waistPinch: v },
                          }))
                        }
                        onReset={
                          Math.abs(quadControls.v21Sculpt.waistPinch - 1.0) > 0.01
                            ? () =>
                                setQuadControls((p) => ({
                                  ...p,
                                  v21Sculpt: { ...p.v21Sculpt, waistPinch: 1.0 },
                                }))
                            : undefined
                        }
                      />
                      <SliderRow
                        id="v21-chest"
                        label="Chest Projection"
                        value={quadControls.v21Sculpt.chestProjection}
                        min={0.72}
                        max={1.3}
                        step={0.01}
                        displayValue={quadControls.v21Sculpt.chestProjection.toFixed(2)}
                        onChange={(v) =>
                          setQuadControls((p) => ({
                            ...p,
                            v21Sculpt: { ...p.v21Sculpt, chestProjection: v },
                          }))
                        }
                        onReset={
                          Math.abs(quadControls.v21Sculpt.chestProjection - 1.0) > 0.01
                            ? () =>
                                setQuadControls((p) => ({
                                  ...p,
                                  v21Sculpt: { ...p.v21Sculpt, chestProjection: 1.0 },
                                }))
                            : undefined
                        }
                      />
                      <SliderRow
                        id="v21-sag"
                        label="Gravity Sag"
                        value={quadControls.v21Sculpt.gravitySag}
                        min={0}
                        max={0.65}
                        step={0.01}
                        displayValue={quadControls.v21Sculpt.gravitySag.toFixed(2)}
                        onChange={(v) =>
                          setQuadControls((p) => ({
                            ...p,
                            v21Sculpt: { ...p.v21Sculpt, gravitySag: v },
                          }))
                        }
                        onReset={
                          Math.abs(quadControls.v21Sculpt.gravitySag - 0.24) > 0.01
                            ? () =>
                                setQuadControls((p) => ({
                                  ...p,
                                  v21Sculpt: { ...p.v21Sculpt, gravitySag: 0.24 },
                                }))
                            : undefined
                        }
                      />
                      <SliderRow
                        id="v21-glute"
                        label="Glute Fullness"
                        value={quadControls.v21Sculpt.gluteFullness}
                        min={0.75}
                        max={1.28}
                        step={0.01}
                        displayValue={quadControls.v21Sculpt.gluteFullness.toFixed(2)}
                        onChange={(v) =>
                          setQuadControls((p) => ({
                            ...p,
                            v21Sculpt: { ...p.v21Sculpt, gluteFullness: v },
                          }))
                        }
                        onReset={
                          Math.abs(quadControls.v21Sculpt.gluteFullness - 1.0) > 0.01
                            ? () =>
                                setQuadControls((p) => ({
                                  ...p,
                                  v21Sculpt: { ...p.v21Sculpt, gluteFullness: 1.0 },
                                }))
                            : undefined
                        }
                      />
                    </div>
                  </div>
                )}
              </div>

              {bodyControls.map((meta) => {
                const val = params[meta.key] as number;
                const defVal = activePresetDefaults[meta.key] as number;
                const changed = Math.abs(val - defVal) > meta.step * 0.4;
                return (
                  <SliderRow
                    key={meta.key}
                    id={`body-${meta.key}`}
                    label={meta.label}
                    value={val}
                    min={meta.min}
                    max={meta.max}
                    step={meta.step}
                    displayValue={formatMetricVal(meta, val)}
                    onChange={(v) => updateNumericParam(meta.key, v)}
                    onReset={changed ? () => updateNumericParam(meta.key, defVal) : undefined}
                  />
                );
              })}
              <SliderRow
                id="quad-glute"
                label="Glute Volume"
                value={quadControls.gluteVolume}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.gluteVolume * 100)}%`}
                onChange={(v) => setQuadControls((p) => ({ ...p, gluteVolume: v }))}
              />
              <SliderRow
                id="quad-arm-abd"
                label="Arm Abduction (A-Pose)"
                value={quadControls.armAbductionDeg}
                min={10}
                max={34}
                step={0.5}
                displayValue={`${quadControls.armAbductionDeg.toFixed(1)}°`}
                onChange={(v) => setQuadControls((p) => ({ ...p, armAbductionDeg: v }))}
              />
            </section>
          )}

          {activeTab === 'chest' && (
            <section className="space-y-3">
              <SliderRow
                id="chest-vol"
                label="Volume"
                value={quadControls.chest.volume}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.chest.volume * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, chest: { ...p.chest, volume: v } }))
                }
              />
              <SliderRow
                id="chest-proj"
                label="Projection"
                value={quadControls.chest.projection}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.chest.projection * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, chest: { ...p.chest, projection: v } }))
                }
              />
              <SliderRow
                id="chest-shape"
                label="Shape (Round ↔ Teardrop)"
                value={quadControls.chest.shape}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.chest.shape * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, chest: { ...p.chest, shape: v } }))
                }
              />
              <SliderRow
                id="chest-pos"
                label="Vertical Position"
                value={quadControls.chest.verticalPosition}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.chest.verticalPosition * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, chest: { ...p.chest, verticalPosition: v } }))
                }
              />
              <SliderRow
                id="chest-upper"
                label="Upper Fullness"
                value={quadControls.chest.upperFullness}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.chest.upperFullness * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, chest: { ...p.chest, upperFullness: v } }))
                }
              />
              <SliderRow
                id="chest-lower"
                label="Lower Fullness"
                value={quadControls.chest.lowerFullness}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.chest.lowerFullness * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, chest: { ...p.chest, lowerFullness: v } }))
                }
              />
              <SliderRow
                id="chest-pec"
                label="Pectoral Definition"
                value={quadControls.chest.pectoralDefinition}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.chest.pectoralDefinition * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, chest: { ...p.chest, pectoralDefinition: v } }))
                }
              />
            </section>
          )}

          {activeTab === 'head' && (
            <section className="space-y-3">
              <p className="text-[11px] text-[#969BA1]">
                {quadControls.v21Sculpt.enabled
                  ? 'C² V21 facial sculpt active: almond eyes, ski-slope nose, Cupid’s-bow lips, and jawline baked onto the quad mesh with analytic normals.'
                  : 'Structural skull, jaw, nose, and clean C-pinna ears. Enable C² V21 Head & Torso Sculpt in Body to project refined facial features.'}
              </p>
              {quadControls.v21Sculpt.enabled && (
                <SliderRow
                  id="head-v21-str"
                  label="V21 Facial Sculpt Blend"
                  value={quadControls.v21Sculpt.headStrength}
                  min={0}
                  max={1}
                  step={0.02}
                  displayValue={`${Math.round(quadControls.v21Sculpt.headStrength * 100)}%`}
                  onChange={(v) =>
                    setQuadControls((p) => ({
                      ...p,
                      v21Sculpt: { ...p.v21Sculpt, headStrength: v },
                    }))
                  }
                />
              )}
              <SliderRow
                id="face-hw"
                label="Head Width"
                value={quadControls.craniofacial.headWidth}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.craniofacial.headWidth * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({
                    ...p,
                    craniofacial: { ...p.craniofacial, headWidth: v },
                  }))
                }
              />
              <SliderRow
                id="face-hd"
                label="Head Depth"
                value={quadControls.craniofacial.headDepth}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.craniofacial.headDepth * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({
                    ...p,
                    craniofacial: { ...p.craniofacial, headDepth: v },
                  }))
                }
              />
              <SliderRow
                id="face-jaw"
                label="Jaw Width"
                value={quadControls.craniofacial.jawWidth}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.craniofacial.jawWidth * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({
                    ...p,
                    craniofacial: { ...p.craniofacial, jawWidth: v },
                  }))
                }
              />
              <SliderRow
                id="face-chin"
                label="Chin Projection"
                value={quadControls.craniofacial.chinProjection}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.craniofacial.chinProjection * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({
                    ...p,
                    craniofacial: { ...p.craniofacial, chinProjection: v },
                  }))
                }
              />
              <SliderRow
                id="face-brow"
                label="Brow Prominence"
                value={quadControls.craniofacial.browProminence}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.craniofacial.browProminence * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({
                    ...p,
                    craniofacial: { ...p.craniofacial, browProminence: v },
                  }))
                }
              />
              <SliderRow
                id="face-cheek"
                label="Cheekbone Width"
                value={quadControls.craniofacial.cheekboneWidth}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.craniofacial.cheekboneWidth * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({
                    ...p,
                    craniofacial: { ...p.craniofacial, cheekboneWidth: v },
                  }))
                }
              />
              <SliderRow
                id="nose-proj"
                label="Nose Projection"
                value={quadControls.nose.projection}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.nose.projection * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, nose: { ...p.nose, projection: v } }))
                }
              />
              <SliderRow
                id="nose-width"
                label="Nose Width"
                value={quadControls.nose.width}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.nose.width * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, nose: { ...p.nose, width: v } }))
                }
              />
              <SliderRow
                id="ear-size"
                label="Ear Size"
                value={quadControls.ear.size}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.ear.size * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, ear: { ...p.ear, size: v } }))
                }
              />
              <SliderRow
                id="ear-protrusion"
                label="Ear Protrusion"
                value={quadControls.ear.protrusion}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.ear.protrusion * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, ear: { ...p.ear, protrusion: v } }))
                }
              />
            </section>
          )}

          {activeTab === 'handsfeet' && (
            <section className="space-y-3">
              <SliderRow
                id="hf-palm"
                label="Palm Width"
                value={quadControls.handFoot.palmWidth}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.handFoot.palmWidth * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, handFoot: { ...p.handFoot, palmWidth: v } }))
                }
              />
              <SliderRow
                id="hf-flen"
                label="Finger Length Scale"
                value={quadControls.handFoot.fingerLengthScale}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.handFoot.fingerLengthScale * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({
                    ...p,
                    handFoot: { ...p.handFoot, fingerLengthScale: v },
                  }))
                }
              />
              <SliderRow
                id="hf-curl"
                label="Finger Curl (Pose)"
                value={quadControls.handFoot.fingerCurl}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.handFoot.fingerCurl * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, handFoot: { ...p.handFoot, fingerCurl: v } }))
                }
              />
              <SliderRow
                id="hf-spread"
                label="Finger Spread (Pose)"
                value={quadControls.handFoot.fingerSpread}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.handFoot.fingerSpread * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, handFoot: { ...p.handFoot, fingerSpread: v } }))
                }
              />
              <SliderRow
                id="hf-thumb"
                label="Thumb Opposition"
                value={quadControls.handFoot.thumbOpposition}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.handFoot.thumbOpposition * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({
                    ...p,
                    handFoot: { ...p.handFoot, thumbOpposition: v },
                  }))
                }
              />
              <SliderRow
                id="hf-toecurl"
                label="Toe Curl (Pose)"
                value={quadControls.handFoot.toeCurl}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.handFoot.toeCurl * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, handFoot: { ...p.handFoot, toeCurl: v } }))
                }
              />
              <SliderRow
                id="hf-toespread"
                label="Toe Spread"
                value={quadControls.handFoot.toeSpread}
                min={0}
                max={1}
                step={0.02}
                displayValue={`${Math.round(quadControls.handFoot.toeSpread * 100)}%`}
                onChange={(v) =>
                  setQuadControls((p) => ({ ...p, handFoot: { ...p.handFoot, toeSpread: v } }))
                }
              />
            </section>
          )}

          {activeTab === 'lod' && (
            <section className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#E0DED9]">LOD Subdivision Profile</span>
                  <span className="font-mono tabular-nums text-[#969BA1]">
                    {generation.stats.triangleCount.toLocaleString()} tris
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {QUAD_LOD_KEYS.map((lodKey) => {
                    const spec = QUAD_LOD_PROFILES[lodKey];
                    const active = quadLod === lodKey;
                    return (
                      <button
                        key={lodKey}
                        type="button"
                        onClick={() => setQuadLod(lodKey)}
                        className={`px-2 py-2 text-left rounded border cursor-pointer ${
                          active
                            ? 'bg-[#B29670] text-[#0d0e11] border-[#D4B68C]'
                            : 'bg-[#191B1E] text-[#E0DED9] border-[#323840] hover:bg-[#1d2126]'
                        }`}
                      >
                        <div className="text-xs font-semibold">{spec.label}</div>
                        <div className={`text-[10px] font-mono ${active ? 'text-[#1b1915]' : 'text-[#969BA1]'}`}>
                          {spec.targetBudget}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <hr className="border-[#26292D]" />

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-[#E0DED9]">Viewport Backend</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRendererBackend('webgl')}
                    className={`px-2 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                      rendererBackend === 'webgl'
                        ? 'bg-[#26292D] text-[#D4B68C] border-[#B29670]'
                        : 'bg-[#191B1E] text-[#969BA1] border-[#323840]'
                    }`}
                  >
                    Three.js WebGL
                  </button>
                  <button
                    type="button"
                    onClick={() => setRendererBackend('software')}
                    className={`px-2 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                      rendererBackend === 'software'
                        ? 'bg-[#26292D] text-[#D4B68C] border-[#B29670]'
                        : 'bg-[#191B1E] text-[#969BA1] border-[#323840]'
                    }`}
                  >
                    SW Z-Buffer
                  </button>
                </div>
              </div>

              <hr className="border-[#26292D]" />

              {/* Isolated Reference GLB Loader */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[#E0DED9]">
                  Reference Mesh (Isolated GLB/GLTF)
                </span>
                <input
                  ref={refInputRef}
                  type="file"
                  accept=".glb,.gltf"
                  onChange={handleReferenceFile}
                  className="hidden"
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => refInputRef.current?.click()}
                    disabled={rendererBackend !== 'webgl'}
                    className="flex-1 px-2.5 py-1.5 text-xs font-medium text-[#E0DED9] bg-[#1d2126] hover:bg-[#26292D] border border-[#323840] rounded flex items-center justify-center gap-1.5 disabled:opacity-45 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#B29670]" />
                    <span>Load Reference GLB</span>
                  </button>
                  {refLabel && (
                    <button
                      type="button"
                      onClick={() => {
                        threeRef.current?.clearReferenceGlb();
                        setRefLabel(null);
                      }}
                      title="Clear reference mesh"
                      className="px-2 py-1.5 text-xs text-[#969BA1] hover:text-[#E0DED9] bg-[#191B1E] border border-[#323840] rounded cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {refLabel && (
                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] font-mono text-[#D4B68C] truncate">{refLabel}</p>
                    <SliderRow
                      id="ref-opacity"
                      label="Reference Opacity"
                      value={referenceOpacity}
                      min={0.1}
                      max={1}
                      step={0.05}
                      displayValue={`${Math.round(referenceOpacity * 100)}%`}
                      onChange={setReferenceOpacity}
                    />
                    <SliderRow
                      id="ref-offset"
                      label="Reference Offset X"
                      value={referenceOffsetX}
                      min={-1.2}
                      max={1.2}
                      step={0.02}
                      displayValue={`${referenceOffsetX.toFixed(2)} m`}
                      onChange={setReferenceOffsetX}
                    />
                  </div>
                )}
              </div>
            </section>
          )}

          {activeTab === 'wardrobe' && (
            <section className="space-y-4">
              {/* Quick Full-Removal Bar */}
              <div className="p-2.5 rounded-lg border border-[#323840] bg-[#101215] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#E0DED9]">
                    {hasAnyClothingEquipped(wardrobeConfig)
                      ? `${wardrobeBundle.pieces.filter((p) => p.slot !== 'hair').length} clothing equipped`
                      : 'Bare Body (Unclothed)'}
                  </span>
                  <span className="font-mono text-[#729780]">
                    {wardrobeBundle.hiddenBodyTriangleCount > 0
                      ? `-${wardrobeBundle.hiddenBodyTriangleCount} tris masked`
                      : '100% skin visible'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={!hasAnyClothingEquipped(wardrobeConfig)}
                    onClick={() => setWardrobeConfig((prev) => stripAllClothing(prev))}
                    className="px-2.5 py-1.5 text-xs font-semibold rounded border border-[#6b3c3c] bg-[#2a1b1b] text-[#e5b3b3] hover:bg-[#3a2222] hover:border-[#bd6868] disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Remove All Clothing</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      !hasAnyClothingEquipped(wardrobeConfig) &&
                      wardrobeConfig.hairStyle === 'bald'
                    }
                    onClick={() => setWardrobeConfig((prev) => stripAllWardrobe(prev))}
                    className="px-2.5 py-1.5 text-xs font-medium rounded border border-[#323840] bg-[#191B1E] text-[#E0DED9] hover:border-[#B29670] hover:text-[#D4B68C] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Bare (+ Bald)
                  </button>
                </div>
              </div>

              {/* Quick Archetype Outfits (distinct 3D silhouettes) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#E0DED9]">Outfit Presets</span>
                  <span className="text-[11px] text-[#969BA1]">Distinct 3D geometry</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {WARDROBE_PRESETS.map((wp) => {
                    const isMatch =
                      wardrobeConfig.top === (wp.config.top ?? 'none') &&
                      wardrobeConfig.bottom === (wp.config.bottom ?? 'none') &&
                      wardrobeConfig.boots === (wp.config.boots ?? 'none') &&
                      wardrobeConfig.gloves === (wp.config.gloves ?? 'none') &&
                      (wardrobeConfig.capeStyle ?? 'none') === (wp.config.capeStyle ?? 'none');
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() =>
                          setWardrobeConfig((prev) => ({
                            ...prev,
                            capeStyle: 'none',
                            ...wp.config,
                          }))
                        }
                        className={`px-2 py-1.5 text-xs font-medium rounded border truncate cursor-pointer ${
                          isMatch
                            ? 'bg-[#26292D] text-[#D4B68C] border-[#B29670] font-semibold'
                            : 'bg-[#191B1E] text-[#E0DED9] border-[#323840] hover:border-[#B29670] hover:text-[#D4B68C]'
                        }`}
                      >
                        {wp.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <hr className="border-[#26292D]" />

              {/* Hair Controls */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#E0DED9]">Modular Hair</span>
                  <div className="flex items-center gap-1.5">
                    {wardrobeConfig.hairStyle !== 'bald' && (
                      <button
                        type="button"
                        onClick={() => setWardrobeConfig((p) => ({ ...p, hairStyle: 'bald' }))}
                        title="Remove hair"
                        className="text-[11px] text-[#969BA1] hover:text-[#e5b3b3] flex items-center gap-0.5 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Clear</span>
                      </button>
                    )}
                    <span className="text-[11px] font-mono text-[#969BA1]">
                      {wardrobeConfig.hairColorHex}
                    </span>
                    <input
                      type="color"
                      aria-label="Hair color"
                      value={wardrobeConfig.hairColorHex}
                      onChange={(e) =>
                        setWardrobeConfig((p) => ({ ...p, hairColorHex: e.target.value }))
                      }
                      className="w-6 h-5 bg-transparent border border-[#323840] rounded cursor-pointer"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {PROCEDURAL_HAIR_STYLES.map((hs) => (
                    <button
                      key={hs.id}
                      type="button"
                      onClick={() =>
                        setWardrobeConfig((p) => ({
                          ...p,
                          hairStyle: hs.id as ProceduralHairStyleId,
                        }))
                      }
                      className={`px-2 py-1.5 text-xs font-medium rounded border text-left truncate cursor-pointer ${
                        wardrobeConfig.hairStyle === hs.id
                          ? 'bg-[#26292D] text-[#D4B68C] border-[#B29670]'
                          : 'bg-[#191B1E] text-[#969BA1] border-[#323840] hover:text-[#E0DED9]'
                      }`}
                    >
                      {hs.label}
                    </button>
                  ))}
                </div>
              </div>

              <hr className="border-[#26292D]" />

              {/* Garment Slots with per-slot clear buttons */}
              <div className="space-y-2.5">
                <span className="block text-xs font-semibold text-[#E0DED9]">
                  3D Clothing Elements
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#969BA1]">Torso Armor / Robe</span>
                      {wardrobeConfig.top !== 'none' && (
                        <button
                          type="button"
                          onClick={() => setWardrobeConfig((p) => ({ ...p, top: 'none' }))}
                          title="Remove torso garment"
                          className="text-[#969BA1] hover:text-[#e5b3b3] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <select
                      aria-label="Torso garment"
                      value={wardrobeConfig.top}
                      onChange={(e) =>
                        setWardrobeConfig((p) => ({
                          ...p,
                          top: e.target.value as TopGarmentId,
                        }))
                      }
                      className="w-full bg-[#101215] border border-[#323840] rounded px-2 py-1.5 text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
                    >
                      <option value="none">None (Bare)</option>
                      <option value="tunic">Traveler Tunic (Skirt + Belt)</option>
                      <option value="ranger-vest">Ranger Brigandine (Baldric + Pouches)</option>
                      <option value="plate-cuirass">Plate Cuirass (Pauldrons + Tassets)</option>
                      <option value="arcane-robe">Arcane Robe (Flared Skirt + Sleeves)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#969BA1]">Legs</span>
                      {wardrobeConfig.bottom !== 'none' && (
                        <button
                          type="button"
                          onClick={() => setWardrobeConfig((p) => ({ ...p, bottom: 'none' }))}
                          title="Remove leg garment"
                          className="text-[#969BA1] hover:text-[#e5b3b3] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <select
                      aria-label="Leg garment"
                      value={wardrobeConfig.bottom}
                      onChange={(e) =>
                        setWardrobeConfig((p) => ({
                          ...p,
                          bottom: e.target.value as BottomGarmentId,
                        }))
                      }
                      className="w-full bg-[#101215] border border-[#323840] rounded px-2 py-1.5 text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
                    >
                      <option value="none">None (Bare)</option>
                      <option value="trousers">Field Trousers</option>
                      <option value="pleated-skirt">Pleated Medieval Skirt</option>
                      <option value="plate-greaves">Plate Greaves (Knee Cops)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#969BA1]">Footwear</span>
                      {wardrobeConfig.boots !== 'none' && (
                        <button
                          type="button"
                          onClick={() => setWardrobeConfig((p) => ({ ...p, boots: 'none' }))}
                          title="Remove footwear"
                          className="text-[#969BA1] hover:text-[#e5b3b3] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <select
                      aria-label="Footwear"
                      value={wardrobeConfig.boots}
                      onChange={(e) =>
                        setWardrobeConfig((p) => ({
                          ...p,
                          boots: e.target.value as BootsGarmentId,
                        }))
                      }
                      className="w-full bg-[#101215] border border-[#323840] rounded px-2 py-1.5 text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
                    >
                      <option value="none">Barefoot</option>
                      <option value="leather-boots">Cuffed Leather Boots + Soles</option>
                      <option value="plate-sabatons">Plate Sabatons + Greave Cuffs</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#969BA1]">Hands / Bracers</span>
                      {wardrobeConfig.gloves !== 'none' && (
                        <button
                          type="button"
                          onClick={() => setWardrobeConfig((p) => ({ ...p, gloves: 'none' }))}
                          title="Remove gloves"
                          className="text-[#969BA1] hover:text-[#e5b3b3] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <select
                      aria-label="Hands and bracers"
                      value={wardrobeConfig.gloves}
                      onChange={(e) =>
                        setWardrobeConfig((p) => ({
                          ...p,
                          gloves: e.target.value as GlovesGarmentId,
                        }))
                      }
                      className="w-full bg-[#101215] border border-[#323840] rounded px-2 py-1.5 text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
                    >
                      <option value="none">Bare Hands</option>
                      <option value="leather-gloves">Leather Gloves + Cuffs</option>
                      <option value="plate-gauntlets">Plate Gauntlets + Bracers</option>
                    </select>
                  </div>

                  <div className="space-y-1 col-span-2">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#969BA1]">Cloak / Shoulder Mantle</span>
                      {(wardrobeConfig.capeStyle ?? 'none') !== 'none' && (
                        <button
                          type="button"
                          onClick={() => setWardrobeConfig((p) => ({ ...p, capeStyle: 'none' }))}
                          title="Remove cloak"
                          className="text-[#969BA1] hover:text-[#e5b3b3] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <select
                      aria-label="Cloak or mantle"
                      value={wardrobeConfig.capeStyle ?? 'none'}
                      onChange={(e) =>
                        setWardrobeConfig((p) => ({
                          ...p,
                          capeStyle: e.target.value as CapeStyleId,
                        }))
                      }
                      className="w-full bg-[#101215] border border-[#323840] rounded px-2 py-1.5 text-[#E0DED9] focus:outline-none focus:border-[#B29670]"
                    >
                      <option value="none">None</option>
                      <option value="short-mantle">Short Draped Shoulder Mantle</option>
                      <option value="long-cloak">Long Pleated Travel Cloak</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="flex items-center justify-between gap-2 bg-[#101215] border border-[#323840] rounded px-2.5 py-1.5 text-xs">
                    <span className="text-[#969BA1]">Primary Tint</span>
                    <input
                      type="color"
                      value={wardrobeConfig.clothColorHex}
                      onChange={(e) =>
                        setWardrobeConfig((p) => ({ ...p, clothColorHex: e.target.value }))
                      }
                      className="w-6 h-5 bg-transparent border border-[#323840] rounded cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 bg-[#101215] border border-[#323840] rounded px-2.5 py-1.5 text-xs">
                    <span className="text-[#969BA1]">Trim / Gold</span>
                    <input
                      type="color"
                      value={wardrobeConfig.trimColorHex}
                      onChange={(e) =>
                        setWardrobeConfig((p) => ({ ...p, trimColorHex: e.target.value }))
                      }
                      className="w-6 h-5 bg-transparent border border-[#323840] rounded cursor-pointer"
                    />
                  </label>
                </div>

                <label className="flex items-center justify-between gap-2 pt-1 text-xs cursor-pointer">
                  <span className="text-[#E0DED9]">Hide Covered Skin (Anti-Clip Masking)</span>
                  <input
                    type="checkbox"
                    checked={wardrobeConfig.hideCoveredSkin}
                    onChange={(e) =>
                      setWardrobeConfig((p) => ({
                        ...p,
                        hideCoveredSkin: e.target.checked,
                      }))
                    }
                    className="accent-[#B29670] w-4 h-4 cursor-pointer"
                  />
                </label>
              </div>

              <hr className="border-[#26292D]" />

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-[#E0DED9]">
                  8-Direction Isometric Sprite Export
                </span>
                <p className="text-[11px] text-[#969BA1]">
                  Bakes 8 cardinal/diagonal orthographic views × 4 keyframes of the active animation into a transparent PNG atlas plus Godot 4 SpriteFrames (.tres).
                </p>
                <button
                  type="button"
                  disabled={exportingSprites}
                  onClick={handleExportSprites}
                  className="w-full px-3 py-2 text-xs font-semibold text-[#0d0e11] bg-[#729780] hover:bg-[#84aa92] rounded flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>
                    {exportingSprites
                      ? 'Rasterizing 8-Dir Atlas…'
                      : 'Export 8-Dir Spritesheet + .tres'}
                  </span>
                </button>
              </div>
            </section>
          )}

          {activeTab === 'skin' && (
            <SkinInspectorPanel
              skinParams={skinParams}
              textureSet={skinTextureSet}
              onChangeParams={handleSkinParamsChange}
              onResetParams={() => {
                setColorMode('skin');
                resetSkinParams();
                setParams((prev) => ({
                  ...prev,
                  skinToneHex: DEFAULT_SKIN_PBR_PARAMS.colorHex,
                }));
                if (activeCharacter && onUpdateAppearance) {
                  const resetSkin = { ...DEFAULT_SKIN_PBR_PARAMS };
                  lastSyncedAppearanceSigRef.current = getAppearanceSig(activeCharacter.id, {
                    ...activeCharacter.appearance,
                    skinParams: resetSkin,
                  });
                  onUpdateAppearance({ skinParams: resetSkin });
                }
              }}
              onOpenSkinStudioTab={onOpenSkinStudioTab}
            />
          )}
        </div>
      </aside>
    </div>
  );
};
