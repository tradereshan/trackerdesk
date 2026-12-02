import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  Clock,
  Download,
  Play,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { FastInfoRow, PageSheetTable, SymbolSource } from '../types';
import { SNAP_URL } from '../services/marketApi';
import { MACRO_GROUP_LABEL, MACRO_NAME } from '../services/symbols';
import { LiveQuoteResult, fetchLiveQuote, findSnapshotQuote } from '../services/liveQuote';
import { useAppData } from '../contexts/AppDataContext';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { downloadLocal, istStamp, parseCSV } from '../utils/format';
import { SnapshotState } from './LiveTicker';

interface HfLivenessTableProps {
  rows: FastInfoRow[];
  snapshotAt: number;
  snapshotError: string;
  onRefreshSnapshot?: (snap: SnapshotState) => void;
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onSimulateSymbol?: (sym: string, src: SymbolSource) => void;
  onToast?: (msg: string) => void;
}

type LiveFilter = 'all' | 'live' | 'fresh1h' | 'closed';
type SortField = 'symbol' | 'group' | 'price' | 'change_pct' | 'is_live' | 'age_sec' | 'cache_age_sec';

interface MarketSessionClock {
  id: string;
  name: string;
  city: string;
  tz: string;
  openMin: number;
  closeMin: number;
  alwaysOpen?: boolean;
}

const MARKET_SESSIONS: MarketSessionClock[] = [
  { id: 'nse', name: 'NSE India', city: 'IST', tz: 'Asia/Kolkata', openMin: 9 * 60 + 15, closeMin: 15 * 60 + 30 },
  { id: 'nyse', name: 'NYSE / Nasdaq', city: 'ET', tz: 'America/New_York', openMin: 9 * 60 + 30, closeMin: 16 * 60 },
  { id: 'lse', name: 'London LSE', city: 'UK', tz: 'Europe/London', openMin: 8 * 60, closeMin: 16 * 60 + 30 },
  { id: 'tse', name: 'Tokyo TSE', city: 'JST', tz: 'Asia/Tokyo', openMin: 9 * 60, closeMin: 15 * 60 + 30 },
  { id: 'crypto', name: 'Crypto Spot', city: 'UTC', tz: 'UTC', openMin: 0, closeMin: 24 * 60, alwaysOpen: true },
];

function computeSessionInfo(now: Date, s: MarketSessionClock) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: s.tz,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const map: Record<string, string> = {};
  parts.forEach((p) => {
    map[p.type] = p.value;
  });

  const hh = Number(map.hour === '24' ? '0' : map.hour || 0);
  const mm = Number(map.minute || 0);
  const ss = Number(map.second || 0);
  const clockStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;

  if (s.alwaysOpen) {
    return {
      clockStr,
      isOpen: true,
      stateLabel: 'OPEN 24/7',
      detail: 'Continuous liquidity',
    };
  }

  const weekday = map.weekday || 'Mon';
  const isWeekend = weekday === 'Sat' || weekday === 'Sun';
  const curMin = hh * 60 + mm;

  if (!isWeekend && curMin >= s.openMin && curMin < s.closeMin) {
    const remMin = s.closeMin - curMin;
    const hLeft = Math.floor(remMin / 60);
    const mLeft = remMin % 60;
    return {
      clockStr,
      isOpen: true,
      stateLabel: 'OPEN',
      detail: `Closes in ${hLeft}h ${mLeft}m`,
    };
  }

  let minsToOpen = s.openMin - curMin;
  if (isWeekend || minsToOpen <= 0) {
    const daysAdd = weekday === 'Fri' && curMin >= s.closeMin ? 3 : weekday === 'Sat' ? 2 : weekday === 'Sun' ? 1 : 1;
    minsToOpen = daysAdd * 24 * 60 + s.openMin - curMin;
  }
  const hToOpen = Math.floor(minsToOpen / 60);
  const mToOpen = minsToOpen % 60;

  return {
    clockStr,
    isOpen: false,
    stateLabel: isWeekend ? 'WEEKEND' : 'CLOSED',
    detail: `Opens in ${hToOpen}h ${mToOpen}m`,
  };
}

function formatDurationCompact(totalSec: number | null): string {
  if (totalSec == null || !Number.isFinite(totalSec) || totalSec < 0) return '—';
  const s = Math.floor(totalSec);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h < 24) return remM > 0 ? `${h}h ${remM}m ago` : `${h}h ago`;
  const d = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? `${d}d ${remH}h ago` : `${d}d ago`;
}

