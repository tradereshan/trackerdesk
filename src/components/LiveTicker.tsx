import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Coins,
  Flame,
  Globe2,
  RefreshCw,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import { FastInfoRow, SymbolSource } from '../types';
import { subscribeMiniTickers } from '../services/binanceWs';
import {
  BreakoutStatus,
  TV_MONITORED_TICKERS,
  TickerCategory,
  TickerMarketStatus,
  TvTickerData,
  classifyBreakoutStatus,
  fetchTradingViewTickerData,
  getTickerMarketStatus,
} from '../services/tradingViewTicker';
import { AnimatedPrice } from './AnimatedPrice';
import { evaluateIndiaPerspective } from '../utils/indiaMacroLens';
import { readStorageString, writeStorageString } from '../utils/format';

export interface SnapshotState {
  rows: FastInfoRow[];
  at: number;
  meta: {
    generatedEpoch: number | null;
    fetchedNow: number;
    fromCache: number;
    failed: number;
    live: number;
    symbols: number;
    groups: string;
  } | null;
  error: string;
  loading: boolean;
}

interface LiveTickerProps {
  onSnapshot: (snap: SnapshotState) => void;
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onBreakoutAlert?: (msg: string) => void;
  onOpenMacroRelations?: () => void;
}

type RefreshInterval = 60 | 120 | 300 | 600; // 1m, 2m, 5m, 10m

function fmtTickerPrice(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return '—';
  if (Math.abs(p) >= 1000) {
    return p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (Math.abs(p) >= 1) {
    return p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  }
  return p.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 5 });
}

function breakoutTag(status?: BreakoutStatus, onWhiteBg = false) {
  if (status === 'BO_UP') {
    return (
      <span
        aria-label="Breakout up"
        className={`inline-flex items-center self-center shrink-0 ${
          onWhiteBg ? 'text-emerald-800' : 'text-emerald-800 dark:text-emerald-300'
        }`}
      >
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 fill-current" aria-hidden="true">
          <path d="M8 1.5L14.25 7.75H10.5V14.5H5.5V7.75H1.75L8 1.5Z" />
        </svg>
      </span>
    );
  }
  if (status === 'BO_DN') {
    return (
      <span
        aria-label="Breakdown down"
        className={`inline-flex items-center self-center shrink-0 ${
          onWhiteBg ? 'text-rose-800' : 'text-rose-800 dark:text-rose-300'
        }`}
      >
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 fill-current" aria-hidden="true">
          <path d="M8 14.5L1.75 8.25H5.5V1.5H10.5V8.25H14.25L8 14.5Z" />
        </svg>
      </span>
    );
  }
  if (status === 'NEAR_UP') {
    return (
      <span
        className={`px-1 py-0 rounded text-[9px] font-mono font-semibold bg-amber-500/15 ${
          onWhiteBg ? 'text-amber-700' : 'text-amber-600 dark:text-amber-400'
        }`}
      >
        ~HI
      </span>
    );
  }
  if (status === 'NEAR_DN') {
    return (
      <span
        className={`px-1 py-0 rounded text-[9px] font-mono font-semibold bg-amber-500/15 ${
          onWhiteBg ? 'text-amber-700' : 'text-amber-600 dark:text-amber-400'
        }`}
      >
        ~LO
      </span>
    );
  }
  return null;
}

const CATEGORY_META: Record<
  TickerCategory | 'special',
  { title: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  special: { title: 'Breakout / Breakdown Watch', Icon: Zap },
  indices: { title: 'Global Indices', Icon: Globe2 },
  futures: { title: 'Index Futures', Icon: TrendingUp },
  crypto: { title: 'Crypto', Icon: Coins },
  commodities: { title: 'Commodities', Icon: Flame },
  forex: { title: 'Forex & Currencies', Icon: ArrowLeftRight },
};

