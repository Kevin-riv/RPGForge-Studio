import { clamp } from '../../geometry/math';

/**
 * Semantic vertex sub-tags stored in `QuadMeshData.subTags` while keeping
 * `regionIds` strictly inside RPGForge's canonical 0..11 range.
 */
export const SUBTAG_STANDARD = 0;
export const SUBTAG_CHEST_LOOP0 = 1;
export const SUBTAG_CHEST_RING_BASE = 2; // 2..7 = concentric rings 1..6, 8 = apex cap
export const SUBTAG_CHEST_APEX = 8;
export const SUBTAG_EAR_LOOP0 = 10;
export const SUBTAG_EAR_RING_BASE = 11; // 11..14 = pinna rings, 15 = concha bowl
export const SUBTAG_EAR_CONCHA = 15;
export const SUBTAG_NOSE = 20;
export const SUBTAG_EYE_SCLERA = 21;
export const SUBTAG_EYELID_RIM = 22;
export const SUBTAG_LIP_SEAM = 23;
export const SUBTAG_ORAL_BAG = 24;
export const SUBTAG_HEEL_RING = 30;
export const SUBTAG_HAND_DIGIT = 40;
export const SUBTAG_FOOT_DIGIT = 41;

/**
 * Fine-grained SDF lock IDs preserving child-zone exclusivity during Catmull–Clark
 * subdivision (adapted from v31.12's `REG_RANK` hierarchy) without modifying
 * RPGForge's coarse canonical `regionIds` (0..11).
 * Lower numeric rank wins on shared edges/faces (e.g. EYE < HEAD, DIGIT < HAND < ARM).
 */
export const SCULPT_LOCK_NONE = 0;
export const SCULPT_LOCK_EYE = 1;
export const SCULPT_LOCK_HEAD = 2;
export const SCULPT_LOCK_HAND = 8;
export const SCULPT_LOCK_DIGIT_BASE = 9; // 9..13 = fingers f0..f3 + thumb
export const SCULPT_LOCK_ARM = 14;
export const SCULPT_LOCK_TOE_BASE = 15; // 15..19 = toes 0..4
export const SCULPT_LOCK_FOOT = 20;
export const SCULPT_LOCK_LEG = 21;
export const SCULPT_LOCK_FULL = 24;

export function pickSculptLock(a: number, b: number): number {
  if (a === SCULPT_LOCK_NONE) return b;
  if (b === SCULPT_LOCK_NONE) return a;
  // Lower rank = more specific child lock (e.g. EYE beats HEAD, DIGIT beats HAND)
  return a <= b ? a : b;
}

/**
 * Independent parametric chest/pectoral sculpting controls (normalized 0..1).
 * Works cleanly across both feminine breast and masculine pectoral topologies
 * while keeping the mesh a neutral game-development anatomical base mesh.
 */
export interface ChestSculptParams {
  /** Overall chest/breast mass volume [0..1]. */
  volume: number;
  /** Anterior (+Z) projection multiplier [0..1]. */
  projection: number;
  /** Shape blend: 0 = soft teardrop / sloped pec, 1 = fuller rounded / sharper shield [0..1]. */
  shape: number;
  /** Vertical placement / droop: 0 = high perched, 1 = lower natural gravity settle [0..1]. */
  verticalPosition: number;
  /** Upper pole fullness [0..1]. */
  upperFullness: number;
  /** Lower pole fullness [0..1]. */
  lowerFullness: number;
  /** Pectoral shield / shelf muscular definition [0..1]. */
  pectoralDefinition: number;
}

/**
 * Craniofacial proportion & plane controls (normalized 0..1).
 * Note: Neutral anatomical base skull/jaw/cheekbone/brow forms only —
 * does NOT implement finished eyes, eyelids, lips, or facial expressions.
 */
export interface CraniofacialParams {
  /** Head width multiplier scale around default ratio [0..1 -> 0.85..1.18]. */
  headWidth: number;
  /** Head front-to-back depth scale [0..1 -> 0.86..1.16]. */
  headDepth: number;
  /** Jaw / gonion breadth [0..1 -> slim V-taper to broad square jaw]. */
  jawWidth: number;
  /** Chin anterior (+Z) projection [0..1]. */
  chinProjection: number;
  /** Supraorbital brow ridge prominence [0..1]. */
  browProminence: number;
  /** Malar cheekbone width [0..1]. */
  cheekboneWidth: number;
  /** Facial soft-tissue fullness [0..1]. */
  facialFullness: number;
}

