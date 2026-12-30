import { bell, clamp, mix, smoothstep, Vec3 } from '../geometry/math';

export type AnatomicalRegionId =
  | 0  // Head
  | 1  // Neck
  | 2  // Upper Torso / Chest / Back
  | 3  // Abdomen & Obliques
  | 4  // Pelvis & Glutes
  | 5  // Shoulder & Deltoid
  | 6  // Upper Arm
  | 7  // Forearm & Elbow
  | 8  // Hand & Digits
  | 9  // Thigh & Hip Junction
  | 10 // Knee & Calf
  | 11;// Ankle & Foot

export const ANATOMICAL_REGION_NAMES: readonly string[] = [
  'Head & Cranium',
  'Neck & Traps',
  'Upper Torso & Thorax',
  'Abdomen & Obliques',
  'Pelvis & Glutes',
  'Shoulders & Deltoids',
  'Upper Arms',
  'Elbows & Forearms',
  'Hands & Digits',
  'Thighs & Hips',
  'Knees & Calves',
  'Ankles & Feet',
];

/**
 * High-contrast muted studio palette per anatomical region (linear RGB 0..1)
 * used for topology & sculpting zone inspection in ExperimentalMeshPreview.
 */
export const ANATOMICAL_REGION_COLORS: readonly [number, number, number][] = [
  [0.78, 0.72, 0.56], // 0 Head - warm sand
  [0.64, 0.68, 0.52], // 1 Neck - muted olive
  [0.72, 0.44, 0.38], // 2 Upper Torso - terracotta
  [0.68, 0.58, 0.40], // 3 Abdomen - ochre
  [0.54, 0.42, 0.64], // 4 Pelvis - dusty plum
  [0.80, 0.56, 0.34], // 5 Shoulder - amber bronze
  [0.36, 0.60, 0.72], // 6 Upper Arm - steel blue
  [0.32, 0.68, 0.62], // 7 Forearm - teal
  [0.76, 0.66, 0.72], // 8 Hand - pale rose
  [0.42, 0.64, 0.44], // 9 Thigh - sage green
  [0.38, 0.52, 0.74], // 10 Calf - slate blue
  [0.70, 0.50, 0.46], // 11 Foot - clay
];

/**
 * Normalized radial falloff in an axis-aligned 3D ellipsoid.
 * Returns 1 at `center`, tapering C1-smoothly to 0 at boundary distance = 1.
 */
export function ellipsoidInfluence(p: Vec3, center: Vec3, radii: Vec3): number {
  const dx = (p.x - center.x) / Math.max(1e-5, radii.x);
  const dy = (p.y - center.y) / Math.max(1e-5, radii.y);
  const dz = (p.z - center.z) / Math.max(1e-5, radii.z);
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d >= 1) return 0;
  const t = 1 - d;
  return t * t * (3 - 2 * t);
}

/**
 * Smooth tapered anatomical capsule field (useful for strap muscles like
 * sternocleidomastoid, rectus femoris, brachioradialis, or Achilles tendon).
 */
export function capsuleInfluence(
  p: Vec3,
  a: Vec3,
  b: Vec3,
  radiusA: number,
  radiusB: number
): number {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const abZ = b.z - a.z;
  const lenSq = abX * abX + abY * abY + abZ * abZ;
  const h = clamp(
    ((p.x - a.x) * abX + (p.y - a.y) * abY + (p.z - a.z) * abZ) / Math.max(1e-8, lenSq),
    0,
    1
  );
  const cx = a.x + abX * h;
  const cy = a.y + abY * h;
  const cz = a.z + abZ * h;
  const r = Math.max(1e-5, mix(radiusA, radiusB, h));
  const dist = Math.hypot(p.x - cx, p.y - cy, p.z - cz) / r;
  if (dist >= 1) return 0;
  const s = 1 - dist;
  return s * s * (3 - 2 * s);
}

/**
 * Directional bulge/indentation mask weighting alignment of `dir` with `axis`.
 */
