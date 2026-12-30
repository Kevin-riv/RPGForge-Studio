# RPGForge Changelog

All notable changes to RPGForge will be documented in this file.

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
