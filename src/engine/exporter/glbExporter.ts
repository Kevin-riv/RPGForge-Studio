import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { AnatomicalLandmark, MeshData } from '../types';
import {
  BONE_INDEX_BY_ID,
  computeHumanoidSkinWeights,
  SkinningData,
} from '../procedural/skinning';
import {
  buildCoreHumanoidAnimationClips,
  buildThreeSkeletonFromLandmarks,
} from '../procedural/animations';
import {
  computeAnatomicalSkinColors,
  createProceduralSkinTextures,
  DEFAULT_SKIN_PBR_PARAMS,
  ProceduralSkinTextureSet,
  SKIN_MATERIAL_DEFAULTS,
  SKIN_PROFILES,
  SkinPbrParams,
} from '../renderer/skinLayer';
import { AssembledWardrobeBundle } from '../procedural/wardrobe/clothingGenerator';
import {
  buildEyeAndLashGlbParts,
  createBakedEyeCanvasTexture,
  HeadFrameMetrics,
} from '../procedural/quadAnatomy/faceLab';
import { BodyPhysicsParams, EarParams, FaceLabParams } from '../procedural/quadAnatomy/params';
import {
  DEFAULT_LIVELY_BODY_PHYSICS,
  injectVrmcSpringBoneIntoGlb,
  SoftBodyWeightContext,
} from '../procedural/softBodyPhysics';

export interface GlbExportOptions {
  characterName?: string;
  skinParams?: SkinPbrParams;
  includeAnimations?: boolean;
  wardrobe?: AssembledWardrobeBundle;
  faceLab?: FaceLabParams;
  subTags?: ArrayLike<number>;
  earParams?: EarParams;
  faceFrame?: HeadFrameMetrics;
  bodyPhysics?: BodyPhysicsParams;
  softBodyContext?: SoftBodyWeightContext;
}

export interface GlbExportResult {
  buffer: ArrayBuffer;
  blob: Blob;
  filename: string;
  byteLength: number;
  boneCount: number;
  animationCount: number;
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
  skinning: SkinningData;
}

/**
 * Polyfills `FileReader.readAsArrayBuffer` in headless Node environments where
 * Three.js `GLTFExporter` binary serialization relies on `FileReader` to convert Blobs.
 */
