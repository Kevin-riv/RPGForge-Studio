# RPGForge — Milestone 02.5: Anatomical Refinement and Surface Sculpting

**Status**: Complete (Automated Verification & Software-Rendered Visual Audit Passing; Live Chromium Browser DOM Inspection Pending Human Review)  
**Date**: 2026-12-29  
**Default Engine Preserved**: RPGForge Character Foundry v0.47 (Voxel Hull Carver) remains completely intact as the stable default.

---

## 1. Executive Summary

Milestone 02.5 elevates the Milestone 02 procedural body generator from a mathematically manifold prototype into an anatomically coherent, sculpted human base mesh ready for Milestone 03 (detailed facial anatomy, hair, clothing shells, and skeletal skinning).

### Key Deliverables
1. **Landmark-Driven Proportion System** (`src/engine/procedural/proportions.ts` → `computeAnatomicalProportions`): Grounds stature into `~7.0–8.1` adult head lengths (`7.45–7.95` baseline scaled cleanly by `headScale`), interlocks Y/X limb proportions (elbow near waist/lower ribcage, wrist near hip/greater trochanter, knee ~47.5% up from ankle to hip), and prevents extreme unnatural stretching.
2. **Layered Anatomical Sculpting Fields** (`src/engine/procedural/sculptFields.ts`): Separates `muscularity` (0..1) and `bodyFat` (0..1) via independent spatial influence kernels (`ellipsoidInfluence`, `capsuleInfluence`, `directionalMask`, `computeSculptMixFactors`, `evaluateTorsoSurfaceSculpt`) with an `anatomicalRefinement` morph toggle (`0` M02 unrefined base vs. `1` M02.5 sculpted anatomy).
3. **12 Anatomical Region IDs & Discrete Curvature Heatmap**: Tags every vertex in `MeshData.regionIds` (`0..11`) and computes per-vertex umbrella mean curvature (`computeVertexCurvature`) in `[-1, 1]` to reveal concave creases (sternum, linea alba, inframammary sulcus, gluteal cleft, clavicular hollow) vs. convex muscle volumes.
4. **100% Preserved 1:1 Vertex & Index Correspondence**: Refactored hand/digit bifurcation splits in `src/engine/procedural/bodyGenerator.ts` (`frontBestK`, `index-split`, and `five-digit` `canonUV`) to rely purely on topological loop indices rather than live morphed coordinates. Verified via `verifyVertexCorrespondence()` across all 8 presets at all 3 LODs (`matches: true`, `identicalIndices: true`, `identicalRegions: true`).
5. **Upgraded Studio Inspection Viewport** (`viewportRenderer.ts` & `ExperimentalMeshPreview.tsx`): Added `Clay` (neutral warm matte shading), `Skin`, `Regions` (12-zone map), and `Curvature` shaders, sagittal `X = 0` symmetry guide, `After (M02.5) / Before (M02 Base)` live comparison toggle, `Front Ortho` / `Side Ortho` quick camera views, `Knee/Calf` & `Foot/Ankle` focus targets, and live head-unit proportion readout (`7.x h`).

---

## 2. Reference Architecture & License Compatibility Audit

| Reference | License Summary | Technique Adapted (Clean-Room Math Only) | Restriction / Policy |
|---|---|---|---|
| **andrewtdiz/anime-pilot** | MIT License | Smooth parametric limb envelopes, anatomical cross-section sculpting, attribute attribution (`src/engine/`) | Compatible with MIT RPGForge; algorithmic math adapted cleanly without copying assets. |
| **MakeHuman / MPFB2** | AGPL-3.0 / GPL-3.0 code; CC0 base assets | Architectural concept of 1:1 vertex-correspondence morph deltas & independent muscle/fat axis separation | **Zero copyleft code imported**; implemented clean-room TS fields under MIT. |
| **MB-Lab** | AGPL / GPL | Phenotypic macro-slider composition concepts | No code or meshes imported. |
| **SMPL** | Restrictive research / non-commercial dual license | Studied general academic anatomical pose findings only | **Do NOT import** models, PCA weights, or SMPL parameters into MIT codebase. |
| **Mesh2Motion** | CC0 | Rest-pose posture alignment & bone landmark hierarchy clarity | Zero external binary mesh assets imported; 100% procedural. |

---

