# RPGForge

**Design. Create. Test. Forge.**

An open-source RPG development toolkit featuring procedural character creation, eight-direction sprites, animated 3D models, gameplay system editors, interactive playtesting and Godot integration. Free, modular and offline-first.

**Repository:** [https://github.com/Kevin-riv/RPGForge-Studio](https://github.com/Kevin-riv/RPGForge-Studio)

---

## 1. Product Vision

RPGForge is built for independent game developers and small studios seeking a professional, reliable, and engine-agnostic toolkit for crafting role-playing games. It bridges the gap between asset creation and gameplay system programming, with native first-class integration for **Godot 4.2+**.

### Core Modules
- **RPGForge Foundry**: Visual asset creation, procedural characters, modular equipment, eight-direction sprite rendering, animation libraries, and GLB/JSON/PNG exports.
- **RPGForge Studio**: Interactive editors for character attributes, visual skill graphs, inventory management, tactical combat simulation, item forging, and GDScript code export.
- **RPGForge Sandbox**: A fully playable browser-based 3D environment for testing gameplay mechanics, combat, and generated assets in real time.
- **RPGForge Core**: Deterministic procedural calculations, data serialization, and reusable schemas.
- **RPGForge Godot Toolkit**: Reusable Godot 4 C# and GDScript components, resource loaders (`.tres`), and asset import pipelines.

---

## 2. Implemented Functionality (Milestone 01)

- **Character Foundry v0.47**: Procedural character generator with multi-layer clothing, color swatches, 2D/3D viewport previews, 8-direction sprite rendering, 22 animation options, and rigged GLB/ZIP/JSON exports.
- **Attributes & Character Sheet**: Live derived stat calculations (HP, MP, defense, critical hits, speed), level progression curves, and attribute allocation.
- **Visual Skill Tree**: Interactive node graph editor with branch progression, prerequisites, rank scaling, and GDScript code preview.
- **Gear & Inventory**: Equipment paperdoll, rarity-coded item slots, inventory management, and Item Forge editor.
- **Combat Arena**: Turn-based tactical combat simulator against dynamic enemies with combat logs, skill casting, and status effects.
- **Godot 4 Code Exporter**: Instant export of GDScript definitions, stats, and resource files.
- **Playable RPG Sandbox v3**: 3D voxel-based gameplay testing sandbox.

---

## 3. Product Architecture

RPGForge follows a modular architecture inspired by professional tools like Godot and Blender:
- **Presentation**: React 19 + Tailwind CSS styled with professional charcoal/obsidian surfaces and forged bronze accents.
- **State Management**: Reactive local state synchronized with offline storage.
- **Asset Pipeline**: Client-side procedural generation and geometry export.

---

## 4. Installation & Local Development

### Prerequisites
- Node.js (v18+ recommended)
- Bun or npm

### Commands
```bash
# Clone the repository
git clone https://github.com/Kevin-riv/RPGForge-Studio.git
cd RPGForge-Studio

# Install dependencies
npm install

# Run local development server
npm run dev

# Build for production
npm run build

# Type check / Lint
npm run lint
```

---

## 5. Supported Export Formats
- **Graphics**: PNG (Sprite sheets & single frames).
- **Models**: GLB / glTF 2.0 (Rigged and animated character meshes).
- **Data & Code**: JSON (Project state, items, skills) & GDScript / Godot Resource (`.tres`).

---

## 6. Offline Compatibility
RPGForge is **100% offline-first**. No cloud accounts, mandatory backend databases, or AI model runtime dependencies are required. All generation and calculations occur locally in the browser.

---

## 7. Known Limitations
- Extreme character proportion adjustments can occasionally cause minor clothing clipping in complex armor meshes.
- Two-handed polearm socket alignments in exported GLB models require manual adjustment in Godot 3D viewports depending on skeleton scale.

---

## 8. Development Roadmap
- **Milestone 01**: Application Foundation, Character Foundry, Studio Editors, and Sandbox (Current).
- **Milestone 02**: Advanced Godot skeletal rigging pipeline and multi-layer equipment blending.
- **Milestone 03**: Node-based dialogue graph builder and branching questline serialization.

---

## 9. Contribution Guidelines
Contributions, bug reports, and feature requests are welcome! Please open an issue or submit a pull request on GitHub.

---

## 10. License

MIT License

Copyright (c) 2026 Kevin Jose Rivero Briceño

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
