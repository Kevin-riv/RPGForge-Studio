# RPGForge

**Design. Create. Test. Forge.**

An open-source RPG development toolkit connecting procedural 3D/2D character creation, PBR dermal synthesis, RPG gameplay system editors, interactive playtesting, and native **Godot 4.2+** integration. Free, modular, and offline-first under the MIT license.

**Repository:** [https://github.com/Kevin-riv/RPGForge-Studio](https://github.com/Kevin-riv/RPGForge-Studio)

---

## 1. Product Vision

RPGForge bridges visual asset creation and functional RPG engineering so independent developers and small studios can design characters, rulesets, items, skills, and combat encounters—then export Godot-ready assets and scripts from one unified workspace.

### Core Modules
- **RPGForge Foundry (`src/engine/` & `src/components/foundry/`):**
  - **Pure-Quad Procedural Anatomy Engine (`m04.2-quad`):** Watertight manifold Euler `χ = 2` meshes across 8 dimorphic presets and 4 LODs (`npc-low`, `player-medium`, `hero-high`, `sculpting-preview`) with C² v21 head/face/torso SDF shrinkwrap, concentric chest portals, and 24-joint skeletal landmarks.
  - **Native PBR Skin Studio (`SkinStudioView.tsx` & `src/engine/renderer/skinLayer.ts`):** Hardware-accelerated Three.js 7-channel Voronoi dermal generator (Diffuse, Normal, Height, AO, Edge, Smoothness, Metallic) synchronized live with the 3D character viewport.
  - **Character Foundry Voxel Legacy (`v0.47`):** Preserved fallback voxel carver, modular wardrobe, 8-direction sprite rasterizer, and 22-animation exporter during native migration.
- **RPGForge Studio (`src/components/` & `src/services/`):** Interactive editors for attributes & derived stats, visual skill trees, equipment & Item Forge, and turn-based tactical combat simulation.
- **RPGForge Godot Bridge (`src/services/godotExporter.ts`):** GDScript `.tres`/`CharacterStats`/skill/item code export targeting Godot 4.2+.
- **RPGForge Sandbox (`src/components/sandbox/`):** Playable 3D prototype environment (targeted for native TypeScript migration).

---

## 2. Commands & Automated Verification

### Prerequisites
- Node.js (v20+ / v22+ recommended)
- npm or Bun

```bash
# Install dependencies
npm install

# Run local development server (http://localhost:3000)
npm run dev

# Strict TypeScript type-check
npm run lint

# Run automated geometry, topology, adapter & PBR skin tests
npm test

# Production build
npm run build

# Offline benchmark & software QA visual captures
npm run benchmark:m2
npm run qa:capture
```

---

## 3. Supported Export Formats
- **Textures:** 1024×1024 PBR PNG skin maps (Diffuse, Normal, Height, AO, Edge, Smoothness, Metallic).
- **Sprites:** 8-direction PNG sprite sheets & frame metadata (via Foundry Voxel engine; procedural 8-dir unified pipeline scheduled in `v0.60`).
- **3D Models:** GLB / glTF 2.0 (Voxel GLB currently; native skinned `m04.2` `.glb` scheduled in `v0.55`).
- **Data & Code:** JSON project/item definitions and Godot 4.2+ GDScript / `.tres` resources.

---

## 4. Development Roadmap (`v0.50` → `v1.00`)
See [`ROADMAP.md`](ROADMAP.md) for the reconciled milestone plan, [`CHANGELOG.md`](CHANGELOG.md) for release notes, and [`KNOWN_ISSUES.md`](KNOWN_ISSUES.md) for current limitations.

- **v0.50 (Current):** Repo stabilization, native React + Three.js PBR Skin Studio (eliminating HTML iframe duplication), synced docs, and GitHub Actions CI.
- **v0.55:** Procedural auto-skinning (`JOINTS_0` / `WEIGHTS_0`), Three.js skeletal animation player, and native `m04.2` `.glb` export.
- **v0.60:** Modular hairstyles, body-conforming clothing shells, and unified 8-direction sprite rasterizer.
- **v0.65:** Unified multi-character `RPGForgeProject` store (IndexedDB + `.zip` backup) linking Foundry, Studio, Sandbox, and Godot Bridge.
- **v0.75–v0.90:** Full Godot 4 addon (`addons/rpgforge/`) with `glb` + `.tres` + `.tscn` bundle export.
- **v0.90–v1.00:** Pure-TS RPG rules core, Monte Carlo combat balancing, NPC/Dialogue/Quest graphs, and native Sandbox migration.

---

## 5. Offline & Licensing
RPGForge is **100% offline-first** and released under the **MIT License**. See [`LICENSE`](LICENSE) and [`PROJECT_RULES.md`](PROJECT_RULES.md).
