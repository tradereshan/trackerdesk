import type { Candle } from '../types';
import { atrArr } from './indicators';

export type EarlyPhase = 'COILING' | 'PRESSING' | 'IGNITING';
export type EarlyDirection = 'LONG' | 'SHORT';

export interface EarlyBreakoutSignal {
  id: string;
  symbol: string;
  label: string;
  tf: string;
  direction: EarlyDirection;
  phase: EarlyPhase;
  ignitionScore: number; // 0 .. 100
  currentPrice: number;
  triggerPrice: number;
  invalidationPrice: number;
  targetPrice: number;
  distancePct: number; // signed % from trigger (+ = already crossed trigger)
  absDistancePct: number;
  bbWidthPctile: number; // lower = tighter coil (0..100)
  atrRatio: number; // ATR5 / ATR20 (< 1 = contracting)
  volRamp: number; // 3-bar avg vol vs prior 12-bar avg vol
  obvAligned: boolean;
  pressureSlopePct: number; // ascending lows (+) for LONG / descending highs (-) for SHORT
  reasons: string[];
  detectedAt: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function fmtTrigger(v: number): number {
  if (!(v > 0)) return v;
  if (v >= 1000) return Number(v.toFixed(2));
  if (v >= 10) return Number(v.toFixed(3));
  if (v >= 1) return Number(v.toFixed(4));
  return Number(v.toPrecision(5));
}

/**
 * Predicts imminent breakout / breakdown BEFORE the breakout candle completes
 * by combining volatility compression, ascending/descending pressure against
 * a multi-touch level, pre-breakout volume ramp, and OBV accumulation.
 */
export function detectEarlyBreakout(params: {
  symbol: string;
  label?: string;
  tf: string;
  candles: Candle[];
  livePrice?: number;
}): EarlyBreakoutSignal | null {
  const { symbol, tf, candles, livePrice } = params;
  const label = params.label || symbol.replace(/USDT$|BUSD$|USDC$/i, '');
  if (!candles || candles.length < 40) return null;

  const n = candles.length;
  const last = candles[n - 1];
  const price = livePrice && livePrice > 0 ? livePrice : last.c;
  if (!(price > 0)) return null;

  // 1) Volatility Compression: Bollinger Band Width percentile (last 60 bars)
  const bbWidths: number[] = [];
  for (let i = 19; i < n; i++) {
    let sum = 0;
    for (let j = i - 19; j <= i; j++) sum += candles[j].c;
    const mean = sum / 20;
    if (!(mean > 0)) continue;
    let varSum = 0;
    for (let j = i - 19; j <= i; j++) {
      const d = candles[j].c - mean;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / 20);
    bbWidths.push((4 * sd) / mean);
  }
  const bbWindow = bbWidths.slice(-60);
  const curBbWidth = bbWindow[bbWindow.length - 1] ?? 0.02;
  const bbWidthPctile =
    bbWindow.length > 0
      ? Math.round((bbWindow.filter((w) => w <= curBbWidth).length / bbWindow.length) * 100)
      : 50;

  // 2) Short vs Medium ATR Contraction (ATR5 / ATR20)
  const atr5 = atrArr(candles, 5);
  const atr20 = atrArr(candles, 20);
  const a5 = atr5[n - 1] || 0;
  const a20 = atr20[n - 1] || a5 || price * 0.01;
  const atrRatio = a20 > 0 ? Number((a5 / a20).toFixed(2)) : 1;

  // 3) Volume Ramp: recent 3 bars vs prior 12 bars
  const recentVolSlice = candles.slice(Math.max(0, n - 4), n - 1);
  const priorVolSlice = candles.slice(Math.max(0, n - 16), Math.max(0, n - 4));
  const avgRecentVol =
    recentVolSlice.reduce((a, b) => a + b.v, 0) / Math.max(1, recentVolSlice.length);
  const avgPriorVol =
    priorVolSlice.reduce((a, b) => a + b.v, 0) / Math.max(1, priorVolSlice.length);
  const volRamp = avgPriorVol > 0 ? Number((avgRecentVol / avgPriorVol).toFixed(2)) : 1;

  // 4) Short-term OBV Slope (last 8 bars)
  let obvDelta = 0;
  for (let i = Math.max(1, n - 8); i < n; i++) {
    if (candles[i].c > candles[i - 1].c) obvDelta += candles[i].v;
    else if (candles[i].c < candles[i - 1].c) obvDelta -= candles[i].v;
  }

  // 5) Key short/swing breakout box (excluding current bar)
  const boxBars = candles.slice(Math.max(0, n - 25), n - 1);
  const resHigh = Math.max(...boxBars.map((b) => b.h));
  const supLow = Math.min(...boxBars.map((b) => b.l));
  if (!(resHigh > supLow) || !(supLow > 0)) return null;

  const boxPosPct = ((price - supLow) / (resHigh - supLow)) * 100;

  // 6) Ascending lows / Descending highs pressure (last 6 bars vs preceding 6 bars)
  const prevHalf = candles.slice(Math.max(0, n - 13), Math.max(0, n - 7));
  const currHalf = candles.slice(Math.max(0, n - 7), n - 1);
  const prevMinLow = prevHalf.length ? Math.min(...prevHalf.map((b) => b.l)) : supLow;
  const currMinLow = currHalf.length ? Math.min(...currHalf.map((b) => b.l)) : supLow;
  const prevMaxHigh = prevHalf.length ? Math.max(...prevHalf.map((b) => b.h)) : resHigh;
  const currMaxHigh = currHalf.length ? Math.max(...currHalf.map((b) => b.h)) : resHigh;

  const lowSlopePct = prevMinLow > 0 ? ((currMinLow - prevMinLow) / prevMinLow) * 100 : 0;
  const highSlopePct = prevMaxHigh > 0 ? ((currMaxHigh - prevMaxHigh) / prevMaxHigh) * 100 : 0;

  // Close strength inside recent 3 bars
  const barRange = Math.max(1e-12, last.h - last.l);
  const bullClosePos = (price - last.l) / barRange;
  const bearClosePos = (last.h - price) / barRange;

  // Evaluate both LONG (breakout up) and SHORT (breakdown down) early readiness
  const scoreSide = (dir: EarlyDirection): EarlyBreakoutSignal => {
    const isLong = dir === 'LONG';
    const triggerPrice = fmtTrigger(isLong ? resHigh : supLow);
    const distPct = isLong
      ? ((price - triggerPrice) / triggerPrice) * 100
      : ((triggerPrice - price) / triggerPrice) * 100;
    const absDistPct = Math.abs(distPct);
    const crossed = distPct >= 0;

    // Score components (max 100)
    let score = 0;
    const reasons: string[] = [];

    // Compression (up to 28 pts)
    if (bbWidthPctile <= 22) {
      score += 22;
      reasons.push(`Tight coil (BB ${bbWidthPctile}th pct)`);
    } else if (bbWidthPctile <= 40) {
      score += 14;
      reasons.push(`Compressing (BB ${bbWidthPctile}th pct)`);
    } else if (bbWidthPctile <= 60) {
      score += 6;
    }
    if (atrRatio <= 0.85) {
      score += 6;
    }

    // Proximity to trigger (up to 26 pts)
    const proxTol = Math.max(0.45, Math.min(1.6, (a20 / price) * 100 * 1.1));
    if (crossed && distPct <= proxTol * 1.2) {
      score += 26;
      reasons.push(isLong ? 'Crossing resistance trigger' : 'Crossing support trigger');
    } else if (!crossed && absDistPct <= proxTol * 0.45) {
      score += 24;
      reasons.push(`${absDistPct.toFixed(2)}% from ${isLong ? 'breakout' : 'breakdown'}`);
    } else if (!crossed && absDistPct <= proxTol) {
      score += 16;
      reasons.push(`${absDistPct.toFixed(2)}% below/above level`);
    } else if (!crossed && absDistPct <= proxTol * 1.8) {
      score += 8;
    }

    // Structural pressure (ascending lows into res / descending highs into sup) (up to 20 pts)
    const slopePct = isLong ? lowSlopePct : highSlopePct;
    const pressureFav = isLong ? lowSlopePct > 0.05 : highSlopePct < -0.05;
    if (pressureFav) {
      score += Math.min(20, Math.round(10 + Math.abs(slopePct) * 14));
      reasons.push(isLong ? 'Higher lows pressing resistance' : 'Lower highs pressing support');
    } else if ((isLong && boxPosPct >= 68) || (!isLong && boxPosPct <= 32)) {
      score += 9;
    }

    // Pre-breakout volume ramp & OBV accumulation (up to 20 pts)
    const obvAligned = isLong ? obvDelta > 0 : obvDelta < 0;
    if (volRamp >= 1.3) {
      score += 13;
      reasons.push(`Vol ramp ${volRamp.toFixed(2)}×`);
    } else if (volRamp >= 1.12) {
      score += 8;
      reasons.push(`Vol building ${volRamp.toFixed(2)}×`);
    }
    if (obvAligned) {
      score += 7;
    }

    // Current candle pressure (up to 6 pts)
    const closeStrength = isLong ? bullClosePos : bearClosePos;
    if (closeStrength >= 0.68) score += 6;
    else if (closeStrength >= 0.5) score += 3;

    // Penalize excessive wick rejection (fakeout risk)
    const rejectWick = isLong
      ? (last.h - Math.max(last.o, price)) / barRange
      : (Math.min(last.o, price) - last.l) / barRange;
    if (rejectWick >= 0.52 && !crossed) {
      score -= 10;
    }

    // Penalize already-chased moves far past trigger
    if (crossed && distPct > proxTol * 1.4) {
      score -= 22;
    }

    const finalScore = clamp(Math.round(score), 0, 100);

    // Phase classification
    let phase: EarlyPhase = 'COILING';
    if (crossed && distPct <= proxTol * 1.25 && finalScore >= 52) {
      phase = 'IGNITING';
    } else if (absDistPct <= Math.max(0.38, proxTol * 0.55) && finalScore >= 55) {
      phase = 'PRESSING';
    }

    const stopDist = Math.max(a20 * 1.1, price * 0.0045);
    const invalidationPrice = fmtTrigger(
      isLong ? Math.min(currMinLow, triggerPrice - stopDist) : Math.max(currMaxHigh, triggerPrice + stopDist)
    );
    const targetDist = Math.max(Math.abs(triggerPrice - invalidationPrice) * 2.0, a20 * 2.4);
    const targetPrice = fmtTrigger(isLong ? triggerPrice + targetDist : triggerPrice - targetDist);

    return {
      id: `${symbol.toUpperCase()}-${tf}-${dir}`,
      symbol: symbol.toUpperCase(),
      label,
      tf,
      direction: dir,
      phase,
      ignitionScore: finalScore,
      currentPrice: price,
      triggerPrice,
      invalidationPrice,
      targetPrice,
      distancePct: Number(distPct.toFixed(2)),
      absDistancePct: Number(absDistPct.toFixed(2)),
      bbWidthPctile,
      atrRatio,
      volRamp,
      obvAligned,
      pressureSlopePct: Number(slopePct.toFixed(2)),
      reasons: reasons.slice(0, 3),
      detectedAt: Date.now(),
    };
  };

  const bull = scoreSide('LONG');
  const bear = scoreSide('SHORT');
  const winner = bull.ignitionScore >= bear.ignitionScore ? bull : bear;
  return winner.ignitionScore >= 46 ? winner : null;
}

/**
 * Fast real-time tick update: upgrades PRESSING -> IGNITING the instant a live
 * WebSocket price crosses or accelerates right into the pre-breakout trigger.
 */
export function updateEarlySignalWithLivePrice(
  signal: EarlyBreakoutSignal,
  livePrice: number
): EarlyBreakoutSignal {
  if (!(livePrice > 0) || !(signal.triggerPrice > 0)) return signal;
  const isLong = signal.direction === 'LONG';
  const distPct = isLong
    ? ((livePrice - signal.triggerPrice) / signal.triggerPrice) * 100
    : ((signal.triggerPrice - livePrice) / signal.triggerPrice) * 100;
  const absDistPct = Math.abs(distPct);

  let phase = signal.phase;
  let score = signal.ignitionScore;

  if (distPct >= 0 && distPct <= 1.2) {
    phase = 'IGNITING';
    if (signal.phase !== 'IGNITING') {
      score = Math.min(99, score + 8);
    }
  } else if (distPct < 0 && absDistPct <= 0.35) {
    phase = 'PRESSING';
  }

  return {
    ...signal,
    currentPrice: livePrice,
    distancePct: Number(distPct.toFixed(2)),
    absDistancePct: Number(absDistPct.toFixed(2)),
    phase,
    ignitionScore: score,
  };
}