export interface NoseParams {
  /** Dorsal bridge height [0..1]. */
  bridgeHeight: number;
  /** Vertical nose length [0..1]. */
  length: number;
  /** Alar wing width [0..1]. */
  width: number;
  /** Forward tip projection [0..1]. */
  projection: number;
  /** Tip tilt: 0 = slightly downturned, 0.5 = level, 1 = slightly upturned [0..1]. */
  tipTilt: number;
}

export interface EarParams {
  /** Overall pinna scale [0..1]. */
  size: number;
  /** Lateral protrusion away from cranium [0..1]. */
  protrusion: number;
  /** Posterior tilt angle [0..1]. */
  tilt: number;
  /** Attached vs hanging earlobe [0..1]. */
  lobeLength: number;
}

/**
 * Articulated hand/foot pose parameters kept separate from canonical rest pose
 * so rigging rest poses remain stable while artists preview grips & ground curl.
 */
export interface HandFootPoseParams {
  /** Finger flexion preview [0..1] (0 = open flat, ~0.22 = natural rest, 1 = grip curl). */
  fingerCurl: number;
  /** Finger lateral spread [0..1]. */
  fingerSpread: number;
  /** Thumb opposition rotation toward palm [0..1]. */
  thumbOpposition: number;
  /** Palm breadth scale [0..1 -> 0.84..1.20]. */
  palmWidth: number;
  /** Finger length variation multiplier [0..1 -> 0.82..1.18]. */
  fingerLengthScale: number;
  /** Toe flexion preview [0..1]. */
  toeCurl: number;
  /** Toe lateral spread [0..1]. */
  toeSpread: number;
}

export interface V21SculptParams {
  /** Enable one-shot C² v21 SDF shrinkwrap + analytic normal baking on Head & Torso. */
  enabled: boolean;
  /** Blend strength on Head & Face (eyes, nose, lips, jawline, cheeks) [0..1]. */
  headStrength: number;
  /** Blend strength on Torso, Neck, Breasts, Waist, Pelvis & Glutes [0..1]. */
  torsoStrength: number;
  /** Analytic C² normal transfer weight onto quad mesh vertices [0..1]. */
  normalTransfer: number;
  /** v21 Waist Pinch multiplier [0.50..1.50] (default 1.00). */
  waistPinch: number;
  /** v21 Chest Projection multiplier [0.72..1.30] (default 1.00). */
  chestProjection: number;
  /** v21 Gravity Sag [0.00..0.65] (default 0.24). */
  gravitySag: number;
  /** v21 Glute Fullness multiplier [0.75..1.28] (default 1.00). */
  gluteFullness: number;
}

export type EyePresetId =
  | 'almond'
  | 'soft-round'
  | 'upturned'
  | 'narrow'
  | 'hooded'
  | 'downturned';

export type LashPresetId = 'natural' | 'defined' | 'swept' | 'subtle';

export type LashBranchPresetId = 'classic' | 'winged' | 'wispy' | 'minimal';

export interface EyeShapeSpec {
  id: EyePresetId;
  label: string;
  /** Horizontal half-width scale around baseline. */
  widthScale: number;
  /** Vertical aperture height scale. */
  openingHeight: number;
  /** Outer corner lift/tilt in radians (positive = upturned). */
  canthalTilt: number;
  /** Medial inner-corner drop offset [0..1]. */
  innerDrop: number;
  /** Static upper brow/socket crease lift offset. */
  creaseHeight: number;
  /** Default suggested iris tint when iris lock is off. */
  defaultIrisHex: string;
}

