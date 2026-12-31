import { clamp } from '../../geometry/math';
import { QuadMeshData } from '../../geometry/quadMesh';
import {
  HandFootPoseParams,
  SCULPT_LOCK_FOOT,
  SCULPT_LOCK_TOE_BASE,
  SUBTAG_HEEL_RING,
} from './params';

/**
 * Canonical right-foot geometry constants ported from C² Figure v31.12 (`C2SDF`).
 * Coordinates are ankle-local metres with floor at `fpy = -0.078`, medial `-X`, lateral `+X`.
 */
export const FOOT_YAW_V31 = 0.12;
export const CA_FOOT_V31 = Math.cos(FOOT_YAW_V31);
export const SA_FOOT_V31 = Math.sin(FOOT_YAW_V31);

export const BALL_OBLIQUE_V31 = 0.26;
export const CB_BALL_V31 = Math.cos(BALL_OBLIQUE_V31);
export const SB_BALL_V31 = Math.sin(BALL_OBLIQUE_V31);

/** Canonical ankle-local reference bounds of the v31.12 foot SDF (metres). */
export const V31_FOOT_FLOOR_Y = -0.078;
export const V31_FOOT_HEEL_BACK_Z = -0.057;
export const V31_FOOT_HALLUX_TIP_Z = 0.172;
export const V31_FOOT_REF_LEN = V31_FOOT_HALLUX_TIP_Z - V31_FOOT_HEEL_BACK_Z; // 0.229m
export const V31_FOOT_REF_WIDTH = 0.081; // [-0.038, +0.043]

export interface V31ToeSpec {
  /** Lateral center offset in foot-local coords (medial negative, lateral positive). */
  tx: number;
  /** Proximal toe-base Z in foot-local coords. */
  tzStart: number;
  /** Toe length along its local yaw axis. */
  tLen: number;
  /** Horizontal half-width radius. */
  rX: number;
  /** Vertical half-height radius. */
  rY: number;
  /** Toe yaw angle in radians (hallux slightly inward, outer toes subtly outward). */
  yaw: number;
  /** Relative spread multiplier for user `toeSpread` slider. */
  spreadFactor: number;
}

/**
 * Exact 5-toe specification from C² Figure v31.12 (Step 3), including the
 * enlarged, proportional, obliquely swept 5th toe.
 */
export const TOE_SPEC_V31: readonly V31ToeSpec[] = [
  { tx: -0.0275, tzStart: 0.130, tLen: 0.0420, rX: 0.0108, rY: 0.0080, yaw:  0.030, spreadFactor: -0.14 },
  { tx: -0.0082, tzStart: 0.131, tLen: 0.0390, rX: 0.0068, rY: 0.0062, yaw:  0.000, spreadFactor: -0.04 },
  { tx:  0.0074, tzStart: 0.127, tLen: 0.0340, rX: 0.0064, rY: 0.0058, yaw: -0.020, spreadFactor:  0.04 },
  { tx:  0.0220, tzStart: 0.120, tLen: 0.0290, rX: 0.0060, rY: 0.0055, yaw: -0.025, spreadFactor:  0.10 },
  { tx:  0.0368, tzStart: 0.109, tLen: 0.0255, rX: 0.0062, rY: 0.0056, yaw: -0.035, spreadFactor:  0.17 },
];

/** Exact distal oblique ball edge coordinates (10 points: 5 toes + 4 interdigital webs). */
export const TOE_BASE_X_V31 = [-0.0378, -0.0172, -0.0148, -0.0016, 0.0012, 0.0136, 0.0161, 0.0279, 0.0307, 0.0428] as const;
export const TOE_BASE_Z_V31 = [ 0.1275,  0.1290,  0.1295,  0.1295, 0.1260, 0.1255, 0.1190, 0.1180, 0.1085, 0.1065] as const;
export const TOE_TOP_Y_V31  = [-0.0608, -0.0608, -0.0624, -0.0624, -0.0628, -0.0628, -0.0631, -0.0631, -0.0630, -0.0630] as const;