function ensureBlobArrayBufferFileReader(): (() => void) | null {
  if (typeof globalThis.FileReader !== 'undefined') return null;
  class NodeBlobFileReader {
    result: ArrayBuffer | null = null;
    onloadend: (() => void) | null = null;
    onerror: ((err: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onloadend?.();
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }
  }
  (globalThis as unknown as { FileReader: unknown }).FileReader = NodeBlobFileReader;
  return () => {
    delete (globalThis as unknown as { FileReader?: unknown }).FileReader;
  };
}

function buildExportTextureVariant(
  src: THREE.DataTexture,
  repeat: number
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const imgData = src.image as { data?: Uint8Array; width?: number; height?: number } | undefined;
  if (!imgData?.data || !imgData.width || !imgData.height) return null;

  const w = imgData.width;
  const h = imgData.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imageData = ctx.createImageData(w, h);
  imageData.data.set(imgData.data);
  ctx.putImageData(imageData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Exports a rigged RPGForge procedural character (`m04.2` or `m02.5`) to a
 * glTF 2.0 / Godot 4.2+ compatible binary `.glb` containing:
 * - `COLOR_0` anatomical SSS/vascular vertex colors
 * - `JOINTS_0` & `WEIGHTS_0` skin attributes bound to the 24-bone hierarchy
 * - Embedded tiled skin PBR `normalTexture` + `metallicRoughnessTexture` + `occlusionTexture`
 * - Core RPG `AnimationClip[]` (`Rest`, `Idle`, `Walk`, `Run`, `Slash (1H)`, `Two-Hand Strike`, `Cast`, `Block`)
 */
export async function exportCharacterToGlb(
  mesh: MeshData,
  landmarks: AnatomicalLandmark[],
  options: GlbExportOptions = {}
): Promise<GlbExportResult> {
  const skinParams = options.skinParams ?? DEFAULT_SKIN_PBR_PARAMS;
  const includeAnimations = options.includeAnimations ?? true;
  const rawName = (options.characterName ?? 'rpgforge_character')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const charName = rawName || 'rpgforge_character';

  const wardrobe = options.wardrobe;
  const bodyMesh = wardrobe?.maskedBodyMesh ?? mesh;
  const softBodyCtx = options.softBodyContext
    ? { ...options.softBodyContext, subTags: options.softBodyContext.subTags ?? options.subTags }
    : options.subTags
    ? { sexBlend: 1, chestVolume: 0.56, chestProjection: 0.58, gluteVolume: 0.6, thighVolume: 0.54, subTags: options.subTags }
    : undefined;
  const skinning =
    wardrobe?.bodySkinning ?? computeHumanoidSkinWeights(mesh, landmarks, softBodyCtx);

  const builtSkel = buildThreeSkeletonFromLandmarks(landmarks, mesh, softBodyCtx);
  const rootGroup = new THREE.Group();
  rootGroup.name = charName;

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];

  let totalVertices = 0;
  let totalTriangles = 0;
  let meshCount = 0;

  let texSet: ProceduralSkinTextureSet | null = null;
  let normalTex: THREE.CanvasTexture | null = null;
  let roughTex: THREE.CanvasTexture | null = null;
  let aoTex: THREE.CanvasTexture | null = null;
  const profile = SKIN_PROFILES[skinParams.skinProfile] ?? SKIN_PROFILES.human;

  if (bodyMesh.indices.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(bodyMesh.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(bodyMesh.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(bodyMesh.uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(bodyMesh.indices, 1));

    const vColors = computeAnatomicalSkinColors(bodyMesh, landmarks, undefined, {
      profileId: skinParams.skinProfile,
      colorHex: skinParams.colorHex,
      luminosity: skinParams.luminosity,
      nostrilShade: options.faceLab?.nostrilShade,
      subTags: options.subTags,
      faceFrame: options.faceFrame,
    });
    geo.setAttribute('color', new THREE.BufferAttribute(vColors, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinning.skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinning.skinWeights, 4));

    if (typeof document !== 'undefined') {
      texSet = createProceduralSkinTextures(256, { ...skinParams, size: 256 });
      const tileRepeat = Math.max(4, Math.round(skinParams.repeat * 6));
      normalTex = buildExportTextureVariant(texSet.normalMap, tileRepeat);
      roughTex = buildExportTextureVariant(texSet.roughnessMap, tileRepeat);
      aoTex = buildExportTextureVariant(texSet.aoMap, tileRepeat);
    }

    const mat = new THREE.MeshStandardMaterial({
      name: `rpgforge_skin_${profile.id}`,
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.68,
      metalness: SKIN_MATERIAL_DEFAULTS.metalness,
      normalMap: normalTex ?? undefined,
      normalScale: new THREE.Vector2(
        0.22 + skinParams.normalStrength * 0.25,
        0.22 + skinParams.normalStrength * 0.25
      ),
      roughnessMap: roughTex ?? undefined,
      aoMap: aoTex ?? undefined,
      aoMapIntensity: 0.28 + skinParams.diffuseStrength * 0.35,
    });

    const skinned = new THREE.SkinnedMesh(geo, mat);
    skinned.name = `${charName}_body`;
    skinned.add(builtSkel.rootBone);
    skinned.bind(builtSkel.skeleton);
    rootGroup.add(skinned);
    disposableGeos.push(geo);
    disposableMats.push(mat);

    totalVertices += bodyMesh.positions.length / 3;
    totalTriangles += bodyMesh.indices.length / 3;
    meshCount++;
  } else {
    rootGroup.add(builtSkel.rootBone);
  }

  for (const piece of wardrobe?.pieces ?? []) {
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(piece.mesh.positions, 3));
    pGeo.setAttribute('normal', new THREE.BufferAttribute(piece.mesh.normals, 3));
    pGeo.setAttribute('uv', new THREE.BufferAttribute(piece.mesh.uvs, 2));
    if (piece.mesh.colors) {
      pGeo.setAttribute('color', new THREE.BufferAttribute(piece.mesh.colors, 3));
    }
    pGeo.setIndex(new THREE.BufferAttribute(piece.mesh.indices, 1));
    pGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(piece.skinIndices, 4));
    pGeo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(piece.skinWeights, 4));

    const pMat = new THREE.MeshStandardMaterial({
      name: `rpgforge_${piece.id}`,
      color: 0xffffff,
      vertexColors: Boolean(piece.mesh.colors),
      roughness: piece.roughness,
      metalness: piece.metalness,
    });

    const pSkinned = new THREE.SkinnedMesh(pGeo, pMat);
    pSkinned.name = `${charName}_${piece.id}`;
    pSkinned.bind(builtSkel.skeleton);
    rootGroup.add(pSkinned);
    disposableGeos.push(pGeo);
    disposableMats.push(pMat);

    totalVertices += piece.mesh.positions.length / 3;
    totalTriangles += piece.mesh.indices.length / 3;
    meshCount++;
  }

  let eyeTex: THREE.CanvasTexture | null = null;
  if (options.faceLab && landmarks.length >= 24) {
    const headIdx = BONE_INDEX_BY_ID.head;
    const faceParts = buildEyeAndLashGlbParts({
      mesh,
      landmarks,
      subTags: options.subTags,
      faceLab: options.faceLab,
      earParams: options.earParams,
    });
    eyeTex = createBakedEyeCanvasTexture(options.faceLab.eyeColorHex);
    const eyeMat = new THREE.MeshStandardMaterial({
      name: `${charName}_eyes_mat`,
      color: eyeTex ? 0xffffff : new THREE.Color(options.faceLab.eyeColorHex),
      map: eyeTex ?? undefined,
      roughness: 0.12,
      metalness: 0.04,
    });
    const lashMat = new THREE.MeshStandardMaterial({
      name: `${charName}_lashes_mat`,
      color: 0x171412,
      roughness: 0.68,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const browMat = new THREE.MeshStandardMaterial({
      name: `${charName}_brows_mat`,
      color: new THREE.Color(options.faceLab.browColorHex),
      roughness: 0.74,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const earMat = new THREE.MeshStandardMaterial({
      name: `${charName}_ears_mat`,
      color: new THREE.Color(skinParams.colorHex),
      vertexColors: true,
      roughness: 0.66,
      metalness: SKIN_MATERIAL_DEFAULTS.metalness,
      side: THREE.DoubleSide,
    });
    const lidMat = new THREE.MeshStandardMaterial({
      name: `${charName}_lids_mat`,
      color: new THREE.Color(skinParams.colorHex),
      vertexColors: true,
      roughness: 0.64,
      metalness: SKIN_MATERIAL_DEFAULTS.metalness,
      side: THREE.DoubleSide,
    });
    disposableMats.push(eyeMat, lashMat, browMat, earMat, lidMat);

    for (const part of faceParts) {
      const g = part.geometry;
      const vCnt = (g.getAttribute('position') as THREE.BufferAttribute).count;
      const sIdx = new Uint16Array(vCnt * 4);
      const sWgt = new Float32Array(vCnt * 4);
      for (let i = 0; i < vCnt; i++) {
        sIdx[i * 4] = headIdx;
        sWgt[i * 4] = 1;
      }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sWgt, 4));

      const partMat =
        part.kind === 'eye'
          ? eyeMat
          : part.kind === 'brow'
          ? browMat
          : part.kind === 'ear'
          ? earMat
          : part.kind === 'lid'
          ? lidMat
          : lashMat;
      const sm = new THREE.SkinnedMesh(g, partMat);
      sm.name = `${charName}_${part.name}`;
      sm.bind(builtSkel.skeleton);
      rootGroup.add(sm);
      disposableGeos.push(g);

      totalVertices += vCnt;
      totalTriangles += g.index ? g.index.count / 3 : vCnt / 3;
      meshCount++;
    }
  }

  const clips = includeAnimations ? buildCoreHumanoidAnimationClips(landmarks) : [];

  const cleanupReader = ensureBlobArrayBufferFileReader();
  const exporter = new GLTFExporter();
  try {
    const rawBuffer = (await exporter.parseAsync(rootGroup, {
      binary: true,
      animations: clips,
      onlyVisible: true,
      includeCustomExtensions: false,
    })) as ArrayBuffer;

    const buffer = injectVrmcSpringBoneIntoGlb(
      rawBuffer,
      landmarks,
      options.bodyPhysics ?? DEFAULT_LIVELY_BODY_PHYSICS
    );

    const blob = new Blob([buffer], { type: 'model/gltf-binary' });
    return {
      buffer,
      blob,
      filename: `${charName}.glb`,
      byteLength: buffer.byteLength,
      boneCount: builtSkel.bones.length,
      animationCount: clips.length,
      meshCount,
      vertexCount: totalVertices,
      triangleCount: totalTriangles,
      skinning,
    };
  } finally {
    cleanupReader?.();
    builtSkel.skeleton.dispose();
    for (const dg of disposableGeos) dg.dispose();
    for (const dm of disposableMats) dm.dispose();
    eyeTex?.dispose();
    normalTex?.dispose();
    roughTex?.dispose();
    aoTex?.dispose();
    texSet?.dispose();
  }
}

export interface ParsedGlbSummary {
  magic: number;
  version: number;
  totalBytes: number;
  json: Record<string, unknown>;
}

/**
 * Decodes the glTF 2.0 binary header & JSON chunk from a `.glb` ArrayBuffer for inspection/testing.
 */
export function parseGlbBinaryJson(buffer: ArrayBuffer): ParsedGlbSummary {
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const totalBytes = view.getUint32(8, true);
  const chunkLength = view.getUint32(12, true);
  const chunkType = view.getUint32(16, true);
  if (magic !== 0x46546c67) {
    throw new Error(`Invalid GLB magic header: 0x${magic.toString(16)}`);
  }
  if (chunkType !== 0x4e4f534a) {
    throw new Error(`Expected first GLB chunk to be JSON, got 0x${chunkType.toString(16)}`);
  }
  const bytes = new Uint8Array(buffer, 20, chunkLength);
  const text = new TextDecoder().decode(bytes);
  return {
    magic,
    version,
    totalBytes,
    json: JSON.parse(text) as Record<string, unknown>,
  };
}

export function downloadGlbBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