export const EYE_SHAPE_PRESETS: readonly EyeShapeSpec[] = [
  { id: 'almond', label: 'Almond', widthScale: 1.0, openingHeight: 1.0, canthalTilt: 0.08, innerDrop: 0.35, creaseHeight: 0.56, defaultIrisHex: '#4f6d82' },
  { id: 'soft-round', label: 'Soft Round', widthScale: 0.96, openingHeight: 1.18, canthalTilt: 0.02, innerDrop: 0.25, creaseHeight: 0.62, defaultIrisHex: '#6a5644' },
  { id: 'upturned', label: 'Upturned', widthScale: 1.04, openingHeight: 0.95, canthalTilt: 0.19, innerDrop: 0.45, creaseHeight: 0.52, defaultIrisHex: '#3e6f63' },
  { id: 'narrow', label: 'Focused', widthScale: 1.06, openingHeight: 0.78, canthalTilt: 0.12, innerDrop: 0.38, creaseHeight: 0.44, defaultIrisHex: '#59636b' },
  { id: 'hooded', label: 'Deep Hooded', widthScale: 1.02, openingHeight: 0.84, canthalTilt: 0.05, innerDrop: 0.32, creaseHeight: 0.38, defaultIrisHex: '#54463b' },
  { id: 'downturned', label: 'Gentle', widthScale: 0.98, openingHeight: 1.06, canthalTilt: -0.06, innerDrop: 0.20, creaseHeight: 0.60, defaultIrisHex: '#4a6274' },
] as const;

export const LASH_PRESET_OPTIONS: ReadonlyArray<{ id: LashPresetId; label: string }> = [
  { id: 'natural', label: 'Natural' },
  { id: 'defined', label: 'Defined' },
  { id: 'swept', label: 'Swept' },
  { id: 'subtle', label: 'Subtle' },
] as const;

export const LASH_BRANCH_OPTIONS: ReadonlyArray<{ id: LashBranchPresetId; label: string }> = [
  { id: 'classic', label: 'Classic' },
  { id: 'winged', label: 'Winged' },
  { id: 'wispy', label: 'Wispy' },
  { id: 'minimal', label: 'Minimal' },
] as const;

export type EarStyleId = 'human' | 'elf-pointed' | 'high-fae';
export type BrowStyleId = 'natural' | 'arched' | 'straight' | 'thick';

export const EAR_STYLE_OPTIONS: ReadonlyArray<{ id: EarStyleId; label: string }> = [
  { id: 'human', label: 'Human' },
  { id: 'elf-pointed', label: 'Elf Pointed' },
  { id: 'high-fae', label: 'High Fae' },
] as const;

export const BROW_STYLE_OPTIONS: ReadonlyArray<{ id: BrowStyleId; label: string }> = [
  { id: 'natural', label: 'Natural' },
  { id: 'arched', label: 'Arched' },
  { id: 'straight', label: 'Straight' },
  { id: 'thick', label: 'Full / Thick' },
] as const;

export interface FaceLabParams {
  /** Primary eye shape preset. */
  eyePresetA: EyePresetId;
  /** Secondary eye shape preset blended with eyePresetA. */
  eyePresetB: EyePresetId;
  /** Blend factor: 0 = eyePresetA, 1 = eyePresetB. */
  eyeBlend: number;
  /** Lock eyeColorHex when switching or blending eye presets. */
  preserveIris: boolean;
  /** Hex iris pigment color. */
  eyeColorHex: string;
  /** 3D upper eyelash style preset. */
  lashPreset: LashPresetId;
  /** Outer-corner lash branch configuration. */
  branchPreset: LashBranchPresetId;
  /** Lower eyelash strip thickness [0..1] (0 omits lower strip). */
  lowerLashWidth: number;
  /** 3D sculpted eyebrow style preset. */
  browStyle: BrowStyleId;
  /** Eyebrow vertical height offset [0..1]. */
  browHeight: number;
  /** Eyebrow ribbon thickness [0..1]. */
  browThickness: number;
  /** Eyebrow arch curvature [0..1]. */
  browArch: number;
  /** Eyebrow hex pigment color. */
  browColorHex: string;
  /** Mount high-detail sculpted ears as separate head-bone-parented meshes (smooth skull under hair). */
  separateEars: boolean;
  /** Sculpted ear silhouette style. */
  earStyle: EarStyleId;
  /** Frontal chin tip roundness [0..1] (0 = tapered point, 1 = soft rounded pad). */
  chinRound: number;
  /** Nostril shading intensity [0..1] (pigment/AO shading instead of deep mesh carving). */
  nostrilShade: number;
  /** Blend from raw sculpted normals toward smooth cranial-egg normals [0..1]. */
  smoothNormalBlend: number;
  /** Manual eyelid closure preview [0..1]. */
  blinkPreview: number;
  /** Enable gentle autonomous blinking when blinkPreview is 0. */
  autoBlink: boolean;
  /** Horizontal eye gaze offset [-1..1]. */
  gazeX: number;
  /** Vertical eye gaze offset [-1..1]. */
  gazeY: number;
  /** Anatomical jaw-hinged mouth opening [0 = closed, 1 = wide natural open]. */
  mouthOpen: number;
  /** Autonomous rhythmic speech talking cycle [true/false]. */
  autoTalk: boolean;
  /** Talking speech cadence preset. */
  talkCadence: 'natural' | 'slow' | 'fast';
}