## 3. Baseline Visual Audit & Anatomical Corrections

Before refining `bodyGenerator.ts`, baseline orthographic turnaround sheets (`.qa-baseline/`) were generated across all 8 presets (`front`, `front 3/4`, `side`, `rear 3/4`, `back`) and inspected visually. Every defect observed in baseline and intermediate renders was resolved:

1. **Neck Collar, Gaze & Cranial Dome**:
   - *Fix*: Matched `headProfile` at `ht = 0` seamlessly to the top neck ring (`neckMatchRx`, `neckMatchZ`, zero sudden flange/notch) and rotated cranial profile toward level Frankfurt horizontal so chin does not tilt upward; rounded the parietal crown dome.
2. **Spine S-Curve, Thorax, Clavicles & Pelvis**:
   - *Fix*: Softened excessive upper thoracic kyphosis hump; sculpted suprasternal jugular hollow, clavicular collar bone relief, pectoral sternal split, female inframammary contour, oblique/linea alba grooves, scapular plateau, broad glute-to-hamstring transition, and smooth trochanteric hip sweep without shelf step.
3. **Knees, Calves, Ankles & Grounded Feet**:
   - *Fix*: Built patellar cap + gastrocnemius medial/lateral contour and malleoli widening; enforced strictly monotonic advancing `dorsalZ` across foot stations to eliminate the anterior ankle crease; rounded the calcaneal heel pad and thickened toe caps (`0` self-intersections across all 8 presets × 3 LODs).
4. **Hands & Opposable Thumb / Digit Bifurcations**:
   - *Fix*: Scaled thumb-palm web clearance proportionally to `handWidthHalf` with ring-1 smooth morphing to eliminate extreme tiny-wrist web overlap (`0` self-intersections on all 10 seeded randomized stress bodies), and moved `index-split` / `five-digit` loop splits onto invariant topological `canonUV` coordinates for 100% `identicalIndices` across presets.

---

## 4. Measured Benchmarks & Verification Matrix

Reproduced via `npm test` (`27/27` passing) and `npm run benchmark:m2`:

| LOD Tier | Finger Mode | Vertices | Triangles | Gen Time | 1:1 Correspondence (8/8 Presets) | Curvature Eval | Self-Intersections | Symmetry | Ground Error |
|---|---|---:|---:|---:|:---:|---:|---:|---:|---:|
| **NPC Low** | `mitten` | 1,361 | 2,714 | `10.00 ms` | `true` (`identicalIndices`, `regionIds`) | `6.28 ms` | `0` | `1.0000` | `0.0 m` |
| **Player Medium** | `index-split` | 4,107 | 8,174 | `25.5–34.2 ms` | `true` (`identicalIndices`, `regionIds`) | `1.65 ms` | `0` | `1.0000` | `0.0 m` |
| **Hero High** | `five-digit` | 11,453 | 22,802 | `98.78 ms` | `true` (`identicalIndices`, `regionIds`) | `24.78 ms` | `0` | `1.0000` | `0.0 m` |

### Preset Coverage (`Player Medium`, `anatomicalRefinement: 1`)
All 8 presets (`masculine-slim`, `masculine-average`, `masculine-athletic`, `masculine-heavy`, `feminine-slim`, `feminine-average`, `feminine-athletic`, `feminine-heavy`) pass with `wt: true`, `man: true`, `comp: 1`, `si: 0`, `groundErr: 0.0e+0`, and exact target stature (`1.65 m – 1.83 m`).

### Scope Boundaries & Honest Visual Verification Status
- **Scope Preserved**: Detailed facial features (eyes, nose, mouth, ears), hair, layered clothing/armor, `JOINTS_0`/`WEIGHTS_0` skinning, animations, and procedural GLB export remain intentionally deferred to Milestone 03+.
- **Visual Inspection Method**: Container runtime lacks a headless Chromium/Playwright binary; all Before (`anatomicalRefinement=0`) vs. After (`anatomicalRefinement=1`) clay turnaround sheets, close-ups, and 4-mode shader diagnostic sheets (`Clay`, `Skin`, `Regions`, `Curvature` + sagittal guide + joints) were rendered deterministically via `npx tsx scripts/qaCapture.ts --write-comparison` and directly inspected as PNGs. Interactive live-browser DOM clicking remains pending human verification in Chrome/Firefox.
