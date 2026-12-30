import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Calculator, Coins, Compass, FlaskConical, LineChart, Play, Receipt, Scale, Settings2, TrendingUp } from 'lucide-react';
import { Candle, FastInfoRow, PageSheetTable, SimPrefillTarget, SymbolSource } from '../types';
import { MACRO_GROUP_LABEL, MACRO_NAME } from '../services/symbols';
import { getUsdInrRate } from '../services/liveQuote';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { usePersistedString } from '../hooks/usePersistedState';
import type { LastBacktestSnapshot } from '../utils/backtestEngine';
import { DisplayCurrency, fmtMoney } from '../utils/format';
import { lazyWithRetry } from '../utils/lazyWithRetry';

const BrokerConfigurationSection = lazyWithRetry(() =>
  import('./BrokerConfigurationSection').then((m) => ({ default: m.BrokerConfigurationSection }))
);
const BrokerMarginCalculator = lazyWithRetry(() =>
  import('./BrokerMarginCalculator').then((m) => ({ default: m.BrokerMarginCalculator }))
);
const StrategyBacktester = lazyWithRetry(() =>
  import('./StrategyBacktester').then((m) => ({ default: m.StrategyBacktester }))
);
const TaxBrokerageEstimatorPanel = lazyWithRetry(() =>
  import('./TaxBrokerageEstimatorPanel').then((m) => ({ default: m.TaxBrokerageEstimatorPanel }))
);
const MonteCarloPanel = lazyWithRetry(() =>
  import('./MonteCarloPanel').then((m) => ({ default: m.MonteCarloPanel }))
);

export type ToolTab = 'position' | 'monteCarlo' | 'taxFee' | 'margin' | 'brokers' | 'backtest' | 'compound' | 'fxMatrix' | 'pivots';

interface TradingToolsViewProps {
  snapshotRows: FastInfoRow[];
  activeSym: string;
  activeSrc?: 'bn' | 'yf' | 'nse';
  activeMarket?: 'spot' | 'fut';
  activeTf?: string;
  activeCandles: Candle[];
  requestedTab?: ToolTab | null;
  pendingMonteCarlo?: LastBacktestSnapshot | null;
  theme: 'slate' | 'paper';
  onSelectSymbol?: (sym: string, src: SymbolSource, explicitMkt?: 'spot' | 'fut') => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onConsumeRequestedTab?: () => void;
  onToast?: (msg: string) => void;
}
const TOOLS_TAB_KEY = 'trackerdesk-tools-tab-v1';

const fmtCur = (v: number, cur: DisplayCurrency): string => fmtMoney(v, cur);

