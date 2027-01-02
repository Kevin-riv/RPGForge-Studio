import * as THREE from 'three';
import { AnatomicalLandmark } from '../../types';
import { HairPhysicsParams } from '../quadAnatomy/params';
import { HairMotionProfile, WardrobePieceResult } from './hairGenerator';

interface CollisionSphere {
  cx: number;
  cy: number;
  cz: number;
  r: number;
}

/**
 * Lightweight, allocation-free damped spring secondary motion controller for
 * solid sculpted hair meshes.
 *
 * Keeps scalp/roots pinned firmly while free-hanging tips (below skull midline /
 * higher UV-v along strand) react smoothly to head acceleration, gravity, and
 * animation sway, pushed cleanly outside head, neck, shoulder, and chest capsules.
 */
export class HairPhysicsController {
  private readonly restPositions: Float32Array;
  private readonly freeWeights: Float32Array;
  private readonly offset: Float32Array;
  private readonly velocity: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colliders: CollisionSphere[] = [];
  private readonly prevHeadPos = new THREE.Vector3();
  private readonly prevHeadQuat = new THREE.Quaternion();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpHeadVel = new THREE.Vector3();
  private readonly tmpInvQuat = new THREE.Quaternion();
  private readonly tmpDeltaQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly vCount: number;
  private readonly profileStiffMul: number;
  private readonly profileDampMul: number;
  private readonly profileSwayMul: number;
  private initialized = false;
  private timeAccum = 0;

  constructor(
    piece: WardrobePieceResult,
    posAttr: THREE.BufferAttribute,
    landmarks: readonly AnatomicalLandmark[]
  ) {
    this.posAttr = posAttr;
    this.restPositions = new Float32Array(piece.mesh.positions);
    this.vCount = this.restPositions.length / 3;
    this.freeWeights = new Float32Array(this.vCount);
    this.offset = new Float32Array(this.vCount * 3);
    this.velocity = new Float32Array(this.vCount * 3);

    const headLm = landmarks.find((l) => l.id === 'head');
    const neckLm = landmarks.find((l) => l.id === 'neck');
    const chestLm = landmarks.find((l) => l.id === 'chest');
    const shL = landmarks.find((l) => l.id === 'shoulder_L');
    const shR = landmarks.find((l) => l.id === 'shoulder_R');

    const headY = headLm?.position[1] ?? 1.62;
    const headZ = headLm?.position[2] ?? 0.01;
    const neckY = neckLm?.position[1] ?? headY - 0.12;
    const chestY = chestLm?.position[1] ?? neckY - 0.18;
    const chestZ = chestLm?.position[2] ?? 0.0;

    // Build simple smooth collision proxies around head, neck, shoulders & upper back
    this.colliders.push({ cx: 0, cy: headY + 0.025, cz: headZ, r: 0.092 });
    this.colliders.push({ cx: 0, cy: neckY + 0.02, cz: headZ - 0.008, r: 0.062 });
    this.colliders.push({ cx: 0, cy: chestY + 0.03, cz: chestZ - 0.015, r: 0.118 });
    if (shL) this.colliders.push({ cx: shL.position[0] * 0.78, cy: shL.position[1], cz: shL.position[2], r: 0.068 });
    if (shR) this.colliders.push({ cx: shR.position[0] * 0.78, cy: shR.position[1], cz: shR.position[2], r: 0.068 });

    const uvs = piece.mesh.uvs;
    const skinWeights = piece.skinWeights;
    const profile: HairMotionProfile =
      piece.motionProfile ??
      (piece.id.includes('long-flowing') || piece.id.includes('wavy-mermaid') || piece.id.includes('hime')
        ? 'long'
        : piece.id.includes('twintail') || piece.id.includes('drill')
        ? 'twin'
        : piece.id.includes('ponytail') || piece.id.includes('topknot')
        ? 'tail'
        : piece.id.includes('braid') || piece.id.includes('dread')
        ? 'braid'
        : piece.id.includes('bob') || piece.id.includes('wolf') || piece.id.includes('shag') || piece.id.includes('mullet') || piece.id.includes('curtain')
        ? 'bob'
        : piece.id.includes('afro')
        ? 'curly'
        : 'short');

    // Per-cut motion profile tuning (mirrors Mazat's per-cut motion profile)
    if (profile === 'twin') {
      this.profileStiffMul = 0.72;
      this.profileDampMul = 0.76;
      this.profileSwayMul = 1.25;
    } else if (profile === 'tail') {
      this.profileStiffMul = 0.80;
      this.profileDampMul = 0.82;
      this.profileSwayMul = 1.18;
    } else if (profile === 'long') {
      this.profileStiffMul = 0.84;
      this.profileDampMul = 0.88;
      this.profileSwayMul = 1.10;
    } else if (profile === 'braid') {
      this.profileStiffMul = 1.15;
      this.profileDampMul = 1.05;
      this.profileSwayMul = 0.92;
    } else if (profile === 'bob') {
      this.profileStiffMul = 1.05;
      this.profileDampMul = 1.02;
      this.profileSwayMul = 0.85;
    } else if (profile === 'curly') {
      this.profileStiffMul = 1.28;
      this.profileDampMul = 1.12;
      this.profileSwayMul = 0.42;
    } else if (profile === 'rigid') {
      this.profileStiffMul = 1.5;
      this.profileDampMul = 1.3;
      this.profileSwayMul = 0.0;
    } else {
      this.profileStiffMul = 1.18;
      this.profileDampMul = 1.08;
      this.profileSwayMul = 0.55;
    }

    const isFreeHanging =
      profile === 'long' ||
      profile === 'tail' ||
      profile === 'twin' ||
      profile === 'braid' ||
      profile === 'bob';

    for (let i = 0; i < this.vCount; i++) {
      const y = this.restPositions[i * 3 + 1];
      const z = this.restPositions[i * 3 + 2];
      const vUv = uvs && uvs.length >= (i + 1) * 2 ? uvs[i * 2 + 1] : 0;
      const hangingSkin = 1 - Math.min(1, skinWeights[i * 4] ?? 1);
      const drop = Math.max(0, headY + 0.01 - y);

      let w = 0;
      if (profile === 'rigid') {
        w = 0;
      } else if (isFreeHanging) {
        const yFactor = Math.min(1, Math.max(0, drop / 0.28));
        const backBias = z < headZ - 0.035 || profile === 'twin' ? 1.0 : 0.48;
        w = Math.min(
          1,
          Math.max(hangingSkin * 1.15, yFactor * backBias) * Math.min(1, 0.25 + vUv * 0.95)
        );
      } else if (profile === 'curly') {
        w = Math.min(0.28, Math.max(0, (y - (headY - 0.02)) / 0.16) * 0.28);
      } else {
        // Short cuts: subtle forelock/tip flutter only
        w = Math.min(
          0.26,
          Math.max(0, (vUv - 0.60) * 0.72) * Math.min(1, Math.max(0, (headY + 0.15 - y) / 0.12))
        );
      }
      if (y > headY + 0.095 && hangingSkin < 0.05 && profile !== 'curly') {
        w = 0;
      }
      this.freeWeights[i] = w;
    }
  }

