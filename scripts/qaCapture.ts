import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  BODY_PRESET_LIST,
  FULL_BODY_LOD_PROFILES,
  generateProceduralBody,
  generateQuadProceduralBody,
  LodProfileId,
} from '../src/engine/index.ts';
import { CameraState, ProceduralViewportRenderer, RenderOptions } from '../src/engine/renderer/viewportRenderer.ts';

interface CaptureResult {
  name: string;
  foregroundPixels: number;
  checksum: number;
  drawnTriangles: number;
  renderMs: number;
}

const COMPASS_VIEWS: Array<{ id: string; yaw: number; pitch: number }> = [
  { id: 'N_back', yaw: Math.PI, pitch: 0.08 },
  { id: 'NE', yaw: (Math.PI * 3) / 4, pitch: 0.08 },
  { id: 'E_left', yaw: Math.PI / 2, pitch: 0.08 },
  { id: 'SE', yaw: Math.PI / 4, pitch: 0.08 },
  { id: 'S_front', yaw: 0, pitch: 0.08 },
  { id: 'SW', yaw: -Math.PI / 4, pitch: 0.08 },
  { id: 'W_right', yaw: -Math.PI / 2, pitch: 0.08 },
  { id: 'NW', yaw: -(Math.PI * 3) / 4, pitch: 0.08 },
  { id: '3Q_hero', yaw: 0.58, pitch: 0.14 },
];

