# RPGForge — Milestone 01: Procedural Character Engine Technical Audit & Roadmap

**Milestone:** 01 — Procedural Character Engine Foundation  
**Primary Repository:** `https://github.com/Kevin-riv/RPGForge-Studio`  
**Reference Repository Analyzed:** `https://github.com/andrewtdiz/anime-pilot` (branch `mainline`, commit `acd77b1dc71295ae664a1c0c40779b85bf34cda2`)  
**Status:** Milestone 01 Implemented & Verified (Tests + Build + Benchmarks)

---

## 1. Existing RPGForge Architecture Audit (Pre-Modification Baseline)

Prior to implementing any procedural mesh changes, the RPGForge repository was audited across both its React/TypeScript Studio application and its embedded Character Foundry engine:

### 1.1 Studio Shell & Gameplay Modules (`src/`)
- **Stack:** React 19, Vite 6.2, TypeScript 5.8, Tailwind CSS v4, `lucide-react`, offline-first `localStorage` persistence (`rpgforge_app_state_v1`).
- **Core State (`src/types/rpg.ts`):** `RPGForgeState` manages `characterName`, `characterClass`, `attributes`, `progression`, `equipment`, `inventory`, `gold`, `skillNodes`, and `activeTab`.
- **Services (`src/services/`):** `statCalculator.ts`, `combatEngine.ts`, and `godotExporter.ts` (generates Godot 4.2+ `CharacterStats.gd`, `.tres`, `SkillTreeManager.gd`, and `InventoryManager.gd`).
- **Baseline Verification:** `npm run lint` (`tsc --noEmit`) and `npm run build` (`vite build`) both passed cleanly before edits. No automated unit test suite existed prior to Milestone 01.

### 1.2 Character Foundry v0.47 (`src/rpgforge_character_foundry_v0_47.html` & `public/rpgforge_character_foundry_v0_47.html`)
- **Integration:** Embedded inside `src/components/foundry/FoundryView.tsx` via same-origin `<iframe>` (both copies byte-identical at 6,856 lines).
- **Customization Parameters (`fields`, 29 UI controls):** 13 curated `PROFESSIONS`, `sex` (`Male` / `Female`), `body` (`Standard` / `Slender` / `Broad`), `outfit`, `underlayer`, `top` (`TOP_META`, 17 layered garments), `bottom` (`BOTTOM_META`, 12 pants/skirts), `boots`, `waistgear`, `headgear`, `backgear`, `facegear`, `apron`, `gloves`, `weapon`, `pauldrons`, `bracers`, `greaves`, `hair`, `iris`, `skin`, `cloth`, `dye`, `hairColor`, `trim`, `action`, `speed`, `physics`, `size`.
- **2D / 8-Direction Rasterization (`sprite()`):**
  - Renders body, face, hair, layered clothing, cloaks, aprons, shields, and weapons into a shared 256x256 depth buffer (`depth`, `owner`, `surfacePalette`) across 8 cardinal/diagonal directions (`N, NE, E, SE, S, SW, W, NW`).
  - Uses piecewise Hermite spline interpolation (`curve(rows, z)`) across `trunk` cross-section tables, closed-ring `loft()` and open-arc `loftArc()`, 6-material shading curves (`MAT_CURVES` / `matShade()`), and monotone radial garment layers (`sampleLayer(0..3)`).
- **Skeleton & Animations:**
  - 22 procedural animation actions (`counts`, indices `0..21`) authored in `poseFor(id, f, total, weapon)` with hierarchical 3D transforms (`torso`, `joint`, `world`, `project`).
  - Deterministic pre-warmed damped spring-mass solver (`solvePhysics()`) drives bust, glute, cloth, and hair secondary motion channels.
