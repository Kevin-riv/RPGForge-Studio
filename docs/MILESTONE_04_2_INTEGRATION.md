# RPGForge Character Foundry — Milestone 04.2 Pure-Quad Anatomy Integration

## Overview

This milestone adapts the pure-quad control-cage anatomy algorithms from the standalone research prototype (`rpgforge_milestone_04_2_parametric_breasts_pectorals_dimorphic_faces_clean_ears_studio.html`) into RPGForge Studio's modular TypeScript architecture as the default experimental procedural anatomy engine (`engineVersion: 'm04.2'`).

The existing **Character Foundry v0.47**, the **default Voxel Engine**, and the **Milestone 02.5 fallback** (`generateProceduralBody()`, selectable via `engineVersion: 'm02.5'`) remain intact and verified.

## Transferred Algorithms & Modular Architecture

| Module | Role |
| --- | --- |
| `src/engine/geometry/quadMesh.ts` | Indexed quadrilateral control cage (`QuadControlCage`), `QuadMeshData`, deterministic triangulation, `rectBoundaryLoop`, and `alignLoopToSlots` utilities. |
| `src/engine/geometry/subdivision.ts` | Catmull–Clark subdivision with boundary preservation, crease weights, regional weights, attribute interpolation, normal regeneration, and 1:1 `verifyQuadCorrespondence`. |
| `src/engine/geometry/topologyRepair.ts` | Unused-vertex pruning with metadata/loop remapping, BFS half-edge winding consistency repair, degenerate-quad removal, and real un-hardcoded `auditQuadMesh` reporting. |
| `src/engine/geometry/math.ts` | Added `buildMonotoneSpline` (C1 monotone Hermite interpolation without overshoot) and `softMinClamp`. |
| `src/engine/procedural/quadAnatomy/params.ts` | Normalized `0..1` parameter definitions (`QuadAnatomyControls`), `SUBTAG_*` semantic vertex tags, defaults, sanitizer, and `mapLegacyHtmlSlidersToControls`. |
| `src/engine/procedural/quadAnatomy/chestSculpt.ts` | Cross-sex topology-invariant 4×4 concentric chest/pectoral portal with female teardrop contour (gravity settle, upper/lower fullness, splay, cleavage guard) and flattened masculine superelliptic pectoral shield. |
| `src/engine/procedural/quadAnatomy/headFaceEars.ts` | 4-ring neck + 12-ring dimorphic craniofacial cage (jaw, chin, brow, cheekbone, fullness), integrated 3×2 nose, and rounded 12-vertex C-pinna ears with recessed concha bowl. |
| `src/engine/procedural/quadAnatomy/handsFeet.ts` | 18-vertex shoulders, wrist-to-palm expansion, thumb opposition, articulated 5-finger hands (curl/spread/length/palm width), 2×6 perineal bridge, 20-vertex legs, L-turn calcaneal heel, arch, instep, forefoot step-ups, interdigital webbing, and articulated 5-toe feet. |
| `src/engine/procedural/quadAnatomy/quadBodyGenerator.ts` | Full-body pure-quad assembly (`npc-low` 24-radial cage + `player-medium` / `hero-high` / `sculpting-preview` 32-radial cage), post-subdivision layered sculpting, 24 canonical rig landmarks, and weapon-grip coordinates. |
| `src/engine/adapters/characterAdapter.ts` | Unified `mapDefinitionToQuadBodyParams()` and `ProceduralBodyAdapter` routing `'m04.2'` (default) and `'m02.5'` (legacy fallback) through RPGForge's existing `CharacterDefinition`. |
| `src/engine/renderer/threeViewport.ts` | Hardware-accelerated Three.js WebGL viewport (`RoomEnvironment`, OrbitControls, persp/ortho, 5 diagnostic shaders, true-quad wireframe, 24-joint overlay, ground/ruler/grid, horizontal section slicing + live circumference, Before/After & M/F split compare, isolated `GLTFLoader` reference import, strict GPU disposal). |
| `src/components/foundry/ExperimentalMeshPreview.tsx` | Integrated WebGL viewport with software Z-buffer fallback, engine switcher (`M04.2 Quad` / `M02.5 Legacy`), 8 preset sync, 5 anatomical control tabs (`Body`, `Chest`, `Head`, `Digits`, `LOD/Ref`), section slice slider, and isolated reference GLB comparison controls. |

