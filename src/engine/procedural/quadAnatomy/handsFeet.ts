import { QuadControlCage, rectBoundaryLoop } from '../../geometry/quadMesh';
import { clamp, Vec3 } from '../../geometry/math';
import {
  HandFootPoseParams,
  SCULPT_LOCK_TOE_BASE,
  SUBTAG_FOOT_DIGIT,
  SUBTAG_HEEL_RING,
  SUBTAG_HAND_DIGIT,
} from './params';
import {
  createFootSdfTransform,
  FOOT_YAW_V31,
  footDorsalYV31,
  footLocalToWorld,
  footPlantarYV31,
  FootSdfTransform,
  TOE_BASE_X_V31,
  TOE_SPEC_V31,
  TOE_TOP_Y_V31,
  V31_FOOT_FLOOR_Y,
  V31_FOOT_HEEL_BACK_Z,
} from './footSculptSdf';

export interface ArmMeta {
  side: 1 | -1;
  shoulderPivot: Vec3;
  elbowPos: Vec3;
  wristPos: Vec3;
  handCenter: Vec3;
  weaponGripPos: Vec3;
  T: [number, number, number];
  e1: [number, number, number];
  e2: [number, number, number];
  armLen: number;
}

export interface FootMeta {
  side: 1 | -1;
  kneePos: Vec3;
  anklePos: Vec3;
  footCenter: Vec3;
  heelBackZ: number;
  halluxPos: Vec3;
  archLiftCm: number;
  sdfTransform: FootSdfTransform;
}

interface DigitRingSpec {
  frac: number;
  rD: number;
  rL: number;
  curl: number;
  nailFlat?: boolean;
  volarPad?: boolean;
  groundClamp?: boolean;
}

/**
 * Rotates a closed loop array by a fixed deterministic topological offset `shift`
 * (NO geometry-dependent Euclidean matching, guaranteeing 100% invariant
 * vertex & quad correspondence across presets and extreme morphs).
 */
function rotateLoopFixed(loop: readonly number[], shift: number): number[] {
  const n = loop.length;
  const out = new Array<number>(n);
  const s = ((shift % n) + n) % n;
  for (let i = 0; i < n; i++) {
    out[i] = loop[(i + s) % n];
  }
  return out;
}

/**
 * Extrudes an 8-sided octagonal articulated digit (finger, thumb, or toe)
 * with nail flattening, volar pad volume, flexion curls, and optional ground clamping.
 */
function extrudeOctagonalDigit(
  cage: QuadControlCage,
  loop0: readonly number[],
  baseDir: [number, number, number],
  latAxis: [number, number, number],
  totalLen: number,
  baseRadius: number,
  ringSpecs: readonly DigitRingSpec[],
  regionId: number,
  subTag: number,
  ccComp: number
): Vec3 {
  let scx = 0;
  let scy = 0;
  let scz = 0;
  for (let k = 0; k < 8; k++) {
    const p = cage.getPosition(loop0[k]);
    scx += p.x;
    scy += p.y;
    scz += p.z;
  }
  scx /= 8;
  scy /= 8;
  scz /= 8;

  const dLen = Math.hypot(baseDir[0], baseDir[1], baseDir[2]) || 1;
  let dDir: [number, number, number] = [baseDir[0] / dLen, baseDir[1] / dLen, baseDir[2] / dLen];
  const dotL = latAxis[0] * dDir[0] + latAxis[1] * dDir[1] + latAxis[2] * dDir[2];
  let dLat: [number, number, number] = [
    latAxis[0] - dotL * dDir[0],
    latAxis[1] - dotL * dDir[1],
    latAxis[2] - dotL * dDir[2],
  ];
  const lLen = Math.hypot(dLat[0], dLat[1], dLat[2]) || 1;
  dLat = [dLat[0] / lLen, dLat[1] / lLen, dLat[2] / lLen];
  let dDors: [number, number, number] = [
    dLat[1] * dDir[2] - dLat[2] * dDir[1],
    dLat[2] * dDir[0] - dLat[0] * dDir[2],
    dLat[0] * dDir[1] - dLat[1] * dDir[0],
  ];

  let curPos: [number, number, number] = [scx, scy, scz];
  let prevL = loop0;

  for (let s = 0; s < ringSpecs.length; s++) {
    const sp = ringSpecs[s];
    if (Math.abs(sp.curl) > 1e-4) {
      const ca = Math.cos(sp.curl);
      const sa = Math.sin(sp.curl);
      const nDir: [number, number, number] = [
        dDir[0] * ca - dDors[0] * sa,
        dDir[1] * ca - dDors[1] * sa,
        dDir[2] * ca - dDors[2] * sa,
      ];
      const nDors: [number, number, number] = [
        dDors[0] * ca + dDir[0] * sa,
        dDors[1] * ca + dDir[1] * sa,
        dDors[2] * ca + dDir[2] * sa,
      ];
      dDir = nDir;
      dDors = nDors;
    }
    const stepLen = totalLen * sp.frac;
    curPos = [
      curPos[0] + dDir[0] * stepLen,
      curPos[1] + dDir[1] * stepLen,
      curPos[2] + dDir[2] * stepLen,
    ];
    const rD = baseRadius * sp.rD * ccComp;
    const rL = baseRadius * sp.rL * ccComp;
    const nextL: number[] = [];
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      let ca = Math.cos(ang);
      const sa = Math.sin(ang);
      if (sp.nailFlat && ca > 0.25) ca = 0.25 + (ca - 0.25) * 0.55;
      if (sp.volarPad && ca < -0.25) ca *= 1.12;
      let py = curPos[1] + dDors[1] * ca * rD + dLat[1] * sa * rL;
      if (sp.groundClamp && py < 0.0) py = 0.0;
      nextL.push(
        cage.addVertex(
          curPos[0] + dDors[0] * ca * rD + dLat[0] * sa * rL,
          py,
          curPos[2] + dDors[2] * ca * rD + dLat[2] * sa * rL,
          regionId,
          subTag,
          [0.5, 0.5]
        )
      );
    }
    for (let k = 0; k < 8; k++) {
      cage.addQuad(prevL[k], prevL[(k + 1) % 8], nextL[(k + 1) % 8], nextL[k]);
    }
    prevL = nextL;
  }

  const lastClamp = ringSpecs[ringSpecs.length - 1].groundClamp;
  const tipX = curPos[0] + dDir[0] * baseRadius * 0.38;
  let tipY = curPos[1] + dDir[1] * baseRadius * 0.38;
  const tipZ = curPos[2] + dDir[2] * baseRadius * 0.38;
  if (lastClamp && tipY < 0.002) tipY = 0.002;
  const tipApex = cage.addVertex(tipX, tipY, tipZ, regionId, subTag, [0.5, 0.5]);
  cage.addQuad(prevL[0], prevL[1], prevL[2], tipApex);
  cage.addQuad(prevL[2], prevL[3], prevL[4], tipApex);
  cage.addQuad(prevL[4], prevL[5], prevL[6], tipApex);
  cage.addQuad(prevL[6], prevL[7], prevL[0], tipApex);

  return { x: tipX, y: tipY, z: tipZ };
}

/**
 * Finds the fixed deterministic slot offset aligning a raw boundary loop against
 * a canonical direction basis on the neutral reference geometry (called via fixed
 * constants so correspondence NEVER drifts with morph sliders!).
 */
