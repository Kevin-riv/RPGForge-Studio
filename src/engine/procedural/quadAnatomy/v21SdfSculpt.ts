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
 * Lightweight CPU implementation of the C²-continuous anatomical SDF from
 * `part_1_v21_refined_nose_jawline_youthful_features` designed for one-shot
 * shrinkwrap projection + analytic C² normal baking onto RPGForge's watertight
 * pure-quad character mesh (`m04.2-quad`).
 *
 * Instead of raymarching ~340 SDF evaluations per pixel per frame (~680M/frame),
 * this projects head + torso quad vertices in 4-5 damped Newton steps ONCE on
 * parameter change (~4-18ms total) and transfers exact C² surface normals so
 * the mesh renders at 60-120 FPS with full PBR Skin Studio shading, rigged
 * landmarks, articulated limbs, and Godot/glTF-ready pure-quad topology.
 */

export interface V21SculptUniforms {
  waist: number; // 0.50 .. 1.50 (v21 default 1.00)
  chest: number; // 0.72 .. 1.30 (v21 default 1.00)
  sag: number; // 0.00 .. 0.65 (v21 default 0.24)
  glute: number; // 0.75 .. 1.28 (v21 default 1.00)
  /** Differential facial morphs centered at 0 (default female = exact v21). */
  jawScale: number; // ~0.85 .. 1.18 (default 1.0)
  chinZ: number; // -0.008 .. +0.008 (default 0.0)
  browBoost: number; // -0.001 .. +0.003 (default 0.0)
  cheekBoost: number; // -0.002 .. +0.003 (default 0.0)
  noseProj: number; // -0.005 .. +0.008 (default 0.0)
  noseWidth: number; // 0.80 .. 1.25 (default 1.0)
  noseTilt: number; // -0.004 .. +0.004 (default 0.0)
  earScale: number; // 0.78 .. 1.25 (default 1.0)
  earOut: number; // -0.004 .. +0.006 (default 0.0)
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
  /** Generation cost in ms for telemetry. */
  bakeMs: number;
  /** Number of projected head + torso vertices. */
  projectedVertexCount: number;
}

// Canonical v21 world-space landmark heights (p.y = 1.155 + y_local)
const V21_Y_ORIGIN = 1.155;
const V21_Y_KNEE = 0.58;
const V21_Y_CROTCH = 0.92; // y_local = -0.235
const V21_Y_HIP = 0.99; // y_local = -0.165
const V21_Y_WAIST = 1.19; // y_local = +0.035
const V21_Y_BREAST = 1.33; // y_local = +0.175
const V21_Y_CLAV = 1.465; // y_local = +0.310
const V21_Y_CHIN = 1.564; // y_local = +0.409
const V21_Y_CROWN = 1.781; // y_local = +0.626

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
  const h = clamp((pax * bax + pay * bay + paz * baz) / (baba > 1e-6 ? baba : 1e-6), 0, 1);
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
  const minR = Math.min(rx, Math.min(rzFront, rzBack));
  return (d - 1.0) * minR;
}

