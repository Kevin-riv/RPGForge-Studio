import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AnatomicalLandmark, MeshBounds, MeshData } from '../types';
import {
  buildCoreHumanoidAnimationClips,
  buildThreeSkeletonFromLandmarks,
  CoreRpgAnimationName,
} from '../procedural/animations';
import { evaluateCpuLinearBlendSkinning } from '../procedural/skinning';
import { WardrobePieceResult } from '../procedural/wardrobe/hairGenerator';
import { AssembledWardrobeBundle } from '../procedural/wardrobe/clothingGenerator';
import { ProceduralViewportRenderer } from '../renderer/viewportRenderer';
import {
  applyTriplanarSkinShader,
  computeAnatomicalSkinColors,
  createProceduralSkinTextures,
  DEFAULT_SKIN_PBR_PARAMS,
  SKIN_MATERIAL_DEFAULTS,
  SKIN_PROFILES,
  SkinPbrParams,
} from '../renderer/skinLayer';

export const EIGHT_DIRECTIONS = [
  { id: 'S', yawRad: 0 },
  { id: 'SE', yawRad: Math.PI * 0.25 },
  { id: 'E', yawRad: Math.PI * 0.5 },
  { id: 'NE', yawRad: Math.PI * 0.75 },
  { id: 'N', yawRad: Math.PI },
  { id: 'NW', yawRad: -Math.PI * 0.75 },
  { id: 'W', yawRad: -Math.PI * 0.5 },
  { id: 'SW', yawRad: -Math.PI * 0.25 },
] as const;

export type SpriteDirectionId = (typeof EIGHT_DIRECTIONS)[number]['id'];

export interface SpriteSheetExportOptions {
  characterName?: string;
  animationName?: CoreRpgAnimationName;
  framesPerDirection?: number;
  cellSize?: number;
  pitchRad?: number;
  fps?: number;
  skinParams?: SkinPbrParams;
  wardrobe?: AssembledWardrobeBundle;
}

export interface SpriteSheetManifest {
  characterName: string;
  animationName: CoreRpgAnimationName;
  cellSize: number;
  columns: 8;
  rows: number;
  atlasWidth: number;
  atlasHeight: number;
  fps: number;
  directions: SpriteDirectionId[];
  rendererUsed: 'webgl-orthographic' | 'software-zbuffer';
  nonEmptyFrames: number;
}

export interface SpriteSheetExportResult {
  manifest: SpriteSheetManifest;
  tresContent: string;
  manifestJson: string;
  pngBlob?: Blob;
  pixels?: Uint8ClampedArray;
}

/**
 * Generates a valid Godot 4.2+ `SpriteFrames` `.tres` resource pointing to the
 * 8-direction spritesheet atlas (`8 cols × rows`).
 */
export function buildGodotSpriteFramesTres(manifest: SpriteSheetManifest): string {
  const safeName = manifest.characterName.replace(/[^a-zA-Z0-9_-]/g, '_') || 'character';
  const animKey = manifest.animationName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const subCount = manifest.directions.length * manifest.rows;
  const loadSteps = subCount + 2;

  const lines: string[] = [
    `[gd_resource type="SpriteFrames" load_steps=${loadSteps} format=3]`,
    '',
    `[ext_resource type="Texture2D" path="res://sprites/${safeName}_spritesheet.png" id="1_atlas"]`,
    '',
  ];

  for (let row = 0; row < manifest.rows; row++) {
    for (let col = 0; col < manifest.directions.length; col++) {
      const dir = manifest.directions[col];
      const subId = `AtlasTexture_${dir}_${row}`;
      const rx = col * manifest.cellSize;
      const ry = row * manifest.cellSize;
      lines.push(
        `[sub_resource type="AtlasTexture" id="${subId}"]`,
        'atlas = ExtResource("1_atlas")',
        `region = Rect2(${rx}, ${ry}, ${manifest.cellSize}, ${manifest.cellSize})`,
        ''
      );
    }
  }

  lines.push('[resource]', 'animations = [');
  for (let col = 0; col < manifest.directions.length; col++) {
    const dir = manifest.directions[col];
    lines.push('{', `"frames": [`);
    for (let row = 0; row < manifest.rows; row++) {
      const subId = `AtlasTexture_${dir}_${row}`;
      lines.push(
        `{\n"duration": 1.0,\n"texture": SubResource("${subId}")\n}${row < manifest.rows - 1 ? ',' : ''}`
      );
    }
    lines.push(
      `],`,
      `"loop": true,`,
      `"name": &"${animKey}_${dir.toLowerCase()}",`,
      `"speed": ${manifest.fps.toFixed(1)}`,
      `}${col < manifest.directions.length - 1 ? ',' : ''}`
    );
  }
  lines.push(']');
  return lines.join('\n');
}