- **3D Preview & GLB Export (`GLB_CORE` + `GLB_FOUNDRY`):**
  - Supports three geometry modes (`#glbGeometry`):
    1. `faceted`: sculpted low-poly triangle capture from `sprite()`.
    2. `direct`: smooth anatomical surface capture (`foundryCapture`).
    3. `voxel`: consensus visual hull carving across 8 direction silhouettes via Web Worker (`#glbWorkerSrc`) with synchronous main-thread fallback (`GLB_CARVE_SYNC`), 6-neighbour island removal, depth-based view color projection, crevice AO, and greedy quad meshing.
  - Binary glTF 2.0 writer (`encodeGLB()`) outputs `POSITION`, `NORMAL`, `COLOR_0` (linear RGB), optional `JOINTS_0`/`WEIGHTS_0` (Root, Hips, Spine, Chest, Neck, Head, UpperArm/LowerArm/Hand `_L/_R`, UpperLeg/LowerLeg/Foot `_L/_R`, Apron_Drape), two-handed `gripIK`, and all 22 sampled animation clips. Note: no UV coordinates (`TEXCOORD_0`) are currently emitted by `encodeGLB`.
  - Software Z-buffer turntable renderer (`GLB_CORE.createTurntable`) supports orbit drag, wheel zoom, 8-direction snap, wireframe, lit/unlit, grid, and playback seek.

### 1.3 Pre-Existing Baseline Defects (Recorded Separately from New Work)
- Extreme weight/height presets in layered armor can still produce minor z-fighting (already tracked in `KNOWN_ISSUES.md`).
- Heavy two-handed weapons exported in rigged GLB can require manual Godot bone socket tuning.
- Studio `RPGForgeState` and Foundry `fields` were previously disconnected with no shared typed character schema.

---

## 2. Anime Pilot Technical Analysis

Actual TypeScript source files in `/tmp/anime-pilot` were inspected directly (not only `README.md`):

### 2.1 Dependencies & Hosting Model
- Configured via `clay.json` (`"entry": "main.ts"`, `"bake": ["models/pilot.ts"]`). No standard `package.json`.
- Imports `clay`, `clay/modeling`, `clay/test`, and `three` (`Three.js` `Vector3`, `Matrix4`, `BufferGeometry`, `SkinnedMesh`, `Bone`, `ShaderMaterial`).
- Pre-bakes a high-detail rigged GLB (`assets/models/pilot.glb`, ~15 MB, ~253,000 triangles) offline before runtime playback.

### 2.2 Source Modules Investigated
- **`models/form.ts`:**
  - `curve(points, t, closed)`: Catmull-Rom cubic spline interpolation.
  - `table(rows, x, column)`: Hermite cubic spline lookup over `[position, ...values]` stations.
  - `grid(nu, nv, at, closed)`: Parametric `(u, v)` quad grid with finite-difference surface normals and closed seam wrapping.
  - `shell(nu, nv, at, thick, closed)`: Solidifies single-sheet surfaces with thickness offset and boundary rim quads.
  - `tube()` & `lock()`: Curve-swept cylindrical and lens-shaped tubes with parallel-transport continuity frames and rounded caps.
  - `melt(a, b, k)` & `ball(...)`: Polynomial smooth-minimum (C1 SDF union) and gradient-normalized ellipsoid signed distance functions.
  - `carve(f, lo, hi, cell)`: Dual-contouring / naive surface-nets SDF mesher using central-difference gradient projection (`slope`, `steep`) and consistently oriented quads.
- **`models/sculpt.ts`:**
  - `Sculpt` mesh accumulator managing `position`, `normal`, `uv`, `color`, `alpha`, `index`, `joint` (up to 4), and `weight`.
  - Seam-welded normal smoothing (`smooth()`) hashing vertex positions to prevent shading breaks across UV seams.
  - Deterministic Lehmer LCG (`Dice`).
- **`models/figure.ts`:**
  - `TORSO` table of `[height, halfWidth, frontDepth, backDepth, midZ]` slices in metres (`0.840 m` to `1.405 m`) + `quick()` 400-step LUT evaluator.
  - `trunk` SDF combining elliptical super-sections, `melt()` breast volumes, and a Gaussian spine furrow (`0.0034 * exp(-x^2 / 0.00016)`).
  - `flesh(rig, f)` analytical bone weight assignment across spine/clavicle/arm bands with armpit transition smoothing.
