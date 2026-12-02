import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { RefreshCw } from 'lucide-react';
import { MultiChartSlot, PageSheetTable, SymbolSource } from '../types';
import { loadKlines } from '../services/marketApi';
import { assetOf, YF_NAMES } from '../services/symbols';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { istStamp } from '../utils/format';

interface CorrelationMatrixViewProps {
  theme: 'slate' | 'paper';
  multiSlots?: MultiChartSlot[];
  onSelectSymbol: (sym: string, src: SymbolSource) => void;
  onToast: (msg: string) => void;
}

const DEFAULT_BASKET: { sym: string; src: SymbolSource }[] = [
  { sym: 'BTCUSDT', src: 'bn' },
  { sym: 'ETHUSDT', src: 'bn' },
  { sym: 'SOLUSDT', src: 'bn' },
  { sym: 'BNBUSDT', src: 'bn' },
  { sym: '^GSPC', src: 'yf' },
  { sym: '^NDX', src: 'yf' },
  { sym: '^NSEI', src: 'yf' },
  { sym: 'GC=F', src: 'yf' },
  { sym: 'DX-Y.NYB', src: 'yf' },
];

export const CorrelationMatrixView: React.FC<CorrelationMatrixViewProps> = ({
  theme,
  multiSlots,
  onSelectSymbol,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [days, setDays] = useState<number>(90);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [matrixData, setMatrixData] = useState<{
    tickers: string[];
    labels: string[];
    matrix: number[][];
    sources: SymbolSource[];
  } | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ i: number; j: number; val: number } | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number>(0);

  const activeBasket = useMemo(() => {
    if (multiSlots && multiSlots.length > 0) {
      const map = new Map<string, SymbolSource>();
      for (const s of multiSlots) {
        const feedSym =
          s.src === 'nse' && !s.sym.endsWith('.NS') ? `${s.sym.replace(/\.NS$/i, '')}.NS` : s.sym;
        map.set(feedSym, s.src === 'nse' ? 'yf' : s.src);
      }
      return Array.from(map.entries()).map(([sym, src]) => ({ sym, src }));
    }
    return DEFAULT_BASKET;
  }, [multiSlots]);

  const loadCorrelation = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const limit = Math.max(30, Math.min(365, days));
      const promises = activeBasket.map(async (item: { sym: string; src: SymbolSource }) => {
        try {
          const tf = limit > 180 ? '1d' : '1d';
          const candles = await loadKlines(item.sym, tf, limit, item.src === 'yf' ? 'yf' : 'spot');
          return { ...item, candles };
        } catch {
          return null;
        }
      });

      const results = (await Promise.all(promises)).filter(
        (x): x is NonNullable<typeof x> => !!x && x.candles.length >= 10
      );

      if (results.length < 2) {
        throw new Error('Need at least 2 valid asset series with enough history to compute correlations.');
      }

      // Align candles by timestamp date (YYYY-MM-DD)
      const dateMap = new Map<string, number[]>();
      results.forEach((r: { candles: { t: number; c: number }[] }, assetIdx: number) => {
        r.candles.forEach((c: { t: number; c: number }) => {
          const ds = new Date(c.t).toISOString().slice(0, 10);
          let arr = dateMap.get(ds);
          if (!arr) {
            arr = new Array(results.length).fill(NaN);
            dateMap.set(ds, arr);
          }
          arr[assetIdx] = c.c;
        });
      });

      const sortedDates = Array.from(dateMap.keys()).sort();
      const priceMatrix: number[][] = [];
      sortedDates.forEach((ds: string) => {
        const row = dateMap.get(ds)!;
        if (row.every((v: number) => Number.isFinite(v) && v > 0)) {
          priceMatrix.push(row);
        }
      });

      if (priceMatrix.length < 8) {
        throw new Error('Not enough overlapping trading days across these assets.');
      }

      // Compute log returns
      const returns: number[][] = [];
      for (let t = 1; t < priceMatrix.length; t++) {
        const retRow: number[] = [];
        for (let a = 0; a < results.length; a++) {
          const prev = priceMatrix[t - 1][a];
          const cur = priceMatrix[t][a];
          retRow.push(Math.log(cur / prev));
        }
        returns.push(retRow);
      }

      const n = results.length;
      const matrix: number[][] = Array.from({ length: n }, () => new Array(n).fill(1));

      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          if (i === j) {
            matrix[i][j] = 1;
            continue;
          }
          let sumXi = 0;
          let sumYj = 0;
          const count = returns.length;
          for (let t = 0; t < count; t++) {
            sumXi += returns[t][i];
            sumYj += returns[t][j];
          }
          const meanXi = sumXi / count;
          const meanYj = sumYj / count;

          let num = 0;
          let den1 = 0;
          let den2 = 0;
          for (let t = 0; t < count; t++) {
            const dx = returns[t][i] - meanXi;
            const dy = returns[t][j] - meanYj;
            num += dx * dy;
            den1 += dx * dx;
            den2 += dy * dy;
          }
          const denom = Math.sqrt(den1 * den2);
          matrix[i][j] = denom > 0 ? Math.max(-1, Math.min(1, num / denom)) : 0;
        }
      }

      const tickers = results.map((r: { sym: string }) => r.sym);
      const sources = results.map((r: { src: SymbolSource }) => r.src);
      const labels = results.map((r: { src: SymbolSource; sym: string }) => {
        if (r.src === 'yf') return YF_NAMES[r.sym]?.[0] || r.sym;
        return assetOf(r.sym).l || r.sym;
      });

      setMatrixData({ tickers, labels, matrix, sources });
      setLastUpdated(Date.now());
      setLoading(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
  }, [activeBasket, days]);

  useEffect(() => {
    loadCorrelation();
  }, [loadCorrelation]);

  // Render D3 Heatmap Matrix
  useEffect(() => {
    const svgEl = svgRef.current;
    const containerEl = containerRef.current;
    if (!svgEl || !matrixData || !containerEl) return;

    const width = containerEl.clientWidth || 700;
    const n = matrixData.tickers.length;
    const margin = { top: 90, right: 30, bottom: 30, left: 110 };
    const innerW = Math.max(380, width - margin.left - margin.right);
    const cellSize = Math.floor(innerW / n);
    const innerH = cellSize * n;
    const totalW = innerW + margin.left + margin.right;
    const totalH = innerH + margin.top + margin.bottom;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${totalW} ${totalH}`).attr('width', '100%').attr('height', 'auto');

    const g = svg.append('g').attr('transform', `translate(${margin.left}, ${margin.top})`);

    const colorScale = d3
      .scaleLinear<string>()
      .domain([-1, 0, 1])
      .range(['#ef4444', theme === 'slate' ? '#1e293b' : '#f1f5f9', '#10b981']);

    // X axis labels
    g.append('g')
      .selectAll('text')
      .data(matrixData.labels)
      .enter()
      .append('text')
      .attr('x', (_: unknown, i: number) => i * cellSize + cellSize / 2)
      .attr('y', -12)
      .attr('text-anchor', 'start')
      .attr('transform', (_: unknown, i: number) => `rotate(-40, ${i * cellSize + cellSize / 2}, -12)`)
      .attr('class', 'font-mono text-[11px] fill-slate-700 dark:fill-slate-300 font-semibold cursor-pointer')
      .text((d: string) => d)
      .on('click', (_event: unknown, d: string) => {
        const i = matrixData.labels.indexOf(d);
        if (i >= 0) onSelectSymbol(matrixData.tickers[i], matrixData.sources[i]);
      });

    // Y axis labels
    g.append('g')
      .selectAll('text')
      .data(matrixData.labels)
      .enter()
      .append('text')
      .attr('x', -10)
      .attr('y', (_: unknown, i: number) => i * cellSize + cellSize / 2)
      .attr('text-anchor', 'end')
      .attr('alignment-baseline', 'middle')
      .attr('class', 'font-mono text-[11px] fill-slate-700 dark:fill-slate-300 font-semibold cursor-pointer')
      .text((d: string) => d)
      .on('click', (_event: unknown, d: string) => {
        const i = matrixData.labels.indexOf(d);
        if (i >= 0) onSelectSymbol(matrixData.tickers[i], matrixData.sources[i]);
      });

    // Cells
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const val = matrixData.matrix[i][j];
        const cell = g.append('g').attr('transform', `translate(${j * cellSize}, ${i * cellSize})`);

        cell
          .append('rect')
          .attr('width', cellSize - 2)
          .attr('height', cellSize - 2)
          .attr('rx', 4)
          .attr('fill', colorScale(val))
          .attr('stroke', theme === 'slate' ? '#1e293b' : '#e2e8f0')
          .attr('stroke-width', 1)
          .attr('class', 'transition-opacity hover:opacity-85 cursor-pointer')
          .on('click', () => {
            setSelectedCell({ i, j, val });
          });

        if (cellSize >= 36) {
          cell
            .append('text')
            .attr('x', (cellSize - 2) / 2)
            .attr('y', (cellSize - 2) / 2)
            .attr('text-anchor', 'middle')
            .attr('alignment-baseline', 'middle')
            .attr(
              'class',
              `font-mono text-[10px] font-bold pointer-events-none ${
                Math.abs(val) > 0.5 ? 'fill-white' : 'fill-slate-800 dark:fill-slate-200'
              }`
            )
            .text(val.toFixed(2));
        }
      }
    }
  }, [matrixData, theme, onSelectSymbol]);

  const corrSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!matrixData) return [];
    return [
      {
        tabName: 'Tools - Correlation Matrix',
        description: `${days}-day daily log-return Pearson correlation`,
        headers: ['Asset', 'Ticker', ...matrixData.labels],
        rows: matrixData.matrix.map((row, idx) => [
          matrixData.labels[idx],
          matrixData.tickers[idx],
          ...row.map((v) => Number(v.toFixed(4))),
        ]),
      },
    ];
  }, [matrixData, days]);
  usePublishPageSheet('correlationMatrix', corrSheetTables);

  return (
    <div className="space-y-4">
      <div className="td-card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-slate-500">
              <span>Cross-Asset Analysis</span>
              <span aria-hidden="true">·</span>
              <span>Pearson Correlation Matrix</span>
              {lastUpdated > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Computed {istStamp(lastUpdated)}</span>
                </>
              )}
            </div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              Asset Correlation Matrix ({activeBasket.length} assets)
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              aria-label="Correlation lookback period"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value={30}>30 Trading Days</option>
              <option value={90}>90 Trading Days</option>
              <option value={180}>180 Trading Days</option>
              <option value={365}>1 Year (365d)</option>
            </select>

            <button
              type="button"
              onClick={loadCorrelation}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Matrix</span>
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
          Measures daily log-return synchronization between assets currently loaded in your Multi-Chart workspace or default macro basket. Values near +1 indicate strong positive co-movement, 0 indicates independence, and -1 indicates inverse hedging. Click any asset label or cell to load that asset into the chart.
        </p>
      </div>

      <div ref={containerRef} className="td-card p-4 overflow-x-auto relative">
        {loading && !matrixData && (
          <div className="py-24 text-center text-xs text-slate-500 font-mono">
            Computing log-return covariance &amp; correlation coefficients…
          </div>
        )}

        {error && !loading && (
          <div className="py-16 text-center space-y-2">
            <p className="text-xs text-rose-500 font-medium">{error}</p>
            <button
              type="button"
              onClick={loadCorrelation}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        <div className="flex justify-center">
          <svg ref={svgRef} className="max-w-full h-auto" />
        </div>

        {selectedCell && matrixData && (
          <div className="mt-4 pt-3 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="font-mono">
              Correlation between{' <'}
              <strong className="text-blue-600 dark:text-blue-400">
                {matrixData.labels[selectedCell.i]}
              </strong>
              {'>'} and {' <'}
              <strong className="text-blue-600 dark:text-blue-400">
                {matrixData.labels[selectedCell.j]}
              </strong>
              {'>'}:{' '}
              <strong
                className={
                  selectedCell.val >= 0.5
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : selectedCell.val <= -0.2
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-700 dark:text-slate-200'
                }
              >
                {selectedCell.val.toFixed(3)}
              </strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onSelectSymbol(
                    matrixData.tickers[selectedCell.i],
                    matrixData.sources[selectedCell.i]
                  )
                }
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Open {matrixData.labels[selectedCell.i]} in Chart
              </button>
              <button
                type="button"
                onClick={() =>
                  onSelectSymbol(
                    matrixData.tickers[selectedCell.j],
                    matrixData.sources[selectedCell.j]
                  )
                }
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Open {matrixData.labels[selectedCell.j]} in Chart
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
