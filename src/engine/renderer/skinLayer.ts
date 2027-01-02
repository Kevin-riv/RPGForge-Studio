import * as THREE from 'three';
import { AnatomicalLandmark, MeshData } from '../types';
import { clamp, smoothstep } from '../geometry/math';
import { computeVertexCurvature } from '../procedural/sculptFields';
import {
  applyNostrilShadeVertexColors,
  HeadFrameMetrics,
  measureHeadFrame,
} from '../procedural/quadAnatomy/faceLab';

/**
 * Procedural PBR skin synthesis & shading engine ported from RPGForge's
 * Procedural PBR Skin Studio (`procedural_pbr_skin_studio.html`).
 *
 * Uses 3 mutually-rotated, integer-lattice seamless Voronoi epidermal layers
 * (zero fabric-weave grid artifacts), crisp V-incised grooves, convex waxy domes,
 * 3-way junction pores, 3x3 Scharr normals, 8-neighbor Laplacian curvature,
 * adaptive living-skin chromophores, color luminosity adjustment, and per-facet
 * clearcoat micro-glints.
 *
 * 100% procedural with zero external texture dependencies. Generates a complete
 * 7-channel PBR suite (Diffuse, Normal, Height, AO, Edge, Smoothness, Metallic)
 * plus internal Roughness, Clearcoat Roughness, and packed triplanar `microMap`.
 */

export type SkinProfileId = 'human' | 'elf' | 'green' | 'blue' | 'demon';
export type SkinSurfacePresetId = 'realistic' | 'macro' | 'porcelain' | 'weathered';
export type SkinMapChannelId =
  | 'diffuse'
  | 'normal'
  | 'height'
  | 'ao'
  | 'edge'
  | 'smoothness'
  | 'metallic';

export interface SkinMapChannelMeta {
  id: SkinMapChannelId;
  label: string;
  title: string;
  desc: string;
}

export const SKIN_MAP_CHANNELS: SkinMapChannelMeta[] = [
  {
    id: 'diffuse',
    label: 'Diffuse',
    title: 'Diffuse (Albedo)',
    desc: 'Clean PBR living skin tone with gentle subsurface chromophore shifts',
  },
  {
    id: 'normal',
    label: 'Normal',
    title: 'Normal (3x3 Scharr)',
    desc: 'Fine tangent-space micro-relief for subtle grazing sebum specular breakup',
  },
  {
    id: 'height',
    label: 'Height',
    title: 'Height / Bump',
    desc: 'Mid-gray elevation field combining 3 rotated seamless Voronoi layers',
  },
  {
    id: 'ao',
    label: 'AO',
    title: 'Ambient Occlusion',
    desc: 'Restrained furrow & junction-pore micro-shadowing',
  },
  {
    id: 'edge',
    label: 'Edge',
    title: 'Edge / Curvature',
    desc: '8-neighbor Laplacian curvature highlighting domes and creases',
  },
  {
    id: 'smoothness',
    label: 'Smoothness',
    title: 'Smoothness (Sebum)',
    desc: 'Higher specular sheen on convex skin crowns, matte inside grooves',
  },
  {
    id: 'metallic',
    label: 'Metallic',
    title: 'Metallic (Dielectric)',
    desc: 'Uniform dark charcoal dielectric map matching PBR skin workflow',
  },
];

export interface SkinProfileSpec {
  id: SkinProfileId;
  label: string;
  blush: [number, number, number];
  depth: [number, number, number];
  sss: [number, number, number];
  crown: [number, number, number];
  aoFloor: number;
  rimHex: number;
  clearcoat: number;
  exposure: number;
  sssTone: [number, number, number];
}

export const SKIN_PROFILES: Record<SkinProfileId, SkinProfileSpec> = {
  human: {
    id: 'human',
    label: 'Human (Warm SSS)',
    blush: [7.5, -2.4, -3.2],
    depth: [-3.4, -4.2, -5.0],
    sss: [4.2, 1.2, 0.2],
    crown: [4.8, 4.2, 3.8],
    aoFloor: 224.0,
    rimHex: 0xffcfb3,
    clearcoat: 0.44,
    exposure: 0.98,
    sssTone: [0.072, 0.024, 0.012],
  },
  elf: {
    id: 'elf',
    label: 'Elf (Alabaster Pearl)',
    blush: [2.4, 2.8, 4.2],
    depth: [-5.8, -5.0, -2.8],
    sss: [1.6, 2.6, 4.6],
    crown: [3.6, 4.0, 4.6],
    aoFloor: 216.0,
    rimHex: 0xdceeff,
    clearcoat: 0.46,
    exposure: 0.90,
    sssTone: [0.022, 0.038, 0.065],
  },
  green: {
    id: 'green',
    label: 'Green (Olive Emerald)',
    blush: [-4.0, 7.4, -2.8],
    depth: [-6.2, -3.4, -4.6],
    sss: [3.4, 5.4, -1.2],
    crown: [4.4, 6.2, 3.6],
    aoFloor: 218.0,
    rimHex: 0xb6f28a,
    clearcoat: 0.45,
    exposure: 0.99,
    sssTone: [0.048, 0.074, 0.016],
  },
  blue: {
    id: 'blue',
    label: 'Blue (Frost Azure)',
    blush: [-3.0, 2.8, 8.2],
    depth: [-5.2, -4.0, -2.0],
    sss: [-0.8, 4.4, 7.0],
    crown: [3.8, 5.2, 6.8],
    aoFloor: 218.0,
    rimHex: 0x99dcff,
    clearcoat: 0.48,
    exposure: 0.99,
    sssTone: [0.012, 0.062, 0.100],
  },
  demon: {
    id: 'demon',
    label: 'Red Demon (Ember Crimson)',
    blush: [10.0, -3.2, -3.6],
    depth: [-7.8, -6.8, -6.2],
    sss: [10.0, 2.8, -1.0],
    crown: [7.2, 3.4, 2.8],
    aoFloor: 210.0,
    rimHex: 0xff5a2c,
    clearcoat: 0.50,
    exposure: 1.01,
    sssTone: [0.140, 0.038, 0.015],
  },
};

export interface SkinTonePreset {
  name: string;
  label: string;
  hex: string;
  profile: SkinProfileId;
  category: 'human' | 'fantasy';
}

export const SKIN_TONE_PRESETS: SkinTonePreset[] = [
  // Human Tones
  { name: 'Natural', label: 'Macro Reference', hex: '#dabca8', profile: 'human', category: 'human' },
  { name: 'Fair', label: 'Fair Peach', hex: '#eed4c4', profile: 'human', category: 'human' },
  { name: 'Warm Tan', label: 'Warm Tan', hex: '#c69674', profile: 'human', category: 'human' },
  { name: 'Deep', label: 'Deep Umber', hex: '#7c523c', profile: 'human', category: 'human' },
  // Fantasy & Creature Tones
  { name: 'Elf White', label: 'Elf Pure White', hex: '#f7f9fc', profile: 'elf', category: 'fantasy' },
  { name: 'Green', label: 'Green Skin', hex: '#6f9c58', profile: 'green', category: 'fantasy' },
  { name: 'Blue', label: 'Blue Skin', hex: '#5d94c8', profile: 'blue', category: 'fantasy' },
  { name: 'Red Demon', label: 'Red Demon', hex: '#a82824', profile: 'demon', category: 'fantasy' },
];

export interface SkinSurfacePreset {
  id: SkinSurfacePresetId;
  label: string;
  grooveScale: number;
  diffuseStrength: number;
  normalStrength: number;
  furrowWidth: number;
  aniso: number;
  macroFolds: number;
  warp: number;
  poreDepth: number;
  smoothBase: number;
}