## Mandatory Topology Defects Fixed (vs. Standalone HTML)

| Defect in Standalone HTML | Fixed M04.2 Result |
| --- | --- |
| 100 unused orphan vertices per mesh | **0** unused vertices (`pruneUnusedVertices` with deterministic metadata/loop remapping) |
| 40 / 80 / 160 inconsistent shared-edge orientations (L0 / L1 / L2) | **0** inconsistent shared edges (`repairQuadTopology` BFS half-edge traversal) |
| Incorrect Euler characteristic (`χ = 102`) | **χ = 2** across all 8 presets × 3 LODs + `sculpting-preview` |
| Degenerate faces at L0 (including forefoot & wrist step-ups) | **0** degenerate quads and **0** degenerate triangles across all presets, LODs, and stress tests |
| 28 hardcoded passing QA assertions | Replaced with live topological, winding, correspondence, grounding, and self-intersection audits |

## LOD Budgets & Verified Benchmarks (`npm run benchmark:m2`)

| LOD Profile | Verts | Quads | Tris (Budget) | Gen Time | Heap Δ | χ | Inc. Edges | Deg. Quads | Unused | 1:1 Corr. |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| NPC Low | 1,350 | 1,348 | 2,696 (2,000–4,000) | 23.4 ms | 9.4 MB | 2 | 0 | 0 | 0 | true |
| Player Medium | 4,044 | 4,042 | 8,084 (8,000–16,000) | 57.7 ms | 9.0 MB | 2 | 0 | 0 | 0 | true |
| Hero High | 16,170 | 16,168 | 32,336 (25,000–40,000) | 282.3 ms | 20.7 MB | 2 | 0 | 0 | 0 | true |
| Sculpting Preview | 64,674 | 64,672 | 129,344 (100,000–200,000) | 1,200.8 ms | 31.2 MB | 2 | 0 | 0 | 0 | true |

## Automated & Visual QA

- **Automated Test Suite (`npm test`)**: `35/35` passing across `8` suites (`0` failures), covering Milestone 01, Dual-Engine compatibility, Milestone 02, Milestone 02.5, Step 1 Quad/Subdivision/Repair, and Milestone 04.2 (all 8 presets × 3 LODs + `sculpting-preview`, 1:1 `verifyQuadCorrespondence`, `0` SI across all 8 `npc-low` presets, measurable morph deltas across chest/face/nose/ear/digits, legacy slider mapping, router fallback, and seeded randomized stress testing).
- **Visual Inspection**: Offline software-rendered PNG comparison sheets (`Before M02.5` vs `After M04.2`) and hero close-ups (face/ears front & 3/4, chest/torso, shoulder, hand, feet) were generated via `npx tsx scripts/qaCapture.ts --write-m042-compare` and visually audited. During inspection, neck height/chin-to-neck pinch, ear top-corner flare, crown rounding, masculine pectoral flattening, shoulder socket vertical span, and forefoot `stepUpRing` collinearity were identified and fixed.
- **Verification Limitation**: Headless Chromium / Playwright binaries are unavailable in this container, so visual verification used offline software-rendered PNGs rather than live browser WebGL rendering or interactive click-through.

## Deferred Scope

The following remain intentionally out of scope for Milestone 04.2:
- Finished eyes, eyelids, lips, and facial expressions (neutral anatomical base skull/jaw/brow/nose/ear forms only).
- Hair styles, layered clothing, and armor shells.
- Final skeletal skinning weights (`JOINTS_0`/`WEIGHTS_0`) and animation retargeting.
- Procedural GLB export (existing Character Foundry v0.47 voxel GLB export remains untouched).
