import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderSearch,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  DriveScreenshotFile,
  fetchDriveImageObjectUrl,
  searchDriveAlertScreenshots,
} from '../services/googleDriveScreenshots';
import {
  FIREBASE_AUTH_SETTINGS_URL,
  googleSignIn,
  hasCurrentGoogleScopes,
  isUnauthorizedDomainMessage,
} from '../services/googleAuth';

interface DriveScreenshotsPanelProps {
  onToast?: (msg: string) => void;
}

function fmtSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function fmtDateShort(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const DriveThumb: React.FC<{
  file: DriveScreenshotFile;
  onOpen: (file: DriveScreenshotFile, url: string | null) => void;
}> = ({ file, onOpen }) => {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let created: string | null = null;
    setLoading(true);
    fetchDriveImageObjectUrl(file.id)
      .then((url) => {
        if (!active) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        created = url;
        setThumbUrl(url);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [file.id]);

  return (
    <div
      onClick={() => onOpen(file, thumbUrl)}
      className="group rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-900/60 overflow-hidden cursor-pointer hover:border-blue-500/60 transition-colors flex flex-col"
    >
      <div className="relative aspect-video bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-hidden">
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
        ) : thumbUrl ? (
          <img
            src={thumbUrl}
            alt={file.name}
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
          />
        ) : (
          <ImageIcon className="w-5 h-5 text-slate-400" />
        )}
        <span
          className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold backdrop-blur-sm ${
            file.matchedKeyword
              ? 'bg-emerald-600/90 text-white'
              : 'bg-slate-900/70 text-slate-100'
          }`}
        >
          {file.matchLabel}
        </span>
      </div>

      <div className="p-2 space-y-1 flex-1 flex flex-col justify-between">
        <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate" title={file.name}>
          {file.name}
        </div>
        <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400">
          <span>{fmtDateShort(file.modifiedTime)}</span>
          <a
            href={file.webViewLink}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            title="Open in Google Drive"
            className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400 hover:underline"
          >
            {fmtSize(file.sizeBytes)}
            <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </div>
      </div>
    </div>
  );
};

export const DriveScreenshotsPanel: React.FC<DriveScreenshotsPanelProps> = ({ onToast }) => {
  const [open, setOpen] = useState(false);
  const [connected, setConnected] = useState<boolean>(() => hasCurrentGoogleScopes());
  const [connecting, setConnecting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [files, setFiles] = useState<DriveScreenshotFile[]>([]);
  const [matchedCount, setMatchedCount] = useState(0);
  const [searchedFolders, setSearchedFolders] = useState<string[]>([]);
  const [lastSearchedAt, setLastSearchedAt] = useState<number>(0);
  const [matchedOnly, setMatchedOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ file: DriveScreenshotFile; url: string | null } | null>(null);
  const autoCheckedRef = useRef(false);

  const runSearch = useCallback(
    async (opts?: { customQuery?: string; onlyMatched?: boolean; silent?: boolean }) => {
      if (!hasCurrentGoogleScopes()) {
        setConnected(false);
        return;
      }
      setConnected(true);
      setLoading(true);
      setError(null);
      try {
        const res = await searchDriveAlertScreenshots({
          customQuery: opts?.customQuery ?? query,
          matchedOnly: opts?.onlyMatched ?? matchedOnly,
          limit: 36,
        });
        if (res.ok) {
          setFiles(res.files);
          setMatchedCount(res.matchedCount);
          setSearchedFolders(res.searchedFolders);
          setLastSearchedAt(res.searchedAt);
          if (!opts?.silent && res.matchedCount > 0) {
            onToast?.(`Found ${res.matchedCount} alert/breakout screenshot(s) in Google Drive.`);
          }
        } else {
          if (res.needsReauth) setConnected(false);
          setError(res.error);
        }
      } finally {
        setLoading(false);
      }
    },
    [query, matchedOnly, onToast]
  );

  // Auto-look in Google Drive once connected, and refresh periodically while visible
  useEffect(() => {
    if (!connected || autoCheckedRef.current) return;
    autoCheckedRef.current = true;
    void runSearch({ silent: true });
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void runSearch({ silent: true });
    }, 180_000);
    return () => window.clearInterval(id);
  }, [connected, runSearch]);

  const handleConnect = async () => {
    setConnecting(true);
    setError(null);
    try {
      await googleSignIn();
      setConnected(true);
      setOpen(true);
      autoCheckedRef.current = true;
      await runSearch({ silent: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.');
    } finally {
      setConnecting(false);
    }
  };

  return (
    <section className="td-card p-3 space-y-2.5 border border-[var(--line)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-2 text-left cursor-pointer min-w-0"
        >
          <div className="h-7 w-7 rounded-lg bg-blue-500/12 border border-blue-500/25 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
            <FolderSearch className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                Google Drive Alert &amp; Breakout Screenshots
              </span>
              {connected && matchedCount > 0 && (
                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                  {matchedCount} Matched
                </span>
              )}
              {connected && lastSearchedAt > 0 && (
                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  Auto-checked {new Date(lastSearchedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
            <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
              {connected
                ? searchedFolders.length > 0
                  ? `Scanning Drive & folders: ${searchedFolders.slice(0, 3).join(', ')}`
                  : 'Auto-searches your Drive for alert, breakout, chart & signal screenshots.'
                : 'Connect Google Drive to automatically locate and preview your alert & breakout screenshots.'}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {!connected ? (
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              {connecting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <svg className="w-3.5 h-3.5" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
              )}
              <span>Connect Google Drive</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void runSearch()}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--line)] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Scan Drive</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="p-1.5 rounded-lg border border-[var(--line)] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            aria-label={open ? 'Collapse screenshots panel' : 'Expand screenshots panel'}
          >
            {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div>{error}</div>
            {isUnauthorizedDomainMessage(error) && (
              <a
                href={FIREBASE_AUTH_SETTINGS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline hover:opacity-80"
              >
                Open Firebase Auth Settings (Authorized domains)
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
          {!connected && (
            <button
              type="button"
              onClick={handleConnect}
              className="font-semibold underline shrink-0 cursor-pointer"
            >
              Reconnect Google
            </button>
          )}
        </div>
      )}

      {open && connected && (
        <div className="space-y-2.5 pt-1 border-t border-[var(--line)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runSearch({ customQuery: query });
              }}
              className="flex items-center gap-1.5"
            >
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter filename (e.g. BTC)…"
                  className="pl-7 pr-2.5 py-1 w-48 rounded-md border border-[var(--line)] bg-white dark:bg-slate-950 text-[11px] text-slate-800 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                className="px-2.5 py-1 rounded-md border border-[var(--line)] text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Search
              </button>
            </form>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={matchedOnly}
                onChange={(e) => {
                  const next = e.target.checked;
                  setMatchedOnly(next);
                  void runSearch({ onlyMatched: next, silent: true });
                }}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Matched alert/breakout only ({matchedCount})</span>
            </label>
          </div>

          {loading && files.length === 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-32 rounded-lg bg-slate-100 dark:bg-slate-900 animate-pulse border border-[var(--line)]"
                />
              ))}
            </div>
          ) : files.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--line)] px-3 py-4 text-center text-[11px] text-slate-500 dark:text-slate-400">
              No matching alert or breakout screenshots found in your Google Drive yet.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2.5">
              {files.slice(0, 18).map((f) => (
                <DriveThumb
                  key={f.id}
                  file={f}
                  onOpen={(file, url) => setLightbox({ file, url })}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Lightbox Preview Modal */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightbox(null)}
        >
          <div
            className="max-w-4xl w-full rounded-xl border border-slate-700 bg-slate-950 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800 text-slate-100">
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">{lightbox.file.name}</div>
                <div className="text-[10px] font-mono text-slate-400">
                  {lightbox.file.matchLabel} · {fmtDateShort(lightbox.file.modifiedTime)} · {fmtSize(lightbox.file.sizeBytes)}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={lightbox.file.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold"
                >
                  Open in Drive
                  <ExternalLink className="w-3 h-3" />
                </a>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-3 bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
              {lightbox.url ? (
                <img
                  src={lightbox.url}
                  alt={lightbox.file.name}
                  className="max-h-[70vh] w-auto rounded object-contain"
                />
              ) : (
                <div className="text-xs text-slate-400 py-12">
                  Preview unavailable — click “Open in Drive” to view this file.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
