/**
 * Authoritative anatomical coordinate conventions for RPGForge procedural characters.
 *
 * Designed for 1:1 compatibility with glTF 2.0 right-handed Y-up spaces and
 * direct Godot 4.x import without hidden axis swaps or scale multiplications.
 */
export const ANATOMICAL_COORDINATE_CONVENTIONS = {
  units: 'metres',
  handedness: 'right-handed',
  verticalAxis: '+Y',         // Ground/sole plane (y = 0) to head vertex (y = totalHeightMetres)
  forwardAxis: '+Z',          // Anterior / facial direction (consistent with Foundry GLB_CORE)
  leftAxis: '+X',             // Character's anatomical left (right-handed X × Y = Z)
  rightAxis: '-X',            // Character's anatomical right
  origin: [0, 0, 0] as const, // Mid-sole sagittal center on ground plane
  groundPlaneY: 0,
  restPose: 'neutral-a-pose' as const,
  restArmAngleDeg: 36,        // Natural downward abduction from horizontal (+X/-X axis)
  restElbowFlexionDeg: 7,     // Subtle natural anterior forearm bend
  restStanceWidthFactor: 0.58,// Fraction of hipWidth per ankle X offset
} as const;

export const LANDMARK_SPECS = [
  { id: 'root', label: 'Root', side: 'center', parentId: null },
  { id: 'pelvis', label: 'Pelvis', side: 'center', parentId: 'root' },
  { id: 'spine', label: 'Spine', side: 'center', parentId: 'pelvis' },
  { id: 'chest', label: 'Chest', side: 'center', parentId: 'spine' },
  { id: 'neck', label: 'Neck', side: 'center', parentId: 'chest' },
  { id: 'head', label: 'Head', side: 'center', parentId: 'neck' },
  { id: 'lip_upper', label: 'Lip Upper', side: 'center', parentId: 'head' },
  { id: 'lip_lower', label: 'Lip Lower', side: 'center', parentId: 'head' },
  { id: 'clavicle_L', label: 'Clavicle L', side: 'left', parentId: 'chest' },
  { id: 'clavicle_R', label: 'Clavicle R', side: 'right', parentId: 'chest' },
  { id: 'shoulder_L', label: 'Shoulder L', side: 'left', parentId: 'clavicle_L' },
  { id: 'shoulder_R', label: 'Shoulder R', side: 'right', parentId: 'clavicle_R' },
  { id: 'elbow_L', label: 'Elbow L', side: 'left', parentId: 'shoulder_L' },
  { id: 'elbow_R', label: 'Elbow R', side: 'right', parentId: 'shoulder_R' },
  { id: 'wrist_L', label: 'Wrist L', side: 'left', parentId: 'elbow_L' },
  { id: 'wrist_R', label: 'Wrist R', side: 'right', parentId: 'elbow_R' },
  { id: 'hand_L', label: 'Hand L', side: 'left', parentId: 'wrist_L' },
  { id: 'hand_R', label: 'Hand R', side: 'right', parentId: 'wrist_R' },
  { id: 'hip_L', label: 'Hip L', side: 'left', parentId: 'pelvis' },
  { id: 'hip_R', label: 'Hip R', side: 'right', parentId: 'pelvis' },
  { id: 'knee_L', label: 'Knee L', side: 'left', parentId: 'hip_L' },
  { id: 'knee_R', label: 'Knee R', side: 'right', parentId: 'hip_R' },
  { id: 'ankle_L', label: 'Ankle L', side: 'left', parentId: 'knee_L' },
  { id: 'ankle_R', label: 'Ankle R', side: 'right', parentId: 'knee_R' },
  { id: 'foot_L', label: 'Foot L', side: 'left', parentId: 'ankle_L' },
  { id: 'foot_R', label: 'Foot R', side: 'right', parentId: 'ankle_R' },
] as const;

export type AnatomicalLandmarkId = (typeof LANDMARK_SPECS)[number]['id'];
export type LandmarkSide = 'center' | 'left' | 'right';
