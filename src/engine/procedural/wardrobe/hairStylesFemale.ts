import { ProceduralHairStyleId } from './hairCatalog';
import {
  addLock,
  appendCoilPuff,
  appendHairbandTie,
  appendSculptedBun,
  appendSpiralDrill,
  appendWovenBraid,
  HairBuildCtx,
  StrandControlPoint,
} from './hairPrimitives';

function addGatherRibbons(
  ctx: HairBuildCtx,
  knotX: number,
  knotY: number,
  knotZ: number,
  count = 12,
  sideOnly = 0
): void {
  const { skullRx, skullRz, headZ, hairlineFrontY, crownY, headH } = ctx;
  for (let k = 0; k < count; k++) {
    const baseT = k / Math.max(1, count - 1) - 0.5;
    const ang = sideOnly === 0 ? baseT * Math.PI * 1.38 : (sideOnly > 0 ? 0.12 : -0.12) + baseT * Math.PI * 0.85;
    const sA = Math.sin(ang);
    const cA = Math.cos(ang);
    const pStart: StrandControlPoint = {
      x: sA * skullRx * 0.78,
      y: hairlineFrontY + (crownY - hairlineFrontY) * (0.28 + 0.24 * Math.max(0, cA)),
      z: headZ + skullRz * (0.62 * cA - 0.02),
      rx: 0.014,
      rz: 0.0042,
    };
    const pCrest: StrandControlPoint = {
      x: sA * skullRx * 0.56 + knotX * 0.18,
      y: crownY - (1 - Math.max(0, cA)) * headH * 0.14 + 0.006,
      z: headZ + skullRz * (0.08 * cA - 0.04),
      rx: 0.017,
      rz: 0.0052,
    };
    const pBack: StrandControlPoint = {
      x: sA * skullRx * 0.42 + knotX * 0.55,
      y: crownY - (1 - Math.max(0, cA)) * headH * 0.22 - 0.006,
      z: headZ - skullRz * 0.50 + (knotZ - (headZ - skullRz)) * 0.22,
      rx: 0.016,
      rz: 0.0050,
    };
    const pKnot: StrandControlPoint = {
      x: knotX + sA * 0.009,
      y: knotY + 0.003,
      z: knotZ + 0.008,
      rx: 0.010,
      rz: 0.005,
    };
    addLock(ctx, [pStart, pCrest, pBack, pKnot], {
      steps: 12,
      radialSegs: 7,
      outwardHint: { x: sA * 0.65, y: 0.72, z: -0.35 },
      toneBias: 0.94 + (k % 2) * 0.06,
      rootTaper: 0.32,
      tipTaper: 0.55,
      keelStrength: 0.14,
      clearance: 0.0024,
    });
  }
}

function addSoftFramingWisps(ctx: HairBuildCtx, dropY: number, forward = 0.76): void {
  const { skullRx, skullRz, headZ, crownY, hairlineFrontY, headY, sideEarClearX } = ctx;
  for (const side of [-1, 1] as const) {
    addLock(
      ctx,
      [
        { x: side * 0.010, y: crownY - 0.005, z: headZ + skullRz * 0.42, rx: 0.014, rz: 0.007 },
        { x: side * skullRx * 0.94, y: hairlineFrontY + 0.006, z: headZ + skullRz * (forward + 0.06), rx: 0.015, rz: 0.008, twist: side * 0.16 },
        { x: side * sideEarClearX * 0.98, y: headY - 0.024, z: headZ + skullRz * 0.52, rx: 0.013, rz: 0.007 },
        { x: side * skullRx * 0.92, y: dropY, z: headZ + skullRz * 0.48, rx: 0.005, rz: 0.003 },
      ],
      { steps: 12, radialSegs: 8, outwardHint: { x: side * 0.75, y: 0.22, z: 0.62 }, toneBias: 1.04, headWeightFn: ctx.longLockWeight }
    );
  }
}

