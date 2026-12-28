import React, { useState } from 'react';
import { BookOpen, FileText, Map, AlertTriangle, CheckCircle2 } from 'lucide-react';

export const ResourcesView: React.FC = () => {
  const [activeDoc, setActiveDoc] = useState<'overview' | 'rules' | 'roadmap' | 'issues' | 'changelog'>('overview');

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="bg-[#191b1e] border border-[#393d35] rounded-xl p-6 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#393d35] pb-6">
          <div>
            <div className="flex items-center gap-2 text-[#b29670] text-xs font-mono uppercase tracking-wider mb-1">
              <BookOpen className="w-4 h-4" /> RPGForge v0.1 Alpha Documentation
            </div>
            <h1 className="text-2xl font-bold font-serif text-[#e5dfd1]">
              Engine Architecture & Project Resources
            </h1>
            <p className="text-sm text-[#a7ab9e] mt-1">
              Professional free open-source RPG development toolkit for independent developers and Godot 4 creators.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setActiveDoc('overview')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeDoc === 'overview'
                  ? 'bg-[#2b302a] text-[#f4ecd8] border border-[#b29670]/50'
                  : 'bg-[#20241f] text-[#a7ab9e] hover:text-[#e5dfd1]'
              }`}
            >
              Overview
            </button>
            <button
              onClick={() => setActiveDoc('rules')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeDoc === 'rules'
                  ? 'bg-[#2b302a] text-[#f4ecd8] border border-[#b29670]/50'
                  : 'bg-[#20241f] text-[#a7ab9e] hover:text-[#e5dfd1]'
              }`}
            >
              PROJECT_RULES.md
            </button>
            <button
              onClick={() => setActiveDoc('roadmap')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeDoc === 'roadmap'
                  ? 'bg-[#2b302a] text-[#f4ecd8] border border-[#b29670]/50'
                  : 'bg-[#20241f] text-[#a7ab9e] hover:text-[#e5dfd1]'
              }`}
            >
              ROADMAP.md
            </button>
            <button
              onClick={() => setActiveDoc('issues')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeDoc === 'issues'
                  ? 'bg-[#2b302a] text-[#f4ecd8] border border-[#b29670]/50'
                  : 'bg-[#20241f] text-[#a7ab9e] hover:text-[#e5dfd1]'
              }`}
            >
              KNOWN_ISSUES.md
            </button>
            <button
              onClick={() => setActiveDoc('changelog')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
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
              <h3 className="text-lg font-serif text-[#c5ab7c]">RPGForge v0.1 Alpha Architecture</h3>
              <p>
                RPGForge is structured into five interconnected components designed for seamless Godot 4 integration while remaining fully engine-independent:
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                <div className="bg-[#20241f] border border-[#393d35] p-4 rounded-lg">
                  <h4 className="font-semibold text-[#c5ab7c] mb-1">RPGForge Foundry</h4>
                  <p className="text-xs text-[#a7ab9e]">Visual asset creation, procedural characters, modular equipment, 8-direction sprite rendering, animation libraries, and GLB/JSON/PNG exports.</p>
                </div>
                <div className="bg-[#20241f] border border-[#393d35] p-4 rounded-lg">
                  <h4 className="font-semibold text-[#c5ab7c] mb-1">RPGForge Studio</h4>
                  <p className="text-xs text-[#a7ab9e]">Interactive editors for RPG systems, character attributes, visual skill trees, inventory management, tactical combat simulation, item forging, and GDScript code generation.</p>
                </div>
                <div className="bg-[#20241f] border border-[#393d35] p-4 rounded-lg">
                  <h4 className="font-semibold text-[#c5ab7c] mb-1">RPGForge Sandbox</h4>
                  <p className="text-xs text-[#a7ab9e]">Playable 3D browser-based testing environment for validating gameplay rules, character builds, and generated assets in real time.</p>
                </div>
                <div className="bg-[#20241f] border border-[#393d35] p-4 rounded-lg">
                  <h4 className="font-semibold text-[#c5ab7c] mb-1">RPGForge Godot Toolkit</h4>
                  <p className="text-xs text-[#a7ab9e]">Reusable Godot 4 C# and GDScript components, resource loaders (.tres), and asset import pipelines.</p>
                </div>
              </div>
            </div>
          )}

          {activeDoc === 'rules' && (
            <div className="space-y-4 font-mono text-xs">
              <h3 className="text-lg font-serif text-[#c5ab7c]">PROJECT_RULES.md</h3>
              <ul className="list-disc pl-5 space-y-2 text-[#a7ab9e]">
                <li>Free and Open Source: All core features and exports are 100% free with no artificial locks or monetization.</li>
                <li>Offline First: Fully functional offline with zero mandatory cloud services or AI runtime dependencies.</li>
                <li>Godot Compatibility: Export formats must directly align with Godot 4.2+ resource standards (GDScript, JSON, GLB).</li>
                <li>Deterministic Proceduralism: Asset generation and statistical calculations must remain reproducible and mathematically rigorous.</li>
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
                    <div className="font-semibold text-[#e5dfd1]">Milestone 01: Application Foundation (Current)</div>
                    <div className="text-xs text-[#a7ab9e]">Unified workspace shell, character foundry integration, playable sandbox, and Godot code exporter.</div>
                  </div>
                </div>
                <div className="flex items-start gap-3 bg-[#20241f] p-3 rounded border border-[#393d35]">
                  <Map className="w-5 h-5 text-[#b29670] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#e5dfd1]">Milestone 02: Godot Asset Pipeline & Animation Enhancements</div>
                    <div className="text-xs text-[#a7ab9e]">Advanced skeletal rigging export, multi-layer equipment blending, and custom GDScript plugin generation.</div>
                  </div>
                </div>
                <div className="flex items-start gap-3 bg-[#20241f] p-3 rounded border border-[#393d35]">
                  <Map className="w-5 h-5 text-[#b29670] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#e5dfd1]">Milestone 03: Quest & Dialogue Editor Extension</div>
                    <div className="text-xs text-[#a7ab9e]">Node-based dialogue graph builder and branching questline serialization.</div>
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
                    <AlertTriangle className="w-4 h-4" /> Clothing Clipping in Extreme Body Proportions
                  </div>
                  Some layered armor meshes may exhibit minor z-fighting when extreme weight/height parameters are applied in Character Foundry.
                </div>
                <div className="p-3 bg-[#20241f] rounded border border-[#393d35]">
                  <div className="font-semibold text-amber-400 mb-1 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" /> Two-Handed Weapon Grip Adjustments
                  </div>
                  Two-handed polearms require manual socket alignment adjustments in Godot 3D viewports depending on skeleton scale.
                </div>
              </div>
            </div>
          )}

          {activeDoc === 'changelog' && (
            <div className="space-y-4 text-xs font-mono">
              <h3 className="text-lg font-serif text-[#c5ab7c]">CHANGELOG.md</h3>
              <div className="space-y-3">
                <div className="bg-[#20241f] p-3 rounded border border-[#393d35]">
                  <div className="text-emerald-400 font-bold mb-1">v0.1.0 Alpha — Milestone 01 Foundation</div>
                  <ul className="list-disc pl-4 space-y-1 text-[#a7ab9e]">
                    <li>Unified React application workspace with Godot/Blender inspired dark theme.</li>
                    <li>Integrated Character Foundry v0.47 procedural generator and sprite exporter.</li>
                    <li>Integrated 3D Playable RPG Sandbox v3.</li>
                    <li>Studio editors for Attributes, Visual Skill Trees, Gear/Inventory, Combat, and Godot 4 GDScript Code Export.</li>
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