const TURNAROUND_VIEWS: Array<{ id: string; yaw: number; pitch: number }> = [
  { id: 'front', yaw: 0, pitch: 0.03 },
  { id: 'front_3q', yaw: Math.PI * 0.25, pitch: 0.03 },
  { id: 'side', yaw: Math.PI * 0.5, pitch: 0.03 },
  { id: 'rear_3q', yaw: Math.PI * 0.75, pitch: 0.03 },
  { id: 'back', yaw: Math.PI, pitch: 0.03 },
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function writePng(outFile: string, w: number, h: number, rgba: Uint8ClampedArray): void {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = w * 4;
  const raw = Buffer.allocUnsafe((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // None filter
    raw.set(rgba.subarray(y * stride, y * stride + stride), rowStart + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  const out = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(outFile, out);
}

function fnv1aPixels(data: Uint8ClampedArray): { checksum: number; foregroundPixels: number } {
  let hash = 0x811c9dc5;
  let fg = 0;
  // Compare against obsidian background RGB (#10, #12, #15)
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (Math.abs(r - 16) > 8 || Math.abs(g - 18) > 8 || Math.abs(b - 21) > 8) {
      fg++;
    }
    hash ^= r ^ (g << 2) ^ (b << 4);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return { checksum: hash, foregroundPixels: fg };
}

function writePpm(outFile: string, w: number, h: number, rgba: Uint8ClampedArray): void {
  const header = Buffer.from(`P6\n${w} ${h}\n255\n`, 'ascii');
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  fs.writeFileSync(outFile, Buffer.concat([header, rgb]));
}

export function captureTurnaroundSheets(outDir: string): string[] {
  fs.mkdirSync(outDir, { recursive: true });
  const panelW = 280;
  const panelH = 440;
  const totalW = panelW * TURNAROUND_VIEWS.length;
  const sheetRgba = new Uint8ClampedArray(totalW * panelH * 4);
  const panelImg = {
    width: panelW,
    height: panelH,
    data: new Uint8ClampedArray(panelW * panelH * 4),
    colorSpace: 'srgb',
  } as unknown as ImageData;

  const renderer = new ProceduralViewportRenderer();
  const written: string[] = [];

  for (const preset of BODY_PRESET_LIST) {
    // Neutral clay tone (#c7b2a2) for consistent anatomical sculpting evaluation
    const res = generateProceduralBody({
      ...preset.params,
      lodProfile: 'player-medium',
      skinToneHex: '#c7b2a2',
    });

    for (let vIdx = 0; vIdx < TURNAROUND_VIEWS.length; vIdx++) {
      const v = TURNAROUND_VIEWS[vIdx];
      renderer.render(
        null,
        panelW,
        panelH,
        res.mesh,
        { yaw: v.yaw, pitch: v.pitch, zoom: 1.0 },
        {
          wireframe: false,
          shaded: true,
          showGrid: true,
          showHeightRuler: vIdx === 0,
          projection: 'orthographic',
        },
        panelImg
      );

      for (let y = 0; y < panelH; y++) {
        const srcOff = y * panelW * 4;
        const dstOff = (y * totalW + vIdx * panelW) * 4;
        sheetRgba.set(panelImg.data.subarray(srcOff, srcOff + panelW * 4), dstOff);
      }
      // 1px hairline separator between views
      if (vIdx > 0) {
        for (let y = 0; y < panelH; y++) {
          const p = (y * totalW + vIdx * panelW) * 4;
          sheetRgba[p] = 52;
          sheetRgba[p + 1] = 56;
          sheetRgba[p + 2] = 64;
          sheetRgba[p + 3] = 255;
        }
      }
    }

    const filePath = path.join(outDir, `${preset.id}_turnaround.png`);
    writePng(filePath, totalW, panelH, sheetRgba);
    written.push(filePath);
  }

  // Also capture zoomed Hero High close-ups for shoulders/torso, pelvis/legs, and hands/feet
  const hero = generateProceduralBody({
    presetId: 'masculine-athletic',
    lodProfile: 'hero-high',
    skinToneHex: '#c7b2a2',
  });
  const closeups = [
    { id: 'closeup_upper_torso', center: [0, 1.32, 0] as [number, number, number], span: 0.62 },
    { id: 'closeup_pelvis_thighs', center: [0, 0.86, 0] as [number, number, number], span: 0.56 },
    { id: 'closeup_calves_feet', center: [0, 0.24, 0.04] as [number, number, number], span: 0.52 },
  ];
  const cuImg = {
    width: 340,
    height: 440,
    data: new Uint8ClampedArray(340 * 440 * 4),
    colorSpace: 'srgb',
  } as unknown as ImageData;
  const cuSheet = new Uint8ClampedArray(340 * 3 * 440 * 4);
  for (const cu of closeups) {
    const angles = [0.15, Math.PI * 0.48, Math.PI * 0.92];
    for (let i = 0; i < 3; i++) {
      renderer.render(
        null,
        340,
        440,
        hero.mesh,
        { yaw: angles[i], pitch: 0.06, zoom: 1.0, focusCenter: cu.center, focusSpan: cu.span },
        { wireframe: false, shaded: true, showGrid: false, projection: 'orthographic' },
        cuImg
      );
      for (let y = 0; y < 440; y++) {
        cuSheet.set(cuImg.data.subarray(y * 340 * 4, (y + 1) * 340 * 4), (y * 340 * 3 + i * 340) * 4);
      }
    }
    const cuPath = path.join(outDir, `${cu.id}.png`);
    writePng(cuPath, 340 * 3, 440, cuSheet);
    written.push(cuPath);
  }

  return written;
}

export function captureComparisonSheets(outDir: string): string[] {
  fs.mkdirSync(outDir, { recursive: true });
  const renderer = new ProceduralViewportRenderer();
  const written: string[] = [];

  // 1. Before (M02 Base: anatomicalRefinement=0) vs After (M02.5 Sculpted: anatomicalRefinement=1)
  // 6 panels per sheet: Before Front | After Front | Before Side | After Side | Before Back | After Back
  const panelW = 240;
  const panelH = 420;
  const totalW = panelW * 6;
  const sheetRgba = new Uint8ClampedArray(totalW * panelH * 4);
  const panelImg = {
    width: panelW,
    height: panelH,
    data: new Uint8ClampedArray(panelW * panelH * 4),
    colorSpace: 'srgb',
  } as unknown as ImageData;

  const comparePresets = [
    'masculine-average',
    'masculine-athletic',
    'feminine-average',
    'feminine-heavy',
  ] as const;
  const compareViews = [
    { yaw: 0, pitch: 0.03 },
    { yaw: Math.PI * 0.5, pitch: 0.03 },
    { yaw: Math.PI, pitch: 0.03 },
  ];

  for (const presetId of comparePresets) {
    const before = generateProceduralBody({
      presetId,
      lodProfile: 'player-medium',
      anatomicalRefinement: 0,
    });
    const after = generateProceduralBody({
      presetId,
      lodProfile: 'player-medium',
      anatomicalRefinement: 1,
    });

    const cols = [
      { mesh: before.mesh, lms: before.landmarks, view: compareViews[0] },
      { mesh: after.mesh, lms: after.landmarks, view: compareViews[0] },
      { mesh: before.mesh, lms: before.landmarks, view: compareViews[1] },
      { mesh: after.mesh, lms: after.landmarks, view: compareViews[1] },
      { mesh: before.mesh, lms: before.landmarks, view: compareViews[2] },
      { mesh: after.mesh, lms: after.landmarks, view: compareViews[2] },
    ];

    for (let col = 0; col < cols.length; col++) {
      const c = cols[col];
      renderer.render(
        null,
        panelW,
        panelH,
        c.mesh,
        { yaw: c.view.yaw, pitch: c.view.pitch, zoom: 1.0 },
        {
          wireframe: false,
          shaded: true,
          showGrid: true,
          showHeightRuler: col === 0 || col === 1,
          showSymmetryGuide: col <= 1,
          colorMode: 'clay',
          projection: 'orthographic',
          landmarks: c.lms,
        },
        panelImg
      );
      for (let y = 0; y < panelH; y++) {
        const srcOff = y * panelW * 4;
        const dstOff = (y * totalW + col * panelW) * 4;
        sheetRgba.set(panelImg.data.subarray(srcOff, srcOff + panelW * 4), dstOff);
      }
      if (col > 0) {
        const isPairSep = col % 2 === 0;
        for (let y = 0; y < panelH; y++) {
          const p = (y * totalW + col * panelW) * 4;
          sheetRgba[p] = isPairSep ? 180 : 60;
          sheetRgba[p + 1] = isPairSep ? 132 : 64;
          sheetRgba[p + 2] = isPairSep ? 74 : 72;
          sheetRgba[p + 3] = 255;
        }
      }
    }

    const outPath = path.join(outDir, `compare_before_after_${presetId}.png`);
    writePng(outPath, totalW, panelH, sheetRgba);
    written.push(outPath);
  }

  // 2. Shader & Landmark Diagnostic Sheets: Clay | Skin | Regions | Curvature (Front 3/4 + Sym + Joints)
  const diagW = 280;
  const diagH = 440;
  const diagTotalW = diagW * 4;
  const diagRgba = new Uint8ClampedArray(diagTotalW * diagH * 4);
  const diagImg = {
    width: diagW,
    height: diagH,
    data: new Uint8ClampedArray(diagW * diagH * 4),
    colorSpace: 'srgb',
  } as unknown as ImageData;
  const shaderModes = ['clay', 'skin', 'region', 'curvature'] as const;

  for (const presetId of ['masculine-athletic', 'feminine-average'] as const) {
    const res = generateProceduralBody({
      presetId,
      lodProfile: 'hero-high',
      anatomicalRefinement: 1,
    });
    for (let m = 0; m < shaderModes.length; m++) {
      const mode = shaderModes[m];
      renderer.render(
        null,
        diagW,
        diagH,
        res.mesh,
        { yaw: 0.42, pitch: 0.08, zoom: 1.0 },
        {
          wireframe: false,
          shaded: true,
          showGrid: true,
          showHeightRuler: m === 0,
          showJoints: m === 0 || m === 2,
          showSymmetryGuide: m === 0 || m === 3,
          colorMode: mode,
          projection: 'orthographic',
          landmarks: res.landmarks,
        },
        diagImg
      );
      for (let y = 0; y < diagH; y++) {
        diagRgba.set(
          diagImg.data.subarray(y * diagW * 4, (y + 1) * diagW * 4),
          (y * diagTotalW + m * diagW) * 4
        );
      }
      if (m > 0) {
        for (let y = 0; y < diagH; y++) {
          const p = (y * diagTotalW + m * diagW) * 4;
          diagRgba[p] = 72;
          diagRgba[p + 1] = 76;
          diagRgba[p + 2] = 84;
          diagRgba[p + 3] = 255;
        }
      }
    }
    const diagPath = path.join(outDir, `diagnostics_shaders_${presetId}.png`);
    writePng(diagPath, diagTotalW, diagH, diagRgba);
    written.push(diagPath);
  }

  return written;
}

export function runOfflineQaCaptures(options?: {
  writePpmDir?: string;
  width?: number;
  height?: number;
}): {
  captures: CaptureResult[];
  hasBrowserBinary: boolean;
  visualApprovalStatus: 'pending-browser-or-human-review';
} {
  const w = options?.width ?? 360;
  const h = options?.height ?? 480;
  const writeDir = options?.writePpmDir;
  if (writeDir) {
    fs.mkdirSync(writeDir, { recursive: true });
  }

  const renderer = new ProceduralViewportRenderer();
  const img = {
    width: w,
    height: h,
    data: new Uint8ClampedArray(w * h * 4),
    colorSpace: 'srgb',
  } as unknown as ImageData;

  const captures: CaptureResult[] = [];

  const captureShot = (
    name: string,
    meshResult: ReturnType<typeof generateProceduralBody>,
    camera: CameraState,
    renderOpts: RenderOptions
  ) => {
    const stats = renderer.render(null, w, h, meshResult.mesh, camera, renderOpts, img);
    const { checksum, foregroundPixels } = fnv1aPixels(img.data);
    if (foregroundPixels < 250) {
      throw new Error(`Capture "${name}" rendered near-empty frame (${foregroundPixels} fg px)`);
    }
    if (writeDir) {
      writePpm(path.join(writeDir, `${name}.ppm`), w, h, img.data);
    }
    captures.push({
      name,
      foregroundPixels,
      checksum,
      drawnTriangles: stats.drawnTriangles,
      renderMs: stats.renderMs,
    });
  };

  // 1. All 8 presets at front + 3/4 views
  for (const preset of BODY_PRESET_LIST) {
    const res = generateProceduralBody({ ...preset.params, lodProfile: 'player-medium' });
    captureShot(
      `preset_${preset.id}_front`,
      res,
      { yaw: 0, pitch: 0.06, zoom: 1.0 },
      { wireframe: false, shaded: true, showGrid: true, showHeightRuler: true, projection: 'orthographic' }
    );
    captureShot(
      `preset_${preset.id}_3q_wire`,
      res,
      { yaw: 0.58, pitch: 0.14, zoom: 1.0 },
      { wireframe: true, shaded: true, showGrid: true, showJoints: true, landmarks: res.landmarks }
    );
  }

  // 2. All 8+1 compass angles on Masculine & Feminine average
  for (const presetId of ['masculine-average', 'feminine-average'] as const) {
    const res = generateProceduralBody({ presetId, lodProfile: 'player-medium' });
    for (const v of COMPASS_VIEWS) {
      captureShot(
        `compass_${presetId}_${v.id}`,
        res,
        { yaw: v.yaw, pitch: v.pitch, zoom: 1.0 },
        { wireframe: false, shaded: true, showGrid: true }
      );
    }
  }

  // 3. All 3 LOD tiers
  for (const lodId of Object.keys(FULL_BODY_LOD_PROFILES) as LodProfileId[]) {
    const res = generateProceduralBody({ presetId: 'masculine-athletic', lodProfile: lodId });
    captureShot(
      `lod_${lodId}_front_wire`,
      res,
      { yaw: 0.42, pitch: 0.12, zoom: 1.0 },
      { wireframe: true, shaded: true, showGrid: true }
    );
  }

  // 4. Anatomical junction close-ups (Shoulder/Armpit, Pelvis/Hip, Elbows/Knees, Hands, Neck/Head)
  const hero = generateProceduralBody({ presetId: 'feminine-athletic', lodProfile: 'hero-high' });
  const lm = (id: string) => hero.landmarks?.find((l) => l.id === id)?.position ?? [0, 1, 0];
  const shL = lm('shoulder_L');
  const hipL = lm('hip_L');
  const kneeL = lm('knee_L');
  const elbowL = lm('elbow_L');
  const handL = lm('hand_L');
  const neck = lm('neck');

  const closeups: Array<{ id: string; center: [number, number, number]; span: number; yaw: number; pitch: number }> = [
    { id: 'closeup_shoulder_armpit', center: [shL[0] * 0.72, shL[1] - 0.02, shL[2]], span: 0.42, yaw: 0.42, pitch: 0.12 },
    { id: 'closeup_pelvis_hip', center: [0, hipL[1], hipL[2]], span: 0.46, yaw: 0.25, pitch: 0.06 },
    { id: 'closeup_elbow_L', center: elbowL, span: 0.34, yaw: 0.65, pitch: 0.08 },
    { id: 'closeup_knee_L', center: kneeL, span: 0.36, yaw: 0.45, pitch: 0.06 },
    { id: 'closeup_hand_L', center: handL, span: 0.24, yaw: 0.35, pitch: 0.18 },
    { id: 'closeup_neck_head', center: [0, neck[1] + 0.11, neck[2]], span: 0.34, yaw: 0.45, pitch: 0.06 },
  ];

  for (const c of closeups) {
    captureShot(
      c.id,
      hero,
      { yaw: c.yaw, pitch: c.pitch, zoom: 1.0, focusCenter: c.center, focusSpan: c.span },
      { wireframe: true, shaded: true, showGrid: false, showJoints: true, landmarks: hero.landmarks }
    );
  }

  return {
    captures,
    hasBrowserBinary: false,
    visualApprovalStatus: 'pending-browser-or-human-review',
  };
}

export function captureM042Comparisons(outDir: string): string[] {
  fs.mkdirSync(outDir, { recursive: true });
  const renderer = new ProceduralViewportRenderer();
  const written: string[] = [];

  const renderPanel = (
    w: number,
    h: number,
    mesh: ReturnType<typeof generateProceduralBody>['mesh'],
    cam: CameraState,
    opts: RenderOptions
  ): Uint8ClampedArray => {
    const img = {
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
      colorSpace: 'srgb',
    } as unknown as ImageData;
    renderer.render(null, w, h, mesh, cam, opts, img);
    return img.data;
  };

  const blit = (
    dst: Uint8ClampedArray,
    dstW: number,
    src: Uint8ClampedArray,
    srcW: number,
    srcH: number,
    dx: number
  ) => {
    for (let y = 0; y < srcH; y++) {
      dst.set(src.subarray(y * srcW * 4, (y + 1) * srcW * 4), (y * dstW + dx) * 4);
    }
  };

  // 1. Before (M02.5) vs After (M04.2 Quad) on feminine-average & masculine-average (Front, 3/4, Side, Back)
  const pw = 280;
  const ph = 420;
  const views: Array<{ yaw: number; pitch: number }> = [
    { yaw: 0, pitch: 0.04 },
    { yaw: 0.56, pitch: 0.08 },
    { yaw: Math.PI * 0.5, pitch: 0.04 },
    { yaw: Math.PI, pitch: 0.04 },
  ];
  for (const pid of ['feminine-average', 'masculine-average'] as const) {
    const before = generateProceduralBody({ presetId: pid, lodProfile: 'player-medium', skinToneHex: '#cbb39f' });
    const after = generateQuadProceduralBody({ presetId: pid, lodProfile: 'player-medium', skinToneHex: '#cbb39f' });
    const rowW = pw * 4;
    const sheet = new Uint8ClampedArray(rowW * ph * 2 * 4);
    for (let i = 0; i < 4; i++) {
      const top = renderPanel(pw, ph, before.mesh, { ...views[i], zoom: 1.0 }, {
        wireframe: false, shaded: true, showGrid: true, showHeightRuler: true, colorMode: 'clay', projection: 'orthographic',
      });
      const bot = renderPanel(pw, ph, after.mesh, { ...views[i], zoom: 1.0 }, {
        wireframe: false, shaded: true, showGrid: true, showHeightRuler: true, colorMode: 'clay', projection: 'orthographic',
      });
      blit(sheet, rowW, top, pw, ph, i * pw);
      // Copy bottom row
      for (let y = 0; y < ph; y++) {
        sheet.set(bot.subarray(y * pw * 4, (y + 1) * pw * 4), ((y + ph) * rowW + i * pw) * 4);
      }
    }
    const f = path.join(outDir, `m042_before_after_${pid}.png`);
    writePng(f, rowW, ph * 2, sheet);
    written.push(f);
  }

  // 2. Closeups of M04.2 hero-high (face/ears, chest/torso, shoulder, hands, feet)
  const hero = generateQuadProceduralBody({ presetId: 'feminine-average', lodProfile: 'hero-high', skinToneHex: '#cbb39f' });
  const lm = (id: string) => hero.landmarks?.find((l) => l.id === id)?.position ?? [0, 1, 0];
  const hd = lm('head');
  const ch = lm('chest');
  const sh = lm('shoulder_L');
  const hn = lm('hand_L');
  const ft = lm('foot_L');
  const shots: Array<{ name: string; center: [number, number, number]; span: number; yaw: number; pitch: number }> = [
    { name: 'm042_closeup_face_ears_front.png', center: [0, hd[1] - 0.02, hd[2]], span: 0.34, yaw: 0.0, pitch: 0.04 },
    { name: 'm042_closeup_face_ears_3q.png', center: [0, hd[1] - 0.02, hd[2]], span: 0.34, yaw: 0.65, pitch: 0.04 },
    { name: 'm042_closeup_chest_torso.png', center: [0, ch[1] + 0.02, ch[2]], span: 0.56, yaw: 0.42, pitch: 0.08 },
    { name: 'm042_closeup_shoulder.png', center: [sh[0] * 0.65, sh[1], sh[2]], span: 0.44, yaw: 0.35, pitch: 0.08 },
    { name: 'm042_closeup_hand_L.png', center: hn, span: 0.24, yaw: 0.55, pitch: 0.14 },
    { name: 'm042_closeup_feet.png', center: [ft[0] * 0.5, 0.07, ft[2] * 0.6], span: 0.34, yaw: 0.52, pitch: 0.10 },
  ];
  for (const s of shots) {
    const rgba = renderPanel(380, 380, hero.mesh, {
      yaw: s.yaw, pitch: s.pitch, zoom: 1.0, focusCenter: s.center, focusSpan: s.span,
    }, { wireframe: false, shaded: true, showGrid: false, colorMode: 'clay', projection: 'orthographic' });
    const f = path.join(outDir, s.name);
    writePng(f, 380, 380, rgba);
    written.push(f);
  }
  return written;
}

// Run as CLI if executed directly
const isDirect = process.argv[1]?.endsWith('qaCapture.ts');
if (isDirect) {
  const m042Idx = process.argv.indexOf('--write-m042-compare');
  const cmpIdx = process.argv.indexOf('--write-comparison');
  const turnIdx = process.argv.indexOf('--write-turnaround');
  if (m042Idx >= 0) {
    const outDir = process.argv[m042Idx + 1] || '.qa-m042';
    const files = captureM042Comparisons(outDir);
    console.log(`Captured ${files.length} M04.2 Before/After & Closeup PNGs to ${path.resolve(outDir)}`);
  } else if (cmpIdx >= 0) {
    const outDir = process.argv[cmpIdx + 1] || '.qa-compare';
    const files = captureComparisonSheets(outDir);
    console.log(`Captured ${files.length} Before/After & Shader Diagnostic PNGs to ${path.resolve(outDir)}`);
  } else if (turnIdx >= 0) {
    const outDir = process.argv[turnIdx + 1] || '.qa-baseline';
    const files = captureTurnaroundSheets(outDir);
    console.log(`Captured ${files.length} orthographic turnaround & closeup PNGs to ${path.resolve(outDir)}`);
  } else {
    const writeIdx = process.argv.indexOf('--write-ppm');
    const outDir = writeIdx >= 0 ? process.argv[writeIdx + 1] || '.qa-captures' : undefined;
    const result = runOfflineQaCaptures({ writePpmDir: outDir });
    console.log(
      `Offline Software-Renderer QA Capture Complete: ${result.captures.length} views rendered (visualApproval: ${result.visualApprovalStatus})`
    );
    if (outDir) {
      console.log(`Saved PPM images to ${path.resolve(outDir)}`);
    }
  }
}