export const SKIN_SURFACE_PRESETS: Record<SkinSurfacePresetId, SkinSurfacePreset> = {
  realistic: {
    id: 'realistic',
    label: 'Realistic (Default)',
    grooveScale: 2.0,
    diffuseStrength: 0.14,
    normalStrength: 0.60,
    furrowWidth: 0.06,
    aniso: 1.02,
    macroFolds: 0.34,
    warp: 0.18,
    poreDepth: 0.18,
    smoothBase: 68,
  },
  macro: {
    id: 'macro',
    label: 'Macro Close-Up',
    grooveScale: 1.0,
    diffuseStrength: 0.35,
    normalStrength: 2.20,
    furrowWidth: 0.12,
    aniso: 1.16,
    macroFolds: 0.34,
    warp: 0.24,
    poreDepth: 0.18,
    smoothBase: 68,
  },
  porcelain: {
    id: 'porcelain',
    label: 'Porcelain Fine',
    grooveScale: 2.2,
    diffuseStrength: 0.08,
    normalStrength: 0.35,
    furrowWidth: 0.05,
    aniso: 1.00,
    macroFolds: 0.18,
    warp: 0.14,
    poreDepth: 0.08,
    smoothBase: 80,
  },
  weathered: {
    id: 'weathered',
    label: 'Weathered / Dry',
    grooveScale: 1.6,
    diffuseStrength: 0.28,
    normalStrength: 1.45,
    furrowWidth: 0.11,
    aniso: 1.22,
    macroFolds: 0.62,
    warp: 0.26,
    poreDepth: 0.34,
    smoothBase: 54,
  },
};

export interface SkinPbrParams {
  size: number;
  seed: number;
  colorHex: string;
  luminosity: number; // -50 .. +50
  skinProfile: SkinProfileId;
  grooveScale: number; // 0.5 .. 2.5
  diffuseStrength: number; // 0.0 .. 1.0
  normalStrength: number; // 0.10 .. 4.50
  furrowWidth: number; // 0.03 .. 0.28
  aniso: number; // 1.00 .. 1.65
  macroFolds: number; // 0.0 .. 1.0
  warp: number; // 0.0 .. 0.60
  poreDepth: number; // 0.0 .. 0.80
  smoothBase: number; // 25 .. 125
  lightAngle: number; // -90 .. +90
  repeat: number; // 1 .. 4
}

export const DEFAULT_SKIN_PBR_PARAMS: SkinPbrParams = {
  size: 256,
  seed: 42,
  colorHex: '#dabca8',
  luminosity: 0,
  skinProfile: 'human',
  grooveScale: 2.0,
  diffuseStrength: 0.14,
  normalStrength: 0.60,
  furrowWidth: 0.06,
  aniso: 1.02,
  macroFolds: 0.34,
  warp: 0.18,
  poreDepth: 0.18,
  smoothBase: 68,
  lightAngle: 56,
  repeat: 1,
};

export interface ProceduralSkinTextureSet {
  /** Seamless RGBA DataTexture: R/G = pore normal XY (0.5 neutral), B = micro-AO/height, A = roughness (0..255). */
  microMap: THREE.DataTexture;
  /** Standard tangent-space normal map (Linear/NoColorSpace, RepeatWrapping). */
  normalMap: THREE.DataTexture;
  /** Standard linear roughness map (NoColorSpace, RepeatWrapping). */
  roughnessMap: THREE.DataTexture;
  /** Complete 7-Channel PBR Maps */
  diffuseMap: THREE.DataTexture;
  heightMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
  edgeMap: THREE.DataTexture;
  smoothnessMap: THREE.DataTexture;
  metallicMap: THREE.DataTexture;
  clearcoatMap: THREE.DataTexture;
  /** Active parameters & physical profile */
  params: SkinPbrParams;
  profile: SkinProfileSpec;
  /** Pixel density hint (pixels per primary facet) */
  pxPerFacet: number;
  /** Optional offscreen canvases for 2D inspector preview & PNG export */
  canvases?: Record<string, HTMLCanvasElement>;
  dispose(): void;
}

export const SKIN_MATERIAL_DEFAULTS = {
  /** Base roughness scalar (1.0 when modulated by roughnessMap/triplanar micro-roughness). */
  roughness: 1.0,
  metalness: 0.0,
  /** Subtle epidermal grazing sheen (warm vellus/subsurface wrap). */
  sheen: 0.30,
  sheenRoughness: 0.68,
  sheenColorHex: 0xe8a88c,
  /** Delicate lipid specular sheen without wet/plastic appearance. */
  clearcoat: 0.08,
  clearcoatRoughness: 0.58,
  /** Triplanar dermal micro-normal strength in object-space meters. */
  triplanarNormalStrength: 0.24,
  /** World/object-space tiling frequency (cycles per meter). */
  triplanarTileScale: 13.5,
  /** Fallback linear base tone if mesh.colors is missing. */
  fallbackBaseRgb: [0.62, 0.42, 0.30] as readonly [number, number, number],
} as const;

