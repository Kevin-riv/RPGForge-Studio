import {
  buildSweepFrame,
  ManifoldCageBuilder,
} from '../geometry/cageBuilder';
import {
  addVec3,
  bell,
  clamp,
  dotVec3,
  hermiteTable,
  hexToLinearRgb,
  lengthVec3,
  mix,
  normalizeVec3,
  scaleVec3,
  SeededRng,
  smoothstep,
  subVec3,
  TAU,
  Vec3,
} from '../geometry/math';
import { validateMesh } from '../geometry/validation';
import {
  AnatomicalLandmark,
  GenerationResult,
} from '../types';
import { ANATOMICAL_COORDINATE_CONVENTIONS } from './conventions';
import {
  FULL_BODY_LOD_PROFILES,
  FullBodyParams,
  LodProfileSpec,
  sanitizeFullBodyParams,
} from './presets';
import { computeAnatomicalProportions } from './proportions';
import {
  AnatomicalRegionId,
  computeSculptMixFactors,
  evaluateTorsoSurfaceSculpt,
} from './sculptFields';

function resolveLodSpec(params: FullBodyParams): LodProfileSpec {
  if (params.lodProfile !== 'custom') {
    return FULL_BODY_LOD_PROFILES[params.lodProfile];
  }
  const s = clamp(params.detailScale, 0.5, 2.2);
  const dC = Math.max(2, Math.round(mix(1, 3, (s - 0.5) / 1.7)) * 2);
  const dR = Math.max(2, Math.round(mix(2, 6, (s - 0.5) / 1.7)));
  const torsoRadial = Math.max(16, Math.round((16 + (s - 0.5) * 18) / 4) * 4);
  return {
    id: 'player-medium',
    label: 'Custom',
    targetBudget: 'Custom',
    torsoRadial,
    torsoRings: Math.max(14, Math.round(16 + (s - 0.5) * 20)),
    limbRadial: 2 * (dR + dC),
    armRings: Math.max(12, Math.round(14 + (s - 0.5) * 18)),
    legRings: Math.max(14, Math.round(16 + (s - 0.5) * 20)),
    footRings: Math.max(7, Math.round(7 + (s - 0.5) * 6)),
    neckRings: Math.max(5, Math.round(5 + (s - 0.5) * 5)),
    headRings: Math.max(8, Math.round(8 + (s - 0.5) * 10)),
    fingerMode: s >= 1.35 ? 'five-digit' : s >= 0.9 ? 'index-split' : 'mitten',
    detailScale: s,
  };
}

/**
 * Generates a layered, anatomically sculpted, watertight single-component humanoid mesh:
 *   Layer 1: Landmark-driven adult proportion system (`proportions.ts`)
 *   Layer 2: Primary skeletal & structural cross-section volumes
 *   Layer 3: Secondary muscular & adipose volumetric fields (`sculptFields.ts`)
 *   Layer 4: Deformation-friendly edge loops & continuous manifold junctions
 *   Layer 5: Welded smooth normals, exact y=0 grounding & 24 rig landmarks
 */
