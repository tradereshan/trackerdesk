import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Compass,
  Crosshair,
  Flame,
  Globe,
  LineChart,
  Play,
  RefreshCw,
  ShieldAlert,
  Target,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  BreakoutSetup,
  BreakoutTimeframe,
  Candle,
  SimPrefillTarget,
  SymbolSource,
} from '../types';
import { assetOf } from '../services/symbols';
import {
  fetchBestCandlesForPerp,
  fetchCollectiveFuturesUniverse,
  fetchDetailedDerivativesSnapshot,
  PRIME_FOCUS_COINS,
  CollectiveFuturesCoinSnapshot,
  DetailedDerivativesSnapshot,
} from '../services/networkDerivativesApi';
import {
  buildDeepCoinPredictionAndLiquidations,
  CoinMovementPrediction,
  simulateTargetPriceLiquidation,
} from '../utils/networkLiquidation';
import {
  analyze,
  analyzeMajorVolatilityLevels,
  buildLevelVirtualTradePlan,
  computeExtraStats,
  evaluate,
  smcAnalyze,
} from '../utils/patterns';
import { indicators, priceIndicators } from '../utils/indicators';
import {
  buildBreakoutSetupFromCandles,
  recalculateSetupRisk,
} from '../utils/breakoutScanner';
import {
  readActiveBrokerId,
  readBrokerProfiles,
} from '../utils/brokerConfig';
import { fmtCoinPrice, fmtT, fp, grade, sgn } from '../utils/format';
import {
  PRIME_COIN_META,
  buildAiCaseSimPrefill,
  fmtSignedPct,
  fmtUsdCompact as fmtUsd,
} from '../utils/cryptoUiFormat';
import { BreakoutLiveChart } from './BreakoutLiveChart';
import { PriceForecastPanel } from './PriceForecastPanel';
import { AiWebSearchPanel } from './AiWebSearchPanel';
import {
  AiCryptoWebResearchResponse,
  AiRefinedCase,
  AiResearchRequestError,
  buildQuantContextFromIndividual,
  fetchAiCryptoWebResearch,
  getCachedAiCryptoResearch,
} from '../services/aiMarketResearch';

interface IndividualCoinAnalysisViewProps {
  symbol: string;
  theme: 'slate' | 'paper';
  onChangeSymbol: (sym: string) => void;
  onSelectSymbolForChart: (
    sym: string,
    src: SymbolSource,
    explicitTf?: string,
    explicitMkt?: 'spot' | 'fut'
  ) => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onBackToDashboard?: () => void;
  onToast?: (msg: string) => void;
}

const ANALYSIS_TFS: BreakoutTimeframe[] = ['15m', '1h', '4h', '1d'];
const MTF_TFS: BreakoutTimeframe[] = ['5m', '15m', '1h', '4h', '1d'];

