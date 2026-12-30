# RPGForge Known Issues

## Character Foundry
- **Clothing Clipping**: Extreme body weight/height sliders can occasionally produce minor z-fighting with layered armor meshes.
- **Two-Handed Grip Alignment**: Polearms and heavy two-handed weapons may require manual socket adjustment in Godot 3D inspector depending on character skeletal scale.

## Experimental Procedural Mesh Engine (Milestone 04.2 Pure-Quad)
- **Neutral Craniofacial Base Only**: Finished eyes, eyelids, lips, facial expressions, and hairstyles remain intentionally deferred; Milestone 04.2 refines only skull, jaw, chin, cheekbone, brow, integrated nose, and rounded C-pinna ear base forms.
- **Rig Weights, Clothing & Procedural GLB Export Deferred**: `JOINTS_0`/`WEIGHTS_0` skinning weights, animation retargeting, layered clothing/armor shells, and procedural GLB export are deferred (existing Character Foundry v0.47 voxel GLB export remains unchanged).
- **Minor Anterior Axilla / Shoulder Transition Polish**: Offline closeup renders show a subtle crease fold where the anterior edge of the 18-vertex arm socket exits the torso wall; topology remains watertight, manifold (`χ = 2`), and zero-degenerate.
- **Minor High-LOD Self-Intersections**: `npc-low` has `0` self-intersections across all 8 presets; `player-medium` retains a small single-digit self-intersection count in localized creases on heavier presets pending future contact-relaxation polish.
- **Live Chromium WebGL Verification Pending**: Headless browser binaries (`chromium` / `playwright`) are unavailable in this container. Visual checks used offline software-rendered Before/After and closeup PNGs; live browser WebGL shader rendering and interactive UI click-through remain pending.

## General
- **Browser Audio/WebGL Context**: In very old browsers with hardware acceleration disabled, 3D CSS viewport rendering in the Sandbox may experience reduced frame rates.
