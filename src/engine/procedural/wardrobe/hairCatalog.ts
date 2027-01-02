export type HairStyleGroup = 'male' | 'female';

export type HairMotionProfile =
  | 'rigid'
  | 'short'
  | 'bob'
  | 'tail'
  | 'twin'
  | 'long'
  | 'braid'
  | 'curly';

export type ProceduralHairStyleId =
  | 'bald'
  // Existing IDs preserved verbatim for backwards compatibility (Mazat normalizeHair rule)
  | 'short-crop'
  | 'side-part'
  | 'bob-waves'
  | 'ponytail'
  | 'long-flowing'
  // Male catalog (20 additional = 22 male total)
  | 'm-buzz-cut'
  | 'm-crew-cut'
  | 'm-ivy-league'
  | 'm-textured-fringe'
  | 'm-curtain-bangs'
  | 'm-slick-back'
  | 'm-pompadour'
  | 'm-quiff'
  | 'm-spiky-anime'
  | 'm-messy-shag'
  | 'm-undercut-sweep'
  | 'm-faux-hawk'
  | 'm-mullet'
  | 'm-wolf-cut'
  | 'm-man-bun'
  | 'm-samurai-topknot'
  | 'm-warrior-braid'
  | 'm-dreadlocks'
  | 'm-afro-coils'
  | 'm-prince-long'
  // Female catalog (19 additional = 22 female total)
  | 'f-pixie-cut'
  | 'f-french-bob'
  | 'f-lob-straight'
  | 'f-hime-cut'
  | 'f-layered-wolf'
  | 'f-low-ponytail'
  | 'f-side-ponytail'
  | 'f-high-twintails'
  | 'f-low-twintails'
  | 'f-drill-curls'
  | 'f-single-braid'
  | 'f-twin-braids'
  | 'f-side-braid'
  | 'f-half-up'
  | 'f-messy-bun'
  | 'f-double-buns'
  | 'f-wavy-mermaid'
  | 'f-afro-puff'
  | 'f-box-braids';

export interface HairStyleOption {
  id: ProceduralHairStyleId;
  label: string;
  group: HairStyleGroup | 'none';
  motionProfile: HairMotionProfile;
  roughness: number;
  anisotropy: number;
  sheen: number;
  clearcoat: number;
  /** Default scalp dome thickness in metres (lower for buzz/tied, fuller for waves/volume). */
  scalpThickness: number;
  /** Optional custom hairline elevation shifts (metres). */
  frontLineShift?: number;
  sideLineShift?: number;
  napeLineShift?: number;
  /** True for undercut/fade styles with thinner shaved lower sides. */
  isFade?: boolean;
}

/**
 * Full procedural hair catalog:
 * - 1 bald option
 * - 22 distinct Male styles (including preserved `short-crop`, `side-part`)
 * - 22 distinct Female styles (including preserved `bob-waves`, `ponytail`, `long-flowing`)
 *
 * All IDs are stable; legacy IDs are preserved for project backwards compatibility.
 */
