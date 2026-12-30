import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  Compass,
  Crosshair,
  Flame,
  Gauge,
  Globe2,
  Layers,
  LineChart,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Target,
  X,
  Zap,
} from 'lucide-react';
import {
  BreakoutTimeframe,
  Candle,
  SimPrefillTarget,
  SymbolSource,
} from '../types';
import {
  fetchBestCandlesForPerp,
  fetchCollectiveFuturesUniverse,
  fetchDetailedDerivativesSnapshot,
  fetchGlobalCryptoNetworkMacro,
  GlobalCryptoNetworkMacro,
  NETWORK_DEFAULT_COINS,
  PRIME_FOCUS_COINS,
  CollectiveFuturesCoinSnapshot,
  DetailedDerivativesSnapshot,
} from '../services/networkDerivativesApi';
import {
  buildConsolidatedCoinIntel,
  buildDeepCoinPredictionAndLiquidations,
  CoinMovementPrediction,
  ConsolidatedCoinIntel,
  simulateTargetPriceLiquidation,
} from '../utils/networkLiquidation';
import { readActiveBrokerId, readBrokerProfiles } from '../utils/brokerConfig';
import { fmtCoinPrice, readStorageJson, sgn, writeStorageJson } from '../utils/format';
import {
  PRIME_COIN_META,
  fmtSignedPct,
  fmtUsdCompact as fmtUsd,
} from '../utils/cryptoUiFormat';
import { getCachedAiCryptoResearch } from '../services/aiMarketResearch';
import { lazyWithRetry } from '../utils/lazyWithRetry';

const AiCryptoScannerView = lazyWithRetry(() =>
  import('./AiCryptoScannerView').then((m) => ({ default: m.AiCryptoScannerView }))
);
const BreakoutDeskView = lazyWithRetry(() =>
  import('./BreakoutDeskView').then((m) => ({ default: m.BreakoutDeskView }))
);
const IndividualCoinAnalysisView = lazyWithRetry(() =>
  import('./IndividualCoinAnalysisView').then((m) => ({ default: m.IndividualCoinAnalysisView }))
);
const LevelBreakoutScannerView = lazyWithRetry(() =>
  import('./LevelBreakoutScannerView').then((m) => ({ default: m.LevelBreakoutScannerView }))
);
const VolatilitySqueezeRadarView = lazyWithRetry(() =>
  import('./VolatilitySqueezeRadarView').then((m) => ({ default: m.VolatilitySqueezeRadarView }))
);
const CryptoOpportunityFinderView = lazyWithRetry(() =>
  import('./CryptoOpportunityFinderView').then((m) => ({ default: m.CryptoOpportunityFinderView }))
);

export type ConsolidatedHubTab =
  | 'consolidated'
  | 'opportunity'
  | 'individual'
  | 'scanners';

type ScannerSubMode = 'desk' | 'level' | 'squeeze' | 'ai';

interface CryptoConsolidatedDashboardViewProps {
  theme: 'slate' | 'paper';
  initialTab?: ConsolidatedHubTab;
  activeSym?: string;
  onSelectSymbol: (
    sym: string,
    src: SymbolSource,
    explicitTf?: string,
    explicitMkt?: 'spot' | 'fut'
  ) => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onOpenIndividualPage?: (sym: string) => void;
  onToast?: (msg: string) => void;
}

type ScopeFilter = 'all' | 'prime6';
type SetupFilter = 'all' | 'breakout' | 'bullish' | 'bearish';
type SortKey = 'priority' | 'oi' | 'combined' | 'breakout' | 'margin' | 'chg24' | 'funding';

const STORAGE_COINS_KEY = 'td-consolidated-crypto-coins-v1';
const SCAN_TFS: BreakoutTimeframe[] = ['15m', '1h', '4h', '1d'];

