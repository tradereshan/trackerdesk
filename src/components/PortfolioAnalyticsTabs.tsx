import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Briefcase,
  Download,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { Candle, FastInfoRow, SimPrefillTarget, SymbolSource, WatchlistEntry } from '../types';
import { loadKlines } from '../services/marketApi';
import { LiveQuoteResult, fetchLiveQuote, findSnapshotQuote } from '../services/liveQuote';
import { subscribeMiniTickers } from '../services/binanceWs';
import { useAppData } from '../contexts/AppDataContext';
import { downloadLocal, istStamp } from '../utils/format';
import {
  EnrichedHolding,
  RealizedExitItem,
  StressScenarioInput,
  computePortfolioBenchmarkSeries,
  computePortfolioRiskSummary,
  computeRebalancePlan,
  computeStressTestImpact,
} from '../utils/portfolioAnalytics';

function fmtDisp(val: number, cur: 'USD' | 'INR', signed = false): string {
  const abs = Math.abs(val);
  const dec = abs >= 1000 ? 2 : abs >= 1 ? 2 : 4;
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
  const prefix = cur === 'INR' ? '₹' : '$';
  if (!signed) return `${val < 0 ? '-' : ''}${prefix}${formatted}`;
  return `${val > 0 ? '+' : val < 0 ? '-' : ''}${prefix}${formatted}`;
}

const BENCHMARKS: { id: string; sym: string; src: 'yf' | 'auto'; label: string }[] = [
  { id: 'NIFTY50', sym: '^NSEI', src: 'yf', label: 'NIFTY 50' },
  { id: 'SP500', sym: '^GSPC', src: 'yf', label: 'S&P 500' },
  { id: 'BTC', sym: 'BTCUSDT', src: 'auto', label: 'Bitcoin' },
  { id: 'GOLD', sym: 'GC=F', src: 'yf', label: 'Gold Futures' },
];

const BENCH_WINDOWS: { id: '1M' | '3M' | '6M' | '1Y'; days: number; label: string }[] = [
  { id: '1M', days: 30, label: '1M' },
  { id: '3M', days: 90, label: '3M' },
  { id: '6M', days: 180, label: '6M' },
  { id: '1Y', days: 365, label: '1Y' },
];

function toDailyFetchSpec(sym: string, src: SymbolSource): { feedSym: string; market: 'auto' | 'yf' } {
  const clean = sym.trim().toUpperCase();
  if (src === 'bn') return { feedSym: clean, market: 'auto' };
  if (src === 'nse' && !clean.endsWith('.NS') && !clean.endsWith('.BO') && !clean.startsWith('^')) {
    return { feedSym: `${clean}.NS`, market: 'yf' };
  }
  return { feedSym: clean, market: 'yf' };
}

/* ============================================================================
 * 1. BENCHMARK & PERFORMANCE COMPARISON TAB
 * ============================================================================ */
