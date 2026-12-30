import { AnatomicalLandmark, MeshData } from '../types';
import {
  ANATOMICAL_REGION_COLORS,
  computeVertexCurvature,
} from '../procedural/sculptFields';
import { computeAnatomicalSkinColors } from './skinLayer';

export type ProjectionMode = 'perspective' | 'orthographic';
export type RenderColorMode = 'skin' | 'clay' | 'region' | 'curvature';

export interface CameraState {
  yaw: number;       // radians, 0 faces +Z front
  pitch: number;     // radians, >0 looks from above
  zoom: number;      // multiplier around 1.0
  focusCenter?: [number, number, number];
  focusSpan?: number;
}

export interface RenderOptions {
  wireframe: boolean;
  shaded: boolean;
  showGrid: boolean;
  showHeightRuler?: boolean;
  showJoints?: boolean;
  showSymmetryGuide?: boolean;
  colorMode?: RenderColorMode;
  projection?: ProjectionMode;
  landmarks?: AnatomicalLandmark[];
  transparentBackground?: boolean;
  useVertexColorsDirectly?: boolean;
}

export interface ViewportRenderStats {
  renderMs: number;
  drawnTriangles: number;
  foregroundPixels: number;
}

function linearToSrgbByte(c: number): number {
  const clamped = c < 0 ? 0 : c > 1 ? 1 : c;
  const srgb =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(srgb * 255);
}

function curvatureToLinearRgb(k: number): [number, number, number] {
  const clamped = k < -1 ? -1 : k > 1 ? 1 : k;
  if (clamped < 0) {
    const t = -clamped;
    // Neutral warm gray -> Deep Cobalt Concave Crease
    return [
      0.34 * (1 - t) + 0.08 * t,
      0.34 * (1 - t) + 0.24 * t,
      0.36 * (1 - t) + 0.68 * t,
    ];
  }
  const t = clamped;
  // Neutral warm gray -> Warm Terracotta/Amber Convex Ridge
  return [
    0.34 * (1 - t) + 0.78 * t,
    0.34 * (1 - t) + 0.34 * t,
    0.36 * (1 - t) + 0.14 * t,
  ];
}

/**
 * Dependency-free, deterministic 3D software Z-buffer renderer supporting:
 * - Perspective & orthographic projection
 * - Skin, Neutral Studio Clay, Anatomical Region Map, and Discrete Curvature modes
 * - Three-point studio shading with barycentric normal interpolation
 * - Depth-tested wireframe, ground grid (+Z forward arrow), sagittal symmetry guide, height ruler, and joint landmarks
 */
export class ProceduralViewportRenderer {
  private zBuffer = new Float32Array(0);
  private projX = new Float32Array(0);
  private projY = new Float32Array(0);
  private projZ = new Float32Array(0);
  private viewNormals = new Float32Array(0);
  private imgData: ImageData | null = null;
  private outPt: [number, number, number] = [0, 0, 0];
  private curvatureCache = new WeakMap<Float32Array, Float32Array>();
  private skinColorCache = new WeakMap<
    Float32Array,
    { colorsRef?: Float32Array; lmCount: number; data: Float32Array }
  >();