export const CryptoConsolidatedDashboardView: React.FC<CryptoConsolidatedDashboardViewProps> = ({
  theme,
  initialTab = 'consolidated',
  activeSym,
  onSelectSymbol,
  onSimulateSymbol,
  onOpenIndividualPage,
  onToast,
}) => {
  const isDark = theme === 'slate';
  const [hubTab, setHubTab] = useState<ConsolidatedHubTab>(initialTab);
  const [scannerSubMode, setScannerSubMode] = useState<ScannerSubMode>('desk');

  useEffect(() => {
    setHubTab(initialTab);
  }, [initialTab]);

  const initialCoins = useMemo(() => {
    const saved = readStorageJson<string[]>(STORAGE_COINS_KEY, []);
    const merged = Array.from(
      new Set([
        ...PRIME_FOCUS_COINS,
        ...(Array.isArray(saved) && saved.length > 0 ? saved : NETWORK_DEFAULT_COINS),
      ])
    );
    return merged.map((s) => s.trim().toUpperCase()).filter(Boolean);
  }, []);

  const [trackedSyms, setTrackedSyms] = useState<string[]>(initialCoins);
  const [scanTf, setScanTf] = useState<BreakoutTimeframe>('1h');
  const [focusedSym, setFocusedSym] = useState<string>(() => {
    const up = (activeSym || '').trim().toUpperCase();
    return up.endsWith('USDT') ? up : 'BTCUSDT';
  });

  const [macro, setMacro] = useState<GlobalCryptoNetworkMacro | null>(null);
  const [universeCoins, setUniverseCoins] = useState<CollectiveFuturesCoinSnapshot[]>([]);
  const [allUsdtPerps, setAllUsdtPerps] = useState<string[]>([]);
  const [candlesBySym, setCandlesBySym] = useState<Record<string, Candle[]>>({});

  const [loading, setLoading] = useState<boolean>(true);
  const [candleSyncing, setCandleSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [lastUpdated, setLastUpdated] = useState<number>(Date.now());

  // Quick Preview Detailed Liq State for focusedSym
  const [previewDeriv, setPreviewDeriv] = useState<DetailedDerivativesSnapshot | null>(null);
  const [previewPred, setPreviewPred] = useState<CoinMovementPrediction | null>(null);
  const [previewSliderPct, setPreviewSliderPct] = useState<number>(-3.5);

  // Table Filters
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [setupFilter, setSetupFilter] = useState<SetupFilter>('all');
  const [sortBy, setSortBy] = useState<SortKey>('priority');
  const [search, setSearch] = useState('');
  const [addInput, setAddInput] = useState('');

  const activeBroker = useMemo(() => {
    const profiles = readBrokerProfiles();
    const id = readActiveBrokerId();
    return profiles.find((b) => b.id === id) || profiles[0];
  }, []);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    writeStorageJson(STORAGE_COINS_KEY, trackedSyms);
  }, [trackedSyms]);

  // Fetch universe OI + Macro + Candles for all tracked coins in merged batches
  const refreshConsolidated = useCallback(
    async (force = false) => {
      setLoading(true);
      setError(null);
      try {
        const [uniRes, macroRes] = await Promise.allSettled([
          fetchCollectiveFuturesUniverse(trackedSyms, force),
          fetchGlobalCryptoNetworkMacro(force),
        ]);

        if (!mountedRef.current) return;

        let loadedSyms = trackedSyms;
        if (uniRes.status === 'fulfilled') {
          setUniverseCoins(uniRes.value.coins);
          setAllUsdtPerps(uniRes.value.allUsdtPerps);
          loadedSyms = uniRes.value.coins.map((c) => c.symbol);
          setLastUpdated(Date.now());
        } else {
          setError(uniRes.reason?.message || 'Unable to load crypto futures universe');
        }

        if (macroRes.status === 'fulfilled') {
          setMacro(macroRes.value);
        }

        // Load candles on active scanTf in batches of 6 (Prime 6 first!)
        const orderedSyms = Array.from(
          new Set([...PRIME_FOCUS_COINS, ...loadedSyms])
        ).filter((s) => trackedSyms.includes(s));

        setCandleSyncing(true);
        const nextCandles: Record<string, Candle[]> = {};
        for (let i = 0; i < orderedSyms.length; i += 6) {
          const batch = orderedSyms.slice(i, i + 6);
          const settled = await Promise.allSettled(
            batch.map(async (sym) => {
              const res = await fetchBestCandlesForPerp(sym, scanTf, 150);
              return { sym, candles: res.candles };
            })
          );
          if (!mountedRef.current) return;
          for (const item of settled) {
            if (item.status === 'fulfilled' && item.value.candles.length > 0) {
              nextCandles[item.value.sym] = item.value.candles;
            }
          }
          setCandlesBySym((prev) => ({ ...prev, ...nextCandles }));
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : 'Consolidated refresh error');
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setCandleSyncing(false);
        }
      }
    },
    [trackedSyms, scanTf]
  );

  useEffect(() => {
    if (hubTab !== 'consolidated') return;
    void refreshConsolidated(false);
  }, [hubTab, refreshConsolidated]);

  // Quick Preview Deep Liquidation & Cascade Model for focusedSym on Consolidated Desk
  useEffect(() => {
    if (hubTab !== 'consolidated') return;
    let cancelled = false;
    (async () => {
      try {
        const [dRes, k15Res, k1hRes, k4hRes, k1dRes] = await Promise.allSettled([
          fetchDetailedDerivativesSnapshot(focusedSym, false),
          fetchBestCandlesForPerp(focusedSym, '15m', 120),
          fetchBestCandlesForPerp(focusedSym, '1h', 160),
          fetchBestCandlesForPerp(focusedSym, '4h', 120),
          fetchBestCandlesForPerp(focusedSym, '1d', 90),
        ]);
        if (cancelled || !mountedRef.current) return;
        if (dRes.status !== 'fulfilled' || !(dRes.value.markPrice > 0)) return;

        const c15 = k15Res.status === 'fulfilled' ? k15Res.value.candles : [];
        const c1h = k1hRes.status === 'fulfilled' ? k1hRes.value.candles : [];
        const c4h = k4hRes.status === 'fulfilled' ? k4hRes.value.candles : [];
        const c1d = k1dRes.status === 'fulfilled' ? k1dRes.value.candles : [];
        if (c1h.length < 20 && c4h.length < 20) return;

        const tickerMatch = universeCoins.find((u) => u.symbol === focusedSym) || null;
        const pred = buildDeepCoinPredictionAndLiquidations({
          symbol: focusedSym,
          deriv: dRes.value,
          ticker24: tickerMatch,
          candles15m: c15,
          candles1h: c1h,
          candles4h: c4h,
          candles1d: c1d,
        });
        setPreviewDeriv(dRes.value);
        setPreviewPred(pred);
      } catch {
        // Silent background preview fallback
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hubTab, focusedSym, universeCoins]);

  // Auto-refresh every 60s when on consolidated desk and tab is visible
  useEffect(() => {
    if (!autoRefresh || hubTab !== 'consolidated') return;
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshConsolidated(true);
    }, 60_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, hubTab, refreshConsolidated]);

  // Build Consolidated Intelligence rows combining Scanner + Chart Analysis + Liquidations
  const consolidatedList: ConsolidatedCoinIntel[] = useMemo(() => {
    return universeCoins.map((coin) =>
      buildConsolidatedCoinIntel({
        coin,
        candles: candlesBySym[coin.symbol] || [],
        tf: scanTf,
        broker: activeBroker,
        lotSize: activeBroker?.defaultLotSize || 0.01,
        maxRiskUsd: activeBroker?.defaultSlCapUsd || 3,
      })
    );
  }, [universeCoins, candlesBySym, scanTf, activeBroker]);

  // Prime Focus 6 ordered exactly: BTC, SOL, XAUT, CLUSDT (CRUDE), ETH, ZEC
  const primeFocusItems = useMemo(() => {
    const bySym = new Map(consolidatedList.map((item) => [item.coin.symbol, item]));
    return PRIME_FOCUS_COINS.map((sym) => bySym.get(sym)).filter(
      (x): x is ConsolidatedCoinIntel => !!x
    );
  }, [consolidatedList]);

  // Network Summary Metrics
  const networkSummary = useMemo(() => {
    let totalOi = 0;
    let totalMargin = 0;
    let totalLongLiq3 = 0;
    let totalShortLiq3 = 0;
    let weightedFunding = 0;
    let weightedLev = 0;
    let activeBreakoutCount = 0;

    for (const item of consolidatedList) {
      totalOi += item.coin.openInterestUsd;
      totalMargin += item.liqRisk.estMarginUsd;
      totalLongLiq3 += item.liqRisk.longLiqAt3PctUsd;
      totalShortLiq3 += item.liqRisk.shortLiqAt3PctUsd;
      weightedFunding += item.coin.fundingRate * item.coin.openInterestUsd;
      weightedLev += item.liqRisk.estAvgLev * item.coin.openInterestUsd;
      if (item.scanner.topSetup) activeBreakoutCount++;
    }

    const avgFundingPct = totalOi > 0 ? (weightedFunding / totalOi) * 100 : 0;
    const avgLev = totalOi > 0 ? weightedLev / totalOi : 0;
    const skewRatio = totalLongLiq3 > 0 ? totalShortLiq3 / totalLongLiq3 : 1;

    return {
      totalOi,
      totalMargin,
      totalLongLiq3,
      totalShortLiq3,
      avgFundingPct,
      avgLev,
      skewRatio,
      activeBreakoutCount,
      count: consolidatedList.length,
    };
  }, [consolidatedList]);

  // Filtered & Sorted Table Rows
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = consolidatedList.filter((item) => {
      if (scopeFilter === 'prime6' && !item.isPrimeFocus) return false;
      if (
        setupFilter === 'breakout' &&
        !item.scanner.topSetup
      ) {
        return false;
      }
      if (setupFilter === 'bullish' && item.combinedScore < 14) return false;
      if (setupFilter === 'bearish' && item.combinedScore > -14) return false;
      if (q) {
        const display = (PRIME_COIN_META[item.coin.symbol]?.name || '').toLowerCase();
        if (
          !item.coin.symbol.toLowerCase().includes(q) &&
          !item.coin.baseAsset.toLowerCase().includes(q) &&
          !display.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      switch (sortBy) {
        case 'priority':
          if (a.primeRank !== b.primeRank) return a.primeRank - b.primeRank;
          return b.coin.openInterestUsd - a.coin.openInterestUsd;
        case 'oi':
          return b.coin.openInterestUsd - a.coin.openInterestUsd;
        case 'combined':
          return Math.abs(b.combinedScore) - Math.abs(a.combinedScore);
        case 'breakout':
          return (b.scanner.topSetup?.score ?? -1) - (a.scanner.topSetup?.score ?? -1);
        case 'margin':
          return b.liqRisk.estMarginUsd - a.liqRisk.estMarginUsd;
        case 'chg24':
          return Math.abs(b.coin.priceChange24hPct) - Math.abs(a.coin.priceChange24hPct);
        case 'funding':
          return Math.abs(b.coin.fundingRate) - Math.abs(a.coin.fundingRate);
      }
    });
    return list;
  }, [consolidatedList, scopeFilter, setupFilter, search, sortBy]);

  // Preview Cascade Simulation
  const previewSim = useMemo(() => {
    if (!previewPred || !previewDeriv) return null;
    const targetP = previewPred.markPrice * (1 + previewSliderPct / 100);
    return simulateTargetPriceLiquidation({
      targetPrice: targetP,
      prediction: previewPred,
      deriv: previewDeriv,
    });
  }, [previewPred, previewDeriv, previewSliderPct]);

  const openIndividualAnalysis = useCallback(
    (sym: string) => {
      setFocusedSym(sym);
      setHubTab('individual');
      onOpenIndividualPage?.(sym);
    },
    [onOpenIndividualPage]
  );

  const openOpportunityCases = useCallback((sym: string) => {
    setFocusedSym(sym);
    setHubTab('opportunity');
  }, []);

  const handleAddPerp = (e: React.FormEvent) => {
    e.preventDefault();
    let sym = addInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!sym) return;
    if (!sym.endsWith('USDT')) sym = `${sym}USDT`;
    if (allUsdtPerps.length > 0 && !allUsdtPerps.includes(sym) && sym !== 'XAUTUSDT') {
      onToast?.(`${sym} not found in active USD-M USDT perpetuals.`);
      return;
    }
    if (!trackedSyms.includes(sym)) {
      setTrackedSyms((prev) => [sym, ...prev]);
    }
    setFocusedSym(sym);
    setAddInput('');
    onToast?.(`Added ${sym} to consolidated command desk.`);
  };

  const handleRemovePerp = (sym: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if ((PRIME_FOCUS_COINS as readonly string[]).includes(sym)) {
      onToast?.(`${sym} is pinned in Prime Focus 6.`);
      return;
    }
    setTrackedSyms((prev) => prev.filter((s) => s !== sym));
    if (focusedSym === sym) setFocusedSym('BTCUSDT');
  };

  return (
    <div className="space-y-4">
      {/* Unified Sub-Navigation Workspace Strip */}
      <div className="td-card p-3 flex flex-wrap gap-2.5 items-center justify-between">
        <div className="flex flex-wrap items-center gap-2 px-1">
          <h1 className="font-bold text-sm text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Crypto Research &amp; Liquidation Command
          </h1>
          <span aria-hidden="true" className="text-slate-400 hidden md:inline">·</span>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 hidden md:inline whitespace-nowrap">
            BTC · SOL · XAUT · CRUDE · ETH · ZEC
          </span>
        </div>

        <div className="td-segmented flex-wrap">
          {(
            [
              { id: 'consolidated', label: 'Overview & Liquidations', icon: BarChart3 },
              { id: 'opportunity', label: 'Opportunity Finder', icon: Compass },
              { id: 'individual', label: `Individual (${focusedSym.replace(/USDT$/, '')})`, icon: Target },
              { id: 'scanners', label: 'Scanners & Squeezes', icon: Zap },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setHubTab(id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                hubTab === id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Multi-Timeframe Opportunity Finder Mode */}
      {hubTab === 'opportunity' && (
        <Suspense fallback={<div className="max-w-[1440px] mx-auto td-card p-6 text-xs text-slate-500">Loading Opportunity Finder…</div>}>
          <CryptoOpportunityFinderView
            theme={theme}
            activeSym={focusedSym}
            onSelectSymbol={onSelectSymbol}
            onSimulateSymbol={onSimulateSymbol}
            onOpenIndividualPage={(s) => {
              setFocusedSym(s);
              onOpenIndividualPage?.(s);
              setHubTab('individual');
            }}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* Individual Coin Analysis Mode */}
      {hubTab === 'individual' && (
        <Suspense fallback={<div className="max-w-[1440px] mx-auto td-card p-6 text-xs text-slate-500">Loading Coin Analysis…</div>}>
          <IndividualCoinAnalysisView
            symbol={focusedSym}
            theme={theme}
            onChangeSymbol={(s) => {
              setFocusedSym(s);
              onOpenIndividualPage?.(s);
            }}
            onSelectSymbolForChart={onSelectSymbol}
            onSimulateSymbol={onSimulateSymbol}
            onBackToDashboard={() => setHubTab('consolidated')}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* Unified Scanners & Squeezes Workspace */}
      {hubTab === 'scanners' && (
        <div className="space-y-4">
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Quantitative Screener Engines
            </div>
            <div
              className={`flex flex-wrap items-center gap-1 p-1 rounded-lg border ${
                isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
              }`}
            >
              {(
                [
                  { id: 'desk', label: 'Breakout Desk', icon: Zap },
                  { id: 'level', label: 'Level Breakout', icon: LineChart },
                  { id: 'squeeze', label: 'Vol Squeeze', icon: Activity },
                  { id: 'ai', label: 'Technical AI Screener', icon: Bot },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setScannerSubMode(id)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                    scannerSubMode === id
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : isDark
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <Suspense fallback={<div className="max-w-[1440px] mx-auto td-card p-6 text-xs text-slate-500">Loading scanner engine…</div>}>
            {scannerSubMode === 'desk' && (
              <BreakoutDeskView
                theme={theme}
                onSelectSymbol={onSelectSymbol}
                onSimulateSymbol={onSimulateSymbol}
                onToast={onToast}
              />
            )}

            {scannerSubMode === 'level' && (
              <LevelBreakoutScannerView
                theme={theme}
                onSelectSymbol={onSelectSymbol}
                onSimulateSymbol={onSimulateSymbol}
                onToast={onToast}
              />
            )}

            {scannerSubMode === 'squeeze' && (
              <VolatilitySqueezeRadarView
                onSelectSymbol={onSelectSymbol}
                onSimulateSymbol={onSimulateSymbol}
              />
            )}

            {scannerSubMode === 'ai' && (
              <AiCryptoScannerView
                onSelectSymbol={(s, src, explicitTf) => onSelectSymbol(s, src, explicitTf, 'spot')}
                onSimulateSymbol={onSimulateSymbol}
                onToast={onToast}
              />
            )}
          </Suspense>
        </div>
      )}

      {/* CONSOLIDATED DESK: Scanner + Liquidation + Chart Page Analysis + Prime Focus 6 */}
      {hubTab === 'consolidated' && (
        <div className="max-w-[1440px] mx-auto space-y-5 text-xs">
          {/* Toolbar Strip */}
          <div className="td-card p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Scan &amp; Chart TF:
                </span>
                <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  {SCAN_TFS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setScanTf(t)}
                      className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-semibold cursor-pointer transition-colors ${
                        scanTf === t
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <span className="text-[11px] font-mono text-slate-400">
                {networkSummary.count} Markets · {networkSummary.activeBreakoutCount} Active Setups · Updated{' '}
                {new Date(lastUpdated).toLocaleTimeString()}
                {candleSyncing ? ' · Analyzing candles…' : ''}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 cursor-pointer text-[11px] text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                  className="accent-blue-600 rounded"
                />
                <span>Auto 60s</span>
              </label>

              <button
                type="button"
                onClick={() => void refreshConsolidated(true)}
                disabled={loading}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh All</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => void refreshConsolidated(true)}
                className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {/* Collective Network Macro & Risk KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="td-card p-3.5 space-y-1">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                <span>Collective Open Interest</span>
                <Activity className="w-4 h-4 text-blue-500" />
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {loading && networkSummary.count === 0 ? 'Loading…' : fmtUsd(networkSummary.totalOi)}
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                {networkSummary.count} contracts · Avg Fund {fmtSignedPct(networkSummary.avgFundingPct, 4)}
              </div>
            </div>

            <div className="td-card p-3.5 space-y-1">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                <span>Est. Collateral Margin Pool</span>
                <Layers className="w-4 h-4 text-amber-500" />
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {loading && networkSummary.count === 0 ? 'Loading…' : fmtUsd(networkSummary.totalMargin)}
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                Weighted Avg Leverage:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {networkSummary.avgLev > 0 ? `${networkSummary.avgLev.toFixed(1)}x` : '—'}
                </strong>
              </div>
            </div>

            <div className="td-card p-3.5 space-y-1">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                <span>Collective ±3% Liq Exposure</span>
                <Flame className="w-4 h-4 text-rose-500" />
              </div>
              <div className="flex items-baseline gap-2 font-mono tabular-nums">
                <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  ↑ {fmtUsd(networkSummary.totalShortLiq3)}
                </span>
                <span className="text-slate-400">/</span>
                <span className="text-sm font-bold text-rose-600 dark:text-rose-400">
                  ↓ {fmtUsd(networkSummary.totalLongLiq3)}
                </span>
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                {networkSummary.skewRatio > 1.15
                  ? 'Upside Short Squeeze Skew'
                  : networkSummary.skewRatio < 0.85
                    ? 'Downside Long Flush Skew'
                    : 'Balanced ±3% Liq Magnet'}
              </div>
            </div>

            <div className="td-card p-3.5 space-y-1">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                <span>Fear &amp; Greed · DeFi TVL</span>
                <Gauge className="w-4 h-4 text-purple-500" />
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {macro?.fearGreed
                  ? `${macro.fearGreed.current.value} · ${macro.fearGreed.current.classification}`
                  : '—'}
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                On-Chain TVL: <strong>{fmtUsd(macro?.totalDefiTvlUsd)}</strong>
              </div>
            </div>

            <div className="td-card p-3.5 space-y-1">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                <span>Stablecoin Dry Powder</span>
                <Globe2 className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {fmtUsd(macro?.totalStablecoinMcapUsd)}
              </div>
              <div className="text-[10px] font-mono">
                <span className="text-slate-500 dark:text-slate-400">24h Mint/Burn: </span>
                <span
                  className={
                    (macro?.stablecoinChange24hPct ?? 0) >= 0
                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'text-rose-600 dark:text-rose-400 font-semibold'
                  }
                >
                  {fmtSignedPct(macro?.stablecoinChange24hPct, 2)}
                </span>
              </div>
            </div>
          </div>

          {/* PRIME FOCUS 6 COMMAND DESK: BTC, SOL, XAUT, CRUDE, ETH, ZEC */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Prime Focus Desk · BTC, SOL, XAUT, CRUDE, ETH &amp; ZEC
              </h2>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Combined Breakout Scanner + Chart Technicals + OI &amp; Liquidation Magnets ({scanTf})
              </span>
            </div>

            {primeFocusItems.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {primeFocusItems.map((item) => {
                  const { coin, liqRisk, chartAnalysis, scanner, combinedScore, combinedCall } = item;
                  const isFocused = coin.symbol === focusedSym;
                  const callTone =
                    combinedScore >= 14
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : combinedScore <= -14
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400';

                  return (
                    <div
                      key={coin.symbol}
                      onClick={() => setFocusedSym(coin.symbol)}
                      className={`td-card p-3.5 space-y-2.5 cursor-pointer transition-colors ${
                        isFocused
                          ? 'ring-1 ring-blue-500 bg-blue-500/[0.03]'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-900/60'
                      }`}
                    >
                      {/* Title & Price */}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                              {coin.baseAsset === 'CL' ? 'CRUDE' : coin.baseAsset}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {PRIME_COIN_META[coin.symbol]?.name || coin.symbol}
                            </span>
                          </div>
                          <div className={`font-mono text-[11px] font-bold ${callTone}`}>
                            {combinedCall} ({sgn(combinedScore)}/100) · {liqRisk.regimeTag}
                          </div>
                        </div>

                        <div className="text-right font-mono tabular-nums">
                          <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            {fmtCoinPrice(coin.markPrice)}
                          </div>
                          <div
                            className={`text-[11px] font-semibold ${
                              coin.priceChange24hPct >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {fmtSignedPct(coin.priceChange24hPct)}
                          </div>
                        </div>
                      </div>

                      {/* Merged 3-Pillar Data Rows (Unboxed clean hairline rows) */}
                      <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 font-mono text-[11px] tabular-nums">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-sans text-slate-500 dark:text-slate-400">
                            Chart ({scanTf})
                          </span>
                          <span className="text-slate-800 dark:text-slate-200 truncate">
                            {chartAnalysis
                              ? `${chartAnalysis.verdict} (${sgn(chartAnalysis.compositeScore)}) · RSI ${chartAnalysis.rsi14} · ${chartAnalysis.squeezeRegime}`
                              : 'Loading candles…'}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="font-sans text-slate-500 dark:text-slate-400">
                            Scanner
                          </span>
                          <span className="text-slate-800 dark:text-slate-200 truncate">
                            {scanner.topSetup ? (
                              <span
                                className={
                                  scanner.topSetup.side === 'LONG'
                                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                    : 'text-rose-600 dark:text-rose-400 font-semibold'
                                }
                              >
                                {scanner.topSetup.side} {scanner.topSetup.status} @{' '}
                                {fmtCoinPrice(scanner.topSetup.levelPrice)} ({scanner.topSetup.rvol.toFixed(1)}x)
                              </span>
                            ) : chartAnalysis?.nearestRes ? (
                              `R ${fmtCoinPrice(chartAnalysis.nearestRes.price)} (${chartAnalysis.nearestRes.breakoutProbPct}% odds)`
                            ) : (
                              'Consolidating'
                            )}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="font-sans text-slate-500 dark:text-slate-400">
                            OI · Margin
                          </span>
                          <span className="text-slate-800 dark:text-slate-200">
                            {coin.openInterestUsd > 0
                              ? `${fmtUsd(coin.openInterestUsd)} (${fmtSignedPct(coin.oiChange4hPct, 1)} 4h) · Margin ${fmtUsd(liqRisk.estMarginUsd)}`
                              : `Fund ${fmtSignedPct(coin.fundingRate * 100, 4)}`}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="font-sans text-slate-500 dark:text-slate-400">
                            ±3% Liq Pool
                          </span>
                          <span>
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                              ↑ {fmtUsd(liqRisk.shortLiqAt3PctUsd)}
                            </span>
                            <span className="text-slate-400 mx-1">/</span>
                            <span className="text-rose-600 dark:text-rose-400 font-semibold">
                              ↓ {fmtUsd(liqRisk.longLiqAt3PctUsd)}
                            </span>
                            {chartAnalysis && (
                              <span className="text-slate-400 ml-1.5">
                                · Mag {fmtCoinPrice(chartAnalysis.primaryMagnetPrice)}
                              </span>
                            )}
                          </span>
                        </div>
                      </div>

                      {/* Cached AI Catalyst badge when user has already searched this coin */}
                      {(() => {
                        const cachedAi = getCachedAiCryptoResearch(coin.symbol);
                        if (!cachedAi) return null;
                        return (
                          <div className="px-2 py-1 rounded-md border border-indigo-500/25 bg-indigo-500/5 text-[10px] flex items-center justify-between gap-2">
                            <span className="font-semibold text-indigo-700 dark:text-indigo-300 truncate">
                              AI: {cachedAi.research.marketSentiment} ({cachedAi.research.confidencePct}%) ·{' '}
                              {cachedAi.research.headline}
                            </span>
                          </div>
                        );
                      })()}

                      {/* Card Footer Actions */}
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openIndividualAnalysis(coin.symbol);
                            }}
                            className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Deep Dive →
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openOpportunityCases(coin.symbol);
                            }}
                            className="px-2 py-1 rounded-md border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            4 Cases
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {onSimulateSymbol && scanner.topSetup && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const st = scanner.topSetup!;
                                onSimulateSymbol({
                                  sym: coin.symbol,
                                  src: 'bn',
                                  side: st.side,
                                  entryPrice: st.entryPrice,
                                  stopLoss: st.stopLoss,
                                  takeProfit: st.target1,
                                  mode: 'levels',
                                });
                              }}
                              className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer flex items-center gap-1"
                            >
                              <Play className="w-3 h-3 text-emerald-500" />
                              <span>Sim</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectSymbol(coin.symbol, 'bn', scanTf, 'fut');
                            }}
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer flex items-center gap-1"
                          >
                            <LineChart className="w-3 h-3 text-blue-500" />
                            <span>Chart</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="td-card p-6 text-center text-slate-400 font-mono">
                Loading Prime Focus markets (BTC, SOL, XAUT, CRUDE, ETH, ZEC)…
              </div>
            )}
          </div>

          {/* Merged Multi-Coin Scanner + Chart Analysis + Liquidation Table */}
          <div className="td-card p-4 space-y-3">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Merged Scanner, Chart Verdict &amp; Liquidation Matrix
                </h2>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Click any row to preview cascade below · Click Analyze for dedicated Individual Coin Page
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Prime 6 vs All segmented toggle */}
                <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setScopeFilter('all')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      scopeFilter === 'all'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    All Markets
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeFilter('prime6')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      scopeFilter === 'prime6'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Prime 6
                  </button>
                </div>

                <select
                  value={setupFilter}
                  onChange={(e) => setSetupFilter(e.target.value as SetupFilter)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  <option value="all">Filter: All Signals</option>
                  <option value="breakout">Active Breakouts / Near</option>
                  <option value="bullish">Bullish Combined Call</option>
                  <option value="bearish">Bearish Combined Call</option>
                </select>

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  <option value="priority">Sort: Prime Focus First</option>
                  <option value="oi">Sort: Open Interest</option>
                  <option value="combined">Sort: Combined Conviction</option>
                  <option value="breakout">Sort: Scanner Score</option>
                  <option value="margin">Sort: Margin Pool</option>
                  <option value="chg24">Sort: 24h Volatility</option>
                  <option value="funding">Sort: Funding Extreme</option>
                </select>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter coin…"
                    className="w-32 pl-8 pr-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <form onSubmit={handleAddPerp} className="flex items-center gap-1">
                  <input
                    type="text"
                    list="cons-usdt-perps"
                    value={addInput}
                    onChange={(e) => setAddInput(e.target.value)}
                    placeholder="+ Add perp…"
                    className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                  <datalist id="cons-usdt-perps">
                    {allUsdtPerps.slice(0, 120).map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add</span>
                  </button>
                </form>
              </div>
            </div>

            <div className="overflow-x-auto max-h-[420px] overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left border-collapse min-w-[1080px]">
                <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-3">Coin · Vol</th>
                    <th className="py-2 px-3 text-right">Mark Price (24h%)</th>
                    <th className="py-2 px-3">Scanner Setup ({scanTf})</th>
                    <th className="py-2 px-3">Chart Analysis ({scanTf})</th>
                    <th className="py-2 px-3 text-right">Live OI (4h Δ)</th>
                    <th className="py-2 px-3 text-right">Margin · Lev</th>
                    <th className="py-2 px-3 text-right">8h Funding</th>
                    <th className="py-2 px-3 text-right">±3% Liq Exposure</th>
                    <th className="py-2 px-3 text-right">Combined Call</th>
                    <th className="py-2 px-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono text-[11px] tabular-nums">
                  {loading && filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-slate-400">
                        Loading live Binance / Bybit derivatives, candles &amp; breakout scanner…
                      </td>
                    </tr>
                  ) : filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-slate-400">
                        No markets match active filters.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((item) => {
                      const { coin, liqRisk, chartAnalysis, scanner, combinedScore, combinedCall, isPrimeFocus } =
                        item;
                      const isSel = coin.symbol === focusedSym;
                      const fPct = coin.fundingRate * 100;
                      const st = scanner.topSetup;

                      return (
                        <tr
                          key={coin.symbol}
                          onClick={() => setFocusedSym(coin.symbol)}
                          className={`cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-blue-500/10 dark:bg-blue-500/15'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="py-2 px-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-slate-900 dark:text-slate-100">
                                {coin.symbol}
                              </span>
                              {isPrimeFocus && (
                                <span className="text-[9px] font-bold text-blue-600 dark:text-blue-400">
                                  PRIME
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              Vol {fmtUsd(coin.quoteVolume24h)}
                            </div>
                          </td>

                          <td className="py-2 px-3 text-right">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {fmtCoinPrice(coin.markPrice)}
                            </div>
                            <div
                              className={`text-[10px] ${
                                coin.priceChange24hPct >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {fmtSignedPct(coin.priceChange24hPct)}
                            </div>
                          </td>

                          <td className="py-2 px-3">
                            {st ? (
                              <div>
                                <div
                                  className={`font-bold ${
                                    st.side === 'LONG'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {st.side} · {st.status} ({st.score})
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  Lvl {fmtCoinPrice(st.levelPrice)} · {st.rvol.toFixed(1)}x · {st.riskRewardT1}R
                                </div>
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-400">
                                {chartAnalysis?.nearestRes
                                  ? `Res ${fmtCoinPrice(chartAnalysis.nearestRes.price)} (${chartAnalysis.nearestRes.breakoutProbPct}%)`
                                  : 'Scanning…'}
                              </span>
                            )}
                          </td>

                          <td className="py-2 px-3">
                            {chartAnalysis ? (
                              <div>
                                <div
                                  className={`font-semibold ${
                                    chartAnalysis.compositeScore >= 20
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : chartAnalysis.compositeScore <= -20
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-slate-700 dark:text-slate-200'
                                  }`}
                                >
                                  {chartAnalysis.verdict} ({sgn(chartAnalysis.compositeScore)})
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  RSI {chartAnalysis.rsi14} · {chartAnalysis.squeezeRegime}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className="py-2 px-3 text-right">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {coin.openInterestUsd > 0 ? fmtUsd(coin.openInterestUsd) : '—'}
                            </div>
                            <div
                              className={`text-[10px] ${
                                (coin.oiChange4hPct ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'
                              }`}
                            >
                              4h {fmtSignedPct(coin.oiChange4hPct, 1)}
                            </div>
                          </td>

                          <td className="py-2 px-3 text-right">
                            <div className="text-slate-800 dark:text-slate-200">
                              {coin.openInterestUsd > 0 ? fmtUsd(liqRisk.estMarginUsd) : '—'}
                            </div>
                            <div className="text-[10px] text-amber-600 dark:text-amber-400">
                              ~{liqRisk.estAvgLev}x · {liqRisk.regimeTag}
                            </div>
                          </td>

                          <td className="py-2 px-3 text-right">
                            <span
                              className={
                                fPct >= 0.03
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : fPct <= -0.01
                                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                    : 'text-slate-600 dark:text-slate-300'
                              }
                            >
                              {fmtSignedPct(fPct, 4)}
                            </span>
                          </td>

                          <td className="py-2 px-3 text-right">
                            <div className="text-[10px] text-emerald-600 dark:text-emerald-400">
                              ↑ {fmtUsd(liqRisk.shortLiqAt3PctUsd)}
                            </div>
                            <div className="text-[10px] text-rose-600 dark:text-rose-400">
                              ↓ {fmtUsd(liqRisk.longLiqAt3PctUsd)}
                            </div>
                          </td>

                          <td className="py-2 px-3 text-right">
                            <span
                              className={`font-bold text-[10px] ${
                                combinedScore >= 14
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : combinedScore <= -14
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500 dark:text-slate-300'
                              }`}
                            >
                              {combinedCall} ({sgn(combinedScore)})
                            </span>
                          </td>

                          <td className="py-2 px-3 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openIndividualAnalysis(coin.symbol);
                                }}
                                className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Analyze
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openOpportunityCases(coin.symbol);
                                }}
                                className="px-2 py-1 rounded border border-indigo-500/35 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Cases
                              </button>
                              <button
                                type="button"
                                title={`Open ${coin.symbol} on main chart`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectSymbol(coin.symbol, 'bn', scanTf, 'fut');
                                }}
                                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                <LineChart className="w-3.5 h-3.5" />
                              </button>
                              {!isPrimeFocus && (
                                <button
                                  type="button"
                                  title={`Remove ${coin.symbol}`}
                                  onClick={(e) => handleRemovePerp(coin.symbol, e)}
                                  className="p-1 rounded hover:bg-rose-500/15 text-slate-400 hover:text-rose-500 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Focused Coin Instant Liquidation Levels & Cascade Preview */}
          {previewPred && previewDeriv && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 td-card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Crosshair className="w-4 h-4 text-amber-500" />
                      <span>
                        {previewPred.symbol} Top Major Levels · Open Position &amp; Margin Preview
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {previewPred.summaryHeadline}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openIndividualAnalysis(previewPred.symbol)}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Open Full Individual Analysis →
                  </button>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 dark:bg-slate-900 text-[10px] uppercase text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-1.5 px-2.5">Level</th>
                        <th className="py-1.5 px-2.5 text-right">Price (Dist)</th>
                        <th className="py-1.5 px-2.5 text-right">Open Position</th>
                        <th className="py-1.5 px-2.5 text-right">Margin · Lev</th>
                        <th className="py-1.5 px-2.5 text-right">Cumul Liq</th>
                        <th className="py-1.5 px-2.5 text-right">Risk</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono text-[11px] tabular-nums">
                      {previewPred.majorLevels.slice(0, 6).map((lv) => (
                        <tr
                          key={`${lv.levelId}-${lv.price}`}
                          onClick={() => setPreviewSliderPct(lv.distPct)}
                          className="cursor-pointer hover:bg-amber-500/5"
                        >
                          <td className="py-1.5 px-2.5 font-sans font-medium text-slate-800 dark:text-slate-100">
                            {lv.label}
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {fmtCoinPrice(lv.price)}{' '}
                            <span
                              className={
                                lv.side === 'LONG_LIQ' ? 'text-rose-500' : 'text-emerald-500'
                              }
                            >
                              ({fmtSignedPct(lv.distPct)})
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-bold">
                            {fmtUsd(lv.openPositionUsd)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {fmtUsd(lv.marginUsd)} · {lv.effectiveLeverage}x
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-blue-600 dark:text-blue-400 font-semibold">
                            {fmtUsd(lv.cumLiqToReachUsd)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-bold text-[10px]">
                            {lv.cascadeRisk}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Instant Range Cascade Simulator */}
              <div className="lg:col-span-5 td-card p-4 border-amber-500/30 bg-amber-500/5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-amber-500" />
                    <span>{previewPred.symbol} Quick Cascade Simulator</span>
                  </h3>
                  {previewSim && (
                    <span className="font-mono text-[10px] font-bold text-amber-600 dark:text-amber-400">
                      {previewSim.cascadeSeverity}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-6 gap-1 font-mono text-[10px]">
                  {[-6, -3.5, -1.5, 1.5, 3.5, 6].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setPreviewSliderPct(pct)}
                      className={`py-1 rounded font-semibold cursor-pointer ${
                        Math.abs(previewSliderPct - pct) < 0.2
                          ? pct < 0
                            ? 'bg-rose-600 text-white'
                            : 'bg-emerald-600 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {pct > 0 ? `+${pct}%` : `${pct}%`}
                    </button>
                  ))}
                </div>

                <div>
                  <div className="flex justify-between text-[11px] font-mono mb-1">
                    <span className="font-sans text-slate-500">Target Price Simulation</span>
                    <strong className="text-slate-900 dark:text-slate-100">
                      {previewSim ? fmtCoinPrice(previewSim.targetPrice) : '—'} (
                      {fmtSignedPct(previewSliderPct)})
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={-10}
                    max={10}
                    step={0.25}
                    value={previewSliderPct}
                    onChange={(e) => setPreviewSliderPct(parseFloat(e.target.value))}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>

                {previewSim && (
                  <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] font-sans text-slate-500 block">
                        Positions Liquidated
                      </span>
                      <span
                        className={`text-sm font-bold ${
                          previewSim.direction === 'DUMP'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {fmtUsd(previewSim.liquidatedNotionalUsd)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] font-sans text-slate-500 block">
                        Margin Wiped ({previewSim.pctOfTotalOi.toFixed(2)}% OI)
                      </span>
                      <span className="text-sm font-bold text-amber-600 dark:text-amber-400">
                        {fmtUsd(previewSim.marginWipedUsd)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between pt-1">
                  <span>
                    {previewSim?.direction === 'DUMP' ? (
                      <ArrowDownRight className="w-3.5 h-3.5 inline text-rose-500 mr-1" />
                    ) : (
                      <ArrowUpRight className="w-3.5 h-3.5 inline text-emerald-500 mr-1" />
                    )}
                    {previewSim?.sideLabel}
                  </span>
                  <span>Bk {fmtUsd(previewSim?.orderBookCushionUsd)}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
