import {
  buildMonotoneSpline,
  clamp,
  hexToLinearRgb,
  smoothstep,
} from '../../geometry/math';
import {
  QuadControlCage,
  QuadMeshData,
  rectBoundaryLoop,
  triangulateQuadMesh,
} from '../../geometry/quadMesh';
import { catmullClarkSubdivide } from '../../geometry/subdivision';
import { auditQuadTopology, QuadTopologyAudit, repairQuadTopology } from '../../geometry/topologyRepair';
import { validateMesh } from '../../geometry/validation';
import {
  AnatomicalLandmark,
  GenerationResult,
  LodProfileId,
} from '../../types';
import { BODY_PRESETS, FullBodyParams, sanitizeFullBodyParams } from '../presets';
import { buildConcentricChest, ChestBuildMetrics } from './chestSculpt';
import {
  buildArmAndHand,
  buildLegAndHeelFoot,
  buildPerinealBridge,
  ArmMeta,
} from './handsFeet';
import { applyFootSdfFit, FootSdfTransform } from './footSculptSdf';
import {
  buildCleanPinnaEar,
  buildIntegratedNose,
  buildNeckAndHeadRingSpecs,
  buildWatertightMouthBag,
} from './headFaceEars';
import { sculptQuadNoseToRefSdf } from './noseEarSculptSdf';
import {
  createDefaultQuadAnatomyControls,
  QuadAnatomyControls,
  sanitizeQuadAnatomyControls,
  SUBTAG_CHEST_APEX,
  SUBTAG_CHEST_LOOP0,
  SUBTAG_EAR_RING_BASE,
  SUBTAG_EYE_SCLERA,
  SUBTAG_EYELID_RIM,
  SUBTAG_LIP_SEAM,
  SUBTAG_NOSE,
  SUBTAG_ORAL_BAG,
} from './params';
import {
  applyPreSubdSdfFit,
  applyV21SdfSculpt,
  assignSculptLockIds,
} from './v21SdfSculpt';
import {
  applyRealisticSmoothFaceNormals,
  checkTempleNormals,
  FaceValidationReport,
  HeadFrameMetrics,
  measureHeadFrame,
} from './faceLab';

export type QuadLodProfileId = LodProfileId | 'sculpting-preview';

export interface QuadBodyGenerationParams extends Omit<Partial<FullBodyParams>, 'lodProfile'> {
  lodProfile?: QuadLodProfileId | 'custom';
  quadControls?: Partial<QuadAnatomyControls>;
  /** Override Catmull-Clark subdivision levels (defaults derived from lodProfile). */
  subdivisionLevels?: number;
  /** Optional explicit sex blend override [0 = male, 1 = female]. */
  sexBlend?: number;
}

export interface QuadBodyGenerationResult extends GenerationResult {
  engineVersion: 'm04.2-quad';
  quadMesh: QuadMeshData;
  quadWirePositions: Float32Array;
  quadAudit: QuadTopologyAudit;
  preRepairUnusedVertices: number;
  repairedFlippedQuads: number;
  subdivisionLevels: number;
  fingerCount: number;
  toeCount: number;
  chestMetrics: ChestBuildMetrics;
  earMetrics: { helixX: number; conchaX: number };
  noseMetrics: { tipZ: number; wingWidth: number };
  weaponGripL: [number, number, number];
  weaponGripR: [number, number, number];
  muscleMask: Float32Array;
  v21Metrics?: {
    enabled: boolean;
    bakeMs: number;
    projectedVertexCount: number;
    meanResidualError: number;
    maxSymErrMm?: number;
  };
  faceValidation?: FaceValidationReport;
  faceFrame?: HeadFrameMetrics;
}

const LOD_SUBDIV_LEVELS: Record<QuadLodProfileId, number> = {
  'npc-low': 0,
  'player-medium': 0,
  'hero-high': 1,
  'sculpting-preview': 2,
};

/**
 * Generates a dedicated low-density (~2,600–3,200 tris) watertight pure-quad
 * humanoid mesh for `npc-low` instead of using the heavy hero cage at level 0.
 */
function buildNpcLowQuadCage(
  p: FullBodyParams,
  ctrl: QuadAnatomyControls,
  sexBlend: number
): {
  cage: QuadControlCage;
  landmarksRaw: AnatomicalLandmark[];
  chestMetrics: ChestBuildMetrics;
  earMetrics: { helixX: number; conchaX: number };
  noseMetrics: { tipZ: number; wingWidth: number };
  weaponGripL: [number, number, number];
  weaponGripR: [number, number, number];
  fingerCount: number;
  toeCount: number;
  sculptMeta: {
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
    armL: ArmMeta;
    armR: ArmMeta;
  };
} {
  const H = p.totalHeightMetres;
  const sH = H / 1.75;
  const headH = clamp(0.230 * (H / 1.76) * p.headScale, 0.180, 0.300);
  const yAnkle = 0.056 * H;
  const yKnee = 0.270 * H;
  const yCrotch = 0.468 * H;
  const yHip = 0.512 * H;
  const yWaist = 0.612 * H;
  const yRib = 0.658 * H;
  const yBreastLo = 0.664 * H;
  const yBreastHi = 0.752 * H;
  const yAxilla = 0.764 * H;
  const yChin = H - headH;
  const yClav = Math.min(0.812 * H, yChin - 0.057 * H);
  const yNeckBase = Math.min(0.826 * H, yChin - 0.043 * H);
  const yCrown = H;

  const hipW = p.hipWidth * 0.50;
  const shW = Math.max(hipW * 1.05, p.shoulderWidth * 0.50);
  const waistW = p.waistWidth * 0.50;
  const ribW = p.chestWidth * 0.50;
  const neckW = p.neckRadius;
  const headW = headH * (0.376 - 0.015 * sexBlend) * (0.85 + 0.30 * ctrl.craniofacial.headWidth);
  const headD = headH * (0.432 - 0.006 * sexBlend) * (0.86 + 0.28 * ctrl.craniofacial.headDepth);

  const yTrochanter = 0.485 * H;
  const yIliac = 0.538 * H;
  const wYs = [yCrotch, yTrochanter, yIliac, yWaist, yRib, yBreastHi];
  const waistBlend = waistW * (1.0 - 0.05 * sexBlend);
  const splRx = buildMonotoneSpline(wYs, [
    hipW * 0.88,
    hipW * (1.00 + 0.02 * sexBlend),
    hipW * (0.93 + 0.02 * sexBlend),
    waistBlend,
    ribW * (0.96 - 0.02 * sexBlend),
    ribW * 1.02,
  ]);
  const splZf = buildMonotoneSpline(wYs, [
    (0.090 + 0.016 * p.bodyFat) * sH,
    (0.095 + 0.020 * p.bodyFat) * sH,
    (0.092 + 0.024 * p.bodyFat) * sH,
    (0.086 + 0.028 * p.bodyFat) * sH,
    (0.106 + 0.016 * p.bodyFat) * sH,
    (0.114 + 0.014 * p.bodyFat + 0.022 * sexBlend * ctrl.chest.volume) * sH,
  ]);
  const splZb = buildMonotoneSpline(wYs, [
    (0.098 + 0.014 * p.bodyFat) * sH,
    (0.108 + 0.016 * p.bodyFat + 0.018 * ctrl.gluteVolume) * sH,
    (0.098 + 0.015 * p.bodyFat) * sH,
    (0.084 + 0.014 * p.bodyFat) * sH,
    (0.100 + 0.012 * p.bodyFat) * sH,
    (0.108 + 0.012 * p.muscularity) * sH,
  ]);
  const splZc = buildMonotoneSpline(wYs, [-0.005 * sH, -0.007 * sH, 0.002 * sH, 0.014 * sH, 0, -0.014 * sH]);

  const cage = new QuadControlCage(p.skinToneHex);
  const N_RAD = 24;
  const rArm0 = 10; // 4×2 armhole portals (12-vert loops): r=10..14, c=5..7 (L) & c=17..19 (R)

  interface RowSpec { y: number; rx: number; zf: number; zb: number; zc: number; reg: number; }
  const specs: RowSpec[] = [
    { y: yCrotch, rx: splRx(yCrotch), zf: splZf(yCrotch), zb: splZb(yCrotch), zc: splZc(yCrotch), reg: 4 },
    { y: 0.49 * H, rx: splRx(0.49 * H), zf: splZf(0.49 * H), zb: splZb(0.49 * H), zc: splZc(0.49 * H), reg: 4 },
    { y: yHip, rx: splRx(yHip), zf: splZf(yHip), zb: splZb(yHip), zc: splZc(yHip), reg: 4 },
    { y: 0.548 * H, rx: splRx(0.548 * H), zf: splZf(0.548 * H), zb: splZb(0.548 * H), zc: splZc(0.548 * H), reg: 3 },
    { y: 0.582 * H, rx: splRx(0.582 * H), zf: splZf(0.582 * H), zb: splZb(0.582 * H), zc: splZc(0.582 * H), reg: 3 },
    { y: yWaist, rx: splRx(yWaist), zf: splZf(yWaist), zb: splZb(yWaist), zc: splZc(yWaist), reg: 3 },
    { y: 0.636 * H, rx: splRx(0.636 * H), zf: splZf(0.636 * H), zb: splZb(0.636 * H), zc: splZc(0.636 * H), reg: 2 },
    { y: yRib, rx: splRx(yRib), zf: splZf(yRib), zb: splZb(yRib), zc: splZc(yRib), reg: 2 },
    { y: yBreastLo, rx: splRx(yBreastLo), zf: splZf(yBreastLo), zb: splZb(yBreastLo), zc: splZc(yBreastLo), reg: 2 },
    { y: 0.734 * H, rx: ribW * 1.02, zf: (0.114 + 0.014 * p.bodyFat + 0.032 * ctrl.chest.volume * ctrl.chest.projection * (0.45 + 0.55 * sexBlend)) * sH, zb: (0.105 + 0.010 * p.muscularity) * sH, zc: -0.010 * sH, reg: 2 },
    { y: yAxilla, rx: ribW * 1.00 + (shW - ribW) * 0.16, zf: (0.106 + 0.010 * p.bodyFat) * sH, zb: (0.102 + 0.010 * p.bodyFat) * sH, zc: -0.010 * sH, reg: 2 },
    { y: yAxilla + (yClav - yAxilla) * 0.28, rx: ribW * 1.00 + (shW - ribW) * 0.48, zf: (0.100 + 0.010 * p.bodyFat) * sH, zb: (0.097 + 0.010 * p.bodyFat) * sH, zc: -0.010 * sH, reg: 2 },
    { y: yAxilla + (yClav - yAxilla) * 0.56, rx: ribW * 1.00 + (shW - ribW) * 0.78, zf: (0.092 + 0.009 * p.bodyFat) * sH, zb: (0.090 + 0.009 * p.bodyFat) * sH, zc: -0.009 * sH, reg: 2 },
    { y: yAxilla + (yClav - yAxilla) * 0.80, rx: Math.max(shW * 0.93, ribW * 1.00 + 0.036 * sH), zf: (0.082 + 0.008 * p.bodyFat) * sH, zb: (0.082 + 0.008 * p.bodyFat) * sH, zc: -0.009 * sH, reg: 2 },
    { y: yClav, rx: Math.max(neckW * 1.56, ribW * 0.72), zf: (0.068 + 0.006 * p.bodyFat) * sH, zb: (0.072 + 0.006 * p.bodyFat) * sH, zc: -0.008 * sH, reg: 2 },
  ];

  const neckHead = buildNeckAndHeadRingSpecs({
    yNeckBase,
    yChin,
    headH,
    neckW,
    headW: headH * (0.354 - 0.022 * sexBlend),
    headD: headH * (0.440 - 0.016 * sexBlend),
    heightScale: sH,
    jawTaper: p.jawTaper,
    sexBlend,
    craniofacial: ctrl.craniofacial,
    fullDensity: true,
  });
  for (const nh of neckHead) {
    specs.push({ y: nh.y, rx: nh.rx, zf: nh.zf, zb: nh.zb, zc: nh.zc, reg: nh.regionId });
  }

  const trunkGrid: number[][] = [];
  for (let r = 0; r < specs.length; r++) {
    const sp = specs[r];
    const row: number[] = [];
    for (let c = 0; c < N_RAD; c++) {
      const ang = (c / N_RAD) * Math.PI * 2;
      const sn = Math.sin(ang);
      const cs = Math.cos(ang);
      let vx = sn * sp.rx;
      let vz = sp.zc + (cs >= 0 ? cs * sp.zf : cs * sp.zb);
      // Chest contour bump on NPC low (bilateral lobes without heavy concentric rings)
      if ((r === 9 || r === 10) && cs > 0.35) {
        const lobe = Math.exp(-Math.pow((Math.abs(sn) - 0.45) / 0.34, 2));
        const rScale = r === 9 ? 1.0 : 0.65;
        vz += lobe * rScale * (0.016 + 0.030 * ctrl.chest.volume * ctrl.chest.projection * (0.4 + 0.6 * sexBlend)) * sH * cs;
      }
      // Subtle nose bridge bump on NPC low
      if (r === specs.length - 8 && c === 0) {
        vz += (0.016 + 0.012 * ctrl.nose.projection) * sH;
      }
      if (Math.abs(vx) < 1e-12) vx = 0;
      row.push(cage.addVertex(vx, sp.y, vz, sp.reg, 0, [c / N_RAD, sp.y / H]));
    }
    trunkGrid.push(row);
  }

  const R_TOP = specs.length - 1;
  for (let r = 0; r < R_TOP; r++) {
    for (let c = 0; c < N_RAD; c++) {
      const skipArm = r >= rArm0 && r < rArm0 + 4 && ((c >= 5 && c < 7) || (c >= 17 && c < 19));
      if (skipArm) continue;
      const cn = (c + 1) % N_RAD;
      cage.addQuad(trunkGrid[r][c], trunkGrid[r][cn], trunkGrid[r + 1][cn], trunkGrid[r + 1][c]);
    }
  }

  // 6×6 Crown Cap for 24-vert top ring
  const cap: number[][] = Array.from({ length: 7 }, () => new Array(7).fill(-1));
  const topRow = trunkGrid[R_TOP];
  const perim24: Array<[number, number]> = [
    [3, 6], [4, 6], [5, 6], [6, 6], [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0],
    [5, 0], [4, 0], [3, 0], [2, 0], [1, 0], [0, 0], [0, 1], [0, 2], [0, 3], [0, 4],
    [0, 5], [0, 6], [1, 6], [2, 6],
  ];
  for (let i = 0; i < 24; i++) cap[perim24[i][0]][perim24[i][1]] = topRow[i];
  const topSp = specs[R_TOP];
  for (let ix = 1; ix <= 5; ix++) {
    for (let iz = 1; iz <= 5; iz++) {
      const u = (ix - 3) / 3;
      const v = (iz - 3) / 3;
      const rad = Math.min(1, Math.hypot(u, v) * 0.94);
      const dome = Math.sqrt(Math.max(0, 1 - rad * rad));
      const zScale = v >= 0 ? topSp.zf : topSp.zb;
      cap[ix][iz] = cage.addVertex(
        u * topSp.rx * 0.90,
        topSp.y + (yCrown - topSp.y) * dome,
        topSp.zc + v * zScale * 0.90,
        0,
        0,
        [0.5, 0.98]
      );
    }
  }
  for (let ix = 0; ix < 6; ix++) {
    for (let iz = 0; iz < 6; iz++) {
      cage.addQuad(cap[ix][iz + 1], cap[ix + 1][iz + 1], cap[ix + 1][iz], cap[ix][iz]);
    }
  }

  const buildLowArm = (side: 1 | -1): ArmMeta => {
    const c0 = side === 1 ? 5 : 17;
    const rawLoop = rectBoundaryLoop(trunkGrid, rArm0, rArm0 + 4, c0, c0 + 2, N_RAD);
    const L = rawLoop.length; // 12
    let cx0 = 0;
    let cy0 = 0;
    let cz0 = 0;
    for (let k = 0; k < L; k++) {
      const pt = cage.getPosition(rawLoop[k]);
      cx0 += pt.x;
      cy0 += pt.y;
      cz0 += pt.z;
    }
    cx0 /= L;
    cy0 /= L;
    cz0 /= L;
    const aRad = (ctrl.armAbductionDeg * Math.PI) / 180;
    const T: [number, number, number] = [side * Math.sin(aRad), -Math.cos(aRad), 0];
    const e1: [number, number, number] = [side * Math.cos(aRad), Math.sin(aRad), 0];
    const e2: [number, number, number] = [0, 0, 1];
    const rBase = Math.max(0.032 * sH, p.upperArmThickness * 0.43);
    const armLen = p.armLength;

    // Keep exact rectBoundaryLoop cyclic order (guaranteed watertight + 1:1 correspondence!)
    let prev = rawLoop.slice();
    // Socket lies mostly in the (Y, Z) plane; measure each loop vertex angle in (Y, Z)
    const ringAngs = prev.map((vid) => {
      const pt = cage.getPosition(vid);
      return Math.atan2(pt.z - cz0, pt.y - cy0);
    });
    // Determine loop traversal direction (+1 or -1) in (Y, Z) so uniform target matches seamlessly
    let dSum = 0;
    for (let k = 0; k < L; k++) {
      let da = ringAngs[(k + 1) % L] - ringAngs[k];
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      dSum += da;
    }
    const dirSign = dSum >= 0 ? 1 : -1;
    const baseAng0 = ringAngs[0];

    const armSegs: Array<[number, number, number, number, number, number]> = [
      [0.06, rBase * 1.14, rBase * 1.10, -0.002, 5, 0.036 * sH + rBase * 0.55],
      [0.16, rBase * 1.08, rBase * 1.04, -0.004, 5, 0.028 * sH + rBase * 0.50],
      [0.28, rBase * 0.96, rBase * 0.93, -0.007, 6, 0.012 * sH + rBase * 0.25],
      [0.42, rBase * 0.88, rBase * 0.86, -0.010, 6, 0.0],
      [0.53, rBase * 0.80, rBase * 0.80, -0.012, 7, 0.0],
      [0.65, rBase * 0.82, rBase * 0.84, -0.003, 7, 0.0],
      [0.77, rBase * 0.68, rBase * 0.70, 0.006, 7, 0.0],
      [0.88, rBase * 0.52, rBase * 0.60, 0.013, 7, 0.0],
      [0.98, rBase * 0.42, rBase * 0.56, 0.018, 7, 0.0],
      [1.08, rBase * 0.32, rBase * 0.72, 0.024, 8, 0.0],
      [1.18, rBase * 0.24, rBase * 0.66, 0.025, 8, 0.0],
      [1.26, rBase * 0.16, rBase * 0.46, 0.026, 8, 0.0],
    ];
    for (let si = 0; si < armSegs.length; si++) {
      const [t, r1, r2, zC, reg, latOut] = armSegs[si];
      const px = cx0 + side * latOut + T[0] * t * armLen;
      const py = cy0 + T[1] * t * armLen + (si === 0 ? 0.020 * sH : si === 1 ? 0.012 * sH : 0);
      const pz = cz0 + T[2] * t * armLen + zC * sH;
      const blend = Math.min(1, (si + 1) / 3);
      const next: number[] = [];
      for (let k = 0; k < L; k++) {
        const unif = baseAng0 + dirSign * (k / L) * Math.PI * 2;
        let da = unif - ringAngs[k];
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        const ang = ringAngs[k] + da * blend;
        const u1 = Math.cos(ang);
        const u2 = Math.sin(ang);
        next.push(
          cage.addVertex(
            px + e1[0] * u1 * r1 + e2[0] * u2 * r2,
            py + e1[1] * u1 * r1 + e2[1] * u2 * r2,
            pz + e1[2] * u1 * r1 + e2[2] * u2 * r2,
            reg,
            0,
            [side === 1 ? 0.15 : 0.85, 0.7 - t * 0.3]
          )
        );
      }
      for (let k = 0; k < L; k++) {
        cage.addQuad(prev[k], prev[(k + 1) % L], next[(k + 1) % L], next[k]);
      }
      prev = next;
    }
    // Pure-quad fingertip cap using centroid offset along T + e2 spread matched to prev
    const tipX = cx0 + T[0] * 1.30 * armLen;
    const tipY = cy0 + T[1] * 1.30 * armLen;
    const tipZ = cz0 + 0.026 * sH;
    const pA = cage.getPosition(prev[2]);
    const pB = cage.getPosition(prev[8]);
    const midOffX = (pA.x - pB.x) * 0.25;
    const midOffY = (pA.y - pB.y) * 0.25;
    const midOffZ = (pA.z - pB.z) * 0.25;
    const t0 = cage.addVertex(tipX - midOffX, tipY - midOffY, tipZ - midOffZ, 8, 0, [side === 1 ? 0.15 : 0.85, 0.30]);
    const t1 = cage.addVertex(tipX + midOffX, tipY + midOffY, tipZ + midOffZ, 8, 0, [side === 1 ? 0.15 : 0.85, 0.30]);
    cage.addQuad(prev[0], prev[1], prev[2], t0);
    cage.addQuad(prev[2], prev[3], t1, t0);
    cage.addQuad(prev[3], prev[4], prev[5], t1);
    cage.addQuad(prev[5], prev[6], prev[7], t1);
    cage.addQuad(prev[7], prev[8], t0, t1);
    cage.addQuad(prev[8], prev[9], prev[10], t0);
    cage.addQuad(prev[10], prev[11], prev[0], t0);

    return {
      side,
      shoulderPivot: { x: cx0, y: cy0, z: cz0 },
      elbowPos: { x: cx0 + T[0] * armLen * 0.53, y: cy0 + T[1] * armLen * 0.53, z: cz0 - 0.012 * sH },
      wristPos: { x: cx0 + T[0] * armLen * 0.98, y: cy0 + T[1] * armLen * 0.98, z: cz0 + 0.018 * sH },
      handCenter: { x: cx0 + T[0] * armLen * 1.12, y: cy0 + T[1] * armLen * 1.12, z: cz0 + 0.024 * sH },
      weaponGripPos: { x: cx0 + T[0] * armLen * 1.10, y: cy0 + T[1] * armLen * 1.10, z: cz0 + 0.026 * sH },
      T,
      e1,
      e2,
      armLen,
    };
  };

  const armL = buildLowArm(1);
  const armR = buildLowArm(-1);

  // Perineal 2×2 bridge for N_RAD = 24 -> exact 12-vert leg loops
  const bRow = trunkGrid[0];
  const mC = cage.addVertex(0, yCrotch - 0.014 * sH, 0, 4, 0, [0.5, 0.44]);
  const mL = cage.addVertex(0.016 * sH, yCrotch - 0.016 * sH, 0, 4, 0, [0.51, 0.44]);
  const mR = cage.addVertex(-0.016 * sH, yCrotch - 0.016 * sH, 0, 4, 0, [0.49, 0.44]);
  cage.addQuad(bRow[23], bRow[0], mC, mR);
  cage.addQuad(bRow[0], bRow[1], mL, mC);
  cage.addQuad(mR, mC, bRow[12], bRow[13]);
  cage.addQuad(mC, mL, bRow[11], bRow[12]);

  const legLoopL = [bRow[1], bRow[2], bRow[3], bRow[4], bRow[5], bRow[6], bRow[7], bRow[8], bRow[9], bRow[10], bRow[11], mL];
  const legLoopR = [bRow[23], bRow[22], bRow[21], bRow[20], bRow[19], bRow[18], bRow[17], bRow[16], bRow[15], bRow[14], bRow[13], mR];

  const buildLowLeg = (side: 1 | -1, raw: number[]) => {
    const legX = side * hipW * 0.52;
    const thR = p.thighThickness * 0.46;
    const cfR = p.calfThickness * 0.46;
    const L = raw.length; // 12
    const legAngs = raw.map((vid) => {
      const pt = cage.getPosition(vid);
      return Math.atan2(side * (pt.x - legX), pt.z);
    });
    let prev = raw;
    const legRows: Array<[number, number, number, number, number, number]> = [
      [yCrotch - 0.055 * sH, legX, 0.004, thR * 1.03, thR * 1.06, 9],
      [yCrotch - 0.145 * sH, legX, 0.008, thR * 0.94, thR * 0.98, 9],
      [yCrotch - 0.250 * sH, legX, 0.010, thR * 0.80, thR * 0.84, 9],
      [yKnee + 0.045 * sH, legX, 0.012, thR * 0.72, thR * 0.76, 9],
      [yKnee, legX, 0.006, thR * 0.68, thR * 0.72, 10],
      [yKnee - 0.095 * sH, legX, -0.012, cfR * 1.05, cfR * 1.10, 10],
      [yKnee - 0.200 * sH, legX, -0.010, cfR * 0.88, cfR * 0.92, 10],
      [yAnkle + 0.050 * sH, legX, -0.008, cfR * 0.70, cfR * 0.76, 11],
      [yAnkle, legX, -0.008, cfR * 0.64, cfR * 0.72, 11],
      [0.028 * H, legX, -0.002, cfR * 0.64, 0.044 * H, 11],
      [0.014 * H, legX, 0.018 * H, cfR * 0.66, 0.050 * H, 11],
      [0.0, legX, 0.024 * H, cfR * 0.68, 0.055 * H, 11],
    ];
    for (let ri = 0; ri < legRows.length; ri++) {
      const [ry, cx, cz, rx, rz, reg] = legRows[ri];
      const blend = Math.min(1, ri / 2);
      const next: number[] = [];
      for (let k = 0; k < L; k++) {
        const unif = (k / L) * Math.PI * 2;
        let da = unif - legAngs[k];
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        const ang = legAngs[k] + da * blend;
        const vx = cx + side * Math.sin(ang) * rx;
        const vz = cz + Math.cos(ang) * rz;
        next.push(cage.addVertex(vx, ry, vz, reg, 0, [side === 1 ? 0.62 : 0.38, ry / H]));
      }
      for (let k = 0; k < L; k++) {
        cage.addQuad(prev[k], prev[(k + 1) % L], next[(k + 1) % L], next[k]);
      }
      prev = next;
    }
    const s0 = cage.addVertex(legX, 0, 0.006 * H, 11, 0, [side === 1 ? 0.62 : 0.38, 0]);
    const s1 = cage.addVertex(legX, 0, 0.042 * H, 11, 0, [side === 1 ? 0.62 : 0.38, 0]);
    cage.addQuad(prev[0], prev[1], prev[2], s1);
    cage.addQuad(prev[2], prev[3], s0, s1);
    cage.addQuad(prev[3], prev[4], prev[5], s0);
    cage.addQuad(prev[5], prev[6], prev[7], s0);
    cage.addQuad(prev[7], prev[8], s1, s0);
    cage.addQuad(prev[8], prev[9], prev[10], s1);
    cage.addQuad(prev[10], prev[11], prev[0], s1);
  };
  buildLowLeg(1, legLoopL);
  buildLowLeg(-1, legLoopR);

  const landmarksRaw = buildStandard24Landmarks({
    yCrown, yNeckBase, yClav, yBreastLo, yBreastHi, yWaist, yHip, yCrotch, yKnee, yAnkle,
    shW, hipW, headH, armL, armR,
  });

  return {
    cage,
    landmarksRaw,
    chestMetrics: { baseZ: 0.11 * sH, midZ: 0.125 * sH, apexZ: 0.135 * sH, cleavageZ: 0.11 * sH, maxProjectionDelta: 0.025 * sH },
    earMetrics: { helixX: headW, conchaX: headW },
    noseMetrics: { tipZ: headD + 0.02 * sH, wingWidth: 0.028 * sH },
    weaponGripL: [armL.weaponGripPos.x, armL.weaponGripPos.y, armL.weaponGripPos.z],
    weaponGripR: [armR.weaponGripPos.x, armR.weaponGripPos.y, armR.weaponGripPos.z],
    fingerCount: 0,
    toeCount: 0,
    sculptMeta: {
      sH, H, headH, hipW, shW, yCrotch, yHip, yWaist, yRib, yBreastLo, yBreastHi, yAxilla, yClav, yNeckBase, yChin, yKnee, yAnkle, armL, armR,
    },
  };
}

