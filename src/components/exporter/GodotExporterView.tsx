import React, { useState } from 'react';
import { RPGForgeState } from '../../types/rpg';
import {
  generateCharacterGDScript,
  generateGodotResourceTres,
  generateInventoryGDScript,
  generateSkillTreeGDScript,
} from '../../services/godotExporter';
import {
  Code2,
  Copy,
  Check,
  Download,
  FileCode,
  Upload,
  Sparkles,
  ExternalLink,
} from 'lucide-react';

interface GodotExporterViewProps {
  state: RPGForgeState;
  onImportState: (imported: RPGForgeState) => void;
}

export const GodotExporterView: React.FC<GodotExporterViewProps> = ({
  state,
  onImportState,
}) => {
  const [activeFile, setActiveFile] = useState<
    'CharacterStats.gd' | 'CharacterData.tres' | 'SkillTreeManager.gd' | 'InventoryManager.gd' | 'RPGForgeState.json'
  >('CharacterStats.gd');
  const [copied, setCopied] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [showImportModal, setShowImportModal] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const filesContent: Record<string, string> = {
    'CharacterStats.gd': generateCharacterGDScript(state),
    'CharacterData.tres': generateGodotResourceTres(state),
    'SkillTreeManager.gd': generateSkillTreeGDScript(state.skillNodes),
    'InventoryManager.gd': generateInventoryGDScript(state.inventory),
    'RPGForgeState.json': JSON.stringify(state, null, 2),
  };

  const currentCode = filesContent[activeFile] || '';

  const handleCopy = () => {
    navigator.clipboard.writeText(currentCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([currentCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeFile;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSubmit = () => {
    try {
      const parsed = JSON.parse(importJsonText);
      if (!parsed.characterName || !parsed.attributes || !parsed.progression) {
        throw new Error('Invalid RPGForge configuration structure.');
      }
      onImportState(parsed);
      setShowImportModal(false);
      setImportJsonText('');
      setImportError(null);
    } catch (err: any) {
      setImportError(err.message || 'Failed to parse JSON.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Overview Banner */}
      <div className="bg-[#18202d] rounded-2xl border border-[#2b374a] p-5 shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-white font-rpg">
                Godot 4.2+ GDScript & Resource Exporter
              </h3>
              <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-700/50">
                Production Ready
              </span>
            </div>
            <p className="text-xs text-slate-400 font-mono mt-1">
              Export ready-to-import Godot classes, typed variables, custom resources, and signal hooks
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowImportModal(true)}
              className="flex items-center gap-1.5 text-xs font-medium bg-[#212c3d] hover:bg-[#2b3a50] text-slate-200 px-3.5 py-2 rounded-lg border border-[#3b4b66] transition shadow-sm font-mono"
            >
              <Upload className="w-3.5 h-3.5 text-cyan-400" />
              <span>Import JSON</span>
            </button>

            <button
              onClick={handleDownload}
              className="flex items-center gap-1.5 text-xs font-semibold bg-gradient-to-r from-[#3272a0] to-[#478cbf] hover:from-[#3a83b8] hover:to-[#5ba3d9] text-white px-4 py-2 rounded-lg shadow-md transition border border-cyan-400/40 font-mono"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download File</span>
            </button>
          </div>
        </div>
      </div>

      {/* Code Viewer Panel */}
      <div className="bg-[#141a24] rounded-2xl border border-[#273244] overflow-hidden shadow-xl">
        {/* File Tabs */}
        <div className="bg-[#10141d] border-b border-[#252f40] px-4 flex items-center justify-between overflow-x-auto">
          <div className="flex items-center gap-1 py-2">
            {Object.keys(filesContent).map((fileName) => (
              <button
                key={fileName}
                onClick={() => setActiveFile(fileName as any)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono font-medium whitespace-nowrap transition ${
                  activeFile === fileName
                    ? 'bg-[#20293a] text-cyan-300 border border-cyan-600/40 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-[#18202d]'
                }`}
              >
                <FileCode className="w-3.5 h-3.5 text-slate-400" />
                <span>{fileName}</span>
              </button>
            ))}
          </div>

          <button
            onClick={handleCopy}
            className="flex items-center gap-1.5 text-xs font-mono text-slate-300 hover:text-white bg-[#1a2230] hover:bg-[#222c3d] px-3 py-1.5 rounded-lg border border-[#313f54] transition shrink-0 ml-3"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400 font-bold">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Code</span>
              </>
            )}
          </button>
        </div>

        {/* Code Content Box */}
        <div className="p-4 bg-[#0d1117] overflow-x-auto max-h-[600px]">
          <pre className="text-xs font-mono text-slate-200 leading-relaxed selection:bg-cyan-900/60 selection:text-white">
            <code>{currentCode}</code>
          </pre>
        </div>
      </div>

      {/* Godot 4 Integration Guide */}
      <div className="bg-[#18202d] rounded-2xl border border-[#2b374a] p-5 shadow-lg space-y-3">
        <h4 className="text-sm font-bold text-white font-rpg flex items-center gap-2">
          <span>How to use RPGForge in your Godot 4 Game</span>
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono">
          <div className="p-3 bg-[#12161f] rounded-xl border border-[#253244]">
            <span className="text-cyan-400 font-bold block mb-1">1. Place in Godot Project</span>
            <p className="text-slate-400 leading-relaxed">
              Save <code className="text-slate-200">CharacterStats.gd</code> under <code className="text-slate-200">res://scripts/rpgforge/</code> in your Godot 4 project directory.
            </p>
          </div>

          <div className="p-3 bg-[#12161f] rounded-xl border border-[#253244]">
            <span className="text-cyan-400 font-bold block mb-1">2. Load Resource (.tres)</span>
            <p className="text-slate-400 leading-relaxed">
              Drag <code className="text-slate-200">CharacterData.tres</code> into your Player or Enemy scene inspector slot.
            </p>
          </div>

          <div className="p-3 bg-[#12161f] rounded-xl border border-[#253244]">
            <span className="text-cyan-400 font-bold block mb-1">3. Hook Signals in GDScript</span>
            <p className="text-slate-400 leading-relaxed">
              Connect to <code className="text-slate-200">stats_changed</code>, <code className="text-slate-200">leveled_up</code>, and <code className="text-slate-200">take_damage()</code> to drive your combat UI!
            </p>
          </div>
        </div>
      </div>

      {/* JSON Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-lg bg-[#18202d] border border-[#37455d] rounded-2xl shadow-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-white font-rpg">
              Import RPGForge Configuration
            </h3>
            <p className="text-xs text-slate-400 font-mono">
              Paste a previously exported RPGForgeState JSON string to restore all character stats, skill trees, and items:
            </p>

            <textarea
              rows={8}
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              placeholder="Paste JSON here..."
              className="w-full bg-[#12161f] text-xs font-mono text-slate-200 p-3 rounded-xl border border-[#2e3b50] focus:outline-none focus:ring-1 focus:ring-cyan-500"
            />

            {importError && (
              <p className="text-xs text-rose-400 font-mono bg-rose-950/40 p-2 rounded border border-rose-800/40">
                {importError}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => {
                  setShowImportModal(false);
                  setImportError(null);
                }}
                className="text-xs font-mono text-slate-400 hover:text-white px-3 py-1.5"
              >
                Cancel
              </button>
              <button
                onClick={handleImportSubmit}
                className="text-xs font-bold font-mono bg-cyan-600 hover:bg-cyan-500 text-white px-4 py-2 rounded-lg transition"
              >
                Load Configuration
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
