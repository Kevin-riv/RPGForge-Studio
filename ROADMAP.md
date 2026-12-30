# RPGForge Development Roadmap

## Core Platform & Studio
- **Unified Studio & Foundry Shell**: Obsidian/Charcoal dark workspace with Forged Bronze accents, Attributes & Derived Stats calculator, Visual Skill Tree, Gear & Inventory, Combat Arena, Godot 4 GDScript/`.tres` Exporter, and RPG Sandbox v3.
- **Character Foundry v0.47 (Stable Voxel Engine)**: 13 professions, layered wardrobe, 8-direction sprite rasterizer, 22 procedural animations, rigged/static GLB export.

## Procedural Character Engine Roadmap (8-Milestone Initiative)

Detailed architecture audits and milestone specifications:
- [`docs/MILESTONE_01_PROCEDURAL_ENGINE_AUDIT_AND_ROADMAP.md`](docs/MILESTONE_01_PROCEDURAL_ENGINE_AUDIT_AND_ROADMAP.md)
- [`docs/MILESTONE_02_PROCEDURAL_ANATOMY.md`](docs/MILESTONE_02_PROCEDURAL_ANATOMY.md)
- [`docs/MILESTONE_02_5_ANATOMICAL_REFINEMENT.md`](docs/MILESTONE_02_5_ANATOMICAL_REFINEMENT.md)
- [`docs/MILESTONE_04_2_INTEGRATION.md`](docs/MILESTONE_04_2_INTEGRATION.md)

- **Milestone 01: Procedural Character Engine Foundation (Completed)**
  - Dual-engine architecture (`voxel` stable default + `procedural-mesh` experimental) driven by a common `CharacterDefinition` schema.
  - Zero-dependency geometry utilities (`math`, `crossSection`, `meshBuilder`, `validation`).
  - Watertight indexed procedural humanoid torso prototype with live experimental 3D viewport inside Character Foundry.
- **Milestone 02: Full-Body Procedural Anatomy Engine (Completed)**
  - Authoritative glTF/Godot Y-up metre conventions (`+Y` up, `+Z` front, `+X` left, `y=0` soles, Neutral A-Pose).
  - Watertight single-component full-body mesh (`ManifoldCageBuilder` Hybrid Strategy C) across 8 presets, 3 LOD budgets, and 24 rig joint landmarks.
- **Milestone 02.5: Anatomical Refinement & Surface Sculpting (Completed — Legacy Fallback Preserved)**
  - Landmark-driven proportion model (`computeAnatomicalProportions`, `7.0–8.1` adult head-units).
  - Layered spatial sculpting fields (`muscularity` vs. `bodyFat`, `anatomicalRefinement` toggle), 12 anatomical `regionIds`, discrete curvature proxy, and 100% 1:1 vertex/index correspondence across all 8 presets at all 3 LODs.
  - Preserved as selectable fallback (`engineVersion: 'm02.5'`).
- **Milestone 04.2: Pure-Quad Anatomy Integration & Three.js Viewport (Completed — Automated Tests & Offline PNG QA Passing; Live WebGL Click-Through Pending)**
  - Pure-quad control cages, Catmull–Clark subdivision, BFS half-edge winding repair, orphan vertex pruning (`χ = 2`, `0` degenerate quads/tris, `0` unused verts), and monotone spline envelopes.
  - Concentric parametric chest/pectoral portals, dimorphic head/jaw/nose/rounded C-pinna ears, 18-vertex shoulders, articulated 5-finger hands, and heel-turn 5-toe feet across 4 LODs (`npc-low`, `player-medium`, `hero-high`, `sculpting-preview`).
  - Hardware-accelerated Three.js WebGL inspection viewport with SW fallback, section slicing + live circumference, Before/After & M/F split compare, and isolated GLB reference import (`35/35` tests passing).
- **Next Milestones (03+): Detailed Facial Features, Hair, Clothing, Skinning & Procedural GLB Export**
  - Finished eyes/eyelids/lips/expressions, hairstyles, layered clothing/armor shells, automated humanoid rig weights (`JOINTS_0`/`WEIGHTS_0`), animation retargeting, and procedural GLB export for Godot 4.2+.
