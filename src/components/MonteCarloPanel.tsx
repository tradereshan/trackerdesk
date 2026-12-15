import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useAppData } from '../contexts/AppDataContext';
import { LAST_BACKTEST_STORAGE_KEY, LastBacktestSnapshot } from '../utils/backtestEngine';
import { readStorageJson } from '../utils/format';

interface MonteCarloResult {
  p10Path: number[];
  p50Path: number[];
  p90Path: number[];
  samplePaths: number[][];
  medianEnd: number;
  p10End: number;
  p90End: number;
  probProfitPct: number;
  risk20DdPct: number;
  p95MaxDdPct: number;
  expectancyR: number;
  kellyPct: number;
}

function runMonteCarlo(params: {
  startCapital: number;
  winRatePct: number;
  rewardToRisk: number;
  riskPerTradePct: number;
  numTrades: number;
  numSims: number;
  seed: number;
}): MonteCarloResult {
  const { startCapital, winRatePct, rewardToRisk, riskPerTradePct, numTrades, numSims, seed } =
    params;
  const p = Math.min(0.99, Math.max(0.01, winRatePct / 100));
  const riskFrac = Math.min(0.5, Math.max(0.001, riskPerTradePct / 100));
  const rr = Math.max(0.1, rewardToRisk);

  // Deterministic Xorshift PRNG for smooth, reproducible paths per run seed
  let s = (seed || 1) >>> 0;
  const rand = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1000000) / 1000000;
  };

  const stepEquity: number[][] = Array.from({ length: numTrades + 1 }, () => []);
  const endEquities: number[] = [];
  const maxDds: number[] = [];
  const samplePaths: number[][] = [];
  let profitableCount = 0;
  let dd20Count = 0;

  for (let sim = 0; sim < numSims; sim++) {
    let eq = startCapital;
    let peak = startCapital;
    let maxDd = 0;
    const path = [startCapital];
    stepEquity[0].push(startCapital);

    for (let t = 1; t <= numTrades; t++) {
      const win = rand() < p;
      const riskUsd = eq * riskFrac;
      eq = Math.max(0, eq + (win ? riskUsd * rr : -riskUsd));
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
      stepEquity[t].push(eq);
      if (sim < 24) path.push(eq);
    }

    if (sim < 24) samplePaths.push(path);
    endEquities.push(eq);
    maxDds.push(maxDd);
    if (eq > startCapital) profitableCount++;
    if (maxDd >= 20) dd20Count++;
  }

  const quantile = (arr: number[], q: number) => {
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
    return sorted[idx];
  };

  const p10Path = stepEquity.map((col) => quantile(col, 0.1));
  const p50Path = stepEquity.map((col) => quantile(col, 0.5));
  const p90Path = stepEquity.map((col) => quantile(col, 0.9));

  const expectancyR = p * rr - (1 - p);
  const kellyPct = Math.max(0, (p - (1 - p) / rr) * 100);

  return {
    p10Path,
    p50Path,
    p90Path,
    samplePaths,
    medianEnd: quantile(endEquities, 0.5),
    p10End: quantile(endEquities, 0.1),
    p90End: quantile(endEquities, 0.9),
    probProfitPct: (profitableCount / numSims) * 100,
    risk20DdPct: (dd20Count / numSims) * 100,
    p95MaxDdPct: quantile(maxDds, 0.95),
    expectancyR,
    kellyPct,
  };
}