export function directionalMask(
  cosAngle: number,
  minCos = 0.0,
  maxCos = 0.85
): number {
  return smoothstep(minCos, maxCos, cosAngle);
}

/**
 * Curvature-aware blend scalar: suppresses sharp muscle indentations as bodyFat increases
 * while enhancing muscular ridge definition when muscularity increases and bodyFat is low.
 */
export function computeSculptMixFactors(
  muscularity: number,
  bodyFat: number,
  anatomicalRefinement = 1.0
): {
  muscleGain: number;
  fatGain: number;
  grooveSharpness: number;
  refinement: number;
} {
  const ref = clamp(anatomicalRefinement, 0, 1);
  const m = clamp(muscularity, 0, 1);
  const f = clamp(bodyFat, 0, 1);
  return {
    muscleGain: m * (0.35 + 0.65 * ref),
    fatGain: f * (0.4 + 0.6 * ref),
    // Subcutaneous adipose softens tendon/intermuscular grooves without deleting bony landmarks
    grooveSharpness: clamp((0.35 + 0.65 * m) * (1 - 0.58 * f) * ref, 0, 1),
    refinement: ref,
  };
}

/**
 * Bilaterally symmetric torso surface sculpt delta evaluated from anatomical coordinates.
 * Separates skeletal/structural landmarks, independent muscular hypertrophy, and adipose pads.
 */
export interface TorsoSculptContext {
  v: number;           // normalized torso height 0 (crotch) .. 1 (neck base)
  sinT: number;        // lateral sin(theta): +1 left (+X), -1 right (-X)
  cosT: number;        // anterior cos(theta): +1 front (+Z), -1 back (-Z)
  isFemale: boolean;
  muscleGain: number;
  fatGain: number;
  grooveSharpness: number;
  refinement: number;
  chestScale: number;
  massScale: number;
}