// =========================================================================
// 1. FAST DETERMINISTIC MATH, PRNG & COLOR LUMINOSITY
// =========================================================================

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function smootherstep(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return [218, 188, 168];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => clamp255(v).toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Adjusts base RGB skin color darker (lum < 0) or lighter (lum > 0)
 * while preserving neutral whites (Elf) and organic melanin richness.
 */
export function applySkinLuminosity(
  rgb: readonly [number, number, number],
  luminosity: number
): [number, number, number] {
  if (!luminosity) return [rgb[0], rgb[1], rgb[2]];
  const t = Math.min(1.0, Math.abs(luminosity) / 50.0);
  if (luminosity < 0) {
    const scale = 1.0 - t * 0.72;
    const gamma = 1.0 + t * 0.32;
    return [
      clamp255(Math.pow(rgb[0] / 255.0, gamma) * scale * 255.0),
      clamp255(Math.pow(rgb[1] / 255.0, gamma) * scale * 255.0),
      clamp255(Math.pow(rgb[2] / 255.0, gamma) * scale * 255.0),
    ];
  }
  const lift = t * 0.50;
  const gamma = 1.0 / (1.0 + t * 0.85);
  return [
    clamp255((Math.pow(rgb[0] / 255.0, gamma) * (1.0 - lift) + lift) * 255.0),
    clamp255((Math.pow(rgb[1] / 255.0, gamma) * (1.0 - lift) + lift) * 255.0),
    clamp255((Math.pow(rgb[2] / 255.0, gamma) * (1.0 - lift) + lift) * 255.0),
  ];
}

export function srgbByteToLinear(c: number): number {
  const s = clamp(c / 255.0, 0, 1);
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function detectProfileFromHex(hex: string): SkinProfileId {
  const [r, g, b] = hexToRgb(hex);
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  if (lum > 0.87 && sat < 0.13) return 'elf';
  if (g > r * 1.08 && g > b * 1.08) return 'green';
  if (b > r * 1.08 && b > g * 1.02) return 'blue';
  if (r > g * 1.70 && r > b * 1.80) return 'demon';
  return 'human';
}

export function softHighlightClamp(v: number): number {
  if (v <= 240.0) return clamp255(v);
  const over = v - 240.0;
  return clamp255(240.0 + 15.0 * (over / (over + 18.0)));
}

function floorDiv(n: number, d: number): number {
  const rem = ((n % d) + d) % d;
  return (n - rem) / d;
}

function gauss2(dx: number, dy: number, sx: number, sy: number): number {
  const ux = dx / sx;
  const uy = dy / sy;
  return Math.exp(-(ux * ux + uy * uy));
}

function gauss3(
  dx: number,
  dy: number,
  dz: number,
  sx: number,
  sy: number,
  sz: number
): number {
  const ux = dx / sx;
  const uy = dy / sy;
  const uz = dz / sz;
  return Math.exp(-(ux * ux + uy * uy + uz * uz));
}

function mixFloat(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// =========================================================================
// 2. SEAMLESS PROCEDURAL GENERATORS (ZERO FABRIC WEAVE)
// =========================================================================

/**
 * Seamless multi-octave FBM noise with C2 quintic interpolation.
 * 100% tileable on [0, size) x [0, size).
 */
export function seamlessFBM(
  size: number,
  octaves: number[],
  weights: number[],
  rng: () => number
): Float32Array {
  const total = size * size;
  const out = new Float32Array(total);
  let totalWeight = 0;

  for (let o = 0; o < octaves.length; o++) {
    const freq = Math.max(2, Math.min(size, octaves[o] | 0));
    const w = weights[o];
    totalWeight += w;

    const grid = new Float32Array(freq * freq);
    for (let k = 0; k < grid.length; k++) {
      grid[k] = rng();
    }

    const ix0Arr = new Int32Array(size);
    const ix1Arr = new Int32Array(size);
    const txArr = new Float32Array(size);
    const step = freq / size;

    for (let x = 0; x < size; x++) {
      const fx = x * step;
      const ix0 = Math.floor(fx);
      const t = fx - ix0;
      txArr[x] = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
      ix0Arr[x] = ix0 % freq;
      ix1Arr[x] = (ix0 + 1) % freq;
    }

    for (let y = 0; y < size; y++) {
      const fy = y * step;
      const iy0 = Math.floor(fy);
      const t = fy - iy0;
      const ty = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
      const row0 = (iy0 % freq) * freq;
      const row1 = ((iy0 + 1) % freq) * freq;
      const outRow = y * size;

      for (let x = 0; x < size; x++) {
        const x0 = ix0Arr[x];
        const x1 = ix1Arr[x];
        const tx = txArr[x];
        const v00 = grid[row0 + x0];
        const v10 = grid[row0 + x1];
        const v01 = grid[row1 + x0];
        const v11 = grid[row1 + x1];
        const a = v00 + (v10 - v00) * tx;
        const b = v01 + (v11 - v01) * tx;
        out[outRow + x] += (a + (b - a) * ty) * w;
      }
    }
  }

  let mn = Infinity;
  let mx = -Infinity;
  const invW = 1.0 / (totalWeight || 1.0);
  for (let i = 0; i < total; i++) {
    const v = out[i] * invW;
    out[i] = v;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  const span = mx - mn || 1.0;
  for (let i = 0; i < total; i++) {
    out[i] = (out[i] - mn) / span;
  }
  return out;
}

export interface RotatedVoronoiResult {
  groove: Float32Array;
  dome: Float32Array;
  junction: Float32Array;
}

/**
 * 100% Mathematically Seamless Rotated & Anisotropic Voronoi Epidermis Layer.
 * Uses an integer lattice matrix M = [[a1, a2], [b1, b2]] so shifts by (u+1) or (v+1)
 * map to exact integer lattice shifts, eliminating grid alignment & cloth-weave artifacts.
 */
export function seamlessRotatedVoronoi(
  size: number,
  cells: number,
  angleRad: number,
  aniso: number,
  furrowWidth: number,
  warpAmt: number,
  warpX: Float32Array,
  warpY: Float32Array,
  seed: number
): RotatedVoronoiResult {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);

  let a1 = Math.round(cells * c);
  let b1 = Math.round(cells * s);
  let a2 = Math.round(-cells * aniso * s);
  let b2 = Math.round(cells * aniso * c);

  let det = a1 * b2 - a2 * b1;
  if (det === 0) {
    a1 = Math.max(4, Math.round(cells));
    b1 = 0;
    a2 = 0;
    b2 = Math.max(4, Math.round(cells * aniso));
    det = a1 * b2;
  }
  if (det < 0) {
    a2 = -a2;
    b2 = -b2;
    det = -det;
  }

  const total = size * size;
  const groove = new Float32Array(total);
  const dome = new Float32Array(total);
  const junction = new Float32Array(total);

  const invSize = 1.0 / size;
  const invFurrow = 1.0 / Math.max(0.03, furrowWidth);
  const seedMix = Math.imul((seed | 0) ^ 0x9e3779b9, 2246822519);
  const warpScale = warpAmt * 1.45;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowOff = y * size;
    const pBase = a2 * v;
    const qBase = b2 * v;

    for (let x = 0; x < size; x++) {
      const idx = rowOff + x;
      const u = x * invSize;

      const p = a1 * u + pBase + (warpX[idx] - 0.5) * warpScale;
      const q = b1 * u + qBase + (warpY[idx] - 0.5) * warpScale;

      const ip = Math.floor(p);
      const iq = Math.floor(q);

      let d1 = 1e9;
      let d2 = 1e9;
      let d3 = 1e9;

      for (let dq = -1; dq <= 1; dq++) {
        const nq = iq + dq;
        for (let dp = -1; dp <= 1; dp++) {
          const np = ip + dp;

          const su = floorDiv(b2 * np - a2 * nq, det);
          const sv = floorDiv(-b1 * np + a1 * nq, det);
          const cx = np - su * a1 - sv * a2;
          const cy = nq - su * b1 - sv * b2;

          let h = Math.imul(cx, 374761393) ^ Math.imul(cy, 668265263) ^ seedMix;
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          h = h ^ (h >>> 16);

          const fx = np + 0.06 + (h & 0xffff) * (0.88 / 65535.0);
          const fy = nq + 0.06 + ((h >>> 16) & 0xffff) * (0.88 / 65535.0);

          const dx = fx - p;
          const dy = fy - q;
          const distSq = dx * dx + dy * dy;

          if (distSq < d1) {
            d3 = d2;
            d2 = d1;
            d1 = distSq;
          } else if (distSq < d2) {
            d3 = d2;
            d2 = distSq;
          } else if (distSq < d3) {
            d3 = distSq;
          }
        }
      }

      const r1 = Math.sqrt(d1);
      const r2 = Math.sqrt(d2);
      const r3 = Math.sqrt(d3);

      // Crisp V-incised groove (0 at boundary, smoothly rises toward 1)
      const edge = r2 - r1;
      groove[idx] = 1.0 - Math.exp(-edge * invFurrow);

      // Smooth plump waxy dome across cell interior
      const dVal = 1.0 - d1 * 1.08;
      dome[idx] = dVal > 0.0 ? dVal : 0.0;

      // Follicular pores sit selectively at 3-way furrow intersections
      const j = 1.0 - (r3 - r1) * 7.2;
      junction[idx] = j > 0.0 ? j * j : 0.0;
    }
  }

  return { groove, dome, junction };
}

// =========================================================================
// 3. MASTER 7-CHANNEL PROCEDURAL PBR TEXTURE SYNTHESIS
// =========================================================================

/**
 * Generates the full suite of deterministic seamless PBR skin maps using the
 * 3-layer rotated integer-lattice Voronoi epidermal model:
 * - `microMap`: Packed RGBA for triplanar shader (R=nx, G=ny, B=ao/height, A=roughness)
 * - `normalMap`: Tangent-space 3x3 Scharr micro-normal map
 * - `roughnessMap`: Linear roughness map
 * - `diffuseMap`: Clean living-skin chromophore albedo with soft PBR contrast
 * - `heightMap`, `aoMap`, `edgeMap`, `smoothnessMap`, `metallicMap`, `clearcoatMap`
 */
export function createProceduralSkinTextures(
  sizeOrParams: number | Partial<SkinPbrParams> = 256,
  overrideParams?: Partial<SkinPbrParams>
): ProceduralSkinTextureSet {
  const cfg: SkinPbrParams =
    typeof sizeOrParams === 'number'
      ? { ...DEFAULT_SKIN_PBR_PARAMS, ...overrideParams, size: sizeOrParams }
      : { ...DEFAULT_SKIN_PBR_PARAMS, ...sizeOrParams, ...overrideParams };

  const size = cfg.size;
  const total = size * size;
  const rng = mulberry32(cfg.seed);
  const profile = SKIN_PROFILES[cfg.skinProfile] ?? SKIN_PROFILES.human;
  const [baseR, baseG, baseB] = applySkinLuminosity(
    hexToRgb(cfg.colorHex),
    cfg.luminosity
  );

  // 1. Low-frequency organic domain-warp fields
  const warpX = seamlessFBM(size, [6, 16, 36], [0.55, 0.30, 0.15], rng);
  const warpY = seamlessFBM(size, [6, 16, 36], [0.55, 0.30, 0.15], rng);

  // 2. Three mutually-rotated seamless Voronoi epidermal layers
  // Scale cell density cleanly with output resolution so 256/512/1024 stay crisp without aliasing
  const resRatio = size / 1024;
  const primaryCells = Math.min(
    Math.max(8, Math.floor(size * 0.24)),
    Math.max(6, Math.round(118 * resRatio * cfg.grooveScale))
  );
  const secondaryCells = Math.min(
    Math.max(12, Math.floor(size * 0.30)),
    Math.max(primaryCells + 4, Math.round(186 * resRatio * cfg.grooveScale))
  );
  const macroCells = Math.max(4, Math.round(24 * resRatio * cfg.grooveScale));
  const pxPerFacet = size / Math.max(1, primaryCells);

  const layer1 = seamlessRotatedVoronoi(
    size,
    primaryCells,
    0.244,
    cfg.aniso,
    cfg.furrowWidth,
    cfg.warp,
    warpX,
    warpY,
    cfg.seed * 17 + 3
  );
  const layer2 = seamlessRotatedVoronoi(
    size,
    secondaryCells,
    -0.279,
    1.0 + (cfg.aniso - 1.0) * 0.65,
    cfg.furrowWidth * 1.15,
    cfg.warp * 0.85,
    warpY,
    warpX,
    cfg.seed * 31 + 11
  );
  const layerMacro = seamlessRotatedVoronoi(
    size,
    macroCells,
    0.593,
    1.0 + (cfg.aniso - 1.0) * 1.35,
    cfg.furrowWidth * 0.85,
    cfg.warp * 1.25,
    warpX,
    warpY,
    cfg.seed * 53 + 29
  );

  // 3. Gentle skin undulation, selective pore mask & 4-octave living chromophore mottling
  const macroWave = seamlessFBM(size, [8, 20, 44], [0.55, 0.30, 0.15], rng);
  const poreMask = seamlessFBM(size, [12, 28, 56], [0.40, 0.35, 0.25], rng);
  const chromaA = seamlessFBM(size, [6, 16, 36, 72], [0.42, 0.28, 0.18, 0.12], rng);
  const chromaB = seamlessFBM(size, [8, 20, 44, 80], [0.40, 0.30, 0.18, 0.12], rng);

  // 4. Assemble master epidermal heightfield, groove depth, and convex crown masks
  const heightF = new Float32Array(total);
  const grooveDepthField = new Float32Array(total);
  const crownField = new Float32Array(total);

  let hMin = Infinity;
  let hMax = -Infinity;
  const foldW = cfg.macroFolds;
  const poreW = cfg.poreDepth;

  for (let i = 0; i < total; i++) {
    const g1 = layer1.groove[i];
    const d1 = layer1.dome[i];
    const g2 = layer2.groove[i];
    const gM = layerMacro.groove[i];

    const primaryIsland = g1 * (0.76 + 0.24 * Math.pow(d1, 0.7));
    const secondaryCut = 0.76 + 0.24 * g2;
    const macroCut = 1.0 - 0.34 * foldW + 0.34 * foldW * gM;

    const pWeight = poreMask[i] > 0.45 ? (poreMask[i] - 0.45) * 1.82 : 0.0;
    const porePit = layer1.junction[i] * pWeight * poreW * 0.42;

    const h =
      primaryIsland * secondaryCut * macroCut * 0.88 +
      macroWave[i] * 0.12 -
      porePit;
    heightF[i] = h;
    if (h < hMin) hMin = h;
    if (h > hMax) hMax = h;

    const depth = Math.min(
      1.0,
      (1.0 - g1) * 0.65 + (1.0 - gM) * 0.38 * foldW + porePit * 2.2
    );
    grooveDepthField[i] = depth;
    crownField[i] = g1 * g2 * (0.45 + 0.55 * d1);
  }

  const hSpan = hMax - hMin || 1.0;
  for (let i = 0; i < total; i++) {
    heightF[i] = (heightF[i] - hMin) / hSpan;
  }

  // 5. Allocate Uint8Array buffers for all 7 PBR channels + internal roughness/clearcoat/triplanar
  const microData = new Uint8Array(total * 4);
  const normalData = new Uint8Array(total * 4);
  const roughData = new Uint8Array(total * 4);
  const diffData = new Uint8Array(total * 4);
  const hgtData = new Uint8Array(total * 4);
  const aoData = new Uint8Array(total * 4);
  const edgeData = new Uint8Array(total * 4);
  const smthData = new Uint8Array(total * 4);
  const metData = new Uint8Array(total * 4);
  const coatData = new Uint8Array(total * 4);

  const nStrength = cfg.normalStrength * Math.max(0.5, size / 512) * 0.46;
  const diffStr = cfg.diffuseStrength;
  const aoBakeWeight = 0.08 + 0.44 * diffStr;
  const chromaWeight = 0.30 + 0.70 * diffStr;
  const sssWeight = 0.80 * diffStr;
  const crownWeight = 0.65 * diffStr;
  const aoFloor = profile.aoFloor;
  const aoSpan = 255.0 - aoFloor;

  // 6. Compute all 7 PBR maps using 3x3 Scharr normals & 8-neighbor Laplacian curvature
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    const rM = ym * size;
    const r0 = y * size;
    const rP = yp * size;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const i = r0 + x;
      const ptr = i * 4;

      const hC = heightF[i];
      const hTL = heightF[rM + xm];
      const hT = heightF[rM + x];
      const hTR = heightF[rM + xp];
      const hL = heightF[r0 + xm];
      const hR = heightF[r0 + xp];
      const hBL = heightF[rP + xm];
      const hB = heightF[rP + x];
      const hBR = heightF[rP + xp];

      // A. Height Map (subtle mid-gray relief centered at 128)
      const hByte = clamp255(128.0 + (hC - 0.5) * 44.0);
      hgtData[ptr] = hgtData[ptr + 1] = hgtData[ptr + 2] = hByte;
      hgtData[ptr + 3] = 255;

      // B. Normal Map (rotationally accurate 3x3 Scharr filter)
      const gx =
        (3.0 * hTR + 10.0 * hR + 3.0 * hBR - (3.0 * hTL + 10.0 * hL + 3.0 * hBL)) *
        (nStrength / 16.0);
      const gy =
        (3.0 * hBL + 10.0 * hB + 3.0 * hBR - (3.0 * hTL + 10.0 * hT + 3.0 * hTR)) *
        (nStrength / 16.0);
      const invLen = 1.0 / Math.sqrt(gx * gx + gy * gy + 1.0);
      const nxEnc = clamp255((-gx * invLen * 0.5 + 0.5) * 255.0);
      const nyEnc = clamp255((gy * invLen * 0.5 + 0.5) * 255.0);
      const nzEnc = clamp255((invLen * 0.5 + 0.5) * 255.0);

      normalData[ptr] = nxEnc;
      normalData[ptr + 1] = nyEnc;
      normalData[ptr + 2] = nzEnc;
      normalData[ptr + 3] = 255;

      // C. Ambient Occlusion Map (bright white, softly darkened in grooves)
      const aoVal = aoFloor + aoSpan * Math.pow(1.0 - grooveDepthField[i] * 0.78, 0.9);
      const aoByte = clamp255(aoVal);
      aoData[ptr] = aoData[ptr + 1] = aoData[ptr + 2] = aoByte;
      aoData[ptr + 3] = 255;

      // D. Edge / Curvature Map (8-neighbor isotropic Laplacian)
      const lap = (hT + hB + hL + hR) * 0.2 + (hTL + hTR + hBL + hBR) * 0.05 - hC;
      const edgeByte = clamp255(128.0 - lap * 150.0);
      edgeData[ptr] = edgeData[ptr + 1] = edgeData[ptr + 2] = edgeByte;
      edgeData[ptr + 3] = 255;

      // E. Diffuse (Albedo) with soft, realistic PBR contrast
      const cA = (chromaA[i] - 0.5) * chromaWeight;
      const cB = (chromaB[i] - 0.5) * chromaWeight;
      const gDepth = grooveDepthField[i] * sssWeight;
      const crownLift = Math.max(0.0, crownField[i] - 0.64) * 1.15 * crownWeight;
      const aoFactor = aoVal / 255.0;
      const diffuseAo = 1.0 - (1.0 - aoFactor) * aoBakeWeight;

      const rRaw =
        (baseR +
          cA * profile.blush[0] +
          cB * profile.depth[0] +
          gDepth * profile.sss[0] +
          crownLift * profile.crown[0]) *
        diffuseAo;
      const gRaw =
        (baseG +
          cA * profile.blush[1] +
          cB * profile.depth[1] +
          gDepth * profile.sss[1] +
          crownLift * profile.crown[1]) *
        diffuseAo;
      const bRaw =
        (baseB +
          cA * profile.blush[2] +
          cB * profile.depth[2] +
          gDepth * profile.sss[2] +
          crownLift * profile.crown[2]) *
        diffuseAo;

      diffData[ptr] = softHighlightClamp(rRaw);
      diffData[ptr + 1] = softHighlightClamp(gRaw);
      diffData[ptr + 2] = softHighlightClamp(bRaw);
      diffData[ptr + 3] = 255;

      // F. Smoothness (sebum sheen on convex crowns, matte valleys) & linear Roughness
      const crown = crownField[i];
      const smVal = cfg.smoothBase - 14.0 + crown * 34.0 - grooveDepthField[i] * 12.0;
      const smByte = clamp255(smVal);
      smthData[ptr] = smthData[ptr + 1] = smthData[ptr + 2] = smByte;
      smthData[ptr + 3] = 255;

      // Natural human/fantasy skin roughness calibrated to physical dermal band [102..202]
      const roughByte = clamp255(clamp(202.0 - (smVal - 40.0) * 1.05, 102, 202));
      roughData[ptr] = roughData[ptr + 1] = roughData[ptr + 2] = roughByte;
      roughData[ptr + 3] = 255;

      // Internal Clearcoat Roughness map (glossy micro-glints on domes, matte inside grooves)
      const coatRough = clamp255(198.0 - crown * 122.0 + grooveDepthField[i] * 48.0);
      coatData[ptr] = coatData[ptr + 1] = coatData[ptr + 2] = coatRough;
      coatData[ptr + 3] = 255;

      // G. Metallic Map (dark charcoal dielectric matching reference workflow)
      const metByte = clamp255(56.0 + hC * 12.0);
      metData[ptr] = metData[ptr + 1] = metData[ptr + 2] = metByte;
      metData[ptr + 3] = 255;

      // Packed triplanar microMap: R=nx, G=ny, B=ao, A=roughness
      microData[ptr] = nxEnc;
      microData[ptr + 1] = nyEnc;
      microData[ptr + 2] = aoByte;
      microData[ptr + 3] = roughByte;
    }
  }

  const configureDataTex = (
    data: Uint8Array,
    colorSpace: THREE.ColorSpace = THREE.NoColorSpace
  ): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.colorSpace = colorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  };

  const microMap = configureDataTex(microData, THREE.NoColorSpace);
  const normalMap = configureDataTex(normalData, THREE.NoColorSpace);
  const roughnessMap = configureDataTex(roughData, THREE.NoColorSpace);
  const diffuseMap = configureDataTex(diffData, THREE.SRGBColorSpace);
  const heightMap = configureDataTex(hgtData, THREE.NoColorSpace);
  const aoMap = configureDataTex(aoData, THREE.NoColorSpace);
  const edgeMap = configureDataTex(edgeData, THREE.NoColorSpace);
  const smoothnessMap = configureDataTex(smthData, THREE.NoColorSpace);
  const metallicMap = configureDataTex(metData, THREE.NoColorSpace);
  const clearcoatMap = configureDataTex(coatData, THREE.NoColorSpace);

  // Generate 2D canvas previews when DOM is available
  let canvases: Record<string, HTMLCanvasElement> | undefined;
  if (typeof document !== 'undefined') {
    canvases = {};
    const mapBuffers: Record<string, Uint8Array> = {
      diffuse: diffData,
      normal: normalData,
      height: hgtData,
      ao: aoData,
      edge: edgeData,
      smoothness: smthData,
      metallic: metData,
      roughness: roughData,
      clearcoat: coatData,
    };
    for (const key of Object.keys(mapBuffers)) {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d');
      if (ctx) {
        const imgData = ctx.createImageData(size, size);
        imgData.data.set(mapBuffers[key]);
        ctx.putImageData(imgData, 0, 0);
      }
      canvases[key] = c;
    }
  }

  return {
    microMap,
    normalMap,
    roughnessMap,
    diffuseMap,
    heightMap,
    aoMap,
    edgeMap,
    smoothnessMap,
    metallicMap,
    clearcoatMap,
    params: cfg,
    profile,
    pxPerFacet,
    canvases,
    dispose() {
      microMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      diffuseMap.dispose();
      heightMap.dispose();
      aoMap.dispose();
      edgeMap.dispose();
      smoothnessMap.dispose();
      metallicMap.dispose();
      clearcoatMap.dispose();
    },
  };
}

