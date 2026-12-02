import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { FearGreedIndexData, FearGreedPoint, fetchCryptoFearGreed } from '../services/marketApi';
import { istStamp } from '../utils/format';

function formatCountdown(totalSec?: number): string {
  if (!totalSec || !Number.isFinite(totalSec) || totalSec <= 0) return '—';
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function getSentimentTone(value: number) {
  if (value <= 24) {
    return {
      text: 'text-rose-600 dark:text-rose-400',
      stroke: '#dc2626',
      note: 'Deep capitulation zone — historically contrarian accumulation territory.',
    };
  }
  if (value <= 44) {
    return {
      text: 'text-orange-600 dark:text-orange-400',
      stroke: '#ea580c',
      note: 'Defensive risk appetite — cautious positioning across crypto majors.',
    };
  }
  if (value <= 55) {
    return {
      text: 'text-amber-600 dark:text-amber-400',
      stroke: '#d97706',
      note: 'Balanced market equilibrium — neither crowd panic nor euphoria.',
    };
  }
  if (value <= 74) {
    return {
      text: 'text-emerald-600 dark:text-emerald-400',
      stroke: '#16a34a',
      note: 'Constructive risk-on momentum — trend participation expanding.',
    };
  }
  return {
    text: 'text-emerald-700 dark:text-emerald-300',
    stroke: '#059669',
    note: 'Crowded optimism zone — elevated sentiment raises pullback sensitivity.',
  };
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeGaugeArc(cx: number, cy: number, r: number, startVal: number, endVal: number) {
  // Map 0..100 onto left-to-right top semicircle: 180deg -> 360deg
  const startAngle = 180 + (startVal / 100) * 180;
  const endAngle = 180 + (endVal / 100) * 180;
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const GAUGE_SEGMENTS = [
  { from: 0, to: 24, color: '#dc2626', label: 'Extreme Fear' },
  { from: 25, to: 44, color: '#ea580c', label: 'Fear' },
  { from: 45, to: 55, color: '#d97706', label: 'Neutral' },
  { from: 56, to: 74, color: '#16a34a', label: 'Greed' },
  { from: 75, to: 100, color: '#059669', label: 'Extreme Greed' },
];

export const MarketSentimentCard: React.FC = () => {
  const [data, setData] = useState<FearGreedIndexData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const loadSentiment = useCallback(async (force = false) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchCryptoFearGreed(force);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Crypto Fear & Greed Index');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSentiment(false);
    const id = window.setInterval(() => {
      if (!document.hidden) loadSentiment(false);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [loadSentiment]);

  const currentVal = data?.current.value ?? 50;
  const tone = getSentimentTone(currentVal);

  const chartSeries = useMemo<FearGreedPoint[]>(() => {
    if (!data?.history.length) return [];
    return data.history;
  }, [data]);

  const inspectedPoint =
    hoverIdx != null && chartSeries[hoverIdx] ? chartSeries[hoverIdx] : data?.current ?? null;

  const deltaVsYesterday =
    data?.yesterday != null ? data.current.value - data.yesterday.value : null;

  // Compute SVG polyline coordinates for 30D history
  const chartGeometry = useMemo(() => {
    const w = 360;
    const h = 88;
    const padX = 8;
    const padY = 10;
    const innerW = w - padX * 2;
    const innerH = h - padY * 2;
    if (!chartSeries.length) {
      return { w, h, padX, padY, innerW, innerH, pts: [] as { x: number; y: number; point: FearGreedPoint }[], linePath: '', areaPath: '' };
    }
    const pts = chartSeries.map((point, idx) => {
      const ratio = chartSeries.length === 1 ? 0.5 : idx / (chartSeries.length - 1);
      const x = padX + ratio * innerW;
      const y = padY + (1 - point.value / 100) * innerH;
      return { x, y, point };
    });
    const linePath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    const areaPath =
      pts.length > 1
        ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(h - padY).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(h - padY).toFixed(1)} Z`
        : '';
    return { w, h, padX, padY, innerW, innerH, pts, linePath, areaPath };
  }, [chartSeries]);

  const needleAngle = 180 + (Math.max(0, Math.min(100, currentVal)) / 100) * 180;
  const needleTip = polarToCartesian(100, 96, 62, needleAngle);

  return (
    <section
      aria-label="Crypto Market Sentiment module"
      className="td-card overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--line)]">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              Market Sentiment · Crypto Fear &amp; Greed Index
            </h2>
            {data && (
              <span className={`font-mono text-xs font-bold tabular-nums ${tone.text}`}>
                {data.current.value}/100 · {data.current.classification}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 font-mono tabular-nums">
            <span>Source: alternative.me (30D Daily Index)</span>
            {data?.current.timeUntilUpdateSec != null && (
              <>
                <span aria-hidden="true">·</span>
                <span>Next update in {formatCountdown(data.current.timeUntilUpdateSec)}</span>
              </>
            )}
            {data && (
              <>
                <span aria-hidden="true">·</span>
                <span>Synced {istStamp(data.fetchedAt)}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => loadSentiment(true)}
            disabled={loading}
            title="Refresh Crypto Fear & Greed Index"
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand market sentiment' : 'Collapse market sentiment'}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            {collapsed ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Show</span>
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Hide</span>
              </>
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-4">
          {error && !data ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 px-3 py-2.5 text-xs">
              <span className="text-rose-700 dark:text-rose-300 font-mono">
                Failed to load Crypto Fear &amp; Greed Index: {error}
              </span>
              <button
                type="button"
                onClick={() => loadSentiment(true)}
                className="px-3 py-1 rounded-md bg-rose-600 text-white font-semibold hover:bg-rose-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                Retry
              </button>
            </div>
          ) : loading && !data ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-4 h-32 rounded-lg bg-slate-100 dark:bg-slate-900/70 animate-pulse" />
              <div className="lg:col-span-4 h-32 rounded-lg bg-slate-100 dark:bg-slate-900/70 animate-pulse" />
              <div className="lg:col-span-4 h-32 rounded-lg bg-slate-100 dark:bg-slate-900/70 animate-pulse" />
            </div>
          ) : data ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              {/* Gauge + Current Score */}
              <div className="lg:col-span-4 flex items-center gap-4">
                <div className="shrink-0 w-[160px]">
                  <svg
                    viewBox="0 0 200 114"
                    className="w-full h-auto overflow-visible"
                    role="img"
                    aria-label={`Crypto Fear and Greed gauge showing ${data.current.value} (${data.current.classification})`}
                  >
                    {GAUGE_SEGMENTS.map((seg) => (
                      <path
                        key={seg.label}
                        d={describeGaugeArc(100, 96, 74, seg.from, seg.to)}
                        fill="none"
                        stroke={seg.color}
                        strokeWidth={12}
                        strokeLinecap="butt"
                        opacity={0.85}
                      />
                    ))}
                    <line
                      x1={100}
                      y1={96}
                      x2={needleTip.x}
                      y2={needleTip.y}
                      stroke="currentColor"
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      className="text-slate-900 dark:text-slate-100"
                    />
                    <circle
                      cx={100}
                      cy={96}
                      r={4.5}
                      className="fill-slate-900 dark:fill-slate-100"
                    />
                    <text
                      x={24}
                      y={111}
                      textAnchor="middle"
                      className="fill-slate-400 font-mono text-[9px]"
                    >
                      0
                    </text>
                    <text
                      x={100}
                      y={13}
                      textAnchor="middle"
                      className="fill-slate-400 font-mono text-[9px]"
                    >
                      50
                    </text>
                    <text
                      x={176}
                      y={111}
                      textAnchor="middle"
                      className="fill-slate-400 font-mono text-[9px]"
                    >
                      100
                    </text>
                  </svg>
                </div>

                <div className="min-w-0 space-y-1">
                  <div className="flex items-baseline gap-2 font-mono tabular-nums">
                    <span className={`text-3xl font-extrabold leading-none ${tone.text}`}>
                      {data.current.value}
                    </span>
                    {deltaVsYesterday != null && (
                      <span
                        className={`text-xs font-bold ${
                          deltaVsYesterday > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : deltaVsYesterday < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {deltaVsYesterday > 0 ? '+' : ''}
                        {deltaVsYesterday} vs 1D
                      </span>
                    )}
                  </div>
                  <div className={`text-sm font-bold ${tone.text}`}>
                    {data.current.classification}
                  </div>
                  <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                    {tone.note}
                  </p>
                </div>
              </div>

              {/* Historical Comparison Benchmarks */}
              <div className="lg:col-span-4 grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
                  <div className="font-sans text-[11px] text-slate-500">Yesterday</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {data.yesterday ? `${data.yesterday.value}` : '—'}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {data.yesterday ? data.yesterday.classification : 'Unavailable'}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
                  <div className="font-sans text-[11px] text-slate-500">7D Average</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {data.avg7d != null ? data.avg7d.toFixed(1) : '—'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {data.avg7d != null
                      ? `${data.current.value - data.avg7d >= 0 ? '+' : ''}${(
                          data.current.value - data.avg7d
                        ).toFixed(1)} spread`
                      : '7-day mean'}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
                  <div className="font-sans text-[11px] text-slate-500">30D Average</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {data.avg30d != null ? data.avg30d.toFixed(1) : '—'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {data.avg30d != null
                      ? `${data.current.value - data.avg30d >= 0 ? '+' : ''}${(
                          data.current.value - data.avg30d
                        ).toFixed(1)} spread`
                      : '30-day mean'}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
                  <div className="font-sans text-[11px] text-slate-500">30D Range</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {data.min30d != null && data.max30d != null
                      ? `${data.min30d} – ${data.max30d}`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {data.monthAgo ? `30D ago: ${data.monthAgo.value}` : 'Monthly span'}
                  </div>
                </div>
              </div>

              {/* 30-Day Trend Trajectory */}
              <div className="lg:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/35 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                  <span className="font-sans font-semibold text-slate-500">
                    30-Day Sentiment Trend
                  </span>
                  {inspectedPoint && (
                    <span className="text-slate-700 dark:text-slate-200 font-semibold">
                      {inspectedPoint.dateLabel}: {inspectedPoint.value} ·{' '}
                      {inspectedPoint.classification}
                    </span>
                  )}
                </div>

                <svg
                  viewBox={`0 0 ${chartGeometry.w} ${chartGeometry.h}`}
                  className="w-full h-[88px] block select-none"
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  {[25, 50, 75].map((refVal) => {
                    const y =
                      chartGeometry.padY + (1 - refVal / 100) * chartGeometry.innerH;
                    return (
                      <line
                        key={refVal}
                        x1={chartGeometry.padX}
                        y1={y}
                        x2={chartGeometry.w - chartGeometry.padX}
                        y2={y}
                        stroke="currentColor"
                        strokeDasharray="3 3"
                        className="text-slate-200 dark:text-slate-800"
                      />
                    );
                  })}

                  {chartGeometry.areaPath && (
                    <path d={chartGeometry.areaPath} fill={tone.stroke} opacity={0.12} />
                  )}
                  {chartGeometry.linePath && (
                    <path
                      d={chartGeometry.linePath}
                      fill="none"
                      stroke={tone.stroke}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  )}

                  {chartGeometry.pts.map((pt, idx) => {
                    const isActive =
                      hoverIdx === idx ||
                      (hoverIdx == null && idx === chartGeometry.pts.length - 1);
                    return (
                      <g key={pt.point.timestamp}>
                        {isActive && (
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={4}
                            fill={tone.stroke}
                            stroke="var(--card)"
                            strokeWidth={1.5}
                          />
                        )}
                        <rect
                          x={pt.x - chartGeometry.innerW / Math.max(2, chartGeometry.pts.length * 2)}
                          y={0}
                          width={chartGeometry.innerW / Math.max(1, chartGeometry.pts.length)}
                          height={chartGeometry.h}
                          fill="transparent"
                          className="cursor-crosshair"
                          onMouseEnter={() => setHoverIdx(idx)}
                        />
                      </g>
                    );
                  })}
                </svg>

                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
                  <span>{chartSeries[0]?.dateLabel || '30D ago'}</span>
                  <span>25 Fear · 50 Neutral · 75 Greed</span>
                  <span>{chartSeries[chartSeries.length - 1]?.dateLabel || 'Today'}</span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
};
