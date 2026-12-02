import { Candle } from '../types';
import { atrArr, emaArr, smaArr } from './indicators';

export type SqueezeRegime = 'SQUEEZE_TIGHT' | 'SQUEEZE_FIRING' | 'EXPANDING' | 'NORMAL';

export interface VolatilitySqueezeResult {
  regime: SqueezeRegime;
  squeezeOn: boolean;
  squeezeBars: number;
  bbWidthPct: number;
  kcWidthPct: number;
  compressionRatio: number; // bbWidth / kcWidth (< 1.0 = inside Keltner squeeze)
  bbwPercentile: number; // 0..100 over lookback
  atr14: number;
  atrPct: number;
  momentum: number; // positive = bullish bias, negative = bearish bias
  momentumExpanding: boolean;
  lastClose: number;
  chg24Pct: number;
}

/**
 * Evaluates Bollinger (20, 2.0) vs Keltner (20, 1.5 ATR) compression squeeze state,
 * squeeze bar duration, historical bandwidth percentile, and momentum direction.
 */
export function evaluateVolatilitySqueeze(candles: Candle[]): VolatilitySqueezeResult | null {
  const n = candles.length;
  if (n < 30) return null;

  const closes = candles.map((c) => c.c);
  const highs = candles.map((c) => c.h);
  const lows = candles.map((c) => c.l);
  const mid20 = smaArr(closes, 20);
  const ema20 = emaArr(closes, 20);
  const atr20 = atrArr(candles, 20);
  const atr14Arr = atrArr(candles, 14);

  const bbwHistory: number[] = [];
  const sqzOnArr: boolean[] = new Array(n).fill(false);
  const momArr: number[] = new Array(n).fill(0);
  let lastBbW = 0;
  let lastKcW = 0;

  for (let i = 19; i < n; i++) {
    const m = mid20[i] ?? closes[i];
    let vSum = 0;
    let hi20 = -Infinity;
    let lo20 = Infinity;
    for (let j = i - 19; j <= i; j++) {
      const diff = closes[j] - m;
      vSum += diff * diff;
      if (highs[j] > hi20) hi20 = highs[j];
      if (lows[j] < lo20) lo20 = lows[j];
    }
    const sd = Math.sqrt(vSum / 20);
    const bbUp = m + 2 * sd;
    const bbLo = m - 2 * sd;
    const kcMid = ema20[i];
    const kcUp = kcMid + 1.5 * atr20[i];
    const kcLo = kcMid - 1.5 * atr20[i];

    const sqzOn = bbUp < kcUp && bbLo > kcLo;
    sqzOnArr[i] = sqzOn;

    const bbW = m > 0 ? ((bbUp - bbLo) / m) * 100 : 0;
    const kcW = kcMid > 0 ? ((kcUp - kcLo) / kcMid) * 100 : 0;
    bbwHistory.push(bbW);
    if (i === n - 1) {
      lastBbW = bbW;
      lastKcW = kcW;
    }

    const midline = ((hi20 + lo20) / 2 + m) / 2;
    momArr[i] = closes[i] > 0 ? ((closes[i] - midline) / closes[i]) * 100 : 0;
  }

  const lastIdx = n - 1;
  const squeezeOn = sqzOnArr[lastIdx];
  let squeezeBars = 0;
  if (squeezeOn) {
    for (let i = lastIdx; i >= 19 && sqzOnArr[i]; i--) squeezeBars++;
  } else {
    // Check if squeeze just released within the last 3 bars
    for (let i = lastIdx - 1; i >= Math.max(19, lastIdx - 3); i--) {
      if (sqzOnArr[i]) {
        let count = 0;
        for (let k = i; k >= 19 && sqzOnArr[k]; k--) count++;
        squeezeBars = count;
        break;
      }
    }
  }

  const lookback = bbwHistory.slice(-100);
  const rankCount = lookback.filter((w) => w <= lastBbW).length;
  const bbwPercentile = lookback.length ? Math.round((rankCount / lookback.length) * 100) : 50;

  const compressionRatio = lastKcW > 0 ? lastBbW / lastKcW : 1;
  const momNow = momArr[lastIdx];
  const momPrev = momArr[Math.max(19, lastIdx - 1)];
  const momentumExpanding = Math.abs(momNow) > Math.abs(momPrev);

  let regime: SqueezeRegime = 'NORMAL';
  if (squeezeOn) {
    regime = 'SQUEEZE_TIGHT';
  } else if (!squeezeOn && squeezeBars > 0) {
    regime = 'SQUEEZE_FIRING';
  } else if (bbwPercentile >= 80) {
    regime = 'EXPANDING';
  }

  const lastClose = closes[lastIdx];
  const ref24Idx = Math.max(0, lastIdx - Math.min(24, lastIdx));
  const refClose = candles[ref24Idx].c;
  const chg24Pct = refClose > 0 ? ((lastClose - refClose) / refClose) * 100 : 0;
  const atr14 = atr14Arr[lastIdx] || 0;
  const atrPct = lastClose > 0 ? (atr14 / lastClose) * 100 : 0;

  return {
    regime,
    squeezeOn,
    squeezeBars,
    bbWidthPct: lastBbW,
    kcWidthPct: lastKcW,
    compressionRatio,
    bbwPercentile,
    atr14,
    atrPct,
    momentum: momNow,
    momentumExpanding,
    lastClose,
    chg24Pct,
  };
}