export const LiveTicker: React.FC<LiveTickerProps> = React.memo(({
  onSnapshot,
  onSelectSymbol,
  onBreakoutAlert,
  onOpenMacroRelations,
}) => {
  const [tickerMap, setTickerMap] = useState<Record<string, TvTickerData>>({});
  const [loading, setLoading] = useState(true);
  const [lastFetchedAt, setLastFetchedAt] = useState(0);
  const [refreshInterval, setRefreshInterval] = useState<RefreshInterval>(120);
  const [secondsUntilNext, setSecondsUntilNext] = useState<number>(120);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [selectedBreakdownCat, setSelectedBreakdownCat] = useState<TickerCategory | 'all'>('all');
  const [statusMsg, setStatusMsg] = useState('TradingView Live');
  const [clockMin, setClockMin] = useState(() => Math.floor(Date.now() / 60000));
  const [indiaLens, setIndiaLens] = useState<boolean>(
    () => readStorageString('cd-india-lens-v1', '1') !== '0'
  );

  const toggleIndiaLens = useCallback(() => {
    setIndiaLens((prev) => {
      const next = !prev;
      writeStorageString('cd-india-lens-v1', next ? '1' : '0');
      return next;
    });
  }, []);

  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  const onBreakoutAlertRef = useRef(onBreakoutAlert);
  onBreakoutAlertRef.current = onBreakoutAlert;
  const prevStatusesRef = useRef<Record<string, BreakoutStatus>>({});
  const lastFetchedAtRef = useRef(0);
  const nextRefreshAtRef = useRef(Date.now() + refreshInterval * 1000);

  // Fetch TradingView scanner data for Global, Futures, Forex, Commodities & Crypto
  const loadTvData = useCallback(async (force = false) => {
    try {
      setLoading(true);
      const res = await fetchTradingViewTickerData(force);
      const count = Object.keys(res.data).length;
      if (count > 0) {
        setTickerMap((prev) => {
          const next: Record<string, TvTickerData> = { ...prev };
          for (const [k, item] of Object.entries(res.data)) {
            const existing = prev[k];
            if (existing && existing.price > 0 && existing.updatedAt > res.at && item.category === 'crypto') {
              continue;
            }
            next[k] = item;
          }
          return next;
        });
        lastFetchedAtRef.current = res.at;
        setLastFetchedAt(res.at);
        setStatusMsg('TradingView Live');
      } else {
        setStatusMsg('WS Live · Scanner retrying');
      }

      // Publish snapshot to App state
      onSnapshotRef.current({
        rows: res.rows,
        at: res.at,
        meta: {
          generatedEpoch: res.at,
          fetchedNow: res.rows.length,
          fromCache: 0,
          failed: 0,
          live: res.rows.length,
          symbols: res.rows.length,
          groups: 'global,futures,crypto,commodity,forex',
        },
        error: '',
        loading: false,
      });

      // Check for new breakout / breakdown transition alerts
      Object.values(res.data).forEach((item) => {
        const prevSt = prevStatusesRef.current[item.tvTicker];
        prevStatusesRef.current[item.tvTicker] = item.status;
        if (prevSt && prevSt !== item.status && (item.status === 'BO_UP' || item.status === 'BO_DN')) {
          const actionWord = item.status === 'BO_UP' ? 'BREAKOUT ↑' : 'BREAKDOWN ↓';
          onBreakoutAlertRef.current?.(
            `${item.code} (${item.name}) ${actionWord} at ${fmtTickerPrice(item.price)} (${item.chgPct >= 0 ? '+' : ''}${item.chgPct.toFixed(2)}%)`
          );
        }
      });
    } catch {
      setStatusMsg('Using cached quotes');
    } finally {
      setLoading(false);
    }
  }, []);

  // Poll loop based on user-selected refresh interval (no 1Hz re-renders while breakdown drawer is closed)
  useEffect(() => {
    loadTvData(false);
    nextRefreshAtRef.current = Date.now() + refreshInterval * 1000;
    setSecondsUntilNext(refreshInterval);

    const pollTimer = setInterval(() => {
      if (document.hidden) return;
      nextRefreshAtRef.current = Date.now() + refreshInterval * 1000;
      loadTvData(false);
    }, refreshInterval * 1000);

    const handleVisibility = () => {
      if (!document.hidden && Date.now() - lastFetchedAtRef.current > refreshInterval * 1000) {
        nextRefreshAtRef.current = Date.now() + refreshInterval * 1000;
        loadTvData(false);
        setSecondsUntilNext(refreshInterval);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadTvData, refreshInterval]);

  // Run 1s countdown badge timer ONLY while breakdown drawer is open
  useEffect(() => {
    if (!breakdownOpen) return;
    const syncRemaining = () => {
      const rem = Math.max(0, Math.ceil((nextRefreshAtRef.current - Date.now()) / 1000));
      setSecondsUntilNext(rem);
    };
    syncRemaining();
    const uiTimer = setInterval(() => {
      if (!document.hidden) syncRemaining();
    }, 1000);
    return () => clearInterval(uiTimer);
  }, [breakdownOpen, refreshInterval]);

  // Refresh market open/closed countdowns every 30s
  useEffect(() => {
    const iv = setInterval(() => {
      if (!document.hidden) setClockMin(Math.floor(Date.now() / 60000));
    }, 30000);
    return () => clearInterval(iv);
  }, []);

  // Real-time WebSocket ticks for Crypto items in the ticker bar (sub-second Binance stream)
  useEffect(() => {
    const CRYPTO_SPECS = TV_MONITORED_TICKERS.filter((s) => s.chartSrc === 'bn');
    return subscribeMiniTickers((snap) => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setTickerMap((prev) => {
        let dirty = false;
        const patch: Record<string, TvTickerData> = {};

        CRYPTO_SPECS.forEach((spec) => {
          const t = snap.get(spec.chartSym, 'spot');
          if (!t) return;
          const current: TvTickerData = prev[spec.tvTicker] || {
            ...spec,
            price: 0,
            open: t.open24h || t.price,
            high: t.high24h || t.price,
            low: t.low24h || t.price,
            chgPct: t.chgPct24h,
            chgAbs: t.price - t.open24h,
            status: 'RANGE',
            updatedAt: 0,
          };

          const relDiff =
            current.price > 0
              ? Math.abs(current.price - t.price) / Math.max(1e-9, current.price)
              : 1;
          const pctDiff = Math.abs((current.chgPct || 0) - (t.chgPct24h || 0));
          if (relDiff > 1e-5 || pctDiff >= 0.01) {
            const chgPct = t.chgPct24h;
            const chgAbs = t.price - t.open24h;
            const { status, detail } = classifyBreakoutStatus(
              t.price,
              t.high24h,
              t.low24h,
              chgPct,
              current.threshold || 3.5,
              current.hi52,
              current.lo52
            );

            patch[spec.tvTicker] = {
              ...current,
              price: t.price,
              high: Math.max(current.high, t.high24h),
              low: Math.min(current.low || t.low24h, t.low24h),
              chgPct,
              chgAbs,
              status,
              statusDetail: detail,
              updatedAt: Date.now(),
            };
            dirty = true;
          }
        });

        return dirty ? { ...prev, ...patch } : prev;
      });
    });
  }, []);

  // Categorized items for rendering
  const itemsByCategory = useMemo(() => {
    const cats: Record<TickerCategory | 'special', TvTickerData[]> = {
      special: [],
      indices: [],
      futures: [],
      crypto: [],
      commodities: [],
      forex: [],
    };

    TV_MONITORED_TICKERS.forEach((spec) => {
      const item = tickerMap[spec.tvTicker] || {
        ...spec,
        price: 0,
        open: 0,
        high: 0,
        low: 0,
        chgPct: 0,
        chgAbs: 0,
        status: 'RANGE' as BreakoutStatus,
        updatedAt: 0,
      };

      // Primary category
      cats[spec.category].push(item);

      // Special Watch / Active breakout & breakdown radar (deduped within special)
      if (spec.isSpecialWatch || item.status === 'BO_UP' || item.status === 'BO_DN') {
        if (!cats.special.some((x) => x.tvTicker === item.tvTicker)) {
          cats.special.push(item);
        }
      }
    });

    return cats;
  }, [tickerMap]);

  const marketStatusByTicker = useMemo(() => {
    const now = new Date(clockMin * 60000);
    const map: Record<string, TickerMarketStatus> = {};
    TV_MONITORED_TICKERS.forEach((spec) => {
      map[spec.tvTicker] = getTickerMarketStatus(spec, now);
    });
    return map;
  }, [clockMin]);

  // Live India & Dollar inter-market macro pulse for moving strip & drawer
  const indiaMacroPulse = useMemo(() => {
    const usdInr = tickerMap['FX_IDC:USDINR'];
    const dxy = tickerMap['TVC:DXY'];
    const gold = tickerMap['COMEX:GC1!'];
    const btc = tickerMap['CRYPTO:BTCUSD'];
    const crude = tickerMap['NYMEX:CL1!'];

    const inrStrengthPct = usdInr && usdInr.price > 0 ? -usdInr.chgPct : null;
    const dxyPct = dxy && dxy.price > 0 ? dxy.chgPct : null;
    const goldPct = gold && gold.price > 0 ? gold.chgPct : null;
    const btcPct = btc && btc.price > 0 ? btc.chgPct : null;
    const crudePct = crude && crude.price > 0 ? crude.chgPct : null;

    let dxyVerdict = 'USD Neutral';
    let dxyTone: 'pos' | 'neg' | 'neu' = 'neu';
    if (dxyPct != null) {
      if (dxyPct <= -0.05) {
        dxyVerdict = 'USD Weak → Gold/Crypto Tailwind ▲';
        dxyTone = 'pos';
      } else if (dxyPct >= 0.05) {
        dxyVerdict = 'USD Strong → Gold/Crypto Headwind ▼';
        dxyTone = 'neg';
      }
    }

    return {
      usdInr,
      dxy,
      gold,
      btc,
      crude,
      inrStrengthPct,
      dxyPct,
      goldPct,
      btcPct,
      crudePct,
      dxyVerdict,
      dxyTone,
    };
  }, [tickerMap]);

  // Market Breadth & Sentiment Breakdown summary stats (adjusted when India Lens is active)
  const breakdownStats = useMemo(() => {
    const seen = new Set<string>();
    const all = Object.values(tickerMap).filter((x) => {
      if (!x || x.price <= 0 || seen.has(x.tvTicker)) return false;
      seen.add(x.tvTicker);
      return true;
    });

    const total = all.length;
    let up = 0;
    let down = 0;
    let flat = 0;
    let breakouts = 0;
    let breakdowns = 0;

    all.forEach((x) => {
      const ev = evaluateIndiaPerspective(x.chartSym || x.code, x.chgPct, indiaLens);
      if (ev.effectivePct > 0.05) up++;
      else if (ev.effectivePct < -0.05) down++;
      else flat++;

      if (x.status === 'BO_UP') breakouts++;
      if (x.status === 'BO_DN') breakdowns++;
    });

    const upPct = total > 0 ? (up / total) * 100 : 50;

    const boItems = all.filter((x) => x.status === 'BO_UP');
    const bdItems = all.filter((x) => x.status === 'BO_DN');

    return {
      total,
      up,
      down,
      flat,
      upPct,
      breakouts,
      breakdowns,
      boItems,
      bdItems,
    };
  }, [tickerMap, indiaLens]);

  // Render a single ticker button
  const renderTickerButton = (item: TvTickerData, copyKey: string, catKey: string, itemIdx: number) => {
    const persp = evaluateIndiaPerspective(item.chartSym || item.code, item.chgPct, indiaLens);
    const isPositive = persp.sentiment === 'positive';
    const isNegative = persp.sentiment === 'negative';
    const isBoHighlight = item.status === 'BO_UP' || item.status === 'BO_DN';
    const mktStatus = marketStatusByTicker[item.tvTicker];
    const isClosed = Boolean(mktStatus && !mktStatus.isOpen);

    const colorCls = isClosed
      ? isPositive
        ? 'text-emerald-700'
        : isNegative
          ? 'text-rose-700'
          : 'text-slate-600'
      : isPositive
        ? 'text-emerald-600 dark:text-emerald-400'
        : isNegative
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-slate-500 dark:text-slate-400';

    const displayPct = persp.isInvertedForIndia ? persp.effectivePct : item.chgPct;
    const dirArrow =
      persp.isInvertedForIndia && item.price > 0
        ? isPositive
          ? '▲'
          : isNegative
            ? '▼'
            : ''
        : '';

    return (
      <button
        key={`${copyKey}-${catKey}-${itemIdx}-${item.tvTicker}`}
        type="button"
        onClick={() => onSelectSymbol?.(item.chartSym, item.chartSrc)}
        title={`${item.name} (${item.code}) · ${
          isClosed
            ? `Market Closed${mktStatus?.hoursText ? ` · Opens in ${mktStatus.hoursText}h` : ''}`
            : 'Market Open'
        } · Price: ${fmtTickerPrice(item.price)} · Raw 1D: ${item.chgPct >= 0 ? '+' : ''}${item.chgPct.toFixed(2)}%${
          persp.isInvertedForIndia ? ` · ${persp.explanation}` : ''
        } ${item.statusDetail ? `· ${item.statusDetail}` : ''} (Click to open chart)`}
        className={`inline-flex items-baseline gap-1.5 px-2.5 text-[11px] transition-colors shrink-0 cursor-pointer ${
          isClosed
            ? 'bg-white hover:bg-slate-50 text-slate-900 border border-slate-200 dark:border-white rounded py-0.5 my-0.5 mx-0.5'
            : `py-1 hover:bg-slate-200/70 dark:hover:bg-slate-800/80 ${
                isBoHighlight
                  ? item.status === 'BO_UP'
                    ? 'bg-emerald-500/10 hover:bg-emerald-500/20'
                    : 'bg-rose-500/10 hover:bg-rose-500/20'
                  : ''
              }`
        }`}
      >
        <span
          className={`font-mono text-[11px] font-semibold tracking-wider ${
            isClosed
              ? 'text-slate-900'
              : item.isSpecialWatch
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-800 dark:text-slate-200'
          }`}
        >
          {item.category === 'crypto' ? item.code : (item.shortName || item.code)}
        </span>
        <AnimatedPrice
          value={item.price > 0 ? item.price : null}
          symbolKey={`strip-${copyKey}-${item.tvTicker}`}
          formatFn={fmtTickerPrice}
          className={`font-mono font-semibold tabular-nums px-0.5 -mx-0.5 ${colorCls}`}
        />
        <span className={`font-mono text-[10px] tabular-nums ${colorCls}`}>
          {item.price > 0
            ? `${dirArrow ? `${dirArrow} ` : ''}${displayPct >= 0 ? '+' : ''}${displayPct.toFixed(2)}%`
            : ''}
        </span>
        {indiaLens && persp.impactTag && item.price > 0 && (
          <span className={`font-mono text-[9.5px] font-semibold ${colorCls} opacity-90`}>
            {persp.impactTag}
          </span>
        )}
        {isClosed && mktStatus?.hoursText && (
          <span className="font-mono text-[10px] font-bold tabular-nums text-slate-900">
            {mktStatus.hoursText}
          </span>
        )}
        {breakoutTag(item.status, isClosed)}
      </button>
    );
  };

  const liveStripCategories = useMemo(() => {
    const order: TickerCategory[] = indiaLens
      ? ['indices', 'forex', 'crypto', 'commodities', 'futures']
      : ['indices', 'futures', 'crypto', 'commodities', 'forex'];
    const seen = new Set<string>();
    return order
      .map((cat) => ({
        cat,
        meta: CATEGORY_META[cat],
        list: itemsByCategory[cat].filter((item) => {
          if (marketStatusByTicker[item.tvTicker]?.isOpen === false) return false;
          if (seen.has(item.tvTicker)) return false;
          seen.add(item.tvTicker);
          return true;
        }),
      }))
      .filter((entry) => entry.list.length > 0);
  }, [itemsByCategory, marketStatusByTicker, indiaLens]);

  const liveStripCount = useMemo(
    () => liveStripCategories.reduce((sum, c) => sum + c.list.length, 0),
    [liveStripCategories]
  );

  // Render strip for marquee track (live/open symbols only, each appearing once)
  const renderStrip = (copyKey: string) => (
    <div
      key={copyKey}
      className="flex items-center min-w-[calc(100vw-3rem)] shrink-0 pr-3"
    >
      {indiaLens && (indiaMacroPulse.dxyPct != null || indiaMacroPulse.inrStrengthPct != null) && (
        <button
          type="button"
          onClick={() => onOpenMacroRelations?.()}
          title="Open Macro & INR Relations tab to analyze USD, Rupee, Gold & Crypto drivers"
          className="inline-flex items-center gap-2 px-2.5 py-1 text-[10.5px] font-mono font-semibold shrink-0 hover:bg-slate-200/70 dark:hover:bg-slate-800/80 transition-colors cursor-pointer border-r border-[var(--line)] mr-1"
        >
          <span className="text-amber-600 dark:text-amber-400">IN LENS</span>
          {indiaMacroPulse.inrStrengthPct != null && (
            <span
              className={
                indiaMacroPulse.inrStrengthPct >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }
            >
              INR {indiaMacroPulse.inrStrengthPct >= 0 ? '▲ +' : '▼ '}
              {indiaMacroPulse.inrStrengthPct.toFixed(2)}%
            </span>
          )}
          {indiaMacroPulse.dxyPct != null && (
            <span
              className={
                indiaMacroPulse.dxyTone === 'pos'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : indiaMacroPulse.dxyTone === 'neg'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-500 dark:text-slate-400'
              }
            >
              {indiaMacroPulse.dxyVerdict}
            </span>
          )}
        </button>
      )}
      {liveStripCategories.map(({ cat, meta, list }, catIdx) => {
        const CatIcon = meta.Icon;
        return (
        <React.Fragment key={`${copyKey}-${cat}`}>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-bold tracking-wider uppercase text-blue-600 dark:text-blue-400 shrink-0 select-none mx-1">
            <CatIcon className="w-3 h-3 shrink-0" />
            <span>{meta.title}</span>
          </span>

          {list.map((item, itemIdx) =>
            renderTickerButton(item, copyKey, cat, itemIdx)
          )}

          {catIdx < liveStripCategories.length - 1 && (
            <span className="inline-block w-px h-3.5 bg-[var(--line)] self-center mx-1.5 shrink-0 opacity-60" />
          )}
        </React.Fragment>
        );
      })}
    </div>
  );

  return (
    <aside
      className="td-ticker sticky bottom-0 z-30 w-full border-t border-[var(--line-strong)] bg-[var(--surface)]/95 backdrop-blur-sm select-none"
      aria-label="Live market ticker and breakdown monitor"
    >
      {/* Expandable Market Breakdown Drawer */}
      {breakdownOpen && (
        <div className="border-b border-[var(--line)] bg-[var(--surface)]/98 backdrop-blur-md px-3 sm:px-6 py-4 max-h-[70vh] overflow-y-auto space-y-4">
          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
            <div className="flex items-center gap-2.5">
              <Flame className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <div>
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
                  <span>Market Breakdown &amp; Global Momentum</span>
                  <span aria-hidden="true" className="text-slate-400 font-normal">·</span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 font-medium">
                    TradingView Scanner Feed
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Global indices, futures, crypto, commodities &amp; currencies. Click any symbol to open in chart.
                </p>
              </div>
            </div>

            {/* Controls: Perspective Mode, Refresh Rate, Macro Tab & Close */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-0.5 text-xs font-mono">
                <button
                  type="button"
                  onClick={() => {
                    if (!indiaLens) toggleIndiaLens();
                  }}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    indiaLens
                      ? 'bg-amber-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  India Lens
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (indiaLens) toggleIndiaLens();
                  }}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    !indiaLens
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Raw USD
                </button>
              </div>

              {onOpenMacroRelations && (
                <button
                  type="button"
                  onClick={() => {
                    setBreakdownOpen(false);
                    onOpenMacroRelations();
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer"
                >
                  <span>Macro &amp; INR Tab</span>
                </button>
              )}

              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-0.5 text-xs font-mono">
                <span className="px-2 text-[10px] text-slate-400">Refresh:</span>
                {[
                  { label: '1m', sec: 60 as RefreshInterval },
                  { label: '2m', sec: 120 as RefreshInterval },
                  { label: '5m', sec: 300 as RefreshInterval },
                  { label: '10m', sec: 600 as RefreshInterval },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => {
                      setRefreshInterval(opt.sec);
                      nextRefreshAtRef.current = Date.now() + opt.sec * 1000;
                      setSecondsUntilNext(opt.sec);
                    }}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                      refreshInterval === opt.sec
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  loadTvData(true);
                  nextRefreshAtRef.current = Date.now() + refreshInterval * 1000;
                  setSecondsUntilNext(refreshInterval);
                }}
                disabled={loading}
                title="Refresh TradingView scanner data now"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 text-xs font-medium hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="font-mono text-[11px]">{secondsUntilNext}s</span>
              </button>

              <button
                type="button"
                onClick={() => setBreakdownOpen(false)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-slate-500"
                title="Close breakdown drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {indiaLens && (
            <div className="td-card grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[var(--line)] overflow-hidden text-xs">
              <div className="p-3 space-y-0.5">
                <div className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                  Rupee Strength (USD/INR Inverted)
                </div>
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    ₹{indiaMacroPulse.usdInr?.price ? indiaMacroPulse.usdInr.price.toFixed(2) : '—'}
                  </span>
                  {indiaMacroPulse.inrStrengthPct != null && (
                    <span
                      className={`font-semibold ${
                        indiaMacroPulse.inrStrengthPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {indiaMacroPulse.inrStrengthPct >= 0 ? '▲ INR Stronger +' : '▼ INR Weaker '}
                      {indiaMacroPulse.inrStrengthPct.toFixed(2)}%
                    </span>
                  )}
                </div>
              </div>
              <div className="p-3 space-y-0.5">
                <div className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                  US Dollar (DXY) → Gold &amp; Crypto Impulse
                </div>
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    {indiaMacroPulse.dxy?.price ? indiaMacroPulse.dxy.price.toFixed(2) : '—'}
                  </span>
                  <span
                    className={`font-semibold ${
                      indiaMacroPulse.dxyTone === 'pos'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : indiaMacroPulse.dxyTone === 'neg'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500'
                    }`}
                  >
                    {indiaMacroPulse.dxyVerdict}
                  </span>
                </div>
              </div>
              <div className="p-3 space-y-0.5">
                <div className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                  Crude Import Pressure (WTI)
                </div>
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    ${indiaMacroPulse.crude?.price ? indiaMacroPulse.crude.price.toFixed(2) : '—'}
                  </span>
                  {indiaMacroPulse.crudePct != null && (
                    <span
                      className={`font-semibold ${
                        -indiaMacroPulse.crudePct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {-indiaMacroPulse.crudePct >= 0
                        ? `▲ Import Tailwind (${indiaMacroPulse.crudePct.toFixed(2)}%)`
                        : `▼ Import Drag (+${indiaMacroPulse.crudePct.toFixed(2)}%)`}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Breadth & Sentiment Summary Strip (single-elevation divided grid) */}
          <div className="td-card grid grid-cols-1 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-[var(--line)] overflow-hidden">
            <div className="p-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-slate-500 dark:text-slate-400">Market Sentiment</span>
                <span className={`font-mono tabular-nums ${breakdownStats.upPct >= 50 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {breakdownStats.upPct.toFixed(0)}% Bullish
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                <div
                  className="bg-emerald-500 transition-all duration-500"
                  style={{ width: `${breakdownStats.upPct}%` }}
                />
                <div
                  className="bg-rose-500 transition-all duration-500"
                  style={{ width: `${100 - breakdownStats.upPct}%` }}
                />
              </div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 tabular-nums">
                <span>{breakdownStats.up} Advancing</span>
                <span>{breakdownStats.down} Declining</span>
              </div>
            </div>

            <div className="p-3.5 space-y-1">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Active Breakouts</span>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {breakdownStats.breakouts}
                </span>
                <span className="text-[11px] text-slate-400 font-mono">Surging past resistance</span>
              </div>
              <div className="text-[10px] text-emerald-600/90 dark:text-emerald-400/90 truncate font-mono">
                {breakdownStats.boItems.map((b) => b.code).join(', ') || 'No active breakout surges'}
              </div>
            </div>

            <div className="p-3.5 space-y-1">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Active Breakdowns</span>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                  {breakdownStats.breakdowns}
                </span>
                <span className="text-[11px] text-slate-400 font-mono">Dropping below support</span>
              </div>
              <div className="text-[10px] text-rose-600/90 dark:text-rose-400/90 truncate font-mono">
                {breakdownStats.bdItems.map((b) => b.code).join(', ') || 'No active breakdown drops'}
              </div>
            </div>

            <div className="p-3.5 space-y-1">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Feed Status</span>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {statusMsg}
              </div>
              <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                {lastFetchedAt > 0
                  ? `Updated ${new Date(lastFetchedAt).toLocaleTimeString()} · ${breakdownStats.total} assets`
                  : 'Fetching initial snapshot…'}
              </div>
            </div>
          </div>

          {/* Sector Category Filter Buttons */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setSelectedBreakdownCat('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                selectedBreakdownCat === 'all'
                  ? 'bg-blue-600 text-white'
                  : 'border border-[var(--line)] text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              All Assets ({breakdownStats.total})
            </button>
            {(['indices', 'futures', 'crypto', 'commodities', 'forex'] as TickerCategory[]).map((cat) => {
              const meta = CATEGORY_META[cat];
              const CatIcon = meta.Icon;
              const count = itemsByCategory[cat]?.length || 0;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedBreakdownCat(cat)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    selectedBreakdownCat === cat
                      ? 'bg-blue-600 text-white'
                      : 'border border-[var(--line)] text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <CatIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>{meta.title}</span>
                  <span className="text-[10px] font-mono opacity-75 tabular-nums">({count})</span>
                </button>
              );
            })}
          </div>

          {/* Detailed Assets Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
            {(selectedBreakdownCat === 'all'
              ? TV_MONITORED_TICKERS
              : TV_MONITORED_TICKERS.filter((s) => s.category === selectedBreakdownCat)
            ).map((spec) => {
              const item = tickerMap[spec.tvTicker];
              const price = item?.price || 0;
              const rawChg = item?.chgPct || 0;
              const persp = evaluateIndiaPerspective(spec.chartSym || spec.code, rawChg, indiaLens);
              const chg = persp.isInvertedForIndia ? persp.effectivePct : rawChg;
              const isPos = persp.sentiment === 'positive';
              const isNeg = persp.sentiment === 'negative';
              const mktStatus = marketStatusByTicker[spec.tvTicker];
              const isClosed = Boolean(mktStatus && !mktStatus.isOpen);

              return (
                <button
                  key={`card-${spec.tvTicker}`}
                  type="button"
                  onClick={() => {
                    onSelectSymbol?.(spec.chartSym, spec.chartSrc);
                    setBreakdownOpen(false);
                  }}
                  title={persp.explanation}
                  className={`flex flex-col p-2.5 rounded-xl border transition-all text-left cursor-pointer group ${
                    isClosed
                      ? 'bg-white hover:bg-slate-50 border-slate-300 dark:border-white text-slate-900'
                      : 'border-[var(--line)] hover:border-blue-500 bg-white/50 dark:bg-slate-900/50 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center justify-between w-full gap-1">
                    <span
                      className={`font-mono text-xs font-bold group-hover:text-blue-600 ${
                        isClosed
                          ? 'text-slate-900'
                          : 'text-slate-900 dark:text-slate-100 dark:group-hover:text-blue-400'
                      }`}
                    >
                      {spec.code}
                    </span>
                    <div className="flex items-center gap-1">
                      {indiaLens && persp.impactTag && price > 0 && (
                        <span
                          className={`font-mono text-[9.5px] font-bold ${
                            isPos
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : isNeg
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {persp.impactTag}
                        </span>
                      )}
                      {isClosed && mktStatus?.hoursText && (
                        <span className="font-mono text-[10px] font-bold tabular-nums text-slate-900">
                          {mktStatus.hoursText}
                        </span>
                      )}
                      {breakoutTag(item?.status, isClosed)}
                    </div>
                  </div>
                  <span className={`text-[11px] truncate ${isClosed ? 'text-slate-600' : 'text-slate-500 dark:text-slate-400'}`}>
                    {spec.name}
                  </span>
                  <div className="mt-1 flex items-baseline justify-between">
                    <AnimatedPrice
                      value={price > 0 ? price : null}
                      symbolKey={`drawer-${spec.tvTicker}`}
                      formatFn={fmtTickerPrice}
                      className={`font-mono text-xs font-semibold tabular-nums px-0.5 -mx-0.5 ${
                        isClosed ? 'text-slate-900' : 'text-slate-800 dark:text-slate-200'
                      }`}
                    />
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${
                        isClosed
                          ? isPos
                            ? 'text-emerald-700'
                            : isNeg
                              ? 'text-rose-700'
                              : 'text-slate-500'
                          : isPos
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isNeg
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-400'
                      }`}
                    >
                      {price > 0
                        ? `${persp.isInvertedForIndia ? (isPos ? '▲ ' : isNeg ? '▼ ' : '') : ''}${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`
                        : ''}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Bar: Left Breakdown + India Lens Trigger + Right Scrolling Marquee Track */}
      <div className="flex items-center w-full min-w-0">
        {/* Breakdown & India Lens Control */}
        <div className="shrink-0 flex items-center gap-1 px-1.5 py-1 border-r border-[var(--line)] bg-[var(--surface)] z-10">
          <button
            type="button"
            onClick={() => setBreakdownOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1 p-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer ${
              breakdownOpen
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400'
            }`}
            title="Toggle Market Breakdown & Sector Breadth drawer"
          >
            <Zap className="w-3.5 h-3.5 fill-current" />
            {breakdownOpen ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronUp className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            onClick={toggleIndiaLens}
            title={
              indiaLens
                ? 'India Lens ON: USD/INR up = Rupee weaker (Red ▼), USD weak = Gold/Crypto tailwind (Green ▲). Click for Raw USD.'
                : 'Raw Global mode: Standard price % direction. Click for India Macro Perspective.'
            }
            className={`px-1.5 py-1 rounded-md font-mono text-[10px] font-bold transition-colors cursor-pointer ${
              indiaLens
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25'
                : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-300/70'
            }`}
          >
            {indiaLens ? 'IN' : 'RAW'}
          </button>
        </div>

        {/* Marquee Wrapper: overflow-hidden on outer container */}
        <div className="flex-1 overflow-hidden min-w-0 relative bg-slate-100/80 dark:bg-transparent">
          <div
            className={`td-ticker-track flex items-center ${
              liveStripCount <= 12
                ? 'td-ticker-track--compact'
                : liveStripCount <= 25
                  ? 'td-ticker-track--medium'
                  : ''
            }`}
          >
            {renderStrip('a')}
            {renderStrip('b')}
          </div>
        </div>
      </div>
    </aside>
  );
});
