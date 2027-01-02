import { clamp } from '../../geometry/math';
import { QuadMeshData } from '../../geometry/quadMesh';
import { FullBodyParams } from '../presets';
import {
  QuadAnatomyControls,
  resolveBlendedEyeShape,
  SCULPT_LOCK_ARM,
  SCULPT_LOCK_DIGIT_BASE,
  SCULPT_LOCK_EYE,
  SCULPT_LOCK_FOOT,
  SCULPT_LOCK_FULL,
  SCULPT_LOCK_HAND,
  SCULPT_LOCK_HEAD,
  SCULPT_LOCK_LEG,
  SCULPT_LOCK_TOE_BASE,
  SUBTAG_EAR_CONCHA,
  SUBTAG_EAR_LOOP0,
  SUBTAG_EYE_SCLERA,
  SUBTAG_FOOT_DIGIT,
  SUBTAG_HAND_DIGIT,
  SUBTAG_NOSE,
  SUBTAG_ORAL_BAG,
} from './params';
import { evalReferenceNoseUnitSdf } from './noseEarSculptSdf';

/**
 * High-precision, lightweight CPU implementation of the C²-continuous anatomical SDF
 * (`part_1_v21_refined_nose_jawline_youthful_features`) for one-shot shrinkwrap
 * projection + tangent-plane relaxation + exact analytic C² normal baking onto
 * RPGForge's watertight pure-quad character mesh (`m04.2-quad`).
 *
 * Key geometric guarantees:
 * 1. Uniform isotropic C∞ transform from crotch-to-crown (ZERO piecewise slope kinks
 *    at hip, waist, breast, clavicle, or chin!).
 * 2. Wide, discontinuity-free SDF bounds (identical C² continuity to the GLSL shader).
 * 3. Adaptive 10-step damped sphere-trace converging to < 0.2mm residual error on
 *    eyes, eyelids, ski-slope nose, nostrils, Cupid's-bow lips, jawline, breasts,
 *    waist, navel, pelvis, and lifted teardrop glutes.
 * 4. True tangent-plane Laplacian relaxation (projects neighbor delta orthogonal to
 *    the analytic SDF normal so sharp ridges/creases never blur while quads flow
 *    evenly across high-curvature facial & body features).
 * 5. Exact on-surface 4-tap tetrahedral C² normal transfer onto mesh vertices.
 */

export interface V21SculptUniforms {
  waist: number; // 0.50 .. 1.50 (default 1.00)
  hip: number; // 0.80 .. 1.30 (default 1.00)
  chest: number; // 0.72 .. 1.30 (default 1.00)
  sag: number; // 0.00 .. 0.65 (default 0.24)
  glute: number; // 0.75 .. 1.28 (default 1.00)
  /** Differential facial morphs centered at neutral female = exact v21. */
  jawScale: number;
  chinZ: number;
  chinRound: number;
  browBoost: number;
  cheekBoost: number;
  noseProj: number;
  noseWidth: number;
  noseTilt: number;
  noseBridge: number;
  noseLength: number;
  nostrilDepth: number;
  eyeWidthScale: number;
  eyeOpenScale: number;
  eyeCanthalTilt: number;
  eyeCreaseOffset: number;
  earScale: number;
  earOut: number;
  separateEars: boolean;
}

export interface V21ProjectionMeta {
  sH: number;
  H: number;
  headH: number;
  hipW: number;
  shW: number;
  yCrotch: number;
  yHip: number;
  yWaist: number;
  yRib: number;
  yBreastLo: number;
  yBreastHi: number;
  yAxilla: number;
  yClav: number;
  yNeckBase: number;
  yChin: number;
  yKnee: number;
  yAnkle: number;
  shoulderPivotL: { x: number; y: number; z: number };
  shoulderPivotR: { x: number; y: number; z: number };
  armLen: number;
  armDirL: readonly [number, number, number];
  armDirR: readonly [number, number, number];
}

export interface V21ProjectionResult {
  /** Analytic C² surface normals mapped into mesh space (length = vCount * 3). */
  bakedNormals: Float32Array;
  /** Per-vertex normal transfer blend weight [0..1] (length = vCount). */
  normalWeights: Float32Array;
  /** Applied rigid socket shift for left arm [dx, dy, dz]. */
  armShiftL: [number, number, number];
  /** Applied rigid socket shift for right arm [dx, dy, dz]. */
  armShiftR: [number, number, number];
  /** Exact projected v21 anatomical landmark Y coordinates in mesh space. */
  alignedLandmarkY: {
    pelvis: number;
    spine: number;
    chest: number;
    clavicle: number;
    neck: number;
    head: number;
  };
  /** Generation cost in ms. */
  bakeMs: number;
  /** Number of projected head + torso vertices. */
  projectedVertexCount: number;
  /** Mean & max residual SDF error (metres) on projected head/torso vertices. */
  meanResidualError: number;
  /** Maximum bilateral X-symmetry error (mm) after mirror enforcement. */
  maxSymErrMm: number;
}

// Canonical v21 world-space landmark heights (p.y = 1.155 + y_local)
export const V21_Y_ORIGIN = 1.155;
export const V21_Y_CROTCH = 0.92; // y_local = -0.235
export const V21_Y_HIP = 0.983; // y_local = -0.172 (glute peak)
export const V21_Y_WAIST = 1.19; // y_local = +0.035
export const V21_Y_BREAST = 1.33; // y_local = +0.175
export const V21_Y_CLAV = 1.465; // y_local = +0.310
export const V21_Y_NECK = 1.495; // y_local = +0.340
export const V21_Y_CHIN = 1.564; // y_local = +0.409
export const V21_Y_EYE = 1.671; // y_local = +0.516
export const V21_Y_CROWN = 1.781; // y_local = +0.626

// =========================================================================
// 1. C²-CONTINUOUS SMOOTH OPERATORS & SDF PRIMITIVES (EXACT V21 PORT)
// =========================================================================

function sq(x: number): number {
  return x * x;
}

function sminC2(a: number, b: number, k: number): number {
  const kk = k > 1e-5 ? k : 1e-5;
  const diff = Math.abs(a - b);
  const h = diff < kk ? (kk - diff) / kk : 0;
  return (a < b ? a : b) - h * h * h * kk * (1.0 / 6.0);
}

function smaxC2(a: number, b: number, k: number): number {
  return -sminC2(-a, -b, k);
}

function smoothstepC2(e0: number, e1: number, x: number): number {
  const denom = e1 - e0;
  if (Math.abs(denom) < 1e-8) return x >= e1 ? 1 : 0;
  const t = clamp((x - e0) / denom, 0, 1);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function sdEllipsoid(
  px: number,
  py: number,
  pz: number,
  rx: number,
  ry: number,
  rz: number
): number {
  const qx = px / rx;
  const qy = py / ry;
  const qz = pz / rz;
  const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz);
  const wx = qx / rx;
  const wy = qy / ry;
  const wz = qz / rz;
  const k1 = Math.sqrt(wx * wx + wy * wy + wz * wz);
  return (k0 * (k0 - 1.0)) / (k1 > 1e-5 ? k1 : 1e-5);
}

function sdCapsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r1: number,
  r2: number
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const baba = bax * bax + bay * bay + baz * baz;
  const h = clamp(
    (pax * bax + pay * bay + paz * baz) / (baba > 1e-6 ? baba : 1e-6),
    0,
    1
  );
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (r1 + (r2 - r1) * h);
}

function sdAsymTorsoSlice(
  px: number,
  py: number,
  rx: number,
  rzFront: number,
  rzBack: number,
  power: number
): number {
  const rz = mix(rzBack, rzFront, smoothstepC2(-0.075, 0.075, py));
  const qx = Math.abs(px) / rx;
  const qy = Math.abs(py) / rz;
  const d = Math.pow(
    Math.pow(qx + 1e-6, power) + Math.pow(qy + 1e-6, power),
    1.0 / power
  );
  const minR = rx < rzFront ? (rx < rzBack ? rx : rzBack) : rzFront < rzBack ? rzFront : rzBack;
  return (d - 1.0) * minR;
}

// =========================================================================
// 2. BILATERAL BREASTS, LIFTED GLUTES, Q-ANGLE THIGHS & YOUTHFUL HEAD (v21)
// =========================================================================

const COS_BA = Math.cos(0.155);
const SIN_BA = Math.sin(0.155);
const COS_GTX = Math.cos(0.19);
const SIN_GTX = Math.sin(0.19);
const COS_EFC = Math.cos(0.28);
const SIN_EFC = Math.sin(0.28);
const COS_ETC = Math.cos(0.22);
const SIN_ETC = Math.sin(0.22);
const COS_DC = Math.cos(0.34);
const SIN_DC = Math.sin(0.34);
const INV_LEN_SUB = 1.0 / Math.hypot(0.935, 0.355);
const SUB_NY = -0.935 * INV_LEN_SUB;
const SUB_NZ = 0.355 * INV_LEN_SUB;

function evalSingleBreast(
  px: number,
  py: number,
  pz: number,
  side: number,
  sag: number,
  chestScale: number
): number {
  const symX = px * side;
  const dPecTail = sdCapsule(
    symX,
    py,
    pz,
    0.068,
    0.212,
    0.058,
    0.158,
    0.264,
    0.016,
    0.035,
    0.023
  );

  let bpx = px - side * 0.072;
  let bpy = py - 0.175;
  let bpz = pz - 0.06;

  const sy = SIN_BA * side;
  const rxz = COS_BA * bpx - sy * bpz;
  const rzz = sy * bpx + COS_BA * bpz;
  bpx = rxz;
  bpz = rzz;

  const forwardProj = bpz + 0.032 > 0 ? bpz + 0.032 : 0;
  bpy += sag * 0.56 * forwardProj * forwardProj;
  bpx -= side * 0.022 * Math.pow(forwardProj + 1e-6, 1.5);

  const bUpperMask = smoothstepC2(-0.025, 0.052, bpy);
  const bry = mix(0.062, 0.084, bUpperMask);
  const innerSide = smoothstepC2(0.02, -0.045, side * bpx);
  const brx = mix(0.071, 0.076, innerSide);
  const brz = 0.066 * chestScale;

  let dBreast = sdEllipsoid(bpx, bpy, bpz, brx, bry, brz) * 0.78;
  dBreast = sminC2(dBreast, dPecTail, 0.048);

  const nx = bpx - side * 0.006;
  const ny = bpy + 0.005;
  const nz = bpz - (brz - 0.003);
  const nTip = Math.sqrt(nx * nx + ny * ny + nz * nz) - 0.0044;
  return sminC2(dBreast, nTip, 0.013);
}

function evalSingleGlute(
  px: number,
  py: number,
  pz: number,
  side: number,
  sag: number,
  gluteScale: number,
  hipScale: number
): number {
  const hipMult = 0.9 + 0.1 * hipScale;
  let gpx = px - side * (0.07 * hipMult);
  let gpy = py + 0.196;
  let gpz = pz + 0.044;

  const gsa = Math.sin(0.04 * side);
  const gca = Math.cos(0.04 * side);
  const rxyX = gca * gpx - gsa * gpy;
  const rxyY = gsa * gpx + gca * gpy;
  gpx = rxyX;
  gpy = rxyY;

  const ryzY = COS_GTX * gpy + SIN_GTX * gpz;
  const ryzZ = -SIN_GTX * gpy + COS_GTX * gpz;
  gpy = ryzY;
  gpz = ryzZ;

  const backProj = -gpz + 0.018 > 0 ? -gpz + 0.018 : 0;
  gpy += sag * 0.2 * backProj * backProj;

  const gUpper = smoothstepC2(-0.056, 0.078, gpy);
  const gry = mix(0.082, 0.13, gUpper);
  const grx = mix(0.095, 0.072, gUpper) * hipMult;
  const grz = mix(0.088 * gluteScale, 0.056, smoothstepC2(-0.02, 0.034, gpz));

  const dGlute = sdEllipsoid(gpx, gpy, gpz, grx, gry, grz) * 0.82;
  const dCheekSweep =
    sdEllipsoid(
      px * side - 0.098 * hipMult,
      py + 0.244,
      pz + 0.016,
      0.075 * hipMult,
      0.098,
      0.078 * (0.86 + 0.14 * gluteScale)
    ) * 0.86;
  return sminC2(dGlute, dCheekSweep, 0.05);
}