function livenessBucket(ageSec: number | null, isLive: boolean): { label: string; cls: string } {
  if (ageSec == null || !Number.isFinite(ageSec)) {
    return { label: 'Unknown', cls: 'text-slate-400' };
  }
  if (isLive && ageSec <= 120) {
    return { label: 'Real-time', cls: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (ageSec <= 15 * 60) {
    return { label: 'Fresh', cls: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (ageSec <= 60 * 60) {
    return { label: 'Warm', cls: 'text-amber-600 dark:text-amber-400' };
  }
  if (ageSec <= 12 * 3600) {
    return { label: 'Aging', cls: 'text-amber-600 dark:text-amber-400' };
  }
  return { label: 'Session closed', cls: 'text-slate-500 dark:text-slate-400' };
}

function fmtPriceVal(raw: string | number | undefined): string {
  if (raw == null || raw === '') return '—';
  const n = Number(raw);
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  const decimals = abs >= 1000 ? 2 : abs >= 10 ? 2 : abs >= 1 ? 4 : 5;
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: decimals });
}

function inferSourceForSymbol(rawSym: string): SymbolSource {
  const s = rawSym.trim().toUpperCase();
  if (/USDT$/.test(s)) return 'bn';
  if (s.startsWith('^') || /=/.test(s) || /\.(NS|BO)$/i.test(s) || /-USD$/i.test(s)) return 'yf';
  if (['AAPL', 'MSFT', 'NVDA', 'TSLA', 'GOOGL', 'AMZN', 'META'].includes(s)) return 'yf';
  return 'nse';
}

export const HfLivenessTable: React.FC<HfLivenessTableProps> = ({
  rows,
  snapshotAt,
  snapshotError,
  onRefreshSnapshot,
  onSelectSymbol,
  onSimulateSymbol,
  onToast,
}) => {
  const {
    watchlist,
    addWatchlistItem,
    updateWatchlistItem,
    removeWatchlistItem,
  } = useAppData();

  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [liveFilter, setLiveFilter] = useState<LiveFilter>('all');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('age_sec');
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [refreshing, setRefreshing] = useState(false);
  const [localErr, setLocalErr] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Personal Watchlist UI state
  const [wlSym, setWlSym] = useState('');
  const [wlSrc, setWlSrc] = useState<SymbolSource>('nse');
  const [wlAbove, setWlAbove] = useState('');
  const [wlBelow, setWlBelow] = useState('');
  const [wlQuotes, setWlQuotes] = useState<Map<string, LiveQuoteResult>>(new Map());
  const [wlBusy, setWlBusy] = useState(false);

  // 1-second live tick for session clocks & trade age
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const refreshWatchlistQuotes = useCallback(
    async (force = false) => {
      if (!watchlist.length) return;
      setWlBusy(true);
      try {
        const entries = await Promise.all(
          watchlist.map(async (item) => {
            const q = await fetchLiveQuote(item.symbol, item.source, rows, force);
            return [`${item.source}:${item.symbol.toUpperCase()}`, q] as const;
          })
        );
        setWlQuotes((prev) => {
          const next = new Map(prev);
          for (const [k, q] of entries) {
            if (q) next.set(k, q);
          }
          return next;
        });
      } finally {
        setWlBusy(false);
      }
    },
    [watchlist, rows]
  );

  // Sync instant snapshot matches + fetch any missing symbols on watchlist changes
  useEffect(() => {
    if (!watchlist.length) return;
    let cancelled = false;
    setWlQuotes((prev) => {
      const next = new Map(prev);
      for (const item of watchlist) {
        const snap = findSnapshotQuote(item.symbol, item.source, rows);
        if (snap) next.set(`${item.source}:${item.symbol.toUpperCase()}`, snap);
      }
      return next;
    });

    const missing = watchlist.filter(
      (item) => !findSnapshotQuote(item.symbol, item.source, rows)
    );
    if (missing.length > 0) {
      Promise.all(
        missing.map(async (item) => {
          const q = await fetchLiveQuote(item.symbol, item.source, rows, false);
          return [`${item.source}:${item.symbol.toUpperCase()}`, q] as const;
        })
      ).then((res) => {
        if (cancelled) return;
        setWlQuotes((prev) => {
          const next = new Map(prev);
          for (const [k, q] of res) {
            if (q) next.set(k, q);
          }
          return next;
        });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [watchlist, rows]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    setLocalErr('');
    try {
      const res = await fetch(SNAP_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const parsed = parseCSV(text) as unknown as FastInfoRow[];
      onRefreshSnapshot?.({
        rows: parsed,
        at: Date.now(),
        meta: {
          generatedEpoch: Number(res.headers.get('X-FastInfo-generated-epoch')) || null,
          fetchedNow: Number(res.headers.get('X-FastInfo-fetched-now')) || 0,
          fromCache: Number(res.headers.get('X-FastInfo-from-cache')) || 0,
          failed: Number(res.headers.get('X-FastInfo-failed')) || 0,
          live: Number(res.headers.get('X-FastInfo-live')) || 0,
          symbols: Number(res.headers.get('X-FastInfo-symbols')) || parsed.length,
          groups: res.headers.get('X-FastInfo-groups') || '',
        },
        error: '',
        loading: false,
      });
      await refreshWatchlistQuotes(true);
    } catch (e) {
      setLocalErr(e instanceof Error ? e.message : 'HF refresh failed');
    } finally {
      setRefreshing(false);
    }
  };

  const nowDate = useMemo(() => new Date(nowMs), [nowMs]);
  const sessionClocks = useMemo(
    () => MARKET_SESSIONS.map((s) => ({ ...s, info: computeSessionInfo(nowDate, s) })),
    [nowDate]
  );

  const nowSec = Math.floor(nowMs / 1000);
  const elapsedSinceSnapSec = snapshotAt > 0 ? Math.max(0, Math.floor((nowMs - snapshotAt) / 1000)) : 0;

  const enriched = useMemo(() => {
    return rows.map((r) => {
      const priceNum = Number(r.price);
      const chgNum = r.change_pct != null && r.change_pct !== '' ? Number(r.change_pct) : NaN;
      const isLive = String(r.is_live || '') === '1';

      const tradeEpoch = Number(r.last_trade_epoch);
      const rawAgeSec = r.age_sec != null && r.age_sec !== '' ? Number(r.age_sec) : NaN;
      const liveAgeSec =
        Number.isFinite(tradeEpoch) && tradeEpoch > 0
          ? Math.max(0, nowSec - tradeEpoch)
          : Number.isFinite(rawAgeSec)
            ? Math.max(0, rawAgeSec + elapsedSinceSnapSec)
            : null;

      const fetchedEpoch = Number(r.fetched_epoch);
      const rawCacheSec = r.cache_age_sec != null && r.cache_age_sec !== '' ? Number(r.cache_age_sec) : NaN;
      const cacheAgeSec =
        Number.isFinite(fetchedEpoch) && fetchedEpoch > 0
          ? Math.max(0, nowSec - fetchedEpoch)
          : Number.isFinite(rawCacheSec)
            ? Math.max(0, rawCacheSec + elapsedSinceSnapSec)
            : null;

      const name = MACRO_NAME[r.symbol] || r.symbol;
      const groupKey = r.group || 'other';
      const groupLabel = MACRO_GROUP_LABEL[groupKey] || groupKey;

      return {
        row: r,
        symbol: r.symbol,
        name,
        groupKey,
        groupLabel,
        priceNum: Number.isFinite(priceNum) ? priceNum : null,
        chgNum: Number.isFinite(chgNum) ? chgNum : null,
        isLive,
        marketState: String(r.market_state || 'unknown').toUpperCase(),
        source: r.source || '—',
        liveAgeSec,
        cacheAgeSec,
        ok: r.status === 'ok',
      };
    });
  }, [rows, nowSec, elapsedSinceSnapSec]);

  // Market Breadth + Top Gainers & Losers + Macro Risk Regime
  const marketPulse = useMemo(() => {
    const withChg = enriched.filter((x) => x.ok && x.chgNum != null);
    const adv = withChg.filter((x) => (x.chgNum ?? 0) > 0).length;
    const dec = withChg.filter((x) => (x.chgNum ?? 0) < 0).length;
    const flat = withChg.length - adv - dec;
    const advRatio = withChg.length ? (adv / withChg.length) * 100 : 50;

    const sortedByChg = [...withChg].sort((a, b) => (b.chgNum ?? 0) - (a.chgNum ?? 0));
    const gainers = sortedByChg.filter((x) => (x.chgNum ?? 0) > 0).slice(0, 4);
    const losers = sortedByChg
      .filter((x) => (x.chgNum ?? 0) < 0)
      .slice(-4)
      .reverse();

    const bySym = new Map(withChg.map((x) => [x.symbol.toUpperCase(), x]));
    const spxChg = bySym.get('^GSPC')?.chgNum ?? null;
    const niftyChg = bySym.get('^NSEI')?.chgNum ?? null;
    const dxyChg = bySym.get('DX-Y.NYB')?.chgNum ?? null;
    const vixRow = bySym.get('^VIX') || bySym.get('^INDIAVIX');
    const vixPrice = vixRow?.priceNum ?? null;
    const goldChg = bySym.get('GC=F')?.chgNum ?? null;
    const btcChg = (bySym.get('BTCUSDT') || bySym.get('BTC-USD'))?.chgNum ?? null;

    let riskScore = 0;
    if (spxChg != null) riskScore += spxChg > 0.2 ? 1 : spxChg < -0.2 ? -1 : 0;
    if (niftyChg != null) riskScore += niftyChg > 0.2 ? 1 : niftyChg < -0.2 ? -1 : 0;
    if (btcChg != null) riskScore += btcChg > 0.6 ? 1 : btcChg < -0.6 ? -1 : 0;
    if (dxyChg != null) riskScore += dxyChg < -0.15 ? 1 : dxyChg > 0.2 ? -1 : 0;
    if (vixPrice != null) riskScore += vixPrice < 16 ? 1 : vixPrice > 22 ? -1 : 0;
    if (advRatio >= 60) riskScore += 1;
    else if (advRatio <= 40) riskScore -= 1;

    const regime =
      riskScore >= 2
        ? { label: 'Risk-On Bias', cls: 'text-emerald-600 dark:text-emerald-400' }
        : riskScore <= -2
          ? { label: 'Risk-Off / Defensive', cls: 'text-rose-600 dark:text-rose-400' }
          : { label: 'Mixed / Rotational', cls: 'text-amber-600 dark:text-amber-400' };

    return {
      total: withChg.length,
      adv,
      dec,
      flat,
      advRatio,
      gainers,
      losers,
      regime,
      dxyChg,
      vixPrice,
      goldChg,
    };
  }, [enriched]);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of enriched) {
      counts.set(item.groupKey, (counts.get(item.groupKey) || 0) + 1);
    }
    return [...counts.entries()].map(([id, count]) => ({
      id,
      label: MACRO_GROUP_LABEL[id] || id,
      count,
    }));
  }, [enriched]);

  const stats = useMemo(() => {
    const total = enriched.length;
    const liveCount = enriched.filter((x) => x.isLive).length;
    const fresh1hCount = enriched.filter((x) => x.liveAgeSec != null && x.liveAgeSec <= 3600).length;
    const validAges = enriched
      .map((x) => x.liveAgeSec)
      .filter((n): n is number => n != null && Number.isFinite(n));
    const minAge = validAges.length ? Math.min(...validAges) : null;
    return { total, liveCount, closedCount: total - liveCount, fresh1hCount, minAge };
  }, [enriched]);

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = enriched.filter((x) => {
      if (groupFilter !== 'all' && x.groupKey !== groupFilter) return false;
      if (liveFilter === 'live' && !x.isLive) return false;
      if (liveFilter === 'fresh1h' && (x.liveAgeSec == null || x.liveAgeSec > 3600)) return false;
      if (liveFilter === 'closed' && x.isLive) return false;
      if (q) {
        const hay = `${x.symbol} ${x.name} ${x.groupLabel} ${x.row.currency || ''} ${x.row.exchange_tz || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const mul = sortDir;
      switch (sortField) {
        case 'symbol':
          return a.symbol.localeCompare(b.symbol) * mul;
        case 'group':
          return a.groupLabel.localeCompare(b.groupLabel) * mul;
        case 'price':
          return ((a.priceNum ?? -Infinity) - (b.priceNum ?? -Infinity)) * mul;
        case 'change_pct':
          return ((a.chgNum ?? -Infinity) - (b.chgNum ?? -Infinity)) * mul;
        case 'is_live':
          return (Number(a.isLive) - Number(b.isLive)) * mul;
        case 'age_sec':
          return ((a.liveAgeSec ?? Infinity) - (b.liveAgeSec ?? Infinity)) * mul;
        case 'cache_age_sec':
          return ((a.cacheAgeSec ?? Infinity) - (b.cacheAgeSec ?? Infinity)) * mul;
        default:
          return 0;
      }
    });
  }, [enriched, groupFilter, liveFilter, search, sortField, sortDir]);

  const hfSheetTables = useMemo<PageSheetTable[]>(() => {
    return [
      {
        tabName: 'HF Live FastInfo',
        description: 'Live FastInfo Liveness feed across indices, macro, FX, commodities & crypto',
        headers: [
          'Symbol',
          'Name',
          'Group',
          'Price',
          'PrevClose',
          'ChangePct',
          'Currency',
          'IsLive',
          'MarketState',
          'AgeSec',
          'CacheAgeSec',
          'Source',
          'LastTradeUTC',
        ],
        rows: filteredAndSorted.map((x) => [
          x.symbol,
          x.name,
          x.groupLabel,
          x.priceNum ?? x.row.price ?? '',
          x.row.prev_close ?? '',
          x.chgNum ?? x.row.change_pct ?? '',
          x.row.currency ?? '',
          x.isLive ? 'Yes' : 'No',
          x.marketState,
          x.liveAgeSec ?? '',
          x.cacheAgeSec ?? '',
          x.source,
          x.row.last_trade_utc ?? '',
        ]),
      },
    ];
  }, [filteredAndSorted]);

  usePublishPageSheet('hfLive', hfSheetTables);

  const toggleSort = (field: SortField, defaultDir: 1 | -1) => {
    if (sortField === field) {
      setSortDir((d) => (d === 1 ? -1 : 1));
    } else {
      setSortField(field);
      setSortDir(defaultDir);
    }
  };

  const exportCsv = () => {
    const header = [
      'group',
      'symbol',
      'name',
      'price',
      'prev_close',
      'change_pct',
      'currency',
      'is_live',
      'market_state',
      'liveness',
      'age_sec',
      'cache_age_sec',
      'source',
      'last_trade_local',
      'status',
    ];
    const lines = [header.join(',')].concat(
      filteredAndSorted.map((x) =>
        [
          x.groupKey,
          x.symbol,
          x.name,
          x.row.price,
          x.row.prev_close || '',
          x.row.change_pct || '',
          x.row.currency || '',
          x.isLive ? 'LIVE' : 'CLOSED',
          x.marketState,
          formatDurationCompact(x.liveAgeSec),
          x.liveAgeSec ?? '',
          x.cacheAgeSec ?? '',
          x.source,
          x.row.last_trade_local || '',
          x.row.status || '',
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      )
    );
    downloadLocal('hf-fastinfo-liveness.csv', lines.join('\r\n'), 'text/csv');
  };

  const srcForSnapSym = (sym: string): SymbolSource =>
    /USDT$/i.test(sym) ? 'bn' : 'yf';

  const handleRowChart = (sym: string, explicitSrc?: SymbolSource) => {
    if (!onSelectSymbol) return;
    onSelectSymbol(sym, explicitSrc || srcForSnapSym(sym));
  };

  const watchlistKeySet = useMemo(
    () => new Set(watchlist.map((w) => `${w.source}:${w.symbol.toUpperCase()}`)),
    [watchlist]
  );

  const handlePinFromRow = async (sym: string, name?: string) => {
    const src = srcForSnapSym(sym);
    if (watchlistKeySet.has(`${src}:${sym.toUpperCase()}`)) {
      onToast?.(`${sym} is already on your watchlist.`);
      return;
    }
    await addWatchlistItem({ symbol: sym, source: src, label: name !== sym ? name : undefined });
    onToast?.(`Added ${sym} to Watchlist.`);
  };

  const handleAddWatchlist = async (e: React.FormEvent) => {
    e.preventDefault();
    const sym = wlSym.trim().toUpperCase();
    if (!sym) return;
    const above = wlAbove ? Number(wlAbove) : undefined;
    const below = wlBelow ? Number(wlBelow) : undefined;
    await addWatchlistItem({
      symbol: sym,
      source: wlSrc,
      label: MACRO_NAME[sym] || undefined,
      alertAbove: above && Number.isFinite(above) && above > 0 ? above : undefined,
      alertBelow: below && Number.isFinite(below) && below > 0 ? below : undefined,
    });
    setWlSym('');
    setWlAbove('');
    setWlBelow('');
    onToast?.(`Added ${sym} (${wlSrc.toUpperCase()}) to Watchlist.`);
  };

  return (
    <div className="space-y-4">
      {/* 1. Global Exchange Sessions & Macro Pulse Strip */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Global Session Clocks */}
        <div className="td-card p-3.5 lg:col-span-7 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Global Market Sessions</span>
            </h3>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {nowDate.toLocaleTimeString([], { hour12: false })} local
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {sessionClocks.map((s) => (
              <div
                key={s.id}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2 space-y-1"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {s.name}
                  </span>
                  <span
                    className={`font-mono text-[10px] font-bold ${
                      s.info.isOpen
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {s.info.stateLabel}
                  </span>
                </div>
                <div className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {s.info.clockStr} <span className="text-[10px] font-normal text-slate-400">{s.city}</span>
                </div>
                <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  {s.info.detail}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Market Breadth & Risk-On / Risk-Off Regime */}
        <div className="td-card p-3.5 lg:col-span-5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Macro Breadth &amp; Regime</span>
            </h3>
            <span className={`font-mono text-xs font-bold ${marketPulse.regime.cls}`}>
              {marketPulse.regime.label}
            </span>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                {marketPulse.adv} Advancing ({marketPulse.advRatio.toFixed(0)}%)
              </span>
              <span className="text-slate-400">{marketPulse.flat} Flat</span>
              <span className="text-rose-600 dark:text-rose-400 font-semibold">
                {marketPulse.dec} Declining
              </span>
            </div>
            <div className="h-2 w-full rounded-full overflow-hidden bg-rose-500/30 dark:bg-rose-900/40 flex">
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${marketPulse.advRatio}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-0.5 font-mono text-[11px] tabular-nums">
            <div className="rounded-md border border-slate-200 dark:border-slate-800 px-2 py-1">
              <div className="text-[10px] text-slate-400">DXY Dollar</div>
              <div
                className={`font-semibold ${
                  marketPulse.dxyChg == null
                    ? 'text-slate-400'
                    : marketPulse.dxyChg >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {marketPulse.dxyChg != null
                  ? `${marketPulse.dxyChg >= 0 ? '+' : ''}${marketPulse.dxyChg.toFixed(2)}%`
                  : '—'}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 dark:border-slate-800 px-2 py-1">
              <div className="text-[10px] text-slate-400">Volatility VIX</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {marketPulse.vixPrice != null ? marketPulse.vixPrice.toFixed(2) : '—'}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 dark:border-slate-800 px-2 py-1">
              <div className="text-[10px] text-slate-400">Gold Spot/Fut</div>
              <div
                className={`font-semibold ${
                  marketPulse.goldChg == null
                    ? 'text-slate-400'
                    : marketPulse.goldChg >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {marketPulse.goldChg != null
                  ? `${marketPulse.goldChg >= 0 ? '+' : ''}${marketPulse.goldChg.toFixed(2)}%`
                  : '—'}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Top Macro Gainers & Losers Mover Strip */}
      {(marketPulse.gainers.length > 0 || marketPulse.losers.length > 0) && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="td-card p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-emerald-600 dark:text-emerald-400">
              <span className="flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Top Macro Gainers</span>
              </span>
              <span className="font-mono text-[10px] text-slate-400 font-normal">Click for chart</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {marketPulse.gainers.map((g) => (
                <button
                  key={`gain-${g.symbol}`}
                  type="button"
                  onClick={() => handleRowChart(g.symbol)}
                  className="text-left rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 bg-slate-50/70 dark:bg-slate-900/40 p-2 transition-colors cursor-pointer"
                >
                  <div className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {g.symbol}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {g.name}
                  </div>
                  <div className="mt-1 flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                    <span className="text-slate-700 dark:text-slate-300">{fmtPriceVal(g.row.price)}</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      +{(g.chgNum ?? 0).toFixed(2)}%
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="td-card p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-rose-600 dark:text-rose-400">
              <span className="flex items-center gap-1.5">
                <TrendingDown className="w-3.5 h-3.5" />
                <span>Top Macro Laggards</span>
              </span>
              <span className="font-mono text-[10px] text-slate-400 font-normal">Click for chart</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {marketPulse.losers.map((l) => (
                <button
                  key={`lose-${l.symbol}`}
                  type="button"
                  onClick={() => handleRowChart(l.symbol)}
                  className="text-left rounded-lg border border-slate-200 dark:border-slate-800 hover:border-rose-500/60 bg-slate-50/70 dark:bg-slate-900/40 p-2 transition-colors cursor-pointer"
                >
                  <div className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {l.symbol}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {l.name}
                  </div>
                  <div className="mt-1 flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                    <span className="text-slate-700 dark:text-slate-300">{fmtPriceVal(l.row.price)}</span>
                    <span className="font-bold text-rose-600 dark:text-rose-400">
                      {(l.chgNum ?? 0).toFixed(2)}%
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 3. Personal Multi-Market Watchlist with Price Thresholds */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-500" fill="currentColor" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Personal Watchlist &amp; Price Alerts
              </h2>
              <span className="font-mono text-[11px] text-slate-400">
                {watchlist.length} tracked · Local browser
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => refreshWatchlistQuotes(true)}
              disabled={wlBusy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${wlBusy ? 'animate-spin' : ''}`} />
              <span>Refresh Quotes</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleAddWatchlist} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input
            type="text"
            value={wlSym}
            onChange={(e) => {
              const v = e.target.value;
              setWlSym(v);
              if (v.trim()) setWlSrc(inferSourceForSymbol(v));
            }}
            placeholder="Ticker (e.g. RELIANCE, AAPL, BTCUSDT, ^NSEI)"
            className="sm:col-span-4 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
          />
          <select
            value={wlSrc}
            onChange={(e) => setWlSrc(e.target.value as SymbolSource)}
            aria-label="Watchlist symbol source"
            className="sm:col-span-2 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
          >
            <option value="nse">NSE Stock</option>
            <option value="yf">Yahoo Global</option>
            <option value="bn">Binance Crypto</option>
          </select>
          <input
            type="number"
            step="any"
            value={wlAbove}
            onChange={(e) => setWlAbove(e.target.value)}
            placeholder="Alert Above"
            className="sm:col-span-2 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
          />
          <input
            type="number"
            step="any"
            value={wlBelow}
            onChange={(e) => setWlBelow(e.target.value)}
            placeholder="Alert Below"
            className="sm:col-span-2 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
          />
          <button
            type="submit"
            className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Watch</span>
          </button>
        </form>

        {watchlist.length > 0 && (
          <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-2.5 text-left">Symbol</th>
                  <th className="py-2 px-2.5 text-left">Feed</th>
                  <th className="py-2 px-2.5 text-right">Last Price</th>
                  <th className="py-2 px-2.5 text-right">Change %</th>
                  <th className="py-2 px-2.5 text-right">Alert Above</th>
                  <th className="py-2 px-2.5 text-right">Alert Below</th>
                  <th className="py-2 px-2.5 text-left">Alert State</th>
                  <th className="py-2 px-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                {watchlist.map((w) => {
                  const q = wlQuotes.get(`${w.source}:${w.symbol.toUpperCase()}`);
                  const hitAbove = q && w.alertAbove != null && q.price >= w.alertAbove;
                  const hitBelow = q && w.alertBelow != null && q.price <= w.alertBelow;
                  const chgCls =
                    q?.changePct == null
                      ? 'text-slate-400'
                      : q.changePct > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : q.changePct < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500';
                  return (
                    <tr key={w.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                      <td className="py-1.5 px-2.5">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          {w.symbol}
                        </div>
                        {w.label && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                            {w.label}
                          </div>
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono uppercase text-[11px] text-slate-500">
                        {w.source}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {q ? (
                          <>
                            {fmtPriceVal(q.price)}{' '}
                            <span className="text-[10px] font-normal text-slate-400">{q.currency}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={`py-1.5 px-2.5 text-right font-mono font-medium ${chgCls}`}>
                        {q?.changePct != null
                          ? `${q.changePct > 0 ? '+' : ''}${q.changePct.toFixed(2)}%`
                          : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono text-slate-600 dark:text-slate-300">
                        {w.alertAbove != null ? fmtPriceVal(w.alertAbove) : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono text-slate-600 dark:text-slate-300">
                        {w.alertBelow != null ? fmtPriceVal(w.alertBelow) : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-[11px]">
                        {hitAbove ? (
                          <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400">
                            <Bell className="w-3 h-3" /> ABOVE TARGET
                          </span>
                        ) : hitBelow ? (
                          <span className="inline-flex items-center gap-1 font-bold text-rose-600 dark:text-rose-400">
                            <Bell className="w-3 h-3" /> BELOW FLOOR
                          </span>
                        ) : w.alertAbove != null || w.alertBelow != null ? (
                          <button
                            type="button"
                            onClick={() => updateWatchlistItem(w.id, { alertAbove: null, alertBelow: null })}
                            className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                            title="Clear alert thresholds"
                          >
                            Armed (clear)
                          </button>
                        ) : (
                          <span className="text-slate-400">Watching</span>
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {onSelectSymbol && (
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(w.symbol, w.source)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 text-[11px] font-medium hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                            >
                              <TrendingUp className="w-3 h-3" />
                              <span>Chart</span>
                            </button>
                          )}
                          {onSimulateSymbol && (
                            <button
                              type="button"
                              onClick={() => onSimulateSymbol(w.symbol, w.source)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 text-[11px] font-medium hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
                              title="Open in Virtual Trade Simulator"
                            >
                              <Play className="w-3 h-3" />
                              <span>Sim</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeWatchlistItem(w.id)}
                            aria-label={`Remove ${w.symbol} from watchlist`}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 4. HF FastInfo Live Snapshot Table */}
      <section className="td-card p-4 space-y-3">
        {/* Title + Summary Metrics + Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                HuggingFace FastInfo · Price vs Live vs Liveness
              </h2>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {stats.liveCount} live · {stats.fresh1hCount} &lt;1h · {stats.closedCount} closed/cached
                {stats.minAge != null ? ` · freshest ${formatDurationCompact(stats.minAge)}` : ''}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
              Source: eshan6704-marketapi2.hf.space/fastinfo/table
              {snapshotAt > 0 ? ` · synced ${istStamp(snapshotAt)}` : ''}
              {localErr || snapshotError ? ` · error: ${localErr || snapshotError}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter symbol, group, tz…"
                aria-label="Search HF snapshot table"
                className="w-44 sm:w-52 pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh HF</span>
            </button>

            <button
              type="button"
              onClick={exportCsv}
              disabled={!filteredAndSorted.length}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Filters Bar: Live State + Asset Groups */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'all', label: `All (${stats.total})` },
                { id: 'live', label: `Live (${stats.liveCount})` },
                { id: 'fresh1h', label: `Fresh < 1h (${stats.fresh1hCount})` },
                { id: 'closed', label: `Closed / Cached (${stats.closedCount})` },
              ] as { id: LiveFilter; label: string }[]
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setLiveFilter(f.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  liveFilter === f.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            aria-label="Filter by asset group"
            className="px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200"
          >
            <option value="all">All groups ({stats.total})</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label} ({g.count})
              </option>
            ))}
          </select>
        </div>

        {/* Dense Financial Data Table */}
        <div className="overflow-x-auto max-h-[58vh] overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 z-10">
              <tr>
                <th className="py-2 px-2.5 text-left">#</th>
                <th
                  onClick={() => toggleSort('symbol', 1)}
                  className="py-2 px-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                >
                  Symbol {sortField === 'symbol' ? (sortDir > 0 ? '▲' : '▼') : ''}
                </th>
                <th
                  onClick={() => toggleSort('group', 1)}
                  className="py-2 px-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                >
                  Group {sortField === 'group' ? (sortDir > 0 ? '▲' : '▼') : ''}
                </th>
                <th
                  onClick={() => toggleSort('price', -1)}
                  className="py-2 px-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                >
                  Price {sortField === 'price' ? (sortDir > 0 ? '▲' : '▼') : ''}
                </th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">Prev Close</th>
                <th
                  onClick={() => toggleSort('change_pct', -1)}
                  className="py-2 px-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                >
                  Chg % {sortField === 'change_pct' ? (sortDir > 0 ? '▲' : '▼') : ''}
                </th>
                <th
                  onClick={() => toggleSort('is_live', -1)}
                  className="py-2 px-2.5 text-left cursor-pointer select-none whitespace-nowrap"
                >
                  Live Status {sortField === 'is_live' ? (sortDir > 0 ? '▲' : '▼') : ''}
                </th>
                <th
                  onClick={() => toggleSort('age_sec', 1)}
                  className="py-2 px-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                >
                  Trade Liveness {sortField === 'age_sec' ? (sortDir > 0 ? '▲' : '▼') : ''}
                </th>
                <th
                  onClick={() => toggleSort('cache_age_sec', 1)}
                  className="py-2 px-2.5 text-right cursor-pointer select-none whitespace-nowrap"
                >
                  HF Fetch Age {sortField === 'cache_age_sec' ? (sortDir > 0 ? '▲' : '▼') : ''}
                </th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
              {filteredAndSorted.map((x, i) => {
                const bucket = livenessBucket(x.liveAgeSec, x.isLive);
                const chgCls =
                  x.chgNum == null
                    ? 'text-slate-400'
                    : x.chgNum > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : x.chgNum < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500 dark:text-slate-400';
                const rowSrc = srcForSnapSym(x.symbol);
                const pinned = watchlistKeySet.has(`${rowSrc}:${x.symbol.toUpperCase()}`);

                return (
                  <tr
                    key={`${x.groupKey}-${x.symbol}-${i}`}
                    className="hover:bg-slate-50 dark:hover:bg-slate-900/60"
                  >
                    <td className="py-1.5 px-2.5 font-mono text-slate-400">{i + 1}</td>
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        {x.symbol}
                      </div>
                      {x.name !== x.symbol && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[190px]">
                          {x.name}
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 px-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {x.groupLabel}
                    </td>
                    <td className="py-1.5 px-2.5 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {fmtPriceVal(x.row.price)}
                      {x.row.currency && (
                        <span className="text-[10px] font-normal text-slate-400 ml-1">
                          {x.row.currency}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-2.5 text-right font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {fmtPriceVal(x.row.prev_close)}
                    </td>
                    <td className={`py-1.5 px-2.5 text-right font-mono font-medium whitespace-nowrap ${chgCls}`}>
                      {x.chgNum == null ? '—' : `${x.chgNum > 0 ? '+' : ''}${x.chgNum.toFixed(2)}%`}
                    </td>
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 font-mono text-[11px]">
                        <span
                          className={
                            !x.ok
                              ? 'font-bold text-rose-600 dark:text-rose-400'
                              : x.isLive
                                ? 'font-bold text-emerald-600 dark:text-emerald-400'
                                : 'font-semibold text-slate-500 dark:text-slate-400'
                          }
                        >
                          {!x.ok ? 'ERROR' : x.isLive ? 'LIVE' : 'CLOSED'}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">/</span>
                        <span className="text-slate-500 dark:text-slate-400">{x.marketState}</span>
                      </div>
                    </td>
                    <td
                      className="py-1.5 px-2.5 text-right whitespace-nowrap"
                      title={
                        x.row.last_trade_local
                          ? `Last trade: ${x.row.last_trade_local} (${x.row.exchange_tz || 'UTC'})`
                          : x.row.last_trade_utc || undefined
                      }
                    >
                      <div className={`font-mono font-semibold ${bucket.cls}`}>
                        {formatDurationCompact(x.liveAgeSec)}
                      </div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-500">
                        {bucket.label}
                      </div>
                    </td>
                    <td
                      className="py-1.5 px-2.5 text-right font-mono whitespace-nowrap"
                      title={x.row.fetched_utc ? `Fetched UTC: ${x.row.fetched_utc}` : undefined}
                    >
                      <span className="text-slate-700 dark:text-slate-300">
                        {formatDurationCompact(x.cacheAgeSec)}
                      </span>
                      <span className="text-[10px] text-slate-400 ml-1">({x.source})</span>
                    </td>
                    <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handlePinFromRow(x.symbol, x.name)}
                          title={pinned ? 'Already on Watchlist' : 'Add to Personal Watchlist'}
                          className={`p-1 rounded border border-slate-200 dark:border-slate-800 cursor-pointer ${
                            pinned
                              ? 'text-amber-500 border-amber-400/50'
                              : 'text-slate-400 hover:text-amber-500'
                          }`}
                        >
                          <Star className="w-3 h-3" fill={pinned ? 'currentColor' : 'none'} />
                        </button>
                        {onSelectSymbol && (
                          <button
                            type="button"
                            onClick={() => handleRowChart(x.symbol)}
                            title={`Open ${x.symbol} in chart`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer transition-colors"
                          >
                            <TrendingUp className="w-3 h-3" />
                            <span>Chart</span>
                          </button>
                        )}
                        {onSimulateSymbol && (
                          <button
                            type="button"
                            onClick={() => onSimulateSymbol(x.symbol, rowSrc)}
                            title={`Paper trade ${x.symbol}`}
                            className="inline-flex items-center gap-1 px-1.5 py-1 rounded border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer transition-colors"
                          >
                            <Play className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {!filteredAndSorted.length && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400">
                    {rows.length === 0
                      ? snapshotError
                        ? `Unable to load HF snapshot (${snapshotError}). Click Refresh HF to retry.`
                        : 'Waiting for HuggingFace FastInfo snapshot…'
                      : 'No symbols match your active filters.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
