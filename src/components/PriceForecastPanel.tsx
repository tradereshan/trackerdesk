import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  Flame,
  FlaskConical,
  Gauge,
  Layers,
  Play,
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
  SimPrefillTarget,
  SmcData,
  SymbolSource,
} from '../types';
import { useAppData } from '../contexts/AppDataContext';
import { fmtT, fp, readStorageJson, writeStorageJson } from '../utils/format';
import { PaneIndicators, PriceIndicatorLines } from '../utils/indicators';
import {
  ForecastFactorScore,
  ForecastHorizon,
  IndicatorReadoutItem,
  computeQuantPriceForecast,
} from '../utils/priceForecast';
import { SignalDecisionCard } from './SignalDecisionCard';

interface PriceForecastPanelProps {
  sym: string;
  src?: SymbolSource;
  tf: string;
  candles: Candle[];
  res: AnalyzeResult | null;
  ev: EvalResult | null;
  ind: PaneIndicators | null;
  priceInd: PriceIndicatorLines | null;
  smc: SmcData | null;
  extraStats: ExtraStats | null;
  majorLevels: MajorLevelAnalysisResult | null;
  expanded?: boolean;
  onExpandedChange?: (open: boolean) => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onOpenBacktest?: () => void;
  onToast?: (msg: string) => void;
}

const HORIZON_OPTIONS: { id: ForecastHorizon; label: string; hint: string }[] = [
  { id: 'short', label: 'Short (8b)', hint: 'Near-term projection (next 8 candles)' },
  { id: 'swing', label: 'Swing (20b)', hint: 'Primary swing projection (next 20 candles)' },
  { id: 'macro', label: 'Extended (45b)', hint: 'Extended structural projection (next 45 candles)' },
];

type FactorTab = 'all' | ForecastFactorScore['category'];
type IndicatorGroupTab = 'all' | IndicatorReadoutItem['group'];

const FACTOR_TABS: { id: FactorTab; label: string }[] = [
  { id: 'all', label: 'All (16)' },
  { id: 'trend', label: 'Trend & HTF' },
  { id: 'pattern', label: 'Patterns & Analogs' },
  { id: 'flow', label: 'Osc & Volume Flow' },
  { id: 'structure', label: 'SMC & Levels' },
];

const IND_TABS: { id: IndicatorGroupTab; label: string }[] = [
  { id: 'all', label: 'All (24)' },
  { id: 'ma', label: 'Moving Avgs (8)' },
  { id: 'osc', label: 'Oscillators (9)' },
  { id: 'flow', label: 'Trend & Flow (7)' },
];

function verdictColor(v: string): string {
  if (v === 'Strong Buy' || v === 'Buy' || v === 'BUY' || v === 'BULLISH') {
    return 'text-emerald-600 dark:text-emerald-400';
  }
  if (v === 'Strong Sell' || v === 'Sell' || v === 'SELL' || v === 'BEARISH') {
    return 'text-rose-600 dark:text-rose-400';
  }
  return 'text-amber-600 dark:text-amber-400';
}