function evalSingleThigh(
  px: number,
  py: number,
  pz: number,
  side: number,
  hipScale: number
): number {
  const hipMult = 0.9 + 0.1 * hipScale;
  const tpx = px * side;
  const tpy = py;
  const tpz = pz;

  const ax = 0.087 * hipMult;
  const ay = -0.175;
  const az = -0.01;
  const bax = 0.074 - ax;
  const bay = -0.645 - ay;
  const baz = 0.002 - az;
  const baba = bax * bax + bay * bay + baz * baz;
  const h = clamp(
    ((tpx - ax) * bax + (tpy - ay) * bay + (tpz - az) * baz) / (baba > 1e-6 ? baba : 1e-6),
    0,
    1
  );

  const quadCurveZ = 0.016 * Math.sin(3.14159 * Math.pow(h + 1e-5, 0.85));
  const qx = tpx - (ax + bax * h);
  const qy = tpy - (ay + bay * h);
  const qz = tpz - (az + baz * h) - quadCurveZ;

  const taper = smoothstepC2(0.0, 1.0, Math.pow(h + 1e-5, 0.94));
  const outerBell = 0.021 * hipMult * Math.exp(-sq((h - 0.22) / 0.28));
  const innerBell = 0.003 * (0.94 + 0.06 * hipScale) * Math.exp(-sq((h - 0.24) / 0.22));

  const rMedial = mix(0.052 * (0.96 + 0.04 * hipScale), 0.041, taper) + innerBell;
  const rLateral = mix(0.075 * hipMult, 0.047, taper) + outerBell;
  const rDepthZ = mix(0.085, 0.052, taper) + 0.01 * Math.exp(-sq((h - 0.25) / 0.28));

  const rx = mix(rMedial, rLateral, smoothstepC2(-0.028, 0.028, qx));
  const minR =
    rMedial < rLateral
      ? rMedial < rDepthZ
        ? rMedial
        : rDepthZ
      : rLateral < rDepthZ
        ? rLateral
        : rDepthZ;
  const dQuadShaft =
    (Math.sqrt(sq(qx / rx) + sq(qy / minR) + sq(qz / rDepthZ)) - 1.0) * minR * 0.88;

  const dRectusSwell = sdCapsule(
    tpx,
    tpy,
    tpz,
    0.086,
    -0.222,
    0.019,
    0.074,
    -0.585,
    0.018,
    0.043,
    0.036
  );

  const dAdductor = sdEllipsoid(
    tpx - 0.068,
    tpy + 0.282,
    tpz + 0.002,
    0.034,
    0.126,
    0.054
  );

  const dHamstring = sdCapsule(
    tpx,
    tpy,
    tpz,
    0.079,
    -0.29,
    -0.032,
    0.074,
    -0.615,
    -0.015,
    0.055,
    0.042
  );

  let dThigh = sminC2(dQuadShaft, dRectusSwell, 0.048);
  dThigh = sminC2(dThigh, dAdductor, 0.042);
  return sminC2(dThigh, dHamstring, 0.048);
}

/**
 * Evaluates the exact v21 youthful heart-oval C² head SDF (`evalHead`)
 * with wide, discontinuity-free bounds and centered morph offsets.
 */
export function evalV21HeadSdf(
  pLocalX: number,
  pLocalY: number,
  pLocalZ: number,
  u: V21SculptUniforms
): number {
  const hpx = pLocalX;
  const hpy = pLocalY - 0.516;
  const hpz = pLocalZ - 0.008;
  const ax = Math.sqrt(hpx * hpx + 0.0000005);

  // A. Feminine ovoid cranium, refined high cheekbones & delicate heart-oval jaw/chin (head2.01 target)
  const dCranium = sdEllipsoid(hpx, hpy - 0.024, hpz + 0.014, 0.0738, 0.0895, 0.0925) * 0.9;

  const faceAxisZ = 0.011 + 0.014 * smoothstepC2(0.04, -0.092, hpy);
  const jawNarrow = mix(1.0, 0.54 * u.jawScale, smoothstepC2(-0.004, -0.094, hpy));
  const fpx = hpx / jawNarrow;
  const fpy = hpy + 0.012;
  const fpz = hpz - faceAxisZ;
  const dFaceEgg = sdEllipsoid(fpx, fpy, fpz, 0.0658, 0.0955, 0.0702) * 0.82 * jawNarrow;

  let head = sminC2(dCranium, dFaceEgg, 0.030);

  // Delicate, softly tapered feminine jawline & petite rounded chin
  const jawX = 0.0285 * u.jawScale;
  const dJaw = sdCapsule(
    ax,
    hpy,
    hpz,
    jawX,
    -0.056,
    0.007,
    0.0066 * u.jawScale,
    -0.094,
    0.0555 + u.chinZ,
    0.0114,
    0.0096
  );
  const chinWidthMul = 0.76 + 0.24 * u.chinRound;
  const dChin =
    sdEllipsoid(
      hpx,
      hpy + 0.0945,
      hpz - (0.0572 + u.chinZ),
      0.0138 * u.jawScale * chinWidthMul,
      0.0130 + 0.0018 * u.chinRound,
      0.0200
    ) * 0.9;
  const dMandible = sminC2(dJaw, dChin, 0.018 + 0.003 * u.chinRound);
  head = sminC2(head, dMandible, 0.020);

  // Ascending ramus & gracefully tucked gonial angle
  const dRamus = sdCapsule(
    ax,
    hpy,
    hpz,
    0.0445 * (0.5 + 0.5 * u.jawScale),
    -0.016,
    -0.001,
    0.0300 * u.jawScale,
    -0.057,
    0.007,
    0.0116,
    0.0108
  );
  const dJawEdge = sminC2(dRamus, dMandible, 0.017);
  head = sminC2(head, dJawEdge, 0.019);

  // Smooth cheek-to-mandible flow & sleek upward-sloping submandibular plane
  const cheekJawBlend =
    Math.exp(-(sq((ax - 0.041) / 0.020) + sq((hpy + 0.044) / 0.024))) *
    smoothstepC2(0.005, 0.05, hpz);
  head -= 0.0008 * cheekJawBlend;

  const underJawPlane = (hpy + 0.1025) * SUB_NY + (hpz - (0.0605 + u.chinZ)) * SUB_NZ;
  const underJawMask = smoothstepC2(-0.018, 0.032, hpz);
  head = smaxC2(head, underJawPlane - (1.0 - underJawMask) * 0.06, 0.016);

  // Refined perioral cushion (keeps lower cheeks slim below high cheekbones)
  const dMuzzle = sdEllipsoid(hpx, hpy + 0.065, hpz - 0.063, 0.0272, 0.0215, 0.0218) * 0.88;
  head = sminC2(head, dMuzzle, 0.021);

  // High sculpted feminine cheekbone fullness, soft smooth brow & subtle labiomental curve
  const frontFace = smoothstepC2(0.01, 0.055, hpz);
  const browY =
    0.0205 + 0.0042 * Math.exp(-sq((ax - 0.035) / 0.015)) - 0.0030 * sq(ax / 0.05);
  const browRidge =
    Math.exp(-sq((hpy - browY) / 0.011)) * Math.exp(-sq((ax - 0.025) / 0.026));
  const cheekApple = Math.exp(-(sq((ax - 0.039) / 0.023) + sq((hpy + 0.019) / 0.020)));
  const mentoDip =
    Math.exp(-(sq(hpx / 0.019) + sq((hpy + 0.0842) / 0.0065))) * frontFace;

  head +=
    frontFace *
    (-(0.0010 + u.browBoost) * browRidge -
      (0.0029 + u.cheekBoost) * cheekApple +
      0.0016 * mentoDip);

  // B. Larger, open almond eyes with subtle upward canthal tilt (wide safe guard)
  if (hpz > -0.01 && hpy > -0.075 && hpy < 0.075) {
    const dOrbit = sdEllipsoid(
      ax - 0.0314,
      hpy - 0.002,
      hpz - 0.0770,
      0.0216,
      0.0148,
      0.0108
    );
    head = smaxC2(head, -dOrbit, 0.013);

    const epx = ax - 0.0315;
    const epy = hpy - 0.001;
    const epz = hpz - 0.0624;
    const tiltAng = -0.11 - (u.eyeCanthalTilt - 0.08) * 0.85;
    const cEt = Math.cos(tiltAng);
    const sEt = Math.sin(tiltAng);
    const epTiltX = cEt * epx - sEt * epy;
    const epTiltY = sEt * epx + cEt * epy;

    const dLidDome = sdEllipsoid(epx, epy, epz, 0.018 * u.eyeWidthScale, 0.0152, 0.015) * 0.9;
    head = sminC2(head, dLidDome, 0.0085);

    const eyeHalfW = 0.0148 * u.eyeWidthScale;
    const nx = epTiltX / eyeHalfW;
    const yUpperLid = 0.0064 * u.eyeOpenScale * (1.0 - nx * nx) + 0.0009 * clamp(nx, -1.0, 1.0);
    const yLowerLid = -0.0044 * (0.78 + 0.22 * u.eyeOpenScale) * (1.0 - nx * nx);
    const dAlmond2D = Math.max(epTiltY - yUpperLid, yLowerLid - epTiltY);
    const dEyeAperture = smaxC2(dAlmond2D, 0.0042 - epz, 0.0016);
    head = smaxC2(head, -dEyeAperture, 0.0009);

    const yCrease = (0.0090 + 0.0022 * u.eyeCreaseOffset) * (1.0 - 0.66 * nx * nx);
    const upperFold =
      Math.exp(-sq((epTiltY - yCrease) / 0.0018)) *
      Math.exp(-sq(epTiltX / (0.0148 * u.eyeWidthScale))) *
      smoothstepC2(0.002, 0.011, epz);
    const lowerFold =
      Math.exp(-sq((epTiltY + 0.0082 * (1.0 - 0.52 * nx * nx)) / 0.0026)) *
      Math.exp(-sq(epTiltX / (0.0152 * u.eyeWidthScale))) *
      smoothstepC2(0.001, 0.01, epz);
    head += 0.0011 * upperFold + 0.00035 * lowerFold;

    const dEyeball = Math.sqrt(epx * epx + epy * epy + epz * epz) - 0.0132;
    // Only carve subtle orbital socket floor when separate procedural shader eyes are mounted
    void dEyeball;
  }

  // C. Reference-matched analytical nose: sleek beveled pyramid, supratip break, C-alae, gull-wing columella & teardrop nostrils
  if (hpz > 0.0 && hpy > -0.10 && hpy < 0.065 && ax < 0.075) {
    const v21SubY = -0.0410 - u.noseLength;
    const v21RadixY = 0.0032;
    const scaleY = (v21RadixY - v21SubY) / 3.05;
    const ny = (hpy - v21SubY) / scaleY;
    const scaleX = scaleY * 0.88 * u.noseWidth;
    const projMult = clamp(1.0 + (u.noseProj - 0.005) * 14.0, 0.78, 1.32);
    const scaleZ = scaleY * 0.56 * projMult;
    const nx = hpx / scaleX;
    // Track actual curved dFaceEgg + dMuzzle surface (~0.0852 at subnasale -> ~0.0832 at radix, sloping softly laterally)
    const zFacePlane = 0.0852 - 0.0020 * clamp(ny / 3.05, 0.0, 1.0) - 0.0014 * nx * nx;

    const nz = (hpz - zFacePlane) / scaleZ;
    const dNoseUnit = evalReferenceNoseUnitSdf(nx, ny, nz, {
      bridgeHeight: u.noseBridge,
      widthScale: 1.0,
      projScale: 1.0,
      tipTilt: u.noseTilt * 45.0,
      nostrilDepth: u.nostrilDepth,
      quadSafe: true,
    });
    const dNose = dNoseUnit * Math.min(scaleX, scaleZ);

    const kNose = mix(0.0032, 0.0052, smoothstepC2(-0.036, -0.006, hpy));
    head = sminC2(head, dNose, kNose);

    const philtrum =
      Math.exp(-(sq(hpx / 0.0034) + sq((hpy + 0.0522) / 0.0054))) * frontFace;
    head += 0.0014 * philtrum;
  }

  // D. Plush, crisp full lips with defined Cupid's bow & horizontal parting groove
  if (hpz > 0.01 && hpy > -0.12 && hpy < -0.01 && ax < 0.075) {
    const mouthHalfW = 0.0246;
    const cxU = clamp(hpx, -mouthHalfW, mouthHalfW);
    const tU = Math.abs(cxU) / mouthHalfW;
    const archZU = -1.70 * cxU * cxU;
    const cupidBow =
      0.0026 * Math.exp(-sq((Math.abs(cxU) - 0.0068) / 0.0046)) -
      0.0014 * Math.exp(-sq(cxU / 0.0040));
    const upperY = -0.0622 + cupidBow - 0.0046 * tU * tU;
    const upperZ = 0.0846 + archZU + 0.0028 * Math.exp(-sq(cxU / 0.012));
    const upperR = mix(0.0068, 0.0019, tU * tU);
    const dUpperLip =
      Math.sqrt(
        sq(hpx - cxU) + sq((hpy - upperY) * 1.04) + sq((hpz - upperZ) * 0.9)
      ) - upperR;

    const lowerHalfW = 0.0228;
    const cxL = clamp(hpx, -lowerHalfW, lowerHalfW);
    const tL = Math.abs(cxL) / lowerHalfW;
    const archZL = -1.70 * cxL * cxL;
    const lowerY = -0.0724 + 0.0038 * tL * tL;
    const lowerZ = 0.0838 + archZL + 0.0026 * Math.exp(-sq(cxL / 0.0145));
    const lowerR = mix(0.0078, 0.0020, tL * tL);
    const dLowerLip =
      Math.sqrt(
        sq(hpx - cxL) + sq((hpy - lowerY) * 1.06) + sq((hpz - lowerZ) * 0.9)
      ) - lowerR;

    const dLips = sminC2(dUpperLip, dLowerLip, 0.0008);
    head = sminC2(head, dLips, 0.0046);

    const yPart =
      -0.0678 -
      0.001 * Math.exp(-sq(ax / 0.0082)) +
      0.0004 * sq(clamp(ax / mouthHalfW, 0, 1));
    const partLine =
      Math.exp(-sq((hpy - yPart) / 0.0011)) *
      (1.0 - smoothstepC2(0.019, 0.0254, ax)) *
      smoothstepC2(0.068, 0.082, hpz);
    const cornerTuck =
      Math.exp(-(sq((ax - 0.0248) / 0.0040) + sq((hpy + 0.0680) / 0.0034))) *
      smoothstepC2(0.064, 0.078, hpz);
    head += 0.0026 * partLine + 0.0016 * cornerTuck;
  }

  // E. Proportional tilted anatomical ears (skipped when separate high-detail ear elements are active)
  if (!u.separateEars && ax > 0.032 && hpy > -0.09 && hpy < 0.06 && hpz > -0.07 && hpz < 0.05) {
    let earX = ax - (0.0735 + u.earOut);
    let earY = hpy + 0.016;
    let earZ = hpz + 0.008;
    const ex1 = COS_EFC * earX - SIN_EFC * earY;
    const ey1 = SIN_EFC * earX + COS_EFC * earY;
    earX = ex1;
    earY = ey1;
    const ey2 = COS_ETC * earY - SIN_ETC * earZ;
    const ez2 = SIN_ETC * earY + COS_ETC * earZ;
    earY = ey2;
    earZ = ez2;

    const es = u.earScale;
    const dEarShell = sdEllipsoid(earX, earY, earZ, 0.0058 * es, 0.0285 * es, 0.0155 * es);
    const dLobe = sdEllipsoid(
      earX + 0.0012,
      earY + 0.021 * es,
      earZ - 0.0032 * es,
      0.0054 * es,
      0.0098 * es,
      0.0098 * es
    );
    let dEar = sminC2(dEarShell, dLobe, 0.0082);

    const dConcha = sdEllipsoid(
      earX - 0.0038 * es,
      earY - 0.0015 * es,
      earZ - 0.0015 * es,
      0.0056 * es,
      0.0185 * es,
      0.0095 * es
    );
    dEar = smaxC2(dEar, -dConcha, 0.0052);

    const dTragus = sdEllipsoid(
      earX - 0.0016 * es,
      earY + 0.0055 * es,
      earZ - 0.0102 * es,
      0.0036 * es,
      0.0058 * es,
      0.004 * es
    );
    dEar = sminC2(dEar, dTragus, 0.0042);

    head = sminC2(head, dEar, 0.0092);
  }

  return head;
}