export const MonteCarloPanel: React.FC<{
  initialBacktest?: LastBacktestSnapshot | null;
  onToast?: (msg: string) => void;
}> = ({ initialBacktest, onToast }) => {
  const { simTrades, simStartingCapitalUsd } = useAppData();
  const [startCap, setStartCap] = useState(String(Math.round(simStartingCapitalUsd || 10000)));
  const [winRate, setWinRate] = useState('52');
  const [rr, setRr] = useState('1.8');
  const [riskPct, setRiskPct] = useState('1.5');
  const [numTrades, setNumTrades] = useState('120');
  const [numSims, setNumSims] = useState('500');
  const [seed, setSeed] = useState(42);
  const [sourceNote, setSourceNote] = useState<string | null>(null);

  const applyBacktestSnapshot = (snap: LastBacktestSnapshot, silent = false) => {
    setStartCap(String(Math.max(100, Math.round(snap.initialCapital))));
    setWinRate(String(Math.max(5, Math.min(95, snap.winRatePct)).toFixed(1)));
    setRr(String(Math.max(0.2, Math.min(15, snap.rewardToRisk)).toFixed(2)));
    setNumTrades(String(Math.max(30, Math.min(400, snap.totalTrades || 120))));
    setSourceNote(`${snap.strategyName} · ${snap.symbol} (${snap.tf})`);
    if (!silent) {
      onToast?.(`Loaded "${snap.strategyName}" (${snap.winRatePct}% win · ${snap.rewardToRisk}R) into Monte Carlo.`);
    }
  };

  useEffect(() => {
    if (initialBacktest) {
      applyBacktestSnapshot(initialBacktest, true);
    }
  }, [initialBacktest]);

  const importLastBacktest = () => {
    const snap = initialBacktest || readStorageJson<LastBacktestSnapshot | null>(LAST_BACKTEST_STORAGE_KEY, null);
    if (!snap || !snap.totalTrades) {
      onToast?.('Run a Strategy Backtest first to import its empirical win rate & R:R.');
      return;
    }
    applyBacktestSnapshot(snap, false);
  };

  const importSimStats = () => {
    const closed = simTrades.filter((t) => t.status === 'CLOSED');
    if (closed.length < 3) {
      onToast?.('Close at least 3 simulated trades to import empirical win rate & R:R.');
      return;
    }
    const wins = closed.filter((t) => t.realizedPnlUsd > 0);
    const losses = closed.filter((t) => t.realizedPnlUsd < 0);
    const wr = (wins.length / closed.length) * 100;
    const avgW = wins.length ? wins.reduce((a, b) => a + b.realizedPnlUsd, 0) / wins.length : 1;
    const avgL = losses.length
      ? Math.abs(losses.reduce((a, b) => a + b.realizedPnlUsd, 0) / losses.length)
      : 1;
    const ratio = avgL > 0 ? avgW / avgL : 1.5;
    setStartCap(String(Math.round(simStartingCapitalUsd || 10000)));
    setWinRate(wr.toFixed(1));
    setRr(Math.max(0.2, Math.min(10, ratio)).toFixed(2));
    setSourceNote(`Paper Simulator (${closed.length} trades)`);
    onToast?.(`Imported stats from ${closed.length} closed simulator trades.`);
  };

  const mc = useMemo(() => {
    return runMonteCarlo({
      startCapital: Math.max(100, Number(startCap) || 10000),
      winRatePct: Math.max(5, Math.min(95, Number(winRate) || 50)),
      rewardToRisk: Math.max(0.1, Math.min(20, Number(rr) || 1.5)),
      riskPerTradePct: Math.max(0.1, Math.min(25, Number(riskPct) || 1)),
      numTrades: Math.max(20, Math.min(400, Math.round(Number(numTrades) || 100))),
      numSims: Math.max(100, Math.min(1000, Math.round(Number(numSims) || 500))),
      seed,
    });
  }, [startCap, winRate, rr, riskPct, numTrades, numSims, seed]);

  const chart = useMemo(() => {
    const W = 760;
    const H = 250;
    const padL = 62;
    const padR = 16;
    const padT = 18;
    const padB = 26;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const steps = mc.p50Path.length - 1;
    const allVals = [...mc.p10Path, ...mc.p90Path, ...mc.samplePaths.flat()];
    const minY = Math.min(...allVals) * 0.95;
    const maxY = Math.max(...allVals) * 1.04;
    const spanY = Math.max(1, maxY - minY);

    const xOf = (i: number) => padL + (i / Math.max(1, steps)) * innerW;
    const yOf = (v: number) => padT + innerH - ((v - minY) / spanY) * innerH;
    const toPath = (arr: number[]) =>
      arr.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(' ');

    const startVal = mc.p50Path[0] || 10000;
    return { W, H, padL, padR, padT, padB, innerW, innerH, minY, maxY, xOf, yOf, toPath, startVal };
  }, [mc]);

  return (
    <section className="space-y-4">
      <div className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Monte Carlo Strategy Expectancy &amp; Risk-of-Drawdown Simulator
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Simulate 500–1,000 randomized equity curves to stress-test sequence risk before sizing up.
              {sourceNote && (
                <span className="ml-2 font-mono text-blue-600 dark:text-blue-400">
                  · Loaded: {sourceNote}
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={importLastBacktest}
              className="px-2.5 py-1.5 rounded-lg border border-violet-500/40 text-xs font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 cursor-pointer whitespace-nowrap shrink-0"
            >
              Import Last Backtest
            </button>
            <button
              type="button"
              onClick={importSimStats}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              Import My Sim Stats
            </button>
            <button
              type="button"
              onClick={() => setSeed((s) => s + 137)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Resample Paths</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          {(
            [
              { label: 'Start Capital ($)', val: startCap, setter: setStartCap, min: '100', max: '10000000', step: '100' },
              { label: 'Win Rate (%)', val: winRate, setter: setWinRate, min: '5', max: '95', step: '0.5' },
              { label: 'Avg Win / Loss (R)', val: rr, setter: setRr, min: '0.2', max: '15', step: '0.1' },
              { label: 'Risk / Trade (%)', val: riskPct, setter: setRiskPct, min: '0.1', max: '20', step: '0.25' },
              { label: 'Trades Horizon', val: numTrades, setter: setNumTrades, min: '20', max: '400', step: '10' },
              { label: 'Paths Count', val: numSims, setter: setNumSims, min: '100', max: '1000', step: '100' },
            ] as const
          ).map((f) => (
            <label key={f.label} className="block">
              <span className="block text-[11px] text-slate-500 mb-1">{f.label}</span>
              <input
                type="number"
                min={f.min}
                max={f.max}
                step={f.step}
                value={f.val}
                onChange={(e) => f.setter(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              />
            </label>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums text-xs">
        <div className="td-card p-3">
          <div className="text-[10px] text-slate-400">Median Final (P50)</div>
          <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
            ${Math.round(mc.medianEnd).toLocaleString()}
          </div>
        </div>
        <div className="td-card p-3">
          <div className="text-[10px] text-slate-400">Best 10% (P90)</div>
          <div className="text-base font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
            ${Math.round(mc.p90End).toLocaleString()}
          </div>
        </div>
        <div className="td-card p-3">
          <div className="text-[10px] text-slate-400">Worst 10% (P10)</div>
          <div className="text-base font-bold text-amber-600 dark:text-amber-400 mt-0.5">
            ${Math.round(mc.p10End).toLocaleString()}
          </div>
        </div>
        <div className="td-card p-3">
          <div className="text-[10px] text-slate-400">Prob. of Profit</div>
          <div className="text-base font-bold text-blue-600 dark:text-blue-400 mt-0.5">
            {mc.probProfitPct.toFixed(1)}%
          </div>
        </div>
        <div className="td-card p-3">
          <div className="text-[10px] text-slate-400">Risk ≥20% Drawdown</div>
          <div
            className={`text-base font-bold mt-0.5 ${
              mc.risk20DdPct > 25 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {mc.risk20DdPct.toFixed(1)}%
          </div>
        </div>
        <div className="td-card p-3">
          <div className="text-[10px] text-slate-400">Expectancy / Safe Kelly</div>
          <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
            {mc.expectancyR >= 0 ? '+' : ''}
            {mc.expectancyR.toFixed(2)}R / {(mc.kellyPct / 2).toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Monte Carlo Fan Chart */}
      <div className="td-card p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
          <span>
            {numSims} Simulated Equity Trajectories · P95 Worst Drawdown{' '}
            <strong className="text-rose-600 dark:text-rose-400">
              {mc.p95MaxDdPct.toFixed(1)}%
            </strong>
          </span>
          <div className="flex items-center gap-3 text-[10px]">
            <span className="text-emerald-500">— P90 Optimistic</span>
            <span className="text-blue-500">— P50 Median</span>
            <span className="text-rose-500">— P10 Adverse</span>
          </div>
        </div>

        <svg viewBox={`0 0 ${chart.W} ${chart.H}`} className="w-full h-64 select-none">
          {/* Baseline Starting Capital */}
          <line
            x1={chart.padL}
            y1={chart.yOf(chart.startVal)}
            x2={chart.W - chart.padR}
            y2={chart.yOf(chart.startVal)}
            stroke="currentColor"
            className="text-slate-300 dark:text-slate-700"
            strokeDasharray="3 3"
          />
          <text
            x={chart.padL - 6}
            y={chart.padT + 6}
            textAnchor="end"
            className="fill-slate-400 text-[9px] font-mono"
          >
            ${Math.round(chart.maxY).toLocaleString()}
          </text>
          <text
            x={chart.padL - 6}
            y={chart.yOf(chart.startVal) + 3}
            textAnchor="end"
            className="fill-slate-400 text-[9px] font-mono"
          >
            ${Math.round(chart.startVal).toLocaleString()}
          </text>
          <text
            x={chart.padL - 6}
            y={chart.H - chart.padB}
            textAnchor="end"
            className="fill-slate-400 text-[9px] font-mono"
          >
            ${Math.round(chart.minY).toLocaleString()}
          </text>

          {/* Sampled individual equity runs */}
          {mc.samplePaths.map((path, idx) => (
            <path
              key={idx}
              d={chart.toPath(path)}
              fill="none"
              stroke="currentColor"
              className="text-slate-400/30 dark:text-slate-500/25"
              strokeWidth={1}
            />
          ))}

          {/* Percentile envelopes */}
          <path d={chart.toPath(mc.p90Path)} fill="none" stroke="#10b981" strokeWidth={2} />
          <path d={chart.toPath(mc.p10Path)} fill="none" stroke="#ef4444" strokeWidth={2} />
          <path d={chart.toPath(mc.p50Path)} fill="none" stroke="#3b82f6" strokeWidth={2.5} />

          {/* Trade count ticks */}
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const trIdx = Math.round(f * (mc.p50Path.length - 1));
            return (
              <text
                key={f}
                x={chart.xOf(trIdx)}
                y={chart.H - 8}
                textAnchor="middle"
                className="fill-slate-400 text-[9px] font-mono"
              >
                T{trIdx}
              </text>
            );
          })}
        </svg>
      </div>
    </section>
  );
};