  render(
    ctx: CanvasRenderingContext2D | null,
    width: number,
    height: number,
    mesh: MeshData,
    camera: CameraState,
    options: RenderOptions,
    externalImageData?: ImageData
  ): ViewportRenderStats {
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));

    let img: ImageData;
    if (externalImageData && externalImageData.width === w && externalImageData.height === h) {
      img = externalImageData;
      if (this.zBuffer.length !== w * h) {
        this.zBuffer = new Float32Array(w * h);
      }
    } else if (ctx) {
      if (!this.imgData || this.imgData.width !== w || this.imgData.height !== h) {
        this.imgData = ctx.createImageData(w, h);
        this.zBuffer = new Float32Array(w * h);
      }
      img = this.imgData;
    } else {
      throw new Error('Either CanvasRenderingContext2D or externalImageData is required.');
    }

    const pixels = new Uint32Array(img.data.buffer);
    // Transparent clear for spritesheet cells or Obsidian studio backdrop (#101215 in ABGR)
    pixels.fill(options.transparentBackground ? 0x00000000 : 0xff151210);
    const zb = this.zBuffer;
    zb.fill(-Infinity);

    const pos = mesh.positions;
    const nrm = mesh.normals;
    const col = mesh.colors;
    const regIds = mesh.regionIds;
    const idx = mesh.indices;
    const vertCount = pos.length / 3;
    const colorMode: RenderColorMode = options.colorMode ?? 'skin';

    let curvScores: Float32Array | null = null;
    if (colorMode === 'curvature' || colorMode === 'skin') {
      curvScores = this.curvatureCache.get(pos) ?? null;
      if (!curvScores) {
        curvScores = computeVertexCurvature(pos, nrm, idx);
        this.curvatureCache.set(pos, curvScores);
      }
    }

    let skinColors: Float32Array | null = null;
    if (colorMode === 'skin' && !options.useVertexColorsDirectly) {
      const lmCount = options.landmarks?.length ?? 0;
      const cached = this.skinColorCache.get(pos);
      if (cached && cached.colorsRef === col && cached.lmCount === lmCount) {
        skinColors = cached.data;
      } else {
        skinColors = computeAnatomicalSkinColors(mesh, options.landmarks, this.curvatureCache);
        this.skinColorCache.set(pos, { colorsRef: col, lmCount, data: skinColors });
      }
    }

    if (this.projX.length < vertCount) {
      this.projX = new Float32Array(vertCount);
      this.projY = new Float32Array(vertCount);
      this.projZ = new Float32Array(vertCount);
      this.viewNormals = new Float32Array(vertCount * 3);
    }

    const bounds = mesh.bounds;
    const cx = camera.focusCenter
      ? camera.focusCenter[0]
      : (bounds.min[0] + bounds.max[0]) * 0.5;
    const cy = camera.focusCenter
      ? camera.focusCenter[1]
      : (bounds.min[1] + bounds.max[1]) * 0.5;
    const cz = camera.focusCenter
      ? camera.focusCenter[2]
      : (bounds.min[2] + bounds.max[2]) * 0.5;
    const span = Math.max(
      0.22,
      camera.focusSpan ?? Math.max(bounds.size[0], bounds.size[1], bounds.size[2])
    );

    const scale = (Math.min(w, h) * 0.74 * camera.zoom) / span;
    const camDist = 3.2;
    const isOrtho = options.projection === 'orthographic';

    const cyaw = Math.cos(camera.yaw);
    const syaw = Math.sin(camera.yaw);
    const cpitch = Math.cos(camera.pitch);
    const spitch = Math.sin(camera.pitch);

    const projectInto = (wx: number, wy: number, wz: number, out: [number, number, number]) => {
      const rx = wx - cx;
      const ry = wy - cy;
      const rz = wz - cz;

      // Rotate around Y (yaw)
      const x1 = rx * cyaw - rz * syaw;
      const z1 = rx * syaw + rz * cyaw;
      // Rotate around X (pitch)
      const y2 = ry * cpitch - z1 * spitch;
      const z2 = ry * spitch + z1 * cpitch;

      const persp = isOrtho ? 1.0 : camDist / Math.max(0.45, camDist - z2);
      out[0] = w * 0.5 + x1 * scale * persp;
      out[1] = h * 0.52 - y2 * scale * persp;
      out[2] = z2;
    };

    const tmpPt = this.outPt;
    for (let i = 0; i < vertCount; i++) {
      const o = i * 3;
      projectInto(pos[o], pos[o + 1], pos[o + 2], tmpPt);
      this.projX[i] = tmpPt[0];
      this.projY[i] = tmpPt[1];
      this.projZ[i] = tmpPt[2];

      const nx = nrm[o];
      const ny = nrm[o + 1];
      const nz = nrm[o + 2];
      const nx1 = nx * cyaw - nz * syaw;
      const nz1 = nx * syaw + nz * cyaw;
      const ny2 = ny * cpitch - nz1 * spitch;
      const nz2 = ny * spitch + nz1 * cpitch;
      this.viewNormals[o] = nx1;
      this.viewNormals[o + 1] = ny2;
      this.viewNormals[o + 2] = nz2;
    }

    const ptA: [number, number, number] = [0, 0, 0];
    const ptB: [number, number, number] = [0, 0, 0];

    // Ground grid at y = bounds.min[1] (y = 0)
    if (options.showGrid) {
      const floorY = bounds.min[1];
      const gridHalf = 0.80;
      const step = 0.16;
      for (let g = -gridHalf; g <= gridHalf + 1e-6; g += step) {
        const isAxis = Math.abs(g) < 1e-4;
        const abgr = isAxis ? 0xaa607890 : 0x5538322c;
        projectInto(g, floorY, -gridHalf, ptA);
        projectInto(g, floorY, gridHalf, ptB);
        this.drawLine(pixels, zb, w, h, ptA[0], ptA[1], ptA[2], ptB[0], ptB[1], ptB[2], abgr, 0);

        projectInto(-gridHalf, floorY, g, ptA);
        projectInto(gridHalf, floorY, g, ptB);
        this.drawLine(pixels, zb, w, h, ptA[0], ptA[1], ptA[2], ptB[0], ptB[1], ptB[2], abgr, 0);
      }

      // +Z Front direction indicator arrow on floor plane
      const ptC: [number, number, number] = [0, 0, 0];
      const ptD: [number, number, number] = [0, 0, 0];
      projectInto(0, floorY, gridHalf + 0.04, ptA);
      projectInto(0, floorY, gridHalf + 0.22, ptB);
      projectInto(-0.06, floorY, gridHalf + 0.15, ptC);
      projectInto(0.06, floorY, gridHalf + 0.15, ptD);
      const bronze = 0xff7096b2;
      this.drawLine(pixels, zb, w, h, ptA[0], ptA[1], ptA[2], ptB[0], ptB[1], ptB[2], bronze, 0.002);
      this.drawLine(pixels, zb, w, h, ptB[0], ptB[1], ptB[2], ptC[0], ptC[1], ptC[2], bronze, 0.002);
      this.drawLine(pixels, zb, w, h, ptB[0], ptB[1], ptB[2], ptD[0], ptD[1], ptD[2], bronze, 0.002);
    }

    // Sagittal Midline Symmetry Guide (X = 0 plane ticks + center plumb line)
    if (options.showSymmetryGuide) {
      const floorY = bounds.min[1];
      const topY = bounds.max[1] + 0.06;
      const guideCol = 0xd068b8ff;
      projectInto(0, floorY, -0.35, ptA);
      projectInto(0, floorY, 0.35, ptB);
      this.drawLine(pixels, zb, w, h, ptA[0], ptA[1], ptA[2], ptB[0], ptB[1], ptB[2], guideCol, 0.003);

      projectInto(0, floorY, bounds.max[2] + 0.02, ptA);
      projectInto(0, topY, bounds.max[2] + 0.02, ptB);
      this.drawScreenLine(pixels, w, h, ptA[0], ptA[1], ptB[0], ptB[1], 0x9970c8ff);
    }

    // Height Reference Pole (character left side -X outer offset so stature is readable)
    if (options.showHeightRuler) {
      const floorY = bounds.min[1];
      const topY = bounds.max[1];
      const poleX = Math.min(-0.56, bounds.min[0] - 0.18);
      const rulerColor = 0xcc7896b8;
      projectInto(poleX, floorY, 0, ptA);
      projectInto(poleX, topY, 0, ptB);
      this.drawLine(pixels, zb, w, h, ptA[0], ptA[1], ptA[2], ptB[0], ptB[1], ptB[2], rulerColor, 0.004);

      const ticks = [0, 0.5, 1.0, 1.5, topY];
      for (const ty of ticks) {
        if (ty > topY + 0.02) continue;
        projectInto(poleX - 0.03, ty, 0, ptA);
        projectInto(poleX + 0.06, ty, 0, ptB);
        this.drawLine(pixels, zb, w, h, ptA[0], ptA[1], ptA[2], ptB[0], ptB[1], ptB[2], 0xff9ec4e2, 0.004);
      }
      // Crown height horizontal guide line to head top
      projectInto(poleX, topY, 0, ptA);
      projectInto(0, topY, 0, ptB);
      this.drawLine(pixels, zb, w, h, ptA[0], ptA[1], ptA[2], ptB[0], ptB[1], ptB[2], 0x887896b8, 0.004);
    }

    // Three-point view-space studio lights
    const keyL = [-0.52, 0.58, 0.63];
    const fillL = [0.68, -0.18, 0.42];
    const fillLen = Math.hypot(fillL[0], fillL[1], fillL[2]);
    fillL[0] /= fillLen;
    fillL[1] /= fillLen;
    fillL[2] /= fillLen;

    const getVertexColor = (vIdx: number): [number, number, number] => {
      if (options.useVertexColorsDirectly && col && vIdx * 3 + 2 < col.length) {
        return [col[vIdx * 3], col[vIdx * 3 + 1], col[vIdx * 3 + 2]];
      }
      if (colorMode === 'clay') {
        return [0.56, 0.49, 0.42];
      }
      if (colorMode === 'region' && regIds && vIdx < regIds.length) {
        const reg = regIds[vIdx];
        return ANATOMICAL_REGION_COLORS[reg] ?? [0.65, 0.65, 0.65];
      }
      if (colorMode === 'curvature' && curvScores && vIdx < curvScores.length) {
        return curvatureToLinearRgb(curvScores[vIdx]);
      }
      if (colorMode === 'skin' && skinColors && vIdx * 3 + 2 < skinColors.length) {
        return [skinColors[vIdx * 3], skinColors[vIdx * 3 + 1], skinColors[vIdx * 3 + 2]];
      }
      return col
        ? [col[vIdx * 3], col[vIdx * 3 + 1], col[vIdx * 3 + 2]]
        : [0.72, 0.56, 0.44];
    };

    const px = this.projX;
    const py = this.projY;
    const pz = this.projZ;
    const vn = this.viewNormals;
    let drawnTriangles = 0;

    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t];
      const i1 = idx[t + 1];
      const i2 = idx[t + 2];

      const x0 = px[i0], y0 = py[i0], z0 = pz[i0];
      const x1 = px[i1], y1 = py[i1], z1 = pz[i1];
      const x2 = px[i2], y2 = py[i2], z2 = pz[i2];

      const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      if (area >= 0) continue;
      drawnTriangles++;

      let minX = Math.floor(Math.min(x0, x1, x2));
      let maxX = Math.ceil(Math.max(x0, x1, x2));
      let minY = Math.floor(Math.min(y0, y1, y2));
      let maxY = Math.ceil(Math.max(y0, y1, y2));
      if (minX < 0) minX = 0;
      if (maxX >= w) maxX = w - 1;
      if (minY < 0) minY = 0;
      if (maxY >= h) maxY = h - 1;
      if (minX > maxX || minY > maxY) continue;

      const invArea = 1 / area;
      const [r0, g0, b0] = getVertexColor(i0);
      const [r1, g1, b1] = getVertexColor(i1);
      const [r2, g2, b2] = getVertexColor(i2);

      const n0x = vn[i0 * 3], n0y = vn[i0 * 3 + 1], n0z = vn[i0 * 3 + 2];
      const n1x = vn[i1 * 3], n1y = vn[i1 * 3 + 1], n1z = vn[i1 * 3 + 2];
      const n2x = vn[i2 * 3], n2y = vn[i2 * 3 + 1], n2z = vn[i2 * 3 + 2];

      for (let y = minY; y <= maxY; y++) {
        const sy = y + 0.5;
        const row = y * w;
        for (let x = minX; x <= maxX; x++) {
          const sx = x + 0.5;
          const w0 = ((x2 - x1) * (sy - y1) - (y2 - y1) * (sx - x1)) * invArea;
          const w1 = ((x0 - x2) * (sy - y2) - (y0 - y2) * (sx - x2)) * invArea;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-5 || w1 < -1e-5 || w2 < -1e-5) continue;

          const z = w0 * z0 + w1 * z1 + w2 * z2;
          const cell = row + x;
          if (z <= zb[cell]) continue;
          zb[cell] = z;

          let cr = w0 * r0 + w1 * r1 + w2 * r2;
          let cg = w0 * g0 + w1 * g1 + w2 * g2;
          let cb = w0 * b0 + w1 * b1 + w2 * b2;

          if (options.shaded) {
            let nx = w0 * n0x + w1 * n1x + w2 * n2x;
            let ny = w0 * n0y + w1 * n1y + w2 * n2y;
            let nz = w0 * n0z + w1 * n1z + w2 * n2z;
            const nl = Math.hypot(nx, ny, nz) || 1;
            nx /= nl;
            ny /= nl;
            nz /= nl;

            const ndlKey = Math.max(0, nx * keyL[0] + ny * keyL[1] + nz * keyL[2]);
            const ndlFill = Math.max(0, nx * fillL[0] + ny * fillL[1] + nz * fillL[2]);
            const rim = Math.pow(Math.max(0, 1 - Math.abs(nz)), 2.6) * (0.35 + 0.65 * Math.max(0, ny * 0.5 + 0.5));
            const specPow = colorMode === 'clay' ? 24 : 18;
            const specGain = colorMode === 'clay' ? 0.10 : 0.14;
            const spec = Math.pow(Math.max(0, nz * 0.72 + ny * 0.5 + nx * -0.45), specPow) * specGain;

            const lightR = 0.24 + ndlKey * 0.88 + ndlFill * 0.22 + rim * 0.34 + spec;
            const lightG = 0.24 + ndlKey * 0.83 + ndlFill * 0.26 + rim * 0.30 + spec;
            const lightB = 0.26 + ndlKey * 0.75 + ndlFill * 0.33 + rim * 0.24 + spec;

            cr *= lightR;
            cg *= lightG;
            cb *= lightB;
          }

          const sr = linearToSrgbByte(cr);
          const sg = linearToSrgbByte(cg);
          const sblue = linearToSrgbByte(cb);
          pixels[cell] = 0xff000000 | (sblue << 16) | (sg << 8) | sr;
        }
      }
    }

    if (options.wireframe) {
      const wireColor = options.shaded ? 0xaa141619 : 0xff8cb6d4;
      for (let t = 0; t < idx.length; t += 3) {
        const i0 = idx[t];
        const i1 = idx[t + 1];
        const i2 = idx[t + 2];
        const area =
          (px[i1] - px[i0]) * (py[i2] - py[i0]) -
          (py[i1] - py[i0]) * (px[i2] - px[i0]);
        if (area >= 0) continue;

        this.drawLine(pixels, zb, w, h, px[i0], py[i0], pz[i0], px[i1], py[i1], pz[i1], wireColor, 0.003);
        this.drawLine(pixels, zb, w, h, px[i1], py[i1], pz[i1], px[i2], py[i2], pz[i2], wireColor, 0.003);
        this.drawLine(pixels, zb, w, h, px[i2], py[i2], pz[i2], px[i0], py[i0], pz[i0], wireColor, 0.003);
      }
    }

    // X-ray Anatomical Joint Landmark & Parent-Bone Overlay (always visible over geometry when toggled)
    if (options.showJoints && options.landmarks && options.landmarks.length > 0) {
      const byId = new Map<string, AnatomicalLandmark>(
        options.landmarks.map((l) => [l.id, l])
      );
      for (const lm of options.landmarks) {
        if (lm.parentId) {
          const parent = byId.get(lm.parentId);
          if (parent) {
            projectInto(parent.position[0], parent.position[1], parent.position[2], ptA);
            projectInto(lm.position[0], lm.position[1], lm.position[2], ptB);
            this.drawScreenLine(pixels, w, h, ptA[0], ptA[1], ptB[0], ptB[1], 0xee70d6ff);
          }
        }
      }
      for (const lm of options.landmarks) {
        projectInto(lm.position[0], lm.position[1], lm.position[2], ptA);
        const dotColor =
          lm.side === 'left'
            ? 0xff5ce69d
            : lm.side === 'right'
            ? 0xff7096f5
            : 0xff70c8ff;
        this.drawJointMarker(pixels, w, h, ptA[0], ptA[1], lm.id === 'root' ? 4 : 3, dotColor);
      }
    }

    if (ctx) {
      ctx.putImageData(img, 0, 0);
    }

    let foregroundPixels = 0;
    for (let i = 0; i < zb.length; i++) {
      if (zb[i] > -Infinity) foregroundPixels++;
    }

    const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      renderMs: Math.max(0, endMs - startMs),
      drawnTriangles,
      foregroundPixels,
    };
  }

  private drawScreenLine(
    pixels: Uint32Array,
    w: number,
    h: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    abgr: number
  ): void {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    if (steps > 4000) return;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const ix = Math.floor(x0 + (x1 - x0) * t);
      const iy = Math.floor(y0 + (y1 - y0) * t);
      if (ix >= 0 && iy >= 0 && ix < w && iy < h) {
        pixels[iy * w + ix] = abgr;
      }
    }
  }

  private drawJointMarker(
    pixels: Uint32Array,
    w: number,
    h: number,
    cx: number,
    cy: number,
    r: number,
    abgr: number
  ): void {
    const xMin = Math.max(0, Math.floor(cx - r));
    const xMax = Math.min(w - 1, Math.ceil(cx + r));
    const yMin = Math.max(0, Math.floor(cy - r));
    const yMax = Math.min(h - 1, Math.ceil(cy + r));
    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        const d = Math.abs(x - cx) + Math.abs(y - cy);
        if (d <= r) {
          pixels[y * w + x] = d === r ? 0xff0d0e11 : abgr;
        }
      }
    }
  }

  private drawLine(
    pixels: Uint32Array,
    zb: Float32Array,
    w: number,
    h: number,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    abgr: number,
    eps: number
  ): void {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    if (steps > 4000) return;

    const sa = (abgr >>> 24) / 255;
    const sb = (abgr >>> 16) & 255;
    const sg = (abgr >>> 8) & 255;
    const sr = abgr & 255;
    const ia = 1 - sa;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const ix = Math.floor(x0 + (x1 - x0) * t);
      const iy = Math.floor(y0 + (y1 - y0) * t);
      if (ix < 0 || iy < 0 || ix >= w || iy >= h) continue;
      const cell = iy * w + ix;
      const z = z0 + (z1 - z0) * t;
      if (z < zb[cell] - eps) continue;

      if (sa >= 0.99) {
        pixels[cell] = abgr;
      } else {
        const dst = pixels[cell];
        const dr = dst & 255;
        const dg = (dst >>> 8) & 255;
        const db = (dst >>> 16) & 255;
        const nr = (sr * sa + dr * ia) | 0;
        const ng = (sg * sa + dg * ia) | 0;
        const nb = (sb * sa + db * ia) | 0;
        pixels[cell] = 0xff000000 | (nb << 16) | (ng << 8) | nr;
      }
    }
  }
}
