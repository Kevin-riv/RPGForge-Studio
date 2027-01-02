import { QuadControlCage, rectBoundaryLoop } from '../../geometry/quadMesh';
import {
  CraniofacialParams,
  EarParams,
  NoseParams,
  SUBTAG_EAR_CONCHA,
  SUBTAG_EAR_LOOP0,
  SUBTAG_EAR_RING_BASE,
  SUBTAG_LIP_SEAM,
  SUBTAG_NOSE,
  SUBTAG_ORAL_BAG,
} from './params';

export interface HeadRingSpec {
  y: number;
  /** Optional lateral Y offset at |sin(ang)|=1 for sloped jawline/occiput flow (v31.12 HEAD_RING_SPEC). */
  ySideDelta?: number;
  /** Optional posterior Y offset at cos(ang)=-1 for natural submental-to-nape rise. */
  yBackDelta?: number;
  rx: number;
  zf: number;
  zb: number;
  zc: number;
  regionId: number;
  faceType: number; // 0=cranium, 1=mid-neck, 2=jaw/chin, 3=cheek/lower face, 4=mid-face, 5=brow
}

/**
 * Generates the 4-ring neck + 12-ring dimorphic head specifications.
 * Strictly models skull, jaw, chin, cheekbone, brow, and facial fullness planes
 * (neutral base mesh — does not claim finished eyes, eyelids, lips, or expressions).
 */