export const PortfolioBenchmarkTab: React.FC<{
  enriched: EnrichedHolding[];
}> = ({ enriched }) => {
  const [benchId, setBenchId] = useState<string>('NIFTY50');
  const [winId, setWinId] = useState<'1M' | '3M' | '6M' | '1Y'>('3M');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [benchCandles, setBenchCandles] = useState<Candle[]>([]);
  const [holdingCandles, setHoldingCandles] = useState<Map<string, Candle[]>>(new Map());

  const benchSpec = BENCHMARKS.find((b) => b.id === benchId) || BENCHMARKS[0];
  const winSpec = BENCH_WINDOWS.find((w) => w.id === winId) || BENCH_WINDOWS[1];

  const loadComparison = useCallback(async () => {
    if (!enriched.length) return;
    setLoading(true);
    setError('');
    try {
      const limit = Math.max(35, winSpec.days + 10);
      const bCandles = await loadKlines(benchSpec.sym, '1d', limit, benchSpec.src);
      const slicedBench = bCandles.slice(-winSpec.days);

      const hMap = new Map<string, Candle[]>();
      const uniqueHoldings = enriched.slice(0, 15);
      await Promise.all(
        uniqueHoldings.map(async (item) => {
          const spec = toDailyFetchSpec(item.holding.symbol, item.holding.source);
          try {
            const c = await loadKlines(spec.feedSym, '1d', limit, spec.market);
            if (c.length >= 3) {
              hMap.set(`${item.holding.source}:${item.holding.symbol.toUpperCase()}`, c);
            }
          } catch {
            // Skip unavailable historical symbol gracefully
          }
        })
      );

      setBenchCandles(slicedBench);
      setHoldingCandles(hMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch historical candles');
    } finally {
      setLoading(false);
    }
  }, [enriched, benchSpec.sym, benchSpec.src, winSpec.days]);

  useEffect(() => {
    void loadComparison();
  }, [loadComparison]);

  const comparison = useMemo(
    () =>
      computePortfolioBenchmarkSeries({
        items: enriched,
        holdingCandles,
        benchmarkCandles: benchCandles,
      }),
    [enriched, holdingCandles, benchCandles]
  );

  // Build SVG path geometry
  const svgGeom = useMemo(() => {
    const pts = comparison.points;
    if (pts.length < 2) return null;
    const W = 760;
    const H = 220;
    const padL = 42;
    const padR = 14;
    const padT = 16;
    const padB = 24;
    const allVals = pts.flatMap((p) => [p.portfolioIndex, p.benchmarkIndex]);
    const minV = Math.min(...allVals, 98);
    const maxV = Math.max(...allVals, 102);
    const span = Math.max(1, maxV - minV);

    const xOf = (i: number) => padL + (i / Math.max(1, pts.length - 1)) * (W - padL - padR);
    const yOf = (v: number) => padT + ((maxV - v) / span) * (H - padT - padB);

    const portPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.portfolioIndex).toFixed(1)}`)
      .join(' ');
    const benchPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.benchmarkIndex).toFixed(1)}`)
      .join(' ');

    return { W, H, padL, padR, padT, padB, minV, maxV, xOf, yOf, portPath, benchPath };
  }, [comparison.points]);

  const activePoint =
    hoverIdx != null && comparison.points[hoverIdx]
      ? comparison.points[hoverIdx]
      : comparison.points[comparison.points.length - 1] || null;

  return (
    <section className="td-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Historical Performance vs Benchmark (Base 100)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Reconstructs current weighted holdings across daily market closes · {comparison.coveredCount}/
            {comparison.totalCount} holdings matched
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
            {BENCHMARKS.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setBenchId(b.id)}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  benchId === b.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs font-mono">
            {BENCH_WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWinId(w.id)}
                className={`px-2 py-1 rounded-md font-semibold cursor-pointer ${
                  winId === w.id
                    ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadComparison()}
            disabled={loading || !enriched.length}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Reload</span>
          </button>
        </div>
      </div>

      {/* Period Risk & Alpha KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
          <div className="text-[11px] text-slate-500">Portfolio ({winId})</div>
          <div
            className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
              comparison.portfolioReturnPct >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {comparison.portfolioReturnPct >= 0 ? '+' : ''}
            {comparison.portfolioReturnPct.toFixed(2)}%
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
          <div className="text-[11px] text-slate-500">{benchSpec.label} ({winId})</div>
          <div
            className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
              comparison.benchmarkReturnPct >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {comparison.benchmarkReturnPct >= 0 ? '+' : ''}
            {comparison.benchmarkReturnPct.toFixed(2)}%
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
          <div className="text-[11px] text-slate-500">Alpha Spread</div>
          <div
            className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
              comparison.alphaPct >= 0
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {comparison.alphaPct >= 0 ? '+' : ''}
            {comparison.alphaPct.toFixed(2)}%
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
          <div className="text-[11px] text-slate-500">Ann. Volatility</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {comparison.annVolPct.toFixed(1)}%
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
          <div className="text-[11px] text-slate-500">Max Drawdown</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-rose-600 dark:text-rose-400 tabular-nums">
            -{comparison.maxDrawdownPct.toFixed(2)}%
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
          <div className="text-[11px] text-slate-500">Sharpe Ratio</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {comparison.sharpeRatio.toFixed(2)}
          </div>
        </div>
      </div>

      {/* SVG Dual Curve */}
      {!enriched.length ? (
        <div className="py-12 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
          Add holdings in Overview &amp; Holdings to plot your portfolio equity curve against benchmarks.
        </div>
      ) : error ? (
        <div className="py-8 text-center text-xs text-rose-500 border border-rose-200 dark:border-rose-900/50 rounded-lg">
          {error}
        </div>
      ) : loading && !svgGeom ? (
        <div className="py-12 text-center text-xs text-slate-400">Loading daily candle histories…</div>
      ) : svgGeom ? (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 bg-slate-50/40 dark:bg-slate-950/40 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5 font-semibold text-blue-600 dark:text-blue-400">
                <span className="w-3 h-0.5 bg-blue-500 inline-block" />
                Portfolio: {activePoint ? activePoint.portfolioIndex.toFixed(2) : '—'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <span className="w-3 h-0.5 bg-amber-500 inline-block" />
                {benchSpec.label}: {activePoint ? activePoint.benchmarkIndex.toFixed(2) : '—'}
              </span>
            </div>
            {activePoint && (
              <span className="text-slate-500">
                {activePoint.dateLabel} · Spread{' '}
                <strong className={activePoint.alphaPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                  {activePoint.alphaPct >= 0 ? '+' : ''}
                  {activePoint.alphaPct.toFixed(2)} pts
                </strong>
              </span>
            )}
          </div>

          <svg
            viewBox={`0 0 ${svgGeom.W} ${svgGeom.H}`}
            className="w-full h-56 overflow-visible select-none"
            onMouseLeave={() => setHoverIdx(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgGeom.W;
              const ratio = (relX - svgGeom.padL) / Math.max(1, svgGeom.W - svgGeom.padL - svgGeom.padR);
              const idx = Math.max(
                0,
                Math.min(comparison.points.length - 1, Math.round(ratio * (comparison.points.length - 1)))
              );
              setHoverIdx(idx);
            }}
          >
            {/* Base 100 dashed reference */}
            <line
              x1={svgGeom.padL}
              x2={svgGeom.W - svgGeom.padR}
              y1={svgGeom.yOf(100)}
              y2={svgGeom.yOf(100)}
              stroke="currentColor"
              className="text-slate-300 dark:text-slate-700"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
            <text
              x={4}
              y={svgGeom.yOf(100) + 3}
              className="fill-slate-400 text-[9px] font-mono"
            >
              100
            </text>
            <text x={4} y={svgGeom.padT + 4} className="fill-slate-400 text-[9px] font-mono">
              {svgGeom.maxV.toFixed(0)}
            </text>
            <text x={4} y={svgGeom.H - svgGeom.padB} className="fill-slate-400 text-[9px] font-mono">
              {svgGeom.minV.toFixed(0)}
            </text>

            {/* Benchmark Curve */}
            <path d={svgGeom.benchPath} fill="none" stroke="#f59e0b" strokeWidth="1.75" strokeDasharray="5 3" />

            {/* Portfolio Curve */}
            <path d={svgGeom.portPath} fill="none" stroke="#2563eb" strokeWidth="2.25" />

            {/* Crosshair */}
            {hoverIdx != null && comparison.points[hoverIdx] && (
              <>
                <line
                  x1={svgGeom.xOf(hoverIdx)}
                  x2={svgGeom.xOf(hoverIdx)}
                  y1={svgGeom.padT}
                  y2={svgGeom.H - svgGeom.padB}
                  stroke="currentColor"
                  className="text-slate-400"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
                <circle
                  cx={svgGeom.xOf(hoverIdx)}
                  cy={svgGeom.yOf(comparison.points[hoverIdx].portfolioIndex)}
                  r="4"
                  fill="#2563eb"
                />
                <circle
                  cx={svgGeom.xOf(hoverIdx)}
                  cy={svgGeom.yOf(comparison.points[hoverIdx].benchmarkIndex)}
                  r="3.5"
                  fill="#f59e0b"
                />
              </>
            )}
          </svg>
        </div>
      ) : (
        <div className="py-10 text-center text-xs text-slate-400">
          Could not align historical dates for your current holdings and benchmark.
        </div>
      )}
    </section>
  );
};

/* ============================================================================
 * 2. TARGET WEIGHT REBALANCE PLANNER TAB
 * ============================================================================ */
export const PortfolioRebalanceTab: React.FC<{
  enriched: EnrichedHolding[];
  displayCur: 'USD' | 'INR';
  usdInr: number;
  targetsPct: Record<string, number>;
  onChangeTarget: (id: string, val: number) => void;
  onBulkTargets: (next: Record<string, number>) => void;
  onSimulateSymbol?: (sym: string, src: SymbolSource, prefill?: Partial<SimPrefillTarget>) => void;
}> = ({ enriched, displayCur, usdInr, targetsPct, onChangeTarget, onBulkTargets, onSimulateSymbol }) => {
  const [freshCash, setFreshCash] = useState<string>('0');

  const freshCashNum = Math.max(0, Number(freshCash) || 0);
  const rows = useMemo(
    () =>
      computeRebalancePlan({
        items: enriched,
        targetsPct,
        freshCashDisp: freshCashNum,
        displayCur,
        usdInr,
      }),
    [enriched, targetsPct, freshCashNum, displayCur, usdInr]
  );

  const sumTargetPct = useMemo(() => rows.reduce((a, r) => a + r.targetWeightPct, 0), [rows]);

  const applyEqualWeight = () => {
    if (!enriched.length) return;
    const eq = Number((100 / enriched.length).toFixed(2));
    const next: Record<string, number> = {};
    enriched.forEach((x, idx) => {
      next[x.holding.id] = idx === enriched.length - 1 ? Number((100 - eq * (enriched.length - 1)).toFixed(2)) : eq;
    });
    onBulkTargets(next);
  };

  const normalizeTargets = () => {
    if (sumTargetPct <= 0) {
      applyEqualWeight();
      return;
    }
    const next: Record<string, number> = {};
    rows.forEach((r) => {
      next[r.holding.id] = Number(((r.targetWeightPct / sumTargetPct) * 100).toFixed(2));
    });
    onBulkTargets(next);
  };

  const resetToCurrent = () => {
    const next: Record<string, number> = {};
    enriched.forEach((x) => {
      next[x.holding.id] = Number(x.weightPct.toFixed(2));
    });
    onBulkTargets(next);
  };

  return (
    <section className="td-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Target Allocation &amp; Rebalance Planner
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Assign target weights to calculate exact BUY / SELL quantities · Total Target:{' '}
            <strong
              className={`font-mono ${
                Math.abs(sumTargetPct - 100) < 0.5
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {sumTargetPct.toFixed(1)}%
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1 bg-slate-50 dark:bg-slate-900">
            <span className="text-slate-500 whitespace-nowrap">+ Cash ({displayCur}):</span>
            <input
              type="number"
              min="0"
              step="any"
              value={freshCash}
              onChange={(e) => setFreshCash(e.target.value)}
              className="w-24 bg-transparent font-mono font-semibold text-slate-900 dark:text-slate-100 focus:outline-none text-right"
            />
          </div>
          <button
            type="button"
            onClick={applyEqualWeight}
            disabled={!enriched.length}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer disabled:opacity-40"
          >
            Equal Weight
          </button>
          <button
            type="button"
            onClick={normalizeTargets}
            disabled={!enriched.length}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer disabled:opacity-40"
          >
            Scale to 100%
          </button>
          <button
            type="button"
            onClick={resetToCurrent}
            disabled={!enriched.length}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer disabled:opacity-40"
          >
            Match Current
          </button>
        </div>
      </div>

      <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="py-2 px-2.5 text-left">Asset</th>
              <th className="py-2 px-2.5 text-right">Current Value</th>
              <th className="py-2 px-2.5 text-right">Current %</th>
              <th className="py-2 px-2.5 text-right">Target %</th>
              <th className="py-2 px-2.5 text-right">Drift</th>
              <th className="py-2 px-2.5 text-right">Action</th>
              <th className="py-2 px-2.5 text-right">Order Value ({displayCur})</th>
              <th className="py-2 px-2.5 text-right">Qty Delta</th>
              <th className="py-2 px-2.5 text-right">Sim</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
            {rows.map((r) => {
              const drift = r.targetWeightPct - r.currentWeightPct;
              return (
                <tr key={r.holding.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                  <td className="py-2 px-2.5 font-mono font-bold text-slate-900 dark:text-slate-100">
                    {r.holding.symbol}
                    <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                      {r.holding.assetClass}
                    </span>
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono">{fmtDisp(r.currentValDisp, displayCur)}</td>
                  <td className="py-2 px-2.5 text-right font-mono text-slate-500">
                    {r.currentWeightPct.toFixed(1)}%
                  </td>
                  <td className="py-2 px-2.5 text-right">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={Number(r.targetWeightPct.toFixed(2))}
                      onChange={(e) => onChangeTarget(r.holding.id, Math.max(0, Number(e.target.value) || 0))}
                      className="w-16 px-1.5 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </td>
                  <td
                    className={`py-2 px-2.5 text-right font-mono ${
                      drift > 0.5
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : drift < -0.5
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {drift >= 0 ? '+' : ''}
                    {drift.toFixed(1)}%
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono font-bold">
                    <span
                      className={
                        r.action === 'BUY'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : r.action === 'SELL'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-400'
                      }
                    >
                      {r.action}
                    </span>
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono font-semibold">
                    {r.action === 'HOLD' ? '—' : fmtDisp(r.deltaDisp, displayCur, true)}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono">
                    {r.action === 'HOLD'
                      ? '—'
                      : `${r.deltaQty >= 0 ? '+' : ''}${Math.abs(r.deltaQty) >= 1 ? r.deltaQty.toFixed(2) : r.deltaQty.toFixed(4)}`}
                  </td>
                  <td className="py-2 px-2.5 text-right">
                    {onSimulateSymbol && r.action !== 'HOLD' && (
                      <button
                        type="button"
                        onClick={() =>
                          onSimulateSymbol(r.holding.symbol, r.holding.source, {
                            side: r.action === 'BUY' ? 'LONG' : 'SHORT',
                            entryPrice: r.livePrice,
                            mode: 'replace',
                          })
                        }
                        title={`Simulate ${r.action} in Paper Simulator`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-emerald-500 hover:text-emerald-600 cursor-pointer font-medium"
                      >
                        <Play className="w-3 h-3" />
                        <span>Sim</span>
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={9} className="py-10 text-center text-slate-400">
                  Add portfolio holdings to plan target allocations and rebalancing orders.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};

/* ============================================================================
 * 3. RISK, CONCENTRATION & STRESS TEST TAB
 * ============================================================================ */
const STRESS_PRESETS: { label: string; shock: StressScenarioInput }[] = [
  { label: 'India Equity -10%', shock: { equityShockPct: -10, cryptoShockPct: 0, commodityShockPct: 0, usdInrShockPct: 1.5 } },
  { label: 'Crypto Flash -25%', shock: { equityShockPct: -2, cryptoShockPct: -25, commodityShockPct: 0, usdInrShockPct: 0 } },
  { label: 'Global Risk-Off', shock: { equityShockPct: -15, cryptoShockPct: -20, commodityShockPct: 6, usdInrShockPct: 2.5 } },
  { label: 'Bull Breakout +15%', shock: { equityShockPct: 12, cryptoShockPct: 20, commodityShockPct: 5, usdInrShockPct: -1 } },
];

export const PortfolioRiskStressTab: React.FC<{
  enriched: EnrichedHolding[];
  totalValDisp: number;
  totalCostDisp: number;
  displayCur: 'USD' | 'INR';
}> = ({ enriched, totalValDisp, totalCostDisp, displayCur }) => {
  const [shock, setShock] = useState<StressScenarioInput>({
    equityShockPct: -10,
    cryptoShockPct: -20,
    commodityShockPct: 5,
    usdInrShockPct: 1.5,
  });

  const risk = useMemo(() => computePortfolioRiskSummary(enriched, totalValDisp), [enriched, totalValDisp]);
  const stress = useMemo(
    () =>
      computeStressTestImpact({
        items: enriched,
        totalCostDisp,
        displayCur,
        shock,
      }),
    [enriched, totalCostDisp, displayCur, shock]
  );

  return (
    <div className="space-y-4">
      {/* Top Concentration & Risk Summary */}
      <section className="td-card p-4 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Concentration, Currency &amp; Stop-Loss Envelope
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Real-time structural risk exposure across position weights, native currency, and configured stops
          </p>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] text-slate-500">HHI Diversification</div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {risk.hhiScore.toLocaleString()}
              <span
                className={`ml-2 text-xs font-semibold ${
                  risk.concentrationTier === 'Diversified'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : risk.concentrationTier === 'Moderate'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {risk.concentrationTier}
              </span>
            </div>
            <div className="font-mono text-[11px] text-slate-400 mt-0.5 tabular-nums">
              Top: {risk.topHoldingSymbol} ({risk.topHoldingPct.toFixed(1)}%) · Top 3: {risk.top3Pct.toFixed(1)}%
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] text-slate-500">Currency Exposure</div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {risk.usdPct.toFixed(0)}% USD / {risk.inrPct.toFixed(0)}% INR
            </div>
            <div className="font-mono text-[11px] text-slate-400 mt-0.5 tabular-nums">
              USD {fmtDisp(risk.usdValueDisp, displayCur)} · INR {fmtDisp(risk.inrValueDisp, displayCur)}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] text-slate-500">Risk if All Stops Hit</div>
            <div className="mt-1 font-mono text-lg font-bold text-rose-600 dark:text-rose-400 tabular-nums">
              {fmtDisp(risk.downsideAtStopsDisp, displayCur)}
            </div>
            <div className="font-mono text-[11px] text-slate-400 mt-0.5 tabular-nums">
              {risk.slProtectedCount}/{enriched.length} holdings have Stop Loss
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] text-slate-500">Upside at Targets</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
              +{fmtDisp(risk.upsideAtTargetsDisp, displayCur)}
            </div>
            <div className="font-mono text-[11px] text-slate-400 mt-0.5 tabular-nums">
              {risk.tpConfiguredCount}/{enriched.length} holdings have Target
            </div>
          </div>
        </div>

        {/* Correlation Cluster Breakdown */}
        {risk.clusters.length > 0 && (
          <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-2.5 text-left">Market Cluster</th>
                  <th className="py-2 px-2.5 text-right">Holdings</th>
                  <th className="py-2 px-2.5 text-right">Exposure ({displayCur})</th>
                  <th className="py-2 px-2.5 text-right">Portfolio Share</th>
                  <th className="py-2 px-2.5 text-left">Tickers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                {risk.clusters.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                    <td className="py-2 px-2.5 font-semibold text-slate-900 dark:text-slate-100">{c.label}</td>
                    <td className="py-2 px-2.5 text-right font-mono">{c.count}</td>
                    <td className="py-2 px-2.5 text-right font-mono">{fmtDisp(c.valueDisp, displayCur)}</td>
                    <td className="py-2 px-2.5 text-right font-mono font-semibold">{c.weightPct.toFixed(1)}%</td>
                    <td className="py-2 px-2.5 font-mono text-[11px] text-slate-500 truncate max-w-[260px]">
                      {c.symbols.join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Interactive Stress Test */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Scenario Stress-Test Simulator
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Shock asset classes and USD/INR rate to estimate real-time Net Worth drawdown or upside
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {STRESS_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => setShock(p.shock)}
                className="px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            { key: 'equityShockPct' as const, label: 'Equities / Indices Shock %', min: -50, max: 50 },
            { key: 'cryptoShockPct' as const, label: 'Crypto Shock %', min: -60, max: 60 },
            { key: 'commodityShockPct' as const, label: 'Commodities Shock %', min: -40, max: 40 },
            { key: 'usdInrShockPct' as const, label: 'USD/INR FX Move %', min: -10, max: 10 },
          ].map((ctrl) => (
            <div key={ctrl.key} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">{ctrl.label}</span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    shock[ctrl.key] > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : shock[ctrl.key] < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {shock[ctrl.key] > 0 ? '+' : ''}
                  {shock[ctrl.key].toFixed(1)}%
                </span>
              </div>
              <input
                type="range"
                min={ctrl.min}
                max={ctrl.max}
                step={0.5}
                value={shock[ctrl.key]}
                onChange={(e) => setShock((prev) => ({ ...prev, [ctrl.key]: Number(e.target.value) }))}
                className="w-full accent-blue-600 cursor-pointer"
              />
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
          <div>
            <div className="text-[11px] text-slate-500">Projected Portfolio Value</div>
            <div className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtDisp(stress.projectedTotalDisp, displayCur)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Scenario Impact</div>
            <div
              className={`font-mono text-lg font-bold tabular-nums ${
                stress.deltaDisp >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {fmtDisp(stress.deltaDisp, displayCur, true)} ({stress.deltaPct >= 0 ? '+' : ''}
              {stress.deltaPct.toFixed(2)}%)
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Projected Net P&amp;L vs Cost</div>
            <div
              className={`font-mono text-lg font-bold tabular-nums ${
                stress.projectedPnlDisp >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {fmtDisp(stress.projectedPnlDisp, displayCur, true)}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

/* ============================================================================
 * 4. WATCHLIST MANAGER & REALIZED EXIT LEDGER TAB
 * ============================================================================ */
export const PortfolioWatchlistAndLedgerTab: React.FC<{
  snapshotRows: FastInfoRow[];
  realizedExits: RealizedExitItem[];
  onDeleteRealized: (id: string) => void;
  onClearRealized: () => void;
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onSimulateSymbol?: (sym: string, src: SymbolSource, prefill?: Partial<SimPrefillTarget>) => void;
  onPrefillHoldingForm: (sym: string, src: SymbolSource, price?: number) => void;
  onToast?: (msg: string) => void;
}> = ({
  snapshotRows,
  realizedExits,
  onDeleteRealized,
  onClearRealized,
  onSelectSymbol,
  onSimulateSymbol,
  onPrefillHoldingForm,
  onToast,
}) => {
  const { watchlist, addWatchlistItem, updateWatchlistItem, removeWatchlistItem, addSimAlert } = useAppData();
  const [wlSym, setWlSym] = useState('');
  const [wlSrc, setWlSrc] = useState<SymbolSource>('nse');
  const [wlQuotes, setWlQuotes] = useState<Map<string, LiveQuoteResult>>(new Map());

  useEffect(() => {
    if (!watchlist.length) return;
    let cancelled = false;
    setWlQuotes((prev) => {
      const next = new Map(prev);
      for (const w of watchlist) {
        const snap = findSnapshotQuote(w.symbol, w.source, snapshotRows);
        if (snap) next.set(`${w.source}:${w.symbol.toUpperCase()}`, snap);
      }
      return next;
    });
    Promise.all(
      watchlist.map(async (w) => {
        const q = await fetchLiveQuote(w.symbol, w.source, snapshotRows, false);
        return [`${w.source}:${w.symbol.toUpperCase()}`, q] as const;
      })
    ).then((res) => {
      if (cancelled) return;
      setWlQuotes((prev) => {
        const next = new Map(prev);
        for (const [k, q] of res) if (q) next.set(k, q);
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [watchlist, snapshotRows]);

  const bnKeys = useMemo(
    () =>
      [...new Set(watchlist.filter((w) => w.source === 'bn').map((w) => w.symbol.toUpperCase()))]
        .sort()
        .join(','),
    [watchlist]
  );

  useEffect(() => {
    if (!bnKeys) return;
    const targetSyms = bnKeys.split(',').filter(Boolean);
    return subscribeMiniTickers((snap) => {
      setWlQuotes((prev) => {
        let dirty = false;
        const next = new Map(prev);
        for (const s of targetSyms) {
          const t = snap.get(s);
          if (!t) continue;
          const k = `bn:${s}`;
          if (next.get(k)?.price === t.price) continue;
          dirty = true;
          next.set(k, {
            symbol: s,
            source: 'bn',
            price: t.price,
            changePct: t.chgPct24h,
            currency: 'USD',
            at: t.eventTime || Date.now(),
          });
        }
        return dirty ? next : prev;
      });
    });
  }, [bnKeys]);

  const handleAddWatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = wlSym.trim().toUpperCase();
    if (!clean) return;
    await addWatchlistItem({ symbol: clean, source: wlSrc, label: clean });
    setWlSym('');
    onToast?.(`Added ${clean} to Watchlist.`);
  };

  const handleExportRealized = () => {
    const header = ['Date', 'Symbol', 'Source', 'Class', 'Qty', 'AvgCost', 'ExitPrice', 'Currency', 'RealizedPnL', 'ReturnPct', 'Notes'];
    const lines = [header.join(',')].concat(
      realizedExits.map((r) =>
        [
          new Date(r.exitedAtMs).toISOString(),
          r.symbol,
          r.source,
          r.assetClass,
          r.qty,
          r.avgCost,
          r.exitPrice,
          r.currency,
          r.realizedPnlNative.toFixed(2),
          r.returnPct.toFixed(2),
          r.notes || '',
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      )
    );
    downloadLocal('portfolio-realized-exits.csv', lines.join('\r\n'), 'text/csv');
  };

  const realizedTotals = useMemo(() => {
    let usd = 0;
    let inr = 0;
    let wins = 0;
    for (const r of realizedExits) {
      if (r.currency === 'INR') inr += r.realizedPnlNative;
      else usd += r.realizedPnlNative;
      if (r.realizedPnlNative >= 0) wins++;
    }
    return { usd, inr, wins };
  }, [realizedExits]);

  return (
    <div className="space-y-4">
      {/* Live Watchlist Desk */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Tracked Watchlist &amp; Quick Alerts ({watchlist.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Symbols pinned from Screeners, TradingView &amp; Scanners · Convert any row into a holding or armed alert
            </p>
          </div>
          <form onSubmit={handleAddWatch} className="flex items-center gap-1.5 text-xs">
            <input
              type="text"
              value={wlSym}
              onChange={(e) => {
                const v = e.target.value;
                setWlSym(v);
                const up = v.trim().toUpperCase();
                if (/USDT$/.test(up)) setWlSrc('bn');
                else if (/=F$|=X$|^\^|\.(NS|BO)$/.test(up)) setWlSrc('yf');
              }}
              placeholder="Add symbol (e.g. BTCUSDT, TCS)"
              className="w-44 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 font-mono"
            />
            <select
              value={wlSrc}
              onChange={(e) => setWlSrc(e.target.value as SymbolSource)}
              className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            >
              <option value="nse">NSE</option>
              <option value="yf">Yahoo</option>
              <option value="bn">Binance</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Pin</span>
            </button>
          </form>
        </div>

        <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2.5 text-left">Symbol</th>
                <th className="py-2 px-2.5 text-left">Label / Notes</th>
                <th className="py-2 px-2.5 text-right">Live Price</th>
                <th className="py-2 px-2.5 text-right">24h / 1D %</th>
                <th className="py-2 px-2.5 text-right">Alert Above</th>
                <th className="py-2 px-2.5 text-right">Alert Below</th>
                <th className="py-2 px-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
              {watchlist.map((w) => {
                const q = wlQuotes.get(`${w.source}:${w.symbol.toUpperCase()}`);
                return (
                  <tr key={w.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                    <td className="py-2 px-2.5 font-mono font-bold text-slate-900 dark:text-slate-100">
                      {w.symbol}
                      <span className="ml-1.5 text-[10px] font-normal text-slate-400 uppercase">{w.source}</span>
                    </td>
                    <td className="py-2 px-2.5 text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                      {w.notes || w.label || '—'}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono font-semibold">
                      {q ? fmtDisp(q.price, q.currency) : '—'}
                    </td>
                    <td
                      className={`py-2 px-2.5 text-right font-mono ${
                        q?.changePct == null
                          ? 'text-slate-400'
                          : q.changePct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {q?.changePct != null ? `${q.changePct >= 0 ? '+' : ''}${q.changePct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-2 px-2.5 text-right">
                      <input
                        type="number"
                        step="any"
                        placeholder="—"
                        defaultValue={w.alertAbove ?? ''}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          void updateWatchlistItem(w.id, { alertAbove: v ? Number(v) : null });
                        }}
                        className="w-20 px-1.5 py-0.5 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                    </td>
                    <td className="py-2 px-2.5 text-right">
                      <input
                        type="number"
                        step="any"
                        placeholder="—"
                        defaultValue={w.alertBelow ?? ''}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          void updateWatchlistItem(w.id, { alertBelow: v ? Number(v) : null });
                        }}
                        className="w-20 px-1.5 py-0.5 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                    </td>
                    <td className="py-2 px-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onPrefillHoldingForm(w.symbol, w.source, q?.price)}
                          title="Buy / Load into Holding Form"
                          className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-blue-500 hover:text-blue-600 cursor-pointer"
                        >
                          <Briefcase className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const liveP = q?.price || 0;
                            const target = w.alertAbove || (liveP > 0 ? Number((liveP * 1.03).toFixed(liveP >= 100 ? 2 : 4)) : 0);
                            if (target <= 0) {
                              onToast?.('Wait for live quote or enter an Alert Above value.');
                              return;
                            }
                            await addSimAlert({
                              symbol: w.symbol.toUpperCase(),
                              source: w.source,
                              targetPrice: target,
                              direction: liveP > 0 && target < liveP ? 'BELOW' : 'ABOVE',
                              label: `Watchlist ${w.symbol}`,
                              sound: true,
                            });
                            onToast?.(`Armed alert for ${w.symbol} @ ${target}`);
                          }}
                          title="Arm Live Price Alert"
                          className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-amber-500 hover:text-amber-600 cursor-pointer"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                        {onSelectSymbol && (
                          <button
                            type="button"
                            onClick={() => onSelectSymbol(w.symbol, w.source)}
                            title="Open Chart"
                            className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-blue-500 hover:text-blue-600 cursor-pointer"
                          >
                            <TrendingUp className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onSimulateSymbol && (
                          <button
                            type="button"
                            onClick={() =>
                              onSimulateSymbol(w.symbol, w.source, {
                                entryPrice: q?.price,
                                mode: 'replace',
                              })
                            }
                            title="Simulate Trade"
                            className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-emerald-500 hover:text-emerald-600 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeWatchlistItem(w.id)}
                          title="Remove from Watchlist"
                          className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!watchlist.length && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    Your watchlist is empty. Pin symbols above or from any Scanner table.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Realized Exit Ledger */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Realized Exit Ledger ({realizedExits.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Realized INR: {fmtDisp(realizedTotals.inr, 'INR', true)} · Realized USD:{' '}
              {fmtDisp(realizedTotals.usd, 'USD', true)} · Win Rate:{' '}
              {realizedExits.length ? `${Math.round((realizedTotals.wins / realizedExits.length) * 100)}%` : '—'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportRealized}
              disabled={!realizedExits.length}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Ledger</span>
            </button>
            {realizedExits.length > 0 && (
              <button
                type="button"
                onClick={onClearRealized}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2.5 text-left">Exited</th>
                <th className="py-2 px-2.5 text-left">Symbol</th>
                <th className="py-2 px-2.5 text-right">Sold Qty</th>
                <th className="py-2 px-2.5 text-right">Avg Cost</th>
                <th className="py-2 px-2.5 text-right">Exit Price</th>
                <th className="py-2 px-2.5 text-right">Realized P&amp;L</th>
                <th className="py-2 px-2.5 text-right">Return %</th>
                <th className="py-2 px-2.5 text-right">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
              {realizedExits.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                  <td className="py-2 px-2.5 font-mono text-[11px] text-slate-500">{istStamp(r.exitedAtMs)}</td>
                  <td className="py-2 px-2.5 font-mono font-bold text-slate-900 dark:text-slate-100">
                    {r.symbol}
                    <span className="ml-1.5 text-[10px] font-normal text-slate-400">{r.assetClass}</span>
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono">{r.qty}</td>
                  <td className="py-2 px-2.5 text-right font-mono text-slate-500">{fmtDisp(r.avgCost, r.currency)}</td>
                  <td className="py-2 px-2.5 text-right font-mono font-semibold">{fmtDisp(r.exitPrice, r.currency)}</td>
                  <td
                    className={`py-2 px-2.5 text-right font-mono font-bold ${
                      r.realizedPnlNative >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {fmtDisp(r.realizedPnlNative, r.currency, true)}
                  </td>
                  <td
                    className={`py-2 px-2.5 text-right font-mono ${
                      r.returnPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {r.returnPct >= 0 ? '+' : ''}
                    {r.returnPct.toFixed(2)}%
                  </td>
                  <td className="py-2 px-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onDeleteRealized(r.id)}
                      className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </td>
                </tr>
              ))}
              {!realizedExits.length && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    No realized exits logged yet. Click &quot;Sell&quot; on any holding in Overview to log partial or full exits.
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