// =========================================================================
// 4. ANATOMICAL LINEAR-RGB VERTEX COLOR SYNTHESIS (PROFILE & LUMINOSITY AWARE)
// =========================================================================

export interface AnatomicalSkinColorOptions {
  profileId?: SkinProfileId;
  colorHex?: string;
  luminosity?: number;
  nostrilShade?: number;
  mouthOpen?: number;
  subTags?: ArrayLike<number>;
  faceFrame?: HeadFrameMetrics;
}

export function computeAnatomicalSkinColors(
  mesh: MeshData,
  landmarks?: AnatomicalLandmark[],
  curvatureCache?: WeakMap<Float32Array, Float32Array>,
  profileOrOptions?: SkinProfileId | AnatomicalSkinColorOptions
): Float32Array {
  const pos = mesh.positions;
  const nrm = mesh.normals;
  const idx = mesh.indices;
  const vCount = pos.length / 3;
  const out = new Float32Array(vCount * 3);

  const opts: AnatomicalSkinColorOptions =
    typeof profileOrOptions === 'string'
      ? { profileId: profileOrOptions }
      : profileOrOptions ?? {};

  let curv = curvatureCache?.get(pos);
  if (!curv) {
    curv = computeVertexCurvature(pos, nrm, idx);
    curvatureCache?.set(pos, curv);
  }

  const baseColors =
    mesh.colors && mesh.colors.length === vCount * 3 ? mesh.colors : null;
  const fb = SKIN_MATERIAL_DEFAULTS.fallbackBaseRgb;

  // Optional complexion override from PBR Skin Studio controls (sRGB -> Linear)
  let overrideLinear: [number, number, number] | null = null;
  if (opts.colorHex) {
    const [sr, sg, sb] = applySkinLuminosity(
      hexToRgb(opts.colorHex),
      opts.luminosity ?? 0
    );
    overrideLinear = [
      srgbByteToLinear(sr),
      srgbByteToLinear(sg),
      srgbByteToLinear(sb),
    ];
  }

  const minY = mesh.bounds?.min[1] ?? 0;
  const maxY = mesh.bounds?.max[1] ?? 1.72;
  const H = Math.max(0.5, maxY - minY);

  const firstR = overrideLinear ? overrideLinear[0] : baseColors ? baseColors[0] : fb[0];
  const firstG = overrideLinear ? overrideLinear[1] : baseColors ? baseColors[1] : fb[1];
  const firstB = overrideLinear ? overrideLinear[2] : baseColors ? baseColors[2] : fb[2];
  const autoProf: SkinProfileId =
    opts.profileId ??
    (firstG > firstR * 1.08 && firstG > firstB * 1.08
      ? 'green'
      : firstB > firstR * 1.08 && firstB > firstG * 1.02
      ? 'blue'
      : firstR > firstG * 1.70 && firstR > firstB * 1.80
      ? 'demon'
      : firstR > 0.85 && firstG > 0.85 && firstB > 0.85
      ? 'elf'
      : 'human');
  const profile = SKIN_PROFILES[autoProf];

  const lmMap = new Map<string, [number, number, number]>();
  if (landmarks) {
    for (const lm of landmarks) {
      lmMap.set(lm.id, lm.position);
    }
  }

  const neckLm = lmMap.get('neck');
  const chestLm = lmMap.get('chest');
  const pelvisLm = lmMap.get('pelvis');
  const shoulderL = lmMap.get('shoulder_L');
  const shoulderR = lmMap.get('shoulder_R');
  const elbowL = lmMap.get('elbow_L');
  const elbowR = lmMap.get('elbow_R');
  const handL = lmMap.get('hand_L');
  const handR = lmMap.get('hand_R');
  const kneeL = lmMap.get('knee_L');
  const kneeR = lmMap.get('knee_R');
  const ankleL = lmMap.get('ankle_L');
  const ankleR = lmMap.get('ankle_R');
  const footL = lmMap.get('foot_L');
  const footR = lmMap.get('foot_R');

  const neckY = neckLm ? neckLm[1] : minY + H * 0.835;
  const chestY = chestLm ? chestLm[1] : minY + H * 0.725;
  const pelvisY = pelvisLm ? pelvisLm[1] : minY + H * 0.50;
  const headH = Math.max(0.11, (maxY - neckY) * 0.84);
  const ff = opts.faceFrame ?? measureHeadFrame(mesh, landmarks, opts.subTags);

  const eyeY = ff.eyeY;
  const noseTipY = ff.noseTipY;
  const mouthY = ff.mouthY;
  const cheekY = eyeY - (eyeY - mouthY) * 0.44;
  const earY = ff.earCenterY;
  const faceFrontZ = ff.eyeFrontZ;
  const eyeSpaceX = ff.eyeSpacingX;
  const browY = ff.browY;

  const regIds = mesh.regionIds;
  const subTags = opts.subTags;

  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const x = pos[o];
    const y = pos[o + 1];
    const z = pos[o + 2];
    const absX = Math.abs(x);

    const nx = nrm[o];
    const ny = nrm[o + 1];
    const nz = nrm[o + 2];

    const br = overrideLinear ? overrideLinear[0] : baseColors ? baseColors[o] : fb[0];
    const bg = overrideLinear ? overrideLinear[1] : baseColors ? baseColors[o + 1] : fb[1];
    const bb = overrideLinear ? overrideLinear[2] : baseColors ? baseColors[o + 2] : fb[2];
    const lum = Math.max(0.08, br * 0.299 + bg * 0.587 + bb * 0.114);

    const toneScale = clamp(Math.pow(lum / 0.45, 0.35), 0.58, 1.18);

    // 1. Curvature-driven subsurface bounce AO
    const k = clamp(curv[i], -1, 1);
    const concave = k < 0 ? -k : 0;
    const convex = k > 0 ? k : 0;

    const aoR = 1.0 - concave * 0.145;
    const aoG = 1.0 - concave * 0.245;
    const aoB = 1.0 - concave * 0.295;
    const ridgeLift = convex * 0.052;

    // 2. Subtle regional temperature variation
    const reg = regIds && i < regIds.length ? regIds[i] : -1;
    const chestProx = Math.exp(-Math.pow((y - chestY) / (0.14 * H), 2));
    const pelvisProx = Math.exp(-Math.pow((y - pelvisY) / (0.16 * H), 2));
    const upperFrontWarm =
      smoothstep(-0.2, 0.85, nz) * (0.58 * chestProx + 0.22 * pelvisProx);
    const limbCool = reg === 6 || reg === 7 || reg === 9 || reg === 10 ? 0.34 : 0.0;

    // 3. Vascular & flush warmth
    let vascular = 0.0;
    let roseShift = 0.0;
    let shadowDepth = 0.0;
    let oralShade = 0.0;

    if (y > neckY - 0.03 * H) {
      const frontMask = smoothstep(-0.15, 0.55, nz);
      const latMask = 1.0 - smoothstep(0.055 * H, 0.11 * H, absX);

      const cheek =
        gauss3(
          absX - eyeSpaceX * 1.18,
          y - cheekY,
          z - (ff.eyeFrontZ - headH * 0.03),
          headH * 0.13,
          headH * 0.095,
          headH * 0.18
        ) * frontMask;
      vascular += cheek * 0.34;
      roseShift += cheek * 0.17;

      const nose =
        gauss3(
          absX,
          y - noseTipY,
          z - ff.noseTipZ,
          headH * 0.068,
          headH * 0.056,
          headH * 0.14
        ) * frontMask;
      vascular += nose * 0.34;
      roseShift += nose * 0.12;

      // Bilateral nostril pocket depth & subtle alar wing crease shadow beneath nose tip
      const nostrilCavShade =
        Math.exp(-Math.pow((absX - headH * 0.032) / (headH * 0.015), 2)) *
        Math.exp(-Math.pow((y - (ff.noseBaseY + headH * 0.008)) / (headH * 0.015), 2)) *
        (1.0 - smoothstep(ff.noseTipZ - headH * 0.030, ff.noseTipZ - headH * 0.006, z)) *
        smoothstep(-0.30, 0.55, nz);
      const alarCreaseShade =
        Math.exp(-Math.pow((absX - headH * 0.062) / (headH * 0.014), 2)) *
        Math.exp(-Math.pow((y - (ff.noseBaseY + headH * 0.014)) / (headH * 0.022), 2)) *
        frontMask;
      shadowDepth += nostrilCavShade * 0.52 + alarCreaseShade * 0.14;

      // Cupid's-bow aligned lip vermilion + parting crease + dark open oral cavity (centered on mouthY ~0.248)
      const openAmt = clamp(opts.mouthOpen ?? 0, 0, 1);
      const lipSeamY = mouthY - headH * 0.002;
      const jawDropY = openAmt * headH * 0.085;
      const openCenterY = lipSeamY - jawDropY * 0.42;
      const mouthLatT = Math.min(1, absX / (headH * 0.115));
      const lipBowOffset =
        headH * 0.010 * Math.exp(-Math.pow((absX - headH * 0.030) / (headH * 0.020), 2)) -
        headH * 0.005 * Math.exp(-Math.pow(absX / (headH * 0.018), 2));
      const lipEnvH = headH * ((0.034 - 0.016 * mouthLatT * mouthLatT) + 0.044 * openAmt);
      const mouthMask =
        gauss3(
          absX,
          y - (lipSeamY - jawDropY * 0.32 + lipBowOffset * (y > openCenterY ? 0.8 : 0.0)),
          z - (faceFrontZ + headH * 0.05),
          headH * 0.114,
          Math.max(headH * 0.016, lipEnvH),
          headH * 0.12
        ) * smoothstep(0.18, 0.72, nz);
      const lipParting =
        Math.exp(-Math.pow((y - openCenterY) / (headH * (0.0085 + 0.018 * openAmt)), 2)) *
        Math.exp(-Math.pow(absX / (headH * 0.110), 2.2)) *
        smoothstep(0.16, 0.68, nz);
      const oralCavityShade =
        openAmt > 0.01
          ? Math.exp(-Math.pow((y - (lipSeamY - jawDropY * 0.18)) / (headH * (0.022 + 0.042 * openAmt)), 2)) *
            Math.exp(-Math.pow(absX / (headH * 0.095), 2)) *
            (1.0 - smoothstep(faceFrontZ + headH * 0.012, faceFrontZ + headH * 0.078, z)) *
            smoothstep(0.05, 0.60, nz) *
            smoothstep(0.02, 0.30, openAmt)
          : 0.0;
      const lipCorner =
        Math.exp(-Math.pow((absX - headH * 0.106) / (headH * 0.020), 2)) *
        Math.exp(-Math.pow((y - openCenterY) / (headH * 0.018), 2)) *
        smoothstep(0.15, 0.65, nz);
      const underLipShade =
        Math.exp(-Math.pow((y - (lipSeamY - jawDropY - headH * 0.046)) / (headH * 0.020), 2)) *
        Math.exp(-Math.pow(absX / (headH * 0.076), 2)) *
        smoothstep(0.18, 0.72, nz);
      const philtrumShadow =
        Math.exp(-Math.pow(absX / (headH * 0.022), 2)) *
        Math.exp(-Math.pow((y - (lipSeamY + headH * 0.088)) / (headH * 0.032), 2)) *
        smoothstep(0.22, 0.75, nz);

      const st = subTags && i < subTags.length ? subTags[i] : 0;
      const isOralBag = st === 24;
      roseShift += (isOralBag ? 0.76 : mouthMask * 0.88 * (1.0 - oralCavityShade * 0.85));
      oralShade = isOralBag
        ? 0.56 + 0.42 * (1.0 - smoothstep(faceFrontZ - headH * 0.012, faceFrontZ + headH * 0.072, z))
        : oralCavityShade;
      shadowDepth +=
        (isOralBag ? 0.46 : mouthMask * 0.14) +
        lipParting * (0.44 * (1.0 - openAmt * 0.65)) +
        lipCorner * 0.34 +
        underLipShade * 0.22 +
        philtrumShadow * 0.07;

      // Deep realistic orbital socket & delicate upper almond lash-line depth
      const eyeSocket =
        gauss3(
          absX - eyeSpaceX,
          y - (eyeY + headH * 0.010),
          z - ff.eyeFrontZ,
          headH * 0.112,
          headH * 0.074,
          headH * 0.16
        ) * frontMask;
      shadowDepth += eyeSocket * 0.28;
      vascular += eyeSocket * 0.08;

      // Soft under-brow shadow supporting the sculpted 3D eyebrow ribbons
      const browArchY =
        browY +
        headH * 0.012 * Math.exp(-Math.pow((absX - eyeSpaceX * 1.12) / (headH * 0.058), 2));
      const browTone =
        gauss2(y - browArchY, z - ff.foreheadFrontZ, headH * 0.018, headH * 0.10) *
        smoothstep(headH * 0.045, headH * 0.072, absX) *
        (1.0 - smoothstep(eyeSpaceX + headH * 0.105, eyeSpaceX + headH * 0.145, absX)) *
        frontMask;
      shadowDepth += browTone * 0.20;

      // Crisp sub-cheek contour separating cheekbones from jawline
      const subCheek =
        gauss3(
          absX - eyeSpaceX * 1.55,
          y - (mouthY + headH * 0.04),
          z - (ff.eyeFrontZ - headH * 0.16),
          headH * 0.105,
          headH * 0.085,
          headH * 0.16
        ) * smoothstep(-0.20, 0.55, nz);
      shadowDepth += subCheek * 0.12;

      const earSide =
        smoothstep(0.55, 0.92, Math.abs(nx)) *
        smoothstep(headH * 0.28, headH * 0.40, absX);
      const earBand = gauss2(
        y - earY,
        z - ff.earCenterZ,
        headH * 0.14,
        headH * 0.14
      );
      vascular += earSide * earBand * 0.44;

      const forehead =
        smoothstep(eyeY + headH * 0.06, eyeY + headH * 0.22, y) *
        latMask *
        frontMask;
      vascular -= forehead * 0.08;

      // Soft submandibular shadow tucked strictly beneath the jawline (never a hard collar line across neck)
      const subJawShade =
        smoothstep(-0.22, -0.78, ny) *
        Math.exp(-Math.pow((y - (ff.yChin - headH * 0.02)) / (headH * 0.11), 2)) *
        smoothstep(-0.25, 0.65, nz);
      shadowDepth += subJawShade * 0.16;
      vascular += subJawShade * 0.08;
    }

    const addJointWarmth = (
      pt: [number, number, number] | undefined,
      rx: number,
      ry: number,
      weight: number
    ) => {
      if (!pt) return;
      const w = gauss3(x - pt[0], y - pt[1], z - pt[2], rx, ry, rx * 1.15);
      vascular += w * weight;
      shadowDepth += w * weight * 0.18;
    };

    addJointWarmth(shoulderL, 0.055 * H, 0.048 * H, 0.16);
    addJointWarmth(shoulderR, 0.055 * H, 0.048 * H, 0.16);
    addJointWarmth(elbowL, 0.038 * H, 0.045 * H, 0.30);
    addJointWarmth(elbowR, 0.038 * H, 0.045 * H, 0.30);
    addJointWarmth(handL, 0.052 * H, 0.062 * H, 0.36);
    addJointWarmth(handR, 0.052 * H, 0.062 * H, 0.36);
    addJointWarmth(kneeL, 0.048 * H, 0.055 * H, 0.28);
    addJointWarmth(kneeR, 0.048 * H, 0.055 * H, 0.28);
    addJointWarmth(ankleL, 0.036 * H, 0.038 * H, 0.24);
    addJointWarmth(ankleR, 0.036 * H, 0.038 * H, 0.24);
    addJointWarmth(footL, 0.048 * H, 0.040 * H, 0.34);
    addJointWarmth(footR, 0.048 * H, 0.040 * H, 0.34);

    if (y > chestY - 0.09 * H && y < chestY + 0.08 * H && nz > 0.15) {
      const bustZone =
        smoothstep(0.15, 0.80, nz) *
        Math.exp(-Math.pow((y - chestY) / (0.068 * H), 2));
      vascular += bustZone * 0.14;
    }

    const vW = clamp(vascular + upperFrontWarm * 0.12 - limbCool * 0.09, -0.09, 0.56);
    const rW = clamp(roseShift, 0, 0.85);
    const sD = clamp(shadowDepth, 0, 0.56);

    let cr = br * (aoR + ridgeLift);
    let cg = bg * (aoG + ridgeLift * 0.88);
    let cb = bb * (aoB + ridgeLift * 0.72);

    // Profile-calibrated vascular tinting
    if (vW >= 0) {
      const vShiftR = (profile.blush[0] / 255) * 1.4 * toneScale;
      const vShiftG = (profile.blush[1] / 255) * 1.4 * toneScale;
      const vShiftB = (profile.blush[2] / 255) * 1.4 * toneScale;
      const vTintR = Math.min(1, Math.max(0, br * 1.08 + vShiftR));
      const vTintG = Math.min(1, Math.max(0, bg * 0.90 + vShiftG));
      const vTintB = Math.min(1, Math.max(0, bb * 0.88 + vShiftB));
      cr = mixFloat(cr, vTintR, vW * 0.48);
      cg = mixFloat(cg, vTintG, vW * 0.48);
      cb = mixFloat(cb, vTintB, vW * 0.48);
    } else {
      const cAmt = -vW;
      cr *= 1.0 - cAmt * 0.14;
      cg *= 1.0 - cAmt * 0.03;
      cb *= 1.0 + cAmt * 0.12;
    }

    if (rW > 0.001) {
      const lipShiftR = (profile.sss[0] / 255) * 2.0 * toneScale;
      const lipShiftG = (profile.sss[1] / 255) * 2.0 * toneScale;
      const lipShiftB = (profile.sss[2] / 255) * 2.0 * toneScale;
      const lipR = clamp(br * 0.96 + 0.06 + lipShiftR, 0, 1);
      const lipG = clamp(bg * 0.62 + lipShiftG, 0, 1);
      const lipB = clamp(bb * 0.64 + lipShiftB, 0, 1);
      cr = mixFloat(cr, lipR, rW * 0.52);
      cg = mixFloat(cg, lipG, rW * 0.52);
      cb = mixFloat(cb, lipB, rW * 0.52);
    }

    if (sD > 0.001) {
      cr *= 1.0 - sD * 0.42;
      cg *= 1.0 - sD * 0.58;
      cb *= 1.0 - sD * 0.62;
    }

    if (oralShade > 0.001) {
      const stOral = subTags && i < subTags.length ? subTags[i] : 0;
      const rDark = stOral === 24 ? 0.84 : 0.74;
      const gbDark = stOral === 24 ? 0.92 : 0.88;
      cr *= 1.0 - oralShade * rDark;
      cg *= 1.0 - oralShade * gbDark;
      cb *= 1.0 - oralShade * gbDark;
    }

    out[o] = clamp(cr, 0, 1);
    out[o + 1] = clamp(cg, 0, 1);
    out[o + 2] = clamp(cb, 0, 1);
  }

  if (opts.nostrilShade && opts.nostrilShade > 0.01) {
    applyNostrilShadeVertexColors(mesh, out, landmarks, opts.nostrilShade, opts.subTags, ff);
  }

  return out;
}

