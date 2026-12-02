import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as LWC from 'lightweight-charts';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Award,
  ExternalLink,
  History,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { BreakoutSetup, BreakoutTimeframe, BrokerProfile, Candle } from '../types';
import { loadKlines } from '../services/marketApi';
import { applyFastCandleDelta, subscribeFastBinanceCandles } from '../services/binanceWs';
import {
  SCAN_TIMEFRAMES,
  buildRiskRewardSuggestion,
  computeVolatilityAlert,
  fmtSetupPrice,
  runHistoricalBreakoutBacktest,
} from '../utils/breakoutScanner';
import { MON, fmtT, pad2, timeParts } from '../utils/format';

/* eslint-disable @typescript-eslint/no-explicit-any */

interface BreakoutLiveChartProps {
  setup: BreakoutSetup;
  theme: 'slate' | 'paper';
  maxRiskUsd: number;
  broker: BrokerProfile;
  showHistoricalBreakouts: boolean;
  onToggleHistoricalBreakouts: (next: boolean) => void;
  showWinRate: boolean;
  onToggleWinRate: (next: boolean) => void;
  onVolatilityAlert?: (msg: string) => void;
  onOpenMainChart?: (sym: string, tf: string, mkt: 'spot' | 'fut') => void;
}

function getCssColors(theme: 'slate' | 'paper') {
  const isDark = theme === 'slate';
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    bg: v('--chart') || (isDark ? '#0b0f17' : '#ffffff'),
    grid: v('--grid') || (isDark ? '#151c28' : '#f1f5f9'),
    mute: v('--mute') || (isDark ? '#94a3b8' : '#64748b'),
    line: v('--line') || (isDark ? '#1e293b' : '#e2e8f0'),
    up: v('--up') || (isDark ? '#10b981' : '#059669'),
    down: v('--down') || (isDark ? '#ef4444' : '#dc2626'),
  };
}

function lwTick(t: number, type: number): string {
  const d = timeParts(t * 1000);
  if (type === 0) return String(d.year);
  if (type === 1) return MON[d.month - 1] || '';
  if (type === 2) return `${pad2(d.day)} ${MON[d.month - 1] || ''}`;
  return `${pad2(d.hour)}:${pad2(d.minute)}`;
}

