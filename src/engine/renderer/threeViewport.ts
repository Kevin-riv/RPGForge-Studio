import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AnatomicalLandmark, MeshData } from '../types';
import {
  ANATOMICAL_REGION_COLORS,
  computeVertexCurvature,
} from '../procedural/sculptFields';
import {
  BONE_INDEX_BY_ID,
  computeHumanoidSkinWeights,
  SkinningData,
} from '../procedural/skinning';
import {
  buildCoreHumanoidAnimationClips,
  buildThreeSkeletonFromLandmarks,
  CoreRpgAnimationName,
} from '../procedural/animations';
import { AssembledWardrobeBundle } from '../procedural/wardrobe/clothingGenerator';
import { HairPhysicsController } from '../procedural/wardrobe/hairPhysics';
import {
  buildEyeAndLashAssembly,
  EyeLashAssembly,
  HeadFrameMetrics,
} from '../procedural/quadAnatomy/faceLab';
import {
  buildProceduralMouthAssembly,
  MouthAssembly,
} from '../procedural/quadAnatomy/mouthAssembly';
import {
  BodyPhysicsParams,
  EarParams,
  FaceLabParams,
  HairPhysicsParams,
} from '../procedural/quadAnatomy/params';
import {
  SoftBodySpringController,
  SoftBodyWeightContext,
} from '../procedural/softBodyPhysics';
import {
  AnatomicalSkinColorOptions,
  DEFAULT_SKIN_PBR_PARAMS,
  ProceduralSkinTextureSet,
  SKIN_MATERIAL_DEFAULTS,
  SKIN_PROFILES,
  SkinPbrParams,
  applySkinLuminosity,
  applyTriplanarSkinShader,
  computeAnatomicalSkinColors,
  createProceduralSkinTextures,
  hexToRgb,
  srgbByteToLinear,
} from './skinLayer';

export type ThreeProjectionMode = 'perspective' | 'orthographic';
export type ThreeColorMode = 'clay' | 'skin' | 'smooth' | 'region' | 'curvature';
export type ThreeComparisonMode = 'single' | 'before-after' | 'sex-split';
export type ThreeFocusRegion =
  | 'full'
  | 'head'
  | 'torso'
  | 'shoulder'
  | 'hip'
  | 'hands'
  | 'feet';

export interface ThreeViewportMeshPayload {
  mesh: MeshData;
  quadWirePositions?: Float32Array;
  landmarks?: AnatomicalLandmark[];
  subTags?: ArrayLike<number>;
  earParams?: EarParams;
  faceFrame?: HeadFrameMetrics;
  wardrobe?: AssembledWardrobeBundle;
  faceLab?: FaceLabParams;
  hairPhysics?: HairPhysicsParams;
  bodyPhysics?: BodyPhysicsParams;
  softBodyContext?: SoftBodyWeightContext;
  skinHex?: string;
  label?: string;
}

export interface ThreeViewportOptions {
  colorMode: ThreeColorMode;
  projection: ThreeProjectionMode;
  showWireframe: boolean;
  showGrid: boolean;
  showHeightRuler: boolean;
  showJoints: boolean;
  showSymmetryGuide: boolean;
  sliceEnabled: boolean;
  sliceHeightRatio: number; // 0.02 .. 0.98
  comparisonMode: ThreeComparisonMode;
  showReferenceMesh: boolean;
  referenceOpacity: number;
  referenceOffsetX: number;
}

export interface ThreeViewportStats {
  isSoftwareGl: boolean;
  renderMs: number;
  sliceCircumferenceCm: number | null;
  referenceLoaded: boolean;
}

// Pre-allocated scratch helpers (zero per-frame GC allocations)
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function buildVertexColorBuffer(
  mesh: MeshData,
  mode: ThreeColorMode,
  curvatureCache: WeakMap<Float32Array, Float32Array>,
  landmarks?: AnatomicalLandmark[],
  skinColorOptions?: AnatomicalSkinColorOptions
): Float32Array {
  const vCount = mesh.positions.length / 3;
  const out = new Float32Array(vCount * 3);

  if (mode === 'clay') {
    const st = skinColorOptions?.subTags;
    for (let i = 0; i < vCount; i++) {
      const isOral = st && i < st.length && st[i] === 24;
      const shade = isOral ? 0.24 : 1.0;
      out[i * 3] = 0.72 * shade;
      out[i * 3 + 1] = 0.67 * shade;
      out[i * 3 + 2] = 0.61 * shade;
    }
    return out;
  }

  if (mode === 'smooth') {
    for (let i = 0; i < vCount; i++) {
      out[i * 3] = 0.80;
      out[i * 3 + 1] = 0.78;
      out[i * 3 + 2] = 0.75;
    }
    return out;
  }

  if (mode === 'skin') {
    return computeAnatomicalSkinColors(mesh, landmarks, curvatureCache, skinColorOptions);
  }

  if (mode === 'region') {
    const regs = mesh.regionIds;
    for (let i = 0; i < vCount; i++) {
      const r = regs ? Math.min(ANATOMICAL_REGION_COLORS.length - 1, regs[i]) : 0;
      const col = ANATOMICAL_REGION_COLORS[r];
      out[i * 3] = col[0];
      out[i * 3 + 1] = col[1];
      out[i * 3 + 2] = col[2];
    }
    return out;
  }

  // Curvature ridge/valley map
  let curv = curvatureCache.get(mesh.positions);
  if (!curv) {
    curv = computeVertexCurvature(mesh.positions, mesh.normals, mesh.indices);
    curvatureCache.set(mesh.positions, curv);
  }
  for (let i = 0; i < vCount; i++) {
    const k = Math.max(-1, Math.min(1, curv[i]));
    if (k < 0) {
      const t = -k;
      out[i * 3] = 0.34 * (1 - t) + 0.08 * t;
      out[i * 3 + 1] = 0.34 * (1 - t) + 0.24 * t;
      out[i * 3 + 2] = 0.36 * (1 - t) + 0.68 * t;
    } else {
      const t = k;
      out[i * 3] = 0.34 * (1 - t) + 0.78 * t;
      out[i * 3 + 1] = 0.34 * (1 - t) + 0.34 * t;
      out[i * 3 + 2] = 0.36 * (1 - t) + 0.14 * t;
    }
  }
  return out;
}

/**
 * Computes approximate horizontal cross-section loop segments & total perimeter length
 * at world plane `y = sliceY`.
 */
function buildSliceRing(
  mesh: MeshData,
  sliceY: number
): { positions: Float32Array; perimeterMetres: number } {
  const segs: number[] = [];
  let perimeter = 0;
  const pos = mesh.positions;
  const idx = mesh.indices;

  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t] * 3;
    const ib = idx[t + 1] * 3;
    const ic = idx[t + 2] * 3;
    const ya = pos[ia + 1];
    const yb = pos[ib + 1];
    const yc = pos[ic + 1];
    const hitPts: [number, number, number][] = [];

    const checkEdge = (p0: number, y0: number, p1: number, y1: number) => {
      if ((y0 < sliceY && y1 >= sliceY) || (y1 < sliceY && y0 >= sliceY)) {
        const denom = y1 - y0;
        if (Math.abs(denom) < 1e-8) return;
        const alpha = (sliceY - y0) / denom;
        hitPts.push([
          pos[p0] + (pos[p1] - pos[p0]) * alpha,
          sliceY,
          pos[p0 + 2] + (pos[p1 + 2] - pos[p0 + 2]) * alpha,
        ]);
      }
    };
    checkEdge(ia, ya, ib, yb);
    checkEdge(ib, yb, ic, yc);
    checkEdge(ic, yc, ia, ya);
    if (hitPts.length >= 2) {
      const a = hitPts[0];
      const b = hitPts[1];
      segs.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      perimeter += Math.hypot(b[0] - a[0], b[2] - a[2]);
    }
  }
  return { positions: new Float32Array(segs), perimeterMetres: perimeter };
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.06,
      size / 2,
      size / 2,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(0,0,0,0.52)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.18)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRulerLabelSprite(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(20, 22, 25, 0.85)';
    ctx.fillRect(4, 6, 152, 36);
    ctx.strokeStyle = 'rgba(178, 150, 112, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 6, 152, 36);
    ctx.fillStyle = '#E0DED9';
    ctx.font = '600 20px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 80, 25);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.24, 0.072, 1);
  return sprite;
}

