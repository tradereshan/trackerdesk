import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnalyzeResult,
  Candle,
  ComparisonSeriesItem,
  EvalResult,
  ExtraStats,
  LevelVirtualTradePlan,
  MajorLevelAnalysisResult,
  Pattern,
  PatternCategory,
  SmcData,
  SymbolSource,
} from '../types';
import {
  DEF,
  LtfPatternEffectiveness,
  PatternTargetConfidence,
  PatternWinLossSummary,
  SR_BASIS_EXPLANATION,
  analyze,
  buildLevelVirtualTradePlan,
  computeBatchLtfEffectiveness,
  computeConfluence,
  computeLtfPatternEffectiveness,
  computePatternTargetConfidence,
  computePatternWinLossSummary,
  evaluate,
  getActiveBrokerProfile,
  oddsForecast,
  patternCategory,
  projectionSummaryRows,
  swingPlan,
} from '../utils/patterns';
import { BROKERS_UPDATED_EVENT } from '../utils/brokerConfig';
import { useAppData } from '../contexts/AppDataContext';
import { NORMAL_TFS, NSE_TFS, TFS } from '../services/symbols';
import { loadKlines } from '../services/marketApi';
import { fmtT, fp, fv, grade, sgn } from '../utils/format';
import { PaneId, PaneIndicators, PriceIndicatorLines } from '../utils/indicators';
import { computeQuantPriceForecast } from '../utils/priceForecast';
import { computeChartVolumeAnalysis, detectPriceVolDivergences } from '../utils/chartQuantOverlay';
import { ChartSettingsState } from './Toolbar';
import { AdvancedStatsCard } from './AdvancedStatsCard';

function dirColorCls(dir: number) {
  return dir > 0
    ? 'text-emerald-600 dark:text-emerald-400'
    : dir < 0
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-blue-600 dark:text-blue-400';
}

function barBg(dir: number) {
  return dir > 0 ? 'bg-emerald-500' : dir < 0 ? 'bg-rose-500' : 'bg-blue-500';
}

function confidenceColorCls(pct: number) {
  if (pct >= 65) return 'text-emerald-600 dark:text-emerald-400';
  if (pct >= 52) return 'text-teal-600 dark:text-teal-400';
  if (pct >= 40) return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-600 dark:text-rose-400';
}

function confidenceStrokeColor(pct: number) {
  if (pct >= 65) return '#10b981';
  if (pct >= 52) return '#14b8a6';
  if (pct >= 40) return '#f59e0b';
  return '#f43f5e';
}

const PatternConfidenceGauge: React.FC<{
  data: PatternTargetConfidence | null;
  totalBars: number;
}> = ({ data, totalBars }) => {
  const pct = data ? data.likelihoodPct : 0;
  // Semi-circle geometry: center (90, 82), radius 66
  const cx = 90;
  const cy = 84;
  const r = 64;
  const arcLen = Math.PI * r;
  const dashOffset = arcLen * (1 - pct / 100);
  // Needle angle: 180deg (left, 0%) to 0deg (right, 100%)
  const angleRad = Math.PI * (1 - pct / 100);
  const nx = cx + (r - 12) * Math.cos(angleRad);
  const ny = cy - (r - 12) * Math.sin(angleRad);
  const strokeCol = data ? confidenceStrokeColor(pct) : '#64748b';

  return (
    <section className="td-card p-3.5 space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Target Confidence Gauge
        </h3>
        {data && (
          <span
            className={`text-[11px] font-mono font-semibold ${confidenceColorCls(data.likelihoodPct)}`}
          >
            {data.tier}
          </span>
        )}
      </div>

      {data ? (
        <>
          {/* Semi-circular SVG Arc Gauge */}
          <div className="relative flex flex-col items-center pt-1">
            <svg
              viewBox="0 0 180 102"
              className="w-full max-w-[210px] h-auto overflow-visible select-none"
              aria-label={`Target confidence gauge ${pct}%`}
            >
              <defs>
                <linearGradient id="tdGaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#f43f5e" />
                  <stop offset="45%" stopColor="#f59e0b" />
                  <stop offset="100%" stopColor="#10b981" />
                </linearGradient>
              </defs>

              {/* Background Track */}
              <path
                d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
                fill="none"
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-800"
                strokeWidth="12"
                strokeLinecap="round"
              />

              {/* Subtle colored track preview */}
              <path
                d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
                fill="none"
                stroke="url(#tdGaugeGrad)"
                strokeOpacity="0.18"
                strokeWidth="12"
                strokeLinecap="round"
              />

              {/* Active Fill Arc */}
              <path
                d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
                fill="none"
                stroke={strokeCol}
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={arcLen}
                strokeDashoffset={dashOffset}
                className="transition-all duration-500 ease-out"
              />

              {/* Tick marks (0%, 25%, 50%, 75%, 100%) */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const a = Math.PI * (1 - t);
                const x1 = cx + (r + 9) * Math.cos(a);
                const y1 = cy - (r + 9) * Math.sin(a);
                const x2 = cx + (r + 13) * Math.cos(a);
                const y2 = cy - (r + 13) * Math.sin(a);
                return (
                  <line
                    key={t}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="currentColor"
                    className="text-slate-400 dark:text-slate-600"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                );
              })}

              {/* Center Needle */}
              <line
                x1={cx}
                y1={cy}
                x2={nx}
                y2={ny}
                stroke={strokeCol}
                strokeWidth="2.5"
                strokeLinecap="round"
                className="transition-all duration-500 ease-out"
              />
              <circle cx={cx} cy={cy} r="4.5" fill={strokeCol} />
              <circle cx={cx} cy={cy} r="2" fill="#ffffff" />

              {/* Endpoint scale labels */}
              <text
                x={cx - r - 2}
                y={cy + 14}
                textAnchor="middle"
                className="fill-slate-400 text-[9px] font-mono"
              >
                0%
              </text>
              <text
                x={cx}
                y={cy - r - 15}
                textAnchor="middle"
                className="fill-slate-400 text-[9px] font-mono"
              >
                50%
              </text>
              <text
                x={cx + r + 2}
                y={cy + 14}
                textAnchor="middle"
                className="fill-slate-400 text-[9px] font-mono"
              >
                100%
              </text>
            </svg>

            {/* Primary Percentage Readout */}
            <div className="-mt-4 text-center">
              <div
                className={`font-mono text-2xl font-bold tabular-nums leading-none ${confidenceColorCls(pct)}`}
              >
                {pct}%
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate max-w-[220px]">
                {data.pattern.name}
              </div>
            </div>
          </div>

          {/* Target & Stop Projections */}
          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
            <div>
              <div className="text-[10px] text-slate-400 uppercase tracking-wider">Target (+1 ATR)</div>
              <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {fp(data.targetPrice)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-slate-400 uppercase tracking-wider">Stop (-1 ATR)</div>
              <div className="font-mono font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                {fp(data.stopPrice)}
              </div>
            </div>
          </div>

          {/* Historical Performance Backing */}
          <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
            <div>
              <div className="text-[10px] text-slate-400">History</div>
              <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                {data.exactTotal > 0
                  ? `${data.exactHits}/${data.exactTotal}`
                  : data.peerTotal > 0
                    ? `${data.peerHits}/${data.peerTotal}`
                    : 'Prior'}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Avg speed</div>
              <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                {data.avgBarsToTarget != null ? `${data.avgBarsToTarget}b` : '—'}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-slate-400">Avg MFE</div>
              <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                {data.avgMfeAtr.toFixed(2)}×ATR
              </div>
            </div>
          </div>

          <div className="text-[10px] font-mono text-slate-400 leading-snug">
            {data.scopeLabel} · tested across {totalBars} bars (16-bar window)
          </div>
        </>
      ) : (
        <p className="text-xs text-slate-400 py-3">
          No directional pattern active to gauge. Select a signal below or switch timeframe.
        </p>
      )}
    </section>
  );
};