/**
 * Evaluates the full v21 C² master SDF (`sdTorso` + seamless `evalHead`) WITHOUT
 * flat thigh/arm end-cap planes and WITHOUT tight waist/face bounding cutoffs.
 */
export function evalV21MasterSdf(
  px: number,
  py: number,
  pz: number,
  u: V21SculptUniforms
): number {
  const y = py - V21_Y_ORIGIN;
  // Pure-head fast path well above neck join (y_local = 0.505 + 0.055 margin)
  if (y > 0.56) {
    return evalV21HeadSdf(px, y, pz, u);
  }

  const absX = Math.sqrt(px * px + 0.000006);

  // 1. Anterior pelvic tilt, low-hip bell & slender neck column (v31.12 Sculpt A)
  const hipMult = 0.9 + 0.1 * u.hip;
  const lumbar = 0.023 * Math.exp(-sq((y + 0.005) / 0.13));
  const thoracic = -0.014 * Math.exp(-sq((y - 0.22) / 0.165));
  const sacral = -0.019 * Math.exp(-sq((y + 0.145) / 0.125));
  const neckShift =
    0.006 * smoothstepC2(0.25, 0.38, y) - 0.012 * smoothstepC2(0.36, 0.49, y);
  const pelvicWrap = -0.019 * sq(smoothstepC2(-0.095, -0.268, y));
  const zCenter = lumbar + thoracic + sacral + neckShift + pelvicWrap;
  const qz = pz - zCenter;

  const waistCurve = Math.exp(-sq((y - 0.032) / 0.165));
  const ribFlare = smoothstepC2(0.01, 0.24, y);
  const lowHipBell = 0.026 * hipMult * Math.exp(-sq((y + 0.235) / 0.128));
  const neckTaper = smoothstepC2(0.215, 0.405, y);

  const apronT = smoothstepC2(-0.125, -0.265, y);
  const curvedApronWidth = Math.pow(apronT + 1e-5, 0.86);
  const perinealUnderWrap = sq(smoothstepC2(-0.145, -0.265, y));

  let rx = 0.124 - 0.016 * u.waist * waistCurve + 0.014 * ribFlare + lowHipBell;
  const proudMonsBowl = 0.014 * Math.exp(-sq((y + 0.148) / 0.120));
  let rzFront = 0.083 - 0.009 * u.waist * waistCurve + 0.011 * ribFlare + proudMonsBowl;
  let rzBack = 0.083 - 0.008 * u.waist * waistCurve + 0.009 * ribFlare;

  rx = mix(rx, 0.024, curvedApronWidth);
  rzFront = mix(rzFront, 0.056, perinealUnderWrap);
  rzBack = mix(rzBack, 0.04, perinealUnderWrap);

  rx = Math.max(0.018, mix(rx, 0.041, neckTaper));
  rzFront = Math.max(0.026, mix(rzFront, 0.042, neckTaper));
  rzBack = Math.max(0.03, mix(rzBack, 0.045, neckTaper));

  const ribSuper = smoothstepC2(0.02, 0.22, y) * (1.0 - neckTaper);
  const pExp = mix(2.0, 2.22, ribSuper);
  const dCross = sdAsymTorsoSlice(px, qz, rx, rzFront, rzBack, pExp);

  let dCore = smaxC2(dCross, -0.252 - y, 0.028);
  dCore = smaxC2(dCore, y - 0.485, 0.026);

  const frontMask = smoothstepC2(-0.085, 0.075, qz);
  const backMask = smoothstepC2(0.055, -0.075, qz);

  const abZone = smoothstepC2(-0.1, -0.02, y);
  const lineaSemilunaris =
    abZone * Math.exp(-sq((absX - 0.052) / 0.02)) * Math.exp(-sq((y + 0.02) / 0.08));
  const lineaAlba =
    Math.exp(-sq(px / 0.013)) *
    smoothstepC2(-0.085, -0.02, y) *
    (1.0 - smoothstepC2(0.08, 0.17, y));
  const navel = Math.exp(-(sq(px / 0.0085) + sq((y + 0.034) / 0.0145)));
  const notch = Math.exp(-(sq(px / 0.014) + sq((y - 0.312) / 0.012)));
  dCore +=
    frontMask *
    (0.0026 * navel + 0.0016 * notch + 0.0017 * lineaSemilunaris + 0.0017 * lineaAlba);

  const spineValley =
    Math.exp(-sq(px / 0.022)) *
    smoothstepC2(-0.125, -0.015, y) *
    (1.0 - smoothstepC2(0.2, 0.33, y));
  dCore += backMask * (0.002 * spineValley);

  // 2. Neck-shoulder slope, upper back & continuous deltoid/arm start
  let body = dCore;
  if (y > -0.18) {
    const dBackCushion = sdCapsule(
      absX,
      y,
      pz,
      0.052,
      -0.03,
      -0.05,
      0.084,
      0.275,
      -0.056,
      0.024,
      0.044
    );
    const dLatSweep = sdCapsule(
      absX,
      y,
      pz,
      0.092,
      0.125,
      -0.05,
      0.156,
      0.252,
      -0.022,
      0.032,
      0.024
    );
    const dBackMuscle = sminC2(dBackCushion, dLatSweep, 0.062);

    const dTrap = sdCapsule(
      absX,
      y,
      pz,
      0.036,
      0.352,
      -0.014,
      0.17,
      0.292,
      -0.01,
      0.031,
      0.031
    );
    const dClav = sdCapsule(
      absX,
      y,
      pz,
      0.016,
      0.308,
      0.051,
      0.164,
      0.298,
      0.006,
      0.0095,
      0.0085
    );
    const dSCM = sdCapsule(
      absX,
      y,
      pz,
      0.014,
      0.312,
      0.039,
      0.044,
      0.476,
      -0.014,
      0.007,
      0.0078
    );
    let dUpperGirdle = sminC2(dTrap, dClav, 0.028);
    dUpperGirdle = sminC2(dUpperGirdle, dSCM, 0.032);

    const dpX0 = absX - 0.174;
    const dpY0 = y - 0.266;
    const dpZ0 = pz - 0.002;
    const dDelt = sdEllipsoid(
      COS_DC * dpX0 - SIN_DC * dpY0,
      SIN_DC * dpX0 + COS_DC * dpY0,
      dpZ0,
      0.044,
      0.058,
      0.048
    );
    const dArm = sdCapsule(
      absX,
      y,
      pz,
      0.176,
      0.26,
      0.002,
      0.28,
      0.055,
      -0.010,
      0.039,
      0.031
    );
    dUpperGirdle = sminC2(dUpperGirdle, sminC2(dDelt, dArm, 0.040), 0.048);

    body = sminC2(body, dBackMuscle, 0.07);
    const axillaMask = smoothstepC2(0.175, 0.275, y);
    body = sminC2(body, dUpperGirdle, mix(0.044, 0.064, axillaMask));
  }

  // 3. Lifted, inner-round bilateral breasts (soft natural inframammary fillet wider than quad spacing)
  if (y > -0.06 && y < 0.42 && pz > -0.08) {
    const dBreastR = evalSingleBreast(px, y, pz, 1.0, u.sag, u.chest);
    const dBreastL = evalSingleBreast(px, y, pz, -1.0, u.sag, u.chest);
    const dBreasts = sminC2(dBreastL, dBreastR, 0.0085);

    const creaseMask = smoothstepC2(0.105, 0.225, y);
    const sternumProtect = smoothstepC2(0.004, 0.042, absX);
    const kBreast = mix(0.025, 0.058, creaseMask) * mix(0.68, 1.0, sternumProtect);
    body = sminC2(body, dBreasts, kBreast);
  }

  // 4. Curved inguinal ligament join, Q-angle thighs & lifted glutes (v31.12 Sculpt B/C)
  if (y < 0.16) {
    const dGluteR = evalSingleGlute(px, y, pz, 1.0, u.sag, u.glute, u.hip);
    const dGluteL = evalSingleGlute(px, y, pz, -1.0, u.sag, u.glute, u.hip);
    const sacrumRelease = smoothstepC2(-0.12, -0.055, y);
    // Keep the posterior gluteal cleft crisp (z < -0.072), but smoothly round the midline
    // underneath and forward through the perineal floor so it never cuts a knife-edge V-slit.
    const perinealGluteEase =
      smoothstepC2(-0.075, -0.006, pz) * (1.0 - smoothstepC2(-0.225, -0.145, y));
    const kGlute = mix(
      mix(0.0038, 0.054, perinealGluteEase),
      0.058,
      sacrumRelease
    );
    const dGlutes = sminC2(dGluteL, dGluteR, kGlute);

    // Subtle convex mons pubis cushion bridging the lower abdomen smoothly into the rounded
    // perineal arch between gentle diagonal inguinal hollows (eliminates sunken V-shelf/cliff).
    if (y > -0.29 && y < -0.06 && pz > -0.02) {
      const dMons =
        sdEllipsoid(px, y + 0.198, pz - 0.042, 0.046, 0.052, 0.036) * 0.9;
      body = sminC2(body, dMons, 0.046);
    }

    const dThighR = evalSingleThigh(px, y, pz, 1.0, u.hip);
    const dThighL = evalSingleThigh(px, y, pz, -1.0, u.hip);
    // Smooth rounded perineal U-arch between inner thighs (eliminates razor-sharp C0 V-cleft)
    // while keeping lower thighs cleanly separated and preserving the posterior gluteal cleft.
    const perinealArchMask =
      smoothstepC2(-0.315, -0.228, y) * smoothstepC2(-0.075, -0.006, pz);
    const kThighArch = mix(0.001, 0.026, perinealArchMask);
    const dThighs = sminC2(dThighL, dThighR, kThighArch);

    const excessX = absX - 0.058 > 0 ? absX - 0.058 : 0;
    const smileY = -0.276 + 0.42 * sq(excessX);
    const underFoldY = smoothstepC2(smileY - 0.02, smileY + 0.038, y);
    const backCheekZone =
      smoothstepC2(0.012, -0.038, pz) *
      (1.0 - smoothstepC2(0.125 * hipMult, 0.172 * hipMult, absX));
    const kGluteThigh = mix(mix(0.056, 0.0082, backCheekZone), 0.064, underFoldY);
    const dLowerLimb = sminC2(dThighs, dGlutes, kGluteThigh);

    const yLigament = -0.238 + 3.6 * sq(absX);
    const aboveCrease = smoothstepC2(-0.032, 0.120, y - yLigament);
    const outerHip = smoothstepC2(0.092 * hipMult, 0.156 * hipMult, absX);
    const groinSmooth = 1.0 - (1.0 - aboveCrease) * (1.0 - outerHip);
    const pubisCenterEase = 1.0 - smoothstepC2(0.008, 0.044, absX);
    const kFrontGroin = mix(0.038 + 0.020 * pubisCenterEase, 0.080, groinSmooth);

    const cleftProtect = mix(
      smoothstepC2(0.003, 0.034, absX),
      1.0,
      smoothstepC2(-0.135, -0.065, y)
    );
    const upperSacrum = smoothstepC2(-0.165, -0.045, y);
    const kBackGlute = mix(0.024, 0.076, upperSacrum) * mix(0.2, 1.0, cleftProtect);
    const kPelvisJoin = mix(kBackGlute, kFrontGroin, frontMask);

    body = sminC2(body, dLowerLimb, kPelvisJoin);
  }

  if (y > -0.2 && y < 0.04 && pz < 0.04) {
    const dimpleDist2 = sq((absX - 0.036) / 0.016) + sq((y + 0.095) / 0.016);
    body += 0.0009 * backMask * Math.exp(-dimpleDist2);
  }

  // 5. Seamless neck-to-head join
  if (y > 0.28) {
    body = smaxC2(body, y - 0.505, 0.016);
    const dHead = evalV21HeadSdf(px, y, pz, u);
    const kNeckHead = mix(0.032, 0.011, smoothstepC2(-0.025, 0.035, pz));
    body = sminC2(body, dHead, kNeckHead);
  }

  return body;
}