export interface FootSdfTransform {
  /** Absolute world X distance of ankle center from midline (always > 0). */
  ankleXAbs: number;
  /** World Z origin of the canonical foot-local frame (matches `zAnkle` offset). */
  footZOrigin: number;
  /** Horizontal (medial-lateral) scale from v31.12 canonical metres to world metres. */
  scaleX: number;
  /** Vertical scale from v31.12 canonical metres to world metres. */
  scaleY: number;
  /** Anterior-posterior scale from v31.12 canonical metres to world metres. */
  scaleZ: number;
  /** Minimum scale for conservative SDF-distance-to-world conversion. */
  minScale: number;
  /** World ankle height used for the smooth shin-to-foot blend zone. */
  yAnkleWorld: number;
  /** Total character height in metres. */
  totalHeight: number;
  /** Normalized toe curl slider [0..1]. */
  toeCurl: number;
  /** Normalized toe spread slider [0..1]. */
  toeSpread: number;
}

export interface FootSdfFitResult {
  bakedNormals: Float32Array;
  normalWeights: Float32Array;
  projectedVertexCount: number;
  meanResidualError: number;
}

export function createFootSdfTransform(args: {
  ankleXAbs: number;
  footZOrigin: number;
  footLength: number;
  footWidth: number;
  totalHeight: number;
  yAnkleWorld: number;
  handFoot: HandFootPoseParams;
}): FootSdfTransform {
  const { ankleXAbs, footZOrigin, footLength, footWidth, totalHeight, yAnkleWorld, handFoot } = args;
  const scaleX = Math.max(0.65, footWidth / V31_FOOT_REF_WIDTH);
  const scaleZ = Math.max(0.65, footLength / V31_FOOT_REF_LEN);
  const scaleY = Math.max(0.60, totalHeight / 1.781);
  return {
    ankleXAbs,
    footZOrigin,
    scaleX,
    scaleY,
    scaleZ,
    minScale: Math.min(scaleX, scaleY, scaleZ),
    yAnkleWorld,
    totalHeight,
    toeCurl: handFoot.toeCurl,
    toeSpread: handFoot.toeSpread,
  };
}

/** Smooth dorsal height helper matching v31.12 `footDorsalY(x, z)`. */
export function footDorsalYV31(fpx: number, fpz: number): number {
  const t = clamp((fpz - 0.045) / 0.085, 0, 1);
  const latDrop = 0.0055 * smoothstepC2(-0.015, 0.035, fpx);
  const dome = 0.0045 * Math.max(0, 1 - (fpx / 0.042) * (fpx / 0.042));
  return mix(-0.039, -0.058, t) - latDrop + dome;
}

/** Smooth plantar height helper matching v31.12 `footPlantarY(x, z)`. */
export function footPlantarYV31(fpx: number, fpz: number): number {
  const dz = (fpz - 0.052) / 0.030;
  const arch = 0.0095 * Math.exp(-dz * dz) * smoothstepC2(0.006, -0.028, fpx);
  return -0.0770 + arch;
}

/** Converts a foot-local canonical point `(fpx, fpy, fpz)` into world coordinates for `side` (+1 left/+X, -1 right/-X). */
export function footLocalToWorld(
  fpx: number,
  fpy: number,
  fpz: number,
  side: 1 | -1,
  tr: FootSdfTransform
): [number, number, number] {
  // Inverse yaw rotation from foot-local (fpx, fpz) back to ankle-aligned (ax, az)
  const sx = fpx * tr.scaleX;
  const sz = fpz * tr.scaleZ;
  const ax = CA_FOOT_V31 * sx + SA_FOOT_V31 * sz;
  const az = -SA_FOOT_V31 * sx + CA_FOOT_V31 * sz;
  const wx = side * (tr.ankleXAbs + ax);
  const wy = Math.max(0, (fpy - V31_FOOT_FLOOR_Y) * tr.scaleY);
  const wz = tr.footZOrigin + az;
  return [wx, wy, wz];
}

/** Converts a world point into canonical unscaled foot-local coordinates `(fpx, fpy, fpz)`. */
function worldToFootLocal(
  wx: number,
  wy: number,
  wz: number,
  side: 1 | -1,
  tr: FootSdfTransform,
  out: [number, number, number]
): void {
  const ax = side * wx - tr.ankleXAbs;
  const az = wz - tr.footZOrigin;
  const rx = CA_FOOT_V31 * ax - SA_FOOT_V31 * az;
  const rz = SA_FOOT_V31 * ax + CA_FOOT_V31 * az;
  out[0] = rx / tr.scaleX;
  out[1] = wy / tr.scaleY + V31_FOOT_FLOOR_Y;
  out[2] = rz / tr.scaleZ;
}