export const PROCEDURAL_HAIR_STYLES: readonly HairStyleOption[] = [
  {
    id: 'bald',
    label: 'None / Bald',
    group: 'none',
    motionProfile: 'rigid',
    roughness: 0.5,
    anisotropy: 0,
    sheen: 0,
    clearcoat: 0,
    scalpThickness: 0,
  },

  // --- MALE STYLES (22) ---
  {
    id: 'short-crop',
    label: 'Short Crop',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.46,
    anisotropy: 0.64,
    sheen: 0.34,
    clearcoat: 0.14,
    scalpThickness: 0.0068,
  },
  {
    id: 'side-part',
    label: 'Side Part',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.40,
    anisotropy: 0.72,
    sheen: 0.36,
    clearcoat: 0.20,
    scalpThickness: 0.0080,
  },
  {
    id: 'm-buzz-cut',
    label: 'Buzz Cut',
    group: 'male',
    motionProfile: 'rigid',
    roughness: 0.66,
    anisotropy: 0.52,
    sheen: 0.26,
    clearcoat: 0.06,
    scalpThickness: 0.0030,
    isFade: true,
  },
  {
    id: 'm-crew-cut',
    label: 'Crew Cut',
    group: 'male',
    motionProfile: 'rigid',
    roughness: 0.54,
    anisotropy: 0.60,
    sheen: 0.30,
    clearcoat: 0.10,
    scalpThickness: 0.0048,
    isFade: true,
  },
  {
    id: 'm-ivy-league',
    label: 'Ivy League',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.42,
    anisotropy: 0.70,
    sheen: 0.34,
    clearcoat: 0.18,
    scalpThickness: 0.0062,
  },
  {
    id: 'm-textured-fringe',
    label: 'Textured Fringe',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.46,
    anisotropy: 0.66,
    sheen: 0.36,
    clearcoat: 0.14,
    scalpThickness: 0.0076,
    frontLineShift: -0.006,
  },
  {
    id: 'm-curtain-bangs',
    label: 'Curtain Bangs',
    group: 'male',
    motionProfile: 'bob',
    roughness: 0.42,
    anisotropy: 0.72,
    sheen: 0.38,
    clearcoat: 0.18,
    scalpThickness: 0.0080,
  },
  {
    id: 'm-slick-back',
    label: 'Slick Back',
    group: 'male',
    motionProfile: 'rigid',
    roughness: 0.30,
    anisotropy: 0.80,
    sheen: 0.32,
    clearcoat: 0.34,
    scalpThickness: 0.0056,
    frontLineShift: 0.005,
  },
  {
    id: 'm-pompadour',
    label: 'Pompadour',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.34,
    anisotropy: 0.76,
    sheen: 0.34,
    clearcoat: 0.28,
    scalpThickness: 0.0060,
    isFade: true,
    frontLineShift: 0.004,
  },
  {
    id: 'm-quiff',
    label: 'Modern Quiff',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.42,
    anisotropy: 0.68,
    sheen: 0.34,
    clearcoat: 0.18,
    scalpThickness: 0.0064,
    isFade: true,
  },
  {
    id: 'm-spiky-anime',
    label: 'Spiky Anime',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.42,
    anisotropy: 0.74,
    sheen: 0.42,
    clearcoat: 0.20,
    scalpThickness: 0.0082,
    frontLineShift: -0.004,
  },
  {
    id: 'm-messy-shag',
    label: 'Messy Shag',
    group: 'male',
    motionProfile: 'bob',
    roughness: 0.48,
    anisotropy: 0.66,
    sheen: 0.38,
    clearcoat: 0.12,
    scalpThickness: 0.0084,
    napeLineShift: -0.010,
  },
  {
    id: 'm-undercut-sweep',
    label: 'Undercut Sweep',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.38,
    anisotropy: 0.74,
    sheen: 0.36,
    clearcoat: 0.22,
    scalpThickness: 0.0042,
    isFade: true,
  },
  {
    id: 'm-faux-hawk',
    label: 'Faux Hawk',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.44,
    anisotropy: 0.68,
    sheen: 0.36,
    clearcoat: 0.16,
    scalpThickness: 0.0045,
    isFade: true,
  },
  {
    id: 'm-mullet',
    label: 'Modern Mullet',
    group: 'male',
    motionProfile: 'bob',
    roughness: 0.46,
    anisotropy: 0.68,
    sheen: 0.38,
    clearcoat: 0.14,
    scalpThickness: 0.0074,
    napeLineShift: -0.014,
  },
  {
    id: 'm-wolf-cut',
    label: 'Wolf Cut',
    group: 'male',
    motionProfile: 'bob',
    roughness: 0.45,
    anisotropy: 0.70,
    sheen: 0.40,
    clearcoat: 0.15,
    scalpThickness: 0.0084,
    napeLineShift: -0.012,
  },
  {
    id: 'm-man-bun',
    label: 'Man Bun',
    group: 'male',
    motionProfile: 'short',
    roughness: 0.40,
    anisotropy: 0.74,
    sheen: 0.34,
    clearcoat: 0.18,
    scalpThickness: 0.0046,
    frontLineShift: 0.004,
  },
  {
    id: 'm-samurai-topknot',
    label: 'Samurai Topknot',
    group: 'male',
    motionProfile: 'tail',
    roughness: 0.36,
    anisotropy: 0.78,
    sheen: 0.36,
    clearcoat: 0.24,
    scalpThickness: 0.0044,
    frontLineShift: 0.004,
  },
  {
    id: 'm-warrior-braid',
    label: 'Warrior Braid',
    group: 'male',
    motionProfile: 'braid',
    roughness: 0.44,
    anisotropy: 0.68,
    sheen: 0.36,
    clearcoat: 0.16,
    scalpThickness: 0.0048,
    isFade: true,
  },
  {
    id: 'm-dreadlocks',
    label: 'Dreadlocks',
    group: 'male',
    motionProfile: 'braid',
    roughness: 0.66,
    anisotropy: 0.54,
    sheen: 0.32,
    clearcoat: 0.06,
    scalpThickness: 0.0076,
  },
  {
    id: 'm-afro-coils',
    label: 'Afro Coils',
    group: 'male',
    motionProfile: 'curly',
    roughness: 0.78,
    anisotropy: 0.52,
    sheen: 0.36,
    clearcoat: 0.04,
    scalpThickness: 0.0110,
  },
  {
    id: 'm-prince-long',
    label: 'Prince Long',
    group: 'male',
    motionProfile: 'long',
    roughness: 0.38,
    anisotropy: 0.76,
    sheen: 0.40,
    clearcoat: 0.20,
    scalpThickness: 0.0080,
  },

  // --- FEMALE STYLES (22) ---
  {
    id: 'bob-waves',
    label: 'Bob Waves',
    group: 'female',
    motionProfile: 'bob',
    roughness: 0.42,
    anisotropy: 0.72,
    sheen: 0.40,
    clearcoat: 0.18,
    scalpThickness: 0.0086,
  },
  {
    id: 'ponytail',
    label: 'High Ponytail',
    group: 'female',
    motionProfile: 'tail',
    roughness: 0.38,
    anisotropy: 0.76,
    sheen: 0.42,
    clearcoat: 0.22,
    scalpThickness: 0.0042,
  },
  {
    id: 'long-flowing',
    label: 'Long Flowing',
    group: 'female',
    motionProfile: 'long',
    roughness: 0.40,
    anisotropy: 0.74,
    sheen: 0.42,
    clearcoat: 0.20,
    scalpThickness: 0.0080,
  },
  {
    id: 'f-pixie-cut',
    label: 'Pixie Cut',
    group: 'female',
    motionProfile: 'short',
    roughness: 0.42,
    anisotropy: 0.70,
    sheen: 0.38,
    clearcoat: 0.16,
    scalpThickness: 0.0070,
    frontLineShift: -0.004,
  },
  {
    id: 'f-french-bob',
    label: 'French Bob',
    group: 'female',
    motionProfile: 'bob',
    roughness: 0.38,
    anisotropy: 0.76,
    sheen: 0.40,
    clearcoat: 0.20,
    scalpThickness: 0.0084,
    frontLineShift: -0.008,
  },
  {
    id: 'f-lob-straight',
    label: 'Long Bob (Lob)',
    group: 'female',
    motionProfile: 'bob',
    roughness: 0.34,
    anisotropy: 0.80,
    sheen: 0.42,
    clearcoat: 0.24,
    scalpThickness: 0.0080,
  },
  {
    id: 'f-hime-cut',
    label: 'Hime Cut',
    group: 'female',
    motionProfile: 'long',
    roughness: 0.32,
    anisotropy: 0.82,
    sheen: 0.44,
    clearcoat: 0.26,
    scalpThickness: 0.0082,
    frontLineShift: -0.008,
  },
  {
    id: 'f-layered-wolf',
    label: 'Layered Wolf',
    group: 'female',
    motionProfile: 'long',
    roughness: 0.44,
    anisotropy: 0.70,
    sheen: 0.40,
    clearcoat: 0.16,
    scalpThickness: 0.0086,
  },
  {
    id: 'f-low-ponytail',
    label: 'Low Ponytail',
    group: 'female',
    motionProfile: 'tail',
    roughness: 0.38,
    anisotropy: 0.76,
    sheen: 0.40,
    clearcoat: 0.20,
    scalpThickness: 0.0050,
  },
  {
    id: 'f-side-ponytail',
    label: 'Side Ponytail',
    group: 'female',
    motionProfile: 'tail',
    roughness: 0.38,
    anisotropy: 0.76,
    sheen: 0.42,
    clearcoat: 0.22,
    scalpThickness: 0.0054,
  },
  {
    id: 'f-high-twintails',
    label: 'High Twintails',
    group: 'female',
    motionProfile: 'twin',
    roughness: 0.36,
    anisotropy: 0.78,
    sheen: 0.44,
    clearcoat: 0.24,
    scalpThickness: 0.0052,
    frontLineShift: -0.006,
  },
  {
    id: 'f-low-twintails',
    label: 'Low Twintails',
    group: 'female',
    motionProfile: 'twin',
    roughness: 0.38,
    anisotropy: 0.76,
    sheen: 0.42,
    clearcoat: 0.22,
    scalpThickness: 0.0058,
  },
  {
    id: 'f-drill-curls',
    label: 'Drill Curls',
    group: 'female',
    motionProfile: 'twin',
    roughness: 0.36,
    anisotropy: 0.80,
    sheen: 0.46,
    clearcoat: 0.24,
    scalpThickness: 0.0060,
  },
  {
    id: 'f-single-braid',
    label: 'Single Braid',
    group: 'female',
    motionProfile: 'braid',
    roughness: 0.42,
    anisotropy: 0.72,
    sheen: 0.38,
    clearcoat: 0.18,
    scalpThickness: 0.0060,
  },
  {
    id: 'f-twin-braids',
    label: 'Twin Braids',
    group: 'female',
    motionProfile: 'braid',
    roughness: 0.42,
    anisotropy: 0.72,
    sheen: 0.38,
    clearcoat: 0.18,
    scalpThickness: 0.0064,
  },
  {
    id: 'f-side-braid',
    label: 'Side Braid',
    group: 'female',
    motionProfile: 'braid',
    roughness: 0.42,
    anisotropy: 0.72,
    sheen: 0.40,
    clearcoat: 0.18,
    scalpThickness: 0.0068,
  },
  {
    id: 'f-half-up',
    label: 'Half-Up Waves',
    group: 'female',
    motionProfile: 'long',
    roughness: 0.38,
    anisotropy: 0.76,
    sheen: 0.44,
    clearcoat: 0.22,
    scalpThickness: 0.0074,
  },
  {
    id: 'f-messy-bun',
    label: 'Messy Bun',
    group: 'female',
    motionProfile: 'short',
    roughness: 0.44,
    anisotropy: 0.68,
    sheen: 0.38,
    clearcoat: 0.16,
    scalpThickness: 0.0064,
  },
  {
    id: 'f-double-buns',
    label: 'Double Buns',
    group: 'female',
    motionProfile: 'short',
    roughness: 0.40,
    anisotropy: 0.74,
    sheen: 0.42,
    clearcoat: 0.20,
    scalpThickness: 0.0060,
  },
  {
    id: 'f-wavy-mermaid',
    label: 'Wavy Mermaid',
    group: 'female',
    motionProfile: 'long',
    roughness: 0.38,
    anisotropy: 0.76,
    sheen: 0.46,
    clearcoat: 0.22,
    scalpThickness: 0.0086,
  },
  {
    id: 'f-afro-puff',
    label: 'Afro Puff',
    group: 'female',
    motionProfile: 'curly',
    roughness: 0.76,
    anisotropy: 0.54,
    sheen: 0.40,
    clearcoat: 0.05,
    scalpThickness: 0.0108,
  },
  {
    id: 'f-box-braids',
    label: 'Box Braids',
    group: 'female',
    motionProfile: 'braid',
    roughness: 0.56,
    anisotropy: 0.62,
    sheen: 0.36,
    clearcoat: 0.10,
    scalpThickness: 0.0074,
  },
] as const;