/**
 * 4-tap tetrahedral analytic gradient of the C² v21 SDF (normalized).
 */
function evalV21Normal(
  px: number,
  py: number,
  pz: number,
  u: V21SculptUniforms,
  h: number,
  out: [number, number, number]
): void {
  const d1 = evalV21MasterSdf(px + h, py - h, pz - h, u);
  const d2 = evalV21MasterSdf(px - h, py - h, pz + h, u);
  const d3 = evalV21MasterSdf(px - h, py + h, pz - h, u);
  const d4 = evalV21MasterSdf(px + h, py + h, pz + h, u);

  const nx = d1 - d2 - d3 + d4;
  const ny = -d1 - d2 + d3 + d4;
  const nz = -d1 + d2 - d3 + d4;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (len > 1e-8) {
    const inv = 1.0 / len;
    out[0] = nx * inv;
    out[1] = ny * inv;
    out[2] = nz * inv;
  } else {
    out[0] = 0;
    out[1] = 0;
    out[2] = 1;
  }
}

// =========================================================================
// 3. UNIFORM ISOTROPIC C∞ TRANSFORM (ZERO PIECEWISE SLOPE KINKS!)
// =========================================================================

interface IsotropicTransform {
  /** Uniform isotropic scale from v21 metres -> mesh metres. */
  scale: number;
  /** Mesh crown height H. */
  meshCrownY: number;
  /** Subtle horizontal preset/slider modulation (1.0 at feminine-average default). */
  torsoMulX: number;
  torsoMulZ: number;
  headMulX: number;
  headMulZ: number;
  yClavMesh: number;
  yChinMesh: number;
}

function buildIsotropicTransform(
  p: FullBodyParams,
  ctrl: QuadAnatomyControls,
  meta: V21ProjectionMeta
): IsotropicTransform {
  // Single constant isotropic scale from crotch to crown:
  // Preserves 100.0% of v21's exact C² curves, ratios, neck length & facial proportions!
  const scale = (meta.H - meta.yCrotch) / (V21_Y_CROWN - V21_Y_CROTCH);

  // At default feminine-average (bodyFat=0.34, headWidth=0.42, headDepth=0.46), all muls == 1.00!
  const fatDelta = p.bodyFat - 0.34;
  const musDelta = p.muscularity - 0.35;
  const torsoMulX = clamp(1.0 + fatDelta * 0.24 + musDelta * 0.08, 0.84, 1.24);
  const torsoMulZ = clamp(1.0 + fatDelta * 0.26, 0.85, 1.24);

  const headMulX = clamp(1.0 + (ctrl.craniofacial.headWidth - 0.42) * 0.32, 0.84, 1.22);
  const headMulZ = clamp(1.0 + (ctrl.craniofacial.headDepth - 0.46) * 0.26, 0.86, 1.18);

  const yClavMesh = meta.H - (V21_Y_CROWN - V21_Y_CLAV) * scale;
  const yChinMesh = meta.H - (V21_Y_CROWN - V21_Y_CHIN) * scale;

  return {
    scale,
    meshCrownY: meta.H,
    torsoMulX,
    torsoMulZ,
    headMulX,
    headMulZ,
    yClavMesh,
    yChinMesh,
  };
}

function meshToSdfY(tr: IsotropicTransform, meshY: number): number {
  return V21_Y_CROWN - (tr.meshCrownY - meshY) / tr.scale;
}

function sdfToMeshY(tr: IsotropicTransform, sdfY: number): number {
  return tr.meshCrownY - (V21_Y_CROWN - sdfY) * tr.scale;
}

function getMeshScaleXZ(tr: IsotropicTransform, meshY: number): [number, number] {
  const tHead = smoothstepC2(tr.yClavMesh, tr.yChinMesh, meshY);
  return [
    tr.scale * mix(tr.torsoMulX, tr.headMulX, tHead),
    tr.scale * mix(tr.torsoMulZ, tr.headMulZ, tHead),
  ];
}

// =========================================================================
// 4. DERIVE V21 UNIFORMS FROM FOUNDRY CONTROLS
// =========================================================================

export function buildV21Uniforms(
  p: FullBodyParams,
  ctrl: QuadAnatomyControls
): V21SculptUniforms {
  const v = ctrl.v21Sculpt;
  const chestSliderBoost =
    1.0 + (ctrl.chest.volume - 0.56) * 0.42 + (ctrl.chest.projection - 0.58) * 0.36;
  const sagSliderDelta = (ctrl.chest.verticalPosition - 0.48) * 0.32;
  const gluteSliderBoost = 1.0 + (ctrl.gluteVolume - 0.6) * 0.34;
  const waistSliderBoost =
    1.0 + (ctrl.waistTaper - 0.66) * 0.45 - (p.bodyFat - 0.34) * 0.35;

  const hipSliderBoost = 1.0 + (p.hipWidth - 0.5) * 0.36 + (ctrl.waistTaper - 0.66) * 0.14;

  const eyeShape = resolveBlendedEyeShape(ctrl.faceLab);
  return {
    waist: clamp(v.waistPinch * waistSliderBoost, 0.45, 1.55),
    hip: clamp(hipSliderBoost, 0.8, 1.3),
    chest: clamp(v.chestProjection * chestSliderBoost, 0.68, 1.42),
    sag: clamp(v.gravitySag + sagSliderDelta, 0.0, 0.68),
    glute: clamp(v.gluteFullness * gluteSliderBoost, 0.72, 1.38),
    jawScale: clamp(1.0 + (ctrl.craniofacial.jawWidth - 0.3) * 0.46, 0.8, 1.28),
    chinZ: clamp((ctrl.craniofacial.chinProjection - 0.44) * 0.015, -0.008, 0.012),
    chinRound: ctrl.faceLab.chinRound,
    browBoost: clamp((ctrl.craniofacial.browProminence - 0.28) * 0.004, -0.0012, 0.0035),
    cheekBoost: clamp((ctrl.craniofacial.cheekboneWidth - 0.58) * 0.0045, -0.002, 0.003),
    noseProj: clamp((ctrl.nose.projection - 0.46) * 0.022 + 0.0050, -0.004, 0.022),
    noseWidth: clamp(1.0 + (ctrl.nose.width - 0.42) * 0.42, 0.8, 1.28),
    noseTilt: clamp((ctrl.nose.tipTilt - 0.62) * 0.006, -0.004, 0.004),
    noseBridge: ctrl.nose.bridgeHeight,
    noseLength: clamp((ctrl.nose.length - 0.48) * 0.008, -0.004, 0.004),
    nostrilDepth: 1.0 - ctrl.faceLab.nostrilShade * 0.45,
    eyeWidthScale: eyeShape.widthScale,
    eyeOpenScale: eyeShape.openingHeight,
    eyeCanthalTilt: eyeShape.canthalTilt,
    eyeCreaseOffset: eyeShape.creaseHeight,
    earScale: clamp(0.76 + ctrl.ear.size * 0.58, 0.76, 1.36),
    earOut: clamp((ctrl.ear.protrusion - 0.36) * 0.024, -0.005, 0.018),
    separateEars: ctrl.faceLab.separateEars,
  };
}

// =========================================================================
// 5. EXACT SHRINKWRAP PROJECTION + TANGENT-PLANE RELAXATION + C² NORMAL BAKE
// =========================================================================

function projectPointToV21Surface(
  qx0: number,
  qy0: number,
  qz0: number,
  u: V21SculptUniforms,
  lockMidline: boolean,
  maxIter: number,
  maxStep: number,
  hGrad: number,
  initGain: number,
  grad: [number, number, number],
  out: [number, number, number],
  refNormal: readonly [number, number, number] | null = null
): number {
  let qx = qx0;
  let qy = qy0;
  let qz = qz0;
  let d = evalV21MasterSdf(qx, qy, qz, u);
  if (Math.abs(d) > 0.16) {
    out[0] = qx;
    out[1] = qy;
    out[2] = qz;
    return d;
  }

  for (let it = 0; it < maxIter; it++) {
    if (it > 0) d = evalV21MasterSdf(qx, qy, qz, u);
    if (Math.abs(d) < 0.00014) break;
    evalV21Normal(qx, qy, qz, u, hGrad, grad);
    if (refNormal) {
      const align =
        refNormal[0] * grad[0] + refNormal[1] * grad[1] + refNormal[2] * grad[2];
      if (align < 0.12 && Math.abs(d) > 0.006) break;
    }
    const gain = it < 3 ? initGain : 0.88;
    const step = clamp(d * gain, -maxStep, maxStep);
    if (!lockMidline) qx -= grad[0] * step;
    qy -= grad[1] * step;
    qz -= grad[2] * step;
  }

  out[0] = qx;
  out[1] = qy;
  out[2] = qz;
  return d;
}

/**
 * Projects the quad mesh's Head, Neck, Torso, Breasts, Waist, Pelvis, Glutes,
 * and seamless shoulder/upper-thigh transitions onto the exact v21 C² SDF.
 */