- **`models/torso.ts` & `models/seams.ts`:**
  - `cut(stamp, keep)` trims meshes along implicit iso-contours and extracts boundary edge loops for tubular `hem()` finishing.
  - Layer offset strategy: cloth sits `PROUD` (2.2 mm) outside `fig.body`, covered skin is sunk inward and weighted using the cloth's surface sample so layers move together without clipping.
- **`models/bones.ts`, `models/rig.ts`, `models/gaits.ts`, `models/moves.ts`:**
  - Full mannequin hierarchy (~65+ bones including finger phalanges and spring chains) in `bones.ts` / `rig.ts`.
  - Parametric locomotion tables (`GAITS`) and pose evaluators (`poser.ts` / `moves.ts`).
- **`src/player/springs.ts`, `face.ts`, `toon.ts`:**
  - Runtime quaternion damped spring chains (`Springs`) with spherical limb collision guards.
  - Analytical GLSL shader-drawn facial features (`face.ts`) and quantized two-tone cel shader (`toon.ts`).
- **`tests/studio.ts`:**
  - Headless Clay test runner capturing calibrated multi-angle and pose comparison screenshots.

### 2.3 Licensing & Attribution Assessment
- **Anime Pilot License:** MIT License (`Copyright (c) 2026 Andrew DiZenzo`), explicitly **excluding** reference artwork under `prompt/`.
- **RPGForge Compatibility:** Fully compatible with RPGForge's MIT license.
- **Boundary:** Zero reference images, textures (`assets/textures/*.png`), or Clay Engine runtime code were imported. Mathematical techniques adapted (Catmull-Rom/Hermite station tables, asymmetric anterior/posterior cross-sections, seam-welded normal smoothing, seeded Lehmer PRNG) are re-implemented cleanly in zero-dependency TypeScript with attribution preserved.

### 2.4 Reusable vs. Deferred Techniques
- **Adopted in Milestone 01:**
  - Hermite anatomical station tables (`hermiteTable`) and `Catmull-Rom` curves.
  - Asymmetric anterior/posterior anatomical cross-sections (`frontDepth`, `backDepth`, `centerZ`, superellipse exponent, spinal furrow).
  - Position-welded smooth vertex normal calculation (`computeVertexNormals`) across UV seams.
  - Deterministic seeded PRNG (`SeededRng`).
- **Deferred to Milestone 02+ (Not Clay Engine Migration):**
  - SDF smooth union (`melt`) and surface-nets (`carve`) at shoulder/hip junctions when attaching procedural limbs.
  - Procedural seam cutting (`cut`/`hem`) for separate multi-layer clothing shells.
  - Runtime skeletal spring physics and multi-part GLB binding (RPGForge already has its own GLB encoder and spring solver ready for unification).

---

## 3. Milestone 01 Architecture & Implementation

### 3.1 Dual-Engine Architecture (`src/engine/`)
- **`src/engine/types.ts`:** Defines `EngineId = 'voxel' | 'procedural-mesh'`, common `CharacterDefinition` (schema `1.0.0` covering identity, body proportions, height & mass, head proportions, skin & hair, clothing & equipment, skeleton, animation, materials, and deterministic seed), indexed `MeshData`, `GenerationResult`, and `CharacterGeometryAdapter`.
- **`src/engine/adapters/characterAdapter.ts`:**
  - Maps both `RPGForgeState` (`fromRPGForgeState`) and Foundry v0.47 HTML fields (`fromFoundrySnapshot`) into `CharacterDefinition`.
  - Provides `DualCharacterEngineRouter` dispatching cleanly between `'voxel'` (`VoxelEngineAdapter`) and `'procedural-mesh'` (`ProceduralTorsoAdapter`).
- **`src/engine/voxel/voxelEngineAdapter.ts`:** Preserves the stable default engine contract without disturbing `rpgforge_character_foundry_v0_47.html`.

