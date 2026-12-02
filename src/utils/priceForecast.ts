import {
  AnalyzeResult,
  Candle,
  EvalResult,
  ExtraStats,
  MajorLevelAnalysisResult,
  SmcData,
} from '../types';
import { fp } from './format';
import { PaneIndicators, PriceIndicatorLines } from './indicators';
import { oddsForecast, patternCategory } from './patterns';

export type ForecastHorizon = 'short' | 'swing' | 'macro';

export interface TrajectoryStep {
  stepLabel: string;
  basePrice: number;
  bullPrice: number;
  bearPrice: number;
}

export interface ForecastFactorScore {
  id: string;
  name: string;
  signal: 'Bullish' | 'Bearish' | 'Neutral';
  score: number; // -100 .. +100
  weightPct: number;
  summary: string;
  detail: string;
}

export interface FuturePlanScenario {
  title: string;
  tag: 'Primary Plan' | 'Upside Breakout' | 'Downside Breakdown';
  bias: 'LONG' | 'SHORT' | 'WAIT';
  trigger: string;
  entryZone: string;
  stopLoss: number;
  target1: number;
  target2: number;
  rrText: string;
  probabilityPct: number;
}

export interface MarketSituationSnapshot {
  regime:
    | 'Trending Bull'
    | 'Trending Bear'
    | 'Coiled Squeeze'
    | 'Breakout Watch'
    | 'Range / Chop';
  volatilityState: string;
  ictZone: 'Deep Discount' | 'Discount' | 'Equilibrium' | 'Premium' | 'Deep Premium';
  ictRangePct: number;
  latestStructure: string;
  latestSweep: string;
  nearestBullFvgOrOb: string;
  nearestBearFvgOrOb: string;
  donchianPosPct: number;
  donchianRangeText: string;
  breakoutCandidateText: string;
  breakoutProbPct: number;
  latestCandleSignals: string[];
  vwapBiasText: string;
  flowSummaryText: string;
}

export interface QuantPriceForecast {
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  compositeScore: number; // -100 .. +100
  confidencePct: number; // 35 .. 92
  horizonLabel: string;
  horizonBars: number;
  predictedTargetPrice: number;
  predictedChangePct: number;
  expectedRangeLow: number;
  expectedRangeHigh: number;
  bullCaseTarget: number;
  bearCaseTarget: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  supportLevel: number;
  resistanceLevel: number;
  invalidationPrice: number;
  headline: string;
  summary: string;
  situation: MarketSituationSnapshot;
  factors: ForecastFactorScore[];
  plans: FuturePlanScenario[];
  catalysts: string[];
  riskFactors: string[];
  trajectory: TrajectoryStep[];
  generatedAt: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function linearRegressionStats(values: number[]): { slope: number; intercept: number; stdErr: number } {
  const n = values.length;
  if (n < 3) return { slope: 0, intercept: values[n - 1] || 0, stdErr: 0 };
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += values[i];
    sumXX += i * i;
    sumXY += i * values[i];
  }
  const den = n * sumXX - sumX * sumX;
  const slope = den !== 0 ? (n * sumXY - sumX * sumY) / den : 0;
  const intercept = (sumY - slope * sumX) / n;
  let sqErr = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * i;
    const d = values[i] - pred;
    sqErr += d * d;
  }
  const stdErr = Math.sqrt(sqErr / Math.max(1, n - 2));
  return { slope, intercept, stdErr };
}

function horizonBarsFor(tf: string, horizon: ForecastHorizon): { bars: number; label: string } {
  const baseBars = horizon === 'short' ? 8 : horizon === 'macro' ? 45 : 20;
  const lowerTf = tf.toLowerCase();
  let unitText = `${baseBars} bars`;
  const mMatch = /^(\d+)m$/.exec(lowerTf);
  const hMatch = /^(\d+)h$/.exec(lowerTf);
  if (mMatch) {
    const mins = Number(mMatch[1]) * baseBars;
    unitText = mins >= 60 ? `${baseBars} bars (~${(mins / 60).toFixed(1)}h)` : `${baseBars} bars (~${mins}m)`;
  } else if (hMatch) {
    const hrs = Number(hMatch[1]) * baseBars;
    unitText = hrs >= 24 ? `${baseBars} bars (~${(hrs / 24).toFixed(1)}d)` : `${baseBars} bars (~${hrs}h)`;
  } else if (lowerTf === '1d') {
    unitText = `${baseBars} trading days`;
  } else if (lowerTf === '1w') {
    unitText = `${baseBars} weeks`;
  }
  return { bars: baseBars, label: unitText };
}

function signalOf(score: number): 'Bullish' | 'Bearish' | 'Neutral' {
  if (score >= 15) return 'Bullish';
  if (score <= -15) return 'Bearish';
  return 'Neutral';
}