export interface HairPhysicsParams {
  /** Enable damped spring secondary motion on free-hanging hair strands. */
  enabled: boolean;
  /** Spring restoring stiffness [0.1..1.0]. */
  stiffness: number;
  /** Velocity damping factor [0.1..1.0]. */
  damping: number;
  /** Downward gravity sag bias [0.0..1.0]. */
  gravity: number;
}

export interface BodyPhysicsParams {
  /** Enable real-time Verlet spring-bone secondary motion on breasts, glutes, and upper thighs. */
  enabled: boolean;
  /** Global soft-tissue motion intensity multiplier [0..1.8] (0.85 = current default). */
  intensity: number;
  /** Global spring restoring stiffness [0..1] (lower = bouncier, higher = firmer). */
  stiffness: number;
  /** Global velocity damping [0..1] (lower = livelier follow-through, higher = faster settle). */
  damping: number;
  /** Per-region breast/pectoral scale multiplier [0..1.5]. */
  bustScale: number;
  /** Per-region glute scale multiplier [0..1.5]. */
  gluteScale: number;
  /** Per-region upper thigh scale multiplier [0..1.5]. */
  thighScale: number;
}

export interface ResolvedEyeShape {
  widthScale: number;
  openingHeight: number;
  canthalTilt: number;
  innerDrop: number;
  creaseHeight: number;
}

export function resolveBlendedEyeShape(faceLab: Pick<FaceLabParams, 'eyePresetA' | 'eyePresetB' | 'eyeBlend'>): ResolvedEyeShape {
  const a = EYE_SHAPE_PRESETS.find((p) => p.id === faceLab.eyePresetA) ?? EYE_SHAPE_PRESETS[0];
  const b = EYE_SHAPE_PRESETS.find((p) => p.id === faceLab.eyePresetB) ?? a;
  const t = clamp(faceLab.eyeBlend, 0, 1);
  return {
    widthScale: a.widthScale + (b.widthScale - a.widthScale) * t,
    openingHeight: a.openingHeight + (b.openingHeight - a.openingHeight) * t,
    canthalTilt: a.canthalTilt + (b.canthalTilt - a.canthalTilt) * t,
    innerDrop: a.innerDrop + (b.innerDrop - a.innerDrop) * t,
    creaseHeight: a.creaseHeight + (b.creaseHeight - a.creaseHeight) * t,
  };
}

export interface QuadAnatomyControls {
  chest: ChestSculptParams;
  craniofacial: CraniofacialParams;
  nose: NoseParams;
  ear: EarParams;
  handFoot: HandFootPoseParams;
  /** Optional C² v21 Head & Torso SDF shrinkwrap & normal baking controls. */
  v21Sculpt: V21SculptParams;
  /** Realistic Face Lab controls (eye blending, 3D lashes, chin/nostril shade, smooth normals). */
  faceLab: FaceLabParams;
  /** Hair damped spring physics tuning. */
  hairPhysics: HairPhysicsParams;
  /** Soft-body secondary physics tuning for breasts, glutes, and upper thighs. */
  bodyPhysics: BodyPhysicsParams;
  /** Glute volume/projection [0..1]. */
  gluteVolume: number;
  /** Hip/waist taper emphasis [0..1]. */
  waistTaper: number;
  /** Thigh fullness emphasis [0..1]. */
  thighVolume: number;
  /** Optional A-pose shoulder abduction angle in degrees [12..55]. */
  armAbductionDeg: number;
}

