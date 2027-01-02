import { ProceduralHairStyleId } from './hairCatalog';
import {
  addLock,
  appendCoilPuff,
  appendHairbandTie,
  appendSculptedBun,
  appendWovenBraid,
  HairBuildCtx,
  StrandControlPoint,
} from './hairPrimitives';

function addBackNapeLayers(
  ctx: HairBuildCtx,
  opts: { count: number; dropY: number; rx: number; rz: number; splay?: number; pushBack?: number }
): void {
  const { skullRx, skullRz, headZ, crownY, headH, headY } = ctx;
  const splay = opts.splay ?? 1.18;
  const pushBack = opts.pushBack ?? 0.008;
  for (let k = 0; k < opts.count; k++) {
    const f = opts.count > 1 ? k / (opts.count - 1) - 0.5 : 0;
    const sx = f * skullRx * splay;
    const backZ = headZ - Math.sqrt(Math.max(0.18, 1 - f * f * 1.7)) * (skullRz + pushBack);
    addLock(
      ctx,
      [
        { x: sx * 0.55, y: crownY - headH * 0.24, z: backZ + 0.022, rx: opts.rx, rz: opts.rz },
        { x: sx * 0.90, y: headY + 0.006, z: backZ - 0.004, rx: opts.rx * 0.98, rz: opts.rz * 0.95 },
        { x: sx * 0.80, y: opts.dropY, z: backZ + 0.010, rx: opts.rx * 0.45, rz: opts.rz * 0.45 },
      ],
      {
        steps: 8,
        radialSegs: 7,
        outwardHint: { x: f * 0.45, y: 0.14, z: -1 },
        toneBias: k % 2 === 0 ? 0.91 : 0.99,
      }
    );
  }
}

function addTempleSideburns(ctx: HairBuildCtx, lengthFrac = 0.0): void {
  const { skullRx, skullRz, headZ, headY, headH, templeMinY } = ctx;
  for (const side of [-1, 1] as const) {
    for (let t = 0; t < 2; t++) {
      const zOff = headZ + skullRz * (0.38 - t * 0.25);
      addLock(
        ctx,
        [
          { x: side * skullRx * 0.94, y: headY + headH * 0.36, z: zOff, rx: 0.012, rz: 0.005 },
          { x: side * (skullRx + 0.005), y: headY + headH * 0.10, z: zOff + 0.004, rx: 0.010, rz: 0.0045 },
          {
            x: side * skullRx * 0.98,
            y: templeMinY + 0.014 - lengthFrac * 0.045,
            z: zOff + 0.006,
            rx: 0.005,
            rz: 0.0028,
          },
        ],
        {
          steps: 7,
          radialSegs: 6,
          outwardHint: { x: side, y: 0.1, z: 0.2 },
          toneBias: t === 0 ? 0.96 : 0.89,
        }
      );
    }
  }
}

