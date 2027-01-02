import { AnatomicalLandmark, MeshData } from '../../types';
import { clamp, hexToLinearRgb, smoothstep } from '../../geometry/math';
import { BONE_INDEX_BY_ID, BONE_ORDER, computeHumanoidSkinWeights, SkinningData } from '../skinning';
import { SoftBodyWeightContext, stripSoftBodyWeightsToCore } from '../softBodyPhysics';
import {
  generateProceduralHair,
  ProceduralHairStyleId,
  WardrobePieceResult,
} from './hairGenerator';
import {
  appendAngledCuffTube,
  appendCurvedShellPlate,
  appendDrapedCloakSheet,
  appendSolidBox,
  appendSolidLoft,
  boneWeight,
  createEmptyPart,
  finalizeMergedPart,
  GarmentGeometryPart,
  sampleBodySlice,
  sampleSliceRadius,
} from './garmentPrimitives';

export type TopGarmentId =
  | 'none'
  | 'tunic'
  | 'ranger-vest'
  | 'plate-cuirass'
  | 'arcane-robe';
export type BottomGarmentId = 'none' | 'trousers' | 'pleated-skirt' | 'plate-greaves';
export type BootsGarmentId = 'none' | 'leather-boots' | 'plate-sabatons';
export type GlovesGarmentId = 'none' | 'leather-gloves' | 'plate-gauntlets';
export type CapeStyleId = 'none' | 'short-mantle' | 'long-cloak';

export interface ProceduralWardrobeConfig {
  hairStyle: ProceduralHairStyleId;
  hairColorHex: string;
  hairTipColorHex?: string;
  hairTipBlend?: number;
  top: TopGarmentId;
  bottom: BottomGarmentId;
  boots: BootsGarmentId;
  gloves: GlovesGarmentId;
  capeStyle?: CapeStyleId;
  clothColorHex: string;
  trimColorHex: string;
  hideCoveredSkin: boolean;
}

export interface WardrobePreset {
  id: string;
  label: string;
  config: Partial<ProceduralWardrobeConfig>;
}

export const WARDROBE_PRESETS: readonly WardrobePreset[] = [
  {
    id: 'unarmored',
    label: 'Unarmored',
    config: {
      top: 'none',
      bottom: 'none',
      boots: 'none',
      gloves: 'none',
      capeStyle: 'none',
    },
  },
  {
    id: 'adventurer',
    label: 'Adventurer',
    config: {
      top: 'tunic',
      bottom: 'trousers',
      boots: 'leather-boots',
      gloves: 'leather-gloves',
      capeStyle: 'none',
      clothColorHex: '#3f5f4a',
      trimColorHex: '#b29670',
    },
  },
  {
    id: 'knight',
    label: 'Steel Knight',
    config: {
      top: 'plate-cuirass',
      bottom: 'plate-greaves',
      boots: 'plate-sabatons',
      gloves: 'plate-gauntlets',
      capeStyle: 'long-cloak',
      clothColorHex: '#7b8592',
      trimColorHex: '#c8a14b',
    },
  },
  {
    id: 'mage',
    label: 'Arcane Mage',
    config: {
      top: 'arcane-robe',
      bottom: 'trousers',
      boots: 'leather-boots',
      gloves: 'none',
      capeStyle: 'short-mantle',
      clothColorHex: '#384674',
      trimColorHex: '#d4b68c',
    },
  },
  {
    id: 'ranger',
    label: 'Ranger',
    config: {
      top: 'ranger-vest',
      bottom: 'trousers',
      boots: 'leather-boots',
      gloves: 'leather-gloves',
      capeStyle: 'short-mantle',
      clothColorHex: '#5b4636',
      trimColorHex: '#b59a72',
    },
  },
] as const;

export const DEFAULT_WARDROBE_CONFIG: ProceduralWardrobeConfig = {
  hairStyle: 'bald',
  hairColorHex: '#4a3222',
  top: 'none',
  bottom: 'none',
  boots: 'none',
  gloves: 'none',
  capeStyle: 'none',
  clothColorHex: '#3f5f4a',
  trimColorHex: '#b29670',
  hideCoveredSkin: true,
};

/** Returns true when at least one non-hair clothing or cloak element is equipped. */
export function hasAnyClothingEquipped(cfg: Partial<ProceduralWardrobeConfig>): boolean {
  return Boolean(
    (cfg.top && cfg.top !== 'none') ||
      (cfg.bottom && cfg.bottom !== 'none') ||
      (cfg.boots && cfg.boots !== 'none') ||
      (cfg.gloves && cfg.gloves !== 'none') ||
      (cfg.capeStyle && cfg.capeStyle !== 'none')
  );
}

/** Removes all clothing & cape elements cleanly while preserving hair selection. */
export function stripAllClothing(cfg: ProceduralWardrobeConfig): ProceduralWardrobeConfig {
  return {
    ...cfg,
    top: 'none',
    bottom: 'none',
    boots: 'none',
    gloves: 'none',
    capeStyle: 'none',
  };
}

/** Removes all clothing, cape, and hair to return to a completely bare anatomy mesh. */
export function stripAllWardrobe(cfg: ProceduralWardrobeConfig): ProceduralWardrobeConfig {
  return {
    ...stripAllClothing(cfg),
    hairStyle: 'bald',
  };
}

export interface AssembledWardrobeBundle {
  maskedBodyMesh: MeshData;
  bodySkinning: SkinningData;
  pieces: WardrobePieceResult[];
  hiddenBodyTriangleCount: number;
  visibleBodyTriangleCount: number;
}

interface ShellExtractionSpec {
  id: string;
  label: string;
  slot: WardrobePieceResult['slot'];
  roughness: number;
  metalness: number;
  clearcoat?: number;
  sheen?: number;
  sheenColorHex?: string;
  baseColorHex: string;
  trimColorHex: string;
  evaluateVertex: (
    v: number,
    x: number,
    y: number,
    z: number,
    reg: number
  ) => {
    offset: number;
    flareX?: number;
    flareZ?: number;
    bridgeAnterior?: number;
    trimFactor?: number;
    shade?: number;
  } | null;
}