/**
 * Generates RPGForge's canonical 26 structured rig landmarks matching `LANDMARK_SPECS`.
 */
function buildStandard24Landmarks(args: {
  yCrown: number; yNeckBase: number; yClav: number; yBreastLo: number; yBreastHi: number;
  yWaist: number; yHip: number; yCrotch: number; yKnee: number; yAnkle: number;
  shW: number; hipW: number; headH: number; armL: ArmMeta; armR: ArmMeta;
}): AnatomicalLandmark[] {
  const {
    yNeckBase, yClav, yBreastLo, yBreastHi, yWaist, yHip, yKnee, yAnkle,
    shW, hipW, armL, armR, yCrown, headH,
  } = args;
  const chestY = (yBreastLo + yBreastHi) * 0.52;
  const headCenterY = yCrown - headH * 0.5;
  const yChin = yCrown - headH;
  const headScale = headH / 0.230;
  const hipX = hipW * 0.52;
  const ankleX = hipW * 0.50;
  return [
    { id: 'root', label: 'Root', side: 'center', parentId: null, position: [0, 0, 0], radiusHint: 0.02 },
    { id: 'pelvis', label: 'Pelvis', side: 'center', parentId: 'root', position: [0, yHip, 0], radiusHint: 0.032 },
    { id: 'spine', label: 'Spine', side: 'center', parentId: 'pelvis', position: [0, yWaist, 0.008], radiusHint: 0.026 },
    { id: 'chest', label: 'Chest', side: 'center', parentId: 'spine', position: [0, chestY, 0.0], radiusHint: 0.030 },
    { id: 'neck', label: 'Neck', side: 'center', parentId: 'chest', position: [0, yNeckBase, 0.0], radiusHint: 0.022 },
    { id: 'head', label: 'Head', side: 'center', parentId: 'neck', position: [0, headCenterY, 0.015], radiusHint: 0.035 },
    { id: 'lip_upper', label: 'Lip Upper', side: 'center', parentId: 'head', position: [0, yChin + headH * 0.335, 0.056 * headScale], radiusHint: 0.012 },
    { id: 'lip_lower', label: 'Lip Lower', side: 'center', parentId: 'head', position: [0, yChin + headH * 0.420, 0.012 * headScale], radiusHint: 0.016 },
    { id: 'clavicle_L', label: 'Clavicle L', side: 'left', parentId: 'chest', position: [shW * 0.34, yClav - 0.012, 0.022], radiusHint: 0.016 },
    { id: 'clavicle_R', label: 'Clavicle R', side: 'right', parentId: 'chest', position: [-shW * 0.34, yClav - 0.012, 0.022], radiusHint: 0.016 },
    { id: 'shoulder_L', label: 'Shoulder L', side: 'left', parentId: 'clavicle_L', position: [armL.shoulderPivot.x, armL.shoulderPivot.y, armL.shoulderPivot.z], radiusHint: 0.024 },
    { id: 'shoulder_R', label: 'Shoulder R', side: 'right', parentId: 'clavicle_R', position: [armR.shoulderPivot.x, armR.shoulderPivot.y, armR.shoulderPivot.z], radiusHint: 0.024 },
    { id: 'elbow_L', label: 'Elbow L', side: 'left', parentId: 'shoulder_L', position: [armL.elbowPos.x, armL.elbowPos.y, armL.elbowPos.z], radiusHint: 0.018 },
    { id: 'elbow_R', label: 'Elbow R', side: 'right', parentId: 'shoulder_R', position: [armR.elbowPos.x, armR.elbowPos.y, armR.elbowPos.z], radiusHint: 0.018 },
    { id: 'wrist_L', label: 'Wrist L', side: 'left', parentId: 'elbow_L', position: [armL.wristPos.x, armL.wristPos.y, armL.wristPos.z], radiusHint: 0.014 },
    { id: 'wrist_R', label: 'Wrist R', side: 'right', parentId: 'elbow_R', position: [armR.wristPos.x, armR.wristPos.y, armR.wristPos.z], radiusHint: 0.014 },
    { id: 'hand_L', label: 'Hand L', side: 'left', parentId: 'wrist_L', position: [armL.handCenter.x, armL.handCenter.y, armL.handCenter.z], radiusHint: 0.016 },
    { id: 'hand_R', label: 'Hand R', side: 'right', parentId: 'wrist_R', position: [armR.handCenter.x, armR.handCenter.y, armR.handCenter.z], radiusHint: 0.016 },
    { id: 'hip_L', label: 'Hip L', side: 'left', parentId: 'pelvis', position: [hipX, yHip, 0], radiusHint: 0.026 },
    { id: 'hip_R', label: 'Hip R', side: 'right', parentId: 'pelvis', position: [-hipX, yHip, 0], radiusHint: 0.026 },
    { id: 'knee_L', label: 'Knee L', side: 'left', parentId: 'hip_L', position: [hipX, yKnee, 0.008], radiusHint: 0.020 },
    { id: 'knee_R', label: 'Knee R', side: 'right', parentId: 'hip_R', position: [-hipX, yKnee, 0.008], radiusHint: 0.020 },
    { id: 'ankle_L', label: 'Ankle L', side: 'left', parentId: 'knee_L', position: [ankleX, yAnkle, -0.008], radiusHint: 0.016 },
    { id: 'ankle_R', label: 'Ankle R', side: 'right', parentId: 'knee_R', position: [-ankleX, yAnkle, -0.008], radiusHint: 0.016 },
    { id: 'foot_L', label: 'Foot L', side: 'left', parentId: 'ankle_L', position: [ankleX, 0.018, 0.088], radiusHint: 0.018 },
    { id: 'foot_R', label: 'Foot R', side: 'right', parentId: 'ankle_R', position: [-ankleX, 0.018, 0.088], radiusHint: 0.018 },
  ];
}