function addSlickGatherRibbons(ctx: HairBuildCtx, knotX: number, knotY: number, knotZ: number, count = 12): void {
  const { skullRx, skullRz, headZ, hairlineFrontY, crownY, headH } = ctx;
  for (let k = 0; k < count; k++) {
    const ang = (k / (count - 1) - 0.5) * Math.PI * 1.42;
    const sA = Math.sin(ang);
    const cA = Math.cos(ang);
    const p0: StrandControlPoint = {
      x: sA * skullRx * 0.80,
      y: hairlineFrontY + (crownY - hairlineFrontY) * (0.28 + 0.24 * Math.max(0, cA)),
      z: headZ + skullRz * (0.64 * cA - 0.02),
      rx: 0.014,
      rz: 0.0044,
    };
    const p1: StrandControlPoint = {
      x: sA * skullRx * 0.56 + knotX * 0.2,
      y: crownY - (1 - Math.max(0, cA)) * headH * 0.14 + 0.006,
      z: headZ + skullRz * (0.08 * cA - 0.04),
      rx: 0.017,
      rz: 0.0052,
    };
    const p2: StrandControlPoint = {
      x: sA * skullRx * 0.36 + knotX * 0.6,
      y: crownY - (1 - Math.max(0, cA)) * headH * 0.22 - 0.004,
      z: headZ - skullRz * 0.44 + (knotZ - (headZ - skullRz)) * 0.3,
      rx: 0.015,
      rz: 0.0050,
    };
    const p3: StrandControlPoint = {
      x: knotX + sA * 0.010,
      y: knotY + 0.002,
      z: knotZ + 0.006,
      rx: 0.010,
      rz: 0.005,
    };
    addLock(ctx, [p0, p1, p2, p3], {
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

export function buildMaleHairStyle(ctx: HairBuildCtx, styleId: ProceduralHairStyleId): boolean {
  const { skullRx, skullRz, headZ, headY, headH, crownY, neckY, chestY, shoulderY, shoulderHalfW, hairlineFrontY, napeMinY, sideEarClearX, chestBackZ } = ctx;

  switch (styleId) {
    case 'short-crop': {
      for (let k = 0; k < 9; k++) {
        const f = k / 8 - 0.5;
        const root = ctx.crownPoint(f * 0.72, -0.18 + Math.abs(f) * 0.14, 0.003, 0.007);
        const midZ = headZ + skullRz * (0.48 - Math.abs(f) * 0.16);
        const tipX = f * skullRx * 1.18 + 0.012 * Math.sin(k * 1.7);
        const tipY = hairlineFrontY - 0.006 + Math.abs(f) * 0.012;
        const tipZ = headZ + skullRz * (1.01 - Math.abs(f) * 0.28);
        addLock(
          ctx,
          [
            { x: root.x * 0.85, y: root.y - 0.002, z: root.z, rx: 0.016, rz: 0.008 },
            { x: f * skullRx * 0.95, y: crownY - headH * 0.14, z: midZ, rx: 0.020, rz: 0.011 },
            { x: tipX * 0.98, y: (crownY - headH * 0.14 + tipY) * 0.5, z: (midZ + tipZ) * 0.5 + 0.006, rx: 0.017, rz: 0.009 },
            { x: tipX, y: tipY, z: tipZ, rx: 0.008, rz: 0.004 },
          ],
          { steps: 9, radialSegs: 8, outwardHint: { x: f * 0.45, y: 0.78, z: 0.55 }, toneBias: 0.94 + ((k % 3) - 1) * 0.055 }
        );
      }
      addTempleSideburns(ctx);
      addBackNapeLayers(ctx, { count: 5, dropY: napeMinY + 0.01, rx: 0.018, rz: 0.009 });
      return true;
    }

    case 'side-part': {
      const partX = skullRx * 0.36;
      for (let k = 0; k < 7; k++) {
        const t = k / 6;
        const zStart = headZ + skullRz * (0.58 - t * 0.92);
        const liftY = 0.016 * (1 - t * 0.45);
        const destX = -skullRx * (0.58 + (1 - t) * 0.52);
        const destZ = headZ + skullRz * (0.88 - t * 0.95);
        const tipDrop = 0.028 + (1 - Math.abs(t - 0.3)) * 0.028;
        addLock(
          ctx,
          [
            { x: partX * (0.95 - t * 0.25), y: crownY - 0.006 - t * 0.016, z: zStart, rx: 0.016, rz: 0.008 },
            { x: partX * 0.15 - skullRx * 0.18, y: crownY + liftY - t * 0.020, z: zStart + 0.014, rx: 0.023, rz: 0.013, twist: -0.18 },
            { x: destX * 0.78, y: hairlineFrontY + 0.022 - t * 0.018, z: destZ + 0.012, rx: 0.020, rz: 0.011, twist: -0.12 },
            { x: destX, y: hairlineFrontY + 0.015 - tipDrop, z: destZ + 0.004, rx: 0.009, rz: 0.005 },
          ],
          { steps: 11, radialSegs: 8, outwardHint: { x: -0.25, y: 0.85, z: 0.48 - t * 0.55 }, toneBias: 0.95 + ((k % 3) - 1) * 0.055 }
        );
      }
      for (let k = 0; k < 4; k++) {
        const t = k / 3;
        const zLoc = headZ + skullRz * (0.52 - t * 0.85);
        const outX = skullRx * 1.03 + 0.006;
        addLock(
          ctx,
          [
            { x: partX + 0.004, y: crownY - 0.012 - t * 0.012, z: zLoc, rx: 0.015, rz: 0.008 },
            { x: outX, y: headY + headH * 0.34, z: zLoc + 0.006, rx: 0.016, rz: 0.008 },
            { x: outX * 0.96, y: ctx.templeMinY + 0.012 + t * 0.01, z: zLoc - 0.004, rx: 0.007, rz: 0.004 },
          ],
          { steps: 9, radialSegs: 7, outwardHint: { x: 0.95, y: 0.3, z: 0 }, toneBias: k % 2 === 0 ? 0.92 : 1.02 }
        );
      }
      addBackNapeLayers(ctx, { count: 5, dropY: napeMinY + 0.006, rx: 0.020, rz: 0.010 });
      return true;
    }

    case 'm-buzz-cut': {
      // Ultra-close textured military micro-ridges hugging the cranial fade dome
      for (let k = 0; k < 11; k++) {
        const f = k / 10 - 0.5;
        addLock(
          ctx,
          [
            { x: f * skullRx * 0.92, y: crownY - 0.006 - Math.abs(f) * 0.024, z: headZ - skullRz * 0.68, rx: 0.012, rz: 0.0032 },
            { x: f * skullRx * 0.84, y: crownY + 0.003 - Math.abs(f) * 0.020, z: headZ + skullRz * 0.06, rx: 0.013, rz: 0.0036 },
            { x: f * skullRx * 0.78, y: hairlineFrontY + 0.016 - Math.abs(f) * 0.014, z: headZ + skullRz * 0.74, rx: 0.010, rz: 0.0028 },
          ],
          { steps: 9, radialSegs: 6, outwardHint: { x: f * 0.35, y: 0.9, z: 0.25 }, toneBias: 0.94 + (k % 2) * 0.05, keelStrength: 0.08, clearance: 0.0006 }
        );
      }
      return true;
    }

    case 'm-crew-cut': {
      for (let k = 0; k < 9; k++) {
        const f = k / 8 - 0.5;
        addLock(
          ctx,
          [
            { x: f * skullRx * 0.72, y: crownY - 0.004 - Math.abs(f) * 0.018, z: headZ - skullRz * 0.48, rx: 0.015, rz: 0.006 },
            { x: f * skullRx * 0.76, y: crownY + 0.008 - Math.abs(f) * 0.014, z: headZ + skullRz * 0.26, rx: 0.017, rz: 0.008 },
            { x: f * skullRx * 0.78, y: hairlineFrontY + 0.032 - Math.abs(f) * 0.010, z: headZ + skullRz * 0.86, rx: 0.013, rz: 0.007 },
          ],
          { steps: 8, radialSegs: 7, outwardHint: { x: f * 0.25, y: 0.88, z: 0.4 }, toneBias: 0.94 + ((k % 3) - 1) * 0.05, keelStrength: 0.16 }
        );
      }
      addTempleSideburns(ctx, -0.2);
      return true;
    }

    case 'm-ivy-league': {
      const partX = skullRx * 0.28;
      for (let k = 0; k < 8; k++) {
        const f = k / 7;
        const z = headZ + skullRz * (0.64 - f * 1.10);
        addLock(
          ctx,
          [
            { x: partX, y: crownY - 0.005 - f * 0.015, z, rx: 0.015, rz: 0.007 },
            { x: -skullRx * 0.22, y: crownY + 0.014 * (1 - f * 0.5), z: z + 0.016, rx: 0.019, rz: 0.010 },
            { x: -skullRx * (0.62 - f * 0.25), y: hairlineFrontY + 0.032 - f * 0.018, z: z + 0.022, rx: 0.012, rz: 0.006 },
          ],
          { steps: 9, radialSegs: 7, outwardHint: { x: -0.2, y: 0.86, z: 0.48 }, toneBias: 0.94 + (k % 2) * 0.06 }
        );
      }
      addTempleSideburns(ctx);
      addBackNapeLayers(ctx, { count: 5, dropY: napeMinY + 0.014, rx: 0.016, rz: 0.007 });
      return true;
    }

    case 'm-textured-fringe': {
      // Choppy forward-layered anime bangs sweeping cleanly to browline
      for (let k = 0; k < 11; k++) {
        const f = k / 10 - 0.5;
        const jag = (k % 2 === 0 ? -0.014 : 0.004) + Math.sin(k * 2.1) * 0.008;
        const root = ctx.crownPoint(f * 0.78, -0.10, 0.004, 0.010);
        const midY = crownY - headH * 0.16;
        const tipY = hairlineFrontY - 0.026 + Math.abs(f) * 0.014 + jag;
        addLock(
          ctx,
          [
            { x: root.x * 0.78, y: root.y, z: root.z, rx: 0.015, rz: 0.008 },
            { x: f * skullRx * 0.98, y: midY + 0.01, z: headZ + skullRz * 0.62, rx: 0.020, rz: 0.011 },
            { x: f * skullRx * 1.08 + Math.sin(k) * 0.008, y: (midY + tipY) * 0.52, z: headZ + skullRz * 1.02, rx: 0.016, rz: 0.009 },
            { x: f * skullRx * 1.04 + Math.cos(k * 1.7) * 0.010, y: tipY, z: headZ + skullRz * 1.04, rx: 0.006, rz: 0.003 },
          ],
          { steps: 10, radialSegs: 7, outwardHint: { x: f * 0.4, y: 0.62, z: 0.72 }, toneBias: 0.92 + ((k % 3) - 1) * 0.06, keelStrength: 0.30 }
        );
      }
      addTempleSideburns(ctx, 0.45);
      addBackNapeLayers(ctx, { count: 7, dropY: napeMinY - 0.008, rx: 0.020, rz: 0.010 });
      return true;
    }

    case 'm-curtain-bangs': {
      // Classic center-parted flowing curtains framing forehead & cheekbones
      for (const side of [-1, 1] as const) {
        for (let k = 0; k < 5; k++) {
          const t = k / 4;
          const zStart = headZ + skullRz * (0.58 - t * 0.48);
          addLock(
            ctx,
            [
              { x: side * 0.006, y: crownY - 0.002 - t * 0.012, z: zStart, rx: 0.016, rz: 0.008 },
              { x: side * skullRx * (0.48 + t * 0.44), y: hairlineFrontY + 0.026 - t * 0.014, z: headZ + skullRz * (0.94 - t * 0.24), rx: 0.021, rz: 0.011, twist: side * 0.22 },
              { x: side * skullRx * (0.92 + t * 0.22), y: headY + headH * 0.14 - t * 0.020, z: headZ + skullRz * (0.88 - t * 0.34), rx: 0.019, rz: 0.010 },
              { x: side * skullRx * (0.82 + t * 0.24), y: headY - 0.036 - t * 0.010, z: headZ + skullRz * (0.64 - t * 0.32), rx: 0.008, rz: 0.004 },
            ],
            { steps: 12, radialSegs: 8, outwardHint: { x: side * 0.65, y: 0.4, z: 0.65 }, toneBias: 0.93 + (k % 3) * 0.055, keelStrength: 0.26 }
          );
        }
      }
      addBackNapeLayers(ctx, { count: 9, dropY: napeMinY - 0.018, rx: 0.021, rz: 0.011, splay: 1.32 });
      return true;
    }

    case 'm-slick-back': {
      for (let k = 0; k < 13; k++) {
        const f = k / 12 - 0.5;
        addLock(
          ctx,
          [
            { x: f * skullRx * 0.98, y: hairlineFrontY + 0.012 - Math.abs(f) * 0.016, z: headZ + skullRz * (0.76 - Math.abs(f) * 0.26), rx: 0.014, rz: 0.0065 },
            { x: f * skullRx * 1.02, y: crownY + 0.016 - Math.abs(f) * 0.028, z: headZ + skullRz * 0.14, rx: 0.018, rz: 0.0085 },
            { x: f * skullRx * 0.98, y: headY + headH * 0.38, z: headZ - skullRz * 0.92, rx: 0.017, rz: 0.008 },
            { x: f * skullRx * 0.80, y: napeMinY + 0.004, z: headZ - skullRz * 0.96, rx: 0.010, rz: 0.005 },
          ],
          { steps: 12, radialSegs: 7, outwardHint: { x: f * 0.5, y: 0.82, z: -0.3 }, toneBias: 0.93 + (k % 2) * 0.06, keelStrength: 0.18, clearance: 0.0022 }
        );
      }
      addTempleSideburns(ctx);
      return true;
    }

    case 'm-pompadour': {
      // Dramatic high rolled front wave tapering smoothly back toward crown
      for (let k = 0; k < 9; k++) {
        const f = k / 8 - 0.5;
        const arch = 1 - Math.abs(f) * 1.35;
        addLock(
          ctx,
          [
            { x: f * skullRx * 0.86, y: hairlineFrontY + 0.008, z: headZ + skullRz * 0.72, rx: 0.018, rz: 0.011 },
            { x: f * skullRx * 0.76, y: crownY + 0.048 * Math.max(0.25, arch), z: headZ + skullRz * 0.78, rx: 0.024, rz: 0.018 },
            { x: f * skullRx * 0.72, y: crownY + 0.036 * Math.max(0.2, arch), z: headZ + skullRz * 0.08, rx: 0.022, rz: 0.015 },
            { x: f * skullRx * 0.68, y: headY + headH * 0.44, z: headZ - skullRz * 0.82, rx: 0.015, rz: 0.008 },
          ],
          { steps: 12, radialSegs: 8, outwardHint: { x: f * 0.25, y: 0.9, z: 0.35 }, toneBias: 0.94 + (k % 2) * 0.06, keelStrength: 0.20, rootTaper: 0.55 }
        );
      }
      addBackNapeLayers(ctx, { count: 5, dropY: napeMinY + 0.02, rx: 0.015, rz: 0.006, splay: 1.05 });
      return true;
    }

    case 'm-quiff': {
      for (let k = 0; k < 9; k++) {
        const f = k / 8 - 0.5;
        const lift = 0.040 * (1 - Math.abs(f) * 1.2);
        addLock(
          ctx,
          [
            { x: f * skullRx * 0.78, y: crownY - 0.008, z: headZ - skullRz * 0.22, rx: 0.016, rz: 0.008 },
            { x: f * skullRx * 0.74, y: crownY + 0.018, z: headZ + skullRz * 0.36, rx: 0.020, rz: 0.013 },
            { x: f * skullRx * 0.70 + 0.010, y: crownY + lift + 0.022, z: headZ + skullRz * 0.86, rx: 0.016, rz: 0.011 },
            { x: f * skullRx * 0.62 + 0.016, y: crownY + lift + 0.004, z: headZ + skullRz * 0.96, rx: 0.007, rz: 0.004 },
          ],
          { steps: 10, radialSegs: 8, outwardHint: { x: f * 0.25, y: 0.85, z: 0.45 }, toneBias: 0.92 + ((k % 3) - 1) * 0.06, keelStrength: 0.28 }
        );
      }
      addTempleSideburns(ctx, -0.15);
      addBackNapeLayers(ctx, { count: 5, dropY: napeMinY + 0.018, rx: 0.015, rz: 0.007 });
      return true;
    }

    case 'm-spiky-anime': {
      // Dramatic hero anime starburst spikes radiating cleanly from crown whorl
      const spikeCount = 22;
      for (let k = 0; k < spikeCount; k++) {
        const ring = k < 9 ? 0 : k < 16 ? 1 : 2;
        const ang = (k / (ring === 0 ? 9 : ring === 1 ? 7 : 6)) * Math.PI * 2 + ring * 0.45;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const baseElev = ring === 0 ? 0.62 : ring === 1 ? 0.34 : 0.14;
        const outLen = ring === 0 ? 0.056 : ring === 1 ? 0.064 : 0.052;
        const r0 = ctx.skullRx * (0.48 + ring * 0.22);
        const z0 = headZ + cA * ctx.skullRz * (0.48 + ring * 0.22);
        const y0 = crownY - (1 - baseElev) * headH * 0.56;
        const droop = cA > 0.3 ? -0.020 : -0.004;
        addLock(
          ctx,
          [
            { x: sA * r0 * 0.65, y: y0 + 0.004, z: z0 * 0.6 + headZ * 0.4, rx: 0.017, rz: 0.010 },
            { x: sA * (r0 + outLen * 0.48), y: y0 + baseElev * 0.036, z: headZ + cA * (ctx.skullRz * 0.72 + outLen * 0.48), rx: 0.021, rz: 0.012 },
            { x: sA * (r0 + outLen), y: y0 + baseElev * 0.052 + droop, z: headZ + cA * (ctx.skullRz * 0.80 + outLen), rx: 0.005, rz: 0.003 },
          ],
          { steps: 8, radialSegs: 7, outwardHint: { x: sA, y: 0.65, z: cA }, toneBias: 0.90 + ((k % 3) - 1) * 0.075, keelStrength: 0.42, tipTaper: 0.04 }
        );
      }
      addBackNapeLayers(ctx, { count: 7, dropY: napeMinY - 0.012, rx: 0.020, rz: 0.010 });
      return true;
    }

    case 'm-messy-shag': {
      for (let k = 0; k < 14; k++) {
        const ang = (k / 14) * Math.PI * 2;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const isFront = cA > 0.35;
        const isEar = Math.abs(cA) < 0.35;
        const drop = isFront ? hairlineFrontY - 0.020 : isEar ? headY - 0.032 : napeMinY - 0.028;
        const wave = Math.sin(k * 2.1) * 0.014;
        addLock(
          ctx,
          [
            { x: sA * skullRx * 0.30, y: crownY + 0.004, z: headZ + cA * skullRz * 0.25, rx: 0.018, rz: 0.010 },
            { x: sA * (skullRx + 0.012 + wave), y: headY + headH * 0.34, z: headZ + cA * (skullRz + 0.012), rx: 0.022, rz: 0.012, twist: sA * 0.28 },
            { x: sA * ((isEar ? sideEarClearX : skullRx) + 0.014 - wave), y: drop, z: headZ + cA * (skullRz + 0.016), rx: 0.007, rz: 0.004 },
          ],
          { steps: 10, radialSegs: 7, outwardHint: { x: sA, y: 0.38, z: cA }, toneBias: 0.90 + ((k % 3) - 1) * 0.065, keelStrength: 0.34 }
        );
      }
      return true;
    }

    case 'm-undercut-sweep': {
      // High-contrast shaved sides with long sculpted top swept diagonally right-and-back
      for (let k = 0; k < 10; k++) {
        const t = k / 9;
        const z = headZ + skullRz * (0.72 - t * 1.18);
        addLock(
          ctx,
          [
            { x: skullRx * 0.52, y: crownY - 0.010 - t * 0.012, z, rx: 0.015, rz: 0.008 },
            { x: -skullRx * 0.10, y: crownY + 0.024 - t * 0.014, z: z + 0.006, rx: 0.022, rz: 0.012, twist: -0.22 },
            { x: -skullRx * 0.92, y: crownY - 0.012 - t * 0.022, z: z - 0.020, rx: 0.018, rz: 0.010 },
            { x: -skullRx * 0.98, y: headY + headH * 0.26 - t * 0.025, z: z - 0.044, rx: 0.007, rz: 0.004 },
          ],
          { steps: 11, radialSegs: 8, outwardHint: { x: -0.35, y: 0.85, z: 0.25 }, toneBias: 0.94 + (k % 3) * 0.045, keelStrength: 0.22 }
        );
      }
      return true;
    }

    case 'm-faux-hawk': {
      // Central spiked crest ridge running from brow to crown with tapered sides
      for (let k = 0; k < 11; k++) {
        const t = k / 10;
        const z = headZ + skullRz * (0.78 - t * 1.48);
        const hPeak = 0.056 * Math.sin(t * Math.PI * 0.88 + 0.16);
        const xJit = Math.sin(k * 1.9) * 0.006;
        addLock(
          ctx,
          [
            { x: xJit, y: crownY - 0.014 * Math.abs(t - 0.45), z, rx: 0.022, rz: 0.016 },
            { x: xJit * 1.2, y: crownY + hPeak * 0.65, z: z + 0.010, rx: 0.018, rz: 0.013 },
            { x: xJit * 1.4, y: crownY + hPeak + 0.012, z: z + 0.022 * (1 - t), rx: 0.005, rz: 0.003 },
          ],
          { steps: 8, radialSegs: 7, outwardHint: { x: 0, y: 0.9, z: 0.35 - t * 0.7 }, toneBias: 0.92 + (k % 2) * 0.08, keelStrength: 0.38 }
        );
      }
      return true;
    }

    case 'm-mullet': {
      // Short cropped front & sides + layered long flowing back cascading past neck
      for (let k = 0; k < 7; k++) {
        const f = k / 6 - 0.5;
        addLock(
          ctx,
          [
            { x: f * skullRx * 0.76, y: crownY - 0.004, z: headZ + skullRz * 0.08, rx: 0.016, rz: 0.008 },
            { x: f * skullRx * 0.90, y: hairlineFrontY + 0.008, z: headZ + skullRz * 0.92, rx: 0.014, rz: 0.007 },
            { x: f * skullRx * 0.88, y: hairlineFrontY - 0.014, z: headZ + skullRz * 0.98, rx: 0.006, rz: 0.003 },
          ],
          { steps: 8, radialSegs: 7, outwardHint: { x: f * 0.3, y: 0.7, z: 0.7 }, toneBias: 0.95 + (k % 2) * 0.05 }
        );
      }
      addTempleSideburns(ctx, -0.1);
      for (let k = 0; k < 9; k++) {
        const f = k / 8 - 0.5;
        const sx = f * skullRx * 1.42;
        const zBack = headZ - skullRz - 0.010;
        const wave = Math.sin(k * 1.5) * 0.010;
        addLock(
          ctx,
          [
            { x: sx * 0.45, y: crownY - headH * 0.22, z: zBack + 0.025, rx: 0.020, rz: 0.010 },
            { x: sx * 0.85, y: headY - 0.015, z: zBack - 0.006, rx: 0.022, rz: 0.011 },
            { x: sx * 0.98 + wave, y: neckY - 0.02, z: Math.min(zBack, chestBackZ - 0.014), rx: 0.018, rz: 0.009 },
            { x: sx * 1.04 - wave, y: shoulderY - 0.02 - (k % 2) * 0.032, z: chestBackZ - 0.022, rx: 0.007, rz: 0.004 },
          ],
          { steps: 12, radialSegs: 8, outwardHint: { x: f * 0.5, y: 0.12, z: -1 }, toneBias: 0.92 + ((k % 3) - 1) * 0.06, headWeightFn: ctx.longLockWeight }
        );
      }
      return true;
    }

    case 'm-wolf-cut': {
      // Shaggy crown volume + feathered face-frame + splayed layered collar-length nape
      for (let k = 0; k < 14; k++) {
        const u = k / 13;
        const ang = (0.18 + u * 1.64) * Math.PI;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const isFront = cA > 0.35;
        const radX = Math.abs(cA) < 0.45 ? sideEarClearX + 0.010 : skullRx + 0.014;
        const radZ = skullRz + 0.014;
        const endY = isFront ? headY - 0.02 : shoulderY - 0.015 - (k % 2) * 0.035;
        const flare = isFront ? -0.004 : 0.022;
        addLock(
          ctx,
          [
            { x: sA * skullRx * 0.32, y: crownY, z: headZ + cA * skullRz * 0.28, rx: 0.018, rz: 0.010 },
            { x: sA * (radX + 0.010), y: headY + headH * 0.36, z: headZ + cA * (radZ + 0.008), rx: 0.023, rz: 0.012 },
            { x: sA * (radX + 0.014), y: neckY + 0.025, z: cA < 0 ? Math.min(headZ + cA * radZ, chestBackZ - 0.012) : headZ + cA * radZ, rx: 0.020, rz: 0.010 },
            { x: sA * (radX + flare), y: endY, z: cA < 0 ? chestBackZ - 0.028 : headZ + cA * (radZ - 0.004), rx: 0.007, rz: 0.004 },
          ],
          { steps: 13, radialSegs: 8, outwardHint: { x: sA, y: 0.25, z: cA }, toneBias: 0.91 + ((k % 3) - 1) * 0.06, keelStrength: 0.32, headWeightFn: ctx.longLockWeight }
        );
      }
      return true;
    }

    case 'm-man-bun': {
      const knotY = headY + headH * 0.34;
      const knotZ = headZ - skullRz - 0.016;
      addSlickGatherRibbons(ctx, 0, knotY, knotZ, 12);
      appendSculptedBun(ctx, { x: 0, y: knotY, z: knotZ - 0.012 }, { x: 0, y: 0.28, z: -0.96 }, 0.036, 0.036, '#3e2d20');
      return true;
    }

    case 'm-samurai-topknot': {
      const knotY = crownY + 0.008;
      const knotZ = headZ - skullRz * 0.26;
      addSlickGatherRibbons(ctx, 0, knotY, knotZ, 12);
      appendHairbandTie(ctx.acc, { x: 0, y: knotY + 0.004, z: knotZ }, { x: 0, y: 0.85, z: -0.52 }, 0.020, 0.018, 0.006, '#a07c4e');
      // Folded chonmage forward/back swept crest tail
      addLock(
        ctx,
        [
          { x: 0, y: knotY + 0.004, z: knotZ, rx: 0.016, rz: 0.013 },
          { x: 0, y: knotY + 0.044, z: knotZ - 0.026, rx: 0.020, rz: 0.014 },
          { x: 0, y: knotY + 0.022, z: knotZ - 0.088, rx: 0.018, rz: 0.012 },
          { x: 0, y: knotY - 0.095, z: headZ - skullRz - 0.056, rx: 0.014, rz: 0.009 },
          { x: 0, y: neckY + 0.01, z: headZ - skullRz - 0.046, rx: 0.006, rz: 0.004 },
        ],
        { steps: 14, radialSegs: 8, outwardHint: { x: 0, y: 0.72, z: -0.68 }, headWeightFn: ctx.tailLockWeight, pinScalp: false }
      );
      return true;
    }

    case 'm-warrior-braid': {
      // Swept undercut top + central woven Viking/warrior braid down back + 2 tiny side plaits
      for (let k = 0; k < 7; k++) {
        const f = k / 6 - 0.5;
        addLock(
          ctx,
          [
            { x: f * skullRx * 0.58, y: hairlineFrontY + 0.016, z: headZ + skullRz * 0.68, rx: 0.015, rz: 0.008 },
            { x: f * skullRx * 0.48, y: crownY + 0.014, z: headZ + skullRz * 0.05, rx: 0.018, rz: 0.010 },
            { x: f * skullRx * 0.25, y: headY + headH * 0.42, z: headZ - skullRz * 0.90, rx: 0.014, rz: 0.008 },
          ],
          { steps: 10, radialSegs: 7, outwardHint: { x: f * 0.25, y: 0.88, z: -0.35 }, toneBias: 0.94 + (k % 2) * 0.06 }
        );
      }
      appendWovenBraid(
        ctx,
        [
          { x: 0, y: headY + headH * 0.36, z: headZ - skullRz - 0.012 },
          { x: 0, y: neckY + 0.02, z: chestBackZ - 0.016 },
          { x: 0, y: shoulderY - 0.06, z: chestBackZ - 0.026 },
          { x: 0, y: chestY + 0.01, z: chestBackZ - 0.024 },
        ],
        0.020,
        { tieHex: '#8b6639', waves: 6.5 }
      );
      for (const side of [-1, 1] as const) {
        appendWovenBraid(
          ctx,
          [
            { x: side * skullRx * 0.68, y: headY + headH * 0.34, z: headZ - skullRz * 0.55 },
            { x: side * (skullRx * 0.82), y: headY - 0.02, z: headZ - skullRz * 0.72 },
            { x: side * (skullRx * 0.72), y: neckY - 0.01, z: headZ - skullRz * 0.68 },
          ],
          0.009,
          { tieHex: '#8b6639', waves: 4.5 }
        );
      }
      return true;
    }

    case 'm-dreadlocks': {
      // Dense clustered cylindrical cord locks cascading around head behind ears & sides
      const dreadCount = 22;
      for (let k = 0; k < dreadCount; k++) {
        const u = k / (dreadCount - 1);
        const ang = (0.20 + u * 1.60) * Math.PI;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const isRear = cA < -0.15;
        const rx = Math.abs(cA) < 0.45 ? sideEarClearX + 0.008 : skullRx + 0.014;
        const rz = skullRz + 0.014;
        const dropY = (isRear ? chestY + 0.02 : shoulderY - 0.02) + ((k % 3) - 1) * 0.026;
        const wag = Math.sin(k * 2.7) * 0.010;
        addLock(
          ctx,
          [
            { x: sA * skullRx * 0.42, y: crownY - 0.002, z: headZ + cA * skullRz * 0.40, rx: 0.011, rz: 0.011 },
            { x: sA * (rx + 0.008), y: headY + headH * 0.32, z: headZ + cA * (rz + 0.008), rx: 0.011, rz: 0.011 },
            { x: sA * (rx + 0.020) + wag, y: neckY + 0.02, z: isRear ? Math.min(headZ + cA * rz, chestBackZ - 0.014) : headZ + cA * (rz + 0.008), rx: 0.011, rz: 0.011 },
            { x: sA * (rx + 0.022) - wag, y: dropY, z: isRear ? chestBackZ - 0.026 : headZ + cA * (rz + 0.004), rx: 0.008, rz: 0.008 },
          ],
          { steps: 12, radialSegs: 6, outwardHint: { x: sA, y: 0.2, z: cA }, toneBias: 0.86 + (k % 3) * 0.07, keelStrength: 0.08, concaveUnderside: 0.96, headWeightFn: ctx.longLockWeight }
        );
      }
      return true;
    }

    case 'm-afro-coils': {
      // Full balanced sculpted dome of overlapping textured coil puffs
      const rings = 4;
      for (let r = 0; r < rings; r++) {
        const el = 0.08 + r * 0.38; // radians above headY
        const count = r === 3 ? 6 : r === 2 ? 12 : 16;
        const cE = Math.cos(el);
        const sE = Math.sin(el);
        for (let i = 0; i < count; i++) {
          const az = (i / count) * Math.PI * 2 + r * 0.35;
          // Keep face front clear above browline
          if (Math.cos(az) > 0.52 && r === 0) continue;
          const puffR = 0.032 + ((i + r) % 2) * 0.006;
          const dist = 0.026 + (r === 0 ? 0.004 : 0.014);
          appendCoilPuff(
            ctx,
            {
              x: Math.sin(az) * (skullRx + dist) * cE,
              y: headY + headH * 0.16 + sE * (headH * 0.94 + dist * 0.6),
              z: headZ + Math.cos(az) * (skullRz + dist) * cE,
            },
            puffR,
            0.84 + ((i + r) % 3) * 0.08,
            9,
            6
          );
        }
      }
      appendCoilPuff(ctx, { x: 0, y: crownY + 0.034, z: headZ - 0.004 }, 0.042, 1.0, 10, 7);
      return true;
    }

    case 'm-prince-long': {
      // Aristocratic parted shoulder-length sweeping waves framing jawline
      for (const side of [-1, 1] as const) {
        addLock(
          ctx,
          [
            { x: side * 0.008, y: crownY - 0.004, z: headZ + skullRz * 0.44, rx: 0.016, rz: 0.008 },
            { x: side * skullRx * 0.96, y: hairlineFrontY + 0.010, z: headZ + skullRz * 0.84, rx: 0.018, rz: 0.010, twist: side * 0.18 },
            { x: side * (sideEarClearX + 0.006), y: headY - 0.025, z: headZ + skullRz * 0.44, rx: 0.016, rz: 0.009 },
            { x: side * (skullRx * 1.12), y: neckY + 0.01, z: headZ + skullRz * 0.24, rx: 0.014, rz: 0.007 },
            { x: side * (shoulderHalfW * 0.62), y: shoulderY - 0.03, z: headZ + skullRz * 0.08, rx: 0.007, rz: 0.004 },
          ],
          { steps: 14, radialSegs: 8, outwardHint: { x: side * 0.72, y: 0.25, z: 0.62 }, toneBias: 1.03, headWeightFn: ctx.longLockWeight }
        );
      }
      for (let k = 0; k < 12; k++) {
        const u = k / 11;
        const ang = (0.30 + u * 1.40) * Math.PI;
        const sA = Math.sin(ang);
        const cA = Math.cos(ang);
        const radX = Math.max(sideEarClearX + 0.008, skullRx + 0.016);
        const radZ = skullRz + 0.016;
        const wave = Math.sin(k * 1.4) * 0.009;
        addLock(
          ctx,
          [
            { x: sA * skullRx * 0.28, y: crownY - 0.004, z: headZ + cA * skullRz * 0.24, rx: 0.019, rz: 0.010 },
            { x: sA * (radX + 0.006), y: headY + headH * 0.36, z: headZ + cA * (radZ + 0.006), rx: 0.023, rz: 0.012 },
            { x: sA * (radX + 0.022) + wave, y: neckY + 0.02, z: Math.min(headZ + cA * radZ, chestBackZ - 0.014), rx: 0.024, rz: 0.012 },
            { x: sA * Math.max(radX + 0.026, shoulderHalfW * 0.62) - wave, y: shoulderY - 0.055 - (k % 2) * 0.032, z: chestBackZ - 0.026, rx: 0.018, rz: 0.009 },
            { x: sA * Math.max(radX + 0.022, shoulderHalfW * 0.58), y: chestY + 0.03 - (k % 2) * 0.02, z: chestBackZ - 0.026, rx: 0.008, rz: 0.004 },
          ],
          { steps: 14, radialSegs: 8, outwardHint: { x: sA * 0.68, y: 0.18, z: Math.min(-0.35, cA) }, toneBias: 0.92 + ((k % 3) - 1) * 0.06, keelStrength: 0.26, headWeightFn: ctx.longLockWeight }
        );
      }
      return true;
    }

    default:
      return false;
  }
}
