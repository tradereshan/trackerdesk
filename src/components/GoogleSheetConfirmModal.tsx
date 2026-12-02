import React, { useEffect } from 'react';
import { AlertTriangle, Check, FileSpreadsheet, X } from 'lucide-react';
import { SheetSyncDiffSummary } from '../types';

export interface SheetConfirmPayload {
  kind: 'create' | 'push' | 'create_tabs' | 'push_page' | 'auto_sync';
  title: string;
  description: string;
  spreadsheetTitle: string;
  targetTabs: string[];
  positionsCount?: number;
  watchlistCount?: number;
  pageLabel?: string;
  totalRows?: number;
  diff?: SheetSyncDiffSummary | null;
  confirmLabel: string;
}

interface GoogleSheetConfirmModalProps {
  open: boolean;
  payload: SheetConfirmPayload | null;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const GoogleSheetConfirmModal: React.FC<GoogleSheetConfirmModalProps> = ({
  open,
  payload,
  busy = false,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open || !payload) return null;

  const isPageKind = payload.kind === 'push_page' || payload.kind === 'auto_sync';
  const diff = payload.diff;
  const hasDiffDetails = Boolean(
    diff &&
      (diff.positionsAdded.length ||
        diff.positionsUpdated.length ||
        diff.positionsRemoved.length ||
        diff.watchlistAdded.length ||
        diff.watchlistUpdated.length ||
        diff.watchlistRemoved.length)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gs-confirm-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="gs-confirm-title"
                className="text-sm font-bold text-slate-900 dark:text-slate-100"
              >
                {payload.title}
              </h2>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {payload.spreadsheetTitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Cancel Google Sheets update"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            {payload.description}
          </p>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3.5 space-y-2 font-mono">
            {isPageKind ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Active App Page</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                    {payload.pageLabel || 'Current Page'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Target Sheet Tab(s)</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                    {payload.targetTabs.join(', ') || 'Auto-created per active page'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Rows Currently Ready</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {payload.totalRows ?? 0} rows
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Target Tabs</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {payload.targetTabs.join(', ')}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Crypto Positions to Write</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {payload.positionsCount ?? 0} rows
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Watchlist Symbols to Write</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {payload.watchlistCount ?? 0} rows
                  </span>
                </div>
              </>
            )}
          </div>

          {hasDiffDetails && diff && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-3 space-y-1.5 max-h-40 overflow-y-auto font-mono text-[11px]">
              <div className="flex items-center gap-1.5 font-sans text-xs font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Pending Changes Summary ({diff.totalChanges})</span>
              </div>
              {diff.positionsAdded.map((s) => (
                <div key={`pa-${s}`} className="text-emerald-700 dark:text-emerald-400">
                  + Position added: {s}
                </div>
              ))}
              {diff.positionsUpdated.map((s) => (
                <div key={`pu-${s}`} className="text-blue-700 dark:text-blue-400">
                  ~ Position updated: {s}
                </div>
              ))}
              {diff.positionsRemoved.map((s) => (
                <div key={`pr-${s}`} className="text-rose-700 dark:text-rose-400">
                  - Position removed: {s}
                </div>
              ))}
              {diff.watchlistAdded.map((s) => (
                <div key={`wa-${s}`} className="text-emerald-700 dark:text-emerald-400">
                  + Watchlist added: {s}
                </div>
              ))}
              {diff.watchlistUpdated.map((s) => (
                <div key={`wu-${s}`} className="text-blue-700 dark:text-blue-400">
                  ~ Watchlist updated: {s}
                </div>
              ))}
              {diff.watchlistRemoved.map((s) => (
                <div key={`wr-${s}`} className="text-rose-700 dark:text-rose-400">
                  - Watchlist removed: {s}
                </div>
              ))}
            </div>
          )}

          {payload.kind === 'push' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              This will clear and rewrite the selected tabs in your Google Sheet with your current web app Crypto Positions and Watchlist.
            </p>
          )}
          {payload.kind === 'auto_sync' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Before each 1-minute save, the app reads your Google Sheet connection status first. Only the currently active tab is saved; all inactive tabs are ignored.
            </p>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{busy ? 'Writing to Sheet…' : payload.confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
