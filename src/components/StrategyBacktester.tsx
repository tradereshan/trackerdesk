import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Compass,
  Download,
  ExternalLink,
  FlaskConical,
  Grid,
  Grid3X3,
  Layers,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { BrokerProfile, Candle, PageSheetTable, SimPrefillTarget, SymbolSource } from '../types';
import { loadKlines } from '../services/marketApi';
import { useAppData } from '../contexts/AppDataContext';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { fmtMoney, fmtSignedPct } from '../utils/format';
import {
  BACKTEST_SCALING_PRESETS,
  BACKTEST_STRATEGIES,
  BacktestConfig,
  BacktestDirection,
  BacktestResult,
  BacktestScalingPreset,
  BacktestStrategyGroup,
  BacktestStrategyId,
  GridFuturesBias,
  LAST_BACKTEST_STORAGE_KEY,
  LastBacktestSnapshot,
  OptimizeCell,
  OptimizeGridResult,
  defaultGridBoundsFromCandles,
  isGridStrategy,
  runAllStrategyComparison,
  runParameterGridOptimization,
  runStrategyBacktest,
} from '../utils/backtestEngine';
import { BROKERS_UPDATED_EVENT, readActiveBrokerId, readBrokerProfiles } from '../utils/brokerConfig';
import { downloadLocal, fmtT, fp, writeStorageJson } from '../utils/format';

export interface StrategyBacktesterProps {
  activeSym: string;
  activeSrc?: 'bn' | 'yf' | 'nse';
  activeMarket?: 'spot' | 'fut';
  activeTf?: string;
  initialStrategyId?: BacktestStrategyId | null;
  theme: 'slate' | 'paper';
  onSelectSymbol?: (sym: string, src: SymbolSource, explicitMkt?: 'spot' | 'fut') => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onOpenMonteCarlo?: (snapshot: LastBacktestSnapshot) => void;
  onToast?: (msg: string) => void;
}

const PRESET_SYMBOLS: { sym: string; label: string; mkt: 'auto' | 'yf' }[] = [
  { sym: 'BTCUSDT', label: 'BTC', mkt: 'auto' },
  { sym: 'SOLUSDT', label: 'SOL', mkt: 'auto' },
  { sym: 'XAUTUSDT', label: 'XAUT', mkt: 'auto' },
  { sym: 'CLUSDT', label: 'CRUDE', mkt: 'auto' },
  { sym: 'ZECUSDT', label: 'ZEC', mkt: 'auto' },
  { sym: 'ETHUSDT', label: 'ETH', mkt: 'auto' },
  { sym: '^NSEI', label: 'NIFTY 50', mkt: 'yf' },
  { sym: 'GC=F', label: 'GOLD FUT', mkt: 'yf' },
];

const TF_OPTIONS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
const BAR_OPTIONS = [250, 500, 1000, 1500] as const;

function inferInitialAsset(
  activeSym: string,
  activeSrc?: 'bn' | 'yf' | 'nse',
  _activeMarket?: 'spot' | 'fut'
): { sym: string; mkt: 'auto' | 'yf' } {
  if (!activeSym || activeSrc === 'nse') {
    return { sym: 'BTCUSDT', mkt: 'auto' };
  }
  if (activeSrc === 'yf') {
    return { sym: activeSym, mkt: 'yf' };
  }
  return { sym: activeSym, mkt: 'auto' };
}

