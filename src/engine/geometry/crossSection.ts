import { bell, clamp, mix, smoothstep, TAU, Vec3 } from './math';

export interface CrossSectionVertex {
  position: Vec3;
  u: number; // circumference parameter [0, 1)
}

export interface CrossSectionRing {
  y: number;
  v: number; // vertical profile parameter [0, 1]
  vertices: CrossSectionVertex[];
  center: Vec3;
}

export interface EllipticalCrossSectionOptions {
  y: number;
  v?: number;
  rx: number;
  rz: number;
  segments: number;
  centerX?: number;
  centerZ?: number;
  superellipsePower?: number;
}

export interface AnatomicalCrossSectionOptions {
  y: number;
  v: number;
  halfWidth: number;
  frontDepth: number;
  backDepth: number;
  centerZ?: number;
  segments: number;
  superellipsePower?: number;
  spineFurrowDepth?: number;
  sternumContourDepth?: number;
  pectoralLift?: number;
  flankFlatten?: number;
}

export interface TorsoProfileSlice {
  v: number;                 // 0 (pelvis bottom) .. 1 (neck top)
  y: number;                 // height in metres
  halfWidth: number;         // half X radius
  frontDepth: number;        // +Z half-depth
  backDepth: number;         // -Z half-depth
  centerZ: number;           // Z center shift (S-curve spine posture)
  superellipsePower: number; // 2 = smooth ellipse, >2 = squarer ribs/shoulders
  spineFurrow: number;       // rear center lumbar/thoracic indentation
  sternumContour: number;    // front chest cleft & pectoral shaping
  pectoralLift: number;      // +Z pectoral projection on each side
  flankFlatten: number;      // subtle lateral ribcage sculpting
}

/**
 * Generates an elliptical (or superelliptical) horizontal cross-section ring at height y.
 * Angle 0 starts at +Z (front) and proceeds CCW around +Y (+Z -> +X -> -Z -> -X).
 */
export function createEllipticalCrossSection(
  options: EllipticalCrossSectionOptions
): CrossSectionRing {
  const segments = Math.max(3, Math.floor(options.segments));
  const rx = Math.max(1e-5, options.rx);
  const rz = Math.max(1e-5, options.rz);
  const cx = options.centerX ?? 0;
  const cz = options.centerZ ?? 0;
  const p = clamp(options.superellipsePower ?? 2, 1.2, 6.0);
  const exp = 2 / p;

  const vertices: CrossSectionVertex[] = [];
  for (let i = 0; i < segments; i++) {
    const u = i / segments;
    const theta = u * TAU;
    const s = Math.sin(theta);
    const c = Math.cos(theta);
    const sx = Math.sign(s) * Math.pow(Math.abs(s), exp);
    const czTerm = Math.sign(c) * Math.pow(Math.abs(c), exp);

    vertices.push({
      position: {
        x: cx + sx * rx,
        y: options.y,
        z: cz + czTerm * rz,
      },
      u,
    });
  }

  return {
    y: options.y,
    v: options.v ?? 0,
    vertices,
    center: { x: cx, y: options.y, z: cz },
  };
}

/**
 * Generates an anatomically contoured horizontal cross-section with separate
 * anterior (+Z) and posterior (-Z) depth profiles plus spinal furrow and
 * pectoral/sternum modulation.
 */
export function createAnatomicalCrossSection(
  options: AnatomicalCrossSectionOptions
): CrossSectionRing {
  const segments = Math.max(3, Math.floor(options.segments));
  const halfWidth = Math.max(1e-5, options.halfWidth);
  const frontDepth = Math.max(1e-5, options.frontDepth);
  const backDepth = Math.max(1e-5, options.backDepth);
  const centerZ = options.centerZ ?? 0;
  const p = clamp(options.superellipsePower ?? 2, 1.2, 6.0);
  const exp = 2 / p;

  const spineFurrow = options.spineFurrowDepth ?? 0;
  const sternumContour = options.sternumContourDepth ?? 0;
  const pectoralLift = options.pectoralLift ?? 0;
  const flankFlatten = options.flankFlatten ?? 0;

  const vertices: CrossSectionVertex[] = [];
  for (let i = 0; i < segments; i++) {
    const u = i / segments;
    const theta = u * TAU;
    const s = Math.sin(theta);
    const c = Math.cos(theta);

    const sx = Math.sign(s) * Math.pow(Math.abs(s), exp);
    const czBase = Math.sign(c) * Math.pow(Math.abs(c), exp);

    const lateralNorm = Math.abs(sx);
    // Subtle lateral rib/waist taper modulation
    const xMod = 1 - flankFlatten * bell((c - 0.0) / 0.45) * smoothstep(0.65, 1.0, lateralNorm);
    const x = sx * halfWidth * xMod;

    // Select anterior vs posterior depth smoothly across c = 0
    const frontFactor = smoothstep(-0.18, 0.18, c);
    let depth = mix(backDepth, frontDepth, frontFactor);

    if (c < 0 && spineFurrow > 0) {
      // Soft spinal furrow down the back midline (s ~ 0, c < 0)
      const backWeight = smoothstep(-0.25, -0.85, c);
      depth = Math.max(1e-5, depth - spineFurrow * backWeight * bell(s / 0.24));
    }

    if (c > 0) {
      const frontWeight = smoothstep(0.2, 0.8, c);
      if (sternumContour > 0) {
        depth = Math.max(1e-5, depth - sternumContour * frontWeight * bell(s / 0.18));
      }
      if (pectoralLift > 0) {
        const lobe = bell((Math.abs(s) - 0.46) / 0.28);
        depth += pectoralLift * frontWeight * lobe;
      }
    }

    const z = centerZ + czBase * depth;

    vertices.push({
      position: { x, y: options.y, z },
      u,
    });
  }

  return {
    y: options.y,
    v: options.v,
    vertices,
    center: { x: 0, y: options.y, z: centerZ },
  };
}

/**
 * Smoothly interpolates between two matching cross-section rings.
 */
export function interpolateCrossSections(
  a: CrossSectionRing,
  b: CrossSectionRing,
  t: number
): CrossSectionRing {
  const k = clamp(t, 0, 1);
  if (a.vertices.length !== b.vertices.length) {
    throw new Error(
      `Cannot interpolate cross-sections with different vertex counts (${a.vertices.length} vs ${b.vertices.length})`
    );
  }

  const vertices: CrossSectionVertex[] = a.vertices.map((va, idx) => {
    const vb = b.vertices[idx];
    return {
      position: {
        x: mix(va.position.x, vb.position.x, k),
        y: mix(va.position.y, vb.position.y, k),
        z: mix(va.position.z, vb.position.z, k),
      },
      u: va.u,
    };
  });

  return {
    y: mix(a.y, b.y, k),
    v: mix(a.v, b.v, k),
    vertices,
    center: {
      x: mix(a.center.x, b.center.x, k),
      y: mix(a.center.y, b.center.y, k),
      z: mix(a.center.z, b.center.z, k),
    },
  };
}
