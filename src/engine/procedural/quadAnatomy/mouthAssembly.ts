import * as THREE from 'three';
import type { MeshData, AnatomicalLandmark } from '../../types';
import type { FaceLabParams } from './params';
import { measureHeadFrame, sampleAnteriorSurfaceZ } from './faceLab';

export interface MouthAssembly {
  group: THREE.Group;
  jawPivot: THREE.Group;
  maxillaGroup: THREE.Group;
  mandibleGroup: THREE.Group;
  upperTeethMesh: THREE.Mesh;
  lowerTeethMesh: THREE.Mesh;
  tongueMesh: THREE.Mesh;
  pharynxMesh: THREE.Mesh;
  materials: THREE.Material[];
  geometries: THREE.BufferGeometry[];
  dispose: () => void;
}

/**
 * Procedural generator for realistic parabolic dental arches:
 * smooth horseshoe gingival ridge cradling 14 individually sculpted 3D beveled tooth crowns
 * (central/lateral incisors, canines, premolars & molars) with real interdental gaps & embrasure AO.
 */
function buildDentalArchGeometry(args: {
  isUpper: boolean;
  archHalfW: number;
  archDepth: number;
  archHeight: number;
  gumHeight: number;
  isClay?: boolean;
}): THREE.BufferGeometry {
  const { isUpper, archHalfW, archDepth, archHeight, gumHeight, isClay = false } = args;

  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const sign = isUpper ? 1.0 : -1.0;

  // Correct outward normal (+Z at center theta=0, +X at right theta=+PI/2):
  const archFrame = (theta: number) => {
    // Smooth rounded horseshoe (ellipse curve): keeps front 6 teeth plump & prominent across mouth width
    // while curving premolars and molars naturally back toward the throat
    const x = archHalfW * Math.sin(theta);
    const z = archDepth * (Math.cos(theta) - 1.0);
    const dxdt = archHalfW * Math.cos(theta);
    const dzdt = -archDepth * Math.sin(theta);
    const len = Math.hypot(dxdt, dzdt) || 1;
    const tx = dxdt / len;
    const tz = dzdt / len;
    return { x, z, tx, tz, nx: -tz, nz: tx };
  };

  // -------------------------------------------------------------------------
  // PART 1: Smooth Horseshoe Gingival (Gum) Ridge cradling tooth roots
  // -------------------------------------------------------------------------
  const gUSegs = 64;
  const maxTheta = Math.PI * 0.47;
  const gProfile: Array<{ rOff: number; yFrac: number; col: [number, number, number] }> = [
    { rOff: -0.0024, yFrac: 1.05, col: isClay ? [0.70, 0.66, 0.63] : [0.46, 0.17, 0.19] }, // Inner palatal/sublingual anchor
    { rOff: -0.0020, yFrac: 0.42, col: isClay ? [0.75, 0.71, 0.68] : [0.58, 0.25, 0.27] }, // Lingual alveolar collar
    { rOff: 0.0000, yFrac: 0.16, col: isClay ? [0.77, 0.73, 0.70] : [0.66, 0.30, 0.31] }, // Crest between teeth
    { rOff: 0.0022, yFrac: 0.45, col: isClay ? [0.75, 0.71, 0.68] : [0.58, 0.25, 0.27] }, // Facial labial gum bulge
    { rOff: 0.0014, yFrac: 1.05, col: isClay ? [0.70, 0.66, 0.63] : [0.46, 0.17, 0.19] }, // Outer sulcus root
  ];
  const gStride = gUSegs + 1;
  const gumBaseIdx = 0;

  for (let iv = 0; iv < gProfile.length; iv++) {
    const prof = gProfile[iv];
    for (let iu = 0; iu <= gUSegs; iu++) {
      const u = iu / gUSegs;
      const theta = (-1.0 + 2.0 * u) * maxTheta;
      const ap = archFrame(theta);
      // Subtle festooning wave (14 slots) where gum scallops around each tooth root
      const festoon = Math.cos(((u * 14) % 1.0) * Math.PI * 2) * 0.00042;
      const px = ap.x + ap.nx * prof.rOff;
      const pz = ap.z + ap.nz * prof.rOff;
      const py = sign * (archHeight * 0.76 + gumHeight * prof.yFrac + festoon);

      positions.push(px, py, pz);
      colors.push(prof.col[0], prof.col[1], prof.col[2]);
      uvs.push(u, iv / (gProfile.length - 1));
    }
  }

  for (let iv = 0; iv < gProfile.length - 1; iv++) {
    for (let iu = 0; iu < gUSegs; iu++) {
      const a = gumBaseIdx + iv * gStride + iu;
      const b = a + 1;
      const c = a + gStride;
      const d = c + 1;
      if (isUpper) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  // -------------------------------------------------------------------------
  // PART 2: 14 Broad Plump Rounded 3D Tooth Crowns per Arch
  // (7 right + 7 left, fuller chiclet proportions kissing at contact points with soft V-creases)
  // -------------------------------------------------------------------------
  const teethPerArch = 14;
  const crownRings = 6;
  const crownSlices = 12;

  for (let iTooth = 0; iTooth < teethPerArch; iTooth++) {
    const slotCenterU = (iTooth + 0.5) / teethPerArch;
    const thetaC = (-0.95 + 1.90 * slotCenterU) * maxTheta;
    const ap = archFrame(thetaC);

    // Anatomical tooth size gradation (central incisors broad & rounded, laterals slightly narrower, canines gently pointed)
    const distFromCenter = Math.abs(iTooth - (teethPerArch - 1) * 0.5);
    const isCentral = distFromCenter < 1.0;
    const isLateral = distFromCenter >= 1.0 && distFromCenter < 2.0;
    const isCanine = distFromCenter >= 2.0 && distFromCenter < 3.0;
    const isMolar = distFromCenter >= 4.0;

    // Arc step between adjacent teeth centers
    const thetaStep = (1.90 / teethPerArch) * maxTheta;
    const apPrev = archFrame(thetaC - thetaStep * 0.5);
    const apNext = archFrame(thetaC + thetaStep * 0.5);
    const slotArcW = Math.hypot(apNext.x - apPrev.x, apNext.z - apPrev.z);

    // Plump kissing crowns (widthScale ~0.52) with rounded mesial/distal corners create natural V-embrasures without skinny peg gaps!
    const widthScale = isCentral ? 0.52 : isLateral ? 0.48 : isCanine ? 0.49 : 0.51;
    const halfW = slotArcW * widthScale * (isCentral ? 1.08 : isLateral ? 0.94 : 1.0);
    const halfThick = archHalfW * (isMolar ? 0.135 : isCanine ? 0.102 : 0.088);
    const crownH = archHeight * (isUpper
      ? (isCentral ? 1.06 : isLateral ? 0.94 : isCanine ? 1.06 : isMolar ? 0.84 : 0.92)
      : (isCentral ? 0.96 : isLateral ? 0.96 : isCanine ? 1.04 : isMolar ? 0.84 : 0.92));

    const crownStartIdx = positions.length / 3;

    for (let ir = 0; ir <= crownRings; ir++) {
      const v = ir / crownRings;
      const yProfile =
        v < 0.84
          ? crownH * (1.10 - (v / 0.84) * 1.10)
          : -crownH * 0.03 * Math.sin(((v - 0.84) / 0.16) * Math.PI * 0.5);

      // Gentle plump chiclet silhouette: stays wide through crown body, softly rounds at biting corners
      let radW = 0.88 + 0.14 * Math.sin(Math.min(1, v / 0.85) * Math.PI * 0.90);
      let radT = 0.82 + 0.20 * Math.sin(Math.min(1, v / 0.78) * Math.PI * 0.88);
      if (v > 0.70) {
        const tipFade = (v - 0.70) / 0.30;
        radW *= 1.0 - 0.26 * tipFade * tipFade;
        radT *= 1.0 - 0.74 * tipFade;
      }
      if (ir === crownRings) {
        radW = 0.04;
        radT = 0.04;
      }

      // Soft warm ivory ceramic shading (matches reference 17.43.34!)
      const neckAo = 0.80 + 0.20 * Math.min(1, v * 1.5);
      const enamelShade = isClay
        ? 0.76 + 0.14 * Math.min(1, v * 1.4)
        : 0.90 * neckAo;

      for (let is = 0; is <= crownSlices; is++) {
        const sAngle = (is / crownSlices) * Math.PI * 2;
        const cosA = Math.cos(sAngle);
        const sinA = Math.sin(sAngle);

        // Superquadric rounding gives smooth, polished chiclet tooth faces
        const sqCos = Math.sign(cosA) * Math.pow(Math.abs(cosA), 0.55);
        const sqSin = Math.sign(sinA) * Math.pow(Math.abs(sinA), 0.65);

        const localTan = sqCos * halfW * radW;
        const localOut = sqSin * halfThick * radT * (sinA < 0 ? 0.72 : 1.12);
        const caninePeak = isCanine && v > 0.76 ? -0.00045 * (1.0 - Math.abs(sqCos)) : 0;

        const px = ap.x + ap.tx * localTan + ap.nx * localOut;
        const pz = ap.z + ap.tz * localTan + ap.nz * localOut;
        const py = sign * (yProfile + caninePeak);

        positions.push(px, py, pz);

        const sideShadow = isClay ? 1.0 : 0.84 + 0.16 * Math.abs(sinA);
        if (isClay) {
          colors.push(enamelShade, enamelShade * 0.96, enamelShade * 0.92);
        } else {
          colors.push(
            enamelShade * sideShadow,
            enamelShade * 0.97 * sideShadow,
            enamelShade * 0.90 * sideShadow
          );
        }
        uvs.push(is / crownSlices, v);
      }
    }

    const cStride = crownSlices + 1;
    for (let ir = 0; ir < crownRings; ir++) {
      for (let is = 0; is < crownSlices; is++) {
        const a = crownStartIdx + ir * cStride + is;
        const b = a + 1;
        const c = a + cStride;
        const d = c + 1;
        if (isUpper) {
          indices.push(a, b, c, b, d, c);
        } else {
          indices.push(a, c, b, b, c, d);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Procedural tongue geometry with natural ellipsoidal convexity, rounded apex tip,
 * gentle median sulcus depression, and moist fleshy surface shading.
 */
function buildTongueGeometry(args: {
  width: number;
  length: number;
  height: number;
  isClay?: boolean;
}): THREE.BufferGeometry {
  const { width, length, height, isClay = false } = args;
  const uSegs = 20;
  const vSegs = 14;

  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs; // 0 = anterior tip resting behind incisors, 1 = tongue base / root
    const z = -v * length;

    // Width envelope: rounded tapered tip at v=0, expands to full width at mid-body v=0.5, anchors at base
    const tipTaper = Math.sin(Math.pow(v, 0.52) * Math.PI * 0.72);
    const curW = width * Math.max(0.22, tipTaper);

    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      const t = -1.0 + 2.0 * u; // -1 (right margin) .. 0 (center) .. +1 (left margin)
      const x = t * curW;

      // Transverse arching: domed convex cross-section peaking at center
      const dome = Math.sqrt(Math.max(0, 1.0 - t * t));
      // Natural dorsal median sulcus groove down the center (x = 0)
      const sulcus = -0.0012 * Math.exp(-Math.pow(t / 0.22, 2)) * (1.0 - 0.35 * v);

      const y = (dome * height + sulcus) * (1.0 - 0.25 * Math.pow(v, 1.4));

      positions.push(x, y, z);

      // Rich natural coral-rose mucosa (never washed-out neon pink)
      let cr: number;
      let cg: number;
      let cb: number;
      if (isClay) {
        cr = 0.72; cg = 0.67; cb = 0.64;
      } else {
        const ao = (0.76 + 0.24 * dome) * (1.0 - 0.28 * Math.exp(-Math.pow(t / 0.22, 2)));
        cr = 0.60 * ao;
        cg = 0.24 * ao;
        cb = 0.24 * ao;
      }
      colors.push(cr, cg, cb);
      uvs.push(u, v);
    }
  }

  const stride = uSegs + 1;
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Deep concave pharyngeal cavity dome acting as a light-absorbing throat trap.
 * Prevents seeing into the skull or through the neck when the mouth opens wide.
 */
function buildPharynxDomeGeometry(args: {
  width: number;
  height: number;
  depth: number;
}): THREE.BufferGeometry {
  const { width, height, depth } = args;
  const uSegs = 20;
  const vSegs = 12;

  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs; // 0 = front oral entry rim, 1 = closed posterior pharyngeal apex
    const z = -v * depth;
    const rimScale = Math.cos(v * Math.PI * 0.5);

    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      const th = u * Math.PI * 2;
      const x = Math.cos(th) * (width * 0.5) * rimScale;
      const y = Math.sin(th) * (height * 0.5) * rimScale;

      positions.push(x, y, z);
      // Deep light-absorbing burgundy/black velvet throat interior matching mouthbag back wall
      colors.push(0.015, 0.004, 0.005);
      uvs.push(u, v);
    }
  }

  const stride = uSegs + 1;
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the complete procedural oral apparatus (maxilla dental arch, mandible dental arch,
 * tongue, pharynx cavity bag, and TMJ jaw hinge pivot) calibrated to the character's facial frame.
 */
export function buildProceduralMouthAssembly(args: {
  mesh: MeshData;
  landmarks?: readonly AnatomicalLandmark[];
  subTags?: ArrayLike<number>;
  faceLab: FaceLabParams;
  clippingPlanes?: THREE.Plane[];
  isClay?: boolean;
}): MouthAssembly {
  const { mesh, landmarks, subTags, faceLab, clippingPlanes = [], isClay = false } = args;
  const frame = measureHeadFrame(mesh, landmarks, subTags);

  const group = new THREE.Group();
  group.name = 'rpgforge-mouth-assembly';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // PBR dental material with enamel sheen and clay mode support
  const teethMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: isClay ? 0.65 : 0.30,
    metalness: 0.02,
    clearcoat: isClay ? 0 : 0.35,
    clearcoatRoughness: 0.24,
    side: THREE.DoubleSide,
    clippingPlanes,
  });
  materials.push(teethMaterial);

  // Soft velvety mucosal tongue material
  const tongueMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: isClay ? 0.68 : 0.58,
    metalness: 0.0,
    sheen: isClay ? 0 : 0.18,
    sheenColor: new THREE.Color(0xb85656),
    side: THREE.DoubleSide,
    clippingPlanes,
  });
  materials.push(tongueMaterial);

  // Deep matte light-absorbing posterior throat material
  const pharynxMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.98,
    metalness: 0.0,
    side: THREE.DoubleSide,
    clippingPlanes,
  });
  materials.push(pharynxMaterial);

  // Sample outer anterior lip/philtrum Z strictly excluding SUBTAG_ORAL_BAG (24) cavity vertices
  // so deep pharynx/palate geometry never pulls the dental arches backward toward the neck.
  const headScale = frame.headH / 0.235;
  let outerLipMaxZ = -Infinity;
  let outerPhiltrumSumZ = 0;
  let outerPhiltrumW = 0;
  const vCount = mesh.positions.length / 3;
  for (let i = 0; i < vCount; i++) {
    if (subTags && subTags[i] === 24) continue;
    const x = mesh.positions[i * 3];
    const y = mesh.positions[i * 3 + 1];
    const z = mesh.positions[i * 3 + 2];
    if (z < 0.03) continue;
    const dx = x / (0.015 * headScale);
    const dy = (y - (frame.mouthY + 0.014 * headScale)) / (0.016 * headScale);
    const d2 = dx * dx + dy * dy;
    if (d2 <= 2.25) {
      if (z > outerLipMaxZ) outerLipMaxZ = z;
      const w = Math.exp(-d2 * 1.4);
      outerPhiltrumSumZ += z * w;
      outerPhiltrumW += w;
    }
  }
  const philtrumZ =
    outerPhiltrumW > 0.05
      ? outerPhiltrumSumZ / outerPhiltrumW
      : Number.isFinite(outerLipMaxZ)
      ? outerLipMaxZ
      : sampleAnteriorSurfaceZ(
          mesh,
          0,
          frame.mouthY + 0.018 * headScale,
          frame.eyeFrontZ + 0.022,
          0.012,
          0.008
        );

  // Proportional dental dimensions calibrated so all 28 fuller crowns show cleanly when opening
  const mouthHalfW = 0.025 * headScale;
  const maxillaHalfW = mouthHalfW * 0.76; // ~19.0mm
  const mandibleHalfW = maxillaHalfW * 0.92; // ~17.5mm (Class I overjet inside maxilla)
  const archDepth = 0.019 * headScale;
  const toothHeight = 0.0064 * headScale;
  const gumHeight = 0.0040 * headScale;

  // Upper dental arch sits ~9.4mm behind outer vermilion / safely behind closed inner Ring 1 mucosa
  const upperArchZ = philtrumZ - 0.0094 * headScale;
  const upperArchY = frame.mouthY - 0.0002 * headScale;

  // Maxilla (upper jaw & teeth, stationary with skull)
  const maxillaGroup = new THREE.Group();
  maxillaGroup.name = 'mouth_maxilla_group';
  maxillaGroup.position.set(0, upperArchY, upperArchZ);

  const upperGeo = buildDentalArchGeometry({
    isUpper: true,
    archHalfW: maxillaHalfW,
    archDepth,
    archHeight: toothHeight,
    gumHeight,
    isClay,
  });
  geometries.push(upperGeo);
  const upperTeethMesh = new THREE.Mesh(upperGeo, teethMaterial);
  upperTeethMesh.name = 'teeth_upper_maxilla';
  maxillaGroup.add(upperTeethMesh);
  group.add(maxillaGroup);

  // Keep pharynxMesh in the API for disposal/testing, but hide it visually since the watertight
  // procedural `mouthbag` (SUBTAG_ORAL_BAG = 24) already forms a seamless matte cavity with zero cylinder edge!
  const pharynxGeo = buildPharynxDomeGeometry({
    width: mouthHalfW * 0.90,
    height: frame.headH * 0.070,
    depth: 0.012 * headScale,
  });
  geometries.push(pharynxGeo);
  const pharynxMesh = new THREE.Mesh(pharynxGeo, pharynxMaterial);
  pharynxMesh.name = 'oral_pharynx_cavity';
  pharynxMesh.visible = false;
  pharynxMesh.position.set(0, frame.mouthY - 0.001 * headScale, upperArchZ - 0.032 * headScale);
  group.add(pharynxMesh);

  // TMJ Condyle Pivot (mandible hinge center) synced 1:1 to skeleton's `lip_lower` landmark!
  const lipLowerLm = landmarks?.find((l) => l.id === 'lip_lower');
  const tmjPivotY = lipLowerLm ? lipLowerLm.position[1] : frame.yChin + frame.headH * 0.42;
  const tmjPivotZ = lipLowerLm ? lipLowerLm.position[2] : 0.012 * headScale;

  const jawPivot = new THREE.Group();
  jawPivot.name = 'mouth_tmj_jaw_pivot';
  jawPivot.position.set(0, tmjPivotY, tmjPivotZ);

  // Mandible group: sits cleanly so lower crowns show clearly behind lower lip and frame the tongue
  const lowerArchRestZ = upperArchZ - 0.0016 * headScale;
  const lowerArchRestY = frame.mouthY + 0.0004 * headScale;

  const mandibleGroup = new THREE.Group();
  mandibleGroup.name = 'mouth_mandible_group';
  mandibleGroup.position.set(0, lowerArchRestY - tmjPivotY, lowerArchRestZ - tmjPivotZ);

  const lowerGeo = buildDentalArchGeometry({
    isUpper: false,
    archHalfW: mandibleHalfW,
    archDepth: archDepth * 0.94,
    archHeight: toothHeight * 0.94,
    gumHeight,
    isClay,
  });
  geometries.push(lowerGeo);
  const lowerTeethMesh = new THREE.Mesh(lowerGeo, teethMaterial);
  lowerTeethMesh.name = 'teeth_lower_mandible';
  mandibleGroup.add(lowerTeethMesh);

  // Tongue mesh: cradled inside lower horseshoe ~1.3mm below lower biting edge so both teeth and tongue read cleanly
  const tongueGeo = buildTongueGeometry({
    width: mandibleHalfW * 0.72,
    length: archDepth * 0.84,
    height: 0.0052 * headScale,
    isClay,
  });
  geometries.push(tongueGeo);
  const tongueMesh = new THREE.Mesh(tongueGeo, tongueMaterial);
  tongueMesh.name = 'oral_tongue';
  tongueMesh.position.set(0, -toothHeight * 0.96, -0.0046 * headScale);
  mandibleGroup.add(tongueMesh);

  jawPivot.add(mandibleGroup);
  group.add(jawPivot);

  // Initial mouth opening application
  jawPivot.rotation.x = faceLab.mouthOpen * 0.36;

  return {
    group,
    jawPivot,
    maxillaGroup,
    mandibleGroup,
    upperTeethMesh,
    lowerTeethMesh,
    tongueMesh,
    pharynxMesh,
    materials,
    geometries,
    dispose: () => {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