export function evaluateTorsoSurfaceSculpt(ctx: TorsoSculptContext): {
  dX: number;
  dY: number;
  dZ: number;
} {
  const { v, sinT, cosT, isFemale, muscleGain, fatGain, grooveSharpness, refinement, chestScale, massScale } = ctx;
  const absS = Math.abs(sinT);
  const signS = sinT >= 0 ? 1 : -1;

  let dX = 0;
  let dY = 0;
  let dZ = 0;

  if (cosT > 0) {
    const fMask = smoothstep(0.05, 0.72, cosT);

    // 1. Clavicle collar ridge & suprasternal notch (structural skeletal landmark)
    const clavAngleV = 0.855 + 0.025 * absS;
    const clavRidge =
      0.0055 * refinement * bell((v - clavAngleV) / 0.028) * smoothstep(0.14, 0.65, absS) * (1 - smoothstep(0.82, 0.98, absS));
    const supraclavHollow =
      0.004 * refinement * bell((v - (clavAngleV + 0.036)) / 0.026) * smoothstep(0.18, 0.62, absS) * (1 - smoothstep(0.76, 0.94, absS));
    const jugularNotch =
      (0.0055 + 0.002 * grooveSharpness) * bell((v - 0.86) / 0.026) * bell(sinT / 0.14);

    // 2. Sternum / linea alba medial furrow
    const sternumFurrow =
      (0.0025 + 0.0048 * grooveSharpness) * bell(sinT / 0.13) * smoothstep(0.45, 0.58, v) * (1 - smoothstep(0.78, 0.87, v));
    const lineaAlba =
      0.003 * grooveSharpness * bell(sinT / 0.10) * smoothstep(0.24, 0.34, v) * (1 - smoothstep(0.56, 0.66, v));

    // 3. Sex-dimorphic chest: Pectoral fan + deltopectoral sweep vs teardrop anatomical breast
    let chestRelief = 0;
    if (isFemale) {
      const breastBand = bell((v - 0.635) / 0.088) * (0.84 + 0.28 * smoothstep(0.56, 0.66, v));
      const breastLateral = bell((absS - 0.42) / 0.25);
      // Gravity-weighted fullness slightly lower & softer below nipple axis
      const gravityDrop = smoothstep(0.72, 0.56, v) * 0.006;
      const breastVol =
        (0.024 + 0.013 * clamp(massScale - 0.72, 0, 0.7) + 0.014 * fatGain) *
        clamp(chestScale, 0.82, 1.24);
      chestRelief = (breastVol * breastBand + gravityDrop * breastBand) * breastLateral;
    } else {
      // Fan-shaped pectoral sweeping outward toward anterior deltoid insertion
      const pecTop = mix(0.79, 0.82, smoothstep(0.4, 0.85, absS));
      const pecBot = mix(0.58, 0.63, smoothstep(0.5, 0.9, absS));
      const pecBand = smoothstep(pecBot - 0.04, pecBot + 0.05, v) * (1 - smoothstep(pecTop - 0.03, pecTop + 0.05, v));
      const pecPlate = bell((absS - 0.45) / 0.34) * smoothstep(0.08, 0.22, absS);
      const pecDepth = (0.005 + 0.015 * muscleGain + 0.004 * fatGain) * clamp(chestScale, 0.8, 1.28);
      // Infrapectoral tuck right under pec border
      const underPec = -0.0032 * grooveSharpness * bell((v - (pecBot - 0.015)) / 0.025) * pecPlate;
      chestRelief = pecDepth * pecBand * pecPlate + underPec;
    }

    // 4. Rectus abdominis & lower rib costal arch (Muscle vs Adipose independence)
    const costalArch =
      0.004 * grooveSharpness * bell((v - 0.52 - 0.06 * absS) / 0.03) * smoothstep(0.1, 0.6, absS);
    const rectusAbs =
      0.0042 * muscleGain * (1 - 0.5 * fatGain) * smoothstep(0.20, 0.30, v) * (1 - smoothstep(0.50, 0.58, v)) *
      bell((absS - 0.22) / 0.16);
    // Adipose belly apron (soft lower abdominal & periumbilical volume independent of muscle)
    const bellyFat =
      (0.026 * fatGain + 0.004 * clamp(massScale - 1, 0, 0.4)) *
      bell((v - 0.27) / 0.145) *
      bell(sinT / 0.68);
    // Inguinal crease / iliac line sloping down toward pubis
    const inguinalV = 0.0035 * grooveSharpness * bell((v - (0.06 + 0.18 * absS)) / 0.025) * smoothstep(0.18, 0.72, absS);

    dZ += (clavRidge - supraclavHollow - jugularNotch - sternumFurrow - lineaAlba + chestRelief + costalArch + rectusAbs + bellyFat - inguinalV) * fMask;
  } else {
    const bMask = smoothstep(-0.08, -0.72, cosT);

    // 1. Trapezius diamond hood & spinal erector column + midline furrow
    const spinalFurrow =
      (0.004 + 0.0055 * grooveSharpness) * bell(sinT / 0.18) * smoothstep(0.14, 0.28, v) * (1 - smoothstep(0.84, 0.96, v));
    const erectorRidges =
      0.0055 * (0.4 + 0.6 * muscleGain) * refinement * bell((absS - 0.24) / 0.18) * smoothstep(0.16, 0.30, v) * (1 - smoothstep(0.75, 0.90, v));

    // 2. Scapula shoulder blades (subtle anatomical plane, avoiding kyphotic hump)
    const scapula =
      (0.0024 + 0.0032 * muscleGain * (1 - 0.45 * fatGain)) *
      refinement *
      bell((v - 0.75) / 0.11) *
      bell((absS - 0.50) / 0.24);

    // 3. Sacral dimples / sacral diamond flatness (prevents sharp shelf!)
    const sacrumFlatten =
      -0.0038 * refinement * bell((v - 0.18) / 0.085) * bell(sinT / 0.34);

    // 4. Broad rounded gluteal lobes flowing continuously downward from sacrum to saddle
    const gluteVert = smoothstep(-0.04, 0.065, v) * (1 - smoothstep(0.115, 0.245, v));
    const gluteLobe = bell((absS - 0.42) / 0.36);
    const natalCleft =
      (0.010 + 0.0025 * refinement) * bell(sinT / 0.14) * smoothstep(0.0, 0.045, v) * (1 - smoothstep(0.11, 0.21, v));
    const gluteVol =
      ((isFemale ? 0.017 : 0.011) + 0.0075 * muscleGain + 0.011 * fatGain) *
      refinement *
      gluteVert *
      gluteLobe;

    // Gentle outward gluteal width rounding on posterior-lateral edge
    dX += signS * 0.004 * refinement * gluteVert * bell((absS - 0.68) / 0.24) * (-cosT);
    dZ += (erectorRidges + scapula + gluteVol + sacrumFlatten - spinalFurrow - natalCleft) * bMask;
  }

  // Lateral flank / obliques / latissimus dorsi / love-handle adipose (wraps smoothly side-to-side!)
  const latMask = smoothstep(0.45, 0.96, absS);
  const latissimus =
    0.009 * muscleGain * refinement * smoothstep(0.50, 0.72, v) * (1 - smoothstep(0.76, 0.88, v)) * latMask * smoothstep(0.25, -0.45, cosT);
  const oblique =
    0.0045 * muscleGain * (1 - 0.3 * fatGain) * bell((v - 0.34) / 0.10) * latMask * smoothstep(-0.35, 0.55, cosT);
  const flankAdipose =
    0.015 * fatGain * bell((v - 0.27) / 0.13) * latMask;
  dX += signS * (latissimus + oblique + flankAdipose);

  // Subtle upward trapezius shoulder hood along top ridge v = 0.85..0.95
  const trapLift =
    0.007 * (0.4 + 0.6 * muscleGain) * refinement * bell((v - 0.91) / 0.045) * bell((absS - 0.52) / 0.28) * smoothstep(0.2, -0.5, cosT);
  dY += trapLift;

  return { dX, dY, dZ };
}