function extractConformalPart(
  bodyMesh: MeshData,
  skinning: SkinningData,
  spec: ShellExtractionSpec,
  coveredAccum: Uint8Array
): GarmentGeometryPart | null {
  const pos = bodyMesh.positions;
  const nrm = bodyMesh.normals;
  const uvs = bodyMesh.uvs;
  const regs = bodyMesh.regionIds;
  const idx = bodyMesh.indices;
  const vCount = pos.length / 3;

  const evals: Array<ReturnType<ShellExtractionSpec['evaluateVertex']>> = new Array(vCount);
  for (let v = 0; v < vCount; v++) {
    const reg = regs ? regs[v] : 255;
    evals[v] = spec.evaluateVertex(v, pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], reg);
  }

  const baseRgb = hexToLinearRgb(spec.baseColorHex);
  const trimRgb = hexToLinearRgb(spec.trimColorHex);

  const vertRemap = new Int32Array(vCount).fill(-1);
  const part = createEmptyPart();

  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t];
    const ib = idx[t + 1];
    const ic = idx[t + 2];
    const ea = evals[ia];
    const eb = evals[ib];
    const ec = evals[ic];
    if (!ea || !eb || !ec) continue;

    coveredAccum[ia] = 1;
    coveredAccum[ib] = 1;
    coveredAccum[ic] = 1;

    for (const [v, ev] of [
      [ia, ea],
      [ib, eb],
      [ic, ec],
    ] as const) {
      if (vertRemap[v] === -1) {
        const px = pos[v * 3] + nrm[v * 3] * ev.offset + (ev.flareX ?? 0);
        const py = pos[v * 3 + 1] + nrm[v * 3 + 1] * ev.offset * 0.6;
        let pz = pos[v * 3 + 2] + nrm[v * 3 + 2] * ev.offset + (ev.flareZ ?? 0);
        if (ev.bridgeAnterior && ev.bridgeAnterior > 0 && pz > 0.015) {
          pz += ev.bridgeAnterior;
        }

        vertRemap[v] = part.positions.length / 3;
        part.positions.push(px, py, pz);
        part.uvs.push(uvs[v * 2], uvs[v * 2 + 1]);

        const trimT = clamp(ev.trimFactor ?? 0, 0, 1);
        const shade = ev.shade ?? 1.0;
        const r = (baseRgb[0] * (1 - trimT) + trimRgb[0] * trimT) * shade;
        const g = (baseRgb[1] * (1 - trimT) + trimRgb[1] * trimT) * shade;
        const b = (baseRgb[2] * (1 - trimT) + trimRgb[2] * trimT) * shade;
        part.colors.push(clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1));

        const sOff = v * 4;
        part.skinIndices.push(
          skinning.skinIndices[sOff],
          skinning.skinIndices[sOff + 1],
          skinning.skinIndices[sOff + 2],
          skinning.skinIndices[sOff + 3]
        );
        part.skinWeights.push(
          skinning.skinWeights[sOff],
          skinning.skinWeights[sOff + 1],
          skinning.skinWeights[sOff + 2],
          skinning.skinWeights[sOff + 3]
        );
      }
    }

    part.indices.push(vertRemap[ia], vertRemap[ib], vertRemap[ic]);
  }

  return part.indices.length > 0 ? part : null;
}

function buildPieceFromParts(
  spec: {
    id: string;
    label: string;
    slot: WardrobePieceResult['slot'];
    roughness: number;
    metalness: number;
    clearcoat?: number;
    sheen?: number;
    sheenColorHex?: string;
  },
  parts: (GarmentGeometryPart | null)[]
): WardrobePieceResult | null {
  const valid = parts.filter((p): p is GarmentGeometryPart => Boolean(p && p.indices.length > 0));
  if (valid.length === 0) return null;
  const merged = finalizeMergedPart(spec.id, valid);
  if (!merged) return null;
  return {
    id: spec.id,
    label: spec.label,
    slot: spec.slot,
    mesh: merged.mesh,
    skinIndices: merged.skinIndices,
    skinWeights: merged.skinWeights,
    roughness: spec.roughness,
    metalness: spec.metalness,
    clearcoat: spec.clearcoat,
    sheen: spec.sheen,
    sheenColorHex: spec.sheenColorHex,
  };
}

function buildWaistBeltDetail(
  bodyMesh: MeshData,
  beltY: number,
  beltHeight: number,
  beltColorHex: string,
  buckleColorHex: string,
  thickness: number,
  addPouches: boolean
): GarmentGeometryPart {
  const part = createEmptyPart();
  const slice = sampleBodySlice(bodyMesh, beltY, 0.035, {
    regions: [2, 3, 4],
    fallbackRx: 0.145,
    fallbackRz: 0.105,
  });
  const halfH = beltHeight * 0.5;
  const beltPad = 0.008;

  // Solid thick waist belt ring (bottom -> top for outward normals)
  appendSolidLoft(
    part,
    [
      {
        y: beltY - halfH,
        cx: slice.centerX,
        cz: slice.centerZ,
        thickness,
        sample: (th) => {
          const r = sampleSliceRadius(slice, th) + beltPad;
          return { rx: r, rz: r, colorHex: beltColorHex, shade: 0.88 };
        },
        weights: () => boneWeight('pelvis', 'spine', 0.45),
      },
      {
        y: beltY,
        cx: slice.centerX,
        cz: slice.centerZ,
        thickness: thickness + 0.003,
        sample: (th) => {
          const r = sampleSliceRadius(slice, th) + beltPad + 0.002;
          return { rx: r, rz: r, colorHex: beltColorHex, shade: 1.05 };
        },
        weights: () => boneWeight('pelvis', 'spine', 0.5),
      },
      {
        y: beltY + halfH,
        cx: slice.centerX,
        cz: slice.centerZ,
        thickness,
        sample: (th) => {
          const r = sampleSliceRadius(slice, th) + beltPad;
          return { rx: r, rz: r, colorHex: beltColorHex, shade: 0.94 };
        },
        weights: () => boneWeight('pelvis', 'spine', 0.55),
      },
    ],
    28
  );

  // Outer raised front buckle plate
  const frontR = sampleSliceRadius(slice, Math.PI * 0.5) + beltPad + 0.011;
  appendSolidBox(part, {
    center: [slice.centerX, beltY, slice.centerZ + frontR],
    size: [0.056, beltHeight * 1.18, 0.016],
    colorHex: buckleColorHex,
    weights: boneWeight('pelvis', 'spine', 0.5),
  });
  // Recessed inner buckle bar contrast
  appendSolidBox(part, {
    center: [slice.centerX, beltY, slice.centerZ + frontR + 0.006],
    size: [0.030, beltHeight * 0.62, 0.010],
    colorHex: beltColorHex,
    shade: 0.72,
    weights: boneWeight('pelvis', 'spine', 0.5),
  });

  if (addPouches) {
    for (const side of [-1, 1] as const) {
      const th = side > 0 ? 0.32 : Math.PI - 0.32;
      const pr = sampleSliceRadius(slice, th) + beltPad + 0.022;
      const px = slice.centerX + Math.cos(th) * pr;
      const pz = slice.centerZ + Math.sin(th) * pr;
      appendSolidBox(part, {
        center: [px, beltY - 0.042, pz],
        size: [0.068, 0.088, 0.040],
        rotY: side > 0 ? -0.35 : 0.35,
        colorHex: '#3f291c',
        weights: boneWeight('pelvis', 'spine', 0.25),
      });
      // Pouch flap clasp
      appendSolidBox(part, {
        center: [px + side * 0.005, beltY - 0.022, pz + 0.022],
        size: [0.018, 0.018, 0.012],
        rotY: side > 0 ? -0.35 : 0.35,
        colorHex: buckleColorHex,
        weights: boneWeight('pelvis', 'spine', 0.25),
      });
    }
  }

  return part;
}

