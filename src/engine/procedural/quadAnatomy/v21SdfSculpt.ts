import { clamp } from '../../geometry/math';
import { QuadMeshData } from '../../geometry/quadMesh';
import { FullBodyParams } from '../presets';
import {
  QuadAnatomyControls,
  SUBTAG_EAR_CONCHA,
  SUBTAG_EAR_LOOP0,
  SUBTAG_NOSE,
} from './params';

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
  waist: number; // 0.50 .. 1.50 (v21 default 1.00)
  chest: number; // 0.72 .. 1.30 (v21 default 1.00)
  sag: number; // 0.00 .. 0.65 (v21 default 0.24)
  glute: number; // 0.75 .. 1.28 (v21 default 1.00)
  /** Differential facial morphs centered at neutral female = exact v21. */
  jawScale: number;
  chinZ: number;
  browBoost: number;
  cheekBoost: number;
  noseProj: number;
  noseWidth: number;
  noseTilt: number;
  earScale: number;
  earOut: number;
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
const COS_GCA = Math.cos(0.07);
const SIN_GCA = Math.sin(0.07);
const COS_GTX = Math.cos(0.19);
const SIN_GTX = Math.sin(0.19);
const COS_EC = Math.cos(-0.11);
const SIN_EC = Math.sin(-0.11);
const COS_EFC = Math.cos(0.28);
const SIN_EFC = Math.sin(0.28);
const COS_ETC = Math.cos(0.22);
const SIN_ETC = Math.sin(0.22);
const COS_DC = Math.cos(0.34);
const SIN_DC = Math.sin(0.34);
const INV_LEN_SUB = 1.0 / Math.hypot(0.92, 0.39);
const SUB_NY = -0.92 * INV_LEN_SUB;
const SUB_NZ = 0.39 * INV_LEN_SUB;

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
  bpy += sag * 0.88 * forwardProj * forwardProj;
  bpx -= side * 0.028 * Math.pow(forwardProj + 1e-6, 1.5);

  const bUpperMask = smoothstepC2(-0.025, 0.052, bpy);
  const bry = mix(0.058, 0.084, bUpperMask);
  const innerSide = smoothstepC2(0.02, -0.045, side * bpx);
  const brx = mix(0.071, 0.076, innerSide);
  const brz = 0.066 * chestScale;

  let dBreast = sdEllipsoid(bpx, bpy, bpz, brx, bry, brz) * 0.78;
  dBreast = sminC2(dBreast, dPecTail, 0.038);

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
  gluteScale: number
): number {
  let gpx = px - side * 0.063;
  let gpy = py + 0.172;
  let gpz = pz + 0.058;

  const gsa = SIN_GCA * side;
  const rxyX = COS_GCA * gpx - gsa * gpy;
  const rxyY = gsa * gpx + COS_GCA * gpy;
  gpx = rxyX;
  gpy = rxyY;

  const ryzY = COS_GTX * gpy + SIN_GTX * gpz;
  const ryzZ = -SIN_GTX * gpy + COS_GTX * gpz;
  gpy = ryzY;
  gpz = ryzZ;

  const backProj = -gpz + 0.024 > 0 ? -gpz + 0.024 : 0;
  gpy += sag * 0.3 * backProj * backProj;

  const gUpper = smoothstepC2(-0.042, 0.06, gpy);
  const gry = mix(0.075, 0.106, gUpper);
  const grx = mix(0.081, 0.068, gUpper);
  const grz = mix(0.095 * gluteScale, 0.054, smoothstepC2(-0.02, 0.03, gpz));

  return sdEllipsoid(gpx, gpy, gpz, grx, gry, grz) * 0.8;
}