/**
 * Computes discrete mean-curvature proxy per vertex using umbrella difference
 * (sum(neighbor - p) · normal), returning signed scalar in [-1, 1] for visualization.
 */
export function computeVertexCurvature(
  positions: Float32Array,
  normals: Float32Array,
  indices: Uint32Array
): Float32Array {
  const nVerts = positions.length / 3;
  const sumX = new Float32Array(nVerts);
  const sumY = new Float32Array(nVerts);
  const sumZ = new Float32Array(nVerts);
  const deg = new Uint16Array(nVerts);

  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];
    const pairs: [number, number][] = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [u, v] of pairs) {
      sumX[u] += positions[v * 3];
      sumY[u] += positions[v * 3 + 1];
      sumZ[u] += positions[v * 3 + 2];
      deg[u]++;
      sumX[v] += positions[u * 3];
      sumY[v] += positions[u * 3 + 1];
      sumZ[v] += positions[u * 3 + 2];
      deg[v]++;
    }
  }

  const out = new Float32Array(nVerts);
  for (let i = 0; i < nVerts; i++) {
    const d = deg[i];
    if (d === 0) continue;
    const o = i * 3;
    const lx = sumX[i] / d - positions[o];
    const ly = sumY[i] / d - positions[o + 1];
    const lz = sumZ[i] / d - positions[o + 2];
    const len = Math.hypot(lx, ly, lz);
    if (len < 1e-8) continue;
    // Convex bumps curve away from normal (neighbor avg sits BEHIND normal -> dot < 0),
    // Concave valleys/grooves curve inward (neighbor avg sits AHEAD of normal -> dot > 0)
    const dot = -(lx * normals[o] + ly * normals[o + 1] + lz * normals[o + 2]);
    // Normalize smoothly against local edge scale (~0.015 m typical)
    out[i] = clamp(dot * 85, -1, 1);
  }
  return out;
}