function buildStandingCollar(
  bodyMesh: MeshData,
  neckY: number,
  height: number,
  flareOut: number,
  colorHex: string,
  trimHex: string,
  thickness: number
): GarmentGeometryPart {
  const part = createEmptyPart();
  const baseSlice = sampleBodySlice(bodyMesh, neckY - 0.03, 0.03, {
    regions: [1, 2],
    fallbackRx: 0.072,
    fallbackRz: 0.068,
  });

  // Slight open notch at front centerline for tailored collar silhouette
  appendSolidLoft(
    part,
    [
      {
        y: neckY - 0.04,
        cx: baseSlice.centerX,
        cz: baseSlice.centerZ,
        thickness,
        sample: (th) => {
          const r = sampleSliceRadius(baseSlice, th) + 0.014;
          return { rx: r, rz: r, colorHex, shade: 0.92 };
        },
        weights: () => boneWeight('chest', 'neck', 0.55),
      },
      {
        y: neckY - 0.04 + height * 0.62,
        cx: baseSlice.centerX,
        cz: baseSlice.centerZ,
        thickness,
        sample: (th) => {
          const frontDip = Math.exp(-Math.pow(th - Math.PI * 0.5, 2) / 0.16) * 0.012;
          const r = sampleSliceRadius(baseSlice, th) + 0.016 + flareOut * 0.45;
          return { rx: r, rz: r, dy: -frontDip, colorHex, shade: 1.02 };
        },
        weights: () => boneWeight('neck', 'chest', 0.25),
      },
      {
        y: neckY - 0.04 + height,
        cx: baseSlice.centerX,
        cz: baseSlice.centerZ,
        thickness: thickness * 0.95,
        sample: (th) => {
          const frontDip = Math.exp(-Math.pow(th - Math.PI * 0.5, 2) / 0.18) * 0.022;
          const r = sampleSliceRadius(baseSlice, th) + 0.018 + flareOut;
          return { rx: r, rz: r, dy: -frontDip, colorHex: trimHex, shade: 1.08 };
        },
        weights: () => boneWeight('neck', 'head', 0.15),
      },
    ],
    26
  );
  return part;
}

/**
 * Builds a true flared A-line garment skirt (bridging across BOTH legs cleanly — never
 * shrink-wrapped trousers!) used by Tunic skirts, Arcane Robes, and standalone Pleated Skirts.
 */
function buildFlaredSkirt(
  bodyMesh: MeshData,
  opts: {
    topY: number;
    bottomY: number;
    waistPad: number;
    bottomFlareX: number;
    bottomFlareZ: number;
    pleatCount: number;
    pleatDepth: number;
    thickness: number;
    colorHex: string;
    trimHex: string;
    hemBandRatio: number;
    rings?: number;
  }
): GarmentGeometryPart {
  const part = createEmptyPart();
  const topSlice = sampleBodySlice(bodyMesh, opts.topY, 0.035, {
    regions: [3, 4],
    fallbackRx: 0.145,
    fallbackRz: 0.105,
  });
  const hipY = opts.topY - Math.min(0.18, (opts.topY - opts.bottomY) * 0.32);
  const hipSlice = sampleBodySlice(bodyMesh, hipY, 0.04, {
    regions: [4, 9],
    fallbackRx: Math.max(topSlice.rx + 0.03, 0.18),
    fallbackRz: Math.max(topSlice.rz + 0.02, 0.125),
  });

  const rings = opts.rings ?? 7;
  const layers = [];
  // Build bottom -> top so loft normals point cleanly outward
  for (let i = rings - 1; i >= 0; i--) {
    const t = i / (rings - 1); // 0 = top waist, 1 = bottom hem
    const y = opts.topY + (opts.bottomY - opts.topY) * t;
    const isHem = t >= 1 - opts.hemBandRatio;
    const isWaist = t < 0.08;
    const cx = topSlice.centerX * (1 - t) + hipSlice.centerX * t;
    const cz = topSlice.centerZ * (1 - t) + hipSlice.centerZ * t;
    const legBlend = smoothstep(0, 0.55, t);
    const baseRx = Math.max(topSlice.rx + opts.waistPad, hipSlice.rx * legBlend + topSlice.rx * (1 - legBlend) + opts.waistPad);
    const baseRz = Math.max(topSlice.rz + opts.waistPad, hipSlice.rz * legBlend + topSlice.rz * (1 - legBlend) + opts.waistPad);
    const flare = Math.pow(t, 0.92);

    layers.push({
      y,
      cx,
      cz,
      thickness: isHem || isWaist ? opts.thickness + 0.003 : opts.thickness,
      sample: (th: number) => {
        const pleat = Math.sin(th * opts.pleatCount) * opts.pleatDepth * Math.pow(t, 0.85);
        const rx = baseRx + opts.bottomFlareX * flare + pleat;
        const rz = baseRz + opts.bottomFlareZ * flare + pleat * 0.9;
        // Subtle natural front/back hem scallop
        const hemWave = isHem ? Math.sin(th * opts.pleatCount) * 0.006 : 0;
        return {
          rx: Math.max(0.06, rx),
          rz: Math.max(0.06, rz),
          dy: hemWave,
          colorHex: isHem || isWaist ? opts.trimHex : opts.colorHex,
          shade: isHem ? 1.06 : 0.92 + Math.sin(th * opts.pleatCount) * 0.09,
        };
      },
      weights: (th: number) => {
        if (t < 0.28) return boneWeight('pelvis', 'spine', 0.25 * (1 - t / 0.28));
        const xDir = Math.cos(th);
        const kneeW = smoothstep(0.55, 1.0, t) * 0.28;
        if (Math.abs(xDir) < 0.18) {
          return boneWeight('pelvis', xDir >= 0 ? 'hip_L' : 'hip_R', 0.35 * t);
        }
        if (xDir > 0) {
          return boneWeight('hip_L', kneeW > 0.04 ? 'knee_L' : 'pelvis', kneeW > 0.04 ? kneeW : 0.35 * (1 - t));
        }
        return boneWeight('hip_R', kneeW > 0.04 ? 'knee_R' : 'pelvis', kneeW > 0.04 ? kneeW : 0.35 * (1 - t));
      },
    });
  }

  appendSolidLoft(part, layers, 34);
  return part;
}

/**
 * Generates genuinely sculpted multi-layer 3D clothing elements + modular hair,
 * bound to the exact 24-bone rig with boundary-safe anti-clip skin masking.
 */
