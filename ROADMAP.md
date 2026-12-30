# RPGForge Development Roadmap

Reconciled master roadmap aligning existing procedural engine achievements (`m04.2-quad`, v21 SDF sculpt, native PBR Skin Studio) with the modular toolkit architecture (**Foundry → Core → Bridge → Sandbox**).

---

## Completed Foundation (`v0.10` – `v0.65`)

- **Milestone 01 (`v0.20`):** Dual-engine `CharacterDefinition` schema & router (`voxel` + `procedural-mesh`), zero-dependency geometry kernel, watertight lofted torso prototype (`docs/MILESTONE_01_PROCEDURAL_ENGINE_AUDIT_AND_ROADMAP.md`).
- **Milestone 02 (`v0.30`):** Authoritative Y-up / +Z-forward metre conventions, `ManifoldCageBuilder` Strategy C watertight full-body mesh across 8 presets × 3 LODs, 24 skeletal rig landmarks (`docs/MILESTONE_02_PROCEDURAL_ANATOMY.md`).
- **Milestone 02.5 (`v0.35`):** Landmark proportions (`computeAnatomicalProportions`), layered muscularity/adipose sculpt fields, 12 canonical `regionIds`, and 1:1 correspondence (`docs/MILESTONE_02_5_ANATOMICAL_REFINEMENT.md`).
- **Milestone 04.2 (`v0.42`):** Pure-quad anatomy generator (`catmullClarkSubdivide`, BFS orientation repair, Euler `χ = 2`, 0 degenerate quads/tris), concentric chest portals, dimorphic cranium/nose/C-pinna ears, 5-finger hands & 5-toe feet across 4 LODs (`docs/MILESTONE_04_2_INTEGRATION.md`).
- **Update 1 — Repository Stabilization & Native Skin Studio (`v0.50`):**
  - C² v21 anatomical head/face/torso SDF shrinkwrap (`v21SdfSculpt.ts`) with uniform isotropic scale, tangent-plane quad relaxation, anti-pinch crease protection, and exact on-surface normal baking.
  - Native React + Three.js **PBR Skin Studio** (`SkinStudioView.tsx`) powered by `src/engine/renderer/skinLayer.ts`, replacing the standalone HTML `<iframe>` and synchronizing live with `ExperimentalMeshPreview`.
  - Repository cleanup (`README.md`, `ROADMAP.md`, `CHANGELOG.md`, `KNOWN_ISSUES.md` synced; redundant archives/HTML duplicates removed) and `.github/workflows/ci.yml`.
- **Update 2 — Procedural Rigging, Core Animations & Real `.glb` Export (`v0.55`):**
  - Deterministic region-constrained 24-bone vertex skinning (`src/engine/procedural/skinning.ts`: `JOINTS_0` / `WEIGHTS_0`, `0` zero-weight vertices, CPU Linear Blend Skinning evaluator).
  - Native Three.js `SkinnedMesh` + live `SkeletonHelper` joints + `AnimationMixer` player inside `ExperimentalMeshPreview` supporting 8 core RPG clips (`Rest`, `Idle`, `Walk`, `Run`, `Slash (1H)`, `Two-Hand Strike`, `Cast`, `Block`) with speed control.
  - Real `GLTFExporter` binary `.glb` exporter (`src/engine/exporter/glbExporter.ts`) bundling `COLOR_0` anatomical SSS vertex shading, tiled PBR skin `normalTexture`/`metallicRoughnessTexture`/`occlusionTexture`, 24-bone `Skeleton`, and all 8 `AnimationClip`s for Godot 4.2+.
- **Update 3 — Modular Hair, Conformal Clothing & 8-Dir Sprite Rasterizer (`v0.60`):**
  - Consolidated **PBR Skin Studio** exclusively inside **Character Foundry** (removed duplicate top navigation tab) and made native **Procedural Character** the default Foundry view without mounting the legacy HTML iframe unless explicitly selected.
  - Added modular procedural hairstyles (`src/engine/procedural/wardrobe/hairGenerator.ts`) and conformal armor/tunic/robe/boot/glove shells (`src/engine/procedural/wardrobe/clothingGenerator.ts`) with boundary-safe face masking to eliminate skin clipping across animations and `.glb` export.
  - Added unified 8-direction orthographic sprite rasterizer & Godot 4 `SpriteFrames` `.tres` exporter (`src/engine/exporter/spriteSheetExporter.ts`) with WebGL + CPU Z-buffer support.
- **Update 4 — Unified Project Store (`RPGForgeProject`, `v0.65`, Current):**
  - Added versioned multi-character `RPGForgeProject` schema (`src/types/project.ts`, `src/services/projectStore.ts`) with IndexedDB persistence, automatic legacy `localStorage` migration, portable `.rpgforge.json` export/import, and 30-step immutable undo/redo (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Y`).
  - Added `ProjectManagerModal`, header Character Switcher, Undo/Redo controls, shared custom Item Forge library, and Project Skin Library linking **Character Foundry ↔ PBR Skin Studio ↔ Character Sheet ↔ Inventory ↔ Godot Exporter**.

---

## Upcoming Updates (`v0.75` – `v1.00`)

### **Update 5 — RPGForge Bridge & Godot 4 Addon Pack (`v0.75` – `v0.90`, Next)**
- Complete downloadable Godot 4.2+ bundle (`addons/rpgforge/`) providing GDScript character loader, `AnimationTree` controller, `.tres` attribute/skill/item resources, and a playable verification `.tscn` scene.

### **Update 6 — Pure-TS Rules Core, Combat Simulator & Narrative/Sandbox (`v0.90` – `v1.00`)**
- Decouple rules calculations from React UI, add Monte Carlo balancing simulations in `CombatArena`, integrate NPC / branching Dialogue / Quest editors, migrate `SandboxView` from HTML iframe to native React/Three.js, and ship `v1.00` offline/web release.