// =========================================================================
// Compact C² SDF primitives (exact match to v31.12 `C2SDF`)
// =========================================================================

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstepC2(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function sminC2(a: number, b: number, k: number): number {
  if (k <= 0) return a < b ? a : b;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return (a < b ? a : b) - (h * h * h * k) / 6;
}

function smaxC2(a: number, b: number, k: number): number {
  return -sminC2(-a, -b, k);
}

function sdEllipsoid(px: number, py: number, pz: number, rx: number, ry: number, rz: number): number {
  const x0 = px / rx;
  const y0 = py / ry;
  const z0 = pz / rz;
  const k0 = Math.sqrt(x0 * x0 + y0 * y0 + z0 * z0);
  if (k0 < 1e-7) return -Math.min(rx, ry, rz);
  const x1 = px / (rx * rx);
  const y1 = py / (ry * ry);
  const z1 = pz / (rz * rz);
  const k1 = Math.sqrt(x1 * x1 + y1 * y1 + z1 * z1);
  return (k0 * (k0 - 1)) / Math.max(k1, 1e-7);
}

function sdCapsule(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  rA: number, rB: number
): number {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz;
  const h = denom > 1e-10 ? clamp((pax * bax + pay * bay + paz * baz) / denom, 0, 1) : 0;
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - mix(rA, rB, h);
}

// Reusable scratch buffer to avoid GC churn inside Newton–Raphson iterations
const _bl: [number, number, number, number] = [0, 0, 0, 0];

function toBoneLocal(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  upX: number, upY: number, upZ: number
): void {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz), 1e-6);
  const invLen = 1 / len;
  const zx = dx * invLen, zy = dy * invLen, zz = dz * invLen;
  let rx = upY * zz - upZ * zy;
  let ry = upZ * zx - upX * zz;
  let rz = upX * zy - upY * zx;
  const rLen = Math.max(Math.sqrt(rx * rx + ry * ry + rz * rz), 1e-6);
  rx /= rLen; ry /= rLen; rz /= rLen;
  const fx = zy * rz - zz * ry;
  const fy = zz * rx - zx * rz;
  const fz = zx * ry - zy * rx;
  const qx = px - ax, qy = py - ay, qz = pz - az;
  _bl[0] = qx * rx + qy * ry + qz * rz;
  _bl[1] = qx * fx + qy * fy + qz * fz;
  _bl[2] = qx * zx + qy * zy + qz * zz;
  _bl[3] = len;
}

function sdFlatSegment(
  qx: number, qy: number, qz: number,
  len: number,
  rA_x: number, rA_y: number,
  rB_x: number, rB_y: number
): number {
  const t = clamp(qz / Math.max(len, 1e-5), 0, 1);
  const rx = mix(rA_x, rB_x, t);
  const ry = mix(rA_y, rB_y, t);
  const dz = qz - t * len;
  const minR = Math.min(rx, ry);
  const dx = Math.abs(qx / rx);
  const dy = Math.abs(qy / ry);
  const dd = Math.abs(dz / ry);
  const crossDist = Math.pow(Math.pow(dx + 1e-5, 2.35) + Math.pow(dd + 1e-5, 2.35), 1 / 2.35);
  return (Math.sqrt(crossDist * crossDist + dy * dy) - 1) * minR * 0.90;
}

// =========================================================================
// Exact v31.12 sculpted foot & 5-toe SDF evaluators
// =========================================================================

/**
 * Isolated per-toe local SDF matching v31.12 `evalToeLocal`, with gentle
 * parametric `toeCurl` / `toeSpread` offsets so morph sliders stay responsive.
 */