export const PriceForecastPanel: React.FC<PriceForecastPanelProps> = React.memo(({
  sym,
  src = 'bn',
  tf,
  candles,
  res,
  ev,
  ind,
  priceInd,
  smc,
  extraStats,
  majorLevels,
  expanded: controlledExpanded,
  onExpandedChange,
  onSimulateSymbol,
  onOpenBacktest,
  onToast,
}) => {
  const { addSimAlert } = useAppData();
  const [horizon, setHorizon] = useState<ForecastHorizon>('swing');
  const [factorTab, setFactorTab] = useState<FactorTab>('all');
  const [indTab, setIndTab] = useState<IndicatorGroupTab>('all');
  const [hoverStepIdx, setHoverStepIdx] = useState<number | null>(null);
  const [internalExpanded, setInternalExpanded] = useState<boolean>(() =>
    readStorageJson<boolean>('cd-quant-forecast-open-v1', true)
  );
  const expanded = controlledExpanded ?? internalExpanded;
  const toggleExpanded = () => {
    const next = !expanded;
    if (onExpandedChange) onExpandedChange(next);
    else setInternalExpanded(next);
  };

  useEffect(() => {
    writeStorageJson('cd-quant-forecast-open-v1', expanded);
  }, [expanded]);

  const currentPrice = candles.length ? candles[candles.length - 1].c : 0;

  const forecast = useMemo(
    () =>
      !expanded
        ? null
        : computeQuantPriceForecast({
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
            includeValidation: true,
          }),
    [sym, tf, horizon, candles, res, ev, ind, priceInd, smc, extraStats, majorLevels, expanded]
  );

  const visibleFactors = useMemo(() => {
    if (!forecast) return [];
    if (factorTab === 'all') return forecast.factors;
    return forecast.factors.filter((f) => f.category === factorTab);
  }, [forecast, factorTab]);

  const visibleIndicators = useMemo(() => {
    if (!forecast) return [];
    if (indTab === 'all') return forecast.indicatorSummary.items;
    return forecast.indicatorSummary.items.filter((it) => it.group === indTab);
  }, [forecast, indTab]);

  const coneChart = useMemo(() => {
    if (!forecast || !candles.length) return null;
    const hist = candles.slice(-20);
    const traj = forecast.trajectory;
    if (!hist.length || !traj.length) return null;

    const W = 452;
    const H = 180;
    const padL = 10;
    const padR = 76;
    const padT = 18;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const allPrices = [
      ...hist.map((c) => c.c),
      ...traj.flatMap((t) =>
        t.analogPrice != null
          ? [t.basePrice, t.bullPrice, t.bearPrice, t.analogPrice]
          : [t.basePrice, t.bullPrice, t.bearPrice]
      ),
    ].filter((v) => Number.isFinite(v) && v > 0);

    if (!allPrices.length) return null;
    const minP = Math.min(...allPrices);
    const maxP = Math.max(...allPrices);
    const span = Math.max(maxP - minP, minP * 0.002);
    const yMin = minP - span * 0.14;
    const yMax = maxP + span * 0.14;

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

    const hasAnalog = traj.every((s) => s.analogPrice != null && Number.isFinite(s.analogPrice));
    const analogPath = hasAnalog
      ? [
          `M ${splitX.toFixed(1)} ${splitY.toFixed(1)}`,
          ...traj.map(
            (step, j) =>
              `L ${xOf(hist.length + j).toFixed(1)} ${yOf(step.analogPrice as number).toFixed(1)}`
          ),
        ].join(' ')
      : null;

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

    const stepNodes = traj.map((step, j) => ({
      idx: j,
      x: xOf(hist.length + j),
      baseY: yOf(step.basePrice),
      bullY: yOf(step.bullPrice),
      bearY: yOf(step.bearPrice),
      analogY: step.analogPrice != null ? yOf(step.analogPrice) : null,
      step,
    }));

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
      analogPath,
      bullLinePath,
      bearLinePath,
      conePolygon,
      lastHistClose,
      stepNodes,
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
  const biasTextCls = verdictColor(bias);

  const regime = forecast?.situation.regime || 'Range / Chop';
  const regimeTextCls =
    regime === 'Trending Bull'
      ? 'text-emerald-600 dark:text-emerald-400'
      : regime === 'Trending Bear'
        ? 'text-rose-600 dark:text-rose-400'
        : regime === 'Coiled Squeeze'
          ? 'text-violet-600 dark:text-violet-400'
          : regime === 'Breakout Watch'
            ? 'text-cyan-600 dark:text-cyan-400'
            : 'text-slate-600 dark:text-slate-300';

  const chgPct = forecast ? forecast.predictedChangePct : 0;
  const chgPositive = chgPct >= 0;

  const activeHoverNode =
    coneChart && hoverStepIdx != null ? coneChart.stepNodes[hoverStepIdx] ?? null : null;

  const handleSetAlert = async (price: number, label: string) => {
    if (!price || !(price > 0) || !(currentPrice > 0)) return;
    const dir = price >= currentPrice ? 'ABOVE' : 'BELOW';
    try {
      await addSimAlert({
        symbol: sym,
        source: src,
        targetPrice: price,
        direction: dir,
        label: `Forecast · ${label} (${tf})`,
        sound: true,
      });
      onToast?.(`Alert armed: ${sym} ${dir === 'ABOVE' ? '≥' : '≤'} ${fp(price)}`);
    } catch {
      onToast?.('Failed to set price alert');
    }
  };

  return (
    <section
      className="td-card p-3.5 sm:p-4 space-y-3.5"
      aria-label="Market Situation, Multi-Indicator Technical Analysis and Price Forecast"
    >
      {/* Header Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100">
            <Activity className="w-4 h-4 text-blue-500 shrink-0" />
            <span>16-Engine Forecast &amp; Technical Analysis</span>
          </div>
          <span aria-hidden="true" className="text-slate-400">·</span>
          <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
            {sym} / {tf}
          </span>
          {forecast && (
            <>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className={`inline-flex items-center gap-1 text-xs font-semibold ${regimeTextCls}`}>
                <Compass className="w-3.5 h-3.5 shrink-0" />
                <span>{regime}</span>
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className={`inline-flex items-center gap-1 text-xs font-mono font-bold tabular-nums ${biasTextCls}`}>
                {bias === 'BULLISH' ? (
                  <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                ) : bias === 'BEARISH' ? (
                  <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Target className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{bias} {forecast.confidencePct}%</span>
              </span>
              {forecast.validation && (
                <span
                  title={`Walk-forward check across ${forecast.validation.checkpointsTested} historical checkpoints`}
                  className="text-[11px] font-mono hidden md:inline tabular-nums text-slate-500 dark:text-slate-400"
                >
                  · Hist Accuracy{' '}
                  <strong
                    className={
                      forecast.validation.directionalHitRatePct >= 60
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : forecast.validation.directionalHitRatePct >= 48
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {forecast.validation.directionalHitRatePct}%
                  </strong>{' '}
                  ({forecast.validation.recentCorrect}/{forecast.validation.checkpointsTested})
                </span>
              )}
              <span className="text-[11px] font-mono text-slate-400 hidden xl:inline tabular-nums">
                · Score {forecast.compositeScore >= 0 ? '+' : ''}
                {forecast.compositeScore}/100 · {forecast.horizonLabel}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="td-segmented">
            {HORIZON_OPTIONS.map((opt) => {
              const active = horizon === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.hint}
                  onClick={() => setHorizon(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {onOpenBacktest && (
            <button
              type="button"
              onClick={onOpenBacktest}
              title={`Open Strategy & Grid Backtester for ${sym} (${tf})`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--line)] text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>Backtest {sym}</span>
            </button>
          )}

          {!expanded && (
            <span className="text-[11px] text-slate-400 hidden sm:inline">
              Collapsed · click expand to compute
            </span>
          )}
          <button
            type="button"
            onClick={toggleExpanded}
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
          Need at least 15 candles to compute 16-engine technical analysis &amp; forecast for {sym} ({tf}).
        </div>
      ) : (
        <>
          {/* Current Market Situation Diagnostic Matrix */}
          <div className="rounded-xl border border-[var(--line)] bg-[var(--card-subtle)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[var(--line)] overflow-hidden">
            <div className="px-3 py-2.5 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                <TrendingUp className="w-3 h-3" />
                <span>Trend &amp; {forecast.htfAlignment.tfLabel}</span>
              </div>
              <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                {forecast.trendMetrics.ribbonLabel} ·{' '}
                <span className={verdictColor(forecast.htfAlignment.trendBias)}>
                  {forecast.htfAlignment.trendBias}
                </span>
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                R² {forecast.trendMetrics.regR2}% · ER {forecast.trendMetrics.efficiencyRatio}% · HTF RSI {forecast.htfAlignment.htfRsi.toFixed(0)}
              </div>
            </div>

            <div className="px-3 py-2.5 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                <BarChart3 className="w-3 h-3" />
                <span>Analogs &amp; Div</span>
              </div>
              <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                {forecast.analogs
                  ? `${forecast.analogs.sampleCount} matches · ${forecast.analogs.bullWinRatePct}% Up`
                  : 'Collecting history'}
              </div>
              <div
                className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate"
                title={forecast.divergence.summary}
              >
                {forecast.divergence.kind === 'None'
                  ? forecast.analogs
                    ? `Med ${forecast.analogs.medianForwardPct >= 0 ? '+' : ''}${forecast.analogs.medianForwardPct}% (${forecast.analogs.avgSimilarityPct}% sim)`
                    : 'No active RSI/MACD Div'
                  : forecast.divergence.summary}
              </div>
            </div>

            <div className="px-3 py-2.5 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                <Gauge className="w-3 h-3" />
                <span>24-Ind Consensus</span>
              </div>
              <div className="text-[11px] font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400">{forecast.indicatorSummary.bullishCount}B</span>
                {' / '}
                <span className="text-slate-400">{forecast.indicatorSummary.neutralCount}N</span>
                {' / '}
                <span className="text-rose-600 dark:text-rose-400">{forecast.indicatorSummary.bearishCount}S</span>
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                MA: {forecast.indicatorSummary.maVerdict} · Osc: {forecast.indicatorSummary.oscVerdict}
              </div>
            </div>

            <div className="px-3 py-2.5 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-violet-600 dark:text-violet-400">
                <Zap className="w-3 h-3" />
                <span>Volatility &amp; Sweep</span>
              </div>
              <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate" title={forecast.situation.latestSweep}>
                {forecast.situation.latestSweep}
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate" title={forecast.situation.volatilityState}>
                1σ ±{forecast.expectedMove.oneSigmaPct}% · HV {forecast.expectedMove.hvAnnualPct}%
              </div>
            </div>

            <div className="px-3 py-2.5 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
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

            <div className="px-3 py-2.5 space-y-0.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                <Flame className="w-3 h-3" />
                <span>Breakout &amp; Flow</span>
              </div>
              <div className="text-[11px] font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums truncate">
                {forecast.situation.breakoutProbPct}% Break · {forecast.situation.donchianPosPct}% Rng
              </div>
              <div
                className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate"
                title={forecast.situation.flowSummaryText}
              >
                {forecast.situation.flowSummaryText}
              </div>
            </div>
          </div>

          {/* Core Forecast Row: Targets + Interactive Trajectory Fan + Thesis */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
            {/* Column 1: Quantitative Targets & Key Levels */}
            <div className="lg:col-span-4 rounded-xl border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/55 p-3 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Consensus Target ({forecast.horizonLabel})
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
                  <div className="text-[10px] font-mono text-slate-400">Spot</div>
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
                  <span className="text-slate-500 dark:text-slate-400">1σ Move</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200 truncate">
                    {fp(forecast.expectedMove.oneSigmaLow)}–{fp(forecast.expectedMove.oneSigmaHigh)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-slate-500 dark:text-slate-400">Entry Zone</span>
                  <span className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400 truncate">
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
                {forecast.fibonacci && (
                  <div className="col-span-2 flex items-center justify-between gap-1 text-[10.5px]">
                    <span className="text-slate-500 dark:text-slate-400">
                      Fib 0.618 / 1.272 ({forecast.fibonacci.trendDir})
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                      {fp(forecast.fibonacci.retracement618)} · {fp(forecast.fibonacci.ext1272)}
                    </span>
                  </div>
                )}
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

            {/* Column 2: Interactive Projected Price Fan + Analog Curve */}
            <div className="lg:col-span-4 rounded-xl border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/55 p-3 flex flex-col justify-between">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] mb-1">
                <span className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Interactive Forecast Cone
                </span>
                <div className="flex items-center gap-2 font-mono text-[10px]">
                  <span className="text-blue-500 font-semibold">- - Base</span>
                  {coneChart?.analogPath && (
                    <span className="text-amber-500 font-semibold">··· Analog</span>
                  )}
                  <span className="text-emerald-500">Cone</span>
                </div>
              </div>

              {activeHoverNode ? (
                <div className="mb-1 px-2 py-1 rounded-md border border-blue-500/25 bg-blue-500/5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums">
                  <span className="font-bold text-blue-600 dark:text-blue-400">
                    {activeHoverNode.step.stepLabel}
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">
                    Base {fp(activeHoverNode.step.basePrice)}
                  </span>
                  {activeHoverNode.step.analogPrice != null && (
                    <span className="text-amber-600 dark:text-amber-400">
                      Analog {fp(activeHoverNode.step.analogPrice)}
                    </span>
                  )}
                  <span className="text-emerald-600 dark:text-emerald-400">
                    ↑{fp(activeHoverNode.step.bullPrice)}
                  </span>
                  <span className="text-rose-600 dark:text-rose-400">
                    ↓{fp(activeHoverNode.step.bearPrice)}
                  </span>
                </div>
              ) : null}

              {coneChart ? (
                <svg
                  viewBox={`0 0 ${coneChart.W} ${coneChart.H}`}
                  className="w-full h-40 overflow-visible select-none"
                  aria-label="Interactive multi-engine projected price trajectory chart"
                  onMouseLeave={() => setHoverStepIdx(null)}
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

                  {coneChart.analogPath && (
                    <path
                      d={coneChart.analogPath}
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="1.6"
                      strokeDasharray="2 3"
                      strokeLinejoin="round"
                    />
                  )}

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

                  {activeHoverNode && (
                    <line
                      x1={activeHoverNode.x}
                      y1={coneChart.padT}
                      x2={activeHoverNode.x}
                      y2={coneChart.H - coneChart.padB}
                      stroke="#3b82f6"
                      strokeOpacity="0.45"
                      strokeWidth="1"
                    />
                  )}

                  {coneChart.stepNodes.map((node) => {
                    const hovered = hoverStepIdx === node.idx;
                    return (
                      <g
                        key={node.idx}
                        onMouseEnter={() => setHoverStepIdx(node.idx)}
                        className="cursor-crosshair"
                      >
                        <rect
                          x={node.x - 14}
                          y={coneChart.padT}
                          width={28}
                          height={coneChart.H - coneChart.padT - coneChart.padB}
                          fill="transparent"
                        />
                        <circle
                          cx={node.x}
                          cy={node.baseY}
                          r={hovered ? 4.5 : node.idx === coneChart.stepNodes.length - 1 ? 3.8 : 2.3}
                          fill="#3b82f6"
                        />
                        {hovered && node.analogY != null && (
                          <circle cx={node.x} cy={node.analogY} r={3.2} fill="#f59e0b" />
                        )}
                      </g>
                    );
                  })}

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
                <span>16-Engine + Historical Analog Cone</span>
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
                    Primary Drivers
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
                    Risks &amp; Volatility Bounds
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

          {/* Deep Technical Indicator Consensus Scorecard (24 Live Indicators) */}
          <div className="rounded-xl border border-[var(--line)] bg-slate-50/50 dark:bg-slate-900/40 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  24-Indicator Live Technical Scorecard
                </span>
                <div className="flex items-center gap-2 text-[11px] font-mono">
                  <span>
                    MAs:{' '}
                    <strong className={verdictColor(forecast.indicatorSummary.maVerdict)}>
                      {forecast.indicatorSummary.maVerdict}
                    </strong>
                  </span>
                  <span className="text-slate-400">·</span>
                  <span>
                    Osc:{' '}
                    <strong className={verdictColor(forecast.indicatorSummary.oscVerdict)}>
                      {forecast.indicatorSummary.oscVerdict}
                    </strong>
                  </span>
                  <span className="text-slate-400">·</span>
                  <span>
                    Flow:{' '}
                    <strong className={verdictColor(forecast.indicatorSummary.flowVerdict)}>
                      {forecast.indicatorSummary.flowVerdict}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {IND_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setIndTab(t.id)}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer ${
                      indTab === t.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Bullish / Neutral / Bearish Meter Bar */}
            <div className="space-y-1">
              {(() => {
                const tot = Math.max(1, forecast.indicatorSummary.totalCount);
                const bullPct = (forecast.indicatorSummary.bullishCount / tot) * 100;
                const neuPct = (forecast.indicatorSummary.neutralCount / tot) * 100;
                const bearPct = Math.max(0, 100 - bullPct - neuPct);
                return (
                  <svg
                    viewBox="0 0 100 4"
                    preserveAspectRatio="none"
                    className="w-full h-1.5 rounded-full overflow-hidden block bg-slate-200 dark:bg-slate-800"
                    aria-label="Bullish neutral bearish indicator ratio bar"
                  >
                    <rect x={0} y={0} width={bullPct} height={4} fill="#10b981" />
                    <rect x={bullPct} y={0} width={neuPct} height={4} fill="#64748b" />
                    <rect x={bullPct + neuPct} y={0} width={bearPct} height={4} fill="#f43f5e" />
                  </svg>
                );
              })()}
              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  {forecast.indicatorSummary.bullishCount} Bullish
                </span>
                <span className="text-slate-500">
                  {forecast.indicatorSummary.neutralCount} Neutral
                </span>
                <span className="text-rose-600 dark:text-rose-400 font-semibold">
                  {forecast.indicatorSummary.bearishCount} Bearish
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-1.5">
              {visibleIndicators.map((it) => {
                const sigCls =
                  it.signal === 'BUY'
                    ? 'border-emerald-500/25 bg-emerald-500/[0.04]'
                    : it.signal === 'SELL'
                      ? 'border-rose-500/25 bg-rose-500/[0.04]'
                      : 'border-[var(--line)] bg-white/60 dark:bg-slate-950/40';
                return (
                  <div
                    key={it.id}
                    title={`${it.name}: ${it.valueText} — ${it.note}`}
                    className={`rounded-lg border px-2 py-1.5 space-y-0.5 ${sigCls}`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10.5px]">
                      <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                        {it.name}
                      </span>
                      <span className={`font-mono font-bold text-[9.5px] shrink-0 ${verdictColor(it.signal)}`}>
                        {it.signal}
                      </span>
                    </div>
                    <div className="font-mono text-[10.5px] font-semibold text-slate-900 dark:text-slate-100 truncate tabular-nums">
                      {it.valueText}
                    </div>
                    <div className="text-[9px] text-slate-500 dark:text-slate-400 truncate">
                      {it.note}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Deep Analysis Row: Key Price Ladder + Expected Move + Patterns/Analogs/Backtest */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Key S/R & Liquidity Ladder + 1σ/2σ Expected Move */}
            <div className="lg:col-span-4 rounded-xl border border-[var(--line)] bg-slate-50/50 dark:bg-slate-900/40 p-3 space-y-2.5">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span>Key Level Ladder &amp; Volatility Bounds</span>
                <span className="font-mono">ATR {forecast.expectedMove.atrPct}%</span>
              </div>

              <div className="space-y-1">
                {forecast.keyLevelsLadder.map((lvl, idx) => (
                  <div
                    key={`${lvl.label}-${idx}`}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded-md border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 text-[10.5px]"
                  >
                    <span className="text-slate-600 dark:text-slate-300 truncate">{lvl.label}</span>
                    <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                      <span
                        className={`font-semibold ${
                          lvl.side === 'res'
                            ? 'text-rose-600 dark:text-rose-400'
                            : lvl.side === 'sup'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-blue-600 dark:text-blue-400'
                        }`}
                      >
                        {fp(lvl.price)}
                      </span>
                      <span className="text-[9.5px] text-slate-400 w-12 text-right">
                        {lvl.pctFromSpot >= 0 ? '+' : ''}
                        {lvl.pctFromSpot}%
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSetAlert(lvl.price, lvl.label)}
                        title={`Set price alert at ${fp(lvl.price)}`}
                        aria-label={`Set alert at ${lvl.label}`}
                        className="text-slate-400 hover:text-amber-500 cursor-pointer"
                      >
                        <Bell className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-1.5 border-t border-[var(--line)] grid grid-cols-2 gap-2 text-[10px] font-mono tabular-nums">
                <div>
                  <div className="text-slate-400">1σ (68%) Expected</div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {fp(forecast.expectedMove.oneSigmaLow)} – {fp(forecast.expectedMove.oneSigmaHigh)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">2σ (95%) Tail Band</div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {fp(forecast.expectedMove.twoSigmaLow)} – {fp(forecast.expectedMove.twoSigmaHigh)}
                  </div>
                </div>
              </div>
            </div>

            {/* Active Patterns & Empirical Hit Rate */}
            <div className="lg:col-span-4 rounded-xl border border-[var(--line)] bg-slate-50/50 dark:bg-slate-900/40 p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span>Detected Patterns &amp; Hit Rates</span>
                <span className="font-mono">{forecast.activePatterns.length} recent</span>
              </div>
              {forecast.activePatterns.length === 0 ? (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 py-1">
                  No major candlestick or chart structure pattern fired in the last 10 bars.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {forecast.activePatterns.slice(0, 3).map((pat, idx) => {
                    const dirCls =
                      pat.direction === 'Bullish'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : pat.direction === 'Bearish'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500';
                    return (
                      <div
                        key={`${pat.name}-${idx}`}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {pat.name}{' '}
                            <span className="font-mono text-[10px] text-slate-400">
                              · {pat.barsAgo === 0 ? 'Now' : `${pat.barsAgo}b ago`}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {pat.sampleLabel}
                            {pat.avgBarsToTarget != null ? ` · Avg ${pat.avgBarsToTarget}b` : ''}
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono">
                          <div className={`font-bold text-[11px] ${dirCls}`}>
                            {pat.likelihoodPct != null ? `${pat.likelihoodPct}% Hit` : `${pat.score} Score`}
                          </div>
                          {pat.targetPrice != null && (
                            <div className="text-[10px] text-slate-500">
                              Tgt {fp(pat.targetPrice)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="pt-1.5 border-t border-[var(--line)] text-[10.5px]">
                <span className="font-semibold text-slate-500 dark:text-slate-400">Divergence: </span>
                <span
                  className={
                    forecast.divergence.strength > 0
                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                      : forecast.divergence.strength < 0
                        ? 'text-rose-600 dark:text-rose-400 font-medium'
                        : 'text-slate-600 dark:text-slate-300'
                  }
                >
                  {forecast.divergence.summary}
                </span>
              </div>
            </div>

            {/* Historical Shape Analogs & Model Backtest Check */}
            <div className="lg:col-span-4 rounded-xl border border-[var(--line)] bg-slate-50/50 dark:bg-slate-900/40 p-3 flex flex-col justify-between gap-2.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <span>Past Price Analogs &amp; Backtest</span>
                  {forecast.analogs && (
                    <span className="font-mono text-amber-600 dark:text-amber-400">
                      {forecast.analogs.bullWinRatePct}% Up · Med {forecast.analogs.medianForwardPct >= 0 ? '+' : ''}
                      {forecast.analogs.medianForwardPct}%
                    </span>
                  )}
                </div>
                {!forecast.analogs ? (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 py-1">
                    Need more candle history (&ge;64% similarity) to display historical shape matches.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {forecast.analogs.matches.slice(0, 2).map((m) => {
                      const pos = m.forwardReturnPct >= 0;
                      return (
                        <div
                          key={m.endIdx}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 text-[11px]"
                        >
                          <div className="min-w-0">
                            <div className="font-mono text-[10.5px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {fmtT(m.timestamp)}
                            </div>
                            <div className="font-mono text-[10px] text-slate-400">
                              {m.similarityPct}% match · Peak {m.maxGainPct >= 0 ? '+' : ''}
                              {m.maxGainPct}% / DD {m.maxDrawdownPct}%
                            </div>
                          </div>
                          <span
                            className={`font-mono font-bold text-[11px] tabular-nums shrink-0 ${
                              pos
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {pos ? '+' : ''}
                            {m.forwardReturnPct}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {forecast.validation && (
                <div className="pt-2 border-t border-[var(--line)] grid grid-cols-3 gap-2 text-center font-mono">
                  <div className="rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 py-1.5 px-1">
                    <div className="text-[9.5px] text-slate-400">Dir Hit</div>
                    <div
                      className={`text-sm font-bold tabular-nums ${
                        forecast.validation.directionalHitRatePct >= 60
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : forecast.validation.directionalHitRatePct >= 48
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {forecast.validation.directionalHitRatePct}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 py-1.5 px-1">
                    <div className="text-[9.5px] text-slate-400">In Cone</div>
                    <div className="text-sm font-bold tabular-nums text-blue-600 dark:text-blue-400">
                      {forecast.validation.coneContainmentPct}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 py-1.5 px-1">
                    <div className="text-[9.5px] text-slate-400">Avg Err</div>
                    <div className="text-sm font-bold tabular-nums text-slate-700 dark:text-slate-200">
                      ±{forecast.validation.meanAbsErrorPct}%
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 16-Engine Quantitative Breakdown */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                16-Engine Confluence Matrix
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {FACTOR_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setFactorTab(t.id)}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer ${
                      factorTab === t.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 xl:grid-cols-8 gap-2">
              {visibleFactors.map((f) => {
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
                    className={`rounded-lg border px-2 py-1.5 space-y-0.5 ${cls}`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10.5px] font-semibold">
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

          {/* AI Signal Decision Gate (Gemini Decisions API) */}
          <SignalDecisionCard
            sym={sym}
            src={src}
            tf={tf}
            horizon={horizon}
            currentPrice={currentPrice}
            forecast={forecast}
            onSimulateSymbol={onSimulateSymbol}
            onToast={onToast}
          />

          {/* Future Planning Scenarios Playbook */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>Future Planning Playbook (If / Then Scenarios)</span>
              <span className="font-mono">One-click simulate or arm price alert</span>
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
                    className={`rounded-xl border p-2.5 space-y-2 flex flex-col justify-between ${cardCls}`}
                  >
                    <div className="space-y-2">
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
                    </div>

                    <div className="space-y-2">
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

                      <div className="flex items-center gap-1.5 pt-1">
                        {onSimulateSymbol && (
                          <button
                            type="button"
                            onClick={() =>
                              onSimulateSymbol({
                                sym,
                                src,
                                side: plan.bias === 'SHORT' ? 'SHORT' : 'LONG',
                                entryPrice: currentPrice > 0 ? currentPrice : undefined,
                                stopLoss: plan.stopLoss,
                                takeProfit: plan.target1,
                                mode: 'replace',
                              })
                            }
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[10.5px] font-semibold cursor-pointer transition-colors"
                          >
                            <Play className="w-3 h-3" />
                            <span>Simulate Plan</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleSetAlert(plan.target1, `${plan.tag} T1`)}
                          title={`Set alert at T1 (${fp(plan.target1)})`}
                          className="inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md border border-[var(--line)] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[10.5px] font-medium cursor-pointer transition-colors"
                        >
                          <Bell className="w-3 h-3 text-amber-500" />
                          <span>Alert T1</span>
                        </button>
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

PriceForecastPanel.displayName = 'PriceForecastPanel';