export function buildArmAndHand(args: {
  cage: QuadControlCage;
  trunkGrid: readonly (readonly number[])[];
  trunkCols: number;
  rArm0: number;
  side: 1 | -1;
  sexBlend: number;
  muscularity: number;
  bodyFat: number;
  heightScale: number;
  armLength: number;
  upperArmThickness: number;
  handSize: number;
  armAbductionDeg: number;
  handFoot: HandFootPoseParams;
  articulatedFingers: boolean;
}): { meta: ArmMeta; fingerCount: number } {
  const {
    cage,
    trunkGrid,
    trunkCols,
    rArm0,
    side,
    sexBlend,
    muscularity,
    bodyFat,
    heightScale: sH,
    armLength,
    upperArmThickness,
    handSize,
    armAbductionDeg,
    handFoot,
    articulatedFingers,
  } = args;

  const c0 = side === 1 ? 6 : 22;
  const rawLoop18 = rectBoundaryLoop(trunkGrid, rArm0, rArm0 + 5, c0, c0 + 4, trunkCols);
  // Fixed deterministic seam offset aligning bottom-most/anterior vertices across both sides
  // symmetrically around exact lateral 90°/270° (c=6..10 L, c=22..26 R).
  const loop0 = rotateLoopFixed(rawLoop18, side === 1 ? 7 : 8);

  let cx0 = 0;
  let cy0 = 0;
  let cz0 = 0;
  for (let k = 0; k < 18; k++) {
    const p = cage.getPosition(loop0[k]);
    cx0 += p.x;
    cy0 += p.y;
    cz0 += p.z;
  }
  cx0 /= 18;
  cy0 /= 18;
  cz0 /= 18;

  const aRad = (armAbductionDeg * Math.PI) / 180;
  const T: [number, number, number] = [side * Math.sin(aRad), -Math.cos(aRad), 0];
  const e1: [number, number, number] = [side * Math.cos(aRad), Math.sin(aRad), 0];
  const e2: [number, number, number] = [0, 0, side];

  const slot18UV = (k: number): [number, number] => {
    if (k <= 7) {
      const u = -1 + (2 * k) / 7;
      return [Math.sqrt(Math.max(0.18, 1 - 0.55 * u * u)), u];
    }
    if (k <= 9) return [(1 - (k - 7)) * 0.67, 1.0];
    if (k <= 16) {
      const u = 1 - (2 * (k - 9)) / 7;
      return [-Math.sqrt(Math.max(0.18, 1 - 0.55 * u * u)), u];
    }
    return [(-1 + (k - 16)) * 0.67, -1.0];
  };

  // Blend smoothly from torso socket loop directly into the aligned arm ellipse
  const rBase = Math.max(
    0.032 * sH,
    upperArmThickness * 0.43 + (0.004 * muscularity + 0.004 * bodyFat - 0.002 * sexBlend) * sH
  );
  const armLen = armLength;

  // Map regionIds: 5 = Shoulder, 6 = Upper Arm, 7 = Forearm, 8 = Hand
  // Ring 0 sits forward of the inferior axilla along T so no vertex ever folds backward,
  // blending monotonically from the vertical shoulder socket into the rounded deltoid & upper arm.
  const armSpecs: Array<[number, number, number, number, number, number]> = [
    [0.082, rBase * 1.12, rBase * 1.10,  0.001, 5, 0.36],
    [0.158, rBase * 1.07, rBase * 1.05, -0.001, 5, 0.68],
    [0.245, rBase * 1.00, rBase * 0.99, -0.004, 5, 0.88],
    [0.340, rBase * 0.94, rBase * 0.93, -0.008, 6, 0.98],
    [0.445, rBase * 0.84, rBase * 0.84, -0.011, 6, 1.00],
    [0.530, rBase * 0.79, rBase * 0.81, -0.014, 7, 1.00],
    [0.640, rBase * 0.83, rBase * 0.86, -0.004, 7, 1.00],
    [0.770, rBase * 0.67, rBase * 0.71,  0.008, 7, 1.00],
    [0.890, rBase * 0.49, rBase * 0.57,  0.016, 7, 1.00],
    [0.980, rBase * 0.36, rBase * 0.55,  0.020, 7, 1.00],
  ];

  // Match rawLoop18 vertex order analytically for symmetric c=6..10 (L) and c=22..26 (R).
  const loop0Aligned = rotateLoopFixed(rawLoop18, side === 1 ? 7 : 8);

  let prevLoop = loop0Aligned;
  for (let r = 0; r < armSpecs.length; r++) {
    const [t, r1, r2, zC, regionId, hBlend] = armSpecs[r];
    // Smoothly keep the superior deltoid cap flush with the acromion
    // while giving the inferior axilla floor a clean outward arc off the lateral ribcage.
    const latPush = r === 0 ? 0.006 * sH : r === 1 ? 0.004 * sH : 0;
    const px = cx0 + T[0] * (t * armLen) + side * latPush;
    const py = cy0 + T[1] * (t * armLen);
    const pz = cz0 + T[2] * (t * armLen) + zC * sH;
    const h = hBlend * hBlend * (3 - 2 * hBlend);
    // Progressive v31.12-inspired forearm pronation twist & subtle muscle belly contours
    const forearmT = regionId === 7 ? clamp((t - 0.53) / 0.45, 0, 1) : 0;
    const pronAng = side * 0.24 * forearmT * forearmT * (3 - 2 * forearmT);
    const cP = Math.cos(pronAng);
    const sP = Math.sin(pronAng);
    const brachioSwell =
      regionId === 7 ? Math.exp(-Math.pow((forearmT - 0.24) / 0.24, 2)) * 0.004 * sH : 0;
    const nextLoop: number[] = [];
    for (let k = 0; k < 18; k++) {
      const [rawU1, rawU2] = slot18UV(k);
      const u1 = rawU1 * cP - rawU2 * sP;
      const u2 = rawU1 * sP + rawU2 * cP;
      const tx = px + e1[0] * u1 * (r1 + brachioSwell) + e2[0] * u2 * (r2 + brachioSwell * 0.75);
      const ty = py + e1[1] * u1 * (r1 + brachioSwell) + e2[1] * u2 * (r2 + brachioSwell * 0.75);
      const tz = pz + e1[2] * u1 * (r1 + brachioSwell) + e2[2] * u2 * (r2 + brachioSwell * 0.75);
      const p0 = cage.getPosition(loop0Aligned[k]);
      const bx = p0.x + T[0] * (t * armLen) + side * latPush;
      const by = p0.y + T[1] * (t * armLen);
      const bz = p0.z + T[2] * (t * armLen);
      let vx = bx * (1 - h) + tx * h;
      const vy = by * (1 - h) + ty * h;
      const vz = bz * (1 - h) + tz * h;
      if (r <= 1 && p0.y < cy0 - 0.012 * sH) {
        const minAbsX = Math.abs(p0.x) + (r === 0 ? 0.004 : 0.008) * sH;
        if (Math.abs(vx) < minAbsX) vx = side * minAbsX;
      }
      nextLoop.push(
        cage.addVertex(
          vx,
          vy,
          vz,
          regionId,
          0,
          [side === 1 ? 0.14 : 0.86, 0.78 - t * 0.36]
        )
      );
    }
    for (let k = 0; k < 18; k++) {
      cage.addQuad(prevLoop[k], prevLoop[(k + 1) % 18], nextLoop[(k + 1) % 18], nextLoop[k]);
    }
    prevLoop = nextLoop;
  }

  const wristLoop = prevLoop;
  const elbowPos: Vec3 = {
    x: cx0 + T[0] * armLen * 0.53,
    y: cy0 + T[1] * armLen * 0.53,
    z: cz0 - 0.014 * sH,
  };
  const wristPos: Vec3 = {
    x: cx0 + T[0] * armLen * 0.98,
    y: cy0 + T[1] * armLen * 0.98,
    z: cz0 + 0.020 * sH,
  };
  const palmW =
    (0.042 - 0.004 * sexBlend + 0.003 * muscularity) *
    sH *
    handSize *
    (0.84 + 0.36 * handFoot.palmWidth);
  const palmT = (0.0145 - 0.001 * sexBlend + 0.002 * bodyFat) * sH * handSize;

  let fingerCount = 0;

  if (!articulatedFingers) {
    // Simplified mitten cap for low-poly mode (keeps arm manifold & watertight)
    const mittenRings = [
      { t: 1.04, rw: 0.98, rt: 0.96 },
      { t: 1.11, rw: 1.06, rt: 0.88 },
      { t: 1.18, rw: 0.92, rt: 0.72 },
      { t: 1.24, rw: 0.60, rt: 0.48 },
    ];
    for (const mr of mittenRings) {
      const px = cx0 + T[0] * (mr.t * armLen);
      const py = cy0 + T[1] * (mr.t * armLen);
      const pz = cz0 + T[2] * (mr.t * armLen) + 0.022 * sH;
      const nextL: number[] = [];
      for (let k = 0; k < 18; k++) {
        const [u1, u2] = slot18UV(k);
        nextL.push(
          cage.addVertex(
            px + e1[0] * u1 * palmT * mr.rt + e2[0] * u2 * palmW * mr.rw,
            py + e1[1] * u1 * palmT * mr.rt + e2[1] * u2 * palmW * mr.rw,
            pz + e1[2] * u1 * palmT * mr.rt + e2[2] * u2 * palmW * mr.rw,
            8,
            SUBTAG_HAND_DIGIT,
            [side === 1 ? 0.14 : 0.86, 0.36]
          )
        );
      }
      for (let k = 0; k < 18; k++) {
        cage.addQuad(prevLoop[k], prevLoop[(k + 1) % 18], nextL[(k + 1) % 18], nextL[k]);
      }
      prevLoop = nextL;
    }
    const tipApex = cage.addVertex(
      cx0 + T[0] * (1.27 * armLen),
      cy0 + T[1] * (1.27 * armLen),
      cz0 + 0.024 * sH,
      8,
      SUBTAG_HAND_DIGIT,
      [side === 1 ? 0.14 : 0.86, 0.34]
    );
    for (let k = 0; k < 18; k += 2) {
      cage.addQuad(prevLoop[k], prevLoop[(k + 1) % 18], prevLoop[(k + 2) % 18], tipApex);
    }
  } else {
    // Full wrist-to-palm expansion (18 -> 26 verts via four 1->3 step-up quads)
    const palmPos = (tAlong: number, k26: number, ringIdx: number): [number, number, number] => {
      const pX = cx0 + T[0] * (tAlong * armLen);
      const pY = cy0 + T[1] * (tAlong * armLen);
      const pZ = cz0 + T[2] * (tAlong * armLen) + (0.021 + ringIdx * 0.002) * sH;
      const wScale = ringIdx === 0 ? 0.88 : ringIdx === 1 ? 1.0 : ringIdx === 2 ? 1.04 : 1.0;
      const tScale = ringIdx === 0 ? 1.08 : ringIdx === 1 ? 1.06 : ringIdx === 2 ? 0.96 : 0.86;
      let u1 = 0;
      let u2 = 0;
      if (k26 <= 11) {
        u2 = -1 + (2 * k26) / 11;
        u1 = 0.88 + 0.16 * (1 - u2 * u2);
      } else if (k26 <= 13) {
        u2 = 1.0;
        u1 = 0.88 - (k26 - 11) * 0.88;
      } else if (k26 <= 24) {
        u2 = 1 - (2 * (k26 - 13)) / 11;
        u1 = -0.88 + 0.18 * (1 - u2 * u2);
      } else {
        u2 = -1.0;
        u1 = -0.88 + (k26 - 24) * 0.88;
      }
      const radialU2 = side * u2;
      let extraT = 0;
      let extraDist = 0;
      // v31.12 palm sculpt: thenar & hypothenar pads + subtle cupped palm hollow (u1 < 0)
      if (u1 < 0 && ringIdx >= 1 && ringIdx <= 2) {
        if (radialU2 > 0.22) extraT -= 0.0062 * sH * (radialU2 - 0.22);
        if (radialU2 < -0.30) extraT -= 0.0040 * sH * (-radialU2 - 0.30);
        const cupMask = Math.exp(-Math.pow((radialU2 + 0.05) / 0.42, 2));
        extraT += 0.0022 * sH * cupMask;
      }
      // Subtle dorsal metacarpal knuckle domes & anatomical transverse arch on P3
      if (ringIdx === 3) {
        extraDist = (0.0062 * (1 - radialU2 * radialU2) + 0.0030 * radialU2) * sH;
        if (u1 > 0.25) {
          const knWave = 0.5 + 0.5 * Math.cos((radialU2 + 0.72) * Math.PI * 2.1);
          extraT += 0.0018 * sH * knWave * (1 - 0.35 * radialU2 * radialU2);
        }
      }
      return [
        pX + e1[0] * (u1 * palmT * tScale + extraT) + e2[0] * (u2 * palmW * wScale) + T[0] * extraDist,
        pY + e1[1] * (u1 * palmT * tScale + extraT) + e2[1] * (u2 * palmW * wScale) + T[1] * extraDist,
        pZ + e1[2] * (u1 * palmT * tScale + extraT) + e2[2] * (u2 * palmW * wScale) + T[2] * extraDist,
      ];
    };

    const stepUpEdges = new Set([2, 4, 11, 13]);
    const P0: number[] = [];
    for (let k26 = 0; k26 < 26; k26++) {
      const pos = palmPos(1.026, k26, 0);
      P0.push(cage.addVertex(pos[0], pos[1], pos[2], 8, 0, [side === 1 ? 0.14 : 0.86, 0.38]));
    }
    let cur26 = 0;
    for (let k18 = 0; k18 < 18; k18++) {
      const u = wristLoop[k18];
      const v = wristLoop[(k18 + 1) % 18];
      if (!stepUpEdges.has(k18)) {
        cage.addQuad(u, v, P0[(cur26 + 1) % 26], P0[cur26 % 26]);
        cur26 += 1;
      } else {
        const u2 = P0[cur26 % 26];
        const m1 = P0[(cur26 + 1) % 26];
        const m2 = P0[(cur26 + 2) % 26];
        const v2 = P0[(cur26 + 3) % 26];
        const pu = cage.getPosition(u);
        const pm1 = cage.getPosition(m1);
        const pv = cage.getPosition(v);
        const pm2 = cage.getPosition(m2);
        const pu2 = cage.getPosition(u2);
        const pv2 = cage.getPosition(v2);
        // Place p1/p2 at the midpoint between u->m1 and v->m2, offset slightly backward
        // along -T and outward away from center so all 4 quads are cleanly convex & non-collinear
        const p1x = (pu.x + pm1.x) * 0.5 - T[0] * 0.0025 * sH;
        const p1y = (pu.y + pm1.y) * 0.5 - T[1] * 0.0025 * sH;
        const p1z = (pu.z + pm1.z) * 0.5 - T[2] * 0.0025 * sH;
        const p2x = (pv.x + pm2.x) * 0.5 - T[0] * 0.0025 * sH;
        const p2y = (pv.y + pm2.y) * 0.5 - T[1] * 0.0025 * sH;
        const p2z = (pv.z + pm2.z) * 0.5 - T[2] * 0.0025 * sH;
        const p1 = cage.addVertex(
          p1x,
          p1y,
          p1z,
          8,
          0,
          [side === 1 ? 0.14 : 0.86, 0.38]
        );
        const p2 = cage.addVertex(
          p2x,
          p2y,
          p2z,
          8,
          0,
          [side === 1 ? 0.14 : 0.86, 0.38]
        );
        void pu2;
        void pv2;
        cage.addQuad(u, v, p2, p1);
        cage.addQuad(u, p1, m1, u2);
        cage.addQuad(p1, p2, m2, m1);
        cage.addQuad(p2, v, v2, m2);
        cur26 += 3;
      }
    }

    const palmRings: number[][] = [P0];
    const palmTAlong = [1.058, 1.098, 1.138];
    for (let pr = 0; pr < 3; pr++) {
      const nextP: number[] = [];
      for (let k26 = 0; k26 < 26; k26++) {
        const pos = palmPos(palmTAlong[pr], k26, pr + 1);
        nextP.push(cage.addVertex(pos[0], pos[1], pos[2], 8, 0, [side === 1 ? 0.14 : 0.86, 0.36 - pr * 0.01]));
      }
      const prevP = palmRings[palmRings.length - 1];
      for (let k26 = 0; k26 < 26; k26++) {
        if (
          pr < 2 &&
          ((side === 1 && (k26 === 11 || k26 === 12)) ||
            (side === -1 && (k26 === 24 || k26 === 25)))
        ) {
          continue;
        }
        cage.addQuad(prevP[k26], prevP[(k26 + 1) % 26], nextP[(k26 + 1) % 26], nextP[k26]);
      }
      palmRings.push(nextP);
    }

    // Thumb opposition port (fixed loop order)
    const tC0 = side === 1 ? 11 : 24;
    const rawThumbLoop = rectBoundaryLoop(palmRings, 0, 2, tC0, tC0 + 2, 26);
    const thumbLoopAligned = rotateLoopFixed(rawThumbLoop, 5);
    const cAmt = 0.08 + handFoot.fingerCurl * 0.58;
    const spAmt = 0.35 + handFoot.fingerSpread * 1.1;
    const opp = 0.25 + handFoot.thumbOpposition * 0.45;
    const lenScale = (0.82 + 0.36 * handFoot.fingerLengthScale) * handSize;

    const tDir: [number, number, number] = [
      T[0] * 0.62 - e1[0] * (0.14 + 0.24 * opp) + e2[0] * 0.78 * side,
      T[1] * 0.62 - e1[1] * (0.14 + 0.24 * opp) + e2[1] * 0.78 * side,
      T[2] * 0.62 - e1[2] * (0.14 + 0.24 * opp) + e2[2] * 0.78 * side,
    ];
    // Preserve right-handed cross(dLat, dDir) dorsal mirror across side = +1 / -1
    const tLat: [number, number, number] = [
      side * e1[0] * 0.5 + e2[0] * 0.5,
      side * e1[1] * 0.5 + e2[1] * 0.5,
      side * e1[2] * 0.5 + e2[2] * 0.5,
    ];
    extrudeOctagonalDigit(
      cage,
      thumbLoopAligned,
      tDir,
      tLat,
      0.070 * sH * lenScale,
      0.0102 * sH * handSize,
      [
        { frac: 0.18, rD: 1.00, rL: 1.00, curl: 0.03, volarPad: true },
        { frac: 0.24, rD: 0.96, rL: 0.98, curl: 0.06, volarPad: true },
        { frac: 0.16, rD: 0.96, rL: 0.98, curl: cAmt * 0.32 },
        { frac: 0.18, rD: 0.84, rL: 0.88, curl: cAmt * 0.22, nailFlat: true, volarPad: true },
        { frac: 0.14, rD: 0.66, rL: 0.74, curl: 0.04, nailFlat: true },
        { frac: 0.10, rD: 0.45, rL: 0.55, curl: 0.0, nailFlat: true },
      ],
      8,
      SUBTAG_HAND_DIGIT,
      1.14
    );
    fingerCount++;

    // Metacarpal interdigital webbing bridge
    const P3 = palmRings[3];
    const G: number[][] = Array.from({ length: 12 }, () => new Array(3).fill(-1));
    for (let c = 0; c <= 11; c++) G[c][0] = P3[c];
    G[11][1] = P3[12];
    for (let c = 0; c <= 11; c++) G[11 - c][2] = P3[13 + c];
    G[0][1] = P3[25];
    for (let c = 1; c <= 10; c++) {
      const dV = cage.getPosition(G[c][0]);
      const pV = cage.getPosition(G[c][2]);
      G[c][1] = cage.addVertex(
        (dV.x + pV.x) * 0.5 + T[0] * 0.003 * sH,
        (dV.y + pV.y) * 0.5 + T[1] * 0.003 * sH,
        (dV.z + pV.z) * 0.5 + T[2] * 0.003 * sH,
        8,
        SUBTAG_HAND_DIGIT,
        [side === 1 ? 0.14 : 0.86, 0.34]
      );
    }
    const webCols = side === 1 ? [8, 5, 2] : [2, 5, 8];
    const webSet = new Set(webCols);
    for (const wc of webCols) {
      for (const ce of [wc, wc + 1]) {
        const mv = G[ce][1];
        const mp = cage.getPosition(mv);
        cage.setPosition(
          mv,
          mp.x - T[0] * 0.0028 * sH,
          mp.y - T[1] * 0.0028 * sH,
          mp.z - T[2] * 0.0028 * sH
        );
      }
    }
    for (let c = 0; c < 11; c++) {
      if (!webSet.has(c)) continue;
      for (let r = 0; r < 2; r++) {
        cage.addQuad(G[c][r], G[c + 1][r], G[c + 1][r + 1], G[c][r + 1]);
      }
    }

    // 4 octagonal articulated fingers (index, middle, ring, pinky)
    const fingerCols = side === 1 ? [9, 6, 3, 0] : [0, 3, 6, 9];
    const fLengths = [0.91, 1.0, 0.93, 0.76];
    const fRadii = [0.0085, 0.0089, 0.0083, 0.0071];
    const fCurlMult = [0.72, 0.92, 1.08, 1.24];
    const fSplayBase = [0.14, 0.03, -0.05, -0.15];

    for (let f = 0; f < 4; f++) {
      const cs = fingerCols[f];
      const rawFLoop = [
        G[cs][0],
        G[cs + 1][0],
        G[cs + 2][0],
        G[cs + 2][1],
        G[cs + 2][2],
        G[cs + 1][2],
        G[cs][2],
        G[cs][1],
      ];
      const fLoop = rotateLoopFixed(rawFLoop, 1);
      const sp = fSplayBase[f] * spAmt * side;
      const cm = cAmt * fCurlMult[f];
      extrudeOctagonalDigit(
        cage,
        fLoop,
        [T[0] + e2[0] * sp, T[1] + e2[1] * sp, T[2] + e2[2] * sp],
        e2,
        0.086 * sH * lenScale * fLengths[f],
        fRadii[f] * sH * handSize,
        [
          { frac: 0.14, rD: 1.04, rL: 1.02, curl: cm * 0.18 },
          { frac: 0.22, rD: 0.92, rL: 0.94, curl: cm * 0.12, volarPad: true },
          { frac: 0.12, rD: 0.98, rL: 1.00, curl: cm * 0.44 },
          { frac: 0.18, rD: 0.84, rL: 0.86, curl: cm * 0.10, volarPad: true },
          { frac: 0.14, rD: 0.80, rL: 0.84, curl: cm * 0.32, nailFlat: true, volarPad: true },
          { frac: 0.12, rD: 0.64, rL: 0.72, curl: cm * 0.06, nailFlat: true },
          { frac: 0.08, rD: 0.44, rL: 0.52, curl: 0.0, nailFlat: true },
        ],
        8,
        SUBTAG_HAND_DIGIT,
        1.14
      );
      fingerCount++;
    }
  }

  const handCenter: Vec3 = {
    x: cx0 + T[0] * (armLen * 1.12),
    y: cy0 + T[1] * (armLen * 1.12),
    z: cz0 + T[2] * (armLen * 1.12) + 0.025 * sH,
  };
  const weaponGripPos: Vec3 = {
    x: cx0 + T[0] * (armLen * 1.10) - e1[0] * palmT * 1.4,
    y: cy0 + T[1] * (armLen * 1.10) - e1[1] * palmT * 1.4,
    z: cz0 + T[2] * (armLen * 1.10) + 0.026 * sH,
  };

  return {
    meta: {
      side,
      shoulderPivot: { x: cx0, y: cy0, z: cz0 },
      elbowPos,
      wristPos,
      handCenter,
      weaponGripPos,
      T,
      e1,
      e2,
      armLen,
    },
    fingerCount,
  };
}