  get hasActiveMotion(): boolean {
    for (let i = 0; i < this.vCount; i++) {
      if (this.freeWeights[i] > 0.01) return true;
    }
    return false;
  }

  reset(): void {
    this.offset.fill(0);
    this.velocity.fill(0);
    const arr = this.posAttr.array as Float32Array;
    arr.set(this.restPositions);
    this.posAttr.needsUpdate = true;
    this.initialized = false;
  }

  step(
    rawDt: number,
    headWorldPos: THREE.Vector3,
    headWorldQuat: THREE.Quaternion,
    params: HairPhysicsParams
  ): void {
    if (!params.enabled) {
      if (this.initialized) this.reset();
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.timeAccum += dt;

    if (!this.initialized) {
      this.prevHeadPos.copy(headWorldPos);
      this.prevHeadQuat.copy(headWorldQuat);
      this.initialized = true;
    }

    // Derive gentle inertial head impulse in world space
    this.tmpHeadVel
      .copy(headWorldPos)
      .sub(this.prevHeadPos)
      .divideScalar(dt);
    // Clamp extreme jumps during clip transitions
    const velMag = this.tmpHeadVel.length();
    if (velMag > 3.5) this.tmpHeadVel.multiplyScalar(3.5 / velMag);

    // Derive rotational sway from head quaternion delta
    this.tmpInvQuat.copy(this.prevHeadQuat).invert();
    this.tmpDeltaQuat.copy(headWorldQuat).multiply(this.tmpInvQuat);
    this.tmpEuler.setFromQuaternion(this.tmpDeltaQuat);
    const yawImp = Math.max(-2.5, Math.min(2.5, this.tmpEuler.y / dt));
    const pitchImp = Math.max(-2.5, Math.min(2.5, this.tmpEuler.x / dt));

    this.prevHeadPos.copy(headWorldPos);
    this.prevHeadQuat.copy(headWorldQuat);

    // Very subtle ambient breeze sway so live preview reads alive without jitter
    const breezeX = Math.sin(this.timeAccum * 1.45) * 0.012 + Math.sin(this.timeAccum * 2.8) * 0.004;
    const breezeZ = Math.cos(this.timeAccum * 1.15) * 0.010;

    // Spring parameters scaled by per-cut motion profile
    const stiffness = (18 + params.stiffness * 72) * this.profileStiffMul;
    const damping = (3.2 + params.damping * 11.5) * this.profileDampMul;
    const dampMul = Math.exp(-damping * dt);
    const maxDisp = 0.058 * Math.max(0.5, this.profileSwayMul);
    const gravPull = Math.max(0, Math.min(1, params.gravity ?? 0.35)) * 0.95;

    const outArr = this.posAttr.array as Float32Array;
    const cols = this.colliders;
    const colCount = cols.length;

    for (let i = 0; i < this.vCount; i++) {
      const w = this.freeWeights[i];
      if (w <= 0.005) continue;

      const o = i * 3;
      const rx = this.restPositions[o];
      const ry = this.restPositions[o + 1];
      const rz = this.restPositions[o + 2];

      let ox = this.offset[o];
      let oy = this.offset[o + 1];
      let oz = this.offset[o + 2];

      let vx = this.velocity[o];
      let vy = this.velocity[o + 1];
      let vz = this.velocity[o + 2];

      // Inertial impulse opposite to head motion + subtle breeze + user-controlled gravity sag
      const fx = (-stiffness * ox) + ((-this.tmpHeadVel.x * 0.9 - yawImp * 0.14) * this.profileSwayMul + breezeX * stiffness) * w;
      const fy = (-stiffness * oy) + (-this.tmpHeadVel.y * 0.5 * this.profileSwayMul - gravPull) * w;
      const fz = (-stiffness * oz) + ((-this.tmpHeadVel.z * 0.9 + pitchImp * 0.12) * this.profileSwayMul + breezeZ * stiffness) * w;

      vx = (vx + fx * dt) * dampMul;
      vy = (vy + fy * dt) * dampMul;
      vz = (vz + fz * dt) * dampMul;

      ox += vx * dt;
      oy += vy * dt;
      oz += vz * dt;

      // Bound maximum displacement cleanly to prevent divergence
      const dLen = Math.hypot(ox, oy, oz);
      if (dLen > maxDisp) {
        const s = maxDisp / dLen;
        ox *= s;
        oy *= s;
        oz *= s;
        vx *= 0.4;
        vy *= 0.4;
        vz *= 0.4;
      }

      let px = rx + ox;
      let py = ry + oy;
      let pz = rz + oz;

      // Smooth capsule/sphere collision push-out against head, neck, shoulders & chest
      // Clamp effective radius to rest-pose distance so tight temple locks never pop outward
      for (let c = 0; c < colCount; c++) {
        const s = cols[c];
        const rdx = rx - s.cx;
        const rdy = ry - s.cy;
        const rdz = rz - s.cz;
        const restDist = Math.hypot(rdx, rdy, rdz);
        const effR = restDist < s.r ? Math.max(0.01, restDist - 0.0005) : s.r;

        const dx = px - s.cx;
        const dy = py - s.cy;
        const dz = pz - s.cz;
        const dist2 = dx * dx + dy * dy + dz * dz;
        if (dist2 < effR * effR && dist2 > 1e-8) {
          const dist = Math.sqrt(dist2);
          const push = (effR - dist) / dist;
          px += dx * push;
          py += dy * push;
          pz += dz * push;
        }
      }

      ox = px - rx;
      oy = py - ry;
      oz = pz - rz;

      this.offset[o] = ox;
      this.offset[o + 1] = oy;
      this.offset[o + 2] = oz;
      this.velocity[o] = vx;
      this.velocity[o + 1] = vy;
      this.velocity[o + 2] = vz;

      outArr[o] = px;
      outArr[o + 1] = py;
      outArr[o + 2] = pz;
    }

    // Silence unused scratch field warning while keeping reusable vector ready
    void this.tmpVec;
    this.posAttr.needsUpdate = true;
  }
}