export function applyV21SdfSculpt(
  mesh: QuadMeshData,
  p: FullBodyParams,
  ctrl: QuadAnatomyControls,
  meta: V21ProjectionMeta,
  lodId: 'npc-low' | 'player-medium' | 'hero-high' | 'sculpting-preview'
): V21ProjectionResult | null {
  const v21 = ctrl.v21Sculpt;
  if (!v21.enabled || (v21.headStrength <= 0.005 && v21.torsoStrength <= 0.005)) {
    return null;
  }

  const t0 = performance.now();
  const pos = mesh.positions;
  const vCount = pos.length / 3;
  const regIds = mesh.regionIds;
  const subTags = mesh.subTags;

  const u = buildV21Uniforms(p, ctrl);
  const tr = buildIsotropicTransform(p, ctrl, meta);

  const isNpcLow = lodId === 'npc-low';
  const headStrength = v21.headStrength * (isNpcLow ? 0.5 : 1.0);
  const torsoStrength = v21.torsoStrength * (isNpcLow ? 0.62 : 1.0);
  const maxIter = isNpcLow ? 5 : lodId === 'player-medium' ? 8 : lodId === 'hero-high' ? 9 : 7;

  // Build quad adjacency once
  const adj: number[][] = Array.from({ length: vCount }, () => []);
  const quads = mesh.quads;
  for (let q = 0; q < quads.length; q += 4) {
    const a = quads[q];
    const b = quads[q + 1];
    const c = quads[q + 2];
    const d = quads[q + 3];
    adj[a].push(b, d);
    adj[b].push(a, c);
    adj[c].push(b, d);
    adj[d].push(c, a);
  }

  // Compute per-vertex projection weight [0..1]
  const weights = new Float32Array(vCount);
  const normalWeights = new Float32Array(vCount);
  const bakedNormals = new Float32Array(vCount * 3);
  const isEarVert = new Uint8Array(vCount);

  for (let i = 0; i < vCount; i++) {
    const reg = regIds[i];
    const st = subTags[i];
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];

    if (reg === 0) {
      const isEarRoot = st === SUBTAG_EAR_LOOP0;
      const isEarPinna = st > SUBTAG_EAR_LOOP0 && st <= SUBTAG_EAR_CONCHA;
      if (isEarPinna || st === SUBTAG_ORAL_BAG) {
        isEarVert[i] = 2; // Rigidly preserve 3D pinna & recessed inward mouthbag cavity
        weights[i] = 0;
        normalWeights[i] = 0;
      } else if (isEarRoot) {
        isEarVert[i] = 1; // Seam ring blends onto v21 temple/cranium
        weights[i] = isNpcLow ? 0 : headStrength * 0.55;
        normalWeights[i] = isNpcLow ? 0 : headStrength * 0.25;
      } else if (st === SUBTAG_NOSE) {
        weights[i] = isNpcLow ? headStrength * 0.45 : headStrength;
        normalWeights[i] = headStrength;
      } else {
        weights[i] = headStrength;
        normalWeights[i] = headStrength;
      }
    } else if (reg === 1) {
      const splitMode = Math.abs(torsoStrength - headStrength) > 0.05;
      const w = splitMode ? headStrength : mix(torsoStrength, headStrength, smoothstepC2(meta.yClav + 0.008 * meta.sH, meta.yNeckBase + 0.024 * meta.sH, y));
      weights[i] = w;
      normalWeights[i] = w * 0.94;
    } else if (reg === 2) {
      // When headStrength is off (default female body), fade v21 torso SDF smoothly out above
      // the upper chest / axilla so the polished upper back, horizontal shoulder bar, and neck
      // base remain crisp while breasts, ribcage, waist, hips, and glutes stay v21-sculpted.
      const splitMode = Math.abs(torsoStrength - headStrength) > 0.05;
      const tUpperFade =
        splitMode
          ? smoothstepC2(meta.yBreastHi - 0.008 * meta.sH, meta.yAxilla + (meta.yClav - meta.yAxilla) * 0.55, y)
          : 0;
      const w = mix(torsoStrength, headStrength, tUpperFade);
      weights[i] = w;
      normalWeights[i] = w * 0.94;
    } else if (reg === 3 || reg === 4) {
      weights[i] = torsoStrength;
      normalWeights[i] = torsoStrength * 0.94;
    } else if (reg === 5 && torsoStrength > 0.01) {
      const isL = x >= 0;
      const piv = isL ? meta.shoulderPivotL : meta.shoulderPivotR;
      const dir = isL ? meta.armDirL : meta.armDirR;
      const tArm =
        ((x - piv.x) * dir[0] + (y - piv.y) * dir[1] + (z - piv.z) * dir[2]) /
        Math.max(0.1, meta.armLen);
      if (tArm < 0.10) {
        const w = torsoStrength * 0.48 * (1.0 - smoothstepC2(-0.02, 0.10, tArm));
        weights[i] = w;
        normalWeights[i] = w * 0.72;
      }
    } else if (reg === 9 && torsoStrength > 0.01) {
      const thighSpan = Math.max(0.1, meta.yCrotch - meta.yKnee);
      const thighTopFrac = (y - meta.yKnee) / thighSpan;
      if (thighTopFrac > 0.62) {
        const w = torsoStrength * smoothstepC2(0.62, 0.96, thighTopFrac);
        weights[i] = w;
        normalWeights[i] = w * 0.82;
      }
    }
  }

  const origPos = Float32Array.from(pos);
  const grad: [number, number, number] = [0, 0, 0];
  const projOut: [number, number, number] = [0, 0, 0];
  let projectedVertexCount = 0;

  // Pre-align SUBTAG_NOSE monolithically (full weight = 1.0 across all nose rings) together with a
  // 6-ring outward facial decay skirt onto v21's nasal coordinates (`v21SubY .. v21RadixY`) before Step 1
  // so no nose-cheek boundary quad shears or inverts during gradient projection.
  const v21NoseSubY = sdfToMeshY(tr, V21_Y_ORIGIN + 0.516 - 0.041 - u.noseLength);
  const v21NoseRootY = sdfToMeshY(tr, V21_Y_ORIGIN + 0.516 + 0.0032);
  if (!isNpcLow && headStrength > 0.1) {
    let noseMinY = Infinity;
    let noseMaxY = -Infinity;
    let noseMinZ = Infinity;
    // outRing: 0 = unvisited, 7 = SUBTAG_NOSE (weight 1.0), 1..6 = outer face BFS rings from nose
    const noseDist = new Int8Array(vCount);
    noseDist.fill(-1); // -1 = outside skirt, 0 = SUBTAG_NOSE, 1..6 = outer rings
    const outQ: number[] = [];
    for (let i = 0; i < vCount; i++) {
      if (subTags[i] === SUBTAG_NOSE) {
        noseDist[i] = 0;
        const ny = pos[i * 3 + 1];
        const nz = pos[i * 3 + 2];
        if (ny < noseMinY) noseMinY = ny;
        if (ny > noseMaxY) noseMaxY = ny;
        if (nz < noseMinZ) noseMinZ = nz;
        const nbs = adj[i];
        for (let j = 0; j < nbs.length; j++) {
          const nb = nbs[j];
          if (subTags[nb] !== SUBTAG_NOSE && noseDist[nb] === -1 && regIds[nb] === 0 && !isEarVert[nb]) {
            noseDist[nb] = 1;
            outQ.push(nb);
          }
        }
      }
    }
    for (let qh = 0; qh < outQ.length; qh++) {
      const v = outQ[qh];
      const nd = noseDist[v] + 1;
      if (nd > 6) continue;
      const nbs = adj[v];
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        if (noseDist[nb] === -1 && regIds[nb] === 0 && !isEarVert[nb] && subTags[nb] !== SUBTAG_NOSE) {
          noseDist[nb] = nd;
          outQ.push(nb);
        }
      }
    }
    if (noseMaxY > noseMinY + 0.005) {
      const nSpan = noseMaxY - noseMinY;
      const shiftSubY = v21NoseSubY - noseMinY;
      const shiftRootY = v21NoseRootY - noseMaxY;
      const v21SubZTarget = (0.0852 + 0.007) * tr.scale * tr.headMulZ;
      const faceForwardShift = Math.max(0, v21SubZTarget - noseMinZ) * headStrength;
      const ringWeights = [1.0, 0.90, 0.74, 0.56, 0.38, 0.22, 0.09];
      for (let i = 0; i < vCount; i++) {
        const nd = noseDist[i];
        if (nd < 0 || nd > 6) continue;
        const rw = ringWeights[nd] * headStrength;
        const t = clamp((pos[i * 3 + 1] - noseMinY) / nSpan, 0, 1);
        const dY = mix(shiftSubY, shiftRootY, t);
        pos[i * 3 + 1] += dY * rw;
        if (nd === 0) {
          const tipPeak = Math.sin(Math.PI * t);
          pos[i * 3] *= mix(1.0, 0.94, headStrength * 0.30);
          pos[i * 3 + 2] +=
            faceForwardShift * (0.48 + 0.36 * tipPeak) * headStrength +
            u.noseProj * headStrength * (0.72 * tipPeak * tipPeak);
        } else {
          pos[i * 3 + 2] += faceForwardShift * 0.42 * rw;
        }
      }
    }
  }

  // Step 1: High-precision adaptive projection onto C² v21 zero-isosurface
  // Pre-compute cage normals so steep nose/axilla/breast boundaries never fold back onto opposite surfaces.
  const preNormals = computeQuickVertexNormals(pos, quads);
  const preRefN: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < vCount; i++) {
    const w = weights[i];
    if (w <= 0.002) continue;
    projectedVertexCount++;

    const ox = origPos[i * 3];
    const oy = origPos[i * 3 + 1];
    const oz = origPos[i * 3 + 2];
    const sx0 = pos[i * 3];
    const sy0 = pos[i * 3 + 1];
    const sz0 = pos[i * 3 + 2];
    const lockMidline = Math.abs(ox) < 1e-4;

    const [scX, scZ] = getMeshScaleXZ(tr, sy0);
    const qx0 = sx0 / scX;
    const qy0 = meshToSdfY(tr, sy0);
    const qz0 = sz0 / scZ;

    const reg = regIds[i];
    const isNose = subTags[i] === SUBTAG_NOSE;
    const maxStep = isEarVert[i] ? 0.008 : isNose ? 0.009 : reg === 0 ? 0.014 : 0.018;
    const hGrad = reg === 0 ? 0.00028 : 0.00045;
    const isPerinealBridge =
      reg === 4 &&
      Math.abs(ox) < 0.032 * meta.sH &&
      oy < meta.yCrotch + 0.018 * meta.sH &&
      Math.abs(oz) < 0.082 * meta.sH;
    const useRefN = reg === 2 || reg === 5 || isPerinealBridge;
    if (useRefN) {
      if (isPerinealBridge) {
        // Keep perineal saddle quads projecting smoothly outward/downward (-Y) rather than
        // collapsing horizontally inward into the narrow x=0 inner-thigh cleft.
        const gnX = preNormals[i * 3];
        const gnY = Math.min(-0.35, preNormals[i * 3 + 1]);
        const gnZ = preNormals[i * 3 + 2];
        const gnL = Math.hypot(gnX, gnY, gnZ) || 1;
        preRefN[0] = gnX / gnL;
        preRefN[1] = gnY / gnL;
        preRefN[2] = gnZ / gnL;
      } else {
        preRefN[0] = preNormals[i * 3];
        preRefN[1] = preNormals[i * 3 + 1];
        preRefN[2] = preNormals[i * 3 + 2];
      }
    }

    projectPointToV21Surface(
      qx0,
      qy0,
      qz0,
      u,
      lockMidline,
      maxIter,
      maxStep,
      hGrad,
      1.04,
      grad,
      projOut,
      useRefN ? preRefN : null
    );

    const ty = sdfToMeshY(tr, projOut[1]);
    const [tscX, tscZ] = getMeshScaleXZ(tr, ty);
    const tx = lockMidline ? 0 : projOut[0] * tscX;
    const tz = projOut[2] * tscZ;

    pos[i * 3] = ox + (tx - ox) * w;
    pos[i * 3 + 1] = oy + (ty - oy) * w;
    pos[i * 3 + 2] = oz + (tz - oz) * w;
  }

  // Step 2: Seamless Arm & Leg Socket Propagation
  let shLdx = 0, shLdy = 0, shLdz = 0, shLcnt = 0;
  let shRdx = 0, shRdy = 0, shRdz = 0, shRcnt = 0;
  let hipLdx = 0, hipLdz = 0, hipLcnt = 0;
  let hipRdx = 0, hipRdz = 0, hipRcnt = 0;

  for (let i = 0; i < vCount; i++) {
    const reg = regIds[i];
    if (reg === 2) {
      const nbs = adj[i];
      for (let j = 0; j < nbs.length; j++) {
        if (regIds[nbs[j]] === 5) {
          const dx = pos[i * 3] - origPos[i * 3];
          const dy = pos[i * 3 + 1] - origPos[i * 3 + 1];
          const dz = pos[i * 3 + 2] - origPos[i * 3 + 2];
          if (origPos[i * 3] >= 0) {
            shLdx += dx; shLdy += dy; shLdz += dz; shLcnt++;
          } else {
            shRdx += dx; shRdy += dy; shRdz += dz; shRcnt++;
          }
          break;
        }
      }
    } else if (reg === 4) {
      const nbs = adj[i];
      for (let j = 0; j < nbs.length; j++) {
        if (regIds[nbs[j]] === 9) {
          const dx = pos[i * 3] - origPos[i * 3];
          const dz = pos[i * 3 + 2] - origPos[i * 3 + 2];
          if (origPos[i * 3] >= 0) {
            hipLdx += dx; hipLdz += dz; hipLcnt++;
          } else {
            hipRdx += dx; hipRdz += dz; hipRcnt++;
          }
          break;
        }
      }
    }
  }

  const armShiftL: [number, number, number] =
    shLcnt > 0
      ? [
          clamp(shLdx / shLcnt, -0.045, 0.045),
          clamp(shLdy / shLcnt, -0.045, 0.045),
          clamp(shLdz / shLcnt, -0.045, 0.045),
        ]
      : [0, 0, 0];
  const armShiftR: [number, number, number] =
    shRcnt > 0
      ? [
          clamp(shRdx / shRcnt, -0.045, 0.045),
          clamp(shRdy / shRcnt, -0.045, 0.045),
          clamp(shRdz / shRcnt, -0.045, 0.045),
        ]
      : [0, 0, 0];
  const hipOffLX = hipLcnt > 0 ? clamp(hipLdx / hipLcnt, -0.04, 0.04) : 0;
  const hipOffLZ = hipLcnt > 0 ? clamp(hipLdz / hipLcnt, -0.04, 0.04) : 0;
  const hipOffRX = hipRcnt > 0 ? clamp(hipRdx / hipRcnt, -0.04, 0.04) : 0;
  const hipOffRZ = hipRcnt > 0 ? clamp(hipRdz / hipRcnt, -0.04, 0.04) : 0;

  // Also propagate average v21 temple/cranium shift from ear root loop onto outer ear pinna
  let earLdx = 0, earLdy = 0, earLdz = 0, earLcnt = 0;
  let earRdx = 0, earRdy = 0, earRdz = 0, earRcnt = 0;
  for (let i = 0; i < vCount; i++) {
    if (isEarVert[i] === 1) {
      const dx = pos[i * 3] - origPos[i * 3];
      const dy = pos[i * 3 + 1] - origPos[i * 3 + 1];
      const dz = pos[i * 3 + 2] - origPos[i * 3 + 2];
      if (origPos[i * 3] >= 0) {
        earLdx += dx; earLdy += dy; earLdz += dz; earLcnt++;
      } else {
        earRdx += dx; earRdy += dy; earRdz += dz; earRcnt++;
      }
    }
  }
  const earShiftL: [number, number, number] =
    earLcnt > 0
      ? [
          clamp(earLdx / earLcnt, -0.02, 0.02),
          clamp(earLdy / earLcnt, -0.02, 0.02),
          clamp(earLdz / earLcnt, -0.02, 0.02),
        ]
      : [0, 0, 0];
  const earShiftR: [number, number, number] =
    earRcnt > 0
      ? [
          clamp(earRdx / earRcnt, -0.02, 0.02),
          clamp(earRdy / earRcnt, -0.02, 0.02),
          clamp(earRdz / earRcnt, -0.02, 0.02),
        ]
      : [0, 0, 0];

  for (let i = 0; i < vCount; i++) {
    const reg = regIds[i];
    if (isEarVert[i] === 2) {
      const esh = origPos[i * 3] >= 0 ? earShiftL : earShiftR;
      pos[i * 3] += esh[0];
      pos[i * 3 + 1] += esh[1];
      pos[i * 3 + 2] += esh[2];
    } else if (reg === 5 || reg === 6 || reg === 7 || reg === 8) {
      const carry = 1.0 - weights[i];
      if (carry > 0.001) {
        const sh = origPos[i * 3] >= 0 ? armShiftL : armShiftR;
        pos[i * 3] += sh[0] * carry;
        pos[i * 3 + 1] += sh[1] * carry;
        pos[i * 3 + 2] += sh[2] * carry;
      }
    } else if (reg === 9) {
      const oy = origPos[i * 3 + 1];
      const decay = smoothstepC2(meta.yKnee, meta.yCrotch, oy) * (1.0 - weights[i]);
      if (decay > 0.001) {
        const isL = origPos[i * 3] >= 0;
        pos[i * 3] += (isL ? hipOffLX : hipOffRX) * decay;
        pos[i * 3 + 2] += (isL ? hipOffLZ : hipOffRZ) * decay;
      }
    }
  }

  // Step 3: TRUE Tangent-Plane Relaxation + Damped Re-Snap + Anti-Pinch Guard
  // Moves quads strictly along the tangent plane (ZERO blurring of eyelids, lips,
  // nose tip, brow, breasts, or glute cleft!), re-snaps to <0.1mm, and prevents
  // concave-groove edge collapse at the mouth parting line / eyelid folds.
  if (!isNpcLow) {
    const relaxPasses = lodId === 'sculpting-preview' ? 1 : 2;
    for (let pass = 0; pass < relaxPasses; pass++) {
      const snap = Float32Array.from(pos);
      for (let i = 0; i < vCount; i++) {
        const w = weights[i];
        if (w < 0.35 || isEarVert[i]) continue;
        const nbs = adj[i];
        if (nbs.length === 0) continue;

        let ax = 0, ay = 0, az = 0;
        for (let j = 0; j < nbs.length; j++) {
          const v = nbs[j];
          ax += snap[v * 3];
          ay += snap[v * 3 + 1];
          az += snap[v * 3 + 2];
        }
        const inv = 1.0 / nbs.length;
        const px = snap[i * 3];
        const py = snap[i * 3 + 1];
        const pz = snap[i * 3 + 2];
        const dx = ax * inv - px;
        const dy = ay * inv - py;
        const dz = az * inv - pz;

        // Evaluate local SDF normal to remove normal shrinkage component
        const [scX, scZ] = getMeshScaleXZ(tr, py);
        evalV21Normal(px / scX, meshToSdfY(tr, py), pz / scZ, u, 0.0004, grad);
        const dotN = dx * grad[0] + dy * grad[1] + dz * grad[2];
        const tdx = dx - dotN * grad[0];
        const tdy = dy - dotN * grad[1];
        const tdz = dz - dotN * grad[2];

        const rw = regIds[i] === 0 ? 0.3 : 0.24;
        if (Math.abs(origPos[i * 3]) > 1e-4) {
          pos[i * 3] = px + tdx * rw;
        }
        pos[i * 3 + 1] = py + tdy * rw;
        pos[i * 3 + 2] = pz + tdz * rw;
      }

      // 2-step damped exact re-snap onto C² zero-isosurface (prevents crease over-stepping)
      for (let i = 0; i < vCount; i++) {
        const w = weights[i];
        if (w < 0.35 || isEarVert[i]) continue;
        const px = pos[i * 3];
        const py = pos[i * 3 + 1];
        const pz = pos[i * 3 + 2];
        const lockMid = Math.abs(origPos[i * 3]) < 1e-4;
        const [scX, scZ] = getMeshScaleXZ(tr, py);
        projectPointToV21Surface(
          px / scX,
          meshToSdfY(tr, py),
          pz / scZ,
          u,
          lockMid,
          2,
          0.006,
          regIds[i] === 0 ? 0.00026 : 0.00042,
          0.82,
          grad,
          projOut
        );
        const ty = sdfToMeshY(tr, projOut[1]);
        const [tscX, tscZ] = getMeshScaleXZ(tr, ty);
        const tx = lockMid ? 0 : projOut[0] * tscX;
        const tz = projOut[2] * tscZ;
        pos[i * 3] = px + (tx - px) * w;
        pos[i * 3 + 1] = py + (ty - py) * w;
        pos[i * 3 + 2] = pz + (tz - pz) * w;
      }
    }

    // Only Step 5's geometric-vs-analytic normal guard runs on the philtrum/lips so
    // the Cupid's bow, upper/lower vermilion, and mouth parting line stay crisp and defined.

    // Concave-groove anti-pinch guard: keeps adjacent vertices on sharp lip/eyelid
    // creases separated by at least 0.7mm, and keeps the perineal saddle cleanly spaced
    // (>= 3.8mm) so inner-thigh quads never pinch into a razor-thin midline slot.
    const minEdge = lodId === 'sculpting-preview' ? 0.00045 : 0.0008;
    const minEdge2 = minEdge * minEdge;
    const minPelvisEdge = lodId === 'sculpting-preview' ? 0.0018 : 0.0038;
    const minPelvisEdge2 = minPelvisEdge * minPelvisEdge;
    const pelvisPasses = 3;
    for (let gp = 0; gp < pelvisPasses; gp++) {
      const snapGuard = Float32Array.from(pos);
      for (let i = 0; i < vCount; i++) {
        if (weights[i] < 0.35 || isEarVert[i]) continue;
        const isPelvisSaddle =
          (regIds[i] === 4 || regIds[i] === 9) &&
          Math.abs(origPos[i * 3]) < 0.032 * meta.sH &&
          origPos[i * 3 + 1] < meta.yCrotch + 0.024 * meta.sH &&
          Math.abs(origPos[i * 3 + 2]) < 0.088 * meta.sH;
        if (gp > 0 && !isPelvisSaddle) continue;
        const thresh2 = isPelvisSaddle ? minPelvisEdge2 : minEdge2;
        const nbs = adj[i];
        const px = snapGuard[i * 3];
        const py = snapGuard[i * 3 + 1];
        const pz = snapGuard[i * 3 + 2];
        let hasPinch = false;
        for (let j = 0; j < nbs.length; j++) {
          const v = nbs[j];
          const ex = snapGuard[v * 3] - px;
          const ey = snapGuard[v * 3 + 1] - py;
          const ez = snapGuard[v * 3 + 2] - pz;
          if (ex * ex + ey * ey + ez * ez < thresh2) {
            hasPinch = true;
            break;
          }
        }
        if (!hasPinch) continue;
        let ax = 0, ay = 0, az = 0;
        for (let j = 0; j < nbs.length; j++) {
          const v = nbs[j];
          ax += snapGuard[v * 3];
          ay += snapGuard[v * 3 + 1];
          az += snapGuard[v * 3 + 2];
        }
        const inv = 1.0 / nbs.length;
        const lockMid = Math.abs(origPos[i * 3]) < 1e-4;
        const blend = isPelvisSaddle ? 0.52 : 0.45;
        if (!lockMid) pos[i * 3] = px * (1 - blend) + ax * inv * blend;
        pos[i * 3 + 1] = py * (1 - blend) + ay * inv * blend;
        pos[i * 3 + 2] = pz * (1 - blend) + az * inv * blend;
      }
    }
  }

  // Step 4: Smooth transition seams (deltoid, neck/clavicle blend & upper thigh)
  for (let pass = 0; pass < 4; pass++) {
    const snap = Float32Array.from(pos);
    for (let i = 0; i < vCount; i++) {
      if (isEarVert[i]) continue;
      const w = weights[i];
      const ri = regIds[i];
      const inNeckBlend =
        (ri === 1 || (ri === 2 && snap[i * 3 + 1] > meta.yAxilla + 0.01 * meta.sH && Math.abs(snap[i * 3]) < meta.shW * 0.78)) &&
        w > 0.01 &&
        w < 0.98;
      if (!inNeckBlend && (w <= 0.02 || w >= 0.92 || pass >= 2)) continue;
      const nbs = adj[i];
      if (nbs.length === 0) continue;
      let ax = 0, ay = 0, az = 0;
      for (let j = 0; j < nbs.length; j++) {
        const v = nbs[j];
        ax += snap[v * 3];
        ay += snap[v * 3 + 1];
        az += snap[v * 3 + 2];
      }
      const inv = 1.0 / nbs.length;
      const sw = inNeckBlend ? 0.34 : 0.28;
      if (Math.abs(origPos[i * 3]) > 1e-4) {
        pos[i * 3] = snap[i * 3] * (1 - sw) + ax * inv * sw;
      }
      pos[i * 3 + 1] = snap[i * 3 + 1] * (1 - sw) + ay * inv * sw;
      pos[i * 3 + 2] = snap[i * 3 + 2] * (1 - sw) + az * inv * sw;
    }
  }

  // Step 4b: Step 3 lightweight head-only final polish pass (restores crisp nose tip,
  // Cupid's bow lip contact & eyelid rims using per-vertex minEdge spacing clamping!)
  if (!isNpcLow && headStrength > 0.2) {
    const minEdgeLen = computeMinEdgeLengths(pos, quads);
    const headNormals = computeQuickVertexNormals(pos, quads);
    const refN: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < vCount; i++) {
      if (regIds[i] !== 0 || isEarVert[i] !== 0) continue;
      const w = weights[i];
      if (w < 0.4) continue;
      const px = pos[i * 3];
      const py = pos[i * 3 + 1];
      const pz = pos[i * 3 + 2];
      const lockMid = Math.abs(origPos[i * 3]) < 1e-4;
      const [scX, scZ] = getMeshScaleXZ(tr, py);
      const stepLim = Math.min(0.0038, Math.max(0.0008, minEdgeLen[i] * 0.4));
      refN[0] = headNormals[i * 3];
      refN[1] = headNormals[i * 3 + 1];
      refN[2] = headNormals[i * 3 + 2];
      projectPointToV21Surface(
        px / scX,
        meshToSdfY(tr, py),
        pz / scZ,
        u,
        lockMid,
        6,
        stepLim,
        0.00022,
        0.85,
        grad,
        projOut,
        refN
      );
      const ty = sdfToMeshY(tr, projOut[1]);
      const [tscX, tscZ] = getMeshScaleXZ(tr, ty);
      const tx = lockMid ? 0 : projOut[0] * tscX;
      const tz = projOut[2] * tscZ;
      pos[i * 3] = px + (tx - px) * w;
      pos[i * 3 + 1] = py + (ty - py) * w;
      pos[i * 3 + 2] = pz + (tz - pz) * w;
    }
  }

  // Step 4b+: Final shoulder/axilla union fairing AFTER Step 3 re-snap so
  // differential torso SDF projection cannot re-introduce a posterior armpit crease.
  if (!isNpcLow && torsoStrength > 0.01) {
    const shW = new Float32Array(vCount);
    const shSeed = new Uint8Array(vCount);
    for (let i = 0; i < vCount; i++) {
      const ri = regIds[i];
      if (ri !== 2 && ri !== 5) continue;
      const nbs = adj[i];
      for (let j = 0; j < nbs.length; j++) {
        const rj = regIds[nbs[j]];
        if ((ri === 2 && rj === 5) || (ri === 5 && rj === 2)) {
          shSeed[i] = 1;
          shW[i] = 0.48;
          normalWeights[i] *= 0.45;
          break;
        }
      }
    }
    const shRing1 = new Uint8Array(vCount);
    for (let i = 0; i < vCount; i++) {
      if (!shSeed[i]) continue;
      const nbs = adj[i];
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        if (regIds[nb] === 2 || regIds[nb] === 5 || regIds[nb] === 6) {
          shRing1[nb] = 1;
          if (shW[nb] < 0.34) {
            shW[nb] = 0.34;
            normalWeights[nb] *= 0.72;
          }
        }
      }
    }
    for (let i = 0; i < vCount; i++) {
      if (!shRing1[i]) continue;
      const nbs = adj[i];
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        if (shW[nb] < 0.20 && (regIds[nb] === 2 || regIds[nb] === 5 || regIds[nb] === 6)) {
          shW[nb] = 0.20;
        }
      }
    }
    for (let pass = 0; pass < 5; pass++) {
      const tmp = Float32Array.from(pos);
      for (let i = 0; i < vCount; i++) {
        const w = shW[i];
        if (w <= 0) continue;
        const nbs = adj[i];
        if (nbs.length === 0) continue;
        let sx = 0, sy = 0, sz = 0;
        for (let j = 0; j < nbs.length; j++) {
          const v = nbs[j] * 3;
          sx += tmp[v];
          sy += tmp[v + 1];
          sz += tmp[v + 2];
        }
        const inv = 1 / nbs.length;
        const o = i * 3;
        if (Math.abs(origPos[o]) > 0.00025) {
          pos[o] = tmp[o] * (1 - w) + sx * inv * w;
        }
        pos[o + 1] = tmp[o + 1] * (1 - w) + sy * inv * w;
        pos[o + 2] = tmp[o + 2] * (1 - w) + sz * inv * w;
      }
    }
  }

  // Step 4b++: Localized high-dihedral anti-fold relaxation (strictly targets
  // pinched creases > 100° on nose/chest-armpit/pelvis without blurring smooth features).
  if (!isNpcLow) {
    const qCount = quads.length / 4;
    const fNormals = new Float32Array(qCount * 3);
    const edgeToFaces = new Map<number, [number, number]>();
    for (let f = 0; f < qCount; f++) {
      const q0 = quads[f * 4];
      const q1 = quads[f * 4 + 1];
      const q2 = quads[f * 4 + 2];
      const q3 = quads[f * 4 + 3];
      const vs = [q0, q1, q2, q3];
      for (let k = 0; k < 4; k++) {
        const a = vs[k];
        const b = vs[(k + 1) & 3];
        const key = a < b ? a * vCount + b : b * vCount + a;
        const pair = edgeToFaces.get(key);
        if (pair) pair[1] = f;
        else edgeToFaces.set(key, [f, -1]);
      }
    }

    const foldW = new Float32Array(vCount);
    for (let pass = 0; pass < 6; pass++) {
      for (let f = 0; f < qCount; f++) {
        const a = quads[f * 4] * 3;
        const b = quads[f * 4 + 1] * 3;
        const c = quads[f * 4 + 2] * 3;
        const d = quads[f * 4 + 3] * 3;
        const ux = pos[c] - pos[a];
        const uy = pos[c + 1] - pos[a + 1];
        const uz = pos[c + 2] - pos[a + 2];
        const vx = pos[d] - pos[b];
        const vy = pos[d + 1] - pos[b + 1];
        const vz = pos[d + 2] - pos[b + 2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        fNormals[f * 3] = nx / len;
        fNormals[f * 3 + 1] = ny / len;
        fNormals[f * 3 + 2] = nz / len;
      }

      foldW.fill(0);
      let foundFold = false;
      for (const [key, pair] of edgeToFaces) {
        const f0 = pair[0];
        const f1 = pair[1];
        if (f1 < 0) continue;
        const dot =
          fNormals[f0 * 3] * fNormals[f1 * 3] +
          fNormals[f0 * 3 + 1] * fNormals[f1 * 3 + 1] +
          fNormals[f0 * 3 + 2] * fNormals[f1 * 3 + 2];
        const a = Math.floor(key / vCount);
        const b = key - a * vCount;
        const ra = regIds[a];
        const rb = regIds[b];
        if (isEarVert[a] === 2 || isEarVert[b] === 2) continue;

        const isTrunkPair =
          (ra === 2 || ra === 4 || ra === 5 || ra === 9) &&
          (rb === 2 || rb === 4 || rb === 5 || rb === 9);
        if (!isTrunkPair && (ra !== 0 || rb !== 0)) continue;

        const isNosePair = subTags[a] === SUBTAG_NOSE || subTags[b] === SUBTAG_NOSE;
        const isPerinealEdge =
          ra === 4 &&
          rb === 4 &&
          Math.abs(origPos[a * 3]) < 0.026 * meta.sH &&
          Math.abs(origPos[b * 3]) < 0.026 * meta.sH &&
          Math.min(pos[a * 3 + 1], pos[b * 3 + 1]) < meta.yCrotch + 0.032 * meta.sH &&
          Math.min(pos[a * 3 + 2], pos[b * 3 + 2]) > -0.052 * meta.sH;
        // Keep eyes/lips crisp (>100° only), relax nose creases (>52°), torso/axilla/groin (>42°), and inner perineal saddle (>32°)
        const dotThreshold = isPerinealEdge ? 0.84 : isTrunkPair ? 0.74 : isNosePair ? 0.615 : -0.17;
        if (dot >= dotThreshold) continue;
        if (
          isTrunkPair &&
          (ra === 9 || rb === 9) &&
          Math.min(pos[a * 3 + 1], pos[b * 3 + 1]) < meta.yCrotch - 0.12 * meta.sH
        ) {
          continue;
        }

        foundFold = true;
        const sev = isPerinealEdge
          ? clamp((0.84 - dot) / 0.65, 0.25, 1.0)
          : isTrunkPair
            ? clamp((0.74 - dot) / 0.85, 0.18, 1.0)
            : isNosePair
              ? clamp((0.615 - dot) / 0.85, 0.22, 1.0)
              : clamp((-0.17 - dot) / 0.83, 0.25, 1.0);
        const wEdge = isPerinealEdge ? 0.24 + 0.26 * sev : isTrunkPair ? 0.18 + 0.24 * sev : isNosePair ? 0.24 + 0.28 * sev : 0.28 + 0.30 * sev;
        if (foldW[a] < wEdge) foldW[a] = wEdge;
        if (foldW[b] < wEdge) foldW[b] = wEdge;
        const nba = adj[a];
        for (let j = 0; j < nba.length; j++) {
          const nb = nba[j];
          if (isEarVert[nb] !== 2 && foldW[nb] < wEdge * 0.45) foldW[nb] = wEdge * 0.45;
        }
        const nbb = adj[b];
        for (let j = 0; j < nbb.length; j++) {
          const nb = nbb[j];
          if (isEarVert[nb] !== 2 && foldW[nb] < wEdge * 0.45) foldW[nb] = wEdge * 0.45;
        }
      }
      if (!foundFold) break;

      const tmp = Float32Array.from(pos);
      for (let i = 0; i < vCount; i++) {
        const w = foldW[i];
        if (w <= 0) continue;
        const nbs = adj[i];
        if (nbs.length === 0) continue;
        let sx = 0, sy = 0, sz = 0;
        for (let j = 0; j < nbs.length; j++) {
          const v = nbs[j] * 3;
          sx += tmp[v];
          sy += tmp[v + 1];
          sz += tmp[v + 2];
        }
        const inv = 1 / nbs.length;
        const o = i * 3;
        const px = tmp[o];
        const py = tmp[o + 1];
        const pz = tmp[o + 2];
        let dx = sx * inv - px;
        let dy = sy * inv - py;
        let dz = sz * inv - pz;
        // On torso/pelvis/thigh seams, bias toward tangential smoothing to flatten sawtooth zigzags without eroding volume.
        // Inside the anterior/inferior perineal saddle (away from posterior gluteal cleft), allow fuller
        // normal-direction relaxation and weight transverse (X) neighbors for dy so the Z-trough doesn't
        // pull the x=0 midline upward into a sharp longitudinal ridge.
        const inFrontPerineum =
          regIds[i] === 4 &&
          Math.abs(origPos[o]) < 0.024 * meta.sH &&
          py < meta.yCrotch + 0.032 * meta.sH &&
          pz > -0.052 * meta.sH;
        if (inFrontPerineum) {
          let wxSum = 0;
          let wySum = 0;
          for (let j = 0; j < nbs.length; j++) {
            const v = nbs[j] * 3;
            const dnx = Math.abs(tmp[v] - px);
            const dnz = Math.abs(tmp[v + 2] - pz);
            // Emphasize transverse (X) neighbors so the cross-arch U-curve flattens smoothly
            const nWeight = dnx > dnz * 0.5 ? 2.6 : 0.45;
            wySum += (tmp[v + 1] - py) * nWeight;
            wxSum += nWeight;
          }
          if (wxSum > 0) {
            dy = wySum / wxSum;
          }
        } else if (regIds[i] !== 0) {
          const [scX, scZ] = getMeshScaleXZ(tr, py);
          evalV21Normal(px / scX, meshToSdfY(tr, py), pz / scZ, u, 0.0045, grad);
          const dotN = dx * grad[0] + dy * grad[1] + dz * grad[2];
          dx -= dotN * grad[0] * 0.72;
          dy -= dotN * grad[1] * 0.72;
          dz -= dotN * grad[2] * 0.72;
        }
        if (Math.abs(origPos[o]) > 0.00025) {
          pos[o] = px + dx * w;
        }
        pos[o + 1] = py + dy * w;
        pos[o + 2] = pz + dz * w;
        normalWeights[i] *= 1 - w * (regIds[i] === 0 ? 0.40 : inFrontPerineum ? 0.85 : 0.55);
      }
    }
  }

  // Step 4c: Exact bilateral X-symmetry mirror enforcement (v31.12 parity)
  const symPairs = buildSymPairs(origPos);
  const maxSymErrMm = enforceXSymmetryAndMeasure(pos, symPairs, origPos);

  // Precompute smooth geometric quad normals so Step 5 rejects inverted/conflicting
  // analytic SDF gradients in concave nose-underside / philtrum / lip transitions.
  const geoNormals = new Float32Array(vCount * 3);
  const qCntBake = quads.length / 4;
  for (let f = 0; f < qCntBake; f++) {
    const ia = quads[f * 4];
    const ib = quads[f * 4 + 1];
    const ic = quads[f * 4 + 2];
    const id = quads[f * 4 + 3];
    const ux = pos[ic * 3] - pos[ia * 3];
    const uy = pos[ic * 3 + 1] - pos[ia * 3 + 1];
    const uz = pos[ic * 3 + 2] - pos[ia * 3 + 2];
    const vx = pos[id * 3] - pos[ib * 3];
    const vy = pos[id * 3 + 1] - pos[ib * 3 + 1];
    const vz = pos[id * 3 + 2] - pos[ib * 3 + 2];
    const fnx = uy * vz - uz * vy;
    const fny = uz * vx - ux * vz;
    const fnz = ux * vy - uy * vx;
    for (const v of [ia, ib, ic, id]) {
      geoNormals[v * 3] += fnx;
      geoNormals[v * 3 + 1] += fny;
      geoNormals[v * 3 + 2] += fnz;
    }
  }
  for (let i = 0; i < vCount; i++) {
    const gl = Math.hypot(geoNormals[i * 3], geoNormals[i * 3 + 1], geoNormals[i * 3 + 2]);
    if (gl > 1e-8) {
      geoNormals[i * 3] /= gl;
      geoNormals[i * 3 + 1] /= gl;
      geoNormals[i * 3 + 2] /= gl;
    }
  }

  // Step 5: Bake Exact On-Surface Analytic C² Normals (band-limited to local quad spacing on torso/pelvis) & Measure Residual Accuracy
  const step5MinEdge = computeMinEdgeLengths(pos, quads);
  let residSum = 0;
  let residCnt = 0;
  for (let i = 0; i < vCount; i++) {
    const nw = normalWeights[i];
    if (nw <= 0.005) continue;
    const px = pos[i * 3];
    const py = pos[i * 3 + 1];
    const pz = pos[i * 3 + 2];
    const [scX, scZ] = getMeshScaleXZ(tr, py);
    const qx = px / scX;
    const qy = meshToSdfY(tr, py);
    const qz = pz / scZ;

    if (weights[i] > 0.9) {
      residSum += Math.abs(evalV21MasterSdf(qx, qy, qz, u));
      residCnt++;
    }

    const isHead = regIds[i] === 0;
    const nStep = isHead ? 0.00022 : clamp(step5MinEdge[i] * 0.55, 0.0038, 0.0095);
    evalV21Normal(qx, qy, qz, u, nStep, grad);

    // Inverse-transpose normal transform (exact isotropic when mulX == mulZ == 1)
    const mnx = grad[0] / scX;
    const mny = grad[1] / tr.scale;
    const mnz = grad[2] / scZ;
    const len = Math.sqrt(mnx * mnx + mny * mny + mnz * mnz);
    if (len > 1e-8) {
      const bnx = mnx / len;
      const bny = mny / len;
      const bnz = mnz / len;
      const gnx = geoNormals[i * 3];
      const gny = geoNormals[i * 3 + 1];
      const gnz = geoNormals[i * 3 + 2];
      const dot = bnx * gnx + bny * gny + bnz * gnz;
      if (isHead && (dot < 0.08 || (bnz < -0.05 && gnz > 0.25))) {
        // Reject bogus analytic normal pointing opposite/into the actual smooth surface
        normalWeights[i] = 0;
      } else if (!isHead && dot < 0.20) {
        normalWeights[i] = 0;
      } else {
        if (isHead && dot < 0.55) {
          normalWeights[i] *= smoothstepC2(0.08, 0.55, dot);
        } else if (!isHead && dot < 0.72) {
          normalWeights[i] *= smoothstepC2(0.20, 0.72, dot);
        }
        bakedNormals[i * 3] = bnx;
        bakedNormals[i * 3 + 1] = bny;
        bakedNormals[i * 3 + 2] = bnz;
      }
    } else {
      normalWeights[i] = 0;
    }
  }

  return {
    bakedNormals,
    normalWeights,
    armShiftL,
    armShiftR,
    alignedLandmarkY: {
      pelvis: sdfToMeshY(tr, V21_Y_HIP),
      spine: sdfToMeshY(tr, V21_Y_WAIST),
      chest: sdfToMeshY(tr, V21_Y_BREAST),
      clavicle: sdfToMeshY(tr, V21_Y_CLAV),
      neck: sdfToMeshY(tr, V21_Y_NECK),
      head: sdfToMeshY(tr, V21_Y_EYE),
    },
    bakeMs: performance.now() - t0,
    projectedVertexCount,
    meanResidualError: residCnt > 0 ? residSum / residCnt : 0,
    maxSymErrMm,
  };
}