export function assembleCharacterWardrobe(
  bodyMesh: MeshData,
  landmarks: AnatomicalLandmark[],
  config: Partial<ProceduralWardrobeConfig>,
  subTags?: ArrayLike<number>,
  softBodyContext?: SoftBodyWeightContext
): AssembledWardrobeBundle {
  const cfg: ProceduralWardrobeConfig = {
    ...DEFAULT_WARDROBE_CONFIG,
    ...config,
    capeStyle: config.capeStyle ?? 'none',
  };
  const resolvedSoftCtx: SoftBodyWeightContext | undefined = softBodyContext
    ? { ...softBodyContext, subTags: softBodyContext.subTags ?? subTags }
    : subTags
    ? { sexBlend: 1, chestVolume: 0.56, chestProjection: 0.58, gluteVolume: 0.6, thighVolume: 0.54, subTags }
    : undefined;
  const bodySkinning = computeHumanoidSkinWeights(bodyMesh, landmarks, resolvedSoftCtx);
  const byId = new Map(landmarks.map((l) => [l.id, l.position]));

  const pelvis = byId.get('pelvis') ?? [0, 0.92, 0];
  const spine = byId.get('spine') ?? [0, 1.10, 0];
  const chest = byId.get('chest') ?? [0, 1.28, 0];
  const neck = byId.get('neck') ?? [0, 1.48, 0];
  const shL = byId.get('shoulder_L') ?? [0.19, 1.40, 0];
  const shR = byId.get('shoulder_R') ?? [-0.19, 1.40, 0];
  const elL = byId.get('elbow_L') ?? [0.32, 1.15, 0];
  const elR = byId.get('elbow_R') ?? [-0.32, 1.15, 0];
  const wrL = byId.get('wrist_L') ?? [0.44, 0.90, 0.02];
  const wrR = byId.get('wrist_R') ?? [-0.44, 0.90, 0.02];
  const hipL = byId.get('hip_L') ?? [0.09, 0.86, 0];
  const kneeL = byId.get('knee_L') ?? [0.10, 0.48, 0];
  const kneeR = byId.get('knee_R') ?? [-0.10, 0.48, 0];
  const ankleL = byId.get('ankle_L') ?? [0.11, 0.10, 0];
  const ankleR = byId.get('ankle_R') ?? [-0.11, 0.10, 0];
  const footL = byId.get('foot_L') ?? [0.11, 0.02, 0.12];
  const footR = byId.get('foot_R') ?? [-0.11, 0.02, 0.12];

  const pelvisY = pelvis[1];
  const spineY = spine[1];
  const chestY = chest[1];
  const neckY = neck[1];
  const beltY = (pelvisY + spineY) * 0.5;
  const shoulderY = shL[1];
  const elbowY = elL[1];
  const wristY = wrL[1];
  const hipY = hipL[1];
  const kneeY = kneeL[1];
  const ankleY = ankleL[1];

  const vCount = bodyMesh.positions.length / 3;
  const coveredMask = new Uint8Array(vCount);
  const pieces: WardrobePieceResult[] = [];

  // 1. Hair (never masks body skin)
  if (cfg.hairStyle && cfg.hairStyle !== 'bald') {
    const hairPiece = generateProceduralHair(
      bodyMesh,
      landmarks,
      cfg.hairStyle,
      cfg.hairColorHex,
      subTags,
      cfg.hairTipColorHex,
      cfg.hairTipBlend ?? 0
    );
    if (hairPiece) pieces.push(hairPiece);
  }

  // 2. Top Garment — 4 genuinely distinct multi-part silhouettes
  if (cfg.top !== 'none') {
    const isPlate = cfg.top === 'plate-cuirass';
    const isRobe = cfg.top === 'arcane-robe';
    const isRanger = cfg.top === 'ranger-vest';
    const hemY = isPlate ? beltY + 0.015 : isRobe ? beltY + 0.005 : isRanger ? pelvisY - 0.01 : pelvisY + 0.01;
    const collarY = neckY - 0.015;

    const baseShell = extractConformalPart(
      bodyMesh,
      bodySkinning,
      {
        id: `top_${cfg.top}`,
        label: cfg.top,
        slot: 'top',
        roughness: isPlate ? 0.28 : isRanger ? 0.72 : 0.85,
        metalness: isPlate ? 0.84 : isRanger ? 0.08 : 0.02,
        clearcoat: isPlate ? 0.28 : isRanger ? 0.14 : 0.0,
        sheen: isPlate ? 0.0 : isRobe ? 0.55 : 0.35,
        sheenColorHex: cfg.trimColorHex,
        baseColorHex: cfg.clothColorHex,
        trimColorHex: cfg.trimColorHex,
        evaluateVertex: (_v, x, y, z, reg) => {
          if (reg === 2 || reg === 3 || reg === 4) {
            if (y < hemY || y > collarY) return null;
            const sternumBand =
              smoothstep(0.085, 0.0, Math.abs(x)) *
              smoothstep(beltY, chestY, y) *
              smoothstep(collarY, chestY, y);
            const bridge = sternumBand * (isPlate ? 0.026 : isRanger ? 0.014 : 0.016);
            const vNeck =
              isRanger && z > 0.02 ? smoothstep(0.07, 0.0, Math.abs(x)) * smoothstep(chestY + 0.04, collarY, y) : 0;
            if (vNeck > 0.45) return null;
            // Breastplate central ridge keel
            const keel = isPlate && z > 0.04 ? Math.exp(-Math.pow(x / 0.022, 2)) * smoothstep(beltY, chestY, y) * 0.012 : 0;
            // Quilted diamond texture shading on ranger vest
            const quilt = isRanger ? Math.sin(x * 85 + y * 85) * Math.sin(x * 85 - y * 85) * 0.05 : 0;
            return {
              offset: (isPlate ? 0.016 : isRanger ? 0.012 : isRobe ? 0.011 : 0.010) + keel,
              bridgeAnterior: bridge,
              trimFactor: isRanger && Math.abs(x) < 0.02 && z > 0.03 ? 0.55 : 0,
              shade: (isPlate ? 1.05 : 0.96) + quilt + (isPlate && keel > 0.004 ? 0.1 : 0),
            };
          }
          // Sleeves (ranger vest is short capped shoulders, robe has full sleeves down to wrist)
          if (reg === 5) {
            return {
              offset: isPlate ? 0.014 : isRanger ? 0.013 : 0.012,
              shade: isPlate ? 1.04 : 0.97,
            };
          }
          if (reg === 6 && !isRanger) {
            const minY = isRobe ? elbowY : elbowY + 0.06;
            if (y < minY) return null;
            return {
              offset: isPlate ? 0.013 : 0.011,
              shade: 0.96,
            };
          }
          return null;
        },
      },
      coveredMask
    );

    const extras: GarmentGeometryPart[] = [];

    if (cfg.top === 'tunic') {
      // Real flared tunic skirt overhanging waist + raised collar + waist belt + cuffs
      extras.push(
        buildFlaredSkirt(bodyMesh, {
          topY: beltY + 0.025,
          bottomY: hipY - 0.13,
          waistPad: 0.014,
          bottomFlareX: 0.055,
          bottomFlareZ: 0.048,
          pleatCount: 10,
          pleatDepth: 0.009,
          thickness: 0.008,
          colorHex: cfg.clothColorHex,
          trimHex: cfg.trimColorHex,
          hemBandRatio: 0.16,
          rings: 6,
        }),
        buildStandingCollar(bodyMesh, neckY, 0.052, 0.012, cfg.clothColorHex, cfg.trimColorHex, 0.007),
        buildWaistBeltDetail(bodyMesh, beltY, 0.048, '#4b301f', cfg.trimColorHex, 0.010, false)
      );
      // Folded cloth sleeve cuffs
      for (const side of ['L', 'R'] as const) {
        const sh = side === 'L' ? shL : shR;
        const el = side === 'L' ? elL : elR;
        const mid: [number, number, number] = [
          sh[0] * 0.35 + el[0] * 0.65,
          sh[1] * 0.35 + el[1] * 0.65,
          sh[2] * 0.35 + el[2] * 0.65,
        ];
        const cuffPart = createEmptyPart();
        appendAngledCuffTube(cuffPart, {
          startCenter: mid,
          endCenter: [mid[0] + (el[0] - sh[0]) * 0.18, mid[1] + (el[1] - sh[1]) * 0.18, mid[2] + (el[2] - sh[2]) * 0.18],
          startRadius: 0.056,
          endRadius: 0.062,
          thickness: 0.008,
          colorHex: cfg.trimColorHex,
          trimHex: cfg.trimColorHex,
          weights: boneWeight(side === 'L' ? 'shoulder_L' : 'shoulder_R', side === 'L' ? 'elbow_L' : 'elbow_R', 0.45),
        });
        extras.push(cuffPart);
      }
    } else if (cfg.top === 'ranger-vest') {
      // Leather brigandine vest: high collared leather mantle + belt + TWO pouches + diagonal baldric strap!
      extras.push(
        buildFlaredSkirt(bodyMesh, {
          topY: beltY + 0.02,
          bottomY: hipY - 0.07,
          waistPad: 0.016,
          bottomFlareX: 0.036,
          bottomFlareZ: 0.032,
          pleatCount: 6,
          pleatDepth: 0.006,
          thickness: 0.009,
          colorHex: cfg.clothColorHex,
          trimHex: '#3c291b',
          hemBandRatio: 0.22,
          rings: 5,
        }),
        buildStandingCollar(bodyMesh, neckY, 0.058, 0.020, '#3a271c', cfg.trimColorHex, 0.009),
        buildWaistBeltDetail(bodyMesh, beltY, 0.058, '#3b2518', cfg.trimColorHex, 0.012, true)
      );
      // Diagonal leather cross-chest baldric strap + brass buckle ring
      const baldric = createEmptyPart();
      const torsoTop = sampleBodySlice(bodyMesh, shoulderY - 0.02, 0.04, { regions: [2, 3] });
      const torsoBot = sampleBodySlice(bodyMesh, beltY + 0.02, 0.04, { regions: [3, 4] });
      appendCurvedShellPlate(baldric, {
        uSegs: 12,
        vSegs: 6,
        thickness: 0.012,
        colorHex: '#362216',
        trimHex: cfg.trimColorHex,
        weights: boneWeight('chest', 'spine', 0.35),
        samplePoint: (u, v) => {
          const x = (shL[0] * 0.62) * (1 - u) + (-torsoBot.rx * 0.92) * u;
          const y = (shoulderY + 0.015) * (1 - u) + (beltY + 0.02) * u + (v - 0.5) * 0.046;
          const z = torsoTop.maxZ * (1 - u) + torsoBot.maxZ * u + 0.022 + Math.sin(u * Math.PI) * 0.020;
          return {
            pos: [x, y, z],
            out: [x * 0.5, 0.15, 1.0],
            isTrim: v < 0.15 || v > 0.85 ? 0.8 : 0,
            shade: 1.02,
          };
        },
      });
      // Center chest strap buckle
      appendSolidBox(baldric, {
        center: [0, (shoulderY + beltY) * 0.53, Math.max(torsoTop.maxZ, torsoBot.maxZ) + 0.036],
        size: [0.034, 0.052, 0.014],
        rotZ: -0.62,
        colorHex: cfg.trimColorHex,
        weights: boneWeight('chest'),
      });
      extras.push(baldric);
    } else if (cfg.top === 'plate-cuirass') {
      // Sculpted steel gorget collar + 2-tier curved shoulder pauldrons + fauld belt + 4 hanging hip tassets!
      extras.push(
        buildStandingCollar(bodyMesh, neckY, 0.072, 0.024, cfg.clothColorHex, cfg.trimColorHex, 0.012),
        buildWaistBeltDetail(bodyMesh, beltY, 0.054, '#2f2724', cfg.trimColorHex, 0.013, false)
      );

      // Stepped waist fauld skirt ring under breastplate
      extras.push(
        buildFlaredSkirt(bodyMesh, {
          topY: beltY + 0.015,
          bottomY: hipY - 0.02,
          waistPad: 0.022,
          bottomFlareX: 0.040,
          bottomFlareZ: 0.036,
          pleatCount: 0,
          pleatDepth: 0,
          thickness: 0.012,
          colorHex: cfg.clothColorHex,
          trimHex: cfg.trimColorHex,
          hemBandRatio: 0.25,
          rings: 4,
        })
      );

      // Multi-tiered curved Shoulder Pauldrons (left & right!)
      const pauldrons = createEmptyPart();
      for (const side of ['L', 'R'] as const) {
        const sSign = side === 'L' ? 1 : -1;
        const sh = side === 'L' ? shL : shR;
        const el = side === 'L' ? elL : elR;
        for (const tier of [0, 1]) {
          const rBase = tier === 0 ? 0.098 : 0.088;
          const yDrop = tier * 0.046;
          const xOut = sSign * (0.018 + tier * 0.026);
          const dirX = el[0] - sh[0];
          const dirY = el[1] - sh[1];
          appendCurvedShellPlate(pauldrons, {
            uSegs: 12,
            vSegs: 6,
            thickness: 0.014,
            colorHex: cfg.clothColorHex,
            trimHex: cfg.trimColorHex,
            weights: boneWeight(side === 'L' ? 'shoulder_L' : 'shoulder_R', 'chest', tier === 0 ? 0.35 : 0.1),
            samplePoint: (u, v) => {
              // Arch over top/front/back of shoulder
              const phi = (u - 0.5) * Math.PI * 1.18;
              const elev = (1 - v) * 0.92 + 0.05;
              const rad = rBase + v * 0.018;
              const lx = sSign * Math.sin(elev * Math.PI * 0.5) * rad * 0.85 + xOut;
              const ly = Math.cos(elev * Math.PI * 0.5) * rad * 0.85 - yDrop + (dirY * tier * 0.06);
              const lz = Math.sin(phi) * rad;
              const px = sh[0] + lx + Math.cos(phi) * sSign * 0.025 + dirX * tier * 0.04;
              const py = sh[1] + ly + 0.032;
              const pz = sh[2] + lz;
              const isEdge = v > 0.80 || Math.abs(u - 0.5) > 0.42;
              return {
                pos: [px, py, pz],
                out: [sSign * 0.72, 0.55 - v * 0.4, Math.sin(phi) * 0.7],
                isTrim: isEdge ? 0.95 : 0,
                shade: tier === 0 ? 1.08 : 0.98,
              };
            },
          });
        }
      }

      // Chest heraldic crest badge
      const chestSlice = sampleBodySlice(bodyMesh, chestY, 0.04, { regions: [2, 3] });
      appendSolidBox(pauldrons, {
        center: [0, chestY + 0.02, chestSlice.maxZ + 0.030],
        size: [0.068, 0.072, 0.018],
        colorHex: cfg.trimColorHex,
        weights: boneWeight('chest'),
      });
      extras.push(pauldrons);

      // 4 Curved Hanging Armored Tassets around the hips
      const tassets = createEmptyPart();
      const hipSlice = sampleBodySlice(bodyMesh, hipY, 0.035, { regions: [4, 9] });
      for (const side of [-1, 1] as const) {
        const thCenter = side > 0 ? Math.PI * 0.28 : Math.PI * 0.72;
        appendCurvedShellPlate(tassets, {
          uSegs: 8,
          vSegs: 6,
          thickness: 0.011,
          colorHex: cfg.clothColorHex,
          trimHex: cfg.trimColorHex,
          weights: boneWeight(side > 0 ? 'hip_L' : 'hip_R', 'pelvis', 0.4),
          samplePoint: (u, v) => {
            const th = thCenter + (u - 0.5) * 0.62;
            const r = sampleSliceRadius(hipSlice, th) + 0.036 + v * 0.024;
            const y = beltY - 0.03 - v * 0.21;
            const isRim = v > 0.84 || u < 0.14 || u > 0.86;
            return {
              pos: [hipSlice.centerX + Math.cos(th) * r, y, hipSlice.centerZ + Math.sin(th) * r],
              out: [Math.cos(th), 0.1, Math.sin(th)],
              isTrim: isRim ? 0.92 : 0,
              shade: 1.0 - v * 0.08,
            };
          },
        });
      }
      extras.push(tassets);
    } else if (cfg.top === 'arcane-robe') {
      // TRUE flared A-line floor-length wizard robe skirt (bridges cleanly across legs!),
      // wide bell-flared sleeves, standing mystic collar, hanging ornate front/back stole & sash!
      extras.push(
        buildFlaredSkirt(bodyMesh, {
          topY: beltY + 0.02,
          bottomY: Math.max(0.055, ankleY - 0.02),
          waistPad: 0.018,
          bottomFlareX: 0.145,
          bottomFlareZ: 0.125,
          pleatCount: 14,
          pleatDepth: 0.018,
          thickness: 0.010,
          colorHex: cfg.clothColorHex,
          trimHex: cfg.trimColorHex,
          hemBandRatio: 0.10,
          rings: 10,
        }),
        buildStandingCollar(bodyMesh, neckY, 0.082, 0.042, cfg.clothColorHex, cfg.trimColorHex, 0.009),
        buildWaistBeltDetail(bodyMesh, beltY, 0.042, cfg.trimColorHex, '#e2c799', 0.012, false)
      );

      // Wide dramatic bell-flared wizard sleeves along forearm
      for (const side of ['L', 'R'] as const) {
        const el = side === 'L' ? elL : elR;
        const wr = side === 'L' ? wrL : wrR;
        const sleevePart = createEmptyPart();
        appendAngledCuffTube(sleevePart, {
          startCenter: el,
          endCenter: [
            el[0] * 0.08 + wr[0] * 0.92,
            el[1] * 0.08 + wr[1] * 0.92,
            el[2] * 0.08 + wr[2] * 0.92,
          ],
          startRadius: 0.058,
          endRadius: 0.098,
          thickness: 0.009,
          colorHex: cfg.clothColorHex,
          trimHex: cfg.trimColorHex,
          weights: boneWeight(side === 'L' ? 'elbow_L' : 'elbow_R', side === 'L' ? 'wrist_L' : 'wrist_R', 0.45),
          segments: 22,
          rings: 6,
        });
        extras.push(sleevePart);
      }

      // Hanging front & back ornate stole sash down center of robe
      const stole = createEmptyPart();
      const robeBotY = Math.max(0.08, ankleY + 0.04);
      const waistSlice = sampleBodySlice(bodyMesh, beltY, 0.035, { regions: [3, 4] });
      for (const zSign of [1, -1] as const) {
        appendCurvedShellPlate(stole, {
          uSegs: 6,
          vSegs: 10,
          thickness: 0.008,
          colorHex: cfg.trimColorHex,
          trimHex: cfg.clothColorHex,
          weights: boneWeight('pelvis', 'spine', 0.2),
          samplePoint: (u, v) => {
            const w = 0.052 + v * 0.034;
            const x = (u - 0.5) * 2 * w;
            const y = beltY - 0.02 + (robeBotY - beltY + 0.02) * v;
            const zBase = zSign > 0 ? waistSlice.maxZ + 0.032 : waistSlice.minZ - 0.032;
            const z = zBase + zSign * (v * 0.135 + 0.012);
            return {
              pos: [x, y, z],
              out: [0, 0.05, zSign],
              isTrim: Math.abs(u - 0.5) < 0.22 && v > 0.12 && v < 0.9 ? 0.55 : 0,
              shade: 1.08 - v * 0.08,
            };
          },
        });
      }
      extras.push(stole);
    }

    const topPiece = buildPieceFromParts(
      {
        id: `top_${cfg.top}`,
        label: cfg.top,
        slot: 'top',
        roughness: isPlate ? 0.28 : isRanger ? 0.70 : 0.86,
        metalness: isPlate ? 0.84 : isRanger ? 0.08 : 0.02,
        clearcoat: isPlate ? 0.30 : isRanger ? 0.15 : 0.0,
        sheen: isPlate ? 0.0 : isRobe ? 0.55 : 0.35,
        sheenColorHex: cfg.trimColorHex,
      },
      [baseShell, ...extras]
    );
    if (topPiece) {
      // Rigid steel plate armor stays solidly anchored to core torso bones;
      // fitted cloth tops (tunic, ranger-vest, arcane-robe) keep inherited soft-tissue weights.
      if (isPlate) {
        stripSoftBodyWeightsToCore(
          topPiece.skinIndices,
          topPiece.skinWeights,
          BONE_ORDER.length,
          BONE_INDEX_BY_ID.chest
        );
      }
      pieces.push(topPiece);
    }
  }

  // 3. Bottom Garment (Trousers / Standalone Pleated Skirt / Armored Plate Greaves w/ 3D Knee Cops)
  if (cfg.bottom !== 'none') {
    const isPlate = cfg.bottom === 'plate-greaves';
    const isSkirt = cfg.bottom === 'pleated-skirt';
    const waistMaxY = beltY + 0.018;
    const cuffMinY = ankleY + 0.03;

    if (isSkirt) {
      const skirtPart = buildFlaredSkirt(bodyMesh, {
        topY: beltY + 0.02,
        bottomY: kneeY - 0.04,
        waistPad: 0.016,
        bottomFlareX: 0.115,
        bottomFlareZ: 0.095,
        pleatCount: 14,
        pleatDepth: 0.015,
        thickness: 0.009,
        colorHex: cfg.clothColorHex,
        trimHex: cfg.trimColorHex,
        hemBandRatio: 0.14,
        rings: 8,
      });
      const waistBelt = buildWaistBeltDetail(bodyMesh, beltY + 0.005, 0.040, '#3a281d', cfg.trimColorHex, 0.010, false);
      const skirtPiece = buildPieceFromParts(
        {
          id: `bottom_${cfg.bottom}`,
          label: cfg.bottom,
          slot: 'bottom',
          roughness: 0.86,
          metalness: 0.02,
          sheen: 0.45,
          sheenColorHex: cfg.trimColorHex,
        },
        [skirtPart, waistBelt]
      );
      if (skirtPiece) pieces.push(skirtPiece);
    } else {
      const bottomShell = extractConformalPart(
        bodyMesh,
        bodySkinning,
        {
          id: `bottom_${cfg.bottom}`,
          label: cfg.bottom,
          slot: 'bottom',
          roughness: isPlate ? 0.30 : 0.86,
          metalness: isPlate ? 0.82 : 0.02,
          clearcoat: isPlate ? 0.25 : 0.0,
          sheen: isPlate ? 0.0 : 0.3,
          sheenColorHex: '#5e646e',
          baseColorHex: isPlate ? cfg.clothColorHex : '#2c313a',
          trimColorHex: cfg.trimColorHex,
          evaluateVertex: (_v, _x, y, _z, reg) => {
            if (reg !== 4 && reg !== 9 && reg !== 10 && !(reg === 3 && y <= waistMaxY)) {
              return null;
            }
            if (y > waistMaxY || y < cuffMinY) return null;
            const waistTrim = smoothstep(waistMaxY - 0.032, waistMaxY, y);
            return {
              offset: (isPlate ? 0.011 : 0.008) + waistTrim * 0.003,
              trimFactor: isPlate ? waistTrim * 0.7 : 0,
              shade: isPlate ? 1.02 : 0.94,
            };
          },
        },
        coveredMask
      );

      const extras: GarmentGeometryPart[] = [];
      if (isPlate) {
        // Real 3D projecting Knee Cops (Poleyns) on left & right knees!
        const poleyns = createEmptyPart();
        for (const side of ['L', 'R'] as const) {
          const kn = side === 'L' ? kneeL : kneeR;
          const sSign = side === 'L' ? 1 : -1;
          const knSlice = sampleBodySlice(bodyMesh, kn[1], 0.035, {
            regions: [9, 10],
            minX: side === 'L' ? 0.01 : undefined,
            maxX: side === 'R' ? -0.01 : undefined,
            centerX: kn[0],
            centerZ: kn[2],
            fallbackRx: 0.062,
            fallbackRz: 0.064,
          });
          appendCurvedShellPlate(poleyns, {
            uSegs: 10,
            vSegs: 6,
            thickness: 0.013,
            colorHex: cfg.clothColorHex,
            trimHex: cfg.trimColorHex,
            weights: boneWeight(side === 'L' ? 'knee_L' : 'knee_R', side === 'L' ? 'hip_L' : 'hip_R', 0.25),
            samplePoint: (u, v) => {
              const ang = Math.PI * 0.5 + (u - 0.5) * Math.PI * 0.95;
              const vS = (v - 0.5) * 2;
              const dome = (1 - vS * vS * 0.65) * Math.cos((u - 0.5) * Math.PI * 0.6);
              const r = sampleSliceRadius(knSlice, ang) + 0.016 + dome * 0.022;
              const px = knSlice.centerX + Math.cos(ang) * r + sSign * (vS * vS < 0.2 ? 0 : 0.004);
              const py = kn[1] + vS * 0.068;
              const pz = knSlice.centerZ + Math.sin(ang) * r;
              const isEdge = v < 0.16 || v > 0.84 || u < 0.14 || u > 0.86;
              return {
                pos: [px, py, pz],
                out: [Math.cos(ang), vS * 0.25, Math.sin(ang)],
                isTrim: isEdge ? 0.95 : 0,
                shade: 1.08,
              };
            },
          });
        }
        extras.push(poleyns);
      }

      const bottomPiece = buildPieceFromParts(
        {
          id: `bottom_${cfg.bottom}`,
          label: cfg.bottom,
          slot: 'bottom',
          roughness: isPlate ? 0.30 : 0.86,
          metalness: isPlate ? 0.82 : 0.02,
          clearcoat: isPlate ? 0.25 : 0.0,
          sheen: isPlate ? 0.0 : 0.3,
          sheenColorHex: '#5e646e',
        },
        [bottomShell, ...extras]
      );
      if (bottomPiece) {
        if (isPlate) {
          stripSoftBodyWeightsToCore(
            bottomPiece.skinIndices,
            bottomPiece.skinWeights,
            BONE_ORDER.length,
            BONE_INDEX_BY_ID.pelvis
          );
        }
        pieces.push(bottomPiece);
      }
    }
  }

  // 4. Boots / Sabatons — thick folded cuff rings + ankle straps + chunky solid soles & heels!
  if (cfg.boots !== 'none') {
    const isPlate = cfg.boots === 'plate-sabatons';
    const cuffY = ankleY + (kneeY - ankleY) * 0.60;
    const bootColor = isPlate ? cfg.clothColorHex : '#3a261b';

    const bootShell = extractConformalPart(
      bodyMesh,
      bodySkinning,
      {
        id: `boots_${cfg.boots}`,
        label: cfg.boots,
        slot: 'boots',
        roughness: isPlate ? 0.26 : 0.58,
        metalness: isPlate ? 0.85 : 0.08,
        clearcoat: isPlate ? 0.30 : 0.14,
        baseColorHex: bootColor,
        trimColorHex: cfg.trimColorHex,
        evaluateVertex: (_v, _x, y, _z, reg) => {
          if (reg !== 11 && !(reg === 10 && y <= cuffY)) return null;
          if (y > cuffY) return null;
          const isCuff = smoothstep(cuffY - 0.032, cuffY, y);
          return {
            offset: (isPlate ? 0.011 : 0.008) + isCuff * 0.004,
            trimFactor: isCuff * (isPlate ? 0.9 : 0.35),
            shade: y < 0.022 ? 0.7 : 1.0,
          };
        },
      },
      coveredMask
    );

    const extras = createEmptyPart();
    for (const side of ['L', 'R'] as const) {
      const an = side === 'L' ? ankleL : ankleR;
      const ft = side === 'L' ? footL : footR;
      const legBone = side === 'L' ? 'ankle_L' : 'ankle_R';
      const kneeBone = side === 'L' ? 'knee_L' : 'knee_R';
      const footBone = side === 'L' ? 'foot_L' : 'foot_R';

      const calfSlice = sampleBodySlice(bodyMesh, cuffY - 0.015, 0.032, {
        regions: [10],
        minX: side === 'L' ? 0.01 : undefined,
        maxX: side === 'R' ? -0.01 : undefined,
        centerX: an[0],
        centerZ: an[2],
        fallbackRx: 0.056,
        fallbackRz: 0.060,
      });

      // Thick folded-over cuff collar at top of boot / shin guard
      appendSolidLoft(
        extras,
        [
          {
            y: cuffY - 0.048,
            cx: calfSlice.centerX,
            cz: calfSlice.centerZ,
            thickness: isPlate ? 0.012 : 0.010,
            sample: (th) => {
              const r = sampleSliceRadius(calfSlice, th) + 0.016;
              return { rx: r, rz: r, colorHex: bootColor, shade: 0.92 };
            },
            weights: () => boneWeight(kneeBone, legBone, 0.5),
          },
          {
            y: cuffY - 0.012,
            cx: calfSlice.centerX,
            cz: calfSlice.centerZ,
            thickness: 0.013,
            sample: (th) => {
              const r = sampleSliceRadius(calfSlice, th) + 0.022;
              return { rx: r, rz: r, colorHex: isPlate ? cfg.trimColorHex : '#4a3222', shade: 1.05 };
            },
            weights: () => boneWeight(kneeBone, legBone, 0.45),
          },
          {
            y: cuffY + 0.018,
            cx: calfSlice.centerX,
            cz: calfSlice.centerZ,
            thickness: 0.011,
            sample: (th) => {
              const r = sampleSliceRadius(calfSlice, th) + 0.024;
              return { rx: r, rz: r, colorHex: isPlate ? cfg.trimColorHex : '#523828', shade: 1.08 };
            },
            weights: () => boneWeight(kneeBone, legBone, 0.4),
          },
        ],
        22
      );

      // Thick sole platform + distinct heel block grounded cleanly
      const midFootZ = an[2] * 0.35 + ft[2] * 0.65;
      appendSolidBox(extras, {
        center: [an[0], 0.012, midFootZ],
        size: [0.098, 0.024, 0.245],
        colorHex: isPlate ? '#26292d' : '#1f1612',
        weights: boneWeight(footBone, legBone, 0.35),
      });
      appendSolidBox(extras, {
        center: [an[0], 0.018, an[2] - 0.022],
        size: [0.088, 0.036, 0.082],
        colorHex: isPlate ? '#1f2328' : '#19110e',
        weights: boneWeight(legBone),
      });
      // Ankle strap buckle
      appendSolidBox(extras, {
        center: [an[0] + (side === 'L' ? 0.056 : -0.056), an[1] + 0.02, an[2] + 0.01],
        size: [0.016, 0.028, 0.032],
        colorHex: cfg.trimColorHex,
        weights: boneWeight(legBone),
      });
    }

    const bootPiece = buildPieceFromParts(
      {
        id: `boots_${cfg.boots}`,
        label: cfg.boots,
        slot: 'boots',
        roughness: isPlate ? 0.26 : 0.58,
        metalness: isPlate ? 0.85 : 0.08,
        clearcoat: isPlate ? 0.30 : 0.14,
      },
      [bootShell, extras]
    );
    if (bootPiece) pieces.push(bootPiece);
  }

  // 5. Gloves / Gauntlets — flared armored steel bracers / folded leather cuffs!
  if (cfg.gloves !== 'none') {
    const isPlate = cfg.gloves === 'plate-gauntlets';
    const bracerY = wristY + (elbowY - wristY) * 0.48;
    const gloveColor = isPlate ? cfg.clothColorHex : '#422e22';

    const gloveShell = extractConformalPart(
      bodyMesh,
      bodySkinning,
      {
        id: `gloves_${cfg.gloves}`,
        label: cfg.gloves,
        slot: 'gloves',
        roughness: isPlate ? 0.26 : 0.62,
        metalness: isPlate ? 0.85 : 0.08,
        clearcoat: isPlate ? 0.30 : 0.12,
        baseColorHex: gloveColor,
        trimColorHex: cfg.trimColorHex,
        evaluateVertex: (_v, _x, y, _z, reg) => {
          if (reg !== 8 && !(reg === 7 && y <= bracerY)) return null;
          if (y > bracerY) return null;
          const cuff = smoothstep(bracerY - 0.026, bracerY, y);
          return {
            offset: (isPlate ? 0.0068 : 0.0044) + cuff * 0.0038,
            trimFactor: cuff * (isPlate ? 0.9 : 0.45),
            shade: isPlate ? 1.03 : 0.95,
          };
        },
      },
      coveredMask
    );

    // Flared sculpted bracer cuff oriented along the actual angled A-pose forearm
    const cuffs = createEmptyPart();
    for (const side of ['L', 'R'] as const) {
      const el = side === 'L' ? elL : elR;
      const wr = side === 'L' ? wrL : wrR;
      const start: [number, number, number] = [
        wr[0] * 0.88 + el[0] * 0.12,
        wr[1] * 0.88 + el[1] * 0.12,
        wr[2] * 0.88 + el[2] * 0.12,
      ];
      const end: [number, number, number] = [
        wr[0] * 0.46 + el[0] * 0.54,
        wr[1] * 0.46 + el[1] * 0.54,
        wr[2] * 0.46 + el[2] * 0.54,
      ];
      appendAngledCuffTube(cuffs, {
        startCenter: start,
        endCenter: end,
        startRadius: isPlate ? 0.038 : 0.034,
        endRadius: isPlate ? 0.056 : 0.048,
        thickness: isPlate ? 0.009 : 0.007,
        colorHex: gloveColor,
        trimHex: cfg.trimColorHex,
        weights: boneWeight(side === 'L' ? 'elbow_L' : 'elbow_R', side === 'L' ? 'wrist_L' : 'wrist_R', 0.55),
        segments: 18,
        rings: 4,
      });
    }

    const glovePiece = buildPieceFromParts(
      {
        id: `gloves_${cfg.gloves}`,
        label: cfg.gloves,
        slot: 'gloves',
        roughness: isPlate ? 0.26 : 0.62,
        metalness: isPlate ? 0.85 : 0.08,
        clearcoat: isPlate ? 0.30 : 0.12,
      },
      [gloveShell, cuffs]
    );
    if (glovePiece) pieces.push(glovePiece);
  }

  // 6. Optional Draped Cloak / Shoulder Mantle (standalone removable slot!)
  if (cfg.capeStyle && cfg.capeStyle !== 'none') {
    const isLong = cfg.capeStyle === 'long-cloak';
    const capePart = createEmptyPart();
    const chestSlice = sampleBodySlice(bodyMesh, shoulderY - 0.02, 0.05, { regions: [2, 3] });
    const shSpan = Math.max(0.18, Math.abs(shL[0] - shR[0]) * 0.56);
    const capeColor =
      cfg.top === 'plate-cuirass' ? '#6c2429' : cfg.top === 'arcane-robe' ? '#242c4c' : '#2d4534';

    appendDrapedCloakSheet(capePart, {
      topY: neckY - 0.035,
      bottomY: isLong ? Math.max(0.24, ankleY + 0.18) : chestY - 0.24,
      shoulderHalfW: shSpan + 0.02,
      bottomHalfW: isLong ? shSpan + 0.19 : shSpan + 0.08,
      backZAtTop: chestSlice.minZ - 0.028,
      backZAtBottom: chestSlice.minZ - (isLong ? 0.18 : 0.10),
      thickness: 0.010,
      colorHex: capeColor,
      trimHex: cfg.trimColorHex,
      pleats: isLong ? 9 : 6,
      isLong,
    });

    // Twin shoulder clasps anchoring the cloak visually to the front collarbone
    for (const side of [-1, 1] as const) {
      appendSolidBox(capePart, {
        center: [side * (shSpan * 0.44), neckY - 0.075, chestSlice.maxZ + 0.028],
        size: [0.028, 0.028, 0.016],
        colorHex: cfg.trimColorHex,
        weights: boneWeight('chest'),
      });
    }

    const capePiece = buildPieceFromParts(
      {
        id: `cape_${cfg.capeStyle}`,
        label: cfg.capeStyle,
        slot: 'cape',
        roughness: 0.90,
        metalness: 0.0,
        sheen: 0.65,
        sheenColorHex: cfg.trimColorHex,
      },
      [capePart]
    );
    if (capePiece) pieces.push(capePiece);
  }

  // 7. Compute boundary-safe face mask ONLY when actual skin-covering clothing is equipped
  const totalBodyTris = bodyMesh.indices.length / 3;
  const anyCovered = coveredMask.some((flag) => flag === 1);
  if (!cfg.hideCoveredSkin || !anyCovered) {
    return {
      maskedBodyMesh: bodyMesh,
      bodySkinning,
      pieces,
      hiddenBodyTriangleCount: 0,
      visibleBodyTriangleCount: totalBodyTris,
    };
  }

  const boundaryMargin = new Uint8Array(vCount);
  const bIdx = bodyMesh.indices;
  for (let t = 0; t < bIdx.length; t += 3) {
    const a = bIdx[t];
    const b = bIdx[t + 1];
    const c = bIdx[t + 2];
    const ca = coveredMask[a];
    const cb = coveredMask[b];
    const cc = coveredMask[c];
    if ((ca || cb || cc) && !(ca && cb && cc)) {
      if (ca) boundaryMargin[a] = 1;
      if (cb) boundaryMargin[b] = 1;
      if (cc) boundaryMargin[c] = 1;
    }
  }

  const keptIndices: number[] = [];
  let hiddenBodyTriangleCount = 0;
  for (let t = 0; t < bIdx.length; t += 3) {
    const a = bIdx[t];
    const b = bIdx[t + 1];
    const c = bIdx[t + 2];
    const deepA = coveredMask[a] === 1 && boundaryMargin[a] === 0;
    const deepB = coveredMask[b] === 1 && boundaryMargin[b] === 0;
    const deepC = coveredMask[c] === 1 && boundaryMargin[c] === 0;
    if (deepA && deepB && deepC) {
      hiddenBodyTriangleCount++;
      continue;
    }
    keptIndices.push(a, b, c);
  }

  const maskedBodyMesh: MeshData = {
    ...bodyMesh,
    indices: new Uint32Array(keptIndices),
  };

  return {
    maskedBodyMesh,
    bodySkinning,
    pieces,
    hiddenBodyTriangleCount,
    visibleBodyTriangleCount: keptIndices.length / 3,
  };
}