### 3.2 Foundational Geometry Utilities (`src/engine/geometry/`)
- **`math.ts`:** `hermiteTable`, `catmullRom`, `SeededRng`, `smoothstep`, `bell`, `hexToLinearRgb`, vector operations.
- **`crossSection.ts`:** `createEllipticalCrossSection`, `createAnatomicalCrossSection` (independent anterior/posterior depths, superellipse power, spinal furrow, pectoral/sternum relief), and `interpolateCrossSections`.
- **`meshBuilder.ts`:** `bridgeRings` (outward CCW triangle quads), `capRing` (watertight triangle fan caps matching side winding), `computeVertexNormals` (area-weighted normals welded across UV seams), and `buildLoftedMesh`.
- **`validation.ts`:** `validateMesh()` verifies finite coordinates/normals/UVs, index bounds, zero degenerate triangles, shared-edge winding consistency, zero boundary edges (`isWatertight`), zero non-manifold edges (`isManifold`), and positive enclosed signed volume.

### 3.3 Experimental Torso Prototype (`src/engine/procedural/torsoPrototype.ts`)
- Continuous watertight humanoid torso built across 12 Hermite anatomical stations (pelvis base → hip crown → waist → ribcage → pectoral crest → deltoid/clavicle shelf → neck base).
- Exposes real-time parameters: `torsoHeight`, `shoulderWidth`, `chestWidth`, `chestDepth`, `waistWidth`, `hipWidth`, `muscularity`, `sex`, `skinColorHex`, `seed`, plus `radialSegments` and `heightSegments` with three presets (`NPC Low`, `Player Medium`, `Hero High`).

### 3.4 Non-Destructive Experimental Preview UI (`src/components/foundry/`)
- **`FoundryView.tsx`:** Retains Voxel Engine (Default) with the full `rpgforge_character_foundry_v0_47.html` iframe mounted so user work is preserved across tab switches, alongside the **Procedural Mesh (Experimental)** toggle and same-origin `Sync from Foundry` helper.
- **`ExperimentalMeshPreview.tsx` + `src/engine/renderer/viewportRenderer.ts`:** Zero-dependency 3D software Z-buffer Phong & wireframe viewport featuring drag orbit, wheel zoom, smooth Front / 3/4 / Side / Back camera presets, wireframe/lit/grid/turntable toggles, body proportion sliders, resolution budget selectors, reset to defaults, and live vertex/triangle/ms/manifold readouts.

---

## 4. Files Created & Modified

### Created
- `src/engine/types.ts`
- `src/engine/index.ts`
- `src/engine/geometry/math.ts`
- `src/engine/geometry/crossSection.ts`
- `src/engine/geometry/meshBuilder.ts`
- `src/engine/geometry/validation.ts`
- `src/engine/procedural/torsoPrototype.ts`
- `src/engine/voxel/voxelEngineAdapter.ts`
- `src/engine/adapters/characterAdapter.ts`
- `src/engine/renderer/viewportRenderer.ts`
- `src/components/foundry/ExperimentalMeshPreview.tsx`
- `tests/proceduralEngine.test.ts`
- `scripts/benchmarkTorso.ts`
- `docs/MILESTONE_01_PROCEDURAL_ENGINE_AUDIT_AND_ROADMAP.md`

### Modified
- `src/components/foundry/FoundryView.tsx` (added non-destructive engine selector & experimental preview view)
- `package.json` (added `"test": "tsx --test tests/*.test.ts"`)
- `ROADMAP.md`, `KNOWN_ISSUES.md`, `CHANGELOG.md`

---

## 5. Automated Validation & Performance Measurements

### 5.1 Automated Test Suite (`npm test`)
Executed via `tsx --test tests/*.test.ts` — **13/13 subtests passed across 3 suites**:
- Elliptical cross-section accuracy and finite coordinates.
- Smooth cross-section interpolation, ring bridging, watertight capping, and seam-welded normals.
- Hermite table clamping and interior monotonicity.
- Procedural torso prototype topology (`isWatertight = true`, `isManifold = true`, `degenerateTriangleCount = 0`, positive enclosed volume).
- Strict determinism for identical inputs + seed.
- Measurable bounding-box/vertex response to torso parameter adjustments.
- Extreme body proportions and `NaN`/`Infinity`/`negative` parameter sanitization.
- Resolution scaling across `NPC Low`, `Player Medium`, and `Hero High`.
- Validator negative-path checks (catches injected `NaN` positions and flipped triangle winding).
- Compatibility of `INITIAL_STATE`, `RPG_PRESETS`, and Foundry snapshots with both `voxel` and `procedural-mesh` adapters.
- Preservation check asserting `src/rpgforge_character_foundry_v0_47.html` and `public/rpgforge_character_foundry_v0_47.html` remain identical and executing `GLB_CARVE_SYNC` headlessly against an 8-view silhouette.