function disposeObjectTree(root: THREE.Object3D): void {
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedSkels = new Set<THREE.Skeleton>();

  root.traverse((obj) => {
    const asSkinned = obj as THREE.SkinnedMesh;
    if (asSkinned.isSkinnedMesh && asSkinned.skeleton && !disposedSkels.has(asSkinned.skeleton)) {
      disposedSkels.add(asSkinned.skeleton);
      asSkinned.skeleton.dispose();
    }
    const asMesh = obj as THREE.Mesh | THREE.LineSegments | THREE.Sprite;
    if (asMesh.geometry && !disposedGeos.has(asMesh.geometry)) {
      disposedGeos.add(asMesh.geometry);
      asMesh.geometry.dispose();
    }
    if (asMesh.material) {
      const mats = Array.isArray(asMesh.material) ? asMesh.material : [asMesh.material];
      for (const m of mats) {
        if (disposedMats.has(m)) continue;
        disposedMats.add(m);
        const std = m as THREE.MeshStandardMaterial & { map?: THREE.Texture | null };
        if (std.map) std.map.dispose();
        m.dispose();
      }
    }
  });
  root.clear();
}

function attachLiveSkeletonOverlay(
  group: THREE.Group,
  landmarks: AnatomicalLandmark[],
  bones: THREE.Bone[],
  rootBone: THREE.Bone
): void {
  const helper = new THREE.SkeletonHelper(rootBone);
  const helperMat = helper.material as THREE.LineBasicMaterial;
  helperMat.color.setHex(0xe0ded9);
  helperMat.depthTest = false;
  helper.renderOrder = 19;
  group.add(helper);

  const sphereGeo = new THREE.SphereGeometry(0.012, 8, 6);
  const jointMatCenter = new THREE.MeshBasicMaterial({ color: 0xd4b68c, depthTest: false });
  const jointMatL = new THREE.MeshBasicMaterial({ color: 0x729780, depthTest: false });
  const jointMatR = new THREE.MeshBasicMaterial({ color: 0xc26e6e, depthTest: false });

  const sideById = new Map(landmarks.map((lm) => [lm.id, lm.side]));
  for (const bone of bones) {
    const side = sideById.get(bone.name as AnatomicalLandmark['id']) ?? 'center';
    const mat = side === 'left' ? jointMatL : side === 'right' ? jointMatR : jointMatCenter;
    const sp = new THREE.Mesh(sphereGeo, mat);
    sp.renderOrder = 20;
    bone.add(sp);
  }
}

function buildJointOverlay(landmarks: AnatomicalLandmark[]): THREE.Group {
  const group = new THREE.Group();
  const byId = new Map(landmarks.map((lm) => [lm.id, lm]));
  const sphereGeo = new THREE.SphereGeometry(0.013, 10, 8);
  const jointMatCenter = new THREE.MeshBasicMaterial({ color: 0xd4b68c, depthTest: false });
  const jointMatL = new THREE.MeshBasicMaterial({ color: 0x729780, depthTest: false });
  const jointMatR = new THREE.MeshBasicMaterial({ color: 0xc26e6e, depthTest: false });

  const bonePts: number[] = [];
  for (const lm of landmarks) {
    const mat =
      lm.side === 'left' ? jointMatL : lm.side === 'right' ? jointMatR : jointMatCenter;
    const sp = new THREE.Mesh(sphereGeo, mat);
    sp.position.set(lm.position[0], lm.position[1], lm.position[2]);
    sp.renderOrder = 20;
    group.add(sp);
    if (lm.parentId) {
      const parent = byId.get(lm.parentId);
      if (parent) {
        bonePts.push(
          parent.position[0],
          parent.position[1],
          parent.position[2],
          lm.position[0],
          lm.position[1],
          lm.position[2]
        );
      }
    }
  }
  const boneGeo = new THREE.BufferGeometry();
  boneGeo.setAttribute('position', new THREE.Float32BufferAttribute(bonePts, 3));
  const boneMat = new THREE.LineBasicMaterial({ color: 0xe0ded9, depthTest: false });
  const lines = new THREE.LineSegments(boneGeo, boneMat);
  lines.renderOrder = 19;
  group.add(lines);
  return group;
}

/**
 * Modular hardware-accelerated Three.js viewport for RPGForge Character Foundry.
 * Enforces software-WebGL cost scaling, RoomEnvironment PBR lighting, on-demand
 * coalesced rendering, true-quad wireframe overlays, horizontal section slicing,
 * side-by-side comparison modes, isolated reference GLB loading, and strict disposal.
 */
export class ThreeProceduralViewport {
  readonly isSoftwareGl: boolean;
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly perspCamera: THREE.PerspectiveCamera;
  private readonly orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private readonly controls: OrbitControls;
  private readonly resizeObserver: ResizeObserver;
  private readonly clipPlane: THREE.Plane;

  private readonly envTexture: THREE.Texture;
  private readonly gridGroup = new THREE.Group();
  private readonly rulerGroup = new THREE.Group();
  private readonly symmetryMesh: THREE.Mesh;
  private readonly primaryGroup = new THREE.Group();
  private readonly secondaryGroup = new THREE.Group();
  private readonly referenceGroup = new THREE.Group();
  private readonly sliceRingGroup = new THREE.Group();

  private readonly curvatureCache = new WeakMap<Float32Array, Float32Array>();
  private readonly skinWeightCache = new WeakMap<Float32Array, SkinningData>();
  private readonly contactTex: THREE.CanvasTexture;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private skinParams: SkinPbrParams = { ...DEFAULT_SKIN_PBR_PARAMS };
  private skinTextures: ProceduralSkinTextureSet;
  private readonly onStats?: (stats: ThreeViewportStats) => void;

  private currentPrimary: ThreeViewportMeshPayload | null = null;
  private currentSecondary: ThreeViewportMeshPayload | null = null;
  private currentOptions: ThreeViewportOptions;
  private referenceLoaded = false;
  private lastSliceCircCm: number | null = null;

  private primaryRig: {
    skinned: THREE.SkinnedMesh;
    skeleton: THREE.Skeleton;
    mixer: THREE.AnimationMixer;
    clips: THREE.AnimationClip[];
    headBone?: THREE.Bone;
    eyeAssembly?: EyeLashAssembly;
    mouthAssembly?: MouthAssembly;
    hairPhysics?: HairPhysicsController;
    softBodyPhysics?: SoftBodySpringController;
  } | null = null;
  private secondaryRig: {
    skinned: THREE.SkinnedMesh;
    skeleton: THREE.Skeleton;
    mixer: THREE.AnimationMixer;
    clips: THREE.AnimationClip[];
    headBone?: THREE.Bone;
    eyeAssembly?: EyeLashAssembly;
    mouthAssembly?: MouthAssembly;
    hairPhysics?: HairPhysicsController;
    softBodyPhysics?: SoftBodySpringController;
  } | null = null;
  private activeFaceLab: FaceLabParams | null = null;
  private activeHairPhysics: HairPhysicsParams | null = null;
  private activeBodyPhysics: BodyPhysicsParams | null = null;
  private blinkPhase = 0;
  private nextBlinkAt = 3.2;
  private talkPhase = 0;
  private readonly tmpHeadPos = new THREE.Vector3();
  private readonly tmpHeadQuat = new THREE.Quaternion();
  private readonly prefersReducedMotion =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
  private animClipName: CoreRpgAnimationName = 'Rest (A-Pose)';
  private animPlaying = false;
  private animSpeed = 1.0;

  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private disposed = false;
  private autoSpin = false;
  private transitionGoal: {
    pos: THREE.Vector3;
    target: THREE.Vector3;
  } | null = null;
  private lastTickTime = 0;

