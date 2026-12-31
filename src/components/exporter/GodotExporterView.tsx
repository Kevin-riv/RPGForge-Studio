import React, { useState } from 'react';
import { RPGForgeState } from '../../types/rpg';
import { RPGForgeProject } from '../../types/project';
import {
  generateCharacterGDScript,
  generateGodotResourceTres,
  generateInventoryGDScript,
  generateSkillTreeGDScript,
} from '../../services/godotExporter';
import {
  Copy,
  Check,
  Download,
  FileCode,
  Upload,
} from 'lucide-react';

interface GodotExporterViewProps {
  state: RPGForgeState;
  project?: RPGForgeProject;
  onImportState: (imported: RPGForgeState | RPGForgeProject) => void;
}

type ExportFileKey =
  | 'CharacterStats.gd'
  | 'CharacterData.tres'
  | 'SkillTreeManager.gd'
  | 'InventoryManager.gd'
  | 'RPGForgeState.json'
  | 'RPGForgeProject.json';

export const GodotExporterView: React.FC<GodotExporterViewProps> = ({
  state,
  project,
  onImportState,
}) => {
  const [activeFile, setActiveFile] = useState<ExportFileKey>('CharacterStats.gd');
  const [copied, setCopied] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [showImportModal, setShowImportModal] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const filesContent: Partial<Record<ExportFileKey, string>> = {
    'CharacterStats.gd': generateCharacterGDScript(state),
    'CharacterData.tres': generateGodotResourceTres(state),
    'SkillTreeManager.gd': generateSkillTreeGDScript(state.skillNodes),
    'InventoryManager.gd': generateInventoryGDScript(state.inventory),
    'RPGForgeState.json': JSON.stringify(state, null, 2),
    ...(project ? { 'RPGForgeProject.json': JSON.stringify(project, null, 2) } : {}),
  };

  const fileKeys = Object.keys(filesContent) as ExportFileKey[];
  const currentCode = filesContent[activeFile] || '';

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(currentCode);
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = currentCode;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([currentCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeFile;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportSubmit = () => {
    try {
      const parsed = JSON.parse(importJsonText);
      const isProject = Array.isArray(parsed?.characters) && parsed.characters.length > 0;
      const isLegacy = parsed?.characterName && parsed?.attributes && parsed?.progression;
      if (!isProject && !isLegacy) {
        throw new Error('Invalid RPGForge project or character JSON structure.');
      }
      onImportState(parsed);
      setShowImportModal(false);
      setImportJsonText('');
      setImportError(null);
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse JSON.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Overview Banner */}
      <div className="panel-gradient rounded-2xl border border-[#323840] p-5 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-[#E0DED9] font-serif">
                Godot 4.2+ GDScript & Resource Exporter
              </h3>
              <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-[#1d2126] text-[#B29670] border border-[#323840]">
                Production Ready
              </span>
            </div>
            <p className="text-xs text-[#969BA1] font-mono mt-1">
              Export ready-to-import Godot classes, typed variables, custom resources, and signal hooks
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowImportModal(true)}
              className="flex items-center gap-1.5 text-xs font-medium bg-[#1d2126] hover:bg-[#26292d] text-[#E0DED9] px-3.5 py-2 rounded-lg border border-[#323840] transition shadow-sm font-mono"
            >
              <Upload className="w-3.5 h-3.5 text-[#B29670]" />
              <span>Import JSON</span>
            </button>

            <button
              onClick={handleDownload}
              className="flex items-center gap-1.5 text-xs font-semibold bg-[#26292d] hover:bg-[#323840] text-[#E0DED9] px-4 py-2 rounded-lg shadow-md transition border border-[#B29670]/50 font-mono"
            >
              <Download className="w-3.5 h-3.5 text-[#B29670]" />
              <span>Download File</span>
            </button>
          </div>
        </div>
      </div>

      {/* Code Viewer Panel */}
      <div className="panel-gradient rounded-2xl border border-[#323840] overflow-hidden shadow-xl">
        {/* File Tabs */}
        <div className="bg-[#141619] border-b border-[#323840] px-4 flex items-center justify-between overflow-x-auto">
          <div className="flex items-center gap-1 py-2">
            {fileKeys.map((fileName) => (
              <button
                key={fileName}
                onClick={() => setActiveFile(fileName)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono font-medium whitespace-nowrap transition ${
                  activeFile === fileName
                    ? 'bg-[#1d2126] text-[#B29670] border border-[#B29670]/60 shadow-sm'
                    : 'text-[#969BA1] hover:text-[#E0DED9] hover:bg-[#191b1e]'
                }`}
              >
                <FileCode className="w-3.5 h-3.5 text-[#969BA1]" />
                <span>{fileName}</span>
              </button>
            ))}
          </div>

          <button
            onClick={handleCopy}
            className="flex items-center gap-1.5 text-xs font-mono text-[#E0DED9] hover:text-white bg-[#141619] hover:bg-[#1d2126] px-3 py-1.5 rounded-lg border border-[#323840] transition shrink-0 ml-3"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400 font-bold">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-[#B29670]" />
                <span>Copy Code</span>
              </>
            )}
          </button>
        </div>

        {/* Code Content Box */}
        <div className="p-4 bg-[#0d0e11] overflow-x-auto max-h-[600px]">
          <pre className="text-xs font-mono text-[#E0DED9] leading-relaxed selection:bg-[#B29670]/40 selection:text-white">
            <code>{currentCode}</code>
          </pre>
        </div>
      </div>

      {/* Godot 4 Integration Guide */}
      <div className="panel-gradient rounded-2xl border border-[#323840] p-5 shadow-xl space-y-3">
        <h4 className="text-sm font-bold text-[#E0DED9] font-serif flex items-center gap-2">
          <span>How to use RPGForge in your Godot 4 Game</span>
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono">
          <div className="p-3 bg-[#141619] rounded-xl border border-[#323840]">
            <span className="text-[#B29670] font-bold block mb-1">1. Place in Godot Project</span>
            <p className="text-[#969BA1] leading-relaxed">
              Save <code className="text-[#E0DED9]">CharacterStats.gd</code> under <code className="text-[#E0DED9]">res://scripts/rpgforge/</code> in your Godot 4 project directory.
            </p>
          </div>

          <div className="p-3 bg-[#141619] rounded-xl border border-[#323840]">
            <span className="text-[#B29670] font-bold block mb-1">2. Load Resource (.tres)</span>
            <p className="text-[#969BA1] leading-relaxed">
              Drag <code className="text-[#E0DED9]">CharacterData.tres</code> into your Player or Enemy scene inspector slot.
            </p>
          </div>

          <div className="p-3 bg-[#141619] rounded-xl border border-[#323840]">
            <span className="text-[#B29670] font-bold block mb-1">3. Hook Signals in GDScript</span>
            <p className="text-[#969BA1] leading-relaxed">
              Connect to <code className="text-[#E0DED9]">stats_changed</code>, <code className="text-[#E0DED9]">leveled_up</code>, and <code className="text-[#E0DED9]">take_damage()</code> to drive your combat UI!
            </p>
          </div>
        </div>
      </div>

      {/* JSON Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
          <div className="w-full max-w-lg panel-gradient border border-[#323840] rounded-2xl shadow-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#E0DED9] font-serif">
              Import RPGForge Configuration
            </h3>
            <p className="text-xs text-[#969BA1] font-mono">
              Paste a previously exported RPGForgeProject (.rpgforge.json) or single-character RPGForgeState JSON string to restore characters, skills, appearance, and items:
            </p>

            <textarea
              rows={8}
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              placeholder="Paste JSON here..."
              className="w-full bg-[#0d0e11] text-xs font-mono text-[#E0DED9] p-3 rounded-xl border border-[#323840] focus:outline-none focus:ring-1 focus:ring-[#B29670]"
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
                className="text-xs font-mono text-[#969BA1] hover:text-[#E0DED9] px-3 py-1.5"
              >
                Cancel
              </button>
              <button
                onClick={handleImportSubmit}
                className="text-xs font-bold font-mono bg-[#26292d] hover:bg-[#323840] text-[#E0DED9] px-4 py-2 rounded-lg transition border border-[#B29670]/60"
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
