import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Coins,
  Flame,
  Globe2,
  RefreshCw,
  Target,
  TrendingDown,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import { SymbolSource } from '../types';
import {
  BreakoutStatus,
  TV_MONITORED_TICKERS,
  TickerCategory,
  TvTickerData,
} from '../services/tradingViewTicker';
import {
  RefreshInterval,
  SnapshotState,
  configureLiveTickerCallbacks,
  setLiveTickerRefreshInterval,
  startLiveTickerFeed,
  toggleLiveTickerIndiaLens,
  triggerManualLiveTickerRefresh,
  useLiveTickerStore,
} from '../services/liveTickerStore';
import { AnimatedPrice } from './AnimatedPrice';
import { evaluateIndiaPerspective } from '../utils/indiaMacroLens';
import { fmtAdaptivePrice, readStorageString, writeStorageString } from '../utils/format';
import { NearBreakoutStripItem } from '../utils/nearBreakoutStrip';
import { TickerAssetIcon } from './TickerAssetIcon';

export type { SnapshotState };

interface LiveTickerControllerProps {
  onSnapshot: (snap: SnapshotState) => void;
  onBreakoutAlert?: (
    msg: string,
    meta?: { symbol: string; source: SymbolSource; isUpdate?: boolean }
  ) => void;
}

interface TopMarketTickerProps {
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
}

interface BottomBreakoutTickerProps {
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onOpenMacroRelations?: () => void;
}

const fmtTickerPrice = (p: number): string => fmtAdaptivePrice(p);