export function buildNeckAndHeadRingSpecs(args: {
  yNeckBase: number;
  yChin: number;
  headH: number;
  neckW: number;
  headW: number;
  headD: number;
  heightScale: number;
  jawTaper: number; // 0 = square broad, 1 = slim tapered
  sexBlend?: number; // 0 = masculine, 1 = feminine (female-only chin/jaw refinement)
  craniofacial: CraniofacialParams;
  fullDensity: boolean; // true = 4 neck + 12 head; false = 2 neck + 7 head for npc-low
}): HeadRingSpec[] {
  const {
    yNeckBase,
    yChin,
    headH,
    neckW,
    headW: baseHeadW,
    headD: baseHeadD,
    heightScale: sH,
    jawTaper,
    sexBlend = 0,
    craniofacial,
    fullDensity,
  } = args;

  const headW = baseHeadW * (0.85 + 0.30 * craniofacial.headWidth);
  const headD = baseHeadD * (0.86 + 0.28 * craniofacial.headDepth);
  // Combine legacy jawTaper (higher = slimmer) with craniofacial.jawWidth (higher = wider)
  const jawWidthBlend = 0.55 * craniofacial.jawWidth + 0.45 * (1 - jawTaper);
  const jawScale = 0.84 + 0.22 * jawWidthBlend;
  const chinProj = (craniofacial.chinProjection - 0.5) * 0.014 * sH;
  const cheekGain = 0.94 + 0.14 * craniofacial.cheekboneWidth + 0.05 * craniofacial.facialFullness;
  const browGain = 0.06 * craniofacial.browProminence;
  const fullness = (craniofacial.facialFullness - 0.5) * 0.06;

  // Poised, nearly vertical cervical column aligned under the skull center with gentle basal flare
  const neckColRx = neckW * (0.94 + 0.05 * (1 - jawTaper));
  const neckColZ = neckW * 0.90;

  const specs: HeadRingSpec[] = [];
  const neckT = fullDensity ? [0.0, 0.28, 0.58, 0.88 + 0.04 * sexBlend] : [0.0, 0.55];
  for (let i = 0; i < neckT.length; i++) {
    const t = neckT[i];
    const y = yNeckBase + (yChin - yNeckBase) * t;
    // Higher exponent keeps upper 70% cylindrical and restricts flare smoothly to the collar base
    const trapConcave = Math.pow(1 - t, 2.7);
    const rx = fullDensity
      ? neckColRx * (0.98 + 0.36 * trapConcave)
      : neckColRx * (i === 0 ? 1.38 : 1.00);
    // Keep anterior neck tucked cleanly behind the chin for a crisp ~98-105° female cervicomental angle
    const femaleThroatRecess = fullDensity && i >= 2 ? 1 - 0.05 * sexBlend * smoothstep_t(0.50, 0.92, t) : 1;
    const zf = neckColZ * (0.92 + 0.28 * trapConcave) * femaleThroatRecess;
    const zb = neckColZ * (1.10 + 0.30 * trapConcave);
    const zc = (-0.008 - 0.004 * t) * sH;
    // Gentle posterior nape rise on upper neck rings so submental-to-occiput flow stays natural
    const yBackDelta = fullDensity && i >= 2 ? 0.008 * Math.max(0, t - 0.30) * sH : 0;
    specs.push({
      y,
      yBackDelta,
      rx,
      zf,
      zb,
      zc,
      regionId: 1,
      faceType: (fullDensity ? i === 2 : i === 1) ? 1 : 0,
    });
  }

  // Female-only facial & cranial shaping (inspired by head2.01 3/4 + 13.40.11 profile; sexBlend === 0 keeps masculine broad & strong)
  const fChinRx0 = 1 - 0.13 * sexBlend; // petite rounded oval menton tip
  const fChinRx1 = 1 - 0.15 * sexBlend; // delicate tapered chin-to-jaw transition
  const fJawRx2 = 1 - 0.11 * sexBlend; // smooth slender mandibular body
  const fJawRx3 = 1 - 0.08 * sexBlend; // refined feminine gonial angle
  const fJawRx4 = 1 - 0.05 * sexBlend; // sleek lower-cheek taper at mouth line
  const fLowerCheekRx = 1 - 0.025 * sexBlend; // gentle hollow-free taper below zygomatic arch
  const fMidCheekRx = 1 - 0.015 * sexBlend;
  const fCheekHighlightRx = 1 + 0.014 * sexBlend; // subtle high zygomatic highlight
  const fTempleRx = 1 - 0.020 * sexBlend; // delicate forehead/temple taper (avoids bulbous helmet)
  const fUpperTempleRx = 1 - 0.044 * sexBlend; // graceful egg-curve parietal sweep
  const fFrontalRx = 1 - 0.050 * sexBlend;
  const fParietalRx = 1 - 0.044 * sexBlend;
  const fCrownRx = 1 - 0.020 * sexBlend;
  // Crisp horizontal submental underside & poised feminine chin projection (eliminates weak receding chin & steep ramp)
  const fSubmentalZf0 = 0.028 * sexBlend;
  const fChinZf1 = 0.024 * sexBlend;
  const fJawZf2 = 0.014 * sexBlend;
  // Smooth continuous forehead-to-crown arc (eliminates brow bump & 84%->89% slope cliff)
  const fBrowZf = -0.028 * sexBlend;
  const fMidForeheadZf = -0.008 * sexBlend;
  const fUpperForeheadZf = 0.008 * sexBlend;
  const fParietalZf = -0.010 * sexBlend;
  const fCrownZf = 0.026 * sexBlend;

  // Ensure skull base lateral half-width is ALWAYS broader than cervical neck column (zero hourglass/lightbulb pinch)
  const minBasalRxF0 = (neckColRx * 1.025) / headW;
  const minBasalRxF1 = (neckColRx * 1.100) / headW;

  const headTable: Array<[number, number, number, number, number, number]> = fullDensity
    ? [
        // [yf, rxF, zfF, zbF, zcOff, faceType]
        // Balanced compact cranial egg: widest at temples/parietal (0.64..0.72), smooth rounded occiput sweeping cleanly into rear neck
        [0.000, Math.max(minBasalRxF0, (0.65 * jawScale + fullness * 0.18) * fChinRx0), 0.76 + 0.02 * jawWidthBlend + fSubmentalZf0, 0.58 - 0.01 * sexBlend, -0.008, 2], // Seamless skull base meeting upper neck
        [0.062, Math.max(minBasalRxF1, (0.73 * jawScale + fullness * 0.22) * fChinRx1), 0.86 + 0.02 * jawWidthBlend + fChinZf1, 0.65 - 0.01 * sexBlend, -0.005, 2], // Soft rounded chin curve (Menton/Pogonion)
        [0.135, (0.80 * jawScale + fullness * 0.30) * fJawRx2, 0.89 + 0.02 * jawWidthBlend + fJawZf2, 0.72, -0.002, 2], // Smooth mandibular body -> gonial sweep
        [0.198, (0.86 + fullness * 0.52) * (0.93 + 0.07 * jawWidthBlend) * fJawRx3, 0.925, 0.78, 0.003, 3], // Lower lip / upper jaw angle
        [0.240, (0.88 + fullness * 0.58) * (0.94 + 0.06 * jawWidthBlend) * fJawRx4, 0.93, 0.83, 0.003, 3], // Mouth parting seam
        [0.285, (0.90 + fullness * 0.58) * cheekGain * 0.96 * fLowerCheekRx, 0.94, 0.87, 0.003, 3], // Upper lip / Cupid's bow
        [0.335, (0.92 + fullness * 0.50) * cheekGain * 0.96 * fMidCheekRx, 0.945, 0.92, 0.002, 3], // Philtrum / Mid-cheek
        [0.395, 0.935 * cheekGain, 0.945, 0.97, 0.001, 4], // rFace0: Nose Base (subnasale) & Ear Lobe
        [0.455, 0.955 * cheekGain * fCheekHighlightRx, 0.945, 1.02, 0.000, 4], // Nasal tip / Cheekbones / Ear
        [0.515, 0.978, 0.935, 1.06, -0.001, 4], // Mid-bridge / Lower Orbit / Ear
        [0.575, 0.996 * (1 - 0.010 * sexBlend), 0.935 + fBrowZf * 0.35, 1.09, -0.001, 4], // Nasion / Eye level / Upper Ear
        [0.640, 1.012 * fTempleRx, 0.95 + browGain * 0.45 * (1 - 0.55 * sexBlend) + fBrowZf, 1.110, -0.002, 5], // Max cranial width (Temples / Brow / Occiput peak)
        [0.720, 1.002 * fUpperTempleRx, 0.925 + browGain * 0.16 * (1 - 0.55 * sexBlend) + fMidForeheadZf, 1.100, -0.003, 5], // Upper temple / Parietal fullness (smooth sloping forehead)
        [0.800, 0.942 * fFrontalRx, 0.865 + fUpperForeheadZf, 1.036, -0.003, 0], // Frontal bosses / Upper parietal
        [0.865, 0.812 * fParietalRx, 0.750 + fParietalZf, 0.896, -0.003, 0], // Upper parietal curve
        [0.915, 0.580 * fCrownRx, 0.545 + fCrownZf, 0.635, -0.002, 0], // Crown dome transition ring
      ]
    : [
        [0.00, Math.max(minBasalRxF0, 0.60 * jawScale * fChinRx1), 0.80 + 0.04 * jawWidthBlend + fSubmentalZf0 * 0.5, 0.58, -0.006, 2],
        [0.20, (0.86 + fullness * 0.52) * (0.92 + 0.08 * jawWidthBlend) * fJawRx3, 0.92, 0.77, 0.001, 3],
        [0.42, 0.94 * cheekGain * fCheekHighlightRx, 0.945, 0.99, 0.001, 4],
        [0.62, 1.006 * fTempleRx, 0.95 + browGain * 0.45 * (1 - 0.55 * sexBlend) + fBrowZf, 1.105, -0.002, 5],
        [0.78, 0.945 * fFrontalRx, 0.88 + fUpperForeheadZf * 0.8, 1.036, -0.003, 0],
        [0.90, 0.66 * fCrownRx, 0.62 + fCrownZf * 0.6, 0.715, -0.002, 0],
      ];

  for (let i = 0; i < headTable.length; i++) {
    const [yf, rxF, zfF, zbF, zcOff, faceType] = headTable[i];
    // Strictly C1 smooth lateral & occipital ring slope (eliminates ring bunching/kinks along mandible)
    const sideSlope =
      yf < 0.72
        ? Math.sin((yf / 0.72) * Math.PI) * Math.exp(-Math.pow((yf - 0.24) / 0.34, 2))
        : 0;
    const backSlope =
      yf < 0.72
        ? Math.sin((yf / 0.72) * Math.PI) * Math.exp(-Math.pow((yf - 0.22) / 0.34, 2))
        : 0;
    // Continuous posterior nape rise transitioning smoothly from neck ring 3 (+0.0046*sH) into occiput
    const napeRise = (1.0 - Math.min(1, yf / 0.26)) * 0.0050 * sH;
    // Lift the lateral base of the female mandible gently so the jawline angles crisply upward from chin to ear
    const femJawRise = i === 0 ? 0.0068 * sH * sexBlend : i === 1 ? 0.0040 * sH * sexBlend : 0;
    const ySideDelta = fullDensity
      ? femJawRise + sideSlope * 0.0075 * sH * (yf < 0.25 ? 1 - 0.16 * sexBlend : 1)
      : 0;
    const yBackDelta = fullDensity ? napeRise + backSlope * 0.0135 * sH : 0;
    specs.push({
      y: yChin + headH * yf,
      ySideDelta,
      yBackDelta,
      rx: headW * rxF,
      zf: headD * zfF + (i <= 1 ? chinProj * (i === 0 ? 0.55 : 1.0) : 0),
      zb: headD * zbF,
      zc: zcOff * sH,
      regionId: 0,
      faceType,
    });
  }
  return specs;
}

