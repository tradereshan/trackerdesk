import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BellOff,
  BellRing,
  Check,
  LineChart,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  Asset,
  BreakoutAlertRule,
  BreakoutAlertTriggerLog,
  BreakoutSetup,
  BreakoutTimeframe,
  WatchlistEntry,
} from '../types';
import { SCAN_TIMEFRAMES, fmtSetupPrice } from '../utils/breakoutScanner';

interface BreakoutAlertModalProps {
  open: boolean;
  onClose: () => void;
  allAssets: Asset[];
  watchlist: WatchlistEntry[];
  initialSymbol?: string;
  initialTf?: BreakoutTimeframe;
  initialSide?: 'BOTH' | 'LONG' | 'SHORT';
  rules: BreakoutAlertRule[];
  triggerLogs: BreakoutAlertTriggerLog[];
  sizedSetups: BreakoutSetup[];
  autoMonitor: boolean;
  onToggleAutoMonitor: (next: boolean) => void;
  onAddRule: (rule: Omit<BreakoutAlertRule, 'id' | 'createdAt'>) => void;
  onToggleRule: (id: string) => void;
  onDeleteRule: (id: string) => void;
  onClearLogs: () => void;
  onAddToWatchlist: (asset: Asset) => Promise<void>;
  onTestAlert: (symbol: string, notifyToast: boolean, notifyPush: boolean) => void;
  onJumpToSetup: (log: BreakoutAlertTriggerLog) => void;
  onToast?: (msg: string) => void;
}

