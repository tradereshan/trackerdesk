import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Briefcase,
  ChevronRight,
  Clock,
  Coins,
  Filter,
  Globe2,
  Landmark,
  PanelLeftClose,
  PanelLeftOpen,
  Star,
} from 'lucide-react';
import { FastInfoRow, NavGroupId, SymbolSource, ViewId } from '../types';
import { NAV_GROUPS, VIEW_LABELS } from '../services/symbols';
import { getLiveGlobalSessions } from '../utils/marketSessions';
import { useAppData } from '../contexts/AppDataContext';
import { findSnapshotQuote, getUsdInrRate } from '../services/liveQuote';
import { computeDailyPnlSummary } from '../utils/simAnalytics';

export const NAV_GROUP_ICONS: Record<NavGroupId, React.ComponentType<{ className?: string }>> = {
  tv: Globe2,
  crypto: Coins,
  nseIdx: Landmark,
  nseStk: BarChart3,
  screener: Filter,
  tools: Briefcase,
};

interface WorkspaceSidebarProps {
  nav: NavGroupId;
  page: ViewId;
  expanded: boolean;
  sym?: string;
  src?: SymbolSource;
  tf?: string;
  snapshotRows?: FastInfoRow[];
  onToggleExpand: () => void;
  onSelect: (nav: NavGroupId, view?: ViewId) => void;
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
}

const SIDEBAR_BENCHMARKS: { symbol: string; label: string; src: SymbolSource }[] = [
  { symbol: '^NSEI', label: 'NIFTY', src: 'yf' },
  { symbol: 'BTCUSDT', label: 'BTC', src: 'bn' },
  { symbol: '^NDX', label: 'NDX', src: 'yf' },
  { symbol: 'GC=F', label: 'GOLD', src: 'yf' },
  { symbol: 'DX-Y.NYB', label: 'DXY', src: 'yf' },
];

const istTimeFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

const istTime24HmFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const istDateFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  day: '2-digit',
  month: 'short',
});

const nyHmFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const ldnHmFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const utcHmFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function formatCompactPrice(rawPrice: string): string {
  const n = Number(rawPrice);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 10000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (n >= 100) return n.toFixed(1);
  return n.toFixed(2);
}