function addBluntAnimeBangs(ctx: HairBuildCtx, count = 7, dropOffset = -0.018): void {
  const { skullRx, skullRz, headZ, crownY, hairlineFrontY } = ctx;
  for (let k = 0; k < count; k++) {
    const f = count > 1 ? k / (count - 1) - 0.5 : 0;
    addLock(
      ctx,
      [
        { x: f * skullRx * 0.78, y: crownY - 0.004, z: headZ + skullRz * 0.28, rx: 0.018, rz: 0.009 },
        { x: f * skullRx * 0.92, y: hairlineFrontY + 0.022, z: headZ + skullRz * 0.92, rx: 0.019, rz: 0.009 },
        { x: f * skullRx * 0.94, y: hairlineFrontY + dropOffset + Math.abs(f) * 0.008, z: headZ + skullRz * 1.02, rx: 0.013, rz: 0.005 },
      ],
      { steps: 9, radialSegs: 7, outwardHint: { x: f * 0.25, y: 0.52, z: 0.85 }, toneBias: 0.95 + (k % 2) * 0.05, tipTaper: 0.55, keelStrength: 0.16 }
    );
  }
}

function addCascadingBackCurtain(
  ctx: HairBuildCtx,
  opts: { count: number; bottomY: number; waveAmp?: number; spreadMul?: number }
): void {
  const { skullRx, skullRz, headZ, crownY, headY, headH, neckY, shoulderY, shoulderHalfW, sideEarClearX, chestBackZ } = ctx;
  const waveAmp = opts.waveAmp ?? 0.008;
  const spreadMul = opts.spreadMul ?? 1.0;
  for (let k = 0; k < opts.count; k++) {
    const u = k / Math.max(1, opts.count - 1);
    const ang = (0.34 + u * 1.32) * Math.PI;
    const sA = Math.sin(ang);
    const cA = Math.cos(ang);
    const isSideShoulder = Math.abs(cA) < 0.38;
    const isUpperSplit = k % 2 === 1;
    const radX = Math.max(sideEarClearX + 0.008, skullRx + 0.016);
    const radZ = skullRz + 0.016;
    const drapeX = sA * (radX + (isSideShoulder ? 0.026 : 0.022)) * spreadMul;
    const shoulderSplayX = sA * Math.max(radX + 0.032, isSideShoulder ? shoulderHalfW * 0.66 : radX + 0.026) * spreadMul;
    const neckBackZ = Math.min(headZ + cA * (radZ + 0.015), chestBackZ - 0.014);
    const waveA = Math.sin(k * 1.4) * waveAmp;
    const bottomY = opts.bottomY + (isSideShoulder ? 0.065 : isUpperSplit ? 0.025 : -0.02);

    addLock(
      ctx,
      [
        { x: sA * skullRx * 0.30, y: crownY - 0.004, z: headZ + cA * skullRz * 0.22, rx: 0.018, rz: 0.009 },
        { x: sA * (radX + 0.006), y: headY + headH * 0.38, z: headZ + cA * (radZ + 0.006), rx: 0.023, rz: 0.012 },
        { x: drapeX + waveA, y: neckY + 0.025, z: neckBackZ - (isUpperSplit ? 0.008 : 0), rx: 0.025, rz: 0.013, twist: sA * 0.12 },
        { x: shoulderSplayX - waveA, y: shoulderY - 0.035, z: chestBackZ - 0.026 - (isUpperSplit ? 0.008 : 0), rx: 0.023, rz: 0.012 },
        { x: shoulderSplayX * 0.96, y: bottomY, z: chestBackZ - 0.030 - (isUpperSplit ? 0.006 : 0), rx: 0.009, rz: 0.005 },
      ],
      { steps: 15, radialSegs: 8, outwardHint: { x: sA * 0.68, y: 0.18, z: Math.min(-0.35, cA) }, toneBias: 0.92 + ((k % 3) - 1) * 0.06, keelStrength: 0.26, headWeightFn: ctx.longLockWeight }
    );
  }
}