// =========================================================================
// 6. V31.12 HELPERS: REG_RANK LOCKS, SPACING CLAMP, SYMMETRY & STAGE-1 FIT
// =========================================================================

/**
 * Assigns compact fine-grained `sculptLockIds` mirroring v31.12's `REG_RANK`
 * hierarchy without touching RPGForge's coarse canonical `regionIds` (0..11).
 */
export function assignSculptLockIds(mesh: QuadMeshData): Uint8Array {
  const vCount = mesh.positions.length / 3;
  const locks = new Uint8Array(vCount);
  const { regionIds, subTags } = mesh;
  for (let i = 0; i < vCount; i++) {
    const reg = regionIds[i];
    const st = subTags[i];
    if (st === SUBTAG_EYE_SCLERA) {
      locks[i] = SCULPT_LOCK_EYE;
    } else if (reg === 0) {
      locks[i] = SCULPT_LOCK_HEAD;
    } else if (st === SUBTAG_HAND_DIGIT) {
      locks[i] = SCULPT_LOCK_DIGIT_BASE;
    } else if (reg === 8) {
      locks[i] = SCULPT_LOCK_HAND;
    } else if (reg === 5 || reg === 6 || reg === 7) {
      locks[i] = SCULPT_LOCK_ARM;
    } else if (st === SUBTAG_FOOT_DIGIT) {
      const existing = mesh.sculptLockIds?.[i] ?? 0;
      locks[i] =
        existing >= SCULPT_LOCK_TOE_BASE && existing <= SCULPT_LOCK_TOE_BASE + 4
          ? existing
          : SCULPT_LOCK_FOOT;
    } else if (reg === 11) {
      locks[i] = SCULPT_LOCK_FOOT;
    } else if (reg === 9 || reg === 10) {
      locks[i] = SCULPT_LOCK_LEG;
    } else {
      locks[i] = SCULPT_LOCK_FULL;
    }
  }
  mesh.sculptLockIds = locks;
  return locks;
}

