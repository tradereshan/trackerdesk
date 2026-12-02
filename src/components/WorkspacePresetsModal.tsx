import React, { useState } from 'react';
import { Bookmark, Check, Plus, Trash2, X } from 'lucide-react';
import { WorkspacePreset } from '../types';
import { VIEW_LABELS } from '../services/symbols';

interface WorkspacePresetsModalProps {
  open: boolean;
  presets: WorkspacePreset[];
  currentSummary: string;
  onClose: () => void;
  onSaveCurrent: (name: string, description: string) => void;
  onApplyPreset: (preset: WorkspacePreset) => void;
  onDeletePreset: (id: string) => void;
}

export const WorkspacePresetsModal: React.FC<WorkspacePresetsModalProps> = ({
  open,
  presets,
  currentSummary,
  onClose,
  onSaveCurrent,
  onApplyPreset,
  onDeletePreset,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    onSaveCurrent(clean, description.trim());
    setName('');
    setDescription('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-3 bg-slate-950/55 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Workspace Presets"
        className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-amber-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Workspace Layout Presets
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close workspace presets"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Save Current Workspace Form */}
        <form
          onSubmit={handleSave}
          className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Save Current Setup
            </span>
            <span className="font-mono text-[10px] text-slate-400 truncate max-w-[260px]">
              {currentSummary}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              required
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Preset name (e.g. BTC 1m Scalping)"
              className="sm:col-span-5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              maxLength={80}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Note (optional)"
              className="sm:col-span-5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save</span>
            </button>
          </div>
        </form>

        {/* Preset List */}
        <div className="max-h-[50vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {presets.map((p) => (
            <div
              key={p.id}
              className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {p.name}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {p.isStarter ? 'Starter' : 'Custom'}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {VIEW_LABELS[p.page] || p.page} · {p.sym} ({p.src.toUpperCase()}) · {p.tf} ·{' '}
                  {p.layoutMode}
                  {p.description ? ` — ${p.description}` : ''}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onApplyPreset(p);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold hover:opacity-90 cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>Load</span>
                </button>
                {!p.isStarter && (
                  <button
                    type="button"
                    onClick={() => onDeletePreset(p.id)}
                    aria-label={`Delete preset ${p.name}`}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
