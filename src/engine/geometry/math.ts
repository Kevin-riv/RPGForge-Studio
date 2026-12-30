/**
 * Deterministic math, spline interpolation, and PRNG utilities for the
 * experimental procedural mesh generation engine.
 *
 * Spline / Hermite table and Lehmer PRNG techniques informed by Anime Pilot
 * (MIT License, Copyright (c) 2026 Andrew DiZenzo), re-implemented without
 * external runtime dependencies.
 */

export const TAU = Math.PI * 2;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function addVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scaleVec3(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function lengthVec3(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12 || !Number.isFinite(len)) {
    return { x: 0, y: 1, z: 0 };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  if (Math.abs(span) < 1e-12) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

export function bell(t: number): number {
  return Math.exp(-t * t);
}

/**
 * Evaluates a Catmull-Rom spline across 3D control points at parameter t in [0, 1].
 */
export function catmullRom(points: readonly Vec3[], t: number, closed = false): Vec3 {
  if (points.length === 0) return { x: 0, y: 0, z: 0 };
  if (points.length === 1) return { ...points[0] };

  const n = points.length;
  const spans = closed ? n : n - 1;
  const x = clamp(t, 0, 0.999999) * spans;
  const i = Math.floor(x);
  const f = x - i;
  const f2 = f * f;
  const f3 = f2 * f;

  const at = (k: number): Vec3 =>
    closed ? points[((k % n) + n) % n] : points[clamp(k, 0, n - 1)];

  const a = at(i - 1);
  const b = at(i);
  const c = at(i + 1);
  const d = at(i + 2);

  const wa = -0.5 * f3 + f2 - 0.5 * f;
  const wb = 1.5 * f3 - 2.5 * f2 + 1;
  const wc = -1.5 * f3 + 2 * f2 + 0.5 * f;
  const wd = 0.5 * f3 - 0.5 * f2;

  return {
    x: a.x * wa + b.x * wb + c.x * wc + d.x * wd,
    y: a.y * wa + b.y * wb + c.y * wc + d.y * wd,
    z: a.z * wa + b.z * wb + c.z * wc + d.z * wd,
  };
}

/**
 * Evaluates a piecewise-cubic Hermite spline through sorted [position, ...values] rows.
 */
export function hermiteTable(
  rows: readonly (readonly number[])[],
  x: number,
  column = 1
): number {
  const n = rows.length;
  if (n === 0) return 0;
  if (n === 1 || x <= rows[0][0]) return rows[0][column];
  if (x >= rows[n - 1][0]) return rows[n - 1][column];

  let i = 0;
  while (i < n - 2 && x > rows[i + 1][0]) {
    i++;
  }

  const slope = (k: number): number => {
    const a = Math.max(0, k - 1);
    const b = Math.min(n - 1, k + 1);
    const dx = Math.max(1e-9, rows[b][0] - rows[a][0]);
    return (rows[b][column] - rows[a][column]) / dx;
  };

  const h = Math.max(1e-9, rows[i + 1][0] - rows[i][0]);
  const t = clamp((x - rows[i][0]) / h, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;

  return (
    rows[i][column] * (2 * t3 - 3 * t2 + 1) +
    slope(i) * h * (t3 - 2 * t2 + t) +
    rows[i + 1][column] * (3 * t2 - 2 * t3) +
    slope(i + 1) * h * (t3 - t2)
  );
}

/**
 * Fritsch–Carlson monotone cubic Hermite interpolator.
 * Prevents artificial overshoot/ringing on anatomical curves (waist, hips, ribcage, limbs).
 */
export function buildMonotoneSpline(
  xs: readonly number[],
  ys: readonly number[]
): (x: number) => number {
  const n = xs.length;
  if (n === 0 || xs.length !== ys.length) {
    throw new Error('buildMonotoneSpline requires equal non-empty xs and ys arrays.');
  }
  if (n === 1) {
    return () => ys[0];
  }
  if (n === 2) {
    const dx = xs[1] - xs[0];
    return (x: number) => {
      if (x <= xs[0]) return ys[0];
      if (x >= xs[1]) return ys[1];
      const t = Math.abs(dx) < 1e-12 ? 0 : (x - xs[0]) / dx;
      return ys[0] + (ys[1] - ys[0]) * t;
    };
  }

  const d = new Float64Array(n - 1);
  const m = new Float64Array(n);
  for (let i = 0; i < n - 1; i++) {
    const dx = xs[i + 1] - xs[i];
    if (dx <= 1e-12) {
      throw new Error(`buildMonotoneSpline requires strictly increasing xs (index ${i}).`);
    }
    d[i] = (ys[i + 1] - ys[i]) / dx;
  }
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) * 0.5;
  }
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = Math.hypot(a, b);
    if (h > 3) {
      const s = 3 / h;
      m[i] = s * a * d[i];
      m[i + 1] = s * b * d[i];
    }
  }

  return (x: number): number => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * m[i + 1]
    );
  };
}

/**
 * Smooth positive floor clamping (`minVal + softplus(x - minVal)`).
 * Guarantees continuous non-intersecting cleavage or gap constraints without sharp creases.
 */
export function softMinClamp(x: number, minVal: number, sharpness = 80): number {
  const ex = x - minVal;
  if (ex > 20 / sharpness) return x;
  if (ex < -20 / sharpness) return minVal;
  return minVal + Math.log(1 + Math.exp(sharpness * ex)) / sharpness;
}


/**
 * Deterministic seeded PRNG (Lehmer LCG, Park-Miller) for reproducible mesh variation.
 */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    const normalized = Math.floor(Math.abs(seed)) % 2147483647;
    this.state = normalized <= 0 ? 1 : normalized;
  }

  next(): number {
    this.state = (this.state * 16807) % 2147483647;
    return (this.state - 1) / 2147483646;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  signed(): number {
    return this.next() * 2 - 1;
  }
}

export function hexToLinearRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.7, 0.55, 0.43];
  const srgb = [0, 2, 4].map((offset) => {
    const byte = parseInt(clean.slice(offset, offset + 2), 16);
    const c = Number.isFinite(byte) ? byte / 255 : 0.5;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return [srgb[0], srgb[1], srgb[2]];
}