// =========================================================================
// 5. TRIPLANAR SHADER EXTENSION WITH PROFILE-AWARE SSS & MICRO-DETAIL
// =========================================================================

export function applyTriplanarSkinShader(
  material: THREE.MeshPhysicalMaterial,
  skinTextures: ProceduralSkinTextureSet,
  options?: {
    normalStrength?: number;
    tileScale?: number;
    characterHeight?: number;
    diffuseStrength?: number;
  }
): void {
  const params = skinTextures.params ?? DEFAULT_SKIN_PBR_PARAMS;
  const normalStrength =
    options?.normalStrength ??
    clamp(0.14 + params.normalStrength * 0.22, 0.08, 0.95);
  const tileScale =
    options?.tileScale ??
    SKIN_MATERIAL_DEFAULTS.triplanarTileScale * (0.65 + params.repeat * 0.35);
  const characterHeight = options?.characterHeight ?? 1.72;
  const diffuseStrength = options?.diffuseStrength ?? params.diffuseStrength;
  const profile = skinTextures.profile ?? SKIN_PROFILES.human;

  material.customProgramCacheKey = () =>
    `rpgforge-skin-triplanar-v4-${profile.id}-${normalStrength.toFixed(2)}-${tileScale.toFixed(1)}-${diffuseStrength.toFixed(2)}-${characterHeight.toFixed(2)}`;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSkinMicroMap = { value: skinTextures.microMap };
    shader.uniforms.uSkinTileScale = { value: tileScale };
    shader.uniforms.uSkinNormalStrength = { value: normalStrength };
    shader.uniforms.uSkinDiffuseStrength = { value: diffuseStrength };
    shader.uniforms.uSkinHeight = { value: characterHeight };
    shader.uniforms.uSkinSssTone = {
      value: new THREE.Vector3(profile.sssTone[0], profile.sssTone[1], profile.sssTone[2]),
    };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vSkinObjPos;
varying vec3 vSkinObjNrm;
varying vec3 vSkinBasisX;
varying vec3 vSkinBasisY;
varying vec3 vSkinBasisZ;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vSkinObjPos = position;
vSkinObjNrm = normalize(normal);
vSkinBasisX = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));
vSkinBasisY = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
vSkinBasisZ = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uSkinMicroMap;
uniform float uSkinTileScale;
uniform float uSkinNormalStrength;
uniform float uSkinDiffuseStrength;
uniform float uSkinHeight;
uniform vec3 uSkinSssTone;
varying vec3 vSkinObjPos;
varying vec3 vSkinObjNrm;
varying vec3 vSkinBasisX;
varying vec3 vSkinBasisY;
varying vec3 vSkinBasisZ;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
vec3 skinBlend = pow(abs(normalize(vSkinObjNrm)), vec3(4.0));
skinBlend /= max(skinBlend.x + skinBlend.y + skinBlend.z, 1e-4);
vec3 skinP = vSkinObjPos * uSkinTileScale;
vec4 skinTx = texture2D(uSkinMicroMap, skinP.zy);
vec4 skinTy = texture2D(uSkinMicroMap, skinP.xz);
vec4 skinTz = texture2D(uSkinMicroMap, skinP.xy);
vec4 skinSample = skinTx * skinBlend.x + skinTy * skinBlend.y + skinTz * skinBlend.z;

