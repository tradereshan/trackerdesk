import React, { useEffect, useMemo, useState } from 'react';
import {
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  History,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { SimPrefillTarget, SymbolSource } from '../types';
import type { ForecastHorizon, QuantPriceForecast } from '../utils/priceForecast';
import { downloadLocal, fmtT, fp } from '../utils/format';
import { evaluateSignalDecisionLocal } from '../services/signalDecisionApi';
import {
  SignalLedgerEntry,
  clearSignalLedger,
  computeSignalLedgerStats,
  exportSignalLedgerCsv,
  loadSignalLedger,
  recordSignalLedgerEntry,
  resolveLedgerWithPrices,
} from '../utils/signalLedger';
import { getMarketLiquiditySession } from '../utils/tradeRegimeGuard';

interface SignalDecisionCardProps {
  sym: string;
  src?: SymbolSource;
  tf: string;
  horizon: ForecastHorizon;
  currentPrice: number;
  forecast: QuantPriceForecast;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onToast?: (msg: string) => void;
}

const ACTION_META: Record<
  string,
  {
    label: string;
    short: string;
    tone: string;
    bar: string;
  }
> = {
  execute_long: {
    label: 'EXECUTE LONG',
    short: 'Long Now',
    tone: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500',
  },
  execute_short: {
    label: 'EXECUTE SHORT',
    short: 'Short Now',
    tone: 'border-rose-500/35 bg-rose-500/12 text-rose-600 dark:text-rose-400',
    bar: 'bg-rose-500',
  },
  scale_in: {
    label: 'SCALE IN',
    short: 'Scale In',
    tone: 'border-sky-500/35 bg-sky-500/12 text-sky-600 dark:text-sky-400',
    bar: 'bg-sky-500',
  },
  wait_pullback: {
    label: 'WAIT PULLBACK',
    short: 'Wait Retest',
    tone: 'border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-400',
    bar: 'bg-amber-500',
  },
  hold_flat: {
    label: 'HOLD FLAT',
    short: 'Stay Flat',
    tone: 'border-slate-400/35 bg-slate-500/10 text-slate-600 dark:text-slate-300',
    bar: 'bg-slate-400',
  },
};

const SIZING_META: Record<string, { label: string; short: string; bar: string }> = {
  full_size: { label: 'Full Size (100%)', short: 'Full', bar: 'bg-emerald-500' },
  half_size: { label: 'Half Size (50%)', short: 'Half', bar: 'bg-sky-500' },
  probe_small: { label: 'Probe Small (25%)', short: 'Probe', bar: 'bg-amber-500' },
  skip_no_trade: { label: 'No Allocation (0%)', short: 'Skip', bar: 'bg-rose-500' },
};

function pct(v: number): string {
  return `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
}

function tierShort(raw: string): string {
  if (!raw) return '—';
  const idx = raw.indexOf(':');
  return (idx > 0 ? raw.slice(0, idx) : raw).trim();
}

export const SignalDecisionCard: React.FC<SignalDecisionCardProps> = ({
  sym,
  src,
  tf,
  horizon,
  currentPrice,
  forecast,
  onSimulateSymbol,
  onToast,
}) => {
  const [refreshTick, setRefreshTick] = useState(0);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerEntries, setLedgerEntries] = useState<SignalLedgerEntry[]>(() => loadSignalLedger());

  // Instant, zero-key calibrated quantitative evaluation synced to live forecast state
  const decision = useMemo(() => {
    if (!(currentPrice > 0)) return null;
    void refreshTick;
    return evaluateSignalDecisionLocal({
      symbol: sym,
      tf,
      horizon,
      currentPrice,
      forecast,
    });
  }, [sym, tf, horizon, currentPrice, forecast, refreshTick]);

  const sessionInfo = useMemo(() => getMarketLiquiditySession(), [refreshTick]);

  const sortedActions = useMemo(() => {
    if (!decision) return [];
    return Object.entries(decision.decisions.recommendedAction.probabilities).sort(
      ([, a], [, b]) => b - a
    );
  }, [decision]);

  const sortedSizing = useMemo(() => {
    if (!decision) return [];
    return Object.entries(decision.decisions.positionSizing.probabilities).sort(
      ([, a], [, b]) => b - a
    );
  }, [decision]);

  const actionInfo = decision
    ? ACTION_META[decision.decisions.recommendedAction.choice] ?? {
        label: decision.decisions.recommendedAction.choice.replace(/_/g, ' ').toUpperCase(),
        short: decision.decisions.recommendedAction.choice,
        tone: 'border-slate-400/35 bg-slate-500/10 text-slate-600 dark:text-slate-300',
        bar: 'bg-slate-400',
      }
    : null;

  const sizingInfo = decision
    ? SIZING_META[decision.decisions.positionSizing.choice] ?? {
        label: decision.decisions.positionSizing.choice.replace(/_/g, ' '),
        short: decision.decisions.positionSizing.choice,
        bar: 'bg-sky-500',
      }
    : null;

  const actionablePlan = useMemo(() => {
    if (!decision) return null;
    const choice = decision.decisions.recommendedAction.choice;
    const side: 'LONG' | 'SHORT' | null =
      choice === 'execute_long'
        ? 'LONG'
        : choice === 'execute_short'
          ? 'SHORT'
          : choice === 'scale_in' && forecast.bias !== 'NEUTRAL'
            ? forecast.bias === 'BULLISH'
              ? 'LONG'
              : 'SHORT'
            : null;
    if (!side) return null;
    const plan = forecast.plans.find((p) => p.bias === side) ?? forecast.plans[0];
    return { side, plan };
  }, [decision, forecast.bias, forecast.plans]);

  // Resolve open ledger entries against live symbol price & auto-log actionable EXECUTE signals
  useEffect(() => {
    if (!(currentPrice > 0)) return;
    const updated = resolveLedgerWithPrices({ [sym.toUpperCase()]: currentPrice });
    setLedgerEntries(updated);

    if (
      decision &&
      actionablePlan?.plan &&
      (decision.decisions.recommendedAction.choice === 'execute_long' ||
        decision.decisions.recommendedAction.choice === 'execute_short') &&
      decision.decisions.takeSignal.probability >= 0.58
    ) {
      const res = recordSignalLedgerEntry({
        symbol: sym,
        tf,
        horizon,
        side: actionablePlan.side,
        source: 'DECISION_GATE',
        action: decision.decisions.recommendedAction.choice,
        entryPrice: currentPrice,
        stopLoss: actionablePlan.plan.stopLoss,
        target1: actionablePlan.plan.target1,
        takePct: Math.round(decision.decisions.takeSignal.probability * 100),
        fakeoutScore: Number(decision.decisions.fakeoutRisk.score.toFixed(1)),
      });
      if (res.added) {
        setLedgerEntries(res.entries);
      }
    }
  }, [sym, tf, horizon, currentPrice, decision, actionablePlan]);

  const ledgerStats = useMemo(() => computeSignalLedgerStats(ledgerEntries), [ledgerEntries]);

  const handleSimulate = () => {
    if (!onSimulateSymbol || !actionablePlan) return;
    onSimulateSymbol({
      sym,
      src: src || 'yf',
      side: actionablePlan.side,
      entryPrice: currentPrice > 0 ? currentPrice : undefined,
      stopLoss: actionablePlan.plan?.stopLoss,
      takeProfit: actionablePlan.plan?.target1,
      mode: 'replace',
    });
  };

  const handleRefresh = () => {
    setRefreshTick((t) => t + 1);
    setLedgerEntries(loadSignalLedger());
    if (onToast && decision && actionInfo) {
      onToast(
        `Decision updated: ${actionInfo.label} (${pct(
          decision.decisions.recommendedAction.confidence
        )})`
      );
    }
  };

  const handleLogCurrent = () => {
    if (!decision || !actionablePlan?.plan || !(currentPrice > 0)) {
      onToast?.('No active LONG/SHORT execution signal to log right now.');
      return;
    }
    const res = recordSignalLedgerEntry({
      symbol: sym,
      tf,
      horizon,
      side: actionablePlan.side,
      source: 'DECISION_GATE',
      action: decision.decisions.recommendedAction.choice,
      entryPrice: currentPrice,
      stopLoss: actionablePlan.plan.stopLoss,
      target1: actionablePlan.plan.target1,
      takePct: Math.round(decision.decisions.takeSignal.probability * 100),
      fakeoutScore: Number(decision.decisions.fakeoutRisk.score.toFixed(1)),
    });
    setLedgerEntries(res.entries);
    onToast?.(res.added ? `Logged ${sym} ${actionablePlan.side} signal to ledger` : 'Already logged within 4h window.');
  };

  const handleExportLedger = () => {
    if (!ledgerEntries.length) return;
    downloadLocal(`signal-ledger-${Date.now()}.csv`, exportSignalLedgerCsv(ledgerEntries), 'text/csv;charset=utf-8');
  };

  const handleClearLedger = () => {
    clearSignalLedger();
    setLedgerEntries([]);
    onToast?.('Signal accuracy ledger cleared.');
  };

  if (!decision || !actionInfo || !sizingInfo) return null;

  return (
    <div className="rounded-xl border border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-7 w-7 rounded-lg bg-indigo-500/15 border border-indigo-500/25 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
            <BrainCircuit className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                Signal Decision Gate
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                Quant Engine · No Key
              </span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                  sessionInfo.lowLiquidity
                    ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
                    : 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-[var(--line)]'
                }`}
              >
                {sessionInfo.label}
              </span>
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {fmtT(decision.evaluatedAt)}
              </span>
            </div>
            <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
              Calibrated live scoring over {forecast.factors.length} engines,{' '}
              {forecast.indicatorSummary.totalCount} indicators, ICT zone, HTF &amp; walk-forward accuracy.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {actionablePlan && onSimulateSymbol && (
            <button
              type="button"
              onClick={handleSimulate}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition-colors flex items-center gap-1 cursor-pointer"
            >
              <Play className="h-3 w-3" />
              Simulate {actionablePlan.side}
            </button>
          )}
          <button
            type="button"
            onClick={() => setLedgerOpen((o) => !o)}
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-[var(--line)] bg-white/70 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-1 cursor-pointer"
            title="View forward signal accuracy ledger"
          >
            <History className="h-3 w-3 text-indigo-500" />
            <span>
              Ledger ({ledgerStats.total}
              {ledgerStats.closed > 0 ? ` · ${ledgerStats.winRatePct}%W` : ''})
            </span>
            {ledgerOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-[var(--line)] bg-white/70 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </button>
        </div>
      </div>

      {/* Primary Verdict + Gate Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        <div className={`rounded-lg border p-2.5 flex flex-col justify-between gap-1 ${actionInfo.tone}`}>
          <div className="text-[9.5px] font-semibold uppercase tracking-wider opacity-80">
            Recommended Action
          </div>
          <div className="text-sm font-black tracking-tight">{actionInfo.label}</div>
          <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums opacity-90">
            <span>Confidence</span>
            <span className="font-bold">{pct(decision.decisions.recommendedAction.confidence)}</span>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 p-2.5 space-y-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                {decision.decisions.takeSignal.probability >= 0.55 ? (
                  <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                ) : (
                  <ShieldAlert className="h-3 w-3 text-amber-500" />
                )}
                Take Signal Gate
              </span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {pct(decision.decisions.takeSignal.probability)}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  decision.decisions.takeSignal.probability >= 0.6
                    ? 'bg-emerald-500'
                    : decision.decisions.takeSignal.probability >= 0.4
                      ? 'bg-amber-500'
                      : 'bg-rose-500'
                }`}
                style={{ width: pct(decision.decisions.takeSignal.probability) }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                <ShieldCheck className="h-3 w-3 text-indigo-500" />
                Bias Corroborated
              </span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {pct(decision.decisions.directionalSupport.probability)}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-500 transition-all duration-300"
                style={{ width: pct(decision.decisions.directionalSupport.probability) }}
              />
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 p-2.5 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between text-[9.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Setup Quality</span>
            <span className="font-mono normal-case text-slate-600 dark:text-slate-300">
              {tierShort(decision.decisions.setupQuality.topLevel)}
            </span>
          </div>
          <div className="flex items-baseline gap-1 font-mono tabular-nums">
            <span className="text-lg font-black text-slate-900 dark:text-white">
              {decision.decisions.setupQuality.score.toFixed(1)}
            </span>
            <span className="text-[11px] text-slate-400">
              / {decision.decisions.setupQuality.maxScore.toFixed(1)}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                decision.decisions.setupQuality.normalized >= 0.65
                  ? 'bg-emerald-500'
                  : decision.decisions.setupQuality.normalized >= 0.4
                    ? 'bg-amber-500'
                    : 'bg-rose-500'
              }`}
              style={{ width: pct(decision.decisions.setupQuality.normalized) }}
            />
          </div>
          <div className="text-[9.5px] font-mono text-slate-500 dark:text-slate-400 flex justify-between">
            <span>Top tier prob</span>
            <span className="tabular-nums">{pct(decision.decisions.setupQuality.topLevelProb)}</span>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 p-2.5 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between text-[9.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Fakeout Risk</span>
            <span className="font-mono normal-case text-slate-600 dark:text-slate-300">
              {tierShort(decision.decisions.fakeoutRisk.topLevel)}
            </span>
          </div>
          <div className="flex items-baseline gap-1 font-mono tabular-nums">
            <span className="text-lg font-black text-slate-900 dark:text-white">
              {decision.decisions.fakeoutRisk.score.toFixed(1)}
            </span>
            <span className="text-[11px] text-slate-400">
              / {decision.decisions.fakeoutRisk.maxScore.toFixed(1)}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                decision.decisions.fakeoutRisk.normalized <= 0.35
                  ? 'bg-emerald-500'
                  : decision.decisions.fakeoutRisk.normalized <= 0.65
                    ? 'bg-amber-500'
                    : 'bg-rose-500'
              }`}
              style={{ width: pct(decision.decisions.fakeoutRisk.normalized) }}
            />
          </div>
          <div className="text-[9.5px] font-mono text-slate-500 dark:text-slate-400 flex justify-between">
            <span>Sizing verdict</span>
            <span className="font-semibold text-slate-700 dark:text-slate-200">{sizingInfo.short}</span>
          </div>
        </div>
      </div>

      {/* Probability Distributions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        <div className="rounded-lg border border-[var(--line)] bg-white/60 dark:bg-slate-950/40 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[9.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Action Distribution</span>
            <span className="font-mono">Calibrated %</span>
          </div>
          <div className="space-y-1">
            {sortedActions.map(([key, prob]) => {
              const meta = ACTION_META[key];
              const isTop = key === decision.decisions.recommendedAction.choice;
              return (
                <div key={key} className="grid grid-cols-[105px_1fr_36px] items-center gap-2 text-[10.5px]">
                  <span
                    className={`truncate ${
                      isTop
                        ? 'font-bold text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {meta?.short ?? key}
                  </span>
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${meta?.bar ?? 'bg-slate-400'} ${
                        isTop ? 'opacity-100' : 'opacity-55'
                      }`}
                      style={{ width: pct(prob) }}
                    />
                  </div>
                  <span
                    className={`font-mono tabular-nums text-right ${
                      isTop
                        ? 'font-bold text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {pct(prob)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-lg border border-[var(--line)] bg-white/60 dark:bg-slate-950/40 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[9.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Recommended Sizing</span>
            <span className="font-mono text-slate-700 dark:text-slate-200 normal-case font-bold">
              {sizingInfo.label}
            </span>
          </div>
          <div className="space-y-1">
            {sortedSizing.map(([key, prob]) => {
              const meta = SIZING_META[key];
              const isTop = key === decision.decisions.positionSizing.choice;
              return (
                <div key={key} className="grid grid-cols-[105px_1fr_36px] items-center gap-2 text-[10.5px]">
                  <span
                    className={`truncate ${
                      isTop
                        ? 'font-bold text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {meta?.short ?? key}
                  </span>
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${meta?.bar ?? 'bg-sky-500'} ${
                        isTop ? 'opacity-100' : 'opacity-55'
                      }`}
                      style={{ width: pct(prob) }}
                    />
                  </div>
                  <span
                    className={`font-mono tabular-nums text-right ${
                      isTop
                        ? 'font-bold text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {pct(prob)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Key Decision Drivers */}
      {decision.reasons.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {decision.reasons.map((r, i) => (
            <span
              key={i}
              className="text-[10.5px] px-2 py-0.5 rounded-md border border-[var(--line)] bg-white/60 dark:bg-slate-950/40 text-slate-600 dark:text-slate-300"
            >
              {r}
            </span>
          ))}
        </div>
      )}

      {/* Collapsible Forward Signal Accuracy Ledger */}
      {ledgerOpen && (
        <div className="rounded-lg border border-[var(--line)] bg-white/75 dark:bg-slate-950/60 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-[10.5px] font-mono tabular-nums">
              <span className="font-sans font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Forward Signal Accuracy Ledger
              </span>
              <span className="text-slate-500">
                Open <strong className="text-slate-800 dark:text-slate-100">{ledgerStats.open}</strong>
              </span>
              <span className="text-slate-500">
                Closed <strong className="text-slate-800 dark:text-slate-100">{ledgerStats.closed}</strong>
              </span>
              <span className="text-slate-500">
                Win Rate{' '}
                <strong
                  className={
                    ledgerStats.winRatePct >= 50
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : ledgerStats.closed > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-800 dark:text-slate-100'
                  }
                >
                  {ledgerStats.closed > 0 ? `${ledgerStats.winRatePct}%` : '—'}
                </strong>
              </span>
              <span className="text-slate-500">
                Avg R{' '}
                <strong
                  className={
                    ledgerStats.avgR >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {ledgerStats.closed > 0 ? `${ledgerStats.avgR >= 0 ? '+' : ''}${ledgerStats.avgR}R` : '—'}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {actionablePlan && (
                <button
                  type="button"
                  onClick={handleLogCurrent}
                  className="px-2 py-1 rounded border border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[10.5px] font-semibold cursor-pointer hover:bg-indigo-500/20"
                >
                  + Log Current
                </button>
              )}
              <button
                type="button"
                onClick={handleExportLedger}
                disabled={!ledgerEntries.length}
                className="px-2 py-1 rounded border border-[var(--line)] text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
              >
                <Download className="h-3 w-3" />
                CSV
              </button>
              <button
                type="button"
                onClick={handleClearLedger}
                disabled={!ledgerEntries.length}
                className="px-2 py-1 rounded border border-[var(--line)] text-[10.5px] font-semibold text-rose-600 dark:text-rose-400 disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            </div>
          </div>

          {!ledgerEntries.length ? (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 py-2">
              Actionable signals (Take ≥ 58% and high-conviction breakouts) are logged automatically here and tracked against live prices for win rate, MFE/MAE, and net R-multiple after fees.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-48">
              <table className="w-full text-left border-collapse text-[10.5px] font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--line)] text-slate-500 dark:text-slate-400">
                    <th className="py-1 px-2">Time</th>
                    <th className="py-1 px-2">Symbol</th>
                    <th className="py-1 px-2">Side</th>
                    <th className="py-1 px-2">Entry</th>
                    <th className="py-1 px-2">SL / T1</th>
                    <th className="py-1 px-2">Gate</th>
                    <th className="py-1 px-2">MFE / MAE</th>
                    <th className="py-1 px-2 text-right">Status / R</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {ledgerEntries.slice(0, 25).map((e) => (
                    <tr key={e.id}>
                      <td className="py-1 px-2 text-slate-500">{fmtT(e.createdAt)}</td>
                      <td className="py-1 px-2 font-bold text-slate-800 dark:text-slate-100">
                        {e.symbol} <span className="font-normal text-slate-400">{e.tf}</span>
                      </td>
                      <td
                        className={`py-1 px-2 font-bold ${
                          e.side === 'LONG'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {e.side}
                      </td>
                      <td className="py-1 px-2">{fp(e.entryPrice)}</td>
                      <td className="py-1 px-2 text-slate-500">
                        {fp(e.stopLoss)} / {fp(e.target1)}
                      </td>
                      <td className="py-1 px-2">{e.takePct}%</td>
                      <td className="py-1 px-2">
                        <span className="text-emerald-600 dark:text-emerald-400">+{e.maxFavorablePct}%</span>
                        {' / '}
                        <span className="text-rose-600 dark:text-rose-400">{e.maxAdversePct}%</span>
                      </td>
                      <td className="py-1 px-2 text-right font-bold">
                        <span
                          className={
                            e.outcome === 'WIN'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : e.outcome === 'LOSS'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }
                        >
                          {e.outcome}
                          {typeof e.rMultiple === 'number'
                            ? ` (${e.rMultiple >= 0 ? '+' : ''}${e.rMultiple.toFixed(2)}R)`
                            : ''}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