const PatternWinLossSummaryCard: React.FC<{
  sym: string;
  tf: string;
  summary: PatternWinLossSummary | null;
}> = ({ sym, tf, summary }) => {
  const decided = summary ? summary.wins + summary.losses : 0;
  const winPctWidth = decided > 0 && summary ? (summary.wins / decided) * 100 : 50;
  const ratioCls =
    !summary || summary.winLossRatio == null
      ? 'text-slate-600 dark:text-slate-300'
      : summary.winLossRatio >= 1.15
        ? 'text-emerald-600 dark:text-emerald-400'
        : summary.winLossRatio >= 0.9
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-rose-600 dark:text-rose-400';

  const bullPct =
    summary && summary.bullTotal > 0 ? Math.round((summary.bullWins / summary.bullTotal) * 100) : null;
  const bearPct =
    summary && summary.bearTotal > 0 ? Math.round((summary.bearWins / summary.bearTotal) * 100) : null;

  return (
    <section className="td-card p-3.5 space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Win / Loss Summary
        </h3>
        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
          {sym} · {tf}
        </span>
      </div>

      {summary && summary.sampleCount > 0 ? (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <div className="text-[10px] text-slate-400 uppercase tracking-wider">W/L Ratio</div>
              <div className={`font-mono text-2xl font-bold tabular-nums leading-tight ${ratioCls}`}>
                {summary.winLossRatio != null ? `${summary.winLossRatio.toFixed(2)}:1` : '—'}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-slate-400 uppercase tracking-wider">
                Win Rate ({summary.sampleCount}/100)
              </div>
              <div className="font-mono text-sm font-bold tabular-nums text-slate-800 dark:text-slate-100">
                {summary.winRatePct}%{' '}
                <span className="text-xs font-medium text-slate-400">
                  ({summary.wins}W–{summary.losses}L)
                </span>
              </div>
            </div>
          </div>

          {/* Win vs Loss Proportion Bar */}
          <div className="h-2 rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
            <div
              className="bg-emerald-500 h-full transition-all duration-300"
              style={{ width: `${winPctWidth}%` }}
              title={`Wins: ${summary.wins}`}
            />
            <div
              className="bg-rose-500 h-full transition-all duration-300"
              style={{ width: `${100 - winPctWidth}%` }}
              title={`Losses: ${summary.losses}`}
            />
          </div>

          {/* Directional Split */}
          <div className="grid grid-cols-2 gap-2 pt-1 text-xs border-t border-slate-100 dark:border-slate-800/80">
            <div>
              <div className="text-[10px] text-slate-400">Bullish signals</div>
              <div className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {summary.bullTotal > 0 ? `${summary.bullWins}/${summary.bullTotal} (${bullPct}%)` : '—'}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-slate-400">Bearish signals</div>
              <div className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                {summary.bearTotal > 0 ? `${summary.bearWins}/${summary.bearTotal} (${bearPct}%)` : '—'}
              </div>
            </div>
          </div>

          {/* Best patterns in this 100-occurrence window */}
          {summary.topPatterns.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Top patterns (sample)
              </div>
              {summary.topPatterns.map((item) => (
                <div
                  key={item.name}
                  className="flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="text-slate-600 dark:text-slate-300 truncate">{item.name}</span>
                  <span className="font-mono font-semibold tabular-nums shrink-0 text-slate-800 dark:text-slate-100">
                    {item.wins}W–{item.losses}L{' '}
                    <span className={confidenceColorCls(item.winRatePct)}>
                      ({item.winRatePct}%)
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="text-[10px] font-mono text-slate-400 leading-snug">
            Last {summary.sampleCount} of {summary.totalDetected} directional hits · ±1 ATR (16b)
          </div>
        </>
      ) : (
        <p className="text-xs text-slate-400 py-2">
          Not enough resolved directional occurrences in active categories for {sym} ({tf}).
        </p>
      )}
    </section>
  );
};

/* ==================== LOWER TIMEFRAME (LTF) EFFECTIVENESS CARD ==================== */

function effectivenessColorCls(score: number) {
  if (score >= 75) return 'text-emerald-600 dark:text-emerald-400';
  if (score >= 55) return 'text-teal-600 dark:text-teal-400';
  if (score >= 40) return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-600 dark:text-rose-400';
}

const PatternLtfEffectivenessCard: React.FC<{
  effectiveness: LtfPatternEffectiveness | null;
  ltfTf: string;
  onSelectLtf: (tf: '15m' | '5m') => void;
  chartTf: string;
  onSelectTf?: (tf: string) => void;
  loading: boolean;
}> = ({ effectiveness, ltfTf, onSelectLtf, chartTf, onSelectTf, loading }) => {
  const eff = effectiveness;
  const score = eff ? eff.effectivenessScore : null;

  return (
    <section className="td-card p-3.5 space-y-3">
      {/* Header with Title and LTF Resolution Switcher */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            LTF Verification & Effectiveness
          </h3>
          <div className="text-[11px] text-slate-400">
            Confirmed by lower timeframe price reaction
          </div>
        </div>

        {/* Segmented LTF selector */}
        <div className="inline-flex items-center p-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px]">
          {(['15m', '5m'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onSelectLtf(t)}
              className={`px-2 py-0.5 rounded font-mono font-medium transition-colors cursor-pointer ${
                ltfTf === t
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {eff ? (
        <>
          {/* Main Effectiveness Score & Status */}
          <div className="flex items-baseline justify-between gap-3 pt-1">
            <div>
              <div className="flex items-baseline gap-2">
                <span
                  className={`font-mono text-3xl font-bold tabular-nums leading-none ${
                    score != null ? effectivenessColorCls(score) : 'text-slate-500'
                  }`}
                >
                  {score != null ? score : '—'}
                </span>
                <span className="text-xs font-mono text-slate-400">/ 100</span>
              </div>
              <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300 mt-1">
                {eff.tier} · {eff.status}
              </div>
            </div>

            <div className="text-right">
              <span
                className={`inline-block font-mono text-xs font-bold px-2 py-0.5 rounded ${
                  eff.hitTargetFirst
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : eff.hitStopFirst
                      ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {eff.hitTargetFirst
                  ? 'Target Hit'
                  : eff.hitStopFirst
                    ? 'Stopped Out'
                    : 'Reaction Active'}
              </span>
              <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                {eff.observedHours > 0 ? `${eff.observedHours}h post-formation` : 'Current bar'}
              </div>
            </div>
          </div>

          {/* Visual Reaction Excursion Bar (MFE vs MAE) */}
          <div className="space-y-1">
            <div className="flex justify-between text-[10px] font-mono text-slate-400">
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                MFE +{eff.mfeAtr.toFixed(2)} ATR ({fp(eff.mfe)})
              </span>
              <span className="text-rose-600 dark:text-rose-400 font-semibold">
                MAE -{eff.maeAtr.toFixed(2)} ATR ({fp(eff.mae)})
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${Math.round(eff.edgeRatio * 100)}%` }}
                title={`Favorable edge: ${Math.round(eff.edgeRatio * 100)}%`}
              />
              <div
                className="h-full bg-rose-500 transition-all duration-300"
                style={{ width: `${Math.round((1 - eff.edgeRatio) * 100)}%` }}
                title={`Adverse drawdown: ${Math.round((1 - eff.edgeRatio) * 100)}%`}
              />
            </div>
          </div>

          {/* Key LTF Reaction Statistics */}
          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
            <div>
              <div className="text-[10px] text-slate-400">Follow-Through</div>
              <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                {eff.followThroughPct}%
              </div>
              <div className="text-[10px] text-slate-400">
                {eff.favorableBars}/{eff.totalLtfBars} {ltfTf} bars
              </div>
            </div>

            <div>
              <div className="text-[10px] text-slate-400">Edge Ratio</div>
              <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                {(eff.edgeRatio * 100).toFixed(0)}%
              </div>
              <div className="text-[10px] text-slate-400">MFE / Excursion</div>
            </div>

            <div className="text-right">
              <div className="text-[10px] text-slate-400">Resolution</div>
              <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                {ltfTf} verification
              </div>
              <div className="text-[10px] text-slate-400">
                {loading ? 'Refreshing…' : 'Data synced'}
              </div>
            </div>
          </div>

          {/* Qualitative Summary Note */}
          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug pt-1 bg-slate-50 dark:bg-slate-800/40 p-2 rounded">
            {eff.summary}
          </div>
        </>
      ) : (
        <p className="text-xs text-slate-400 py-2">
          {loading
            ? `Loading ${ltfTf} lower-timeframe data for pattern verification…`
            : 'Select an identified pattern to view lower timeframe verification & effectiveness.'}
        </p>
      )}

      {/* Preferred 1h Anchor Notice / Quick Switcher */}
      {chartTf !== '1h' && onSelectTf && (
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs">
          <span className="text-[11px] text-slate-500">
            Preferred detection timeframe is <strong className="font-mono">1h</strong>
          </span>
          <button
            type="button"
            onClick={() => onSelectTf('1h')}
            className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Switch chart to 1h →
          </button>
        </div>
      )}
    </section>
  );
};

/* ==================== SIDE PANELS (Bias, Win/Loss Summary, Confidence Gauge, Top Signals, Confluence) ==================== */
interface ChartSidePanelsProps {
  sym: string;
  src?: SymbolSource;
  tf: string;
  dataSource?: 'spot' | 'fut';
  candles: Candle[];
  res: AnalyzeResult | null;
  ev: EvalResult | null;
  ind?: PaneIndicators | null;
  priceInd?: PriceIndicatorLines | null;
  smc: SmcData | null;
  minScore: number;
  patternCats: Record<PatternCategory, boolean>;
  selectedBarIdx: number | null;
  theme: 'slate' | 'paper';
  settings?: ChartSettingsState;
  onUpdateSettings?: (patch: Partial<ChartSettingsState>) => void;
  onFocusSignal: (barIdx: number) => void;
  onSelectTf?: (tf: string) => void;
}

export const ChartSidePanels: React.FC<ChartSidePanelsProps> = React.memo(({
  sym,
  src,
  tf,
  dataSource,
  candles,
  res,
  ev,
  ind = null,
  priceInd = null,
  smc,
  minScore,
  patternCats,
  selectedBarIdx,
  theme,
  settings,
  onUpdateSettings,
  onFocusSignal,
  onSelectTf,
}) => {
  const [ltfTf, setLtfTf] = useState<'15m' | '5m'>('15m');
  const [patternAnchor, setPatternAnchor] = useState<'1h' | 'current'>('1h');
  const [ltfCandles, setLtfCandles] = useState<Candle[]>([]);
  const [ltfLoading, setLtfLoading] = useState(false);
  const [anchor1hCandles, setAnchor1hCandles] = useState<Candle[] | null>(null);
  const [anchor1hRes, setAnchor1hRes] = useState<AnalyzeResult | null>(null);
  const [anchor1hLoading, setAnchor1hLoading] = useState(false);

  // Fetch lower timeframe candles (15m or 5m) for cross-referencing
  useEffect(() => {
    let active = true;
    if (!sym) return;

    setLtfLoading(true);
    const actualSym = src === 'nse' && !sym.includes('.') ? `${sym}.NS` : sym;
    const marketType = src === 'yf' ? 'yf' : src === 'nse' ? 'yf' : (dataSource || 'spot');

    loadKlines(actualSym, ltfTf, 500, marketType)
      .then((klineData) => {
        if (!active) return;
        setLtfCandles(klineData);
        setLtfLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setLtfLoading(false);
      });

    return () => {
      active = false;
    };
  }, [sym, src, dataSource, ltfTf]);

  // If patternAnchor is '1h' and current tf is not '1h', fetch 1h candles
  useEffect(() => {
    let active = true;
    if (!sym || tf === '1h' || patternAnchor !== '1h') {
      setAnchor1hCandles(null);
      setAnchor1hRes(null);
      return;
    }

    setAnchor1hLoading(true);
    const actualSym = src === 'nse' && !sym.includes('.') ? `${sym}.NS` : sym;
    const marketType = src === 'yf' ? 'yf' : src === 'nse' ? 'yf' : (dataSource || 'spot');

    loadKlines(actualSym, '1h', 500, marketType)
      .then((klineData) => {
        if (!active) return;
        setAnchor1hCandles(klineData);
        setAnchor1hRes(analyze(klineData));
        setAnchor1hLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setAnchor1hLoading(false);
      });

    return () => {
      active = false;
    };
  }, [sym, src, dataSource, tf, patternAnchor]);

  const activeCandles =
    patternAnchor === '1h' && anchor1hCandles && anchor1hCandles.length ? anchor1hCandles : candles;
  const activeRes =
    patternAnchor === '1h' && anchor1hRes ? anchor1hRes : res;
  const activeTf = patternAnchor === '1h' ? '1h' : tf;

  const n = activeCandles.length;
  const k = n - 1;
  const compCls = !ev
    ? 'text-slate-500'
    : ev.comp >= 20
      ? 'text-emerald-600 dark:text-emerald-400'
      : ev.comp <= -20
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-slate-600 dark:text-slate-300';

  const topSignals = useMemo(() => {
    if (!activeRes || !n) return [];
    const selected = activeRes.patterns.filter((p) => patternCats[patternCategory(p)]);
    const win = selected.filter((p) => k - p.i < 100).sort((a, b) => b.score - a.score);
    const strong = win.filter((p) => p.score >= minScore).slice(0, 10);
    return [...strong, ...win.filter((p) => p.score < minScore).slice(0, 10 - strong.length)];
  }, [activeRes, n, k, patternCats, minScore]);

  const activePattern = useMemo(() => {
    if (!activeRes || !n) return null;
    if (selectedBarIdx != null) {
      const atBar = activeRes.patterns
        .filter((p) => p.i === selectedBarIdx && patternCats[patternCategory(p)])
        .sort((a, b) => b.score - a.score)[0];
      if (atBar) return atBar;
    }
    return topSignals.find((p) => p.dir !== 0) || topSignals[0] || null;
  }, [activeRes, n, selectedBarIdx, patternCats, topSignals]);

  const targetConfidence = useMemo(
    () => computePatternTargetConfidence(activeCandles, activeRes, activePattern),
    [activeCandles, activeRes, activePattern]
  );

  const signalConfByKey = useMemo(() => {
    const map = new Map<string, number>();
    if (!activeRes || !n) return map;
    for (const p of topSignals) {
      const c = computePatternTargetConfidence(activeCandles, activeRes, p);
      if (c) map.set(`${p.name}-${p.i}`, c.likelihoodPct);
    }
    return map;
  }, [activeCandles, activeRes, n, topSignals]);

  // Cross-reference patterns on 1h anchor with lower timeframe data (15m/5m) to calculate Effectiveness Score
  const activeLtfEffectiveness = useMemo(
    () =>
      computeLtfPatternEffectiveness(
        activePattern,
        activeCandles,
        ltfCandles,
        ltfTf,
        activeRes
      ),
    [activePattern, activeCandles, ltfCandles, ltfTf, activeRes]
  );

  const ltfBatchMap = useMemo(
    () =>
      computeBatchLtfEffectiveness(
        topSignals,
        activeCandles,
        ltfCandles,
        ltfTf,
        activeRes
      ),
    [topSignals, activeCandles, ltfCandles, ltfTf, activeRes]
  );

  const winLossSummary = useMemo(
    () => computePatternWinLossSummary(activeCandles, activeRes, patternCats, 100),
    [activeCandles, activeRes, patternCats]
  );

  const confluence = useMemo(() => {
    if (!res || !candles.length) return null;
    return computeConfluence(candles, res, smc);
  }, [candles, res, smc]);

  const sideQuant = useMemo(() => {
    if (candles.length < 18) return null;
    return computeQuantPriceForecast({
      symbol: sym,
      tf,
      horizon: 'swing',
      candles,
      res,
      ev,
      ind,
      priceInd,
      smc,
      extraStats: null,
      majorLevels: null,
      includeValidation: false,
    });
  }, [sym, tf, candles, res, ev, ind, priceInd, smc]);

  const sideVol = useMemo(() => computeChartVolumeAnalysis(candles, ind), [candles, ind]);

  const sidePvDiv = useMemo(() => detectPriceVolDivergences(candles, ind), [candles, ind]);

  const cLastIdx = candles.length - 1;
  const erVal = cLastIdx >= 0 && ind?.er ? ind.er[cLastIdx] : null;
  const r2Val = cLastIdx >= 0 && ind?.linregR2 ? ind.linregR2[cLastIdx] : null;
  const slopePct = cLastIdx >= 0 && ind?.linregSlopePct ? ind.linregSlopePct[cLastIdx] : null;
  const zVal = cLastIdx >= 0 && ind?.zscore ? ind.zscore[cLastIdx] : null;
  const bbwVal = cLastIdx >= 0 && ind?.bbw ? ind.bbw[cLastIdx] : null;
  const elderNet = cLastIdx >= 0 && ind?.elderNet ? ind.elderNet[cLastIdx] : null;
  const chandelierDir =
    cLastIdx >= 0 && priceInd?.chandelierDir ? priceInd.chandelierDir[cLastIdx] : null;
  const chandelierStop =
    cLastIdx >= 0 && priceInd?.chandelier ? priceInd.chandelier[cLastIdx] : null;

  return (
    <aside className="space-y-3">
      {/* Composite Bias */}
      <section className="td-card p-3.5 space-y-3">
        <div className="flex items-baseline justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Composite bias
          </h3>
          <span className={`text-xs font-semibold ${compCls}`}>{ev?.verdict || '—'}</span>
        </div>

        <div className="flex items-baseline gap-2">
          <span className={`font-mono text-2xl font-bold tabular-nums ${compCls}`}>
            {ev ? sgn(ev.comp) : '—'}
          </span>
          <span className="text-[11px] font-mono text-slate-400">/ ±100</span>
        </div>

        <div className="relative h-2 rounded-full bg-gradient-to-r from-rose-500/80 via-slate-300 dark:via-slate-700 to-emerald-500/80">
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white border-2 border-slate-900 dark:border-slate-100 shadow transition-all"
            style={{ left: `${ev ? (ev.comp + 100) / 2 : 50}%` }}
          />
        </div>

        <div className="grid grid-cols-3 gap-2 pt-1 text-xs border-t border-slate-100 dark:border-slate-800/80">
          <div>
            <div className="text-[11px] text-slate-400">Patterns</div>
            <div className={`font-mono font-semibold tabular-nums ${ev ? dirColorCls(ev.pat) : ''}`}>
              {ev ? sgn(ev.pat) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Indicators</div>
            <div className={`font-mono font-semibold tabular-nums ${ev ? dirColorCls(ev.ind) : ''}`}>
              {ev ? sgn(ev.ind) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Counts</div>
            <div className="font-mono font-semibold tabular-nums">
              {ev ? (
                <>
                  <span className="text-emerald-600 dark:text-emerald-400">{ev.bu}▲</span>{' '}
                  <span className="text-slate-400">·</span>{' '}
                  <span className="text-rose-600 dark:text-rose-400">{ev.be}▼</span>
                </>
              ) : (
                '—'
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Live Chart Technicals, 24-Indicator Consensus & Quick Overlays */}
      {sideQuant && (
        <section className="td-card p-3.5 space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Chart Quant &amp; Oscillators
            </h3>
            <span
              className={`font-mono text-[11px] font-bold ${
                sideQuant.bias === 'BULLISH'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : sideQuant.bias === 'BEARISH'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {sideQuant.bias} · {sideQuant.confidencePct}%
            </span>
          </div>

          {/* 24-Indicator Consensus Bar */}
          {(() => {
            const ic = sideQuant.indicatorSummary;
            const tot = Math.max(1, ic.totalCount);
            const bullW = (ic.bullishCount / tot) * 200;
            const neuW = (ic.neutralCount / tot) * 200;
            const bearW = Math.max(0, 200 - bullW - neuW);
            return (
              <div className="space-y-1">
                <svg viewBox="0 0 200 6" className="w-full h-1.5 rounded-full overflow-hidden">
                  <rect x="0" y="0" width={bullW} height="6" fill="#10b981" />
                  <rect x={bullW} y="0" width={neuW} height="6" fill="#f59e0b" />
                  <rect x={bullW + neuW} y="0" width={bearW} height="6" fill="#ef4444" />
                </svg>
                <div className="flex items-center justify-between font-mono text-[10.5px] tabular-nums">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {ic.bullishCount} Buy
                  </span>
                  <span className="text-slate-400">{ic.neutralCount} Neut</span>
                  <span className="text-rose-500 font-semibold">{ic.bearishCount} Sell</span>
                </div>
                <div className="grid grid-cols-3 gap-1 pt-0.5 text-[10px] font-mono">
                  <div className="rounded bg-slate-50 dark:bg-slate-900/70 px-1.5 py-1">
                    <div className="text-slate-400">MA</div>
                    <div className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                      {ic.maVerdict}
                    </div>
                  </div>
                  <div className="rounded bg-slate-50 dark:bg-slate-900/70 px-1.5 py-1">
                    <div className="text-slate-400">Osc</div>
                    <div className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                      {ic.oscVerdict}
                    </div>
                  </div>
                  <div className="rounded bg-slate-50 dark:bg-slate-900/70 px-1.5 py-1">
                    <div className="text-slate-400">Flow</div>
                    <div className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                      {ic.flowVerdict}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Quantitative Readouts */}
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800/80 text-[11px] font-mono tabular-nums">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Regime</span>
              <span className="font-semibold text-slate-700 dark:text-slate-200 truncate max-w-[115px]">
                {sideQuant.situation.regime}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">{sideQuant.htfAlignment.tfLabel} Bias</span>
              <span
                className={`font-semibold ${
                  sideQuant.htfAlignment.trendBias === 'BULLISH'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : sideQuant.htfAlignment.trendBias === 'BEARISH'
                      ? 'text-rose-500'
                      : 'text-slate-500'
                }`}
              >
                {sideQuant.htfAlignment.trendBias}
              </span>
            </div>
            {r2Val != null && slopePct != null && (
              <div className="flex items-center justify-between">
                <span className="text-slate-400">LinReg R²</span>
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {r2Val.toFixed(0)}% ({slopePct >= 0 ? '+' : ''}
                  {slopePct.toFixed(2)}%)
                </span>
              </div>
            )}
            {erVal != null && (
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Kaufman ER</span>
                <span
                  className={`font-semibold ${
                    erVal >= 45
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : erVal <= 20
                        ? 'text-amber-500'
                        : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {erVal.toFixed(0)}%
                </span>
              </div>
            )}
            {zVal != null && (
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Z-Score (20)</span>
                <span
                  className={`font-semibold ${
                    zVal >= 1.8
                      ? 'text-rose-500'
                      : zVal <= -1.8
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {zVal >= 0 ? '+' : ''}
                  {zVal.toFixed(2)}σ
                </span>
              </div>
            )}
            {bbwVal != null && (
              <div className="flex items-center justify-between">
                <span className="text-slate-400">BB Width</span>
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {bbwVal.toFixed(2)}%
                </span>
              </div>
            )}
            {elderNet != null && (
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Elder-Ray</span>
                <span
                  className={`font-semibold ${
                    elderNet >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-500'
                  }`}
                >
                  {elderNet >= 0 ? 'Bull Net' : 'Bear Net'}
                </span>
              </div>
            )}
            {chandelierDir != null && chandelierStop != null && (
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Chandelier</span>
                <span
                  className={`font-semibold ${
                    chandelierDir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-500'
                  }`}
                >
                  {fp(chandelierStop)}
                </span>
              </div>
            )}
          </div>

          {/* Divergence & 1σ Expected Move */}
          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 space-y-1 text-[10.5px] font-mono">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Divergence</span>
              <span
                className={`font-semibold truncate ${
                  sideQuant.divergence.kind === 'None'
                    ? 'text-slate-500'
                    : sideQuant.divergence.strength >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-500'
                }`}
              >
                {sideQuant.divergence.kind === 'None'
                  ? 'None active'
                  : `${sideQuant.divergence.kind} (${sideQuant.divergence.oscillator})`}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">1σ Move Cone</span>
              <span className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                {fp(sideQuant.expectedMove.oneSigmaLow)} – {fp(sideQuant.expectedMove.oneSigmaHigh)} (±
                {sideQuant.expectedMove.oneSigmaPct.toFixed(1)}%)
              </span>
            </div>
          </div>

          {/* 1-Click On-Chart Indicator & Analysis Shortcuts */}
          {settings && onUpdateSettings && (
            <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap gap-1">
              {(
                [
                  ['forecastOverlayOn', 'Fcst Cone'],
                  ['chartRegimeHudOn', 'Chart HUD'],
                  ['autoFibOn', 'Auto Fib'],
                  ['divergencesOn', 'Divergences'],
                  ['showEmaRibbon', 'EMA Ribbon'],
                  ['showChandelier', 'Chandelier'],
                  ['showLinReg', 'LinReg Ch'],
                ] as const
              ).map(([key, label]) => {
                const active = !!settings[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        cleanChart: false,
                        [key]: !active,
                      })
                    }
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-blue-500/40 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-blue-400'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Volume Intelligence & Buy/Sell Pressure Card */}
      {sideVol && (
        <section className="td-card p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Volume Intelligence
            </h3>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                sideVol.rvolTier === 'Climax'
                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                  : sideVol.rvolTier === 'High'
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : sideVol.rvolTier === 'Dry'
                      ? 'bg-slate-200/70 dark:bg-slate-800 text-slate-500'
                      : 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400'
              }`}
            >
              {sideVol.regimeLabel}
            </span>
          </div>

          {/* 20-bar Buy vs Sell Volume Pressure SVG Split Bar */}
          {(() => {
            const buyWidth = Math.max(0, Math.min(200, Math.round((sideVol.buyVolPct / 100) * 200)));
            const sellWidth = Math.max(0, 200 - buyWidth);
            return (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {sideVol.buyVolPct.toFixed(1)}% Buy
                  </span>
                  <span className="text-[10px] text-slate-400">
                    Δ20 {sideVol.netDelta20 >= 0 ? '+' : ''}
                    {fv(sideVol.netDelta20)}
                  </span>
                  <span className="text-rose-500 font-semibold">
                    {sideVol.sellVolPct.toFixed(1)}% Sell
                  </span>
                </div>
                <svg
                  viewBox="0 0 200 6"
                  className="w-full h-1.5 rounded-full overflow-hidden block"
                  preserveAspectRatio="none"
                >
                  <rect x="0" y="0" width={buyWidth} height="6" fill="#10b981" />
                  <rect x={buyWidth} y="0" width={sellWidth} height="6" fill="#ef4444" />
                </svg>
              </div>
            );
          })()}

          {/* Volume Levels & Flow Readout Grid */}
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] font-mono tabular-nums pt-0.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">RVOL (20)</span>
              <span
                className={`font-semibold ${
                  sideVol.rvolTier === 'Climax'
                    ? 'text-amber-600 dark:text-amber-400'
                    : sideVol.rvolTier === 'High'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {sideVol.rvolNow.toFixed(2)}× ({sideVol.rvolTier})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">CVD Trend</span>
              <span
                className={`font-semibold ${
                  sideVol.cvdTrend === 'Rising' || sideVol.cvdTrend === 'Bull Div'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-500'
                }`}
              >
                {sideVol.cvdTrend}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Vol POC</span>
              <span className="font-semibold text-cyan-600 dark:text-cyan-400">
                {fp(sideVol.pocPrice)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Top HVN</span>
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {sideVol.hvnPrices[0] != null ? fp(sideVol.hvnPrices[0]) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">LVN Pocket</span>
              <span className="font-semibold text-amber-600 dark:text-amber-400">
                {sideVol.lvnPrice != null ? fp(sideVol.lvnPrice) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Climax 30b</span>
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {sideVol.climaxCount30} bars
              </span>
            </div>
          </div>

          {/* Price–Volume Divergence Tracker (CVD / OBV / Swing Vol Exhaustion) */}
          {sidePvDiv && (() => {
            const clampedSpread = Math.max(-3, Math.min(3, sidePvDiv.spreadSigma));
            const pctFromCenter = Math.abs(clampedSpread) / 3;
            const barW = Math.max(2, Math.round(pctFromCenter * 96));
            const barX = clampedSpread >= 0 ? 100 : 100 - barW;
            const barCol =
              sidePvDiv.bias === 'bull'
                ? '#06b6d4'
                : sidePvDiv.bias === 'bear'
                  ? '#f43f5e'
                  : '#64748b';
            const badgeCls =
              sidePvDiv.bias === 'bull'
                ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400'
                : sidePvDiv.bias === 'bear'
                  ? 'bg-rose-500/15 text-rose-500'
                  : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400';
            const recentSegs = sidePvDiv.segments.slice(-2).reverse();
            return (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Price–Vol Divergence
                  </span>
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${badgeCls}`}>
                    {sidePvDiv.statusLabel}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums">
                  <span className="text-slate-400">
                    Spread{' '}
                    <span
                      className={`font-semibold ${
                        sidePvDiv.spreadSigma >= 0.8
                          ? 'text-cyan-600 dark:text-cyan-400'
                          : sidePvDiv.spreadSigma <= -0.8
                            ? 'text-rose-500'
                            : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {sidePvDiv.spreadSigma >= 0 ? '+' : ''}
                      {sidePvDiv.spreadSigma.toFixed(2)}σ
                    </span>
                  </span>
                  <span className="text-slate-400">
                    Corr{' '}
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {sidePvDiv.priceVolCorr >= 0 ? '+' : ''}
                      {sidePvDiv.priceVolCorr.toFixed(2)}
                    </span>
                  </span>
                </div>

                <svg
                  viewBox="0 0 200 6"
                  className="w-full h-1.5 rounded-full overflow-hidden block bg-slate-100 dark:bg-slate-800"
                  preserveAspectRatio="none"
                >
                  <rect x="99" y="0" width="2" height="6" fill="#94a3b8" opacity="0.45" />
                  <rect x={barX} y="0" width={barW} height="6" fill={barCol} />
                </svg>

                <div className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                  {sidePvDiv.summaryDetail}
                </div>

                {recentSegs.length > 0 && (
                  <div className="space-y-1 pt-0.5">
                    {recentSegs.map((seg, idx) => {
                      const barsAgo = Math.max(0, candles.length - 1 - seg.i2);
                      return (
                        <div
                          key={`${seg.i1}-${seg.i2}-${idx}`}
                          className="flex items-center justify-between gap-2 text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800"
                        >
                          <span
                            className={`font-semibold truncate ${
                              seg.driver === 'VOL EXH'
                                ? 'text-amber-600 dark:text-amber-400'
                                : seg.bullish
                                  ? 'text-cyan-600 dark:text-cyan-400'
                                  : 'text-rose-500'
                            }`}
                          >
                            {seg.tag}
                          </span>
                          <span className="text-slate-400 shrink-0 tabular-nums">
                            {fp(seg.p2)} · {barsAgo}b ago
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {/* 1-Click Volume Overlays & Lower Study Panes */}
          {settings && onUpdateSettings && (
            <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap gap-1">
              {(
                [
                  ['pvDivOn', 'PV Div Chart'],
                  ['volAnalysisOn', 'Climax & HVN'],
                  ['vpOn', 'Vol Profile'],
                  ['showAvwap', 'Anchored VWAP'],
                ] as const
              ).map(([key, label]) => {
                const active = !!settings[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        cleanChart: false,
                        [key]: !active,
                      })
                    }
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-cyan-500/40 bg-cyan-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-cyan-400'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
              {(
                [
                  ['pvdiv', 'PV Div Pane'],
                  ['rvol', 'RVOL Pane'],
                  ['cvd', 'CVD Pane'],
                  ['pvo', 'PVO Pane'],
                ] as const
              ).map(([paneId, label]) => {
                const curPanes: PaneId[] = Array.isArray(settings.panes)
                  ? settings.panes.filter((p) => p && p !== 'none')
                  : settings.pane && settings.pane !== 'none'
                    ? [settings.pane]
                    : [];
                const active = curPanes.includes(paneId);
                return (
                  <button
                    key={paneId}
                    type="button"
                    onClick={() => {
                      const nextPanes = active
                        ? curPanes.filter((p) => p !== paneId)
                        : [...curPanes.slice(-2), paneId];
                      onUpdateSettings({
                        panes: nextPanes,
                        pane: nextPanes[0] || 'none',
                      });
                    }}
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-sky-500/40 bg-sky-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-sky-400'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Lower Timeframe (LTF) Verification & Effectiveness Score Card */}
      <PatternLtfEffectivenessCard
        effectiveness={activeLtfEffectiveness}
        ltfTf={ltfTf}
        onSelectLtf={(next) => setLtfTf(next)}
        chartTf={tf}
        onSelectTf={onSelectTf}
        loading={ltfLoading}
      />

      {/* Pattern Win / Loss Summary (Last 100 occurrences for selected symbol & timeframe) */}
      <PatternWinLossSummaryCard sym={sym} tf={activeTf} summary={winLossSummary} />

      {/* Historical Target Confidence Gauge */}
      <PatternConfidenceGauge data={targetConfidence} totalBars={n} />

      {/* Advanced Stats & Distribution Histogram (D3) */}
      <AdvancedStatsCard candles={candles} sym={sym} tf={tf} theme={theme} />

      {/* Top Signals */}
      <section className="td-card p-3.5 space-y-2.5">
        <div className="flex items-baseline justify-between gap-1 flex-wrap">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Top signals
            </h3>
            {/* Preferred 1h Anchor Switcher */}
            <div className="inline-flex items-center p-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px]">
              <button
                type="button"
                onClick={() => setPatternAnchor('1h')}
                className={`px-1.5 py-0.5 rounded font-mono transition-colors cursor-pointer ${
                  patternAnchor === '1h'
                    ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 font-bold shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
                title="1h anchor (Preferred) verified by lower timeframe data"
              >
                1h (Preferred)
              </button>
              <button
                type="button"
                onClick={() => setPatternAnchor('current')}
                className={`px-1.5 py-0.5 rounded font-mono transition-colors cursor-pointer ${
                  patternAnchor === 'current'
                    ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 font-bold shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
                title="Detect patterns on current chart timeframe"
              >
                Chart ({tf})
              </button>
            </div>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {anchor1hLoading ? 'Syncing 1h…' : 'Last 100 bars'}
          </span>
        </div>

        {topSignals.length ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {topSignals.map((p, idx) => {
              const age = k - p.i;
              const isWeak = p.score < minScore;
              const isSel = selectedBarIdx === p.i || activePattern === p;
              const confPct = signalConfByKey.get(`${p.name}-${p.i}`);
              const ltfEff = ltfBatchMap.get(`${p.name}-${p.i}`);
              return (
                <button
                  key={`${p.name}-${p.i}-${idx}`}
                  type="button"
                  onClick={() => {
                    if (patternAnchor === '1h' && tf !== '1h' && onSelectTf) {
                      onSelectTf('1h');
                    }
                    onFocusSignal(p.i);
                  }}
                  className={`w-full text-left py-2 px-1.5 rounded flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSel
                      ? 'bg-amber-50/70 dark:bg-amber-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  } ${isWeak ? 'opacity-55' : ''}`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-1 h-6 rounded-full shrink-0 ${barBg(p.dir)}`} />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                        {p.name}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {age === 0 ? (activeCandles[k]?.closed ? 'latest candle' : 'forming now') : `${age} bars ago`} ·{' '}
                        {grade(p.score)}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="flex items-center justify-end gap-1.5">
                      <span className="font-mono text-xs font-bold tabular-nums text-slate-700 dark:text-slate-200">
                        {p.score}
                      </span>
                      {ltfEff && (
                        <span
                          className={`font-mono text-[10px] font-semibold tabular-nums ${effectivenessColorCls(
                            ltfEff.effectivenessScore
                          )}`}
                          title={`LTF (${ltfTf}) Effectiveness Score: ${ltfEff.effectivenessScore}% (${ltfEff.tier})`}
                        >
                          Eff {ltfEff.effectivenessScore}%
                        </span>
                      )}
                    </div>
                    {confPct != null && (
                      <div className={`font-mono text-[10px] font-semibold tabular-nums ${confidenceColorCls(confPct)}`}>
                        {confPct}% odds
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-slate-400">
            No selected-category patterns in the last 100 candles.
          </p>
        )}
      </section>

      {/* Signal Confluence */}
      <section className="td-card p-3.5 space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Signal confluence
        </h3>
        {confluence ? (
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between pb-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500">Checks</span>
              <span className="font-mono font-semibold tabular-nums">
                {confluence.bull} bull · {confluence.bear} bear · {confluence.neutral} neut
              </span>
            </div>
            {confluence.checks.map(([name, dir, text]) => (
              <div key={name} className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">{name}</span>
                <span className={`font-mono font-medium text-right ${dirColorCls(dir)}`}>
                  {dir > 0 ? '↑ ' : dir < 0 ? '↓ ' : '• '}
                  {text}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-400">Waiting for candle data.</p>
        )}
      </section>
    </aside>
  );
});

/* ==================== LOWER ANALYSIS PANELS ==================== */
interface AnalysisLowerPanelsProps {
  sym: string;
  src: SymbolSource;
  tf: string;
  dataSource: 'spot' | 'fut';
  theme: 'slate' | 'paper';
  candles: Candle[];
  res: AnalyzeResult | null;
  smc: SmcData | null;
  extraStats: ExtraStats | null;
  majorLevels?: MajorLevelAnalysisResult | null;
  selectedLevelId?: string | null;
  onSelectLevelId?: (id: string | null) => void;
  majorVolLevelsOn?: boolean;
  onToggleMajorVolLevels?: (next: boolean) => void;
  minScore: number;
  patternCats: Record<PatternCategory, boolean>;
  onSelectTf: (tf: string) => void;
  onFocusSignal: (barIdx: number) => void;
  onOpenSimulator?: () => void;
  onToast?: (msg: string) => void;
}

export const AnalysisLowerPanels: React.FC<AnalysisLowerPanelsProps> = React.memo(({
  sym,
  src,
  tf,
  dataSource,
  theme,
  candles,
  res,
  smc,
  extraStats,
  majorLevels = null,
  selectedLevelId: controlledLevelId,
  onSelectLevelId,
  majorVolLevelsOn = false,
  onToggleMajorVolLevels,
  minScore,
  patternCats,
  onSelectTf,
  onFocusSignal,
  onOpenSimulator,
  onToast,
}) => {
  const { openSimTrade, simCashUsd } = useAppData();
  const [brokerTick, setBrokerTick] = useState(0);
  const [internalLevelId, setInternalLevelId] = useState<string | null>(null);
  const selectedLevelId = controlledLevelId !== undefined ? controlledLevelId : internalLevelId;
  const setSelectedLevelId = (id: string | null) => {
    setInternalLevelId(id);
    onSelectLevelId?.(id);
  };
  const [planTargetTier, setPlanTargetTier] = useState<'T1' | 'T2'>('T1');
  const [enteringSide, setEnteringSide] = useState<'LONG' | 'SHORT' | null>(null);

  useEffect(() => {
    const onBrokersUpdated = () => setBrokerTick((t) => t + 1);
    window.addEventListener(BROKERS_UPDATED_EVENT, onBrokersUpdated);
    return () => window.removeEventListener(BROKERS_UPDATED_EVENT, onBrokersUpdated);
  }, []);

  useEffect(() => {
    setInternalLevelId(majorLevels?.topBreakoutCandidate?.id || majorLevels?.levels[0]?.id || null);
  }, [sym, src, tf, majorLevels?.topBreakoutCandidate?.id]);

  const activeBroker = useMemo(() => getActiveBrokerProfile(), [brokerTick]);

  const levelPlans = useMemo(() => {
    const map = new Map<string, LevelVirtualTradePlan>();
    if (!majorLevels || !majorLevels.levels.length) return map;
    for (const lv of majorLevels.levels) {
      map.set(
        lv.id,
        buildLevelVirtualTradePlan({
          level: lv,
          majorLevels,
          sym,
          src,
          extraStats,
          broker: activeBroker,
          lotSize: 0.01,
          maxRiskUsd: 3,
        })
      );
    }
    return map;
  }, [majorLevels, sym, src, extraStats, activeBroker]);

  const activeMajorLevel = useMemo(() => {
    if (!majorLevels || !majorLevels.levels.length) return null;
    return (
      majorLevels.levels.find((l) => l.id === selectedLevelId) ||
      majorLevels.topBreakoutCandidate ||
      majorLevels.levels[0]
    );
  }, [majorLevels, selectedLevelId]);

  const activeLevelPlan = activeMajorLevel ? levelPlans.get(activeMajorLevel.id) || null : null;

  const handleEnterLevelTrade = async (side: 'LONG' | 'SHORT') => {
    if (!activeLevelPlan || !activeMajorLevel) return;
    const scenario = side === 'LONG' ? activeLevelPlan.above : activeLevelPlan.below;
    const takeProfit = planTargetTier === 'T2' ? scenario.target2 : scenario.target1;
    const expectedReward = planTargetTier === 'T2' ? scenario.rewardT2Usd : scenario.rewardT1Usd;
    const expectedRr = planTargetTier === 'T2' ? scenario.rr2 : scenario.rr1;
    const marginUsedUsd = Math.max(0.1, Number(activeLevelPlan.marginBlockedUsd.toFixed(2)));
    if (marginUsedUsd > simCashUsd + 0.01) {
      onToast?.(`Insufficient virtual balance ($${simCashUsd.toFixed(2)} available, need $${marginUsedUsd.toFixed(2)})`);
      return;
    }
    const fxDiv = activeLevelPlan.currency === 'INR' ? 84.5 : 1;
    const notionalUsd = (activeLevelPlan.entryPrice * activeLevelPlan.effectiveQty) / fxDiv;
    const estLeverage = Math.max(1, Math.min(50, Math.round(notionalUsd / marginUsedUsd)));

    setEnteringSide(side);
    try {
      await openSimTrade({
        symbol: sym,
        source: src,
        side,
        qty: activeLevelPlan.effectiveQty,
        entryPrice: activeLevelPlan.entryPrice,
        stopLoss: scenario.stopLoss,
        takeProfit,
        leverage: estLeverage,
        marginUsedUsd,
        currency: activeLevelPlan.currency,
        notes: `0.01L Level ${activeMajorLevel.side === 'res' ? 'R' : 'S'} ${fp(activeLevelPlan.entryPrice)} · ${activeLevelPlan.slMode === 'CAPPED_3USD' ? 'SL $3 Cap' : 'Calc SL'} (-$${activeLevelPlan.appliedRiskUsd.toFixed(2)}) · ${side === 'LONG' ? 'Above' : 'Below'} ${planTargetTier} +$${expectedReward.toFixed(2)} (${expectedRr}R)`,
      });
      onToast?.(
        `Virtual ${side} 0.01L @ ${fp(activeLevelPlan.entryPrice)} · SL ${fp(scenario.stopLoss)} (-$${activeLevelPlan.appliedRiskUsd.toFixed(2)}) · ${planTargetTier} ${fp(takeProfit)} (+$${expectedReward.toFixed(2)})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to enter virtual trade';
      onToast?.(msg);
    } finally {
      setEnteringSide(null);
    }
  };

  const n = candles.length;
  const k = n - 1;

  // Volatility canvas
  const volCanvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = volCanvasRef.current;
    if (!cv || !extraStats || !extraStats.bars.length) return;
    const host = cv.parentElement;
    if (!host) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(220, host.clientWidth || 300);
    const H = 180;
    cv.style.width = W + 'px';
    cv.style.height = H + 'px';
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const cs = getComputedStyle(document.documentElement);
    const C = {
      up: cs.getPropertyValue('--up').trim() || '#10b981',
      down: cs.getPropertyValue('--down').trim() || '#f43f5e',
      mute: cs.getPropertyValue('--mute').trim() || '#64748b',
      acc: cs.getPropertyValue('--accent').trim() || '#3b82f6',
      tx: cs.getPropertyValue('--text').trim() || '#f1f5f9',
    };
    const { bars, atrPct, bulls, bears, dojis } = extraStats;
    const pad = { l: 8, r: 8, t: 20, b: 20 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;
    const rs = bars.map((x) => x.r);
    const maxR = Math.max(1e-9, ...rs, atrPct * 1.5);
    const bw = pw / bars.length;
    const base = pad.t + ph;

    bars.forEach((x, i) => {
      const h = (x.r / maxR) * ph;
      const px = pad.l + i * bw + bw * 0.15;
      g.fillStyle = x.up ? C.up : C.down;
      g.fillRect(px, base - h, bw * 0.7, Math.max(1, h));
      if (x.doji) {
        g.fillStyle = C.mute;
        g.fillRect(px + bw * 0.35 - 1, base + 3, 3, 3);
      }
    });
    const ay = base - (atrPct / maxR) * ph;
    g.strokeStyle = C.acc;
    g.setLineDash([5, 4]);
    g.beginPath();
    g.moveTo(pad.l, ay);
    g.lineTo(W - pad.r, ay);
    g.stroke();
    g.setLineDash([]);
    g.font = '11px "JetBrains Mono", monospace';
    g.fillStyle = C.acc;
    g.textAlign = 'right';
    g.textBaseline = 'bottom';
    g.fillText(`ATR14 ${atrPct.toFixed(2)}%`, W - pad.r, ay - 3);
    g.fillStyle = C.mute;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillText(`last ${bars.length} candles · range %`, pad.l, 2);
    g.textBaseline = 'bottom';
    g.fillStyle = C.tx;
    g.fillText(`bull ${bulls} · bear ${bears} · doji ${dojis}`, pad.l, H - 2);
  }, [extraStats, theme]);

  // Analysis window summary
  const windowStats = useMemo(() => {
    if (!res || !n) return null;
    const hi = Math.max(...candles.map((x) => x.h));
    const lo = Math.min(...candles.map((x) => x.l));
    const px = candles[k].c;
    const pos = hi > lo ? Math.round(((px - lo) / (hi - lo)) * 100) : 50;
    let nb = 0;
    let ns = 0;
    let nn = 0;
    let top: Pattern | null = null;
    for (const p of res.patterns) {
      if (!patternCats[patternCategory(p)] || p.score < minScore) continue;
      if (p.dir > 0) nb++;
      else if (p.dir < 0) ns++;
      else nn++;
      if (!top || p.score > top.score) top = p;
    }
    const lastSwH = [...res.swings].reverse().find((x) => x.type === 'H');
    const lastSwL = [...res.swings].reverse().find((x) => x.type === 'L');
    const rsiVal = res.rsi[k];
    return { hi, lo, px, pos, nb, ns, nn, top, lastSwH, lastSwL, rsiVal };
  }, [candles, res, n, k, patternCats, minScore]);

  const plan = useMemo(() => swingPlan(candles, res, smc), [candles, res, smc]);
  const odds = useMemo(() => oddsForecast(candles, res), [candles, res]);
  const projRows = useMemo(() => projectionSummaryRows(candles, res), [candles, res]);

  // Compare symbols state & canvas
  const [compareInput, setCompareInput] = useState('ETHUSDT');
  const [compareTf, setCompareTf] = useState('same');
  const [compareSeries, setCompareSeries] = useState<ComparisonSeriesItem[]>([]);
  const [compareStatus, setCompareStatus] = useState('Enter up to 4 symbols separated by commas.');
  const compareCanvasRef = useRef<HTMLCanvasElement>(null);
  const compareTokRef = useRef(0);

  useEffect(() => {
    if (src === 'yf' && compareInput === 'ETHUSDT') setCompareInput('^GSPC');
    else if (src === 'bn' && compareInput === '^GSPC') setCompareInput('ETHUSDT');
  }, [src, compareInput]);

  const handleLoadComparison = async () => {
    if (src === 'nse') return;
    const syms = [
      ...new Set(
        compareInput
          .split(/[;,\s]+/)
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean)
      ),
    ].slice(0, 4);
    if (!syms.length) return;
    const tok = ++compareTokRef.current;
    const targetTf = compareTf === 'same' ? tf : compareTf;
    setCompareStatus(`Loading ${syms.join(', ')} · ${targetTf}…`);
    const mkt = src === 'yf' ? 'yf' : dataSource;
    const results = await Promise.all(
      syms.map(async (s) => {
        try {
          const data = await loadKlines(s, targetTf, 500, mkt);
          return { sym: s, data, visible: true };
        } catch {
          return { sym: s, data: [], visible: true, error: true };
        }
      })
    );
    if (tok !== compareTokRef.current) return;
    setCompareSeries(results);
    setCompareStatus(
      `${results.filter((x) => x.data.length).length}/${syms.length} series loaded · normalized %`
    );
  };

  useEffect(() => {
    const cv = compareCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const W = cv.parentElement.clientWidth;
    const H = 190;
    const dpr = window.devicePixelRatio || 1;
    if (!W) return;
    cv.style.width = W + 'px';
    cv.style.height = H + 'px';
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cs = getComputedStyle(document.documentElement);
    const bg = cs.getPropertyValue('--chart').trim() || '#0f172a';
    const grid = cs.getPropertyValue('--grid').trim() || 'rgba(148,163,184,0.1)';
    const mute = cs.getPropertyValue('--mute').trim() || '#64748b';
    const cols = [
      cs.getPropertyValue('--accent2').trim() || '#3b82f6',
      cs.getPropertyValue('--up').trim() || '#10b981',
      cs.getPropertyValue('--down').trim() || '#f43f5e',
      cs.getPropertyValue('--accent').trim() || '#f59e0b',
    ];
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    const main = candles.slice(-120);
    if (main.length < 2 || !compareSeries.some((x) => x.visible && x.data.length >= 2)) {
      g.fillStyle = mute;
      g.font = '12px "Plus Jakarta Sans", sans-serif';
      g.fillText(compareStatus, 12, 24);
      return;
    }
    const baseMain = main[0].c;
    const lines = [
      { name: sym, data: main.map((x) => (x.c / baseMain - 1) * 100), color: cols[0] },
    ];
    compareSeries
      .filter((z) => z.visible && z.data.length >= 2)
      .forEach((z, idx) => {
        const slice = z.data.slice(-main.length);
        const b = slice[0].c;
        lines.push({
          name: z.sym,
          data: slice.map((x) => (x.c / b - 1) * 100),
          color: cols[(idx + 1) % cols.length],
        });
      });
    let lo = Math.min(...lines.flatMap((z) => z.data));
    let hi = Math.max(...lines.flatMap((z) => z.data));
    if (hi === lo) {
      hi += 1;
      lo -= 1;
    }
    const pad = { l: 48, r: 12, t: 28, b: 18 };
    const yOf = (v: number) => pad.t + ((hi - v) / (hi - lo)) * (H - pad.t - pad.b);
    const xOf = (i: number, len: number) => pad.l + (i / (len - 1)) * (W - pad.l - pad.r);

    g.font = '10px "JetBrains Mono", monospace';
    g.fillStyle = mute;
    g.textAlign = 'right';
    for (let j = 0; j < 5; j++) {
      const v = lo + ((hi - lo) * j) / 4;
      const yy = yOf(v);
      g.strokeStyle = grid;
      g.beginPath();
      g.moveTo(pad.l, yy);
      g.lineTo(W - pad.r, yy);
      g.stroke();
      g.fillText(v.toFixed(2) + '%', pad.l - 5, yy + 3);
    }
    lines.forEach((z) => {
      g.strokeStyle = z.color;
      g.lineWidth = 1.8;
      g.beginPath();
      z.data.forEach((v, i) =>
        i ? g.lineTo(xOf(i, z.data.length), yOf(v)) : g.moveTo(xOf(i, z.data.length), yOf(v))
      );
      g.stroke();
    });
    g.textAlign = 'left';
    let xx = pad.l;
    lines.forEach((z) => {
      g.fillStyle = z.color;
      const lastV = z.data[z.data.length - 1];
      const lab = `${z.name} ${lastV >= 0 ? '+' : ''}${lastV.toFixed(2)}%`;
      g.fillText(lab, xx, 14);
      xx += Math.min(150, g.measureText(lab).width + 18);
    });
  }, [candles, compareSeries, compareStatus, sym, theme]);

  // MTF Bias Grid (45s scan for Binance crypto)
  const [mtfData, setMtfData] = useState<
    Record<string, { comp: number; verdict: string; patCount: number }>
  >({});
  useEffect(() => {
    if (src !== 'bn' || !sym) {
      setMtfData({});
      return;
    }
    let alive = true;
    const scanAll = async () => {
      const results: Record<string, { comp: number; verdict: string; patCount: number }> = {};
      for (const t of TFS) {
        if (!alive) return;
        try {
          const kl = await loadKlines(sym, t, 200, dataSource);
          const r = analyze(kl);
          const ev = evaluate(kl, r);
          results[t] = { comp: ev.comp, verdict: ev.verdict, patCount: r.patterns.length };
        } catch {
          // ignore individual tf error
        }
      }
      if (alive) setMtfData(results);
    };
    scanAll();
    const id = setInterval(() => {
      if (!document.hidden) scanAll();
    }, 45000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [sym, src, dataSource]);

  const patternRows = useMemo(() => {
    if (!res) return [];
    return res.patterns
      .filter((p) => patternCats[patternCategory(p)] && p.score >= minScore)
      .sort((a, b) => b.i - a.i || b.score - a.score)
      .slice(0, 80);
  }, [res, patternCats, minScore]);

  const compTfs = src === 'nse' ? NSE_TFS : src === 'yf' ? NORMAL_TFS : TFS;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Analysis Window */}
        <section className="td-card p-3.5 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Analysis window
          </h3>
          {windowStats && res ? (
            <div className="grid grid-cols-2 gap-y-1.5 text-xs">
              <span className="text-slate-500">Candles analysed</span>
              <span className={`text-right font-mono font-medium ${n < 250 ? 'text-rose-500' : ''}`}>
                {n}
                {n < 250 ? ' (short)' : ''}
              </span>
              <span className="text-slate-500">Window high / low</span>
              <span className="text-right font-mono font-medium tabular-nums">
                {fp(windowStats.hi)} / {fp(windowStats.lo)}
              </span>
              <span className="text-slate-500">Price in range</span>
              <span className="text-right font-mono font-medium">{windowStats.pos}%</span>
              <span className="text-slate-500">ATR(14)</span>
              <span className="text-right font-mono font-medium">
                {((res.atr[k] / windowStats.px) * 100).toFixed(3)}%
              </span>
              <span className="text-slate-500">RSI(14)</span>
              <span
                className={`text-right font-mono font-medium ${
                  windowStats.rsiVal > 70
                    ? 'text-rose-500'
                    : windowStats.rsiVal < 30
                      ? 'text-emerald-500'
                      : ''
                }`}
              >
                {windowStats.rsiVal.toFixed(1)}
              </span>
              <span className="text-slate-500">EMA 20 vs 50</span>
              <span
                className={`text-right font-mono font-medium ${
                  res.e20[k] > res.e50[k]
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {res.e20[k] > res.e50[k] ? '20 above 50' : '20 below 50'}
              </span>
              <span className="text-slate-500">Patterns ≥ {minScore}</span>
              <span className="text-right font-mono font-medium">
                <span className="text-emerald-600 dark:text-emerald-400">{windowStats.nb}▲</span>{' '}
                <span className="text-rose-600 dark:text-rose-400">{windowStats.ns}▼</span>{' '}
                <span className="text-blue-500">{windowStats.nn}◆</span>
              </span>
              <span className="text-slate-500">Body / avg 14</span>
              <span className="text-right font-mono font-medium">
                {Math.round(res.br[k] * 100)}% / {Math.round(res.avgBr[k] * 100)}%
              </span>
              <span className="text-slate-500">Last swing high</span>
              <span className="text-right font-mono font-medium">
                {windowStats.lastSwH
                  ? `${fp(windowStats.lastSwH.p)} · ${k - windowStats.lastSwH.i} ago`
                  : '—'}
              </span>
              <span className="text-slate-500">Last swing low</span>
              <span className="text-right font-mono font-medium">
                {windowStats.lastSwL
                  ? `${fp(windowStats.lastSwL.p)} · ${k - windowStats.lastSwL.i} ago`
                  : '—'}
              </span>
              <span className="text-slate-500">Strongest</span>
              <span className="text-right font-mono font-medium truncate">
                {windowStats.top ? `${windowStats.top.name} (${windowStats.top.score})` : '—'}
              </span>
            </div>
          ) : (
            <p className="text-xs text-slate-400">Waiting for candles.</p>
          )}
        </section>

        {/* Volatility & Candle Stats */}
        <section className="td-card p-3.5 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Volatility & candle stats
          </h3>
          <div className="w-full h-[180px]">
            <canvas ref={volCanvasRef} className="w-full h-full" />
          </div>
          {extraStats && (
            <div className="grid grid-cols-2 gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <span>
                POC {fp(extraStats.pocP)} · VA {fp(extraStats.val)}–{fp(extraStats.vah)}
              </span>
              <span className="text-right">
                {extraStats.bw != null
                  ? `BB width ${extraStats.bw.toFixed(2)}% (P${Math.round(extraStats.pctl || 0)})`
                  : ''}
              </span>
            </div>
          )}
        </section>

        {/* Swing Plan */}
        <section className="td-card p-3.5 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Swing plan
          </h3>
          {plan ? (
            plan.ok ? (
              <div className="grid grid-cols-2 gap-y-1.5 text-xs">
                <span className="text-slate-500">Bias</span>
                <span
                  className={`text-right font-mono font-semibold ${
                    plan.dir === 'Long'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {plan.dir}
                </span>
                <span className="text-slate-500">Entry (EMA 20)</span>
                <span className="text-right font-mono font-medium">{fp(plan.entry)}</span>
                <span className="text-slate-500">Stop</span>
                <span className="text-right font-mono font-medium">{fp(plan.stop)}</span>
                <span className="text-slate-500">Target 1 (swing)</span>
                <span className="text-right font-mono font-medium">{fp(plan.t1)}</span>
                <span className="text-slate-500">Target 2 (2R)</span>
                <span className="text-right font-mono font-medium">{fp(plan.t2)}</span>
                <span className="text-slate-500">R:R to target 1</span>
                <span className="text-right font-mono font-medium">{plan.rr.toFixed(2)}</span>
                <span className="text-slate-500">Status</span>
                <span className="text-right font-medium">{plan.status}</span>
              </div>
            ) : (
              <p className="text-xs text-slate-500">{plan.why}</p>
            )
          ) : (
            <p className="text-xs text-slate-400">Needs 60+ candles.</p>
          )}
          <p className="text-[11px] text-slate-400 pt-1">
            Rule-based reference from swing structure, EMA 20/50 and ATR. Educational only.
          </p>
        </section>

        {/* Historical Odds */}
        <section className="td-card p-3.5 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Historical odds (5-bar)
          </h3>
          {odds ? (
            odds.n > 0 ? (
              <div className="grid grid-cols-2 gap-y-1.5 text-xs">
                <span className="text-slate-500">State</span>
                <span className="text-right font-mono font-medium">{odds.key}</span>
                <span className="text-slate-500">Matching bars</span>
                <span className="text-right font-mono font-medium">{odds.n}</span>
                <span className="text-slate-500">Up after 5 bars</span>
                <span className="text-right font-mono font-medium">
                  {(odds.up * 100).toFixed(0)}%
                </span>
                <span className="text-slate-500">Median 5-bar move</span>
                <span className="text-right font-mono font-medium">
                  {(odds.med * 100).toFixed(2)}%
                </span>
              </div>
            ) : (
              <p className="text-xs text-slate-400">No past bars share {odds.key}.</p>
            )
          ) : (
            <p className="text-xs text-slate-400">Needs 120+ candles.</p>
          )}
        </section>

        {/* Technical Projections */}
        <section className="td-card p-3.5 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Technical projections
          </h3>
          {projRows.length ? (
            <div className="grid grid-cols-2 gap-y-1.5 text-xs">
              {projRows.map(([label, val]) => (
                <React.Fragment key={label}>
                  <span className="text-slate-500">{label}</span>
                  <span className="text-right font-mono font-medium truncate">{val}</span>
                </React.Fragment>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-400">Waiting for candle data.</p>
          )}
        </section>

        {/* Compare Symbols */}
        <section className="td-card p-3.5 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Compare symbols (max 4)
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              value={compareInput}
              onChange={(e) => setCompareInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleLoadComparison();
              }}
              placeholder="ETHUSDT, SOLUSDT"
              disabled={src === 'nse'}
              className="flex-1 min-w-[110px] px-2 py-1 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />
            <select
              value={compareTf}
              onChange={(e) => setCompareTf(e.target.value)}
              disabled={src === 'nse'}
              className="px-2 py-1 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            >
              <option value="same">Same TF</option>
              {compTfs.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleLoadComparison}
              disabled={src === 'nse'}
              className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              Compare
            </button>
          </div>
          {compareSeries.length > 0 && (
            <div className="flex flex-wrap gap-2 text-[11px] font-mono">
              {compareSeries.map((z, idx) => (
                <label key={z.sym} className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={z.visible}
                    onChange={(e) => {
                      const next = compareSeries.map((item, i) =>
                        i === idx ? { ...item, visible: e.target.checked } : item
                      );
                      setCompareSeries(next);
                    }}
                  />
                  <span>{z.sym}</span>
                </label>
              ))}
            </div>
          )}
          <div className="w-full h-[190px]">
            <canvas ref={compareCanvasRef} className="w-full h-full" />
          </div>
        </section>
      </div>

      {/* Separate Analysis: Major Levels, Volatility & Liquidity Breakout + S/R Basis */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="td-card p-3.5 space-y-3 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Major Levels, Volatility &amp; Liquidity Breakout Analysis
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Marks latest &amp; sharp-impulse untested levels closest to current price (tested &amp; redundant inside levels filtered out) + detects untouched-liquidity breakout setups.
              </p>
            </div>
            {onToggleMajorVolLevels && (
              <button
                type="button"
                onClick={() => onToggleMajorVolLevels(!majorVolLevelsOn)}
                className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
                  majorVolLevelsOn
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {majorVolLevelsOn ? 'On Chart ✓' : 'Show Labels on Chart'}
              </button>
            )}
          </div>

          {majorLevels ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Volatility Regime</div>
                  <div className="font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                    {majorLevels.volatilityRegime}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    ATR14 {fp(majorLevels.atr14)} ({majorLevels.atrPct.toFixed(2)}%)
                  </div>
                </div>

                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">BB Squeeze / Width</div>
                  <div className="font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                    {majorLevels.bbWidthPct != null ? `${majorLevels.bbWidthPct.toFixed(2)}%` : '—'}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    {majorLevels.bbPercentile != null ? `Percentile P${majorLevels.bbPercentile}` : '250-bar window'}
                  </div>
                </div>

                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Original Trend</div>
                  <div
                    className={`font-mono font-semibold mt-0.5 ${
                      majorLevels.originalTrend > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : majorLevels.originalTrend < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {majorLevels.originalTrend > 0
                      ? `▲ Bullish (${majorLevels.trendStrength})`
                      : majorLevels.originalTrend < 0
                        ? `▼ Bearish (${majorLevels.trendStrength})`
                        : '◆ Neutral / Range'}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate" title={majorLevels.trendReason}>
                    {majorLevels.trendReason}
                  </div>
                </div>

                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Top Breakout Focus</div>
                  {majorLevels.topBreakoutCandidate ? (
                    <>
                      <div className="font-mono font-semibold text-amber-600 dark:text-amber-400 mt-0.5">
                        {majorLevels.topBreakoutCandidate.side === 'res' ? 'MAJOR R' : 'MAJOR S'}{' '}
                        {fp(majorLevels.topBreakoutCandidate.price)}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        Prob {majorLevels.topBreakoutCandidate.breakoutProbPct}% ·{' '}
                        {majorLevels.topBreakoutCandidate.liqState === 'untouched_breakout'
                          ? 'Liq Untouched'
                          : majorLevels.topBreakoutCandidate.liqState === 'swept'
                            ? 'Liq Swept'
                            : 'Testing'}
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-slate-400 mt-0.5">—</div>
                  )}
                </div>
              </div>

              {activeLevelPlan && activeMajorLevel && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        Virtual Trade @ Level · 0.01 Lot
                      </span>
                      <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-300 font-mono text-[10px] font-semibold">
                        {activeMajorLevel.side === 'res' ? 'MAJOR R' : 'MAJOR S'} Entry {fp(activeLevelPlan.entryPrice)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold ${
                          activeLevelPlan.slMode === 'CAPPED_3USD'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                        }`}
                      >
                        {activeLevelPlan.slMode === 'CAPPED_3USD'
                          ? `Applied SL -$${activeLevelPlan.appliedRiskUsd.toFixed(2)} ($3 Cap < Calc $${activeLevelPlan.calculatedRiskUsd.toFixed(2)})`
                          : `Applied SL -$${activeLevelPlan.appliedRiskUsd.toFixed(2)} (Calc SL < $3 Cap)`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-[10px] font-mono">
                      <span className="text-slate-400">Target:</span>
                      <button
                        type="button"
                        onClick={() => setPlanTargetTier('T1')}
                        className={`px-2 py-0.5 rounded border cursor-pointer ${
                          planTargetTier === 'T1'
                            ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300 font-semibold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        T1 (Level)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlanTargetTier('T2')}
                        className={`px-2 py-0.5 rounded border cursor-pointer ${
                          planTargetTier === 'T2'
                            ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300 font-semibold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        T2 (Ext)
                      </button>
                      {onOpenSimulator && (
                        <button
                          type="button"
                          onClick={onOpenSimulator}
                          className="ml-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          title="Open Virtual Trade Simulator"
                        >
                          Simulator →
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
                    <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800">
                      <div className="text-[10px] text-slate-400">Broker · 0.01L Rate</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {activeLevelPlan.brokerName} · {activeLevelPlan.pointsPerDollarAt001.toFixed(2)}pt/$1
                      </div>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800">
                      <div className="text-[10px] text-slate-400">Calc SL Risk vs Applied</div>
                      <div className="font-semibold text-rose-600 dark:text-rose-400">
                        ${activeLevelPlan.calculatedRiskUsd.toFixed(2)} → -${activeLevelPlan.appliedRiskUsd.toFixed(2)}
                      </div>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800">
                      <div className="text-[10px] text-slate-400">Est. Margin · Charges</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        ${activeLevelPlan.marginBlockedUsd.toFixed(2)} · ~${activeLevelPlan.estChargesUsd.toFixed(2)}
                      </div>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800">
                      <div className="text-[10px] text-slate-400">Primary Liquidity Bias</div>
                      <div
                        className={`font-semibold ${
                          activeLevelPlan.recommendedSide === 'LONG'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {activeLevelPlan.recommendedSide === 'LONG' ? '▲ ABOVE (LONG)' : '▼ BELOW (SHORT)'}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {/* Above Target (LONG @ Level) */}
                    <div
                      className={`p-2.5 rounded-lg border bg-white dark:bg-slate-950/70 space-y-2 ${
                        activeLevelPlan.recommendedSide === 'LONG'
                          ? 'border-emerald-500/60'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                          ▲ Above Target (LONG @ {fp(activeLevelPlan.entryPrice)})
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          SL {fp(activeLevelPlan.above.stopLoss)} (-${activeLevelPlan.appliedRiskUsd.toFixed(2)})
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                        <div className="p-1.5 rounded bg-emerald-500/10 border border-emerald-500/20">
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            T1: {fp(activeLevelPlan.above.target1)} (+{activeLevelPlan.above.moveT1Pct.toFixed(2)}%)
                          </div>
                          <div className="font-bold text-emerald-600 dark:text-emerald-400">
                            +${activeLevelPlan.above.rewardT1Usd.toFixed(2)} ({activeLevelPlan.above.rr1}R)
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Net: {activeLevelPlan.above.netT1Usd >= 0 ? '+' : ''}${activeLevelPlan.above.netT1Usd.toFixed(2)}
                          </div>
                        </div>
                        <div className="p-1.5 rounded bg-emerald-500/5 border border-emerald-500/15">
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            T2: {fp(activeLevelPlan.above.target2)}
                          </div>
                          <div className="font-bold text-emerald-600 dark:text-emerald-400">
                            +${activeLevelPlan.above.rewardT2Usd.toFixed(2)} ({activeLevelPlan.above.rr2}R)
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Net: {activeLevelPlan.above.netT2Usd >= 0 ? '+' : ''}${activeLevelPlan.above.netT2Usd.toFixed(2)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={enteringSide !== null}
                        onClick={() => handleEnterLevelTrade('LONG')}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {enteringSide === 'LONG'
                          ? 'Entering Virtual Long…'
                          : `Enter Virtual Long (0.01L · ${planTargetTier} +$${(planTargetTier === 'T2'
                              ? activeLevelPlan.above.rewardT2Usd
                              : activeLevelPlan.above.rewardT1Usd
                            ).toFixed(2)})`}
                      </button>
                    </div>

                    {/* Below Target (SHORT @ Level) */}
                    <div
                      className={`p-2.5 rounded-lg border bg-white dark:bg-slate-950/70 space-y-2 ${
                        activeLevelPlan.recommendedSide === 'SHORT'
                          ? 'border-rose-500/60'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                          ▼ Below Target (SHORT @ {fp(activeLevelPlan.entryPrice)})
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          SL {fp(activeLevelPlan.below.stopLoss)} (-${activeLevelPlan.appliedRiskUsd.toFixed(2)})
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                        <div className="p-1.5 rounded bg-rose-500/10 border border-rose-500/20">
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            T1: {fp(activeLevelPlan.below.target1)} (-{activeLevelPlan.below.moveT1Pct.toFixed(2)}%)
                          </div>
                          <div className="font-bold text-rose-600 dark:text-rose-400">
                            +${activeLevelPlan.below.rewardT1Usd.toFixed(2)} ({activeLevelPlan.below.rr1}R)
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Net: {activeLevelPlan.below.netT1Usd >= 0 ? '+' : ''}${activeLevelPlan.below.netT1Usd.toFixed(2)}
                          </div>
                        </div>
                        <div className="p-1.5 rounded bg-rose-500/5 border border-rose-500/15">
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            T2: {fp(activeLevelPlan.below.target2)}
                          </div>
                          <div className="font-bold text-rose-600 dark:text-rose-400">
                            +${activeLevelPlan.below.rewardT2Usd.toFixed(2)} ({activeLevelPlan.below.rr2}R)
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Net: {activeLevelPlan.below.netT2Usd >= 0 ? '+' : ''}${activeLevelPlan.below.netT2Usd.toFixed(2)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={enteringSide !== null}
                        onClick={() => handleEnterLevelTrade('SHORT')}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {enteringSide === 'SHORT'
                          ? 'Entering Virtual Short…'
                          : `Enter Virtual Short (0.01L · ${planTargetTier} +$${(planTargetTier === 'T2'
                              ? activeLevelPlan.below.rewardT2Usd
                              : activeLevelPlan.below.rewardT1Usd
                            ).toFixed(2)})`}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {majorLevels.levels.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-1.5 px-2">Level</th>
                        <th className="py-1.5 px-2">Vol Band (±ATR)</th>
                        <th className="py-1.5 px-2">Dist</th>
                        <th className="py-1.5 px-2">Touches</th>
                        <th className="py-1.5 px-2">0.01L SL Risk</th>
                        <th className="py-1.5 px-2">Above T1 (Long)</th>
                        <th className="py-1.5 px-2">Below T1 (Short)</th>
                        <th className="py-1.5 px-2">Liquidity &amp; Reversal Status</th>
                        <th className="py-1.5 px-2 text-right">Breakout Odds</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                      {majorLevels.levels.map((lv) => {
                        const isUntouched = lv.liqState === 'untouched_breakout';
                        const plan = levelPlans.get(lv.id);
                        const isSelected = activeMajorLevel?.id === lv.id;
                        return (
                          <tr
                            key={lv.id}
                            onClick={() => {
                              setSelectedLevelId(lv.id);
                              onFocusSignal(lv.lastTouchIdx);
                            }}
                            title={lv.rationale}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-blue-50/70 dark:bg-blue-950/30'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-900/70'
                            }`}
                          >
                            <td className="py-2 px-2 font-mono font-semibold whitespace-nowrap">
                              <span
                                className={
                                  lv.side === 'res'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }
                              >
                                {lv.side === 'res' ? 'MAJOR R' : 'MAJOR S'} {fp(lv.price)}
                              </span>
                            </td>
                            <td className="py-2 px-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                              {fp(lv.zoneLow)} – {fp(lv.zoneHigh)}
                            </td>
                            <td className="py-2 px-2 font-mono whitespace-nowrap">
                              {lv.distPct >= 0 ? '+' : ''}
                              {lv.distPct.toFixed(2)}% ({lv.distAtr >= 0 ? '+' : ''}
                              {lv.distAtr.toFixed(1)} ATR)
                            </td>
                            <td className="py-2 px-2 font-mono">{lv.touches}×</td>
                            <td className="py-2 px-2 font-mono whitespace-nowrap">
                              {plan ? (
                                <div>
                                  <span className="font-semibold text-rose-600 dark:text-rose-400">
                                    -${plan.appliedRiskUsd.toFixed(2)}
                                  </span>
                                  <div className="text-[10px] text-slate-400">
                                    {plan.slMode === 'CAPPED_3USD'
                                      ? `Cap $3 (Calc $${plan.calculatedRiskUsd.toFixed(2)})`
                                      : 'Calc SL'}
                                  </div>
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-2 px-2 font-mono whitespace-nowrap">
                              {plan ? (
                                <div>
                                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                    +${plan.above.rewardT1Usd.toFixed(2)} ({plan.above.rr1}R)
                                  </span>
                                  <div className="text-[10px] text-slate-400">
                                    {fp(plan.above.target1)}
                                  </div>
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-2 px-2 font-mono whitespace-nowrap">
                              {plan ? (
                                <div>
                                  <span className="font-semibold text-rose-600 dark:text-rose-400">
                                    +${plan.below.rewardT1Usd.toFixed(2)} ({plan.below.rr1}R)
                                  </span>
                                  <div className="text-[10px] text-slate-400">
                                    {fp(plan.below.target1)}
                                  </div>
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-2 px-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`font-semibold text-[11px] ${
                                    isUntouched && lv.trendAligned
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : isUntouched
                                        ? 'text-blue-600 dark:text-blue-400'
                                        : lv.liqState === 'swept'
                                          ? 'text-slate-500'
                                          : 'text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {isUntouched && lv.trendAligned
                                    ? 'Liq Untouched · Strong Trend Breakout Setup'
                                    : isUntouched
                                      ? `Liq Untouched (${lv.liqUnsweptCount}× reversal short)`
                                      : lv.liqState === 'swept'
                                        ? `Liq Swept (${lv.liqSweptCount}×)`
                                        : lv.liqState === 'testing'
                                          ? 'Active Volatility Test'
                                          : 'Holding Structural Zone'}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                                {lv.rationale}
                              </div>
                            </td>
                            <td className="py-2 px-2 text-right font-mono font-bold whitespace-nowrap">
                              <span
                                className={
                                  lv.breakoutProbPct >= 70
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : lv.breakoutProbPct >= 55
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-slate-500'
                                }
                              >
                                {lv.breakoutProbPct}%
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-slate-400">No unique untested major levels found in the current window.</p>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-400">Needs 30+ candles to compute volatility &amp; major liquidity levels.</p>
          )}
        </section>

        {/* Support & Resistance Basis Card */}
        <section className="td-card p-3.5 space-y-2.5 lg:col-span-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {SR_BASIS_EXPLANATION.title}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {SR_BASIS_EXPLANATION.summary}
          </p>
          <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
            {SR_BASIS_EXPLANATION.steps.map((step) => (
              <div key={step.label} className="text-[11px] leading-snug">
                <div className="font-semibold text-slate-800 dark:text-slate-100">{step.label}</div>
                <div className="text-slate-500 dark:text-slate-400">{step.detail}</div>
              </div>
            ))}
          </div>
          {extraStats && (extraStats.above.length > 0 || extraStats.below.length > 0) && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-1 text-[11px] font-mono">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-sans font-semibold">
                Active Pivot S/R Levels (±0.4% clusters)
              </div>
              {extraStats.above.slice().reverse().map((z, idx) => (
                <div key={`r-${idx}`} className="flex justify-between text-rose-600 dark:text-rose-400">
                  <span>R{extraStats.above.length - idx} ({z.touch}× touches)</span>
                  <span>{fp(z.p)}</span>
                </div>
              ))}
              {extraStats.below.map((z, idx) => (
                <div key={`s-${idx}`} className="flex justify-between text-emerald-600 dark:text-emerald-400">
                  <span>S{idx + 1} ({z.touch}× touches)</span>
                  <span>{fp(z.p)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* MTF Bias Grid (Crypto) */}
      {src === 'bn' && (
        <section className="td-card p-3.5 space-y-2.5">
          <div className="flex items-baseline justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Multi-timeframe bias scanner
            </h3>
            <span className="text-[11px] font-mono text-slate-400">Click any timeframe to switch</span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-12 gap-2">
            {TFS.map((t) => {
              const info = mtfData[t];
              const isCur = t === tf;
              const cls = !info
                ? 'text-slate-400'
                : info.comp >= 20
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : info.comp <= -20
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-600 dark:text-slate-300';
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => onSelectTf(t)}
                  className={`p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                    isCur
                      ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
                  }`}
                >
                  <div className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    {t}
                  </div>
                  <div className={`font-mono text-sm font-bold tabular-nums ${cls}`}>
                    {info ? sgn(info.comp) : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {info ? info.verdict : 'Scanning'}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Detected Patterns Table */}
      <section className="td-card p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Detected patterns
          </h3>
          <span className="text-[11px] font-mono text-slate-400">
            Showing {patternRows.length} most recent with score ≥ {minScore} (click row to focus bar)
          </span>
        </div>
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2.5">Time (IST)</th>
                <th className="py-2 px-2.5">Pattern</th>
                <th className="py-2 px-2.5">Bias</th>
                <th className="py-2 px-2.5">Score</th>
                <th className="py-2 px-2.5">Age</th>
                <th className="py-2 px-2.5">Context</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
              {patternRows.length ? (
                patternRows.map((p, idx) => {
                  const age = k - p.i;
                  const w = p.why;
                  const ctx = [
                    w.tr < 0 ? 'after ↓ trend' : w.tr > 0 ? 'after ↑ trend' : 'no trend',
                    'vol ×' + w.vr,
                    w.loc ? 'at ' + w.loc : '',
                    'RSI ' + w.rsi,
                    `body ${w.br}% vs avg ${w.abr}%`,
                    w.sw,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <tr
                      key={`${p.name}-${p.i}-${idx}`}
                      onClick={() => onFocusSignal(p.i)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-900/70 cursor-pointer"
                    >
                      <td className="py-1.5 px-2.5 font-mono text-slate-500">
                        {fmtT(candles[p.i].t)}
                      </td>
                      <td className="py-1.5 px-2.5 font-medium text-slate-800 dark:text-slate-100">
                        {p.name}{' '}
                        <span className="font-mono text-[10px] text-slate-400">({p.short})</span>
                      </td>
                      <td className={`py-1.5 px-2.5 font-semibold ${dirColorCls(p.dir)}`}>
                        {p.dir > 0 ? '▲ Bullish' : p.dir < 0 ? '▼ Bearish' : '◆ Neutral'}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono">
                        <div className="flex items-center gap-2">
                          <span className="font-bold w-6">{p.score}</span>
                          <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full ${barBg(p.dir)}`}
                              style={{ width: `${p.score}%` }}
                            />
                          </div>
                          <span className="text-[11px] text-slate-400">{grade(p.score)}</span>
                        </div>
                      </td>
                      <td className="py-1.5 px-2.5 font-mono">
                        {age === 0 ? (candles[k].closed ? 'latest' : 'LIVE') : age}
                      </td>
                      <td className="py-1.5 px-2.5 text-slate-500">{ctx}</td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    No patterns match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
});

/* ==================== SCORE GUIDE VIEW ==================== */
export const ScoreGuideView: React.FC = React.memo(() => {
  const grouped = useMemo(() => {
    const map: Record<number, { name: string; w: number; dir: number; k: string; d: string }[]> = {};
    Object.entries(DEF).forEach(([name, d]) => {
      (map[d.w] = map[d.w] || []).push({ name, ...d });
    });
    return Object.keys(map)
      .map(Number)
      .sort((a, b) => b - a)
      .flatMap((w) => map[w]);
  }, []);

  return (
    <div className="space-y-4">
      <section className="td-card p-4 space-y-2">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
          How the pattern & composite score works
        </h2>
        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
          <p>
            Every pattern is scored from <b>0 to 100</b> based on formation weight (18 pts), body size
            vs. 14-bar ATR (18 pts), prior trend context via EMA20/50 (22 pts), volume confirmation
            (18 pts), proximity to swing highs/lows &amp; RSI extremes (16 pts), and breakout
            momentum.
          </p>
          <p>
            The <b>Composite Bias (-100 to +100)</b> blends exponentially decayed pattern weights over
            the last 25 candles (55% weight) with EMA20/50 trend slope and RSI positioning (45%
            weight).
          </p>
        </div>
      </section>

      <section className="td-card p-4 space-y-3">
        <div className="flex items-baseline justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            54-Pattern Detection Reference
          </h3>
          <span className="text-xs font-mono text-slate-400">{grouped.length} rules</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2.5">Weight</th>
                <th className="py-2 px-2.5">Pattern</th>
                <th className="py-2 px-2.5">Bias</th>
                <th className="py-2 px-2.5">Type</th>
                <th className="py-2 px-2.5">Definition</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {grouped.map((p) => (
                <tr key={p.name}>
                  <td className="py-1.5 px-2.5 font-mono font-bold">{p.w}</td>
                  <td className="py-1.5 px-2.5 font-medium text-slate-800 dark:text-slate-100">
                    {p.name}
                  </td>
                  <td className={`py-1.5 px-2.5 font-mono font-bold ${dirColorCls(p.dir)}`}>
                    {p.dir > 0 ? '▲' : p.dir < 0 ? '▼' : '◆'}
                  </td>
                  <td className="py-1.5 px-2.5 text-slate-500">
                    {({ rev: 'reversal', cont: 'continuation', neu: 'indecision' } as Record<string, string>)[
                      p.k
                    ] || p.k}
                  </td>
                  <td className="py-1.5 px-2.5 text-slate-600 dark:text-slate-300">{p.d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
});