export const TradingToolsView: React.FC<TradingToolsViewProps> = ({
  snapshotRows,
  activeSym,
  activeSrc,
  activeMarket,
  activeTf,
  activeCandles,
  requestedTab,
  pendingMonteCarlo,
  theme,
  onSelectSymbol,
  onSimulateSymbol,
  onConsumeRequestedTab,
  onToast,
}) => {
  const [rawTab, setRawTab] = usePersistedString(TOOLS_TAB_KEY, 'position', {
    validate: (sv) =>
      sv === 'position' ||
      sv === 'monteCarlo' ||
      sv === 'taxFee' ||
      sv === 'margin' ||
      sv === 'brokers' ||
      sv === 'backtest' ||
      sv === 'compound' ||
      sv === 'fxMatrix' ||
      sv === 'pivots'
        ? sv
        : 'position',
  });
  const tab = rawTab as ToolTab;
  const setTab = (next: ToolTab) => setRawTab(next);
  const [mcSnapshot, setMcSnapshot] = useState<LastBacktestSnapshot | null>(pendingMonteCarlo || null);

  useEffect(() => {
    if (requestedTab) {
      setRawTab(requestedTab);
      onConsumeRequestedTab?.();
    }
  }, [requestedTab, onConsumeRequestedTab, setRawTab]);

  useEffect(() => {
    if (pendingMonteCarlo) {
      setMcSnapshot(pendingMonteCarlo);
    }
  }, [pendingMonteCarlo]);

  // --- 1. Position Sizing & Kelly State ---
  const [cap, setCap] = useState('100000');
  const [riskPct, setRiskPct] = useState('1.5');
  const [entry, setEntry] = useState('1000');
  const [stop, setStop] = useState('960');
  const [target, setTarget] = useState('1120');
  const [lev, setLev] = useState('1');
  const [feeBps, setFeeBps] = useState('5');
  const [winProb, setWinProb] = useState('52');

  const posCalc = useMemo(() => {
    const c = Number(cap);
    const rp = Number(riskPct);
    const e = Number(entry);
    const s = Number(stop);
    const t = Number(target);
    const l = Math.max(1, Number(lev) || 1);
    const fee = Math.max(0, Number(feeBps) || 0) / 10000;
    const p = Math.min(0.99, Math.max(0.01, (Number(winProb) || 50) / 100));

    if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(e) || e <= 0 || !Number.isFinite(s) || s <= 0 || e === s) {
      return null;
    }
    const maxRiskMoney = (c * rp) / 100;
    const riskPerUnit = Math.abs(e - s);
    const side: 'LONG' | 'SHORT' = e > s ? 'LONG' : 'SHORT';
    const units = maxRiskMoney / (riskPerUnit + e * fee * 2);
    const notional = units * e;
    const marginReq = notional / l;
    const rewardPerUnit = Number.isFinite(t) && t > 0 ? (side === 'LONG' ? t - e : e - t) : 0;
    const rr = riskPerUnit > 0 && rewardPerUnit > 0 ? rewardPerUnit / riskPerUnit : 0;
    const grossProfit = units * rewardPerUnit;
    const totalFees = notional * fee * 2;
    const netProfit = grossProfit - totalFees;
    const breakevenWr = rr > 0 ? (1 / (1 + rr)) * 100 : 100;
    const kellyFull = rr > 0 ? (p - (1 - p) / rr) * 100 : 0;
    const expectancyR = rr > 0 ? p * rr - (1 - p) : 0;

    return {
      side,
      maxRiskMoney,
      riskPerUnit,
      riskPctPrice: (riskPerUnit / e) * 100,
      units,
      notional,
      marginReq,
      rr,
      netProfit,
      totalFees,
      breakevenWr,
      kellyFull,
      kellyHalf: Math.max(0, kellyFull / 2),
      expectancyR,
    };
  }, [cap, riskPct, entry, stop, target, lev, feeBps, winProb]);

  // --- 2. SIP, Step-Up & CAGR Compounder State ---
  const [sipCur, setSipCur] = useState<'INR' | 'USD'>('INR');
  const [lumpsum, setLumpsum] = useState('100000');
  const [monthlySip, setMonthlySip] = useState('25000');
  const [stepUpPct, setStepUpPct] = useState('10');
  const [cagrPct, setCagrPct] = useState('14');
  const [years, setYears] = useState('15');
  const chartCanvasRef = useRef<HTMLCanvasElement>(null);

  const sipSchedule = useMemo(() => {
    const init = Math.max(0, Number(lumpsum) || 0);
    let sip = Math.max(0, Number(monthlySip) || 0);
    const step = Math.max(0, Number(stepUpPct) || 0) / 100;
    const annualRate = Math.max(0, Number(cagrPct) || 0) / 100;
    const rMonthly = Math.pow(1 + annualRate, 1 / 12) - 1;
    const yrCount = Math.min(40, Math.max(1, Math.floor(Number(years) || 1)));

    let corpus = init;
    let invested = init;
    const rows: { year: number; annualSip: number; invested: number; gains: number; total: number }[] = [];

    for (let y = 1; y <= yrCount; y++) {
      for (let m = 0; m < 12; m++) {
        corpus = (corpus + sip) * (1 + rMonthly);
        invested += sip;
      }
      rows.push({
        year: y,
        annualSip: sip,
        invested,
        gains: Math.max(0, corpus - invested),
        total: corpus,
      });
      sip = sip * (1 + step);
    }
    return rows;
  }, [lumpsum, monthlySip, stepUpPct, cagrPct, years]);

  useEffect(() => {
    if (tab !== 'compound') return;
    const canvas = chartCanvasRef.current;
    if (!canvas || !sipSchedule.length) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 640;
    const h = canvas.clientHeight || 240;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const maxTotal = Math.max(...sipSchedule.map((r) => r.total), 1);
    const padL = 12;
    const padR = 12;
    const padT = 16;
    const padB = 26;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const barGap = Math.max(2, Math.floor(plotW / sipSchedule.length) * 0.25);
    const barW = Math.max(4, plotW / sipSchedule.length - barGap);

    const isDark = theme === 'slate';
    const invColor = isDark ? '#3b82f6' : '#2563eb';
    const gainColor = isDark ? '#10b981' : '#059669';
    const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)';
    const textColor = isDark ? '#94a3b8' : '#64748b';

    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const y = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    sipSchedule.forEach((row, idx) => {
      const x = padL + idx * (barW + barGap) + barGap / 2;
      const totalH = (row.total / maxTotal) * plotH;
      const invH = (row.invested / maxTotal) * plotH;
      const gainH = Math.max(0, totalH - invH);
      const yBottom = padT + plotH;

      ctx.fillStyle = invColor;
      ctx.fillRect(x, yBottom - invH, barW, invH);

      ctx.fillStyle = gainColor;
      ctx.fillRect(x, yBottom - invH - gainH, barW, gainH);

      if (sipSchedule.length <= 18 || idx % Math.ceil(sipSchedule.length / 10) === 0 || idx === sipSchedule.length - 1) {
        ctx.fillStyle = textColor;
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`Y${row.year}`, x + barW / 2, h - 8);
      }
    });
  }, [tab, sipSchedule, theme]);

  // --- 3. Live FX Converter & Cross-Asset Matrix ---
  const [fxAmount, setFxAmount] = useState('1000');
  const [fxFrom, setFxFrom] = useState<'USD' | 'INR' | 'EUR' | 'GBP' | 'JPY'>('USD');
  const [fxTo, setFxTo] = useState<'USD' | 'INR' | 'EUR' | 'GBP' | 'JPY'>('INR');
  const [matrixGroup, setMatrixGroup] = useState<string>('all');

  const fxRatesPerUsd = useMemo(() => {
    const getRate = (sym: string, fallback: number) => {
      const row = snapshotRows.find((r) => r.status === 'ok' && r.symbol === sym);
      const p = row ? Number(row.price) : NaN;
      return Number.isFinite(p) && p > 0 ? p : fallback;
    };
    const inr = getUsdInrRate(snapshotRows);
    const eurusd = getRate('EURUSD=X', 1.08);
    const gbpusd = getRate('GBPUSD=X', 1.27);
    const usdjpy = getRate('USDJPY=X', 153.5);
    return {
      USD: 1,
      INR: inr,
      EUR: 1 / eurusd,
      GBP: 1 / gbpusd,
      JPY: usdjpy,
    };
  }, [snapshotRows]);

  const fxConverted = useMemo(() => {
    const amt = Number(fxAmount) || 0;
    const inUsd = amt / fxRatesPerUsd[fxFrom];
    return inUsd * fxRatesPerUsd[fxTo];
  }, [fxAmount, fxFrom, fxTo, fxRatesPerUsd]);

  const matrixRows = useMemo(() => {
    const valid = snapshotRows.filter((r) => r.status === 'ok' && r.change_pct != null && r.change_pct !== '');
    const filtered = matrixGroup === 'all' ? valid : valid.filter((r) => r.group === matrixGroup);
    return [...filtered]
      .map((r) => ({
        sym: r.symbol,
        name: MACRO_NAME[r.symbol] || r.symbol,
        group: MACRO_GROUP_LABEL[r.group || ''] || r.group || 'Macro',
        price: Number(r.price),
        chg: Number(r.change_pct),
        currency: r.currency || '',
      }))
      .filter((r) => Number.isFinite(r.price) && Number.isFinite(r.chg))
      .sort((a, b) => b.chg - a.chg);
  }, [snapshotRows, matrixGroup]);

  // --- 4. Pivot Points & Fibonacci Levels ---
  const [pivHigh, setPivHigh] = useState('24650');
  const [pivLow, setPivLow] = useState('24200');
  const [pivClose, setPivClose] = useState('24510');
  const [fibTrend, setFibTrend] = useState<'up' | 'down'>('up');

  const pivotLevels = useMemo(() => {
    const h = Number(pivHigh);
    const l = Number(pivLow);
    const c = Number(pivClose);
    if (!Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c) || h <= l) return null;
    const rng = h - l;
    const pp = (h + l + c) / 3;
    const classic = {
      pp,
      r1: 2 * pp - l,
      r2: pp + rng,
      r3: h + 2 * (pp - l),
      s1: 2 * pp - h,
      s2: pp - rng,
      s3: l - 2 * (h - pp),
    };
    const camarilla = {
      r4: c + rng * 1.1 / 2,
      r3: c + rng * 1.1 / 4,
      r2: c + rng * 1.1 / 6,
      r1: c + rng * 1.1 / 12,
      s1: c - rng * 1.1 / 12,
      s2: c - rng * 1.1 / 6,
      s3: c - rng * 1.1 / 4,
      s4: c - rng * 1.1 / 2,
    };
    const fibRatios = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618];
    const fibs = fibRatios.map((ratio) => ({
      ratio,
      label: `${(ratio * 100).toFixed(1)}%`,
      price: fibTrend === 'up' ? h - rng * ratio : l + rng * ratio,
    }));
    return { classic, camarilla, fibs, rng };
  }, [pivHigh, pivLow, pivClose, fibTrend]);

  const loadFromActiveChart = () => {
    if (!activeCandles.length) {
      onToast?.('Open any chart first to import its latest candle H/L/C.');
      return;
    }
    const last = activeCandles[activeCandles.length - 1];
    setPivHigh(String(last.h));
    setPivLow(String(last.l));
    setPivClose(String(last.c));
    onToast?.(`Loaded H/L/C from ${activeSym} latest candle.`);
  };

  const toolsSheetTables = useMemo<PageSheetTable[]>(() => {
    if (tab === 'compound') {
      return [
        {
          tabName: 'Tools - SIP Planner',
          description: `SIP & CAGR projection in ${sipCur}`,
          headers: ['Year', `Monthly SIP (${sipCur})`, `Total Invested (${sipCur})`, `Wealth Gains (${sipCur})`, `End Value (${sipCur})`],
          rows: sipSchedule.map((r) => [
            r.year,
            Number(r.annualSip.toFixed(2)),
            Number(r.invested.toFixed(2)),
            Number(r.gains.toFixed(2)),
            Number(r.total.toFixed(2)),
          ]),
        },
      ];
    }
    if (tab === 'fxMatrix') {
      return [
        {
          tabName: 'Tools - Asset Matrix',
          description: `Cross-Asset Performance Leaderboard (${matrixGroup})`,
          headers: ['Rank', 'Symbol', 'Name', 'AssetClass', 'Price', 'Currency', 'ChangePct'],
          rows: matrixRows.map((r, idx) => [
            idx + 1,
            r.sym,
            r.name,
            r.group,
            Number(r.price.toFixed(4)),
            r.currency,
            Number(r.chg.toFixed(2)),
          ]),
        },
      ];
    }
    if (tab === 'pivots' && pivotLevels) {
      return [
        {
          tabName: 'Tools - Pivots & Fib',
          description: `Pivot levels (H=${pivHigh}, L=${pivLow}, C=${pivClose})`,
          headers: ['System', 'Level', 'Price'],
          rows: [
            ['Classic', 'R3', Number(pivotLevels.classic.r3.toFixed(2))],
            ['Classic', 'R2', Number(pivotLevels.classic.r2.toFixed(2))],
            ['Classic', 'R1', Number(pivotLevels.classic.r1.toFixed(2))],
            ['Classic', 'PP', Number(pivotLevels.classic.pp.toFixed(2))],
            ['Classic', 'S1', Number(pivotLevels.classic.s1.toFixed(2))],
            ['Classic', 'S2', Number(pivotLevels.classic.s2.toFixed(2))],
            ['Classic', 'S3', Number(pivotLevels.classic.s3.toFixed(2))],
            ['Camarilla', 'R4', Number(pivotLevels.camarilla.r4.toFixed(2))],
            ['Camarilla', 'R3', Number(pivotLevels.camarilla.r3.toFixed(2))],
            ['Camarilla', 'S3', Number(pivotLevels.camarilla.s3.toFixed(2))],
            ['Camarilla', 'S4', Number(pivotLevels.camarilla.s4.toFixed(2))],
            ...pivotLevels.fibs.map((f) => ['Fibonacci', f.label, Number(f.price.toFixed(2))]),
          ],
        },
      ];
    }
    if (posCalc) {
      return [
        {
          tabName: 'Tools - Position Sizing',
          description: 'Position sizing & Kelly criterion calculation',
          headers: ['Side', 'Capital', 'RiskPct', 'Entry', 'StopLoss', 'Target', 'Units', 'Notional', 'Margin', 'RiskMoney', 'RR', 'BreakevenWinPct', 'HalfKellyPct'],
          rows: [
            [
              posCalc.side,
              Number(cap),
              Number(riskPct),
              Number(entry),
              Number(stop),
              Number(target),
              Number(posCalc.units.toFixed(4)),
              Number(posCalc.notional.toFixed(2)),
              Number(posCalc.marginReq.toFixed(2)),
              Number(posCalc.maxRiskMoney.toFixed(2)),
              Number(posCalc.rr.toFixed(2)),
              Number(posCalc.breakevenWr.toFixed(2)),
              Number(posCalc.kellyHalf.toFixed(2)),
            ],
          ],
        },
      ];
    }
    return [];
  }, [tab, sipSchedule, sipCur, matrixRows, matrixGroup, pivotLevels, pivHigh, pivLow, pivClose, posCalc, cap, riskPct, entry, stop, target]);
  usePublishPageSheet('toolsCalc', toolsSheetTables);

  return (
    <div className="space-y-4">
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Trading Calculators &amp; Desk Utilities
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Risk sizing, Kelly allocation, broker formula configuration, compounding planner, FX matrix &amp; pivot calculators.
            </p>
          </div>

          <div className="flex flex-wrap gap-1">
            {(
              [
                { id: 'position', label: 'Position & Risk', icon: Calculator },
                { id: 'monteCarlo', label: 'Monte Carlo Risk', icon: Activity },
                { id: 'taxFee', label: 'Tax & Brokerage', icon: Receipt },
                { id: 'margin', label: 'Margin Calculator', icon: Scale },
                { id: 'brokers', label: 'Broker Configuration', icon: Settings2 },
                { id: 'backtest', label: 'Strategy & Grid Backtester', icon: FlaskConical },
                { id: 'compound', label: 'SIP & CAGR Planner', icon: LineChart },
                { id: 'fxMatrix', label: 'FX & Asset Matrix', icon: Coins },
                { id: 'pivots', label: 'Pivots & Fibonacci', icon: Compass },
              ] as { id: ToolTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    tab === item.id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* TAB 1: POSITION SIZING & KELLY CRITERION */}
      {tab === 'position' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="td-card p-4 lg:col-span-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Trade Parameters
              </h2>
              <div className="flex items-center gap-1.5">
                {activeCandles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const last = activeCandles[activeCandles.length - 1].c;
                      const recentSlice = activeCandles.slice(-14);
                      const avgRange =
                        recentSlice.reduce((s, c) => s + Math.max(0, c.h - c.l), 0) /
                        Math.max(1, recentSlice.length);
                      const slDist = Math.max(last * 0.012, avgRange * 1.5);
                      setEntry(String(Number(last.toPrecision(6))));
                      setStop(String(Number(Math.max(1e-8, last - slDist).toPrecision(6))));
                      setTarget(String(Number((last + slDist * 2.2).toPrecision(6))));
                      onToast?.(`Loaded ${activeSym} price (${last.toPrecision(6)}) with 1.5× ATR stop & 2.2R target.`);
                    }}
                    className="px-2 py-1 rounded-md border border-blue-500/40 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 cursor-pointer whitespace-nowrap"
                  >
                    Import {activeSym} Live
                  </button>
                )}
                {onSimulateSymbol && posCalc && (
                  <button
                    type="button"
                    onClick={() =>
                      onSimulateSymbol({
                        sym: activeSym,
                        src: activeSrc || 'bn',
                        side: posCalc.side,
                        entryPrice: Number(entry),
                        stopLoss: Number(stop),
                        takeProfit: Number(target) > 0 ? Number(target) : undefined,
                        mode: 'replace',
                      })
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-3 h-3" />
                    <span>Simulate</span>
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Account Capital</label>
                <input
                  type="number"
                  step="any"
                  value={cap}
                  onChange={(e) => setCap(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Risk per Trade (%)</label>
                <input
                  type="number"
                  step="0.1"
                  value={riskPct}
                  onChange={(e) => setRiskPct(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Entry Price</label>
                <input
                  type="number"
                  step="any"
                  value={entry}
                  onChange={(e) => setEntry(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Stop Loss</label>
                <input
                  type="number"
                  step="any"
                  value={stop}
                  onChange={(e) => setStop(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Target Price</label>
                <input
                  type="number"
                  step="any"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Leverage (x)</label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={lev}
                  onChange={(e) => setLev(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Fee / Slippage (bps/side)</label>
                <input
                  type="number"
                  step="1"
                  value={feeBps}
                  onChange={(e) => setFeeBps(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Est. Win Rate (%)</label>
                <input
                  type="number"
                  min="1"
                  max="99"
                  value={winProb}
                  onChange={(e) => setWinProb(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
            </div>
          </div>

          <div className="td-card p-4 lg:col-span-7 space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Position Sizing &amp; Expectancy Output
            </h2>
            {posCalc ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 font-mono tabular-nums">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-[11px] text-slate-500">Recommended Size</div>
                  <div className="text-lg font-bold text-blue-600 dark:text-blue-400 mt-0.5">
                    {posCalc.units.toLocaleString('en-US', { maximumFractionDigits: 3 })} units
                  </div>
                  <div className="text-[11px] text-slate-400">{posCalc.side} direction</div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-[11px] text-slate-500">Notional / Margin</div>
                  <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {posCalc.notional.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Margin: {posCalc.marginReq.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-[11px] text-slate-500">Risk Budget ({riskPct}%)</div>
                  <div className="text-base font-bold text-rose-600 dark:text-rose-400 mt-0.5">
                    {posCalc.maxRiskMoney.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    SL distance: {posCalc.riskPctPrice.toFixed(2)}%
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-[11px] text-slate-500">Reward : Risk Ratio</div>
                  <div className="text-base font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {posCalc.rr > 0 ? `${posCalc.rr.toFixed(2)} R` : '—'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Net target: {posCalc.netProfit.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-[11px] text-slate-500">Breakeven Win Rate</div>
                  <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {posCalc.breakevenWr.toFixed(1)}%
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Expectancy: {posCalc.expectancyR >= 0 ? '+' : ''}
                    {posCalc.expectancyR.toFixed(2)} R/trade
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-[11px] text-slate-500">Half-Kelly Allocation</div>
                  <div
                    className={`text-base font-bold mt-0.5 ${
                      posCalc.kellyHalf > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {posCalc.kellyHalf.toFixed(2)}%
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Full Kelly: {posCalc.kellyFull.toFixed(1)}%
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-400 py-8 text-center">
                Enter valid capital, entry, and distinct stop loss to compute sizing.
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 2: SIP, STEP-UP & CAGR PLANNER */}
      {tab === 'compound' && (
        <section className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="td-card p-4 lg:col-span-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Compounding Inputs
                </h2>
                <div className="inline-flex rounded border border-slate-200 dark:border-slate-800 p-0.5">
                  {(['INR', 'USD'] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setSipCur(c)}
                      className={`px-2 py-0.5 rounded font-mono text-[11px] cursor-pointer ${
                        sipCur === c ? 'bg-blue-600 text-white font-bold' : 'text-slate-500'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Initial Lumpsum ({sipCur})</label>
                  <input
                    type="number"
                    min="0"
                    value={lumpsum}
                    onChange={(e) => setLumpsum(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Monthly SIP ({sipCur})</label>
                  <input
                    type="number"
                    min="0"
                    value={monthlySip}
                    onChange={(e) => setMonthlySip(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Step-Up %/yr</label>
                    <input
                      type="number"
                      min="0"
                      value={stepUpPct}
                      onChange={(e) => setStepUpPct(e.target.value)}
                      className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">CAGR %/yr</label>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={cagrPct}
                      onChange={(e) => setCagrPct(e.target.value)}
                      className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Years</label>
                    <input
                      type="number"
                      min="1"
                      max="40"
                      value={years}
                      onChange={(e) => setYears(e.target.value)}
                      className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="td-card p-4 lg:col-span-8 space-y-4">
              {sipSchedule.length > 0 && (
                <>
                  <div className="grid grid-cols-3 gap-3 font-mono tabular-nums">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-[11px] text-slate-500">Projected Corpus</div>
                      <div className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        {fmtCur(sipSchedule[sipSchedule.length - 1].total, sipCur)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-[11px] text-slate-500">Total Invested</div>
                      <div className="text-base sm:text-lg font-bold text-blue-600 dark:text-blue-400 mt-0.5">
                        {fmtCur(sipSchedule[sipSchedule.length - 1].invested, sipCur)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-[11px] text-slate-500">Compounded Gains</div>
                      <div className="text-base sm:text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {fmtCur(sipSchedule[sipSchedule.length - 1].gains, sipCur)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                      <span>Annual Growth Trajectory</span>
                      <span>Blue: Principal · Emerald: Compounded Gains</span>
                    </div>
                    <canvas ref={chartCanvasRef} className="w-full h-56 block" />
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="td-card p-4">
            <div className="overflow-x-auto max-h-64 overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-2 px-2.5 text-left">Year</th>
                    <th className="py-2 px-2.5 text-right">Monthly SIP</th>
                    <th className="py-2 px-2.5 text-right">Total Invested</th>
                    <th className="py-2 px-2.5 text-right">Wealth Gains</th>
                    <th className="py-2 px-2.5 text-right">End Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums font-mono">
                  {sipSchedule.map((r) => (
                    <tr key={r.year} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                      <td className="py-1.5 px-2.5 font-semibold">Year {r.year}</td>
                      <td className="py-1.5 px-2.5 text-right">{fmtCur(r.annualSip, sipCur)}</td>
                      <td className="py-1.5 px-2.5 text-right text-blue-600 dark:text-blue-400">
                        {fmtCur(r.invested, sipCur)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-emerald-600 dark:text-emerald-400">
                        {fmtCur(r.gains, sipCur)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-bold">{fmtCur(r.total, sipCur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: LIVE FX CONVERTER & CROSS-ASSET RETURN MATRIX */}
      {tab === 'fxMatrix' && (
        <section className="space-y-4">
          <div className="td-card p-4 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Live Cross-Currency Converter
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] text-slate-500 mb-1">Amount</label>
                <input
                  type="number"
                  step="any"
                  value={fxAmount}
                  onChange={(e) => setFxAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono font-bold rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">From</label>
                <select
                  value={fxFrom}
                  onChange={(e) => setFxFrom(e.target.value as typeof fxFrom)}
                  className="w-full px-3 py-2 text-xs font-mono font-bold rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                >
                  {(['USD', 'INR', 'EUR', 'GBP', 'JPY'] as const).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">To</label>
                <select
                  value={fxTo}
                  onChange={(e) => setFxTo(e.target.value as typeof fxTo)}
                  className="w-full px-3 py-2 text-xs font-mono font-bold rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                >
                  {(['INR', 'USD', 'EUR', 'GBP', 'JPY'] as const).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 font-mono tabular-nums">
                <div className="text-[11px] text-slate-500">Converted Result (Live Snapshot FX)</div>
                <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {fxConverted.toLocaleString('en-US', { maximumFractionDigits: 4 })} {fxTo}
                </div>
              </div>
            </div>
          </div>

          <div className="td-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Cross-Asset Performance Leaderboard ({matrixRows.length})
              </h2>
              <select
                value={matrixGroup}
                onChange={(e) => setMatrixGroup(e.target.value)}
                className="px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                <option value="all">All Asset Classes</option>
                {Object.entries(MACRO_GROUP_LABEL).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="overflow-x-auto max-h-96 overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-2 px-2.5 text-left">#</th>
                    <th className="py-2 px-2.5 text-left">Symbol</th>
                    <th className="py-2 px-2.5 text-left">Asset Class</th>
                    <th className="py-2 px-2.5 text-right">Price</th>
                    <th className="py-2 px-2.5 text-right">Session Change</th>
                    <th className="py-2 px-2.5 text-right">Chart</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                  {matrixRows.map((r, i) => (
                    <tr key={`${r.sym}-${i}`} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                      <td className="py-1.5 px-2.5 font-mono text-slate-400">{i + 1}</td>
                      <td className="py-1.5 px-2.5">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">{r.sym}</div>
                        <div className="text-[11px] text-slate-500">{r.name}</div>
                      </td>
                      <td className="py-1.5 px-2.5 text-slate-600 dark:text-slate-300">{r.group}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono font-semibold">
                        {r.price.toLocaleString('en-US', { maximumFractionDigits: 4 })}{' '}
                        <span className="text-[10px] text-slate-400">{r.currency}</span>
                      </td>
                      <td
                        className={`py-1.5 px-2.5 text-right font-mono font-bold ${
                          r.chg > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : r.chg < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {r.chg > 0 ? '+' : ''}
                        {r.chg.toFixed(2)}%
                      </td>
                      <td className="py-1.5 px-2.5 text-right">
                        {onSelectSymbol && (
                          <button
                            type="button"
                            onClick={() => onSelectSymbol(r.sym, /USDT$/i.test(r.sym) ? 'bn' : 'yf')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 text-[11px] hover:border-blue-500 hover:text-blue-600 cursor-pointer"
                          >
                            <TrendingUp className="w-3 h-3" />
                            <span>Chart</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!matrixRows.length && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        Waiting for live HF FastInfo snapshot…
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* TAB 4: PIVOT POINTS & FIBONACCI LEVELS */}
      {tab === 'pivots' && (
        <section className="space-y-4">
          <div className="td-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Swing High / Low / Close Input
              </h2>
              <button
                type="button"
                onClick={loadFromActiveChart}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
              >
                Import {activeSym || 'Active'} Last Candle
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">High</label>
                <input
                  type="number"
                  step="any"
                  value={pivHigh}
                  onChange={(e) => setPivHigh(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Low</label>
                <input
                  type="number"
                  step="any"
                  value={pivLow}
                  onChange={(e) => setPivLow(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Close</label>
                <input
                  type="number"
                  step="any"
                  value={pivClose}
                  onChange={(e) => setPivClose(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Fibonacci Impulse</label>
                <select
                  value={fibTrend}
                  onChange={(e) => setFibTrend(e.target.value as 'up' | 'down')}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                >
                  <option value="up">Uptrend Pullback (Low → High)</option>
                  <option value="down">Downtrend Bounce (High → Low)</option>
                </select>
              </div>
            </div>
          </div>

          {pivotLevels && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 font-mono text-xs tabular-nums">
              <div className="td-card p-4 space-y-2">
                <h3 className="font-sans text-xs font-bold uppercase tracking-wider text-slate-500">
                  Classic Floor Pivots
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {[
                    ['R3 Resistance', pivotLevels.classic.r3, 'text-rose-600 dark:text-rose-400'],
                    ['R2 Resistance', pivotLevels.classic.r2, 'text-rose-600 dark:text-rose-400'],
                    ['R1 Resistance', pivotLevels.classic.r1, 'text-rose-500'],
                    ['Pivot Point (PP)', pivotLevels.classic.pp, 'text-blue-600 dark:text-blue-400 font-bold'],
                    ['S1 Support', pivotLevels.classic.s1, 'text-emerald-500'],
                    ['S2 Support', pivotLevels.classic.s2, 'text-emerald-600 dark:text-emerald-400'],
                    ['S3 Support', pivotLevels.classic.s3, 'text-emerald-600 dark:text-emerald-400'],
                  ].map(([lbl, val, cls]) => (
                    <div key={String(lbl)} className="py-1.5 flex justify-between">
                      <span className="text-slate-500">{lbl}</span>
                      <span className={String(cls)}>{Number(val).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="td-card p-4 space-y-2">
                <h3 className="font-sans text-xs font-bold uppercase tracking-wider text-slate-500">
                  Camarilla Intraday Levels
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {[
                    ['R4 Breakout', pivotLevels.camarilla.r4, 'text-rose-600 dark:text-rose-400 font-bold'],
                    ['R3 Reversal', pivotLevels.camarilla.r3, 'text-rose-500'],
                    ['R2', pivotLevels.camarilla.r2, 'text-slate-600 dark:text-slate-300'],
                    ['R1', pivotLevels.camarilla.r1, 'text-slate-500'],
                    ['S1', pivotLevels.camarilla.s1, 'text-slate-500'],
                    ['S2', pivotLevels.camarilla.s2, 'text-slate-600 dark:text-slate-300'],
                    ['S3 Reversal', pivotLevels.camarilla.s3, 'text-emerald-500'],
                    ['S4 Breakdown', pivotLevels.camarilla.s4, 'text-emerald-600 dark:text-emerald-400 font-bold'],
                  ].map(([lbl, val, cls]) => (
                    <div key={String(lbl)} className="py-1.5 flex justify-between">
                      <span className="text-slate-500">{lbl}</span>
                      <span className={String(cls)}>{Number(val).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="td-card p-4 space-y-2">
                <h3 className="font-sans text-xs font-bold uppercase tracking-wider text-slate-500">
                  Fibonacci Retracement &amp; Extension
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pivotLevels.fibs.map((f) => (
                    <div key={f.label} className="py-1.5 flex justify-between">
                      <span className="text-slate-500">Fib {f.label}</span>
                      <span
                        className={
                          f.ratio === 0.618 || f.ratio === 0.5
                            ? 'font-bold text-blue-600 dark:text-blue-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }
                      >
                        {f.price.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      <Suspense fallback={<div className="td-card p-6 text-xs text-slate-500 dark:text-slate-400">Loading tool module…</div>}>
        {/* TAB: NSE / CRYPTO TAX & BROKERAGE ESTIMATOR */}
        {tab === 'taxFee' && <TaxBrokerageEstimatorPanel />}

        {/* TAB 2: VISUAL BROKER MARGIN CALCULATOR */}
        {tab === 'margin' && (
          <BrokerMarginCalculator
            snapshotRows={snapshotRows}
            onOpenBrokerConfig={() => setTab('brokers')}
            onToast={onToast}
          />
        )}

        {/* TAB 5: BROKER CONFIGURATION & CUSTOM FORMULAE */}
        {tab === 'brokers' && (
          <BrokerConfigurationSection
            snapshotRows={snapshotRows}
            activeSym={activeSym}
            onToast={onToast}
          />
        )}

        {/* TAB: MONTE CARLO RISK & DRAWDOWN SIMULATOR */}
        {tab === 'monteCarlo' && (
          <MonteCarloPanel initialBacktest={mcSnapshot} onToast={onToast} />
        )}

        {/* TAB 6: STRATEGY & GRID BACKTESTER */}
        {tab === 'backtest' && (
          <StrategyBacktester
            activeSym={activeSym}
            activeSrc={activeSrc}
            activeMarket={activeMarket}
            activeTf={activeTf}
            theme={theme}
            onSelectSymbol={onSelectSymbol}
            onSimulateSymbol={onSimulateSymbol}
            onOpenMonteCarlo={(snap) => {
              setMcSnapshot(snap);
              setTab('monteCarlo');
            }}
            onToast={onToast}
          />
        )}
      </Suspense>
    </div>
  );
};
