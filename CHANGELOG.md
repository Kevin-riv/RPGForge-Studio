# RPGForge Changelog

All notable changes to RPGForge will be documented in this file.

## [0.65.0-alpha] - 2026-12-30
### Added & Changed (Update 4 — Unified `RPGForgeProject` Store, IndexedDB, Undo/Redo & Cross-Tab Linking)
- Added versioned multi-character `RPGForgeProject` schema (`src/types/project.ts`, `src/services/projectStore.ts`) persisting multiple characters (`rpgState` + linked 3D `FoundryAppearanceConfig`), forged custom items, and saved PBR skin presets inside IndexedDB with synchronous `localStorage` fallback and automatic legacy single-character migration.
- Added immutable 30-step undo/redo history stack (`useProjectStore.ts`) with Header buttons and `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y` keyboard shortcuts.
- Added Header **Character Switcher** dropdown and **`ProjectManagerModal.tsx`** for creating, duplicating, switching, deleting characters, renaming the project, granting shared forged items across characters, applying saved skin presets, and exporting/importing portable `.rpgforge.json` (plus legacy single-character JSON).
- Linked **Character Foundry** (`ExperimentalMeshPreview.tsx`), **PBR Skin Studio** (`SkinStudioView.tsx`), **Item Forge**, and **Godot Exporter** (`RPGForgeProject.json` tab) directly to the active character record, including **"Sync RPG Gear"** class/armor matching.

## [0.60.0-alpha] - 2026-12-30
### Added & Changed (Update 3 — Modular Hair, Conformal Clothing, 8-Dir Sprites & Foundry UX Consolidation)
- Consolidated **PBR Skin Studio** strictly inside **Character Foundry** (`FoundryView.tsx`) and removed the redundant top-level **Skin Studio** navigation tab (`Navigation.tsx`, `App.tsx`). Defaulted **Character Foundry** to the native Three.js **Procedural Character** workspace (legacy v0.47 HTML iframe no longer mounts unless explicitly selected).
- Built procedural modular hairstyle generator (`src/engine/procedural/wardrobe/hairGenerator.ts`: `bald`, `short-crop`, `side-part`, `bob-waves`, `ponytail`, `long-flowing`) anchored cleanly to cranial scalp vertices with `head`/`neck`/`chest` skeletal weighting.
- Built conformal equipment & clothing generator (`src/engine/procedural/wardrobe/clothingGenerator.ts`: 5 outfit presets plus modular `top`, `bottom`, `boots`, `gloves` shells with sternum bridging, robe hem flaring, trim tinting, exact 1:1 skinning inheritance, and boundary-safe 1-ring-eroded skin face masking to eliminate clipping).
- Built unified 8-direction (`S, SE, E, NE, N, NW, W, SW`) orthographic sprite rasterizer & Godot 4 `SpriteFrames` `.tres` exporter (`src/engine/exporter/spriteSheetExporter.ts`) supporting WebGL transparent PNG atlases plus deterministic CPU Z-buffer rendering.
- Upgraded `ThreeProceduralViewport`, `glbExporter.ts`, and `ExperimentalMeshPreview.tsx` (`Gear` tab + **"8-Dir"** & **".GLB"** exports) so live animations, WebGL viewport previews, 8-direction spritesheets, and exported `.glb` rigs all include equipped hair and armor bound to the shared 24-bone skeleton.

## [0.55.0-alpha] - 2026-12-30
### Added (Update 2 — Procedural Rigging, Core RPG Animations & Real `.glb` Export)
- Implemented deterministic 24-bone skeletal skin weighting (`src/engine/procedural/skinning.ts`): region-constrained Gaussian capsule weights producing normalized `JOINTS_0` (`Uint16`) and `WEIGHTS_0` (`Float32`) attributes with zero cross-limb air-gap leakage plus a pure-TS `evaluateCpuLinearBlendSkinning` evaluator.
- Built 24-bone `THREE.Skeleton` generator and 8 core RPG animation clips (`src/engine/procedural/animations.ts`: `Rest (A-Pose)`, `Idle`, `Walk`, `Run`, `Slash (1H)`, `Two-Hand Strike`, `Cast`, `Block`) with synchronized A-Pose-adaptive shoulder relaxation.
- Upgraded `ThreeProceduralViewport` (`src/engine/renderer/threeViewport.ts`) and `ExperimentalMeshPreview.tsx` with real `THREE.SkinnedMesh` rendering, `AnimationMixer` playback transport (`Anim` selector, Play/Pause, `0.5x/1.0x/1.5x` speed), live bone-attached `SkeletonHelper` joints, and animated dual-character comparison playback.
- Added real `GLTFExporter` binary `.glb` export (`src/engine/exporter/glbExporter.ts`) via **"Export .GLB"**, packing `COLOR_0` anatomical SSS vertex shading, tiled PBR skin `normalTexture`/`metallicRoughnessTexture`/`occlusionTexture`, 24-bone rig, and all 8 animation tracks (`43/43` automated tests passing).