function smoothstep_t(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Builds an integrated nose emerging from the 3×2 anterior facial portal
 * (`rFace0..rFace0+3`, cols `[N_RAD-1, 0, 1]`), with organic rounded glabella
 * root, curved subnasale, rounded alar wings, and adjustable bridge/tip controls.
 */
export function buildIntegratedNose(args: {
  cage: QuadControlCage;
  trunkGrid: readonly (readonly number[])[];
  trunkCols: number;
  rFace0: number;
  sexBlend: number;
  heightScale: number;
  nose: NoseParams;
}): { tipZ: number; wingWidth: number } {
  const { cage, trunkGrid, trunkCols, rFace0, sexBlend, heightScale: sH, nose } = args;
  const loop0 = rectBoundaryLoop(trunkGrid, rFace0, rFace0 + 3, trunkCols - 1, trunkCols + 1, trunkCols);
  cage.addHighlightLoop('nose_portal', '#eab308', loop0);

  const nProj = (0.0125 + 0.0165 * nose.projection - 0.0022 * sexBlend) * sH;
  const nW = (0.0112 + 0.0056 * nose.width - 0.0007 * sexBlend) * sH;
  const bridgeBoost = 0.08 + 0.14 * nose.bridgeHeight;
  const lengthShift = (nose.length - 0.5) * 0.004 * sH;
  const tipLift = (nose.tipTilt - 0.42) * 0.005 * sH;

  // Keep radix & lateral loop0 seam flush with the facial socket/cheek wall (zero sudden step)
  const nasionRecess = (0.0008 + 0.0006 * sexBlend) * sH;
  for (let k = 0; k < 10; k++) {
    const p = cage.getPosition(loop0[k]);
    if (k === 5 || k === 6 || k === 7) {
      const midW = k === 6 ? 1.0 : 0.45;
      cage.setPosition(
        loop0[k],
        p.x * (k === 6 ? 1.0 : 0.68),
        p.y - (k === 6 ? 0.0008 * sH : 0.0004 * sH),
        p.z - nasionRecess * midW
      );
    } else if (k === 0 || k === 2) {
      const sgn = p.x >= 0 ? 1 : -1;
      cage.setPosition(
        loop0[k],
        sgn * Math.max(Math.abs(p.x) * 0.76, nW * 0.92),
        p.y + 0.0014 * sH - lengthShift * 0.15,
        p.z + nProj * 0.02
      );
    } else if (k === 1) {
      // Subnasale origin seated cleanly on philtrum top
      cage.setPosition(loop0[k], 0, p.y + 0.0006 * sH - lengthShift * 0.20, p.z + nProj * 0.02);
    } else if (k === 4 || k === 8) {
      cage.setPosition(loop0[k], p.x * 0.70, p.y, p.z);
    } else if (k === 3 || k === 9) {
      cage.setPosition(loop0[k], p.x * 0.72, p.y, p.z);
    }
  }

  const rings: number[][] = [loop0];
  const specs = [
    { zAdd: nProj * (0.28 + 0.08 * bridgeBoost), xScale: 0.74 - 0.04 * sexBlend, topDrop: 0.0060 * sH, colLift: 0.0012 * sH },
    { zAdd: nProj * 0.64, xScale: 0.58 - 0.04 * sexBlend, topDrop: 0.0130 * sH, colLift: 0.0028 * sH },
    { zAdd: nProj * 0.92, xScale: 0.42 - 0.03 * sexBlend, topDrop: 0.0200 * sH, colLift: 0.0046 * sH },
  ];

  for (let s = 0; s < specs.length; s++) {
    const sp = specs[s];
    const next: number[] = [];
    for (let k = 0; k < 10; k++) {
      const p0 = cage.getPosition(loop0[k]);
      let vx = p0.x * sp.xScale;
      let vy = p0.y;
      let vz = p0.z + sp.zAdd;
      if (k >= 5 && k <= 7) {
        // Sweep top radix progressively DOWN along the dorsal bridge for an unbroken organic curve
        const femDip = s < 2 ? 0.0008 * sH * sexBlend : 0;
        const ridgeZ = sp.zAdd * (0.18 + 0.22 * s + 0.14 * nose.bridgeHeight) - femDip;
        vz = p0.z + ridgeZ;
        vx = p0.x * (0.60 - s * 0.13);
        vy = p0.y - sp.topDrop - lengthShift * (0.12 * (s + 1));
      } else if (k === 0 || k === 2) {
        // Rounded C-shaped alar wings bulging smoothly at mid-wing then tucking cleanly toward tip corner
        const sgn = p0.x >= 0 ? 1 : -1;
        const alarSpan = s === 0 ? 1.08 : s === 1 ? 1.06 : 0.74;
        vx = sgn * nW * alarSpan;
        vz = p0.z + sp.zAdd * (0.38 + s * 0.16);
        vy = p0.y + (0.0024 + s * 0.0014) * sH - lengthShift * 0.18 + tipLift * 0.18 * s;
      } else if (k === 1) {
        // Smooth columella-to-infratip progression (~102 deg nasolabial curve) with even ring spacing
        vz = p0.z + sp.zAdd * (0.40 + s * 0.25);
        vy = p0.y + sp.colLift + tipLift * (0.15 + s * 0.14) - lengthShift * 0.30;
      } else if (k === 3 || k === 9) {
        vx = p0.x * (0.74 - s * 0.14);
        vz = p0.z + sp.zAdd * (0.72 + s * 0.11);
        vy = p0.y - (0.0012 + s * 0.0008) * sH + tipLift * (0.22 * s) - lengthShift * 0.25;
      } else if (k === 4 || k === 8) {
        vx = p0.x * (0.58 - s * 0.10);
        vz = p0.z + sp.zAdd * (0.38 + s * 0.14 + 0.12 * nose.bridgeHeight);
        vy = p0.y - (s + 1) * 0.0032 * sH;
      }
      next.push(cage.addVertex(vx, vy, vz, 0, SUBTAG_NOSE, [0.5 + vx * 2, 0.90]));
    }
    const prev = rings[rings.length - 1];
    for (let k = 0; k < 10; k++) {
      cage.addQuad(prev[k], prev[(k + 1) % 10], next[(k + 1) % 10], next[k]);
    }
    rings.push(next);
  }

  const L = rings[rings.length - 1];
  const p3 = cage.getPosition(L[3]);
  const p4 = cage.getPosition(L[4]);
  const p8 = cage.getPosition(L[8]);
  const p9 = cage.getPosition(L[9]);

  // Soft pearl nasal tip lobule + subtle supratip break
  const tip1Z = (p3.z + p9.z) * 0.5 + nProj * 0.18;
  const tip1 = cage.addVertex(
    0,
    (p3.y + p9.y) * 0.5 + tipLift * 0.55 - 0.0006 * sH - lengthShift * 0.18,
    tip1Z,
    0,
    SUBTAG_NOSE,
    [0.5, 0.91]
  );
  const tip2 = cage.addVertex(
    0,
    (p4.y + p8.y) * 0.5 - 0.0006 * sH,
    (p4.z + p8.z) * 0.5 + nProj * 0.12,
    0,
    SUBTAG_NOSE,
    [0.5, 0.915]
  );

  cage.addQuad(L[0], L[1], tip1, L[9]);
  cage.addQuad(L[1], L[2], L[3], tip1);
  cage.addQuad(L[9], tip1, tip2, L[8]);
  cage.addQuad(tip1, L[3], L[4], tip2);
  cage.addQuad(L[8], tip2, L[6], L[7]);
  cage.addQuad(tip2, L[4], L[5], L[6]);

  return { tipZ: tip1Z, wingWidth: nW * 2 };
}

/**
 * Builds clean 12-vertex C-pinna ears emerging from bilateral 4×2 cranial portals
 * with rounded curved helix shell, posterior tilt, earlobe, antihelix ridge,
 * recessed concave concha bowl, and tragus contour.
 */
export function buildCleanPinnaEar(args: {
  cage: QuadControlCage;
  trunkGrid: readonly (readonly number[])[];
  trunkCols: number;
  rFace0: number;
  side: 1 | -1;
  sexBlend: number;
  heightScale: number;
  ear: EarParams;
  separateEars?: boolean;
}): { helixX: number; conchaX: number } {
  const {
    cage,
    trunkGrid,
    trunkCols,
    rFace0,
    side,
    sexBlend,
    heightScale: sH,
    ear,
    separateEars = false,
  } = args;
  const c0 = side === 1 ? 8 : 22;
  const loop0 = rectBoundaryLoop(trunkGrid, rFace0, rFace0 + 4, c0, c0 + 2, trunkCols);
  cage.addHighlightLoop(side === 1 ? 'ear_portal_L' : 'ear_portal_R', '#38bdf8', loop0);

  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let k = 0; k < 12; k++) {
    const p = cage.getPosition(loop0[k]);
    cx += p.x;
    cy += p.y;
    cz += p.z;
    cage.subTags[loop0[k]] = SUBTAG_EAR_LOOP0;
  }
  cx /= 12;
  cy /= 12;
  cz /= 12;

  const earScale = (1.00 - 0.10 * sexBlend) * (0.80 + 0.40 * ear.size);
  // Natural realistic ear protrusion (9.5–13mm), hugging temporal bone closely at apex and lobule;
  // when separate sculpted ears are active, keep the internal quad patch flush/gently tucked inside
  // the temporal wall with ZERO tilt twist so it never produces a ghost ridge around the ear root.
  const earOut = separateEars
    ? -0.0014 * sH
    : (0.0075 + 0.0105 * ear.protrusion) * sH * earScale;
  // Natural ~15° backward tilt matching mandibular ramus and nasal bridge (disabled for flush separateEars patch)
  const tiltAngle = separateEars ? 0 : (15.0 + 8.0 * (ear.tilt - 0.5)) * (Math.PI / 180);
  const cosTilt = Math.cos(tiltAngle);
  const sinTilt = Math.sin(tiltAngle);
  const earDrop = separateEars ? 0 : -0.004 * sH;
  const lobeDrop = separateEars ? 0 : (0.0035 + (ear.lobeLength - 0.5) * 0.006) * sH;

  // Vertex flare multipliers around 12 boundary vertices:
  // k=0,1 (lobule): soft rounded projection (0.26..0.34)
  // k=2 (antitragus): 0.52
  // k=3,4,5 (posterior helix): 0.85..1.00 (full natural auriculocephalic angle)
  // k=6,7 (superior crest/apex): 0.65..0.44 (curves inward toward cranium)
  // k=8,9 (anterior root): 0.18..0.16 (hugs skull)
  // k=10 (tragus): 0.32 (tragus flap over meatus)
  // k=11 (intertragic incisure): 0.22
  const FLARE_PROFILE = [0.26, 0.34, 0.52, 0.85, 1.00, 0.92, 0.65, 0.44, 0.18, 0.16, 0.32, 0.22];

  const specs = separateEars
    ? [
        { out: earOut * 0.35, back: 0, sy: 0.84, sz: 0.84 },
        { out: earOut * 0.72, back: 0, sy: 0.66, sz: 0.66 },
        { out: earOut * 0.95, back: 0, sy: 0.46, sz: 0.46 },
        { out: earOut * 1.05, back: 0, sy: 0.26, sz: 0.26 },
      ]
    : [
        { out: earOut * 0.30, back: -0.0010 * sH, sy: 0.92, sz: 0.92 }, // Concha wall / antihelix base
        { out: earOut * 0.68, back: -0.0022 * sH, sy: 0.96, sz: 0.95 }, // Scapha trough / antihelix ridge
        { out: earOut * 0.96, back: -0.0035 * sH, sy: 0.90, sz: 0.88 }, // Crest of the rolled helix
        { out: earOut * 0.58, back: -0.0020 * sH, sy: 0.72, sz: 0.68 }, // Inner rolled helix margin curling into scapha
      ];

  let helixX = 0;
  const rings: number[][] = [loop0];
  for (let s = 0; s < specs.length; s++) {
    const sp = specs[s];
    const next: number[] = [];
    for (let k = 0; k < 12; k++) {
      const p0 = cage.getPosition(loop0[k]);
      const dy0 = p0.y - cy;
      const dz0 = p0.z - cz;
      const flare = separateEars ? 1.0 : FLARE_PROFILE[k];

      // Natural ~15° backward tilt: rotates dy0 and dz0
      let dyTilted = dy0 * sp.sy;
      let dzTilted = dz0 * sp.sz;
      // Backward pitch: top (+Y) moves backward (-Z), lobule (-Y) moves forward (+Z)
      const dyRot = dyTilted * cosTilt + dzTilted * sinTilt;
      const dzRot = -dyTilted * sinTilt + dzTilted * cosTilt;

      // Soft fleshy lobule elongation downward & slight forward positioning
      let yLobe = 0;
      let zLobe = 0;
      if (!separateEars && (k === 0 || k === 1 || k === 2)) {
        const lWeight = k === 1 ? 1.0 : 0.65;
        yLobe = -lobeDrop * lWeight * (s >= 1 ? 1.0 : 0.45);
        zLobe = 0.0016 * sH * lWeight;
      }
      // Tragus projection forward
      let zTragus = 0;
      if (!separateEars && k === 10) {
        zTragus = 0.0022 * sH * (s === 1 || s === 2 ? 1.0 : 0.5);
      }

      const vy = cy + dyRot + earDrop + yLobe;
      const vz = cz + dzRot + sp.back * flare + zLobe + zTragus;
      const vx = separateEars
        ? p0.x + (cx - p0.x) * (1.0 - sp.sy) * 0.35 + side * sp.out
        : p0.x + side * Math.max(0.0012 * sH, sp.out * flare);

      if (s === 2 && (k === 3 || k === 4 || k === 5)) {
        helixX = Math.max(helixX, Math.abs(vx));
      }
      next.push(
        cage.addVertex(
          vx,
          vy,
          vz,
          0,
          SUBTAG_EAR_RING_BASE + s,
          [side === 1 ? 0.76 : 0.24, 0.91]
        )
      );
    }
    const prev = rings[rings.length - 1];
    for (let k = 0; k < 12; k++) {
      cage.addQuad(prev[k], prev[(k + 1) % 12], next[(k + 1) % 12], next[k]);
    }
    rings.push(next);
  }

  // Deep concave concha bowl cap (3 interior vertices -> 8 pure quads, 0 poles)
  const L = rings[rings.length - 1];
  const conchaX = separateEars ? cx + side * (earOut * 1.15) : cx + side * (earOut * 0.18);
  const in1 = cage.addVertex(
    separateEars ? conchaX : conchaX + side * 0.0008 * sH,
    cy - (separateEars ? 0.0025 * sH : 0.007 * sH) + earDrop,
    cz + 0.001 * sH,
    0,
    SUBTAG_EAR_CONCHA,
    [side === 1 ? 0.77 : 0.23, 0.90]
  );
  const in2 = cage.addVertex(
    separateEars ? conchaX : conchaX - side * 0.0010 * sH,
    cy + earDrop,
    cz - (separateEars ? 0.001 * sH : 0.0025 * sH),
    0,
    SUBTAG_EAR_CONCHA,
    [side === 1 ? 0.77 : 0.23, 0.91]
  );
  const in3 = cage.addVertex(
    separateEars ? conchaX : conchaX + side * 0.0006 * sH,
    cy + (separateEars ? 0.0025 * sH : 0.007 * sH) + earDrop,
    cz - (separateEars ? 0.002 * sH : 0.0045 * sH),
    0,
    SUBTAG_EAR_CONCHA,
    [side === 1 ? 0.77 : 0.23, 0.92]
  );

  cage.addQuad(L[0], L[1], in1, L[11]);
  cage.addQuad(L[1], L[2], L[3], in1);
  cage.addQuad(L[11], in1, in2, L[10]);
  cage.addQuad(in1, L[3], L[4], in2);
  cage.addQuad(L[10], in2, in3, L[9]);
  cage.addQuad(in2, L[4], L[5], in3);
  cage.addQuad(L[9], in3, L[7], L[8]);
  cage.addQuad(in3, L[5], L[6], L[7]);

  return { helixX, conchaX: Math.abs(conchaX) };
}