export function createDefaultQuadAnatomyControls(sex: 'male' | 'female'): QuadAnatomyControls {
  const isF = sex === 'female';
  return {
    chest: {
      volume: isF ? 0.56 : 0.42,
      projection: isF ? 0.58 : 0.42,
      shape: isF ? 0.46 : 0.58,
      verticalPosition: isF ? 0.48 : 0.35,
      upperFullness: isF ? 0.46 : 0.54,
      lowerFullness: isF ? 0.62 : 0.56,
      pectoralDefinition: isF ? 0.25 : 0.58,
    },
    craniofacial: {
      headWidth: isF ? 0.42 : 0.56,
      headDepth: isF ? 0.46 : 0.55,
      jawWidth: isF ? 0.24 : 0.62,
      chinProjection: isF ? 0.56 : 0.60,
      browProminence: isF ? 0.24 : 0.62,
      cheekboneWidth: isF ? 0.56 : 0.50,
      facialFullness: isF ? 0.48 : 0.42,
    },
    nose: {
      bridgeHeight: isF ? 0.46 : 0.58,
      length: isF ? 0.46 : 0.54,
      width: isF ? 0.40 : 0.56,
      projection: isF ? 0.48 : 0.58,
      tipTilt: isF ? 0.58 : 0.46,
    },
    ear: {
      size: isF ? 0.42 : 0.56,
      protrusion: isF ? 0.36 : 0.44,
      tilt: 0.50,
      lobeLength: 0.50,
    },
    handFoot: {
      fingerCurl: 0.20,
      fingerSpread: 0.32,
      thumbOpposition: 0.42,
      palmWidth: 0.50,
      fingerLengthScale: 0.50,
      toeCurl: 0.14,
      toeSpread: 0.28,
    },
    v21Sculpt: {
      enabled: isF,
      headStrength: 0.0,
      torsoStrength: isF ? 1.0 : 0.0,
      normalTransfer: isF ? 0.94 : 0.0,
      waistPinch: 1.0,
      chestProjection: 1.0,
      gravitySag: 0.24,
      gluteFullness: 1.0,
    },
    faceLab: {
      eyePresetA: isF ? 'almond' : 'narrow',
      eyePresetB: isF ? 'soft-round' : 'hooded',
      eyeBlend: isF ? 0.25 : 0,
      preserveIris: false,
      eyeColorHex: isF ? '#4f6d82' : '#59636b',
      lashPreset: isF ? 'natural' : 'subtle',
      branchPreset: isF ? 'classic' : 'minimal',
      lowerLashWidth: isF ? 0.28 : 0.14,
      browStyle: 'natural',
      browHeight: 0.50,
      browThickness: isF ? 0.40 : 0.62,
      browArch: isF ? 0.36 : 0.32,
      browColorHex: '#3c2d23',
      separateEars: true,
      earStyle: 'human',
      chinRound: isF ? 0.68 : 0.72,
      nostrilShade: 0.52,
      smoothNormalBlend: isF ? 0.42 : 0.38,
      blinkPreview: 0,
      autoBlink: true,
      gazeX: 0,
      gazeY: 0,
      mouthOpen: 0,
      autoTalk: false,
      talkCadence: 'natural',
    },
    hairPhysics: {
      enabled: true,
      stiffness: 0.56,
      damping: 0.62,
      gravity: 0.35,
    },
    bodyPhysics: {
      enabled: true,
      intensity: 0.85,
      stiffness: 0.45,
      damping: 0.36,
      bustScale: 1.0,
      gluteScale: 1.0,
      thighScale: 1.0,
    },
    gluteVolume: isF ? 0.60 : 0.46,
    waistTaper: isF ? 0.66 : 0.44,
    thighVolume: isF ? 0.54 : 0.48,
    armAbductionDeg: 36,
  };
}