## [0.50.0-alpha] - 2026-12-30
### Added & Refined (Update 1 — Repository Stabilization, Native Skin Studio & v21 SDF Polish)
- Replaced the `SkinStudioView` HTML `<iframe>` and Foundry Skin Studio DOM-scraping with a **100% native React + Three.js PBR Skin Studio** (`src/components/foundry/SkinStudioView.tsx`) powered by `src/engine/renderer/skinLayer.ts`, featuring `3D PBR` Sphere stage (`RoomEnvironment` PMREM lighting, rotating key light, clearcoat), `2D Channel` inspector, `All 7 Maps` contact sheet, 1K PNG exports, and live shared state (`useSharedSkinParams.ts`) synced automatically with `ExperimentalMeshPreview`.
- Integrated and polished the C²-continuous v21 anatomical head/face/torso SDF projection (`src/engine/procedural/quadAnatomy/v21SdfSculpt.ts`): replaced piecewise-linear Y mapping with a single uniform isotropic scale (eliminating waist/hip/bust/chin slope kinks), widened region bounds, added true tangent-plane quad relaxation + anti-pinch crease guard, crisp ear-root attachment, exact on-surface analytic normal transfer (`<0.1mm` mean residual error), and set `hero-high` as default procedural preview LOD.
- Reconciled `README.md`, `ROADMAP.md`, `KNOWN_ISSUES.md`, `package.json`, and `App.tsx` to `v0.50.0`, removed stale duplicates (`src/RPGForge.zip`, duplicate HTML copies in `src/`), and added `.github/workflows/ci.yml` (`npm run lint`, `npm test`, `npm run build`).

## [0.4.2-alpha] - 2026-12-29
### Added & Refined (Procedural Character Engine — Milestone 04.2 Pure-Quad Integration)
- Added reusable quad geometry, Catmull–Clark subdivision, and topology repair modules (`src/engine/geometry/{quadMesh,subdivision,topologyRepair}.ts`), eliminating all standalone HTML defects (`0` unused vertices, `0` inconsistent shared edges, Euler `χ = 2`, `0` degenerate quads/tris, real un-hardcoded audits).
- Built modular pure-quad anatomy generators in `src/engine/procedural/quadAnatomy/`: parametric concentric chest/pectoral portals (`chestSculpt.ts`), 4-ring neck + 12-ring dimorphic head + integrated nose + rounded C-pinna ears (`headFaceEars.ts`), 18-vertex shoulders, articulated 5-finger hands, and heel-turn 5-toe feet (`handsFeet.ts`), and 4-LOD orchestration (`quadBodyGenerator.ts`: `npc-low` 2,696 tris, `player-medium` 8,084 tris, `hero-high` 32,336 tris, `sculpting-preview` 129,344 tris) with 1:1 `verifyQuadCorrespondence` across all 8 presets.
- Extended `CharacterDefinition`, `DualCharacterEngineRouter`, and `ProceduralBodyAdapter` (`src/engine/adapters/characterAdapter.ts`) with `engineVersion: 'm04.2'` default and `'m02.5'` legacy fallback preserved.
- Upgraded `ExperimentalMeshPreview.tsx` with hardware-accelerated Three.js WebGL viewport (`src/engine/renderer/threeViewport.ts`), software Z-buffer fallback, 5 diagnostic shaders, true-quad wireframe, section slicing with live circumference, Before/After & M/F split compare, and isolated `GLTFLoader` reference GLB import.
- Added Milestone 04.2 automated tests (`35/35` passing), benchmark table (`npm run benchmark:m2`), `--write-m042-compare` offline QA captures, and `docs/MILESTONE_04_2_INTEGRATION.md`. Fixed forefoot `stepUpRing` collinear triangles, neck-to-chin proportions, ear top-corner flare, crown rounding, masculine pectoral flatness, and `npc-low` monotonic shoulder rings discovered during testing and visual inspection.

