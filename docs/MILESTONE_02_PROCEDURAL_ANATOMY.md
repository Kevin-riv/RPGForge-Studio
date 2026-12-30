# RPGForge — Milestone 02: Full-Body Procedural Anatomy Engine

**Status**: Complete (Automated Verification Passing; Visual Browser Inspection Pending Human/Browser Review)  
**Date**: 2026-12-29  
**Reference Studied**: [andrewtdiz/anime-pilot](https://github.com/andrewtdiz/anime-pilot) (MIT License, algorithmic inspiration only — zero copied assets/GPL code)  
**Default Engine Preserved**: RPGForge Character Foundry v0.47 (Voxel Hull Carver) remains completely intact as the stable default.

---

## 1. Executive Summary

Milestone 02 transforms Milestone 01's continuous procedural torso prototype into a complete, watertight, single-component humanoid anatomy engine (`generateProceduralBody`) integrated cleanly behind RPGForge's dual-engine architecture (`ProceduralBodyAdapter` + `DualCharacterEngineRouter`).

### Key Capabilities Delivered
- **Authoritative Coordinate Conventions** (`src/engine/procedural/conventions.ts`): Right-handed `+Y` up, `+Z` front, `+X` left, ground sole at `y = 0.0000 m`, units in metres (`1:1` glTF 2.0 / Godot 4.x compatible), Neutral A-Pose (`31°` downward arm abduction, `6°` elbow flexion).
- **Refined Sculpted Torso**: Clavicle ridge, suprasternal/jugular notch, pectoral relief vs. dimorphic teardrop female breast modeling, sternum valley, ribcage flank pinch, abdominal muscle/fat relief, scapulae, paraspinal furrow, S-curve spine, and gluteal lobes.
- **Complete Upper & Lower Body + Temporary Anatomical Head**:
  - Continuous manifold neck and simplified head (chin, jaw taper, flat `+Z` facial orientation, brow hint, cranial dome — intentionally excluding facial eyes/nose/mouth/ears/hair belonging to Milestone 03).
  - Deltoid-to-axilla shoulder ports extruding `31°` upper arms, `6°` flexed elbows, forearms, flattened wrists, metacarpal palms, bifurcated opposable thumbs, and LOD-tiered fingers (`mitten` / `index-split` / `five-digit`).
  - Pelvis bifurcation into asymmetric sculpted thighs, patella knees, gastrocnemius calves, ankle malleoli, arched soles, and tapered feet resting flat on `y = 0`.
- **Single-Component Watertight Hybrid Junctions** (`ManifoldCageBuilder`): Empirical comparison across Topological Ring Stitching (A), Surface-Nets Implicit SDF (B), and Hybrid Explicit Manifold Cage + Contour Fields (C).
- **24-Joint Rig Landmarks**: Synchronized anatomical skeletal landmark tree (`root` → `head`, `hand_L/R`, `foot_L/R`) with X-ray bone/joint viewport overlay.
- **8 Editable Presets & 3 LOD Tiers**: `masculine-slim` .. `feminine-heavy` unified under one dimorphic generator (`species: 'human'`) and 3 LOD profiles (`npc-low`, `player-medium`, `hero-high`).

---

## 2. Coordinate Conventions & Rest Pose

Defined in `ANATOMICAL_COORDINATE_CONVENTIONS`:
- **Units**: Metres (`1.0 unit = 1.0 m`)
- **Handedness**: Right-handed
- **Vertical Axis (`+Y`)**: Feet flat on `y = 0` ground plane up to cranial apex (`max.y === totalHeightMetres ± 0.0001 m`).
- **Forward Axis (`+Z`)**: Facial/chest anterior direction (matching Foundry `GLB_CORE` and Godot look-at conventions when imported cleanly).
- **Lateral Axes**: `+X` anatomical left, `-X` anatomical right (`+X × +Y = +Z`).
- **Rest Pose Decision (`neutral-a-pose`)**: Arms angled `31°` downward from horizontal with `6°` anterior elbow flexion. This minimizes deltoid/axillary skin stretching compared to `90°` T-pose and provides generous inter-thigh/arm clearance for binding (`Milestone 03+`) and clean shoulder port quadrangulation.

---

## 3. Junction Strategy Benchmark (Method A vs. Method B vs. Method C)

Executed empirically via `evaluateJunctionStrategies()` (`src/engine/procedural/junctionEval.ts`, reproducible via `npm run benchmark:m2`) on identical shoulder-arm anatomical capsules:

| Strategy | Vertices | Triangles | Gen Time | Watertight | Manifold | Connected Components | Preserves Edge Loops | Preserves Linear UVs |
|---|---:|---:|---:|:---:|:---:|:---:|:---:|:---:|
| **A: Topological Ring Stitching** | 195 | 384 | 0.76 ms | Yes | Yes | 1 | Yes | Yes |
| **B: Localized Implicit SDF (Surface-Nets)** | 2,058 | 4,112 | 48.33 ms | Yes | Yes | 1 | No | No |
| **C: Hybrid Cage + Localized Contour Field (Selected)** | **195** | **384** | **0.39 ms** | **Yes** | **Yes** | **1** | **Yes** | **Yes** |

### Why Strategy C Was Selected
1. **Predictable Deformation Edge Loops**: Clean concentric rings at shoulders, elbows, wrists, hips, knees, and ankles allow clean weight-painting and crease preservation in Milestone 03.
2. **LOD Budget Efficiency & Speed**: `~10.7×` fewer triangles than Surface-Nets on a single junction and `~60–120×` faster generation (`0.39 ms` vs `48.33 ms`).
3. **Analytic Contour Quality**: Combines explicit `ManifoldCageBuilder` ports (`extractGridWindowPort`, `bifurcateLoop`, `relaxVertices`) with smooth analytical relief (`smoothstep`, `bell`, `hermiteTable`) across deltoid, axilla, pectoral, and gluteal zones without voxel staircase artifacts.

---

## 4. Full-Body LOD Profiles & Measured Benchmarks

Measured on container Node runtime (`npm run benchmark:m2`, `800×600` software Z-buffer viewport):

| LOD Profile | Finger Mode | Target Budget | Measured Verts | Measured Tris | Gen Time | Validate + SI Time | Software Render (`800×600`) | Symmetry Score | Self-Intersections |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **NPC Low** (`npc-low`) | `mitten` | 1,500–4,000 | 1,193 | **2,378** | 9.50 ms | 28.2 ms | 47.0 ms *(warmup)* | 1.0000 | **0** |
| **Player Medium** (`player-medium`) | `index-split` | 6,000–15,000 | 3,551 | **7,062** | 30.63 ms | 57.9 ms | **27.3 ms** | 1.0000 | **0** |
| **Hero High** (`hero-high`) | `five-digit` | 20,000–40,000 | 10,725 | **21,346** | 91.72 ms | 269.1 ms | **46.2 ms** | 1.0000 | **0** |

### Software Rasterizer Evaluation (`ProceduralViewportRenderer`)
- The current CPU Z-buffer renderer (`800×600`) achieves `27.3 ms` (~36 FPS) on `player-medium` (`7,062` tris) and `46.2 ms` (~21 FPS) on `hero-high` (`21,346` tris).
- Because interactive viewport scrubbing at `hero-high` plus upcoming **Milestone 03/04 layered clothing shells, hair cards, and textured materials** will push CPU triangle rasterization past `30k–50k` triangles, upgrading the experimental viewport to **WebGL2 / Three.js** should be prioritized during **Milestone 03** once rigged/clothed meshes arrive, while retaining `ProceduralViewportRenderer` as a deterministic headless QA rasterizer in Node CI.

---

## 5. Presets & Schema Architecture

### Unified Generator + Dimorphism + Species Extensibility
All 8 adult presets are synthesized through a single `generateProceduralBody` mathematical core (`src/engine/procedural/presets.ts`, `bodyGenerator.ts`) modulated symmetrically by anatomical proportions, shoulder slope, ribcage depth, pelvic flare, pectoral vs. mammary lobe profiles, and `bodyFat` / `muscularity` composition curves. `CharacterDefinition.identity.species` (`'human'`) provides a clean forward hook for future demi-human/fantasy archetypes (elf, dwarf, orc, beastfolk) without breaking serialization (`schemaVersion: '1.0.0'`).

| Preset ID | Target Height | Measured Height | Measured Verts | Measured Tris | Gen Time (`player-medium`) | Ground Error | Watertight / Manifold / 1-Comp |
|---|---:|---:|---:|---:|---:|---:|:---:|
| `masculine-slim` | 1.7700 m | 1.7700 m | 3,551 | 7,062 | 23.60 ms | `0.0e+0` | Pass (0 SI) |
| `masculine-average` | 1.7900 m | 1.7900 m | 3,551 | 7,062 | 21.32 ms | `0.0e+0` | Pass (0 SI) |
| `masculine-athletic` | 1.8300 m | 1.8300 m | 3,551 | 7,062 | 22.60 ms | `0.0e+0` | Pass (0 SI) |
| `masculine-heavy` | 1.8000 m | 1.8000 m | 3,551 | 7,062 | 23.75 ms | `0.0e+0` | Pass (0 SI) |
| `feminine-slim` | 1.6500 m | 1.6500 m | 3,551 | 7,062 | 28.53 ms | `0.0e+0` | Pass (0 SI) |
| `feminine-average` | 1.6700 m | 1.6700 m | 3,551 | 7,062 | 19.38 ms | `0.0e+0` | Pass (0 SI) |
| `feminine-athletic` | 1.7100 m | 1.7100 m | 3,551 | 7,062 | 21.63 ms | `0.0e+0` | Pass (0 SI) |
| `feminine-heavy` | 1.6800 m | 1.6800 m | 3,551 | 7,062 | 22.75 ms | `0.0e+0` | Pass (0 SI) |

---

## 6. Anatomical Rig Landmarks (24 Joints)

Exported on every `GenerationResult.landmarks`:
- **Axial Chain**: `root` (`[0, 0, 0]`) → `pelvis` → `spine` → `chest` → `neck` → `head`
- **Upper Limbs (L/R symmetric to `< 1e-12`)**: `clavicle_L/R` → `shoulder_L/R` → `elbow_L/R` → `wrist_L/R` → `hand_L/R`
- **Lower Limbs (L/R symmetric to `< 1e-12`)**: `hip_L/R` → `knee_L/R` → `ankle_L/R` → `foot_L/R`

---

## 7. Visual QA Limitation & Reproducible Verification Procedure

- **Environment Constraint**: Headless Chromium / Playwright / Firefox (`NO_BROWSER_BIN`) is not installed in the container, so interactive Web/Canvas screenshots could not be captured inside a live browser engine.
- **Visual Approval Status**: **Pending** human or browser-backed visual review.
- **Automated Software-Renderer QA Capture Tooling**: `npm run qa:capture` (`scripts/qaCapture.ts`) deterministically renders **43 offline views** via `ProceduralViewportRenderer` (all 8 presets × front + 3/4 wireframe/joint views, 9 compass angles `N..NW` + `3/4` on masculine & feminine averages, all 3 LOD wireframes, and 6 anatomical close-ups: `Shoulder/Armpit`, `Pelvis/Hip`, `Elbow`, `Knee`, `Hand`, `Neck/Head`). Running `npm run qa:capture -- --write-ppm .qa-captures` writes inspectable `.ppm` screenshots to disk.

### Reproducible Browser Verification Checklist
1. Run `npm run dev` (or open the AI Studio preview on port `3000`).
2. Open **Character Foundry**, select **`Procedural Mesh (Experimental)`**.
3. Cycle through all 8 presets (`M·Slim` .. `F·Heavy`) and inspect `N, NE, E, SE, S, SW, W, NW, 3/4` plus close-up focus targets (`Shoulder`, `Pelvis/Hip`, `Head/Neck`, `Hand`) in both Perspective and Orthographic modes.
4. Toggle `Wireframe`, `Joints`, `Grid`, and `Height` ruler, and test extreme sliders + `Reset All`.
5. Switch back to **`Voxel Engine (Default)`** and confirm Character Foundry v0.47 8-direction canvas + GLB export continue operating cleanly.
