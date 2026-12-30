# RPGForge Known Issues

## Legacy Iframe Migration Status
- **Foundry Voxel Tab (`public/rpgforge_character_foundry_v0_47.html`):** Preserved purely as an opt-in **Legacy Voxel** tab inside Character Foundry (`FoundryView.tsx`); it is no longer mounted by default now that native TypeScript rigging, hair, conformal clothing, `.glb`, and 8-direction sprite export (`v0.60`) are live. Kept parity-tested (`tests/proceduralEngine.test.ts`).
- **RPG Sandbox (`public/rpgforge_polished_v3.html`):** Still embedded as a prototype iframe pending migration to a native TypeScript `RPGForgeProject`-backed Sandbox (`v0.92+`).
- **Two-Handed Grip & Extreme Cloth Clipping (v0.47 Voxel Engine):** Legacy v0.47 voxel assets with polearms can still show slight grip offsets or overlap under extreme voxel body sliders; prefer the native **Procedural Character** engine (`v0.60`) with boundary-safe skin masking.

## Procedural Pure-Quad & PBR Skin Engine (`m04.2-quad` + `v21SdfSculpt`)
- **Sandbox Prototype Isolation (`v0.92+` target):** Foundry, PBR Skin Studio, Character Sheet, Skills, Inventory, Combat Arena, and Godot Exporter now share the IndexedDB `RPGForgeProject` store (`v0.65`); `SandboxView` still runs the legacy `rpgforge_polished_v3.html` iframe until Update 6 migrates it to native React/Three.js.
- **Hardware-Independent 8-Dir Sprite Rasterizer Fallback:** Software Z-buffer fallback renders per-vertex shaded spritesheets seamlessly when WebGL is unavailable; browser runs use full WebGL orthographic `RoomEnvironment` PBR + normal maps (`128px × 128px` cells).
- **Minor Higher-LOD Crease Polish:** `npc-low` achieves `0` self-intersections across all 8 presets; heavier presets at higher subdivision retain minor localized socket creases pending contact-relaxation polish.
- **Live Chromium WebGL Verification Pending in Container:** Headless Chromium/Playwright binaries are unavailable in this runtime container. Geometry, topology (`χ = 2`), C² SDF residuals, shader compilation strings, CPU LBS deformation, binary `.glb` structure, software Z-buffer sprite atlases, and `RPGForgeProject` persistence/undo logic are verified automatically (`npm test`), while live browser click-through runs on dev/user browsers.