## [0.3.5-alpha] - 2026-12-29
### Added & Refined (Procedural Character Engine — Milestone 02.5)
- Added landmark-driven adult proportion system (`computeAnatomicalProportions` in `src/engine/procedural/proportions.ts`) grounding stature (`7.0–8.1` head units) and interlocking shoulder/elbow/wrist and hip/knee/ankle ratios.
- Built layered anatomical sculpting kernels (`src/engine/procedural/sculptFields.ts`): `ellipsoidInfluence`, `capsuleInfluence`, `directionalMask`, independent `muscularity` vs. `bodyFat` composition, `anatomicalRefinement` toggle, 12-region vertex tagging (`regionIds`), and `computeVertexCurvature`.
- Refined neck collar / Frankfurt head poise, thoracic-lumbar S-curve, clavicles, sternum, pectorals, female bust contour, broad glute-to-thigh sweep, knee patella, monotonic ankle instep / heel pad, and hand/thumb web clearance—achieving `0` self-intersections across all 8 presets × 3 LODs and all stress tests.
- Guaranteed 100% 1:1 vertex, index, and `regionIds` correspondence across all 8 presets at all 3 LODs (`npc-low`, `player-medium`, `hero-high`) by migrating hand/digit bifurcation splits onto invariant topological `canonUV` coordinates and verifying with `verifyVertexCorrespondence()`.
- Upgraded `ProceduralViewportRenderer` and `ExperimentalMeshPreview` with `Clay`, `Skin`, `Regions`, and `Curvature` shaders, sagittal `X=0` symmetry guide, `After (M02.5) / Before (M02 Base)` live comparison, `Front Ortho` / `Side Ortho` views, `--write-comparison` QA sheets, and 27/27 automated tests.

## [0.3.0-alpha] - 2026-12-29
### Added (Procedural Character Engine — Milestone 02)
- Established authoritative `+Y`-up / `+Z`-front / `+X`-left metre-scale anatomical coordinate conventions and Neutral A-Pose (`31°` arm abduction, `6°` elbow flexion) in `src/engine/procedural/conventions.ts` for 1:1 glTF/Godot 4 compatibility.
- Built `ManifoldCageBuilder` (`src/engine/geometry/cageBuilder.ts`) and empirically evaluated Hybrid Strategy C against Ring Stitching (A) and Surface-Nets SDF (B) in `src/engine/procedural/junctionEval.ts`.
- Implemented `generateProceduralBody()` (`src/engine/procedural/bodyGenerator.ts`) producing single-component watertight manifold full-body geometry: sculpted dimorphic torso, continuous neck & simplified anatomical head, upper limbs with opposable thumbs & LOD-tiered fingers (`npc-low`, `player-medium`, `hero-high`), and lower limbs with grounded soles at `y = 0`.
- Added 8 editable presets (`masculine-slim` .. `feminine-heavy`), 24 synchronized rig landmarks, expanded camera/closeup/orthographic/joint-overlay/ruler inspection UI in `ExperimentalMeshPreview.tsx`, 22 automated validation tests, `npm run benchmark:m2`, and `npm run qa:capture`.

## [0.2.0-alpha] - 2026-12-29
### Added (Procedural Character Engine — Milestone 01)
- Audited both RPGForge Foundry v0.47 and Anime Pilot (`andrewtdiz/anime-pilot`, MIT) and documented reusable geometry/weighting algorithms with MIT attribution.
- Introduced dual-engine `CharacterDefinition` schema and adapters (`DualCharacterEngineRouter`, `VoxelEngineAdapter`, `ProceduralTorsoAdapter`) preserving the Voxel/Foundry pipeline as the stable default.
- Built zero-dependency TypeScript geometry utilities (`hermiteTable`, `catmullRom`, `createEllipticalCrossSection`, `createAnatomicalCrossSection`, `interpolateCrossSections`, `bridgeRings`, `capRing`, `computeVertexNormals`, `buildLoftedMesh`, `validateMesh`).
- Implemented the first continuous watertight humanoid torso prototype with live parameter sliders, resolution presets (`NPC Low`, `Player Medium`, `Hero High`), camera presets, and wireframe/shaded 3D viewport inside `FoundryView`.
- Added automated validation suite (`npm test`) and resolution performance benchmarks (`scripts/benchmarkTorso.ts`).

## [0.1.2-alpha] - 2026-12-28
### Added & Refined (Milestone 01.2)
- Completed Character Foundry v0.47 functional parity audit (13 profession archetypes, male/female body presets, 3 body builds, modular clothing, 22 animations, 8-direction rendering, PNG/ZIP/JSON/GLB exports).
- Established rigorous Character Foundry regression rules in `PROJECT_RULES.md` covering 8-direction anatomy, two-handed weapon grip alignment, clothing clipping checks, and export validation.
- Refined professional black gradient UI aesthetic and mobile/tablet touch navigation responsiveness.

## [0.1.0-alpha] - 2026-12-28
### Added
- Unified application workspace with Godot/Blender inspired dark aesthetic (Obsidian/Charcoal surfaces with Forged Bronze accents).
- Character Foundry v0.47 integration with 2D/3D previews, 8-direction sprite rendering, and GLB/ZIP/PNG exports.
- Studio editors for Character Attributes, Visual Skill Trees, Gear & Inventory, Combat Arena, and Godot 4 Code Exporter.
- Playable 3D RPG Sandbox v3 environment.
- Complete documentation suite including README, PROJECT_RULES, ROADMAP, CHANGELOG, and KNOWN_ISSUES under MIT license.