export function evalToeLocal(
  fpx: number,
  fpy: number,
  fpz: number,
  toeIdx: number,
  toeCurl: number,
  toeSpread: number
): number {
  const s = TOE_SPEC_V31[toeIdx];
  const spreadYaw = (toeSpread - 0.35) * 0.32 * s.spreadFactor;
  const toeYaw = s.yaw + spreadYaw;
  const ct = Math.cos(toeYaw);
  const st = Math.sin(toeYaw);
  const r0 = fpx - s.tx;
  const r2 = fpz - s.tzStart;
  const tpx = ct * r0 - st * r2;
  let tpy = fpy + 0.0685;
  const tpz = st * r0 + ct * r2;

  const u = clamp(tpz / s.tLen, 0, 1);
  // PIP dorsal arch on lesser toes (toes 1..4) + gentle distal droop & curl
  if (toeIdx > 0) tpy -= 0.0022 * Math.sin(Math.PI * u);
  const curlExtra = (toeCurl - 0.12) * 0.0075;
  tpy += (0.0014 + curlExtra) * u * u;

  // Natural narrow waist behind swollen distal toe pad
  const neck = 1 - 0.10 * Math.sin(Math.PI * clamp((u - 0.12) / 0.58, 0, 1));
  const padSwell = 1 + 0.08 * smoothstepC2(0.55, 0.92, u);
  return (
    sdFlatSegment(
      tpx / neck,
      tpz,
      tpy,
      s.tLen,
      s.rX * 0.98,
      s.rY * 0.96,
      s.rX * 0.92 * padSwell,
      s.rY * 0.84
    ) * neck
  );
}

/** Toe-locked foot-local evaluator with smooth 5.2mm oblique ball fillet & grounded sole. */
export function evalToeFootLocal(
  fpx: number,
  fpy: number,
  fpz: number,
  toeIdx: number,
  toeCurl: number,
  toeSpread: number
): number {
  const dOneToe = evalToeLocal(fpx, fpy, fpz, toeIdx, toeCurl, toeSpread);
  const bp0 = fpx - 0.001;
  const bp1 = fpy + 0.066;
  const bp2 = fpz - 0.108;
  const dBall = sdEllipsoid(
    CB_BALL_V31 * bp0 - SB_BALL_V31 * bp2,
    bp1,
    SB_BALL_V31 * bp0 + CB_BALL_V31 * bp2,
    0.039,
    0.0128,
    0.021
  );
  const dBlended = sminC2(dOneToe, dBall, 0.0052);
  return smaxC2(dBlended, V31_FOOT_FLOOR_Y - fpy, 0.0085);
}