/**
 * Post-subdivision layered anatomical sculpting (spherical-arc glutes, neck/clavicles,
 * back/scapulae/lats, abdomen/obliques, arms/deltoids, legs/quads/calves/achilles,
 * craniofacial planes) + 2-pass tangential Laplacian smoothing strictly on chest Loop 0.
 */
function applyPostSubdivisionSculpt(
  mesh: QuadMeshData,
  p: FullBodyParams,
  ctrl: QuadAnatomyControls,
  sexBlend: number,
  meta: {
    sH: number; H: number; headH: number; hipW: number; shW: number;
    yCrotch: number; yHip: number; yWaist: number; yRib: number;
    yBreastLo: number; yBreastHi: number; yAxilla: number; yClav: number; yNeckBase: number;
    yChin: number; yKnee: number; yAnkle: number; armL: ArmMeta; armR: ArmMeta;
  }
): Float32Array {
  const ref = p.anatomicalRefinement;
  const v21TorsoDamp = ctrl.v21Sculpt.enabled ? 1.0 - 0.88 * ctrl.v21Sculpt.torsoStrength : 1.0;
  const v21HeadDamp = ctrl.v21Sculpt.enabled ? 1.0 - 0.92 * ctrl.v21Sculpt.headStrength : 1.0;
  const refTorso = ref * v21TorsoDamp;
  const refHead = ref * v21HeadDamp;
  const mus = p.muscularity;
  const fat = p.bodyFat;
  const musDef = mus * (1.0 - 0.72 * fat) * ref;
  const sH = meta.sH;
  const vCount = mesh.positions.length / 3;
  const muscleMask = new Float32Array(vCount);
  const gauss = (d: number, s: number) => Math.exp(-(d * d) / (2 * s * s));
  const pos = mesh.positions;

  for (let i = 0; i < vCount; i++) {
    let x = pos[i * 3];
    let y = pos[i * 3 + 1];
    let z = pos[i * 3 + 2];
    const ax = Math.abs(x);
    const sx = x >= 0 ? 1 : -1;
    let mHeat = 0;
    const reg = mesh.regionIds[i];

    if (ref > 0.005) {
      // 1. Smooth C2 gluteal arch (damped when v21 SDF handles pelvis/glutes)
      if (refTorso > 0.01 && z < -0.015 && y > meta.yCrotch - 0.09 * sH && y < meta.yHip + 0.13 * sH) {
        const gCx = meta.hipW * 0.42;
        const gCy = meta.yHip - (0.008 + 0.012 * sexBlend) * sH;
        const gRx = (0.098 + 0.012 * ctrl.gluteVolume) * sH;
        const gRy = (0.112 + 0.010 * ctrl.gluteVolume) * sH;
        const u = Math.hypot((ax - gCx) / gRx, (y - gCy) / gRy);
        if (u < 1.0) {
          const t2 = Math.max(0, 1 - u * u);
          const dome = t2 * t2 * (3 - 2 * t2);
          const gDepth = (0.010 + 0.014 * ctrl.gluteVolume * (0.65 + 0.45 * sexBlend) + 0.008 * fat) * ref * sH;
          z -= dome * gDepth;
          x += sx * dome * (0.005 + 0.005 * sexBlend) * ref * sH;
          mHeat += dome * 0.42;
        }
        const cleft = gauss(ax, 0.013 * sH) * gauss(y - (meta.yHip - 0.012 * sH), 0.082 * sH) * 0.011 * ref;
        const infra = gauss(y - (meta.yCrotch - 0.010 * sH), 0.018 * sH) * gauss(ax - gCx, 0.068 * sH) * 0.005 * ref;
        const psis = gauss(ax - 0.042 * sH, 0.014 * sH) * gauss(y - (meta.yHip + 0.056 * sH), 0.014 * sH) * 0.004 * ref;
        z += cleft + infra + psis;
      }

      // 2. Neck SCM, clavicles & lateral trapezius slope
      if (y > meta.yClav - 0.06 * sH && y < meta.yChin + 0.02 * sH) {
        if (z > -0.02) {
          const tN = clamp((y - meta.yClav) / Math.max(0.02, meta.yChin - meta.yClav), 0, 1);
          const scm = gauss(ax - (0.015 + 0.044 * tN) * sH, 0.011 * sH) * (0.004 + 0.005 * musDef) * ref;
          const dClav = y - (meta.yClav - 0.004 * sH + Math.sin((ax / (meta.shW + 0.01)) * Math.PI) * 0.008 * sH);
          const clav = gauss(dClav, 0.012 * sH) * gauss(ax - meta.shW * 0.42, meta.shW * 0.36) * (0.005 * (1 - 0.55 * fat)) * ref;
          const notch = gauss(y - (meta.yClav - 0.006 * sH), 0.016 * sH) * gauss(ax, 0.018 * sH) * 0.007 * ref;
          z += scm + clav - notch;
          mHeat += scm * 85;
        }
        // Subtle lateral trapezius poise (keeps clavicle shelf horizontal without raising a medial cone)
        const dTrapY = y - (meta.yClav + (ax / (meta.shW + 0.01)) * 0.006 * sH);
        const trapSlope = gauss(dTrapY, 0.022 * sH) * gauss(ax - meta.shW * 0.48, meta.shW * 0.28) * (0.0018 + 0.0032 * musDef) * ref;
        y += trapSlope * 0.45;
        x += sx * trapSlope * 0.45;
        mHeat += trapSlope * 45;
      }

      // 3. Back: spine, erector spinae, scapulae, lats (feathered smoothly into yClav for a continuous thoracic S-curve)
      if (y > meta.yHip && y < meta.yNeckBase + 0.02 * sH && z < -0.015) {
        const napeFade = smoothstep(meta.yClav + 0.010 * sH, meta.yAxilla - 0.035 * sH, y);
        const spine = gauss(ax, 0.020 * sH) * (0.011 + 0.009 * musDef) * ref * napeFade;
        const erector = gauss(ax - 0.042 * sH, 0.026 * sH) * gauss(y - (meta.yWaist + 0.04 * sH), 0.14 * sH) * (0.005 + 0.011 * musDef) * ref * napeFade;
        const scap = gauss(ax - meta.shW * 0.52, 0.042 * sH) * gauss(y - (meta.yBreastHi - 0.01 * sH), 0.052 * sH) * (0.004 + 0.008 * musDef) * ref * napeFade;
        const lats = gauss(ax - meta.shW * 0.72, 0.045 * sH) * gauss(y - (meta.yBreastLo + 0.03 * sH), 0.095 * sH) * (0.006 + 0.015 * musDef * (1 - 0.4 * sexBlend)) * ref * napeFade;
        z += spine - erector - scap - lats;
        x += sx * lats * 0.80;
        mHeat += (erector + scap + lats) * 65;
      }

      // 4. Abdomen: linea alba, obliques, rectus abdominis, navel
      if (y > meta.yCrotch + 0.02 * sH && y < meta.yRib + 0.02 * sH && z > 0.02 && ax < meta.hipW * 1.05) {
        const linea = gauss(ax, 0.012 * sH) * (0.004 + 0.006 * musDef) * ref;
        const absCol = gauss(ax - 0.034 * sH, 0.022 * sH) * gauss(y - (meta.yWaist + 0.01 * sH), 0.11 * sH);
        const sixPack = absCol * (0.003 + 0.009 * musDef * (0.65 + 0.35 * Math.sin(((y - meta.yWaist) / (0.032 * sH)) * Math.PI))) * (1.0 - 0.48 * sexBlend);
        const oblique = gauss(ax - meta.hipW * 0.78, 0.032 * sH) * gauss(y - (meta.yWaist - 0.03 * sH), 0.065 * sH) * (0.004 + 0.010 * musDef);
        const navel = gauss(ax, 0.011 * sH) * gauss(y - (meta.yWaist - 0.028 * sH), 0.011 * sH) * 0.007 * ref;
        z += sixPack + oblique * 0.5 - linea - navel;
        x += sx * oblique * 0.65 * (1.0 - 0.45 * sexBlend);
        mHeat += (sixPack + oblique) * 75;
      }

      // 5. Arms & deltoids (with v31.12 olecranon, cubital hollow & ulnar styloid relief)
      if (reg === 5 || reg === 6 || reg === 7) {
        const am = sx >= 0 ? meta.armL : meta.armR;
        const dx = x - am.shoulderPivot.x;
        const dy = y - am.shoulderPivot.y;
        const dz = z - am.shoulderPivot.z;
        const tArm = (dx * am.T[0] + dy * am.T[1] + dz * am.T[2]) / am.armLen;
        const l1 = dx * am.e1[0] + dy * am.e1[1] + dz * am.e1[2];
        const l2 = dx * am.e2[0] + dy * am.e2[1] + dz * am.e2[2];
        const antProj = l2 * sx;
        if (tArm > 0.05 && tArm < 0.97) {
          const seamRamp = clamp((tArm - 0.05) / 0.12, 0, 1);
          const seamFade = seamRamp * seamRamp * (3 - 2 * seamRamp);
          const delt = gauss(tArm - 0.16, 0.085) * (0.0035 + 0.0075 * musDef * (1 - 0.35 * sexBlend));
          const biceps = (antProj > 0 ? 1 : 0) * gauss(tArm - 0.34, 0.09) * (0.0028 + 0.0075 * musDef);
          const triceps = (antProj < 0 ? 1 : 0) * gauss(tArm - 0.30, 0.10) * (0.0028 + 0.0070 * musDef);
          const brac = (l1 > 0 ? 1 : 0) * gauss(tArm - 0.63, 0.09) * (0.0025 + 0.0065 * musDef);
          // v31.12 olecranon elbow bone (-Z), cubital fossa (+Z hollow), and ulnar styloid bump at outer wrist
          const olecranon = (antProj < -0.012 * sH ? 1 : 0) * gauss(tArm - 0.535, 0.032) * gauss(l1, 0.018 * sH) * 0.0042 * ref;
          const cubital = (antProj > 0.010 * sH ? 1 : 0) * gauss(tArm - 0.530, 0.036) * gauss(l1, 0.020 * sH) * 0.0026 * ref;
          const ulnarStyloid = (l1 < -0.006 * sH && antProj < 0 ? 1 : 0) * gauss(tArm - 0.945, 0.024) * 0.0028 * ref;
          const rad = Math.hypot(l1, l2) || 1;
          const push = (delt + biceps + triceps + brac + olecranon + ulnarStyloid - cubital) * seamFade;
          x += (am.e1[0] * (l1 / rad) + am.e2[0] * (l2 / rad)) * push;
          y += (am.e1[1] * (l1 / rad) + am.e2[1] * (l2 / rad)) * push;
          z += (am.e1[2] * (l1 / rad) + am.e2[2] * (l2 / rad)) * push;
          mHeat += Math.max(0, push) * 75;
        }
      }

      // 6. Legs: v31.12 quads, VMO teardrop, patella, popliteal hollow, gastroc/soleus, Achilles & malleoli
      if (y > meta.yAnkle + 0.005 * sH && y < meta.yCrotch - 0.01 * sH) {
        const dLegX = ax - meta.hipW * 0.455;
        if (y > meta.yKnee - 0.035 * sH && z > 0.005) {
          const rectus = gauss(dLegX, 0.026 * sH) * gauss(y - (meta.yKnee + 0.17 * sH), 0.10 * sH) * (0.005 + 0.012 * musDef);
          const vlat = gauss(dLegX - 0.042 * sH, 0.028 * sH) * gauss(y - (meta.yKnee + 0.15 * sH), 0.095 * sH) * (0.004 + 0.011 * musDef);
          // v31.12 VMO medial teardrop & rounded patella dome
          const vmo = gauss(dLegX + 0.024 * sH, 0.024 * sH) * gauss(y - (meta.yKnee + 0.056 * sH), 0.048 * sH) * (0.0038 + 0.0065 * musDef) * ref;
          const patella = gauss(dLegX, 0.021 * sH) * gauss(y - (meta.yKnee + 0.008 * sH), 0.024 * sH) * 0.0046 * ref;
          z += rectus + vmo * 0.72 + patella;
          x += sx * (vlat - vmo * 0.55);
          mHeat += (rectus + vlat + vmo) * 70;
        }
        // Popliteal hollow behind knee
        if (z < -0.012 && Math.abs(y - meta.yKnee) < 0.06 * sH) {
          const popHollow = gauss(dLegX, 0.024 * sH) * gauss(y - meta.yKnee, 0.028 * sH) * 0.0038 * ref;
          z += popHollow;
        }
        if (y < meta.yKnee - 0.03 * sH && z < -0.008) {
          const gMed = gauss(dLegX + 0.020 * sH, 0.022 * sH) * gauss(y - (meta.yKnee - 0.130 * sH), 0.058 * sH) * (0.006 + 0.012 * musDef);
          const gLat = gauss(dLegX - 0.022 * sH, 0.022 * sH) * gauss(y - (meta.yKnee - 0.105 * sH), 0.052 * sH) * (0.005 + 0.010 * musDef);
          const soleus = gauss(dLegX, 0.024 * sH) * gauss(y - (meta.yKnee - 0.215 * sH), 0.065 * sH) * (0.003 + 0.005 * musDef) * ref;
          const achilles = gauss(dLegX, 0.009 * sH) * gauss(y - (meta.yAnkle + 0.055 * sH), 0.048 * sH) * 0.0045 * ref;
          // v31.12 retro-malleolar gutters flanking the Achilles tendon
          const medGutter = gauss(dLegX + 0.016 * sH, 0.010 * sH) * gauss(y - (meta.yAnkle + 0.024 * sH), 0.028 * sH) * 0.0024 * ref;
          const latGutter = gauss(dLegX - 0.017 * sH, 0.010 * sH) * gauss(y - (meta.yAnkle + 0.018 * sH), 0.028 * sH) * 0.0024 * ref;
          z -= gMed + gLat + soleus + achilles - (medGutter + latGutter);
          mHeat += (gMed + gLat) * 75;
        }
        // Subtle anterior tibial ridge & asymmetric medial (higher) / lateral (lower) malleoli
        if (y < meta.yKnee - 0.05 * sH && y > meta.yAnkle + 0.006 * sH) {
          if (z > 0.008) {
            const antTib = gauss(dLegX + 0.005 * sH, 0.014 * sH) * gauss(y - (meta.yAnkle + 0.11 * sH), 0.09 * sH) * 0.0022 * ref;
            z += antTib;
          }
          const medMall = gauss(dLegX + 0.024 * sH, 0.011 * sH) * gauss(y - (meta.yAnkle + 0.026 * sH), 0.016 * sH) * gauss(z + 0.006 * sH, 0.014 * sH) * 0.0032 * ref;
          const latMall = gauss(dLegX - 0.024 * sH, 0.011 * sH) * gauss(y - (meta.yAnkle + 0.012 * sH), 0.017 * sH) * gauss(z + 0.015 * sH, 0.014 * sH) * 0.0030 * ref;
          x += sx * (latMall - medMall);
        }
      }

      // 7. Anatomical facial sculpting pass (damped cleanly when v21 C² head SDF is active
      // so legacy facial bumps never double up against v21's exact eyelids, nose, and lips).
      // Exclude only ear portals (10..15) so eyelid (21..22) and lip seam (23) loops receive real relief.
      const stFace = mesh.subTags[i];
      const isEarTag = stFace >= 10 && stFace <= 15;
      if (refHead > 0.01 && y > meta.yChin - 0.015 * sH && z > 0.005 && !isEarTag && stFace !== SUBTAG_ORAL_BAG && stFace !== SUBTAG_NOSE) {
        const yf = (y - meta.yChin) / meta.headH;
        const eyeCx = 0.032 * sH;
        // Aligned directly to actual SUBTAG_EYELID_RIM (~0.525–0.545) and SUBTAG_LIP_SEAM (~0.20–0.215)
        const eyeCy = 0.532 + 0.008 * sexBlend;
        const eyeDx = (ax - eyeCx) / (0.0225 * sH);
        const eyeDy = (yf - eyeCy) / 0.044;
        const eyeDist = Math.hypot(eyeDx, eyeDy);

        // Brow ridge lifted cleanly above enlarged orbital socket (soft curved female arch; defined masculine shelf)
        const browArchY =
          eyeCy +
          0.104 +
          (0.018 * sexBlend) * Math.exp(-Math.pow((ax - eyeCx) / (0.020 * sH), 2));
        const browRidge =
          gauss(yf - browArchY, 0.042) *
          gauss(ax - 0.028 * sH, 0.038 * sH) *
          (0.0032 + 0.0048 * ctrl.craniofacial.browProminence + 0.0032 * (1 - sexBlend)) *
          refHead;

        // Roomy orbital basin tapering smoothly away from the nasal bridge corridor (no step-cliff at loop0)
        const orbitW = (0.0275 + 0.0028 * sexBlend) * sH;
        const orbitH = 0.075 + 0.007 * sexBlend;
        const nasalSideFade = smoothstep(0.0110 * sH, 0.0225 * sH, ax);
        const orbitBottomGate = smoothstep(eyeCy - 0.048, eyeCy - 0.010, yf);
        const orbitCore =
          Math.exp(-Math.pow(Math.abs(ax - eyeCx) / orbitW, 2.25)) *
          Math.exp(-Math.pow(Math.abs(yf - eyeCy) / orbitH, 2.15));
        const medialPocket =
          gauss(ax - (eyeCx - 0.0100 * sH), 0.0090 * sH) *
          gauss(yf - eyeCy, 0.044) *
          0.0072 *
          nasalSideFade *
          orbitBottomGate *
          refHead;
        const orbitSocket =
          orbitCore *
          (0.0105 + 0.0022 * ctrl.craniofacial.browProminence + 0.0016 * (1 - sexBlend)) *
          (0.35 + 0.65 * nasalSideFade * (0.55 + 0.45 * orbitBottomGate)) *
          refHead +
          medialPocket;
        void eyeDist;

        // Subtle outer eyelid rim & supratarsal crease framing the enlarged 3D eye & orbital shell cleanly
        const lidArch = 0.016 * (1.0 - Math.min(1.0, eyeDx * eyeDx));
        const upperLid =
          gauss(yf - (eyeCy + 0.034 + lidArch * 0.85), 0.018) *
          gauss(ax - eyeCx, (0.020 + 0.0022 * sexBlend) * sH) *
          (0.0034 + 0.0010 * sexBlend) *
          refHead;
        const lowerLid =
          gauss(yf - (eyeCy - 0.030 - lidArch * 0.35), 0.018) *
          gauss(ax - eyeCx, (0.019 + 0.0020 * sexBlend) * sH) *
          0.0025 *
          refHead;
        const lidCrease =
          gauss(yf - (eyeCy + 0.056 + lidArch * 0.6), 0.015) *
          gauss(ax - eyeCx, (0.020 + 0.0022 * sexBlend) * sH) *
          0.0032 *
          refHead;

        // Zygomatic cheekbone & continuous organic cheek-to-mandible plane (zero horizontal crease)
        const zygo =
          gauss(yf - (0.430 + 0.018 * sexBlend), 0.074) *
          gauss(ax - 0.048 * sH, 0.024 * sH) *
          (0.0040 + 0.0034 * ctrl.craniofacial.cheekboneWidth + 0.0012 * sexBlend) *
          refHead;
        const cheekHollow =
          gauss(yf - 0.285, 0.075) *
          gauss(ax - 0.048 * sH, 0.021 * sH) *
          (0.0028 * (1 - sexBlend) * (1 - fat) * (1 - 0.55 * ctrl.craniofacial.facialFullness)) *
          refHead;

        // Subtle alar-facial groove transition without artificial cheek gouge
        const alarBoundaryCrease =
          yf > 0.392 && yf < 0.436
            ? gauss(ax - 0.0144 * sH, 0.0030 * sH) * gauss(yf - 0.412, 0.018) * 0.00045 * sH * refHead
            : 0;
        const nlX = 0.0195 * sH + Math.max(0, 0.37 - yf) * 0.075 * sH;
        const nasolabial =
          yf > 0.17 && yf < 0.39
            ? gauss(ax - nlX, 0.0095 * sH) * (0.0015 + 0.0008 * (1 - sexBlend)) * refHead
            : 0;

        // Anatomically proportioned mouth (~1/3 from subnasale to menton, seamY ~0.239 meta yf == 0.248 frame yf)
        const mouthHalfW = (0.0242 - 0.0005 * sexBlend) * sH;
        const tMouthX = Math.min(1, ax / mouthHalfW);
        const mMask = Math.exp(-Math.pow(ax / mouthHalfW, 2.2));
        const seamY =
          0.238 -
          0.0008 * Math.exp(-Math.pow(ax / (0.0042 * sH), 2)) +
          0.0024 * Math.sin(Math.min(1, tMouthX * 1.15) * Math.PI * 0.75) +
          0.0014 * sexBlend * tMouthX * tMouthX;
        const cupidDip = 0.0055 * Math.exp(-Math.pow(ax / (0.0042 * sH), 2));
        const cupidPeaks = 0.0080 * gauss(ax - 0.0064 * sH, 0.0038 * sH);
        const cupidY = seamY + (0.032 - cupidDip + cupidPeaks) * (1.0 - 0.72 * Math.pow(tMouthX, 1.55));

        // Delicate philtrum dimple & subtle converging philtral columns fading smoothly into cutaneous upper lip
        const philSpan = Math.max(0.025, 0.392 - (cupidY + 0.006));
        const philMaskY =
          yf > cupidY + 0.006 && yf < 0.392
            ? Math.sin(((yf - (cupidY + 0.006)) / philSpan) * Math.PI)
            : 0;
        const philT = clamp((yf - 0.29) / 0.09, 0, 1);
        const philColX = (0.0064 - 0.0018 * philT) * sH;
        const philtrumGroove =
          philMaskY > 0
            ? (gauss(ax, 0.0044 * sH) * (0.0012 + 0.0004 * sexBlend) -
                gauss(ax - philColX, 0.0032 * sH) * (0.0008 + 0.0003 * sexBlend)) *
              philMaskY *
              refHead
            : 0;
        const upperSlopeSweep =
          gauss(yf - 0.338, 0.034) *
          Math.exp(-Math.pow(ax / (0.022 * sH), 2)) *
          0.0008 *
          sH *
          refHead;

        // Smooth curved upper lip vermilion + central tubercle + crisp white-roll M-border (guarded above seamY)
        const upperGuard = smoothstep(seamY - 0.001, seamY + 0.015, yf);
        const upperCenterY = seamY + (cupidY - seamY) * 0.56;
        const upperBody =
          gauss(yf - upperCenterY, 0.017 * (1.0 - 0.42 * Math.pow(tMouthX, 1.5))) *
          mMask *
          upperGuard *
          (0.0028 + 0.0022 * sexBlend) *
          refHead;
        const tubercle =
          gauss(yf - (seamY + 0.017), 0.012) *
          gauss(ax, 0.0055 * sH) *
          upperGuard *
          (0.0016 + 0.0005 * sexBlend) *
          refHead;
        const whiteRoll =
          gauss(yf - cupidY, 0.0085) *
          Math.exp(-Math.pow(ax / (mouthHalfW * 0.85), 2.0)) *
          upperGuard *
          (0.0010 + 0.0004 * sexBlend) *
          refHead;
        const upperLip = upperBody + tubercle + whiteRoll;

        const mouthSeam =
          gauss(yf - seamY, 0.0125) *
          Math.exp(-Math.pow(ax / (mouthHalfW * 0.96), 2.4)) *
          (0.0048 + 0.0006 * sexBlend) *
          refHead;

        // Soft bilateral lower lip cushions tapering cleanly into tucked commissure pockets (guarded below seamY)
        const lowerGuard = 1.0 - smoothstep(seamY - 0.015, seamY + 0.001, yf);
        const lowerLatT = Math.min(1, ax / (mouthHalfW * 0.86));
        const lowerCenterY = seamY - 0.032 * (1.0 - 0.35 * lowerLatT * lowerLatT);
        const lowerCleft =
          gauss(ax, 0.0030 * sH) *
          gauss(yf - lowerCenterY, 0.014) *
          lowerGuard *
          0.0005 *
          sH *
          refHead;
        const lowerLip =
          gauss(yf - lowerCenterY, 0.020) *
            Math.exp(-Math.pow(ax / (mouthHalfW * 0.82), 2.1)) *
            lowerGuard *
            (0.0036 - 0.0002 * sexBlend) *
            refHead -
          lowerCleft;
        const commissure =
          gauss(ax - mouthHalfW * 0.96, 0.0052 * sH) *
          gauss(yf - seamY, 0.015) *
          0.0044 *
          refHead;

        // Masculine baseline vs refined petite female-only chin, labiomental sulcus & crisp diagonal jawline
        const labioAmp = 0.0022 * (1 - sexBlend) + 0.0038 * sexBlend;
        const labioYf = 0.145 * (1 - sexBlend) + 0.140 * sexBlend;
        const labiomental =
          gauss(yf - labioYf, 0.036 - 0.011 * sexBlend) *
          gauss(ax, (0.026 - 0.006 * sexBlend) * sH) *
          labioAmp *
          refHead;

        const chinRoundW = 0.85 + 0.35 * ctrl.faceLab.chinRound;
        const maleChinPlane =
          gauss(yf - 0.074, 0.056) *
          gauss(ax, 0.029 * sH * chinRoundW) *
          (0.0054 + 0.0038 * (ctrl.craniofacial.chinProjection - 0.44)) *
          refHead;
        // Female chin: petite, softly rounded oval pogonion poised cleanly beneath labiomental sulcus
        const femChinPlane =
          gauss(yf - 0.068, 0.036) *
          gauss(ax, 0.0185 * sH * (0.82 + 0.32 * ctrl.faceLab.chinRound)) *
          (0.0074 + 0.0032 * (ctrl.craniofacial.chinProjection - 0.44)) *
          refHead;
        const chinPlane = maleChinPlane * (1 - sexBlend) + femChinPlane * sexBlend;

        // Male jaw vs clean diagonal female mandibular border from petite chin (yf=0.016) to soft gonion (yf=0.242)
        const maleJawLatT = Math.min(1.0, ax / (0.062 * sH));
        const maleJawBorderYf = 0.015 + 0.215 * Math.pow(maleJawLatT, 1.45);
        const maleJawRidge =
          gauss(yf - (maleJawBorderYf + 0.032), 0.042) *
          Math.exp(-Math.pow(maleJawLatT, 2.2) * 0.7) *
          (0.0024 + 0.0016 + 0.0018 * ctrl.craniofacial.jawWidth) *
          refHead;
        const maleSubmental =
          yf < maleJawBorderYf + 0.025 && z > 0.006 * sH
            ? Math.exp(-Math.pow(Math.max(0, yf - (maleJawBorderYf - 0.018)) / 0.034, 2)) *
              Math.exp(-Math.pow(ax / (0.054 * sH), 2)) *
              0.0042 *
              refHead
            : 0;

        const femJawLatT = Math.min(1.0, ax / (0.057 * sH));
        const femJawBorderYf = 0.016 + 0.228 * Math.pow(femJawLatT, 1.16);
        const femJawRidge =
          gauss(yf - (femJawBorderYf + 0.020), 0.023) *
          smoothstep(0.08, 0.42, femJawLatT) *
          Math.exp(-Math.pow(femJawLatT, 2.4) * 0.55) *
          (0.0026 + 0.0014 * ctrl.craniofacial.jawWidth) *
          refHead;
        // Taut female submental undercut immediately below mandibular border & upward menton lift
        const femSubmental =
          yf < femJawBorderYf + 0.016 && z > 0.004 * sH
            ? Math.exp(-Math.pow((yf - (femJawBorderYf - 0.022)) / 0.026, 2)) *
              Math.exp(-Math.pow(ax / (0.054 * sH), 2)) *
              0.0056 *
              refHead
            : 0;

        const jawRidgeZ = maleJawRidge * 0.35 * (1 - sexBlend) + femJawRidge * 0.55 * sexBlend;
        const jawRidgeX = maleJawRidge * 0.90 * (1 - sexBlend) + femJawRidge * 0.28 * sexBlend;
        const submentalTuck = maleSubmental * (1 - sexBlend) + femSubmental * sexBlend;

        z +=
          browRidge -
          orbitSocket +
          upperLid +
          lowerLid -
          lidCrease +
          zygo * 0.50 -
          cheekHollow * 0.35 -
          alarBoundaryCrease -
          nasolabial -
          philtrumGroove -
          upperSlopeSweep +
          upperLip -
          mouthSeam +
          lowerLip -
          commissure -
          labiomental +
          chinPlane +
          jawRidgeZ -
          submentalTuck;
        x += sx * (zygo * 0.22 - cheekHollow * 0.35 + jawRidgeX);
      }

      // 8. Soft continuous pectoralis-to-anterior-deltoid bridge across chest/shoulder seam
      if ((reg === 2 || reg === 5) && z > 0.01 && y > meta.yBreastLo + 0.02 * sH && y < meta.yClav) {
        const dPecX = ax - meta.shW * 0.62;
        const dPecY = y - (meta.yAxilla + 0.014 * sH);
        const pecBridge = gauss(dPecX, 0.048 * sH) * gauss(dPecY, 0.038 * sH) * (0.004 + 0.004 * musDef) * ref;
        z += pecBridge;
      }
    }

    pos[i * 3] = Number.isFinite(x) ? x : 0;
    pos[i * 3 + 1] = Number.isFinite(y) ? y : 0;
    pos[i * 3 + 2] = Number.isFinite(z) ? z : 0;
    muscleMask[i] = Math.min(1, mHeat);
  }

  // Build adjacency once for localized tangential Laplacian seam smoothing:
  // (a) Chest Loop 0 + outer rings (erases circular pasted-on border)
  // (b) Shoulder-arm deltoid seam (erases cape/pinch ridge)
  // (c) Crotch / perineal hip-to-thigh saddle (erases flat horizontal doll shelf)
  // (d) Gentle cheek/jaw/skull pass (softens horizontal ring bands on face)
  const adj: number[][] = Array.from({ length: vCount }, () => []);
  for (let q = 0; q < mesh.quads.length; q += 4) {
    const a = mesh.quads[q];
    const b = mesh.quads[q + 1];
    const c = mesh.quads[q + 2];
    const d = mesh.quads[q + 3];
    adj[a].push(b, d);
    adj[b].push(a, c);
    adj[c].push(b, d);
    adj[d].push(c, a);
  }
  const smoothWeights = new Float32Array(vCount);
  const shoulderBoundary = new Uint8Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const ri = mesh.regionIds[i];
    const y = pos[i * 3 + 1];
    const ax = Math.abs(pos[i * 3]);
    const st = mesh.subTags[i];
    let w = 0;
    if (st === SUBTAG_CHEST_LOOP0) w = Math.max(w, 0.44);
    else if (st >= 2 && st <= 4) w = Math.max(w, 0.22);

    // Shoulder-arm transition: any torso/shoulder/upper-arm vertex adjacent to a different region near shoulder
    if ((ri === 2 || ri === 5 || ri === 6) && y > meta.yAxilla - 0.055 * sH && y < meta.yClav + 0.025 * sH && ax > meta.shW * 0.40) {
      let crosses = false;
      for (let j = 0; j < adj[i].length; j++) {
        const rj = mesh.regionIds[adj[i][j]];
        if ((ri === 2 && rj === 5) || (ri === 5 && rj === 2)) { crosses = true; break; }
      }
      if (crosses) shoulderBoundary[i] = 1;
      w = Math.max(w, crosses ? 0.56 : 0.28);
    }

    // Hip-to-thigh inguinal & inner perineal crotch saddle transition
    if ((ri === 4 || ri === 9) && y > meta.yCrotch - 0.085 * sH && y < meta.yHip + 0.015 * sH) {
      const band = Math.exp(-Math.pow((y - meta.yCrotch) / (0.048 * sH), 2));
      const innerBoost = 1.0 + 0.35 * (1.0 - smoothstep(0.012 * sH, 0.055 * sH, ax));
      if (band > 0.12) w = Math.max(w, Math.min(0.56, 0.44 * band * innerBoost));
    }

    // Upper clavicle / trapezius -> cervical neck -> smoothly feathered jawline continuity
    const zPos = pos[i * 3 + 2];
    const femSubmentalPreserve =
      sexBlend > 0.01 &&
      (ri === 1 || (ri === 0 && st < 10)) &&
      zPos > 0.015 * sH &&
      y > meta.yChin - 0.022 * sH &&
      y < meta.yChin + meta.headH * 0.09
        ? 1.0 - 0.68 * sexBlend * Math.exp(-Math.pow((y - (meta.yChin - 0.004 * sH)) / (0.016 * sH), 2))
        : 1.0;
    if (ri === 1) {
      w = Math.max(w, 0.06 * femSubmentalPreserve);
    } else if (ri === 2 && y > meta.yAxilla + 0.015 * sH && ax < meta.shW * 0.72) {
      const trapBand = Math.exp(-Math.pow((y - meta.yClav) / (0.024 * sH), 2));
      if (trapBand > 0.15) w = Math.max(w, 0.12 * trapBand);
    } else if (ri === 0 && st < 10) {
      const jawFeather = 1.0 - smoothstep(meta.yChin - 0.004 * sH, meta.yChin + meta.headH * 0.30, y);
      w = Math.max(w, (0.16 + 0.16 * jawFeather) * femSubmentalPreserve);
    }
    // Posterior cervical-to-occipital nape continuity (feathered smooth transition across ri 1 and 0)
    if ((ri === 1 || (ri === 0 && st < 10)) && zPos < -0.015 * sH) {
      const napeBand = Math.exp(-Math.pow((y - meta.yChin) / (0.024 * sH), 2));
      if (napeBand > 0.15) w = Math.max(w, 0.14 * napeBand);
    }
    smoothWeights[i] = w;
  }
  // Propagate 2 extra rings around shoulder boundary for silky deltoid & axilla blend
  // (strictly exclude neck ri === 1 so arm smoothing never pulls yNeckBase outward into a cone)
  const shoulderRing1 = new Uint8Array(vCount);
  for (let i = 0; i < vCount; i++) {
    if (!shoulderBoundary[i]) continue;
    for (let j = 0; j < adj[i].length; j++) {
      const nb = adj[i][j];
      const rn = mesh.regionIds[nb];
      if (rn !== 2 && rn !== 5 && rn !== 6) continue;
      shoulderRing1[nb] = 1;
      if (smoothWeights[nb] < 0.42) smoothWeights[nb] = 0.42;
    }
  }
  for (let i = 0; i < vCount; i++) {
    if (!shoulderRing1[i]) continue;
    for (let j = 0; j < adj[i].length; j++) {
      const nb = adj[i][j];
      const rn = mesh.regionIds[nb];
      if (rn !== 2 && rn !== 5 && rn !== 6) continue;
      if (smoothWeights[nb] < 0.28) smoothWeights[nb] = 0.28;
    }
  }
  for (let pass = 0; pass < 6; pass++) {
    const tmp = Float32Array.from(pos);
    for (let i = 0; i < vCount; i++) {
      let w = smoothWeights[i];
      if (w <= 0) continue;
      const st = mesh.subTags[i];
      const ri = mesh.regionIds[i];
      if (st === SUBTAG_ORAL_BAG) continue;
      if (pass >= 2 && st >= 2 && st <= 4) continue;
      if (pass >= 2 && ri === 0) {
        const yKeep = 1.0 - smoothstep(meta.yChin, meta.yChin + meta.headH * 0.24, tmp[i * 3 + 1]);
        if (yKeep <= 0.05) continue;
        w *= yKeep;
      }
      if (pass >= 4 && ri === 0) continue;
      if (pass >= 4 && st !== SUBTAG_CHEST_LOOP0 && ri !== 1) w *= 0.65;
      const nb = adj[i];
      if (nb.length === 0) continue;
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let j = 0; j < nb.length; j++) {
        const v = nb[j];
        sx += tmp[v * 3];
        sy += tmp[v * 3 + 1];
        sz += tmp[v * 3 + 2];
      }
      const inv = 1 / nb.length;
      // Preserve midline symmetry on X=0 center vertices
      if (Math.abs(tmp[i * 3]) > 1e-4) {
        pos[i * 3] = tmp[i * 3] * (1 - w) + sx * inv * w;
      }
      pos[i * 3 + 1] = tmp[i * 3 + 1] * (1 - w) + sy * inv * w;
      pos[i * 3 + 2] = tmp[i * 3 + 2] * (1 - w) + sz * inv * w;
    }
  }

  // Sculpt subdivided pure-quad nose onto reference analytical nose SDF
  if (refHead > 0.01) {
    sculptQuadNoseToRefSdf({
      mesh,
      nose: ctrl.nose,
      sexBlend,
      headH: meta.headH,
      yChin: meta.yChin,
      sH,
      strength: refHead,
    });
  }

  // Localized shoulder/axilla anti-fold fairing (unfolds any >100° pinched crease on both M & F presets)
  const qCount = mesh.quads.length / 4;
  const shFaceN = new Float32Array(qCount * 3);
  const shEdges = new Map<number, [number, number]>();
  for (let f = 0; f < qCount; f++) {
    const q0 = mesh.quads[f * 4];
    const q1 = mesh.quads[f * 4 + 1];
    const q2 = mesh.quads[f * 4 + 2];
    const q3 = mesh.quads[f * 4 + 3];
    const r0 = mesh.regionIds[q0];
    const r1 = mesh.regionIds[q1];
    const r2 = mesh.regionIds[q2];
    const r3 = mesh.regionIds[q3];
    if (
      r0 !== 2 && r0 !== 5 &&
      r1 !== 2 && r1 !== 5 &&
      r2 !== 2 && r2 !== 5 &&
      r3 !== 2 && r3 !== 5
    ) {
      continue;
    }
    const vs = [q0, q1, q2, q3];
    for (let k = 0; k < 4; k++) {
      const a = vs[k];
      const b = vs[(k + 1) & 3];
      const key = a < b ? a * vCount + b : b * vCount + a;
      const pair = shEdges.get(key);
      if (pair) pair[1] = f;
      else shEdges.set(key, [f, -1]);
    }
  }
  const shFoldW = new Float32Array(vCount);
  for (let pass = 0; pass < 6; pass++) {
    for (let f = 0; f < qCount; f++) {
      const a = mesh.quads[f * 4] * 3;
      const b = mesh.quads[f * 4 + 1] * 3;
      const c = mesh.quads[f * 4 + 2] * 3;
      const d = mesh.quads[f * 4 + 3] * 3;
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
      shFaceN[f * 3] = nx / len;
      shFaceN[f * 3 + 1] = ny / len;
      shFaceN[f * 3 + 2] = nz / len;
    }
    shFoldW.fill(0);
    let anyFold = false;
    for (const [key, pair] of shEdges) {
      const f0 = pair[0];
      const f1 = pair[1];
      if (f1 < 0) continue;
      const dot =
        shFaceN[f0 * 3] * shFaceN[f1 * 3] +
        shFaceN[f0 * 3 + 1] * shFaceN[f1 * 3 + 1] +
        shFaceN[f0 * 3 + 2] * shFaceN[f1 * 3 + 2];
      if (dot >= -0.17) continue;
      const a = Math.floor(key / vCount);
      const b = key - a * vCount;
      if (mesh.regionIds[a] === 1 || mesh.regionIds[b] === 1) continue;
      if (pos[a * 3 + 1] < meta.yBreastLo || Math.abs(pos[a * 3]) < meta.shW * 0.42) continue;
      anyFold = true;
      const wEdge = 0.45;
      if (shFoldW[a] < wEdge) shFoldW[a] = wEdge;
      if (shFoldW[b] < wEdge) shFoldW[b] = wEdge;
      for (let j = 0; j < adj[a].length; j++) {
        const nb = adj[a][j];
        if (mesh.regionIds[nb] !== 2 && mesh.regionIds[nb] !== 5) continue;
        if (shFoldW[nb] < 0.24) shFoldW[nb] = 0.24;
      }
      for (let j = 0; j < adj[b].length; j++) {
        const nb = adj[b][j];
        if (mesh.regionIds[nb] !== 2 && mesh.regionIds[nb] !== 5) continue;
        if (shFoldW[nb] < 0.24) shFoldW[nb] = 0.24;
      }
    }
    if (!anyFold) break;
    const tmp = Float32Array.from(pos);
    for (let i = 0; i < vCount; i++) {
      const w = shFoldW[i];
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
      if (Math.abs(tmp[i * 3]) > 1e-4) pos[i * 3] = tmp[i * 3] * (1 - w) + sx * inv * w;
      pos[i * 3 + 1] = tmp[i * 3 + 1] * (1 - w) + sy * inv * w;
      pos[i * 3 + 2] = tmp[i * 3 + 2] * (1 - w) + sz * inv * w;
    }
  }

  return muscleMask;
}