/**
 * Builds the 2×6 perineal saddle bridge closing the torso bottom ring into
 * two 20-vertex thigh sockets with invariant vertex order.
 */
export function buildPerinealBridge(args: {
  cage: QuadControlCage;
  bottomRow: readonly number[];
  yCrotch: number;
  heightScale: number;
}): { leftLegLoop: number[]; rightLegLoop: number[] } {
  const { cage, bottomRow, yCrotch, heightScale: sH } = args;
  const P: number[][] = Array.from({ length: 7 }, () => new Array(3).fill(-1));
  P[0] = [bottomRow[31], bottomRow[0], bottomRow[1]];
  P[6] = [bottomRow[17], bottomRow[16], bottomRow[15]];
  const zPub = cage.getPosition(bottomRow[0]).z;
  const zClf = cage.getPosition(bottomRow[16]).z;
  const bridgeW = 0.014 * sH;

  for (let r = 1; r <= 5; r++) {
    const t = r / 6;
    const arch = Math.sin(t * Math.PI);
    const zPos = zPub + (zClf - zPub) * t;
    // Gentle rounded U-shaped saddle (no downward hanging V-keel or sharp edge shelf)
    const yCenter = yCrotch - arch * 0.016 * sH;
    const ySide = yCenter - arch * 0.0042 * sH;
    P[r][0] = cage.addVertex(-bridgeW, ySide, zPos, 4, 0, [0.49, 0.45]);
    P[r][1] = cage.addVertex(0, yCenter, zPos, 4, 0, [0.5, 0.45]);
    P[r][2] = cage.addVertex(bridgeW, ySide, zPos, 4, 0, [0.51, 0.45]);
  }
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 2; c++) {
      cage.addQuad(P[r][c], P[r + 1][c], P[r + 1][c + 1], P[r][c + 1]);
    }
  }

  const leftLegLoop = [
    bottomRow[15], bottomRow[14], bottomRow[13], bottomRow[12], bottomRow[11],
    bottomRow[10], bottomRow[9], bottomRow[8], bottomRow[7], bottomRow[6],
    bottomRow[5], bottomRow[4], bottomRow[3], bottomRow[2], bottomRow[1],
    P[1][2], P[2][2], P[3][2], P[4][2], P[5][2],
  ];
  const rightLegLoop = [
    bottomRow[31], bottomRow[30], bottomRow[29], bottomRow[28], bottomRow[27],
    bottomRow[26], bottomRow[25], bottomRow[24], bottomRow[23], bottomRow[22],
    bottomRow[21], bottomRow[20], bottomRow[19], bottomRow[18], bottomRow[17],
    P[5][0], P[4][0], P[3][0], P[2][0], P[1][0],
  ];

  return { leftLegLoop, rightLegLoop };
}