/** Full sculpted foot-local SDF matching v31.12 `sdSculptedFoot`. */
export function sdSculptedFootLocal(
  fpx: number,
  fpy: number,
  fpz: number,
  toeCurl: number,
  toeSpread: number
): number {
  const dHeel = sdEllipsoid(fpx + 0.002, fpy + 0.050, fpz + 0.025, 0.0245, 0.0285, 0.032);

  toBoneLocal(fpx, fpy, fpz, -0.001, -0.020, 0.008, 0.000, -0.062, 0.106, 0, 1, 0);
  const qDx = _bl[0];
  const qDy = _bl[1];
  const qDz = _bl[2];
  const dorsLen = _bl[3];
  const latThin = smoothstepC2(-0.012, 0.032, qDx);
  const dDorsumWedge = sdFlatSegment(
    qDx,
    qDy,
    qDz,
    dorsLen,
    0.030,
    mix(0.023, 0.017, latThin),
    0.0385,
    mix(0.0145, 0.0105, latThin)
  );

  const dMedBridge = sdCapsule(fpx, fpy, fpz, -0.006, -0.025, 0.006, -0.022, -0.056, 0.112, 0.022, 0.0145);
  const dLatBorder = sdCapsule(fpx, fpy, fpz,  0.012, -0.052, -0.010,  0.026, -0.065, 0.090, 0.0175, 0.0135);
  const dStyloid5  = sdEllipsoid(fpx - 0.031, fpy + 0.064, fpz - 0.048, 0.011, 0.010, 0.022);

  const bp0 = fpx - 0.001;
  const bp1 = fpy + 0.066;
  const bp2 = fpz - 0.108;
  const dBall = sdEllipsoid(
    CB_BALL_V31 * bp0 - SB_BALL_V31 * bp2,
    bp1,
    SB_BALL_V31 * bp0 + CB_BALL_V31 * bp2,
    0.039,
    0.0128,
    0.021
  );

  let dFoot = sminC2(dHeel, dDorsumWedge, 0.026);
  dFoot = sminC2(dFoot, dMedBridge, 0.022);
  dFoot = sminC2(dFoot, dLatBorder, 0.020);
  dFoot = sminC2(dFoot, dStyloid5, 0.016);
  dFoot = sminC2(dFoot, dBall, 0.022);

  // Medial arch & midfoot waist subtraction
  const dArchCut = sdEllipsoid(fpx + 0.032, fpy + 0.084, fpz - 0.048, 0.031, 0.020, 0.048);
  dFoot = smaxC2(dFoot, -dArchCut, 0.020);
  const dWaistCut = sdEllipsoid(fpx + 0.046, fpy + 0.056, fpz - 0.042, 0.021, 0.024, 0.034);
  dFoot = smaxC2(dFoot, -dWaistCut, 0.020);

  // Subtle dorsal extensor tendon fan relief
  const dorsMask =
    smoothstepC2(-0.055, -0.036, fpy) *
    smoothstepC2(0.015, 0.055, fpz) *
    (1 - smoothstepC2(0.105, 0.132, fpz));
  dFoot -= 0.00055 * Math.cos((fpx - 0.004) * 185) * dorsMask;

  // Union all 5 articulated toes smoothly into the oblique ball
  let dToes = 1e5;
  for (let i = 0; i < 5; i++) {
    const dOneToe = evalToeLocal(fpx, fpy, fpz, i, toeCurl, toeSpread);
    if (dOneToe < dToes) dToes = dOneToe;
  }
  dFoot = sminC2(dFoot, dToes, 0.0052);

  // Subtle plantar toe sulcus crease beneath the metatarsal ball
  const sulcusZ = 0.130 - 0.25 * (fpx + 0.024);
  const sz = (fpz - sulcusZ) / 0.009;
  const sulcusMask =
    Math.exp(-sz * sz) *
    smoothstepC2(-0.038, 0.038, fpx) *
    smoothstepC2(-0.068, -0.078, fpy);
  dFoot += 0.0016 * sulcusMask;

  // Smooth plantar sole contact floor
  return smaxC2(dFoot, V31_FOOT_FLOOR_Y - fpy, 0.0085);
}

// =========================================================================
// Post-SubD toe-locked & foot-locked shrinkwrap + analytic normal baking
// =========================================================================

function evalWorldFootForVertex(
  wx: number,
  wy: number,
  wz: number,
  side: 1 | -1,
  lockId: number,
  tr: FootSdfTransform,
  localTmp: [number, number, number]
): number {
  worldToFootLocal(wx, wy, wz, side, tr, localTmp);
  if (lockId >= SCULPT_LOCK_TOE_BASE && lockId <= SCULPT_LOCK_TOE_BASE + 4) {
    return evalToeFootLocal(
      localTmp[0],
      localTmp[1],
      localTmp[2],
      lockId - SCULPT_LOCK_TOE_BASE,
      tr.toeCurl,
      tr.toeSpread
    );
  }
  return sdSculptedFootLocal(localTmp[0], localTmp[1], localTmp[2], tr.toeCurl, tr.toeSpread);
}

function computeFootVertexNormals(positions: Float32Array, quads: Uint32Array): Float32Array {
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
      const inv = 1 / l;
      nrm[i] *= inv;
      nrm[i + 1] *= inv;
      nrm[i + 2] *= inv;
    }
  }
  return nrm;
}

function computeFootMinEdgeLengths(positions: Float32Array, quads: Uint32Array): Float32Array {
  const vCount = positions.length / 3;
  const minLen = new Float32Array(vCount);
  minLen.fill(1.0);
  const relax = (a: number, b: number) => {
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
    relax(a, b);
    relax(b, c);
    relax(c, d);
    relax(d, a);
  }
  return minLen;
}

