import { QuadControlCage, rectBoundaryLoop } from '../../geometry/quadMesh';
import {
  CraniofacialParams,
  EarParams,
  NoseParams,
  SUBTAG_EAR_CONCHA,
  SUBTAG_EAR_LOOP0,
  SUBTAG_EAR_RING_BASE,
  SUBTAG_NOSE,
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
    craniofacial,
    fullDensity,
  } = args;

  const headW = baseHeadW * (0.85 + 0.30 * craniofacial.headWidth);
  const headD = baseHeadD * (0.86 + 0.28 * craniofacial.headDepth);
  // Combine legacy jawTaper (higher = slimmer) with craniofacial.jawWidth (higher = wider)
  const jawWidthBlend = 0.55 * craniofacial.jawWidth + 0.45 * (1 - jawTaper);
  const jawScale = 0.76 + 0.28 * jawWidthBlend;
  const chinProj = (craniofacial.chinProjection - 0.5) * 0.016 * sH;
  const cheekGain = 0.94 + 0.14 * craniofacial.cheekboneWidth + 0.05 * craniofacial.facialFullness;
  const browGain = 0.06 * craniofacial.browProminence;
  const fullness = (craniofacial.facialFullness - 0.5) * 0.08;

  const specs: HeadRingSpec[] = [];
  const neckT = fullDensity ? [0.0, 0.30, 0.62, 0.90] : [0.0, 0.55];
  for (let i = 0; i < neckT.length; i++) {
    const t = neckT[i];
    const y = yNeckBase + (yChin - yNeckBase) * t;
    const flare = i === 0 ? 1.28 : i === 1 && fullDensity ? 1.16 : i === 2 ? 1.06 : 1.00;
    const rx = neckW * flare;
    const zf = neckW * (0.95 + 0.32 * t * t) * (i === 0 ? 1.18 : 1.0);
    const zb = neckW * (1.12 - 0.12 * t) * (i === 0 ? 1.16 : 1.0);
    const zc = (0.001 + 0.007 * t) * sH;
    specs.push({
      y,
      rx,
      zf,
      zb,
      zc,
      regionId: 1,
      faceType: (fullDensity ? i === 2 : i === 1) ? 1 : 0,
    });
  }

  const headTable: Array<[number, number, number, number, number, number]> = fullDensity
    ? [
        // [yf, rxF, zfF, zbF, zcOff, faceType]
        [0.00, 0.56 * jawScale, 0.72 + 0.06 * jawWidthBlend, 0.58, 0.008, 2], // Submental jawline / Inferior mental border
        [0.075, 0.64 * jawScale + fullness * 0.4, 0.88 + 0.05 * jawWidthBlend, 0.66, 0.010, 2], // Chin pad (Mental prominence) / Lower mandible
        [0.145, 0.72 * jawScale + fullness * 0.5, 0.95 + 0.03 * jawWidthBlend, 0.73, 0.010, 2], // Labiomental / Jaw angle
        [0.20, (0.80 + fullness) * (0.90 + 0.10 * jawWidthBlend), 0.97, 0.79, 0.009, 3], // Lower lip plane
        [0.23, (0.84 + fullness) * (0.91 + 0.09 * jawWidthBlend), 0.97, 0.82, 0.009, 3], // Mouth parting seam
        [0.27, (0.88 + fullness) * cheekGain * 0.95, 0.98, 0.86, 0.008, 3], // Upper lip / Cupid's bow
        [0.32, (0.92 + fullness) * cheekGain, 0.98, 0.90, 0.007, 3], // Philtrum / Mid-cheek
        [0.39, 0.95 * cheekGain, 0.98, 0.95, 0.006, 4], // rFace0: Nose Base (subnasale) & Ear Lobe
        [0.45, 0.97 * cheekGain, 0.98, 1.00, 0.005, 4], // Nasal tip / Cheekbones / Ear
        [0.51, 0.99, 0.97, 1.04, 0.004, 4], // Mid-bridge / Lower Orbit / Ear
        [0.57, 1.00, 0.97, 1.07, 0.003, 4], // Nasion / Eye level / Upper Ear
        [0.64, 0.99, 0.99 + browGain * 0.55, 1.08, 0.002, 5], // Brow Ridge / Glabella / Ear Top
        [0.72, 0.97, 0.96 + browGain * 0.20, 1.07, 0.001, 5], // Forehead
        [0.80, 0.92, 0.91, 1.02, 0.001, 0], // Upper Forehead (smooth oval skull)
        [0.88, 0.81, 0.81, 0.92, 0.000, 0], // Parietal Dome
        [0.94, 0.61, 0.60, 0.71, 0.000, 0], // Crown Cap Border
      ]
    : [
        [0.00, 0.42 * jawScale, 0.85 + 0.05 * jawWidthBlend, 0.48, 0.014, 2],
        [0.20, (0.78 + fullness) * (0.88 + 0.12 * jawWidthBlend), 0.96, 0.74, 0.011, 3],
        [0.42, 0.94 * cheekGain, 0.98, 0.96, 0.007, 4],
        [0.62, 0.98, 0.99 + browGain * 0.55, 1.06, 0.003, 5],
        [0.78, 0.92, 0.91, 1.01, 0.001, 0],
        [0.91, 0.74, 0.73, 0.84, 0.001, 0],
      ];

  for (let i = 0; i < headTable.length; i++) {
    const [yf, rxF, zfF, zbF, zcOff, faceType] = headTable[i];
    // Gentle v31.12-inspired anatomical ring tilt: chin slopes smoothly up to gonial angle & occiput
    const slopeEnv =
      yf < 0.08
        ? yf / 0.08
        : yf < 0.72
          ? Math.max(0, 1 - (yf - 0.08) / 0.64)
          : 0;
    const ySideDelta = fullDensity ? slopeEnv * 0.011 * sH * (faceType === 2 ? 1.25 : 0.75) : 0;
    const yBackDelta = fullDensity ? slopeEnv * 0.016 * sH : 0;
    specs.push({
      y: yChin + headH * yf,
      ySideDelta,
      yBackDelta,
      rx: headW * rxF,
      zf: headD * zfF + (i === 0 ? chinProj : 0),
      zb: headD * zbF,
      zc: zcOff * sH,
      regionId: 0,
      faceType,
    });
  }
  return specs;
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

  const nProj = (0.013 + 0.017 * nose.projection - 0.003 * sexBlend) * sH;
  const nW = (0.013 + 0.009 * nose.width - 0.0022 * sexBlend) * sH;
  const bridgeBoost = 0.12 + 0.16 * nose.bridgeHeight;
  const lengthShift = (nose.length - 0.5) * 0.005 * sH;
  const tipLift = (nose.tipTilt - 0.42) * 0.005 * sH;

  // Soften outer nose portal vertices so bridge/wings/subnasale emerge organically from cheeks & brow
  for (let k = 0; k < 10; k++) {
    const p = cage.getPosition(loop0[k]);
    if (k === 5 || k === 6 || k === 7) {
      cage.setPosition(loop0[k], p.x * 0.84, p.y, p.z + nProj * (0.01 + 0.04 * nose.bridgeHeight));
    } else if (k === 0 || k === 2) {
      const sgn = p.x >= 0 ? 1 : -1;
      cage.setPosition(loop0[k], sgn * Math.max(Math.abs(p.x), nW * 0.96), p.y + 0.0012 * sH, p.z);
    } else if (k === 1) {
      cage.setPosition(loop0[k], 0, p.y - 0.0016 * sH, p.z + nProj * 0.06);
    }
  }

  const rings: number[][] = [loop0];
  const specs = [
    { zAdd: nProj * (0.28 + 0.08 * bridgeBoost), xScale: 0.78 - 0.06 * sexBlend, yTip: -0.0012 * sH },
    { zAdd: nProj * 0.68, xScale: 0.58 - 0.06 * sexBlend, yTip: -0.0018 * sH - lengthShift * 0.35 },
    { zAdd: nProj * 0.94, xScale: 0.40 - 0.04 * sexBlend, yTip: tipLift - lengthShift * 0.45 },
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
        // Flush soft nasion root blending continuously into glabella
        vz = p0.z + sp.zAdd * (0.02 + 0.14 * nose.bridgeHeight) * (k === 6 ? 1.15 : 0.65);
        vx *= 0.64 - s * 0.06;
      } else if (k === 0 || k === 2) {
        // Rounded alar wings curving softly upward into cheek crease
        const sgn = p0.x >= 0 ? 1 : -1;
        vx = sgn * nW * (0.98 - s * 0.22);
        vz = p0.z + sp.zAdd * (0.32 + s * 0.06);
        vy += 0.0008 * sH - lengthShift * 0.18;
      } else if (k === 1) {
        // Rounded columella sloping gently downward below alar wings
        vz = p0.z + sp.zAdd * (0.34 + s * 0.16);
        vy += sp.yTip;
      } else if (k === 3 || k === 9) {
        vx *= 0.80;
        vz = p0.z + sp.zAdd * (0.72 + s * 0.08);
      } else if (k === 4 || k === 8) {
        vx *= 0.60 - s * 0.06;
        vz = p0.z + sp.zAdd * (0.56 + 0.18 * nose.bridgeHeight);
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

  // Rounded nasal tip lobule (slightly lower/softer than bridge plane)
  const tip1Z = (p3.z + p9.z) * 0.5 + nProj * 0.16;
  const tip1 = cage.addVertex(
    0,
    (p3.y + p9.y) * 0.5 + tipLift * 0.45 - 0.0012 * sH,
    tip1Z,
    0,
    SUBTAG_NOSE,
    [0.5, 0.91]
  );
  const tip2 = cage.addVertex(
    0,
    (p4.y + p8.y) * 0.5,
    (p4.z + p8.z) * 0.5 + nProj * 0.09,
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
}): { helixX: number; conchaX: number } {
  const { cage, trunkGrid, trunkCols, rFace0, side, sexBlend, heightScale: sH, ear } = args;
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

  const earScale = (1.02 - 0.14 * sexBlend) * (0.76 + 0.48 * ear.size);
  const earOut = (0.0080 + 0.0135 * ear.protrusion) * sH * earScale;
  const earTilt = 0.28 + 0.26 * ear.tilt;
  const earDrop = -0.012 * sH;
  const lobeDrop = (ear.lobeLength - 0.5) * 0.007 * sH;

  const specs = [
    { out: earOut * 0.30, back: -0.0014 * sH, sy: 0.88, sz: 0.86 },
    { out: earOut * 0.72, back: -0.0032 * sH, sy: 0.90, sz: 0.88 },
    { out: earOut * 0.94, back: -0.0040 * sH, sy: 0.82, sz: 0.78 }, // Rolled helix crest
    { out: earOut * 0.52, back: -0.0026 * sH, sy: 0.60, sz: 0.52 }, // Antihelix / scapha step
  ];

  let helixX = 0;
  const rings: number[][] = [loop0];
  for (let s = 0; s < specs.length; s++) {
    const sp = specs[s];
    const next: number[] = [];
    for (let k = 0; k < 12; k++) {
      const p0 = cage.getPosition(loop0[k]);
      const dy = p0.y - cy;
      const dz = p0.z - cz;
      const isPosterior = dz < 0;
      const isLobe = dy < -0.011 * sH;
      const isTragus = !isPosterior && Math.abs(dy) < 0.008 * sH;
      // Smooth rounded oval C-shell curve (no flat vertical paper edge!)
      const vNorm = Math.max(-1, Math.min(1, dy / (0.028 * sH)));
      const hNorm = Math.max(-1, Math.min(1, dz / (0.022 * sH)));
      const cArch = Math.max(0.20, Math.sqrt(Math.max(0.0, 1.0 - vNorm * vNorm * 0.85)));
      const curlBack = (0.45 + 0.55 * (1.0 - Math.abs(hNorm) * 0.45));
      const flare = (isPosterior ? 1.0 : isTragus ? 0.48 : 0.30) * cArch * curlBack;
      const yTilt = dy * sp.sy + earDrop * (0.45 + 0.55 * (s / 3)) - (isLobe ? lobeDrop * (s >= 1 ? 1 : 0.4) : 0);
      const topTuck = vNorm > 0.25 ? (vNorm - 0.25) * 0.009 * sH : 0;
      const zTilt = dz * sp.sz - yTilt * earTilt * 0.42 + sp.back * flare - topTuck;
      const xPos = p0.x + side * (Math.max(0.0012 * sH, sp.out * flare) * (isLobe ? 0.82 : 1.0));
      if (s === 2 && isPosterior) helixX = Math.max(helixX, Math.abs(xPos));
      next.push(
        cage.addVertex(
          xPos,
          cy + yTilt,
          cz + zTilt,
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
  const conchaX = cx + side * (earOut * 0.30);
  const in1 = cage.addVertex(conchaX, cy - 0.008 * sH + earDrop * 0.8, cz - 0.003 * sH, 0, SUBTAG_EAR_CONCHA, [side === 1 ? 0.77 : 0.23, 0.90]);
  const in2 = cage.addVertex(conchaX - side * 0.0015 * sH, cy + earDrop * 0.8, cz - 0.004 * sH, 0, SUBTAG_EAR_CONCHA, [side === 1 ? 0.77 : 0.23, 0.91]);
  const in3 = cage.addVertex(conchaX, cy + 0.008 * sH + earDrop * 0.8, cz - 0.004 * sH, 0, SUBTAG_EAR_CONCHA, [side === 1 ? 0.77 : 0.23, 0.92]);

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