function formatCountdown(nextTs: number): string {
  const diff = Math.max(0, nextTs - Date.now());
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export const IndividualCoinAnalysisView: React.FC<IndividualCoinAnalysisViewProps> = ({
  symbol,
  theme,
  onChangeSymbol,
  onSelectSymbolForChart,
  onSimulateSymbol,
  onBackToDashboard,
  onToast,
}) => {
  const [tf, setTf] = useState<BreakoutTimeframe>('1h');
  const [customSymInput, setCustomSymInput] = useState('');
  const [allPerps, setAllPerps] = useState<string[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [deriv, setDeriv] = useState<DetailedDerivativesSnapshot | null>(null);
  const [ticker24, setTicker24] = useState<CollectiveFuturesCoinSnapshot | null>(null);
  const [candlesMap, setCandlesMap] = useState<Partial<Record<BreakoutTimeframe, Candle[]>>>({});
  const [candleMarket, setCandleMarket] = useState<'spot' | 'fut'>('fut');

  const [showHistBreakouts, setShowHistBreakouts] = useState<boolean>(true);
  const [showWinRate, setShowWinRate] = useState<boolean>(true);
  const [selectedLevelId, setSelectedLevelId] = useState<string | null>(null);
  const [simTargetPriceInput, setSimTargetPriceInput] = useState<string>('');
  const [simSliderPct, setSimSliderPct] = useState<number>(-3.5);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  // Live Google Search AI catalyst research state (synced with shared cache)
  const [aiResearch, setAiResearch] = useState<AiCryptoWebResearchResponse | null>(() =>
    getCachedAiCryptoResearch(symbol)
  );
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiCooldownUntil, setAiCooldownUntil] = useState<number>(0);

  const activeBroker = useMemo(() => {
    const profiles = readBrokerProfiles();
    const activeId = readActiveBrokerId();
    return profiles.find((b) => b.id === activeId) || profiles[0];
  }, []);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadAllForSymbol = useCallback(
    async (sym: string, force = false) => {
      setLoading(true);
      setError(null);
      try {
        const [uniRes, derivRes, k5Res, k15Res, k1hRes, k4hRes, k1dRes] = await Promise.allSettled([
          fetchCollectiveFuturesUniverse([sym], force),
          fetchDetailedDerivativesSnapshot(sym, force),
          fetchBestCandlesForPerp(sym, '5m', 140),
          fetchBestCandlesForPerp(sym, '15m', 160),
          fetchBestCandlesForPerp(sym, '1h', 180),
          fetchBestCandlesForPerp(sym, '4h', 140),
          fetchBestCandlesForPerp(sym, '1d', 100),
        ]);

        if (!mountedRef.current) return;

        if (uniRes.status === 'fulfilled') {
          setAllPerps(uniRes.value.allUsdtPerps);
          setTicker24(uniRes.value.coins.find((c) => c.symbol === sym) || null);
        }

        const nextCandles: Partial<Record<BreakoutTimeframe, Candle[]>> = {};
        if (k5Res.status === 'fulfilled') nextCandles['5m'] = k5Res.value.candles;
        if (k15Res.status === 'fulfilled') nextCandles['15m'] = k15Res.value.candles;
        if (k1hRes.status === 'fulfilled') {
          nextCandles['1h'] = k1hRes.value.candles;
          setCandleMarket(k1hRes.value.market);
        }
        if (k4hRes.status === 'fulfilled') nextCandles['4h'] = k4hRes.value.candles;
        if (k1dRes.status === 'fulfilled') nextCandles['1d'] = k1dRes.value.candles;
        setCandlesMap(nextCandles);

        if (derivRes.status === 'fulfilled' && derivRes.value.markPrice > 0) {
          setDeriv(derivRes.value);
        } else {
          // Synthesize minimal derivatives container from live candles if only spot exists
          const fallbackC = nextCandles['1h'] || nextCandles['4h'] || nextCandles['15m'] || [];
          const px = fallbackC.length ? fallbackC[fallbackC.length - 1].c : 0;
          if (!(px > 0)) {
            throw new Error(`No live futures or spot data available for ${sym}`);
          }
          setDeriv({
            symbol: sym,
            markPrice: px,
            indexPrice: px,
            basisPct: 0,
            fundingRate: 0,
            annualizedFundingPct: 0,
            nextFundingTime: Date.now() + 3600000,
            openInterestUsd: 0,
            openInterestQty: 0,
            oiChange1hPct: null,
            oiChange4hPct: null,
            oiChange24hPct: null,
            oiHistory: [],
            globalLsSeries: [],
            topPosLsSeries: [],
            topAccLsSeries: [],
            takerSeries: [],
            orderBookBids: [],
            orderBookAsks: [],
            fetchedAt: Date.now(),
          });
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : `Failed analyzing ${sym}`);
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadAllForSymbol(symbol, refreshTick > 0);
  }, [symbol, refreshTick, loadAllForSymbol]);

  useEffect(() => {
    setAiResearch(getCachedAiCryptoResearch(symbol));
    setAiError(null);
  }, [symbol]);

  const activeCandles = useMemo(() => {
    return candlesMap[tf] || candlesMap['1h'] || candlesMap['4h'] || candlesMap['15m'] || [];
  }, [candlesMap, tf]);

  // Chart technical analysis for active timeframe
  const chartTech = useMemo(() => {
    if (activeCandles.length < 30) return null;
    const res = analyze(activeCandles);
    const ev = evaluate(activeCandles, res);
    const extra = computeExtraStats(activeCandles);
    const smc = smcAnalyze(activeCandles, res);
    const ind = indicators(activeCandles, res);
    const priceInd = priceIndicators(activeCandles, res);
    const majorLevels = analyzeMajorVolatilityLevels(activeCandles, res, extra, smc);
    return { res, ev, extra, smc, ind, priceInd, majorLevels };
  }, [activeCandles]);

  // Multi-timeframe bias matrix
  const mtfBiasRows = useMemo(() => {
    return MTF_TFS.map((t) => {
      const bars = candlesMap[t];
      if (!bars || bars.length < 30) return { tf: t, comp: null, verdict: 'Loading' };
      const r = analyze(bars);
      const e = evaluate(bars, r);
      return { tf: t, comp: e.comp, verdict: e.verdict };
    });
  }, [candlesMap]);

  // Breakout scanner setups + chart setup fallback
  const { activeSetups, primaryChartSetup } = useMemo(() => {
    const asset = assetOf(symbol);
    const lotSize = activeBroker?.defaultLotSize || 0.01;
    const maxRiskUsd = activeBroker?.defaultSlCapUsd || 3;

    const setups =
      activeCandles.length >= 35
        ? buildBreakoutSetupFromCandles(asset, tf, activeCandles, {
            lotSize,
            maxRiskUsd,
            broker: activeBroker,
          })
        : [];

    if (setups.length > 0) {
      return { activeSetups: setups, primaryChartSetup: setups[0] };
    }

    // Build fallback BreakoutSetup so BreakoutLiveChart can always display live price & structural levels
    if (activeCandles.length >= 25 && chartTech?.majorLevels) {
      const lastBar = activeCandles[activeCandles.length - 1];
      const atr = Math.max(lastBar.c * 0.005, chartTech.majorLevels.atr14 || lastBar.c * 0.01);
      const firstLevel = chartTech.majorLevels.levels[0];
      const side: 'LONG' | 'SHORT' = chartTech.ev.comp >= 0 ? 'LONG' : 'SHORT';
      const lvPrice =
        firstLevel?.price || (side === 'LONG' ? lastBar.c + atr * 0.8 : lastBar.c - atr * 0.8);
      const slPrice = side === 'LONG' ? lvPrice - atr * 1.1 : lvPrice + atr * 1.1;
      const t1 = side === 'LONG' ? lvPrice + atr * 1.8 : lvPrice - atr * 1.8;
      const t2 = side === 'LONG' ? lvPrice + atr * 3.2 : lvPrice - atr * 3.2;
      const t3 = side === 'LONG' ? lvPrice + atr * 4.8 : lvPrice - atr * 4.8;
      const distancePct = Number((((lastBar.c - lvPrice) / lvPrice) * 100).toFixed(2));
      const notionalUsd = Number((lvPrice * lotSize).toFixed(2));

      const synthetic: BreakoutSetup = recalculateSetupRisk(
        {
          id: `${symbol}-${tf}-struct`,
          symbol,
          label: asset.l || symbol.replace(/USDT$/, ''),
          name: asset.n || symbol,
          category: asset.cat || 'crypto',
          core: Boolean(asset.core),
          market: candleMarket,
          tf,
          side,
          status: 'NEAR BREAKOUT',
          currentPrice: lastBar.c,
          levelPrice: lvPrice,
          levelTouches: firstLevel?.touches || 2,
          levelAgeBars: 24,
          distancePct,
          absDistancePct: Math.abs(distancePct),
          atr14: atr,
          rvol: 1,
          volRamp: 1,
          volumeConfirmation: 'BUILDING',
          candleConvictionPct: 55,
          obvRising: side === 'LONG',
          entryPrice: lvPrice,
          entryZone: [lvPrice * 0.999, lvPrice * 1.001],
          structuralSlPrice: slPrice,
          structuralRiskUsd: 3,
          stopLoss: slPrice,
          appliedRiskUsd: 3,
          slMode: 'CAPPED',
          target1: t1,
          target2: t2,
          target3: t3,
          expectedReturnT1Usd: 4,
          expectedReturnT2Usd: 7,
          expectedReturnT3Usd: 10,
          riskRewardT1: 1.5,
          riskRewardT2: 2.5,
          lotSize,
          notionalUsd,
          score: Math.max(40, Math.min(85, 50 + Math.abs(chartTech.ev.comp) / 2)),
          detectedAt: Date.now(),
          breakoutBarTime: lastBar.t,
          touchBarTimes: [],
          note: `Structural ${side === 'LONG' ? 'resistance' : 'support'} reference derived from volatility & volume profile.`,
        },
        lotSize,
        maxRiskUsd,
        activeBroker
      );
      return { activeSetups: setups, primaryChartSetup: synthetic };
    }

    return { activeSetups: setups, primaryChartSetup: null };
  }, [symbol, tf, activeCandles, activeBroker, candleMarket, chartTech]);

  // Deep derivatives + liquidation + 7-factor prediction
  const prediction: CoinMovementPrediction | null = useMemo(() => {
    if (!deriv || deriv.markPrice <= 0) return null;
    const c15 = candlesMap['15m'] || [];
    const c1h = candlesMap['1h'] || activeCandles;
    const c4h = candlesMap['4h'] || [];
    const c1d = candlesMap['1d'] || [];
    if (c1h.length < 20 && c4h.length < 20) return null;
    return buildDeepCoinPredictionAndLiquidations({
      symbol,
      deriv,
      ticker24,
      candles15m: c15,
      candles1h: c1h,
      candles4h: c4h,
      candles1d: c1d,
    });
  }, [symbol, deriv, ticker24, candlesMap, activeCandles]);

  // Initialize simulator target price when prediction loads
  useEffect(() => {
    if (prediction?.markPrice && prediction.markPrice > 0) {
      const target = prediction.markPrice * (1 + simSliderPct / 100);
      setSimTargetPriceInput(
        target >= 1000 ? target.toFixed(1) : target >= 10 ? target.toFixed(2) : target.toFixed(4)
      );
    }
  }, [prediction?.symbol, prediction?.markPrice, simSliderPct]);

  // Compute target price cascade simulation
  const simResult = useMemo(() => {
    if (!prediction || !deriv) return null;
    const parsed = Number(simTargetPriceInput);
    const targetP =
      Number.isFinite(parsed) && parsed > 0
        ? parsed
        : prediction.markPrice * (1 + simSliderPct / 100);
    return simulateTargetPriceLiquidation({
      targetPrice: targetP,
      prediction,
      deriv,
    });
  }, [prediction, deriv, simTargetPriceInput, simSliderPct]);

  // Selected Major Level 0.01L Virtual Trade Plan
  const activeMajorLevel = useMemo(() => {
    const levels = chartTech?.majorLevels?.levels || [];
    if (!levels.length) return null;
    return levels.find((l) => l.id === selectedLevelId) || levels[0];
  }, [chartTech?.majorLevels?.levels, selectedLevelId]);

  const activeLevelPlan = useMemo(() => {
    if (!activeMajorLevel || !chartTech?.majorLevels) return null;
    return buildLevelVirtualTradePlan({
      sym: symbol,
      src: 'bn',
      level: activeMajorLevel,
      majorLevels: chartTech.majorLevels,
      extraStats: chartTech.extra,
      broker: activeBroker,
    });
  }, [symbol, activeMajorLevel, chartTech?.majorLevels, chartTech?.extra, activeBroker]);

  // Lookup map matching MajorLevelBreakdown price -> Chart MajorLevel plan
  const chartLevelByPrice = useMemo(() => {
    const map = new Map<number, { plan: ReturnType<typeof buildLevelVirtualTradePlan>; breakoutProbPct: number; id: string }>();
    const ml = chartTech?.majorLevels;
    if (!ml) return map;
    for (const lv of ml.levels) {
      map.set(Math.round(lv.price * 100), {
        plan: buildLevelVirtualTradePlan({
          sym: symbol,
          src: 'bn',
          level: lv,
          majorLevels: ml,
          extraStats: chartTech?.extra,
          broker: activeBroker,
        }),
        breakoutProbPct: lv.breakoutProbPct,
        id: lv.id,
      });
    }
    return map;
  }, [chartTech?.majorLevels, chartTech?.extra, symbol, activeBroker]);

  const jumpToPriceAndLevel = useCallback(
    (price: number, levelId?: string) => {
      if (levelId) setSelectedLevelId(levelId);
      if (!prediction?.markPrice || price <= 0) return;
      const pct = ((price - prediction.markPrice) / prediction.markPrice) * 100;
      setSimSliderPct(Number(pct.toFixed(2)));
      setSimTargetPriceInput(
        price >= 1000 ? price.toFixed(1) : price >= 10 ? price.toFixed(2) : price.toFixed(4)
      );
    },
    [prediction?.markPrice]
  );

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let s = customSymInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!s) return;
    if (!s.endsWith('USDT')) s = `${s}USDT`;
    onChangeSymbol(s);
    setCustomSymInput('');
  };

  // Top 12 recent scored chart patterns
  const recentPatterns = useMemo(() => {
    if (!chartTech?.res?.patterns) return [];
    return [...chartTech.res.patterns].sort((a, b) => b.i - a.i).slice(0, 12);
  }, [chartTech?.res?.patterns]);

  // OI Sparkline
  const oiSparkline = useMemo(() => {
    const pts = deriv?.oiHistory || [];
    if (pts.length < 2) return null;
    const vals = pts.map((p) => p.oiUsd);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = Math.max(1, max - min);
    const w = 280;
    const h = 44;
    const coords = pts.map((p, idx) => {
      const x = (idx / (pts.length - 1)) * w;
      const y = h - 4 - ((p.oiUsd - min) / span) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const up = vals[vals.length - 1] >= vals[0];
    return {
      points: coords.join(' '),
      area: `0,${h} ${coords.join(' ')} ${w},${h}`,
      up,
    };
  }, [deriv?.oiHistory]);

  const latestTopLong =
    deriv?.topPosLsSeries[deriv.topPosLsSeries.length - 1]?.longPct ??
    ticker24?.topTraderLongPct ??
    null;
  const latestGlobalLong =
    deriv?.globalLsSeries[deriv.globalLsSeries.length - 1]?.longPct ??
    ticker24?.globalLongPct ??
    null;
  const latestTakerRatio =
    deriv?.takerSeries[deriv.takerSeries.length - 1]?.buySellRatio ??
    ticker24?.takerBuySellRatio ??
    null;

  const assetMeta = assetOf(symbol);
  const currentMark = deriv?.markPrice || ticker24?.markPrice || activeCandles[activeCandles.length - 1]?.c || 0;

  const runAiSearch = useCallback(
    async (force = false) => {
      if (Date.now() < aiCooldownUntil) {
        const waitSec = Math.ceil((aiCooldownUntil - Date.now()) / 1000);
        const msg = `AI Search cooldown active (${waitSec}s remaining). Please wait before retrying.`;
        setAiError(msg);
        onToast?.(msg);
        return;
      }

      setAiLoading(true);
      setAiError(null);
      try {
        const ctx = buildQuantContextFromIndividual({
          symbol,
          displayName: assetMeta.n || symbol,
          markPrice: currentMark,
          change24hPct: ticker24?.priceChange24hPct,
          deriv,
          prediction,
          mtfRows: mtfBiasRows,
          takerRatio: latestTakerRatio,
        });
        const res = await fetchAiCryptoWebResearch(symbol, ctx, force);
        if (!mountedRef.current) return;
        setAiResearch(res);
      } catch (err) {
        if (!mountedRef.current) return;
        let msg = err instanceof Error ? err.message : `AI web search failed for ${symbol}`;
        if (err instanceof AiResearchRequestError && err.retryAfterSec) {
          setAiCooldownUntil(Date.now() + err.retryAfterSec * 1000);
        }
        if (/GEMINI_API_KEY/i.test(msg)) {
          msg = `${msg} Configure GEMINI_API_KEY in Settings > Secrets.`;
        }
        setAiError(msg);
      } finally {
        if (mountedRef.current) setAiLoading(false);
      }
    },
    [
      aiCooldownUntil,
      symbol,
      assetMeta.n,
      currentMark,
      ticker24?.priceChange24hPct,
      deriv,
      prediction,
      mtfBiasRows,
      latestTakerRatio,
      onToast,
    ]
  );

  const simulateAiCase = (ac: AiRefinedCase) => {
    if (!onSimulateSymbol) return;
    onSimulateSymbol(buildAiCaseSimPrefill(symbol, currentMark, ac));
  };

  return (
    <div className="max-w-[1440px] mx-auto p-3 sm:p-5 space-y-5 text-xs">
      {/* Command Bar & Prime Focus Switcher */}
      <div className="td-card p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {onBackToDashboard && (
              <button
                type="button"
                onClick={onBackToDashboard}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Consolidated Desk</span>
              </button>
            )}
            <div>
              <h1 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <span className="font-mono">{symbol}</span>
                {assetMeta.n && (
                  <span className="font-normal text-slate-500 dark:text-slate-400">
                    · {assetMeta.n}
                  </span>
                )}
              </h1>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                <span>Individual Deep Analysis</span>
                <span aria-hidden="true">·</span>
                <span>Chart Patterns + Breakout Scanner + OI &amp; Liquidations</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Timeframe Segmented Selector */}
            <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {ANALYSIS_TFS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTf(t)}
                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    tf === t
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void runAiSearch(Boolean(aiResearch))}
              disabled={aiLoading || loading}
              className="px-3 py-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Globe className={`w-3.5 h-3.5 ${aiLoading ? 'animate-spin' : ''}`} />
              <span>{aiLoading ? 'Searching Web…' : aiResearch ? 'Refresh AI Search' : 'AI Web Search'}</span>
            </button>

            <button
              type="button"
              onClick={() => setRefreshTick((x) => x + 1)}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => onSelectSymbolForChart(symbol, 'bn', tf, candleMarket)}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LineChart className="w-3.5 h-3.5" />
              <span>Full Chart</span>
            </button>

            {onSimulateSymbol && primaryChartSetup && (
              <button
                type="button"
                onClick={() =>
                  onSimulateSymbol({
                    sym: symbol,
                    src: 'bn',
                    side: primaryChartSetup.side,
                    entryPrice: primaryChartSetup.entryPrice,
                    stopLoss: primaryChartSetup.stopLoss,
                    takeProfit: primaryChartSetup.target1,
                    mode: 'levels',
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Simulate</span>
              </button>
            )}
          </div>
        </div>

        {/* Prime Focus 6 Quick Switcher + Custom Perp Input */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
              Prime Focus 6:
            </span>
            {PRIME_FOCUS_COINS.map((pSym) => {
              const active = pSym === symbol;
              const meta = PRIME_COIN_META[pSym];
              return (
                <button
                  key={pSym}
                  type="button"
                  onClick={() => onChangeSymbol(pSym)}
                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  {meta ? `${meta.ticker} · ${meta.name}` : pSym}
                </button>
              );
            })}
          </div>

          <form onSubmit={handleCustomSubmit} className="flex items-center gap-1.5">
            <input
              type="text"
              list="indiv-perp-list"
              value={customSymInput}
              onChange={(e) => setCustomSymInput(e.target.value)}
              placeholder="Switch coin (e.g. BNB)…"
              className="w-40 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-mono text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <datalist id="indiv-perp-list">
              {allPerps.slice(0, 120).map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <button
              type="submit"
              className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              Go
            </button>
          </form>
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
            onClick={() => setRefreshTick((x) => x + 1)}
            className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Executive Verdict & Live Telemetry Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums">
        <div className="td-card p-3 space-y-0.5">
          <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
            Live Price (24h)
          </div>
          <div className="text-base font-bold text-slate-900 dark:text-slate-100">
            {currentMark > 0 ? fmtCoinPrice(currentMark) : '—'}
          </div>
          <div
            className={`text-[11px] font-semibold ${
              (ticker24?.priceChange24hPct ?? 0) >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {ticker24 ? fmtSignedPct(ticker24.priceChange24hPct) : 'Futures / Perp'}
          </div>
        </div>

        <div className="td-card p-3 space-y-0.5">
          <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
            Prediction Model ({prediction?.confidencePct ?? '—'}%)
          </div>
          <div
            className={`text-sm font-bold ${
              prediction?.overallBias.includes('BULLISH')
                ? 'text-emerald-600 dark:text-emerald-400'
                : prediction?.overallBias.includes('BEARISH')
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {prediction?.overallBias || (loading ? 'Scoring…' : '—')}
          </div>
          <div className="text-[11px] text-slate-500">
            Score: {prediction ? `${prediction.compositeScore >= 0 ? '+' : ''}${prediction.compositeScore}/100` : '—'}
          </div>
        </div>

        <div className="td-card p-3 space-y-0.5">
          <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
            Chart Technical ({tf})
          </div>
          <div
            className={`text-sm font-bold ${
              (chartTech?.ev.comp ?? 0) >= 20
                ? 'text-emerald-600 dark:text-emerald-400'
                : (chartTech?.ev.comp ?? 0) <= -20
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-800 dark:text-slate-200'
            }`}
          >
            {chartTech ? `${chartTech.ev.verdict} (${sgn(chartTech.ev.comp)})` : '—'}
          </div>
          <div className="text-[11px] text-slate-500">
            {chartTech ? `RSI ${Math.round(chartTech.ev.rsi)} · ${prediction?.squeeze1h?.regime || 'Normal'}` : '—'}
          </div>
        </div>

        <div className="td-card p-3 space-y-0.5">
          <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
            Live OI &amp; Margin Pool
          </div>
          <div className="text-base font-bold text-slate-900 dark:text-slate-100">
            {deriv && deriv.openInterestUsd > 0 ? fmtUsd(deriv.openInterestUsd) : 'No OI feed'}
          </div>
          <div className="text-[11px] text-amber-600 dark:text-amber-400">
            {prediction && deriv && deriv.openInterestUsd > 0
              ? `Margin ${fmtUsd(prediction.estimatedTotalMarginUsd)} · ~${prediction.estimatedAvgLeverage}x`
              : 'Candles active'}
          </div>
        </div>

        <div className="td-card p-3 space-y-0.5">
          <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
            Funding &amp; Basis
          </div>
          <div
            className={`text-base font-bold ${
              (deriv?.fundingRate ?? 0) * 100 >= 0.025
                ? 'text-amber-600 dark:text-amber-400'
                : (deriv?.fundingRate ?? 0) < 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {deriv ? fmtSignedPct(deriv.fundingRate * 100, 4) : '—'}
          </div>
          <div className="text-[11px] text-slate-500">
            {deriv ? `${formatCountdown(deriv.nextFundingTime)} · Basis ${fmtSignedPct(deriv.basisPct, 3)}` : '—'}
          </div>
        </div>

        <div className="td-card p-3 space-y-0.5">
          <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
            Primary Liq Magnet
          </div>
          <div className="text-base font-bold text-blue-600 dark:text-blue-400">
            {prediction ? fmtCoinPrice(prediction.primaryMagnetPrice) : '—'}
          </div>
          <div className="text-[11px] text-slate-500 truncate">
            {prediction ? `↑${fmtUsd(prediction.shortLiqNear4PctUsd)} / ↓${fmtUsd(prediction.longLiqNear4PctUsd)}` : '—'}
          </div>
        </div>
      </div>

      {/* Live Candlestick Chart + Merged Breakout Plan & MTF Bias Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 min-w-0">
          {primaryChartSetup ? (
            <BreakoutLiveChart
              key={`${symbol}-${tf}-${primaryChartSetup.id}`}
              setup={primaryChartSetup}
              theme={theme}
              maxRiskUsd={activeBroker?.defaultSlCapUsd || 3}
              broker={activeBroker}
              showHistoricalBreakouts={showHistBreakouts}
              onToggleHistoricalBreakouts={setShowHistBreakouts}
              showWinRate={showWinRate}
              onToggleWinRate={setShowWinRate}
              onVolatilityAlert={(m) => onToast?.(m)}
              onOpenMainChart={(s, t, m) => onSelectSymbolForChart(s, 'bn', t, m)}
            />
          ) : (
            <div className="td-card p-10 text-center text-slate-400 font-mono">
              {loading ? `Loading live ${tf} candles & breakout levels for ${symbol}…` : 'Chart unavailable.'}
            </div>
          )}
        </div>

        {/* Right Column: Multi-Timeframe Matrix + Active Scanner & 0.01L Setup */}
        <div className="lg:col-span-4 space-y-4">
          {/* MTF Technical Bias Matrix */}
          <div className="td-card p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Multi-Timeframe Chart Bias
              </h2>
              <span className="font-mono text-[10px] text-slate-400">Click TF to inspect</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {mtfBiasRows.map((row) => {
                const isCur = row.tf === tf;
                const cls =
                  row.comp == null
                    ? 'text-slate-400'
                    : row.comp >= 20
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : row.comp <= -20
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-700 dark:text-slate-200';
                return (
                  <button
                    key={row.tf}
                    type="button"
                    onClick={() => setTf(row.tf)}
                    className={`p-2 rounded-lg border text-center cursor-pointer transition-colors ${
                      isCur
                        ? 'border-blue-500 bg-blue-500/10'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
                    }`}
                  >
                    <div className="font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200">
                      {row.tf}
                    </div>
                    <div className={`font-mono text-xs font-bold tabular-nums ${cls}`}>
                      {row.comp != null ? sgn(row.comp) : '—'}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">{row.verdict}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scanner Detected Breakout / Near-Breakout Setups */}
          <div className="td-card p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Breakout Scanner &amp; 0.01L Risk ({tf})
              </h2>
              <span className="font-mono text-[10px] text-slate-400">
                {activeBroker?.name || 'Dana'} · ${activeBroker?.defaultSlCapUsd || 3} Cap
              </span>
            </div>

            {activeSetups.length > 0 ? (
              <div className="space-y-2">
                {activeSetups.map((st) => (
                  <div
                    key={st.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-1.5"
                  >
                    <div className="flex items-center justify-between font-mono text-xs">
                      <span
                        className={`font-bold ${
                          st.side === 'LONG'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {st.side} · {st.status}
                      </span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        Score {st.score} · {st.rvol.toFixed(1)}x RVOL
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      <div>Level: {fmtCoinPrice(st.levelPrice)}</div>
                      <div>SL: {fmtCoinPrice(st.stopLoss)} (-${st.appliedRiskUsd})</div>
                      <div>T1: {fmtCoinPrice(st.target1)} (+${st.expectedReturnT1Usd})</div>
                      <div>T2: {fmtCoinPrice(st.target2)} ({st.riskRewardT2}R)</div>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{st.note}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                No active level breakout signal on {tf} right now — inspect Major Levels below for pending breakout probabilities and liquidity targets.
              </p>
            )}
          </div>

          {/* Selected Major Level Virtual Trade Plan */}
          {activeLevelPlan && activeMajorLevel && (
            <div className="td-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Major Level 0.01L Execution Plan
                </h2>
                <span className="font-mono text-[11px] font-bold text-blue-600 dark:text-blue-400">
                  {activeMajorLevel.side === 'res' ? 'MAJOR R' : 'MAJOR S'} {fp(activeMajorLevel.price)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="p-2 rounded bg-emerald-500/10 border border-emerald-500/20">
                  <div className="text-[10px] font-sans text-slate-500">Above (LONG T1)</div>
                  <div className="font-bold text-emerald-600 dark:text-emerald-400">
                    {fp(activeLevelPlan.above.target1)} (+${activeLevelPlan.above.rewardT1Usd.toFixed(2)})
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {activeLevelPlan.above.rr1}R · SL -${activeLevelPlan.appliedRiskUsd.toFixed(2)}
                  </div>
                </div>
                <div className="p-2 rounded bg-rose-500/10 border border-rose-500/20">
                  <div className="text-[10px] font-sans text-slate-500">Below (SHORT T1)</div>
                  <div className="font-bold text-rose-600 dark:text-rose-400">
                    {fp(activeLevelPlan.below.target1)} (+${activeLevelPlan.below.rewardT1Usd.toFixed(2)})
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {activeLevelPlan.below.rr1}R · SL -${activeLevelPlan.appliedRiskUsd.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Live AI Google Search Catalyst, News Alignment & Synthesized Scenarios */}
      <section className="td-card p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Globe className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Live AI Web Search Catalyst &amp; Scenario Analysis</span>
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Combines real-time Google Search (ETF flows, macro, OPEC/Fed/gold news, whale alerts) with {symbol} derivatives positioning and technical levels
            </p>
          </div>
          <button
            type="button"
            onClick={() => void runAiSearch(Boolean(aiResearch))}
            disabled={aiLoading || loading}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[11px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Globe className={`w-3.5 h-3.5 ${aiLoading ? 'animate-spin' : ''}`} />
            <span>{aiLoading ? 'Searching Live Web…' : aiResearch ? 'Refresh AI Search' : 'Run AI Web Search'}</span>
          </button>
        </div>

        <AiWebSearchPanel
          symbol={symbol}
          research={aiResearch}
          loading={aiLoading}
          error={aiError}
          variant="wide"
          canSimulate={Boolean(onSimulateSymbol)}
          defaultChartTf={tf}
          onRunSearch={(force) => void runAiSearch(force)}
          onSimulateAiCase={simulateAiCase}
          onOpenChart={(chartTf) => onSelectSymbolForChart(symbol, 'bn', chartTf, candleMarket)}
        />
      </section>

      {/* 3-Horizon Future Movement Prediction & Scenarios */}
      {prediction && deriv && (
        <>
          <div className="td-card p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Compass className="w-4 h-4 text-blue-500" />
                  <span>Future Movement Prediction Horizons &amp; Flow Regime</span>
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {prediction.summaryHeadline}
                </p>
              </div>
              <span className="font-mono text-[11px] text-slate-500">
                Regime: {prediction.regime}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {prediction.horizons.map((hz) => {
                const isBull = hz.bias === 'BULLISH';
                const isBear = hz.bias === 'BEARISH';
                return (
                  <div
                    key={hz.horizon}
                    className={`p-3.5 rounded-xl border space-y-2 ${
                      isBull
                        ? 'border-emerald-500/30 bg-emerald-500/5'
                        : isBear
                          ? 'border-rose-500/30 bg-rose-500/5'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {hz.horizon}
                      </span>
                      <span
                        className={`font-mono text-[11px] font-bold ${
                          isBull
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isBear
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {hz.bias} · {hz.confidencePct}%
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between font-mono tabular-nums">
                      <div>
                        <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                          {fmtCoinPrice(hz.targetPrice)}
                        </span>{' '}
                        <span
                          className={`text-xs font-semibold ${
                            hz.targetMovePct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          ({fmtSignedPct(hz.targetMovePct)})
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500">
                        {fmtCoinPrice(hz.rangeLow)} – {fmtCoinPrice(hz.rangeHigh)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      {hz.thesis}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* Live OI Curve + Smart Money vs Retail + Aggressive Taker */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    24h Open Interest Curve
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    1h {fmtSignedPct(deriv.oiChange1hPct)} · 4h {fmtSignedPct(deriv.oiChange4hPct)} ·
                    24h {fmtSignedPct(deriv.oiChange24hPct)}
                  </span>
                </div>
                {oiSparkline ? (
                  <svg viewBox="0 0 280 44" className="w-full h-11 overflow-visible">
                    <polygon
                      points={oiSparkline.area}
                      fill={oiSparkline.up ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)'}
                    />
                    <polyline
                      fill="none"
                      stroke={oiSparkline.up ? '#10b981' : '#ef4444'}
                      strokeWidth="1.8"
                      points={oiSparkline.points}
                    />
                  </svg>
                ) : (
                  <div className="h-11 flex items-center justify-center text-[11px] text-slate-400">
                    OI curve unavailable for this contract
                  </div>
                )}
              </div>

              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Top Traders vs Global Crowd
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">Long / Short %</span>
                </div>
                <div className="space-y-1.5 font-mono text-[10px]">
                  <div>
                    <div className="flex justify-between mb-0.5">
                      <span>Top Positions</span>
                      <span>
                        {latestTopLong != null
                          ? `${latestTopLong.toFixed(1)}% L / ${(100 - latestTopLong).toFixed(1)}% S`
                          : 'N/A'}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-rose-500/70 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${latestTopLong ?? 50}%` }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between mb-0.5">
                      <span>Global Accounts</span>
                      <span>
                        {latestGlobalLong != null
                          ? `${latestGlobalLong.toFixed(1)}% L / ${(100 - latestGlobalLong).toFixed(1)}% S`
                          : 'N/A'}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-rose-500/70 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${latestGlobalLong ?? 50}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Taker Market-Order Flow
                  </span>
                  <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                    {latestTakerRatio != null ? `${latestTakerRatio.toFixed(2)}x B/S` : 'N/A'}
                  </span>
                </div>
                {deriv.takerSeries.length > 0 ? (
                  <div className="flex items-end gap-1 h-10 pt-1">
                    {deriv.takerSeries.slice(-10).map((t) => {
                      const pctH = Math.min(100, Math.max(18, Math.round(t.buySellRatio * 45)));
                      return (
                        <div
                          key={t.timestamp}
                          title={`Buy/Sell Ratio: ${t.buySellRatio.toFixed(2)}`}
                          className={`flex-1 rounded-t ${
                            t.buySellRatio >= 1 ? 'bg-emerald-500/80' : 'bg-rose-500/80'
                          }`}
                          style={{ height: `${pctH}%` }}
                        />
                      );
                    })}
                  </div>
                ) : (
                  <div className="h-10 flex items-center justify-center text-[11px] text-slate-400">
                    Taker flow series unavailable for this venue
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 7-Factor Quantitative Breakdown + Bullish & Bearish Scenarios */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8 td-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Target className="w-4 h-4 text-blue-500" />
                  <span>7-Factor Movement Prediction Model</span>
                </h3>
                <span className="font-mono text-[11px] text-slate-400">
                  Composite {prediction.compositeScore >= 0 ? '+' : ''}
                  {prediction.compositeScore}/100
                </span>
              </div>

              <div className="space-y-2">
                {prediction.factors.map((f) => {
                  const barPct = Math.min(50, Math.round(Math.abs(f.score) / 2));
                  return (
                    <div
                      key={f.id}
                      className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/40 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {f.name}{' '}
                          <span className="font-mono text-[10px] text-slate-400 font-normal">
                            ({f.weightPct}% wt)
                          </span>
                        </span>
                        <span className="font-mono text-[11px]">
                          <span className="text-slate-500 mr-2">{f.metricValue}</span>
                          <strong
                            className={
                              f.signal === 'BULLISH'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : f.signal === 'BEARISH'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500'
                            }
                          >
                            {f.score >= 0 ? '+' : ''}
                            {f.score}
                          </strong>
                        </span>
                      </div>
                      <div className="relative h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-400/70 z-10" />
                        <div
                          className={`absolute top-0 bottom-0 ${
                            f.score >= 0 ? 'bg-emerald-500' : 'bg-rose-500'
                          }`}
                          style={{
                            left: f.score >= 0 ? '50%' : `${50 - barPct}%`,
                            width: `${barPct}%`,
                          }}
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {f.explanation}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-4 space-y-4">
              <div className="td-card p-4 border-emerald-500/30 space-y-2">
                <div className="font-bold text-sm text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4" />
                  <span>Bullish Breakout Plan</span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  {prediction.bullScenario.trigger}
                </p>
                <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                  <div className="p-2 rounded bg-emerald-500/10">
                    <span className="text-[10px] font-sans text-slate-500 block">Targets</span>
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {fmtCoinPrice(prediction.bullScenario.targets[0])} →{' '}
                      {fmtCoinPrice(prediction.bullScenario.targets[1])}
                    </strong>
                  </div>
                  <div className="p-2 rounded bg-slate-100 dark:bg-slate-900">
                    <span className="text-[10px] font-sans text-slate-500 block">Invalidation</span>
                    <strong className="text-rose-600 dark:text-rose-400">
                      {fmtCoinPrice(prediction.bullScenario.invalidation)}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="td-card p-4 border-rose-500/30 space-y-2">
                <div className="font-bold text-sm text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                  <TrendingDown className="w-4 h-4" />
                  <span>Bearish Flush Plan</span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  {prediction.bearScenario.trigger}
                </p>
                <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                  <div className="p-2 rounded bg-rose-500/10">
                    <span className="text-[10px] font-sans text-slate-500 block">Targets</span>
                    <strong className="text-rose-600 dark:text-rose-400">
                      {fmtCoinPrice(prediction.bearScenario.targets[0])} →{' '}
                      {fmtCoinPrice(prediction.bearScenario.targets[1])}
                    </strong>
                  </div>
                  <div className="p-2 rounded bg-slate-100 dark:bg-slate-900">
                    <span className="text-[10px] font-sans text-slate-500 block">Invalidation</span>
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {fmtCoinPrice(prediction.bearScenario.invalidation)}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Merged Major Levels Table: Open Position + Margin + Orderbook Walls + 0.01L Breakout Odds */}
          <div className="td-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Crosshair className="w-4 h-4 text-amber-500" />
                  <span>
                    Major Levels — Open Position, Margin Deployed, Orderbook Walls &amp; Breakout Odds
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Click any level to load both the Target Price Cascade Simulator and 0.01L Execution Plan.
                </p>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                Mark: {fmtCoinPrice(prediction.markPrice)}
              </span>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left border-collapse min-w-[960px]">
                <thead className="bg-slate-50 dark:bg-slate-900 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-3">Major Level</th>
                    <th className="py-2 px-3 text-right">Price (Dist)</th>
                    <th className="py-2 px-3 text-center">Liq Side</th>
                    <th className="py-2 px-3 text-right">Open Position</th>
                    <th className="py-2 px-3 text-right">Margin · Lev</th>
                    <th className="py-2 px-3 text-right">Book Wall</th>
                    <th className="py-2 px-3 text-right">Cumul. Liq</th>
                    <th className="py-2 px-3 text-right">Breakout Odds</th>
                    <th className="py-2 px-3 text-right">Cascade Risk</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono text-[11px] tabular-nums">
                  {prediction.majorLevels.map((lv) => {
                    const isLongLiq = lv.side === 'LONG_LIQ';
                    const matched = chartLevelByPrice.get(Math.round(lv.price * 100));
                    return (
                      <tr
                        key={`${lv.levelId}-${lv.price}`}
                        onClick={() => jumpToPriceAndLevel(lv.price, matched?.id)}
                        className="cursor-pointer hover:bg-amber-500/5 transition-colors"
                      >
                        <td className="py-2 px-3 font-sans">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {lv.label}
                          </div>
                          <div className="text-[10px] text-slate-400">{lv.levelType}</div>
                        </td>
                        <td className="py-2 px-3 text-right">
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {fmtCoinPrice(lv.price)}
                          </div>
                          <div className={lv.distPct >= 0 ? 'text-emerald-500 text-[10px]' : 'text-rose-500 text-[10px]'}>
                            {fmtSignedPct(lv.distPct)}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-center">
                          <span
                            className={`text-[10px] font-bold ${
                              isLongLiq
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {isLongLiq ? 'LONG LIQ ↓' : 'SHORT LIQ ↑'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-slate-900 dark:text-slate-100">
                          {fmtUsd(lv.openPositionUsd)}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <span>{fmtUsd(lv.marginUsd)}</span>{' '}
                          <span className="text-[10px] text-amber-600 dark:text-amber-400">
                            ({lv.effectiveLeverage}x)
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-300">
                          {lv.bookWallUsd > 0 ? fmtUsd(lv.bookWallUsd) : 'Thin'}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <div className="font-bold text-blue-600 dark:text-blue-400">
                            {fmtUsd(lv.cumLiqToReachUsd)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Margin: {fmtUsd(lv.cumMarginToReachUsd)}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-slate-800 dark:text-slate-200">
                          {matched ? `${matched.breakoutProbPct}%` : `${lv.breakoutProbPct}%`}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <span
                            className={`font-bold text-[10px] ${
                              lv.cascadeRisk === 'EXTREME' || lv.cascadeRisk === 'HIGH'
                                ? 'text-rose-600 dark:text-rose-400'
                                : lv.cascadeRisk === 'MODERATE'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {lv.cascadeRisk}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Liquidation Cluster Ladder + Target Price Range Simulator */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 td-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Flame className="w-4 h-4 text-rose-500" />
                  <span>Liquidation Cluster Ladder (-10% to +10%)</span>
                </h3>
                <span className="font-mono text-[10px] text-slate-400">
                  Click bucket to simulate
                </span>
              </div>

              <div className="space-y-1 max-h-[380px] overflow-y-auto pr-1">
                {[...prediction.liqBands]
                  .sort((a, b) => b.midPrice - a.midPrice)
                  .map((b, idx, arr) => {
                    const isLongLiq = b.side === 'LONG_LIQ';
                    const prev = idx > 0 ? arr[idx - 1] : null;
                    const showDivider = prev && prev.side === 'SHORT_LIQ' && isLongLiq;
                    const widthPct = Math.max(6, Math.round(b.intensity01 * 100));

                    return (
                      <React.Fragment key={b.id}>
                        {showDivider && (
                          <div className="my-1.5 py-1 px-3 rounded bg-blue-600/15 border border-blue-500/40 flex items-center justify-between font-mono text-[11px] font-bold text-blue-600 dark:text-blue-400">
                            <span>CURRENT MARK PRICE</span>
                            <span>{fmtCoinPrice(prediction.markPrice)} (0.00%)</span>
                          </div>
                        )}
                        <div
                          onClick={() => jumpToPriceAndLevel(b.midPrice)}
                          className="flex items-center gap-2 text-[11px] font-mono cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/50 rounded px-1 py-0.5"
                        >
                          <span className="w-24 text-right font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                            {fmtCoinPrice(b.midPrice)}
                          </span>
                          <span
                            className={`w-14 text-right text-[10px] shrink-0 ${
                              isLongLiq ? 'text-rose-500' : 'text-emerald-500'
                            }`}
                          >
                            {fmtSignedPct(b.distPct, 1)}
                          </span>
                          <div className="flex-1 h-5 bg-slate-100 dark:bg-slate-800/80 rounded overflow-hidden relative flex items-center px-2">
                            <div
                              className={`absolute left-0 top-0 bottom-0 opacity-80 rounded-r ${
                                isLongLiq ? 'bg-rose-500' : 'bg-emerald-500'
                              }`}
                              style={{ width: `${widthPct}%` }}
                            />
                            <span className="relative z-10 text-[10px] font-bold text-slate-900 dark:text-white truncate">
                              {fmtUsd(b.openInterestAtRiskUsd)} OI · Margin{' '}
                              {fmtUsd(b.marginAtRiskUsd)} · {b.avgLeverage}x
                              {b.sourceTag ? ` · ${b.sourceTag}` : ''}
                            </span>
                          </div>
                          <span className="w-16 text-right text-[10px] text-slate-400 shrink-0 hidden sm:inline">
                            Bk {fmtUsd(b.bookDepthUsd)}
                          </span>
                        </div>
                      </React.Fragment>
                    );
                  })}
              </div>
            </div>

            <div className="lg:col-span-5 td-card p-4 border-amber-500/30 bg-amber-500/5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-amber-500" />
                  <span>Target Price / Range Cascade Simulator</span>
                </h3>
                {simResult && (
                  <span className="font-mono text-[10px] font-bold text-amber-600 dark:text-amber-400">
                    {simResult.cascadeSeverity} CASCADE
                  </span>
                )}
              </div>

              <div className="grid grid-cols-4 gap-1.5 font-mono text-[11px]">
                {[-8, -5, -3, -1.5, 1.5, 3, 5, 8].map((pct) => {
                  const active = Math.abs(simSliderPct - pct) < 0.15;
                  return (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setSimSliderPct(pct)}
                      className={`py-1.5 rounded font-semibold cursor-pointer transition-colors ${
                        active
                          ? pct < 0
                            ? 'bg-rose-600 text-white'
                            : 'bg-emerald-600 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {pct > 0 ? `+${pct}%` : `${pct}%`}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-slate-500">Move from Mark Price</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtSignedPct(simResult?.movePct ?? simSliderPct)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.25}
                    value={simSliderPct}
                    onChange={(e) => setSimSliderPct(parseFloat(e.target.value))}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">
                    Target Shock Price (USD)
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={simTargetPriceInput}
                    onChange={(e) => setSimTargetPriceInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-mono text-sm font-bold text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {simResult && (
                <div className="space-y-2.5 pt-2 border-t border-amber-500/20">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    {simResult.direction === 'DUMP' ? (
                      <ArrowDownRight className="w-4 h-4 text-rose-500" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4 text-emerald-500" />
                    )}
                    <span>{simResult.sideLabel}</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] font-sans text-slate-500 block">
                        Positions Liquidated
                      </span>
                      <span
                        className={`text-base font-bold ${
                          simResult.direction === 'DUMP'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {fmtUsd(simResult.liquidatedNotionalUsd)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] font-sans text-slate-500 block">
                        Margin Wiped
                      </span>
                      <span className="text-base font-bold text-amber-600 dark:text-amber-400">
                        {fmtUsd(simResult.marginWipedUsd)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] font-sans text-slate-500 block">
                        % of Total OI
                      </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {simResult.pctOfTotalOi.toFixed(2)}%
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] font-sans text-slate-500 block">
                        Book Cushion · Ratio
                      </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {fmtUsd(simResult.orderBookCushionUsd)} · {simResult.cascadeRatio}x
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Quantitative Price Forecast Cone (from Chart Page Analysis) */}
      {chartTech && activeCandles.length >= 25 && (
        <PriceForecastPanel
          sym={symbol}
          tf={tf}
          candles={activeCandles}
          res={chartTech.res}
          ev={chartTech.ev}
          ind={chartTech.ind}
          priceInd={chartTech.priceInd}
          smc={chartTech.smc}
          extraStats={chartTech.extra}
          majorLevels={chartTech.majorLevels}
        />
      )}

      {/* SMC Market Structure & Recent Chart Candlestick Patterns */}
      {chartTech && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 td-card p-4 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-blue-500" />
              <span>SMC &amp; Volume Profile ({tf})</span>
            </h3>
            <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span className="font-sans text-slate-500">SMC Trend Bias</span>
                <span
                  className={
                    chartTech.smc.trend > 0
                      ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                      : chartTech.smc.trend < 0
                        ? 'text-rose-600 dark:text-rose-400 font-bold'
                        : 'text-slate-500'
                  }
                >
                  {chartTech.smc.trend > 0 ? 'Bullish' : chartTech.smc.trend < 0 ? 'Bearish' : 'Neutral'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span className="font-sans text-slate-500">Range Position</span>
                <span className="text-slate-800 dark:text-slate-200">
                  {Math.round(chartTech.smc.pos)}% ({chartTech.smc.pos <= 45 ? 'Discount' : chartTech.smc.pos >= 55 ? 'Premium' : 'Equilibrium'})
                </span>
              </div>
              {chartTech.extra && (
                <>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="font-sans text-slate-500">Volume POC</span>
                    <span className="font-bold text-amber-600 dark:text-amber-400">
                      {fp(chartTech.extra.pocP)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="font-sans text-slate-500">Value Area (VAL – VAH)</span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {fp(chartTech.extra.val)} – {fp(chartTech.extra.vah)}
                    </span>
                  </div>
                </>
              )}
              <div className="flex justify-between py-1">
                <span className="font-sans text-slate-500">Active FVGs / Order Blocks</span>
                <span className="text-slate-800 dark:text-slate-200">
                  {chartTech.smc.fvg.length} FVGs · {chartTech.smc.ob.length} OBs
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-8 td-card p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Recent Detected Chart Patterns ({tf})
              </h3>
              <span className="font-mono text-[10px] text-slate-400">
                {recentPatterns.length} latest signals
              </span>
            </div>
            <div className="overflow-x-auto max-h-56 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-900 text-[10px] uppercase text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-1.5 px-2">Time (IST)</th>
                    <th className="py-1.5 px-2">Pattern</th>
                    <th className="py-1.5 px-2">Bias</th>
                    <th className="py-1.5 px-2 text-right">Score</th>
                    <th className="py-1.5 px-2 text-right">Grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                  {recentPatterns.length > 0 ? (
                    recentPatterns.map((p, idx) => (
                      <tr key={`${p.name}-${p.i}-${idx}`}>
                        <td className="py-1.5 px-2 font-mono text-slate-500">
                          {activeCandles[p.i] ? fmtT(activeCandles[p.i].t) : '—'}
                        </td>
                        <td className="py-1.5 px-2 font-medium text-slate-800 dark:text-slate-100">
                          {p.name}
                        </td>
                        <td
                          className={`py-1.5 px-2 font-semibold ${
                            p.dir > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : p.dir < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-blue-500'
                          }`}
                        >
                          {p.dir > 0 ? '▲ Bullish' : p.dir < 0 ? '▼ Bearish' : '◆ Neutral'}
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono font-bold">{p.score}</td>
                        <td className="py-1.5 px-2 text-right text-slate-500">{grade(p.score)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400">
                        No strong chart patterns triggered on the latest bars.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
