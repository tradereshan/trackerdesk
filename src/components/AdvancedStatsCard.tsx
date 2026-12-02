import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { BarChart3 } from 'lucide-react';
import { Candle } from '../types';
import { fv } from '../utils/format';

interface AdvancedStatsCardProps {
  candles: Candle[];
  sym: string;
  tf: string;
  theme: 'slate' | 'paper';
}

type StatMode = 'returns' | 'volume';

export const AdvancedStatsCard: React.FC<AdvancedStatsCardProps> = ({
  candles,
  sym,
  tf,
  theme,
}) => {
  const [mode, setMode] = useState<StatMode>('returns');
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const stats = useMemo(() => {
    if (!candles || candles.length < 5) return null;
    const closes = candles.map((c) => c.c);
    const volumes = candles.map((c) => c.v);

    const returns: number[] = [];
    for (let i = 1; i < closes.length; i++) {
      const prev = closes[i - 1];
      const cur = closes[i];
      if (prev > 0) {
        returns.push(((cur - prev) / prev) * 100);
      }
    }

    if (!returns.length) return null;

    const meanRet = d3.mean(returns) || 0;
    const stdRet = d3.deviation(returns) || 0;
    const minRet = d3.min(returns) || 0;
    const maxRet = d3.max(returns) || 0;

    const meanVol = d3.mean(volumes) || 0;
    const medianVol = d3.median(volumes) || 0;
    const maxVol = d3.max(volumes) || 0;

    return { returns, volumes, meanRet, stdRet, minRet, maxRet, meanVol, medianVol, maxVol };
  }, [candles]);

  useEffect(() => {
    const svgEl = svgRef.current;
    const containerEl = containerRef.current;
    if (!svgEl || !stats || !containerEl) return;

    const width = containerEl.clientWidth || 280;
    const height = 175;
    const margin = { top: 12, right: 12, bottom: 24, left: 32 };
    const innerW = width - margin.left - margin.right;
    const innerH = height - margin.top - margin.bottom;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('width', '100%').attr('height', 'auto');

    const g = svg.append('g').attr('transform', `translate(${margin.left}, ${margin.top})`);

    const isDark = theme === 'slate';
    const barColor = mode === 'returns' ? (isDark ? '#3b82f6' : '#2563eb') : (isDark ? '#10b981' : '#059669');

    if (mode === 'returns') {
      const data = stats.returns;
      const xMin = d3.min(data) || -5;
      const xMax = d3.max(data) || 5;
      const x = d3.scaleLinear().domain([xMin, xMax]).nice().range([0, innerW]);

      const histogram = d3
        .histogram<number, number>()
        .domain(x.domain() as [number, number])
        .thresholds(x.ticks(14));

      const bins = histogram(data);
      const yMax = d3.max(bins, (d) => d.length) || 1;
      const y = d3.scaleLinear().domain([0, yMax]).range([innerH, 0]);

      // Bars
      g.selectAll('rect')
        .data(bins)
        .enter()
        .append('rect')
        .attr('x', (d) => x(d.x0 || 0) + 1)
        .attr('width', (d) => Math.max(0, x(d.x1 || 0) - x(d.x0 || 0) - 2))
        .attr('y', (d) => y(d.length))
        .attr('height', (d) => innerH - y(d.length))
        .attr('fill', barColor)
        .attr('rx', 2);

      // X Axis
      g.append('g')
        .attr('transform', `translate(0, ${innerH})`)
        .call(d3.axisBottom(x).ticks(5).tickSize(0))
        .selectAll('text')
        .attr('class', 'font-mono text-[9px] fill-slate-400');

      g.select('.domain').attr('stroke', isDark ? '#1e293b' : '#e2e8f0');
    } else {
      const data = stats.volumes;
      const xMax = d3.max(data) || 1;
      const x = d3.scaleLinear().domain([0, xMax]).nice().range([0, innerW]);

      const histogram = d3
        .histogram<number, number>()
        .domain(x.domain() as [number, number])
        .thresholds(x.ticks(12));

      const bins = histogram(data);
      const yMax = d3.max(bins, (d) => d.length) || 1;
      const y = d3.scaleLinear().domain([0, yMax]).range([innerH, 0]);

      g.selectAll('rect')
        .data(bins)
        .enter()
        .append('rect')
        .attr('x', (d) => x(d.x0 || 0) + 1)
        .attr('width', (d) => Math.max(0, x(d.x1 || 0) - x(d.x0 || 0) - 2))
        .attr('y', (d) => y(d.length))
        .attr('height', (d) => innerH - y(d.length))
        .attr('fill', barColor)
        .attr('rx', 2);

      g.append('g')
        .attr('transform', `translate(0, ${innerH})`)
        .call(
          d3
            .axisBottom(x)
            .ticks(4)
            .tickFormat((d) => fv(Number(d)))
            .tickSize(0)
        )
        .selectAll('text')
        .attr('class', 'font-mono text-[9px] fill-slate-400');
    }
  }, [stats, mode, theme]);

  return (
    <section className="td-card p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <BarChart3 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Advanced Stats &amp; Dist · {sym} ({tf})
          </h3>
        </div>

        <div className="inline-flex items-center p-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px]">
          {(['returns', 'volume'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-2 py-0.5 rounded font-mono font-medium capitalize transition-colors cursor-pointer ${
                mode === m
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {stats ? (
        <>
          <div ref={containerRef} className="w-full">
            <svg ref={svgRef} className="w-full h-auto overflow-visible" />
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs tabular-nums">
            {mode === 'returns' ? (
              <>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">Return Vol (σ)</div>
                  <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {stats.stdRet.toFixed(2)}%
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">Mean Return</div>
                  <div
                    className={`font-mono font-semibold ${
                      stats.meanRet >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {stats.meanRet >= 0 ? '+' : ''}
                    {stats.meanRet.toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">Max Gain</div>
                  <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    +{stats.maxRet.toFixed(2)}%
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">Max Drawdown</div>
                  <div className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                    {stats.minRet.toFixed(2)}%
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">Median Vol</div>
                  <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {fv(stats.medianVol)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">Mean Vol</div>
                  <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {fv(stats.meanVol)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">Peak Volume</div>
                  <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    {fv(stats.maxVol)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">Sample Size</div>
                  <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {candles.length} bars
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      ) : (
        <div className="py-6 text-center text-xs text-slate-400">
          Not enough candle history for distribution statistics.
        </div>
      )}
    </section>
  );
};