function addPonytailWaterfall(
  ctx: HairBuildCtx,
  knotX: number,
  knotY: number,
  knotZ: number,
  lenScale = 1.0,
  swayX = 0.0,
  tieHex = '#8f6d46'
): void {
  appendHairbandTie(ctx.acc, { x: knotX, y: knotY, z: knotZ }, { x: swayX * 0.3, y: -0.45, z: -0.89 }, 0.024, 0.022, 0.0075, tieHex);

  addLock(
    ctx,
    [
      { x: knotX, y: knotY + 0.004, z: knotZ + 0.006, rx: 0.021, rz: 0.017 },
      { x: knotX + swayX * 0.35, y: knotY + 0.018, z: knotZ - 0.050, rx: 0.034, rz: 0.026 },
      { x: knotX + swayX * 0.65, y: knotY - 0.085 * lenScale, z: knotZ - 0.076, rx: 0.031, rz: 0.023 },
      { x: knotX + swayX * 0.85, y: knotY - 0.215 * lenScale, z: knotZ - 0.068, rx: 0.022, rz: 0.016 },
      { x: knotX + swayX, y: knotY - 0.305 * lenScale, z: knotZ - 0.048, rx: 0.008, rz: 0.006 },
    ],
    { steps: 14, radialSegs: 10, outwardHint: { x: 0, y: 0.45, z: -0.89 }, toneBias: 0.96, rootTaper: 0.85, tipTaper: 0.10, keelStrength: 0.18, concaveUnderside: 0.85, headWeightFn: ctx.longLockWeight, pinScalp: false }
  );

  for (let w = 0; w < 6; w++) {
    const ang = (w / 6) * Math.PI * 2 + 0.32;
    const sx = Math.cos(ang);
    const sz = Math.sin(ang);
    const ls = lenScale * (0.88 + (w % 3) * 0.10);
    addLock(
      ctx,
      [
        { x: knotX + sx * 0.008, y: knotY + 0.004, z: knotZ + 0.002 + sz * 0.006, rx: 0.012, rz: 0.007 },
        { x: knotX + swayX * 0.35 + sx * 0.028, y: knotY + 0.024, z: knotZ - 0.056 + sz * 0.012, rx: 0.018, rz: 0.010, twist: sx * 0.22 },
        { x: knotX + swayX * 0.70 + sx * 0.036, y: knotY - 0.10 * ls, z: knotZ - 0.084 + sz * 0.014, rx: 0.016, rz: 0.009 },
        { x: knotX + swayX * 0.90 + sx * 0.022, y: knotY - 0.24 * ls, z: knotZ - 0.072 + sz * 0.010, rx: 0.011, rz: 0.006 },
        { x: knotX + swayX + sx * 0.010, y: knotY - 0.33 * ls, z: knotZ - 0.044, rx: 0.004, rz: 0.003 },
      ],
      { steps: 14, radialSegs: 8, outwardHint: { x: sx * 0.7, y: 0.35, z: -0.75 + sz * 0.3 }, toneBias: 0.92 + (w % 3) * 0.065, keelStrength: 0.28, headWeightFn: ctx.longLockWeight, pinScalp: false }
    );
  }
}