export function sanitizeQuadAnatomyControls(
  raw: Partial<QuadAnatomyControls> | undefined,
  sex: 'male' | 'female'
): QuadAnatomyControls {
  const base = createDefaultQuadAnatomyControls(sex);
  const c01 = (v: number | undefined, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : fb;
  const cRange = (v: number | undefined, lo: number, hi: number, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fb;

  return {
    chest: {
      volume: c01(raw?.chest?.volume, base.chest.volume),
      projection: c01(raw?.chest?.projection, base.chest.projection),
      shape: c01(raw?.chest?.shape, base.chest.shape),
      verticalPosition: c01(raw?.chest?.verticalPosition, base.chest.verticalPosition),
      upperFullness: c01(raw?.chest?.upperFullness, base.chest.upperFullness),
      lowerFullness: c01(raw?.chest?.lowerFullness, base.chest.lowerFullness),
      pectoralDefinition: c01(raw?.chest?.pectoralDefinition, base.chest.pectoralDefinition),
    },
    craniofacial: {
      headWidth: c01(raw?.craniofacial?.headWidth, base.craniofacial.headWidth),
      headDepth: c01(raw?.craniofacial?.headDepth, base.craniofacial.headDepth),
      jawWidth: c01(raw?.craniofacial?.jawWidth, base.craniofacial.jawWidth),
      chinProjection: c01(raw?.craniofacial?.chinProjection, base.craniofacial.chinProjection),
      browProminence: c01(raw?.craniofacial?.browProminence, base.craniofacial.browProminence),
      cheekboneWidth: c01(raw?.craniofacial?.cheekboneWidth, base.craniofacial.cheekboneWidth),
      facialFullness: c01(raw?.craniofacial?.facialFullness, base.craniofacial.facialFullness),
    },
    nose: {
      bridgeHeight: c01(raw?.nose?.bridgeHeight, base.nose.bridgeHeight),
      length: c01(raw?.nose?.length, base.nose.length),
      width: c01(raw?.nose?.width, base.nose.width),
      projection: c01(raw?.nose?.projection, base.nose.projection),
      tipTilt: c01(raw?.nose?.tipTilt, base.nose.tipTilt),
    },
    ear: {
      size: c01(raw?.ear?.size, base.ear.size),
      protrusion: c01(raw?.ear?.protrusion, base.ear.protrusion),
      tilt: c01(raw?.ear?.tilt, base.ear.tilt),
      lobeLength: c01(raw?.ear?.lobeLength, base.ear.lobeLength),
    },
    handFoot: {
      fingerCurl: c01(raw?.handFoot?.fingerCurl, base.handFoot.fingerCurl),
      fingerSpread: c01(raw?.handFoot?.fingerSpread, base.handFoot.fingerSpread),
      thumbOpposition: c01(raw?.handFoot?.thumbOpposition, base.handFoot.thumbOpposition),
      palmWidth: c01(raw?.handFoot?.palmWidth, base.handFoot.palmWidth),
      fingerLengthScale: c01(raw?.handFoot?.fingerLengthScale, base.handFoot.fingerLengthScale),
      toeCurl: c01(raw?.handFoot?.toeCurl, base.handFoot.toeCurl),
      toeSpread: c01(raw?.handFoot?.toeSpread, base.handFoot.toeSpread),
    },
    v21Sculpt: {
      enabled:
        typeof raw?.v21Sculpt?.enabled === 'boolean'
          ? raw.v21Sculpt.enabled
          : base.v21Sculpt.enabled,
      headStrength: c01(raw?.v21Sculpt?.headStrength, base.v21Sculpt.headStrength),
      torsoStrength: c01(raw?.v21Sculpt?.torsoStrength, base.v21Sculpt.torsoStrength),
      normalTransfer: c01(raw?.v21Sculpt?.normalTransfer, base.v21Sculpt.normalTransfer),
      waistPinch: cRange(raw?.v21Sculpt?.waistPinch, 0.5, 1.5, base.v21Sculpt.waistPinch),
      chestProjection: cRange(raw?.v21Sculpt?.chestProjection, 0.72, 1.3, base.v21Sculpt.chestProjection),
      gravitySag: cRange(raw?.v21Sculpt?.gravitySag, 0.0, 0.65, base.v21Sculpt.gravitySag),
      gluteFullness: cRange(raw?.v21Sculpt?.gluteFullness, 0.75, 1.28, base.v21Sculpt.gluteFullness),
    },
    faceLab: {
      eyePresetA: EYE_SHAPE_PRESETS.some((p) => p.id === raw?.faceLab?.eyePresetA)
        ? (raw!.faceLab!.eyePresetA as EyePresetId)
        : base.faceLab.eyePresetA,
      eyePresetB: EYE_SHAPE_PRESETS.some((p) => p.id === raw?.faceLab?.eyePresetB)
        ? (raw!.faceLab!.eyePresetB as EyePresetId)
        : base.faceLab.eyePresetB,
      eyeBlend: c01(raw?.faceLab?.eyeBlend, base.faceLab.eyeBlend),
      preserveIris:
        typeof raw?.faceLab?.preserveIris === 'boolean'
          ? raw.faceLab.preserveIris
          : base.faceLab.preserveIris,
      eyeColorHex:
        typeof raw?.faceLab?.eyeColorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.faceLab.eyeColorHex)
          ? raw.faceLab.eyeColorHex
          : base.faceLab.eyeColorHex,
      lashPreset: LASH_PRESET_OPTIONS.some((p) => p.id === raw?.faceLab?.lashPreset)
        ? (raw!.faceLab!.lashPreset as LashPresetId)
        : base.faceLab.lashPreset,
      branchPreset: LASH_BRANCH_OPTIONS.some((p) => p.id === raw?.faceLab?.branchPreset)
        ? (raw!.faceLab!.branchPreset as LashBranchPresetId)
        : base.faceLab.branchPreset,
      lowerLashWidth: c01(raw?.faceLab?.lowerLashWidth, base.faceLab.lowerLashWidth),
      browStyle: BROW_STYLE_OPTIONS.some((p) => p.id === raw?.faceLab?.browStyle)
        ? (raw!.faceLab!.browStyle as BrowStyleId)
        : base.faceLab.browStyle,
      browHeight: c01(raw?.faceLab?.browHeight, base.faceLab.browHeight),
      browThickness: c01(raw?.faceLab?.browThickness, base.faceLab.browThickness),
      browArch: c01(raw?.faceLab?.browArch, base.faceLab.browArch),
      browColorHex:
        typeof raw?.faceLab?.browColorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.faceLab.browColorHex)
          ? raw.faceLab.browColorHex
          : base.faceLab.browColorHex,
      separateEars:
        typeof raw?.faceLab?.separateEars === 'boolean'
          ? raw.faceLab.separateEars
          : base.faceLab.separateEars,
      earStyle: EAR_STYLE_OPTIONS.some((p) => p.id === raw?.faceLab?.earStyle)
        ? (raw!.faceLab!.earStyle as EarStyleId)
        : base.faceLab.earStyle,
      chinRound: c01(raw?.faceLab?.chinRound, base.faceLab.chinRound),
      nostrilShade: c01(raw?.faceLab?.nostrilShade, base.faceLab.nostrilShade),
      smoothNormalBlend: c01(raw?.faceLab?.smoothNormalBlend, base.faceLab.smoothNormalBlend),
      blinkPreview: c01(raw?.faceLab?.blinkPreview, base.faceLab.blinkPreview),
      autoBlink:
        typeof raw?.faceLab?.autoBlink === 'boolean'
          ? raw.faceLab.autoBlink
          : base.faceLab.autoBlink,
      gazeX: cRange(raw?.faceLab?.gazeX, -1, 1, base.faceLab.gazeX),
      gazeY: cRange(raw?.faceLab?.gazeY, -1, 1, base.faceLab.gazeY),
      mouthOpen: c01(raw?.faceLab?.mouthOpen, base.faceLab.mouthOpen),
      autoTalk:
        typeof raw?.faceLab?.autoTalk === 'boolean'
          ? raw.faceLab.autoTalk
          : base.faceLab.autoTalk,
      talkCadence:
        raw?.faceLab?.talkCadence === 'slow' || raw?.faceLab?.talkCadence === 'fast'
          ? raw.faceLab.talkCadence
          : base.faceLab.talkCadence,
    },
    hairPhysics: {
      enabled:
        typeof raw?.hairPhysics?.enabled === 'boolean'
          ? raw.hairPhysics.enabled
          : base.hairPhysics.enabled,
      stiffness: cRange(raw?.hairPhysics?.stiffness, 0.1, 1.0, base.hairPhysics.stiffness),
      damping: cRange(raw?.hairPhysics?.damping, 0.1, 1.0, base.hairPhysics.damping),
      gravity: c01(raw?.hairPhysics?.gravity, base.hairPhysics.gravity),
    },
    bodyPhysics: {
      enabled:
        typeof raw?.bodyPhysics?.enabled === 'boolean'
          ? raw.bodyPhysics.enabled
          : base.bodyPhysics.enabled,
      intensity: cRange(raw?.bodyPhysics?.intensity, 0.0, 1.8, base.bodyPhysics.intensity),
      stiffness: cRange(raw?.bodyPhysics?.stiffness, 0.05, 1.0, base.bodyPhysics.stiffness),
      damping: cRange(raw?.bodyPhysics?.damping, 0.05, 1.0, base.bodyPhysics.damping),
      bustScale: cRange(raw?.bodyPhysics?.bustScale, 0.0, 1.5, base.bodyPhysics.bustScale),
      gluteScale: cRange(raw?.bodyPhysics?.gluteScale, 0.0, 1.5, base.bodyPhysics.gluteScale),
      thighScale: cRange(raw?.bodyPhysics?.thighScale, 0.0, 1.5, base.bodyPhysics.thighScale),
    },
    gluteVolume: c01(raw?.gluteVolume, base.gluteVolume),
    waistTaper: c01(raw?.waistTaper, base.waistTaper),
    thighVolume: c01(raw?.thighVolume, base.thighVolume),
    armAbductionDeg:
      typeof raw?.armAbductionDeg === 'number' && Number.isFinite(raw.armAbductionDeg)
        ? clamp(raw.armAbductionDeg, 14, 58)
        : base.armAbductionDeg,
  };
}