function buildFootSymPairs(positions: Float32Array, regionIds: Uint8Array, tol = 0.0020): Int32Array {
  const vCount = positions.length / 3;
  const symPair = new Int32Array(vCount);
  symPair.fill(-1);
  const invCell = 1 / tol;
  const buckets = new Map<string, number[]>();

  for (let i = 0; i < vCount; i++) {
    if (regionIds[i] !== 11) continue;
    const x = positions[i * 3];
    if (Math.abs(x) <= 0.0005) continue;
    const key = `${Math.round(x * invCell)},${Math.round(positions[i * 3 + 1] * invCell)},${Math.round(positions[i * 3 + 2] * invCell)}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(i);
  }

  for (let i = 0; i < vCount; i++) {
    if (regionIds[i] !== 11) continue;
    const x = positions[i * 3];
    if (x <= 0.0005) continue;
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

/**
 * Projects foot and articulated toe vertices (`regionIds === 11`) onto the
 * sculpted C² v31.12 foot & 5-toe SDF using per-toe `sculptLockIds` isolation,
 * `minEdge` spacing clamps, `refNormal` anti-fold guards, exact bilateral
 * X-symmetry mirroring, and plantar sole floor grounding.
 */
export function applyFootSdfFit(
  mesh: QuadMeshData,
  transform: FootSdfTransform,
  articulatedToes: boolean
): FootSdfFitResult {
  const pos = mesh.positions;
  const regIds = mesh.regionIds;
  const subTags = mesh.subTags;
  const locks = mesh.sculptLockIds;
  const quads = mesh.quads;
  const vCount = pos.length / 3;

  const bakedNormals = new Float32Array(pos.length);
  const normalWeights = new Float32Array(vCount);
  const origPos = Float32Array.from(pos);
  const refNormals = computeFootVertexNormals(origPos, quads);
  const minEdge = computeFootMinEdgeLengths(origPos, quads);
  const symPair = buildFootSymPairs(origPos, regIds, 0.0022);
  const localTmp: [number, number, number] = [0, 0, 0];

  // Smooth ankle-to-foot blend zone (avoids pinching lower shin / malleoli ring)
  const yFadeStart = Math.max(0.042 * transform.totalHeight, 0.064 * transform.scaleY);
  const yFadeEnd = Math.max(yFadeStart + 0.016 * transform.totalHeight, transform.yAnkleWorld - 0.002 * transform.totalHeight);

  // Finite-difference step in world metres
  const eps = 0.00045;
  const iters = articulatedToes ? 5 : 3;
  let projectedVertexCount = 0;
  let residSum = 0;

  for (let i = 0; i < vCount; i++) {
    if (regIds[i] !== 11) continue;
    const o = i * 3;
    const ox = origPos[o];
    const oy = origPos[o + 1];
    const oz = origPos[o + 2];

    if (oy >= yFadeEnd) continue;
    const wVert = 1 - smoothstepC2(yFadeStart, yFadeEnd, oy);
    if (wVert <= 0.02) continue;

    const side: 1 | -1 = ox >= 0 ? 1 : -1;
    const rawLock = locks ? locks[i] : SCULPT_LOCK_FOOT;
    const isToeLock =
      articulatedToes &&
      rawLock >= SCULPT_LOCK_TOE_BASE &&
      rawLock <= SCULPT_LOCK_TOE_BASE + 4;
    const lockId = isToeLock ? rawLock : SCULPT_LOCK_FOOT;

    // Gentle damping on sole-cap & heel-ring vertices so ground contact stays broad and flat
    const isHeelCap = subTags[i] === SUBTAG_HEEL_RING && oy <= 0.003;
    const wStrength = (isToeLock ? 0.90 : isHeelCap ? 0.45 : 0.85) * wVert;

    const maxMove = isToeLock
      ? Math.min(0.0085, Math.max(0.0018, minEdge[i] * 0.52))
      : Math.min(0.0125, Math.max(0.0022, minEdge[i] * 0.62));

    let px = ox;
    let py = oy;
    let pz = oz;
    const rnx = refNormals[o];
    const rny = refNormals[o + 1];
    const rnz = refNormals[o + 2];
    const hasRefN = rnx * rnx + rny * rny + rnz * rnz > 0.25;

    let gx = 0;
    let gy = 0;
    let gz = 0;
    let lastAbsD = 0;

    for (let it = 0; it < iters; it++) {
      const d = evalWorldFootForVertex(px, py, pz, side, lockId, transform, localTmp) * transform.minScale;
      lastAbsD = Math.abs(d);
      if (lastAbsD < 0.00018) break;

      const dxp = evalWorldFootForVertex(px + eps, py, pz, side, lockId, transform, localTmp);
      const dxm = evalWorldFootForVertex(px - eps, py, pz, side, lockId, transform, localTmp);
      const dyp = evalWorldFootForVertex(px, py + eps, pz, side, lockId, transform, localTmp);
      const dym = evalWorldFootForVertex(px, py - eps, pz, side, lockId, transform, localTmp);
      const dzp = evalWorldFootForVertex(px, py, pz + eps, side, lockId, transform, localTmp);
      const dzm = evalWorldFootForVertex(px, py, pz - eps, side, lockId, transform, localTmp);

      gx = dxp - dxm;
      gy = dyp - dym;
      gz = dzp - dzm;
      const gLen = Math.sqrt(gx * gx + gy * gy + gz * gz);
      if (gLen < 1e-8) break;
      gx /= gLen;
      gy /= gLen;
      gz /= gLen;

      // refNormal guard prevents jumping across narrow interdigital webs or thin toe pads
      if (hasRefN && gx * rnx + gy * rny + gz * rnz < 0.28) break;

      const step = clamp(d * 0.72, -maxMove * 0.45, maxMove * 0.45);
      const nx = px - gx * step;
      const ny = Math.max(0, py - gy * step);
      const nz = pz - gz * step;

      // Total displacement spacing clamp relative to original vertex
      const tdx = nx - ox;
      const tdy = ny - oy;
      const tdz = nz - oz;
      const td = Math.sqrt(tdx * tdx + tdy * tdy + tdz * tdz);
      if (td > maxMove) {
        const s = maxMove / td;
        px = ox + tdx * s;
        py = Math.max(0, oy + tdy * s);
        pz = oz + tdz * s;
      } else {
        px = nx;
        py = ny;
        pz = nz;
      }
    }

    // Apply weighted blend & preserve flat sole floor contact
    let fx = ox + (px - ox) * wStrength;
    let fy = oy + (py - oy) * wStrength;
    let fz = oz + (pz - oz) * wStrength;
    if (fy < 0.0005 && oy <= 0.002) {
      fy = 0;
    } else if (fy < 0) {
      fy = 0;
    }

    pos[o] = fx;
    pos[o + 1] = fy;
    pos[o + 2] = fz;

    // Evaluate final analytic normal directly from SDF gradient
    const dxp = evalWorldFootForVertex(fx + eps, fy, fz, side, lockId, transform, localTmp);
    const dxm = evalWorldFootForVertex(fx - eps, fy, fz, side, lockId, transform, localTmp);
    const dyp = evalWorldFootForVertex(fx, fy + eps, fz, side, lockId, transform, localTmp);
    const dym = evalWorldFootForVertex(fx, fy - eps, fz, side, lockId, transform, localTmp);
    const dzp = evalWorldFootForVertex(fx, fy, fz + eps, side, lockId, transform, localTmp);
    const dzm = evalWorldFootForVertex(fx, fy, fz - eps, side, lockId, transform, localTmp);
    const ngx = dxp - dxm;
    const ngy = dyp - dym;
    const ngz = dzp - dzm;
    const ngLen = Math.sqrt(ngx * ngx + ngy * ngy + ngz * ngz);
    if (ngLen > 1e-7) {
      bakedNormals[o] = ngx / ngLen;
      bakedNormals[o + 1] = ngy / ngLen;
      bakedNormals[o + 2] = ngz / ngLen;
      normalWeights[i] = wVert * (isToeLock ? 0.65 : 0.72);
    }

    projectedVertexCount++;
    residSum += lastAbsD;
  }

  // Gentle localized Laplacian fairing across ankle/instep (reg 10<->11), heel-to-midfoot,
  // and toe-base/interdigital web seams so transitions read as one seamless organic surface.
  const adj: number[][] = Array.from({ length: vCount }, () => []);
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
  const seamW = new Float32Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const ri = regIds[i];
    if (ri !== 10 && ri !== 11) continue;
    const oy = origPos[i * 3 + 1];
    const rawLock = locks ? locks[i] : SCULPT_LOCK_FOOT;
    const isToeShaft =
      articulatedToes &&
      rawLock >= SCULPT_LOCK_TOE_BASE &&
      rawLock <= SCULPT_LOCK_TOE_BASE + 4;
    if (isToeShaft) {
      // Only softly ease the immediate base ring bordering the forefoot ball
      let touchesBall = false;
      for (let j = 0; j < adj[i].length; j++) {
        const nlk = locks ? locks[adj[i][j]] : SCULPT_LOCK_FOOT;
        if (nlk === SCULPT_LOCK_FOOT) { touchesBall = true; break; }
      }
      if (touchesBall) seamW[i] = 0.24;
      continue;
    }
    if (ri === 11 && oy <= 0.002) continue; // keep flat grounded sole anchored
    let touchesOther = false;
    for (let j = 0; j < adj[i].length; j++) {
      const nb = adj[i][j];
      const nlk = locks ? locks[nb] : SCULPT_LOCK_FOOT;
      if (regIds[nb] !== ri || (nlk >= SCULPT_LOCK_TOE_BASE && nlk <= SCULPT_LOCK_TOE_BASE + 4)) {
        touchesOther = true;
        break;
      }
    }
    if (touchesOther) {
      seamW[i] = 0.36;
    } else if (ri === 11 && oy > yFadeStart * 0.65 && oy < yFadeEnd * 1.1) {
      seamW[i] = 0.26; // smooth instep/talar neck transition
    } else if (ri === 11 && origPos[i * 3 + 2] > 0.075 * transform.scaleZ) {
      seamW[i] = 0.22; // soften ball/web junction
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    const tmp = Float32Array.from(pos);
    for (let i = 0; i < vCount; i++) {
      const w = seamW[i];
      if (w <= 0) continue;
      const nb = adj[i];
      if (nb.length === 0) continue;
      let sx = 0, sy = 0, sz = 0;
      for (let j = 0; j < nb.length; j++) {
        const v = nb[j] * 3;
        sx += tmp[v];
        sy += tmp[v + 1];
        sz += tmp[v + 2];
      }
      const inv = 1 / nb.length;
      const o = i * 3;
      pos[o] = tmp[o] * (1 - w) + sx * inv * w;
      pos[o + 1] = Math.max(0, tmp[o + 1] * (1 - w) + sy * inv * w);
      pos[o + 2] = tmp[o + 2] * (1 - w) + sz * inv * w;
    }
  }

  // Exact bilateral X-symmetry mirroring across left/right foot vertices
  for (let i = 0; i < vCount; i++) {
    const partner = symPair[i];
    if (partner < 0 || partner === i) continue;
    if (origPos[i * 3] > 0) {
      const mx = 0.5 * (pos[i * 3] - pos[partner * 3]);
      const my = 0.5 * (pos[i * 3 + 1] + pos[partner * 3 + 1]);
      const mz = 0.5 * (pos[i * 3 + 2] + pos[partner * 3 + 2]);
      pos[i * 3] = mx;
      pos[i * 3 + 1] = my;
      pos[i * 3 + 2] = mz;
      pos[partner * 3] = -mx;
      pos[partner * 3 + 1] = my;
      pos[partner * 3 + 2] = mz;

      if (normalWeights[i] > 0 && normalWeights[partner] > 0) {
        const bnx = 0.5 * (bakedNormals[i * 3] - bakedNormals[partner * 3]);
        const bny = 0.5 * (bakedNormals[i * 3 + 1] + bakedNormals[partner * 3 + 1]);
        const bnz = 0.5 * (bakedNormals[i * 3 + 2] + bakedNormals[partner * 3 + 2]);
        const bl = Math.hypot(bnx, bny, bnz);
        if (bl > 1e-6) {
          bakedNormals[i * 3] = bnx / bl;
          bakedNormals[i * 3 + 1] = bny / bl;
          bakedNormals[i * 3 + 2] = bnz / bl;
          bakedNormals[partner * 3] = -bnx / bl;
          bakedNormals[partner * 3 + 1] = bny / bl;
          bakedNormals[partner * 3 + 2] = bnz / bl;
        }
      }
    }
  }

  return {
    bakedNormals,
    normalWeights,
    projectedVertexCount,
    meanResidualError: projectedVertexCount > 0 ? residSum / projectedVertexCount : 0,
  };
}