/**
 * Articulated TMJ mandible rotation + subtle upper-lip parting + watertight concave
 * oral cavity pocket driven by `faceLab.mouthOpen` [0..1].
 * Preserves 1:1 quad topology, Euler χ=2, and watertight manifold integrity.
 */
function applyMouthOpenMorph(
  mesh: QuadMeshData,
  opts: {
    mouthOpen: number;
    sexBlend: number;
    sH: number;
    headH: number;
    yChin: number;
    yNeckBase: number;
  }
): Float32Array | null {
  const open = clamp(opts.mouthOpen, 0, 1);
  if (open <= 0.002) return null;

  const pos = mesh.positions;
  const { subTags, regionIds } = mesh;
  const vCount = pos.length / 3;
  const { sH, headH, yChin, yNeckBase, sexBlend } = opts;

  // Locate exact inter-labial parting crease between upper & lower lip peaks on midline (seam ~0.236 headH)
  const lipBandLo = yChin + headH * 0.16;
  const lipBandHi = yChin + headH * 0.31;
  const approxMid = yChin + headH * 0.236;
  let upperPeakZ = -Infinity;
  let upperPeakY = yChin + headH * 0.262;
  let lowerPeakZ = -Infinity;
  let lowerPeakY = yChin + headH * 0.206;
  let lipSumY = 0;
  let lipCnt = 0;

  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (z < 0.04 * sH || y < lipBandLo || y > lipBandHi) continue;
    if (subTags[i] === SUBTAG_LIP_SEAM && Math.abs(x) < 0.014 * sH) {
      lipSumY += y;
      lipCnt++;
    }
    if (Math.abs(x) < 0.009 * sH) {
      if (y > approxMid + 0.0015 * sH && z > upperPeakZ) {
        upperPeakZ = z;
        upperPeakY = y;
      } else if (y < approxMid - 0.0015 * sH && z > lowerPeakZ) {
        lowerPeakZ = z;
        lowerPeakY = y;
      }
    }
  }

  let seamY =
    upperPeakZ > 0 && lowerPeakZ > 0
      ? 0.5 * (upperPeakY + lowerPeakY)
      : lipCnt > 0
        ? lipSumY / lipCnt
        : approxMid;

  // Refine toward exact minimum-Z inter-labial valley between the two lip peaks
  if (upperPeakZ > 0 && lowerPeakZ > 0 && upperPeakY > lowerPeakY + 0.004 * sH) {
    let valleyZ = Infinity;
    let valleyY = seamY;
    for (let i = 0; i < vCount; i++) {
      const x = pos[i * 3];
      const y = pos[i * 3 + 1];
      const z = pos[i * 3 + 2];
      if (Math.abs(x) < 0.009 * sH && y > lowerPeakY + 0.0015 * sH && y < upperPeakY - 0.0015 * sH && z > 0.04 * sH) {
        if (z < valleyZ) {
          valleyZ = z;
          valleyY = y;
        }
      }
    }
    if (Number.isFinite(valleyZ)) {
      seamY = 0.35 * seamY + 0.65 * valleyY;
    }
  }

  // Strictly enforce ordered lowerPeakY < seamY < upperPeakY so smoothstep spans remain positive
  lowerPeakY = Math.min(lowerPeakY, seamY - 0.0045 * sH);
  upperPeakY = Math.max(upperPeakY, seamY + 0.0045 * sH);

  const mouthHalfW = (0.0255 - 0.0005 * sexBlend) * sH;
  // Anatomical TMJ condyle pivot so mandible hinges downward cleanly without over-retracting chin
  const pivotY = yChin + headH * 0.42;
  const pivotZ = 0.012 * sH;
  const jawAngle = open * 0.215; // ~12.3 deg natural full mouth open (~19mm lower lip drop)

  const cavityMask = new Float32Array(vCount);
  const gauss = (d: number, w: number) => Math.exp(-Math.pow(d / Math.max(1e-5, w), 2));

  for (let i = 0; i < vCount; i++) {
    const reg = regionIds[i];
    if (reg !== 0 && reg !== 1) continue;
    const st = subTags[i];
    if ((st >= 10 && st <= 15) || st === SUBTAG_NOSE || st === SUBTAG_EYE_SCLERA || st === SUBTAG_EYELID_RIM) {
      continue;
    }

    const x = pos[i * 3];
    const y0 = pos[i * 3 + 1];
    const z0 = pos[i * 3 + 2];
    const ax = Math.abs(x);

    // 1. Mandible hinge weight (100% lower lip/chin, 0% upper lip/nose/cheeks/nape)
    const wMandY = 1.0 - smoothstep(seamY - 0.0032 * sH, seamY + 0.0018 * sH, y0);
    const wNeckY = y0 < yChin + 0.014 * sH ? smoothstep(yNeckBase - 0.008 * sH, yChin + 0.014 * sH, y0) : 1.0;
    const backFalloff = smoothstep(pivotZ - 0.022 * sH, pivotZ + 0.040 * sH, z0);
    const latFalloff = 1.0 - smoothstep(mouthHalfW * 1.12, headH * 0.40, ax);
    const wJaw = clamp(wMandY * wNeckY * backFalloff * (0.12 + 0.88 * latFalloff), 0, 1);

    let y = y0;
    let z = z0;

    if (wJaw > 1e-4) {
      const ang = jawAngle * wJaw;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const dy = y0 - pivotY;
      const dz = z0 - pivotZ;
      y = pivotY + dy * ca - dz * sa;
      z = pivotZ + dy * sa + dz * ca;
    }

    // 2. Subtle natural upper lip lift & spread at Cupid's bow when parted (clamped cleanly below nose)
    const wUpperLift =
      gauss(y0 - (seamY + 0.0052 * sH), 0.0046 * sH) *
      (1.0 - smoothstep(yChin + headH * 0.252, yChin + headH * 0.278, y0)) *
      (1.0 - smoothstep(mouthHalfW * 0.42, mouthHalfW * 0.96, ax)) *
      smoothstep(0.045 * sH, 0.075 * sH, z0);
    y += open * 0.0024 * sH * wUpperLift;

    // 3. Watertight concave oral cavity strictly bounded inside inner lip margins (never above upper lip!)
    if (st === SUBTAG_ORAL_BAG) {
      const yKeepOral = 1.0 - smoothstep(yChin + headH * 0.248, yChin + headH * 0.282, y0);
      const zMid = smoothstep(0.034 * sH, 0.050 * sH, z0) * (1.0 - smoothstep(0.076 * sH, 0.088 * sH, z0));
      z -= open * 0.0175 * sH * zMid * yKeepOral;
      cavityMask[i] = clamp(open * smoothstep(0.088 * sH, 0.032 * sH, z0), 0, 1);
    } else if (y0 >= lowerPeakY - 0.001 * sH && y0 <= upperPeakY + 0.001 * sH) {
      const latMouth = 1.0 - smoothstep(mouthHalfW * 0.40, mouthHalfW * 0.92, ax);
      const lo0 = lowerPeakY + 0.0010 * sH;
      const lo1 = Math.max(lo0 + 0.0018 * sH, seamY - 0.0005 * sH);
      const hi0 = Math.min(upperPeakY - 0.0028 * sH, seamY + 0.0022 * sH);
      const hi1 = Math.max(hi0 + 0.0018 * sH, upperPeakY - 0.0010 * sH);
      const innerLow = smoothstep(lo0, lo1, y0);
      const innerHigh = 1.0 - smoothstep(hi0, hi1, y0);
      const wCavity =
        clamp(innerLow * innerHigh, 0, 1) *
        latMouth *
        smoothstep(0.055 * sH, 0.080 * sH, z0);

      if (wCavity > 0.005) {
        const pocketZ = open * 0.023 * sH * wCavity;
        z -= pocketZ;
        cavityMask[i] = clamp(wCavity * open, 0, 1);
      }
    }

    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
  }

  return cavityMask;
}