function breakoutTag(status?: BreakoutStatus, onWhiteBg = false) {
  if (status === 'BO_UP') {
    return (
      <span
        aria-label="Breakout up"
        className={`inline-flex items-center self-center shrink-0 ${
          onWhiteBg ? 'text-emerald-800' : 'text-emerald-800 dark:text-emerald-300'
        }`}
      >
        <svg viewBox="0 0 16 16" className="w-3 h-3 fill-current" aria-hidden="true">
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
        <svg viewBox="0 0 16 16" className="w-3 h-3 fill-current" aria-hidden="true">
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
  { title: string; shortTitle: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  special: { title: 'Breakout / Breakdown Watch', shortTitle: 'WATCH', Icon: Zap },
  indices: { title: 'Global Indices', shortTitle: 'INDICES', Icon: Globe2 },
  futures: { title: 'Index Futures', shortTitle: 'FUTURES', Icon: TrendingUp },
  crypto: { title: 'Crypto', shortTitle: 'CRYPTO', Icon: Coins },
  commodities: { title: 'Commodities', shortTitle: 'CMDTY', Icon: Flame },
  forex: { title: 'Forex & Currencies', shortTitle: 'FOREX', Icon: ArrowLeftRight },
};

/**
 * Headless controller starting the shared TradingView + Binance miniTicker singleton stream.
 * Renders null so live 220ms WebSocket updates never re-render App.tsx.
 */
export const LiveTickerController: React.FC<LiveTickerControllerProps> = React.memo(
  ({ onSnapshot, onBreakoutAlert }) => {
    useEffect(() => {
      configureLiveTickerCallbacks({ onSnapshot, onBreakoutAlert });
    }, [onSnapshot, onBreakoutAlert]);

    useEffect(() => {
      return startLiveTickerFeed();
    }, []);

    return null;
  }
);

/**
 * Top Moving Bar: Compact ticker displaying either all live prices OR all 1D percentages separately.
 */
export const TopMarketTicker: React.FC<TopMarketTickerProps> = React.memo(({ onSelectSymbol }) => {
  const { extraCryptoMap, indiaLens, itemsByCategory, marketStatusByTicker } = useLiveTickerStore();
  const [topDisplayMode, setTopDisplayMode] = useState<'price' | 'pct'>(() =>
    readStorageString('cd-top-ticker-mode-v1', 'price') === 'pct' ? 'pct' : 'price'
  );

  const selectTopDisplayMode = (mode: 'price' | 'pct') => {
    setTopDisplayMode(mode);
    writeStorageString('cd-top-ticker-mode-v1', mode);
  };

  const renderPriceButton = (
    item: TvTickerData,
    copyKey: string,
    catKey: string,
    itemIdx: number
  ) => {
    const persp = evaluateIndiaPerspective(item.chartSym || item.code, item.chgPct, indiaLens);
    const isPositive = persp.sentiment === 'positive';
    const isNegative = persp.sentiment === 'negative';

    const colorCls = isPositive
      ? 'text-emerald-600 dark:text-emerald-400'
      : isNegative
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-slate-600 dark:text-slate-300';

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
        title={`${item.name} (${item.code}) · Live Price: ${fmtTickerPrice(item.price)} · 1D: ${
          item.chgPct >= 0 ? '+' : ''
        }${item.chgPct.toFixed(2)}%${
          persp.isInvertedForIndia ? ` · ${persp.explanation}` : ''
        } (Click to open chart)`}
        className="inline-flex items-center gap-1 px-1.5 h-5 text-[10px] leading-none transition-colors shrink-0 whitespace-nowrap cursor-pointer hover:bg-slate-200/70 dark:hover:bg-slate-800/80"
      >
        <span className="font-mono font-bold tracking-tight text-slate-800 dark:text-slate-200">
          {item.code}
        </span>
        {topDisplayMode === 'price' ? (
          <AnimatedPrice
            value={item.price > 0 ? item.price : null}
            symbolKey={`strip-${copyKey}-${item.tvTicker}`}
            formatFn={fmtTickerPrice}
            className={`font-mono font-semibold tabular-nums ${colorCls}`}
          />
        ) : (
          <span className={`font-mono font-semibold tabular-nums ${colorCls}`}>
            {item.price > 0
              ? `${dirArrow}${displayPct >= 0 ? '+' : ''}${displayPct.toFixed(2)}%`
              : '—'}
          </span>
        )}
      </button>
    );
  };

  const liveStripCategories = useMemo(() => {
    const order: TickerCategory[] = indiaLens
      ? ['indices', 'forex', 'crypto', 'commodities', 'futures']
      : ['indices', 'futures', 'crypto', 'commodities', 'forex'];
    const seen = new Set<string>();
    const extraVals = Object.values(extraCryptoMap).filter((x) => x.price > 0);

    return order
      .map((cat) => {
        const baseList = itemsByCategory[cat].filter((item) => {
          if (marketStatusByTicker[item.tvTicker]?.isOpen === false) return false;
          if (seen.has(item.tvTicker)) return false;
          seen.add(item.tvTicker);
          return true;
        });
        const extraForCat = extraVals.filter((item) => {
          if (item.category !== cat || seen.has(item.tvTicker)) return false;
          seen.add(item.tvTicker);
          return true;
        });
        return {
          cat,
          list: [...baseList, ...extraForCat],
        };
      })
      .filter((entry) => entry.list.length > 0);
  }, [itemsByCategory, extraCryptoMap, marketStatusByTicker, indiaLens]);

  const liveStripCount = useMemo(
    () => liveStripCategories.reduce((sum, c) => sum + c.list.length, 0),
    [liveStripCategories]
  );

  const stripRepeatCount =
    liveStripCount <= 6 ? 6 : liveStripCount <= 14 ? 3 : liveStripCount <= 26 ? 2 : 1;

  const renderStripOnce = (copyKey: string) => (
    <div key={copyKey} className="flex items-center shrink-0">
      {liveStripCategories.map(({ cat, list }) => (
        <React.Fragment key={`${copyKey}-${cat}`}>
          <span
            aria-hidden="true"
            className="inline-block w-px h-3 bg-[var(--line-strong)] mx-1 shrink-0"
          />
          {list.map((item, itemIdx) => renderPriceButton(item, copyKey, cat, itemIdx))}
        </React.Fragment>
      ))}
    </div>
  );

  const renderStripHalf = (halfKey: string) =>
    Array.from({ length: stripRepeatCount }, (_, idx) => renderStripOnce(`${halfKey}-${idx}`));

  return (
    <section
      className="td-ticker sticky top-11 z-20 w-full border-b border-[var(--line-strong)] bg-[var(--surface)]/95 backdrop-blur-sm select-none"
      aria-label="Top live market prices ticker"
    >
      <div className="td-ticker-row flex items-center w-full min-w-0 h-5">
        <div className="shrink-0 flex items-center px-1 h-full border-r border-[var(--line)] bg-[var(--surface)] z-10">
          <div
            className="inline-flex items-center rounded border border-[var(--line)] bg-slate-100/80 dark:bg-slate-900/70 p-[1px]"
            role="group"
            aria-label="Top ticker display metric"
          >
            <button
              type="button"
              onClick={() => selectTopDisplayMode('price')}
              title="Show all live prices only"
              className={`px-1 py-[1px] rounded-[3px] font-mono text-[8.5px] leading-none font-bold cursor-pointer whitespace-nowrap transition-colors ${
                topDisplayMode === 'price'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Price
            </button>
            <button
              type="button"
              onClick={() => selectTopDisplayMode('pct')}
              title="Show all 1D percentage changes only"
              className={`px-1 py-[1px] rounded-[3px] font-mono text-[8.5px] leading-none font-bold cursor-pointer whitespace-nowrap transition-colors ${
                topDisplayMode === 'pct'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              %
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-hidden min-w-0 h-full flex items-center relative bg-slate-100/80 dark:bg-transparent">
          <div
            key="stable-top-track-container"
            className={`td-ticker-track flex items-center ${
              liveStripCount <= 12
                ? 'td-ticker-track--compact'
                : liveStripCount <= 25
                  ? 'td-ticker-track--medium'
                  : ''
            }`}
          >
            {renderStripHalf('a')}
            {renderStripHalf('b')}
          </div>
        </div>
      </div>
    </section>
  );
});

/**
 * Bottom Bar: Preferred Near-Breakout / Breakdown + Expected Target scrolling strip (slow speed)
 * plus Market Breakdown & Macro Drawer, India Lens toggle, and Breadth analytics.
 */
export const BottomBreakoutTicker: React.FC<BottomBreakoutTickerProps> = React.memo(
  ({ onSelectSymbol, onOpenMacroRelations }) => {
    const {
      tickerMap,
      extraCryptoMap,
      loading,
      lastFetchedAt,
      refreshInterval,
      nextRefreshAt,
      statusMsg,
      indiaLens,
      itemsByCategory,
      marketStatusByTicker,
      nearBreakoutItems,
    } = useLiveTickerStore();

    const [breakdownOpen, setBreakdownOpen] = useState(false);
    const [selectedBreakdownCat, setSelectedBreakdownCat] = useState<TickerCategory | 'all'>('all');
    const [secondsUntilNext, setSecondsUntilNext] = useState<number>(refreshInterval);
    const [nearDirFilter, setNearDirFilter] = useState<'ALL' | 'UP' | 'DN'>('ALL');
    const [bottomMode, setBottomMode] = useState<'target' | 'breakout' | 'gainers' | 'loosers'>('target');

    const cycleBottomMode = () => {
      setBottomMode((prev) => {
        if (prev === 'target') return 'breakout';
        if (prev === 'breakout') return 'gainers';
        if (prev === 'gainers') return 'loosers';
        return 'target';
      });
    };

    // Run 1s countdown badge timer ONLY while breakdown drawer is open
    useEffect(() => {
      if (!breakdownOpen) return;
      const syncRemaining = () => {
        const rem = Math.max(0, Math.ceil((nextRefreshAt - Date.now()) / 1000));
        setSecondsUntilNext(rem);
      };
      syncRemaining();
      const uiTimer = setInterval(() => {
        if (!document.hidden) syncRemaining();
      }, 1000);
      return () => clearInterval(uiTimer);
    }, [breakdownOpen, nextRefreshAt]);

    // Live India, Yield & Dollar inter-market macro pulse for drawer
    const indiaMacroPulse = useMemo(() => {
      const usdInr = tickerMap['FX_IDC:USDINR'];
      const dxy = tickerMap['TVC:DXY'];
      const gold = tickerMap['COMEX:GC1!'];
      const btc = tickerMap['CRYPTO:BTCUSD'];
      const crude = tickerMap['NYMEX:CL1!'];
      const us10y = tickerMap['TVC:US10Y'];

      const inrStrengthPct = usdInr && usdInr.price > 0 ? -usdInr.chgPct : null;
      const dxyPct = dxy && dxy.price > 0 ? dxy.chgPct : null;
      const crudePct = crude && crude.price > 0 ? crude.chgPct : null;
      const us10yPct = us10y && us10y.price > 0 ? us10y.chgPct : null;

      let dxyVerdict = 'USD Neutral';
      let dxyTone: 'pos' | 'neg' | 'neu' = 'neu';
      if (dxyPct != null) {
        if (dxyPct <= -0.05) {
          dxyVerdict = 'USD Weak → Gold/Crypto ▲';
          dxyTone = 'pos';
        } else if (dxyPct >= 0.05) {
          dxyVerdict = 'USD Strong → Gold/Crypto ▼';
          dxyTone = 'neg';
        }
      }

      let yieldTone: 'pos' | 'neg' | 'neu' = 'neu';
      if (us10yPct != null) {
        if (us10yPct <= -0.15) yieldTone = 'pos';
        else if (us10yPct >= 0.15) yieldTone = 'neg';
      }

      return {
        usdInr,
        dxy,
        gold,
        btc,
        crude,
        us10y,
        inrStrengthPct,
        dxyPct,
        crudePct,
        us10yPct,
        dxyVerdict,
        dxyTone,
        yieldTone,
      };
    }, [tickerMap]);

    // Market Breadth & Sentiment Breakdown summary stats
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

    const currentBottomItems = useMemo(() => {
      const seen = new Set<string>();
      const all: TvTickerData[] = [];
      Object.values(tickerMap).forEach((x) => {
        if (x && x.price > 0 && !seen.has(x.tvTicker)) {
          seen.add(x.tvTicker);
          all.push(x);
        }
      });
      Object.values(extraCryptoMap).forEach((x) => {
        if (x && x.price > 0 && !seen.has(x.tvTicker)) {
          seen.add(x.tvTicker);
          all.push(x);
        }
      });

      if (bottomMode === 'target') {
        return nearDirFilter === 'ALL'
          ? nearBreakoutItems
          : nearBreakoutItems.filter((i) => i.direction === nearDirFilter);
      }
      if (bottomMode === 'breakout') {
        return all
          .filter((x) => x.status === 'BO_UP' || x.status === 'BO_DN' || Math.abs(x.chgPct) >= 1.5)
          .sort((a, b) => Math.abs(b.chgPct) - Math.abs(a.chgPct));
      }
      if (bottomMode === 'gainers') {
        return all
          .filter((x) => x.chgPct > 0)
          .sort((a, b) => b.chgPct - a.chgPct)
          .slice(0, 18);
      }
      // loosers
      return all
        .filter((x) => x.chgPct < 0)
        .sort((a, b) => a.chgPct - b.chgPct)
        .slice(0, 18);
    }, [tickerMap, extraCryptoMap, bottomMode, nearBreakoutItems, nearDirFilter]);

    const bottomRepeatCount =
      currentBottomItems.length <= 3
        ? 5
        : currentBottomItems.length <= 7
          ? 3
          : currentBottomItems.length <= 13
            ? 2
            : 1;

    const bottomSpeedClass =
      currentBottomItems.length <= 6
        ? 'td-ticker-track--breakout-compact'
        : currentBottomItems.length <= 14
          ? 'td-ticker-track--breakout-medium'
          : 'td-ticker-track--breakout-wide';

    const renderBottomItem = (item: NearBreakoutStripItem | TvTickerData, copyKey: string, idx: number) => {
      const isNearStrip = 'expectedTarget' in item;
      const code = item.code;
      const price = item.price;
      const chgPct = item.chgPct;
      const isPos = chgPct >= 0;

      const dirColorCls = isPos
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-rose-600 dark:text-rose-400';

      const rowBgCls = isPos
        ? 'hover:bg-emerald-500/10'
        : 'hover:bg-rose-500/10';

      if (isNearStrip) {
        const nearItem = item as NearBreakoutStripItem;
        const isUpDir = nearItem.direction === 'UP';
        const pctDiff = Math.abs(nearItem.distToBreakPct);
        const formattedPct = `${pctDiff.toFixed(2)}%`;
        
        const isDone = nearItem.isBreakingNow || (isUpDir ? nearItem.price >= nearItem.breakLevel : nearItem.price <= nearItem.breakLevel);
        const tagLabel = isDone
          ? (isUpDir ? 'BU' : 'BD')
          : (isUpDir ? 'NEAR ↑' : 'NEAR ↓');

        return (
          <button
            key={`bottom-${copyKey}-${idx}-${nearItem.id}`}
            type="button"
            onClick={() => onSelectSymbol?.(nearItem.chartSym, nearItem.chartSrc)}
            title={`${nearItem.name} (${nearItem.code}) · ${tagLabel} ${formattedPct}`}
            className={`inline-flex items-center gap-1.5 px-2.5 h-6 text-[10.5px] leading-none transition-colors shrink-0 whitespace-nowrap cursor-pointer border-r border-[var(--line)]/60 ${rowBgCls}`}
          >
            <TickerAssetIcon item={{ tvTicker: nearItem.tvTicker, code: nearItem.code, category: nearItem.category }} />
            <span className="font-mono font-bold tracking-tight text-slate-800 dark:text-slate-100">{nearItem.code}</span>
            <span className={`font-mono font-bold tabular-nums ${dirColorCls}`}>
              {tagLabel} {formattedPct}
            </span>
          </button>
        );
      }

      const tvItem = item as TvTickerData;
      const isBreakoutMode = bottomMode === 'breakout';
      const statusLabel = isBreakoutMode
        ? (tvItem.status === 'BO_UP' ? 'BRK ↑' : tvItem.status === 'BO_DN' ? 'BRK ↓' : tvItem.chgPct >= 0 ? 'SURGE ↑' : 'DROP ↓')
        : (chgPct >= 0 ? '▲' : '▼');

      return (
        <button
          key={`bottom-${copyKey}-${idx}-${tvItem.tvTicker}`}
          type="button"
          onClick={() => onSelectSymbol?.(tvItem.chartSym, tvItem.chartSrc)}
          title={`${tvItem.name} (${tvItem.code}) · 1D: ${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%`}
          className={`inline-flex items-center gap-1.5 px-2.5 h-6 text-[10.5px] leading-none transition-colors shrink-0 whitespace-nowrap cursor-pointer border-r border-[var(--line)]/60 ${rowBgCls}`}
        >
          <TickerAssetIcon item={{ tvTicker: tvItem.tvTicker, code: tvItem.code, category: tvItem.category }} />
          <span className="font-mono font-bold tracking-tight text-slate-800 dark:text-slate-100">{code}</span>
          <span className={`font-mono font-bold tabular-nums ${dirColorCls}`}>
            {statusLabel} {chgPct >= 0 ? '+' : ''}{chgPct.toFixed(2)}%
          </span>
        </button>
      );
    };

    const renderBottomStripHalf = (halfKey: string) =>
      Array.from({ length: bottomRepeatCount }, (_, repIdx) => (
        <div key={`${halfKey}-rep-${repIdx}`} className="flex items-center shrink-0">
          {currentBottomItems.map((item, idx) =>
            renderBottomItem(item, `${halfKey}-${repIdx}`, idx)
          )}
        </div>
      ));

    return (
      <aside
        className="td-ticker sticky bottom-0 z-30 w-full border-t border-[var(--line-strong)] bg-[var(--surface)]/95 backdrop-blur-sm select-none"
        aria-label="Breakout radar, expected targets, and market breakdown monitor"
      >
        {/* Expandable Market Breakdown Drawer (opens upward above bottom bar) */}
        {breakdownOpen && (
          <div className="border-b border-[var(--line)] bg-[var(--surface)]/98 backdrop-blur-md px-3 sm:px-6 py-4 max-h-[70vh] overflow-y-auto space-y-4">
            <div className="space-y-4">
            {/* Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
              <div className="flex items-center gap-2.5">
                <Flame className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
                    <span>Market Breakdown &amp; Global Momentum</span>
                    <span aria-hidden="true" className="text-slate-400 font-normal">
                      ·
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 font-medium">
                      TradingView Scanner Feed
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Global indices, futures, crypto, commodities &amp; currencies. Click any symbol to open in chart.
                  </p>
                </div>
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
                        setLiveTickerRefreshInterval(opt.sec);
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
                    triggerManualLiveTickerRefresh();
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

              <div className="td-card grid grid-cols-1 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-[var(--line)] overflow-hidden text-xs">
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
                    US 10Y Bond Yield ⇄ Gold &amp; Crypto
                  </div>
                  <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {indiaMacroPulse.us10y?.price ? `${indiaMacroPulse.us10y.price.toFixed(2)}%` : '—'}
                    </span>
                    {indiaMacroPulse.us10yPct != null && (
                      <span
                        className={`font-semibold ${
                          indiaMacroPulse.yieldTone === 'pos'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : indiaMacroPulse.yieldTone === 'neg'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {-indiaMacroPulse.us10yPct >= 0
                          ? `Yield Down → Risk/Gold ▲`
                          : `Yield Up → Risk/Gold ▼`}
                      </span>
                    )}
                  </div>
                </div>
                <div className="p-3 space-y-0.5">
                  <div className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                    US Dollar (DXY) → Gold &amp; Crypto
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
                    Crude → Living Cost &amp; Inflation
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
                          ? `▲ Inflation Relief (${indiaMacroPulse.crudePct.toFixed(2)}%)`
                          : `▼ Cost Pressure (+${indiaMacroPulse.crudePct.toFixed(2)}%)`}
                      </span>
                    )}
                  </div>
                </div>
              </div>

            {/* Breadth & Sentiment Summary Strip */}
            <div className="td-card grid grid-cols-1 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-[var(--line)] overflow-hidden">
              <div className="p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-slate-500 dark:text-slate-400">Market Sentiment</span>
                  <span
                    className={`font-mono tabular-nums ${
                      breakdownStats.upPct >= 50
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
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
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                  Active Breakouts
                </span>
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
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                  Active Breakdowns
                </span>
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
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                  Feed Status
                </span>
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
              {(['indices', 'futures', 'crypto', 'commodities', 'forex'] as TickerCategory[]).map(
                (cat) => {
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
                      <span className="text-[10px] font-mono opacity-75 tabular-nums">
                        ({count})
                      </span>
                    </button>
                  );
                }
              )}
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
                const persp = evaluateIndiaPerspective(
                  spec.chartSym || spec.code,
                  rawChg,
                  indiaLens
                );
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
                    <span
                      className={`text-[11px] truncate ${
                        isClosed ? 'text-slate-600' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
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
                          ? `${
                              persp.isInvertedForIndia ? (isPos ? '▲ ' : isNeg ? '▼ ' : '') : ''
                            }${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`
                          : ''}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Bottom Control Cluster + Slow Preferred Near-Breakout Target Marquee */}
        <div className="td-ticker-row flex items-center w-full min-w-0 h-6">
          <div className="shrink-0 flex items-center gap-1 px-1 h-full border-r border-[var(--line)] bg-[var(--surface)] z-10">
            <button
              type="button"
              onClick={() => setBreakdownOpen((prev) => !prev)}
              className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[10px] font-semibold transition-all cursor-pointer ${
                breakdownOpen
                  ? 'bg-blue-600 text-white'
                  : 'bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400'
              }`}
              title="Toggle Market Breakdown, Sector Breadth & Active Breakouts drawer"
            >
              <Zap className="w-3 h-3 fill-current" />
              {breakdownOpen ? (
                <ChevronDown className="w-2.5 h-2.5" />
              ) : (
                <ChevronUp className="w-2.5 h-2.5" />
              )}
            </button>
            <button
              type="button"
              onClick={cycleBottomMode}
              title={`Mode: ${bottomMode.toUpperCase()} (Click to cycle Target → Breakout → Gainers → Losers)`}
              className="inline-flex items-center justify-center p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {bottomMode === 'target' && <Target className="w-3.5 h-3.5 text-amber-500" />}
              {bottomMode === 'breakout' && <Zap className="w-3.5 h-3.5 text-blue-500" />}
              {bottomMode === 'gainers' && <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />}
              {bottomMode === 'loosers' && <TrendingDown className="w-3.5 h-3.5 text-rose-500" />}
            </button>

            <button
              type="button"
              onClick={() =>
                setNearDirFilter((prev) =>
                  prev === 'ALL' ? 'UP' : prev === 'UP' ? 'DN' : 'ALL'
                )
              }
              title={`Direction Filter: ${nearDirFilter} (Click to cycle All → Up → Down)`}
              className="inline-flex items-center justify-center p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {nearDirFilter === 'ALL' && <ArrowLeftRight className="w-3.5 h-3.5 text-slate-500" />}
              {nearDirFilter === 'UP' && <ChevronUp className="w-3.5 h-3.5 text-emerald-500" />}
              {nearDirFilter === 'DN' && <ChevronDown className="w-3.5 h-3.5 text-rose-500" />}
            </button>
          </div>

          <div className="flex-1 overflow-hidden min-w-0 h-full flex items-center relative bg-slate-50/80 dark:bg-transparent">
            {currentBottomItems.length > 0 ? (
              <div key="stable-bottom-track-container" className={`td-ticker-track flex items-center ${bottomSpeedClass}`}>
                {renderBottomStripHalf('na')}
                {renderBottomStripHalf('nb')}
              </div>
            ) : (
              <div className="px-2.5 text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                No items in {bottomMode.toUpperCase()} mode · open Breakdown (⚡) for market view
              </div>
            )}
          </div>
        </div>
      </aside>
    );
  }
);