/**
 * Explicit compatibility mapper converting the standalone research HTML's 0..100
 * slider values into RPGForge's normalized 0..1 parameter structures.
 */
export function mapLegacyHtmlSlidersToControls(legacy: {
  sex?: number; // 0 male .. 1 female
  chest?: number; // 0..100
  bRound?: number; // 0..100
  sag?: number; // 0..100
  jaw?: number; // 0..100
  brow?: number; // 0..100
  ear?: number; // 0..100
  waist?: number; // 0..100
  glute?: number; // 0..100
  thigh?: number; // 0..100
  curl?: number; // 0..100
  splay?: number; // 0..100
  toeCurl?: number; // 0..100
  toeSpread?: number; // 0..100
  apose?: number; // degrees
}): QuadAnatomyControls {
  const sex = (legacy.sex ?? 0) >= 0.5 ? 'female' : 'male';
  const norm = (v: number | undefined, fb: number) => clamp((v ?? fb * 100) / 100, 0, 1);
  const def = createDefaultQuadAnatomyControls(sex);
  return {
    chest: {
      volume: norm(legacy.chest, def.chest.volume),
      projection: norm(legacy.chest, def.chest.projection),
      shape: norm(legacy.bRound, def.chest.shape),
      verticalPosition: norm(legacy.sag, def.chest.verticalPosition),
      upperFullness: norm(legacy.bRound, def.chest.upperFullness),
      lowerFullness: clamp(0.45 + 0.45 * norm(legacy.sag, 0.5), 0, 1),
      pectoralDefinition: sex === 'male' ? 0.65 : 0.25,
    },
    craniofacial: {
      ...def.craniofacial,
      jawWidth: norm(legacy.jaw, def.craniofacial.jawWidth),
      browProminence: norm(legacy.brow, def.craniofacial.browProminence),
    },
    nose: def.nose,
    ear: {
      ...def.ear,
      size: norm(legacy.ear, def.ear.size),
    },
    handFoot: {
      ...def.handFoot,
      fingerCurl: norm(legacy.curl, def.handFoot.fingerCurl),
      fingerSpread: norm(legacy.splay, def.handFoot.fingerSpread),
      toeCurl: norm(legacy.toeCurl, def.handFoot.toeCurl),
      toeSpread: norm(legacy.toeSpread, def.handFoot.toeSpread),
    },
    v21Sculpt: def.v21Sculpt,
    faceLab: def.faceLab,
    hairPhysics: def.hairPhysics,
    bodyPhysics: def.bodyPhysics,
    gluteVolume: norm(legacy.glute, def.gluteVolume),
    waistTaper: norm(legacy.waist, def.waistTaper),
    thighVolume: norm(legacy.thigh, def.thighVolume),
    armAbductionDeg: clamp(legacy.apose ?? def.armAbductionDeg, 14, 58),
  };
}
