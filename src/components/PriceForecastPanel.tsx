import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  Flame,
  Layers,
  ShieldAlert,
  Target,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  AnalyzeResult,
  Candle,
  EvalResult,
  ExtraStats,
  MajorLevelAnalysisResult,
  SmcData,
} from '../types';
import { fmtT, fp, readStorageJson, writeStorageJson } from '../utils/format';
import { PaneIndicators, PriceIndicatorLines } from '../utils/indicators';
import { ForecastHorizon, computeQuantPriceForecast } from '../utils/priceForecast';

interface PriceForecastPanelProps {
  sym: string;
  tf: string;
  candles: Candle[];
  res: AnalyzeResult | null;
  ev: EvalResult | null;
  ind: PaneIndicators | null;
  priceInd: PriceIndicatorLines | null;
  smc: SmcData | null;
  extraStats: ExtraStats | null;
  majorLevels: MajorLevelAnalysisResult | null;
}

const HORIZON_OPTIONS: { id: ForecastHorizon; label: string; hint: string }[] = [
  { id: 'short', label: 'Short (8b)', hint: 'Near-term projection (next 8 candles)' },
  { id: 'swing', label: 'Swing (20b)', hint: 'Primary swing projection (next 20 candles)' },
  { id: 'macro', label: 'Extended (45b)', hint: 'Extended structural projection (next 45 candles)' },
];