/**
 * Builds a 20-vertex leg column transitioning into an L-turn calcaneal heel,
 * medial/lateral malleoli, medial arch lift, instep, forefoot step-ups,
 * interdigital webbing, and optional articulated 5-toe forefoot.
 */
export function buildLegAndHeelFoot(args: {
  cage: QuadControlCage;
  rawLoop0: readonly number[];
  side: 1 | -1;
  sexBlend: number;
  muscularity: number;
  bodyFat: number;
  heightScale: number;
  totalHeight: number;
  hipW: number;
  yCrotch: number;
  yKnee: number;
  yAnkle: number;
  thighVolume: number;
  footLength: number;
  footWidth: number;
  handFoot: HandFootPoseParams;
  articulatedToes: boolean;
}): { meta: FootMeta; toeCount: number } {
  const {
    cage,
    rawLoop0,
    side,
    sexBlend,
    muscularity,
    bodyFat,
    heightScale: sH,
    totalHeight: H,
    hipW,
    yCrotch,
    yKnee,
    yAnkle,
    thighVolume,
    footLength,
    footWidth,
    handFoot,
    articulatedToes,
  } = args;

  const legXTop = side * hipW * 0.455;
  const legXKnee = side * hipW * 0.455;
  const legXAnkle = side * hipW * 0.445;
  const thR = Math.min(
    hipW * 0.47,
    (0.075 + 0.012 * muscularity + 0.016 * bodyFat + 0.011 * (thighVolume - 0.5) + 0.006 * sexBlend) * sH
  );
  const cfR = (0.047 + 0.010 * muscularity + 0.010 * bodyFat - 0.003 * sexBlend) * sH;

  // Fixed deterministic topological alignment matching canonical (front=+Z, lateral=side*+X)
  // Verified analytically on raw leg loops: side=+1 needs reverse+shift 7, side=-1 needs shift 2.
  const loop0 = side === 1 ? rotateLoopFixed([...rawLoop0].reverse(), 7) : rotateLoopFixed(rawLoop0, 2);
  const dirSign = side === 1 ? 1 : -1;

  const legSpecs: Array<[number, number, number, number, number, number]> = [
    [yCrotch - 0.040 * sH, legXTop, 0.001, thR * 1.08, thR * 1.08, 9],
    [yCrotch - 0.125 * sH, legXTop * 0.99, 0.008, thR * 1.01, thR * 1.02, 9],
    [yCrotch - 0.220 * sH, legXKnee * 1.00, 0.010, thR * 0.86, thR * 0.89, 9],
    [yKnee + 0.038 * sH, legXKnee, 0.009, thR * 0.72, thR * 0.74, 10],
    [yKnee, legXKnee, 0.006, thR * 0.67, thR * 0.71, 10],
    [yKnee - 0.045 * sH, legXKnee, -0.004, cfR * 0.95, cfR * 0.97, 10],
    [yKnee - 0.125 * sH, legXAnkle * 1.01, -0.016, cfR * 1.05, cfR * 1.10, 10],
    [yKnee - 0.215 * sH, legXAnkle, -0.016, cfR * 0.85, cfR * 0.91, 10],
    [yAnkle + 0.052 * sH, legXAnkle, -0.010, cfR * 0.65, cfR * 0.71, 11],
    [yAnkle, legXAnkle, -0.008, cfR * 0.63, cfR * 0.71, 11],
  ];

  let prevLoop = loop0;
  for (let r = 0; r < legSpecs.length; r++) {
    const [ry, cx, cz, rx, rz, regionId] = legSpecs[r];
    const nextLoop: number[] = [];
    for (let k = 0; k < 20; k++) {
      const ang = (k / 20) * Math.PI * 2;
      let vx = cx + dirSign * Math.sin(ang) * rx;
      let vz = cz + Math.cos(ang) * rz;
      let vy = ry;
      // Softly round outer hip-to-thigh silhouette & align inner thigh smoothly to perineal U-arch
      if (r === 0 || r === 1) {
        const latProj = dirSign * Math.sin(ang) * side;
        if (latProj < -0.35) {
          vx *= r === 0 ? 0.94 : 0.96;
          if (r === 0) vy += 0.004 * (-latProj - 0.35) * sH;
        } else if (latProj > 0.35 && r === 0) {
          vx += side * 0.006 * (latProj - 0.35) * sH;
        }
      }
      if (r === legSpecs.length - 1) {
        const latProj = dirSign * Math.sin(ang) * side;
        if (latProj > 0.7) {
          vx += side * 0.005 * sH;
          vz -= 0.004 * sH;
          vy -= 0.004 * sH;
        }
        if (latProj < -0.7) {
          vx -= side * 0.005 * sH;
          vy += 0.004 * sH;
        }
      }
      const innerMinX = (r === 0 ? 0.0095 : r === 1 ? 0.0075 : 0.005) * sH;
      if (side === 1 && vx < innerMinX) vx = innerMinX;
      if (side === -1 && vx > -innerMinX) vx = -innerMinX;
      nextLoop.push(
        cage.addVertex(vx, vy, vz, regionId, 0, [side === 1 ? 0.62 : 0.38, 0.42 - r * 0.04])
      );
    }
    for (let k = 0; k < 20; k++) {
      cage.addQuad(prevLoop[k], prevLoop[(k + 1) % 20], nextLoop[(k + 1) % 20], nextLoop[k]);
    }
    prevLoop = nextLoop;
  }

  // 90-degree rounded calcaneal heel transitioning into v31.12 sculpted foot frame
  const footZOrigin = -0.008 - 0.004 * sH;
  const footTr = createFootSdfTransform({
    ankleXAbs: Math.abs(legXAnkle),
    footZOrigin,
    footLength,
    footWidth,
    totalHeight: H,
    yAnkleWorld: yAnkle,
    handFoot,
  });

  const heelRings: number[][] = [prevLoop];
  // Foot-local heel specs aligned to v31.12 dHeel ellipsoid with smooth talar instep ramp
  const heelSpecs = [
    { fpy: -0.017, rx: 0.0278, cz: -0.002, zFront: 0.044, zBack: 0.036 },
    { fpy: -0.042, rx: 0.0268, cz: -0.013, zFront: 0.044, zBack: 0.039 },
    { fpy: -0.062, rx: 0.0246, cz: -0.016, zFront: 0.040, zBack: 0.034 },
    { fpy: V31_FOOT_FLOOR_Y, rx: 0.0205, cz: -0.016, zFront: 0.032, zBack: 0.026 },
  ];
  const [, , heelBackZ] = footLocalToWorld(-0.002, -0.050, V31_FOOT_HEEL_BACK_Z, side, footTr);

  for (let hr = 0; hr < heelSpecs.length; hr++) {
    const hs = heelSpecs[hr];
    const nextH: number[] = [];
    for (let k = 0; k < 20; k++) {
      const ang = (k / 20) * Math.PI * 2;
      const s = Math.sin(ang);
      const c = Math.cos(ang);
      // Slight medial-to-lateral calcaneal offset + rounded posterior Achilles curve
      const fpx = -0.001 + s * hs.rx;
      const fpz = hs.cz + (c >= 0 ? c * hs.zFront : c * hs.zBack);
      const [wx, wy, wz] = footLocalToWorld(fpx, hs.fpy, fpz, side, footTr);
      nextH.push(
        cage.addVertex(
          wx,
          hr === heelSpecs.length - 1 ? 0.0 : wy,
          wz,
          11,
          SUBTAG_HEEL_RING,
          [side === 1 ? 0.62 : 0.38, 0.02]
        )
      );
    }
    heelRings.push(nextH);
  }
  cage.addHighlightLoop(side === 1 ? 'heel_ring_L' : 'heel_ring_R', '#d4af37', heelRings[2]);

  const portalCols = new Set([17, 18, 19, 0, 1, 2]);
  for (let r = 0; r < 4; r++) {
    for (let k = 0; k < 20; k++) {
      if (portalCols.has(k)) continue;
      cage.addQuad(
        heelRings[r][k],
        heelRings[r][(k + 1) % 20],
        heelRings[r + 1][(k + 1) % 20],
        heelRings[r + 1][k]
      );
    }
  }

  // Grounded calcaneus heel sole cap (6×4 pure quads)
  const HBot: number[][] = Array.from({ length: 7 }, () => new Array(5).fill(-1));
  const h4 = heelRings[4];
  for (let ix = 0; ix <= 6; ix++) HBot[ix][4] = h4[(17 + ix) % 20];
  for (let iz = 1; iz <= 4; iz++) HBot[6][4 - iz] = h4[(3 + iz) % 20];
  for (let ix = 1; ix <= 6; ix++) HBot[6 - ix][0] = h4[(7 + ix) % 20];
  for (let iz = 1; iz <= 3; iz++) HBot[0][iz] = h4[(13 + iz) % 20];
  for (let ix = 1; ix <= 5; ix++) {
    for (let iz = 1; iz <= 3; iz++) {
      const u = ix / 6;
      const v = iz / 4;
      const p0 = cage.getPosition(HBot[ix][0]);
      const p4 = cage.getPosition(HBot[ix][4]);
      const pl = cage.getPosition(HBot[0][iz]);
      const pr = cage.getPosition(HBot[6][iz]);
      const px = (p0.x * (1 - v) + p4.x * v + pl.x * (1 - u) + pr.x * u) * 0.5;
      const pz = (p0.z * (1 - v) + p4.z * v + pl.z * (1 - u) + pr.z * u) * 0.5;
      HBot[ix][iz] = cage.addVertex(px, 0.0, pz, 11, SUBTAG_HEEL_RING, [side === 1 ? 0.62 : 0.38, 0.0]);
    }
  }
  for (let ix = 0; ix < 6; ix++) {
    for (let iz = 0; iz < 4; iz++) {
      cage.addQuad(HBot[ix][iz], HBot[ix + 1][iz], HBot[ix + 1][iz + 1], HBot[ix][iz + 1]);
    }
  }

  const portalLoop = rectBoundaryLoop(heelRings, 0, 4, 17, 23, 20);
  const toeOut = side * FOOT_YAW_V31;
  const fDirX = Math.sin(toeOut);
  const fDirZ = Math.cos(toeOut);
  const fLatX = Math.cos(toeOut);
  const fLatZ = -Math.sin(toeOut);

  // Smooth rounded midfoot loop positioned directly in v31.12 foot-local coordinates
  const sampleRoundedFootPoint = (
    uLat: number,
    uVert: number,
    fpz: number,
    medEdgeX: number,
    latEdgeX: number,
    topScale = 1.0,
    instepLift = 0.0
  ): [number, number, number] => {
    const tLat = (uLat + 1) * 0.5; // 0 = medial (hallux), 1 = lateral (5th toe)
    const cx = 0.5 * (medEdgeX + latEdgeX);
    const halfW = 0.5 * (latEdgeX - medEdgeX);
    // Gentle superellipse fillet rounds boxy vertical side walls toward dorsum & sole
    const vc = uVert * 2 - 1; // -1 sole .. +1 dorsum
    const sideRound = 0.88 + 0.12 * Math.sqrt(Math.max(0, 1 - vc * vc * 0.82));
    const fpx = cx + (tLat * 2 - 1) * halfW * sideRound;
    const yBotBase = footPlantarYV31(fpx, fpz);
    const archCrown = 1 - (tLat * 2 - 1) * (tLat * 2 - 1) * 0.35;
    const yTopBase = footDorsalYV31(fpx, fpz) * topScale + (1 - topScale) * V31_FOOT_FLOOR_Y + instepLift * archCrown;
    // Slight dome curvature across corners so edges blend smoothly into SDF
    const cornerTuck = Math.abs(uLat) > 0.92 && (uVert > 0.85 || uVert < 0.15) ? 0.0022 : 0;
    const fpy = Math.max(
      V31_FOOT_FLOOR_Y,
      yBotBase + (yTopBase - yBotBase) * uVert + (uVert > 0.5 ? -cornerTuck : cornerTuck * 0.45)
    );
    return footLocalToWorld(fpx, fpy, fpz, side, footTr);
  };

  // 4 midfoot rings bridging rounded talar instep -> oblique proximal metatarsal ball (fpz = 0.036 -> 0.090)
  const midfootSpecs = [
    { fpz: 0.036, medX: -0.0255, latX: 0.0315, topScale: 1.00, instepLift: 0.022 },
    { fpz: 0.056, medX: -0.0268, latX: 0.0368, topScale: 1.00, instepLift: 0.009 },
    { fpz: 0.075, medX: -0.0300, latX: 0.0385, topScale: 1.00, instepLift: 0.002 },
    { fpz: 0.090, medX: -0.0338, latX: 0.0400, topScale: 0.98, instepLift: 0.000 },
  ];

  let fPrev = portalLoop;
  for (let m = 0; m < midfootSpecs.length; m++) {
    const sp = midfootSpecs[m];
    const fNext: number[] = [];
    for (let k = 0; k < 20; k++) {
      let uLat = 0;
      let uVert = 0;
      if (k <= 6) {
        uLat = -1 + (2 * k) / 6;
        uVert = 1.0;
      } else if (k <= 10) {
        uLat = 1.0;
        uVert = 1.0 - (k - 6) / 4;
      } else if (k <= 16) {
        uLat = 1 - (2 * (k - 10)) / 6;
        uVert = 0.0;
      } else {
        uLat = -1.0;
        uVert = (k - 16) / 4;
      }
      // Subtle oblique sweep forward on medial side, back on lateral 5th metatarsal
      const tLat = (uLat + 1) * 0.5;
      const zOblique = sp.fpz + (m >= 2 ? (0.5 - tLat) * 0.008 * (m - 1) : 0);
      const [wx, wy, wz] = sampleRoundedFootPoint(uLat, uVert, zOblique, sp.medX, sp.latX, sp.topScale, sp.instepLift);
      fNext.push(cage.addVertex(wx, wy, wz, 11, 0, [side === 1 ? 0.62 : 0.38, 0.01]));
    }
    for (let k = 0; k < 20; k++) {
      cage.addQuad(fPrev[k], fPrev[(k + 1) % 20], fNext[(k + 1) % 20], fNext[k]);
    }
    fPrev = fNext;
  }

  let toeCount = 0;
  let halluxPos: Vec3 = (() => {
    const [wx, wy, wz] = footLocalToWorld(-0.0275, -0.0685, 0.172, side, footTr);
    return { x: wx, y: wy, z: wz };
  })();

  if (!articulatedToes) {
    // Simplified obliquely rounded forefoot cap for npc-low (preserves heel + ball ground contact)
    const tipRings = [
      { fpz: 0.122, medX: -0.036, latX: 0.040, topScale: 0.90 },
      { fpz: 0.148, medX: -0.028, latX: 0.026, topScale: 0.72 },
    ];
    for (const tr of tipRings) {
      const fNext: number[] = [];
      for (let k = 0; k < 20; k++) {
        let uLat = 0;
        let uVert = 0;
        if (k <= 6) {
          uLat = -1 + (2 * k) / 6;
          uVert = 1.0;
        } else if (k <= 10) {
          uLat = 1.0;
          uVert = 1.0 - (k - 6) / 4;
        } else if (k <= 16) {
          uLat = 1 - (2 * (k - 10)) / 6;
          uVert = 0.0;
        } else {
          uLat = -1.0;
          uVert = (k - 16) / 4;
        }
        const tLat = (uLat + 1) * 0.5;
        const zObl = tr.fpz + (0.5 - tLat) * 0.020;
        const [wx, wy, wz] = sampleRoundedFootPoint(uLat, uVert, zObl, tr.medX, tr.latX, tr.topScale);
        fNext.push(
          cage.addVertex(wx, wy, wz, 11, SUBTAG_FOOT_DIGIT, [side === 1 ? 0.62 : 0.38, 0.0])
        );
      }
      for (let k = 0; k < 20; k++) {
        cage.addQuad(fPrev[k], fPrev[(k + 1) % 20], fNext[(k + 1) % 20], fNext[k]);
      }
      fPrev = fNext;
    }
    const [tcx, tcy, tcz] = footLocalToWorld(-0.008, -0.068, 0.165, side, footTr);
    const tipCenter = cage.addVertex(tcx, tcy, tcz, 11, SUBTAG_FOOT_DIGIT, [side === 1 ? 0.62 : 0.38, 0.0]);
    for (let k = 0; k < 20; k += 2) {
      cage.addQuad(fPrev[k], fPrev[(k + 1) % 20], fPrev[(k + 2) % 20], tipCenter);
    }
    halluxPos = { x: tcx, y: tcy, z: tcz };
  } else {
    const stepUpRing = (
      inLoop: number[],
      stepEdgesSet: Set<number>,
      fpzBase: number,
      medX: number,
      latX: number,
      obliqueSlope: number,
      topScale: number
    ): number[] => {
      const nIn = inLoop.length;
      const nOut = nIn + stepEdgesSet.size * 2;
      const outLoop: number[] = [];
      const sideE = 4;
      const topE = (nOut - 2 * sideE) / 2;
      for (let k = 0; k < nOut; k++) {
        let uLat = 0;
        let uVert = 0;
        if (k <= topE) {
          uLat = -1 + (2 * k) / topE;
          uVert = 1.0;
        } else if (k <= topE + sideE) {
          uLat = 1.0;
          uVert = 1.0 - (k - topE) / sideE;
        } else if (k <= 2 * topE + sideE) {
          uLat = 1 - (2 * (k - topE - sideE)) / topE;
          uVert = 0.0;
        } else {
          uLat = -1.0;
          uVert = (k - 2 * topE - sideE) / sideE;
        }
        const tLat = (uLat + 1) * 0.5;
        const fpz = fpzBase + (0.5 - tLat) * obliqueSlope;
        const [wx, wy, wz] = sampleRoundedFootPoint(uLat, uVert, fpz, medX, latX, topScale);
        outLoop.push(cage.addVertex(wx, wy, wz, 11, 0, [side === 1 ? 0.62 : 0.38, 0.01]));
      }
      let cOut = 0;
      for (let k = 0; k < nIn; k++) {
        const u = inLoop[k];
        const v = inLoop[(k + 1) % nIn];
        if (!stepEdgesSet.has(k)) {
          cage.addQuad(u, v, outLoop[(cOut + 1) % nOut], outLoop[cOut % nOut]);
          cOut += 1;
        } else {
          const u2 = outLoop[cOut % nOut];
          const m1 = outLoop[(cOut + 1) % nOut];
          const m2 = outLoop[(cOut + 2) % nOut];
          const v2 = outLoop[(cOut + 3) % nOut];
          const pu = cage.getPosition(u);
          const pm1 = cage.getPosition(m1);
          const pv = cage.getPosition(v);
          const pm2 = cage.getPosition(m2);
          const dxuv = pv.x - pu.x;
          const dyuv = pv.y - pu.y;
          const dzuv = pv.z - pu.z;
          const p1 = cage.addVertex(
            pu.x * 0.5 + pm1.x * 0.5 + dxuv * 0.08,
            pu.y * 0.5 + pm1.y * 0.5 + dyuv * 0.08,
            pu.z * 0.5 + pm1.z * 0.5 + dzuv * 0.08,
            11,
            0,
            [side === 1 ? 0.62 : 0.38, 0.01]
          );
          const p2 = cage.addVertex(
            pv.x * 0.5 + pm2.x * 0.5 - dxuv * 0.08,
            pv.y * 0.5 + pm2.y * 0.5 - dyuv * 0.08,
            pv.z * 0.5 + pm2.z * 0.5 - dzuv * 0.08,
            11,
            0,
            [side === 1 ? 0.62 : 0.38, 0.01]
          );
          cage.addQuad(u, v, p2, p1);
          cage.addQuad(u, p1, m1, u2);
          cage.addQuad(p1, p2, m2, m1);
          cage.addQuad(p2, v, v2, m2);
          cOut += 3;
        }
      }
      return outLoop;
    };

    // Keep f28 & f32 cleanly behind the continuous oblique metatarsal ball curve (no foldback!)
    const f28 = stepUpRing(fPrev, new Set([1, 4, 11, 14]), 0.100, -0.0365, 0.0415, 0.015, 0.96);
    const f32 = stepUpRing(f28, new Set([5, 19]), 0.112, -0.0378, 0.0428, 0.020, 0.94);

    const FG: number[][] = Array.from({ length: 15 }, () => new Array(3).fill(-1));
    for (let c = 0; c <= 14; c++) FG[c][0] = f32[c];
    FG[14][1] = f32[15];
    for (let c = 0; c <= 14; c++) FG[14 - c][2] = f32[16 + c];
    FG[0][1] = f32[31];

    // Pure continuous oblique ball edge Z (eliminates stepped cliff between toes 3 & 4
    // so interdigital webs transition smoothly into the metatarsal ball with zero foldback)
    const smoothBallZ = (fpx: number): number => {
      return 0.1292 - 0.27 * Math.max(0, fpx + 0.024);
    };

    for (let t = 0; t < 5; t++) {
      const x0 = TOE_BASE_X_V31[t * 2];
      const x1 = TOE_BASE_X_V31[t * 2 + 1];
      const z0 = smoothBallZ(x0);
      const z1 = smoothBallZ(x1);
      const yTop0 = TOE_TOP_Y_V31[t * 2];
      const yTop1 = TOE_TOP_Y_V31[t * 2 + 1];
      const cs = t * 3;

      for (let sub = 0; sub < 3; sub++) {
        const u = sub * 0.5;
        const c = cs + sub;
        const fpx = x0 + (x1 - x0) * u;
        const fpz = z0 + (z1 - z0) * u;
        const archBump = sub === 1 ? 0.0012 : 0;
        const yTop = yTop0 + (yTop1 - yTop0) * u + archBump;
        const yBot = -0.0766;
        const yMid = 0.5 * (yTop + yBot);

        const [tx, ty, tz] = footLocalToWorld(fpx, yTop, fpz, side, footTr);
        const [bx, by, bz] = footLocalToWorld(fpx, yBot, fpz, side, footTr);
        cage.setPosition(FG[c][0], tx, ty, tz);
        cage.setPosition(FG[c][2], bx, by, bz);

        if (c === 0 || c === 14) {
          const [mx, my, mz] = footLocalToWorld(
            fpx + (c === 0 ? -0.0008 : 0.0008),
            yMid,
            fpz + 0.0006,
            side,
            footTr
          );
          cage.setPosition(FG[c][1], mx, my, mz);
        } else {
          const [mx, my, mz] = footLocalToWorld(fpx, yMid, fpz + 0.0008, side, footTr);
          FG[c][1] = cage.addVertex(
            mx,
            my,
            mz,
            11,
            SUBTAG_FOOT_DIGIT,
            [side === 1 ? 0.62 : 0.38, 0.0]
          );
        }
      }
    }

    // Softly pillowed interdigital web saddles (eliminates razor pinch folds)
    const toeWebCols = new Set([2, 5, 8, 11]);
    for (const wc of toeWebCols) {
      for (const ce of [wc, wc + 1]) {
        const mv = FG[ce][1];
        const mp = cage.getPosition(mv);
        cage.setPosition(
          mv,
          mp.x + fDirX * 0.0006 * footTr.scaleZ,
          mp.y,
          mp.z + fDirZ * 0.0006 * footTr.scaleZ
        );
      }
    }
    for (let c = 0; c < 14; c++) {
      if (!toeWebCols.has(c)) continue;
      for (let r = 0; r < 2; r++) {
        cage.addQuad(FG[c][r], FG[c + 1][r], FG[c + 1][r + 1], FG[c][r + 1]);
      }
    }

    // 5 articulated toes matching v31.12 TOE_SPEC (including enlarged, swept-back 5th toe)
    const toeStarts = [0, 3, 6, 9, 12];
    const tCurlAmt = (handFoot.toeCurl - 0.12) * 0.28;

    for (let t = 0; t < 5; t++) {
      const sSpec = TOE_SPEC_V31[t];
      const cs = toeStarts[t];
      const rawTLoop = [
        FG[cs][0],
        FG[cs + 1][0],
        FG[cs + 2][0],
        FG[cs + 2][1],
        FG[cs + 2][2],
        FG[cs + 1][2],
        FG[cs][2],
        FG[cs][1],
      ];
      const tLoop = side === 1
        ? rotateLoopFixed([...rawTLoop].reverse(), 2)
        : rotateLoopFixed(rawTLoop, 5);

      const spreadYaw = (handFoot.toeSpread - 0.35) * 0.32 * sSpec.spreadFactor;
      const toeYaw = sSpec.yaw + spreadYaw;
      // Exact forward direction in foot-local space (inverse of evalToeLocal rotation)
      const dfpx = Math.sin(toeYaw) * footTr.scaleX;
      const dfpz = Math.cos(toeYaw) * footTr.scaleZ;
      // Exact transform into world frame (matches footLocalToWorld)
      const wDirX = side * (Math.cos(FOOT_YAW_V31) * dfpx + Math.sin(FOOT_YAW_V31) * dfpz);
      const wDirZ = -Math.sin(FOOT_YAW_V31) * dfpx + Math.cos(FOOT_YAW_V31) * dfpz;
      const wDirLen = Math.hypot(wDirX, wDirZ) || 1;

      const tLenWorld = sSpec.tLen * footTr.scaleZ;
      const tRadWorld = 0.5 * (sSpec.rX * footTr.scaleX + sSpec.rY * footTr.scaleY);
      const rLatRatio = (sSpec.rX * footTr.scaleX) / Math.max(1e-5, sSpec.rY * footTr.scaleY);
      const pipArch = t > 0 ? 0.09 : 0.0;

      const vStart = cage.vertexCount;
      const tip = extrudeOctagonalDigit(
        cage,
        tLoop,
        [wDirX / wDirLen, 0.0, wDirZ / wDirLen],
        [fLatX, 0, fLatZ],
        tLenWorld,
        tRadWorld,
        [
          { frac: 0.24, rD: 0.96, rL: 0.96 * rLatRatio, curl: -pipArch * 0.45 + tCurlAmt * 0.16, groundClamp: true },
          { frac: 0.24, rD: 0.90, rL: 0.89 * rLatRatio, curl:  pipArch * 0.12 + tCurlAmt * 0.28, volarPad: true, groundClamp: true },
          { frac: 0.22, rD: 0.86, rL: 0.93 * rLatRatio, curl:  pipArch * 0.35 + tCurlAmt * 0.24, nailFlat: true, volarPad: true, groundClamp: true },
          { frac: 0.18, rD: 0.72, rL: 0.84 * rLatRatio, curl:  0.03 + tCurlAmt * 0.12, nailFlat: true, groundClamp: true },
          { frac: 0.12, rD: 0.50, rL: 0.58 * rLatRatio, curl:  0.0, nailFlat: true, groundClamp: true },
        ],
        11,
        SUBTAG_FOOT_DIGIT,
        1.04
      );
      // Tag extruded toe rings with isolated per-toe sculpt lock (15..19) while keeping web base as foot (20)
      for (let vi = vStart; vi < cage.vertexCount; vi++) {
        cage.setSculptLock(vi, SCULPT_LOCK_TOE_BASE + t);
      }
      if (t === 0) halluxPos = tip;
      toeCount++;
    }
  }

  const [fcx, fcy, fcz] = footLocalToWorld(0.002, -0.048, 0.062, side, footTr);
  return {
    meta: {
      side,
      kneePos: { x: legXKnee, y: yKnee, z: 0.006 },
      anklePos: { x: legXAnkle, y: yAnkle, z: -0.008 },
      footCenter: { x: fcx, y: fcy, z: fcz },
      heelBackZ,
      halluxPos,
      archLiftCm: 1.4,
      sdfTransform: footTr,
    },
    toeCount,
  };
}