/**
 * Generates an upgraded pure-quad procedural humanoid body using:
 * - C1 monotone Hermite spline torso envelopes
 * - Cross-sex invariant concentric breast/pectoral portals
 * - Dimorphic 12-ring head + 4-ring neck + integrated nose + clean 12v C-pinna ears
 * - 18-vertex shoulders + articulated 5-finger hands + heel-turn 5-toe feet
 * - Mandatory topology repair (0 unused verts, 0 inconsistent shared edges, Euler χ=2)
 * - Catmull–Clark subdivision mapped to RPGForge LOD budgets
 */
export function generateQuadProceduralBody(
  rawParams: QuadBodyGenerationParams = {}
): QuadBodyGenerationResult {
  const tStart = performance.now();
  const warnings: string[] = [];

  const presetId =
    rawParams.presetId && rawParams.presetId in BODY_PRESETS
      ? rawParams.presetId
      : rawParams.sex === 'female'
      ? 'feminine-average'
      : 'masculine-average';
  const lodId: QuadLodProfileId =
    rawParams.lodProfile === 'npc-low' ||
    rawParams.lodProfile === 'player-medium' ||
    rawParams.lodProfile === 'hero-high' ||
    rawParams.lodProfile === 'sculpting-preview'
      ? rawParams.lodProfile
      : 'player-medium';

  const baseSanitized = sanitizeFullBodyParams({
    ...rawParams,
    presetId,
    lodProfile: lodId === 'sculpting-preview' ? 'hero-high' : lodId,
  });

  const sexBlend =
    typeof rawParams.sexBlend === 'number' && Number.isFinite(rawParams.sexBlend)
      ? clamp(rawParams.sexBlend, 0, 1)
      : baseSanitized.sex === 'female'
      ? 1
      : 0;

  const ctrl = sanitizeQuadAnatomyControls(
    rawParams.quadControls ?? createDefaultQuadAnatomyControls(baseSanitized.sex),
    baseSanitized.sex
  );

  // Sync waistTaper & thighVolume softly when caller doesn't supply custom quadControls
  if (!rawParams.quadControls) {
    ctrl.waistTaper = clamp(1 - (baseSanitized.waistWidth / Math.max(0.24, baseSanitized.hipWidth) - 0.55) / 0.40, 0, 1);
    ctrl.thighVolume = clamp((baseSanitized.thighThickness - 0.13) / 0.11, 0, 1);
  }

  let rawCage: QuadControlCage;
  let landmarksRaw: AnatomicalLandmark[];
  let chestMetrics: ChestBuildMetrics;
  let earMetrics: { helixX: number; conchaX: number };
  let noseMetrics: { tipZ: number; wingWidth: number };
  let weaponGripL: [number, number, number];
  let weaponGripR: [number, number, number];
  let fingerCount = 0;
  let toeCount = 0;
  let footSdfTransform: FootSdfTransform | null = null;
  let sculptMeta: Parameters<typeof applyPostSubdivisionSculpt>[4];

  if (lodId === 'npc-low') {
    const low = buildNpcLowQuadCage(baseSanitized, ctrl, sexBlend);
    rawCage = low.cage;
    landmarksRaw = low.landmarksRaw;
    chestMetrics = low.chestMetrics;
    earMetrics = low.earMetrics;
    noseMetrics = low.noseMetrics;
    weaponGripL = low.weaponGripL;
    weaponGripR = low.weaponGripR;
    sculptMeta = low.sculptMeta;
  } else {
    const H = baseSanitized.totalHeightMetres;
    const sH = H / 1.75;
    const headH = clamp(0.230 * (H / 1.76) * baseSanitized.headScale, 0.180, 0.300);
    const mus = baseSanitized.muscularity;
    const fat = baseSanitized.bodyFat;

    const yAnkle = 0.056 * H;
    const yKnee = 0.270 * H;
    const yCrotch = 0.456 * H;
    const yHip = 0.510 * H;
    const yWaist = 0.612 * H;
    const yRib = 0.654 * H;
    const yBreastLo = 0.664 * H;
    const yBreastHi = 0.752 * H;
    const yAxilla = 0.766 * H;
    const yChin = H - headH;
    const yClav = Math.min(0.812 * H, yChin - 0.057 * H);
    const yNeckBase = Math.min(0.826 * H, yChin - 0.043 * H);
    const yCrown = H;

    const hipW = baseSanitized.hipWidth * 0.50;
    const shW = Math.max(hipW * 1.04, Math.min(0.29 * sH, baseSanitized.shoulderWidth * 0.50));
    const waistW = clamp(baseSanitized.waistWidth * 0.50, hipW * 0.56, hipW * 1.02);
    const ribW = Math.max(waistW * 1.02, baseSanitized.chestWidth * 0.50);
    const headW = headH * (0.376 - 0.015 * sexBlend);
    const headD = headH * (0.432 - 0.006 * sexBlend);
    const neckW = baseSanitized.neckRadius;

    const yTrochanter = 0.485 * H;
    const yIliac = 0.538 * H;
    const wYs = [yCrotch, yTrochanter, yIliac, yWaist, yRib, yBreastHi];
    const waistBlend = waistW * (1.0 - 0.05 * sexBlend);
    const splRx = buildMonotoneSpline(wYs, [
      hipW * 0.88,
      hipW * (1.00 + 0.02 * sexBlend),
      hipW * (0.93 + 0.02 * sexBlend),
      waistBlend,
      ribW * (0.96 - 0.02 * sexBlend),
      ribW * 1.02,
    ]);
    const splZf = buildMonotoneSpline(wYs, [
      (0.090 + 0.016 * fat) * sH,
      (0.095 + 0.020 * fat) * sH,
      (0.092 + 0.024 * fat) * sH,
      (0.086 + 0.030 * fat) * sH,
      (0.106 + 0.016 * fat) * sH,
      (0.114 + 0.014 * fat) * sH,
    ]);
    const splZb = buildMonotoneSpline(wYs, [
      (0.098 + 0.014 * fat) * sH,
      (0.108 + 0.016 * fat + 0.016 * ctrl.gluteVolume) * sH,
      (0.098 + 0.015 * fat) * sH,
      (0.084 + 0.014 * fat) * sH,
      (0.100 + 0.012 * fat) * sH,
      (0.108 + 0.012 * mus) * sH,
    ]);
    const splZc = buildMonotoneSpline(wYs, [-0.005 * sH, -0.007 * sH, 0.002 * sH, 0.014 * sH, 0, -0.014 * sH]);

    rawCage = new QuadControlCage(baseSanitized.skinToneHex);
    const N_RAD = 32;
    const rBreast0 = 12; // 4×4 portals: r=12..16, c=1..5 (L) & c=27..31 (R)
    const rArm0 = 17; // 5×4 portals centered at exact lateral 90°/270°: r=17..22, c=6..10 (L) & c=22..26 (R)
    const rFace0 = 34; // Nose (3×2: yf=0.39..0.57) & Ears (4×2: yf=0.39..0.64)

    interface TrunkRowSpec {
      y: number;
      ySideDelta?: number;
      yBackDelta?: number;
      rx: number;
      zf: number;
      zb: number;
      zc: number;
      reg: number;
      fType: number;
    }
    const trunkSpecs: TrunkRowSpec[] = [];

    const lowerYs = [
      yCrotch, 0.474 * H, 0.492 * H, yHip, 0.534 * H, 0.558 * H, 0.580 * H,
      0.598 * H, yWaist, 0.628 * H, 0.644 * H, yRib, yBreastLo,
    ];
    for (let i = 0; i < lowerYs.length; i++) {
      const y = lowerYs[i];
      const reg = i <= 4 ? 4 : i <= 10 ? 3 : 2;
      trunkSpecs.push({
        y,
        rx: splRx(y),
        zf: splZf(y),
        zb: splZb(y),
        zc: splZc(y),
        reg,
        fType: 0,
      });
    }

    const chestFrac = [0.25, 0.50, 0.75, 1.0];
    for (let i = 0; i < chestFrac.length; i++) {
      const t = chestFrac[i];
      trunkSpecs.push({
        y: yBreastLo + (yBreastHi - yBreastLo) * t,
        ySideDelta: i === 3 ? -0.003 * H : 0,
        rx: ribW * (0.97 + 0.05 * t) + (shW - ribW) * 0.14 * t * t,
        zf: (0.111 + 0.005 * Math.sin(t * Math.PI) + 0.014 * fat + 0.006 * mus) * sH,
        // Gentle rounded thoracic convexity peaking around mid-scapula (t ~ 0.65) and easing forward smoothly
        zb: (0.103 + 0.004 * Math.sin(t * Math.PI * 0.85) + 0.010 * fat + 0.010 * mus) * sH,
        zc: (-0.005 - 0.005 * t) * sH,
        reg: 2,
        fType: 0,
      });
    }

    // Poised horizontal shoulder bar (~14–18° slope) with rounded deltoid cap and C1 continuous
    // thoracic-to-cervical posterior curve (no drooping tent cone or upper-back shelf cliff).
    const shSpan = Math.max(0.040 * H, yClav - yAxilla);
    const axillaRx = ribW * 1.00 + (shW - ribW) * 0.14;
    const shCapRx = Math.max(shW * 0.99, axillaRx + 0.048 * sH);
    const trapClavRx = Math.max(neckW * 1.54, axillaRx + (shCapRx - axillaRx) * 0.50);
    const shRings: Array<[number, number, number, number, number, number]> = [
      [yAxilla,                 -0.002 * H, axillaRx,                                 0.106, 0.103, -0.010],
      [yAxilla + shSpan * 0.24,  0.000 * H, axillaRx + (shCapRx - axillaRx) * 0.36,   0.101, 0.097, -0.010],
      [yAxilla + shSpan * 0.48,  0.002 * H, axillaRx + (shCapRx - axillaRx) * 0.72,   0.094, 0.091, -0.010],
      [yAxilla + shSpan * 0.70,  0.003 * H, axillaRx + (shCapRx - axillaRx) * 0.95,   0.087, 0.085, -0.010],
      [yAxilla + shSpan * 0.87,  0.001 * H, shCapRx * 0.96,                           0.079, 0.078, -0.009],
      [yClav,                   -0.002 * H, trapClavRx,                               0.066, 0.070, -0.008],
    ];
    for (const [ry, ySideDelta, rx, zf, zb, zc] of shRings) {
      trunkSpecs.push({
        y: ry,
        ySideDelta,
        rx,
        zf: (zf + 0.010 * fat) * sH,
        zb: (zb + 0.010 * fat + 0.008 * mus) * sH,
        zc: zc * sH,
        reg: 2,
        fType: 0,
      });
    }

    const neckHeadSpecs = buildNeckAndHeadRingSpecs({
      yNeckBase,
      yChin,
      headH,
      neckW,
      headW,
      headD,
      heightScale: sH,
      jawTaper: baseSanitized.jawTaper,
      sexBlend,
      craniofacial: ctrl.craniofacial,
      fullDensity: true,
    });
    for (const nh of neckHeadSpecs) {
      trunkSpecs.push({
        y: nh.y,
        ySideDelta: nh.ySideDelta,
        yBackDelta: nh.yBackDelta,
        rx: nh.rx,
        zf: nh.zf,
        zb: nh.zb,
        zc: nh.zc,
        reg: nh.regionId,
        fType: nh.faceType,
      });
    }

    const R_TOP = trunkSpecs.length - 1;
    const trunkGrid: number[][] = [];
    const jawP = 1 - baseSanitized.jawTaper;
    const browP = ctrl.craniofacial.browProminence;

    for (let r = 0; r <= R_TOP; r++) {
      const sp = trunkSpecs[r];
      const row: number[] = [];
      for (let c = 0; c < N_RAD; c++) {
        const ang = (c / N_RAD) * Math.PI * 2;
        const s = Math.sin(ang);
        const cs = Math.cos(ang);
        let vx = s * sp.rx;
        let vz = sp.zc + (cs >= 0 ? cs * sp.zf : cs * sp.zb);

        // Subtle sternal valley across anterior chest & lumbar midline furrow posteriorly
        if (r >= rBreast0 && r <= rBreast0 + 4 && cs > 0.85) {
          vz -= 0.0055 * sH * Math.pow(cs, 4);
        }
        if (r >= 1 && r <= rBreast0 + 4 && cs < -0.85) {
          vz += 0.005 * sH * Math.pow(-cs, 4);
        }
        // Subtle masculine thyroid cartilage hint on mid-neck front
        if (sp.fType === 1 && cs > 0.85) {
          vz += 0.006 * (1 - sexBlend) * sH * Math.pow(cs, 6);
        }
        // Dimorphic jawline: graceful tapered oval chin for feminine, broader gonial arch for masculine (zero diamond corner kink)
        if ((sp.fType === 2 || sp.fType === 3) && sp.y < yChin + headH * 0.26) {
          const jawEnv = 1.0 - smoothstep(yChin + headH * 0.02, yChin + headH * 0.26, sp.y);
          const corner = Math.pow(Math.abs(s * Math.max(0, cs)), 0.85);
          vx *= 1.0 + jawEnv * (0.06 * jawP * (1 - 0.65 * sexBlend)) * corner;
          if (sexBlend > 0.01 && sp.fType === 2 && cs > 0.15) {
            // Soften anterior female chin corners into a delicate oval rather than a flat square front
            const chinLat = smoothstep(0.18, 0.78, Math.abs(s));
            vz -= jawEnv * 0.0055 * sexBlend * sH * chinLat * Math.pow(cs, 1.4);
            // Graceful oval jawline tapering on anterior chin while keeping gonial angle & mastoids full
            vx *= 1.0 - jawEnv * (0.16 * sexBlend * Math.pow(cs, 1.2));
          }
          if (cs > 0) {
            vz += jawEnv * (0.0025 * jawP * (1 - 0.55 * sexBlend)) * sH * Math.pow(cs, 2.2);
          }
        }
        // Subtle supraorbital brow ridge prominence (softer on feminine forehead)
        if (sp.fType === 5 && cs > 0.65) {
          vz += 0.0030 * browP * (1 - 0.55 * sexBlend) * sH * Math.pow((cs - 0.65) / 0.35, 1.5);
        }
        if (Math.abs(vx) < 1e-12) vx = 0;
        // Sloped anatomical head ring Y-profile (v31.12 HEAD_RING_SPEC)
        let vy = sp.y;
        if (sp.ySideDelta || sp.yBackDelta) {
          const backT = Math.max(0, -cs);
          const sideT = Math.abs(s);
          vy += (sp.ySideDelta ?? 0) * sideT * sideT + (sp.yBackDelta ?? 0) * backT * backT;
        }
        // Subtle Step 3 semantic tags for lip seam & eyelid rims (keeps regionIds 0..11 intact!)
        let vTag = 0;
        if (sp.reg === 0 && cs > 0.72) {
          const absAng = Math.abs(Math.atan2(s, cs));
          if (sp.fType === 3 && absAng < 0.42 && r >= 30 && r <= 32) {
            vTag = SUBTAG_LIP_SEAM;
          } else if (sp.fType === 4 && absAng > 0.16 && absAng < 0.65 && r >= 36 && r <= 38) {
            vTag = SUBTAG_EYELID_RIM;
          }
        }
        row.push(rawCage.addVertex(vx, vy, vz, sp.reg, vTag, [c / N_RAD, sp.y / H]));
      }
      trunkGrid.push(row);
    }

    const isSkippedTrunkQuad = (r: number, c: number): boolean => {
      if (r >= rBreast0 && r < rBreast0 + 4 && ((c >= 1 && c < 5) || (c >= 27 && c < 31))) return true;
      if (r >= rArm0 && r < rArm0 + 5 && ((c >= 6 && c < 10) || (c >= 22 && c < 26))) return true;
      if (r >= 30 && r < 32 && (c >= 30 || c < 2)) return true; // 4×2 mouth portal (seam at r=31)
      if (r >= rFace0 && r < rFace0 + 3 && (c === 31 || c === 0)) return true;
      if (r >= rFace0 && r < rFace0 + 4 && (c === 8 || c === 9 || c === 22 || c === 23)) return true;
      return false;
    };

    for (let r = 0; r < R_TOP; r++) {
      for (let c = 0; c < N_RAD; c++) {
        if (isSkippedTrunkQuad(r, c)) continue;
        const cn = (c + 1) % N_RAD;
        rawCage.addQuad(trunkGrid[r][c], trunkGrid[r][cn], trunkGrid[r + 1][cn], trunkGrid[r + 1][c]);
      }
    }

    // Concentric breast/pectoral portals (6 rings for hero/sculpt, 6 for medium -> calibrated tri budget!)
    const bL = buildConcentricChest({
      cage: rawCage, trunkGrid, trunkCols: N_RAD, rBreast0, side: 1,
      sexBlend, muscularity: mus, bodyFat: fat, heightScale: sH, chest: ctrl.chest,
      concentricRings: 6, regionId: 2,
    });
    const bR = buildConcentricChest({
      cage: rawCage, trunkGrid, trunkCols: N_RAD, rBreast0, side: -1,
      sexBlend, muscularity: mus, bodyFat: fat, heightScale: sH, chest: ctrl.chest,
      concentricRings: 6, regionId: 2,
    });
    chestMetrics = {
      baseZ: Math.max(bL.baseZ, bR.baseZ),
      midZ: Math.max(bL.midZ, bR.midZ),
      apexZ: Math.max(bL.apexZ, bR.apexZ),
      cleavageZ: bL.cleavageZ,
      maxProjectionDelta: Math.max(bL.maxProjectionDelta, bR.maxProjectionDelta),
    };

    // Crown 8×8 pure-quad cap
    const capGrid: number[][] = Array.from({ length: 9 }, () => new Array(9).fill(-1));
    const topRow = trunkGrid[R_TOP];
    const perim32: Array<[number, number]> = [
      [4,8],[5,8],[6,8],[7,8],[8,8],[8,7],[8,6],[8,5],[8,4],[8,3],[8,2],[8,1],[8,0],
      [7,0],[6,0],[5,0],[4,0],[3,0],[2,0],[1,0],[0,0],[0,1],[0,2],[0,3],[0,4],[0,5],[0,6],[0,7],[0,8],[1,8],[2,8],[3,8],
    ];
    for (let i = 0; i < 32; i++) capGrid[perim32[i][0]][perim32[i][1]] = topRow[i];
    const topSp = trunkSpecs[R_TOP];
    for (let ix = 1; ix <= 7; ix++) {
      for (let iz = 1; iz <= 7; iz++) {
        const u = (ix - 4) / 4;
        const v = (iz - 4) / 4;
        const rad = Math.min(1, Math.hypot(u, v) * 0.94);
        const dome = Math.sqrt(Math.max(0, 1 - rad * rad));
        const zScale = v >= 0 ? topSp.zf : topSp.zb;
        capGrid[ix][iz] = rawCage.addVertex(
          u * topSp.rx * 0.90,
          topSp.y + (yCrown - topSp.y) * dome,
          topSp.zc + v * zScale * 0.90,
          0,
          0,
          [0.5, 0.98]
        );
      }
    }
    for (let ix = 0; ix < 8; ix++) {
      for (let iz = 0; iz < 8; iz++) {
        rawCage.addQuad(capGrid[ix][iz + 1], capGrid[ix + 1][iz + 1], capGrid[ix + 1][iz], capGrid[ix][iz]);
      }
    }

    // Integrated nose & clean 12-vertex C-pinna ears
    noseMetrics = buildIntegratedNose({
      cage: rawCage, trunkGrid, trunkCols: N_RAD, rFace0, sexBlend, heightScale: sH, nose: ctrl.nose,
    });
    const earL = buildCleanPinnaEar({
      cage: rawCage, trunkGrid, trunkCols: N_RAD, rFace0, side: 1, sexBlend, heightScale: sH, ear: ctrl.ear,
      separateEars: ctrl.faceLab.separateEars,
    });
    const earR = buildCleanPinnaEar({
      cage: rawCage, trunkGrid, trunkCols: N_RAD, rFace0, side: -1, sexBlend, heightScale: sH, ear: ctrl.ear,
      separateEars: ctrl.faceLab.separateEars,
    });
    buildWatertightMouthBag({
      cage: rawCage, trunkGrid, trunkCols: N_RAD, rMouth0: 30, sexBlend, heightScale: sH, headH, yChin,
    });
    const sepEarExtraX = ctrl.faceLab.separateEars
      ? (0.011 + 0.014 * ctrl.ear.protrusion + 0.008 * ctrl.ear.size) * sH
      : 0;
    earMetrics = {
      helixX: Math.max(earL.helixX, earR.helixX) + sepEarExtraX,
      conchaX: Math.max(earL.conchaX, earR.conchaX),
    };

    // 18-vertex arms & articulated 5-finger hands
    const aL = buildArmAndHand({
      cage: rawCage, trunkGrid, trunkCols: N_RAD, rArm0, side: 1,
      sexBlend, muscularity: mus, bodyFat: fat, heightScale: sH,
      armLength: baseSanitized.armLength,
      upperArmThickness: baseSanitized.upperArmThickness,
      handSize: baseSanitized.handSize,
      armAbductionDeg: ctrl.armAbductionDeg,
      handFoot: ctrl.handFoot,
      articulatedFingers: true,
    });
    const aR = buildArmAndHand({
      cage: rawCage, trunkGrid, trunkCols: N_RAD, rArm0, side: -1,
      sexBlend, muscularity: mus, bodyFat: fat, heightScale: sH,
      armLength: baseSanitized.armLength,
      upperArmThickness: baseSanitized.upperArmThickness,
      handSize: baseSanitized.handSize,
      armAbductionDeg: ctrl.armAbductionDeg,
      handFoot: ctrl.handFoot,
      articulatedFingers: true,
    });
    fingerCount = aL.fingerCount + aR.fingerCount;
    weaponGripL = [aL.meta.weaponGripPos.x, aL.meta.weaponGripPos.y, aL.meta.weaponGripPos.z];
    weaponGripR = [aR.meta.weaponGripPos.x, aR.meta.weaponGripPos.y, aR.meta.weaponGripPos.z];

    // Perineal 2×6 saddle -> two 20-vertex legs -> L-turn calcaneal heels -> 5-toe feet
    const { leftLegLoop, rightLegLoop } = buildPerinealBridge({
      cage: rawCage, bottomRow: trunkGrid[0], yCrotch, heightScale: sH,
    });
    const fL = buildLegAndHeelFoot({
      cage: rawCage, rawLoop0: leftLegLoop, side: 1,
      sexBlend, muscularity: mus, bodyFat: fat, heightScale: sH, totalHeight: H,
      hipW, yCrotch, yKnee, yAnkle, thighVolume: ctrl.thighVolume,
      footLength: baseSanitized.footLength, footWidth: baseSanitized.footWidth,
      handFoot: ctrl.handFoot, articulatedToes: true,
    });
    const fR = buildLegAndHeelFoot({
      cage: rawCage, rawLoop0: rightLegLoop, side: -1,
      sexBlend, muscularity: mus, bodyFat: fat, heightScale: sH, totalHeight: H,
      hipW, yCrotch, yKnee, yAnkle, thighVolume: ctrl.thighVolume,
      footLength: baseSanitized.footLength, footWidth: baseSanitized.footWidth,
      handFoot: ctrl.handFoot, articulatedToes: true,
    });
    toeCount = fL.toeCount + fR.toeCount;
    footSdfTransform = fL.meta.sdfTransform;

    landmarksRaw = buildStandard24Landmarks({
      yCrown, yNeckBase, yClav, yBreastLo, yBreastHi, yWaist, yHip, yCrotch, yKnee, yAnkle,
      shW, hipW, headH, armL: aL.meta, armR: aR.meta,
    });

    sculptMeta = {
      sH, H, headH, hipW, shW, yCrotch, yHip, yWaist, yRib, yBreastLo, yBreastHi, yAxilla, yClav, yNeckBase, yChin, yKnee, yAnkle,
      armL: aL.meta, armR: aR.meta,
    };
  }

  // 1. MANDATORY topology repair on base control cage (fixes standalone HTML defects!)
  const repaired = repairQuadTopology(rawCage.toQuadMesh(`QuadBody_${lodId}`));
  let workingMesh = repaired.mesh;

  // 1b. Assign fine-grained REG_RANK sculpt locks (preserves coarse regionIds 0..11)
  assignSculptLockIds(workingMesh);

  // 1c. Pre-SubD Stage-1 SDF fit (adapted from v31.12 `shrinkwrapFit`) when subdividing
  const subdivLevels = clamp(
    Math.floor(rawParams.subdivisionLevels ?? LOD_SUBDIV_LEVELS[lodId]),
    0,
    2
  );
  if (subdivLevels > 0 && ctrl.v21Sculpt.enabled) {
    applyPreSubdSdfFit(workingMesh, baseSanitized, ctrl, {
      sH: sculptMeta.sH,
      H: sculptMeta.H,
      headH: sculptMeta.headH,
      hipW: sculptMeta.hipW,
      shW: sculptMeta.shW,
      yCrotch: sculptMeta.yCrotch,
      yHip: sculptMeta.yHip,
      yWaist: sculptMeta.yWaist,
      yRib: sculptMeta.yRib,
      yBreastLo: sculptMeta.yBreastLo,
      yBreastHi: sculptMeta.yBreastHi,
      yAxilla: sculptMeta.yAxilla,
      yClav: sculptMeta.yClav,
      yNeckBase: sculptMeta.yNeckBase,
      yChin: sculptMeta.yChin,
      yKnee: sculptMeta.yKnee,
      yAnkle: sculptMeta.yAnkle,
      shoulderPivotL: sculptMeta.armL.shoulderPivot,
      shoulderPivotR: sculptMeta.armR.shoulderPivot,
      armLen: sculptMeta.armL.armLen,
      armDirL: sculptMeta.armL.T,
      armDirR: sculptMeta.armR.T,
    });
  }

  // 2. Catmull-Clark subdivision per LOD profile (with REG_RANK sculptLockIds inheritance!)
  if (subdivLevels > 0) {
    workingMesh = catmullClarkSubdivide(workingMesh, {
      levels: subdivLevels,
      preserveBoundaries: true,
      verifyOrientation: true,
    });
  }

  // 3. Post-subdivision layered sculpting + mammary boundary smoothing
  const muscleMask = applyPostSubdivisionSculpt(workingMesh, baseSanitized, ctrl, sexBlend, sculptMeta);

  // 3b. Optional C² v21 Head & Torso SDF shrinkwrap + analytic normal baking
  const v21Res = applyV21SdfSculpt(
    workingMesh,
    baseSanitized,
    ctrl,
    {
      sH: sculptMeta.sH,
      H: sculptMeta.H,
      headH: sculptMeta.headH,
      hipW: sculptMeta.hipW,
      shW: sculptMeta.shW,
      yCrotch: sculptMeta.yCrotch,
      yHip: sculptMeta.yHip,
      yWaist: sculptMeta.yWaist,
      yRib: sculptMeta.yRib,
      yBreastLo: sculptMeta.yBreastLo,
      yBreastHi: sculptMeta.yBreastHi,
      yAxilla: sculptMeta.yAxilla,
      yClav: sculptMeta.yClav,
      yNeckBase: sculptMeta.yNeckBase,
      yChin: sculptMeta.yChin,
      yKnee: sculptMeta.yKnee,
      yAnkle: sculptMeta.yAnkle,
      shoulderPivotL: sculptMeta.armL.shoulderPivot,
      shoulderPivotR: sculptMeta.armR.shoulderPivot,
      armLen: sculptMeta.armL.armLen,
      armDirL: sculptMeta.armL.T,
      armDirR: sculptMeta.armR.T,
    },
    lodId
  );

  // 3c. Toe-locked & foot-locked C² v31.12 sculpted foot SDF shrinkwrap (feet only)
  const footSdfRes =
    footSdfTransform && lodId !== 'npc-low'
      ? applyFootSdfFit(workingMesh, footSdfTransform, true)
      : null;

  if (v21Res) {
    // Carry weapon grips with seamless shoulder socket shift
    weaponGripL[0] += v21Res.armShiftL[0];
    weaponGripL[1] += v21Res.armShiftL[1];
    weaponGripL[2] += v21Res.armShiftL[2];
    weaponGripR[0] += v21Res.armShiftR[0];
    weaponGripR[1] += v21Res.armShiftR[1];
    weaponGripR[2] += v21Res.armShiftR[2];

    // Refresh chest/nose/ear summary metrics from actual projected geometry
    const vCountPost = workingMesh.positions.length / 3;
    let maxChestZ = chestMetrics.apexZ;
    let maxNoseZ = -Infinity;
    let maxEarX = 0;
    for (let i = 0; i < vCountPost; i++) {
      const st = workingMesh.subTags[i];
      const vx = workingMesh.positions[i * 3];
      const vz = workingMesh.positions[i * 3 + 2];
      if (st === SUBTAG_CHEST_APEX || (st >= 2 && st <= 8)) {
        if (vz > maxChestZ) maxChestZ = vz;
      } else if (st === SUBTAG_NOSE) {
        if (vz > maxNoseZ) maxNoseZ = vz;
      } else if (st === SUBTAG_EAR_RING_BASE + 2) {
        const ax = Math.abs(vx);
        if (ax > maxEarX) maxEarX = ax;
      }
    }
    chestMetrics = { ...chestMetrics, apexZ: maxChestZ };
    if (maxNoseZ > -Infinity) {
      noseMetrics = { ...noseMetrics, tipZ: maxNoseZ };
    }
    if (maxEarX > 0) {
      const sepEarExtraX = ctrl.faceLab.separateEars
        ? (0.011 + 0.014 * ctrl.ear.protrusion + 0.008 * ctrl.ear.size) * sculptMeta.sH
        : 0;
      earMetrics = { ...earMetrics, helixX: maxEarX + sepEarExtraX };
    }
  }

  // Refresh nose tipZ and measure actual sculpted nasal bounds for both refHead and v21 modes
  let noseMinY = Infinity;
  let noseMaxY = -Infinity;
  let noseBaseZ = Infinity;
  let noseMaxX = 0;
  let maxNoseZ = -Infinity;
  for (let i = 0; i < workingMesh.positions.length / 3; i++) {
    if (workingMesh.subTags[i] === SUBTAG_NOSE) {
      const vx = Math.abs(workingMesh.positions[i * 3]);
      const vy = workingMesh.positions[i * 3 + 1];
      const vz = workingMesh.positions[i * 3 + 2];
      if (vy < noseMinY) noseMinY = vy;
      if (vy > noseMaxY) noseMaxY = vy;
      if (vz < noseBaseZ) noseBaseZ = vz;
      if (vx > noseMaxX) noseMaxX = vx;
      if (vz > maxNoseZ) maxNoseZ = vz;
    }
  }
  if (!v21Res && maxNoseZ > -Infinity) {
    noseMetrics = { ...noseMetrics, tipZ: maxNoseZ };
  }

  // 3d. Anatomical TMJ mandible hinge + parted lips + watertight oral cavity (`faceLab.mouthOpen`)
  const oralCavityMask = applyMouthOpenMorph(workingMesh, {
    mouthOpen: ctrl.faceLab.mouthOpen,
    sexBlend,
    sH: sculptMeta.sH,
    headH: sculptMeta.headH,
    yChin: sculptMeta.yChin,
    yNeckBase: sculptMeta.yNeckBase,
  });

  // 4. Deterministic triangulation + grounding (`minY = 0`) + true-quad wireframe edges
  const baseRgb = hexToLinearRgb(baseSanitized.skinToneHex);
  const hasNoseBounds = Number.isFinite(noseMinY) && noseMaxY > noseMinY;
  const nostrilShadeCenterY = hasNoseBounds
    ? noseMinY + (noseMaxY - noseMinY) * 0.085
    : sculptMeta.yChin + sculptMeta.headH * 0.405;
  const nostrilMinZ = hasNoseBounds ? noseBaseZ + (noseMetrics.tipZ - noseBaseZ) * 0.28 : 0.094 * sculptMeta.sH;
  const nostrilCenterX = hasNoseBounds ? clamp(noseMaxX * 0.44, 0.0040 * sculptMeta.sH, 0.0068 * sculptMeta.sH) : 0.0052 * sculptMeta.sH;
  for (let i = 0; i < workingMesh.positions.length / 3; i++) {
    const mBoost = 1 - 0.08 * muscleMask[i];
    const st = workingMesh.subTags[i];
    const cav = oralCavityMask ? oralCavityMask[i] : 0;
    const vx = workingMesh.positions[i * 3];
    const vy = workingMesh.positions[i * 3 + 1];
    const vz = workingMesh.positions[i * 3 + 2];
    const ax = Math.abs(vx);
    if (st === SUBTAG_ORAL_BAG) {
      const depthDark = 1.0 - smoothstep(0.088 * sculptMeta.sH, 0.036 * sculptMeta.sH, vz) * 0.78;
      workingMesh.colors[i * 3] = baseRgb[0] * 0.86 * depthDark;
      workingMesh.colors[i * 3 + 1] = baseRgb[1] * 0.36 * depthDark;
      workingMesh.colors[i * 3 + 2] = baseRgb[2] * 0.38 * depthDark;
    } else if (cav > 0.02) {
      const dark = 1.0 - cav * 0.78;
      workingMesh.colors[i * 3] = baseRgb[0] * 0.88 * dark;
      workingMesh.colors[i * 3 + 1] = baseRgb[1] * 0.42 * dark;
      workingMesh.colors[i * 3 + 2] = baseRgb[2] * 0.44 * dark;
    } else if (
      st === SUBTAG_NOSE &&
      vy < nostrilShadeCenterY + 0.0042 * sculptMeta.sH &&
      vz > nostrilMinZ &&
      vz < noseMetrics.tipZ - 0.0038 * sculptMeta.sH
    ) {
      const colMask = smoothstep(nostrilCenterX * 0.44, nostrilCenterX * 0.84, ax);
      const nosD =
        colMask *
        Math.exp(-Math.pow((ax - nostrilCenterX) / (0.0023 * sculptMeta.sH), 2)) *
        Math.exp(-Math.pow((vy - nostrilShadeCenterY) / (0.0032 * sculptMeta.sH), 2));
      const dark = 1.0 - 0.44 * nosD;
      workingMesh.colors[i * 3] = baseRgb[0] * mBoost * dark;
      workingMesh.colors[i * 3 + 1] = baseRgb[1] * mBoost * dark * (1.0 - 0.06 * nosD);
      workingMesh.colors[i * 3 + 2] = baseRgb[2] * mBoost * dark * (1.0 - 0.06 * nosD);
    } else if (st === SUBTAG_LIP_SEAM && vz > 0.03 * sculptMeta.sH) {
      const lyf = (vy - sculptMeta.yChin) / sculptMeta.headH;
      const lipEnv =
        Math.exp(-Math.pow(ax / (0.0235 * sculptMeta.sH), 2.1)) *
        Math.exp(-Math.pow((lyf - 0.244) / 0.036, 2));
      workingMesh.colors[i * 3] = baseRgb[0] * (1.0 + 0.04 * lipEnv) * mBoost;
      workingMesh.colors[i * 3 + 1] = baseRgb[1] * (1.0 - 0.15 * lipEnv) * mBoost;
      workingMesh.colors[i * 3 + 2] = baseRgb[2] * (1.0 - 0.13 * lipEnv) * mBoost;
    } else if (st === SUBTAG_EYELID_RIM) {
      workingMesh.colors[i * 3] = baseRgb[0] * 0.96 * mBoost;
      workingMesh.colors[i * 3 + 1] = baseRgb[1] * 0.93 * mBoost;
      workingMesh.colors[i * 3 + 2] = baseRgb[2] * 0.93 * mBoost;
    } else {
      workingMesh.colors[i * 3] = baseRgb[0] * mBoost;
      workingMesh.colors[i * 3 + 1] = baseRgb[1] * mBoost;
      workingMesh.colors[i * 3 + 2] = baseRgb[2] * mBoost;
    }
  }

  const triResult = triangulateQuadMesh(workingMesh, {
    clampGroundY: true,
    quadSmoothNormals: true,
  });

  // 4b. Blend exact analytic C² SDF normals onto projected head/torso vertices
  const finalMesh = triResult.mesh;
  if (v21Res && ctrl.v21Sculpt.normalTransfer > 0.005) {
    const nt = ctrl.v21Sculpt.normalTransfer;
    const nrm = finalMesh.normals;
    const bn = v21Res.bakedNormals;
    const nwArr = v21Res.normalWeights;
    const vCountN = nwArr.length;
    for (let i = 0; i < vCountN; i++) {
      const w = nwArr[i] * nt;
      if (w <= 0.005) continue;
      const o = i * 3;
      const nx = nrm[o] * (1 - w) + bn[o] * w;
      const ny = nrm[o + 1] * (1 - w) + bn[o + 1] * w;
      const nz = nrm[o + 2] * (1 - w) + bn[o + 2] * w;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (len > 1e-6) {
        nrm[o] = nx / len;
        nrm[o + 1] = ny / len;
        nrm[o + 2] = nz / len;
      }
    }
  }

  // 4c. Blend analytic C² SDF normals onto projected foot & toe vertices
  if (footSdfRes && footSdfRes.projectedVertexCount > 0) {
    const nrm = finalMesh.normals;
    const bn = footSdfRes.bakedNormals;
    const nwArr = footSdfRes.normalWeights;
    const vCountN = nwArr.length;
    for (let i = 0; i < vCountN; i++) {
      const w = nwArr[i];
      if (w <= 0.005) continue;
      const o = i * 3;
      const nx = nrm[o] * (1 - w) + bn[o] * w;
      const ny = nrm[o + 1] * (1 - w) + bn[o + 1] * w;
      const nz = nrm[o + 2] * (1 - w) + bn[o + 2] * w;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (len > 1e-6) {
        nrm[o] = nx / len;
        nrm[o + 1] = ny / len;
        nrm[o + 2] = nz / len;
      }
    }
  }

  // 4d. Crease Anti-Aliasing Normal Pass on torso, axilla, pelvis & upper-thigh diagonal seams
  if (lodId !== 'npc-low') {
    const nrm = finalMesh.normals;
    const pos = finalMesh.positions;
    const rIds = finalMesh.regionIds ?? workingMesh.regionIds;
    const vCntN = pos.length / 3;
    const adjN: number[][] = Array.from({ length: vCntN }, () => []);
    const qN = workingMesh.quads;
    for (let f = 0; f < qN.length; f += 4) {
      const a = qN[f];
      const b = qN[f + 1];
      const c = qN[f + 2];
      const d = qN[f + 3];
      adjN[a].push(b, d);
      adjN[b].push(a, c);
      adjN[c].push(b, d);
      adjN[d].push(c, a);
    }
    const groinFloorY = sculptMeta.yCrotch - 0.12 * sculptMeta.sH;
    for (let pass = 0; pass < 2; pass++) {
      const snapN = Float32Array.from(nrm);
      for (let i = 0; i < vCntN; i++) {
        const reg = rIds[i];
        if (reg !== 2 && reg !== 4 && reg !== 5 && reg !== 9) continue;
        if (reg === 9 && pos[i * 3 + 1] < groinFloorY) continue;
        const nbs = adjN[i];
        if (nbs.length === 0) continue;
        const o = i * 3;
        const ix = snapN[o];
        const iy = snapN[o + 1];
        const iz = snapN[o + 2];
        let minDot = 1.0;
        let ax = 0;
        let ay = 0;
        let az = 0;
        for (let j = 0; j < nbs.length; j++) {
          const v = nbs[j] * 3;
          const jx = snapN[v];
          const jy = snapN[v + 1];
          const jz = snapN[v + 2];
          const d = ix * jx + iy * jy + iz * jz;
          if (d < minDot) minDot = d;
          ax += jx;
          ay += jy;
          az += jz;
        }
        // Only smooth across curved high-dihedral seams (>14 deg across an edge)
        if (minDot >= 0.97) continue;
        const blend = smoothstep(0.97, 0.78, minDot) * 0.52;
        const inv = 1.0 / nbs.length;
        const isMid = Math.abs(pos[o]) < 1e-4;
        const bx = isMid ? 0 : ix * (1 - blend) + ax * inv * blend;
        const by = iy * (1 - blend) + ay * inv * blend;
        const bz = iz * (1 - blend) + az * inv * blend;
        const len = Math.sqrt(bx * bx + by * by + bz * bz);
        if (len > 1e-6) {
          nrm[o] = bx / len;
          nrm[o + 1] = by / len;
          nrm[o + 2] = bz / len;
        }
      }
    }
  }

  // Shift quadMesh positions & landmarks identically by yOffsetApplied
  const yOff = triResult.yOffsetApplied;
  if (yOff !== 0) {
    for (let i = 1; i < workingMesh.positions.length; i += 3) {
      workingMesh.positions[i] += yOff;
    }
    weaponGripL[1] += yOff;
    weaponGripR[1] += yOff;
  }

  const leftArmIds = new Set(['shoulder_L', 'elbow_L', 'wrist_L', 'hand_L']);
  const rightArmIds = new Set(['shoulder_R', 'elbow_R', 'wrist_R', 'hand_R']);
  const landmarks: AnatomicalLandmark[] = landmarksRaw.map((lm) => {
    let lx = lm.position[0];
    let ly = lm.id === 'root' ? 0 : lm.position[1] + yOff;
    let lz = lm.position[2];
    if (v21Res) {
      const tw = ctrl.v21Sculpt.torsoStrength;
      const hw = ctrl.v21Sculpt.headStrength;
      if (lm.id === 'pelvis') {
        ly = ly * (1 - tw) + (v21Res.alignedLandmarkY.pelvis + yOff) * tw;
      } else if (lm.id === 'spine') {
        ly = ly * (1 - tw) + (v21Res.alignedLandmarkY.spine + yOff) * tw;
      } else if (lm.id === 'chest') {
        ly = ly * (1 - tw) + (v21Res.alignedLandmarkY.chest + yOff) * tw;
      } else if (lm.id === 'clavicle_L' || lm.id === 'clavicle_R') {
        ly = ly * (1 - tw) + (v21Res.alignedLandmarkY.clavicle + yOff) * tw;
      } else if (lm.id === 'neck') {
        const nw = 0.5 * (tw + hw);
        ly = ly * (1 - nw) + (v21Res.alignedLandmarkY.neck + yOff) * nw;
      } else if (lm.id === 'head') {
        ly = ly * (1 - hw) + (v21Res.alignedLandmarkY.head + yOff) * hw;
      } else if (leftArmIds.has(lm.id)) {
        lx += v21Res.armShiftL[0];
        ly += v21Res.armShiftL[1];
        lz += v21Res.armShiftL[2];
      } else if (rightArmIds.has(lm.id)) {
        lx += v21Res.armShiftR[0];
        ly += v21Res.armShiftR[1];
        lz += v21Res.armShiftR[2];
      }
    }
    return {
      ...lm,
      position: [lx, ly, lz],
    };
  });

  // 4d. Apply realistic cranial-egg normal blending across broad facial planes (both F & M)
  applyRealisticSmoothFaceNormals(finalMesh, landmarks, ctrl.faceLab.smoothNormalBlend);

  // 4e. Bilateral temple-junction normal continuity, nose ratio validation & exact face framing
  const faceFrame = measureHeadFrame(finalMesh, landmarks, workingMesh.subTags);
  const faceValidation = checkTempleNormals(finalMesh, landmarks, workingMesh.subTags);

  // 5. Real un-hardcoded audits on BOTH quad mesh & triangulated MeshData
  const quadAudit = auditQuadTopology(workingMesh);
  const triValidation = validateMesh(finalMesh, { checkSelfIntersections: false });

  if (quadAudit.inconsistentOrientationEdgeCount > 0) {
    warnings.push(`${quadAudit.inconsistentOrientationEdgeCount} inconsistent quad edges detected`);
  }
  if (quadAudit.unusedVertices > 0) {
    warnings.push(`${quadAudit.unusedVertices} unused vertices detected`);
  }
  if (quadAudit.degenerateQuadCount > 0) {
    warnings.push(`${quadAudit.degenerateQuadCount} degenerate quads detected`);
  }

  // Smoothstep check retained solely for unused import guard removal
  void smoothstep;

  const actualHeightMetres = finalMesh.bounds.max[1] - finalMesh.bounds.min[1];
  const generationMs = performance.now() - tStart;

  return {
    engineVersion: 'm04.2-quad',
    mesh: finalMesh,
    quadMesh: workingMesh,
    quadWirePositions: triResult.quadWirePositions,
    quadAudit,
    preRepairUnusedVertices: repaired.removedVertices,
    repairedFlippedQuads: repaired.orientation.flippedQuadCount,
    subdivisionLevels: subdivLevels,
    fingerCount,
    toeCount,
    chestMetrics,
    earMetrics,
    noseMetrics,
    weaponGripL,
    weaponGripR,
    muscleMask,
    v21Metrics: v21Res
      ? {
          enabled: true,
          bakeMs: v21Res.bakeMs,
          projectedVertexCount: v21Res.projectedVertexCount,
          meanResidualError: v21Res.meanResidualError,
          maxSymErrMm: v21Res.maxSymErrMm,
        }
      : { enabled: false, bakeMs: 0, projectedVertexCount: 0, meanResidualError: 0, maxSymErrMm: 0 },
    faceValidation,
    faceFrame,
    landmarks,
    warnings,
    stats: {
      engineId: 'procedural-mesh',
      experimental: true,
      vertexCount: finalMesh.positions.length / 3,
      triangleCount: finalMesh.indices.length / 3,
      generationMs,
      lodProfile: lodId === 'sculpting-preview' ? 'hero-high' : lodId,
      isWatertight: quadAudit.isWatertight && triValidation.isWatertight,
      isManifold: quadAudit.isManifold && triValidation.isManifold,
      connectedComponents: quadAudit.connectedComponentCount,
      actualHeightMetres,
    },
  };
}
