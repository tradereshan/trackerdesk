import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  LogOut,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Unlink,
} from 'lucide-react';
import { FastInfoRow, SymbolSource } from '../types';
import { useAppData } from '../contexts/AppDataContext';
import { useGoogleSheets } from '../contexts/GoogleSheetsContext';
import { VIEW_LABELS } from '../services/symbols';
import {
  DEFAULT_POSITIONS_TAB,
  DEFAULT_WATCHLIST_TAB,
  inferFeedFromSymbol,
  isCryptoHolding,
  isCryptoSimTrade,
} from '../services/googleSheetsSync';
import {
  LiveQuoteResult,
  fetchLiveQuote,
  findSnapshotQuote,
} from '../services/liveQuote';
import { GoogleSignInButton } from './GoogleSignInButton';
import {
  FIREBASE_AUTH_SETTINGS_URL,
  isUnauthorizedDomainMessage,
} from '../services/googleAuth';
import { fp } from '../utils/format';

interface GoogleSheetsSyncViewProps {
  snapshotRows: FastInfoRow[];
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onSimulateSymbol?: (sym: string, src: SymbolSource) => void;
  onToast?: (msg: string) => void;
}

export const GoogleSheetsSyncView: React.FC<GoogleSheetsSyncViewProps> = ({
  snapshotRows,
  onSelectSymbol,
  onSimulateSymbol,
  onToast,
}) => {
  const {
    holdings,
    simTrades,
    watchlist,
    addHolding,
    updateHolding,
    deleteHolding,
    deleteSimTrade,
    addWatchlistItem,
    updateWatchlistItem,
    removeWatchlistItem,
  } = useAppData();

  const {
    user,
    needsAuth,
    isSigningIn,
    isSyncing,
    config,
    tabs,
    lastError,
    lastNotice,
    diffSummary,
    hasPendingPush,
    activePage,
    activePageSummary,
    sheetStatus,
    autoPageSyncActive,
    lastPageSyncAtMs,
    lastPageSyncInfo,
    checkSheetStatus,
    requestSaveActivePageNow,
    requestEnableAutoPageSync,
    disableAutoPageSync,
    signIn,
    signOut,
    requestCreateSpreadsheet,
    connectExistingSpreadsheet,
    requestAddStandardTabs,
    updateTabMapping,
    setAutoPullEnabled,
    pullNow,
    requestPushNow,
    disconnectSpreadsheet,
  } = useGoogleSheets();

  const [newSheetTitle, setNewSheetTitle] = useState(
    'TrackerDesk Crypto Positions & Watchlist'
  );
  const [connectInput, setConnectInput] = useState('');
  const [showLinker, setShowLinker] = useState(false);

  // Quick Add Crypto Position Form
  const [posSym, setPosSym] = useState('');
  const [posQty, setPosQty] = useState('');
  const [posEntry, setPosEntry] = useState('');
  const [posSl, setPosSl] = useState('');
  const [posTp, setPosTp] = useState('');
  const [posNotes, setPosNotes] = useState('');
  const [fetchingPosPrice, setFetchingPosPrice] = useState(false);

  // Quick Add Watchlist Form
  const [wlSym, setWlSym] = useState('');
  const [wlFeed, setWlFeed] = useState<SymbolSource>('bn');
  const [wlLabel, setWlLabel] = useState('');
  const [wlAbove, setWlAbove] = useState('');
  const [wlBelow, setWlBelow] = useState('');
  const [wlNotes, setWlNotes] = useState('');

  // Inline Edit states
  const [editingHoldingId, setEditingHoldingId] = useState<string | null>(null);
  const [editHQty, setEditHQty] = useState('');
  const [editHCost, setEditHCost] = useState('');
  const [editHSl, setEditHSl] = useState('');
  const [editHTp, setEditHTp] = useState('');
  const [editHNotes, setEditHNotes] = useState('');

  const [editingWlId, setEditingWlId] = useState<string | null>(null);
  const [editWlAbove, setEditWlAbove] = useState('');
  const [editWlBelow, setEditWlBelow] = useState('');
  const [editWlNotes, setEditWlNotes] = useState('');

  // Live quotes for displayed crypto positions + watchlist
  const [quotes, setQuotes] = useState<Map<string, LiveQuoteResult>>(new Map());
  const [refreshingQuotes, setRefreshingQuotes] = useState(false);

  const cryptoHoldings = useMemo(
    () => holdings.filter(isCryptoHolding),
    [holdings]
  );
  const cryptoSimTrades = useMemo(
    () => simTrades.filter(isCryptoSimTrade),
    [simTrades]
  );

  const trackedSymbols = useMemo(() => {
    const map = new Map<string, { sym: string; src: SymbolSource }>();
    for (const h of cryptoHoldings) {
      map.set(`${h.source}:${h.symbol.toUpperCase()}`, {
        sym: h.symbol.toUpperCase(),
        src: h.source,
      });
    }
    for (const t of cryptoSimTrades) {
      map.set(`${t.source}:${t.symbol.toUpperCase()}`, {
        sym: t.symbol.toUpperCase(),
        src: t.source,
      });
    }
    for (const w of watchlist) {
      map.set(`${w.source}:${w.symbol.toUpperCase()}`, {
        sym: w.symbol.toUpperCase(),
        src: w.source,
      });
    }
    return [...map.values()];
  }, [cryptoHoldings, cryptoSimTrades, watchlist]);

  const refreshQuotes = useCallback(
    async (force = false) => {
      if (!trackedSymbols.length) return;
      setRefreshingQuotes(true);
      try {
        const res = await Promise.all(
          trackedSymbols.map(async (item) => {
            const q = await fetchLiveQuote(item.sym, item.src, snapshotRows, force);
            return [`${item.src}:${item.sym}`, q] as const;
          })
        );
        setQuotes((prev) => {
          const next = new Map(prev);
          for (const [k, q] of res) {
            if (q) next.set(k, q);
          }
          return next;
        });
      } finally {
        setRefreshingQuotes(false);
      }
    },
    [trackedSymbols, snapshotRows]
  );

  useEffect(() => {
    if (!trackedSymbols.length) return;
    let cancelled = false;
    setQuotes((prev) => {
      const next = new Map(prev);
      for (const item of trackedSymbols) {
        const snap = findSnapshotQuote(item.sym, item.src, snapshotRows);
        if (snap) next.set(`${item.src}:${item.sym}`, snap);
      }
      return next;
    });
    Promise.all(
      trackedSymbols.map(async (item) => {
        const q = await fetchLiveQuote(item.sym, item.src, snapshotRows, false);
        return [`${item.src}:${item.sym}`, q] as const;
      })
    ).then((res) => {
      if (cancelled) return;
      setQuotes((prev) => {
        const next = new Map(prev);
        for (const [k, q] of res) {
          if (q) next.set(k, q);
        }
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [trackedSymbols, snapshotRows]);

  // Surface context notices cleanly through app toast when triggered
  useEffect(() => {
    if (lastNotice) {
      onToast?.(lastNotice);
    }
  }, [lastNotice, onToast]);

  const handleLoadPosPrice = async () => {
    const clean = posSym.trim().toUpperCase();
    if (!clean) return;
    const normalized =
      !clean.endsWith('USDT') && !clean.includes('-') ? `${clean}USDT` : clean;
    setPosSym(normalized);
    setFetchingPosPrice(true);
    try {
      const q = await fetchLiveQuote(normalized, 'bn', snapshotRows, true);
      if (q) {
        setPosEntry(String(q.price));
        onToast?.(`Loaded live ${normalized} price: ${fp(q.price)}`);
      } else {
        onToast?.(`Could not fetch live quote for ${normalized}.`);
      }
    } finally {
      setFetchingPosPrice(false);
    }
  };

  const handleAddCryptoPosition = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = posSym.trim().toUpperCase();
    const sym =
      raw && !raw.endsWith('USDT') && !raw.includes('-') ? `${raw}USDT` : raw;
    const qtyNum = Number(posQty);
    const entryNum = Number(posEntry);
    if (!sym || !Number.isFinite(qtyNum) || qtyNum <= 0 || !Number.isFinite(entryNum) || entryNum < 0) {
      onToast?.('Enter a valid crypto symbol (e.g. BTCUSDT), quantity, and entry price.');
      return;
    }
    const slNum = posSl.trim() ? Number(posSl) : undefined;
    const tpNum = posTp.trim() ? Number(posTp) : undefined;
    try {
      await addHolding({
        symbol: sym,
        source: 'bn',
        assetClass: 'Crypto',
        qty: qtyNum,
        avgCost: entryNum,
        currency: 'USD',
        stopLoss: slNum && slNum > 0 ? slNum : undefined,
        targetPrice: tpNum && tpNum > 0 ? tpNum : undefined,
        notes: posNotes.trim() || undefined,
      });
      setPosSym('');
      setPosQty('');
      setPosEntry('');
      setPosSl('');
      setPosTp('');
      setPosNotes('');
      onToast?.(`Added ${sym} position locally. Push to sync to Google Sheet.`);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Unable to add position');
    }
  };

  const handleAddWatchlist = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = wlSym.trim().toUpperCase();
    if (!raw) return;
    const sym =
      wlFeed === 'bn' && !raw.endsWith('USDT') && !raw.includes('-')
        ? `${raw}USDT`
        : raw;
    const aboveNum = wlAbove.trim() ? Number(wlAbove) : undefined;
    const belowNum = wlBelow.trim() ? Number(wlBelow) : undefined;

    await addWatchlistItem({
      symbol: sym,
      source: wlFeed,
      label: wlLabel.trim() || undefined,
      alertAbove: aboveNum && aboveNum > 0 ? aboveNum : undefined,
      alertBelow: belowNum && belowNum > 0 ? belowNum : undefined,
      notes: wlNotes.trim() || undefined,
    });
    setWlSym('');
    setWlLabel('');
    setWlAbove('');
    setWlBelow('');
    setWlNotes('');
    onToast?.(`Added ${sym} to watchlist. Push to sync to Google Sheet.`);
  };

  const missingStandardTabs =
    config &&
    tabs.length > 0 &&
    (!tabs.some((t) => t.title === DEFAULT_POSITIONS_TAB) ||
      !tabs.some((t) => t.title === DEFAULT_WATCHLIST_TAB));

  const cryptoPnlTotals = useMemo(() => {
    let invested = 0;
    let value = 0;
    for (const h of cryptoHoldings) {
      const q = quotes.get(`${h.source}:${h.symbol.toUpperCase()}`);
      const live = q?.price ?? h.avgCost;
      invested += h.qty * h.avgCost;
      value += h.qty * live;
    }
    return {
      invested,
      value,
      pnl: value - invested,
      pct: invested > 0 ? ((value - invested) / invested) * 100 : 0,
    };
  }, [cryptoHoldings, quotes]);

  return (
    <div className="space-y-4">
      {/* Header & Auth / Sheet Connection Card */}
      <section className="td-card p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h1 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Google Sheets Sync
              </h1>
              {config && (
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold ${
                    sheetStatus === 'connected'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                      : sheetStatus === 'checking'
                        ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {sheetStatus === 'connected' ? (
                    <CheckCircle2 className="w-3 h-3" />
                  ) : sheetStatus === 'checking' ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <AlertTriangle className="w-3 h-3" />
                  )}
                  <span>
                    {sheetStatus === 'connected'
                      ? 'Connected'
                      : sheetStatus === 'checking'
                        ? 'Checking…'
                        : sheetStatus === 'expired'
                          ? 'Session Expired'
                          : sheetStatus === 'disconnected'
                            ? 'Disconnected'
                            : 'Not Linked'}
                  </span>
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Active-tab 1-min auto-save (when connected) &amp; two-way Crypto Positions / Watchlist.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {needsAuth ? (
              <GoogleSignInButton
                onClick={() => void signIn()}
                disabled={isSigningIn}
                label={isSigningIn ? 'Signing in…' : 'Sign in with Google'}
              />
            ) : (
              <div className="flex items-center gap-1.5">
                {user?.email && (
                  <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300 px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800/80">
                    {user.email}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <LogOut className="w-3 h-3" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {lastError && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 space-y-1.5">
            <div>{lastError}</div>
            {isUnauthorizedDomainMessage(lastError) && (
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
        )}

        {/* Linked Spreadsheet Bar */}
        {!needsAuth && config && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    {config.spreadsheetTitle}
                  </span>
                  <a
                    href={config.spreadsheetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <span>Open in Google Sheets</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  ID: {config.spreadsheetId}
                  {config.lastSyncedAtMs && (
                    <>
                      {' · '}
                      Last synced {new Date(config.lastSyncedAtMs).toLocaleTimeString()} (
                      {config.lastSyncDirection || 'sync'})
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.autoPullEnabled}
                    onChange={(e) => setAutoPullEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    Auto-Pull from Sheet (20s)
                  </span>
                </label>

                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => void pullNow({ forceOverwrite: true })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <ArrowDownToLine className={`w-3.5 h-3.5 ${isSyncing ? 'animate-pulse' : ''}`} />
                  <span>Pull Sheet → App</span>
                </button>

                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={requestPushNow}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-40 cursor-pointer ${
                    hasPendingPush
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  <ArrowUpFromLine className="w-3.5 h-3.5" />
                  <span>
                    Push App → Sheet
                    {hasPendingPush ? ` (${diffSummary.totalChanges})` : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowLinker((x) => !x)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showLinker ? 'Hide Setup' : 'Switch Sheet'}
                </button>

                <button
                  type="button"
                  onClick={disconnectSpreadsheet}
                  title="Disconnect Google Sheet (keeps local data)"
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Unlink className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Sheet Tab Mapping */}
            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Crypto Positions Tab:</span>
                <select
                  value={config.positionsTab}
                  onChange={(e) =>
                    updateTabMapping(e.target.value, config.watchlistTab)
                  }
                  className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                >
                  {(tabs.length ? tabs.map((t) => t.title) : [config.positionsTab]).map(
                    (title) => (
                      <option key={`pt-${title}`} value={title}>
                        {title}
                      </option>
                    )
                  )}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Watchlist Tab:</span>
                <select
                  value={config.watchlistTab}
                  onChange={(e) =>
                    updateTabMapping(config.positionsTab, e.target.value)
                  }
                  className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                >
                  {(tabs.length ? tabs.map((t) => t.title) : [config.watchlistTab]).map(
                    (title) => (
                      <option key={`wt-${title}`} value={title}>
                        {title}
                      </option>
                    )
                  )}
                </select>
              </div>

              {missingStandardTabs && (
                <button
                  type="button"
                  onClick={requestAddStandardTabs}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 text-white text-[11px] font-semibold hover:bg-blue-700 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Standard Crypto &amp; Watchlist Tabs</span>
                </button>
              )}
            </div>

            {/* Active-Tab 1-Minute Auto-Sync & Pre-Save Verification Panel */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Active-Tab 1-Minute Auto-Sync
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] font-semibold ${
                      autoPageSyncActive
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    {autoPageSyncActive ? 'Running every 60s' : 'Paused'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => void checkSheetStatus()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    <Activity className="w-3 h-3" />
                    <span>Verify Sheet Status</span>
                  </button>

                  {autoPageSyncActive ? (
                    <button
                      type="button"
                      onClick={disableAutoPageSync}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 dark:bg-slate-700 text-white text-[11px] font-semibold hover:bg-slate-700 cursor-pointer"
                    >
                      <Pause className="w-3 h-3" />
                      <span>Pause 1m Auto-Sync</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={requestEnableAutoPageSync}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>Enable 1m Auto-Sync</span>
                    </button>
                  )}

                  {activePageSummary.tabNames.length > 0 && (
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={requestSaveActivePageNow}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/30 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40 disabled:opacity-40 cursor-pointer"
                    >
                      <Save className="w-3 h-3" />
                      <span>Save Active Tab Now</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                <strong>Strict Sync Rules:</strong> (1) <strong>Only the active tab saves</strong> — switching tabs (e.g. Market, HF Live, Chart, Options, Screener, Portfolio) writes only that tab&apos;s data into its dedicated Google Sheet tab while inactive tabs are ignored. (2) <strong>Pre-save status check</strong> — live Google Sheet connectivity is verified before every manual or 1-minute save; if disconnected or expired, writes are skipped.
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                <span>
                  Current view: <strong className="text-slate-700 dark:text-slate-200">{VIEW_LABELS[activePage]}</strong>
                  {activePageSummary.tabNames.length > 0
                    ? ` → ${activePageSummary.tabNames.join(', ')} (${activePageSummary.totalRows.toLocaleString()} rows)`
                    : ' · Navigate to any data tab to auto-save its tables'}
                </span>
                {lastPageSyncAtMs && (
                  <span>
                    Last auto-save: {new Date(lastPageSyncAtMs).toLocaleTimeString()} · {lastPageSyncInfo}
                  </span>
                )}
              </div>
            </div>

            {hasPendingPush && (
              <div className="rounded-lg border border-amber-300/70 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-amber-800 dark:text-amber-300 font-medium">
                  {diffSummary.totalChanges} local edit(s) pending sync to Google Sheet (Auto-Pull paused until pushed or overwritten).
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void pullNow({ forceOverwrite: true })}
                    className="px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer"
                  >
                    Discard &amp; Pull Sheet
                  </button>
                  <button
                    type="button"
                    onClick={requestPushNow}
                    className="px-2.5 py-1 rounded-md bg-amber-600 text-white font-semibold hover:bg-amber-700 cursor-pointer"
                  >
                    Review &amp; Push to Sheet
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Create New Sheet OR Connect Existing Sheet */}
        {!needsAuth && (!config || showLinker) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Create New Google Sheet
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Creates a formatted Google Sheet with <strong>Overview</strong>,{' '}
                <strong>Crypto Positions</strong> ({cryptoHoldings.length + cryptoSimTrades.length}), and{' '}
                <strong>Watchlist</strong> ({watchlist.length}) tabs ready for live two-way edits.
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  placeholder="Spreadsheet title"
                  className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => {
                    requestCreateSpreadsheet(newSheetTitle);
                    setShowLinker(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Google Sheet</span>
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Connect Existing Google Sheet
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Paste a Google Sheets URL or Spreadsheet ID to inspect its tabs and sync bidirectionally.
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={connectInput}
                  onChange={(e) => setConnectInput(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="flex-1 min-w-[200px] px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  disabled={isSyncing || !connectInput.trim()}
                  onClick={() => {
                    void connectExistingSpreadsheet(connectInput);
                    setShowLinker(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Connect Sheet</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Two-Way Data Workspace: Crypto Positions & Watchlist */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* CRYPTO POSITIONS PANEL */}
        <section className="td-card p-4 xl:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Crypto Positions ({cryptoHoldings.length + cryptoSimTrades.length})
              </h2>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Live Value: ${cryptoPnlTotals.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                · P&amp;L:{' '}
                <span
                  className={
                    cryptoPnlTotals.pnl >= 0
                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'text-rose-600 dark:text-rose-400 font-semibold'
                  }
                >
                  {cryptoPnlTotals.pnl >= 0 ? '+' : '-'}$
                  {Math.abs(cryptoPnlTotals.pnl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                  ({cryptoPnlTotals.pct >= 0 ? '+' : ''}
                  {cryptoPnlTotals.pct.toFixed(2)}%)
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshQuotes(true)}
              disabled={refreshingQuotes || !trackedSymbols.length}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingQuotes ? 'animate-spin' : ''}`} />
              <span>Live Quotes</span>
            </button>
          </div>

          {/* Add Crypto Position Form */}
          <form
            onSubmit={handleAddCryptoPosition}
            className="grid grid-cols-2 sm:grid-cols-6 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5 text-xs"
          >
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Symbol</label>
              <input
                type="text"
                required
                value={posSym}
                onChange={(e) => setPosSym(e.target.value)}
                placeholder="BTCUSDT"
                className="w-full px-2 py-1 font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Qty</label>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={posQty}
                onChange={(e) => setPosQty(e.target.value)}
                placeholder="0.5"
                className="w-full px-2 py-1 font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-0.5">
                <label className="text-[10px] text-slate-500">Entry ($)</label>
                <button
                  type="button"
                  disabled={!posSym.trim() || fetchingPosPrice}
                  onClick={() => void handleLoadPosPrice()}
                  className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40 cursor-pointer"
                >
                  {fetchingPosPrice ? '…' : 'Live'}
                </button>
              </div>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={posEntry}
                onChange={(e) => setPosEntry(e.target.value)}
                placeholder="Price"
                className="w-full px-2 py-1 font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Stop Loss</label>
              <input
                type="number"
                step="any"
                min="0"
                value={posSl}
                onChange={(e) => setPosSl(e.target.value)}
                placeholder="Optional"
                className="w-full px-2 py-1 font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Target Price</label>
              <input
                type="number"
                step="any"
                min="0"
                value={posTp}
                onChange={(e) => setPosTp(e.target.value)}
                placeholder="Optional"
                className="w-full px-2 py-1 font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="flex items-end gap-1">
              <input
                type="text"
                value={posNotes}
                onChange={(e) => setPosNotes(e.target.value)}
                placeholder="Notes"
                className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="submit"
                title="Add Crypto Position"
                className="px-2.5 py-1.5 rounded-md bg-blue-600 text-white font-semibold hover:bg-blue-700 shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>

          <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-2.5 text-left">Symbol</th>
                  <th className="py-2 px-2.5 text-left">Type</th>
                  <th className="py-2 px-2.5 text-right">Qty</th>
                  <th className="py-2 px-2.5 text-right">Entry</th>
                  <th className="py-2 px-2.5 text-right">Live</th>
                  <th className="py-2 px-2.5 text-right">SL / TP</th>
                  <th className="py-2 px-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                {cryptoHoldings.map((h) => {
                  const q = quotes.get(`${h.source}:${h.symbol.toUpperCase()}`);
                  const live = q?.price ?? h.avgCost;
                  const pnl = (live - h.avgCost) * h.qty;
                  const editing = editingHoldingId === h.id;
                  return (
                    <tr key={h.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                      <td className="py-2 px-2.5">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          {h.symbol}
                        </div>
                        {h.notes && !editing && (
                          <div className="text-[10px] text-slate-500 truncate max-w-[140px]">
                            {h.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2.5 font-mono text-[11px] text-blue-600 dark:text-blue-400">
                        HOLDING
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono">
                        {editing ? (
                          <input
                            type="number"
                            step="any"
                            value={editHQty}
                            onChange={(e) => setEditHQty(e.target.value)}
                            className="w-16 px-1.5 py-0.5 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        ) : (
                          h.qty
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono">
                        {editing ? (
                          <input
                            type="number"
                            step="any"
                            value={editHCost}
                            onChange={(e) => setEditHCost(e.target.value)}
                            className="w-20 px-1.5 py-0.5 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        ) : (
                          `$${fp(h.avgCost)}`
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono">
                        <div>${fp(live)}</div>
                        <div
                          className={`text-[10px] ${
                            pnl >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {pnl >= 0 ? '+' : '-'}${Math.abs(pnl).toFixed(2)}
                        </div>
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono text-[11px]">
                        {editing ? (
                          <div className="space-y-1">
                            <input
                              type="number"
                              step="any"
                              value={editHSl}
                              onChange={(e) => setEditHSl(e.target.value)}
                              placeholder="SL"
                              className="w-20 px-1.5 py-0.5 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                            <input
                              type="number"
                              step="any"
                              value={editHTp}
                              onChange={(e) => setEditHTp(e.target.value)}
                              placeholder="TP"
                              className="w-20 px-1.5 py-0.5 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                            <input
                              type="text"
                              value={editHNotes}
                              onChange={(e) => setEditHNotes(e.target.value)}
                              placeholder="Notes"
                              className="w-20 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                          </div>
                        ) : (
                          <>
                            <div className="text-slate-500">
                              {h.stopLoss ? `SL ${fp(h.stopLoss)}` : '—'}
                            </div>
                            <div className="text-slate-500">
                              {h.targetPrice ? `TP ${fp(h.targetPrice)}` : ''}
                            </div>
                          </>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {editing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  const qn = Number(editHQty);
                                  const cn = Number(editHCost);
                                  if (!Number.isFinite(qn) || qn <= 0 || !Number.isFinite(cn) || cn < 0) return;
                                  void updateHolding(h.id, {
                                    qty: qn,
                                    avgCost: cn,
                                    stopLoss: editHSl.trim() ? Number(editHSl) : undefined,
                                    targetPrice: editHTp.trim() ? Number(editHTp) : undefined,
                                    notes: editHNotes.trim() || undefined,
                                  });
                                  setEditingHoldingId(null);
                                }}
                                className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingHoldingId(null)}
                                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              {onSelectSymbol && (
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol(h.symbol, h.source)}
                                  title="Open Chart"
                                  className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-blue-600 cursor-pointer"
                                >
                                  <TrendingUp className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {onSimulateSymbol && (
                                <button
                                  type="button"
                                  onClick={() => onSimulateSymbol(h.symbol, h.source)}
                                  title="Simulate"
                                  className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-emerald-600 cursor-pointer"
                                >
                                  <Play className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingHoldingId(h.id);
                                  setEditHQty(String(h.qty));
                                  setEditHCost(String(h.avgCost));
                                  setEditHSl(h.stopLoss != null ? String(h.stopLoss) : '');
                                  setEditHTp(h.targetPrice != null ? String(h.targetPrice) : '');
                                  setEditHNotes(h.notes || '');
                                }}
                                className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteHolding(h.id)}
                                title="Delete Position"
                                className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {cryptoSimTrades.map((t) => {
                  const q = quotes.get(`${t.source}:${t.symbol.toUpperCase()}`);
                  const live = q?.price ?? t.entryPrice;
                  const dir = t.side === 'LONG' ? 1 : -1;
                  const pnl =
                    t.status === 'OPEN'
                      ? (live - t.entryPrice) * dir * t.qty
                      : t.realizedPnlUsd;
                  return (
                    <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                      <td className="py-2 px-2.5">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          {t.symbol}
                        </div>
                        {t.notes && (
                          <div className="text-[10px] text-slate-500 truncate max-w-[140px]">
                            {t.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2.5 font-mono text-[11px]">
                        <span
                          className={
                            t.side === 'LONG'
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-rose-600 dark:text-rose-400 font-semibold'
                          }
                        >
                          {t.side} {t.leverage}x
                        </span>
                        <span className="ml-1 text-[10px] text-slate-400">{t.status}</span>
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono">{t.qty}</td>
                      <td className="py-2 px-2.5 text-right font-mono">${fp(t.entryPrice)}</td>
                      <td className="py-2 px-2.5 text-right font-mono">
                        <div>${fp(live)}</div>
                        <div
                          className={`text-[10px] ${
                            pnl >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {pnl >= 0 ? '+' : '-'}${Math.abs(pnl).toFixed(2)}
                        </div>
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono text-[11px] text-slate-500">
                        <div>{t.stopLoss ? `SL ${fp(t.stopLoss)}` : '—'}</div>
                        <div>{t.takeProfit ? `TP ${fp(t.takeProfit)}` : ''}</div>
                      </td>
                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {onSelectSymbol && (
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(t.symbol, t.source)}
                              title="Open Chart"
                              className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-blue-600 cursor-pointer"
                            >
                              <TrendingUp className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void deleteSimTrade(t.id)}
                            title="Delete Trade"
                            className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {cryptoHoldings.length === 0 && cryptoSimTrades.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      No crypto positions yet. Add a position above or add rows in Google Sheets and pull them here.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* WATCHLIST PANEL */}
        <section className="td-card p-4 xl:col-span-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Watchlist Symbols ({watchlist.length})
              </h2>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Synced with &quot;{config?.watchlistTab || DEFAULT_WATCHLIST_TAB}&quot; tab
              </p>
            </div>
          </div>

          <form
            onSubmit={handleAddWatchlist}
            className="grid grid-cols-2 sm:grid-cols-6 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5 text-xs"
          >
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-slate-500 mb-0.5">Symbol</label>
              <input
                type="text"
                required
                value={wlSym}
                onChange={(e) => {
                  const v = e.target.value;
                  setWlSym(v);
                  if (v.trim()) setWlFeed(inferFeedFromSymbol(v));
                }}
                placeholder="SOLUSDT / RELIANCE"
                className="w-full px-2 py-1 font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Feed</label>
              <select
                value={wlFeed}
                onChange={(e) => setWlFeed(e.target.value as SymbolSource)}
                className="w-full px-1.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="bn">Crypto</option>
                <option value="yf">Yahoo</option>
                <option value="nse">NSE</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Above</label>
              <input
                type="number"
                step="any"
                min="0"
                value={wlAbove}
                onChange={(e) => setWlAbove(e.target.value)}
                placeholder="Alert"
                className="w-full px-2 py-1 font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Below</label>
              <input
                type="number"
                step="any"
                min="0"
                value={wlBelow}
                onChange={(e) => setWlBelow(e.target.value)}
                placeholder="Alert"
                className="w-full px-2 py-1 font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="flex items-end gap-1">
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-blue-600 text-white font-semibold hover:bg-blue-700 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
            <div className="col-span-2 sm:col-span-3">
              <input
                type="text"
                value={wlLabel}
                onChange={(e) => setWlLabel(e.target.value)}
                placeholder="Optional label (e.g. Solana)"
                className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="col-span-2 sm:col-span-3">
              <input
                type="text"
                value={wlNotes}
                onChange={(e) => setWlNotes(e.target.value)}
                placeholder="Optional setup note"
                className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </form>

          <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-2.5 text-left">Symbol</th>
                  <th className="py-2 px-2.5 text-right">Live</th>
                  <th className="py-2 px-2.5 text-right">Alerts</th>
                  <th className="py-2 px-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                {watchlist.map((w) => {
                  const q = quotes.get(`${w.source}:${w.symbol.toUpperCase()}`);
                  const editing = editingWlId === w.id;
                  return (
                    <tr key={w.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                      <td className="py-2 px-2.5">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          {w.symbol}
                          <span className="ml-1 text-[10px] font-normal text-slate-400 uppercase">
                            {w.source}
                          </span>
                        </div>
                        {(w.label || w.notes) && (
                          <div className="text-[11px] text-slate-500 truncate max-w-[160px]">
                            {w.label}
                            {w.label && w.notes ? ' · ' : ''}
                            {w.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono">
                        {q ? (
                          <>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {fp(q.price)}
                            </div>
                            {q.changePct != null && (
                              <div
                                className={`text-[10px] ${
                                  q.changePct >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {q.changePct >= 0 ? '+' : ''}
                                {q.changePct.toFixed(2)}%
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono text-[11px]">
                        {editing ? (
                          <div className="space-y-1">
                            <input
                              type="number"
                              step="any"
                              value={editWlAbove}
                              onChange={(e) => setEditWlAbove(e.target.value)}
                              placeholder="Above"
                              className="w-20 px-1.5 py-0.5 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                            <input
                              type="number"
                              step="any"
                              value={editWlBelow}
                              onChange={(e) => setEditWlBelow(e.target.value)}
                              placeholder="Below"
                              className="w-20 px-1.5 py-0.5 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                            <input
                              type="text"
                              value={editWlNotes}
                              onChange={(e) => setEditWlNotes(e.target.value)}
                              placeholder="Notes"
                              className="w-20 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                          </div>
                        ) : (
                          <>
                            {w.alertAbove != null && (
                              <div className="text-emerald-600 dark:text-emerald-400">
                                ↑ {fp(w.alertAbove)}
                              </div>
                            )}
                            {w.alertBelow != null && (
                              <div className="text-rose-600 dark:text-rose-400">
                                ↓ {fp(w.alertBelow)}
                              </div>
                            )}
                            {w.alertAbove == null && w.alertBelow == null && (
                              <span className="text-slate-400">—</span>
                            )}
                          </>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {editing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  void updateWatchlistItem(w.id, {
                                    alertAbove: editWlAbove.trim() ? Number(editWlAbove) : null,
                                    alertBelow: editWlBelow.trim() ? Number(editWlBelow) : null,
                                    notes: editWlNotes.trim(),
                                  });
                                  setEditingWlId(null);
                                }}
                                className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingWlId(null)}
                                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              {onSelectSymbol && (
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol(w.symbol, w.source)}
                                  title="Open Chart"
                                  className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-blue-600 cursor-pointer"
                                >
                                  <TrendingUp className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingWlId(w.id);
                                  setEditWlAbove(w.alertAbove != null ? String(w.alertAbove) : '');
                                  setEditWlBelow(w.alertBelow != null ? String(w.alertBelow) : '');
                                  setEditWlNotes(w.notes || '');
                                }}
                                className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeWatchlistItem(w.id)}
                                title="Remove from Watchlist"
                                className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {watchlist.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400">
                      Watchlist is empty. Add a symbol above or pull from Google Sheets.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