export const BreakoutAlertModal: React.FC<BreakoutAlertModalProps> = ({
  open,
  onClose,
  allAssets,
  watchlist,
  initialSymbol,
  initialTf,
  initialSide,
  rules,
  triggerLogs,
  autoMonitor,
  onToggleAutoMonitor,
  onAddRule,
  onToggleRule,
  onDeleteRule,
  onClearLogs,
  onAddToWatchlist,
  onTestAlert,
  onJumpToSetup,
  onToast,
}) => {
  const watchlistSymbolSet = useMemo(() => {
    const s = new Set<string>();
    for (const w of watchlist) {
      if (w.source === 'bn') s.add(w.symbol.toUpperCase());
    }
    return s;
  }, [watchlist]);

  const { watchlistAssets, otherAssets } = useMemo(() => {
    const wl: Asset[] = [];
    const rest: Asset[] = [];
    const seen = new Set<string>();

    for (const a of allAssets) {
      seen.add(a.s.toUpperCase());
      if (watchlistSymbolSet.has(a.s.toUpperCase()) || a.core) {
        wl.push(a);
      } else {
        rest.push(a);
      }
    }

    // Include any bn watchlist symbols not yet in allAssets
    for (const w of watchlist) {
      const sym = w.symbol.toUpperCase();
      if (w.source === 'bn' && !seen.has(sym)) {
        seen.add(sym);
        wl.push({
          s: sym,
          l: sym.replace(/USDT$/, ''),
          n: w.label || sym,
          cat: 'crypto',
        });
      }
    }

    return { watchlistAssets: wl, otherAssets: rest };
  }, [allAssets, watchlist, watchlistSymbolSet]);

  const defaultSym = initialSymbol || watchlistAssets[0]?.s || allAssets[0]?.s || 'BTCUSDT';

  const [symbol, setSymbol] = useState<string>(defaultSym);
  const [selectedTfs, setSelectedTfs] = useState<BreakoutTimeframe[]>(
    initialTf ? [initialTf] : ['1h', '4h']
  );
  const [direction, setDirection] = useState<'BOTH' | 'LONG' | 'SHORT'>(initialSide || 'BOTH');
  const [triggerOn, setTriggerOn] = useState<'BREAKOUT_ONLY' | 'BREAKOUT_OR_NEAR'>('BREAKOUT_ONLY');
  const [minVolConfirm, setMinVolConfirm] = useState<
    'ANY' | 'BUILDING_OR_CONFIRMED' | 'CONFIRMED_ONLY'
  >('BUILDING_OR_CONFIRMED');
  const [notifyToast, setNotifyToast] = useState<boolean>(true);
  const [notifyPush, setNotifyPush] = useState<boolean>(
    typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
  );
  const [pushPerm, setPushPerm] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });

  useEffect(() => {
    if (!open) return;
    if (initialSymbol) setSymbol(initialSymbol);
    if (initialTf) setSelectedTfs([initialTf]);
    if (initialSide) setDirection(initialSide);
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPushPerm(Notification.permission);
    }
  }, [open, initialSymbol, initialTf, initialSide]);

  if (!open) return null;

  const selectedAsset =
    [...watchlistAssets, ...otherAssets].find((a) => a.s === symbol) || {
      s: symbol,
      l: symbol.replace(/USDT$/, ''),
      n: symbol,
    };
  const isInAppWatchlist = watchlistSymbolSet.has(symbol.toUpperCase());

  const requestPushPermission = async (): Promise<boolean> => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPushPerm('unsupported');
      onToast?.('Browser push notifications are unavailable here — Toast alerts remain active.');
      return false;
    }
    try {
      const res = await Notification.requestPermission();
      setPushPerm(res);
      if (res === 'granted') {
        setNotifyPush(true);
        onToast?.('Browser push notifications enabled for breakout alerts.');
        return true;
      }
      onToast?.('Push permission was not granted — in-app toast alerts will still notify you.');
      return false;
    } catch {
      onToast?.('Unable to request browser notification permission.');
      return false;
    }
  };

  const handleToggleTf = (tf: BreakoutTimeframe) => {
    setSelectedTfs((prev) => {
      if (prev.includes(tf)) {
        return prev.length > 1 ? prev.filter((x) => x !== tf) : prev;
      }
      return [...prev, tf];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notifyToast && !notifyPush) {
      onToast?.('Select at least one notification channel (Toast or Push).');
      return;
    }
    let finalPush = notifyPush;
    if (notifyPush && pushPerm === 'default') {
      finalPush = await requestPushPermission();
    }
    onAddRule({
      symbol: selectedAsset.s,
      label: selectedAsset.l,
      timeframes: selectedTfs.length ? selectedTfs : [...SCAN_TIMEFRAMES],
      direction,
      triggerOn,
      minVolConfirm,
      notifyToast,
      notifyPush: finalPush,
      enabled: true,
    });
  };

  const ctrlClass =
    'px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="breakout-alert-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BellRing className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 id="breakout-alert-modal-title" className="text-sm font-bold tracking-tight">
                Set Breakout Level Alert
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Receive push or toast alerts when a new breakout level forms on your watchlist tickers
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close alert settings"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 text-xs">
          {/* Push Permission & Auto-Monitor Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
              <span>Browser Push:</span>
              <strong
                className={
                  pushPerm === 'granted'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : pushPerm === 'denied'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                }
              >
                {pushPerm === 'granted'
                  ? 'Enabled'
                  : pushPerm === 'denied'
                    ? 'Blocked in browser'
                    : pushPerm === 'unsupported'
                      ? 'Unsupported (Toast active)'
                      : 'Permission needed'}
              </strong>
              {pushPerm === 'default' && (
                <button
                  type="button"
                  onClick={requestPushPermission}
                  className="px-2.5 py-1 rounded-md border border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold hover:bg-blue-500/20 cursor-pointer"
                >
                  Enable Push
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={autoMonitor}
                  onChange={(e) => onToggleAutoMonitor(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-700 text-blue-600"
                />
                <span>Auto-scan watchlist (60s)</span>
              </label>

              <button
                type="button"
                onClick={() => onTestAlert(selectedAsset.s, notifyToast, notifyPush)}
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
              >
                Send Test Alert
              </button>
            </div>
          </div>

          {/* New Alert Rule Builder */}
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Watchlist / Ticker Select */}
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Ticker (Watchlist &amp; Tradeable Pairs)
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={symbol}
                    onChange={(e) => setSymbol(e.target.value)}
                    className={`${ctrlClass} flex-1 font-mono font-semibold`}
                  >
                    <optgroup label="Your Watchlist &amp; Core Pairs">
                      {watchlistAssets.map((a) => (
                        <option key={`wl-${a.s}`} value={a.s}>
                          {a.l} ({a.s}) — {a.n}
                        </option>
                      ))}
                    </optgroup>
                    {otherAssets.length > 0 && (
                      <optgroup label="Other Tradeable Pairs">
                        {otherAssets.map((a) => (
                          <option key={`oth-${a.s}`} value={a.s}>
                            {a.l} ({a.s}) — {a.n}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  {!isInAppWatchlist && (
                    <button
                      type="button"
                      onClick={() => onAddToWatchlist(selectedAsset)}
                      title={`Save ${selectedAsset.s} to your global Watchlist`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Watchlist</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Direction & Trigger Condition */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Trigger Event
                  </label>
                  <select
                    value={triggerOn}
                    onChange={(e) =>
                      setTriggerOn(e.target.value as 'BREAKOUT_ONLY' | 'BREAKOUT_OR_NEAR')
                    }
                    className={`${ctrlClass} w-full`}
                  >
                    <option value="BREAKOUT_ONLY">New Breakout Level</option>
                    <option value="BREAKOUT_OR_NEAR">Breakout or Near Level</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Direction
                  </label>
                  <select
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as 'BOTH' | 'LONG' | 'SHORT')}
                    className={`${ctrlClass} w-full`}
                  >
                    <option value="BOTH">Long &amp; Short</option>
                    <option value="LONG">Long (Resistance Break)</option>
                    <option value="SHORT">Short (Support Break)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              {/* Timeframes */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Monitored Timeframes
                  </label>
                  <button
                    type="button"
                    onClick={() => setSelectedTfs([...SCAN_TIMEFRAMES])}
                    className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Select All TFs
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {SCAN_TIMEFRAMES.map((tf) => {
                    const active = selectedTfs.includes(tf);
                    return (
                      <button
                        key={tf}
                        type="button"
                        onClick={() => handleToggleTf(tf)}
                        className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-semibold border cursor-pointer transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {tf}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Volume Filter */}
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Volume Confirmation Filter
                </label>
                <select
                  value={minVolConfirm}
                  onChange={(e) =>
                    setMinVolConfirm(
                      e.target.value as 'ANY' | 'BUILDING_OR_CONFIRMED' | 'CONFIRMED_ONLY'
                    )
                  }
                  className={`${ctrlClass} w-full`}
                >
                  <option value="ANY">Any Volume (Trigger All New Breakouts)</option>
                  <option value="BUILDING_OR_CONFIRMED">Building or Confirmed (RVOL ≥ 1.08x)</option>
                  <option value="CONFIRMED_ONLY">Confirmed Volume Only (RVOL ≥ 1.25x)</option>
                </select>
              </div>
            </div>

            {/* Notification Channels & Submit */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={notifyToast}
                    onChange={(e) => setNotifyToast(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 text-blue-600"
                  />
                  <span>In-App Toast Alert</span>
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={notifyPush}
                    onChange={async (e) => {
                      const want = e.target.checked;
                      if (want && pushPerm === 'default') {
                        await requestPushPermission();
                      } else {
                        setNotifyPush(want);
                      }
                    }}
                    disabled={pushPerm === 'unsupported' || pushPerm === 'denied'}
                    className="rounded border-slate-300 dark:border-slate-700 text-blue-600 disabled:opacity-40"
                  />
                  <span>Push Notification</span>
                </label>
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs cursor-pointer transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Breakout Alert</span>
              </button>
            </div>
          </form>

          {/* Active Alert Rules */}
          <div className="pt-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Active Watchlist Breakout Alerts ({rules.length})
              </h3>
            </div>

            {rules.length === 0 ? (
              <div className="py-5 text-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                No breakout alerts configured yet. Select a watchlist ticker above and click Save Breakout Alert.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                {rules.map((r) => (
                  <div
                    key={r.id}
                    className={`px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                      r.enabled
                        ? 'bg-white dark:bg-slate-950'
                        : 'bg-slate-50 dark:bg-slate-900/50 opacity-60'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <span className="font-bold text-slate-900 dark:text-slate-100">
                          {r.label} ({r.symbol})
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="text-blue-600 dark:text-blue-400 font-semibold">
                          {r.timeframes.length === SCAN_TIMEFRAMES.length
                            ? 'All TFs'
                            : r.timeframes.join(', ')}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {r.direction} · {r.triggerOn === 'BREAKOUT_ONLY' ? 'Breakout Only' : 'Breakout + Near'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        Vol: {r.minVolConfirm === 'CONFIRMED_ONLY' ? 'Confirmed' : r.minVolConfirm === 'BUILDING_OR_CONFIRMED' ? 'Building+' : 'Any'}
                        {' · '}
                        Notify: {[r.notifyToast && 'Toast', r.notifyPush && 'Push'].filter(Boolean).join(' + ')}
                        {r.lastTriggeredAt
                          ? ` · Last fired ${new Date(r.lastTriggeredAt).toLocaleTimeString()}`
                          : ' · Waiting for breakout'}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onToggleRule(r.id)}
                        title={r.enabled ? 'Pause alert' : 'Resume alert'}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        {r.enabled ? (
                          <>
                            <Bell className="w-3 h-3 text-emerald-500" />
                            <span>Active</span>
                          </>
                        ) : (
                          <>
                            <BellOff className="w-3 h-3 text-slate-400" />
                            <span>Paused</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteRule(r.id)}
                        title="Delete alert rule"
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-800 hover:border-rose-500/40 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Triggered Alerts Log */}
          <div className="pt-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Triggered Breakout Alerts ({triggerLogs.length})
              </h3>
              {triggerLogs.length > 0 && (
                <button
                  type="button"
                  onClick={onClearLogs}
                  className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Clear log
                </button>
              )}
            </div>

            {triggerLogs.length === 0 ? (
              <p className="text-[11px] text-slate-400 py-2">
                No alerts fired yet during this session. Alerts trigger automatically when a scan or auto-monitor detects a new breakout level.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-48 overflow-y-auto">
                {triggerLogs.map((log) => (
                  <div
                    key={log.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-0.5 font-bold ${
                          log.side === 'LONG'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {log.side === 'LONG' ? (
                          <ArrowUpRight className="w-3 h-3" />
                        ) : (
                          <ArrowDownRight className="w-3 h-3" />
                        )}
                        {log.label} ({log.tf})
                      </span>
                      <span className="text-slate-700 dark:text-slate-200">
                        {log.status} @ Lvl {fmtSetupPrice(log.levelPrice)}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        RVOL {log.rvol.toFixed(2)}x · {new Date(log.triggeredAt).toLocaleTimeString()}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => onJumpToSetup(log)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-sans font-semibold cursor-pointer shrink-0"
                    >
                      <LineChart className="w-3 h-3" />
                      <span>Chart</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