export function generateProceduralBody(
  rawParams: Partial<FullBodyParams> = {}
): GenerationResult {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const params = sanitizeFullBodyParams(rawParams);
  const lod = resolveLodSpec(params);
  const rng = new SeededRng(params.seed);

  // Layer 1: Resolve hierarchical proportions & skeletal Y/X landmarks
  const prop = computeAnatomicalProportions(params);
  const isFemale = params.sex === 'female';
  const postureOffsetZ = rng.signed() * 0.0012;

  // Sculpting mix weights (Muscularity & Body Fat operate independently!)
  const {
    muscleGain,
    fatGain,
    grooveSharpness,
    refinement,
  } = computeSculptMixFactors(
    params.muscularity,
    params.bodyFat,
    params.anatomicalRefinement ?? 1.0
  );

  const ankleHeight = prop.ankleHeight;
  const headHeight = prop.headHeight;
  const yFloor = prop.yFloor;
  const yLegTop = prop.yHipJoint;
  const yCrotchSaddle = prop.yCrotchSaddle;
  const yTorsoBottom = yCrotchSaddle;
  const yTorsoTop = prop.yTorsoTop;
  const torsoSpanY = Math.max(0.32, yTorsoTop - yTorsoBottom);
  const yNeckTop = prop.yNeckTop;
  const yHeadTop = prop.yHeadTop;

  const hipHalf = prop.hipHalf;
  const waistHalf = prop.waistHalf;
  const chestHalf = prop.chestHalf;
  const shoulderHalf = prop.shoulderHalf;
  const thighR = params.thighThickness * 0.5;
  const hipJointX = prop.hipJointX;
  const ankleX = prop.ankleX;
  const depthScale = params.chestDepth / 0.24;

  // Upright natural spinal S-curve (gentle kyphosis & lumbar lordosis without sharp kinks)
  const spineCenterZ = (v: number): number => {
    const pelvicForward = 0.004 * bell((v - 0.06) / 0.14);
    const lumbar = mix(0.011, 0.007, refinement) * bell((v - 0.34) / 0.22);
    const thoracic = mix(-0.008, -0.0032, refinement) * bell((v - 0.72) / 0.26);
    const cervicalForward = 0.008 * smoothstep(0.84, 1.0, v);
    return pelvicForward + lumbar + thoracic + cervicalForward + postureOffsetZ;
  };

  // Layer 2: Primary skeletal/body envelope stations for torso
  const hipFrontD = 0.094 * depthScale * (1 + fatGain * 0.13);
  const hipBackD = 0.104 * depthScale * (isFemale ? 1.10 : 0.99) * (1 + fatGain * 0.14 + muscleGain * 0.04);
  const waistFrontD =
    0.072 * depthScale * mix(0.86, 1.08, params.waistWidth / Math.max(0.2, params.chestWidth)) * (1 + fatGain * 0.22);
  const waistBackD = 0.072 * depthScale * (1 + fatGain * 0.12);
  const chestFrontD = 0.118 * depthScale * (1 + fatGain * 0.08 + muscleGain * 0.04);
  const chestBackD = 0.112 * depthScale * (0.96 + muscleGain * 0.08 + fatGain * 0.08);
  const neckD = clamp(params.neckRadius * 1.04, 0.036, 0.10);
  const shoulderDropShift = (params.shoulderSlope - 0.34) * 0.022;

  // Smooth continuous trochanter-to-thigh curve without hip-shelf pinching
  const crotchRimHalfW = mix(hipHalf * 0.90, hipJointX + thighR * 0.98, 0.58 * refinement);
  const torsoStations: number[][] = [
    // v,    halfW,                                     frontD,                           backD,                            superP
    [0.00, crotchRimHalfW,                              hipFrontD * 0.78,                 hipBackD * 0.85,                  2.05], // perineum / subgluteal flow
    [0.08, mix(crotchRimHalfW, hipHalf * 0.99, 0.82),   hipFrontD * 0.93,                 hipBackD * 1.00,                  2.14], // greater trochanter / mid-glute
    [0.20, mix(hipHalf * 0.96, waistHalf, 0.30),        mix(hipFrontD, waistFrontD, 0.38), mix(hipBackD, waistBackD, 0.45), 2.10], // iliac crest / sacral transition
    [0.36, waistHalf,                                   waistFrontD,                      waistBackD,                       2.02], // umbilicus / lumbar waist
    [0.51, mix(waistHalf, chestHalf, 0.48),             mix(waistFrontD, chestFrontD, 0.50), mix(waistBackD, chestBackD, 0.48), 2.22], // lower ribcage arch
    [0.65, chestHalf * 0.99,                            chestFrontD * 0.99,               chestBackD * 0.98,                2.40], // bust / mid-sternum
    [0.76, mix(chestHalf, shoulderHalf, 0.56),          chestFrontD * 0.95,               chestBackD * 0.98,                2.54], // upper chest / axilla
    [0.86 - shoulderDropShift, shoulderHalf,            chestFrontD * 0.72,               chestBackD * 0.80,                2.64], // acromion shelf / clavicles
    [0.935, mix(shoulderHalf, params.neckRadius, 0.66), neckD * 1.24,                     neckD * 1.32,                     2.16], // trapezius slope
    [1.00, params.neckRadius,                           neckD * 1.00,                     neckD * 1.02,                     2.00], // C7 / clavicle collar base
  ];

  const evalTorsoPos = (u: number, v: number): Vec3 => {
    const theta = u * TAU;
    const s = Math.sin(theta);
    const c = Math.cos(theta);

    const halfW = Math.max(0.03, hermiteTable(torsoStations, v, 1));
    const frontD = Math.max(0.022, hermiteTable(torsoStations, v, 2));
    const backD = Math.max(0.022, hermiteTable(torsoStations, v, 3));
    const p = clamp(hermiteTable(torsoStations, v, 4), 1.7, 3.1);
    const exp = 2 / p;

    const sx = Math.sign(s) * Math.pow(Math.abs(s), exp);
    const czBase = Math.sign(c) * Math.pow(Math.abs(c), exp);

    const yBase = yTorsoBottom + v * torsoSpanY;
    const zCtr = spineCenterZ(v);

    // Subtle lateral rib-to-waist taper
    const flankPinch =
      0.038 * smoothstep(0.28, 0.68, v) * (1 - smoothstep(0.74, 0.90, v)) * smoothstep(0.65, 1.0, Math.abs(sx));
    let x = sx * halfW * (1 - flankPinch);

    const frontW = smoothstep(-0.22, 0.22, c);
    const depth = mix(backD, frontD, frontW);
    let z = zCtr + czBase * depth;
    let y = yBase;

    // Layer 3: Independent muscular & adipose surface sculpting
    const sculpt = evaluateTorsoSurfaceSculpt({
      v,
      sinT: s,
      cosT: c,
      isFemale,
      muscleGain,
      fatGain,
      grooveSharpness,
      refinement,
      chestScale: chestHalf / 0.165,
      massScale: params.bodyMassScale,
    });
    x += sculpt.dX;
    y += sculpt.dY;
    z += sculpt.dZ;

    return { x, y, z };
  };

  const torsoRegionForV = (v: number): AnatomicalRegionId => {
    if (v < 0.22) return 4; // Pelvis & Glutes
    if (v < 0.48) return 3; // Abdomen & Obliques
    if (v > 0.93) return 1; // Neck transition
    return 2;               // Upper Torso / Chest / Back
  };

  const baseLin = hexToLinearRgb(params.skinToneHex);
  const cage = new ManifoldCageBuilder(params.skinToneHex);
  const skinColor = (shade = 1.0): [number, number, number] => [
    clamp(baseLin[0] * shade, 0, 1),
    clamp(baseLin[1] * shade, 0, 1),
    clamp(baseLin[2] * shade, 0, 1),
  ];

  // =========================================================================
  // 1. TORSO CAGE WITH LEFT (+X) & RIGHT (-X) SHOULDER WINDOW PORTS
  // =========================================================================
  const cols = lod.torsoRadial;
  const rows = lod.torsoRings;
  const halfLimb = lod.limbRadial / 2;
  const dC = Math.max(2, Math.round(halfLimb / 4) * 2);
  const dR = Math.max(2, halfLimb - dC);

  const rSh0 = clamp(Math.round(rows * 0.72), 2, Math.max(2, rows - dR - 2));
  const rSh1 = rSh0 + dR;
  const cLeftCenter = cols / 4;
  const cRightCenter = (3 * cols) / 4;
  const cL0 = cLeftCenter - Math.floor(dC / 2);
  const cL1 = cL0 + dC;
  const cR0 = cRightCenter - Math.floor(dC / 2);
  const cR1 = cR0 + dC;

  const torsoRings: number[][] = [];
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const reg = torsoRegionForV(v);
    const ring: number[] = [];
    for (let c = 0; c < cols; c++) {
      const u = c / cols;
      const pos = evalTorsoPos(u, v);
      ring.push(cage.addVertex(pos, [u, v * 0.45 + 0.25], skinColor(0.95 + 0.05 * v), reg));
    }
    torsoRings.push(ring);
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const inLeftPort = r >= rSh0 && r < rSh1 && c >= cL0 && c < cL1;
      const inRightPort = r >= rSh0 && r < rSh1 && c >= cR0 && c < cR1;
      if (inLeftPort || inRightPort) continue;

      const cn = (c + 1) % cols;
      cage.addQuad(
        torsoRings[r][c],
        torsoRings[r][cn],
        torsoRings[r + 1][cn],
        torsoRings[r + 1][c]
      );
    }
  }

  const shoulderPortL = cage.extractGridWindowPort(torsoRings, rSh0, rSh1, cL0, cL1);
  const shoulderPortR = cage.extractGridWindowPort(torsoRings, rSh0, rSh1, cR0, cR1);

  // Relax shoulder port rim subtly into deltoid dome & anterior/posterior axillary folds
  for (const [port, sideSign] of [
    [shoulderPortL, 1],
    [shoulderPortR, -1],
  ] as const) {
    const center = cage.computeLoopCentroid(port);
    for (const vIdx of port) {
      const p = cage.positionOf(vIdx);
      const dy = p.y - center.y;
      const dz = p.z - center.z;
      const ang = Math.atan2(dy, dz);
      const deltoidCap = sideSign * mix(0.012, 0.016, muscleGain) * Math.max(0, Math.sin(ang));
      const armpitTuck = -sideSign * 0.008 * Math.max(0, -Math.sin(ang));
      cage.setPosition(vIdx, {
        x: p.x + deltoidCap + armpitTuck,
        y: p.y,
        z: p.z,
      });
    }
    cage.relaxVertices(new Set(port), 2, 0.24);
  }

  // =========================================================================
  // 2. CONTINUOUS NECK & UPRIGHT FRANKFURT-HORIZONTAL HEAD (Seamless occiput/jaw)
  // =========================================================================
  const neckBaseLoop = torsoRings[rows];
  let prevHeadLoop = neckBaseLoop;
  const neckBaseRadius = params.neckRadius;
  const headCenterZ0 = spineCenterZ(1.0);

  for (let s = 1; s <= lod.neckRings; s++) {
    const t = s / lod.neckRings;
    const y = mix(yTorsoTop, yNeckTop, t);
    const rx = neckBaseRadius * (1.0 - 0.09 * Math.sin(t * Math.PI) + 0.04 * smoothstep(0.55, 1.0, t));
    const rz = rx * mix(1.02, 1.12, smoothstep(0.55, 1.0, t));
    // Gentle cervical anterior slope (+0.008m at top of neck)
    const cz = headCenterZ0 + 0.008 * smoothstep(0.0, 1.0, t);
    const loop: number[] = [];
    for (let c = 0; c < cols; c++) {
      const theta = (c / cols) * TAU;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      // Sternocleidomastoid V-cords from behind mastoid down toward jugular notch
      const targetS = mix(0.18, 0.65, t);
      const scm =
        cosT > 0.05
          ? 0.003 * (0.3 + 0.7 * muscleGain) * refinement * bell((Math.abs(sinT) - targetS) / 0.18) * Math.sin(t * Math.PI)
          : 0;
      const throatSlope = cosT > 0.35 ? 0.004 * smoothstep(0.6, 1.0, t) * cosT : 0;
      loop.push(
        cage.addVertex(
          {
            x: sinT * rx,
            y,
            z: cz + cosT * (rz + scm) + throatSlope,
          },
          [c / cols, 0.72 + t * 0.08],
          skinColor(0.99),
          1 // Neck
        )
      );
    }
    cage.bridgeLoops(prevHeadLoop, loop);
    prevHeadLoop = loop;
  }

  // Head silhouette anchored cleanly on upper neck top (strict C1 continuity at nape & throat!)
  const jawWidthFactor = mix(1.05, 0.82, params.jawTaper);
  const craniumHalfW = headHeight * 0.42 * params.craniumWidthRatio;
  const craniumHalfD = headHeight * 0.47;
  const neckTopZ = headCenterZ0 + 0.008;
  const neckTopRx = neckBaseRadius * 1.04;
  const neckTopRz = neckTopRx * 1.12;
  const neckMatchRx = neckTopRx / Math.max(0.03, craniumHalfW);
  const neckMatchZ = neckTopRz / Math.max(0.04, craniumHalfD);

  // [ht, rxFactor, frontZFactor, backZFactor, centerZOffset, superellipseP, jawSquaring]
  const headProfile: number[][] = [
    [0.00, neckMatchRx,                                   neckMatchZ + 0.03,                       neckMatchZ,                           0.000, 2.00, 0.0], // Exact neck top collar
    [0.09, mix(neckMatchRx, 0.82 * jawWidthFactor, 0.36), mix(neckMatchZ + 0.03, 0.84, 0.38),      neckMatchZ * 1.01 + 0.03,             0.002, 2.06, 0.2], // Smooth nape/submental sweep (no pinch!)
    [0.21, 0.84 * jawWidthFactor,                         0.91,                                    Math.max(neckMatchZ * 1.04, 0.82),    0.007, 2.18, 0.9], // Chin & mandible angle
    [0.37, 0.94 * mix(1.0, jawWidthFactor, 0.42),         0.95,                                    0.93,                                 0.008, 2.14, 0.4], // Cheeks / zygomatic arch
    [0.55, 1.00,                                          0.94,                                    1.00,                                 0.007, 2.08, 0.1], // Eye line / occiput bulge
    [0.73, 0.96,                                          0.90,                                    0.98,                                 0.003, 2.02, 0.0], // Forehead / upper cranium
    [0.88, 0.74,                                          0.68,                                    0.77,                                -0.003, 2.00, 0.0], // Parietal dome
    [0.96, 0.45,                                          0.41,                                    0.45,                                -0.005, 2.00, 0.0], // Rounded crown pre-cap
  ];

  const facePlaneZ = neckTopZ;
  for (let s = 1; s <= lod.headRings; s++) {
    const t = s / lod.headRings;
    const ht = clamp(t * 0.96, 0, 0.96);
    const y = mix(yNeckTop, yHeadTop - headHeight * 0.032, t);
    const rx = craniumHalfW * hermiteTable(headProfile, ht, 1);
    const fz = craniumHalfD * hermiteTable(headProfile, ht, 2);
    const bz = craniumHalfD * hermiteTable(headProfile, ht, 3);
    const zOff = hermiteTable(headProfile, ht, 4);
    const pHead = clamp(hermiteTable(headProfile, ht, 5), 1.8, 2.5);
    const jawSq = hermiteTable(headProfile, ht, 6);
    const exp = 2 / pHead;

    const loop: number[] = [];
    for (let c = 0; c < cols; c++) {
      const theta = (c / cols) * TAU;
      const sn = Math.sin(theta);
      const cs = Math.cos(theta);
      const sx = Math.sign(sn) * Math.pow(Math.abs(sn), exp);
      const cz = Math.sign(cs) * Math.pow(Math.abs(cs), exp);
      let d = mix(bz, fz, smoothstep(-0.2, 0.2, cs));

      if (cs > 0) {
        const chinForward = 0.007 * jawSq * bell(sn / 0.34);
        const flatFace = -0.003 * smoothstep(0.55, 0.95, cs) * bell((ht - 0.48) / 0.22);
        const browRidge = 0.005 * bell((ht - 0.61) / 0.09) * smoothstep(0.32, 0.92, cs);
        d += chinForward + flatFace + browRidge;
      }

      loop.push(
        cage.addVertex(
          { x: sx * rx, y, z: facePlaneZ + zOff + cz * d },
          [c / cols, 0.8 + t * 0.2],
          skinColor(1.01),
          0 // Head
        )
      );
    }
    cage.bridgeLoops(prevHeadLoop, loop);
    prevHeadLoop = loop;
  }
  const topCentroid = cage.computeLoopCentroid(prevHeadLoop);
  cage.capLoop(prevHeadLoop, 1, { x: 0, y: clamp(yHeadTop - topCentroid.y, 0.003, headHeight * 0.038), z: 0 }, [0.5, 1.0], 0);

  // =========================================================================
  // 3. PELVIS BIFURCATION -> THIGHS -> KNEES -> CALVES -> ANKLES -> FEET
  // =========================================================================
  const pelvisRing = torsoRings[0];
  const halfRingVerts = cols / 2;
  const saddleCount = lod.id === 'npc-low' ? 2 : lod.id === 'player-medium' ? 3 : 4;
  const crotchHalfGapX = clamp(hipHalf * 0.088, 0.014, 0.026);

  const pFront = cage.positionOf(pelvisRing[0]);
  const pBack = cage.positionOf(pelvisRing[halfRingVerts]);
  const saddleL: Vec3[] = [];
  const saddleR: Vec3[] = [];
  for (let s = 1; s <= saddleCount; s++) {
    const t = s / (saddleCount + 1);
    const dip = -0.007 * Math.sin(t * Math.PI);
    const z = mix(pFront.z, pBack.z, t);
    const y = mix(pFront.y, pBack.y, t) + dip;
    saddleL.push({ x: crotchHalfGapX, y, z });
    saddleR.push({ x: -crotchHalfGapX, y, z });
  }

  const { branchA: hipPortL, branchB: hipPortR } = cage.bifurcateLoop(
    pelvisRing,
    0,
    halfRingVerts,
    saddleL,
    saddleR,
    'against-loop-normal',
    0.5,
    4 // Pelvis saddle
  );

  const yKnee = prop.yKnee;
  const kneeHalf = params.kneeWidth * 0.5;
  const calfHalf = params.calfThickness * 0.5;
  const ankleHalf = params.ankleWidth * 0.5;
  const footHalfW = params.footWidth * 0.5;

  // Smooth lateral thigh sweep from trochanter -> rectus femoris -> knee without upper pinch
  const legStations: number[][] = [
    // t,     halfX,                                    frontZ,                             backZ,                              centerZOff
    [0.00, thighR * 1.07,                              thighR * 0.99,                      thighR * 1.15,                      0.000], // upper hip/subgluteal continuity
    [0.14, thighR * 1.04,                              thighR * 0.98,                      thighR * 1.07,                      0.006], // upper hamstring / vastus bridge
    [0.26, thighR * (0.98 + muscleGain * 0.04 + fatGain * 0.04), thighR * (0.97 + muscleGain * 0.05), thighR * 0.99,         0.010], // mid-thigh quad/hamstring
    [0.44, mix(thighR, kneeHalf, 0.72),                kneeHalf * 1.02,                    kneeHalf * 0.90,                    0.011], // vastus medialis / supra-patella
    [0.50, kneeHalf * 0.94,                            kneeHalf * 1.03,                    kneeHalf * 0.86,                    0.011], // knee / patella
    [0.67, calfHalf * (0.95 + muscleGain * 0.06),      calfHalf * 0.86,                    calfHalf * (1.10 + muscleGain * 0.05), -0.007], // gastrocnemius
    [0.83, mix(calfHalf, ankleHalf, 0.62),             ankleHalf * 1.04,                   ankleHalf * 1.12,                   -0.005], // soleus / achilles taper
    [0.96, ankleHalf * 0.96,                           ankleHalf * 1.08,                   ankleHalf * 1.12,                   -0.004], // malleoli widening hint
    [1.00, ankleHalf * 0.93,                           ankleHalf * 1.08,                   ankleHalf * 1.10,                   -0.004], // ankle collar base
  ];

  const legSides: [number[], 1 | -1, string][] = [
    [hipPortL, 1, 'L'],
    [hipPortR, -1, 'R'],
  ];

  const jointCenters = {
    hipL: [hipJointX, yLegTop, 0] as [number, number, number],
    hipR: [-hipJointX, yLegTop, 0] as [number, number, number],
    kneeL: [prop.kneeX, yKnee, 0.011] as [number, number, number],
    kneeR: [-prop.kneeX, yKnee, 0.011] as [number, number, number],
    ankleL: [ankleX, ankleHeight, -0.004] as [number, number, number],
    ankleR: [-ankleX, ankleHeight, -0.004] as [number, number, number],
    footL: [ankleX, 0.024, params.footLength * 0.36] as [number, number, number],
    footR: [-ankleX, 0.024, params.footLength * 0.36] as [number, number, number],
  };

  for (const [hipPort, sideSign] of legSides) {
    const portPos = hipPort.map((idx) => cage.positionOf(idx));
    const portCenter = cage.computeLoopCentroid(hipPort);
    const portAngles = portPos.map((p) => Math.atan2(p.x - portCenter.x, p.z - portCenter.z));
    const legLoopLen = hipPort.length;

    let prevLegLoop = hipPort;
    let lastAnkleCenterX = sideSign * ankleX;

    for (let s = 1; s <= lod.legRings; s++) {
      const t = s / lod.legRings;
      const y = mix(yCrotchSaddle, ankleHeight, t);
      const centerX = sideSign * mix(portCenter.x * sideSign, ankleX, smoothstep(0.0, 0.90, t));
      const rx = Math.max(0.02, hermiteTable(legStations, t, 1));
      const fz = Math.max(0.02, hermiteTable(legStations, t, 2));
      const bz = Math.max(0.02, hermiteTable(legStations, t, 3));
      const zCtr = mix(portCenter.z, 0, smoothstep(0, 0.25, t)) + hermiteTable(legStations, t, 4);

      const morph = smoothstep(0.0, 0.34, t);
      const reg: AnatomicalRegionId = t < 0.44 ? 9 : t < 0.92 ? 10 : 11;
      const ring: number[] = [];

      for (let k = 0; k < legLoopLen; k++) {
        const ang = portAngles[k];
        const sn = Math.sin(ang);
        const cs = Math.cos(ang);
        const frontW = smoothstep(-0.22, 0.22, cs);
        let radX = rx;
        let radZ = mix(bz, fz, frontW);

        // Medial thigh adductor taper (guarantees clean separation + natural inner curve)
        if (t < 0.46 && sn * sideSign < -0.1) {
          const medialWeight = smoothstep(-0.1, -0.95, sn * sideSign) * (1 - smoothstep(0.16, 0.46, t));
          radX *= 1 - 0.14 * medialWeight;
        }
        // Vastus lateralis outer thigh curve (smooth convex sweep from trochanter without sharp bulge)
        if (t > 0.06 && t < 0.42 && sn * sideSign > 0.25) {
          radX += 0.004 * (0.3 + 0.7 * muscleGain) * refinement * bell((t - 0.22) / 0.16) * smoothstep(0.25, 0.95, sn * sideSign);
        }
        // Rectus femoris anterior thigh curve
        if (t > 0.08 && t < 0.44 && cs > 0.25) {
          radZ += 0.0055 * (0.3 + 0.7 * muscleGain) * refinement * bell((t - 0.26) / 0.14) * smoothstep(0.3, 0.95, cs);
        }
        // Vastus medialis teardrop bulge just above medial knee
        if (t > 0.30 && t < 0.48 && sn * sideSign < -0.2 && cs > 0.1) {
          radX += 0.0038 * muscleGain * refinement * bell((t - 0.40) / 0.06);
          radZ += 0.0038 * muscleGain * refinement * bell((t - 0.40) / 0.06);
        }
        // Knee patella & subpatellar tendon + popliteal fossa (rear hollow)
        if (Math.abs(t - 0.49) < 0.09) {
          if (cs > 0.35) {
            radZ += 0.0042 * refinement * bell((t - 0.49) / 0.04) * smoothstep(0.35, 0.95, cs);
          } else if (cs < -0.35) {
            radZ -= 0.0028 * refinement * bell((t - 0.50) / 0.05) * smoothstep(-0.35, -0.95, cs);
          }
        }
        // Smooth double-headed gastrocnemius + soleus + anterior tibia shin crest
        if (t > 0.52 && t < 0.87) {
          if (cs < -0.2) {
            const medialHead = sn * sideSign < 0 ? 1.12 : 0.94;
            const calfBell = bell((t - 0.68) / 0.13);
            radZ += 0.0055 * medialHead * (0.45 + 0.55 * muscleGain) * refinement * calfBell * smoothstep(-0.2, -0.92, cs);
          }
          if (cs > 0.45) {
            radZ += 0.0028 * refinement * smoothstep(0.55, 0.95, cs) * (1 - smoothstep(0.84, 0.96, t));
          }
        }
        // Achilles tendon cord + medial/lateral malleolus ankle bones
        if (t > 0.84) {
          const achilles =
            cs < -0.55
              ? 0.004 * refinement * bell(sn / 0.28) * smoothstep(0.84, 0.95, t)
              : 0;
          const malleolusBump =
            Math.abs(sn) > 0.65
              ? 0.0032 * refinement * bell((t - (sn * sideSign < 0 ? 0.945 : 0.975)) / 0.035) * smoothstep(0.65, 0.98, Math.abs(sn))
              : 0;
          radZ += achilles;
          radX += malleolusBump;
        }

        const targetPos: Vec3 = {
          x: centerX + sn * radX,
          y,
          z: zCtr + cs * radZ,
        };
        const p0 = portPos[k];
        const finalPos: Vec3 =
          morph < 1
            ? {
                x: mix(p0.x, targetPos.x, morph),
                y,
                z: mix(p0.z, targetPos.z, morph),
              }
            : targetPos;

        const minGap = mix(crotchHalfGapX * 0.72, ankleX * 0.35, smoothstep(0.0, 0.55, t));
        if (sideSign > 0) {
          finalPos.x = Math.max(finalPos.x, minGap);
        } else {
          finalPos.x = Math.min(finalPos.x, -minGap);
        }

        ring.push(cage.addVertex(finalPos, [k / legLoopLen, t], skinColor(0.96 - 0.03 * t), reg));
      }

      cage.bridgeLoops(ring, prevLegLoop);
      prevLegLoop = ring;
      lastAnkleCenterX = centerX;
    }

    // -----------------------------------------------------------------------
    // 3b. RECONSTRUCTED CURVILINEAR ANKLE -> HEEL -> ARCH -> BALL -> TOES
    // Rounded calcaneal heel pad curving inward at ground contact (zero flare/crease)
    // -----------------------------------------------------------------------
    const footLen = params.footLength;
    const heelBackZ = -footLen * 0.21;
    const toeFrontZ = footLen * 0.77;
    const anklePosList = prevLegLoop.map((idx) => cage.positionOf(idx));
    const ankleRingAngle = anklePosList.map((p) =>
      Math.atan2(p.x - lastAnkleCenterX, p.z + 0.004)
    );

    // [f, dorsalZ, plantarZ, widthScale, dorsalTopY, soleY]
    // DorsalZ & dorsalTop curve smoothly around talus bend without creating a sharp horizontal shadow crease
    const collarFrontZ = ankleHalf * 1.04;
    const footStations: number[][] = [
      [0.00, collarFrontZ,                                   -ankleHalf * 1.10, ankleHalf / footHalfW, ankleHeight,        ankleHeight * 0.76], // Ankle collar match
      [0.14, Math.max(collarFrontZ + 0.012, footLen * 0.16), heelBackZ * 0.88,  0.76,                  ankleHeight * 0.93, 0.015],              // Gentle dorsal talus arc + calcaneus apex
      [0.32, Math.max(collarFrontZ + 0.032, footLen * 0.27), heelBackZ * 0.56,  0.80,                  ankleHeight * 0.75, 0.000],              // Instep crest + grounded rounded heel pad
      [0.54, footLen * 0.42,                                 footLen * 0.10,    0.90,                  ankleHeight * 0.54, 0.008],              // Navicular arch + medial sole lift
      [0.74, footLen * 0.58,                                 footLen * 0.34,    1.00,                  ankleHeight * 0.40, 0.000],              // Metatarsal ball grounded flush
      [0.90, footLen * 0.71,                                 footLen * 0.55,    0.84,                  ankleHeight * 0.31, 0.002],              // Proximal phalanges base
      [1.00, toeFrontZ * 0.96,                               footLen * 0.67,    0.60,                  ankleHeight * 0.24, 0.004],              // Thick rounded toe-box ridge
    ];

    let prevFootLoop = prevLegLoop;
    for (let s = 1; s <= lod.footRings; s++) {
      const f = s / lod.footRings;
      const dorsalZ = hermiteTable(footStations, f, 1);
      const plantarZ = hermiteTable(footStations, f, 2);
      const wScale = hermiteTable(footStations, f, 3);
      const dorsalTop = Math.max(0.016, hermiteTable(footStations, f, 4));
      const archLift = hermiteTable(footStations, f, 5);
      const curHalfW = Math.max(0.016, footHalfW * wScale);

      const morph = smoothstep(0.0, 0.20, f);
      const ring: number[] = [];

      for (let k = 0; k < legLoopLen; k++) {
        const ang = ankleRingAngle[k];
        const sn = Math.sin(ang); // lateral/medial X
        const cs = Math.cos(ang); // +1 dorsal (+Z / top), -1 plantar (-Z / bottom)
        const uArch = (cs + 1) * 0.5; // 0 = bottom sole, 1 = top dorsal ridge
        const medialMask = smoothstep(0.1, -0.9, sn * sideSign); // 1 on medial big-toe arch side

        const pX = lastAnkleCenterX + sn * curHalfW;
        const pZBase = mix(plantarZ, dorsalZ, uArch);

        // Smooth closed rounded cross-section: flat-bottom sole + convex arch top (guaranteed non-intersecting)
        const soleBaseY = yFloor + medialMask * archLift;
        let pY: number;
        if (uArch < 0.26) {
          const edgeCurl = Math.pow(uArch / 0.26, 1.35) * (dorsalTop * 0.26);
          pY = soleBaseY + edgeCurl;
        } else {
          const archCurve = Math.sin(((uArch - 0.26) / 0.74) * Math.PI * 0.5);
          const medialInstepBias = 1 + 0.08 * medialMask * smoothstep(0.2, 0.6, f) * (1 - smoothstep(0.7, 0.95, f));
          pY = mix(soleBaseY + dorsalTop * 0.26, dorsalTop * medialInstepBias, archCurve);
        }

        // Natural big-toe forward slant without colliding against prior loop
        const toeSlant =
          f > 0.54 ? (medialMask - 0.40) * footLen * 0.065 * smoothstep(0.54, 1.0, f) * uArch : 0;

        const targetPos: Vec3 = {
          x: pX,
          y: Math.max(yFloor, pY),
          z: pZBase + toeSlant,
        };
        const a0 = anklePosList[k];
        const finalPos: Vec3 =
          morph < 1
            ? {
                x: mix(a0.x, targetPos.x, morph),
                y: mix(a0.y, targetPos.y, morph),
                z: mix(a0.z, targetPos.z, morph),
              }
            : targetPos;

        ring.push(cage.addVertex(finalPos, [k / legLoopLen, 0.85 + f * 0.15], skinColor(0.93), 11));
      }
      cage.bridgeLoops(ring, prevFootLoop);
      prevFootLoop = ring;
    }

    const toeCapCenter = cage.computeLoopCentroid(prevFootLoop);
    let maxFootZ = toeCapCenter.z;
    for (const vIdx of prevFootLoop) {
      maxFootZ = Math.max(maxFootZ, cage.positionOf(vIdx).z);
    }
    const capVIdx = cage.capLoop(
      prevFootLoop,
      -1,
      { x: 0, y: 0, z: footLen * 0.04 },
      [0.5, 1.0],
      11
    );
    cage.setPosition(capVIdx, {
      x: toeCapCenter.x,
      y: clamp(ankleHeight * 0.16, 0.010, 0.016),
      z: Math.max(toeFrontZ, maxFootZ + 0.008),
    });
  }

  // =========================================================================
  // 4. SHOULDERS -> ARMS -> ELBOWS -> FOREARMS -> WRISTS -> HANDS -> DIGITS
  // =========================================================================
  const restRad = (ANATOMICAL_COORDINATE_CONVENTIONS.restArmAngleDeg * Math.PI) / 180;
  const elbowBendRad = (ANATOMICAL_COORDINATE_CONVENTIONS.restElbowFlexionDeg * Math.PI) / 180;
  const upperArmR = params.upperArmThickness * 0.5;
  const forearmR = params.forearmThickness * 0.5;
  const wristHalfW = params.wristWidth * 0.5;
  const handWidthHalf = wristHalfW * 1.44 * params.handSize;
  const handThickHalf = wristHalfW * 0.46 * params.handSize;
  const palmLength = prop.palmLength;

  const armJoints: {
    clavicleL?: [number, number, number];
    clavicleR?: [number, number, number];
    shoulderL?: [number, number, number];
    shoulderR?: [number, number, number];
    elbowL?: [number, number, number];
    elbowR?: [number, number, number];
    wristL?: [number, number, number];
    wristR?: [number, number, number];
    handL?: [number, number, number];
    handR?: [number, number, number];
  } = {};

  for (const [port, sideSign, suffix] of [
    [shoulderPortL, 1, 'L'],
    [shoulderPortR, -1, 'R'],
  ] as const) {
    const portCenter = cage.computeLoopCentroid(port);
    const portVerts = port.map((idx) => cage.positionOf(idx));
    const portLen = port.length;

    const symGlenoidZ = spineCenterZ(0.80);
    const shoulderPivot: Vec3 = {
      x: sideSign * Math.max(0.11, shoulderHalf * 0.87),
      y: prop.yShoulderPivot,
      z: symGlenoidZ - 0.004,
    };

    const armUpperLen = prop.upperArmLength;
    const armForeLen = prop.forearmLength;

    const upperDir = normalizeVec3({
      x: sideSign * Math.cos(restRad),
      y: -Math.sin(restRad),
      z: 0.035,
    });
    const elbowPivot = addVec3(shoulderPivot, scaleVec3(upperDir, armUpperLen));

    const lowerDir = normalizeVec3({
      x: upperDir.x * 0.96,
      y: upperDir.y - Math.sin(elbowBendRad) * 0.34,
      z: upperDir.z + Math.sin(elbowBendRad) * 1.45,
    });
    const wristPivot = addVec3(elbowPivot, scaleVec3(lowerDir, armForeLen));
    const handEnd = addVec3(wristPivot, scaleVec3(lowerDir, palmLength * 1.94));
    const handCenter = mixVec3(wristPivot, handEnd, 0.48);

    const clavPivot: Vec3 = {
      x: sideSign * shoulderHalf * 0.32,
      y: mix(yTorsoBottom, yTorsoTop, 0.86),
      z: symGlenoidZ + 0.015,
    };

    if (suffix === 'L') {
      armJoints.clavicleL = [clavPivot.x, clavPivot.y, clavPivot.z];
      armJoints.shoulderL = [shoulderPivot.x, shoulderPivot.y, shoulderPivot.z];
      armJoints.elbowL = [elbowPivot.x, elbowPivot.y, elbowPivot.z];
      armJoints.wristL = [wristPivot.x, wristPivot.y, wristPivot.z];
      armJoints.handL = [handCenter.x, handCenter.y, handCenter.z];
    } else {
      armJoints.clavicleR = [clavPivot.x, clavPivot.y, clavPivot.z];
      armJoints.shoulderR = [shoulderPivot.x, shoulderPivot.y, shoulderPivot.z];
      armJoints.elbowR = [elbowPivot.x, elbowPivot.y, elbowPivot.z];
      armJoints.wristR = [wristPivot.x, wristPivot.y, wristPivot.z];
      armJoints.handR = [handCenter.x, handCenter.y, handCenter.z];
    }

    const armFrame = buildSweepFrame(upperDir, { x: 0, y: 0, z: 1 });
    const portAngles = portVerts.map((p) => {
      const rel = subVec3(p, portCenter);
      return Math.atan2(dotVec3(rel, armFrame.vAxis), dotVec3(rel, armFrame.uAxis));
    });

    const evalArmAxis = (t: number): { pos: Vec3; dir: Vec3 } => {
      if (t <= 0.525) {
        const lt = t / 0.525;
        return {
          pos: mixVec3(portCenter, elbowPivot, lt),
          dir: upperDir,
        };
      }
      const lt = (t - 0.525) / 0.475;
      const blend = smoothstep(0.51, 0.58, t);
      return {
        pos: mixVec3(elbowPivot, wristPivot, lt),
        dir: normalizeVec3({
          x: mix(upperDir.x, lowerDir.x, blend),
          y: mix(upperDir.y, lowerDir.y, blend),
          z: mix(upperDir.z, lowerDir.z, blend),
        }),
      };
    };

    const armStations: number[][] = [
      // t,    radU (ant/post),                                  radV (sup/inf)
      [0.00, upperArmR * 1.14,                                 upperArmR * 1.24],
      [0.12, upperArmR * (1.12 + muscleGain * 0.12 + fatGain * 0.06), upperArmR * (1.12 + muscleGain * 0.09)], // deltoid cap
      [0.34, upperArmR * (0.98 + muscleGain * 0.07 + fatGain * 0.07), upperArmR * (0.98 + fatGain * 0.06)],  // mid-bicep/tricep
      [0.525, mix(upperArmR, forearmR, 0.36),                  mix(upperArmR, forearmR, 0.52) * 0.90],          // elbow epicondyles
      [0.64, forearmR * (1.08 + muscleGain * 0.07 + fatGain * 0.04), forearmR * 1.02],                          // brachioradialis belly
      [0.84, mix(forearmR, wristHalfW, 0.72),                  mix(forearmR, wristHalfW * 0.74, 0.72)],         // distal forearm taper
      [1.00, wristHalfW * 1.04,                                wristHalfW * 0.72],                              // bony oval wrist
    ];

    let prevArmLoop = port;
    for (let s = 1; s <= lod.armRings; s++) {
      const t = s / lod.armRings;
      const { pos: axisCenter, dir } = evalArmAxis(t);
      const frame = buildSweepFrame(dir, { x: 0, y: 0, z: 1 });
      const rU = Math.max(0.014, hermiteTable(armStations, t, 1));
      const rV = Math.max(0.014, hermiteTable(armStations, t, 2));
      const morph = smoothstep(0.0, 0.24, t);
      const reg: AnatomicalRegionId = t < 0.22 ? 5 : t < 0.50 ? 6 : 7;

      const loop: number[] = [];
      for (let k = 0; k < portLen; k++) {
        const ang = portAngles[k];
        const cu = Math.cos(ang); // +1 anterior, -1 posterior
        const sv = Math.sin(ang); // +1 superior/lateral, -1 inferior/palmar
        const supMask = smoothstep(-0.1, 0.85, sv * sideSign);

        // Smooth tri-headed deltoid hood tapering gently into humeral V-insertion
        const deltoidRidge =
          t < 0.27
            ? 0.0055 * (0.4 + 0.6 * muscleGain) * refinement * bell((t - 0.11) / 0.125) * (0.4 + 0.6 * supMask)
            : 0;
        // Anterior biceps belly vs posterior triceps horseshoe
        const bicep =
          t > 0.18 && t < 0.48 && cu > 0
            ? 0.006 * muscleGain * refinement * bell((t - 0.33) / 0.11) * smoothstep(0.2, 0.9, cu)
            : 0;
        const tricep =
          t > 0.16 && t < 0.45 && cu < -0.1
            ? 0.005 * (0.3 + 0.7 * muscleGain) * refinement * bell((t - 0.29) / 0.10) * smoothstep(-0.15, -0.88, cu)
            : 0;
        // Elbow olecranon tip + epicondyles
        const olecranon =
          Math.abs(t - 0.525) < 0.055 && cu < -0.35
            ? 0.0045 * refinement * bell((t - 0.525) / 0.03) * smoothstep(-0.35, -0.95, cu)
            : 0;
        // Forearm brachioradialis radial ridge (+U anterior-superior) + ulnar styloid wrist landmark
        const brachioradialis =
          t > 0.54 && t < 0.76 && cu > 0
            ? 0.005 * (0.35 + 0.65 * muscleGain) * refinement * bell((t - 0.63) / 0.08) * smoothstep(0.15, 0.9, cu)
            : 0;
        const ulnarStyloid =
          t > 0.92 && cu < -0.45
            ? 0.0025 * refinement * smoothstep(0.92, 0.99, t) * smoothstep(-0.45, -0.95, cu)
            : 0;

        const targetOffset = addVec3(
          scaleVec3(frame.uAxis, cu * (rU + bicep + tricep + olecranon + brachioradialis + ulnarStyloid)),
          scaleVec3(frame.vAxis, sv * (rV + deltoidRidge))
        );
        const targetPos = addVec3(axisCenter, targetOffset);

        const p0 = addVec3(portVerts[k], scaleVec3(upperDir, lengthVec3(subVec3(axisCenter, portCenter))));
        const finalPos = morph < 1 ? mixVec3(p0, targetPos, morph) : targetPos;

        loop.push(cage.addVertex(finalPos, [k / portLen, t], skinColor(0.98), reg));
      }
      cage.bridgeLoops(prevArmLoop, loop);
      prevArmLoop = loop;
    }

    // -----------------------------------------------------------------------
    // 4b. REFINED HAND (Carpals -> Thenar/Hypothenar Palm -> Thumb + Knuckles + Curled Fingers)
    // -----------------------------------------------------------------------
    const palmFrame = buildSweepFrame(lowerDir, { x: 0, y: 0, z: 1 });
    // Pure topological radial (+uAxis, thumb/anterior) anchor from torso window edge order (100% preset-invariant!)
    const frontBestK =
      (suffix === 'L'
        ? dC * 2 + dR + Math.floor(dR / 2)
        : dC + Math.floor(dR / 2)) % portLen;

    for (let ps = 1; ps <= 2; ps++) {
      const pt = ps / 2;
      const pCenter = addVec3(wristPivot, scaleVec3(lowerDir, palmLength * 0.48 * pt));
      const curW = mix(wristHalfW * 1.04, handWidthHalf * 0.96, pt);
      const curT = mix(wristHalfW * 0.72, handThickHalf * 1.06, pt);
      const loop: number[] = [];
      for (let k = 0; k < portLen; k++) {
        const ang = portAngles[k];
        const cu = Math.cos(ang);
        const sv = Math.sin(ang);
        const palmar = sv * -sideSign; // +1 palmar inside
        const thenarPad = cu > 0.15 && palmar > 0 ? 0.0055 * params.handSize * cu * palmar : 0;
        const hypothenarPad = cu < -0.25 && palmar > 0 ? 0.003 * params.handSize * (-cu) * palmar : 0;
        const pos = addVec3(
          pCenter,
          addVec3(
            scaleVec3(palmFrame.uAxis, cu * curW),
            scaleVec3(palmFrame.vAxis, sv * (curT + thenarPad + hypothenarPad))
          )
        );
        loop.push(cage.addVertex(pos, [k / portLen, pt * 0.3], skinColor(0.99), 8));
      }
      cage.bridgeLoops(prevArmLoop, loop);
      prevArmLoop = loop;
    }

    // Opposable Thumb bifurcation using exact index step relative to frontBestK
    const splitHalf = Math.max(1, Math.round(portLen * 0.16));
    const splitA = (frontBestK + splitHalf) % portLen;
    const splitB = (frontBestK - splitHalf + portLen) % portLen;
    const webPos = mixVec3(cage.positionOf(prevArmLoop[splitB]), cage.positionOf(prevArmLoop[splitA]), 0.5);
    const webClearance = Math.min(0.0045 * params.handSize, handWidthHalf * 0.11);
    const webThumbPos = addVec3(
      addVec3(webPos, scaleVec3(palmFrame.uAxis, webClearance)),
      scaleVec3(lowerDir, 0.0025 * params.handSize)
    );
    const webPalmPos = addVec3(
      addVec3(webPos, scaleVec3(palmFrame.uAxis, -webClearance * 0.9)),
      scaleVec3(lowerDir, 0.0015 * params.handSize)
    );

    const { branchA: mainPalmLoop, branchB: thumbBaseLoop } = cage.bifurcateLoop(
      prevArmLoop,
      splitA,
      splitB,
      [webPalmPos],
      [webThumbPos],
      'along-loop-normal',
      0.26,
      8
    );

    const monotonicLoopAngles = (
      loop: readonly number[],
      center: Vec3,
      uAxis: Vec3,
      vAxis: Vec3
    ): number[] => {
      const n = loop.length;
      const pts = loop.map((idx) => {
        const rel = subVec3(cage.positionOf(idx), center);
        return [dotVec3(rel, uAxis), dotVec3(rel, vAxis)] as const;
      });
      let signedArea = 0;
      for (let i = 0; i < n; i++) {
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[(i + 1) % n];
        signedArea += x0 * y1 - x1 * y0;
      }
      const dirSign = signedArea >= 0 ? 1 : -1;
      const a0 = Math.atan2(pts[0][1], pts[0][0]);
      return pts.map((_, i) => a0 + dirSign * (i / n) * TAU);
    };

    const thumbDir = normalizeVec3(
      addVec3(
        addVec3(scaleVec3(lowerDir, 0.68), scaleVec3(palmFrame.uAxis, 0.68)),
        scaleVec3(palmFrame.vAxis, -sideSign * 0.22)
      )
    );
    const thumbFrame = buildSweepFrame(thumbDir, palmFrame.uAxis);
    const thumbLen = palmLength * 0.66;
    const thumbBaseVerts = thumbBaseLoop.map((idx) => cage.positionOf(idx));
    const thumbBaseC = cage.computeLoopCentroid(thumbBaseLoop);
    const thumbAngles = monotonicLoopAngles(thumbBaseLoop, thumbBaseC, thumbFrame.uAxis, thumbFrame.vAxis);

    let prevThumb = thumbBaseLoop;
    for (let ts = 1; ts <= 3; ts++) {
      const tt = ts / 3;
      const rad = mix(Math.min(0.012, wristHalfW * 0.36), Math.min(0.008, wristHalfW * 0.25), tt) * params.handSize;
      const cPos = addVec3(thumbBaseC, scaleVec3(thumbDir, thumbLen * tt));
      const morph = smoothstep(0.0, 0.55, tt);
      const loop: number[] = [];
      for (let k = 0; k < thumbBaseLoop.length; k++) {
        const a = thumbAngles[k];
        const targetP = addVec3(
          cPos,
          addVec3(scaleVec3(thumbFrame.uAxis, Math.cos(a) * rad), scaleVec3(thumbFrame.vAxis, Math.sin(a) * rad))
        );
        const lifted = addVec3(thumbBaseVerts[k], subVec3(cPos, thumbBaseC));
        const p = morph < 1 ? mixVec3(lifted, targetP, morph) : targetP;
        loop.push(cage.addVertex(p, [k / thumbBaseLoop.length, tt], skinColor(0.98), 8));
      }
      cage.bridgeLoops(prevThumb, loop);
      prevThumb = loop;
    }
    cage.capLoop(prevThumb, 1, scaleVec3(thumbDir, 0.006 * params.handSize), [0.5, 0.5], 8);

    // Distal Palm to Metacarpal Knuckle Ridge
    const knuckleStartC = addVec3(wristPivot, scaleVec3(lowerDir, palmLength * 1.02));
    const mainBaseVerts = mainPalmLoop.map((idx) => cage.positionOf(idx));
    const mainBaseC = cage.computeLoopCentroid(mainPalmLoop);
    const mainAngles = monotonicLoopAngles(mainPalmLoop, mainBaseC, palmFrame.uAxis, palmFrame.vAxis);

    let prevKnuckle = mainPalmLoop;
    for (let ks = 1; ks <= 2; ks++) {
      const kt = ks / 2;
      const cPos = mixVec3(mainBaseC, knuckleStartC, kt);
      const morph = smoothstep(0.0, 0.85, kt);
      const loop: number[] = [];
      for (let k = 0; k < mainPalmLoop.length; k++) {
        const a = mainAngles[k];
        const sv = Math.sin(a);
        const dorsal = sv * sideSign > 0 ? 1 : 0;
        const knuckleRidge = ks === 2 && dorsal ? 0.0022 * params.handSize * refinement : 0;
        const targetP = addVec3(
          cPos,
          addVec3(
            scaleVec3(palmFrame.uAxis, Math.cos(a) * handWidthHalf * mix(0.88, 0.96, kt)),
            scaleVec3(palmFrame.vAxis, sv * (handThickHalf * mix(1.0, 0.90, kt) + knuckleRidge))
          )
        );
        const lifted = addVec3(mainBaseVerts[k], subVec3(cPos, mainBaseC));
        const p = morph < 1 ? mixVec3(lifted, targetP, morph) : targetP;
        loop.push(cage.addVertex(p, [k / mainPalmLoop.length, 0.5 + kt * 0.2], skinColor(0.99), 8));
      }
      cage.bridgeLoops(prevKnuckle, loop);
      prevKnuckle = loop;
    }

    const extrudeFinger = (
      startLoop: readonly number[],
      length: number,
      radius: number,
      curlRad = 0.28,
      splayU = 0
    ) => {
      const basePos = startLoop.map((idx) => cage.positionOf(idx));
      const baseC = cage.computeLoopCentroid(startLoop);
      const baseAngles = monotonicLoopAngles(startLoop, baseC, palmFrame.uAxis, palmFrame.vAxis);
      const fingerCurlSign = -sideSign;
      const fingerDir0 = normalizeVec3(addVec3(lowerDir, scaleVec3(palmFrame.uAxis, splayU)));
      let prev = startLoop;
      let curTip = baseC;
      const fSteps = lod.id === 'npc-low' ? 2 : 3;
      for (let fs = 1; fs <= fSteps; fs++) {
        const ft = fs / fSteps;
        const bend = curlRad * ft;
        const dir = normalizeVec3(
          addVec3(scaleVec3(fingerDir0, Math.cos(bend)), scaleVec3(palmFrame.vAxis, fingerCurlSign * Math.sin(bend)))
        );
        curTip = addVec3(curTip, scaleVec3(dir, length / fSteps));
        const r = mix(radius, radius * 0.64, ft);
        const morph = smoothstep(0.0, 0.55, ft);
        const loop: number[] = [];
        for (let k = 0; k < startLoop.length; k++) {
          const a = baseAngles[k];
          const targetP = addVec3(
            curTip,
            addVec3(scaleVec3(palmFrame.uAxis, Math.cos(a) * r), scaleVec3(palmFrame.vAxis, Math.sin(a) * r * 0.9))
          );
          const liftedStart = addVec3(basePos[k], subVec3(curTip, baseC));
          const p = morph < 1 ? mixVec3(liftedStart, targetP, morph) : targetP;
          loop.push(cage.addVertex(p, [k / startLoop.length, 0.7 + ft * 0.3], skinColor(0.97), 8));
        }
        cage.bridgeLoops(prev, loop);
        prev = loop;
      }
      cage.capLoop(prev, 1, scaleVec3(fingerDir0, 0.005 * params.handSize), [0.5, 0.5], 8);
    };

    if (lod.fingerMode === 'mitten' || prevKnuckle.length < 8) {
      const mC = cage.computeLoopCentroid(prevKnuckle);
      const mAng = monotonicLoopAngles(prevKnuckle, mC, palmFrame.uAxis, palmFrame.vAxis);
      let prev = prevKnuckle;
      let curC = mC;
      const finLen = palmLength * 0.95;
      for (let fs = 1; fs <= 3; fs++) {
        const ft = fs / 3;
        const bendDir = normalizeVec3(
          addVec3(scaleVec3(lowerDir, Math.cos(0.28 * ft)), scaleVec3(palmFrame.vAxis, -sideSign * Math.sin(0.28 * ft)))
        );
        curC = addVec3(curC, scaleVec3(bendDir, finLen / 3));
        const loop: number[] = [];
        for (let k = 0; k < prevKnuckle.length; k++) {
          const a = mAng[k];
          const cu = Math.cos(a);
          const sv = Math.sin(a);
          const fingerArc = 0.011 * params.handSize * (1 - cu * cu * 0.7) * ft;
          const p = addVec3(
            addVec3(curC, scaleVec3(lowerDir, fingerArc)),
            addVec3(
              scaleVec3(palmFrame.uAxis, cu * handWidthHalf * mix(0.94, 0.58, ft)),
              scaleVec3(palmFrame.vAxis, sv * handThickHalf * mix(0.86, 0.46, ft))
            )
          );
          loop.push(cage.addVertex(p, [k / prevKnuckle.length, 0.7 + ft * 0.3], skinColor(0.97), 8));
        }
        cage.bridgeLoops(prev, loop);
        prev = loop;
      }
      cage.capLoop(prev, 1, scaleVec3(lowerDir, 0.008 * params.handSize), [0.5, 0.5], 8);
    } else if (lod.fingerMode === 'index-split') {
      const nK = prevKnuckle.length;
      const sA = Math.max(1, Math.round(nK * 0.14));
      // mainPalmLoop's final vertex (nK - 1) is always the thumb-palm web at +uAxis (radial side)
      const radialIdx = nK - 1;
      const iA = (radialIdx + sA) % nK;
      const iB = (radialIdx - sA + nK) % nK;
      const pA = cage.positionOf(prevKnuckle[iA]);
      const pB = cage.positionOf(prevKnuckle[iB]);
      const mid = mixVec3(pA, pB, 0.5);
      const { branchA: fingersRest, branchB: indexFinger } = cage.bifurcateLoop(
        prevKnuckle,
        iA,
        iB,
        [addVec3(mid, scaleVec3(palmFrame.uAxis, -0.002))],
        [addVec3(mid, scaleVec3(palmFrame.uAxis, 0.002))],
        'along-loop-normal',
        0.75,
        8
      );
      extrudeFinger(indexFinger, palmLength * 0.88, handWidthHalf * 0.23, 0.24, 0.03);
      extrudeFinger(fingersRest, palmLength * 0.94, handWidthHalf * 0.58, 0.30, -0.02);
    } else {
      // 'five-digit' Hero High using canonical loop coordinates (100% preset-invariant 1:1 vertex & index correspondence!)
      const canonUV = new Map<number, [number, number]>();
      const nK0 = prevKnuckle.length;
      for (let i = 0; i < nK0; i++) {
        // Index nK0-1 is webPalmPos at radial (+u=+1, v=0); march cleanly around ulnar palm
        const phi = (((i + 1) % nK0) / nK0) * TAU;
        canonUV.set(prevKnuckle[i], [Math.cos(phi), Math.sin(phi)]);
      }

      const splitNextDigit = (
        remaining: readonly number[],
        frac: number
      ): { rest: number[]; digit: number[] } => {
        if (remaining.length < 6) {
          return { rest: [], digit: [...remaining] };
        }
        const nL = remaining.length;
        const coords = remaining.map((id) => canonUV.get(id) ?? [0, 0]);
        const minU = Math.min(...coords.map((uv) => uv[0]));
        const maxU = Math.max(...coords.map((uv) => uv[0]));
        const targetU = mix(maxU, minU, frac);

        let bestTop = 0;
        let bestBot = 0;
        let topScore = Infinity;
        let botScore = Infinity;
        for (let i = 0; i < nL; i++) {
          const [uCan, vCan] = coords[i];
          const uDist = Math.abs(uCan - targetU);
          if (vCan >= 0 && uDist < topScore) {
            topScore = uDist;
            bestTop = i;
          }
          if (vCan < 0 && uDist < botScore) {
            botScore = uDist;
            bestBot = i;
          }
        }
        if (bestTop === bestBot) bestBot = (bestTop + Math.floor(nL / 2)) % nL;

        const midArcU = (a: number, b: number): number => {
          let sum = 0;
          let count = 0;
          let k = a;
          while (true) {
            sum += (canonUV.get(remaining[k]) ?? [0, 0])[0];
            count++;
            if (k === b) break;
            k = (k + 1) % nL;
          }
          return sum / Math.max(1, count);
        };
        const [i0, i1] = midArcU(bestTop, bestBot) <= midArcU(bestBot, bestTop)
          ? [bestTop, bestBot]
          : [bestBot, bestTop];
        const uv0 = canonUV.get(remaining[i0]) ?? [0, 0];
        const uv1 = canonUV.get(remaining[i1]) ?? [0, 0];
        const uvMid: [number, number] = [(uv0[0] + uv1[0]) * 0.5, (uv0[1] + uv1[1]) * 0.5];

        const mid = mixVec3(cage.positionOf(remaining[i0]), cage.positionOf(remaining[i1]), 0.5);
        const { branchA, branchB } = cage.bifurcateLoop(
          remaining,
          i0,
          i1,
          [addVec3(mid, scaleVec3(palmFrame.uAxis, -0.0018))],
          [addVec3(mid, scaleVec3(palmFrame.uAxis, 0.0018))],
          'along-loop-normal',
          0.75,
          8
        );
        for (const id of branchA) {
          if (!canonUV.has(id)) canonUV.set(id, uvMid);
        }
        return { rest: branchA, digit: branchB };
      };

      const fRadBase = handWidthHalf * 0.165;
      const s1 = splitNextDigit(prevKnuckle, 0.25); // Index
      extrudeFinger(s1.digit, palmLength * 0.89, fRadBase, 0.24, 0.05);

      const s2 = splitNextDigit(s1.rest, 0.34);     // Middle
      extrudeFinger(s2.digit, palmLength * 0.98, fRadBase * 1.04, 0.27, 0.015);

      const s3 = splitNextDigit(s2.rest, 0.5);      // Ring & Pinky
      extrudeFinger(s3.digit, palmLength * 0.91, fRadBase * 0.96, 0.30, -0.02);
      if (s3.rest.length >= 3) {
        extrudeFinger(s3.rest, palmLength * 0.74, fRadBase * 0.84, 0.34, -0.06);
      }
    }
  }

  // =========================================================================
  // 5. FINALIZE GROUNDED MESH & EXACT ANATOMICAL JOINT LANDMARKS
  // =========================================================================
  const { mesh, yOffsetApplied } = cage.build('ProceduralHumanoidBody', true);
  const shiftY = (y: number) => y + yOffsetApplied;

  const yHeadLift = shiftY(yNeckTop);
  const headApproxH = Math.max(0.18, shiftY(yHeadTop) - yHeadLift);
  const lipScale = headApproxH / 0.230;

  const landmarks: AnatomicalLandmark[] = [
    { id: 'root', label: 'Root', side: 'center', parentId: null, position: [0, 0, 0], radiusHint: 0.04 },
    { id: 'pelvis', label: 'Pelvis', side: 'center', parentId: 'root', position: [0, shiftY(yLegTop + 0.03), spineCenterZ(0.1)], radiusHint: hipHalf * 0.45 },
    { id: 'spine', label: 'Spine', side: 'center', parentId: 'pelvis', position: [0, shiftY(prop.yWaist), spineCenterZ(0.37)], radiusHint: waistHalf * 0.45 },
    { id: 'chest', label: 'Chest', side: 'center', parentId: 'spine', position: [0, shiftY(prop.yChestLine), spineCenterZ(0.67)], radiusHint: chestHalf * 0.5 },
    { id: 'neck', label: 'Neck', side: 'center', parentId: 'chest', position: [0, shiftY(mix(yTorsoTop, yNeckTop, 0.4)), headCenterZ0 + 0.004], radiusHint: params.neckRadius },
    { id: 'head', label: 'Head', side: 'center', parentId: 'neck', position: [0, shiftY(mix(yNeckTop, yHeadTop, 0.45)), facePlaneZ], radiusHint: craniumHalfW * 0.85 },
    { id: 'lip_upper', label: 'Lip Upper', side: 'center', parentId: 'head', position: [0, yHeadLift + headApproxH * 0.335, 0.056 * lipScale], radiusHint: 0.012 },
    { id: 'lip_lower', label: 'Lip Lower', side: 'center', parentId: 'head', position: [0, yHeadLift + headApproxH * 0.420, 0.012 * lipScale], radiusHint: 0.016 },
    { id: 'clavicle_L', label: 'Clavicle L', side: 'left', parentId: 'chest', position: [armJoints.clavicleL![0], shiftY(armJoints.clavicleL![1]), armJoints.clavicleL![2]], radiusHint: 0.032 },
    { id: 'clavicle_R', label: 'Clavicle R', side: 'right', parentId: 'chest', position: [armJoints.clavicleR![0], shiftY(armJoints.clavicleR![1]), armJoints.clavicleR![2]], radiusHint: 0.032 },
    { id: 'shoulder_L', label: 'Shoulder L', side: 'left', parentId: 'clavicle_L', position: [armJoints.shoulderL![0], shiftY(armJoints.shoulderL![1]), armJoints.shoulderL![2]], radiusHint: upperArmR },
    { id: 'shoulder_R', label: 'Shoulder R', side: 'right', parentId: 'clavicle_R', position: [armJoints.shoulderR![0], shiftY(armJoints.shoulderR![1]), armJoints.shoulderR![2]], radiusHint: upperArmR },
    { id: 'elbow_L', label: 'Elbow L', side: 'left', parentId: 'shoulder_L', position: [armJoints.elbowL![0], shiftY(armJoints.elbowL![1]), armJoints.elbowL![2]], radiusHint: forearmR * 0.9 },
    { id: 'elbow_R', label: 'Elbow R', side: 'right', parentId: 'shoulder_R', position: [armJoints.elbowR![0], shiftY(armJoints.elbowR![1]), armJoints.elbowR![2]], radiusHint: forearmR * 0.9 },
    { id: 'wrist_L', label: 'Wrist L', side: 'left', parentId: 'elbow_L', position: [armJoints.wristL![0], shiftY(armJoints.wristL![1]), armJoints.wristL![2]], radiusHint: wristHalfW },
    { id: 'wrist_R', label: 'Wrist R', side: 'right', parentId: 'elbow_R', position: [armJoints.wristR![0], shiftY(armJoints.wristR![1]), armJoints.wristR![2]], radiusHint: wristHalfW },
    { id: 'hand_L', label: 'Hand L', side: 'left', parentId: 'wrist_L', position: [armJoints.handL![0], shiftY(armJoints.handL![1]), armJoints.handL![2]], radiusHint: handWidthHalf * 0.65 },
    { id: 'hand_R', label: 'Hand R', side: 'right', parentId: 'wrist_R', position: [armJoints.handR![0], shiftY(armJoints.handR![1]), armJoints.handR![2]], radiusHint: handWidthHalf * 0.65 },
    { id: 'hip_L', label: 'Hip L', side: 'left', parentId: 'pelvis', position: [jointCenters.hipL[0], shiftY(jointCenters.hipL[1]), jointCenters.hipL[2]], radiusHint: thighR * 0.85 },
    { id: 'hip_R', label: 'Hip R', side: 'right', parentId: 'pelvis', position: [jointCenters.hipR[0], shiftY(jointCenters.hipR[1]), jointCenters.hipR[2]], radiusHint: thighR * 0.85 },
    { id: 'knee_L', label: 'Knee L', side: 'left', parentId: 'hip_L', position: [jointCenters.kneeL[0], shiftY(jointCenters.kneeL[1]), jointCenters.kneeL[2]], radiusHint: kneeHalf },
    { id: 'knee_R', label: 'Knee R', side: 'right', parentId: 'hip_R', position: [jointCenters.kneeR[0], shiftY(jointCenters.kneeR[1]), jointCenters.kneeR[2]], radiusHint: kneeHalf },
    { id: 'ankle_L', label: 'Ankle L', side: 'left', parentId: 'knee_L', position: [jointCenters.ankleL[0], shiftY(jointCenters.ankleL[1]), jointCenters.ankleL[2]], radiusHint: ankleHalf },
    { id: 'ankle_R', label: 'Ankle R', side: 'right', parentId: 'knee_R', position: [jointCenters.ankleR[0], shiftY(jointCenters.ankleR[1]), jointCenters.ankleR[2]], radiusHint: ankleHalf },
    { id: 'foot_L', label: 'Foot L', side: 'left', parentId: 'ankle_L', position: [jointCenters.footL[0], shiftY(jointCenters.footL[1]), jointCenters.footL[2]], radiusHint: footHalfW * 0.75 },
    { id: 'foot_R', label: 'Foot R', side: 'right', parentId: 'ankle_R', position: [jointCenters.footR[0], shiftY(jointCenters.footR[1]), jointCenters.footR[2]], radiusHint: footHalfW * 0.75 },
  ];

  const report = validateMesh(mesh, { checkSelfIntersections: false });
  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    mesh,
    landmarks,
    stats: {
      engineId: 'procedural-mesh',
      experimental: true,
      vertexCount: report.vertexCount,
      triangleCount: report.triangleCount,
      generationMs: Math.max(0, endMs - startMs),
      radialSegments: lod.torsoRadial,
      heightSegments: lod.torsoRings,
      lodProfile: params.lodProfile,
      isWatertight: report.isWatertight,
      isManifold: report.isManifold,
      connectedComponents: report.connectedComponentCount,
      actualHeightMetres: mesh.bounds.size[1],
    },
    warnings: [...report.issues],
  };
}

function mixVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: mix(a.x, b.x, t),
    y: mix(a.y, b.y, t),
    z: mix(a.z, b.z, t),
  };
}