function mergeSkinnedMeshWithWardrobe(
  bodyMesh: MeshData,
  wardrobe: AssembledWardrobeBundle | undefined,
  boneMatrices: Float32Array
): MeshData {
  const parts: Array<{
    mesh: MeshData;
    skinIndices: Uint16Array;
    skinWeights: Float32Array;
  }> = [];

  if (wardrobe) {
    if (wardrobe.maskedBodyMesh.indices.length > 0) {
      parts.push({
        mesh: wardrobe.maskedBodyMesh,
        skinIndices: wardrobe.bodySkinning.skinIndices,
        skinWeights: wardrobe.bodySkinning.skinWeights,
      });
    }
    for (const piece of wardrobe.pieces) {
      parts.push({
        mesh: piece.mesh,
        skinIndices: piece.skinIndices,
        skinWeights: piece.skinWeights,
      });
    }
  }

  if (parts.length === 0) {
    return bodyMesh;
  }

  let totalVerts = 0;
  let totalIdx = 0;
  for (const p of parts) {
    totalVerts += p.mesh.positions.length / 3;
    totalIdx += p.mesh.indices.length;
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNrm = new Float32Array(totalVerts * 3);
  const outUvs = new Float32Array(totalVerts * 2);
  const outCols = new Float32Array(totalVerts * 3);
  const outIdx = new Uint32Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const p of parts) {
    const deformed = evaluateCpuLinearBlendSkinning(
      p.mesh.positions,
      p.skinIndices,
      p.skinWeights,
      boneMatrices
    );
    const vc = deformed.length / 3;
    outPos.set(deformed, vOff * 3);
    outNrm.set(p.mesh.normals, vOff * 3);
    outUvs.set(p.mesh.uvs, vOff * 2);
    if (p.mesh.colors) {
      outCols.set(p.mesh.colors, vOff * 3);
    } else {
      outCols.fill(0.75, vOff * 3, (vOff + vc) * 3);
    }
    for (let k = 0; k < p.mesh.indices.length; k++) {
      outIdx[iOff + k] = p.mesh.indices[k] + vOff;
    }
    for (let v = 0; v < vc; v++) {
      const x = deformed[v * 3];
      const y = deformed[v * 3 + 1];
      const z = deformed[v * 3 + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    vOff += vc;
    iOff += p.mesh.indices.length;
  }

  const bounds: MeshBounds = Number.isFinite(minX)
    ? {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
        size: [maxX - minX, maxY - minY, maxZ - minZ],
      }
    : bodyMesh.bounds;

  return {
    positions: outPos,
    normals: outNrm,
    uvs: outUvs,
    colors: outCols,
    indices: outIdx,
    bounds,
    partName: 'merged_wardrobe_sprite',
  };
}

/**
 * Deterministic CPU Z-buffer 8-direction orthographic sprite rasterizer.
 * Works identically in headless Node (tests/CLI) and browsers without WebGL.
 */
export function render8DirSpriteSheetSoftware(
  bodyMesh: MeshData,
  landmarks: AnatomicalLandmark[],
  options: SpriteSheetExportOptions = {}
): SpriteSheetExportResult {
  const cellSize = Math.max(48, Math.min(256, options.cellSize ?? 96));
  const rows = Math.max(1, Math.min(8, options.framesPerDirection ?? 4));
  const pitchRad = options.pitchRad ?? 0.36;
  const animName: CoreRpgAnimationName = options.animationName ?? 'Walk';
  const fps = options.fps ?? 8;
  const charName =
    (options.characterName ?? 'rpgforge_hero')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'rpgforge_hero';

  const atlasWidth = cellSize * 8;
  const atlasHeight = cellSize * rows;
  const atlasPixels = new Uint8ClampedArray(atlasWidth * atlasHeight * 4);

  const built = buildThreeSkeletonFromLandmarks(landmarks);
  const clips = buildCoreHumanoidAnimationClips(landmarks);
  const activeClip = clips.find((c) => c.name === animName) ?? clips[0];
  const mixer = new THREE.AnimationMixer(built.rootBone);
  const action = mixer.clipAction(activeClip);
  action.reset().play();

  const swRenderer = new ProceduralViewportRenderer();
  const cellImg = {
    width: cellSize,
    height: cellSize,
    data: new Uint8ClampedArray(cellSize * cellSize * 4),
  } as unknown as ImageData;

  const skinParams = options.skinParams ?? DEFAULT_SKIN_PBR_PARAMS;
  // Give body mesh skin colors before merging
  const skinColors = computeAnatomicalSkinColors(bodyMesh, landmarks, undefined, {
    profileId: skinParams.skinProfile,
    colorHex: skinParams.colorHex,
    luminosity: skinParams.luminosity,
  });
  const coloredBody: MeshData = { ...bodyMesh, colors: skinColors };

  let nonEmptyFrames = 0;

  try {
    for (let row = 0; row < rows; row++) {
      const t = rows === 1 ? 0 : (row / rows) * activeClip.duration;
      mixer.setTime(t);
      built.rootBone.updateMatrixWorld(true);
      built.skeleton.update();

      const boneMats = built.skeleton.boneMatrices ?? new Float32Array(24 * 16);
      const merged = mergeSkinnedMeshWithWardrobe(
        coloredBody,
        options.wardrobe,
        boneMats
      );

      for (let col = 0; col < EIGHT_DIRECTIONS.length; col++) {
        const dir = EIGHT_DIRECTIONS[col];
        cellImg.data.fill(0);
        const stats = swRenderer.render(
          null,
          cellSize,
          cellSize,
          merged,
          { yaw: dir.yawRad, pitch: pitchRad, zoom: 1.05 },
          {
            wireframe: false,
            shaded: true,
            showGrid: false,
            showHeightRuler: false,
            showJoints: false,
            showSymmetryGuide: false,
            colorMode: 'skin',
            projection: 'orthographic',
            transparentBackground: true,
            useVertexColorsDirectly: true,
          },
          cellImg
        );
        if (stats.foregroundPixels > 40) nonEmptyFrames++;

        // Blit cell into atlas at (col * cellSize, row * cellSize)
        const dstX0 = col * cellSize;
        const dstY0 = row * cellSize;
        for (let y = 0; y < cellSize; y++) {
          const srcRowStart = y * cellSize * 4;
          const dstRowStart = ((dstY0 + y) * atlasWidth + dstX0) * 4;
          atlasPixels.set(
            cellImg.data.subarray(srcRowStart, srcRowStart + cellSize * 4),
            dstRowStart
          );
        }
      }
    }
  } finally {
    mixer.stopAllAction();
    built.skeleton.dispose();
  }

  const manifest: SpriteSheetManifest = {
    characterName: charName,
    animationName: animName,
    cellSize,
    columns: 8,
    rows,
    atlasWidth,
    atlasHeight,
    fps,
    directions: EIGHT_DIRECTIONS.map((d) => d.id),
    rendererUsed: 'software-zbuffer',
    nonEmptyFrames,
  };

  return {
    manifest,
    tresContent: buildGodotSpriteFramesTres(manifest),
    manifestJson: JSON.stringify(manifest, null, 2),
    pixels: atlasPixels,
  };
}

function buildPieceSkinnedMesh(
  piece: WardrobePieceResult,
  skeleton: THREE.Skeleton
): THREE.SkinnedMesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(piece.mesh.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(piece.mesh.normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(piece.mesh.uvs, 2));
  if (piece.mesh.colors) {
    geo.setAttribute('color', new THREE.BufferAttribute(piece.mesh.colors, 3));
  }
  geo.setIndex(new THREE.BufferAttribute(piece.mesh.indices, 1));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(piece.skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(piece.skinWeights, 4));

  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: piece.roughness,
    metalness: piece.metalness,
    clearcoat: piece.clearcoat ?? 0,
    clearcoatRoughness: 0.32,
    sheen: piece.sheen ?? 0,
    sheenRoughness: piece.slot === 'hair' ? 0.56 : 0.72,
    sheenColor: new THREE.Color(piece.sheenColorHex ?? '#d4b68c'),
    anisotropy: piece.anisotropy ?? 0,
    specularIntensity: piece.slot === 'hair' ? 0.72 : 1.0,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.bind(skeleton);
  return mesh;
}

/**
 * Hardware-accelerated Three.js orthographic 8-direction spritesheet rasterizer
 * producing a crisp transparent PNG atlas + Godot 4 `SpriteFrames` `.tres`.
 * Falls back cleanly to `render8DirSpriteSheetSoftware` if WebGL is unavailable.
 */
export async function export8DirSpriteSheet(
  bodyMesh: MeshData,
  landmarks: AnatomicalLandmark[],
  options: SpriteSheetExportOptions = {}
): Promise<SpriteSheetExportResult> {
  if (typeof document === 'undefined') {
    return render8DirSpriteSheetSoftware(bodyMesh, landmarks, options);
  }

  const cellSize = Math.max(64, Math.min(256, options.cellSize ?? 128));
  const rows = Math.max(1, Math.min(8, options.framesPerDirection ?? 4));
  const pitchRad = options.pitchRad ?? 0.36;
  const animName: CoreRpgAnimationName = options.animationName ?? 'Walk';
  const fps = options.fps ?? 8;
  const skinParams = options.skinParams ?? DEFAULT_SKIN_PBR_PARAMS;
  const charName =
    (options.characterName ?? 'rpgforge_hero')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'rpgforge_hero';

  const atlasWidth = cellSize * 8;
  const atlasHeight = cellSize * rows;

  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
  } catch {
    renderer = null;
  }

  if (!renderer) {
    const sw = render8DirSpriteSheetSoftware(bodyMesh, landmarks, options);
    const canvas = document.createElement('canvas');
    canvas.width = sw.manifest.atlasWidth;
    canvas.height = sw.manifest.atlasHeight;
    const ctx = canvas.getContext('2d');
    if (ctx && sw.pixels) {
      const id = ctx.createImageData(sw.manifest.atlasWidth, sw.manifest.atlasHeight);
      id.data.set(sw.pixels);
      ctx.putImageData(id, 0, 0);
    }
    const pngBlob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((b) => resolve(b ?? new Blob()), 'image/png')
    );
    return { ...sw, pngBlob };
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(1);
  renderer.setSize(cellSize, cellSize, false);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  pmrem.dispose();

  const skinTex = createProceduralSkinTextures(256, { ...skinParams, size: 256 });
  const skinProfile = skinTex.profile ?? SKIN_PROFILES.human;

  scene.add(new THREE.HemisphereLight(0xdbe6f6, 0x3b3127, 1.05));
  const key = new THREE.DirectionalLight(0xfff1dc, 2.0);
  key.position.set(2.4, 3.8, 3.2);
  scene.add(key);
  const rim = new THREE.DirectionalLight(skinProfile.rimHex, 1.0);
  rim.position.set(-1.5, 2.4, -3.0);
  scene.add(rim);

  const built = buildThreeSkeletonFromLandmarks(landmarks);
  const wardrobe = options.wardrobe;
  const activeBody = wardrobe?.maskedBodyMesh ?? bodyMesh;
  const skinning = wardrobe?.bodySkinning;

  const disposableMeshes: THREE.SkinnedMesh[] = [];
  if (activeBody.indices.length > 0) {
    const bodyGeo = new THREE.BufferGeometry();
    bodyGeo.setAttribute('position', new THREE.BufferAttribute(activeBody.positions, 3));
    bodyGeo.setAttribute('normal', new THREE.BufferAttribute(activeBody.normals, 3));
    bodyGeo.setAttribute('uv', new THREE.BufferAttribute(activeBody.uvs, 2));
    bodyGeo.setIndex(new THREE.BufferAttribute(activeBody.indices, 1));
    const vCol = computeAnatomicalSkinColors(activeBody, landmarks, undefined, {
      profileId: skinParams.skinProfile,
      colorHex: skinParams.colorHex,
      luminosity: skinParams.luminosity,
    });
    bodyGeo.setAttribute('color', new THREE.BufferAttribute(vCol, 3));
    if (skinning) {
      bodyGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinning.skinIndices, 4));
      bodyGeo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinning.skinWeights, 4));
    }
    const bodyMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.64,
      metalness: SKIN_MATERIAL_DEFAULTS.metalness,
      sheen: SKIN_MATERIAL_DEFAULTS.sheen,
      sheenRoughness: SKIN_MATERIAL_DEFAULTS.sheenRoughness,
      sheenColor: new THREE.Color(skinProfile.rimHex),
      clearcoat: skinProfile.clearcoat * 0.55,
      clearcoatRoughness: 0.38,
    });
    applyTriplanarSkinShader(bodyMat, skinTex, {
      characterHeight: bodyMesh.bounds.max[1] || 1.72,
    });
    const bodySkinned = new THREE.SkinnedMesh(bodyGeo, bodyMat);
    bodySkinned.frustumCulled = false;
    bodySkinned.add(built.rootBone);
    bodySkinned.bind(built.skeleton);
    scene.add(bodySkinned);
    disposableMeshes.push(bodySkinned);
  } else {
    scene.add(built.rootBone);
  }

  for (const piece of wardrobe?.pieces ?? []) {
    const pm = buildPieceSkinnedMesh(piece, built.skeleton);
    scene.add(pm);
    disposableMeshes.push(pm);
  }

  const maxH = Math.max(1.4, bodyMesh.bounds.max[1] || 1.75);
  const halfH = maxH * 0.62;
  const cam = new THREE.OrthographicCamera(-halfH, halfH, halfH, -halfH, 0.05, 20);
  const targetY = maxH * 0.51;
  const camDist = 3.6;

  const clips = buildCoreHumanoidAnimationClips(landmarks);
  const activeClip = clips.find((c) => c.name === animName) ?? clips[0];
  const mixer = new THREE.AnimationMixer(built.rootBone);
  const action = mixer.clipAction(activeClip);
  action.reset().play();

  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = atlasWidth;
  atlasCanvas.height = atlasHeight;
  const ctx = atlasCanvas.getContext('2d');

  try {
    for (let row = 0; row < rows; row++) {
      const t = rows === 1 ? 0 : (row / rows) * activeClip.duration;
      mixer.setTime(t);
      built.rootBone.updateMatrixWorld(true);
      built.skeleton.update();

      for (let col = 0; col < EIGHT_DIRECTIONS.length; col++) {
        const dir = EIGHT_DIRECTIONS[col];
        cam.position.set(
          Math.sin(dir.yawRad) * Math.cos(pitchRad) * camDist,
          targetY + Math.sin(pitchRad) * camDist,
          Math.cos(dir.yawRad) * Math.cos(pitchRad) * camDist
        );
        cam.lookAt(0, targetY, 0);
        cam.updateProjectionMatrix();

        renderer.render(scene, cam);
        if (ctx) {
          ctx.drawImage(
            renderer.domElement,
            col * cellSize,
            row * cellSize,
            cellSize,
            cellSize
          );
        }
      }
    }

    const pngBlob = await new Promise<Blob>((resolve) =>
      atlasCanvas.toBlob((b) => resolve(b ?? new Blob()), 'image/png')
    );

    const manifest: SpriteSheetManifest = {
      characterName: charName,
      animationName: animName,
      cellSize,
      columns: 8,
      rows,
      atlasWidth,
      atlasHeight,
      fps,
      directions: EIGHT_DIRECTIONS.map((d) => d.id),
      rendererUsed: 'webgl-orthographic',
      nonEmptyFrames: rows * 8,
    };

    return {
      manifest,
      tresContent: buildGodotSpriteFramesTres(manifest),
      manifestJson: JSON.stringify(manifest, null, 2),
      pngBlob,
    };
  } finally {
    mixer.stopAllAction();
    built.skeleton.dispose();
    for (const dm of disposableMeshes) {
      dm.geometry.dispose();
      (dm.material as THREE.Material).dispose();
    }
    skinTex.dispose();
    envTex.dispose();
    renderer.dispose();
  }
}

export function downloadTextFile(text: string, filename: string, mime = 'text/plain'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