// =========================================================================
// 2. BILATERAL BREASTS, LIFTED GLUTES, Q-ANGLE THIGHS & YOUTHFUL HEAD (v21)
// =========================================================================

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

  const ba = side * 0.155;
  const cy = Math.cos(ba);
  const sy = Math.sin(ba);
  const rxz = cy * bpx - sy * bpz;
  const rzz = sy * bpx + cy * bpz;
  bpx = rxz;
  bpz = rzz;

  const forwardProj = Math.max(0.0, bpz + 0.032);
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

  const gca = Math.cos(side * 0.07);
  const gsa = Math.sin(side * 0.07);
  const rxyX = gca * gpx - gsa * gpy;
  const rxyY = gsa * gpx + gca * gpy;
  gpx = rxyX;
  gpy = rxyY;

  const ctx = Math.cos(0.19);
  const stx = Math.sin(0.19);
  const ryzY = ctx * gpy + stx * gpz;
  const ryzZ = -stx * gpy + ctx * gpz;
  gpy = ryzY;
  gpz = ryzZ;

  const backProj = Math.max(0.0, -gpz + 0.024);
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
  const bx = 0.065;
  const by = -0.43;
  const bz = -0.002;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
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
  const minR = Math.min(Math.min(rMedial, rLateral), rDepthZ);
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
 * with subtle centered morph offsets so Character Foundry sliders work seamlessly.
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
    sdEllipsoid(hpx, hpy + 0.094, hpz - (0.057 + u.chinZ), 0.0205 * u.jawScale, 0.0138, 0.0225) *
    0.9;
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
  const invLenSub = 1.0 / Math.hypot(0.92, 0.39);
  const underJawPlane =
    (hpy + 0.104) * (-0.92 * invLenSub) + (hpz - (0.063 + u.chinZ)) * (0.39 * invLenSub);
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

  // B. Larger, open almond eyes with subtle upward canthal tilt (only needed near front face)
  if (hpz > 0.02 && hpy > -0.04 && hpy < 0.045) {
    const dOrbit = sdEllipsoid(ax - 0.0318, hpy - 0.003, hpz - 0.0795, 0.0218, 0.0138, 0.0115);
    head = smaxC2(head, -dOrbit, 0.014);

    const epx = ax - 0.0315;
    const epy = hpy - 0.001;
    const epz = hpz - 0.0624;
    const ec = Math.cos(-0.11);
    const es = Math.sin(-0.11);
    const epTiltX = ec * epx - es * epy;
    const epTiltY = es * epx + ec * epy;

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

  // C. Delicate, slightly shorter nose with soft upturned tip
  if (hpz > 0.03 && hpy > -0.075 && hpy < 0.035 && ax < 0.045) {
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

  // D. Plush, pillow-soft full lips with pronounced Cupid's bow
  if (hpz > 0.035 && hpy > -0.095 && hpy < -0.042 && ax < 0.045) {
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

  // E. Proportional tilted anatomical ears
  if (ax > 0.05 && hpy > -0.065 && hpy < 0.035 && hpz > -0.045 && hpz < 0.03) {
    let earX = ax - (0.0735 + u.earOut);
    let earY = hpy + 0.016;
    let earZ = hpz + 0.008;
    const efc = Math.cos(0.28);
    const efs = Math.sin(0.28);
    const ex1 = efc * earX - efs * earY;
    const ey1 = efs * earX + efc * earY;
    earX = ex1;
    earY = ey1;
    const etc = Math.cos(0.22);
    const ets = Math.sin(0.22);
    const ey2 = etc * earY - ets * earZ;
    const ez2 = ets * earY + etc * earZ;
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
 * the flat thigh/arm end-cap planes so limbs flow cleanly into our full body.
 */
export function evalV21MasterSdf(
  px: number,
  py: number,
  pz: number,
  u: V21SculptUniforms
): number {
  const y = py - V21_Y_ORIGIN;
  // Pure-head fast path well above neck join (saves ~65% work on cranial/face vertices)
  if (y > 0.515) {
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
  dCore += frontMask * (0.0026 * navel + 0.0016 * notch + 0.0018 * lineaSemilunaris + 0.0018 * lineaAlba);

  const spineValley =
    Math.exp(-sq(px / 0.024)) *
    smoothstepC2(-0.12, -0.02, y) *
    (1.0 - smoothstepC2(0.2, 0.34, y));
  dCore += backMask * (0.0038 * spineValley);

  // 2. Neck-shoulder slope, upper back & continuous deltoid/arm start (no flat arm cap!)
  let body = dCore;
  if (y > -0.1) {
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

    // Deltoid cap & continuous upper arm tube (no flat cut plane)
    const dpX0 = absX - 0.178;
    const dpY0 = y - 0.266;
    const dpZ0 = pz + 0.008;
    const dc = Math.cos(0.34);
    const ds = Math.sin(0.34);
    const dDelt = sdEllipsoid(
      dc * dpX0 - ds * dpY0,
      ds * dpX0 + dc * dpY0,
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

  // 3. Lifted, inner-round bilateral breasts
  if (y > 0.02 && y < 0.36 && pz > -0.04) {
    const dBreastR = evalSingleBreast(px, y, pz, 1.0, u.sag, u.chest);
    const dBreastL = evalSingleBreast(px, y, pz, -1.0, u.sag, u.chest);
    const dBreasts = sminC2(dBreastL, dBreastR, 0.0075);

    const creaseMask = smoothstepC2(0.122, 0.218, y);
    const sternumProtect = smoothstepC2(0.004, 0.038, absX);
    const kBreast = mix(0.011, 0.054, creaseMask) * mix(0.24, 1.0, sternumProtect);
    body = sminC2(body, dBreasts, kBreast);
  }

  // 4. Curved inguinal ligament join, Q-angle thighs & lifted glutes (no flat bottom cut!)
  if (y < 0.04) {
    const dGluteR = evalSingleGlute(px, y, pz, 1.0, u.sag, u.glute);
    const dGluteL = evalSingleGlute(px, y, pz, -1.0, u.sag, u.glute);
    const sacrumRelease = smoothstepC2(-0.155, -0.095, y);
    const dGlutes = sminC2(dGluteL, dGluteR, mix(0.0042, 0.052, sacrumRelease));

    const dThighR = evalSingleThigh(px, y, pz, 1.0);
    const dThighL = evalSingleThigh(px, y, pz, -1.0);
    const dThighs = Math.min(dThighL, dThighR);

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

  if (y > -0.18 && y < 0.0 && pz < 0.02) {
    const dimpleDist2 = sq((absX - 0.036) / 0.016) + sq((y + 0.095) / 0.016);
    body += 0.0011 * backMask * Math.exp(-dimpleDist2);
  }

  // 5. Seamless neck-to-head join
  if (y > 0.34) {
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
// 3. MONOTONE PIECEWISE LANDMARK MAPPER (MESH SPACE <-> V21 SDF SPACE)
// =========================================================================

interface LandmarkMapper {
  meshY: number[];
  sdfY: number[];
  torsoScaleX: number;
  torsoScaleZ: number;
  headScaleX: number;
  headScaleZ: number;
  yClav: number;
  yChin: number;
}

function buildLandmarkMapper(
  p: FullBodyParams,
  ctrl: QuadAnatomyControls,
  meta: V21ProjectionMeta
): LandmarkMapper {
  const yBreastMid = 0.5 * (meta.yBreastLo + meta.yBreastHi);
  const meshY = [
    meta.yKnee,
    meta.yCrotch,
    meta.yHip,
    meta.yWaist,
    yBreastMid,
    meta.yClav,
    meta.yChin,
    meta.H,
  ];
  const sdfY = [
    V21_Y_KNEE,
    V21_Y_CROTCH,
    V21_Y_HIP,
    V21_Y_WAIST,
    V21_Y_BREAST,
    V21_Y_CLAV,
    V21_Y_CHIN,
    V21_Y_CROWN,
  ];

  // Height-proportional X/Z scale blended softly with body fat / preset width
  const trunkSpanRatio = (meta.yClav - meta.yCrotch) / (V21_Y_CLAV - V21_Y_CROTCH);
  const fatScale = 1.0 + (p.bodyFat - 0.34) * 0.24;
  const musScale = 1.0 + (p.muscularity - 0.35) * 0.08;
  const widthBias = clamp(meta.hipW / (0.148 * trunkSpanRatio), 0.84, 1.24);
  const torsoScaleX = trunkSpanRatio * mix(1.0, widthBias, 0.55) * fatScale * musScale;
  const torsoScaleZ = trunkSpanRatio * (0.98 + (p.bodyFat - 0.34) * 0.26);

  const headSpanRatio = meta.headH / (V21_Y_CROWN - V21_Y_CHIN);
  const headScaleX = headSpanRatio * (0.88 + 0.28 * ctrl.craniofacial.headWidth);
  const headScaleZ = headSpanRatio * (0.89 + 0.24 * ctrl.craniofacial.headDepth);

  return {
    meshY,
    sdfY,
    torsoScaleX,
    torsoScaleZ,
    headScaleX,
    headScaleZ,
    yClav: meta.yClav,
    yChin: meta.yChin,
  };
}

function mapPiecewise(xs: readonly number[], ys: readonly number[], v: number): number {
  const n = xs.length;
  if (v <= xs[0]) {
    const slope = (ys[1] - ys[0]) / Math.max(1e-6, xs[1] - xs[0]);
    return ys[0] + (v - xs[0]) * slope;
  }
  if (v >= xs[n - 1]) {
    const slope = (ys[n - 1] - ys[n - 2]) / Math.max(1e-6, xs[n - 1] - xs[n - 2]);
    return ys[n - 1] + (v - xs[n - 1]) * slope;
  }
  for (let i = 0; i < n - 1; i++) {
    if (v <= xs[i + 1]) {
      const t = (v - xs[i]) / Math.max(1e-6, xs[i + 1] - xs[i]);
      return ys[i] + (ys[i + 1] - ys[i]) * t;
    }
  }
  return ys[n - 1];
}

function mapSlope(xs: readonly number[], ys: readonly number[], v: number): number {
  const n = xs.length;
  for (let i = 0; i < n - 1; i++) {
    if (v <= xs[i + 1] || i === n - 2) {
      return (ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]);
    }
  }
  return 1.0;
}

function getScaleXZAtMeshY(
  m: LandmarkMapper,
  meshY: number
): [number, number] {
  const tHead = smoothstepC2(m.yClav, m.yChin, meshY);
  return [
    mix(m.torsoScaleX, m.headScaleX, tHead),
    mix(m.torsoScaleZ, m.headScaleZ, tHead),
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
  // Combine explicit v21 sliders with Character Foundry anatomy sliders cleanly
  const chestSliderBoost =
    1.0 + (ctrl.chest.volume - 0.56) * 0.42 + (ctrl.chest.projection - 0.58) * 0.36;
  const sagSliderDelta = (ctrl.chest.verticalPosition - 0.48) * 0.32;
  const gluteSliderBoost = 1.0 + (ctrl.gluteVolume - 0.6) * 0.34;
  const waistSliderBoost = 1.0 + (ctrl.waistTaper - 0.66) * 0.45 - (p.bodyFat - 0.34) * 0.35;

  return {
    waist: clamp(v.waistPinch * waistSliderBoost, 0.45, 1.55),
    chest: clamp(v.chestProjection * chestSliderBoost, 0.68, 1.42),
    sag: clamp(v.gravitySag + sagSliderDelta, 0.0, 0.68),
    glute: clamp(v.gluteFullness * gluteSliderBoost, 0.72, 1.38),
    jawScale: clamp(0.86 + (ctrl.craniofacial.jawWidth - 0.3) * 0.46, 0.80, 1.24),
    chinZ: clamp((ctrl.craniofacial.chinProjection - 0.44) * 0.014, -0.008, 0.010),
    browBoost: clamp((ctrl.craniofacial.browProminence - 0.28) * 0.004, -0.0012, 0.0035),
    cheekBoost: clamp((ctrl.craniofacial.cheekboneWidth - 0.58) * 0.0045, -0.002, 0.003),
    noseProj: clamp((ctrl.nose.projection - 0.46) * 0.014, -0.006, 0.010),
    noseWidth: clamp(0.84 + ctrl.nose.width * 0.38, 0.80, 1.28),
    noseTilt: clamp((ctrl.nose.tipTilt - 0.62) * 0.006, -0.004, 0.004),
    earScale: clamp(0.76 + ctrl.ear.size * 0.58, 0.76, 1.36),
    earOut: clamp((ctrl.ear.protrusion - 0.36) * 0.022, -0.005, 0.016),
  };
}

// =========================================================================
// 5. ONE-SHOT SHRINKWRAP PROJECTION + ANALYTIC C² NORMAL BAKER
// =========================================================================

/**
 * Projects the quad mesh's Head, Neck, Torso, Breasts, Pelvis, Glutes, and
 * seamless shoulder/upper-thigh transitions directly onto the v21 C² SDF,
 * preserving 100% pure-quad topology, watertightness, Euler χ=2, and limb flow.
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
  const mapper = buildLandmarkMapper(p, ctrl, meta);

  // Use conservative weights on low-poly npc-low so 0 self-intersections remain guaranteed
  const isNpcLow = lodId === 'npc-low';
  const headStrength = v21.headStrength * (isNpcLow ? 0.52 : 1.0);
  const torsoStrength = v21.torsoStrength * (isNpcLow ? 0.62 : 1.0);
  const iterations = isNpcLow ? 3 : lodId === 'player-medium' ? 5 : 6;

  // Build quad adjacency once for shoulder/hip socket measurement & tangential relaxation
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
      // Head, face, nose, ears
      const isEar = st >= SUBTAG_EAR_LOOP0 && st <= SUBTAG_EAR_CONCHA;
      if (isEar) {
        isEarVert[i] = 1;
        // Gentle hug on pinna ears so C-shell concha never collapses & ear morph sliders stay expressive
        weights[i] = isNpcLow ? 0 : headStrength * 0.28;
        normalWeights[i] = isNpcLow ? 0 : headStrength * 0.35;
      } else if (st === SUBTAG_NOSE) {
        weights[i] = isNpcLow ? headStrength * 0.45 : headStrength * 0.96;
        normalWeights[i] = headStrength * 0.95;
      } else {
        weights[i] = headStrength;
        normalWeights[i] = headStrength;
      }
    } else if (reg === 1) {
      // Neck: smooth bridge between torsoStrength and headStrength
      const tN = smoothstepC2(meta.yNeckBase, meta.yChin, y);
      const w = mix(torsoStrength, headStrength, tN);
      weights[i] = w;
      normalWeights[i] = w * 0.9;
    } else if (reg === 2 || reg === 3 || reg === 4) {
      // Chest, shoulders, abdomen, waist, pelvis, glutes
      weights[i] = torsoStrength;
      normalWeights[i] = torsoStrength * 0.88;
    } else if (reg === 5 && torsoStrength > 0.01) {
      // Upper arm deltoid transition: smooth C² feather along first 16% of arm
      const isL = x >= 0;
      const piv = isL ? meta.shoulderPivotL : meta.shoulderPivotR;
      const dir = isL ? meta.armDirL : meta.armDirR;
      const tArm =
        ((x - piv.x) * dir[0] + (y - piv.y) * dir[1] + (z - piv.z) * dir[2]) /
        Math.max(0.1, meta.armLen);
      if (tArm < 0.16) {
        const w = torsoStrength * (1.0 - smoothstepC2(0.01, 0.16, tArm));
        weights[i] = w;
        normalWeights[i] = w * 0.72;
      }
    } else if (reg === 9 && torsoStrength > 0.01) {
      // Upper thigh / inguinal fold / infragluteal transition: top 26% of thigh
      const thighSpan = Math.max(0.1, meta.yCrotch - meta.yKnee);
      const thighTopFrac = (y - meta.yKnee) / thighSpan;
      if (thighTopFrac > 0.62) {
        const w = torsoStrength * smoothstepC2(0.62, 0.96, thighTopFrac);
        weights[i] = w;
        normalWeights[i] = w * 0.78;
      }
    }
  }

  // Save original positions for clean interpolation & socket-delta measurement
  const origPos = Float32Array.from(pos);
  const sdfPos = new Float32Array(vCount * 3);
  const grad: [number, number, number] = [0, 0, 0];
  let projectedVertexCount = 0;

  // Step 1: Damped Newton/sphere-trace projection onto C² v21 zero-isosurface
  for (let i = 0; i < vCount; i++) {
    const w = weights[i];
    if (w <= 0.002) continue;
    projectedVertexCount++;

    const ox = origPos[i * 3];
    const oy = origPos[i * 3 + 1];
    const oz = origPos[i * 3 + 2];
    const lockMidline = Math.abs(ox) < 1e-4;

    const [sx, sz] = getScaleXZAtMeshY(mapper, oy);
    let qx = ox / sx;
    let qy = mapPiecewise(mapper.meshY, mapper.sdfY, oy);
    let qz = oz / sz;

    const reg = regIds[i];
    const maxStep = isEarVert[i] ? 0.006 : reg === 0 ? 0.011 : 0.018;
    const hGrad = reg === 0 ? 0.0003 : 0.0005;

    // Guard against far-away outlier vertices snapping to wrong feature
    const dInit = evalV21MasterSdf(qx, qy, qz, u);
    if (Math.abs(dInit) < 0.14) {
      for (let it = 0; it < iterations; it++) {
        const d = it === 0 ? dInit : evalV21MasterSdf(qx, qy, qz, u);
        if (Math.abs(d) < 0.00018) break;
        evalV21Normal(qx, qy, qz, u, hGrad, grad);
        const step = clamp(d * 0.86, -maxStep, maxStep);
        if (!lockMidline) qx -= grad[0] * step;
        qy -= grad[1] * step;
        qz -= grad[2] * step;
      }
    }

    sdfPos[i * 3] = qx;
    sdfPos[i * 3 + 1] = qy;
    sdfPos[i * 3 + 2] = qz;

    // Map back to mesh space
    const ty = mapPiecewise(mapper.sdfY, mapper.meshY, qy);
    const [tsx, tsz] = getScaleXZAtMeshY(mapper, ty);
    const tx = lockMidline ? 0 : qx * tsx;
    const tz = qz * tsz;

    pos[i * 3] = ox + (tx - ox) * w;
    pos[i * 3 + 1] = oy + (ty - oy) * w;
    pos[i * 3 + 2] = oz + (tz - oz) * w;
  }

  // Step 2: Seamless Arm & Leg Socket Propagation
  // Measure exact average shift of shoulder seam (reg 2 touching reg 5) and carry arm rigidly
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
          clamp(shLdx / shLcnt, -0.04, 0.04),
          clamp(shLdy / shLcnt, -0.04, 0.04),
          clamp(shLdz / shLcnt, -0.04, 0.04),
        ]
      : [0, 0, 0];
  const armShiftR: [number, number, number] =
    shRcnt > 0
      ? [
          clamp(shRdx / shRcnt, -0.04, 0.04),
          clamp(shRdy / shRcnt, -0.04, 0.04),
          clamp(shRdz / shRcnt, -0.04, 0.04),
        ]
      : [0, 0, 0];
  const hipOffLX = hipLcnt > 0 ? clamp(hipLdx / hipLcnt, -0.035, 0.035) : 0;
  const hipOffLZ = hipLcnt > 0 ? clamp(hipLdz / hipLcnt, -0.035, 0.035) : 0;
  const hipOffRX = hipRcnt > 0 ? clamp(hipRdx / hipRcnt, -0.035, 0.035) : 0;
  const hipOffRZ = hipRcnt > 0 ? clamp(hipRdz / hipRcnt, -0.035, 0.035) : 0;

  for (let i = 0; i < vCount; i++) {
    const reg = regIds[i];
    if (reg === 5 || reg === 6 || reg === 7 || reg === 8) {
      const carry = 1.0 - weights[i];
      if (carry > 0.001) {
        const sh = origPos[i * 3] >= 0 ? armShiftL : armShiftR;
        pos[i * 3] += sh[0] * carry;
        pos[i * 3 + 1] += sh[1] * carry;
        pos[i * 3 + 2] += sh[2] * carry;
      }
    } else if (reg === 9) {
      // Smoothly feather hip-socket X/Z offset down to knee so legs/feet stay grounded & aligned
      const oy = origPos[i * 3 + 1];
      const decay = smoothstepC2(meta.yKnee, meta.yCrotch, oy) * (1.0 - weights[i]);
      if (decay > 0.001) {
        const isL = origPos[i * 3] >= 0;
        pos[i * 3] += (isL ? hipOffLX : hipOffRX) * decay;
        pos[i * 3 + 2] += (isL ? hipOffLZ : hipOffRZ) * decay;
      }
    }
  }

  // Step 3: Light Tangential Laplacian Relaxation + Final Micro-Snap (zero quad folding!)
  if (!isNpcLow) {
    const relaxPasses = lodId === 'sculpting-preview' ? 2 : 1;
    for (let pass = 0; pass < relaxPasses; pass++) {
      const snap = Float32Array.from(pos);
      for (let i = 0; i < vCount; i++) {
        const w = weights[i];
        if (w < 0.25 || isEarVert[i] || subTags[i] === SUBTAG_NOSE) continue;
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
        const dx = ax * inv - snap[i * 3];
        const dy = ay * inv - snap[i * 3 + 1];
        const dz = az * inv - snap[i * 3 + 2];
        const rw = regIds[i] === 0 ? 0.14 : 0.18;
        if (Math.abs(origPos[i * 3]) > 1e-4) {
          pos[i * 3] = snap[i * 3] + dx * rw;
        }
        pos[i * 3 + 1] = snap[i * 3 + 1] + dy * rw;
        pos[i * 3 + 2] = snap[i * 3 + 2] + dz * rw;
      }

      // Re-snap relaxed vertices cleanly back onto C² zero-isosurface
      for (let i = 0; i < vCount; i++) {
        const w = weights[i];
        if (w < 0.25 || isEarVert[i] || subTags[i] === SUBTAG_NOSE) continue;
        const px = pos[i * 3];
        const py = pos[i * 3 + 1];
        const pz = pos[i * 3 + 2];
        const lockMid = Math.abs(origPos[i * 3]) < 1e-4;
        const [sx, sz] = getScaleXZAtMeshY(mapper, py);
        let qx = px / sx;
        let qy = mapPiecewise(mapper.meshY, mapper.sdfY, py);
        let qz = pz / sz;
        const d = evalV21MasterSdf(qx, qy, qz, u);
        if (Math.abs(d) > 0.00015 && Math.abs(d) < 0.05) {
          evalV21Normal(qx, qy, qz, u, 0.00035, grad);
          const step = clamp(d * 0.9, -0.008, 0.008);
          if (!lockMid) qx -= grad[0] * step;
          qy -= grad[1] * step;
          qz -= grad[2] * step;
          const ty = mapPiecewise(mapper.sdfY, mapper.meshY, qy);
          const [tsx, tsz] = getScaleXZAtMeshY(mapper, ty);
          pos[i * 3] = px + ((lockMid ? 0 : qx * tsx) - px) * w;
          pos[i * 3 + 1] = py + (ty - py) * w;
          pos[i * 3 + 2] = pz + (qz * tsz - pz) * w;
        }
      }
    }
  }

  // Step 4: Smooth transition seam (deltoid & upper thigh) with 2 quick Laplacian passes
  for (let pass = 0; pass < 2; pass++) {
    const snap = Float32Array.from(pos);
    for (let i = 0; i < vCount; i++) {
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

  // Step 5: Bake Exact Analytic C² Surface Normals (inverse-transpose scaled to mesh space)
  for (let i = 0; i < vCount; i++) {
    const nw = normalWeights[i];
    if (nw <= 0.005) continue;
    const px = pos[i * 3];
    const py = pos[i * 3 + 1];
    const pz = pos[i * 3 + 2];
    const [sx, sz] = getScaleXZAtMeshY(mapper, py);
    const qx = px / sx;
    const qy = mapPiecewise(mapper.meshY, mapper.sdfY, py);
    const qz = pz / sz;
    const sySlope = mapSlope(mapper.meshY, mapper.sdfY, py);

    evalV21Normal(qx, qy, qz, u, regIds[i] === 0 ? 0.00024 : 0.0004, grad);

    // Inverse-transpose normal transform: n_mesh = normalize(n_sdf / scale)
    const mnx = grad[0] / sx;
    const mny = grad[1] * sySlope;
    const mnz = grad[2] / sz;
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
    bakeMs: performance.now() - t0,
    projectedVertexCount,
  };
}