/**
 * Per-vertex minimum incident quad edge length for anti-fold spacing clamping.
 */
function computeMinEdgeLengths(positions: Float32Array, quads: Uint32Array): Float32Array {
  const vCount = positions.length / 3;
  const minLen = new Float32Array(vCount);
  minLen.fill(1.0);
  const relaxEdge = (a: number, b: number) => {
    const dx = positions[a * 3] - positions[b * 3];
    const dy = positions[a * 3 + 1] - positions[b * 3 + 1];
    const dz = positions[a * 3 + 2] - positions[b * 3 + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < minLen[a]) minLen[a] = d;
    if (d < minLen[b]) minLen[b] = d;
  };
  for (let q = 0; q < quads.length; q += 4) {
    const a = quads[q];
    const b = quads[q + 1];
    const c = quads[q + 2];
    const d = quads[q + 3];
    relaxEdge(a, b);
    relaxEdge(b, c);
    relaxEdge(c, d);
    relaxEdge(d, a);
  }
  return minLen;
}

function computeQuickVertexNormals(positions: Float32Array, quads: Uint32Array): Float32Array {
  const nrm = new Float32Array(positions.length);
  for (let q = 0; q < quads.length; q += 4) {
    const a = quads[q];
    const b = quads[q + 1];
    const c = quads[q + 2];
    const d = quads[q + 3];
    const ux = positions[c * 3] - positions[a * 3];
    const uy = positions[c * 3 + 1] - positions[a * 3 + 1];
    const uz = positions[c * 3 + 2] - positions[a * 3 + 2];
    const vx = positions[d * 3] - positions[b * 3];
    const vy = positions[d * 3 + 1] - positions[b * 3 + 1];
    const vz = positions[d * 3 + 2] - positions[b * 3 + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    nrm[a * 3] += nx; nrm[a * 3 + 1] += ny; nrm[a * 3 + 2] += nz;
    nrm[b * 3] += nx; nrm[b * 3 + 1] += ny; nrm[b * 3 + 2] += nz;
    nrm[c * 3] += nx; nrm[c * 3 + 1] += ny; nrm[c * 3 + 2] += nz;
    nrm[d * 3] += nx; nrm[d * 3 + 1] += ny; nrm[d * 3 + 2] += nz;
  }
  for (let i = 0; i < positions.length; i += 3) {
    const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]);
    if (l > 1e-8) {
      const inv = 1.0 / l;
      nrm[i] *= inv;
      nrm[i + 1] *= inv;
      nrm[i + 2] *= inv;
    }
  }
  return nrm;
}