### 5.2 Measured Performance Benchmarks (`npx tsx scripts/benchmarkTorso.ts`)
Measured over 50 iterations (post-warmup) on Node v22.24.0:

| Preset / Profile | Grid (`radial × rings`) | Vertices | Triangles | Avg Gen Time | Watertight Manifold |
|---|---:|---:|---:|---:|---|
| **NPC Low** | `16 × 12` | 223 | 416 | 0.696 ms | Yes |
| **Player Medium** | `28 × 24` | 727 | 1,400 | 2.132 ms | Yes |
| **Hero High** | `48 × 40` | 2,011 | 3,936 | 6.040 ms | Yes |
| **Stress Ultra** | `64 × 64` | 4,227 | 8,320 | 15.566 ms | Yes |

### 5.3 Visual Verification Scope Note
Headless Chromium / Playwright binaries are not installed in the build sandbox (`NO_BROWSER_BIN`), so automated pixel screenshots were **not** captured in CI during Milestone 01; geometry invariants, triangle winding, normal continuity, and Foundry voxel carver execution were verified programmatically, and `tsc --noEmit` + `vite build` succeeded cleanly.

---

## 6. Known Limitations (Milestone 01)

1. **Torso-Only Scope:** Prototype generates an isolated, capped humanoid torso (pelvis to neck base) without head, limbs, clothing layers, skeletal skinning weights, or animations.
2. **Pole Fan Shading Near Cap Centers:** Single-center triangle-fan caps provide clean watertight manifold topology for the prototype, though flat end-cap vertices share a single center point (acceptable for sealed neck/pelvis caps until limbs/neck attach smoothly in Milestone 02).
3. **No Direct Procedural GLB Export Yet:** The experimental prototype displays in the Foundry preview canvas; full rigged GLB export for procedural meshes is scheduled after skeleton binding in Milestone 02/03.
4. **Software Canvas Viewport:** High triangle counts (`Stress Ultra` 8k+ triangles) remain interactive during drag, though hardware WebGL2 acceleration may become beneficial in Milestone 03+ once full-body dressed characters exceed 15k–25k triangles.

---

## 7. Procedural Character Engine Eight-Milestone Roadmap (Milestone 02 Plan Highlighted)

- **Milestone 01 (Completed):** Technical audit, dual-engine `CharacterDefinition` architecture, reusable geometry utilities, validation harness, watertight procedural torso prototype, experimental preview.
- **Milestone 02 (Next — Full Body Primitives & Limb Junctions):**
  - Implement tapered procedural arms, legs, hands/feet blocks, and cranial neck-head continuity using `crossSection` + spline sweeps (`tube()` equivalent).
  - Evaluate SDF smooth-minimum blending / surface-nets bridging vs. topological stitch rings at shoulder-clavicle and hip-pelvis junctions (measuring manifoldness & vertex budget before committing).
  - Add height/limb proportion parameters (`armLength`, `legLength`, `limbThickness`) to `CharacterDefinition` and preview controls.
  - Benchmark full nude base mesh against LOD budgets (`NPC Low <= 2.5k tris`, `Player Medium <= 7k tris`, `Hero High <= 18k tris`).
- **Milestone 03:** Skeletal rig generation (`JOINTS_0`/`WEIGHTS_0`) & anatomical weight painting aligned with RPGForge glTF bones.
- **Milestone 04:** Parametric head & stylized facial anatomy base.
- **Milestone 05:** Layered garment offset shells, seam cutting (`cut`/`hem`), and profession outfit translation from `TOP_META`/`BOTTOM_META`.
- **Milestone 06:** Procedural hair strands & silhouette accessories.
- **Milestone 07:** Unified procedural animation & spring-physics binding.
- **Milestone 08:** Full GLB 2.0 rigged + textured/vertex-colored export & Godot 4 automated pipeline validation.
