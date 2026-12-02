import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Download,
  ExternalLink,
  FlaskConical,
  Grid,
  Grid3X3,
  Layers,
  Play,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { BrokerProfile, Candle, PageSheetTable, SimPrefillTarget, SymbolSource } from '../types';
import { loadKlines } from '../services/marketApi';
import { useAppData } from '../contexts/AppDataContext';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import {
  BACKTEST_STRATEGIES,
  BacktestConfig,
  BacktestDirection,
  BacktestResult,
  BacktestStrategyId,
  GridFuturesBias,
  OptimizeCell,
  OptimizeGridResult,
  defaultGridBoundsFromCandles,
  isGridStrategy,
  runAllStrategyComparison,
  runParameterGridOptimization,
  runStrategyBacktest,
} from '../utils/backtestEngine';
import { BROKERS_UPDATED_EVENT, readActiveBrokerId, readBrokerProfiles } from '../utils/brokerConfig';
import { downloadLocal, fmtT, fp } from '../utils/format';

export interface StrategyBacktesterProps {
  activeSym: string;
  activeSrc?: 'bn' | 'yf' | 'nse';
  activeMarket?: 'spot' | 'fut';
  theme: 'slate' | 'paper';
  onSelectSymbol?: (sym: string, src: SymbolSource, explicitMkt?: 'spot' | 'fut') => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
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

const TF_OPTIONS = ['5m', '15m', '30m', '1h', '4h', '1d'] as const;
const BAR_OPTIONS = [250, 500, 1000] as const;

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

function fmtMoney(v: number): string {
  if (!Number.isFinite(v)) return '$0.00';
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtSignedPct(v: number): string {
  if (!Number.isFinite(v)) return '0.00%';
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
}

export const StrategyBacktester: React.FC<StrategyBacktesterProps> = ({
  activeSym,
  activeSrc,
  activeMarket,
  theme,
  onSelectSymbol,
  onSimulateSymbol,
  onToast,
}) => {
  const { addSimAlert } = useAppData();
  const initial = useMemo(
    () => inferInitialAsset(activeSym, activeSrc, activeMarket),
    [activeSym, activeSrc, activeMarket]
  );

  // Market & data selection
  const [symbol, setSymbol] = useState<string>(initial.sym);
  const [customSymInput, setCustomSymInput] = useState<string>(initial.sym);
  const [market, setMarket] = useState<'auto' | 'yf'>(initial.mkt);
  const [tf, setTf] = useState<string>('1h');
  const [barLimit, setBarLimit] = useState<number>(500);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedMeta, setLoadedMeta] = useState<{ sym: string; tf: string; mkt: string; count: number } | null>(null);

  // Strategy selection & config
  const [strategyId, setStrategyId] = useState<BacktestStrategyId>('ema_cross');
  const [initialCapital, setInitialCapital] = useState<string>('10000');
  const [positionSizePct, setPositionSizePct] = useState<string>('95');
  const [feeMode, setFeeMode] = useState<'exchange' | string>('exchange');
  const [feeBps, setFeeBps] = useState<string>('5');
  const [slippageBps, setSlippageBps] = useState<string>('2');
  const [direction, setDirection] = useState<BacktestDirection>('both');
  const [stopLossPct, setStopLossPct] = useState<string>('2.5');
  const [takeProfitPct, setTakeProfitPct] = useState<string>('5');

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

  // Comparison, Optimizer & trade log controls
  const [showCompare, setShowCompare] = useState<boolean>(false);
  const [showOptimizer, setShowOptimizer] = useState<boolean>(false);
  const [optMetric, setOptMetric] = useState<'netReturnPct' | 'profitFactor' | 'winRatePct'>('netReturnPct');
  const [selectedOptCell, setSelectedOptCell] = useState<OptimizeCell | null>(null);
  const [tradeFilter, setTradeFilter] = useState<'all' | 'wins' | 'losses'>('all');

  const equityCanvasRef = useRef<HTMLCanvasElement>(null);
  const priceCanvasRef = useRef<HTMLCanvasElement>(null);
  const fetchSeqRef = useRef<number>(0);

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
      positionSizePct: Math.min(100, Math.max(5, Number(positionSizePct) || 95)),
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
      gridCount: Math.min(60, Math.max(3, Math.floor(Number(gridCount) || 14))),
      gridLower: Number(gridLower) || 0,
      gridUpper: Number(gridUpper) || 0,
      gridBias,
      gridLeverage: Math.min(25, Math.max(1, Number(gridLeverage) || 3)),
      gridStopLossOutsidePct: Math.max(0, Number(gridStopLossOutsidePct) || 0),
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
    gridCount,
    gridLower,
    gridUpper,
    gridBias,
    gridLeverage,
    gridStopLossOutsidePct,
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
      return runParameterGridOptimization(candles, config);
    } catch {
      return null;
    }
  }, [showOptimizer, candles, config]);

  useEffect(() => {
    setSelectedOptCell(optGrid?.bestCell || null);
  }, [optGrid]);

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
    if (p.stopLossPct != null) setStopLossPct(String(p.stopLossPct));
    if (p.takeProfitPct != null) setTakeProfitPct(String(p.takeProfitPct));
    if (p.gridCount != null) setGridCount(String(p.gridCount));
    if (p.gridStopLossOutsidePct != null) setGridStopLossOutsidePct(String(p.gridStopLossOutsidePct));
    setSelectedOptCell(cell);
    onToast?.(
      `Applied ${optGrid?.rowParamLabel}=${cell.rowLabel}, ${optGrid?.colParamLabel}=${cell.colLabel} (${cell.netReturnPct >= 0 ? '+' : ''}${cell.netReturnPct.toFixed(2)}%)`
    );
  };

  const activeMeta = useMemo(
    () => BACKTEST_STRATEGIES.find((s) => s.id === strategyId) || BACKTEST_STRATEGIES[0],
    [strategyId]
  );

  const isGrid = isGridStrategy(strategyId);

  const filteredTrades = useMemo(() => {
    if (!result) return [];
    if (tradeFilter === 'wins') return result.trades.filter((t) => t.netPnlUsd > 0);
    if (tradeFilter === 'losses') return result.trades.filter((t) => t.netPnlUsd <= 0);
    return result.trades;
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
      'Entry Time',
      'Exit Time',
      'Entry Price',
      'Exit Price',
      'Qty',
      'Notional USD',
      'Gross PnL USD',
      'Fees USD',
      'Net PnL USD',
      'Return %',
      'Reason',
    ].join(',');
    const lines = result.trades.map((t) =>
      [
        t.id,
        t.side,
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
      `${loadedMeta?.sym || symbol}_${strategyId}_backtest.csv`,
      [header, ...lines].join('\n'),
      'text/csv'
    );
    onToast?.(`Exported ${result.trades.length} backtest fills.`);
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
    };

    draw();
    window.addEventListener('resize', draw);
    return () => window.removeEventListener('resize', draw);
  }, [result, theme]);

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

      // Classic strategy markers (entries & exits)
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
    };

    draw();
    window.addEventListener('resize', draw);
    return () => window.removeEventListener('resize', draw);
  }, [candles, result, theme]);

  const classicStrategies = useMemo(
    () => BACKTEST_STRATEGIES.filter((s) => s.category === 'classic'),
    []
  );
  const gridStrategies = useMemo(
    () => BACKTEST_STRATEGIES.filter((s) => s.category === 'grid'),
    []
  );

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
              Test pre-built trend, momentum, mean-reversion, and arithmetic/geometric/futures grid bots on real OHLCV history.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchCandles(symbol, tf, barLimit, market)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white cursor-pointer transition-colors"
            >
              {loading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>{loading ? 'Loading Bars…' : 'Reload & Run'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowOptimizer((v) => !v)}
              disabled={candles.length < 25}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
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
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                showCompare
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>{showCompare ? 'Hide Comparison' : 'Compare All 10 Presets'}</span>
            </button>

            {onSimulateSymbol && candles.length > 0 && (
              <button
                type="button"
                onClick={handleSimulateSignal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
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
        <div className="td-card p-4 lg:col-span-5 space-y-3">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Activity className="w-3.5 h-3.5 text-blue-500" />
              <span>Pre-Built Strategies (7)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
              {classicStrategies.map((s) => {
                const active = strategyId === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStrategyId(s.id)}
                    className={`text-left px-3 py-2 rounded-lg border cursor-pointer transition-colors ${
                      active
                        ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {s.name}
                      </span>
                      <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        {s.tagline}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Grid3X3 className="w-3.5 h-3.5 text-emerald-500" />
              <span>Grid Bot Strategies (3)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
              {gridStrategies.map((s) => {
                const active = strategyId === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStrategyId(s.id)}
                    className={`text-left px-3 py-2 rounded-lg border cursor-pointer transition-colors ${
                      active
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {s.name}
                      </span>
                      <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                        {s.tagline}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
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
          </div>

          {/* Classic Strategy Specific Settings */}
          {!isGrid && (
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Position Size (%)</label>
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
            </div>
          )}

          {/* Grid Bot Specific Settings */}
          {isGrid && (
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
                  className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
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

      {/* Compare All 10 Presets Leaderboard */}
      {showCompare && comparison.length > 0 && (
        <section className="td-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                All-10 Strategy &amp; Grid Leaderboard ({loadedMeta?.sym} · {loadedMeta?.tf})
              </h3>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Click any row to inspect its equity curve, overlay &amp; fills
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-3 text-left">Strategy</th>
                  <th className="py-2 px-2 text-left">Type</th>
                  <th className="py-2 px-2 text-right">Net Return</th>
                  <th className="py-2 px-2 text-right">Net Profit</th>
                  <th className="py-2 px-2 text-right">vs B&amp;H Alpha</th>
                  <th className="py-2 px-2 text-right">Win Rate</th>
                  <th className="py-2 px-2 text-right">Profit Factor</th>
                  <th className="py-2 px-2 text-right">Max DD</th>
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

          {result.stoppedOutByBoundary && (
            <div className="td-card p-3 border-amber-300 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300">
              Grid emergency out-of-range stop boundary triggered during the test window and liquidated open grid inventory to protect capital.
            </div>
          )}

          {/* Visual Charts: Equity Curve + Price/Grid Overlay */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="td-card p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Equity Curve vs Buy &amp; Hold
                </span>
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
              </div>
              <canvas ref={equityCanvasRef} className="w-full h-60 block" />
            </div>

            <div className="td-card p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {result.isGrid
                    ? 'Price Action & Grid Levels Fill Density'
                    : 'Price Action & Entry/Exit Signals'}
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  {result.isGrid
                    ? `${result.gridLevels?.length || 0} lines`
                    : `${result.trades.length} executed trades`}
                </span>
              </div>
              <canvas ref={priceCanvasRef} className="w-full h-60 block" />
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
                      <th className="py-2 px-2 text-left">Entry Time</th>
                      <th className="py-2 px-2 text-right">Entry</th>
                      <th className="py-2 px-2 text-left">Exit Time</th>
                      <th className="py-2 px-2 text-right">Exit</th>
                      <th className="py-2 px-2 text-right">Fees</th>
                      <th className="py-2 px-2 text-right">Net PnL</th>
                      <th className="py-2 pl-2 text-left">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                    {filteredTrades.slice(0, 250).map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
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
                    ))}
                  </tbody>
                </table>
                {filteredTrades.length > 250 && (
                  <p className="text-[11px] text-slate-500 pt-2">
                    Showing first 250 fills. Export CSV for all {filteredTrades.length} fills.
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