export const PriceForecastPanel: React.FC<PriceForecastPanelProps> = React.memo(({
  sym,
  tf,
  candles,
  res,
  ev,
  ind,
  priceInd,
  smc,
  extraStats,
  majorLevels,
}) => {
  const [horizon, setHorizon] = useState<ForecastHorizon>('swing');
  const [expanded, setExpanded] = useState<boolean>(() =>
    readStorageJson<boolean>('cd-quant-forecast-open-v1', true)
  );

  useEffect(() => {
    writeStorageJson('cd-quant-forecast-open-v1', expanded);
  }, [expanded]);

  const currentPrice = candles.length ? candles[candles.length - 1].c : 0;

  const forecast = useMemo(
    () =>
      computeQuantPriceForecast({
        symbol: sym,
        tf,
        horizon,
        candles,
        res,
        ev,
        ind,
        priceInd,
        smc,
        extraStats,
        majorLevels,
      }),
    [sym, tf, horizon, candles, res, ev, ind, priceInd, smc, extraStats, majorLevels]
  );

  const coneChart = useMemo(() => {
    if (!forecast || !candles.length) return null;
    const hist = candles.slice(-20);
    const traj = forecast.trajectory;
    if (!hist.length || !traj.length) return null;

    const W = 440;
    const H = 172;
    const padL = 10;
    const padR = 72;
    const padT = 18;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const allPrices = [
      ...hist.map((c) => c.c),
      ...traj.flatMap((t) => [t.basePrice, t.bullPrice, t.bearPrice]),
    ].filter((v) => Number.isFinite(v) && v > 0);

    if (!allPrices.length) return null;
    const minP = Math.min(...allPrices);
    const maxP = Math.max(...allPrices);
    const span = Math.max(maxP - minP, minP * 0.002);
    const yMin = minP - span * 0.12;
    const yMax = maxP + span * 0.12;

    const totalPts = hist.length + traj.length;
    const xOf = (idx: number) => padL + (idx / Math.max(1, totalPts - 1)) * plotW;
    const yOf = (p: number) => padT + ((yMax - p) / Math.max(1e-9, yMax - yMin)) * plotH;

    const splitIdx = hist.length - 1;
    const splitX = xOf(splitIdx);
    const lastHistClose = hist[hist.length - 1].c;
    const splitY = yOf(lastHistClose);

    const histPath = hist
      .map((b, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(b.c).toFixed(1)}`)
      .join(' ');

    const basePath = [
      `M ${splitX.toFixed(1)} ${splitY.toFixed(1)}`,
      ...traj.map((step, j) => `L ${xOf(hist.length + j).toFixed(1)} ${yOf(step.basePrice).toFixed(1)}`),
    ].join(' ');

    const bullPts = [
      `${splitX.toFixed(1)},${splitY.toFixed(1)}`,
      ...traj.map((step, j) => `${xOf(hist.length + j).toFixed(1)},${yOf(step.bullPrice).toFixed(1)}`),
    ];
    const bearPtsRev = [
      ...traj
        .slice()
        .reverse()
        .map((step, j) => {
          const idx = hist.length + (traj.length - 1 - j);
          return `${xOf(idx).toFixed(1)},${yOf(step.bearPrice).toFixed(1)}`;
        }),
    ];
    const conePolygon = [...bullPts, ...bearPtsRev].join(' ');

    const bullLinePath = [
      `M ${splitX.toFixed(1)} ${splitY.toFixed(1)}`,
      ...traj.map((step, j) => `L ${xOf(hist.length + j).toFixed(1)} ${yOf(step.bullPrice).toFixed(1)}`),
    ].join(' ');

    const bearLinePath = [
      `M ${splitX.toFixed(1)} ${splitY.toFixed(1)}`,
      ...traj.map((step, j) => `L ${xOf(hist.length + j).toFixed(1)} ${yOf(step.bearPrice).toFixed(1)}`),
    ].join(' ');

    const lastStep = traj[traj.length - 1];
    const endX = xOf(totalPts - 1);

    return {
      W,
      H,
      padT,
      padB,
      splitX,
      splitY,
      endX,
      histPath,
      basePath,
      bullLinePath,
      bearLinePath,
      conePolygon,
      lastHistClose,
      endBaseY: yOf(lastStep.basePrice),
      endBullY: yOf(lastStep.bullPrice),
      endBearY: yOf(lastStep.bearPrice),
      endBasePrice: lastStep.basePrice,
      endBullPrice: lastStep.bullPrice,
      endBearPrice: lastStep.bearPrice,
      endLabel: lastStep.stepLabel,
    };
  }, [forecast, candles]);

  if (!candles.length) return null;

  const bias = forecast?.bias || 'NEUTRAL';
  const biasCls =
    bias === 'BULLISH'
      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
      : bias === 'BEARISH'
        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30'
        : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30';

  const regime = forecast?.situation.regime || 'Range / Chop';
  const regimeCls =
    regime === 'Trending Bull'
      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
      : regime === 'Trending Bear'
        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25'
        : regime === 'Coiled Squeeze'
          ? 'bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-500/30'
          : regime === 'Breakout Watch'
            ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border-cyan-500/30'
            : 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25';

  const chgPct = forecast ? forecast.predictedChangePct : 0;
  const chgPositive = chgPct >= 0;

  return (
    <section
      className="td-card p-3.5 sm:p-4 space-y-3.5"
      aria-label="Market Situation and Quantitative Price Forecast"
    >
      {/* Header Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100">
            <Activity className="w-4 h-4 text-blue-500 shrink-0" />
            <span>Situation Diagnosis &amp; Future Plan</span>
          </div>
          <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
            {sym} · {tf}
          </span>
          {forecast && (
            <>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${regimeCls}`}
              >
                <Compass className="w-3 h-3" />
                {regime}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold ${biasCls}`}
              >
                {bias === 'BULLISH' ? (
                  <TrendingUp className="w-3 h-3" />
                ) : bias === 'BEARISH' ? (
                  <TrendingDown className="w-3 h-3" />
                ) : (
                  <Target className="w-3 h-3" />
                )}
                {bias} · {forecast.confidencePct}%
              </span>
              <span className="text-[11px] font-mono text-slate-400 hidden xl:inline">
                Score {forecast.compositeScore >= 0 ? '+' : ''}
                {forecast.compositeScore}/100 · {forecast.horizonLabel}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-[var(--line)] bg-slate-100/70 dark:bg-slate-900/70 p-0.5">
            {HORIZON_OPTIONS.map((opt) => {
              const active = horizon === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.hint}
                  onClick={() => setHorizon(opt.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Collapse price forecast' : 'Expand price forecast'}
            aria-label={expanded ? 'Collapse price forecast' : 'Expand price forecast'}
            className="p-1.5 rounded-lg border border-[var(--line)] text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {!expanded ? null : !forecast ? (
        <div className="rounded-xl border border-dashed border-[var(--line)] p-4 text-xs text-slate-500 dark:text-slate-400">
          Need at least 15 candles to compute 10-factor market situation &amp; future price plans for {sym} ({tf}).
        </div>
      ) : (
        <>
          {/* Current Market Situation Diagnostic Matrix */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2">
            <div className="rounded-lg border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-violet-600 dark:text-violet-400">
                <Zap className="w-3 h-3" />
                <span>Volatility &amp; Sweep</span>
              </div>
              <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate" title={forecast.situation.latestSweep}>
                {forecast.situation.latestSweep}
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate" title={forecast.situation.volatilityState}>
                {forecast.situation.volatilityState}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                <Layers className="w-3 h-3" />
                <span>SMC / ICT Zone</span>
              </div>
              <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                {forecast.situation.ictZone} ({forecast.situation.ictRangePct}%)
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate" title={forecast.situation.latestStructure}>
                {forecast.situation.latestStructure}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                <Crosshair className="w-3 h-3" />
                <span>OB / FVG &amp; S/R</span>
              </div>
              <div className="text-[10.5px] font-mono text-emerald-600 dark:text-emerald-400 truncate" title={forecast.situation.nearestBullFvgOrOb}>
                + {forecast.situation.nearestBullFvgOrOb}
              </div>
              <div className="text-[10.5px] font-mono text-rose-600 dark:text-rose-400 truncate" title={forecast.situation.nearestBearFvgOrOb}>
                - {forecast.situation.nearestBearFvgOrOb}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                <Target className="w-3 h-3" />
                <span>20-Bar Range</span>
              </div>
              <div className="text-[11px] font-mono font-semibold text-slate-900 dark:text-slate-100">
                Pos: {forecast.situation.donchianPosPct}% inside range
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {forecast.situation.donchianRangeText}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                <Flame className="w-3 h-3" />
                <span>Level Breakout</span>
              </div>
              <div className="text-[11px] font-mono font-semibold text-slate-900 dark:text-slate-100">
                {forecast.situation.breakoutProbPct}% Breakout Odds
              </div>
              <div
                className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate"
                title={forecast.situation.breakoutCandidateText}
              >
                {forecast.situation.breakoutCandidateText}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <Activity className="w-3 h-3" />
                <span>Candles &amp; Flow</span>
              </div>
              <div
                className="text-[10.5px] font-semibold text-slate-900 dark:text-slate-100 truncate"
                title={
                  forecast.situation.latestCandleSignals.length
                    ? forecast.situation.latestCandleSignals.join(' · ')
                    : forecast.situation.vwapBiasText
                }
              >
                {forecast.situation.latestCandleSignals[0] || forecast.situation.vwapBiasText}
              </div>
              <div
                className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate"
                title={`${forecast.situation.vwapBiasText} · ${forecast.situation.flowSummaryText}`}
              >
                {forecast.situation.flowSummaryText}
              </div>
            </div>
          </div>

          {/* Core Forecast Row: Targets + Trajectory Fan + Drivers */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
            {/* Column 1: Quantitative Targets & Key Levels */}
            <div className="lg:col-span-4 rounded-xl border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/55 p-3 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Base Target ({forecast.horizonLabel})
                  </div>
                  <div className="flex items-baseline gap-2 mt-0.5">
                    <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      {fp(forecast.predictedTargetPrice)}
                    </span>
                    <span
                      className={`text-xs font-mono font-bold tabular-nums ${
                        chgPositive
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {chgPositive ? '+' : ''}
                      {chgPct.toFixed(2)}%
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-mono text-slate-400">Current</div>
                  <div className="text-xs font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                    {fp(currentPrice)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5">
                  <div className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                    Bull Scenario
                  </div>
                  <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {fp(forecast.bullCaseTarget)}
                  </div>
                </div>
                <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 px-2.5 py-1.5">
                  <div className="text-[10px] font-medium text-rose-600 dark:text-rose-400">
                    Bear Scenario
                  </div>
                  <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {fp(forecast.bearCaseTarget)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] pt-1 border-t border-[var(--line)]">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Expected Band</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                    {fp(forecast.expectedRangeLow)}–{fp(forecast.expectedRangeHigh)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Entry Zone</span>
                  <span className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                    {fp(forecast.entryZoneLow)}–{fp(forecast.entryZoneHigh)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Key Support</span>
                  <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {fp(forecast.supportLevel)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Resistance</span>
                  <span className="font-mono font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                    {fp(forecast.resistanceLevel)}
                  </span>
                </div>
                <div className="col-span-2 flex items-center justify-between gap-1 pt-0.5">
                  <span className="inline-flex items-center gap-1 text-rose-500 font-medium">
                    <ShieldAlert className="w-3 h-3" />
                    Setup Invalidation
                  </span>
                  <span className="font-mono font-bold tabular-nums text-rose-600 dark:text-rose-400">
                    {fp(forecast.invalidationPrice)}
                  </span>
                </div>
              </div>
            </div>

            {/* Column 2: Projected Price Fan / Trajectory Cone */}
            <div className="lg:col-span-4 rounded-xl border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/55 p-3 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
                <span className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Projected Trajectory
                </span>
                <div className="flex items-center gap-2 font-mono text-[10px]">
                  <span className="text-slate-400">— History</span>
                  <span className="text-blue-500 font-semibold">- - Base</span>
                  <span className="text-emerald-500">Bull/Bear Cone</span>
                </div>
              </div>

              {coneChart ? (
                <svg
                  viewBox={`0 0 ${coneChart.W} ${coneChart.H}`}
                  className="w-full h-40 overflow-visible select-none"
                  aria-label="Quantitative projected price trajectory chart"
                >
                  <line
                    x1={coneChart.splitX}
                    y1={coneChart.padT}
                    x2={coneChart.splitX}
                    y2={coneChart.H - coneChart.padB}
                    stroke="currentColor"
                    className="text-slate-300 dark:text-slate-700"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />

                  <polygon
                    points={coneChart.conePolygon}
                    fill={bias === 'BEARISH' ? '#f43f5e' : '#3b82f6'}
                    fillOpacity="0.14"
                  />

                  <path
                    d={coneChart.bullLinePath}
                    fill="none"
                    stroke="#10b981"
                    strokeWidth="1.25"
                    strokeDasharray="3 3"
                  />

                  <path
                    d={coneChart.bearLinePath}
                    fill="none"
                    stroke="#f43f5e"
                    strokeWidth="1.25"
                    strokeDasharray="3 3"
                  />

                  <path
                    d={coneChart.histPath}
                    fill="none"
                    stroke="currentColor"
                    className="text-slate-500 dark:text-slate-300"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />

                  <path
                    d={coneChart.basePath}
                    fill="none"
                    stroke="#3b82f6"
                    strokeWidth="2.4"
                    strokeDasharray="5 3"
                    strokeLinejoin="round"
                  />

                  <circle
                    cx={coneChart.splitX}
                    cy={coneChart.splitY}
                    r="3.5"
                    fill="#0f172a"
                    stroke="#3b82f6"
                    strokeWidth="2"
                  />

                  <circle cx={coneChart.endX} cy={coneChart.endBaseY} r="4" fill="#3b82f6" />

                  <text
                    x={coneChart.endX + 6}
                    y={coneChart.endBullY + 3}
                    className="fill-emerald-500 font-mono text-[10px] font-semibold"
                  >
                    {fp(coneChart.endBullPrice)}
                  </text>
                  <text
                    x={coneChart.endX + 6}
                    y={coneChart.endBaseY + 3}
                    className="fill-blue-500 font-mono text-[10.5px] font-bold"
                  >
                    {fp(coneChart.endBasePrice)}
                  </text>
                  <text
                    x={coneChart.endX + 6}
                    y={coneChart.endBearY + 3}
                    className="fill-rose-500 font-mono text-[10px] font-semibold"
                  >
                    {fp(coneChart.endBearPrice)}
                  </text>

                  <text
                    x={coneChart.splitX}
                    y={coneChart.H - 6}
                    textAnchor="middle"
                    className="fill-slate-400 font-mono text-[9.5px]"
                  >
                    Now ({fp(coneChart.lastHistClose)})
                  </text>
                  <text
                    x={coneChart.endX}
                    y={coneChart.H - 6}
                    textAnchor="end"
                    className="fill-blue-500 font-mono text-[9.5px] font-semibold"
                  >
                    {coneChart.endLabel}
                  </text>
                </svg>
              ) : null}

              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-1 border-t border-[var(--line)]">
                <span>Engine: 10-Factor Quant + ATR Cone</span>
                <span>Bar {fmtT(forecast.generatedAt)}</span>
              </div>
            </div>

            {/* Column 3: Thesis, Technical Drivers & Risk Factors */}
            <div className="lg:col-span-4 rounded-xl border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/55 p-3 flex flex-col justify-between gap-2.5">
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-900 dark:text-white leading-snug">
                  {forecast.headline}
                </div>
                <p className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  {forecast.summary}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2 pt-1.5 border-t border-[var(--line)] text-[11px]">
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    Key Technical Drivers
                  </div>
                  <ul className="space-y-0.5 text-slate-600 dark:text-slate-300">
                    {forecast.catalysts.map((c, idx) => (
                      <li key={idx} className="flex items-start gap-1.5 leading-snug">
                        <span className="text-emerald-500 mt-0.5">•</span>
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                    Risks &amp; Invalidation
                  </div>
                  <ul className="space-y-0.5 text-slate-600 dark:text-slate-300">
                    {forecast.riskFactors.map((r, idx) => (
                      <li key={idx} className="flex items-start gap-1.5 leading-snug">
                        <span className="text-rose-500 mt-0.5">•</span>
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* 10-Factor Quantitative Breakdown */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>10-Factor Confluence Matrix</span>
              <span className="font-mono">Hover any factor for full calculation detail</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {forecast.factors.map((f) => {
                const cls =
                  f.signal === 'Bullish'
                    ? 'border-emerald-500/25 bg-emerald-500/5 text-emerald-600 dark:text-emerald-400'
                    : f.signal === 'Bearish'
                      ? 'border-rose-500/25 bg-rose-500/5 text-rose-600 dark:text-rose-400'
                      : 'border-[var(--line)] bg-slate-50/50 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400';
                return (
                  <div
                    key={f.id}
                    title={f.detail}
                    className={`rounded-lg border px-2.5 py-2 space-y-0.5 ${cls}`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold">
                      <span className="truncate">{f.name}</span>
                      <span className="font-mono tabular-nums shrink-0">
                        {f.score >= 0 ? '+' : ''}
                        {f.score}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[10px]">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {f.summary}
                      </span>
                      <span className="font-mono text-slate-400 shrink-0">{f.weightPct}%</span>
                    </div>
                    <div className="text-[9.5px] text-slate-500 dark:text-slate-400 truncate">
                      {f.detail}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Future Planning Scenarios Playbook */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>Future Planning Playbook (If / Then Scenarios)</span>
              <span className="font-mono">Actionable trigger, entry, stop &amp; dual targets</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {forecast.plans.map((plan) => {
                const isLong = plan.bias === 'LONG';
                const isShort = plan.bias === 'SHORT';
                const cardCls = isLong
                  ? 'border-emerald-500/25 bg-emerald-500/[0.04]'
                  : isShort
                    ? 'border-rose-500/25 bg-rose-500/[0.04]'
                    : 'border-amber-500/25 bg-amber-500/[0.04]';
                const badgeCls = isLong
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : isShort
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-400';

                return (
                  <div
                    key={plan.tag}
                    className={`rounded-xl border p-2.5 space-y-2 ${cardCls}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-mono uppercase text-slate-400">
                          {plan.tag}
                        </div>
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                          {plan.title}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${badgeCls}`}>
                          {plan.bias}
                        </span>
                        <span className="px-1.5 py-0.5 rounded border border-[var(--line)] text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300">
                          {plan.probabilityPct}%
                        </span>
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">Trigger: </span>
                      {plan.trigger}
                    </div>

                    <div className="grid grid-cols-2 gap-x-2.5 gap-y-1 text-[10.5px] pt-1.5 border-t border-[var(--line)]">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-slate-500 dark:text-slate-400">Entry</span>
                        <span className="font-mono font-semibold text-blue-600 dark:text-blue-400 truncate">
                          {plan.entryZone}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-slate-500 dark:text-slate-400">Stop</span>
                        <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                          {fp(plan.stopLoss)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-slate-500 dark:text-slate-400">T1 / T2</span>
                        <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 truncate">
                          {fp(plan.target1)} / {fp(plan.target2)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-slate-500 dark:text-slate-400">R:R</span>
                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                          {plan.rrText}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </section>
  );
});