float yNorm = clamp(vSkinObjPos.y / max(uSkinHeight, 1.4), 0.0, 1.15);
float microRough = skinSample.a;

// Regional sebum / lipid specularity (T-zone & lips smoother; elbows/knees rougher)
float tZone = exp(-pow(vSkinObjPos.x / 0.038, 2.0)) * smoothstep(0.85, 0.89, yNorm) * (1.0 - smoothstep(0.97, 1.02, yNorm)) * smoothstep(0.01, 0.04, vSkinObjPos.z);
float lipsZone = exp(-pow(vSkinObjPos.x / 0.022, 2.0)) * exp(-pow((yNorm - 0.880) / 0.018, 2.0)) * smoothstep(0.02, 0.05, vSkinObjPos.z);
float dryJoints =
  smoothstep(0.24, 0.28, yNorm) * (1.0 - smoothstep(0.32, 0.36, yNorm)) * smoothstep(0.01, 0.04, vSkinObjPos.z) * 0.12 +
  smoothstep(0.50, 0.54, yNorm) * (1.0 - smoothstep(0.60, 0.64, yNorm)) * smoothstep(-0.01, -0.04, vSkinObjPos.z) * 0.14;

float roughBase = microRough - tZone * 0.14 - lipsZone * 0.20 + dryJoints;
roughnessFactor = clamp(roughBase, 0.24, 0.82);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
vec2 sNX = skinTx.rg * 2.0 - 1.0;
vec2 sNY = skinTy.rg * 2.0 - 1.0;
vec2 sNZ = skinTz.rg * 2.0 - 1.0;
vec3 sDeltaObj =
  vec3(0.0, sNX.y, sNX.x) * skinBlend.x +
  vec3(sNY.x, 0.0, sNY.y) * skinBlend.y +
  vec3(sNZ.x, sNZ.y, 0.0) * skinBlend.z;
