import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SKIN_PBR_PARAMS,
  SkinPbrParams,
  SkinProfileId,
  detectProfileFromHex,
} from '../../engine/renderer/skinLayer';

const SKIN_STORAGE_KEY = 'rpgforge_skin_pbr_v1';
const SKIN_SYNC_EVENT = 'rpgforge-skin-pbr-updated';
const VALID_PROFILES: readonly SkinProfileId[] = [
  'human',
  'elf',
  'green',
  'blue',
  'demon',
];

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeSkinPbrParams(
  raw: Partial<SkinPbrParams> | null | undefined,
  base: SkinPbrParams = DEFAULT_SKIN_PBR_PARAMS
): SkinPbrParams {
  if (!raw || typeof raw !== 'object') return { ...base };
  const colorHex =
    typeof raw.colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.colorHex)
      ? raw.colorHex
      : base.colorHex;
  const skinProfile: SkinProfileId =
    raw.skinProfile && (VALID_PROFILES as readonly string[]).includes(raw.skinProfile)
      ? raw.skinProfile
      : detectProfileFromHex(colorHex);

  return {
    colorHex,
    skinProfile,
    luminosity: clampNum(raw.luminosity, -50, 50, base.luminosity),
    grooveScale: clampNum(raw.grooveScale, 0.5, 2.5, base.grooveScale),
    diffuseStrength: clampNum(raw.diffuseStrength, 0, 1.0, base.diffuseStrength),
    normalStrength: clampNum(raw.normalStrength, 0.1, 4.5, base.normalStrength),
    furrowWidth: clampNum(raw.furrowWidth, 0.03, 0.28, base.furrowWidth),
    aniso: clampNum(raw.aniso, 1.0, 1.65, base.aniso),
    macroFolds: clampNum(raw.macroFolds, 0, 1.0, base.macroFolds),
    warp: clampNum(raw.warp, 0, 0.6, base.warp),
    poreDepth: clampNum(raw.poreDepth, 0, 0.8, base.poreDepth),
    smoothBase: clampNum(raw.smoothBase, 25, 125, base.smoothBase),
    lightAngle: clampNum(raw.lightAngle, -90, 90, base.lightAngle),
    repeat: Math.round(clampNum(raw.repeat, 1, 4, base.repeat)),
    seed: Math.round(clampNum(raw.seed, 1, 99999, base.seed)),
    size: clampNum(raw.size, 32, 2048, base.size),
  };
}

export function loadStoredSkinParams(): SkinPbrParams {
  if (typeof window === 'undefined') return { ...DEFAULT_SKIN_PBR_PARAMS };
  try {
    const raw = window.localStorage.getItem(SKIN_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SKIN_PBR_PARAMS };
    return sanitizeSkinPbrParams(JSON.parse(raw) as Partial<SkinPbrParams>);
  } catch {
    return { ...DEFAULT_SKIN_PBR_PARAMS };
  }
}

export function useSharedSkinParams(): {
  skinParams: SkinPbrParams;
  updateSkinParams: (patch: Partial<SkinPbrParams>) => void;
  resetSkinParams: () => void;
} {
  const [skinParams, setSkinParams] = useState<SkinPbrParams>(() => loadStoredSkinParams());
  const localChangeRef = useRef(false);

  useEffect(() => {
    const handleSync = (evt: Event) => {
      const custom = evt as CustomEvent<SkinPbrParams>;
      if (custom.detail) {
        const sanitized = sanitizeSkinPbrParams(custom.detail);
        setSkinParams((prev) =>
          JSON.stringify(prev) === JSON.stringify(sanitized) ? prev : sanitized
        );
      }
    };
    window.addEventListener(SKIN_SYNC_EVENT, handleSync);
    return () => window.removeEventListener(SKIN_SYNC_EVENT, handleSync);
  }, []);

  useEffect(() => {
    if (!localChangeRef.current) return;
    localChangeRef.current = false;
    try {
      window.localStorage.setItem(SKIN_STORAGE_KEY, JSON.stringify(skinParams));
    } catch {
      // Ignore storage quota restrictions
    }
    window.dispatchEvent(new CustomEvent<SkinPbrParams>(SKIN_SYNC_EVENT, { detail: skinParams }));
  }, [skinParams]);

  const updateSkinParams = useCallback((patch: Partial<SkinPbrParams>) => {
    localChangeRef.current = true;
    setSkinParams((prev) => sanitizeSkinPbrParams({ ...prev, ...patch }, prev));
  }, []);

  const resetSkinParams = useCallback(() => {
    localChangeRef.current = true;
    setSkinParams({ ...DEFAULT_SKIN_PBR_PARAMS });
  }, []);

  return { skinParams, updateSkinParams, resetSkinParams };
}