export function buildFemaleHairStyle(ctx: HairBuildCtx, styleId: ProceduralHairStyleId): boolean {
  const { skullRx, skullRz, headZ, headY, headH, crownY, neckY, chestY, shoulderY, shoulderHalfW, hairlineFrontY, napeMinY, sideEarClearX, chestBackZ } = ctx;
  const chinDrop = neckY + (headY - neckY) * 0.22;

  switch (styleId) {
    case 'bob-waves': {
      addSoftFramingWisps(ctx, chinDrop + 0.006, 0.80);
      for (let k = 0; k < 12; k++) {
        const u = k / 11;
        const ang = (0.28 + u * 1.44) * Math.PI;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const isEarZone = Math.abs(cA) < 0.42;
        const radX = isEarZone ? sideEarClearX + 0.008 : skullRx + 0.014;
        const radZ = skullRz + 0.015;
        const jawDrop = chinDrop - 0.028 * Math.max(0, -cA);
        const waveOffset = Math.sin(k * 1.35) * 0.008;
        addLock(
          ctx,
          [
            { x: sA * skullRx * 0.28, y: crownY - 0.004, z: headZ + cA * skullRz * 0.24, rx: 0.018, rz: 0.009 },
            { x: sA * (radX + 0.004), y: headY + headH * 0.42, z: headZ + cA * (radZ + 0.004), rx: 0.023, rz: 0.012 },
            { x: sA * (radX + 0.016 + waveOffset), y: headY - 0.012, z: headZ + cA * (radZ + 0.012 + waveOffset), rx: 0.025, rz: 0.013 },
            { x: sA * (radX - 0.002), y: (headY + jawDrop) * 0.50, z: headZ + cA * (radZ - 0.002), rx: 0.021, rz: 0.011 },
            { x: sA * (radX * 0.85), y: jawDrop, z: headZ + cA * (radZ * 0.85), rx: 0.010, rz: 0.005 },
          ],
          { steps: 13, radialSegs: 8, outwardHint: { x: sA, y: 0.25, z: cA }, toneBias: 0.93 + ((k % 3) - 1) * 0.06, keelStrength: 0.26 }
        );
      }
      return true;
    }

    case 'ponytail': {
      const knotY = headY + headH * 0.44;
      const knotZ = headZ - skullRz - 0.020;
      addGatherRibbons(ctx, 0, knotY, knotZ, 12);
      addPonytailWaterfall(ctx, 0, knotY, knotZ, 1.0, 0.0);
      return true;
    }

    case 'long-flowing': {
      addSoftFramingWisps(ctx, chestY + 0.06, 0.74);
      addCascadingBackCurtain(ctx, { count: 14, bottomY: chestY - 0.075 });
      return true;
    }

    case 'f-pixie-cut': {
      // Feathered short feminine crop with sweeping side-parted cheek fringe
      for (let k = 0; k < 10; k++) {
        const f = k / 9 - 0.5;
        addLock(
          ctx,
          [
            { x: skullRx * 0.34, y: crownY - 0.006, z: headZ + skullRz * (0.34 - Math.abs(f) * 0.45), rx: 0.015, rz: 0.008 },
            { x: f * skullRx * 0.95 - skullRx * 0.22, y: hairlineFrontY + 0.016, z: headZ + skullRz * (0.86 - Math.abs(f) * 0.22), rx: 0.018, rz: 0.009, twist: -0.15 },
            { x: f * skullRx * 1.12 - skullRx * 0.16, y: hairlineFrontY - 0.022 + Math.abs(f) * 0.018, z: headZ + skullRz * (0.94 - Math.abs(f) * 0.26), rx: 0.006, rz: 0.003 },
          ],
          { steps: 10, radialSegs: 7, outwardHint: { x: -0.35, y: 0.65, z: 0.65 }, toneBias: 0.94 + (k % 3) * 0.05 }
        );
      }
      addSoftFramingWisps(ctx, headY - 0.032, 0.74);
      for (let k = 0; k < 7; k++) {
        const f = k / 6 - 0.5;
        const sx = f * skullRx * 1.24;
        const backZ = headZ - skullRz - 0.005 + f * f * 0.035;
        addLock(
          ctx,
          [
            { x: sx * 0.55, y: crownY - headH * 0.22, z: backZ + 0.022, rx: 0.018, rz: 0.009 },
            { x: sx * 0.92, y: headY + 0.004, z: backZ - 0.004, rx: 0.017, rz: 0.008 },
            { x: sx * 0.78, y: napeMinY - 0.008, z: backZ + 0.014, rx: 0.006, rz: 0.003 },
          ],
          { steps: 8, radialSegs: 7, outwardHint: { x: f * 0.4, y: 0.14, z: -1 }, toneBias: 0.92 + (k % 2) * 0.07 }
        );
      }
      return true;
    }

    case 'f-french-bob': {
      addBluntAnimeBangs(ctx, 7, -0.014);
      for (let k = 0; k < 12; k++) {
        const u = k / 11;
        const ang = (0.26 + u * 1.48) * Math.PI;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const radX = Math.abs(cA) < 0.45 ? sideEarClearX + 0.006 : skullRx + 0.012;
        const radZ = skullRz + 0.012;
        addLock(
          ctx,
          [
            { x: sA * skullRx * 0.30, y: crownY - 0.004, z: headZ + cA * skullRz * 0.24, rx: 0.018, rz: 0.009 },
            { x: sA * (radX + 0.008), y: headY + headH * 0.28, z: headZ + cA * (radZ + 0.008), rx: 0.024, rz: 0.012 },
            { x: sA * (radX + 0.010), y: chinDrop + 0.026, z: headZ + cA * (radZ + 0.008), rx: 0.022, rz: 0.011 },
            { x: sA * (radX * 0.80), y: chinDrop - 0.004, z: headZ + cA * (radZ * 0.82), rx: 0.013, rz: 0.007 },
          ],
          { steps: 12, radialSegs: 8, outwardHint: { x: sA, y: 0.2, z: cA }, toneBias: 0.93 + (k % 3) * 0.05, tipTaper: 0.58 }
        );
      }
      return true;
    }

    case 'f-lob-straight': {
      addSoftFramingWisps(ctx, shoulderY - 0.03, 0.78);
      for (let k = 0; k < 14; k++) {
        const u = k / 13;
        const ang = (0.30 + u * 1.40) * Math.PI;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const radX = Math.max(sideEarClearX + 0.006, skullRx + 0.014);
        const radZ = skullRz + 0.014;
        addLock(
          ctx,
          [
            { x: sA * skullRx * 0.26, y: crownY - 0.004, z: headZ + cA * skullRz * 0.22, rx: 0.019, rz: 0.009 },
            { x: sA * (radX + 0.004), y: headY + headH * 0.34, z: headZ + cA * (radZ + 0.004), rx: 0.022, rz: 0.011 },
            { x: sA * (radX + 0.012), y: neckY + 0.015, z: cA < -0.15 ? Math.min(headZ + cA * radZ, chestBackZ - 0.012) : headZ + cA * radZ, rx: 0.022, rz: 0.010 },
            { x: sA * (radX + 0.014), y: shoulderY - 0.035, z: cA < -0.15 ? chestBackZ - 0.022 : headZ + cA * radZ, rx: 0.012, rz: 0.006 },
          ],
          { steps: 14, radialSegs: 8, outwardHint: { x: sA, y: 0.2, z: cA }, toneBias: 0.94 + (k % 2) * 0.05, tipTaper: 0.42, headWeightFn: ctx.longLockWeight }
        );
      }
      return true;
    }

    case 'f-hime-cut': {
      // Classic anime hime: blunt eyebrow bangs + straight cheek-stepped sidelocks + waist/chest back curtain
      addBluntAnimeBangs(ctx, 7, -0.020);
      for (const side of [-1, 1] as const) {
        addLock(
          ctx,
          [
            { x: side * skullRx * 0.56, y: crownY - 0.006, z: headZ + skullRz * 0.42, rx: 0.022, rz: 0.010 },
            { x: side * (skullRx + 0.010), y: headY + headH * 0.22, z: headZ + skullRz * 0.68, rx: 0.024, rz: 0.011 },
            { x: side * (skullRx + 0.008), y: chinDrop + 0.002, z: headZ + skullRz * 0.62, rx: 0.022, rz: 0.009 },
          ],
          { steps: 10, radialSegs: 8, outwardHint: { x: side * 0.85, y: 0.15, z: 0.52 }, toneBias: 1.02, tipTaper: 0.72, keelStrength: 0.14 }
        );
      }
      addCascadingBackCurtain(ctx, { count: 14, bottomY: chestY - 0.11, waveAmp: 0.002 });
      return true;
    }

    case 'f-layered-wolf': {
      addBluntAnimeBangs(ctx, 6, -0.016);
      for (let k = 0; k < 14; k++) {
        const u = k / 13;
        const ang = (0.24 + u * 1.52) * Math.PI;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const radX = Math.abs(cA) < 0.45 ? sideEarClearX + 0.010 : skullRx + 0.016;
        const radZ = skullRz + 0.015;
        const isShortTier = k % 2 === 0;
        const endY = isShortTier ? shoulderY - 0.03 : chestY - 0.04;
        addLock(
          ctx,
          [
            { x: sA * skullRx * 0.32, y: crownY, z: headZ + cA * skullRz * 0.26, rx: 0.018, rz: 0.010 },
            { x: sA * (radX + 0.014), y: headY + headH * 0.32, z: headZ + cA * (radZ + 0.012), rx: 0.024, rz: 0.012 },
            { x: sA * (radX + 0.022), y: neckY + 0.015, z: cA < -0.1 ? Math.min(headZ + cA * radZ, chestBackZ - 0.014) : headZ + cA * radZ, rx: 0.022, rz: 0.011 },
            { x: sA * (radX + 0.032), y: endY, z: cA < -0.1 ? chestBackZ - 0.028 : headZ + cA * (radZ + 0.008), rx: 0.007, rz: 0.004 },
          ],
          { steps: 14, radialSegs: 8, outwardHint: { x: sA, y: 0.22, z: cA }, toneBias: 0.91 + ((k % 3) - 1) * 0.06, keelStrength: 0.32, headWeightFn: ctx.longLockWeight }
        );
      }
      return true;
    }

    case 'f-low-ponytail': {
      const knotY = napeMinY + 0.020;
      const knotZ = headZ - skullRz - 0.018;
      addGatherRibbons(ctx, 0, knotY, knotZ, 12);
      addSoftFramingWisps(ctx, chinDrop - 0.01, 0.78);
      addPonytailWaterfall(ctx, 0, knotY, knotZ, 0.92, 0.0);
      return true;
    }

    case 'f-side-ponytail': {
      const knotX = skullRx * 1.02;
      const knotY = headY + headH * 0.28;
      const knotZ = headZ - skullRz * 0.54;
      addGatherRibbons(ctx, knotX, knotY, knotZ, 11);
      addSoftFramingWisps(ctx, chinDrop - 0.01, 0.78);
      addPonytailWaterfall(ctx, knotX, knotY, knotZ, 0.95, 0.08, '#9f5b58');
      return true;
    }

    case 'f-high-twintails': {
      addBluntAnimeBangs(ctx, 7, -0.016);
      for (const side of [-1, 1] as const) {
        const kx = side * (skullRx + 0.012);
        const ky = crownY - headH * 0.14;
        const kz = headZ - skullRz * 0.36;
        addGatherRibbons(ctx, kx, ky, kz, 7, side);
        appendHairbandTie(ctx.acc, { x: kx, y: ky, z: kz }, { x: side * 0.85, y: 0.35, z: -0.35 }, 0.022, 0.020, 0.007, '#9c4e56');
        addLock(
          ctx,
          [
            { x: kx, y: ky + 0.004, z: kz, rx: 0.020, rz: 0.016 },
            { x: kx + side * 0.068, y: ky + 0.028, z: kz - 0.020, rx: 0.028, rz: 0.022 },
            { x: kx + side * 0.098, y: neckY - 0.02, z: kz - 0.036, rx: 0.026, rz: 0.020 },
            { x: kx + side * 0.092, y: chestY - 0.03, z: kz - 0.044, rx: 0.018, rz: 0.013 },
            { x: kx + side * 0.082, y: chestY - 0.10, z: kz - 0.036, rx: 0.006, rz: 0.004 },
          ],
          { steps: 15, radialSegs: 9, outwardHint: { x: side * 0.88, y: 0.25, z: -0.4 }, headWeightFn: ctx.longLockWeight, pinScalp: false }
        );
        for (let w = 0; w < 3; w++) {
          const sx = side * (0.018 + w * 0.014);
          const sz = (w - 1) * 0.018;
          addLock(
            ctx,
            [
              { x: kx, y: ky, z: kz, rx: 0.012, rz: 0.007 },
              { x: kx + side * 0.072 + sz * 0.4, y: ky + 0.022, z: kz - 0.016 + sz, rx: 0.016, rz: 0.009 },
              { x: kx + side * 0.108 + sx * 0.3, y: chestY - 0.05 - w * 0.022, z: kz - 0.040 + sz, rx: 0.005, rz: 0.003 },
            ],
            { steps: 13, radialSegs: 7, outwardHint: { x: side, y: 0.2, z: -0.3 }, toneBias: 0.92 + w * 0.06, keelStrength: 0.28, headWeightFn: ctx.longLockWeight, pinScalp: false }
          );
        }
      }
      return true;
    }

    case 'f-low-twintails': {
      addSoftFramingWisps(ctx, chinDrop, 0.78);
      for (const side of [-1, 1] as const) {
        const kx = side * (sideEarClearX - 0.004);
        const ky = napeMinY + 0.032;
        const kz = headZ - skullRz * 0.56;
        addGatherRibbons(ctx, kx, ky, kz, 7, side);
        appendHairbandTie(ctx.acc, { x: kx, y: ky, z: kz }, { x: side * 0.7, y: -0.5, z: -0.5 }, 0.020, 0.018, 0.006, '#7a5c3e');
        addLock(
          ctx,
          [
            { x: kx, y: ky, z: kz, rx: 0.020, rz: 0.016 },
            { x: kx + side * 0.034, y: neckY - 0.02, z: headZ + 0.004, rx: 0.024, rz: 0.018 },
            { x: side * (shoulderHalfW * 0.62), y: shoulderY - 0.05, z: headZ + 0.038, rx: 0.020, rz: 0.014 },
            { x: side * (shoulderHalfW * 0.56), y: chestY + 0.02, z: headZ + 0.050, rx: 0.007, rz: 0.004 },
          ],
          { steps: 14, radialSegs: 8, outwardHint: { x: side * 0.85, y: 0.15, z: 0.5 }, headWeightFn: ctx.longLockWeight, pinScalp: false }
        );
      }
      return true;
    }

    case 'f-drill-curls': {
      addBluntAnimeBangs(ctx, 7, -0.016);
      for (const side of [-1, 1] as const) {
        const kx = side * (skullRx + 0.016);
        const ky = headY + headH * 0.16;
        const kz = headZ - skullRz * 0.14;
        addGatherRibbons(ctx, kx, ky, kz, 6, side);
        appendHairbandTie(ctx.acc, { x: kx, y: ky, z: kz }, { x: side, y: 0.1, z: 0 }, 0.022, 0.020, 0.007, '#9c4e56');
        appendSpiralDrill(ctx, { x: kx + side * 0.028, y: ky + 0.006, z: kz }, 0.34, 0.026, 3.6, side);
      }
      return true;
    }

    case 'f-single-braid': {
      const knotY = napeMinY + 0.015;
      const knotZ = headZ - skullRz - 0.014;
      addGatherRibbons(ctx, 0, knotY, knotZ, 12);
      addSoftFramingWisps(ctx, chinDrop, 0.78);
      appendWovenBraid(
        ctx,
        [
          { x: 0, y: knotY, z: knotZ },
          { x: 0, y: neckY - 0.01, z: chestBackZ - 0.018 },
          { x: 0, y: shoulderY - 0.08, z: chestBackZ - 0.030 },
          { x: 0, y: chestY - 0.08, z: chestBackZ - 0.026 },
        ],
        0.022,
        { tieHex: '#8f6d46', waves: 7.5 }
      );
      return true;
    }

    case 'f-twin-braids': {
      addBluntAnimeBangs(ctx, 6, -0.015);
      for (const side of [-1, 1] as const) {
        const kx = side * (sideEarClearX - 0.004);
        const ky = napeMinY + 0.024;
        const kz = headZ - skullRz * 0.56;
        addGatherRibbons(ctx, kx, ky, kz, 6, side);
        appendWovenBraid(
          ctx,
          [
            { x: kx, y: ky, z: kz },
            { x: side * (skullRx + 0.026), y: neckY - 0.02, z: headZ + 0.014 },
            { x: side * (shoulderHalfW * 0.62), y: shoulderY - 0.06, z: headZ + 0.056 },
            { x: side * (shoulderHalfW * 0.52), y: chestY - 0.02, z: headZ + 0.072 },
          ],
          0.017,
          { tieHex: '#9c4e56', waves: 7.0 }
        );
      }
      return true;
    }

    case 'f-side-braid': {
      addSoftFramingWisps(ctx, chinDrop, 0.78);
      const side = 1;
      addGatherRibbons(ctx, side * skullRx * 0.62, napeMinY + 0.02, headZ - skullRz * 0.72, 10);
      appendWovenBraid(
        ctx,
        [
          { x: side * skullRx * 0.58, y: napeMinY + 0.02, z: headZ - skullRz * 0.74 },
          { x: side * (sideEarClearX + 0.016), y: neckY - 0.02, z: headZ + 0.016 },
          { x: side * (shoulderHalfW * 0.58), y: shoulderY - 0.06, z: headZ + 0.064 },
          { x: side * (shoulderHalfW * 0.44), y: chestY - 0.04, z: headZ + 0.088 },
        ],
        0.021,
        { tieHex: '#8f6d46', waves: 7.5 }
      );
      return true;
    }

    case 'f-half-up': {
      // Top half pulled smoothly into rear tie/mini-bun over loose flowing lower waves
      const knotY = headY + headH * 0.28;
      const knotZ = headZ - skullRz - 0.018;
      addGatherRibbons(ctx, 0, knotY, knotZ, 10);
      appendHairbandTie(ctx.acc, { x: 0, y: knotY, z: knotZ }, { x: 0, y: -0.45, z: -0.89 }, 0.022, 0.018, 0.006, '#a0784e');
      addSoftFramingWisps(ctx, chinDrop - 0.02, 0.78);
      addCascadingBackCurtain(ctx, { count: 14, bottomY: chestY - 0.08, waveAmp: 0.010 });
      return true;
    }

    case 'f-messy-bun': {
      const knotY = crownY - headH * 0.06;
      const knotZ = headZ - skullRz * 0.56;
      addGatherRibbons(ctx, 0, knotY, knotZ, 12);
      addSoftFramingWisps(ctx, chinDrop - 0.01, 0.80);
      appendSculptedBun(ctx, { x: 0, y: knotY + 0.012, z: knotZ - 0.014 }, { x: 0, y: 0.72, z: -0.69 }, 0.044, 0.046, '#8f6d46');
      return true;
    }

    case 'f-double-buns': {
      addBluntAnimeBangs(ctx, 7, -0.016);
      addSoftFramingWisps(ctx, chinDrop - 0.01, 0.78);
      for (const side of [-1, 1] as const) {
        const bx = side * skullRx * 0.84;
        const by = crownY - headH * 0.02;
        const bz = headZ - skullRz * 0.24;
        addGatherRibbons(ctx, bx, by, bz, 6, side);
        appendSculptedBun(ctx, { x: bx, y: by + 0.012, z: bz }, { x: side * 0.72, y: 0.68, z: -0.14 }, 0.036, 0.038, '#9c4e56');
      }
      return true;
    }

    case 'f-wavy-mermaid': {
      addSoftFramingWisps(ctx, chestY + 0.04, 0.76);
      addCascadingBackCurtain(ctx, { count: 16, bottomY: chestY - 0.16, waveAmp: 0.018, spreadMul: 1.04 });
      return true;
    }

    case 'f-afro-puff': {
      const rings = 4;
      for (let r = 0; r < rings; r++) {
        const el = 0.08 + r * 0.36;
        const count = r === 3 ? 6 : r === 2 ? 12 : 16;
        const cE = Math.cos(el);
        const sE = Math.sin(el);
        for (let i = 0; i < count; i++) {
          const az = (i / count) * Math.PI * 2 + r * 0.32;
          if (Math.cos(az) > 0.56 && r === 0) continue;
          const puffR = 0.036 + ((i + r) % 2) * 0.007;
          const dist = 0.032 + (r === 0 ? 0.006 : 0.020);
          appendCoilPuff(
            ctx,
            {
              x: Math.sin(az) * (skullRx + dist) * cE,
              y: headY + headH * 0.20 + sE * (headH * 1.05 + dist * 0.65),
              z: headZ + Math.cos(az) * (skullRz + dist) * cE,
            },
            puffR,
            0.85 + ((i + r) % 3) * 0.08,
            9,
            6
          );
        }
      }
      appendCoilPuff(ctx, { x: 0, y: crownY + 0.046, z: headZ - 0.004 }, 0.046, 1.0, 10, 7);
      return true;
    }

    case 'f-box-braids': {
      const count = 24;
      for (let k = 0; k < count; k++) {
        const u = k / (count - 1);
        const ang = (0.24 + u * 1.52) * Math.PI;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const isRear = cA < -0.15;
        const rx = Math.abs(cA) < 0.44 ? sideEarClearX + 0.008 : skullRx + 0.014;
        const rz = skullRz + 0.014;
        const bottomY = chestY - (isRear ? 0.14 : 0.04) + (k % 3) * 0.016;
        const splay = isRear ? 0.028 : 0.018;
        addLock(
          ctx,
          [
            { x: sA * skullRx * 0.36, y: crownY - 0.002, z: headZ + cA * skullRz * 0.34, rx: 0.0085, rz: 0.0085 },
            { x: sA * (rx + 0.008), y: headY + headH * 0.32, z: headZ + cA * (rz + 0.008), rx: 0.0085, rz: 0.0085 },
            { x: sA * (rx + splay), y: neckY + 0.01, z: isRear ? Math.min(headZ + cA * rz, chestBackZ - 0.014) : headZ + cA * (rz + 0.010), rx: 0.0085, rz: 0.0085 },
            { x: sA * (rx + splay + 0.008), y: shoulderY - 0.04, z: isRear ? chestBackZ - 0.028 : headZ + cA * (rz + 0.014), rx: 0.008, rz: 0.008 },
            { x: sA * (rx + splay + 0.004), y: bottomY, z: isRear ? chestBackZ - 0.030 : headZ + cA * (rz + 0.012), rx: 0.006, rz: 0.006 },
          ],
          { steps: 14, radialSegs: 6, outwardHint: { x: sA, y: 0.18, z: cA }, toneBias: 0.88 + (k % 3) * 0.065, keelStrength: 0.12, concaveUnderside: 0.96, headWeightFn: ctx.longLockWeight }
        );
      }
      return true;
    }

    default:
      return false;
  }
}