export const StrategyBacktester: React.FC<StrategyBacktesterProps> = ({
  activeSym,
  activeSrc,
  activeMarket,
  activeTf,
  initialStrategyId,
  theme,
  onSelectSymbol,
  onSimulateSymbol,
  onOpenMonteCarlo,
  onToast,
}) => {
  const { addSimAlert } = useAppData();
  const initial = useMemo(
    () => inferInitialAsset(activeSym, activeSrc, activeMarket),
    [activeSym, activeSrc, activeMarket]
  );
  const normalizedActiveTf = useMemo(
    () => (activeTf && (TF_OPTIONS as readonly string[]).includes(activeTf) ? activeTf : '1h'),
    [activeTf]
  );

  // Market & data selection
  const [symbol, setSymbol] = useState<string>(initial.sym);
  const [customSymInput, setCustomSymInput] = useState<string>(initial.sym);
  const [market, setMarket] = useState<'auto' | 'yf'>(initial.mkt);
  const [tf, setTf] = useState<string>(normalizedActiveTf);
  const [barLimit, setBarLimit] = useState<number>(500);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedMeta, setLoadedMeta] = useState<{ sym: string; tf: string; mkt: string; count: number } | null>(null);

  // Strategy selection & config
  const [strategyGroupFilter, setStrategyGroupFilter] = useState<'all' | BacktestStrategyGroup>('all');
  const [strategySearch, setStrategySearch] = useState<string>('');
  const [strategyId, setStrategyId] = useState<BacktestStrategyId>(initialStrategyId || 'ema_cross');
  const [activeScalingPreset, setActiveScalingPreset] = useState<string>('balanced_multileg');
  const [initialCapital, setInitialCapital] = useState<string>('10000');
  const [positionSizePct, setPositionSizePct] = useState<string>('30');
  const [feeMode, setFeeMode] = useState<'exchange' | string>('exchange');
  const [feeBps, setFeeBps] = useState<string>('5');
  const [slippageBps, setSlippageBps] = useState<string>('2');
  const [direction, setDirection] = useState<BacktestDirection>('both');
  const [stopLossPct, setStopLossPct] = useState<string>('2.5');
  const [takeProfitPct, setTakeProfitPct] = useState<string>('5');

  // Pyramiding & Averaging (Scale-In) — both ON by default
  const [pyramidEnabled, setPyramidEnabled] = useState<boolean>(true);
  const [averageEnabled, setAverageEnabled] = useState<boolean>(true);
  const [maxEntries, setMaxEntries] = useState<string>('4');
  const [pyramidStepPct, setPyramidStepPct] = useState<string>('1.5');
  const [pyramidSizeMult, setPyramidSizeMult] = useState<string>('0.75');
  const [averageStepPct, setAverageStepPct] = useState<string>('2.0');
  const [averageSizeMult, setAverageSizeMult] = useState<string>('1.25');
  const [moveSlToBreakevenOnPyramid, setMoveSlToBreakevenOnPyramid] = useState<boolean>(true);

  // Classic indicator settings
  const [fastPeriod, setFastPeriod] = useState<string>('9');
  const [slowPeriod, setSlowPeriod] = useState<string>('21');
  const [useTrendFilter, setUseTrendFilter] = useState<boolean>(false);
  const [rsiPeriod, setRsiPeriod] = useState<string>('14');
  const [rsiOversold, setRsiOversold] = useState<string>('30');
  const [rsiOverbought, setRsiOverbought] = useState<string>('70');
  const [bbPeriod, setBbPeriod] = useState<string>('20');
  const [bbStdDev, setBbStdDev] = useState<string>('2');
  const [stPeriod, setStPeriod] = useState<string>('10');
  const [stMult, setStMult] = useState<string>('3');
  const [donchianEntry, setDonchianEntry] = useState<string>('20');
  const [donchianExit, setDonchianExit] = useState<string>('10');

  // Grid parameters
  const [gridCount, setGridCount] = useState<string>('14');
  const [gridLower, setGridLower] = useState<string>('');
  const [gridUpper, setGridUpper] = useState<string>('');
  const [gridBias, setGridBias] = useState<GridFuturesBias>('neutral');
  const [gridLeverage, setGridLeverage] = useState<string>('3');
  const [gridStopLossOutsidePct, setGridStopLossOutsidePct] = useState<string>('5');

  // ESP Grid (esp_grid) advanced parameters
  const [espSpacingUsd, setEspSpacingUsd] = useState<string>('50');
  const [espLotSize, setEspLotSize] = useState<string>('0.002');
  const [espLeverage, setEspLeverage] = useState<string>('150');
  const [espFeeCoverPts, setEspFeeCoverPts] = useState<string>('40');
  const [espMaxPyramid, setEspMaxPyramid] = useState<string>('25');
  const [espPyramidStepPts, setEspPyramidStepPts] = useState<string>('25');
  const [espAvgDipPts, setEspAvgDipPts] = useState<string>('5');
  const [espSingleTpPts, setEspSingleTpPts] = useState<string>('100');
  const [espPyramidNetTpPts, setEspPyramidNetTpPts] = useState<string>('60');
  const [espTrailDipPts, setEspTrailDipPts] = useState<string>('10');
  const [espMaxRiskPct, setEspMaxRiskPct] = useState<string>('0.95');
  const [espTrailFlatAnchor, setEspTrailFlatAnchor] = useState<boolean>(true);

  // Broker profiles for realistic fee/charge backtesting
  const [brokers, setBrokers] = useState<BrokerProfile[]>(() => readBrokerProfiles());
  const [activeBrokerId, setActiveBrokerId] = useState<string>(() => readActiveBrokerId());

  useEffect(() => {
    const syncBrokers = () => {
      setBrokers(readBrokerProfiles());
      setActiveBrokerId(readActiveBrokerId());
    };
    window.addEventListener(BROKERS_UPDATED_EVENT, syncBrokers);
    return () => window.removeEventListener(BROKERS_UPDATED_EVENT, syncBrokers);
  }, []);

  // Comparison, Optimizer, Hover Crosshair & trade log controls
  const [showCompare, setShowCompare] = useState<boolean>(false);
  const [showOptimizer, setShowOptimizer] = useState<boolean>(false);
  const [optMode, setOptMode] = useState<'strategy' | 'scaling'>('strategy');
  const [optMetric, setOptMetric] = useState<'netReturnPct' | 'profitFactor' | 'winRatePct'>('netReturnPct');
  const [selectedOptCell, setSelectedOptCell] = useState<OptimizeCell | null>(null);
  const [tradeFilter, setTradeFilter] = useState<'all' | 'wins' | 'losses'>('all');
  const [chartHoverIdx, setChartHoverIdx] = useState<number | null>(null);

  const equityCanvasRef = useRef<HTMLCanvasElement>(null);
  const priceCanvasRef = useRef<HTMLCanvasElement>(null);
  const fetchSeqRef = useRef<number>(0);

  useEffect(() => {
    if (initialStrategyId) {
      setStrategyId(initialStrategyId);
      setStrategyGroupFilter('all');
    }
  }, [initialStrategyId]);

  const fetchCandles = useCallback(
    async (targetSym: string, targetTf: string, targetLimit: number, targetMkt: 'auto' | 'yf') => {
      const cleanSym = targetSym.trim().toUpperCase();
      if (!cleanSym) return;
      const seq = ++fetchSeqRef.current;
      setLoading(true);
      setError(null);

      // Yahoo API does not serve 4h directly; map to 1h smoothly if selected on Yahoo
      const effectiveTf = targetMkt === 'yf' && targetTf === '4h' ? '1h' : targetTf;
      const effectiveLimit = targetMkt === 'yf' ? Math.min(500, targetLimit) : targetLimit;

      try {
        const data = await loadKlines(cleanSym, effectiveTf, effectiveLimit, targetMkt);
        if (seq !== fetchSeqRef.current) return;
        if (!data.length) {
          throw new Error(`No historical bars returned for ${cleanSym}.`);
        }
        setCandles(data);
        setLoadedMeta({
          sym: cleanSym,
          tf: effectiveTf,
          mkt: targetMkt,
          count: data.length,
        });
        const auto = defaultGridBoundsFromCandles(data, 8);
        setGridLower(String(auto.lower));
        setGridUpper(String(auto.upper));
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed to load market candles.');
      } finally {
        if (seq === fetchSeqRef.current) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void fetchCandles(symbol, tf, barLimit, market);
  }, [symbol, tf, barLimit, market, fetchCandles]);

  const selectedBroker = useMemo(() => {
    if (feeMode === 'exchange') return null;
    return brokers.find((b) => b.id === feeMode) || brokers.find((b) => b.id === activeBrokerId) || null;
  }, [feeMode, brokers, activeBrokerId]);

  const config = useMemo<BacktestConfig>(() => {
    return {
      strategyId,
      initialCapital: Math.max(100, Number(initialCapital) || 10000),
      positionSizePct: Math.min(100, Math.max(5, Number(positionSizePct) || 30)),
      feeBps: Math.max(0, Number(feeBps) || 0),
      slippageBps: Math.max(0, Number(slippageBps) || 0),
      direction,
      stopLossPct: Math.max(0, Number(stopLossPct) || 0),
      takeProfitPct: Math.max(0, Number(takeProfitPct) || 0),
      fastPeriod: Math.max(2, Number(fastPeriod) || 9),
      slowPeriod: Math.max(3, Number(slowPeriod) || 21),
      useTrendFilter,
      rsiPeriod: Math.max(2, Number(rsiPeriod) || 14),
      rsiOversold: Math.min(49, Math.max(5, Number(rsiOversold) || 30)),
      rsiOverbought: Math.max(51, Math.min(95, Number(rsiOverbought) || 70)),
      bbPeriod: Math.max(5, Number(bbPeriod) || 20),
      bbStdDev: Math.max(0.5, Number(bbStdDev) || 2),
      stPeriod: Math.max(3, Number(stPeriod) || 10),
      stMult: Math.max(0.5, Number(stMult) || 3),
      donchianEntry: Math.max(3, Number(donchianEntry) || 20),
      donchianExit: Math.max(2, Number(donchianExit) || 10),
      pyramidEnabled,
      averageEnabled,
      maxEntries: Math.min(8, Math.max(1, Math.floor(Number(maxEntries) || 4))),
      pyramidStepPct: Math.max(0.2, Number(pyramidStepPct) || 1.5),
      pyramidSizeMult: Math.min(3, Math.max(0.1, Number(pyramidSizeMult) || 0.75)),
      averageStepPct: Math.max(0.2, Number(averageStepPct) || 2.0),
      averageSizeMult: Math.min(3, Math.max(0.1, Number(averageSizeMult) || 1.25)),
      moveSlToBreakevenOnPyramid,
      gridCount: Math.min(60, Math.max(3, Math.floor(Number(gridCount) || 14))),
      gridLower: Number(gridLower) || 0,
      gridUpper: Number(gridUpper) || 0,
      gridBias,
      gridLeverage: Math.min(25, Math.max(1, Number(gridLeverage) || 3)),
      gridStopLossOutsidePct: Math.max(0, Number(gridStopLossOutsidePct) || 0),
      espSpacingUsd: Math.max(1, Number(espSpacingUsd) || 50),
      espLotSize: Math.max(0.002, Number(espLotSize) || 0.002),
      espLeverage: Math.max(1, Number(espLeverage) || 150),
      espFeeCoverPts:
        espFeeCoverPts.trim() !== '' && Number.isFinite(Number(espFeeCoverPts))
          ? Math.max(0, Number(espFeeCoverPts))
          : 40,
      espMaxPyramid: Math.min(50, Math.max(1, Math.floor(Number(espMaxPyramid) || 25))),
      espPyramidStepPts: Math.max(1, Number(espPyramidStepPts) || 25),
      espAvgDipPts: Math.max(1, Number(espAvgDipPts) || 5),
      espSingleTpPts: Math.max(5, Number(espSingleTpPts) || 100),
      espPyramidNetTpPts: Math.max(5, Number(espPyramidNetTpPts) || 60),
      espTrailDipPts: Math.max(1, Number(espTrailDipPts) || 10),
      espMaxRiskPct: Math.min(0.99, Math.max(0.1, Number(espMaxRiskPct) || 0.95)),
      espTrailFlatAnchor,
      broker: selectedBroker,
      symbol: loadedMeta?.sym || symbol,
    };
  }, [
    strategyId,
    initialCapital,
    positionSizePct,
    feeBps,
    slippageBps,
    direction,
    stopLossPct,
    takeProfitPct,
    fastPeriod,
    slowPeriod,
    useTrendFilter,
    rsiPeriod,
    rsiOversold,
    rsiOverbought,
    bbPeriod,
    bbStdDev,
    stPeriod,
    stMult,
    donchianEntry,
    donchianExit,
    pyramidEnabled,
    averageEnabled,
    maxEntries,
    pyramidStepPct,
    pyramidSizeMult,
    averageStepPct,
    averageSizeMult,
    moveSlToBreakevenOnPyramid,
    gridCount,
    gridLower,
    gridUpper,
    gridBias,
    gridLeverage,
    gridStopLossOutsidePct,
    espSpacingUsd,
    espLotSize,
    espLeverage,
    espFeeCoverPts,
    espMaxPyramid,
    espPyramidStepPts,
    espAvgDipPts,
    espSingleTpPts,
    espPyramidNetTpPts,
    espTrailDipPts,
    espMaxRiskPct,
    espTrailFlatAnchor,
    selectedBroker,
    loadedMeta?.sym,
    symbol,
  ]);

  const result = useMemo<BacktestResult | null>(() => {
    if (candles.length < 15) return null;
    try {
      return runStrategyBacktest(candles, config);
    } catch {
      return null;
    }
  }, [candles, config]);

  const comparison = useMemo<BacktestResult[]>(() => {
    if (!showCompare || candles.length < 15) return [];
    try {
      return runAllStrategyComparison(candles, config);
    } catch {
      return [];
    }
  }, [showCompare, candles, config]);

  const optGrid = useMemo<OptimizeGridResult | null>(() => {
    if (!showOptimizer || candles.length < 25) return null;
    try {
      return runParameterGridOptimization(candles, config, optMode);
    } catch {
      return null;
    }
  }, [showOptimizer, candles, config, optMode]);

  useEffect(() => {
    setSelectedOptCell(optGrid?.bestCell || null);
  }, [optGrid]);

  const activeMeta = useMemo(
    () => BACKTEST_STRATEGIES.find((s) => s.id === strategyId) || BACKTEST_STRATEGIES[0],
    [strategyId]
  );

  // Persist latest backtest snapshot so Monte Carlo simulator can import stats seamlessly
  const latestSnapshot = useMemo<LastBacktestSnapshot | null>(() => {
    if (!result) return null;
    return {
      symbol: loadedMeta?.sym || symbol,
      tf: loadedMeta?.tf || tf,
      strategyId: result.strategyId,
      strategyName: result.strategyName,
      initialCapital: result.initialCapital,
      winRatePct: Number(result.winRatePct.toFixed(1)),
      rewardToRisk: Number(result.rewardToRisk.toFixed(2)),
      totalTrades: result.totalTrades,
      netReturnPct: Number(result.netReturnPct.toFixed(2)),
      maxDrawdownPct: Number(result.maxDrawdownPct.toFixed(2)),
      sharpeApprox: Number(result.sharpeApprox.toFixed(2)),
      updatedAt: Date.now(),
    };
  }, [result, loadedMeta?.sym, loadedMeta?.tf, symbol, tf]);

  useEffect(() => {
    if (latestSnapshot && latestSnapshot.totalTrades > 0) {
      writeStorageJson(LAST_BACKTEST_STORAGE_KEY, latestSnapshot);
    }
  }, [latestSnapshot]);

  const applyScalingPreset = (preset: BacktestScalingPreset) => {
    const p = preset.patch;
    setActiveScalingPreset(preset.id);
    setPositionSizePct(String(p.positionSizePct));
    setStopLossPct(String(p.stopLossPct));
    setTakeProfitPct(String(p.takeProfitPct));
    setPyramidEnabled(p.pyramidEnabled);
    setAverageEnabled(p.averageEnabled);
    setMaxEntries(String(p.maxEntries));
    setPyramidStepPct(String(p.pyramidStepPct));
    setPyramidSizeMult(String(p.pyramidSizeMult));
    setAverageStepPct(String(p.averageStepPct));
    setAverageSizeMult(String(p.averageSizeMult));
    setMoveSlToBreakevenOnPyramid(p.moveSlToBreakevenOnPyramid);
    onToast?.(`Applied "${preset.name}" scaling profile.`);
  };

  const applyOptCell = (cell: OptimizeCell) => {
    if (!cell.valid) return;
    const p = cell.patch;
    if (p.fastPeriod != null) setFastPeriod(String(p.fastPeriod));
    if (p.slowPeriod != null) setSlowPeriod(String(p.slowPeriod));
    if (p.rsiOversold != null) setRsiOversold(String(p.rsiOversold));
    if (p.rsiOverbought != null) setRsiOverbought(String(p.rsiOverbought));
    if (p.bbPeriod != null) setBbPeriod(String(p.bbPeriod));
    if (p.bbStdDev != null) setBbStdDev(String(p.bbStdDev));
    if (p.stPeriod != null) setStPeriod(String(p.stPeriod));
    if (p.stMult != null) setStMult(String(p.stMult));
    if (p.donchianEntry != null) setDonchianEntry(String(p.donchianEntry));
    if (p.donchianExit != null) setDonchianExit(String(p.donchianExit));
    if (p.pyramidStepPct != null) setPyramidStepPct(String(p.pyramidStepPct));
    if (p.averageStepPct != null) setAverageStepPct(String(p.averageStepPct));
    if (p.stopLossPct != null) setStopLossPct(String(p.stopLossPct));
    if (p.takeProfitPct != null) setTakeProfitPct(String(p.takeProfitPct));
    if (p.gridCount != null) setGridCount(String(p.gridCount));
    if (p.gridStopLossOutsidePct != null) setGridStopLossOutsidePct(String(p.gridStopLossOutsidePct));
    if (p.espPyramidStepPts != null) setEspPyramidStepPts(String(p.espPyramidStepPts));
    if (p.espAvgDipPts != null) setEspAvgDipPts(String(p.espAvgDipPts));
    setSelectedOptCell(cell);
    onToast?.(
      `Applied ${optGrid?.rowParamLabel}=${cell.rowLabel}, ${optGrid?.colParamLabel}=${cell.colLabel} (${cell.netReturnPct >= 0 ? '+' : ''}${cell.netReturnPct.toFixed(2)}%)`
    );
  };

  const isGrid = isGridStrategy(strategyId);

  const filteredTrades = useMemo(() => {
    if (!result) return [];
    const base =
      tradeFilter === 'wins'
        ? result.trades.filter((t) => t.netPnlUsd > 0)
        : tradeFilter === 'losses'
          ? result.trades.filter((t) => t.netPnlUsd <= 0)
          : result.trades;
    return [...base].sort((a, b) => b.exitTime - a.exitTime || b.id - a.id);
  }, [result, tradeFilter]);

  const applyCustomSymbol = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customSymInput.trim().toUpperCase();
    if (!trimmed) return;
    const isYfLike = trimmed.includes('=') || trimmed.startsWith('^') || trimmed.endsWith('.NS') || trimmed.includes('-');
    if (isYfLike && market !== 'yf') {
      setMarket('yf');
    } else if (!isYfLike && market === 'yf') {
      setMarket('auto');
    }
    setSymbol(trimmed);
  };

  const resetGridRange = (padPct = 8) => {
    if (!candles.length) return;
    const bounds = defaultGridBoundsFromCandles(candles, padPct);
    setGridLower(String(bounds.lower));
    setGridUpper(String(bounds.upper));
    onToast?.(`Grid bounds set to ${fp(bounds.lower)} – ${fp(bounds.upper)}.`);
  };

  const exportCsv = () => {
    if (!result || !result.trades.length) {
      onToast?.('No executed trades to export.');
      return;
    }
    const header = [
      'ID',
      'Side',
      'Legs',
      'Pyramids',
      'Averages',
      'Entry Time',
      'Exit Time',
      'Avg Entry Price',
      'Exit Price',
      'Qty (Lot)',
      'Notional USD',
      'Gross PnL USD',
      'Fees USD',
      'Net PnL USD',
      'Return %',
      'Reason',
    ].join(',');
    const orderedTrades = [...result.trades].sort((a, b) => b.exitTime - a.exitTime || b.id - a.id);
    const lines = orderedTrades.map((t) =>
      [
        t.id,
        t.side,
        t.legs ?? 1,
        t.pyramids ?? 0,
        t.averages ?? 0,
        `"${fmtT(t.entryTime)}"`,
        `"${fmtT(t.exitTime)}"`,
        t.entryPrice,
        t.exitPrice,
        t.qty.toFixed(6),
        t.notionalUsd.toFixed(2),
        t.grossPnlUsd.toFixed(2),
        t.feesUsd.toFixed(2),
        t.netPnlUsd.toFixed(2),
        t.pnlPct.toFixed(2),
        `"${t.reason.replace(/"/g, '""')}"`,
      ].join(',')
    );
    downloadLocal(
      `${loadedMeta?.sym || symbol}_${strategyId}_all_trades.csv`,
      [header, ...lines].join('\n'),
      'text/csv'
    );
    onToast?.(`Exported all ${result.trades.length} trades to CSV.`);
  };

  const backtestSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!result) return [];
    const tables: PageSheetTable[] = [
      {
        tabName: 'Tools - Backtest Summary',
        description: `${loadedMeta?.sym || symbol} · ${tf} · ${activeMeta.name}`,
        headers: [
          'Symbol',
          'Timeframe',
          'Strategy',
          'InitialCapital',
          'FinalEquity',
          'NetProfitUSD',
          'NetReturnPct',
          'BuyHoldReturnPct',
          'AlphaPct',
          'MaxDrawdownPct',
          'WinRatePct',
          'ProfitFactor',
          'TotalTrades',
          'PyramidAdds',
          'AverageAdds',
          'AvgLegsPerTrade',
          'TotalFeesUSD',
        ],
        rows: [
          [
            loadedMeta?.sym || symbol,
            tf,
            activeMeta.name,
            result.initialCapital,
            Number(result.finalEquity.toFixed(2)),
            Number(result.netProfitUsd.toFixed(2)),
            Number(result.netReturnPct.toFixed(2)),
            Number(result.buyHoldReturnPct.toFixed(2)),
            Number(result.alphaPct.toFixed(2)),
            Number(result.maxDrawdownPct.toFixed(2)),
            Number(result.winRatePct.toFixed(2)),
            Number.isFinite(result.profitFactor) ? Number(result.profitFactor.toFixed(2)) : 'INF',
            result.totalTrades,
            result.pyramidAddsTotal ?? 0,
            result.averageAddsTotal ?? 0,
            Number((result.avgLegsPerTrade ?? 1).toFixed(2)),
            Number(result.totalFeesUsd.toFixed(2)),
          ],
        ],
      },
    ];

    if (result.trades.length > 0) {
      tables.push({
        tabName: 'Tools - Backtest Trades',
        description: `${result.trades.length} simulated trades`,
        headers: [
          'ID',
          'Side',
          'Legs',
          'Pyramids',
          'Averages',
          'EntryTime',
          'ExitTime',
          'EntryPrice',
          'ExitPrice',
          'Qty',
          'NotionalUSD',
          'GrossPnLUSD',
          'FeesUSD',
          'NetPnLUSD',
          'ReturnPct',
          'Reason',
        ],
        rows: result.trades.slice(0, 1500).map((t) => [
          t.id,
          t.side,
          t.legs ?? 1,
          t.pyramids ?? 0,
          t.averages ?? 0,
          fmtT(t.entryTime),
          fmtT(t.exitTime),
          t.entryPrice,
          t.exitPrice,
          Number(t.qty.toFixed(6)),
          Number(t.notionalUsd.toFixed(2)),
          Number(t.grossPnlUsd.toFixed(2)),
          Number(t.feesUsd.toFixed(2)),
          Number(t.netPnlUsd.toFixed(2)),
          Number(t.pnlPct.toFixed(2)),
          t.reason,
        ]),
      });
    }
    return tables;
  }, [result, loadedMeta?.sym, symbol, tf, activeMeta.name]);
  usePublishPageSheet('backtest', backtestSheetTables);

  // --- Draw Chart 1: Equity Curve vs Buy & Hold + Drawdown ---
  useEffect(() => {
    const canvas = equityCanvasRef.current;
    if (!canvas || !result || !result.equityCurve.length) return;
    const draw = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 240;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const dark = theme === 'slate';
      const gridCol = dark ? 'rgba(148,163,184,0.12)' : 'rgba(100,116,139,0.14)';
      const textCol = dark ? '#94a3b8' : '#64748b';
      const eqCol = result.netProfitUsd >= 0 ? '#10b981' : '#f43f5e';
      const bhCol = dark ? '#64748b' : '#94a3b8';

      ctx.clearRect(0, 0, w, h);

      const padL = 62;
      const padR = 16;
      const padT = 18;
      const padB = 26;
      const cw = Math.max(40, w - padL - padR);
      const ch = Math.max(40, h - padT - padB);

      const pts = result.equityCurve;
      let minV = Infinity;
      let maxV = -Infinity;
      for (const p of pts) {
        if (p.equity < minV) minV = p.equity;
        if (p.buyHoldEquity < minV) minV = p.buyHoldEquity;
        if (p.equity > maxV) maxV = p.equity;
        if (p.buyHoldEquity > maxV) maxV = p.buyHoldEquity;
      }
      if (!Number.isFinite(minV) || !Number.isFinite(maxV) || maxV <= minV) {
        minV = result.initialCapital * 0.9;
        maxV = result.initialCapital * 1.1;
      }
      const pad = (maxV - minV) * 0.08;
      minV = Math.max(0, minV - pad);
      maxV += pad;
      const rng = Math.max(1e-6, maxV - minV);

      const xAt = (i: number) => padL + (pts.length > 1 ? (i / (pts.length - 1)) * cw : cw / 2);
      const yAt = (v: number) => padT + ch - ((v - minV) / rng) * ch;

      // Grid lines & labels
      ctx.strokeStyle = gridCol;
      ctx.fillStyle = textCol;
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.lineWidth = 1;
      for (let g = 0; g <= 4; g++) {
        const y = padT + (ch * g) / 4;
        const val = maxV - (rng * g) / 4;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + cw, y);
        ctx.stroke();
        ctx.fillText(fmtMoney(val), 4, y + 3);
      }

      // Drawdown subtle ribbon from peak
      ctx.fillStyle = dark ? 'rgba(244,63,94,0.10)' : 'rgba(225,29,72,0.09)';
      ctx.beginPath();
      let peak = pts[0].equity;
      pts.forEach((p, idx) => {
        if (p.equity > peak) peak = p.equity;
        const x = xAt(idx);
        const y = yAt(peak);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      for (let idx = pts.length - 1; idx >= 0; idx--) {
        ctx.lineTo(xAt(idx), yAt(pts[idx].equity));
      }
      ctx.closePath();
      ctx.fill();

      // Buy & Hold dashed line
      ctx.save();
      ctx.strokeStyle = bhCol;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = xAt(idx);
        const y = yAt(p.buyHoldEquity);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();

      // Strategy equity line
      ctx.strokeStyle = eqCol;
      ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = xAt(idx);
        const y = yAt(p.equity);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // X-axis date ticks
      ctx.fillStyle = textCol;
      const tickCount = 4;
      for (let t = 0; t <= tickCount; t++) {
        const idx = Math.min(pts.length - 1, Math.round((t / tickCount) * (pts.length - 1)));
        const label = fmtT(pts[idx].t);
        const x = Math.min(w - 72, Math.max(padL, xAt(idx) - 24));
        ctx.fillText(label, x, h - 8);
      }

      // Interactive hover crosshair & dot
      if (chartHoverIdx != null && chartHoverIdx >= 0 && chartHoverIdx < pts.length) {
        const pt = pts[chartHoverIdx];
        const hx = xAt(chartHoverIdx);
        const hy = yAt(pt.equity);
        ctx.save();
        ctx.strokeStyle = dark ? 'rgba(148,163,184,0.45)' : 'rgba(51,65,85,0.38)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, padT);
        ctx.lineTo(hx, padT + ch);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = eqCol;
        ctx.beginPath();
        ctx.arc(hx, hy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = dark ? '#0f172a' : '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    };

    draw();
    window.addEventListener('resize', draw);
    return () => window.removeEventListener('resize', draw);
  }, [result, theme, chartHoverIdx]);

  // --- Draw Chart 2: Price History with Trade Markers OR Grid Levels Overlay ---
  useEffect(() => {
    const canvas = priceCanvasRef.current;
    if (!canvas || !candles.length || !result) return;
    const draw = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 240;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const dark = theme === 'slate';
      const gridCol = dark ? 'rgba(148,163,184,0.12)' : 'rgba(100,116,139,0.14)';
      const textCol = dark ? '#94a3b8' : '#64748b';
      const priceCol = dark ? '#38bdf8' : '#0284c7';

      ctx.clearRect(0, 0, w, h);

      const padL = 62;
      const padR = 16;
      const padT = 18;
      const padB = 26;
      const cw = Math.max(40, w - padL - padR);
      const ch = Math.max(40, h - padT - padB);

      let minP = Infinity;
      let maxP = -Infinity;
      for (const c of candles) {
        if (c.l < minP) minP = c.l;
        if (c.h > maxP) maxP = c.h;
      }
      if (result.gridLevels?.length) {
        for (const lvl of result.gridLevels) {
          if (lvl.price < minP) minP = lvl.price;
          if (lvl.price > maxP) maxP = lvl.price;
        }
      }
      const pad = Math.max(1e-8, (maxP - minP) * 0.06);
      minP = Math.max(0, minP - pad);
      maxP += pad;
      const rng = Math.max(1e-8, maxP - minP);

      const xAt = (i: number) => padL + (candles.length > 1 ? (i / (candles.length - 1)) * cw : cw / 2);
      const yAt = (p: number) => padT + ch - ((p - minP) / rng) * ch;

      // Y grid & price labels
      ctx.strokeStyle = gridCol;
      ctx.fillStyle = textCol;
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.lineWidth = 1;
      for (let g = 0; g <= 4; g++) {
        const y = padT + (ch * g) / 4;
        const val = maxP - (rng * g) / 4;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + cw, y);
        ctx.stroke();
        ctx.fillText(fp(val), 4, y + 3);
      }

      // If Grid Strategy: draw horizontal grid lines colored by fill intensity
      if (result.isGrid && result.gridLevels?.length) {
        const maxFills = Math.max(1, ...result.gridLevels.map((l) => l.fills));
        result.gridLevels.forEach((lvl, idx) => {
          const y = yAt(lvl.price);
          const isEdge = idx === 0 || idx === result.gridLevels!.length - 1;
          const intensity = lvl.fills / maxFills;
          ctx.save();
          if (isEdge) {
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 1.3;
          } else {
            ctx.strokeStyle =
              lvl.fills > 0
                ? `rgba(16, 185, 129, ${0.28 + intensity * 0.55})`
                : dark
                  ? 'rgba(148,163,184,0.22)'
                  : 'rgba(100,116,139,0.25)';
            ctx.lineWidth = lvl.fills > 0 ? 1.1 : 0.8;
            ctx.setLineDash([3, 3]);
          }
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(padL + cw, y);
          ctx.stroke();
          ctx.restore();
        });
      }

      // Close price line
      ctx.strokeStyle = priceCol;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      candles.forEach((c, idx) => {
        const x = xAt(idx);
        const y = yAt(c.c);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // Classic strategy markers (entries, pyramid/average scale-ins & exits)
      if (!result.isGrid) {
        const stepDraw = result.trades.length > 90 ? Math.ceil(result.trades.length / 90) : 1;
        result.trades.forEach((t, idx) => {
          if (idx % stepDraw !== 0) return;
          const ex = xAt(t.entryIdx);
          const ey = yAt(t.entryPrice);
          ctx.fillStyle = t.side === 'LONG' ? '#10b981' : '#f43f5e';
          ctx.beginPath();
          if (t.side === 'LONG') {
            ctx.moveTo(ex, ey - 5);
            ctx.lineTo(ex - 4, ey + 3);
            ctx.lineTo(ex + 4, ey + 3);
          } else {
            ctx.moveTo(ex, ey + 5);
            ctx.lineTo(ex - 4, ey - 3);
            ctx.lineTo(ex + 4, ey - 3);
          }
          ctx.closePath();
          ctx.fill();

          if (t.scaleEvents?.length) {
            t.scaleEvents.forEach((ev) => {
              const sx = xAt(ev.idx);
              const sy = yAt(ev.price);
              ctx.fillStyle = ev.kind === 'PYRAMID' ? '#06b6d4' : '#f59e0b';
              ctx.beginPath();
              ctx.moveTo(sx, sy - 3.5);
              ctx.lineTo(sx + 3.5, sy);
              ctx.lineTo(sx, sy + 3.5);
              ctx.lineTo(sx - 3.5, sy);
              ctx.closePath();
              ctx.fill();
            });
          }

          const xx = xAt(t.exitIdx);
          const xy = yAt(t.exitPrice);
          ctx.strokeStyle = t.netPnlUsd >= 0 ? '#10b981' : '#f43f5e';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(xx, xy, 2.5, 0, Math.PI * 2);
          ctx.stroke();
        });
      }

      // X-axis date ticks
      ctx.fillStyle = textCol;
      const tickCount = 4;
      for (let t = 0; t <= tickCount; t++) {
        const idx = Math.min(candles.length - 1, Math.round((t / tickCount) * (candles.length - 1)));
        const label = fmtT(candles[idx].t);
        const x = Math.min(w - 72, Math.max(padL, xAt(idx) - 24));
        ctx.fillText(label, x, h - 8);
      }

      // Interactive hover crosshair & price marker
      if (chartHoverIdx != null && chartHoverIdx >= 0 && chartHoverIdx < candles.length) {
        const c = candles[chartHoverIdx];
        const hx = xAt(chartHoverIdx);
        const hy = yAt(c.c);
        ctx.save();
        ctx.strokeStyle = dark ? 'rgba(148,163,184,0.45)' : 'rgba(51,65,85,0.38)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, padT);
        ctx.lineTo(hx, padT + ch);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = priceCol;
        ctx.beginPath();
        ctx.arc(hx, hy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = dark ? '#0f172a' : '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    };

    draw();
    window.addEventListener('resize', draw);
    return () => window.removeEventListener('resize', draw);
  }, [candles, result, theme, chartHoverIdx]);

  const handleCanvasHover = (e: React.MouseEvent<HTMLCanvasElement>, count: number) => {
    if (count < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const padL = 62;
    const padR = 16;
    const cw = Math.max(40, rect.width - padL - padR);
    const x = e.clientX - rect.left - padL;
    const frac = Math.min(1, Math.max(0, x / cw));
    const idx = Math.round(frac * (count - 1));
    setChartHoverIdx(idx);
  };

  const hoverInspect = useMemo(() => {
    if (chartHoverIdx == null || !result || !candles[chartHoverIdx]) return null;
    const eqPt = result.equityCurve[chartHoverIdx] || null;
    const bar = candles[chartHoverIdx];
    const matchingTrade = result.trades.find(
      (t) =>
        t.entryIdx === chartHoverIdx ||
        t.exitIdx === chartHoverIdx ||
        t.scaleEvents?.some((ev) => ev.idx === chartHoverIdx)
    );
    return { bar, eqPt, matchingTrade, idx: chartHoverIdx };
  }, [chartHoverIdx, result, candles]);

  const groupCounts = useMemo(
    () => ({
      all: BACKTEST_STRATEGIES.length,
      trend: BACKTEST_STRATEGIES.filter((s) => s.group === 'trend').length,
      momentum: BACKTEST_STRATEGIES.filter((s) => s.group === 'momentum').length,
      volume: BACKTEST_STRATEGIES.filter((s) => s.group === 'volume').length,
      grid: BACKTEST_STRATEGIES.filter((s) => s.group === 'grid').length,
    }),
    []
  );

  const filteredStrategies = useMemo(() => {
    const q = strategySearch.trim().toLowerCase();
    return BACKTEST_STRATEGIES.filter((s) => {
      if (strategyGroupFilter !== 'all' && s.group !== strategyGroupFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.tagline.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
      );
    });
  }, [strategyGroupFilter, strategySearch]);

  const openChart = () => {
    if (!onSelectSymbol) return;
    const symToOpen = loadedMeta?.sym || symbol;
    if (market === 'yf') {
      onSelectSymbol(symToOpen, 'yf');
    } else {
      onSelectSymbol(symToOpen, 'bn');
    }
  };

  const latestSignalSide: 'LONG' | 'SHORT' = useMemo(() => {
    if (result?.trades.length) {
      const last = result.trades[result.trades.length - 1];
      if (last.side === 'SHORT') return 'SHORT';
    }
    return direction === 'short' ? 'SHORT' : 'LONG';
  }, [result, direction]);

  const handleSimulateSignal = () => {
    if (!onSimulateSymbol || !candles.length) return;
    const lastPx = candles[candles.length - 1].c;
    const slFrac = (config.stopLossPct > 0 ? config.stopLossPct : 2) / 100;
    const tpFrac = (config.takeProfitPct > 0 ? config.takeProfitPct : 4) / 100;
    const stopLoss =
      latestSignalSide === 'LONG' ? Number((lastPx * (1 - slFrac)).toPrecision(6)) : Number((lastPx * (1 + slFrac)).toPrecision(6));
    const takeProfit =
      latestSignalSide === 'LONG' ? Number((lastPx * (1 + tpFrac)).toPrecision(6)) : Number((lastPx * (1 - tpFrac)).toPrecision(6));

    onSimulateSymbol({
      sym: loadedMeta?.sym || symbol,
      src: market === 'yf' ? 'yf' : 'bn',
      side: latestSignalSide,
      entryPrice: lastPx,
      stopLoss,
      takeProfit,
      mode: 'replace',
    });
  };

  const handleArmSignalAlert = async () => {
    if (!candles.length) return;
    const symToAlert = loadedMeta?.sym || symbol;
    const lastPx = candles[candles.length - 1].c;
    const targetPx =
      latestSignalSide === 'LONG'
        ? Number((lastPx * 1.008).toPrecision(6))
        : Number((lastPx * 0.992).toPrecision(6));
    await addSimAlert({
      symbol: symToAlert.toUpperCase(),
      source: market === 'yf' ? 'yf' : 'bn',
      targetPrice: targetPx,
      direction: latestSignalSide === 'LONG' ? 'ABOVE' : 'BELOW',
      label: `${activeMeta.name} (${tf})`,
      sound: true,
    });
    onToast?.(
      `Armed ${latestSignalSide} Breakout Alert on ${symToAlert} ${latestSignalSide === 'LONG' ? '≥' : '≤'} ${fp(targetPx)}`
    );
  };

  return (
    <div className="space-y-4">
      {/* Header & Market Data Controls */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Strategy &amp; Grid Backtester
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Backtest {BACKTEST_STRATEGIES.length} quantitative trend, momentum, volume-flow, and grid bot strategies with multi-leg Pyramiding &amp; Averaging on real OHLCV history.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(initial.sym !== symbol || normalizedActiveTf !== tf) && (
              <button
                type="button"
                onClick={() => {
                  setSymbol(initial.sym);
                  setCustomSymInput(initial.sym);
                  setMarket(initial.mkt);
                  setTf(normalizedActiveTf);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-blue-500/40 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                title="Load currently active chart symbol & timeframe"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Sync {initial.sym} · {normalizedActiveTf}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void fetchCandles(symbol, tf, barLimit, market)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>{loading ? 'Loading Bars…' : 'Reload & Run'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowOptimizer((v) => !v)}
              disabled={candles.length < 25}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                showOptimizer
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              <span>{showOptimizer ? 'Hide Optimizer' : 'Param Optimizer'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCompare((v) => !v)}
              disabled={!candles.length}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                showCompare
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>{showCompare ? 'Hide Comparison' : `Compare All ${BACKTEST_STRATEGIES.length}`}</span>
            </button>

            {onOpenMonteCarlo && latestSnapshot && latestSnapshot.totalTrades > 0 && (
              <button
                type="button"
                onClick={() => onOpenMonteCarlo(latestSnapshot)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-violet-500/40 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 cursor-pointer whitespace-nowrap shrink-0"
                title="Stress-test this strategy's Win Rate and R:R across 500–1,000 randomized paths"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Monte Carlo</span>
              </button>
            )}

            {onSimulateSymbol && candles.length > 0 && (
              <button
                type="button"
                onClick={handleSimulateSignal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 cursor-pointer whitespace-nowrap shrink-0"
                title="Send latest signal direction & SL/TP to Paper Trade Simulator"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Simulate {latestSignalSide}</span>
              </button>
            )}

            {candles.length > 0 && (
              <button
                type="button"
                onClick={() => void handleArmSignalAlert()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                title="Arm live breakout price alert at +0.8% / -0.8%"
              >
                <Bell className="w-3.5 h-3.5 text-amber-500" />
                <span>Arm Alert</span>
              </button>
            )}

            {onSelectSymbol && (
              <button
                type="button"
                onClick={openChart}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Chart</span>
              </button>
            )}
          </div>
        </div>

        {/* Preset Ticker Strip + Custom Ticker + Market / Timeframe / Bars */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-1">
            {PRESET_SYMBOLS.map((p) => {
              const active = symbol === p.sym && market === p.mkt;
              return (
                <button
                  key={`${p.sym}-${p.mkt}`}
                  type="button"
                  onClick={() => {
                    setSymbol(p.sym);
                    setCustomSymInput(p.sym);
                    setMarket(p.mkt);
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <form onSubmit={applyCustomSymbol} className="flex items-center gap-1 ml-auto">
            <input
              type="text"
              value={customSymInput}
              onChange={(e) => setCustomSymInput(e.target.value)}
              placeholder="BTCUSDT, ^NSEI, AAPL…"
              className="w-36 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono uppercase focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Load
            </button>
          </form>

          <select
            value={market}
            onChange={(e) => setMarket(e.target.value as 'auto' | 'yf')}
            aria-label="Market source"
            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
          >
            <option value="auto">Crypto (Auto Fastest)</option>
            <option value="yf">Yahoo Finance</option>
          </select>

          <select
            value={tf}
            onChange={(e) => setTf(e.target.value)}
            aria-label="Timeframe"
            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
          >
            {TF_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={barLimit}
            onChange={(e) => setBarLimit(Number(e.target.value))}
            aria-label="Bar count"
            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
          >
            {BAR_OPTIONS.map((b) => (
              <option key={b} value={b}>
                {b} bars
              </option>
            ))}
          </select>
        </div>

        {loadedMeta && candles.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>
              Dataset: <strong className="text-slate-800 dark:text-slate-200">{loadedMeta.sym}</strong> ·{' '}
              {loadedMeta.mkt.toUpperCase()} · {loadedMeta.tf} · {loadedMeta.count} bars (
              {fmtT(candles[0].t)} → {fmtT(candles[candles.length - 1].t)})
            </span>
            <span>
              Last Price: <strong className="text-slate-900 dark:text-slate-100">{fp(candles[candles.length - 1].c)}</strong>
            </span>
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
      </section>

      {/* Strategy Selector + Parameter Builder */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Pre-built & Grid Strategy List */}
        <div className="td-card p-4 lg:col-span-5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Activity className="w-3.5 h-3.5 text-blue-500" />
              <span>Strategies ({filteredStrategies.length})</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['all', `All (${groupCounts.all})`],
                  ['trend', `Trend (${groupCounts.trend})`],
                  ['momentum', `Mom (${groupCounts.momentum})`],
                  ['volume', `Vol (${groupCounts.volume})`],
                  ['grid', `Grid (${groupCounts.grid})`],
                ] as const
              ).map(([gKey, lbl]) => (
                <button
                  key={gKey}
                  type="button"
                  onClick={() => setStrategyGroupFilter(gKey)}
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    strategyGroupFilter === gKey
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={strategySearch}
              onChange={(e) => setStrategySearch(e.target.value)}
              placeholder={`Search ${BACKTEST_STRATEGIES.length} strategies (e.g. Hull, VWAP, Squeeze, Grid)…`}
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5 max-h-[385px] overflow-y-auto pr-1">
            {filteredStrategies.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">
                No strategy matches "{strategySearch}".
              </div>
            ) : (
              filteredStrategies.map((s) => {
                const active = strategyId === s.id;
                const isGridStrat = s.group === 'grid';
                const tagCol =
                  s.group === 'grid'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : s.group === 'volume'
                      ? 'text-cyan-600 dark:text-cyan-400'
                      : s.group === 'momentum'
                        ? 'text-violet-600 dark:text-violet-400'
                        : 'text-blue-600 dark:text-blue-400';
                const tagTxt =
                  s.group === 'grid'
                    ? 'GRID'
                    : s.group === 'volume'
                      ? 'VOL'
                      : s.group === 'momentum'
                        ? 'MOM'
                        : 'TREND';

                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStrategyId(s.id)}
                    className={`text-left px-3 py-2 rounded-lg border cursor-pointer transition-colors ${
                      active
                        ? isGridStrat
                          ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40'
                          : 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isGridStrat && <Grid3X3 className="w-3 h-3 text-emerald-500 shrink-0" />}
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {s.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 font-mono">
                        <span className="text-[10px] font-sans font-medium text-slate-500 dark:text-slate-400 hidden sm:inline">
                          {s.tagline}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">·</span>
                        <span className={`text-[10px] font-bold uppercase ${tagCol}`}>
                          {tagTxt}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Dynamic Parameters & Execution Settings */}
        <div className="td-card p-4 lg:col-span-7 space-y-4 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-blue-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {activeMeta.name} Parameters
                </h3>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {activeMeta.description}
              </p>
            </div>
          </div>

          {/* Capital & Fee Settings */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Initial Capital ($)</label>
              <input
                type="number"
                min={100}
                step="100"
                value={initialCapital}
                onChange={(e) => setInitialCapital(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
              />
            </div>

            {strategyId === 'esp_grid' ? (
              <div className="col-span-1 sm:col-span-3 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200">
                <span>
                  Shark Exchange ·{' '}
                  <strong>{(config.espLotSize ?? 0.002).toFixed(3)} BTC</strong> @{' '}
                  <strong>{config.espLeverage ?? 150}x</strong>
                </span>
                <span>
                  Fee:{' '}
                  <strong>
                    {config.espFeeCoverPts ?? 40} × {(config.espLotSize ?? 0.002).toFixed(3)} = $
                    {((config.espFeeCoverPts ?? 40) * (config.espLotSize ?? 0.002)).toFixed(2)}
                  </strong>{' '}
                  round-trip
                </span>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Fee Profile</label>
                  <select
                    value={feeMode}
                    onChange={(e) => setFeeMode(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="exchange">Standard Exchange (bps)</option>
                    {brokers.map((b) => (
                      <option key={b.id} value={b.id}>
                        Broker: {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    {feeMode === 'exchange' ? 'Fee / Side (bps)' : 'Broker Fee Overlay'}
                  </label>
                  {feeMode === 'exchange' ? (
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={feeBps}
                      onChange={(e) => setFeeBps(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                    />
                  ) : (
                    <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
                      {selectedBroker?.name} active
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Slippage / Side (bps)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={slippageBps}
                    onChange={(e) => setSlippageBps(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
              </>
            )}
          </div>

          {/* Classic Strategy Specific Settings */}
          {!isGrid && (
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Base Leg Size (%)</label>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    value={positionSizePct}
                    onChange={(e) => setPositionSizePct(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Direction</label>
                  <select
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as BacktestDirection)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="both">Long &amp; Short</option>
                    <option value="long">Long Only</option>
                    <option value="short">Short Only</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Stop Loss (% · 0=off)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.25"
                    value={stopLossPct}
                    onChange={(e) => setStopLossPct(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Take Profit (% · 0=off)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={takeProfitPct}
                    onChange={(e) => setTakeProfitPct(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
              </div>

              {strategyId === 'ema_cross' && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Fast EMA</label>
                    <input
                      type="number"
                      min={2}
                      value={fastPeriod}
                      onChange={(e) => setFastPeriod(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Slow EMA</label>
                    <input
                      type="number"
                      min={3}
                      value={slowPeriod}
                      onChange={(e) => setSlowPeriod(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 py-2 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={useTrendFilter}
                      onChange={(e) => setUseTrendFilter(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>EMA-200 Trend Filter</span>
                  </label>
                </div>
              )}

              {(strategyId === 'rsi_reversion' || strategyId === 'stoch_rsi') && (
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">RSI Period</label>
                    <input
                      type="number"
                      min={2}
                      value={rsiPeriod}
                      onChange={(e) => setRsiPeriod(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  {strategyId === 'rsi_reversion' && (
                    <>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Oversold</label>
                        <input
                          type="number"
                          min={5}
                          max={45}
                          value={rsiOversold}
                          onChange={(e) => setRsiOversold(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Overbought</label>
                        <input
                          type="number"
                          min={55}
                          max={95}
                          value={rsiOverbought}
                          onChange={(e) => setRsiOverbought(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              {strategyId === 'bb_reversion' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">BB Period</label>
                    <input
                      type="number"
                      min={5}
                      value={bbPeriod}
                      onChange={(e) => setBbPeriod(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Std Deviation</label>
                    <input
                      type="number"
                      min={0.5}
                      step="0.25"
                      value={bbStdDev}
                      onChange={(e) => setBbStdDev(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                </div>
              )}

              {strategyId === 'supertrend' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">ATR Period</label>
                    <input
                      type="number"
                      min={3}
                      value={stPeriod}
                      onChange={(e) => setStPeriod(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">ATR Multiplier</label>
                    <input
                      type="number"
                      min={0.5}
                      step="0.25"
                      value={stMult}
                      onChange={(e) => setStMult(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                </div>
              )}

              {strategyId === 'donchian_breakout' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Entry Channel Bars</label>
                    <input
                      type="number"
                      min={3}
                      value={donchianEntry}
                      onChange={(e) => setDonchianEntry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Trail Exit Bars</label>
                    <input
                      type="number"
                      min={2}
                      value={donchianExit}
                      onChange={(e) => setDonchianExit(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                </div>
              )}

              {/* Pyramiding & Averaging (Scale-In Engine) */}
              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                    Pyramiding &amp; Averaging (Multi-Leg Scaling)
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {BACKTEST_SCALING_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.hint}
                        onClick={() => applyScalingPreset(preset)}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium border cursor-pointer transition-colors whitespace-nowrap ${
                          activeScalingPreset === preset.id
                            ? 'bg-cyan-600 text-white border-cyan-600'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {preset.name.replace(' (Default)', '')}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={pyramidEnabled}
                      onChange={(e) => setPyramidEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
                    />
                    <span>Pyramid (Scale Winners)</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={averageEnabled}
                      onChange={(e) => setAverageEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                    />
                    <span>Average / DCA (Scale Pullbacks)</span>
                  </label>
                  {pyramidEnabled && (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={moveSlToBreakevenOnPyramid}
                        onChange={(e) => setMoveSlToBreakevenOnPyramid(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span>Breakeven Lock</span>
                    </label>
                  )}
                </div>

                {(pyramidEnabled || averageEnabled) && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Max Legs (1–8)</label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={maxEntries}
                        onChange={(e) => setMaxEntries(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-cyan-600 dark:text-cyan-400 mb-1">Pyramid Step %</label>
                      <input
                        type="number"
                        min={0.2}
                        step="0.25"
                        disabled={!pyramidEnabled}
                        value={pyramidStepPct}
                        onChange={(e) => setPyramidStepPct(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-50 font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-cyan-600 dark:text-cyan-400 mb-1">Pyramid Mult</label>
                      <input
                        type="number"
                        min={0.1}
                        max={3}
                        step="0.1"
                        disabled={!pyramidEnabled}
                        value={pyramidSizeMult}
                        onChange={(e) => setPyramidSizeMult(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-50 font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-amber-600 dark:text-amber-400 mb-1">Average Step %</label>
                      <input
                        type="number"
                        min={0.2}
                        step="0.25"
                        disabled={!averageEnabled}
                        value={averageStepPct}
                        onChange={(e) => setAverageStepPct(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-50 font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-amber-600 dark:text-amber-400 mb-1">Average Mult</label>
                      <input
                        type="number"
                        min={0.1}
                        max={3}
                        step="0.1"
                        disabled={!averageEnabled}
                        value={averageSizeMult}
                        onChange={(e) => setAverageSizeMult(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-50 font-mono tabular-nums"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ESP Grid (esp_grid) Advanced Controls */}
          {isGrid && strategyId === 'esp_grid' && (
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  ESP Grid (esp_grid) · 150x Shark Exchange &amp; &lt;1% Risk Guard
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEspSpacingUsd('50');
                    setEspLotSize('0.002');
                    setEspLeverage('150');
                    setEspFeeCoverPts('40');
                    setEspMaxPyramid('25');
                    setEspPyramidStepPts('25');
                    setEspAvgDipPts('5');
                    setEspSingleTpPts('100');
                    setEspPyramidNetTpPts('60');
                    setEspTrailDipPts('10');
                    setEspMaxRiskPct('0.95');
                    setEspTrailFlatAnchor(true);
                    onToast?.('Reset esp_grid to 0.002 BTC / 150x Shark Exchange defaults.');
                  }}
                  className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Reset ESP Defaults
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">24h Fixed Spacing ($)</label>
                  <input
                    type="number"
                    min={1}
                    step="5"
                    value={espSpacingUsd}
                    onChange={(e) => setEspSpacingUsd(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Min Lot Size (BTC)</label>
                  <input
                    type="number"
                    min={0.002}
                    step="0.001"
                    value={espLotSize}
                    onChange={(e) => setEspLotSize(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Shark Margin (x)</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    step="5"
                    value={espLeverage}
                    onChange={(e) => setEspLeverage(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Fee Cover (pts)</label>
                  <input
                    type="number"
                    min={0}
                    step="5"
                    value={espFeeCoverPts}
                    onChange={(e) => setEspFeeCoverPts(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-cyan-600 dark:text-cyan-400 mb-1">Max Pyramid Legs</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={espMaxPyramid}
                    onChange={(e) => setEspMaxPyramid(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-cyan-600 dark:text-cyan-400 mb-1">Pyramid Step (+pts)</label>
                  <input
                    type="number"
                    min={1}
                    step="5"
                    value={espPyramidStepPts}
                    onChange={(e) => setEspPyramidStepPts(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-amber-600 dark:text-amber-400 mb-1">Avg Dip Step (-pts)</label>
                  <input
                    type="number"
                    min={1}
                    step="1"
                    value={espAvgDipPts}
                    onChange={(e) => setEspAvgDipPts(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-rose-600 dark:text-rose-400 mb-1">Max Fund Risk (&lt;1%)</label>
                  <input
                    type="number"
                    min={0.1}
                    max={0.99}
                    step="0.05"
                    value={espMaxRiskPct}
                    onChange={(e) => setEspMaxRiskPct(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-emerald-600 dark:text-emerald-400 mb-1">Single Leg TP (+pts)</label>
                  <input
                    type="number"
                    min={5}
                    step="5"
                    value={espSingleTpPts}
                    onChange={(e) => setEspSingleTpPts(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-emerald-600 dark:text-emerald-400 mb-1">Multi-Leg Net TP (+pts)</label>
                  <input
                    type="number"
                    min={5}
                    step="5"
                    value={espPyramidNetTpPts}
                    onChange={(e) => setEspPyramidNetTpPts(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-emerald-600 dark:text-emerald-400 mb-1">High Trail Dip (-pts)</label>
                  <input
                    type="number"
                    min={1}
                    step="1"
                    value={espTrailDipPts}
                    onChange={(e) => setEspTrailDipPts(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 pt-4 cursor-pointer text-[11px] text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={espTrailFlatAnchor}
                    onChange={(e) => setEspTrailFlatAnchor(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Trail +${config.espSpacingUsd ?? 50} anchor on dips</span>
                </label>
              </div>

              {result?.gridStepDesc && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>{result.gridStepDesc}</span>
                  <span>
                    Risk Cap:{' '}
                    <strong className="text-rose-600 dark:text-rose-400">
                      {config.espMaxRiskPct?.toFixed(2)}% ({fmtMoney((config.initialCapital * (config.espMaxRiskPct ?? 0.95)) / 100)})
                    </strong>
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Grid Bot Specific Settings */}
          {isGrid && strategyId !== 'esp_grid' && (
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Grid Corridor &amp; Spacing
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => resetGridRange(8)}
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Auto-Range (Recent 200 Bars)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Lower Price Bound</label>
                  <input
                    type="number"
                    step="any"
                    value={gridLower}
                    onChange={(e) => setGridLower(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Upper Price Bound</label>
                  <input
                    type="number"
                    step="any"
                    value={gridUpper}
                    onChange={(e) => setGridUpper(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Grid Count (3–60)</label>
                  <input
                    type="number"
                    min={3}
                    max={60}
                    value={gridCount}
                    onChange={(e) => setGridCount(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Out-of-Range Stop (%)</label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={gridStopLossOutsidePct}
                    onChange={(e) => setGridStopLossOutsidePct(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </div>
              </div>

              {strategyId === 'grid_futures' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Futures Bias</label>
                    <select
                      value={gridBias}
                      onChange={(e) => setGridBias(e.target.value as GridFuturesBias)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="neutral">Neutral Grid</option>
                      <option value="long">Long Bias Grid</option>
                      <option value="short">Short Bias Grid</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Leverage (1x–25x)</label>
                    <input
                      type="number"
                      min={1}
                      max={25}
                      step="1"
                      value={gridLeverage}
                      onChange={(e) => setGridLeverage(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                    />
                  </div>
                </div>
              )}

              {result?.gridStepDesc && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>
                    Spacing: <strong>{result.gridStepDesc}</strong>
                  </span>
                  <span>
                    Allocation / Grid:{' '}
                    <strong>
                      {fmtMoney(
                        (config.initialCapital * (strategyId === 'grid_futures' ? config.gridLeverage : 1)) /
                          config.gridCount
                      )}
                    </strong>
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Parameter Grid Optimizer & 70/30 Walk-Forward Heatmap */}
      {showOptimizer && optGrid && (
        <section className="td-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Grid className="w-4 h-4 text-indigo-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Parameter Grid Heatmap &amp; Walk-Forward ({activeMeta.name})
                </h3>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Rows: {optGrid.rowParamLabel} × Columns: {optGrid.colParamLabel} · Walk-forward split: {optGrid.splitBarIdx} In-Sample / {optGrid.totalBars - optGrid.splitBarIdx} Out-of-Sample bars. Click any cell to load parameters.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!isGrid && (
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 text-[11px]">
                  {(
                    [
                      ['strategy', 'Strategy / Risk Params'],
                      ['scaling', 'Pyramid × Average %'],
                    ] as const
                  ).map(([modeKey, lbl]) => (
                    <button
                      key={modeKey}
                      type="button"
                      onClick={() => setOptMode(modeKey)}
                      className={`px-2.5 py-1 rounded cursor-pointer font-medium whitespace-nowrap ${
                        optMode === modeKey
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              )}

              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 text-[11px]">
                {(
                  [
                    ['netReturnPct', 'Net Return %'],
                    ['profitFactor', 'Profit Factor'],
                    ['winRatePct', 'Win Rate %'],
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setOptMetric(m)}
                    className={`px-2.5 py-1 rounded cursor-pointer font-medium whitespace-nowrap ${
                      optMetric === m
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-8 overflow-x-auto">
              <table className="w-full text-xs font-mono tabular-nums border-collapse">
                <thead>
                  <tr>
                    <th className="p-2 text-left text-[10px] font-sans uppercase tracking-wider text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      {optGrid.rowParamLabel} \ {optGrid.colParamLabel}
                    </th>
                    {optGrid.colValues.map((cv) => (
                      <th
                        key={cv}
                        className="p-2 text-center text-[11px] font-semibold text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800"
                      >
                        {cv}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {optGrid.cells.map((row, ri) => (
                    <tr key={optGrid.rowValues[ri]}>
                      <td className="p-2 text-left font-semibold text-slate-700 dark:text-slate-200 border-b border-slate-100 dark:border-slate-800/70">
                        {optGrid.rowValues[ri]}
                      </td>
                      {row.map((cell) => {
                        if (!cell.valid) {
                          return (
                            <td
                              key={`${ri}-${cell.colIdx}`}
                              className="p-1.5 text-center text-slate-300 dark:text-slate-700 border-b border-slate-100 dark:border-slate-800/70"
                            >
                              —
                            </td>
                          );
                        }
                        const isBest =
                          optGrid.bestCell?.rowIdx === cell.rowIdx && optGrid.bestCell?.colIdx === cell.colIdx;
                        const isSelected =
                          selectedOptCell?.rowIdx === cell.rowIdx && selectedOptCell?.colIdx === cell.colIdx;
                        const metricVal = cell[optMetric];
                        const isPositive =
                          optMetric === 'netReturnPct'
                            ? metricVal > 0
                            : optMetric === 'profitFactor'
                              ? metricVal >= 1.2
                              : metricVal >= 50;
                        const tone = isPositive
                          ? metricVal >= (optMetric === 'netReturnPct' ? 15 : optMetric === 'profitFactor' ? 1.8 : 60)
                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                            : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
                          : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20';

                        return (
                          <td
                            key={`${ri}-${cell.colIdx}`}
                            className="p-1 border-b border-slate-100 dark:border-slate-800/70"
                          >
                            <button
                              type="button"
                              onClick={() => applyOptCell(cell)}
                              className={`w-full px-2 py-1.5 rounded border text-center cursor-pointer transition-all ${tone} ${
                                isSelected ? 'ring-2 ring-indigo-500' : 'hover:opacity-90'
                              }`}
                              title={`${cell.totalTrades} trades · OOS ${cell.oosReturnPct >= 0 ? '+' : ''}${cell.oosReturnPct.toFixed(1)}%`}
                            >
                              <div className="font-bold">
                                {optMetric === 'netReturnPct'
                                  ? `${metricVal >= 0 ? '+' : ''}${metricVal.toFixed(1)}%`
                                  : optMetric === 'profitFactor'
                                    ? metricVal.toFixed(2)
                                    : `${metricVal.toFixed(0)}%`}
                              </div>
                              <div className="text-[9px] opacity-75">
                                {isBest ? 'BEST · ' : ''}
                                {cell.totalTrades}T
                              </div>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Selected Cell Walk-Forward Summary */}
            <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Walk-Forward Validation
                </span>
                {optGrid.bestCell && (
                  <button
                    type="button"
                    onClick={() => applyOptCell(optGrid.bestCell!)}
                    className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-semibold cursor-pointer hover:bg-indigo-700"
                  >
                    Apply Best
                  </button>
                )}
              </div>

              {selectedOptCell ? (
                <div className="space-y-2 font-mono tabular-nums">
                  <div className="text-slate-900 dark:text-slate-100 font-bold">
                    {optGrid.rowParamLabel}: {selectedOptCell.rowLabel} · {optGrid.colParamLabel}: {selectedOptCell.colLabel}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-400">In-Sample (70%)</div>
                      <div
                        className={`text-sm font-bold ${
                          selectedOptCell.isReturnPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {fmtSignedPct(selectedOptCell.isReturnPct)}
                      </div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-400">Out-of-Sample (30%)</div>
                      <div
                        className={`text-sm font-bold ${
                          selectedOptCell.oosReturnPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {fmtSignedPct(selectedOptCell.oosReturnPct)}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        PF {selectedOptCell.oosProfitFactor.toFixed(2)} · {selectedOptCell.oosTrades}T
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-200 dark:border-slate-800">
                    <span>Full PF: {selectedOptCell.profitFactor.toFixed(2)}</span>
                    <span>Win: {selectedOptCell.winRatePct.toFixed(1)}%</span>
                    <span>DD: -{selectedOptCell.maxDrawdownPct.toFixed(1)}%</span>
                  </div>
                </div>
              ) : (
                <div className="text-slate-400">Select a cell to inspect walk-forward metrics.</div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Compare All Presets Leaderboard */}
      {showCompare && comparison.length > 0 && (
        <section className="td-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                All-{comparison.length} Strategy &amp; Grid Leaderboard ({loadedMeta?.sym} · {loadedMeta?.tf})
              </h3>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Click any row to inspect its equity curve, overlay &amp; fills
            </span>
          </div>

          <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white dark:bg-slate-900">
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-3 text-left">Strategy</th>
                  <th className="py-2 px-2 text-left">Type</th>
                  <th className="py-2 px-2 text-right">Net Return</th>
                  <th className="py-2 px-2 text-right">Net Profit</th>
                  <th className="py-2 px-2 text-right">vs B&amp;H Alpha</th>
                  <th className="py-2 px-2 text-right">Win Rate</th>
                  <th className="py-2 px-2 text-right">Profit Factor</th>
                  <th className="py-2 px-2 text-right">Max DD</th>
                  <th className="py-2 px-2 text-right">Scale Adds</th>
                  <th className="py-2 pl-2 text-right">Trades / Cycles</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                {comparison.map((row) => {
                  const selected = row.strategyId === strategyId;
                  return (
                    <tr
                      key={row.strategyId}
                      onClick={() => setStrategyId(row.strategyId)}
                      className={`cursor-pointer transition-colors ${
                        selected
                          ? 'bg-blue-50/70 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2 pr-3 font-sans font-semibold text-slate-900 dark:text-slate-100">
                        {row.strategyName}
                      </td>
                      <td className="py-2 px-2 font-sans text-[11px] text-slate-500">
                        {row.isGrid ? 'Grid Bot' : 'Pre-Built'}
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-semibold ${
                          row.netReturnPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {fmtSignedPct(row.netReturnPct)}
                      </td>
                      <td className="py-2 px-2 text-right">{fmtMoney(row.netProfitUsd)}</td>
                      <td
                        className={`py-2 px-2 text-right ${
                          row.alphaPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {fmtSignedPct(row.alphaPct)}
                      </td>
                      <td className="py-2 px-2 text-right">{row.winRatePct.toFixed(1)}%</td>
                      <td className="py-2 px-2 text-right">{row.profitFactor.toFixed(2)}</td>
                      <td className="py-2 px-2 text-right text-rose-600 dark:text-rose-400">
                        -{row.maxDrawdownPct.toFixed(2)}%
                      </td>
                      <td className="py-2 px-2 text-right text-[11px] text-slate-500">
                        {row.isGrid && row.strategyId !== 'esp_grid'
                          ? '—'
                          : `${row.pyramidAddsTotal ?? 0}P / ${row.averageAddsTotal ?? 0}A`}
                      </td>
                      <td className="py-2 pl-2 text-right">{row.totalTrades}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Results Dashboard */}
      {result && (
        <>
          {/* KPI Strip */}
          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="td-card p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Final Equity</div>
              <div
                className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                  result.netProfitUsd >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {fmtMoney(result.finalEquity)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {fmtMoney(result.netProfitUsd)} ({fmtSignedPct(result.netReturnPct)})
              </div>
            </div>

            <div className="td-card p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Alpha vs Buy &amp; Hold</div>
              <div
                className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                  result.alphaPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {fmtSignedPct(result.alphaPct)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                B&amp;H: {fmtSignedPct(result.buyHoldReturnPct)}
              </div>
            </div>

            <div className="td-card p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {result.isGrid ? 'Grid Cycles Completed' : 'Win Rate'}
              </div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {result.isGrid ? result.totalTrades : `${result.winRatePct.toFixed(1)}%`}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {result.wins}W / {result.losses}L ({result.totalTrades} total)
                {((result.pyramidAddsTotal ?? 0) > 0 || (result.averageAddsTotal ?? 0) > 0) && (
                  <span className="block text-[10px] text-cyan-600 dark:text-cyan-400">
                    Scale: +{result.pyramidAddsTotal ?? 0}P / +{result.averageAddsTotal ?? 0}A ({(result.avgLegsPerTrade ?? 1).toFixed(1)}x legs)
                  </span>
                )}
              </div>
            </div>

            <div className="td-card p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Profit Factor</div>
              <div className="text-base font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400 mt-0.5">
                {result.profitFactor.toFixed(2)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                Expectancy: {fmtMoney(result.expectancyUsd)}
              </div>
            </div>

            <div className="td-card p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Max Drawdown</div>
              <div className="text-base font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
                -{result.maxDrawdownPct.toFixed(2)}%
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                -{fmtMoney(result.maxDrawdownUsd)} peak drop
              </div>
            </div>

            <div className="td-card p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {result.isGrid ? 'Grid Realized / Unrlzd' : 'Sharpe & Fees'}
              </div>
              {result.isGrid ? (
                <>
                  <div className="text-sm font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {fmtMoney(result.realizedGridProfitUsd || 0)}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Open PnL: {fmtMoney(result.unrealizedPnlUsd || 0)}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {result.sharpeApprox.toFixed(2)}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Fees paid: {fmtMoney(result.totalFeesUsd)}
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Deep Quant Analytics Strip: Sortino, Calmar, Streaks, Exposure, Long vs Short Split */}
          <section className="td-card px-4 py-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
            <div>
              <div className="text-[10px] font-sans text-slate-400 uppercase tracking-wider">Sortino / Calmar</div>
              <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {result.sortinoApprox.toFixed(2)} / {result.calmarApprox.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-400 uppercase tracking-wider">Avg R:R (Win/Loss)</div>
              <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {result.rewardToRisk.toFixed(2)} R
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-400 uppercase tracking-wider">Exposure / Hold</div>
              <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {result.exposurePct.toFixed(1)}% · {result.avgHoldBars.toFixed(1)}b
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-400 uppercase tracking-wider">Max Streaks (W/L)</div>
              <div className="font-bold mt-0.5">
                <span className="text-emerald-600 dark:text-emerald-400">{result.maxConsecWins}W</span>
                <span className="text-slate-400"> / </span>
                <span className="text-rose-600 dark:text-rose-400">{result.maxConsecLosses}L</span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-400 uppercase tracking-wider">Long Split</div>
              <div className="font-bold mt-0.5 truncate">
                <span className={result.longStats.netPnlUsd >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                  {fmtMoney(result.longStats.netPnlUsd)}
                </span>
                <span className="text-[10px] text-slate-400 ml-1">
                  ({result.longStats.trades}T · {result.longStats.winRatePct.toFixed(0)}%)
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-400 uppercase tracking-wider">Short Split</div>
              <div className="font-bold mt-0.5 truncate">
                <span className={result.shortStats.netPnlUsd >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                  {fmtMoney(result.shortStats.netPnlUsd)}
                </span>
                <span className="text-[10px] text-slate-400 ml-1">
                  ({result.shortStats.trades}T · {result.shortStats.winRatePct.toFixed(0)}%)
                </span>
              </div>
            </div>
          </section>

          {result.stoppedOutByBoundary && (
            <div className="td-card p-3 border-amber-300 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300">
              Grid emergency out-of-range stop boundary triggered during the test window and liquidated open grid inventory to protect capital.
            </div>
          )}

          {/* Interactive Linked Charts: Equity Curve + Price/Grid Overlay */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="td-card p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Equity Curve vs Buy &amp; Hold
                </span>
                {hoverInspect?.eqPt ? (
                  <div className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums">
                    <span className="text-slate-400">{fmtT(hoverInspect.eqPt.t)}</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {fmtMoney(hoverInspect.eqPt.equity)}
                    </span>
                    <span className="text-slate-400">B&amp;H {fmtMoney(hoverInspect.eqPt.buyHoldEquity)}</span>
                    <span className="text-rose-500">DD -{hoverInspect.eqPt.drawdownPct.toFixed(2)}%</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <span
                        className={`w-2.5 h-0.5 ${
                          result.netProfitUsd >= 0 ? 'bg-emerald-500' : 'bg-rose-500'
                        }`}
                      />
                      Strategy
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-0.5 bg-slate-400" />
                      Buy &amp; Hold
                    </span>
                  </div>
                )}
              </div>
              <canvas
                ref={equityCanvasRef}
                onMouseMove={(e) => handleCanvasHover(e, result.equityCurve.length)}
                onMouseLeave={() => setChartHoverIdx(null)}
                className="w-full h-60 block cursor-crosshair"
              />
            </div>

            <div className="td-card p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {result.isGrid
                    ? 'Price Action & Grid Levels Fill Density'
                    : 'Price Action & Signals (+P/+A Scale Markers)'}
                </span>
                {hoverInspect ? (
                  <div className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums">
                    <span className="text-slate-400">{fmtT(hoverInspect.bar.t)}</span>
                    <span className="font-bold text-sky-600 dark:text-sky-400">{fp(hoverInspect.bar.c)}</span>
                    {hoverInspect.matchingTrade && (
                      <span className={hoverInspect.matchingTrade.netPnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                        #{hoverInspect.matchingTrade.id} {hoverInspect.matchingTrade.side} ({fmtMoney(hoverInspect.matchingTrade.netPnlUsd)})
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-[11px] font-mono text-slate-500">
                    {result.isGrid
                      ? `${result.gridLevels?.length || 0} lines`
                      : `${result.trades.length} trades · ${result.pyramidAddsTotal ?? 0}P / ${result.averageAddsTotal ?? 0}A`}
                  </span>
                )}
              </div>
              <canvas
                ref={priceCanvasRef}
                onMouseMove={(e) => handleCanvasHover(e, candles.length)}
                onMouseLeave={() => setChartHoverIdx(null)}
                className="w-full h-60 block cursor-crosshair"
              />
            </div>
          </section>

          {/* Grid Levels Heatmap Table (only for Grid Strategies) */}
          {result.isGrid && result.gridLevels && result.gridLevels.length > 0 && (
            <section className="td-card p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Grid Levels Activity ({result.gridLevels.length} price lines · Total Fees{' '}
                  {fmtMoney(result.totalFeesUsd)})
                </h3>
                <span className="text-[11px] font-mono text-slate-500">
                  {result.gridStepDesc}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-56 overflow-y-auto pr-1">
                {result.gridLevels.map((lvl) => (
                  <div
                    key={lvl.index}
                    className={`p-2 rounded-lg border text-[11px] font-mono tabular-nums ${
                      lvl.fills > 0
                        ? 'border-emerald-300/70 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40'
                    }`}
                  >
                    <div className="flex justify-between text-slate-500">
                      <span>#{lvl.index}</span>
                      <span>{lvl.fills} fills</span>
                    </div>
                    <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                      {fp(lvl.price)}
                    </div>
                    {lvl.holdingQty > 0 && (
                      <div className="text-[10px] text-blue-600 dark:text-blue-400 mt-0.5">
                        Open lot: {lvl.holdingQty.toFixed(4)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Executed Trades / Grid Cycles Log */}
          <section className="td-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {result.isGrid ? 'Completed Grid Cycles & Stops' : 'Executed Trade Log'} (
                {filteredTrades.length})
              </h3>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden text-xs">
                  {(['all', 'wins', 'losses'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setTradeFilter(f)}
                      className={`px-2.5 py-1 capitalize cursor-pointer ${
                        tradeFilter === f
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-semibold'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={exportCsv}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {filteredTrades.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                No completed trades match the current filter and parameter range.
              </p>
            ) : (
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="py-2 pr-2 text-left">#</th>
                      <th className="py-2 px-2 text-left">Side / Type</th>
                      <th className="py-2 px-2 text-center">Legs</th>
                      <th className="py-2 px-2 text-right">Lot</th>
                      <th className="py-2 px-2 text-left">Entry Time</th>
                      <th className="py-2 px-2 text-right">Avg Entry</th>
                      <th className="py-2 px-2 text-left">Exit Time</th>
                      <th className="py-2 px-2 text-right">Exit</th>
                      <th className="py-2 px-2 text-right">Fees</th>
                      <th className="py-2 px-2 text-right">Net PnL</th>
                      <th className="py-2 pl-2 text-left">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                    {filteredTrades.slice(0, 250).map((t) => {
                      const pyr = t.pyramids ?? 0;
                      const avg = t.averages ?? 0;
                      const legs = t.legs ?? 1;
                      const scaleTip = t.scaleEvents?.length
                        ? t.scaleEvents.map((e) => `${e.kind === 'PYRAMID' ? '+P' : '+A'} @ ${fp(e.price)} (${fmtT(e.t)})`).join(' · ')
                        : 'Single base entry';
                      return (
                        <tr
                          key={t.id}
                          onMouseEnter={() => setChartHoverIdx(t.entryIdx)}
                          onMouseLeave={() => setChartHoverIdx(null)}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                        >
                          <td className="py-1.5 pr-2 text-slate-400">{t.id}</td>
                          <td className="py-1.5 px-2 font-sans font-semibold">
                            <span
                              className={
                                t.side === 'LONG' || t.side === 'GRID_CYCLE'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }
                            >
                              {t.side === 'GRID_CYCLE' ? 'GRID' : t.side}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-center" title={scaleTip}>
                            {legs > 1 ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold">
                                <span>{legs}L</span>
                                {pyr > 0 && <span className="text-cyan-600 dark:text-cyan-400">+{pyr}P</span>}
                                {avg > 0 && <span className="text-amber-600 dark:text-amber-400">+{avg}A</span>}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">1L</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-right text-slate-600 dark:text-slate-300">
                            {t.qty.toFixed(3)}
                          </td>
                          <td className="py-1.5 px-2 text-slate-500">{fmtT(t.entryTime)}</td>
                          <td className="py-1.5 px-2 text-right">{fp(t.entryPrice)}</td>
                          <td className="py-1.5 px-2 text-slate-500">{fmtT(t.exitTime)}</td>
                          <td className="py-1.5 px-2 text-right">{fp(t.exitPrice)}</td>
                          <td className="py-1.5 px-2 text-right text-slate-500">
                            {fmtMoney(t.feesUsd)}
                          </td>
                          <td
                            className={`py-1.5 px-2 text-right font-semibold ${
                              t.netPnlUsd >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {fmtMoney(t.netPnlUsd)} ({fmtSignedPct(t.pnlPct)})
                          </td>
                          <td className="py-1.5 pl-2 font-sans text-slate-600 dark:text-slate-300">
                            {t.reason}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {filteredTrades.length > 250 && (
                  <p className="text-[11px] text-slate-500 pt-2">
                    Showing latest 250 fills. Export CSV for all {filteredTrades.length} fills.
                  </p>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