  constructor(
    container: HTMLElement,
    initialOptions: ThreeViewportOptions,
    onStats?: (stats: ThreeViewportStats) => void
  ) {
    this.container = container;
    this.currentOptions = { ...initialOptions };
    this.onStats = onStats;
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = Math.max(320, container.clientWidth || 640);
    const height = Math.max(300, container.clientHeight || 480);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.localClippingEnabled = true;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x101215);
    this.scene.fog = new THREE.Fog(0x101215, 7, 22);

    // Procedural RoomEnvironment studio reflection map
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    pmrem.dispose();

    // Cameras
    const aspect = width / height;
    this.perspCamera = new THREE.PerspectiveCamera(34, aspect, 0.05, 50);
    this.perspCamera.position.set(1.65, 1.25, 2.75);

    const frustum = 2.15;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      0.05,
      50
    );
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.activeCamera =
      initialOptions.projection === 'orthographic' ? this.orthoCamera : this.perspCamera;

    this.controls = new OrbitControls(this.activeCamera, this.renderer.domElement);
    this.controls.target.set(0, 0.90, 0);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 8.5;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.update();

    this.controls.addEventListener('start', () => {
      this.transitionGoal = null;
      this.autoSpin = false;
    });
    this.controls.addEventListener('change', () => {
      this.requestRender();
    });

    // Warm/cool 3-point studio lighting rig
    const hemi = new THREE.HemisphereLight(0xcdd9ec, 0x3b3127, 0.95);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight(0xfff1dc, 1.95);
    this.keyLight.position.set(2.4, 3.8, 3.0);
    if (!this.isSoftwareGl) {
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.set(1024, 1024);
      this.keyLight.shadow.camera.near = 0.5;
      this.keyLight.shadow.camera.far = 12;
      this.keyLight.shadow.camera.left = -1.8;
      this.keyLight.shadow.camera.right = 1.8;
      this.keyLight.shadow.camera.top = 2.4;
      this.keyLight.shadow.camera.bottom = -0.4;
      this.keyLight.shadow.bias = -0.0004;
      this.keyLight.shadow.normalBias = 0.02;
    }
    this.scene.add(this.keyLight);

    const fill = new THREE.DirectionalLight(0x9fb8d8, 0.72);
    fill.position.set(-2.6, 1.8, 1.2);
    this.scene.add(fill);

    this.rimLight = new THREE.DirectionalLight(0xffe0b8, 0.95);
    this.rimLight.position.set(-1.1, 2.5, -3.2);
    this.scene.add(this.rimLight);

    // Clipping plane (disabled unless sliceEnabled)
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 10);

    // Ground plane + contact shadow + metric grid + forward +Z indicator
    this.contactTex = createContactShadowTexture();
    // Viewport-owned seamless procedural 7-channel PBR skin maps
    this.skinTextures = createProceduralSkinTextures(this.skinParams);
    const groundGeo = new THREE.PlaneGeometry(14, 14);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x15181c,
      roughness: 0.92,
      metalness: 0.05,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.002;
    ground.receiveShadow = !this.isSoftwareGl;
    this.gridGroup.add(ground);

    const grid = new THREE.GridHelper(6, 24, 0x41454a, 0x24282e);
    grid.position.y = 0.001;
    this.gridGroup.add(grid);

    const contactGeo = new THREE.PlaneGeometry(1.1, 1.1);
    const contactMat = new THREE.MeshBasicMaterial({
      map: this.contactTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    });
    const contact = new THREE.Mesh(contactGeo, contactMat);
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = 0.002;
    this.gridGroup.add(contact);

    const fwdPts = new Float32Array([0, 0.004, 0, 0, 0.004, 0.68, 0, 0.004, 0.68, -0.045, 0.004, 0.59, 0, 0.004, 0.68, 0.045, 0.004, 0.59]);
    const fwdGeo = new THREE.BufferGeometry();
    fwdGeo.setAttribute('position', new THREE.BufferAttribute(fwdPts, 3));
    const fwdLine = new THREE.LineSegments(
      fwdGeo,
      new THREE.LineBasicMaterial({ color: 0xb29670 })
    );
    this.gridGroup.add(fwdLine);
    this.scene.add(this.gridGroup);

    // Symmetry X=0 translucent sagittal plane
    const symGeo = new THREE.PlaneGeometry(1.4, 2.25);
    const symMat = new THREE.MeshBasicMaterial({
      color: 0xb29670,
      transparent: true,
      opacity: 0.10,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.symmetryMesh = new THREE.Mesh(symGeo, symMat);
    this.symmetryMesh.rotation.y = Math.PI / 2;
    this.symmetryMesh.position.set(0, 1.12, 0);
    this.scene.add(this.symmetryMesh);

    this.scene.add(this.rulerGroup);
    this.scene.add(this.primaryGroup);
    this.scene.add(this.secondaryGroup);
    this.scene.add(this.referenceGroup);
    this.scene.add(this.sliceRingGroup);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.activeCamera);
    }

    this.applyVisibility();
    this.requestRender();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(320, this.container.clientWidth || 640);
    const height = Math.max(300, this.container.clientHeight || 480);
    const aspect = width / height;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const frustum = 2.15;
    this.orthoCamera.left = (-frustum * aspect) / 2;
    this.orthoCamera.right = (frustum * aspect) / 2;
    this.orthoCamera.top = frustum / 2;
    this.orthoCamera.bottom = -frustum / 2;
    this.orthoCamera.updateProjectionMatrix();

    this.renderer.setSize(width, height);
    this.requestRender();
  }

  private buildMeshNode(payload: ThreeViewportMeshPayload): {
    group: THREE.Group;
    rig: {
      skinned: THREE.SkinnedMesh;
      skeleton: THREE.Skeleton;
      mixer: THREE.AnimationMixer;
      clips: THREE.AnimationClip[];
      headBone?: THREE.Bone;
      eyeAssembly?: EyeLashAssembly;
      mouthAssembly?: MouthAssembly;
      hairPhysics?: HairPhysicsController;
    } | null;
  } {
    const group = new THREE.Group();
    const { mesh, quadWirePositions, landmarks, subTags, earParams, faceFrame, wardrobe, faceLab } =
      payload;
    const renderBodyMesh = wardrobe?.maskedBodyMesh ?? mesh;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(renderBodyMesh.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(renderBodyMesh.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(renderBodyMesh.uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(renderBodyMesh.indices, 1));

    const skinProfile = this.skinTextures.profile ?? SKIN_PROFILES.human;
    const vColors = buildVertexColorBuffer(
      renderBodyMesh,
      this.currentOptions.colorMode,
      this.curvatureCache,
      landmarks,
      this.currentOptions.colorMode === 'skin'
        ? {
            profileId: this.skinParams.skinProfile,
            colorHex: this.skinParams.colorHex,
            luminosity: this.skinParams.luminosity,
            nostrilShade: faceLab?.nostrilShade,
            mouthOpen: faceLab?.mouthOpen,
            subTags,
            faceFrame,
          }
        : { subTags }
    );
    geo.setAttribute('color', new THREE.BufferAttribute(vColors, 3));

    const activeClip = this.currentOptions.sliceEnabled ? [this.clipPlane] : [];
    const isSmooth = this.currentOptions.colorMode === 'smooth';
    const isSkin = this.currentOptions.colorMode === 'skin';
    const isRegion = this.currentOptions.colorMode === 'region';
    const isCurv = this.currentOptions.colorMode === 'curvature';
    const isClay = this.currentOptions.colorMode === 'clay';

    const mat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: isSkin ? 0.64 : isSmooth ? 0.36 : isRegion || isCurv ? 0.72 : 0.62,
      metalness: isSkin ? SKIN_MATERIAL_DEFAULTS.metalness : isSmooth ? 0.08 : 0.02,
      sheen: isSkin ? SKIN_MATERIAL_DEFAULTS.sheen : 0.0,
      sheenRoughness: SKIN_MATERIAL_DEFAULTS.sheenRoughness,
      sheenColor: new THREE.Color(isSkin ? skinProfile.rimHex : SKIN_MATERIAL_DEFAULTS.sheenColorHex),
      clearcoat: isSkin
        ? skinProfile.clearcoat * 0.55
        : isSmooth
        ? 0.24
        : 0.0,
      clearcoatRoughness: isSkin ? 0.38 : 0.35,
      clippingPlanes: activeClip,
      clipShadows: true,
      side: this.currentOptions.sliceEnabled ? THREE.DoubleSide : THREE.FrontSide,
    });

    if (isSkin) {
      const charH = renderBodyMesh.bounds?.max[1] ?? 1.72;
      applyTriplanarSkinShader(mat, this.skinTextures, { characterHeight: charH });
    }

    let rig: {
      skinned: THREE.SkinnedMesh;
      skeleton: THREE.Skeleton;
      mixer: THREE.AnimationMixer;
      clips: THREE.AnimationClip[];
      headBone?: THREE.Bone;
      eyeAssembly?: EyeLashAssembly;
      mouthAssembly?: MouthAssembly;
      hairPhysics?: HairPhysicsController;
      softBodyPhysics?: SoftBodySpringController;
    } | null = null;

    if (landmarks && landmarks.length >= 24) {
      const softBodyCtx = payload.softBodyContext
        ? { ...payload.softBodyContext, subTags: payload.softBodyContext.subTags ?? subTags }
        : subTags
        ? { sexBlend: 1, chestVolume: 0.56, chestProjection: 0.58, gluteVolume: 0.6, thighVolume: 0.54, subTags }
        : undefined;
      let skinData = wardrobe?.bodySkinning ?? this.skinWeightCache.get(renderBodyMesh.positions);
      if (!skinData) {
        skinData = computeHumanoidSkinWeights(renderBodyMesh, landmarks, softBodyCtx);
        this.skinWeightCache.set(renderBodyMesh.positions, skinData);
      }
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinData.skinIndices, 4));
      geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinData.skinWeights, 4));

      const built = buildThreeSkeletonFromLandmarks(landmarks, mesh, softBodyCtx);
      const softBodyPhysics = new SoftBodySpringController(
        built.skeleton,
        built.nodeById,
        landmarks
      );
      const skinned = new THREE.SkinnedMesh(geo, mat);
      skinned.castShadow = !this.isSoftwareGl;
      skinned.receiveShadow = !this.isSoftwareGl;
      skinned.name = 'rpgforge-solid-mesh';
      skinned.frustumCulled = false;
      skinned.add(built.rootBone);
      skinned.bind(built.skeleton);
      group.add(skinned);

      const headBone = built.bones[BONE_INDEX_BY_ID.head];
      let eyeAssembly: EyeLashAssembly | undefined;
      let mouthAssembly: MouthAssembly | undefined;
      if (faceLab && headBone) {
        built.rootBone.updateMatrixWorld(true);
        const headWorld = headBone.getWorldPosition(new THREE.Vector3());
        eyeAssembly = buildEyeAndLashAssembly({
          mesh,
          landmarks,
          subTags,
          faceLab,
          earParams,
          skinHex: payload.skinHex ?? this.skinParams.colorHex,
          clippingPlanes: activeClip,
          isClay,
        });
        if (eyeAssembly.earMaterial) {
          const earMat = eyeAssembly.earMaterial;
          if (isSkin) {
            const activeHex = payload.skinHex ?? this.skinParams.colorHex;
            const [sr, sg, sb] = applySkinLuminosity(
              hexToRgb(activeHex),
              this.skinParams.luminosity
            );
            earMat.color.setRGB(
              srgbByteToLinear(sr),
              srgbByteToLinear(sg),
              srgbByteToLinear(sb)
            );
            earMat.roughness = 0.64;
            earMat.metalness = SKIN_MATERIAL_DEFAULTS.metalness;
            earMat.sheen = SKIN_MATERIAL_DEFAULTS.sheen;
            earMat.sheenRoughness = SKIN_MATERIAL_DEFAULTS.sheenRoughness;
            earMat.sheenColor.setHex(skinProfile.rimHex);
            earMat.clearcoat = skinProfile.clearcoat * 0.55;
            earMat.clearcoatRoughness = 0.38;
            const charH = renderBodyMesh.bounds?.max[1] ?? 1.72;
            applyTriplanarSkinShader(earMat, this.skinTextures, { characterHeight: charH });
          } else if (isClay) {
            earMat.color.setRGB(0.72, 0.67, 0.61);
            earMat.roughness = 0.62;
            earMat.metalness = 0.02;
            earMat.sheen = 0;
            earMat.clearcoat = 0;
          } else if (isSmooth) {
            earMat.color.setRGB(0.80, 0.78, 0.75);
            earMat.roughness = 0.36;
            earMat.metalness = 0.08;
            earMat.sheen = 0;
            earMat.clearcoat = 0.24;
          } else {
            earMat.color.setRGB(0.72, 0.67, 0.61);
            earMat.roughness = 0.72;
            earMat.metalness = 0.02;
            earMat.sheen = 0;
            earMat.clearcoat = 0;
          }
          earMat.needsUpdate = true;
        }
        // Convert world-rest coordinates into head-bone local coordinates
        eyeAssembly.group.position.set(-headWorld.x, -headWorld.y, -headWorld.z);
        headBone.add(eyeAssembly.group);

        mouthAssembly = buildProceduralMouthAssembly({
          mesh,
          landmarks,
          subTags,
          faceLab,
          clippingPlanes: activeClip,
          isClay,
        });
        mouthAssembly.group.position.set(-headWorld.x, -headWorld.y, -headWorld.z);
        headBone.add(mouthAssembly.group);
      }

      // Attach equipped modular hair & conformal clothing SkinnedMeshes bound to the same skeleton
      let hairPhysics: HairPhysicsController | undefined;
      for (const piece of wardrobe?.pieces ?? []) {
        const pGeo = new THREE.BufferGeometry();
        const posBuf =
          piece.slot === 'hair'
            ? new Float32Array(piece.mesh.positions)
            : piece.mesh.positions;
        const posAttr = new THREE.BufferAttribute(posBuf, 3);
        pGeo.setAttribute('position', posAttr);
        pGeo.setAttribute('normal', new THREE.BufferAttribute(piece.mesh.normals, 3));
        pGeo.setAttribute('uv', new THREE.BufferAttribute(piece.mesh.uvs, 2));
        if (piece.mesh.colors) {
          pGeo.setAttribute('color', new THREE.BufferAttribute(piece.mesh.colors, 3));
        }
        pGeo.setIndex(new THREE.BufferAttribute(piece.mesh.indices, 1));
        pGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(piece.skinIndices, 4));
        pGeo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(piece.skinWeights, 4));

        const pMat = new THREE.MeshPhysicalMaterial({
          color: isClay ? 0xb8ab9c : 0xffffff,
          vertexColors: !isClay && Boolean(piece.mesh.colors),
          roughness: isClay ? 0.65 : piece.slot === 'hair' ? Math.max(0.70, piece.roughness) : piece.roughness,
          metalness: isClay ? 0.02 : piece.metalness,
          clearcoat: isClay ? 0.0 : piece.slot === 'hair' ? 0.0 : (piece.clearcoat ?? 0),
          clearcoatRoughness: 0.32,
          sheen: isClay ? 0.0 : piece.slot === 'hair' ? 0.14 : (piece.sheen ?? 0),
          sheenRoughness: piece.slot === 'hair' ? 0.88 : 0.72,
          sheenColor: new THREE.Color(
            !isClay && piece.sheenColorHex ? piece.sheenColorHex : '#d4b68c'
          ),
          anisotropy: isClay ? 0.0 : piece.slot === 'hair' ? Math.min(0.18, piece.anisotropy ?? 0) : (piece.anisotropy ?? 0),
          specularIntensity: piece.slot === 'hair' && !isClay ? 0.28 : 1.0,
          clippingPlanes: activeClip,
          clipShadows: true,
          side: THREE.DoubleSide,
        });

        const pMesh = new THREE.SkinnedMesh(pGeo, pMat);
        pMesh.name = `rpgforge-wardrobe-${piece.id}`;
        pMesh.castShadow = !this.isSoftwareGl;
        pMesh.receiveShadow = !this.isSoftwareGl;
        pMesh.frustumCulled = false;
        pMesh.bind(built.skeleton);
        group.add(pMesh);

        if (piece.slot === 'hair') {
          hairPhysics = new HairPhysicsController(piece, posAttr, landmarks);
        }
      }

      const clips = buildCoreHumanoidAnimationClips(landmarks);
      const mixer = new THREE.AnimationMixer(skinned);
      rig = {
        skinned,
        skeleton: built.skeleton,
        mixer,
        clips,
        headBone,
        eyeAssembly,
        mouthAssembly,
        hairPhysics,
        softBodyPhysics,
      };

      if (this.currentOptions.showWireframe) {
        const isAnimated =
          this.animClipName !== 'Rest (A-Pose)' && !this.currentOptions.sliceEnabled;
        if (!isAnimated && quadWirePositions && quadWirePositions.length > 0 && (!wardrobe || wardrobe.pieces.length === 0)) {
          const wireGeo = new THREE.BufferGeometry();
          wireGeo.setAttribute('position', new THREE.BufferAttribute(quadWirePositions, 3));
          const wireMat = new THREE.LineBasicMaterial({
            color: this.currentOptions.colorMode === 'region' ? 0x111316 : 0x201d19,
            transparent: true,
            opacity: 0.38,
            clippingPlanes: activeClip,
          });
          const wire = new THREE.LineSegments(wireGeo, wireMat);
          wire.renderOrder = 5;
          group.add(wire);
        } else {
          const wireMat = new THREE.MeshBasicMaterial({
            color: this.currentOptions.colorMode === 'region' ? 0x111316 : 0x201d19,
            wireframe: true,
            transparent: true,
            opacity: 0.32,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            clippingPlanes: activeClip,
          });
          const wireSkinned = new THREE.SkinnedMesh(geo, wireMat);
          wireSkinned.frustumCulled = false;
          wireSkinned.bind(built.skeleton);
          wireSkinned.renderOrder = 5;
          group.add(wireSkinned);
        }
      }

      if (this.currentOptions.showJoints) {
        attachLiveSkeletonOverlay(group, landmarks, built.bones, built.rootBone);
      }
    } else {
      const solid = new THREE.Mesh(geo, mat);
      solid.castShadow = !this.isSoftwareGl;
      solid.receiveShadow = !this.isSoftwareGl;
      solid.name = 'rpgforge-solid-mesh';
      group.add(solid);

      if (this.currentOptions.showWireframe) {
        let wireGeo: THREE.BufferGeometry;
        if (quadWirePositions && quadWirePositions.length > 0) {
          wireGeo = new THREE.BufferGeometry();
          wireGeo.setAttribute('position', new THREE.BufferAttribute(quadWirePositions, 3));
        } else {
          wireGeo = new THREE.WireframeGeometry(geo);
        }
        const wireMat = new THREE.LineBasicMaterial({
          color: this.currentOptions.colorMode === 'region' ? 0x111316 : 0x201d19,
          transparent: true,
          opacity: 0.38,
          clippingPlanes: activeClip,
        });
        const wire = new THREE.LineSegments(wireGeo, wireMat);
        wire.renderOrder = 5;
        group.add(wire);
      }

      if (this.currentOptions.showJoints && landmarks && landmarks.length > 0) {
        group.add(buildJointOverlay(landmarks));
      }
    }

    return { group, rig };
  }

  private rebuildRuler(totalHeight: number): void {
    disposeObjectTree(this.rulerGroup);
    if (!this.currentOptions.showHeightRuler) return;

    const xPos = this.currentOptions.comparisonMode === 'single' ? -0.62 : -0.96;
    const pts: number[] = [xPos, 0, 0, xPos, totalHeight, 0];
    const step = 0.25;
    for (let y = 0; y <= totalHeight + 0.001; y += step) {
      pts.push(xPos - 0.04, y, 0, xPos + 0.04, y, 0);
    }
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.rulerGroup.add(
      new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0xb29670 }))
    );

    const lbl = createRulerLabelSprite(`${totalHeight.toFixed(2)} m`);
    lbl.position.set(xPos - 0.14, totalHeight, 0);
    this.rulerGroup.add(lbl);
  }

  private applyVisibility(): void {
    this.gridGroup.visible = this.currentOptions.showGrid;
    this.rulerGroup.visible = this.currentOptions.showHeightRuler;
    this.symmetryMesh.visible =
      this.currentOptions.showSymmetryGuide && this.currentOptions.comparisonMode === 'single';
    this.referenceGroup.visible =
      this.currentOptions.showReferenceMesh && this.referenceLoaded;
    this.referenceGroup.position.x = this.currentOptions.referenceOffsetX;
    this.referenceGroup.traverse((obj) => {
      const m = (obj as THREE.Mesh).material;
      if (!m) return;
      const mats = Array.isArray(m) ? m : [m];
      for (const mat of mats) {
        if ('transparent' in mat && 'opacity' in mat) {
          mat.transparent = this.currentOptions.referenceOpacity < 0.99;
          (mat as THREE.MeshStandardMaterial).opacity = this.currentOptions.referenceOpacity;
        }
      }
    });
  }

  private applyAnimationToRig(
    rig: {
      skinned: THREE.SkinnedMesh;
      skeleton: THREE.Skeleton;
      mixer: THREE.AnimationMixer;
      clips: THREE.AnimationClip[];
      softBodyPhysics?: SoftBodySpringController;
    } | null
  ): void {
    if (!rig) return;
    rig.mixer.stopAllAction();
    rig.skeleton.pose();
    if (this.currentOptions.sliceEnabled || this.animClipName === 'Rest (A-Pose)') {
      rig.softBodyPhysics?.reset();
      return;
    }
    const clip = rig.clips.find((c) => c.name === this.animClipName);
    if (!clip) return;
    const action = rig.mixer.clipAction(clip);
    action.reset();
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.play();
    rig.mixer.update(0.0001);
    rig.softBodyPhysics?.reset();
    rig.softBodyPhysics?.notifyClipChange(this.animClipName);
  }

  private rebuildMeshesAndSlice(): number | null {
    this.primaryRig?.mixer.stopAllAction();
    this.secondaryRig?.mixer.stopAllAction();
    this.primaryRig = null;
    this.secondaryRig = null;

    disposeObjectTree(this.primaryGroup);
    disposeObjectTree(this.secondaryGroup);
    disposeObjectTree(this.sliceRingGroup);

    let sliceCircCm: number | null = null;
    const isSplit =
      this.currentOptions.comparisonMode !== 'single' && this.currentSecondary !== null;

    if (this.currentPrimary) {
      const maxH = this.currentPrimary.mesh.bounds.max[1] || 1.75;
      const sliceY = Math.max(0.02, Math.min(maxH - 0.02, this.currentOptions.sliceHeightRatio * maxH));
      this.clipPlane.set(new THREE.Vector3(0, -1, 0), this.currentOptions.sliceEnabled ? sliceY : 10);

      const built = this.buildMeshNode(this.currentPrimary);
      built.group.position.x = isSplit ? 0.44 : 0;
      this.primaryGroup.add(built.group);
      this.primaryRig = built.rig;
      this.applyAnimationToRig(this.primaryRig);

      if (this.currentOptions.sliceEnabled) {
        const ring = buildSliceRing(this.currentPrimary.mesh, sliceY);
        sliceCircCm = ring.perimeterMetres * 100;
        if (ring.positions.length > 0) {
          const rGeo = new THREE.BufferGeometry();
          rGeo.setAttribute('position', new THREE.BufferAttribute(ring.positions, 3));
          const rLine = new THREE.LineSegments(
            rGeo,
            new THREE.LineBasicMaterial({ color: 0xd4b68c, depthTest: false })
          );
          rLine.position.x = isSplit ? 0.44 : 0;
          rLine.renderOrder = 18;
          this.sliceRingGroup.add(rLine);
        }
      }

      this.rebuildRuler(maxH);
    }

    if (isSplit && this.currentSecondary) {
      const secBuilt = this.buildMeshNode(this.currentSecondary);
      secBuilt.group.position.x = -0.44;
      this.secondaryGroup.add(secBuilt.group);
      this.secondaryRig = secBuilt.rig;
      this.applyAnimationToRig(this.secondaryRig);
    }

    this.applyVisibility();
    return sliceCircCm;
  }

  /** Updates generated character meshes without resetting camera orbit. */
  setMeshes(
    primary: ThreeViewportMeshPayload,
    secondary: ThreeViewportMeshPayload | null = null
  ): void {
    this.currentPrimary = primary;
    this.currentSecondary = secondary;
    this.activeFaceLab = primary.faceLab ?? null;
    this.activeHairPhysics = primary.hairPhysics ?? null;
    this.activeBodyPhysics = primary.bodyPhysics ?? null;
    const sliceCircCm = this.rebuildMeshesAndSlice();
    this.lastSliceCircCm = sliceCircCm;
    if (this.activeFaceLab) {
      this.applyFaceLabToRig(this.primaryRig, this.activeFaceLab, this.activeFaceLab.blinkPreview);
      this.applyFaceLabToRig(this.secondaryRig, this.activeFaceLab, this.activeFaceLab.blinkPreview);
    }
    this.onStats?.({
      isSoftwareGl: this.isSoftwareGl,
      renderMs: 0,
      sliceCircumferenceCm: sliceCircCm,
      referenceLoaded: this.referenceLoaded,
    });
    this.requestRender();
  }

  private applyFaceLabToRig(
    rig: {
      eyeAssembly?: EyeLashAssembly;
      mouthAssembly?: MouthAssembly;
      skeleton?: THREE.Skeleton;
    } | null,
    faceLab: FaceLabParams,
    blinkValue: number,
    mouthOpenValue: number = faceLab.mouthOpen,
    preserveAnimatedMouth = false
  ): void {
    const asm = rig?.eyeAssembly;
    if (asm) {
      const isClay = this.currentOptions.colorMode === 'clay';
      const irisHex = isClay ? '#7d756b' : faceLab.eyeColorHex;
      asm.browMaterial.color.set(isClay ? '#4d463e' : faceLab.browColorHex);
      for (const m of asm.eyeMaterials) {
        m.uniforms.uIrisColor.value.set(irisHex);
        m.uniforms.uBlink.value = blinkValue;
        m.uniforms.uGaze.value.set(faceLab.gazeX, faceLab.gazeY);
      }
      // Tangential spherical lash sweep along eye globe curvature during blink
      const rotX = blinkValue * 0.58;
      asm.leftUpperLash.rotation.x = rotX;
      asm.rightUpperLash.rotation.x = rotX;
      asm.leftUpperLash.position.y = asm.upperLashBaseY;
      asm.rightUpperLash.position.y = asm.upperLashBaseY;
      asm.leftUpperLid.visible = false;
      asm.rightUpperLid.visible = false;
    }

    const mouthAsm = rig?.mouthAssembly;
    const skeleton = rig?.skeleton;

    if (preserveAnimatedMouth && skeleton) {
      // Let active Talk AnimationClip drive lip_upper/lip_lower directly; sync dental arch pivot 1:1
      let animatedJawRot = 0;
      for (const bone of skeleton.bones) {
        if (bone.name === 'lip_lower') {
          animatedJawRot = bone.rotation.x;
          break;
        }
      }
      if (mouthAsm) {
        mouthAsm.jawPivot.rotation.x = animatedJawRot;
        mouthAsm.tongueMesh.rotation.x = -animatedJawRot * 0.16;
      }
      return;
    }

    const jawRotRad = mouthOpenValue * 0.36;
    const upperRotRad = -mouthOpenValue * 0.16;

    if (mouthAsm) {
      // Synchronized TMJ mandible rotation: lower teeth, gums & tongue track lip_lower 1:1
      mouthAsm.jawPivot.rotation.x = jawRotRad;
      mouthAsm.tongueMesh.rotation.x = -jawRotRad * 0.16;
    }

    if (skeleton) {
      for (const bone of skeleton.bones) {
        if (bone.name === 'lip_upper') {
          bone.rotation.x = upperRotRad;
        } else if (bone.name === 'lip_lower') {
          bone.rotation.x = jawRotRad;
        }
      }
    }
  }

  /** Live runtime update for eye color, blink preview, auto-blink, gaze & mouth opening without rebuilding geometry. */
  updateFaceLabRuntime(faceLab: FaceLabParams): void {
    this.activeFaceLab = faceLab;
    if (this.currentPrimary) this.currentPrimary.faceLab = faceLab;
    const preserveAnimatedMouth =
      this.animClipName === 'Talk' &&
      !this.currentOptions.sliceEnabled &&
      !faceLab.autoTalk &&
      faceLab.mouthOpen <= 0.005;
    this.applyFaceLabToRig(
      this.primaryRig,
      faceLab,
      faceLab.blinkPreview,
      faceLab.mouthOpen,
      preserveAnimatedMouth
    );
    this.applyFaceLabToRig(
      this.secondaryRig,
      faceLab,
      faceLab.blinkPreview,
      faceLab.mouthOpen,
      preserveAnimatedMouth
    );
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  /** Live runtime update for hair spring physics without rebuilding geometry. */
  updateHairPhysics(hairPhysics: HairPhysicsParams): void {
    this.activeHairPhysics = hairPhysics;
    if (this.currentPrimary) this.currentPrimary.hairPhysics = hairPhysics;
    if (!hairPhysics.enabled) {
      this.primaryRig?.hairPhysics?.reset();
      this.secondaryRig?.hairPhysics?.reset();
    }
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  /** Live runtime update for breast, glute & upper-thigh soft-body physics without rebuilding geometry. */
  updateBodyPhysics(bodyPhysics: BodyPhysicsParams): void {
    const wasEnabled = this.activeBodyPhysics?.enabled ?? false;
    this.activeBodyPhysics = bodyPhysics;
    if (this.currentPrimary) this.currentPrimary.bodyPhysics = bodyPhysics;
    if (this.currentSecondary) this.currentSecondary.bodyPhysics = bodyPhysics;
    if (!bodyPhysics.enabled || !wasEnabled) {
      this.primaryRig?.softBodyPhysics?.reset();
      this.secondaryRig?.softBodyPhysics?.reset();
    }
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  /** Updates shading, overlays, comparison mode, and slice plane without rebuilding procedural geometry. */
  setOptions(next: Partial<ThreeViewportOptions>): void {
    const prevProj = this.currentOptions.projection;
    const needsRebuild =
      (next.colorMode !== undefined && next.colorMode !== this.currentOptions.colorMode) ||
      (next.showWireframe !== undefined && next.showWireframe !== this.currentOptions.showWireframe) ||
      (next.showJoints !== undefined && next.showJoints !== this.currentOptions.showJoints) ||
      (next.sliceEnabled !== undefined && next.sliceEnabled !== this.currentOptions.sliceEnabled) ||
      (next.sliceHeightRatio !== undefined &&
        Math.abs(next.sliceHeightRatio - this.currentOptions.sliceHeightRatio) > 1e-4) ||
      (next.comparisonMode !== undefined &&
        next.comparisonMode !== this.currentOptions.comparisonMode) ||
      (next.showHeightRuler !== undefined &&
        next.showHeightRuler !== this.currentOptions.showHeightRuler);

    this.currentOptions = { ...this.currentOptions, ...next };

    if (this.currentOptions.projection !== prevProj) {
      const oldPos = this.activeCamera.position.clone();
      const oldTarget = this.controls.target.clone();
      this.activeCamera =
        this.currentOptions.projection === 'orthographic'
          ? this.orthoCamera
          : this.perspCamera;
      this.activeCamera.position.copy(oldPos);
      this.controls.object = this.activeCamera;
      this.controls.target.copy(oldTarget);
      this.controls.update();
    }

    if (needsRebuild) {
      this.applySkinAtmosphere();
      const sliceCircCm = this.rebuildMeshesAndSlice();
      this.lastSliceCircCm = sliceCircCm;
      this.onStats?.({
        isSoftwareGl: this.isSoftwareGl,
        renderMs: 0,
        sliceCircumferenceCm: sliceCircCm,
        referenceLoaded: this.referenceLoaded,
      });
    } else {
      this.applyVisibility();
    }
    this.requestRender();
  }

  private applySkinAtmosphere(): void {
    const isSkin = this.currentOptions.colorMode === 'skin';
    const profile = this.skinTextures.profile ?? SKIN_PROFILES.human;
    if (isSkin) {
      this.rimLight.color.setHex(profile.rimHex);
      this.renderer.toneMappingExposure = profile.exposure * 1.06;
      const rad = (this.skinParams.lightAngle * Math.PI) / 180;
      this.keyLight.position.set(Math.sin(rad) * 4.2, 3.6, Math.cos(rad) * 3.2);
    } else {
      this.rimLight.color.setHex(0xffe0b8);
      this.renderer.toneMappingExposure = 1.08;
      this.keyLight.position.set(2.4, 3.8, 3.0);
    }
  }

  /**
   * Updates procedural PBR skin synthesis parameters, regenerates the 7-channel
   * texture set when micro-geometry or complexion changes, syncs profile lighting,
   * and refreshes the character mesh cleanly without resetting orbit camera.
   */
  updateSkin(
    next: Partial<SkinPbrParams>,
    options?: { regenerateMaps?: boolean }
  ): ProceduralSkinTextureSet {
    const prev = this.skinParams;
    const merged: SkinPbrParams = { ...prev, ...next };
    const onlyLightChanged =
      options?.regenerateMaps === false ||
      (merged.size === prev.size &&
        merged.seed === prev.seed &&
        merged.colorHex === prev.colorHex &&
        merged.luminosity === prev.luminosity &&
        merged.skinProfile === prev.skinProfile &&
        merged.grooveScale === prev.grooveScale &&
        merged.diffuseStrength === prev.diffuseStrength &&
        merged.normalStrength === prev.normalStrength &&
        merged.furrowWidth === prev.furrowWidth &&
        merged.aniso === prev.aniso &&
        merged.macroFolds === prev.macroFolds &&
        merged.warp === prev.warp &&
        merged.poreDepth === prev.poreDepth &&
        merged.smoothBase === prev.smoothBase &&
        merged.repeat === prev.repeat);

    this.skinParams = merged;

    if (!onlyLightChanged) {
      const nextTextures = createProceduralSkinTextures(merged);
      const oldTextures = this.skinTextures;
      this.skinTextures = nextTextures;
      oldTextures.dispose();
    }

    this.applySkinAtmosphere();

    if (!onlyLightChanged && this.currentOptions.colorMode === 'skin') {
      const sliceCircCm = this.rebuildMeshesAndSlice();
      this.lastSliceCircCm = sliceCircCm;
    }

    this.requestRender();
    return this.skinTextures;
  }

  getSkinTextures(): ProceduralSkinTextureSet {
    return this.skinTextures;
  }

  setAutoSpin(enabled: boolean): void {
    this.autoSpin = enabled && !this.isSoftwareGl;
    if (this.autoSpin) {
      this.lastTickTime = performance.now();
      this.requestRender();
    }
  }

  /** Switches active skeletal animation clip, playback state, and playback speed. */
  setAnimation(
    clipName: CoreRpgAnimationName,
    options?: { playing?: boolean; speed?: number }
  ): void {
    const prevClipName = this.animClipName;
    const prevRestState = prevClipName === 'Rest (A-Pose)';
    const nextRestState = clipName === 'Rest (A-Pose)';
    this.animClipName = clipName;
    if (options?.speed !== undefined) {
      this.animSpeed = Math.max(0.1, Math.min(2.5, options.speed));
    }
    this.animPlaying = nextRestState
      ? false
      : (options?.playing ?? true);

    // If wireframe is visible, rebuild when toggling between Rest quad wireframe and deforming skinned wireframe
    if (this.currentOptions.showWireframe && prevRestState !== nextRestState) {
      this.rebuildMeshesAndSlice();
    } else if (clipName !== prevClipName) {
      this.applyAnimationToRig(this.primaryRig);
      this.applyAnimationToRig(this.secondaryRig);
    }

    this.lastTickTime = performance.now();
    this.requestRender();
  }

  /** Smoothly orbits camera to a directional angle and/or anatomical close-up region. */
  focusCamera(yawRad: number, pitchRad: number, region: ThreeFocusRegion): void {
    this.autoSpin = false;
    const mesh = this.currentPrimary?.mesh;
    const lms = this.currentPrimary?.landmarks ?? [];
    const byId = new Map(lms.map((l) => [l.id, l.position]));
    const maxH = mesh?.bounds.max[1] ?? 1.75;

    let target = new THREE.Vector3(0, maxH * 0.50, 0);
    let dist = Math.max(2.3, maxH * 1.65);

    if (region === 'head') {
      const hd = byId.get('head');
      target.set(0, hd ? hd[1] - 0.03 : maxH * 0.90, hd ? hd[2] : 0.02);
      dist = 0.62;
    } else if (region === 'torso') {
      const ch = byId.get('chest');
      target.set(0, ch ? ch[1] : maxH * 0.72, 0.02);
      dist = 1.05;
    } else if (region === 'shoulder') {
      const sh = byId.get('shoulder_L');
      target.set(sh ? sh[0] * 0.55 : 0.14, sh ? sh[1] : maxH * 0.80, 0);
      dist = 0.82;
    } else if (region === 'hip') {
      const pv = byId.get('pelvis');
      target.set(0, pv ? pv[1] - 0.04 : maxH * 0.50, 0);
      dist = 0.96;
    } else if (region === 'hands') {
      const hn = byId.get('hand_L');
      target.set(hn ? hn[0] : 0.44, hn ? hn[1] : maxH * 0.50, hn ? hn[2] : 0.03);
      dist = 0.46;
    } else if (region === 'feet') {
      const ft = byId.get('foot_L');
      target.set(ft ? ft[0] * 0.5 : 0.08, 0.08, ft ? ft[2] * 0.6 : 0.05);
      dist = 0.58;
    }

    const pos = new THREE.Vector3(
      target.x + Math.sin(yawRad) * Math.cos(pitchRad) * dist,
      target.y + Math.sin(pitchRad) * dist,
      target.z + Math.cos(yawRad) * Math.cos(pitchRad) * dist
    );

    if (this.isSoftwareGl) {
      this.controls.target.copy(target);
      this.activeCamera.position.copy(pos);
      this.controls.update();
      this.requestRender();
    } else {
      this.transitionGoal = { pos, target };
      this.lastTickTime = performance.now();
      this.requestRender();
    }
  }

  /** Loads an external reference GLB into an isolated scene group (never alters generated mesh). */
  async loadReferenceGlb(file: File): Promise<{ name: string; heightMetres: number }> {
    const buffer = await file.arrayBuffer();
    const loader = new GLTFLoader();
    return new Promise((resolve, reject) => {
      loader.parse(
        buffer,
        '',
        (gltf) => {
          disposeObjectTree(this.referenceGroup);
          const root = gltf.scene;
          const box = new THREE.Box3().setFromObject(root);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          // Ground reference model cleanly at Y=0 centered on X=0, Z=0
          root.position.set(-center.x, -box.min.y, -center.z);
          this.referenceGroup.add(root);
          this.referenceLoaded = true;
          this.applyVisibility();
          this.requestRender();
          resolve({ name: file.name, heightMetres: size.y });
        },
        (err) => reject(err)
      );
    });
  }

  clearReferenceGlb(): void {
    disposeObjectTree(this.referenceGroup);
    this.referenceLoaded = false;
    this.applyVisibility();
    this.requestRender();
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  requestRender(): void {
    if (this.disposed) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.frameId = requestAnimationFrame(() => {
      if (this.disposed) return;
      this.renderDirty = false;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - (this.lastTickTime || now)) / 1000));
      this.lastTickTime = now;

      let keepRunning = false;
      if (this.transitionGoal) {
        const g = this.transitionGoal;
        const t = 1 - Math.exp(-10 * dt);
        _vA.copy(this.activeCamera.position).lerp(g.pos, t);
        _vB.copy(this.controls.target).lerp(g.target, t);
        this.activeCamera.position.copy(_vA);
        this.controls.target.copy(_vB);
        if (_vA.distanceTo(g.pos) < 0.006 && _vB.distanceTo(g.target) < 0.006) {
          this.activeCamera.position.copy(g.pos);
          this.controls.target.copy(g.target);
          this.transitionGoal = null;
        } else {
          keepRunning = true;
        }
      } else if (this.autoSpin) {
        _vC.copy(this.activeCamera.position).sub(this.controls.target);
        _vC.applyAxisAngle(THREE.Object3D.DEFAULT_UP, dt * 0.55);
        this.activeCamera.position.copy(this.controls.target).add(_vC);
        keepRunning = true;
      }

      if (
        this.animPlaying &&
        this.animClipName !== 'Rest (A-Pose)' &&
        !this.currentOptions.sliceEnabled &&
        (this.primaryRig || this.secondaryRig)
      ) {
        const animDt = dt * this.animSpeed;
        this.primaryRig?.mixer.update(animDt);
        this.secondaryRig?.mixer.update(animDt);
        keepRunning = true;
      }

      // Soft-body secondary physics (breasts, glutes, upper thighs) stepped right after pose evaluation
      if (
        this.animPlaying &&
        this.activeBodyPhysics?.enabled &&
        this.animClipName !== 'Rest (A-Pose)' &&
        !this.currentOptions.sliceEnabled &&
        !this.prefersReducedMotion &&
        !this.isSoftwareGl
      ) {
        const stepDt = dt * this.animSpeed;
        if (this.primaryRig?.softBodyPhysics?.jointCount) {
          this.primaryRig.softBodyPhysics.step(stepDt, this.activeBodyPhysics);
          keepRunning = true;
        }
        if (this.secondaryRig?.softBodyPhysics?.jointCount) {
          this.secondaryRig.softBodyPhysics.step(stepDt, this.activeBodyPhysics);
          keepRunning = true;
        }
      }

      // Autonomous gentle eye blink & speech talking cycle
      if (
        this.activeFaceLab &&
        (this.primaryRig?.eyeAssembly ||
          this.secondaryRig?.eyeAssembly ||
          this.primaryRig?.mouthAssembly ||
          this.secondaryRig?.mouthAssembly)
      ) {
        const manualBlink = this.activeFaceLab.blinkPreview;
        let blinkVal = manualBlink;
        if (
          manualBlink <= 0.005 &&
          this.activeFaceLab.autoBlink &&
          !this.prefersReducedMotion &&
          !this.isSoftwareGl
        ) {
          this.blinkPhase += dt;
          if (this.blinkPhase >= this.nextBlinkAt) {
            const elapsed = this.blinkPhase - this.nextBlinkAt;
            const dur = 0.22;
            if (elapsed <= dur) {
              const t = elapsed / dur;
              blinkVal = Math.sin(t * Math.PI);
            } else {
              this.blinkPhase = 0;
              this.nextBlinkAt = 3.2 + ((now * 0.001) % 2.4);
            }
          }
          keepRunning = true;
        }

        // Autonomous talking cycle or manual mouth opening
        let mouthOpenVal = this.activeFaceLab.mouthOpen;
        if (
          this.activeFaceLab.autoTalk &&
          !this.prefersReducedMotion &&
          !this.isSoftwareGl
        ) {
          this.talkPhase += dt;
          const cadenceSpeed =
            this.activeFaceLab.talkCadence === 'fast'
              ? 1.4
              : this.activeFaceLab.talkCadence === 'slow'
              ? 0.72
              : 1.0;
          // Organic speech phoneme modulation: combinations of fundamental syllable waves (~2.8 Hz and ~4.4 Hz)
          // with natural breath pauses every 2.4 - 3.8 seconds
          const tTalk = this.talkPhase * cadenceSpeed;
          const syllableA = Math.sin(tTalk * 18.0) * 0.5 + 0.5; // ~2.8 Hz
          const syllableB = Math.sin(tTalk * 28.0 + 1.2) * 0.5 + 0.5; // ~4.4 Hz
          const phraseBreath = Math.sin(tTalk * 2.2); // ~0.35 Hz phrase envelope
          const isSpeaking = phraseBreath > -0.25;
          const speechIntensity = isSpeaking
            ? Math.pow(Math.max(0, phraseBreath + 0.25) / 1.25, 0.75)
            : 0;
          const speechOsc = (syllableA * 0.65 + syllableB * 0.35) * speechIntensity;
          mouthOpenVal = Math.max(this.activeFaceLab.mouthOpen, speechOsc * 0.85);
          keepRunning = true;
        }

        const preserveAnimatedMouth =
          this.animClipName === 'Talk' &&
          !this.currentOptions.sliceEnabled &&
          mouthOpenVal <= 0.005;

        this.applyFaceLabToRig(
          this.primaryRig,
          this.activeFaceLab,
          blinkVal,
          mouthOpenVal,
          preserveAnimatedMouth
        );
        this.applyFaceLabToRig(
          this.secondaryRig,
          this.activeFaceLab,
          blinkVal,
          mouthOpenVal,
          preserveAnimatedMouth
        );
      }

      // Damped spring secondary motion for sculpted solid hair strands
      if (
        this.activeHairPhysics?.enabled &&
        !this.currentOptions.sliceEnabled &&
        !this.prefersReducedMotion &&
        !this.isSoftwareGl
      ) {
        const stepHair = (rig: typeof this.primaryRig) => {
          if (!rig?.hairPhysics || !rig.headBone || !rig.hairPhysics.hasActiveMotion) return;
          rig.headBone.getWorldPosition(this.tmpHeadPos);
          rig.headBone.getWorldQuaternion(this.tmpHeadQuat);
          rig.hairPhysics.step(dt, this.tmpHeadPos, this.tmpHeadQuat, this.activeHairPhysics!);
        };
        stepHair(this.primaryRig);
        stepHair(this.secondaryRig);
        if (this.primaryRig?.hairPhysics?.hasActiveMotion || this.secondaryRig?.hairPhysics?.hasActiveMotion) {
          keepRunning = true;
        }
      }

      this.controls.update();
      const t0 = performance.now();
      this.renderer.render(this.scene, this.activeCamera);
      const renderMs = performance.now() - t0;

      const done = () => {
        this.renderBusy = false;
        if (this.renderDirty || keepRunning) {
          this.requestRender();
        }
      };

      if (renderMs > 0 && this.onStats) {
        this.onStats({
          isSoftwareGl: this.isSoftwareGl,
          renderMs,
          sliceCircumferenceCm: this.lastSliceCircCm,
          referenceLoaded: this.referenceLoaded,
        });
      }

      if (this.isSoftwareGl) {
        this.afterDraw(done);
      } else {
        done();
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    disposeObjectTree(this.primaryGroup);
    disposeObjectTree(this.secondaryGroup);
    disposeObjectTree(this.referenceGroup);
    disposeObjectTree(this.sliceRingGroup);
    disposeObjectTree(this.gridGroup);
    disposeObjectTree(this.rulerGroup);
    this.symmetryMesh.geometry.dispose();
    (this.symmetryMesh.material as THREE.Material).dispose();
    this.contactTex.dispose();
    this.skinTextures.dispose();
    this.envTexture.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