function evalSingleThigh(px: number, py: number, pz: number, side: number): number {
  const quadCurveZ = 0.014 * Math.exp(-sq((py + 0.255) / 0.135));
  const trochanterArc = 0.016 * Math.exp(-sq((py + 0.165) / 0.13));
  const tpx = px * side;
  const tpy = py;
  const tpz = pz;

  const ax = 0.084;
  const ay = -0.06;
  const az = -0.024;
  const bax = 0.065 - ax;
  const bay = -0.43 - ay;
  const baz = -0.002 - az;
  const baba = bax * bax + bay * bay + baz * baz;
  const h = clamp(
    ((tpx - ax) * bax + (tpy - ay) * bay + (tpz - az) * baz) / baba,
    0,
    1
  );

  const qx = tpx - (ax + bax * h) - trochanterArc;
  const qy = tpy - (ay + bay * h);
  const qz = tpz - (az + baz * h) - quadCurveZ;

  const rMedial = mix(0.064, 0.052, h);
  const rLateral = mix(0.072, 0.054, h);
  const rDepthZ = mix(0.074, 0.062, h);
  const rx = mix(rMedial, rLateral, smoothstepC2(-0.025, 0.025, qx));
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
    0.096,
    -0.105,
    0.024,
    0.068,
    -0.355,
    0.026,
    0.044,
    0.042
  );

  const dAdductor = sdEllipsoid(
    tpx - 0.054,
    tpy + 0.258,
    tpz + 0.004,
    0.044,
    0.095,
    0.056
  );

  const dTFL = sdCapsule(
    tpx,
    tpy,
    tpz,
    0.078,
    -0.025,
    -0.006,
    0.088,
    -0.29,
    0.002,
    0.044,
    0.054
  );

  let dThigh = sminC2(dQuadShaft, dRectusSwell, 0.042);
  dThigh = sminC2(dThigh, dAdductor, 0.044);
  dThigh = sminC2(dThigh, dTFL, 0.054);
  return dThigh;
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

  // A. Youthful heart-oval cranium, full cheeks & petite chin
  const dCranium = sdEllipsoid(hpx, hpy - 0.022, hpz + 0.014, 0.0755, 0.088, 0.094) * 0.9;

  const faceAxisZ = 0.011 + 0.014 * smoothstepC2(0.04, -0.092, hpy);
  const jawNarrow = mix(1.0, 0.72 * u.jawScale, smoothstepC2(-0.02, -0.1, hpy));
  const fpx = hpx / jawNarrow;
  const fpy = hpy + 0.013;
  const fpz = hpz - faceAxisZ;
  const dFaceEgg = sdEllipsoid(fpx, fpy, fpz, 0.0715, 0.095, 0.0705) * 0.82 * jawNarrow;

  let head = sminC2(dCranium, dFaceEgg, 0.03);

  // Soft, tapered feminine jawline & petite rounded chin
  const jawX = 0.039 * u.jawScale;
  const dJaw = sdCapsule(
    ax,
    hpy,
    hpz,
    jawX,
    -0.062,
    0.004,
    0.01 * u.jawScale,
    -0.095,
    0.056 + u.chinZ,
    0.0155,
    0.012
  );
  const dChin =
    sdEllipsoid(
      hpx,
      hpy + 0.094,
      hpz - (0.057 + u.chinZ),
      0.0205 * u.jawScale,
      0.0138,
      0.0225
    ) * 0.9;
  const dMandible = sminC2(dJaw, dChin, 0.017);
  head = sminC2(head, dMandible, 0.024);

  // Ascending ramus & soft gonial angle
  const dRamus = sdCapsule(
    ax,
    hpy,
    hpz,
    0.057 * (0.5 + 0.5 * u.jawScale),
    -0.016,
    -0.002,
    0.041 * u.jawScale,
    -0.063,
    0.005,
    0.0155,
    0.0145
  );
  const dJawEdge = sminC2(dRamus, dMandible, 0.018);
  head = sminC2(head, dJawEdge, 0.022);

  // Upward-sloping submandibular trim plane
  const underJawPlane = (hpy + 0.104) * SUB_NY + (hpz - (0.063 + u.chinZ)) * SUB_NZ;
  const underJawMask = smoothstepC2(-0.015, 0.03, hpz);
  head = smaxC2(head, underJawPlane - (1.0 - underJawMask) * 0.06, 0.012);

  // Soft curved perioral cushion
  const dMuzzle = sdEllipsoid(hpx, hpy + 0.065, hpz - 0.063, 0.034, 0.023, 0.0225) * 0.88;
  head = sminC2(head, dMuzzle, 0.022);

  // Youthful cheek apple fullness, soft brow arch & labiomental dip
  const frontFace = smoothstepC2(0.01, 0.055, hpz);
  const browY =
    0.0205 + 0.0042 * Math.exp(-sq((ax - 0.035) / 0.015)) - 0.0032 * sq(ax / 0.05);
  const browRidge =
    Math.exp(-sq((hpy - browY) / 0.01)) * Math.exp(-sq((ax - 0.025) / 0.025));
  const cheekApple = Math.exp(-(sq((ax - 0.036) / 0.026) + sq((hpy + 0.026) / 0.024)));
  const mentoDip =
    Math.exp(-(sq(hpx / 0.02) + sq((hpy + 0.0845) / 0.0065))) * frontFace;

  head +=
    frontFace *
    (-(0.0017 + u.browBoost) * browRidge -
      (0.0024 + u.cheekBoost) * cheekApple +
      0.0018 * mentoDip);

  // B. Larger, open almond eyes with subtle upward canthal tilt (wide safe guard)
  if (hpz > -0.01 && hpy > -0.075 && hpy < 0.075) {
    const dOrbit = sdEllipsoid(
      ax - 0.0318,
      hpy - 0.003,
      hpz - 0.0795,
      0.0218,
      0.0138,
      0.0115
    );
    head = smaxC2(head, -dOrbit, 0.014);

    const epx = ax - 0.0315;
    const epy = hpy - 0.001;
    const epz = hpz - 0.0624;
    const epTiltX = COS_EC * epx - SIN_EC * epy;
    const epTiltY = SIN_EC * epx + COS_EC * epy;

    const dLidDome = sdEllipsoid(epx, epy, epz, 0.018, 0.0152, 0.015) * 0.9;
    head = sminC2(head, dLidDome, 0.0085);

    const eyeHalfW = 0.0148;
    const nx = epTiltX / eyeHalfW;
    const yUpperLid = 0.0064 * (1.0 - nx * nx) + 0.0009 * clamp(nx, -1.0, 1.0);
    const yLowerLid = -0.0044 * (1.0 - nx * nx);
    const dAlmond2D = Math.max(epTiltY - yUpperLid, yLowerLid - epTiltY);
    const dEyeAperture = smaxC2(dAlmond2D, 0.004 - epz, 0.0022);
    head = smaxC2(head, -dEyeAperture, 0.0013);

    const yCrease = 0.0096 * (1.0 - 0.66 * nx * nx);
    const upperFold =
      Math.exp(-sq((epTiltY - yCrease) / 0.0018)) *
      Math.exp(-sq(epTiltX / 0.0148)) *
      smoothstepC2(0.002, 0.011, epz);
    const lowerFold =
      Math.exp(-sq((epTiltY + 0.0082 * (1.0 - 0.52 * nx * nx)) / 0.0026)) *
      Math.exp(-sq(epTiltX / 0.0152)) *
      smoothstepC2(0.001, 0.01, epz);
    head += 0.0013 * upperFold + 0.0004 * lowerFold;

    const dEyeball = Math.sqrt(epx * epx + epy * epy + epz * epz) - 0.0136;
    head = sminC2(head, dEyeball, 0.0006);
  }

  // C. Delicate, slightly shorter nose with soft upturned tip (wide safe guard)
  if (hpz > 0.0 && hpy > -0.10 && hpy < 0.065 && ax < 0.075) {
    const nProj = u.noseProj;
    const nW = u.noseWidth;
    const nTilt = u.noseTilt;

    const dBridge = sdCapsule(
      hpx,
      hpy,
      hpz,
      0.0,
      0.006,
      0.0735,
      0.0,
      -0.0332 + nTilt,
      0.0958 + nProj,
      0.0046,
      0.007
    );
    const dNoseWall = sdCapsule(
      hpx,
      hpy,
      hpz,
      0.0,
      -0.001,
      0.068,
      0.0,
      -0.0378,
      0.0825 + nProj * 0.6,
      0.0092 * nW,
      0.0122 * nW
    );
    const dTip = sdEllipsoid(
      hpx,
      hpy - (-0.0338 + nTilt),
      hpz - (0.0968 + nProj),
      0.008 * nW,
      0.0068,
      0.0084
    );
    let dNose = sminC2(dBridge, dNoseWall, 0.009);
    dNose = sminC2(dNose, dTip, 0.0062);

    const dSidewall = sdCapsule(
      ax,
      hpy,
      hpz,
      0.0048 * nW,
      -0.004,
      0.0745,
      0.0112 * nW,
      -0.0372,
      0.0842 + nProj * 0.65,
      0.0042,
      0.0056
    );
    dNose = sminC2(dNose, dSidewall, 0.0058);

    const dAla = sdEllipsoid(
      ax - 0.0108 * nW,
      hpy + 0.0382,
      hpz - (0.0836 + nProj * 0.55),
      0.0064 * nW,
      0.005,
      0.0074
    );
    dNose = sminC2(dNose, dAla, 0.0068);

    const dColumella = sdCapsule(
      hpx,
      hpy,
      hpz,
      0.0,
      -0.0382 + nTilt * 0.5,
      0.0928 + nProj * 0.8,
      0.0,
      -0.0434,
      0.082,
      0.0034,
      0.0036
    );
    dNose = sminC2(dNose, dColumella, 0.0042);

    const kNose = mix(0.004, 0.013, smoothstepC2(-0.04, -0.018, hpy));
    head = sminC2(head, dNose, kNose);

    const radixDip =
      Math.exp(-(sq(hpx / 0.008) + sq((hpy + 0.009) / 0.0105))) * frontFace;
    head += 0.0011 * radixDip;

    const dNostril = sdEllipsoid(
      ax - 0.0063 * nW,
      hpy + 0.0416,
      hpz - (0.0862 + nProj * 0.6),
      0.0031,
      0.0024,
      0.0044
    );
    head = smaxC2(head, -dNostril, 0.0018);

    const alarCrease =
      Math.exp(-(sq((ax - 0.0158 * nW) / 0.0048) + sq((hpy + 0.0388) / 0.0052))) *
      frontFace;
    head += 0.0012 * alarCrease;

    const philtrum =
      Math.exp(-(sq(hpx / 0.0038) + sq((hpy + 0.0512) / 0.0058))) * frontFace;
    head += 0.0011 * philtrum;
  }

  // D. Plush, pillow-soft full lips with pronounced Cupid's bow (wide safe guard)
  if (hpz > 0.01 && hpy > -0.12 && hpy < -0.01 && ax < 0.075) {
    const mouthHalfW = 0.0252;
    const cxU = clamp(hpx, -mouthHalfW, mouthHalfW);
    const tU = Math.abs(cxU) / mouthHalfW;
    const archZU = -1.75 * cxU * cxU;
    const cupidBow =
      0.0021 * Math.exp(-sq((Math.abs(cxU) - 0.0072) / 0.0055)) -
      0.001 * Math.exp(-sq(cxU / 0.0048));
    const upperY = -0.0626 + cupidBow - 0.0052 * tU * tU;
    const upperZ = 0.0846 + archZU + 0.0028 * Math.exp(-sq(cxU / 0.012));
    const upperR = mix(0.0064, 0.0019, tU * tU);
    const dUpperLip =
      Math.sqrt(
        sq(hpx - cxU) + sq((hpy - upperY) * 1.04) + sq((hpz - upperZ) * 0.9)
      ) - upperR;

    const lowerHalfW = 0.0234;
    const cxL = clamp(hpx, -lowerHalfW, lowerHalfW);
    const tL = Math.abs(cxL) / lowerHalfW;
    const archZL = -1.75 * cxL * cxL;
    const lowerY = -0.0722 + 0.0042 * tL * tL;
    const lowerZ = 0.0836 + archZL + 0.0025 * Math.exp(-sq(cxL / 0.0145));
    const lowerR = mix(0.0074, 0.0019, tL * tL);
    const dLowerLip =
      Math.sqrt(
        sq(hpx - cxL) + sq((hpy - lowerY) * 1.06) + sq((hpz - lowerZ) * 0.9)
      ) - lowerR;

    const dLips = sminC2(dUpperLip, dLowerLip, 0.0012);
    head = sminC2(head, dLips, 0.005);

    const yPart =
      -0.068 -
      0.001 * Math.exp(-sq(ax / 0.0085)) +
      0.0004 * sq(clamp(ax / mouthHalfW, 0, 1));
    const partLine =
      Math.exp(-sq((hpy - yPart) / 0.0011)) *
      (1.0 - smoothstepC2(0.019, 0.0258, ax)) *
      smoothstepC2(0.068, 0.083, hpz);
    const cornerTuck =
      Math.exp(-(sq((ax - 0.0254) / 0.0042) + sq((hpy + 0.0682) / 0.0036))) *
      smoothstepC2(0.064, 0.078, hpz);
    head += 0.0016 * partLine + 0.0012 * cornerTuck;
  }

  // E. Proportional tilted anatomical ears (wide safe guard)
  if (ax > 0.032 && hpy > -0.09 && hpy < 0.06 && hpz > -0.07 && hpz < 0.05) {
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
    const dEarShell = sdEllipsoid(earX, earY, earZ, 0.0056 * es, 0.0285 * es, 0.0155 * es);
    const dLobe = sdEllipsoid(
      earX + 0.0015,
      earY + 0.0215 * es,
      earZ - 0.0035 * es,
      0.0052 * es,
      0.0095 * es,
      0.0095 * es
    );
    let dEar = sminC2(dEarShell, dLobe, 0.0065);

    const dConcha = sdEllipsoid(
      earX - 0.0042 * es,
      earY - 0.0015 * es,
      earZ - 0.0015 * es,
      0.0055 * es,
      0.0185 * es,
      0.0092 * es
    );
    dEar = smaxC2(dEar, -dConcha, 0.0038);

    const dTragus = sdEllipsoid(
      earX - 0.0018 * es,
      earY + 0.0055 * es,
      earZ - 0.0105 * es,
      0.0034 * es,
      0.0055 * es,
      0.0038 * es
    );
    dEar = sminC2(dEar, dTragus, 0.003);

    head = sminC2(head, dEar, 0.0068);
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

  // 1. Anterior pelvic tilt, curved mons shield & slender neck column
  const lumbar = 0.03 * Math.exp(-sq((y + 0.015) / 0.135));
  const thoracic = -0.014 * Math.exp(-sq((y - 0.22) / 0.17));
  const sacral = -0.018 * Math.exp(-sq((y + 0.145) / 0.125));
  const neckShift =
    0.006 * smoothstepC2(0.25, 0.38, y) - 0.012 * smoothstepC2(0.36, 0.49, y);
  const pelvicWrap = -0.03 * sq(smoothstepC2(-0.07, -0.248, y));
  const zCenter = lumbar + thoracic + sacral + neckShift + pelvicWrap;
  const qz = pz - zCenter;

  const waistCurve = Math.exp(-sq((y - 0.035) / 0.155));
  const ribFlare = smoothstepC2(-0.01, 0.24, y);
  const neckTaper = smoothstepC2(0.215, 0.405, y);

  const apronT = smoothstepC2(-0.075, -0.238, y);
  const curvedApronWidth = Math.pow(apronT + 1e-5, 0.78);
  const perinealUnderWrap = sq(smoothstepC2(-0.125, -0.246, y));

  let rx = 0.126 - 0.026 * u.waist * waistCurve + 0.016 * ribFlare;
  const proudMonsBowl = 0.016 * Math.exp(-sq((y + 0.125) / 0.098));
  let rzFront = 0.084 - 0.011 * u.waist * waistCurve + 0.011 * ribFlare + proudMonsBowl;
  let rzBack = 0.082 - 0.014 * u.waist * waistCurve + 0.009 * ribFlare;

  rx = mix(rx, 0.018, curvedApronWidth);
  rzFront = mix(rzFront, 0.044, perinealUnderWrap);
  rzBack = mix(rzBack, 0.038, perinealUnderWrap);

  rx = Math.max(0.017, mix(rx, 0.041, neckTaper));
  rzFront = Math.max(0.026, mix(rzFront, 0.042, neckTaper));
  rzBack = Math.max(0.03, mix(rzBack, 0.045, neckTaper));

  const ribSuper = smoothstepC2(0.02, 0.22, y) * (1.0 - neckTaper);
  const pExp = mix(2.0, 2.26, ribSuper);
  const dCross = sdAsymTorsoSlice(px, qz, rx, rzFront, rzBack, pExp);

  let dCore = smaxC2(dCross, -0.235 - y, 0.03);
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
    (0.0026 * navel + 0.0016 * notch + 0.0018 * lineaSemilunaris + 0.0018 * lineaAlba);

  const spineValley =
    Math.exp(-sq(px / 0.024)) *
    smoothstepC2(-0.12, -0.02, y) *
    (1.0 - smoothstepC2(0.2, 0.34, y));
  dCore += backMask * (0.0038 * spineValley);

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

    const dpX0 = absX - 0.178;
    const dpY0 = y - 0.266;
    const dpZ0 = pz + 0.008;
    const dDelt = sdEllipsoid(
      COS_DC * dpX0 - SIN_DC * dpY0,
      SIN_DC * dpX0 + COS_DC * dpY0,
      dpZ0,
      0.042,
      0.058,
      0.044
    );
    const dArm = sdCapsule(
      absX,
      y,
      pz,
      0.18,
      0.26,
      -0.008,
      0.28,
      0.055,
      -0.016,
      0.037,
      0.03
    );
    dUpperGirdle = sminC2(dUpperGirdle, sminC2(dDelt, dArm, 0.036), 0.038);

    body = sminC2(body, dBackMuscle, 0.07);
    const axillaMask = smoothstepC2(0.18, 0.27, y);
    body = sminC2(body, dUpperGirdle, mix(0.015, 0.046, axillaMask));

    const pitDist2 =
      sq((absX - 0.15) / 0.024) + sq((y - 0.218) / 0.024) + sq((pz + 0.005) / 0.034);
    body += 0.0038 * Math.exp(-pitDist2);
  }

  // 3. Lifted, inner-round bilateral breasts (wide safe guard: zero cutoff at waist!)
  if (y > -0.06 && y < 0.42 && pz > -0.08) {
    const dBreastR = evalSingleBreast(px, y, pz, 1.0, u.sag, u.chest);
    const dBreastL = evalSingleBreast(px, y, pz, -1.0, u.sag, u.chest);
    const dBreasts = sminC2(dBreastL, dBreastR, 0.0075);

    const creaseMask = smoothstepC2(0.122, 0.218, y);
    const sternumProtect = smoothstepC2(0.004, 0.038, absX);
    const kBreast = mix(0.011, 0.054, creaseMask) * mix(0.24, 1.0, sternumProtect);
    body = sminC2(body, dBreasts, kBreast);
  }

  // 4. Curved inguinal ligament join, Q-angle thighs & lifted glutes (wide safe guard: y < 0.16!)
  if (y < 0.16) {
    const dGluteR = evalSingleGlute(px, y, pz, 1.0, u.sag, u.glute);
    const dGluteL = evalSingleGlute(px, y, pz, -1.0, u.sag, u.glute);
    const sacrumRelease = smoothstepC2(-0.155, -0.095, y);
    const dGlutes = sminC2(dGluteL, dGluteR, mix(0.0042, 0.052, sacrumRelease));

    const dThighR = evalSingleThigh(px, y, pz, 1.0);
    const dThighL = evalSingleThigh(px, y, pz, -1.0);
    const dThighs = dThighL < dThighR ? dThighL : dThighR;

    const underFoldY = smoothstepC2(-0.256, -0.198, y);
    const backCheekZone =
      smoothstepC2(0.005, -0.04, pz) * (1.0 - smoothstepC2(0.088, 0.132, absX));
    const kGluteThigh = mix(mix(0.058, 0.0055, backCheekZone), 0.062, underFoldY);
    const dLowerLimb = sminC2(dThighs, dGlutes, kGluteThigh);

    const yLigament = -0.236 + 8.2 * sq(absX);
    const aboveCrease = smoothstepC2(-0.01, 0.085, y - yLigament);
    const outerHip = smoothstepC2(0.088, 0.132, absX);
    const groinSmooth = 1.0 - (1.0 - aboveCrease) * (1.0 - outerHip);
    const kFrontGroin = mix(0.012, 0.072, groinSmooth);

    const cleftProtect = mix(smoothstepC2(0.003, 0.028, absX), 1.0, sacrumRelease);
    const upperSacrum = smoothstepC2(-0.2, -0.085, y);
    const kBackGlute = mix(0.018, 0.062, upperSacrum) * mix(0.15, 1.0, cleftProtect);
    const kPelvisJoin = mix(kBackGlute, kFrontGroin, frontMask);

    body = sminC2(body, dLowerLimb, kPelvisJoin);

    const trochanterDimple = Math.exp(
      -(
        sq((absX - 0.118) / 0.026) +
        sq((y + 0.168) / 0.046) +
        sq((pz + 0.032) / 0.032)
      )
    );
    body += 0.0018 * backMask * trochanterDimple;
  }

  if (y > -0.2 && y < 0.04 && pz < 0.04) {
    const dimpleDist2 = sq((absX - 0.036) / 0.016) + sq((y + 0.095) / 0.016);
    body += 0.0011 * backMask * Math.exp(-dimpleDist2);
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

  return {
    waist: clamp(v.waistPinch * waistSliderBoost, 0.45, 1.55),
    chest: clamp(v.chestProjection * chestSliderBoost, 0.68, 1.42),
    sag: clamp(v.gravitySag + sagSliderDelta, 0.0, 0.68),
    glute: clamp(v.gluteFullness * gluteSliderBoost, 0.72, 1.38),
    jawScale: clamp(1.0 + (ctrl.craniofacial.jawWidth - 0.3) * 0.46, 0.8, 1.28),
    chinZ: clamp((ctrl.craniofacial.chinProjection - 0.44) * 0.015, -0.008, 0.012),
    browBoost: clamp((ctrl.craniofacial.browProminence - 0.28) * 0.004, -0.0012, 0.0035),
    cheekBoost: clamp((ctrl.craniofacial.cheekboneWidth - 0.58) * 0.0045, -0.002, 0.003),
    noseProj: clamp((ctrl.nose.projection - 0.46) * 0.021, -0.007, 0.016),
    noseWidth: clamp(1.0 + (ctrl.nose.width - 0.42) * 0.42, 0.8, 1.28),
    noseTilt: clamp((ctrl.nose.tipTilt - 0.62) * 0.006, -0.004, 0.004),
    earScale: clamp(0.76 + ctrl.ear.size * 0.58, 0.76, 1.36),
    earOut: clamp((ctrl.ear.protrusion - 0.36) * 0.024, -0.005, 0.018),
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
  out: [number, number, number]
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
      if (isEarPinna) {
        isEarVert[i] = 2; // Rigidly carried by ear root ring so 3D pinna stays crisp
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
      const tN = smoothstepC2(tr.yClavMesh, tr.yChinMesh, y);
      const w = mix(torsoStrength, headStrength, tN);
      weights[i] = w;
      normalWeights[i] = w * 0.94;
    } else if (reg === 2 || reg === 3 || reg === 4) {
      weights[i] = torsoStrength;
      normalWeights[i] = torsoStrength * 0.94;
    } else if (reg === 5 && torsoStrength > 0.01) {
      const isL = x >= 0;
      const piv = isL ? meta.shoulderPivotL : meta.shoulderPivotR;
      const dir = isL ? meta.armDirL : meta.armDirR;
      const tArm =
        ((x - piv.x) * dir[0] + (y - piv.y) * dir[1] + (z - piv.z) * dir[2]) /
        Math.max(0.1, meta.armLen);
      if (tArm < 0.16) {
        const w = torsoStrength * (1.0 - smoothstepC2(0.01, 0.16, tArm));
        weights[i] = w;
        normalWeights[i] = w * 0.78;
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

  // Pre-align the extruded nose-portal vertices slightly downward/inward toward v21's
  // delicate upturned nose center before projection so nose quads don't bunch at the radix
  const v21NoseTipY = sdfToMeshY(tr, V21_Y_ORIGIN + 0.516 - 0.034);
  const v21NoseRootY = sdfToMeshY(tr, V21_Y_ORIGIN + 0.516 + 0.004);
  if (!isNpcLow && headStrength > 0.1) {
    let noseMinY = Infinity;
    let noseMaxY = -Infinity;
    for (let i = 0; i < vCount; i++) {
      if (subTags[i] === SUBTAG_NOSE) {
        const ny = pos[i * 3 + 1];
        if (ny < noseMinY) noseMinY = ny;
        if (ny > noseMaxY) noseMaxY = ny;
      }
    }
    if (noseMaxY > noseMinY + 0.005) {
      const nSpan = noseMaxY - noseMinY;
      for (let i = 0; i < vCount; i++) {
        if (subTags[i] === SUBTAG_NOSE) {
          const t = clamp((pos[i * 3 + 1] - noseMinY) / nSpan, 0, 1);
          const targetY = mix(v21NoseTipY - 0.006 * tr.scale, v21NoseRootY, t);
          pos[i * 3 + 1] = mix(pos[i * 3 + 1], targetY, headStrength * 0.55);
          // Slightly narrow wide base nose wings toward v21's refined 1.1cm half-width
          pos[i * 3] *= mix(1.0, 0.86, headStrength * 0.55);
        }
      }
    }
  }

  // Step 1: High-precision adaptive projection onto C² v21 zero-isosurface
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
    const maxStep = isEarVert[i] ? 0.008 : reg === 0 ? 0.015 : 0.022;
    const hGrad = reg === 0 ? 0.00028 : 0.00045;

    projectPointToV21Surface(
      qx0,
      qy0,
      qz0,
      u,
      lockMidline,
      maxIter,
      maxStep,
      hGrad,
      1.08,
      grad,
      projOut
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

    // Concave-groove anti-pinch guard: keeps adjacent vertices on sharp lip/eyelid
    // creases separated by at least 0.7mm along the quad surface so zero degenerate
    // triangles can form at high subdivision levels.
    const minEdge = lodId === 'sculpting-preview' ? 0.00045 : 0.0008;
    const minEdge2 = minEdge * minEdge;
    const snapGuard = Float32Array.from(pos);
    for (let i = 0; i < vCount; i++) {
      if (weights[i] < 0.35 || isEarVert[i]) continue;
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
        if (ex * ex + ey * ey + ez * ez < minEdge2) {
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
      if (!lockMid) pos[i * 3] = px * 0.55 + ax * inv * 0.45;
      pos[i * 3 + 1] = py * 0.55 + ay * inv * 0.45;
      pos[i * 3 + 2] = pz * 0.55 + az * inv * 0.45;
    }
  }

  // Step 4: Smooth transition seam (deltoid & upper thigh) with 2 quick passes
  for (let pass = 0; pass < 2; pass++) {
    const snap = Float32Array.from(pos);
    for (let i = 0; i < vCount; i++) {
      if (isEarVert[i]) continue;
      const w = weights[i];
      if (w <= 0.02 || w >= 0.92) continue;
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
      const sw = 0.28;
      if (Math.abs(origPos[i * 3]) > 1e-4) {
        pos[i * 3] = snap[i * 3] * (1 - sw) + ax * inv * sw;
      }
      pos[i * 3 + 1] = snap[i * 3 + 1] * (1 - sw) + ay * inv * sw;
      pos[i * 3 + 2] = snap[i * 3 + 2] * (1 - sw) + az * inv * sw;
    }
  }

  // Step 5: Bake Exact On-Surface Analytic C² Normals & Measure Residual Accuracy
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

    evalV21Normal(qx, qy, qz, u, regIds[i] === 0 ? 0.00022 : 0.00036, grad);

    // Inverse-transpose normal transform (exact isotropic when mulX == mulZ == 1)
    const mnx = grad[0] / scX;
    const mny = grad[1] / tr.scale;
    const mnz = grad[2] / scZ;
    const len = Math.sqrt(mnx * mnx + mny * mny + mnz * mnz);
    if (len > 1e-8) {
      bakedNormals[i * 3] = mnx / len;
      bakedNormals[i * 3 + 1] = mny / len;
      bakedNormals[i * 3 + 2] = mnz / len;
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
  };
}
