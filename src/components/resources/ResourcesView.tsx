import React, { useState } from 'react';
import { BookOpen, Map, AlertTriangle, CheckCircle2 } from 'lucide-react';

export const ResourcesView: React.FC = () => {
  const [activeDoc, setActiveDoc] = useState<'overview' | 'rules' | 'roadmap' | 'issues' | 'changelog'>('overview');

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="bg-[#191b1e] border border-[#393d35] rounded-xl p-6 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#393d35] pb-6">
          <div>
            <div className="flex items-center gap-2 text-[#b29670] text-xs font-mono uppercase tracking-wider mb-1">
              <BookOpen className="w-4 h-4" /> RPGForge v0.65 Alpha Documentation
            </div>
            <h1 className="text-2xl font-bold font-serif text-[#e5dfd1]">
              Engine Architecture & Project Resources
            </h1>
            <p className="text-sm text-[#a7ab9e] mt-1">
              Free offline-first RPG development toolkit for independent creators and Godot 4.2+ developers.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setActiveDoc('overview')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                activeDoc === 'overview'
                  ? 'bg-[#2b302a] text-[#f4ecd8] border border-[#b29670]/50'
                  : 'bg-[#20241f] text-[#a7ab9e] hover:text-[#e5dfd1]'
              }`}
            >
              Overview
            </button>
            <button
              onClick={() => setActiveDoc('rules')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                activeDoc === 'rules'
                  ? 'bg-[#2b302a] text-[#f4ecd8] border border-[#b29670]/50'
                  : 'bg-[#20241f] text-[#a7ab9e] hover:text-[#e5dfd1]'
              }`}
            >
              PROJECT_RULES.md
            </button>
            <button
              onClick={() => setActiveDoc('roadmap')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                activeDoc === 'roadmap'
                  ? 'bg-[#2b302a] text-[#f4ecd8] border border-[#b29670]/50'
                  : 'bg-[#20241f] text-[#a7ab9e] hover:text-[#e5dfd1]'
              }`}
            >
              ROADMAP.md
            </button>
            <button
              onClick={() => setActiveDoc('issues')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                activeDoc === 'issues'
                  ? 'bg-[#2b302a] text-[#f4ecd8] border border-[#b29670]/50'
                  : 'bg-[#20241f] text-[#a7ab9e] hover:text-[#e5dfd1]'
              }`}
            >
              KNOWN_ISSUES.md
            </button>
            <button
              onClick={() => setActiveDoc('changelog')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                activeDoc === 'changelog'
                  ? 'bg-[#2b302a] text-[#f4ecd8] border border-[#b29670]/50'
                  : 'bg-[#20241f] text-[#a7ab9e] hover:text-[#e5dfd1]'
              }`}
            >
              CHANGELOG.md
            </button>
          </div>
        </div>

        <div className="mt-6 text-[#e5dfd1] text-sm leading-relaxed space-y-4">
          {activeDoc === 'overview' && (
            <div className="space-y-4">
              <h3 className="text-lg font-serif text-[#c5ab7c]">RPGForge v0.65 Alpha Architecture</h3>
              <p>
                RPGForge unifies procedural 3D character synthesis, native PBR texture authoring, RPG systems editing, tactical combat simulation, and Godot 4 export inside one IndexedDB-backed workspace:
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                <div className="bg-[#20241f] border border-[#393d35] p-4 rounded-lg">
                  <h4 className="font-semibold text-[#c5ab7c] mb-1">Character Foundry (v2.1 Pure-Quad)</h4>
                  <p className="text-xs text-[#a7ab9e]">Manifold pure-quad anatomy mesh, sculptural 3D wardrobe layers (tunics, robes, plate armor, cloaks, boots), full nude/strip toggles, 24-bone animation rig, .GLB export, and 8-direction SpriteFrames (.tres + PNG) rasterization.</p>
                </div>
                <div className="bg-[#20241f] border border-[#393d35] p-4 rounded-lg">
                  <h4 className="font-semibold text-[#c5ab7c] mb-1">Native 7-Channel PBR Skin Studio</h4>
                  <p className="text-xs text-[#a7ab9e]">TypeScript seamless Voronoi micro-relief synthesizer producing Diffuse, Normal, Roughness, AO, Clearcoat, Subsurface, and Micro-Mask maps synced directly to Three.js characters and project presets.</p>
                </div>
                <div className="bg-[#20241f] border border-[#393d35] p-4 rounded-lg">
                  <h4 className="font-semibold text-[#c5ab7c] mb-1">Unified RPG Project Store</h4>
                  <p className="text-xs text-[#a7ab9e]">Multi-character IndexedDB repository with 30-step immutable undo/redo, shared Item &amp; Skin libraries, portable .rpgforge.json bundles, and live syncing across Foundry, Sheet, Skills, Inventory, Combat, and GDScript exports.</p>
                </div>
                <div className="bg-[#20241f] border border-[#393d35] p-4 rounded-lg">
                  <h4 className="font-semibold text-[#c5ab7c] mb-1">Godot 4.2+ Export Pipeline</h4>
                  <p className="text-xs text-[#a7ab9e]">Ready-to-import GDScript resource classes (CharacterStats.gd, SkillTreeManager.gd, InventoryManager.gd), .tres character resources, rigged .GLB binaries, and 8-dir SpriteFrames.</p>
                </div>
              </div>
            </div>
          )}

          {activeDoc === 'rules' && (
            <div className="space-y-4 font-mono text-xs">
              <h3 className="text-lg font-serif text-[#c5ab7c]">PROJECT_RULES.md</h3>
              <ul className="list-disc pl-5 space-y-2 text-[#a7ab9e]">
                <li>Free and Open Source: All core features and exports are 100% free with zero locks or accounts required.</li>
                <li>Offline First: Pure browser TypeScript/WebGL/IndexedDB architecture with software Z-buffer fallback when WebGL is disabled.</li>
                <li>Godot Compatibility: Exports strictly target Godot 4.2+ standards (typed GDScript, .tres resources, GLTF/GLB 2.0, SpriteFrames).</li>
                <li>Deterministic Proceduralism: Anatomy, PBR skin synthesis, clothing geometry, and RPG combat formulas remain reproducible across saves and exports.</li>
              </ul>
            </div>
          )}

          {activeDoc === 'roadmap' && (
            <div className="space-y-4">
              <h3 className="text-lg font-serif text-[#c5ab7c]">ROADMAP.md</h3>
              <div className="space-y-3">
                <div className="flex items-start gap-3 bg-[#20241f] p-3 rounded border border-[#393d35]">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#e5dfd1]">Update 1–3: Pure-Quad Anatomy, PBR Skin &amp; Multi-Layer 3D Wardrobe</div>
                    <div className="text-xs text-[#a7ab9e]">Manifold Pure-Quad v2.1 topology, native 7-channel PBR Skin Studio embedded inside Foundry, sculptural clothing primitives, and one-click Strip Bare controls.</div>
                  </div>
                </div>
                <div className="flex items-start gap-3 bg-[#20241f] p-3 rounded border border-[#393d35]">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#e5dfd1]">Update 4: Unified RPGForgeProject Store &amp; Undo/Redo (v0.65 Active)</div>
                    <div className="text-xs text-[#a7ab9e]">Multi-character IndexedDB roster linking Foundry appearance to stats, gear, and combat with 30-step immutable undo/redo and .rpgforge.json bundles.</div>
                  </div>
                </div>
                <div className="flex items-start gap-3 bg-[#20241f] p-3 rounded border border-[#393d35]">
                  <Map className="w-5 h-5 text-[#b29670] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#e5dfd1]">Next: Equipment Visual Sync &amp; Quest/Dialogue Graph Builder</div>
                    <div className="text-xs text-[#a7ab9e]">Automatic 3D attachment previews for equipped paperdoll weapons/shields, plus node-based branching quest and NPC dialogue export.</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeDoc === 'issues' && (
            <div className="space-y-4">
              <h3 className="text-lg font-serif text-[#c5ab7c]">KNOWN_ISSUES.md</h3>
              <div className="space-y-2 text-xs text-[#a7ab9e]">
                <div className="p-3 bg-[#20241f] rounded border border-[#393d35]">
                  <div className="font-semibold text-amber-400 mb-1 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" /> Layered Clothing at Extreme Mass / Proportions
                  </div>
                  Anti-clip hidden skin masking prevents z-fighting on standard/athletic/heavy presets; extreme custom slider combinations alongside bulky plate pauldrons or pleated skirts can still show minor seam overlap.
                </div>
                <div className="p-3 bg-[#20241f] rounded border border-[#393d35]">
                  <div className="font-semibold text-amber-400 mb-1 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" /> Software-GL Environment Constraints
                  </div>
                  When WebGL2 runs on SwiftShader/software rasterizers, real-time shadow maps and auto-spin are throttled automatically or routed to the CPU Z-buffer fallback to preserve responsiveness.
                </div>
              </div>
            </div>
          )}

          {activeDoc === 'changelog' && (
            <div className="space-y-4 text-xs font-mono">
              <h3 className="text-lg font-serif text-[#c5ab7c]">CHANGELOG.md</h3>
              <div className="space-y-3">
                <div className="bg-[#20241f] p-3 rounded border border-[#393d35]">
                  <div className="text-emerald-400 font-bold mb-1">v0.65 Alpha — Multi-Character Store, 3D Wardrobe Primitives &amp; Audit Polish</div>
                  <ul className="list-disc pl-4 space-y-1 text-[#a7ab9e]">
                    <li>Unified IndexedDB RPGForgeProject store with 30-step undo/redo and .rpgforge.json export/import.</li>
                    <li>Consolidated PBR Skin Studio inside Character Foundry with zero-iframe native Three.js rendering.</li>
                    <li>Upgraded 3D clothing geometry (flared skirts, pauldrons, gorgets, belts, pouches, tassets, cloaks) + one-click Strip Clothing controls.</li>
                    <li>Hardened Godot 4 GDScript/.tres escaping, curve math parity, class-switch attribute refunding, and combat timer safety.</li>
                  </ul>
                </div>
                <div className="bg-[#20241f] p-3 rounded border border-[#393d35]">
                  <div className="text-[#c5ab7c] font-bold mb-1">v0.50 Alpha — Pure-Quad Manifold Mesh &amp; Rigged GLB Pipeline</div>
                  <ul className="list-disc pl-4 space-y-1 text-[#a7ab9e]">
                    <li>Replaced legacy voxel character preview with 24-bone skinned Pure-Quad anatomy engine and RoomEnvironment lighting.</li>
                    <li>Added binary .GLB animation exporter and 8-direction SpriteFrames (.tres + PNG) rasterizer.</li>
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