export const WorkspaceSidebar: React.FC<WorkspaceSidebarProps> = React.memo(
  ({
    nav,
    page,
    expanded,
    sym = 'BTCUSDT',
    tf = '15m',
    snapshotRows = [],
    onToggleExpand,
    onSelect,
    onSelectSymbol,
  }) => {
    const { simTrades, simAlerts, watchlist, simStartingCapitalUsd } = useAppData();
    const [nowMs, setNowMs] = useState<number>(() => Date.now());

    useEffect(() => {
      const sync = () => {
        if (!document.hidden) setNowMs(Date.now());
      };
      const id = window.setInterval(sync, 1000);
      document.addEventListener('visibilitychange', sync);
      return () => {
        window.clearInterval(id);
        document.removeEventListener('visibilitychange', sync);
      };
    }, []);

    const istClock = useMemo(() => {
      const d = new Date(nowMs);
      return {
        full12: istTimeFmt.format(d).toUpperCase(),
        hm24: istTime24HmFmt.format(d),
        dateLabel: istDateFmt.format(d),
        ny: nyHmFmt.format(d),
        ldn: ldnHmFmt.format(d),
        utc: utcHmFmt.format(d),
      };
    }, [nowMs]);

    const minuteBucket = Math.floor(nowMs / 60_000);
    const sessions = useMemo(
      () => getLiveGlobalSessions(minuteBucket * 60_000),
      [minuteBucket]
    );
    const nseSession = sessions.find((s) => s.spec.id === 'india');
    const openSessions = sessions.filter((s) => s.isOpen);

    const openTradesCount = useMemo(
      () => simTrades.filter((t) => t.status === 'OPEN').length,
      [simTrades]
    );
    const activeAlertsCount = useMemo(
      () => simAlerts.filter((a) => a.active).length,
      [simAlerts]
    );

    const dailyPnl = useMemo(() => {
      const usdInr = getUsdInrRate(snapshotRows);
      return computeDailyPnlSummary({
        trades: simTrades,
        getOpenMarkPrice: (t) =>
          findSnapshotQuote(t.symbol, t.source, snapshotRows)?.price ?? t.entryPrice,
        startingCapitalUsd: simStartingCapitalUsd,
        usdInr,
        nowMs: minuteBucket * 60_000,
      });
    }, [simTrades, snapshotRows, simStartingCapitalUsd, minuteBucket]);

    const benchmarkQuotes = useMemo(() => {
      if (!snapshotRows.length) return [];
      const bySym = new Map(snapshotRows.map((r) => [r.symbol, r]));
      return SIDEBAR_BENCHMARKS.map((item) => {
        const row = bySym.get(item.symbol);
        if (!row) return null;
        const chg = Number(row.change_pct);
        return {
          ...item,
          priceStr: formatCompactPrice(row.price),
          chg: Number.isFinite(chg) ? chg : null,
        };
      }).filter((x): x is NonNullable<typeof x> => x !== null);
    }, [snapshotRows]);

    return (
      <aside
        aria-label="Workspace navigation"
        className={`hidden lg:flex flex-col shrink-0 border-r border-[var(--line)] bg-[var(--surface)] select-none transition-[width] duration-150 ${
          expanded ? 'w-60' : 'w-14'
        }`}
      >
        {/* Top Navigation Groups */}
        <div className="py-2 px-1.5 space-y-1 shrink-0">
          {NAV_GROUPS.map((group) => {
            const Icon = NAV_GROUP_ICONS[group.id] || Globe2;
            const isActive = group.id === nav;

            return (
              <div key={group.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => onSelect(group.id)}
                  title={`${group.label} — ${group.sub}`}
                  className={`w-full flex items-center rounded-lg transition-colors cursor-pointer ${
                    expanded
                      ? 'px-2.5 py-1.5 gap-2.5 justify-between text-left'
                      : 'py-1.5 px-1 flex-col justify-center gap-0.5 text-center'
                  } ${
                    isActive
                      ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <div
                    className={`flex items-center min-w-0 ${
                      expanded ? 'gap-2.5' : 'flex-col gap-0.5'
                    }`}
                  >
                    <Icon
                      className={`shrink-0 w-4 h-4 ${
                        isActive ? 'text-blue-600 dark:text-blue-400' : ''
                      }`}
                    />
                    {expanded ? (
                      <span className="text-xs truncate whitespace-nowrap">{group.label}</span>
                    ) : (
                      <span className="text-[10px] leading-tight font-medium truncate max-w-[48px]">
                        {group.label}
                      </span>
                    )}
                  </div>
                  {expanded && group.views.length > 1 && (
                    <ChevronRight
                      className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                        isActive ? 'rotate-90 text-blue-500' : 'text-slate-400'
                      }`}
                    />
                  )}
                </button>

                {expanded && isActive && group.views.length > 1 && (
                  <div className="ml-3.5 pl-2.5 border-l border-[var(--line)] space-y-0.5 py-0.5">
                    {group.views.map((v) => {
                      const activeView =
                        v === page || (group.id === 'nseStk' && v === 'yahooDaily');
                      return (
                        <button
                          key={v}
                          type="button"
                          onClick={() => onSelect(group.id, v)}
                          className={`w-full text-left px-2 py-1 rounded-md text-[11.5px] transition-colors cursor-pointer truncate whitespace-nowrap ${
                            activeView
                              ? 'bg-blue-600 text-white font-semibold'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {VIEW_LABELS[v]}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Remaining Sidebar Space: Live Indian Time (IST), Sessions, Market Benchmarks & Desk Info */}
        <div className="flex-1 min-h-0 overflow-y-auto px-1.5 py-2 border-t border-[var(--line)] flex flex-col gap-2">
          {expanded ? (
            <>
              {/* Current Indian Time (IST) Card */}
              <div className="p-2.5 rounded-lg border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/50 space-y-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    <Clock className="w-3 h-3 shrink-0" />
                    India Time (IST)
                  </span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[9.5px] font-mono font-bold ${
                      nseSession?.isOpen
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    NSE {nseSession?.isOpen ? 'OPEN' : 'OFF'}
                  </span>
                </div>
                <div className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100 leading-tight">
                  {istClock.full12}
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  <span>{istClock.dateLabel}</span>
                  <span>UTC+5:30</span>
                </div>
                <div className="grid grid-cols-3 gap-1 pt-1 border-t border-slate-200/60 dark:border-slate-800 text-[9.5px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>NY {istClock.ny}</span>
                  <span className="text-center">LDN {istClock.ldn}</span>
                  <span className="text-right">UTC {istClock.utc}</span>
                </div>
              </div>

              {/* Global Market Sessions */}
              <div className="p-2.5 rounded-lg border border-[var(--line)] bg-slate-50/50 dark:bg-slate-900/35 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <span>Sessions</span>
                  <span className="font-mono">{openSessions.length}/5 Open</span>
                </div>
                <div className="space-y-1">
                  {sessions
                    .filter((s) => s.spec.id !== 'sydney')
                    .map(({ spec, isOpen }) => (
                      <div
                        key={spec.id}
                        className="flex items-center justify-between gap-1 text-[10.5px] font-mono"
                      >
                        <span className="text-slate-700 dark:text-slate-300 truncate">
                          {spec.shortLabel}
                          <span className="text-[9.5px] text-slate-400 ml-1">
                            {spec.openText}–{spec.closeText}
                          </span>
                        </span>
                        <span
                          className={`text-[9.5px] font-bold shrink-0 ${
                            isOpen
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {isOpen ? 'OPEN' : 'CLOSED'}
                        </span>
                      </div>
                    ))}
                </div>
              </div>

              {/* Quick Global Benchmarks */}
              {benchmarkQuotes.length > 0 && (
                <div className="p-2.5 rounded-lg border border-[var(--line)] bg-slate-50/50 dark:bg-slate-900/35 space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Key Benchmarks
                  </div>
                  <div className="space-y-1">
                    {benchmarkQuotes.map((b) => (
                      <button
                        key={b.symbol}
                        type="button"
                        onClick={() => onSelectSymbol?.(b.symbol, b.src)}
                        className="w-full flex items-center justify-between gap-1 px-1 py-0.5 rounded hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors cursor-pointer text-[10.5px] font-mono tabular-nums"
                      >
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {b.label}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span className="text-slate-900 dark:text-slate-100 font-medium">
                            {b.priceStr}
                          </span>
                          {b.chg != null && (
                            <span
                              className={`text-[9.5px] font-semibold ${
                                b.chg >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {b.chg >= 0 ? '+' : ''}
                              {b.chg.toFixed(1)}%
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Active Desk Info: Symbol, Today P&L, Open Trades, Alerts, Watchlist */}
              <div className="p-2.5 rounded-lg border border-[var(--line)] bg-slate-50/50 dark:bg-slate-900/35 space-y-1.5 mt-auto">
                <div className="flex items-center justify-between text-[10px] font-mono">
                  <span className="text-slate-400 uppercase font-semibold">Desk</span>
                  <span className="font-bold text-blue-600 dark:text-blue-400 truncate max-w-[115px]">
                    {sym} · {tf}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onSelect('tools', 'simulator')}
                  title={`Today Net P&L (IST): ${dailyPnl.todayNetPnlUsd >= 0 ? '+' : '-'}$${Math.abs(dailyPnl.todayNetPnlUsd).toFixed(2)} · Realized ${dailyPnl.todayRealizedUsd >= 0 ? '+' : '-'}$${Math.abs(dailyPnl.todayRealizedUsd).toFixed(2)} · Open net ${dailyPnl.todayOpenNetUsd >= 0 ? '+' : '-'}$${Math.abs(dailyPnl.todayOpenNetUsd).toFixed(2)} · Fees -$${dailyPnl.todayFeesUsd.toFixed(2)}`}
                  className="w-full flex items-center justify-between px-1.5 py-1 rounded border border-slate-200/70 dark:border-slate-800 hover:bg-slate-200/50 dark:hover:bg-slate-800/70 cursor-pointer font-mono tabular-nums"
                >
                  <span className="text-[9.5px] uppercase text-slate-400 font-semibold">
                    Today P&amp;L
                  </span>
                  <span
                    className={`text-[11px] font-bold ${
                      dailyPnl.todayNetPnlUsd >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {dailyPnl.todayNetPnlUsd >= 0 ? '+' : '-'}$
                    {Math.abs(dailyPnl.todayNetPnlUsd).toFixed(2)}
                  </span>
                </button>
                <div className="grid grid-cols-3 gap-1 pt-1 border-t border-slate-200/60 dark:border-slate-800 text-center font-mono">
                  <button
                    type="button"
                    onClick={() => onSelect('tools', 'simulator')}
                    title="Open Virtual Trade Simulator"
                    className="p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-800/70 cursor-pointer"
                  >
                    <div className="text-[9px] text-slate-400">Trades</div>
                    <div
                      className={`text-[11px] font-bold ${
                        openTradesCount > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {openTradesCount}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelect('tools', 'simulator')}
                    title="Active Price & Indicator Alerts"
                    className="p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-800/70 cursor-pointer"
                  >
                    <div className="text-[9px] text-slate-400">Alerts</div>
                    <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                      {activeAlertsCount}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelect('tools', 'portfolio')}
                    title="Open Portfolio & Watchlist"
                    className="p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-800/70 cursor-pointer"
                  >
                    <div className="text-[9px] text-slate-400">Watch</div>
                    <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                      {watchlist.length}
                    </div>
                  </button>
                </div>
              </div>
            </>
          ) : (
            /* Collapsed Rail Compact Info */
            <div className="flex-1 flex flex-col items-center justify-between gap-2 py-1 text-center">
              {/* Compact Indian Time (IST) */}
              <button
                type="button"
                onClick={onToggleExpand}
                title={`India Time: ${istClock.full12} (${istClock.dateLabel}) · NY ${istClock.ny} · LDN ${istClock.ldn} · Click to expand sidebar`}
                className="w-full py-1.5 px-0.5 rounded-lg border border-[var(--line)] bg-slate-50/80 dark:bg-slate-900/60 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer flex flex-col items-center gap-0.5"
              >
                <Clock className="w-3 h-3 text-amber-500" />
                <span className="font-mono text-[10.5px] font-bold tabular-nums text-slate-900 dark:text-slate-100 leading-none">
                  {istClock.hm24}
                </span>
                <span className="font-mono text-[8.5px] font-semibold text-amber-600 dark:text-amber-400 leading-none">
                  IST
                </span>
              </button>

              {/* NSE & Global Session Summary */}
              <div
                title={`NSE India: ${nseSession?.isOpen ? 'OPEN' : 'CLOSED'} (09:15–15:30 IST) · ${openSessions.length}/5 global markets open`}
                className="w-full py-1 px-0.5 rounded-lg border border-[var(--line)] bg-slate-50/50 dark:bg-slate-900/35 flex flex-col items-center gap-0.5 font-mono"
              >
                <span className="text-[8.5px] font-bold text-slate-500 dark:text-slate-400">
                  NSE
                </span>
                <span
                  className={`text-[8.5px] font-bold leading-none ${
                    nseSession?.isOpen
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-400'
                  }`}
                >
                  {nseSession?.isOpen ? 'OPEN' : 'OFF'}
                </span>
                <span className="text-[8px] text-slate-400 pt-0.5 border-t border-slate-200/60 dark:border-slate-800 w-8">
                  {openSessions.length}/5
                </span>
              </div>

              {/* Compact Today P&L, Open Trades, Alerts & Watchlist Indicators */}
              <div className="w-full flex flex-col items-center gap-1 mt-auto">
                <button
                  type="button"
                  onClick={() => onSelect('tools', 'simulator')}
                  title={`Today Net P&L (IST): ${dailyPnl.todayNetPnlUsd >= 0 ? '+' : '-'}$${Math.abs(dailyPnl.todayNetPnlUsd).toFixed(2)} (${dailyPnl.todayReturnPct >= 0 ? '+' : ''}${dailyPnl.todayReturnPct.toFixed(2)}%)`}
                  className="w-full py-1 px-0.5 rounded-md border border-[var(--line)] hover:bg-slate-100 dark:hover:bg-slate-800/70 cursor-pointer flex flex-col items-center font-mono tabular-nums"
                >
                  <span className="text-[7.5px] uppercase text-slate-400 leading-none">Day</span>
                  <span
                    className={`text-[9px] font-bold leading-tight truncate max-w-full ${
                      dailyPnl.todayNetPnlUsd >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {dailyPnl.todayNetPnlUsd >= 0 ? '+' : '-'}$
                    {Math.abs(dailyPnl.todayNetPnlUsd) >= 1000
                      ? `${(Math.abs(dailyPnl.todayNetPnlUsd) / 1000).toFixed(1)}k`
                      : Math.abs(dailyPnl.todayNetPnlUsd).toFixed(0)}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onSelect('tools', 'simulator')}
                  title={`Open Paper Trades: ${openTradesCount}`}
                  className="w-full py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800/70 cursor-pointer flex flex-col items-center font-mono"
                >
                  <Activity
                    className={`w-3 h-3 ${
                      openTradesCount > 0 ? 'text-emerald-500' : 'text-slate-400'
                    }`}
                  />
                  <span className="text-[9.5px] font-bold tabular-nums text-slate-700 dark:text-slate-200">
                    {openTradesCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onSelect('tools', 'simulator')}
                  title={`Active Alerts: ${activeAlertsCount}`}
                  className="w-full py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800/70 cursor-pointer flex flex-col items-center font-mono"
                >
                  <Bell
                    className={`w-3 h-3 ${
                      activeAlertsCount > 0 ? 'text-amber-500' : 'text-slate-400'
                    }`}
                  />
                  <span className="text-[9.5px] font-bold tabular-nums text-slate-700 dark:text-slate-200">
                    {activeAlertsCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onSelect('tools', 'portfolio')}
                  title={`Watchlist Items: ${watchlist.length} · Open Portfolio & Watchlist`}
                  className="w-full py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800/70 cursor-pointer flex flex-col items-center font-mono"
                >
                  <Star className="w-3 h-3 text-blue-500" />
                  <span className="text-[9.5px] font-bold tabular-nums text-slate-700 dark:text-slate-200">
                    {watchlist.length}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Expand / Collapse Toggle */}
        <div className="p-1.5 border-t border-[var(--line)] shrink-0">
          <button
            type="button"
            onClick={onToggleExpand}
            title={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
            aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
            className="w-full h-8 rounded-lg flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
          >
            {expanded ? (
              <>
                <PanelLeftClose className="w-4 h-4 shrink-0" />
                <span className="text-[11px] font-medium whitespace-nowrap">Collapse</span>
              </>
            ) : (
              <PanelLeftOpen className="w-4 h-4 shrink-0" />
            )}
          </button>
        </div>
      </aside>
    );
  }
);