export function computeQuantPriceForecast(params: {
  symbol: string;
  tf: string;
  horizon: ForecastHorizon;
  candles: Candle[];
  res: AnalyzeResult | null;
  ev: EvalResult | null;
  ind: PaneIndicators | null;
  priceInd: PriceIndicatorLines | null;
  smc: SmcData | null;
  extraStats: ExtraStats | null;
  majorLevels: MajorLevelAnalysisResult | null;
}): QuantPriceForecast | null {
  const {
    symbol,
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
  } = params;

  const n = candles.length;
  if (n < 15) return null;

  const k = n - 1;
  const bar = candles[k];
  const spot = bar.c;
  if (!(spot > 0)) return null;

  const { bars: horizonBars, label: horizonLabel } = horizonBarsFor(tf, horizon);
  const atr = Math.max(
    spot * 0.0025,
    extraStats?.atr14 || res?.atr?.[k] || Math.abs(bar.h - bar.l) || spot * 0.01
  );

  const e20 = res?.e20?.[k] ?? spot;
  const e20Prev = res?.e20?.[Math.max(0, k - 5)] ?? e20;
  const e50 = res?.e50?.[k] ?? spot;
  const e200 = priceInd?.ema200?.[k] ?? e50;
  const rsi = res?.rsi?.[k] ?? 50;
  const adx = ind?.adx?.[k] ?? 20;
  const pdi = ind?.pdi?.[k] ?? 20;
  const mdi = ind?.mdi?.[k] ?? 20;
  const macdHist = ind?.hist?.[k] ?? 0;
  const macdHistPrev = ind?.hist?.[Math.max(0, k - 1)] ?? macdHist;
  const mfi = ind?.mfi?.[k] ?? 50;
  const cmf = ind?.cmf?.[k] ?? 0;
  const sqzOn = Boolean(ind?.sqzOn?.[k]);
  const sqzVal = ind?.sqzVal?.[k] ?? 0;
  const superDir = priceInd?.superDir?.[k] ?? 0;
  const psarDir = priceInd?.psarDir?.[k] ?? 0;
  const vwap = priceInd?.vwap?.[k] ?? spot;
  const cloudTop =
    priceInd?.spanA?.[k] != null && priceInd?.spanB?.[k] != null
      ? Math.max(priceInd.spanA[k], priceInd.spanB[k])
      : spot;
  const cloudBot =
    priceInd?.spanA?.[k] != null && priceInd?.spanB?.[k] != null
      ? Math.min(priceInd.spanA[k], priceInd.spanB[k])
      : spot;

  // --------------------------------------------------------------------------
  // 1. Volatility & Liquidity Sweep Factor (-100..+100)
  // --------------------------------------------------------------------------
  let sweepScore = 0;
  const recentSweeps = (smc?.sweeps || []).filter((s) => k - s.i <= 14);
  const lastSweep = recentSweeps.length ? recentSweeps[recentSweeps.length - 1] : null;
  if (lastSweep) {
    // Low sweep (sell-side liquidity grab + close back above) is bullish; high sweep is bearish
    const ageDecay = 1 - (k - lastSweep.i) / 20;
    sweepScore += (lastSweep.type === 'low' ? 68 : -68) * clamp(ageDecay, 0.45, 1);
  }
  // Also inspect current/previous bar wick liquidity sweeps vs prior 12-bar range
  const prevWindow = candles.slice(Math.max(0, k - 14), k);
  let sweepText = lastSweep
    ? `${lastSweep.type === 'low' ? 'Sell-side SSL' : 'Buy-side BSL'} sweep @ ${fp(lastSweep.p)} (${k - lastSweep.i}b ago)`
    : 'No active swing sweep in last 14 bars';
  if (prevWindow.length >= 6) {
    const winHi = Math.max(...prevWindow.map((x) => x.h));
    const winLo = Math.min(...prevWindow.map((x) => x.l));
    if (bar.l < winLo && bar.c > winLo) {
      sweepScore += 35;
      sweepText = `Fresh Bullish Stop-Hunt below ${fp(winLo)} with reclaim`;
    } else if (bar.h > winHi && bar.c < winHi) {
      sweepScore -= 35;
      sweepText = `Fresh Bearish Stop-Hunt above ${fp(winHi)} with rejection`;
    }
  }
  const bbPctl = extraStats?.pctl ?? 50;
  const volRegimeLabel =
    majorLevels?.volatilityRegime ||
    (sqzOn || bbPctl <= 25 ? 'Compressed (Squeeze)' : bbPctl >= 75 ? 'Expanding (High Vol)' : 'Normal');
  if (sqzOn || bbPctl <= 25) {
    // Squeeze energy amplifies whichever direction sqzVal leans
    sweepScore += sqzVal >= 0 ? 14 : -14;
  }
  sweepScore = clamp(Math.round(sweepScore), -100, 100);

  // --------------------------------------------------------------------------
  // 2. SMC / ICT Structure Factor (-100..+100)
  // --------------------------------------------------------------------------
  let smcScore = 0;
  const ictPos = smc ? smc.pos : 0.5;
  const ictPct = Math.round(clamp(ictPos, 0, 1) * 100);
  const ictZone: MarketSituationSnapshot['ictZone'] =
    ictPct <= 22
      ? 'Deep Discount'
      : ictPct <= 42
        ? 'Discount'
        : ictPct < 58
          ? 'Equilibrium'
          : ictPct < 78
            ? 'Premium'
            : 'Deep Premium';

  const recentBrk = (smc?.brk || []).filter((b) => k - b.i <= 24).pop() || null;
  if (smc) {
    smcScore += smc.trend > 0 ? 40 : smc.trend < 0 ? -40 : 0;
    if (recentBrk) {
      smcScore += (recentBrk.dir > 0 ? 1 : -1) * (recentBrk.kind === 'CHoCH' ? 36 : 26);
    }
    // ICT Discount favors longs, Premium favors shorts unless strong BOS momentum
    if (ictPos <= 0.35) smcScore += 22;
    else if (ictPos >= 0.72) smcScore -= 22;
  }

  const bullZones = [
    ...(smc?.ob || [])
      .filter((o) => o.type === 'bull' && o.top <= spot * 1.01)
      .map((o) => ({ kind: 'Bull OB', lo: o.bot, hi: o.top })),
    ...(smc?.fvg || [])
      .filter((f) => f.type === 'bull' && f.top <= spot * 1.01)
      .map((f) => ({ kind: 'Bull FVG', lo: f.bot, hi: f.top })),
  ].sort((a, b) => b.hi - a.hi);

  const bearZones = [
    ...(smc?.ob || [])
      .filter((o) => o.type === 'bear' && o.bot >= spot * 0.99)
      .map((o) => ({ kind: 'Bear OB', lo: o.bot, hi: o.top })),
    ...(smc?.fvg || [])
      .filter((f) => f.type === 'bear' && f.bot >= spot * 0.99)
      .map((f) => ({ kind: 'Bear FVG', lo: f.bot, hi: f.top })),
  ].sort((a, b) => a.lo - b.lo);

  const nearBullZone = bullZones[0];
  const nearBearZone = bearZones[0];
  if (nearBullZone && spot - nearBullZone.hi <= atr * 1.1) smcScore += 18;
  if (nearBearZone && nearBearZone.lo - spot <= atr * 1.1) smcScore -= 18;
  smcScore = clamp(Math.round(smcScore), -100, 100);

  // --------------------------------------------------------------------------
  // 3. Support & Resistance + Volume Profile + Floor Pivots (-100..+100)
  // --------------------------------------------------------------------------
  const swingHighs = (res?.swings || [])
    .filter((s) => s.type === 'H' && s.p > spot * 1.0005)
    .map((s) => s.p);
  const swingLows = (res?.swings || [])
    .filter((s) => s.type === 'L' && s.p < spot * 0.9995)
    .map((s) => s.p);

  const pivotBelow = priceInd?.pivots
    ? [priceInd.pivots.p, priceInd.pivots.s1, priceInd.pivots.s2].filter((p) => p < spot * 0.999)
    : [];
  const pivotAbove = priceInd?.pivots
    ? [priceInd.pivots.p, priceInd.pivots.r1, priceInd.pivots.r2].filter((p) => p > spot * 1.001)
    : [];

  const majorBelow = (majorLevels?.levels || [])
    .filter((l) => l.side === 'sup' && l.price < spot)
    .map((l) => l.price);
  const majorAbove = (majorLevels?.levels || [])
    .filter((l) => l.side === 'res' && l.price > spot)
    .map((l) => l.price);

  const belowLevels = [
    ...(extraStats?.below || []).map((x) => x.p),
    ...majorBelow,
    ...swingLows,
    ...pivotBelow,
    ...(extraStats?.val && extraStats.val < spot ? [extraStats.val] : []),
  ]
    .filter((p) => Number.isFinite(p) && p > 0 && p < spot)
    .sort((a, b) => b - a);

  const aboveLevels = [
    ...(extraStats?.above || []).map((x) => x.p),
    ...majorAbove,
    ...swingHighs,
    ...pivotAbove,
    ...(extraStats?.vah && extraStats.vah > spot ? [extraStats.vah] : []),
  ]
    .filter((p) => Number.isFinite(p) && p > spot)
    .sort((a, b) => a - b);

  const supportLevel = belowLevels[0] ?? Math.max(0.0001, spot - atr * 1.6);
  const resistanceLevel = aboveLevels[0] ?? spot + atr * 1.6;
  const distSupAtr = (spot - supportLevel) / atr;
  const distResAtr = (resistanceLevel - spot) / atr;

  let srScore = 0;
  // Tight cushion directly above support gives asymmetric upside room vs tight resistance cap
  if (distResAtr > distSupAtr * 1.25 && distSupAtr <= 1.5) srScore += 42;
  else if (distSupAtr > distResAtr * 1.25 && distResAtr <= 1.5) srScore -= 42;
  if (extraStats?.pocP) {
    if (spot > extraStats.vah) srScore += 28;
    else if (spot < extraStats.val) srScore -= 28;
    else srScore += spot >= extraStats.pocP ? 10 : -10;
  }
  srScore = clamp(Math.round(srScore), -100, 100);

  // --------------------------------------------------------------------------
  // 4. Range, Donchian Channel & Compression Regime (-100..+100)
  // --------------------------------------------------------------------------
  const dcHi = priceInd?.dcHi?.[k] ?? Math.max(...candles.slice(-20).map((b) => b.h));
  const dcLo = priceInd?.dcLo?.[k] ?? Math.min(...candles.slice(-20).map((b) => b.l));
  const dcSpan = Math.max(1e-9, dcHi - dcLo);
  const donchianPosPct = Math.round(clamp((spot - dcLo) / dcSpan, 0, 1) * 100);

  let rangeScore = 0;
  if (adx >= 24) {
    rangeScore += pdi >= mdi ? 55 : -55;
  } else {
    // Low ADX range-bound: lean toward mean reversion when near range extremes
    if (donchianPosPct <= 20) rangeScore += 32;
    else if (donchianPosPct >= 80) rangeScore -= 32;
  }
  if (sqzOn) {
    rangeScore += sqzVal >= 0 ? 22 : -22;
  }
  rangeScore = clamp(Math.round(rangeScore), -100, 100);

  // --------------------------------------------------------------------------
  // 5. Level Breakout Probability & Volume Confirmation (-100..+100)
  // --------------------------------------------------------------------------
  const volSlice = candles.slice(-20);
  const avgVol = volSlice.reduce((s, b) => s + (b.v || 0), 0) / Math.max(1, volSlice.length);
  const recentVol = candles.slice(-4).reduce((s, b) => s + (b.v || 0), 0) / Math.max(1, Math.min(4, n));
  const volRatio = avgVol > 0 ? recentVol / avgVol : 1;

  const topCand = majorLevels?.topBreakoutCandidate || null;
  let breakoutScore = 0;
  let breakoutProbPct = 50;
  let breakoutText = 'Balanced inside active range';

  if (topCand) {
    breakoutProbPct = topCand.breakoutProbPct;
    const dir = topCand.side === 'res' ? 1 : -1;
    const proximityBoost = clamp(1.3 - Math.abs(topCand.distAtr) * 0.25, 0.35, 1.25);
    breakoutScore += dir * ((topCand.breakoutProbPct - 45) * 1.45) * proximityBoost;
    breakoutText = `${topCand.side === 'res' ? 'Res' : 'Sup'} @ ${fp(topCand.price)} (${topCand.breakoutProbPct}% break prob · ${topCand.liqState.replace('_', ' ')})`;
  } else if (donchianPosPct >= 86 && volRatio >= 1.1) {
    breakoutProbPct = Math.min(82, Math.round(55 + (volRatio - 1) * 28));
    breakoutScore += 55;
    breakoutText = `Testing upper 20-bar range ${fp(dcHi)} on ${volRatio.toFixed(2)}x vol`;
  } else if (donchianPosPct <= 14 && volRatio >= 1.1) {
    breakoutProbPct = Math.min(82, Math.round(55 + (volRatio - 1) * 28));
    breakoutScore -= 55;
    breakoutText = `Testing lower 20-bar range ${fp(dcLo)} on ${volRatio.toFixed(2)}x vol`;
  }
  breakoutScore = clamp(Math.round(breakoutScore), -100, 100);

  // --------------------------------------------------------------------------
  // 6. Candlestick & Chart Pattern Confluence (-100..+100)
  // --------------------------------------------------------------------------
  const recentPats = (res?.patterns || [])
    .filter((p) => k - p.i <= 8)
    .sort((a, b) => b.i - a.i || b.score - a.score);
  const recentCandlesPats = recentPats.filter((p) => patternCategory(p) === 'candlestick');
  const latestCandleSignals = recentPats
    .slice(0, 3)
    .map((p) => `${p.name} (${p.dir > 0 ? 'Bull' : p.dir < 0 ? 'Bear' : 'Neu'} ${p.score})`);

  let patternScore = 0;
  if (ev) {
    patternScore += clamp((ev.bu - ev.be) * 1.25, -65, 65);
  }
  if (recentCandlesPats.length) {
    const p = recentCandlesPats[0];
    patternScore += p.dir * Math.round((p.score / 100) * 35);
  }
  // Wick rejection analysis on last bar
  const barRange = Math.max(1e-9, bar.h - bar.l);
  const lowerWickPct = (Math.min(bar.o, bar.c) - bar.l) / barRange;
  const upperWickPct = (bar.h - Math.max(bar.o, bar.c)) / barRange;
  if (lowerWickPct > 0.55) patternScore += 14;
  if (upperWickPct > 0.55) patternScore -= 14;
  patternScore = clamp(Math.round(patternScore), -100, 100);

  // --------------------------------------------------------------------------
  // 7. Multi-MA, SuperTrend, PSAR & Ichimoku Cloud Trend (-100..+100)
  // --------------------------------------------------------------------------
  let trendScore = 0;
  if (spot > e20 && e20 > e50) trendScore += 36;
  else if (spot < e20 && e20 < e50) trendScore -= 36;
  else if (spot > e20) trendScore += 14;
  else if (spot < e20) trendScore -= 14;

  if (spot > e200) trendScore += 18;
  else if (spot < e200) trendScore -= 18;

  if (superDir > 0) trendScore += 20;
  else if (superDir < 0) trendScore -= 20;

  if (psarDir > 0) trendScore += 10;
  else if (psarDir < 0) trendScore -= 10;

  if (spot > cloudTop) trendScore += 16;
  else if (spot < cloudBot) trendScore -= 16;

  trendScore = clamp(Math.round(trendScore), -100, 100);

  // --------------------------------------------------------------------------
  // 8. Linear Regression Slope & Mean Stretch (-100..+100)
  // --------------------------------------------------------------------------
  const lookback = Math.min(n, horizon === 'short' ? 18 : horizon === 'macro' ? 40 : 26);
  const closes = candles.slice(-lookback).map((b) => b.c);
  const reg = linearRegressionStats(closes);
  const regEndPrice = reg.intercept + reg.slope * (closes.length - 1);
  const regSlopeAtr = reg.slope / Math.max(1e-9, atr);
  const zStretch = reg.stdErr > 0 ? (spot - regEndPrice) / reg.stdErr : 0;
  let regScore = clamp(regSlopeAtr * 210, -85, 85);
  if (Math.abs(zStretch) > 1.8) {
    regScore -= Math.sign(zStretch) * clamp((Math.abs(zStretch) - 1.8) * 35, 0, 45);
  }
  regScore = clamp(Math.round(regScore), -100, 100);

  // --------------------------------------------------------------------------
  // 9. Momentum & Money Flow (RSI, MACD Hist, MFI, CMF, VWAP) (-100..+100)
  // --------------------------------------------------------------------------
  let flowScore = 0;
  if (rsi >= 54 && rsi <= 68) flowScore += 24;
  else if (rsi > 68 && rsi <= 76) flowScore += 10;
  else if (rsi > 76) flowScore -= 22;
  else if (rsi <= 46 && rsi >= 32) flowScore -= 24;
  else if (rsi < 32 && rsi >= 24) flowScore -= 10;
  else if (rsi < 24) flowScore += 22;

  if (macdHist > 0 && macdHist >= macdHistPrev) flowScore += 24;
  else if (macdHist > 0) flowScore += 10;
  else if (macdHist < 0 && macdHist <= macdHistPrev) flowScore -= 24;
  else if (macdHist < 0) flowScore -= 10;

  flowScore += spot >= vwap ? 18 : -18;
  flowScore += clamp(cmf * 110, -22, 22);
  if (mfi > 62) flowScore += 12;
  else if (mfi < 38) flowScore -= 12;
  flowScore = clamp(Math.round(flowScore), -100, 100);

  // --------------------------------------------------------------------------
  // 10. Historical Conditional Odds & Volume Surge (-100..+100)
  // --------------------------------------------------------------------------
  const recentDir = spot >= candles[Math.max(0, k - 4)].c ? 1 : -1;
  let oddsScore = clamp(recentDir * (volRatio - 0.9) * 42, -40, 40);
  const odds = oddsForecast(candles, res);
  if (odds && odds.n >= 5) {
    oddsScore += clamp((odds.up - 0.5) * 140, -60, 60);
  }
  oddsScore = clamp(Math.round(oddsScore), -100, 100);

  // --------------------------------------------------------------------------
  // Weighted Composite Score (10 Factors)
  // --------------------------------------------------------------------------
  const weights = {
    sweep: 0.12,
    smc: 0.13,
    sr: 0.10,
    range: 0.08,
    breakout: 0.11,
    pattern: 0.10,
    trend: 0.14,
    reg: 0.08,
    flow: 0.08,
    odds: 0.06,
  };

  const compositeScore = clamp(
    Math.round(
      sweepScore * weights.sweep +
        smcScore * weights.smc +
        srScore * weights.sr +
        rangeScore * weights.range +
        breakoutScore * weights.breakout +
        patternScore * weights.pattern +
        trendScore * weights.trend +
        regScore * weights.reg +
        flowScore * weights.flow +
        oddsScore * weights.odds
    ),
    -100,
    100
  );

  const bias: QuantPriceForecast['bias'] =
    compositeScore >= 14 ? 'BULLISH' : compositeScore <= -14 ? 'BEARISH' : 'NEUTRAL';

  const allScores = [
    sweepScore,
    smcScore,
    srScore,
    rangeScore,
    breakoutScore,
    patternScore,
    trendScore,
    regScore,
    flowScore,
    oddsScore,
  ];
  const alignedCount = allScores.filter((s) =>
    bias === 'BULLISH' ? s >= 12 : bias === 'BEARISH' ? s <= -12 : Math.abs(s) <= 22
  ).length;
  const squeezeBonus = sqzOn || bbPctl <= 25 ? 4 : 0;
  const confidencePct = clamp(
    Math.round(40 + Math.abs(compositeScore) * 0.34 + alignedCount * 2.4 + squeezeBonus),
    36,
    92
  );

  // Regime classification
  const regime: MarketSituationSnapshot['regime'] =
    sqzOn || bbPctl <= 22
      ? 'Coiled Squeeze'
      : topCand && Math.abs(topCand.distAtr) <= 1.1 && topCand.breakoutProbPct >= 58
        ? 'Breakout Watch'
        : adx >= 23 && trendScore >= 25
          ? 'Trending Bull'
          : adx >= 23 && trendScore <= -25
            ? 'Trending Bear'
            : 'Range / Chop';

  // Target Projections
  const sqrtBars = Math.sqrt(horizonBars);
  const squeezeMult = sqzOn || bbPctl <= 25 ? 1.12 : 1;
  const volEnvelope =
    atr * sqrtBars * (horizon === 'short' ? 0.68 : horizon === 'macro' ? 0.78 : 0.72) * squeezeMult;
  const driftStrength = clamp(compositeScore / 100, -0.95, 0.95);
  let baseDelta = driftStrength * volEnvelope * 1.18;

  const regDelta =
    reg.slope * horizonBars * (horizon === 'short' ? 0.62 : horizon === 'macro' ? 0.32 : 0.48);
  baseDelta = baseDelta * 0.74 + clamp(regDelta, -volEnvelope * 1.15, volEnvelope * 1.15) * 0.26;

  if (odds && odds.n >= 8) {
    const oddsDelta = spot * odds.med * (horizonBars / 5) * 0.55;
    baseDelta = baseDelta * 0.82 + clamp(oddsDelta, -volEnvelope, volEnvelope) * 0.18;
  }

  if (bias === 'BULLISH' && baseDelta < atr * 0.3) baseDelta = atr * 0.38;
  if (bias === 'BEARISH' && baseDelta > -atr * 0.3) baseDelta = -atr * 0.38;

  const predictedTargetPrice = Math.max(0.00001, spot + baseDelta);
  const predictedChangePct = Number((((predictedTargetPrice - spot) / spot) * 100).toFixed(2));

  const spread = Math.max(atr * 0.95, volEnvelope * 0.92);
  const bullCaseTarget = Math.max(
    predictedTargetPrice + atr * 0.4,
    spot + Math.max(0, baseDelta) + spread * 0.85
  );
  const bearCaseTarget = Math.max(
    0.00001,
    Math.min(predictedTargetPrice - atr * 0.4, spot + Math.min(0, baseDelta) - spread * 0.85)
  );
  const expectedRangeLow = Math.max(0.00001, predictedTargetPrice - volEnvelope * 0.52);
  const expectedRangeHigh = predictedTargetPrice + volEnvelope * 0.52;

  let entryZoneLow: number;
  let entryZoneHigh: number;
  let invalidationPrice: number;
  if (bias === 'BULLISH') {
    const anchor = nearBullZone ? nearBullZone.hi : spot > e20 && spot - e20 < atr * 1.6 ? e20 : spot - atr * 0.35;
    entryZoneLow = Math.max(0.00001, Math.min(anchor, spot) - atr * 0.25);
    entryZoneHigh = Math.max(entryZoneLow, spot + atr * 0.15);
    invalidationPrice = Math.max(0.00001, Math.min(supportLevel - atr * 0.45, spot - atr * 1.8));
  } else if (bias === 'BEARISH') {
    const anchor = nearBearZone ? nearBearZone.lo : spot < e20 && e20 - spot < atr * 1.6 ? e20 : spot + atr * 0.35;
    entryZoneLow = Math.max(0.00001, spot - atr * 0.15);
    entryZoneHigh = Math.max(entryZoneLow, Math.max(anchor, spot) + atr * 0.25);
    invalidationPrice = Math.max(resistanceLevel + atr * 0.45, spot + atr * 1.8);
  } else {
    entryZoneLow = Math.max(0.00001, supportLevel);
    entryZoneHigh = Math.max(entryZoneLow, supportLevel + atr * 0.45);
    invalidationPrice = Math.max(0.00001, supportLevel - atr * 0.65);
  }

  // 5-Step Trajectory Fan
  const trajectory: TrajectoryStep[] = [];
  for (let s = 1; s <= 5; s++) {
    const frac = s / 5;
    const stepBar = Math.round(horizonBars * frac);
    const curveFrac = Math.pow(frac, 0.88);
    const diffFrac = Math.sqrt(frac);
    const baseP = Math.max(0.00001, spot + (predictedTargetPrice - spot) * curveFrac);
    const bullP = Math.max(baseP, spot + (bullCaseTarget - spot) * diffFrac);
    const bearP = Math.max(0.00001, Math.min(baseP, spot + (bearCaseTarget - spot) * diffFrac));
    trajectory.push({
      stepLabel: `+${stepBar}b`,
      basePrice: baseP,
      bullPrice: bullP,
      bearPrice: bearP,
    });
  }

  // 10 Detailed Factor Cards
  const factors: ForecastFactorScore[] = [
    {
      id: 'sweep',
      name: 'Volatility & Sweep',
      signal: signalOf(sweepScore),
      score: sweepScore,
      weightPct: 12,
      summary: lastSweep ? `${lastSweep.type === 'low' ? 'Bull Sweep' : 'Bear Sweep'}` : volRegimeLabel,
      detail: `${sweepText} · Regime: ${volRegimeLabel} (BB ${bbPctl}th pctl)`,
    },
    {
      id: 'smc',
      name: 'SMC / ICT',
      signal: signalOf(smcScore),
      score: smcScore,
      weightPct: 13,
      summary: `${ictZone} (${ictPct}%)`,
      detail: `${recentBrk ? `${recentBrk.kind} ${recentBrk.dir > 0 ? 'Bull' : 'Bear'} · ` : ''}${ictZone} · ${nearBullZone ? `${nearBullZone.kind} ${fp(nearBullZone.hi)}` : nearBearZone ? `${nearBearZone.kind} ${fp(nearBearZone.lo)}` : 'Balanced OB/FVG'}`,
    },
    {
      id: 'sr',
      name: 'Support / Resist',
      signal: signalOf(srScore),
      score: srScore,
      weightPct: 10,
      summary: `S ${fp(supportLevel)} · R ${fp(resistanceLevel)}`,
      detail: `Support ${fp(supportLevel)} (${distSupAtr.toFixed(1)} ATR) · Resist ${fp(resistanceLevel)} (${distResAtr.toFixed(1)} ATR)${extraStats?.pocP ? ` · POC ${fp(extraStats.pocP)}` : ''}`,
    },
    {
      id: 'range',
      name: 'Range & ADX',
      signal: signalOf(rangeScore),
      score: rangeScore,
      weightPct: 8,
      summary: `${donchianPosPct}% Range · ADX ${adx.toFixed(0)}`,
      detail: `Donchian 20-bar ${fp(dcLo)}–${fp(dcHi)} (${donchianPosPct}%) · ADX ${adx.toFixed(1)} · ${sqzOn ? 'Squeeze ON' : 'No Squeeze'}`,
    },
    {
      id: 'breakout',
      name: 'Level Breakout',
      signal: signalOf(breakoutScore),
      score: breakoutScore,
      weightPct: 11,
      summary: `${breakoutProbPct}% Prob`,
      detail: `${breakoutText} · Vol ${volRatio.toFixed(2)}x`,
    },
    {
      id: 'pattern',
      name: 'Candlestick & Pat',
      signal: signalOf(patternScore),
      score: patternScore,
      weightPct: 10,
      summary: latestCandleSignals[0] ? latestCandleSignals[0].split(' (')[0] : 'Neutral Bars',
      detail: latestCandleSignals.length
        ? `${latestCandleSignals.join(' · ')} · Eval ${ev ? `${ev.bu}/${ev.be}` : '—'}`
        : `No strong pattern in last 8 bars · Lower wick ${(lowerWickPct * 100).toFixed(0)}%`,
    },
    {
      id: 'trend',
      name: 'MA / SuperTrend',
      signal: signalOf(trendScore),
      score: trendScore,
      weightPct: 14,
      summary: `${superDir > 0 ? 'ST Bull' : 'ST Bear'} · EMA20/50`,
      detail: `EMA20 ${fp(e20)} / EMA50 ${fp(e50)} / EMA200 ${fp(e200)} · SuperTrend ${superDir > 0 ? 'Bull' : 'Bear'} · Cloud ${spot > cloudTop ? 'Above' : spot < cloudBot ? 'Below' : 'Inside'}`,
    },
    {
      id: 'reg',
      name: 'Reg Slope & Z',
      signal: signalOf(regScore),
      score: regScore,
      weightPct: 8,
      summary: `Z ${zStretch >= 0 ? '+' : ''}${zStretch.toFixed(1)}σ`,
      detail: `${lookback}-bar slope ${regSlopeAtr >= 0 ? '+' : ''}${(regSlopeAtr * 100).toFixed(1)}% ATR/bar (Z ${zStretch >= 0 ? '+' : ''}${zStretch.toFixed(1)})`,
    },
    {
      id: 'flow',
      name: 'VWAP & Flow',
      signal: signalOf(flowScore),
      score: flowScore,
      weightPct: 8,
      summary: `RSI ${rsi.toFixed(0)} · ${spot >= vwap ? '>VWAP' : '<VWAP'}`,
      detail: `RSI ${rsi.toFixed(1)} · MFI ${mfi.toFixed(0)} · CMF ${cmf >= 0 ? '+' : ''}${cmf.toFixed(2)} · VWAP ${fp(vwap)}`,
    },
    {
      id: 'odds',
      name: 'Hist Odds & Vol',
      signal: signalOf(oddsScore),
      score: oddsScore,
      weightPct: 6,
      summary: odds && odds.n >= 5 ? `${(odds.up * 100).toFixed(0)}% Up (n=${odds.n})` : `Vol ${volRatio.toFixed(2)}x`,
      detail:
        odds && odds.n >= 5
          ? `Analog win ${(odds.up * 100).toFixed(0)}% (med ${(odds.med * 100).toFixed(2)}%, n=${odds.n}) · Vol ${volRatio.toFixed(2)}x`
          : `Recent volume ${volRatio.toFixed(2)}x 20-bar average`,
    },
  ];

  // --------------------------------------------------------------------------
  // Actionable Future Planning Playbook (3 Scenarios)
  // --------------------------------------------------------------------------
  const primaryBias: 'LONG' | 'SHORT' | 'WAIT' =
    bias === 'BULLISH' ? 'LONG' : bias === 'BEARISH' ? 'SHORT' : 'WAIT';

  const primaryStop =
    primaryBias === 'SHORT'
      ? Math.max(resistanceLevel + atr * 0.4, spot + atr * 1.5)
      : Math.max(0.00001, Math.min(supportLevel - atr * 0.4, spot - atr * 1.5));
  const primaryT1 =
    primaryBias === 'SHORT'
      ? Math.max(0.00001, Math.min(supportLevel, predictedTargetPrice))
      : Math.max(resistanceLevel, predictedTargetPrice);
  const primaryT2 =
    primaryBias === 'SHORT'
      ? Math.max(0.00001, bearCaseTarget)
      : bullCaseTarget;
  const primaryRisk = Math.max(1e-9, Math.abs(spot - primaryStop));
  const primaryReward = Math.abs(primaryT1 - spot);

  const brkUpStop = Math.max(0.00001, resistanceLevel - atr * 0.9);
  const brkUpT1 = resistanceLevel + atr * 1.6;
  const brkUpT2 = Math.max(bullCaseTarget, resistanceLevel + atr * 2.8);
  const brkUpRR = Math.abs(brkUpT1 - resistanceLevel) / Math.max(1e-9, Math.abs(resistanceLevel - brkUpStop));

  const brkDnStop = supportLevel + atr * 0.9;
  const brkDnT1 = Math.max(0.00001, supportLevel - atr * 1.6);
  const brkDnT2 = Math.max(0.00001, Math.min(bearCaseTarget, supportLevel - atr * 2.8));
  const brkDnRR = Math.abs(supportLevel - brkDnT1) / Math.max(1e-9, Math.abs(brkDnStop - supportLevel));

  const plans: FuturePlanScenario[] = [
    {
      title:
        primaryBias === 'LONG'
          ? 'Trend / Pullback Long'
          : primaryBias === 'SHORT'
            ? 'Supply / Trend Short'
            : 'Range Fade / Hold Support',
      tag: 'Primary Plan',
      bias: primaryBias,
      trigger:
        primaryBias === 'LONG'
          ? `Hold above ${fp(supportLevel)} or retest ${fp(entryZoneLow)}–${fp(entryZoneHigh)}`
          : primaryBias === 'SHORT'
            ? `Reject below ${fp(resistanceLevel)} or bounce into ${fp(entryZoneLow)}–${fp(entryZoneHigh)}`
            : `Trade edges ${fp(supportLevel)} (buy) / ${fp(resistanceLevel)} (fade) until breakout`,
      entryZone: `${fp(entryZoneLow)} – ${fp(entryZoneHigh)}`,
      stopLoss: primaryStop,
      target1: primaryT1,
      target2: primaryT2,
      rrText: `1 : ${(primaryReward / primaryRisk).toFixed(1)}`,
      probabilityPct: confidencePct,
    },
    {
      title: 'Resistance Breakout Continuation',
      tag: 'Upside Breakout',
      bias: 'LONG',
      trigger: `Close & hold above ${fp(resistanceLevel)} with >=1.2x volume expansion`,
      entryZone: `${fp(resistanceLevel)} – ${fp(resistanceLevel + atr * 0.35)}`,
      stopLoss: brkUpStop,
      target1: brkUpT1,
      target2: brkUpT2,
      rrText: `1 : ${brkUpRR.toFixed(1)}`,
      probabilityPct: clamp(
        bias === 'BULLISH' ? Math.max(breakoutProbPct, confidencePct - 4) : Math.min(52, 100 - confidencePct),
        22,
        84
      ),
    },
    {
      title: 'Support Breakdown Continuation',
      tag: 'Downside Breakdown',
      bias: 'SHORT',
      trigger: `Decisive close below ${fp(supportLevel)} / invalidation ${fp(invalidationPrice)}`,
      entryZone: `${fp(Math.max(0.00001, supportLevel - atr * 0.35))} – ${fp(supportLevel)}`,
      stopLoss: brkDnStop,
      target1: brkDnT1,
      target2: brkDnT2,
      rrText: `1 : ${brkDnRR.toFixed(1)}`,
      probabilityPct: clamp(
        bias === 'BEARISH' ? Math.max(breakoutProbPct, confidencePct - 4) : Math.min(52, 100 - confidencePct),
        22,
        84
      ),
    },
  ];

  const catalysts: string[] = [
    `Volatility & Liquidity: ${sweepText}; BB squeeze percentile is ${bbPctl}th (${volRegimeLabel}).`,
    `SMC / ICT Map: Price sits in ${ictZone} (${ictPct}%)${nearBullZone ? ` above ${nearBullZone.kind} (${fp(nearBullZone.lo)}–${fp(nearBullZone.hi)})` : ''}${nearBearZone ? `, below ${nearBearZone.kind} (${fp(nearBearZone.lo)}–${fp(nearBearZone.hi)})` : ''}.`,
    latestCandleSignals.length
      ? `Patterns & Flow: ${latestCandleSignals[0]} with ${spot >= vwap ? 'above-VWAP' : 'below-VWAP'} positioning and ${volRatio.toFixed(2)}x volume.`
      : `Trend & Flow: SuperTrend ${superDir > 0 ? 'Bullish' : 'Bearish'}, RSI ${rsi.toFixed(1)}, MACD Hist ${macdHist >= 0 ? '+' : ''}${fp(Math.abs(macdHist))}.`,
  ];

  const riskFactors: string[] = [
    bias === 'BULLISH'
      ? `Break below ${fp(invalidationPrice)} sweeps sell-side liquidity and flips scenario to Breakdown Short.`
      : bias === 'BEARISH'
        ? `Strong reclaim above ${fp(invalidationPrice)} traps shorts and triggers Squeeze Breakout toward ${fp(bullCaseTarget)}.`
        : `False breakout wicks outside ${fp(dcLo)}–${fp(dcHi)} can trigger stop runs in Low-ADX chop (${adx.toFixed(1)}).`,
    Math.abs(zStretch) > 1.7
      ? `Price is stretched (${zStretch.toFixed(1)}σ from regression line), raising snapback risk before next leg.`
      : `ATR(14) dispersion (${fp(atr)} / bar) projects normal band ${fp(expectedRangeLow)}–${fp(expectedRangeHigh)} over ${horizonLabel}.`,
  ];

  const headline = `${symbol} · ${regime} · ${bias === 'BULLISH' ? 'Upside Bias' : bias === 'BEARISH' ? 'Downside Bias' : 'Range Neutral'} → ${fp(predictedTargetPrice)} (${predictedChangePct >= 0 ? '+' : ''}${predictedChangePct.toFixed(2)}%)`;

  const summary = `10-factor consensus scores ${symbol} at ${compositeScore >= 0 ? '+' : ''}${compositeScore}/100 (${alignedCount}/10 factors aligned). Market is in ${regime} inside ${ictZone} (${ictPct}% ICT range) with Support at ${fp(supportLevel)}, Resistance at ${fp(resistanceLevel)}, and Base Target ${fp(predictedTargetPrice)} over ${horizonLabel}.`;

  return {
    bias,
    compositeScore,
    confidencePct,
    horizonLabel,
    horizonBars,
    predictedTargetPrice,
    predictedChangePct,
    expectedRangeLow,
    expectedRangeHigh,
    bullCaseTarget,
    bearCaseTarget,
    entryZoneLow,
    entryZoneHigh,
    supportLevel,
    resistanceLevel,
    invalidationPrice,
    headline,
    summary,
    situation: {
      regime,
      volatilityState: `${volRegimeLabel} · ATR ${fp(atr)} (${((atr / spot) * 100).toFixed(2)}%) · BB ${bbPctl}th`,
      ictZone,
      ictRangePct: ictPct,
      latestStructure: recentBrk
        ? `${recentBrk.kind} ${recentBrk.dir > 0 ? 'Bullish' : 'Bearish'} @ ${fp(recentBrk.p)} (${k - recentBrk.i}b ago)`
        : smc
          ? `${smc.trend > 0 ? 'Bullish HH/HL' : smc.trend < 0 ? 'Bearish LH/LL' : 'Balanced Structure'}`
          : 'Structure neutral',
      latestSweep: sweepText,
      nearestBullFvgOrOb: nearBullZone ? `${nearBullZone.kind}: ${fp(nearBullZone.lo)}–${fp(nearBullZone.hi)}` : `Support @ ${fp(supportLevel)}`,
      nearestBearFvgOrOb: nearBearZone ? `${nearBearZone.kind}: ${fp(nearBearZone.lo)}–${fp(nearBearZone.hi)}` : `Resist @ ${fp(resistanceLevel)}`,
      donchianPosPct,
      donchianRangeText: `${fp(dcLo)} – ${fp(dcHi)}`,
      breakoutCandidateText: breakoutText,
      breakoutProbPct,
      latestCandleSignals,
      vwapBiasText: `${spot >= vwap ? 'Above' : 'Below'} VWAP (${fp(vwap)}) · SuperTrend ${superDir > 0 ? 'Bull' : 'Bear'}`,
      flowSummaryText: `RSI ${rsi.toFixed(1)} · MFI ${mfi.toFixed(0)} · ADX ${adx.toFixed(1)} · Vol ${volRatio.toFixed(2)}x`,
    },
    factors,
    plans,
    catalysts,
    riskFactors,
    trajectory,
    generatedAt: bar.t || Date.now(),
  };
}