/**
 * Builds a watertight inward-extruded oral cavity ("mouthbag") from the 4×2 anterior mouth
 * portal (`rMouth0..rMouth0+2`, cols `[trunkCols-2, trunkCols-1, 0, 1, 2]`).
 *
 * Ring 1 tucks tightly behind the upper/lower vermilion borders (`±1.4mm` around `seamY`)
 * so the mouth appears naturally closed at rest (`mouthOpen = 0`) while allowing `lip_lower`
 * (TMJ) and `lip_upper` skeletal rotation to part the lips cleanly and expose the dental
 * arches, gums, tongue, and deep mucosal cavity walls.
 */
export function buildWatertightMouthBag(args: {
  cage: QuadControlCage;
  trunkGrid: readonly (readonly number[])[];
  trunkCols: number;
  rMouth0: number;
  sexBlend: number;
  heightScale: number;
  headH: number;
  yChin: number;
}): { seamY: number; mouthHalfW: number } {
  const { cage, trunkGrid, trunkCols, rMouth0, sexBlend, heightScale: sH, headH, yChin } = args;
  const loop0 = rectBoundaryLoop(
    trunkGrid,
    rMouth0,
    rMouth0 + 2,
    trunkCols - 2,
    trunkCols + 2,
    trunkCols
  );
  cage.addHighlightLoop('mouth_portal', '#fb7185', loop0);

  // Tag outer mouth perimeter as lip seam so outer vermilion projects onto V21 SDF while
  // interior mouthbag rings (SUBTAG_ORAL_BAG) remain protected inside the skull.
  let halfW0 = 0.025 * sH;
  let sumZ = 0;
  for (let k = 0; k < 12; k++) {
    cage.subTags[loop0[k]] = SUBTAG_LIP_SEAM;
    const p = cage.getPosition(loop0[k]);
    halfW0 = Math.max(halfW0, Math.abs(p.x));
    sumZ += p.z;
  }
  const seamY = yChin + headH * 0.247;
  const avgPortalZ = sumZ / 12;

  const rings: number[][] = [loop0];
  const bagSpecs: Array<{
    xScale: number;
    yTop: number;
    yBot: number;
    zInset: number;
    latPinch: number;
  }> = [
    // Ring 1: Closed-at-rest inner lip contact mucosa (~1mm slit recessed cleanly behind vermilion crests)
    { xScale: 0.86, yTop: 0.0005 * sH, yBot: 0.0005 * sH, zInset: 0.0076 * sH, latPinch: 0.62 },
    // Ring 2: Anterior oral vestibule (expands cleanly behind closed lips to clear incisors/gums)
    { xScale: 0.92, yTop: 0.0044 * sH, yBot: 0.0042 * sH, zInset: 0.0160 * sH, latPinch: 0.40 },
    // Ring 3: Mid oral cavity (palatal vault roof & sublingual floor clear dental arches & tongue)
    { xScale: 0.96, yTop: 0.0145 * sH, yBot: 0.0135 * sH, zInset: 0.0285 * sH, latPinch: 0.22 },
    // Ring 4: Posterior soft palate / faucial pillars
    { xScale: 0.78, yTop: 0.0132 * sH, yBot: 0.0118 * sH, zInset: 0.0410 * sH, latPinch: 0.20 },
    // Ring 5: Anterior pharynx throat rim (safely forward of cervical spine & TMJ condyles)
    { xScale: 0.52, yTop: 0.0094 * sH, yBot: 0.0088 * sH, zInset: 0.0525 * sH, latPinch: 0.22 },
  ];

  for (let s = 0; s < bagSpecs.length; s++) {
    const sp = bagSpecs[s];
    const next: number[] = [];
    for (let k = 0; k < 12; k++) {
      const p0 = cage.getPosition(loop0[k]);
      const isBot = k <= 4;
      const isTop = k >= 6 && k <= 10;
      const latFrac = Math.min(1, Math.abs(p0.x) / Math.max(1e-4, halfW0));
      const archTaper = 1.0 - sp.latPinch * latFrac * latFrac;
      const vx = p0.x * sp.xScale;
      const vy = seamY + (isTop ? sp.yTop * archTaper : isBot ? -sp.yBot * archTaper : 0);
      // Slight anterior curvature relief on corners so midline pharynx stays deeply pocketed
      const vz = p0.z - sp.zInset - (s >= 1 ? 0.0025 * sH * (1.0 - latFrac * latFrac) : 0);
      next.push(
        cage.addVertex(
          vx,
          vy,
          vz,
          0,
          SUBTAG_ORAL_BAG,
          [0.5 + vx * 2, 0.24 - s * 0.02]
        )
      );
    }
    const prev = rings[rings.length - 1];
    for (let k = 0; k < 12; k++) {
      cage.addQuad(prev[k], prev[(k + 1) % 12], next[(k + 1) % 12], next[k]);
    }
    rings.push(next);
  }

  // Watertight 8-quad posterior pharynx back wall (X-symmetric 4x2 topology, 0 poles)
  const L = rings[rings.length - 1];
  const pR = cage.getPosition(L[1]);
  const pL = cage.getPosition(L[3]);
  const zCap = Math.min(avgPortalZ - 0.0550 * sH, cage.getPosition(L[2]).z - 0.0045 * sH);
  const inR = cage.addVertex(pR.x * 0.72, seamY, zCap, 0, SUBTAG_ORAL_BAG, [0.48, 0.14]);
  const inC = cage.addVertex(0, seamY, zCap - 0.0018 * sH, 0, SUBTAG_ORAL_BAG, [0.50, 0.14]);
  const inL = cage.addVertex(pL.x * 0.72, seamY, zCap, 0, SUBTAG_ORAL_BAG, [0.52, 0.14]);

  cage.addQuad(L[0], L[1], inR, L[11]);
  cage.addQuad(L[1], L[2], inC, inR);
  cage.addQuad(L[2], L[3], inL, inC);
  cage.addQuad(L[3], L[4], L[5], inL);
  cage.addQuad(L[11], inR, L[9], L[10]);
  cage.addQuad(inR, inC, L[8], L[9]);
  cage.addQuad(inC, inL, L[7], L[8]);
  cage.addQuad(inL, L[5], L[6], L[7]);

  return {
    seamY,
    mouthHalfW: (0.0246 - 0.0005 * sexBlend) * sH,
  };
}