export const BreakoutLiveChart: React.FC<BreakoutLiveChartProps> = ({
  setup,
  theme,
  maxRiskUsd,
  broker,
  showHistoricalBreakouts,
  onToggleHistoricalBreakouts,
  showWinRate,
  onToggleWinRate,
  onVolatilityAlert,
  onOpenMainChart,
}) => {
  const [activeTf, setActiveTf] = useState<BreakoutTimeframe>(setup.tf);
  const [activeMarket, setActiveMarket] = useState<'spot' | 'fut'>(setup.market);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingDeep, setLoadingDeep] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [liveState, setLiveState] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [reloadTick, setReloadTick] = useState<number>(0);

  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<any>(null);
  const candleSeriesRef = useRef<any>(null);
  const volSeriesRef = useRef<any>(null);
  const volAvgSeriesRef = useRef<any>(null);
  const priceLinesRef = useRef<any[]>([]);
  const histLineSeriesRef = useRef<any[]>([]);
  const fittedKeyRef = useRef<string>('');
  const prevHistToggleRef = useRef<boolean>(showHistoricalBreakouts);
  const fetchedDeepKeyRef = useRef<string>('');
  const notifiedVolKeyRef = useRef<string>('');

  // Sync suggested timeframe & market when selecting a different setup
  useEffect(() => {
    setActiveTf(setup.tf);
    setActiveMarket(setup.market);
    fittedKeyRef.current = '';
  }, [setup.id, setup.tf, setup.market]);

  // Fetch initial candles (1000 bars for historical backtesting) + subscribe to combined fast Binance WebSocket (@kline + @aggTrade)
  useEffect(() => {
    let alive = true;
    let stopWs: (() => void) | null = null;

    const loadAndStream = async () => {
      setLoading(true);
      setError('');
      setLiveState('connecting');

      let chosenMkt: 'spot' | 'fut' = activeMarket;
      let loaded: Candle[] = [];
      try {
        loaded = await loadKlines(setup.symbol, activeTf, 1000, chosenMkt);
      } catch {
        const altMkt: 'spot' | 'fut' = chosenMkt === 'fut' ? 'spot' : 'fut';
        try {
          loaded = await loadKlines(setup.symbol, activeTf, 1000, altMkt);
          chosenMkt = altMkt;
          if (alive) setActiveMarket(altMkt);
        } catch (err) {
          if (!alive) return;
          setLoading(false);
          setLiveState('error');
          setError(err instanceof Error ? err.message : 'Unable to load chart candles');
          return;
        }
      }

      if (!alive) return;
      setCandles(loaded);
      setLoading(false);

      stopWs = subscribeFastBinanceCandles(
        {
          symbol: setup.symbol,
          tf: activeTf,
          market: chosenMkt,
          throttleMs: 85,
        },
        {
          onStatus: (st) => {
            if (alive) setLiveState(st);
          },
          onDelta: (delta) => {
            if (!alive) return;
            setCandles((prev) => applyFastCandleDelta(prev, delta, 2000));
          },
        }
      );
    };

    loadAndStream();

    return () => {
      alive = false;
      stopWs?.();
    };
  }, [setup.symbol, activeTf, activeMarket, reloadTick]);

  // Freeze backtest recomputation key on closed bars + lot/cap/setup so live ticks remain 60fps
  const closedTailStamp = candles.length >= 2 ? candles[candles.length - 2].t : 0;
  const backtestCandlesRef = useRef<Candle[]>([]);
  backtestCandlesRef.current = candles;

  const backtest = useMemo(() => {
    const srcCandles = backtestCandlesRef.current;
    return runHistoricalBreakoutBacktest(srcCandles, setup, activeTf, maxRiskUsd, broker);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup.symbol, setup.lotSize, maxRiskUsd, activeTf, broker, candles.length, closedTailStamp]);

  // If Show Win Rate is enabled and 1000 bars yield fewer than 50 breakout signals, backfill one older 1000-bar batch
  useEffect(() => {
    if (!showWinRate || loading || candles.length < 900 || candles.length >= 1900) return;
    if (backtest.total >= 50) return;
    const key = `${setup.symbol}|${activeTf}|${activeMarket}`;
    if (fetchedDeepKeyRef.current === key) return;
    fetchedDeepKeyRef.current = key;

    let alive = true;
    const earliestTs = candles[0].t;
    setLoadingDeep(true);
    loadKlines(setup.symbol, activeTf, 1000, activeMarket, undefined, earliestTs - 1)
      .then((older) => {
        if (!alive || !older.length) return;
        setCandles((prev) => {
          const seen = new Set(older.map((c) => c.t));
          const merged = [...older, ...prev.filter((c) => !seen.has(c.t))].sort((a, b) => a.t - b.t);
          return merged.slice(-2000);
        });
      })
      .catch(() => {
        // ignore if historical depth ends earlier on listing
      })
      .finally(() => {
        if (alive) setLoadingDeep(false);
      });

    return () => {
      alive = false;
    };
  }, [showWinRate, loading, candles.length, backtest.total, setup.symbol, activeTf, activeMarket]);

  const rrSuggestion = useMemo(
    () => buildRiskRewardSuggestion(setup, backtest, maxRiskUsd),
    [setup, backtest, maxRiskUsd]
  );

  const volAlert = useMemo(
    () => computeVolatilityAlert(candles, setup),
    [candles, setup]
  );

  useEffect(() => {
    if (!onVolatilityAlert) return;
    if (volAlert.regime !== 'EXTREME_SPIKE' && volAlert.regime !== 'SQUEEZE') return;
    const key = `${setup.symbol}|${activeTf}|${volAlert.regime}`;
    if (notifiedVolKeyRef.current === key) return;
    notifiedVolKeyRef.current = key;
    onVolatilityAlert(`${setup.label} (${activeTf}): ${volAlert.title}`);
  }, [setup.symbol, setup.label, activeTf, volAlert.regime, volAlert.title, onVolatilityAlert]);

  // Initialize Lightweight Chart instance once
  useEffect(() => {
    const host = hostRef.current;
    if (!host || chartRef.current) return;
    const C = getCssColors(theme);
    const chart = LWC.createChart(host, {
      autoSize: true,
      layout: {
        background: { type: LWC.ColorType.Solid, color: C.bg },
        textColor: C.mute,
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: C.grid },
        horzLines: { color: C.grid },
      },
      crosshair: {
        mode: 0,
        vertLine: { color: C.mute, labelBackgroundColor: C.mute, style: 3, width: 1 },
        horzLine: { color: C.mute, labelBackgroundColor: C.mute, style: 3, width: 1 },
      },
      rightPriceScale: {
        borderColor: C.line,
        minimumWidth: 76,
        scaleMargins: { top: 0.08, bottom: 0.25 },
      },
      timeScale: {
        borderColor: C.line,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        minBarSpacing: 2,
        tickMarkFormatter: lwTick as any,
      },
      localization: { timeFormatter: (t: number) => fmtT(t * 1000) },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: true,
        axisDoubleClickReset: true,
      },
    });

    const candleSeries = chart.addCandlestickSeries({
      priceLineVisible: true,
      lastValueVisible: true,
      borderVisible: false,
      upColor: C.up,
      downColor: C.down,
      wickUpColor: C.up,
      wickDownColor: C.down,
    });

    const volSeries = chart.addHistogramSeries({
      priceScaleId: 'vol',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('vol').applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });

    const volAvgSeries = chart.addLineSeries({
      priceScaleId: 'vol',
      color: '#f59e0b',
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current = volSeries;
    volAvgSeriesRef.current = volAvgSeries;

    return () => {
      priceLinesRef.current = [];
      histLineSeriesRef.current = [];
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volSeriesRef.current = null;
      volAvgSeriesRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update theme colors smoothly
  useEffect(() => {
    const ch = chartRef.current;
    const cs = candleSeriesRef.current;
    if (!ch || !cs) return;
    const C = getCssColors(theme);
    ch.applyOptions({
      layout: {
        background: { type: LWC.ColorType.Solid, color: C.bg },
        textColor: C.mute,
      },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.line },
      timeScale: { borderColor: C.line },
    });
    cs.applyOptions({
      upColor: C.up,
      downColor: C.down,
      wickUpColor: C.up,
      wickDownColor: C.down,
    });
  }, [theme]);

  // Apply candles, volume histogram + avg line, active lines/markers, and historical breakout overlays
  useEffect(() => {
    const ch = chartRef.current;
    const cs = candleSeriesRef.current;
    const vs = volSeriesRef.current;
    const vas = volAvgSeriesRef.current;
    if (!ch || !cs || !vs || !vas) return;

    // Clean previous bounded historical level segments
    for (const hs of histLineSeriesRef.current) {
      try {
        ch.removeSeries(hs);
      } catch {
        // ignore
      }
    }
    histLineSeriesRef.current = [];

    if (!candles.length) {
      cs.setData([]);
      vs.setData([]);
      vas.setData([]);
      cs.setMarkers([]);
      return;
    }

    const C = getCssColors(theme);
    const refPrice = candles[candles.length - 1].c;
    const prec = refPrice >= 1000 ? 2 : refPrice >= 50 ? 2 : refPrice >= 1 ? 3 : refPrice >= 0.05 ? 4 : 6;
    cs.applyOptions({
      priceFormat: { type: 'price', precision: prec, minMove: Math.pow(10, -prec) },
    });

    cs.setData(
      candles.map((b) => ({
        time: Math.floor(b.t / 1000) as any,
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
      }))
    );

    vs.setData(
      candles.map((b) => ({
        time: Math.floor(b.t / 1000) as any,
        value: b.v,
        color: b.c >= b.o ? 'rgba(16, 185, 129, 0.52)' : 'rgba(239, 68, 68, 0.52)',
      }))
    );

    // 20-bar Simple Moving Average of Volume for spike confirmation visibility
    const volAvgData: { time: any; value: number }[] = [];
    for (let i = 0; i < candles.length; i++) {
      const start = Math.max(0, i - 19);
      let sum = 0;
      for (let j = start; j <= i; j++) sum += candles[j].v;
      volAvgData.push({
        time: Math.floor(candles[i].t / 1000) as any,
        value: sum / (i - start + 1),
      });
    }
    vas.setData(volAvgData);

    // Rebuild Active Horizontal Breakout Level, Entry, SL, and T1/T2/T3 Exit PriceLines
    for (const pl of priceLinesRef.current) {
      try {
        cs.removePriceLine(pl);
      } catch {
        // ignore
      }
    }
    priceLinesRef.current = [];

    const addLine = (
      price: number,
      color: string,
      lineStyle: number,
      lineWidth: 1 | 2 | 3,
      title: string
    ) => {
      if (!Number.isFinite(price) || price <= 0) return;
      const pl = cs.createPriceLine({
        price,
        color,
        lineWidth,
        lineStyle,
        axisLabelVisible: true,
        title,
      });
      priceLinesRef.current.push(pl);
    };

    const levelDiffPct = Math.abs(setup.levelPrice - setup.entryPrice) / setup.entryPrice;
    if (levelDiffPct > 0.0005) {
      addLine(
        setup.levelPrice,
        '#f59e0b',
        LWC.LineStyle.Dashed,
        1,
        `BO LVL (${setup.levelTouches}T)`
      );
    }

    addLine(setup.entryPrice, '#3b82f6', LWC.LineStyle.Solid, 2, `ENTRY (${setup.side})`);

    addLine(
      setup.stopLoss,
      '#ef4444',
      LWC.LineStyle.Solid,
      2,
      `SL -$${setup.appliedRiskUsd.toFixed(2)} ${setup.slMode === 'CAPPED' ? `($${maxRiskUsd.toFixed(0)} Cap)` : '(Calc)'}`
    );

    addLine(
      setup.target1,
      '#10b981',
      LWC.LineStyle.Dashed,
      2,
      `T1 +$${setup.expectedReturnT1Usd.toFixed(2)}`
    );
    addLine(
      setup.target2,
      '#059669',
      LWC.LineStyle.Dashed,
      1,
      `T2 +$${setup.expectedReturnT2Usd.toFixed(2)}`
    );
    addLine(
      setup.target3,
      '#14b8a6',
      LWC.LineStyle.Dotted,
      1,
      `T3 +$${setup.expectedReturnT3Usd.toFixed(2)}`
    );

    // Series markers: optionally add historical breakout triggers first, then active setup markers (precedence)
    const markerMap = new Map<number, any>();
    const candleSecSet = new Set(candles.map((b) => Math.floor(b.t / 1000)));
    const isLong = setup.side === 'LONG';

    if (showHistoricalBreakouts && backtest.signals.length > 0) {
      const recentHist = backtest.signals.slice(-14);
      for (const sig of recentHist) {
        const startSec = Math.floor(sig.levelStartTime / 1000);
        const endSec = Math.floor(sig.levelEndTime / 1000);
        const triggerSec = Math.floor(sig.barTime / 1000);

        const segColor =
          sig.outcome === 'WIN_T2'
            ? '#10b981'
            : sig.outcome === 'WIN_T1'
              ? '#22c55e'
              : sig.outcome === 'LOSS'
                ? '#ef4444'
                : '#f59e0b';

        if (candleSecSet.has(startSec) && candleSecSet.has(endSec) && endSec > startSec) {
          try {
            const levelSeg = ch.addLineSeries({
              color: segColor,
              lineWidth: 2,
              lineStyle: LWC.LineStyle.Dashed,
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
            });
            levelSeg.setData([
              { time: startSec as any, value: sig.levelPrice },
              { time: endSec as any, value: sig.levelPrice },
            ]);
            histLineSeriesRef.current.push(levelSeg);
          } catch {
            // ignore out-of-range time segment
          }
        }

        if (candleSecSet.has(triggerSec)) {
          const sigLong = sig.side === 'LONG';
          const outcomeTag =
            sig.outcome === 'WIN_T2'
              ? `+${sig.realizedR}R T2`
              : sig.outcome === 'WIN_T1'
                ? `+${sig.realizedR}R T1`
                : sig.outcome === 'LOSS'
                  ? '-1R SL'
                  : `${sig.realizedR >= 0 ? '+' : ''}${sig.realizedR}R`;
          markerMap.set(triggerSec, {
            time: triggerSec as any,
            position: sigLong ? 'belowBar' : 'aboveBar',
            color: segColor,
            shape: sigLong ? 'arrowUp' : 'arrowDown',
            size: 1,
            text: `H ${outcomeTag}`,
          });
        }
      }
    }

    if (activeTf === setup.tf) {
      for (const touchMs of setup.touchBarTimes || []) {
        const sec = Math.floor(touchMs / 1000);
        if (!candleSecSet.has(sec)) continue;
        markerMap.set(sec, {
          time: sec as any,
          position: isLong ? 'aboveBar' : 'belowBar',
          color: '#f59e0b',
          shape: 'circle',
          size: 1,
          text: 'T',
        });
      }

      const boSec = Math.floor((setup.breakoutBarTime || candles[candles.length - 1].t) / 1000);
      const targetSec = candleSecSet.has(boSec)
        ? boSec
        : Math.floor(candles[candles.length - 1].t / 1000);

      markerMap.set(targetSec, {
        time: targetSec as any,
        position: isLong ? 'belowBar' : 'aboveBar',
        color: setup.status === 'BREAKOUT' ? (isLong ? C.up : C.down) : '#f59e0b',
        shape: isLong ? 'arrowUp' : 'arrowDown',
        size: 2,
        text:
          setup.status === 'BREAKOUT'
            ? `BO ${setup.side} · ${setup.rvol.toFixed(1)}x`
            : `NEAR ${setup.side}`,
      });
    }

    const sortedMarkers = [...markerMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, m]) => m);
    cs.setMarkers(sortedMarkers);

    // Adjust visible bars nicely on initial setup load OR when Show Historical Breakouts is toggled
    const fitKey = `${setup.id}|${activeTf}`;
    const toggleChanged = prevHistToggleRef.current !== showHistoricalBreakouts;
    prevHistToggleRef.current = showHistoricalBreakouts;

    if (fittedKeyRef.current !== fitKey || toggleChanged) {
      fittedKeyRef.current = fitKey;
      const n = candles.length;
      const span = showHistoricalBreakouts ? 185 : 85;
      try {
        ch.timeScale().setVisibleLogicalRange({
          from: Math.max(0, n - span),
          to: n + 4,
        });
      } catch {
        ch.timeScale().fitContent();
      }
    }
  }, [candles, setup, activeTf, theme, maxRiskUsd, showHistoricalBreakouts, backtest]);

  const liveBar = candles.length ? candles[candles.length - 1] : null;
  const livePrice = liveBar?.c ?? setup.currentPrice;

  const liveRvol = useMemo(() => {
    if (candles.length < 15) return setup.rvol;
    const base = candles.slice(-22, -1).map((c) => c.v).filter((v) => v > 0);
    const avg = base.length ? base.reduce((a, b) => a + b, 0) / base.length : 0;
    if (!avg || !liveBar) return setup.rvol;
    return Number((liveBar.v / avg).toFixed(2));
  }, [candles, liveBar, setup.rvol]);

  const handleFitView = useCallback(() => {
    const ch = chartRef.current;
    if (!ch || !candles.length) return;
    const span = showHistoricalBreakouts ? 185 : 85;
    try {
      const n = candles.length;
      ch.timeScale().setVisibleLogicalRange({
        from: Math.max(0, n - span),
        to: n + 4,
      });
    } catch {
      ch.timeScale().fitContent();
    }
  }, [candles.length, showHistoricalBreakouts]);

  const isLong = setup.side === 'LONG';
  const verdictTone =
    rrSuggestion.verdict === 'FAVORABLE'
      ? 'text-emerald-600 dark:text-emerald-400'
      : rrSuggestion.verdict === 'SELECTIVE'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-rose-600 dark:text-rose-400';

  return (
    <section className="td-card overflow-hidden">
      {/* Breakout Chart Header Strip */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
              {setup.symbol}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {setup.name} · {activeMarket === 'fut' ? 'USD-M Futures' : 'Spot'}
            </span>
          </div>

          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">|</span>

          <div className="flex items-center gap-1.5 font-mono text-xs">
            <span
              className={`inline-flex items-center gap-0.5 font-bold ${
                isLong
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {isLong ? (
                <ArrowUpRight className="w-3.5 h-3.5" />
              ) : (
                <ArrowDownRight className="w-3.5 h-3.5" />
              )}
              {setup.status} {setup.side}
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              on suggested <strong className="text-slate-900 dark:text-slate-100">{setup.tf}</strong>
            </span>
          </div>

          <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">·</span>

          <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
            <span className="font-bold text-slate-900 dark:text-slate-100">
              {fmtSetupPrice(livePrice)}
            </span>
            <span
              className={`text-[11px] font-semibold ${
                liveState === 'live'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : liveState === 'error'
                    ? 'text-rose-500'
                    : 'text-amber-500'
              }`}
            >
              {liveState === 'live' ? 'Live' : liveState === 'error' ? 'Error' : 'Connecting…'}
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-600 dark:text-slate-300">
              Bar Vol {Math.max(setup.rvol, liveRvol).toFixed(2)}x ({setup.volumeConfirmation})
            </span>
          </div>
        </div>

        {/* Timeframe Selector + Historical & Win Rate Toggles + Chart Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleWinRate(!showWinRate)}
            aria-pressed={showWinRate}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
              showWinRate
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
            title="Calculate historical win rate for this asset over the last 50 breakout signals"
          >
            <Award className="w-3.5 h-3.5" />
            <span>Show Win Rate</span>
            {backtest.decided > 0 && (
              <span
                className={`font-mono text-[10px] tabular-nums ${
                  showWinRate ? 'text-emerald-100' : 'text-slate-400'
                }`}
              >
                ({backtest.winRatePct}%)
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onToggleHistoricalBreakouts(!showHistoricalBreakouts)}
            aria-pressed={showHistoricalBreakouts}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
              showHistoricalBreakouts
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
            title="Overlay past detected breakout levels & win/loss outcomes on chart"
          >
            <History className="w-3.5 h-3.5" />
            <span>Show Historical Breakouts</span>
            {backtest.total > 0 && (
              <span
                className={`font-mono text-[10px] ${
                  showHistoricalBreakouts ? 'text-blue-100' : 'text-slate-400'
                }`}
              >
                ({backtest.total})
              </span>
            )}
          </button>

          <div
            role="group"
            aria-label="Breakout chart timeframe"
            className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5"
          >
            {SCAN_TIMEFRAMES.map((t) => {
              const isSelected = activeTf === t;
              const isSuggested = setup.tf === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    fittedKeyRef.current = '';
                    setActiveTf(t);
                  }}
                  title={isSuggested ? `Suggested breakout timeframe (${t})` : `Switch chart to ${t}`}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-blue-600 text-white'
                      : isSuggested
                        ? 'text-amber-600 dark:text-amber-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {t}
                  {isSuggested && !isSelected ? '*' : ''}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleFitView}
            title="Reset zoom to breakout window"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Fit</span>
          </button>

          <button
            type="button"
            onClick={() => {
              fittedKeyRef.current = '';
              setReloadTick((x) => x + 1);
            }}
            title="Reload live chart feed"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {onOpenMainChart && (
            <button
              type="button"
              onClick={() => onOpenMainChart(setup.symbol, activeTf, activeMarket)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <span>Full Chart</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Chart Canvas */}
      <div className="relative w-full h-[calc(100vh-210px)] [@supports(height:100dvh)]:h-[calc(100dvh-210px)] min-h-[460px] sm:h-[480px] lg:h-[540px]">
        <div ref={hostRef} className="w-full h-full" />
        {loading && candles.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/75 dark:bg-slate-950/75 text-xs font-mono text-slate-500">
            Loading {setup.symbol} ({activeTf}) live breakout chart…
          </div>
        )}
        {error && candles.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/80 dark:bg-slate-950/80 text-xs font-mono text-rose-500 px-4 text-center">
            {error}
          </div>
        )}
      </div>

      {/* Trade Plan Legend Bar under Live Chart */}
      <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs font-mono tabular-nums">
        <div>
          <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            Breakout Level ({setup.levelTouches}T)
          </div>
          <div className="font-bold text-slate-900 dark:text-slate-100">
            {fmtSetupPrice(setup.levelPrice)}
          </div>
        </div>

        <div>
          <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
            Entry ({setup.lotSize} lot)
          </div>
          <div className="font-bold text-slate-900 dark:text-slate-100">
            {fmtSetupPrice(setup.entryPrice)}
          </div>
        </div>

        <div>
          <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
            Stop Loss ({setup.slMode === 'CAPPED' ? `$${maxRiskUsd.toFixed(0)} Cap` : 'Calc SL'})
          </div>
          <div className="font-bold text-rose-600 dark:text-rose-400">
            {fmtSetupPrice(setup.stopLoss)} (-${setup.appliedRiskUsd.toFixed(2)})
          </div>
        </div>

        <div>
          <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            Exit T1 ({setup.riskRewardT1}R)
          </div>
          <div className="font-bold text-emerald-600 dark:text-emerald-400">
            {fmtSetupPrice(setup.target1)} (+${setup.expectedReturnT1Usd.toFixed(2)})
          </div>
        </div>

        <div>
          <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            Exit T2 ({setup.riskRewardT2}R)
          </div>
          <div className="font-bold text-emerald-600 dark:text-emerald-400">
            {fmtSetupPrice(setup.target2)} (+${setup.expectedReturnT2Usd.toFixed(2)})
          </div>
        </div>

        <div>
          <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-teal-600 dark:text-teal-400">
            Exit T3 Runner
          </div>
          <div className="font-bold text-teal-600 dark:text-teal-400">
            {fmtSetupPrice(setup.target3)} (+${setup.expectedReturnT3Usd.toFixed(2)})
          </div>
        </div>
      </div>

      {/* Broker Margin, Contract Rate & Charges Strip */}
      <div className="px-4 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Broker: <strong className="text-slate-900 dark:text-slate-100">{broker.name}</strong>
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span>
            Rate (@0.01):{' '}
            <strong>${setup.pointsPerDollarAt001 ?? 100} move = $1</strong>
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span>
            Margin Blocked:{' '}
            <strong className="text-blue-600 dark:text-blue-400">
              ${(setup.marginBlockedUsd ?? 0).toFixed(2)}
            </strong>{' '}
            <span className="text-slate-400">(Px×{setup.lotSize}÷{setup.marginDivisor ?? 1})</span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Est. Charges:{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              ${(setup.estChargesUsd ?? 0).toFixed(2)}
            </strong>
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span>
            Net T1:{' '}
            <strong className="text-emerald-600 dark:text-emerald-400">
              +${Math.max(0, setup.expectedReturnT1Usd - (setup.estChargesUsd ?? 0)).toFixed(2)}
            </strong>
          </span>
        </div>
      </div>

      {/* Volatility Alert Strip */}
      <div
        className={`px-4 py-2 border-t flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-xs ${
          volAlert.regime === 'EXTREME_SPIKE'
            ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
            : volAlert.regime === 'SQUEEZE'
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
              : volAlert.regime === 'ELEVATED'
                ? 'border-orange-500/25 bg-orange-500/5 text-orange-800 dark:text-orange-200'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30 text-slate-600 dark:text-slate-300'
        }`}
      >
        <div className="flex items-start sm:items-center gap-2">
          {volAlert.regime === 'EXTREME_SPIKE' || volAlert.regime === 'ELEVATED' ? (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0 text-rose-500 dark:text-rose-400" />
          ) : (
            <Activity
              className={`w-4 h-4 shrink-0 mt-0.5 sm:mt-0 ${
                volAlert.regime === 'SQUEEZE' ? 'text-amber-500' : 'text-slate-400'
              }`}
            />
          )}
          <div>
            <span className="font-semibold">{volAlert.title}</span>
            <span className="mx-1.5 opacity-50" aria-hidden="true">·</span>
            <span className="text-[11px] opacity-90">{volAlert.detail}</span>
            {volAlert.slWarning && (
              <div className="text-[11px] font-medium text-rose-600 dark:text-rose-300 mt-0.5">
                {volAlert.slWarning}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums shrink-0">
          <span>
            ATR(14): <strong>{fmtSetupPrice(volAlert.atr14)}</strong> ({volAlert.atrPct.toFixed(2)}%)
          </span>
          <span>
            ATR Exp: <strong>{volAlert.atrExpansion.toFixed(2)}x</strong>
          </span>
          <span>
            BB Width: <strong>{volAlert.bbWidthPct.toFixed(2)}%</strong> ({volAlert.bbWidthPercentile}th pct)
          </span>
          <span>
            SL/ATR: <strong>{volAlert.slToAtrRatio.toFixed(2)}×</strong>
          </span>
        </div>
      </div>

      {/* Show Win Rate Panel (Last 50 Breakout Signals for current asset + TF) */}
      {showWinRate && (
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-emerald-50/35 dark:bg-emerald-950/15 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Historical Win Rate — {setup.symbol} ({activeTf})
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                Based on {backtest.total >= 50 ? 'last 50' : `last ${backtest.total}/50`} breakout signals ({candles.length} bars{loadingDeep ? ' · loading history…' : ''})
              </span>
            </div>
            <div className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
              Breakeven R:R {rrSuggestion.breakevenWinPct}% · Net Edge{' '}
              <strong
                className={
                  backtest.winRatePct >= rrSuggestion.breakevenWinPct
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }
              >
                {backtest.decided > 0
                  ? `${backtest.winRatePct - rrSuggestion.breakevenWinPct >= 0 ? '+' : ''}${backtest.winRatePct - rrSuggestion.breakevenWinPct}%`
                  : '—'}
              </strong>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono tabular-nums">
            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-2.5 py-2">
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                Overall Win Rate
              </div>
              <div
                className={`text-base font-bold ${
                  backtest.winRatePct >= rrSuggestion.breakevenWinPct
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {backtest.decided > 0 ? `${backtest.winRatePct}%` : '—'}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {backtest.winsT1}W / {backtest.losses}L ({backtest.decided} closed)
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-2.5 py-2">
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                LONG Breakout Win %
              </div>
              <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                {backtest.longDecided > 0 ? `${backtest.longWinRatePct}%` : '—'}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {backtest.longDecided} decided longs
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-2.5 py-2">
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                SHORT Breakout Win %
              </div>
              <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                {backtest.shortDecided > 0 ? `${backtest.shortWinRatePct}%` : '—'}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {backtest.shortDecided} decided shorts
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-2.5 py-2">
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                Vol-Confirmed Win %
              </div>
              <div className="text-base font-bold text-blue-600 dark:text-blue-400">
                {backtest.volConfirmedTotal > 0 ? `${backtest.volConfirmedWinRatePct}%` : '—'}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {backtest.volConfirmedTotal} vol-aligned
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-2.5 py-2">
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                T2 Full Target Hit
              </div>
              <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                {backtest.decided > 0 ? `${backtest.t2HitRatePct}%` : '—'}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {backtest.winsT2} reached T2 · MFE {backtest.avgMfeR}R
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-2.5 py-2">
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                Expectancy / Signal
              </div>
              <div
                className={`text-base font-bold ${
                  backtest.expectancyUsd >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {backtest.decided > 0
                  ? `${backtest.expectancyUsd >= 0 ? '+' : '-'}$${Math.abs(backtest.expectancyUsd).toFixed(2)}`
                  : '—'}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {backtest.avgR >= 0 ? '+' : ''}
                {backtest.avgR}R avg ({setup.lotSize} lot)
              </div>
            </div>
          </div>

          {backtest.signals.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 mr-1.5">
                Last {backtest.signals.length} Sequence:
              </span>
              {backtest.signals.map((sig) => {
                const badgeClass =
                  sig.outcome === 'WIN_T2'
                    ? 'bg-emerald-600 text-white'
                    : sig.outcome === 'WIN_T1'
                      ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                      : sig.outcome === 'LOSS'
                        ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                        : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30';
                const sym =
                  sig.outcome === 'WIN_T2'
                    ? 'T2'
                    : sig.outcome === 'WIN_T1'
                      ? 'W'
                      : sig.outcome === 'LOSS'
                        ? 'L'
                        : '•';
                return (
                  <span
                    key={sig.id}
                    title={`${fmtT(sig.barTime)} · ${sig.side} Lvl ${fmtSetupPrice(sig.levelPrice)} · RVOL ${sig.rvol}x · ${sig.outcome} (${sig.realizedR >= 0 ? '+' : ''}${sig.realizedR}R)`}
                    className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded text-[9px] font-mono font-bold ${badgeClass}`}
                  >
                    {sym}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Historical Backtest Accuracy (when Show Historical Breakouts is ON and Show Win Rate is OFF) + Risk/Reward Suggestions */}
      <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
        {showHistoricalBreakouts && !showWinRate && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800/80 font-mono tabular-nums">
            <div>
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                Past Breakouts ({activeTf})
              </div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {backtest.total} signals ({backtest.decided} closed)
              </div>
            </div>

            <div>
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                T1 Win Rate
              </div>
              <div
                className={`font-bold ${
                  backtest.winRatePct >= rrSuggestion.breakevenWinPct
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {backtest.decided > 0
                  ? `${backtest.winRatePct}% (${backtest.winsT1}W / ${backtest.losses}L)`
                  : '—'}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                T2 Runner Hit Rate
              </div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {backtest.decided > 0 ? `${backtest.t2HitRatePct}% (${backtest.winsT2} hits)` : '—'}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                Vol-Confirmed Edge
              </div>
              <div className="font-bold text-blue-600 dark:text-blue-400">
                {backtest.volConfirmedTotal > 0
                  ? `${backtest.volConfirmedWinRatePct}% (${backtest.volConfirmedTotal} trades)`
                  : 'No vol sample'}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                Avg Realized / Peak MFE
              </div>
              <div
                className={`font-bold ${
                  backtest.avgR >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {backtest.decided > 0
                  ? `${backtest.avgR >= 0 ? '+' : ''}${backtest.avgR}R · Peak ${backtest.avgMfeR}R`
                  : '—'}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                Expectancy ({setup.lotSize} lot)
              </div>
              <div
                className={`font-bold ${
                  backtest.expectancyUsd >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {backtest.decided > 0
                  ? `${backtest.expectancyUsd >= 0 ? '+' : '-'}$${Math.abs(backtest.expectancyUsd).toFixed(2)} / trade`
                  : '—'}
              </div>
            </div>
          </div>
        )}

        {/* Data-Driven Risk / Reward Suggestions */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Risk / Reward Suggestion
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className={`font-mono text-xs font-bold ${verdictTone}`}>
                {rrSuggestion.verdict}
              </span>
            </div>
            <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
              {rrSuggestion.headline}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px] leading-relaxed">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-2.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200 mb-0.5">
                Target &amp; Exit Plan
              </div>
              <div className="text-slate-600 dark:text-slate-400">{rrSuggestion.targetPlan}</div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-2.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200 mb-0.5">
                Risk &amp; Lot Sizing
              </div>
              <div className="text-slate-600 dark:text-slate-400">{rrSuggestion.riskPlan}</div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-2.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200 mb-0.5">
                Volume Confirmation Filter
              </div>
              <div className="text-slate-600 dark:text-slate-400">{rrSuggestion.volumeAdvice}</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