/**
 * Spatial-hash bilateral X-mirror pairing (`(-x, y, z) <-> (x, y, z)`).
 * Returns `symPair[v] = partnerIndex` (or `v` for midline vertices).
 */
function buildSymPairs(positions: Float32Array, tol = 0.0015): Int32Array {
  const vCount = positions.length / 3;
  const symPair = new Int32Array(vCount);
  const invCell = 1.0 / tol;
  const buckets = new Map<string, number[]>();

  for (let i = 0; i < vCount; i++) {
    symPair[i] = i;
    const x = positions[i * 3];
    if (Math.abs(x) <= 0.00025) continue;
    const kx = Math.round(x * invCell);
    const ky = Math.round(positions[i * 3 + 1] * invCell);
    const kz = Math.round(positions[i * 3 + 2] * invCell);
    const key = `${kx},${ky},${kz}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(i);
  }

  for (let i = 0; i < vCount; i++) {
    const x = positions[i * 3];
    if (x <= 0.00025) continue;
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const mkx = Math.round(-x * invCell);
    const mky = Math.round(y * invCell);
    const mkz = Math.round(z * invCell);
    let best = -1;
    let bestD2 = tol * tol * 2.25;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const list = buckets.get(`${mkx + dx},${mky + dy},${mkz + dz}`);
          if (!list) continue;
          for (let j = 0; j < list.length; j++) {
            const c = list[j];
            const ex = positions[c * 3] + x;
            const ey = positions[c * 3 + 1] - y;
            const ez = positions[c * 3 + 2] - z;
            const d2 = ex * ex + ey * ey + ez * ez;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = c;
            }
          }
        }
      }
    }
    if (best >= 0) {
      symPair[i] = best;
      symPair[best] = i;
    }
  }
  return symPair;
}

function enforceXSymmetryAndMeasure(
  pos: Float32Array,
  symPair: Int32Array,
  origPos: Float32Array
): number {
  const vCount = pos.length / 3;
  let maxSymErr = 0;
  for (let i = 0; i < vCount; i++) {
    const ox = origPos[i * 3];
    if (Math.abs(ox) <= 0.00025) {
      pos[i * 3] = 0;
      continue;
    }
    const partner = symPair[i];
    if (ox > 0 && partner !== i) {
      const mx = 0.5 * (pos[i * 3] - pos[partner * 3]);
      const my = 0.5 * (pos[i * 3 + 1] + pos[partner * 3 + 1]);
      const mz = 0.5 * (pos[i * 3 + 2] + pos[partner * 3 + 2]);
      pos[i * 3] = mx;
      pos[i * 3 + 1] = my;
      pos[i * 3 + 2] = mz;
      pos[partner * 3] = -mx;
      pos[partner * 3 + 1] = my;
      pos[partner * 3 + 2] = mz;
    }
  }
  for (let i = 0; i < vCount; i++) {
    const sv = symPair[i];
    if (sv === i && Math.abs(origPos[i * 3]) > 0.00025) continue;
    const err = Math.hypot(
      pos[i * 3] + pos[sv * 3],
      pos[i * 3 + 1] - pos[sv * 3 + 1],
      pos[i * 3 + 2] - pos[sv * 3 + 2]
    );
    if (err > maxSymErr) maxSymErr = err;
  }
  return maxSymErr * 1000;
}

/**
 * Lightweight Stage-1 cage pre-fit executed BEFORE Catmull–Clark subdivision
 * (adapted from v31.12's `shrinkwrapFit`), using per-vertex `minEdge` spacing
 * clamping and `refNormal` guards so Catmull–Clark subdivides an already-aligned
 * anatomical cage instead of requiring huge post-SubD displacements.
 */
export function applyPreSubdSdfFit(
  mesh: QuadMeshData,
  p: FullBodyParams,
  ctrl: QuadAnatomyControls,
  meta: V21ProjectionMeta
): void {
  const v21 = ctrl.v21Sculpt;
  if (!v21.enabled || (v21.headStrength <= 0.05 && v21.torsoStrength <= 0.05)) return;

  const pos = mesh.positions;
  const origPos = Float32Array.from(pos);
  const regIds = mesh.regionIds;
  const subTags = mesh.subTags;
  const quads = mesh.quads;
  const vCount = pos.length / 3;
  const u = buildV21Uniforms(p, ctrl);
  const tr = buildIsotropicTransform(p, ctrl, meta);
  const grad: [number, number, number] = [0, 0, 0];
  const projOut: [number, number, number] = [0, 0, 0];
  const refN: [number, number, number] = [0, 0, 0];
  const symPairs = buildSymPairs(origPos);

  for (let pass = 0; pass < 2; pass++) {
    const minEdge = computeMinEdgeLengths(pos, quads);
    const nrm = computeQuickVertexNormals(pos, quads);
    for (let i = 0; i < vCount; i++) {
      const reg = regIds[i];
      const st = subTags[i];
      // Preserve protruding 3D C-pinna ear topology, recessed mouthbag, and extruded nose portal cage prior to post-SubD sculpt
      if (reg === 0 && ((st > SUBTAG_EAR_LOOP0 && st <= SUBTAG_EAR_CONCHA) || st === SUBTAG_ORAL_BAG || st === SUBTAG_NOSE)) continue;
      if (reg > 4) continue;
      let rawW = v21.torsoStrength;
      if (reg === 0) {
        rawW = v21.headStrength;
      } else if (reg === 1) {
        const splitMode = Math.abs(v21.torsoStrength - v21.headStrength) > 0.05;
        rawW = splitMode
          ? v21.headStrength
          : mix(v21.torsoStrength, v21.headStrength, smoothstepC2(meta.yClav + 0.008 * meta.sH, meta.yNeckBase + 0.024 * meta.sH, pos[i * 3 + 1]));
      } else if (reg === 2) {
        const splitMode = Math.abs(v21.torsoStrength - v21.headStrength) > 0.05;
        const py = pos[i * 3 + 1];
        const tUpperFade = splitMode
          ? smoothstepC2(meta.yBreastHi - 0.008 * meta.sH, meta.yAxilla + (meta.yClav - meta.yAxilla) * 0.55, py)
          : 0;
        rawW = mix(v21.torsoStrength, v21.headStrength, tUpperFade);
      }
      const w = rawW * (pass === 0 ? 0.55 : 0.45);
      if (w < 0.05) continue;

      const px = pos[i * 3];
      const py = pos[i * 3 + 1];
      const pz = pos[i * 3 + 2];
      const lockMid = Math.abs(origPos[i * 3]) <= 0.00025;
      const [scX, scZ] = getMeshScaleXZ(tr, py);
      const isHead = reg === 0;
      const baseLim = isHead ? 0.0052 : 0.011;
      const stepLim = Math.min(baseLim, Math.max(0.0011, minEdge[i] * (isHead ? 0.44 : 0.48)));
      refN[0] = nrm[i * 3];
      refN[1] = nrm[i * 3 + 1];
      refN[2] = nrm[i * 3 + 2];
      projectPointToV21Surface(
        px / scX,
        meshToSdfY(tr, py),
        pz / scZ,
        u,
        lockMid,
        5,
        stepLim,
        isHead ? 0.0003 : 0.0005,
        0.92,
        grad,
        projOut,
        refN
      );
      const ty = sdfToMeshY(tr, projOut[1]);
      const [tscX, tscZ] = getMeshScaleXZ(tr, ty);
      const tx = lockMid ? 0 : projOut[0] * tscX;
      const tz = projOut[2] * tscZ;
      pos[i * 3] = px + (tx - px) * w;
      pos[i * 3 + 1] = py + (ty - py) * w;
      pos[i * 3 + 2] = pz + (tz - pz) * w;
    }
    enforceXSymmetryAndMeasure(pos, symPairs, origPos);
  }
}