vec3 sDeltaView =
  vSkinBasisX * sDeltaObj.x +
  vSkinBasisY * sDeltaObj.y +
  vSkinBasisZ * sDeltaObj.z;
normal = normalize(normal + sDeltaView * uSkinNormalStrength);

// Subtle triplanar micro-AO & crevice modulation controlled by Diffuse Detail Strength
float microAo = mix(1.0, skinSample.b, 0.18 + uSkinDiffuseStrength * 0.55);
diffuseColor.rgb *= microAo;

// Suppress artificial SSS glow & specular clearcoat deep inside the oral mouthbag cavity
float vOralLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
float vOralPos = (1.0 - smoothstep(0.024, 0.036, abs(vSkinObjPos.x))) * smoothstep(0.860, 0.880, yNorm) * (1.0 - smoothstep(0.916, 0.934, yNorm)) * (1.0 - smoothstep(0.058, 0.078, vSkinObjPos.z));
float oralCavMask = (1.0 - smoothstep(0.022, 0.068, vOralLuma)) * vOralPos;

// Epidermal Subsurface Scattering (SSS) & profile-aware grazing blood-flow rim
vec3 vSkinViewDir = normalize( - vViewPosition );
float vSkinNdotV = max( 0.0, dot( normal, vSkinViewDir ) );
float vSkinSssFringe = pow( 1.0 - vSkinNdotV, 3.2 ) * ( 1.0 - oralCavMask );
diffuseColor.rgb += uSkinSssTone * vSkinSssFringe * ( 1.0 - metalnessFactor );`
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
material.roughness = mix( material.roughness, 0.96, oralCavMask );
#ifdef USE_CLEARCOAT
material.clearcoat *= ( 1.0 - oralCavMask * 0.95 );
#endif
#ifdef USE_SHEEN
material.sheenColor *= ( 1.0 - oralCavMask * 0.95 );
#endif`
      );
  };
}

// =========================================================================
// 6. EXPORT HELPERS
// =========================================================================

export function downloadSkinMapPng(
  canvas: HTMLCanvasElement,
  filename = 'skin_map.png'
): void {
  const url = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