const HAIR_STYLE_BY_ID = new Map<ProceduralHairStyleId, HairStyleOption>(
  PROCEDURAL_HAIR_STYLES.map((s) => [s.id, s])
);

export function getHairStyleOption(styleId: ProceduralHairStyleId): HairStyleOption {
  return HAIR_STYLE_BY_ID.get(styleId) ?? PROCEDURAL_HAIR_STYLES[0];
}

export function getHairStylesForGroup(
  filter: 'all' | HairStyleGroup
): readonly HairStyleOption[] {
  if (filter === 'all') return PROCEDURAL_HAIR_STYLES.filter((s) => s.id !== 'bald');
  return PROCEDURAL_HAIR_STYLES.filter((s) => s.group === filter);
}

/**
 * Migration-safe hair ID normalizer (mirrors Mazat's `normalizeHair` rule).
 * Preserves all valid IDs and safely falls back to `'short-crop'` / `'long-flowing'`
 * or `'bald'` for unknown legacy strings.
 */
export function normalizeHairStyleId(
  raw: string | undefined,
  fallback: ProceduralHairStyleId = 'bald'
): ProceduralHairStyleId {
  if (!raw) return fallback;
  if (HAIR_STYLE_BY_ID.has(raw as ProceduralHairStyleId)) {
    return raw as ProceduralHairStyleId;
  }
  const key = raw.toLowerCase();
  if (key.includes('twintail') || key.includes('pigtail')) return 'f-high-twintails';
  if (key.includes('hime')) return 'f-hime-cut';
  if (key.includes('wolf')) return 'f-layered-wolf';
  if (key.includes('pixie')) return 'f-pixie-cut';
  if (key.includes('braid')) return 'f-single-braid';
  if (key.includes('bun')) return 'f-messy-bun';
  if (key.includes('pony')) return 'ponytail';
  if (key.includes('bob')) return 'bob-waves';
  if (key.includes('long')) return 'long-flowing';
  if (key.includes('part')) return 'side-part';
  if (key.includes('short') || key.includes('crop')) return 'short-crop';
  return fallback;
}
