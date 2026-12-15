import {
  AnalyzeResult,
  Candle,
  EvalResult,
  ExtraStats,
  MajorLevelAnalysisResult,
  Pattern,
  SmcData,
} from '../types';
import { fp } from './format';
import {
  PaneIndicators,
  PriceIndicatorLines,
  emaArr,
  rsiArr,
} from './indicators';
import {
  computePatternTargetConfidence,
  oddsForecast,
  patternCategory,
} from './patterns';

export type ForecastHorizon = 'short' | 'swing' | 'macro';

export interface TrajectoryStep {
  stepLabel: string;
  barsAhead: number;
  basePrice: number;
  bullPrice: number;
  bearPrice: number;
  analogPrice?: number;
}

export interface ForecastFactorScore {
  id: string;
  name: string;
  category: 'pattern' | 'trend' | 'structure' | 'flow';
  signal: 'Bullish' | 'Bearish' | 'Neutral';
  score: number; // -100 .. +100
  weightPct: number;
  summary: string;
  detail: string;
}

export interface IndicatorReadoutItem {
  id: string;
  name: string;
  group: 'ma' | 'osc' | 'flow';
  valueText: string;
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
  note: string;
}

export interface IndicatorConsensusSummary {
  bullishCount: number;
  neutralCount: number;
  bearishCount: number;
  totalCount: number;
  maVerdict: 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell';
  oscVerdict: 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell';
  flowVerdict: 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell';
  items: IndicatorReadoutItem[];
}

export interface HtfAlignmentAnalysis {
  tfLabel: string;
  trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  htfRsi: number;
  emaSpreadPct: number;
  score: number; // -100..+100
  alignedWithLtf: boolean;
  summary: string;
}

export interface ExpectedMoveEnvelope {
  hvAnnualPct: number;
  atrPct: number;
  oneSigmaLow: number;
  oneSigmaHigh: number;
  twoSigmaLow: number;
  twoSigmaHigh: number;
  oneSigmaPct: number;
  twoSigmaPct: number;
}

export interface PriceLadderLevel {
  label: string;
  price: number;
  pctFromSpot: number;
  side: 'res' | 'sup' | 'pivot';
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

export interface PatternAnalogMatch {
  endIdx: number;
  timestamp: number;
  similarityPct: number;
  forwardReturnPct: number;
  maxGainPct: number;
  maxDrawdownPct: number;
}

export interface PatternAnalogSummary {
  sampleCount: number;
  avgSimilarityPct: number;
  avgForwardPct: number;
  medianForwardPct: number;
  bullWinRatePct: number;
  matches: PatternAnalogMatch[];
  stepMedianReturnsPct: number[];
}

export interface ActivePatternInsight {
  name: string;
  category: string;
  direction: 'Bullish' | 'Bearish' | 'Neutral';
  score: number;
  barsAgo: number;
  likelihoodPct: number | null;
  targetPrice: number | null;
  avgBarsToTarget: number | null;
  sampleLabel: string;
}

export interface DivergenceInsight {
  kind:
    | 'Regular Bullish'
    | 'Regular Bearish'
    | 'Hidden Bullish'
    | 'Hidden Bearish'
    | 'None';
  oscillator: 'RSI' | 'MACD' | 'RSI + MACD' | 'None';
  strength: number; // -100..+100
  summary: string;
}

export interface FibLevelSummary {
  swingLow: number;
  swingHigh: number;
  trendDir: 'UP' | 'DOWN';
  retracement382: number;
  retracement500: number;
  retracement618: number;
  ext1272: number;
  ext1618: number;
}

export interface ForecastValidationStats {
  checkpointsTested: number;
  directionalHitRatePct: number;
  coneContainmentPct: number;
  meanAbsErrorPct: number;
  recentCorrect: number;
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
  trendQualityText: string;
  divergenceText: string;
}

export interface QuantPriceForecast {
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  compositeScore: number; // -100 .. +100
  confidencePct: number; // 35 .. 94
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
  analogs: PatternAnalogSummary | null;
  activePatterns: ActivePatternInsight[];
  divergence: DivergenceInsight;
  fibonacci: FibLevelSummary | null;
  validation: ForecastValidationStats | null;
  indicatorSummary: IndicatorConsensusSummary;
  htfAlignment: HtfAlignmentAnalysis;
  expectedMove: ExpectedMoveEnvelope;
  keyLevelsLadder: PriceLadderLevel[];
  trendMetrics: {
    regR2: number;
    efficiencyRatio: number;
    emaRibbonScore: number;
    ribbonLabel: string;
  };
  generatedAt: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function linearRegressionStats(values: number[]): {
  slope: number;
  intercept: number;
  stdErr: number;
  r2: number;
} {
  const n = values.length;
  if (n < 3) return { slope: 0, intercept: values[n - 1] || 0, stdErr: 0, r2: 0 };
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
  const meanY = sumY / n;
  let sqErr = 0;
  let sqTot = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * i;
    const d = values[i] - pred;
    sqErr += d * d;
    const dt = values[i] - meanY;
    sqTot += dt * dt;
  }
  const stdErr = Math.sqrt(sqErr / Math.max(1, n - 2));
  const r2 = sqTot > 1e-12 ? clamp(1 - sqErr / sqTot, 0, 1) : 0;
  return { slope, intercept, stdErr, r2 };
}

function computeEfficiencyRatio(closes: number[], period: number): number {
  const n = closes.length;
  if (n < period + 1) return 0;
  const start = n - 1 - period;
  const netMove = Math.abs(closes[n - 1] - closes[start]);
  let pathSum = 0;
  for (let i = start + 1; i < n; i++) {
    pathSum += Math.abs(closes[i] - closes[i - 1]);
  }
  return pathSum > 1e-12 ? clamp(netMove / pathSum, 0, 1) : 0;
}

function medianOf(arr: number[]): number {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function verdictFromItems(
  items: IndicatorReadoutItem[]
): 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell' {
  if (!items.length) return 'Neutral';
  let net = 0;
  for (const it of items) {
    if (it.signal === 'BUY') net++;
    else if (it.signal === 'SELL') net--;
  }
  const ratio = net / items.length;
  if (ratio >= 0.45) return 'Strong Buy';
  if (ratio >= 0.15) return 'Buy';
  if (ratio <= -0.45) return 'Strong Sell';
  if (ratio <= -0.15) return 'Sell';
  return 'Neutral';
}

function horizonBarsFor(tf: string, horizon: ForecastHorizon): { bars: number; label: string } {
  const baseBars = horizon === 'short' ? 8 : horizon === 'macro' ? 45 : 20;
  const lowerTf = tf.toLowerCase();
  let unitText = `${baseBars} bars`;
  const mMatch = /^(\d+)m$/.exec(lowerTf);
  const hMatch = /^(\d+)h$/.exec(lowerTf);
  if (mMatch) {
    const mins = Number(mMatch[1]) * baseBars;
    unitText =
      mins >= 60 ? `${baseBars} bars (~${(mins / 60).toFixed(1)}h)` : `${baseBars} bars (~${mins}m)`;
  } else if (hMatch) {
    const hrs = Number(hMatch[1]) * baseBars;
    unitText =
      hrs >= 24 ? `${baseBars} bars (~${(hrs / 24).toFixed(1)}d)` : `${baseBars} bars (~${hrs}h)`;
  } else if (lowerTf === '1d') {
    unitText = `${baseBars} trading days`;
  } else if (lowerTf === '1w' || lowerTf === '1wk') {
    unitText = `${baseBars} weeks`;
  }
  return { bars: baseBars, label: unitText };
}

function htfLabelFor(tf: string): string {
  const l = tf.toLowerCase();
  if (l === '1m') return '4m HTF';
  if (l === '3m') return '12m HTF';
  if (l === '5m') return '20m HTF';
  if (l === '15m') return '1h HTF';
  if (l === '30m') return '2h HTF';
  if (l === '1h') return '4h HTF';
  if (l === '4h') return '16h HTF';
  if (l === '1d') return '4d HTF';
  return '4× HTF';
}

function signalOf(score: number): 'Bullish' | 'Bearish' | 'Neutral' {
  if (score >= 15) return 'Bullish';
  if (score <= -15) return 'Bearish';
  return 'Neutral';
}

function buildWindowSignature(slice: Candle[]): number[] | null {
  const len = slice.length;
  if (len < 8) return null;
  const closes = slice.map((c) => c.c);
  const base = closes[0];
  if (!(base > 0)) return null;

  const rel = closes.map((c) => (c - base) / base);
  const mean = rel.reduce((a, b) => a + b, 0) / len;
  const sq = rel.reduce((a, b) => a + (b - mean) * (b - mean), 0);
  const std = Math.sqrt(sq / len);
  if (!(std > 1e-7)) return null;

  const vec = rel.map((v) => (v - mean) / std);
  const mid = Math.floor(len / 2);
  const h1 = rel.slice(0, mid).reduce((a, b) => a + b, 0) / Math.max(1, mid);
  const h2 = rel.slice(mid).reduce((a, b) => a + b, 0) / Math.max(1, len - mid);
  vec.push(((h2 - h1) / std) * 1.15);
  return vec;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return -1;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const den = Math.sqrt(na * nb);
  return den > 1e-12 ? dot / den : -1;
}

export function computeHistoricalPatternAnalogs(
  candles: Candle[],
  horizonBars: number
): PatternAnalogSummary | null {
  const winLen = 14;
  const n = candles.length;
  if (n < winLen + horizonBars + 20) return null;

  const currentSig = buildWindowSignature(candles.slice(n - winLen, n));
  if (!currentSig) return null;

  const maxEnd = n - horizonBars - winLen;
  if (maxEnd <= winLen) return null;

  const candidates: { endIdx: number; sim: number }[] = [];
  for (let end = winLen - 1; end <= maxEnd; end++) {
    const sig = buildWindowSignature(candles.slice(end - winLen + 1, end + 1));
    if (!sig) continue;
    const sim = cosineSimilarity(currentSig, sig);
    if (sim >= 0.64) {
      candidates.push({ endIdx: end, sim });
    }
  }

  candidates.sort((a, b) => b.sim - a.sim);

  const chosen: { endIdx: number; sim: number }[] = [];
  for (const cand of candidates) {
    if (
      chosen.every(
        (c) => Math.abs(c.endIdx - cand.endIdx) >= Math.max(6, Math.floor(winLen * 0.6))
      )
    ) {
      chosen.push(cand);
      if (chosen.length >= 6) break;
    }
  }

  if (chosen.length < 2) return null;

  const stepFracs = [1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 1];
  const stepBuckets: number[][] = stepFracs.map(() => []);
  const matches: PatternAnalogMatch[] = [];

  for (const ch of chosen) {
    const baseC = candles[ch.endIdx]?.c || 0;
    const endBarIdx = Math.min(n - 1, ch.endIdx + horizonBars);
    const fwdC = candles[endBarIdx]?.c || baseC;
    if (!(baseC > 0)) continue;

    let maxHi = baseC;
    let minLo = baseC;
    for (let j = ch.endIdx + 1; j <= endBarIdx; j++) {
      if (candles[j].h > maxHi) maxHi = candles[j].h;
      if (candles[j].l < minLo) minLo = candles[j].l;
    }

    const fwdRet = ((fwdC - baseC) / baseC) * 100;
    const maxGain = ((maxHi - baseC) / baseC) * 100;
    const maxDd = ((minLo - baseC) / baseC) * 100;

    matches.push({
      endIdx: ch.endIdx,
      timestamp: candles[ch.endIdx].t,
      similarityPct: Math.round(clamp(ch.sim * 100, 0, 99)),
      forwardReturnPct: Number(fwdRet.toFixed(2)),
      maxGainPct: Number(maxGain.toFixed(2)),
      maxDrawdownPct: Number(maxDd.toFixed(2)),
    });

    stepFracs.forEach((f, idx) => {
      const bIdx = Math.min(n - 1, ch.endIdx + Math.max(1, Math.round(horizonBars * f)));
      const p = candles[bIdx]?.c ?? baseC;
      stepBuckets[idx].push(((p - baseC) / baseC) * 100);
    });
  }

  if (!matches.length) return null;

  const avgSim = Math.round(matches.reduce((s, m) => s + m.similarityPct, 0) / matches.length);
  const rets = matches.map((m) => m.forwardReturnPct);
  const avgFwd = Number((rets.reduce((s, v) => s + v, 0) / rets.length).toFixed(2));
  const medFwd = Number(medianOf(rets).toFixed(2));
  const bullWins = matches.filter((m) => m.forwardReturnPct > 0).length;

  return {
    sampleCount: matches.length,
    avgSimilarityPct: avgSim,
    avgForwardPct: avgFwd,
    medianForwardPct: medFwd,
    bullWinRatePct: Math.round((bullWins / matches.length) * 100),
    matches: matches.slice(0, 4),
    stepMedianReturnsPct: stepBuckets.map((b) => Number(medianOf(b).toFixed(2))),
  };
}

function detectOscillatorDivergence(
  candles: Candle[],
  rsiArrVals: number[],
  macdHistVals: number[]
): DivergenceInsight {
  const n = candles.length;
  const k = n - 1;
  if (n < 30 || rsiArrVals.length !== n) {
    return { kind: 'None', oscillator: 'None', strength: 0, summary: 'No divergence active' };
  }

  const start = Math.max(2, n - 36);
  const pivotLows: number[] = [];
  const pivotHighs: number[] = [];

  for (let i = start; i <= k - 2; i++) {
    if (
      candles[i].l <= candles[i - 1].l &&
      candles[i].l <= candles[i - 2].l &&
      candles[i].l <= candles[i + 1].l &&
      candles[i].l <= candles[i + 2].l
    ) {
      pivotLows.push(i);
    }
    if (
      candles[i].h >= candles[i - 1].h &&
      candles[i].h >= candles[i - 2].h &&
      candles[i].h >= candles[i + 1].h &&
      candles[i].h >= candles[i + 2].h
    ) {
      pivotHighs.push(i);
    }
  }

  let best: DivergenceInsight = {
    kind: 'None',
    oscillator: 'None',
    strength: 0,
    summary: 'No active RSI/MACD divergence',
  };

  if (pivotLows.length >= 2) {
    const p1 = pivotLows[pivotLows.length - 2];
    const p2 = pivotLows[pivotLows.length - 1];
    if (k - p2 <= 10 && p2 - p1 >= 4) {
      const priceLL = candles[p2].l < candles[p1].l * 0.9995;
      const priceHL = candles[p2].l > candles[p1].l * 1.0005;
      const rsiHL = rsiArrVals[p2] > rsiArrVals[p1] + 2.2;
      const rsiLL = rsiArrVals[p2] < rsiArrVals[p1] - 2.2;
      const macdHL = macdHistVals.length === n && macdHistVals[p2] > macdHistVals[p1];
      const macdLL = macdHistVals.length === n && macdHistVals[p2] < macdHistVals[p1];

      if (priceLL && (rsiHL || macdHL)) {
        const both = rsiHL && macdHL;
        best = {
          kind: 'Regular Bullish',
          oscillator: both ? 'RSI + MACD' : rsiHL ? 'RSI' : 'MACD',
          strength: both ? 78 : 54,
          summary: `Regular Bullish Div (${both ? 'RSI+MACD' : rsiHL ? 'RSI' : 'MACD'} HL vs Price LL)`,
        };
      } else if (priceHL && (rsiLL || macdLL)) {
        const both = rsiLL && macdLL;
        best = {
          kind: 'Hidden Bullish',
          oscillator: both ? 'RSI + MACD' : rsiLL ? 'RSI' : 'MACD',
          strength: both ? 62 : 42,
          summary: `Hidden Bullish Trend Div (${both ? 'RSI+MACD' : rsiLL ? 'RSI' : 'MACD'} LL vs Price HL)`,
        };
      }
    }
  }

  if (pivotHighs.length >= 2) {
    const p1 = pivotHighs[pivotHighs.length - 2];
    const p2 = pivotHighs[pivotHighs.length - 1];
    if (k - p2 <= 10 && p2 - p1 >= 4) {
      const priceHH = candles[p2].h > candles[p1].h * 1.0005;
      const priceLH = candles[p2].h < candles[p1].h * 0.9995;
      const rsiLH = rsiArrVals[p2] < rsiArrVals[p1] - 2.2;
      const rsiHH = rsiArrVals[p2] > rsiArrVals[p1] + 2.2;
      const macdLH = macdHistVals.length === n && macdHistVals[p2] < macdHistVals[p1];
      const macdHH = macdHistVals.length === n && macdHistVals[p2] > macdHistVals[p1];

      if (priceHH && (rsiLH || macdLH)) {
        const both = rsiLH && macdLH;
        const score = -(both ? 78 : 54);
        if (Math.abs(score) >= Math.abs(best.strength)) {
          best = {
            kind: 'Regular Bearish',
            oscillator: both ? 'RSI + MACD' : rsiLH ? 'RSI' : 'MACD',
            strength: score,
            summary: `Regular Bearish Div (${both ? 'RSI+MACD' : rsiLH ? 'RSI' : 'MACD'} LH vs Price HH)`,
          };
        }
      } else if (priceLH && (rsiHH || macdHH)) {
        const both = rsiHH && macdHH;
        const score = -(both ? 62 : 42);
        if (Math.abs(score) >= Math.abs(best.strength)) {
          best = {
            kind: 'Hidden Bearish',
            oscillator: both ? 'RSI + MACD' : rsiHH ? 'RSI' : 'MACD',
            strength: score,
            summary: `Hidden Bearish Trend Div (${both ? 'RSI+MACD' : rsiHH ? 'RSI' : 'MACD'} HH vs Price LH)`,
          };
        }
      }
    }
  }

  return best;
}

function computeFibStructure(candles: Candle[], spot: number): FibLevelSummary | null {
  const slice = candles.slice(-72);
  if (slice.length < 18) return null;

  let hiIdx = 0;
  let loIdx = 0;
  for (let i = 1; i < slice.length; i++) {
    if (slice[i].h > slice[hiIdx].h) hiIdx = i;
    if (slice[i].l < slice[loIdx].l) loIdx = i;
  }

  const swingHigh = slice[hiIdx].h;
  const swingLow = slice[loIdx].l;
  const span = swingHigh - swingLow;
  if (!(span > spot * 0.002)) return null;

  const trendDir: 'UP' | 'DOWN' = hiIdx > loIdx ? 'UP' : 'DOWN';
  if (trendDir === 'UP') {
    return {
      swingLow,
      swingHigh,
      trendDir,
      retracement382: swingHigh - span * 0.382,
      retracement500: swingHigh - span * 0.5,
      retracement618: swingHigh - span * 0.618,
      ext1272: swingLow + span * 1.272,
      ext1618: swingLow + span * 1.618,
    };
  }
  return {
    swingLow,
    swingHigh,
    trendDir,
    retracement382: swingLow + span * 0.382,
    retracement500: swingLow + span * 0.5,
    retracement618: swingLow + span * 0.618,
    ext1272: Math.max(0.00001, swingHigh - span * 1.272),
    ext1618: Math.max(0.00001, swingHigh - span * 1.618),
  };
}

/**
 * Zero-leakage 4x Higher-Timeframe aggregation from the loaded bars.
 */
function computeHtfContext(candles: Candle[], tf: string): HtfAlignmentAnalysis {
  const tfLabel = htfLabelFor(tf);
  const htfBars: Candle[] = [];
  const step = 4;
  // Build chunks aligned from the latest candle backwards so the newest HTF bar completes cleanly
  const rem = candles.length % step;
  for (let i = rem; i + step <= candles.length; i += step) {
    let hi = -Infinity;
    let lo = Infinity;
    let vol = 0;
    for (let j = i; j < i + step; j++) {
      if (candles[j].h > hi) hi = candles[j].h;
      if (candles[j].l < lo) lo = candles[j].l;
      vol += candles[j].v || 0;
    }
    htfBars.push({
      t: candles[i + step - 1].t,
      o: candles[i].o,
      h: hi,
      l: lo,
      c: candles[i + step - 1].c,
      v: vol,
      closed: candles[i + step - 1].closed,
    });
  }

  if (htfBars.length < 18) {
    return {
      tfLabel,
      trendBias: 'NEUTRAL',
      htfRsi: 50,
      emaSpreadPct: 0,
      score: 0,
      alignedWithLtf: true,
      summary: `${tfLabel} collecting more bars`,
    };
  }

  const hCloses = htfBars.map((b) => b.c);
  const he9 = emaArr(hCloses, 9);
  const he20 = emaArr(hCloses, 20);
  const he50 = emaArr(hCloses, 50);
  const hRsiArr = rsiArr(htfBars, 14);

  const m = htfBars.length - 1;
  const spotH = hCloses[m];
  const e9h = he9[m];
  const e20h = he20[m];
  const e50h = he50[m];
  const htfRsi = Number((hRsiArr[m] ?? 50).toFixed(1));
  const emaSpreadPct = Number((((e20h - e50h) / Math.max(1e-9, e50h)) * 100).toFixed(2));

  let score = 0;
  if (spotH > e20h && e20h > e50h) score += 48;
  else if (spotH < e20h && e20h < e50h) score -= 48;
  else if (spotH > e20h) score += 18;
  else if (spotH < e20h) score -= 18;

  if (e9h > e20h) score += 16;
  else if (e9h < e20h) score -= 16;

  if (htfRsi >= 54 && htfRsi <= 72) score += 20;
  else if (htfRsi <= 46 && htfRsi >= 28) score -= 20;
  else if (htfRsi > 75) score -= 12;
  else if (htfRsi < 25) score += 12;

  score = clamp(Math.round(score), -100, 100);
  const trendBias: HtfAlignmentAnalysis['trendBias'] =
    score >= 16 ? 'BULLISH' : score <= -16 ? 'BEARISH' : 'NEUTRAL';

  return {
    tfLabel,
    trendBias,
    htfRsi,
    emaSpreadPct,
    score,
    alignedWithLtf: true,
    summary: `${tfLabel} ${trendBias === 'BULLISH' ? 'Bullish' : trendBias === 'BEARISH' ? 'Bearish' : 'Neutral'} · RSI ${htfRsi.toFixed(0)} · EMA20/50 ${emaSpreadPct >= 0 ? '+' : ''}${emaSpreadPct.toFixed(2)}%`,
  };
}

export function computeForecastWalkForwardValidation(params: {
  candles: Candle[];
  horizonBars: number;
  res: AnalyzeResult | null;
  ind: PaneIndicators | null;
  priceInd: PriceIndicatorLines | null;
}): ForecastValidationStats | null {
  const { candles, horizonBars, res, ind, priceInd } = params;
  const n = candles.length;
  const minPrefix = 45;
  if (n < minPrefix + horizonBars + 20) return null;

  const closes = candles.map((c) => c.c);
  const e9 = priceInd?.ema9 || emaArr(closes, 9);
  const e20 = res?.e20 || emaArr(closes, 20);
  const e50 = res?.e50 || emaArr(closes, 50);
  const e200 = priceInd?.ema200 || emaArr(closes, 200);
  const rsi = res?.rsi || [];
  const superDir = priceInd?.superDir || [];
  const adx = ind?.adx || [];
  const hist = ind?.hist || [];

  const maxStart = n - 1 - horizonBars;
  const stride = Math.max(horizonBars, Math.floor((maxStart - minPrefix) / 10));
  if (stride <= 0) return null;

  let tested = 0;
  let directionalHits = 0;
  let coneHits = 0;
  let absErrSum = 0;

  for (let idx = maxStart; idx >= minPrefix && tested < 12; idx -= stride) {
    const cNow = candles[idx].c;
    const cFwd = candles[idx + horizonBars].c;
    if (!(cNow > 0 && cFwd > 0)) continue;

    const atrAt =
      res?.atr?.[idx] ||
      Math.max(cNow * 0.003, Math.abs(candles[idx].h - candles[idx].l));
    const trendSub =
      (cNow > e20[idx] ? 18 : -18) +
      (e9[idx] > e20[idx] ? 14 : -14) +
      (e20[idx] > e50[idx] ? 18 : -18) +
      (cNow > e200[idx] ? 12 : -12) +
      ((superDir[idx] ?? 0) > 0 ? 18 : (superDir[idx] ?? 0) < 0 ? -18 : 0);

    const reg = linearRegressionStats(closes.slice(Math.max(0, idx - 22), idx + 1));
    const regSlopeAtr = reg.slope / Math.max(1e-9, atrAt);
    const regSub = clamp(regSlopeAtr * 180 * (0.45 + reg.r2 * 0.55), -60, 60);

    const rsiVal = rsi[idx] ?? 50;
    const momSub =
      (rsiVal >= 53 && rsiVal <= 70 ? 20 : rsiVal > 76 ? -20 : rsiVal <= 47 && rsiVal >= 30 ? -20 : rsiVal < 24 ? 20 : 0) +
      ((hist[idx] ?? 0) >= (hist[idx - 1] ?? 0) ? 14 : -14);

    const adxBoost = (adx[idx] ?? 20) >= 24 ? 1.12 : 0.88;
    const rawScore = clamp((trendSub * 0.45 + regSub * 0.35 + momSub * 0.2) * adxBoost, -100, 100);

    const volEnv = atrAt * Math.sqrt(horizonBars) * 0.72;
    const projTarget = Math.max(0.00001, cNow + (rawScore / 100) * volEnv * 1.12);
    const upper = projTarget + volEnv * 0.92;
    const lower = Math.max(0.00001, projTarget - volEnv * 0.92);

    tested++;
    const predUp = projTarget >= cNow;
    const actUp = cFwd >= cNow;
    if (predUp === actUp) directionalHits++;
    if (cFwd >= lower && cFwd <= upper) coneHits++;
    absErrSum += Math.abs((cFwd - projTarget) / cNow) * 100;
  }

  if (tested < 3) return null;

  return {
    checkpointsTested: tested,
    directionalHitRatePct: Math.round((directionalHits / tested) * 100),
    coneContainmentPct: Math.round((coneHits / tested) * 100),
    meanAbsErrorPct: Number((absErrSum / tested).toFixed(2)),
    recentCorrect: directionalHits,
  };
}

const QUANT_FORECAST_CACHE = new WeakMap<Candle[], Map<string, QuantPriceForecast | null>>();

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
  includeValidation?: boolean;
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
    includeValidation = false,
  } = params;

  const n = candles.length;
  if (n < 15) return null;

  const k = n - 1;
  const bar = candles[k];
  const spot = bar.c;
  if (!(spot > 0)) return null;

  const cacheKey = `${symbol}|${tf}|${horizon}|${includeValidation ? 1 : 0}|${ev ? ev.bu - ev.be : 'n'}|${ind ? 1 : 0}|${priceInd ? 1 : 0}|${smc ? smc.trend : 'n'}|${extraStats ? extraStats.pctl : 'n'}|${majorLevels?.topBreakoutCandidate?.price ?? 'n'}`;
  let symCache = QUANT_FORECAST_CACHE.get(candles);
  if (symCache?.has(cacheKey)) {
    return symCache.get(cacheKey) ?? null;
  }

  const { bars: horizonBars, label: horizonLabel } = horizonBarsFor(tf, horizon);
  const atr = Math.max(
    spot * 0.0025,
    extraStats?.atr14 || res?.atr?.[k] || Math.abs(bar.h - bar.l) || spot * 0.01
  );

  const closesAll = candles.map((c) => c.c);
  const e9 = priceInd?.ema9?.[k] ?? emaArr(closesAll.slice(-24), 9).slice(-1)[0] ?? spot;
  const e20 = res?.e20?.[k] ?? spot;
  const e50 = res?.e50?.[k] ?? spot;
  const tail100 = closesAll.length > 260 ? closesAll.slice(-260) : closesAll;
  const e100 = emaArr(tail100, 100)[tail100.length - 1] ?? e50;
  const e200 = priceInd?.ema200?.[k] ?? e50;
  const sma50 = priceInd?.sma50?.[k] ?? e50;
  const sma200 = priceInd?.sma200?.[k] ?? e200;
  const sma20 = priceInd?.sma20?.[k] ?? e20;
  const hma20 = priceInd?.hma20?.[k] ?? spot;
  const hma20Prev = priceInd?.hma20?.[Math.max(0, k - 2)] ?? hma20;
  const vwma20 = priceInd?.vwma20?.[k] ?? spot;

  const rsi = res?.rsi?.[k] ?? 50;
  const stochRsiK = ind?.stochRsiK?.[k] ?? 50;
  const stochRsiD = ind?.stochRsiD?.[k] ?? 50;
  const stK = ind?.stK?.[k] ?? 50;
  const stD = ind?.stD?.[k] ?? 50;
  const cci = ind?.cci?.[k] ?? 0;
  const wr = ind?.wr?.[k] ?? -50;
  const ao = ind?.ao?.[k] ?? 0;
  const aoPrev = ind?.ao?.[Math.max(0, k - 1)] ?? ao;
  const tsi = ind?.tsi?.[k] ?? 0;
  const tsiSig = ind?.tsiSig?.[k] ?? 0;
  const uo = ind?.uo?.[k] ?? 50;
  const cmo = ind?.cmo?.[k] ?? 0;
  const roc = ind?.roc?.[k] ?? 0;

  const adx = ind?.adx?.[k] ?? 20;
  const pdi = ind?.pdi?.[k] ?? 20;
  const mdi = ind?.mdi?.[k] ?? 20;
  const aroonUp = ind?.aroonUp?.[k] ?? 50;
  const aroonDn = ind?.aroonDn?.[k] ?? 50;
  const viPlus = ind?.viPlus?.[k] ?? 1;
  const viMinus = ind?.viMinus?.[k] ?? 1;
  const trix = ind?.trix?.[k] ?? 0;
  const trixSig = ind?.trixSig?.[k] ?? 0;

  const macdHist = ind?.hist?.[k] ?? 0;
  const macdHistPrev = ind?.hist?.[Math.max(0, k - 1)] ?? macdHist;
  const mfi = ind?.mfi?.[k] ?? 50;
  const cmf = ind?.cmf?.[k] ?? 0;
  const obvNow = ind?.obv?.[k] ?? 0;
  const obvPrev = ind?.obv?.[Math.max(0, k - 10)] ?? obvNow;
  const obvTail = ind?.obv ? (ind.obv.length > 60 ? ind.obv.slice(-60) : ind.obv) : null;
  const obvEma = obvTail ? emaArr(obvTail, 14)[obvTail.length - 1] ?? obvNow : obvNow;
  const efi = ind?.efi?.[k] ?? 0;
  const cko = ind?.cko?.[k] ?? 0;
  const bop = ind?.bop?.[k] ?? 0;
  const hv = ind?.hv?.[k] ?? (atr / spot) * 100 * 16;

  const sqzOn = Boolean(ind?.sqzOn?.[k]);
  const sqzVal = ind?.sqzVal?.[k] ?? 0;
  const superDir = priceInd?.superDir?.[k] ?? 0;
  const psarDir = priceInd?.psarDir?.[k] ?? 0;
  const vwap = priceInd?.vwap?.[k] ?? spot;
  const vwapUp = priceInd?.vwapUp?.[k] ?? spot + atr;
  const vwapLo = priceInd?.vwapLo?.[k] ?? spot - atr;
  const tenkan = priceInd?.tenkan?.[k] ?? spot;
  const kijun = priceInd?.kijun?.[k] ?? spot;
  const cloudTop =
    priceInd?.spanA?.[k] != null && priceInd?.spanB?.[k] != null
      ? Math.max(priceInd.spanA[k], priceInd.spanB[k])
      : spot;
  const cloudBot =
    priceInd?.spanA?.[k] != null && priceInd?.spanB?.[k] != null
      ? Math.min(priceInd.spanA[k], priceInd.spanB[k])
      : spot;
  const kcUp = priceInd?.kcUp?.[k] ?? spot + atr * 2;
  const kcLo = priceInd?.kcLo?.[k] ?? spot - atr * 2;

  // --------------------------------------------------------------------------
  // 1. Historical Candle Shape Analog Matching (-100..+100)
  // --------------------------------------------------------------------------
  const analogs = computeHistoricalPatternAnalogs(candles, horizonBars);
  let analogScore = 0;
  if (analogs) {
    const winSkew = (analogs.bullWinRatePct - 50) * 1.4;
    const medAtrPct = (atr / spot) * 100;
    const retZ = clamp(analogs.medianForwardPct / Math.max(0.4, medAtrPct * 1.8), -2, 2) * 32;
    const simConfidence = clamp((analogs.avgSimilarityPct - 60) / 30, 0.4, 1.15);
    analogScore = clamp(Math.round((winSkew * 0.5 + retZ * 0.5) * simConfidence), -100, 100);
  }

  // --------------------------------------------------------------------------
  // 2. Multi-Pattern & Empirical Hit-Rate Confluence (-100..+100)
  // --------------------------------------------------------------------------
  const recentPats = (res?.patterns || [])
    .filter((p) => k - p.i <= 10)
    .sort((a, b) => b.i - a.i || b.score - a.score);

  const uniquePatterns: Pattern[] = [];
  const seenNames = new Set<string>();
  for (const p of recentPats) {
    if (!seenNames.has(p.name)) {
      seenNames.add(p.name);
      uniquePatterns.push(p);
      if (uniquePatterns.length >= 4) break;
    }
  }

  const activePatterns: ActivePatternInsight[] = uniquePatterns.map((p) => {
    const conf = computePatternTargetConfidence(candles, res, p);
    return {
      name: p.name,
      category: patternCategory(p),
      direction: p.dir > 0 ? 'Bullish' : p.dir < 0 ? 'Bearish' : 'Neutral',
      score: p.score,
      barsAgo: Math.max(0, k - p.i),
      likelihoodPct: conf ? conf.likelihoodPct : null,
      targetPrice: conf ? conf.targetPrice : null,
      avgBarsToTarget: conf ? conf.avgBarsToTarget : null,
      sampleLabel: conf ? conf.scopeLabel : 'Recent signal',
    };
  });

  const latestCandleSignals = activePatterns
    .slice(0, 3)
    .map(
      (p) =>
        `${p.name} (${p.direction === 'Bullish' ? 'Bull' : p.direction === 'Bearish' ? 'Bear' : 'Neu'} ${p.likelihoodPct != null ? `${p.likelihoodPct}% hit` : p.score})`
    );

  let patternScore = 0;
  if (ev) {
    patternScore += clamp((ev.bu - ev.be) * 1.25, -55, 55);
  }
  if (activePatterns.length) {
    let weightedPat = 0;
    let totalW = 0;
    activePatterns.forEach((ap, idx) => {
      const recencyW = idx === 0 ? 1 : idx === 1 ? 0.65 : 0.4;
      const edgeBoost = ap.likelihoodPct != null ? clamp((ap.likelihoodPct - 42) / 35, 0.5, 1.45) : 0.9;
      const d = ap.direction === 'Bullish' ? 1 : ap.direction === 'Bearish' ? -1 : 0;
      weightedPat += d * (ap.score * 0.55) * edgeBoost * recencyW;
      totalW += recencyW;
    });
    patternScore += clamp(weightedPat / Math.max(1, totalW), -50, 50);
  }

  const barRange = Math.max(1e-9, bar.h - bar.l);
  const lowerWickPct = (Math.min(bar.o, bar.c) - bar.l) / barRange;
  const upperWickPct = (bar.h - Math.max(bar.o, bar.c)) / barRange;
  const clv = ((bar.c - bar.l) / barRange) * 2 - 1;
  if (lowerWickPct > 0.52) patternScore += 14;
  if (upperWickPct > 0.52) patternScore -= 14;
  patternScore += clv * 10;
  patternScore = clamp(Math.round(patternScore), -100, 100);

  // --------------------------------------------------------------------------
  // 3. Trend Ribbon, SuperTrend, PSAR & Ichimoku Cloud (-100..+100)
  // --------------------------------------------------------------------------
  let trendScore = 0;
  let ribbonAlign = 0;
  if (spot > e9) ribbonAlign++; else ribbonAlign--;
  if (e9 > e20) ribbonAlign++; else ribbonAlign--;
  if (e20 > e50) ribbonAlign++; else ribbonAlign--;
  if (e50 > e100) ribbonAlign++; else ribbonAlign--;
  if (e100 > e200) ribbonAlign++; else ribbonAlign--;

  trendScore += ribbonAlign * 8;
  if (superDir > 0) trendScore += 20;
  else if (superDir < 0) trendScore -= 20;

  if (psarDir > 0) trendScore += 12;
  else if (psarDir < 0) trendScore -= 12;

  if (spot > cloudTop) trendScore += 14;
  else if (spot < cloudBot) trendScore -= 14;

  if (tenkan > kijun) trendScore += 10;
  else if (tenkan < kijun) trendScore -= 10;

  trendScore = clamp(Math.round(trendScore), -100, 100);
  const ribbonLabel =
    ribbonAlign >= 4
      ? 'Full Bull Ribbon'
      : ribbonAlign <= -4
        ? 'Full Bear Ribbon'
        : ribbonAlign >= 2
          ? 'Bullish Leaning'
          : ribbonAlign <= -2
            ? 'Bearish Leaning'
            : 'Mixed / Crossing';

  // --------------------------------------------------------------------------
  // 4. HMA(20), VWMA(20) & Volatility Band Dynamics (-100..+100)
  // --------------------------------------------------------------------------
  let bandHmaScore = 0;
  if (spot > hma20 && hma20 >= hma20Prev) bandHmaScore += 32;
  else if (spot < hma20 && hma20 <= hma20Prev) bandHmaScore -= 32;
  else if (spot > hma20) bandHmaScore += 14;
  else bandHmaScore -= 14;

  if (vwma20 > sma20) bandHmaScore += 20;
  else if (vwma20 < sma20) bandHmaScore -= 20;

  if (spot > vwap && spot <= vwapUp) bandHmaScore += 18;
  else if (spot < vwap && spot >= vwapLo) bandHmaScore -= 18;
  else if (spot > kcUp && rsi > 74) bandHmaScore -= 22;
  else if (spot < kcLo && rsi < 26) bandHmaScore += 22;

  bandHmaScore = clamp(Math.round(bandHmaScore), -100, 100);

  // --------------------------------------------------------------------------
  // 5. Multi-Oscillator Consensus (StochRSI, Stoch, CCI, Williams %R, TSI, UO)
  // --------------------------------------------------------------------------
  let oscConsensusScore = 0;
  // Stoch RSI cross & zone
  if (stochRsiK > stochRsiD && stochRsiK < 82) oscConsensusScore += 18;
  else if (stochRsiK < stochRsiD && stochRsiK > 18) oscConsensusScore -= 18;
  if (stochRsiK <= 15 && stochRsiK > stochRsiD) oscConsensusScore += 12;
  else if (stochRsiK >= 85 && stochRsiK < stochRsiD) oscConsensusScore -= 12;

  // CCI (20)
  if (cci > 50 && cci <= 180) oscConsensusScore += 18;
  else if (cci > 210) oscConsensusScore -= 14;
  else if (cci < -50 && cci >= -180) oscConsensusScore -= 18;
  else if (cci < -210) oscConsensusScore += 14;

  // Williams %R
  if (wr > -45 && wr < -12) oscConsensusScore += 14;
  else if (wr < -55 && wr > -88) oscConsensusScore -= 14;
  else if (wr <= -88) oscConsensusScore += 12;
  else if (wr >= -12) oscConsensusScore -= 12;

  // TSI (25, 13, 7)
  if (tsi > tsiSig && tsi > 0) oscConsensusScore += 20;
  else if (tsi > tsiSig) oscConsensusScore += 10;
  else if (tsi < tsiSig && tsi < 0) oscConsensusScore -= 20;
  else if (tsi < tsiSig) oscConsensusScore -= 10;

  // Awesome Osc + UO + CMO
  if (ao > 0 && ao >= aoPrev) oscConsensusScore += 12;
  else if (ao < 0 && ao <= aoPrev) oscConsensusScore -= 12;
  if (uo > 56) oscConsensusScore += 10;
  else if (uo < 44) oscConsensusScore -= 10;
  oscConsensusScore += clamp(cmo * 0.2, -12, 12);

  oscConsensusScore = clamp(Math.round(oscConsensusScore), -100, 100);

  // --------------------------------------------------------------------------
  // 6. Directional Trend Power (ADX, Aroon, Vortex VI+/VI-, TRIX)
  // --------------------------------------------------------------------------
  let directionalScore = 0;
  if (adx >= 22) directionalScore += pdi >= mdi ? 28 : -28;
  if (aroonUp > aroonDn + 20) directionalScore += 24;
  else if (aroonDn > aroonUp + 20) directionalScore -= 24;
  if (viPlus > viMinus + 0.06) directionalScore += 24;
  else if (viMinus > viPlus + 0.06) directionalScore -= 24;
  if (trix > trixSig) directionalScore += 20;
  else if (trix < trixSig) directionalScore -= 20;
  directionalScore = clamp(Math.round(directionalScore), -100, 100);

  // --------------------------------------------------------------------------
  // 7. Institutional Volume Pressure (OBV, Force Index, Chaikin Osc, CMF, BOP)
  // --------------------------------------------------------------------------
  let volumePressureScore = 0;
  if (obvNow > obvEma && obvNow > obvPrev) volumePressureScore += 28;
  else if (obvNow < obvEma && obvNow < obvPrev) volumePressureScore -= 28;
  if (cko > 0) volumePressureScore += 18;
  else if (cko < 0) volumePressureScore -= 18;
  if (efi > 0) volumePressureScore += 18;
  else if (efi < 0) volumePressureScore -= 18;
  volumePressureScore += clamp(cmf * 95, -20, 20);
  volumePressureScore += clamp(bop * 45, -18, 18);
  volumePressureScore = clamp(Math.round(volumePressureScore), -100, 100);

  // --------------------------------------------------------------------------
  // 8. Zero-Leakage 4× Higher-Timeframe (HTF) Context
  // --------------------------------------------------------------------------
  const htfRaw = computeHtfContext(candles, tf);

  // --------------------------------------------------------------------------
  // 9. Linear Regression Slope, R² Quality & Efficiency Ratio (-100..+100)
  // --------------------------------------------------------------------------
  const lookback = Math.min(n, horizon === 'short' ? 18 : horizon === 'macro' ? 42 : 28);
  const closes = closesAll.slice(-lookback);
  const reg = linearRegressionStats(closes);
  const effRatio = computeEfficiencyRatio(closesAll, Math.min(20, n - 2));
  const regEndPrice = reg.intercept + reg.slope * (closes.length - 1);
  const regSlopeAtr = reg.slope / Math.max(1e-9, atr);
  const zStretch = reg.stdErr > 0 ? (spot - regEndPrice) / reg.stdErr : 0;

  const trendQualityMult = 0.55 + reg.r2 * 0.4 + effRatio * 0.3;
  let regScore = clamp(regSlopeAtr * 205 * trendQualityMult, -90, 90);
  if (Math.abs(zStretch) > 1.85) {
    regScore -= Math.sign(zStretch) * clamp((Math.abs(zStretch) - 1.85) * 32, 0, 42);
  }
  regScore = clamp(Math.round(regScore), -100, 100);

  // --------------------------------------------------------------------------
  // 10. RSI & MACD Divergence Detector (-100..+100)
  // --------------------------------------------------------------------------
  const divergence = detectOscillatorDivergence(candles, res?.rsi || [], ind?.hist || []);
  const divScore = clamp(Math.round(divergence.strength), -100, 100);

  // --------------------------------------------------------------------------
  // 11. Volatility & Liquidity Sweep Factor (-100..+100)
  // --------------------------------------------------------------------------
  let sweepScore = 0;
  const recentSweeps = (smc?.sweeps || []).filter((s) => k - s.i <= 14);
  const lastSweep = recentSweeps.length ? recentSweeps[recentSweeps.length - 1] : null;
  if (lastSweep) {
    const ageDecay = 1 - (k - lastSweep.i) / 20;
    sweepScore += (lastSweep.type === 'low' ? 68 : -68) * clamp(ageDecay, 0.45, 1);
  }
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
    sweepScore += sqzVal >= 0 ? 14 : -14;
  }
  sweepScore = clamp(Math.round(sweepScore), -100, 100);

  // --------------------------------------------------------------------------
  // 12. SMC / ICT Structure Factor (-100..+100)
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
  // 13. Support / Resistance, Volume Profile & Fibonacci Confluence
  // --------------------------------------------------------------------------
  const fib = computeFibStructure(candles, spot);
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

  const fibBelow = fib
    ? [fib.retracement382, fib.retracement500, fib.retracement618, fib.swingLow, fib.ext1272].filter(
        (p) => p < spot * 0.9985
      )
    : [];
  const fibAbove = fib
    ? [fib.retracement382, fib.retracement500, fib.retracement618, fib.swingHigh, fib.ext1272].filter(
        (p) => p > spot * 1.0015
      )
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
    ...fibBelow,
    ...(extraStats?.val && extraStats.val < spot ? [extraStats.val] : []),
  ]
    .filter((p) => Number.isFinite(p) && p > 0 && p < spot)
    .sort((a, b) => b - a);

  const aboveLevels = [
    ...(extraStats?.above || []).map((x) => x.p),
    ...majorAbove,
    ...swingHighs,
    ...pivotAbove,
    ...fibAbove,
    ...(extraStats?.vah && extraStats.vah > spot ? [extraStats.vah] : []),
  ]
    .filter((p) => Number.isFinite(p) && p > spot)
    .sort((a, b) => a - b);

  const supportLevel = belowLevels[0] ?? Math.max(0.0001, spot - atr * 1.6);
  const resistanceLevel = aboveLevels[0] ?? spot + atr * 1.6;
  const distSupAtr = (spot - supportLevel) / atr;
  const distResAtr = (resistanceLevel - spot) / atr;

  let srScore = 0;
  if (distResAtr > distSupAtr * 1.25 && distSupAtr <= 1.5) srScore += 42;
  else if (distSupAtr > distResAtr * 1.25 && distResAtr <= 1.5) srScore -= 42;
  if (extraStats?.pocP) {
    if (spot > extraStats.vah) srScore += 28;
    else if (spot < extraStats.val) srScore -= 28;
    else srScore += spot >= extraStats.pocP ? 10 : -10;
  }
  if (fib) {
    const inGoldenRet =
      spot >= Math.min(fib.retracement382, fib.retracement618) &&
      spot <= Math.max(fib.retracement382, fib.retracement618);
    if (inGoldenRet) srScore += fib.trendDir === 'UP' ? 18 : -18;
  }
  srScore = clamp(Math.round(srScore), -100, 100);

  // --------------------------------------------------------------------------
  // 14. Range, Donchian Channel & Compression Regime
  // --------------------------------------------------------------------------
  const dcHi = priceInd?.dcHi?.[k] ?? Math.max(...candles.slice(-20).map((b) => b.h));
  const dcLo = priceInd?.dcLo?.[k] ?? Math.min(...candles.slice(-20).map((b) => b.l));
  const dcSpan = Math.max(1e-9, dcHi - dcLo);
  const donchianPosPct = Math.round(clamp((spot - dcLo) / dcSpan, 0, 1) * 100);

  let rangeScore = 0;
  if (adx >= 24) {
    rangeScore += pdi >= mdi ? 55 : -55;
  } else {
    if (donchianPosPct <= 20) rangeScore += 32;
    else if (donchianPosPct >= 80) rangeScore -= 32;
  }
  if (sqzOn) {
    rangeScore += sqzVal >= 0 ? 22 : -22;
  }
  rangeScore = clamp(Math.round(rangeScore), -100, 100);

  // --------------------------------------------------------------------------
  // 15. Level Breakout Probability & Volume Confirmation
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
  // 16. Core Momentum (RSI, MACD Hist, ROC, MFI) & Hist Odds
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

  flowScore += spot >= vwap ? 16 : -16;
  flowScore += clamp(roc * 4, -14, 14);
  if (mfi > 62) flowScore += 12;
  else if (mfi < 38) flowScore -= 12;
  flowScore = clamp(Math.round(flowScore), -100, 100);

  const recentDir = spot >= candles[Math.max(0, k - 4)].c ? 1 : -1;
  let oddsScore = clamp(recentDir * (volRatio - 0.9) * 42, -40, 40);
  const odds = oddsForecast(candles, res);
  if (odds && odds.n >= 5) {
    oddsScore += clamp((odds.up - 0.5) * 140, -60, 60);
  }
  oddsScore = clamp(Math.round(oddsScore), -100, 100);

  // --------------------------------------------------------------------------
  // Regime Detection & Regime-Adaptive Weighted Composite Score (16 Quant Engines)
  // --------------------------------------------------------------------------
  const regime: MarketSituationSnapshot['regime'] =
    sqzOn || bbPctl <= 22
      ? 'Coiled Squeeze'
      : topCand && Math.abs(topCand.distAtr) <= 1.1 && topCand.breakoutProbPct >= 58
        ? 'Breakout Watch'
        : adx >= 23 && trendScore >= 24
          ? 'Trending Bull'
          : adx >= 23 && trendScore <= -24
            ? 'Trending Bear'
            : 'Range / Chop';

  const isSqueezeOrBreakoutRegime = regime === 'Coiled Squeeze' || regime === 'Breakout Watch';
  const isStrongTrendRegime =
    regime === 'Trending Bull' ||
    regime === 'Trending Bear' ||
    (adx >= 24 && (effRatio >= 0.30 || reg.r2 >= 0.45));

  const regimeWeightMode = isSqueezeOrBreakoutRegime
    ? 'Breakout / Squeeze'
    : isStrongTrendRegime
      ? 'Trend-Following'
      : 'Range / Mean-Reversion';

  const rawWeights = {
    trend: 0.10 * (isStrongTrendRegime ? 1.35 : isSqueezeOrBreakoutRegime ? 0.90 : 0.65),
    htf: 0.08 * (isStrongTrendRegime ? 1.30 : isSqueezeOrBreakoutRegime ? 0.95 : 0.75),
    analog: 0.08 * (isSqueezeOrBreakoutRegime ? 0.95 : isStrongTrendRegime ? 0.90 : 1.25),
    smc: 0.08 * (isSqueezeOrBreakoutRegime ? 1.25 : 1.00),
    pattern: 0.08 * (isSqueezeOrBreakoutRegime ? 1.05 : isStrongTrendRegime ? 0.85 : 1.20),
    oscConsensus: 0.07 * (isStrongTrendRegime ? 0.60 : isSqueezeOrBreakoutRegime ? 0.75 : 1.45),
    directional: 0.07 * (isStrongTrendRegime ? 1.35 : isSqueezeOrBreakoutRegime ? 1.00 : 0.65),
    volumePressure: 0.07 * (isSqueezeOrBreakoutRegime ? 1.35 : isStrongTrendRegime ? 1.10 : 0.90),
    bandHma: 0.06 * (isStrongTrendRegime ? 1.25 : 0.90),
    sweep: 0.06 * (isSqueezeOrBreakoutRegime ? 1.40 : isStrongTrendRegime ? 0.85 : 1.15),
    breakout: 0.06 * (isSqueezeOrBreakoutRegime ? 1.55 : isStrongTrendRegime ? 1.00 : 0.85),
    reg: 0.06 * (isStrongTrendRegime ? 1.25 : 0.80),
    div: 0.05 * (isStrongTrendRegime ? 0.75 : isSqueezeOrBreakoutRegime ? 0.85 : 1.45),
    sr: 0.04 * (isStrongTrendRegime ? 0.70 : isSqueezeOrBreakoutRegime ? 1.00 : 1.55),
    flow: 0.02 * (isStrongTrendRegime ? 0.85 : 1.25),
    range: 0.01 * (isStrongTrendRegime ? 0.50 : 1.40),
    odds: 0.01 * (isStrongTrendRegime ? 0.90 : 1.20),
  };

  const weightSum = Object.values(rawWeights).reduce((acc, v) => acc + v, 0) || 1;
  const weights = {
    trend: rawWeights.trend / weightSum,
    htf: rawWeights.htf / weightSum,
    analog: rawWeights.analog / weightSum,
    smc: rawWeights.smc / weightSum,
    pattern: rawWeights.pattern / weightSum,
    oscConsensus: rawWeights.oscConsensus / weightSum,
    directional: rawWeights.directional / weightSum,
    volumePressure: rawWeights.volumePressure / weightSum,
    bandHma: rawWeights.bandHma / weightSum,
    sweep: rawWeights.sweep / weightSum,
    breakout: rawWeights.breakout / weightSum,
    reg: rawWeights.reg / weightSum,
    div: rawWeights.div / weightSum,
    sr: rawWeights.sr / weightSum,
    flow: rawWeights.flow / weightSum,
    range: rawWeights.range / weightSum,
    odds: rawWeights.odds / weightSum,
  };

  const compositeScore = clamp(
    Math.round(
      trendScore * weights.trend +
        htfRaw.score * weights.htf +
        analogScore * weights.analog +
        smcScore * weights.smc +
        patternScore * weights.pattern +
        oscConsensusScore * weights.oscConsensus +
        directionalScore * weights.directional +
        volumePressureScore * weights.volumePressure +
        bandHmaScore * weights.bandHma +
        sweepScore * weights.sweep +
        breakoutScore * weights.breakout +
        regScore * weights.reg +
        divScore * weights.div +
        srScore * weights.sr +
        flowScore * weights.flow +
        rangeScore * weights.range +
        oddsScore * weights.odds
    ),
    -100,
    100
  );

  const bias: QuantPriceForecast['bias'] =
    compositeScore >= 12 ? 'BULLISH' : compositeScore <= -12 ? 'BEARISH' : 'NEUTRAL';

  const htfAlignment: HtfAlignmentAnalysis = {
    ...htfRaw,
    alignedWithLtf:
      bias === 'NEUTRAL' ||
      htfRaw.trendBias === 'NEUTRAL' ||
      htfRaw.trendBias === bias,
  };

  const allScores = [
    trendScore,
    htfRaw.score,
    analogScore,
    smcScore,
    patternScore,
    oscConsensusScore,
    directionalScore,
    volumePressureScore,
    bandHmaScore,
    sweepScore,
    breakoutScore,
    regScore,
    divScore,
    srScore,
    flowScore,
    oddsScore,
  ];
  const alignedCount = allScores.filter((s) =>
    bias === 'BULLISH' ? s >= 12 : bias === 'BEARISH' ? s <= -12 : Math.abs(s) <= 22
  ).length;
  const squeezeBonus = sqzOn || bbPctl <= 25 ? 3 : 0;
  const qualityBonus = reg.r2 >= 0.55 || effRatio >= 0.35 ? 3 : 0;
  const analogBonus = analogs && analogs.sampleCount >= 3 ? 2 : 0;
  const htfBonus = htfAlignment.alignedWithLtf && htfRaw.trendBias !== 'NEUTRAL' ? 3 : -2;
  const confidencePct = clamp(
    Math.round(
      36 +
        Math.abs(compositeScore) * 0.34 +
        alignedCount * 1.7 +
        squeezeBonus +
        qualityBonus +
        analogBonus +
        htfBonus
    ),
    36,
    95
  );

  // --------------------------------------------------------------------------
  // Full 24-Indicator Live Scorecard (MAs, Oscillators, Trend & Volume Flow)
  // --------------------------------------------------------------------------
  const maSignal = (maVal: number | null, label: string): 'BUY' | 'SELL' | 'NEUTRAL' => {
    if (maVal == null || !(maVal > 0)) return 'NEUTRAL';
    const pctDiff = ((spot - maVal) / spot) * 100;
    if (Math.abs(pctDiff) < (label === 'EMA 9' ? 0.05 : 0.08)) return 'NEUTRAL';
    return spot > maVal ? 'BUY' : 'SELL';
  };

  const indicatorItems: IndicatorReadoutItem[] = [
    // Moving Averages & Trend Overlays (8)
    {
      id: 'ind-ema9',
      name: 'EMA 9',
      group: 'ma',
      valueText: fp(e9),
      signal: maSignal(e9, 'EMA 9'),
      note: spot >= e9 ? 'Short-term momentum bullish' : 'Below fast 9 EMA',
    },
    {
      id: 'ind-ema20',
      name: 'EMA 20',
      group: 'ma',
      valueText: fp(e20),
      signal: maSignal(e20, 'EMA 20'),
      note: spot >= e20 ? 'Holding dynamic swing support' : 'Below 20 EMA mean',
    },
    {
      id: 'ind-ema50',
      name: 'EMA 50',
      group: 'ma',
      valueText: fp(e50),
      signal: maSignal(e50, 'EMA 50'),
      note: spot >= e50 ? 'Medium-term structure up' : 'Below 50 EMA resistance',
    },
    {
      id: 'ind-ema200',
      name: 'EMA 200',
      group: 'ma',
      valueText: fp(e200),
      signal: maSignal(e200, 'EMA 200'),
      note: spot >= e200 ? 'Macro bull regime' : 'Below 200 EMA regime filter',
    },
    {
      id: 'ind-hma20',
      name: 'HMA (20)',
      group: 'ma',
      valueText: fp(hma20),
      signal: spot > hma20 && hma20 >= hma20Prev ? 'BUY' : spot < hma20 && hma20 <= hma20Prev ? 'SELL' : 'NEUTRAL',
      note: hma20 >= hma20Prev ? 'Hull slope rising' : 'Hull slope falling',
    },
    {
      id: 'ind-vwma20',
      name: 'VWMA (20)',
      group: 'ma',
      valueText: fp(vwma20),
      signal: vwma20 > sma20 && spot > vwma20 ? 'BUY' : vwma20 < sma20 && spot < vwma20 ? 'SELL' : 'NEUTRAL',
      note: vwma20 >= sma20 ? 'Volume leading upside vs SMA20' : 'Volume weighting bearish',
    },
    {
      id: 'ind-supertrend',
      name: 'SuperTrend',
      group: 'ma',
      valueText: superDir > 0 ? 'Bullish' : superDir < 0 ? 'Bearish' : 'Flat',
      signal: superDir > 0 ? 'BUY' : superDir < 0 ? 'SELL' : 'NEUTRAL',
      note: superDir > 0 ? 'ATR trailing support active' : 'ATR trailing resistance active',
    },
    {
      id: 'ind-ichimoku',
      name: 'Ichimoku Cloud',
      group: 'ma',
      valueText: spot > cloudTop ? 'Above' : spot < cloudBot ? 'Below' : 'Inside',
      signal:
        spot > cloudTop && tenkan >= kijun
          ? 'BUY'
          : spot < cloudBot && tenkan <= kijun
            ? 'SELL'
            : 'NEUTRAL',
      note: `Tenkan ${tenkan >= kijun ? '>' : '<'} Kijun`,
    },

    // Momentum Oscillators (9)
    {
      id: 'ind-rsi',
      name: 'RSI (14)',
      group: 'osc',
      valueText: rsi.toFixed(1),
      signal: rsi >= 54 && rsi <= 72 ? 'BUY' : rsi < 28 ? 'BUY' : rsi <= 46 && rsi >= 28 ? 'SELL' : rsi > 76 ? 'SELL' : 'NEUTRAL',
      note: rsi > 70 ? 'Overbought momentum' : rsi < 30 ? 'Oversold zone' : 'Trend momentum zone',
    },
    {
      id: 'ind-macd',
      name: 'MACD (12,26,9)',
      group: 'osc',
      valueText: `${macdHist >= 0 ? '+' : ''}${fp(Math.abs(macdHist))}`,
      signal: macdHist > 0 && macdHist >= macdHistPrev ? 'BUY' : macdHist < 0 && macdHist <= macdHistPrev ? 'SELL' : 'NEUTRAL',
      note: macdHist >= macdHistPrev ? 'Histogram expanding up' : 'Histogram weakening',
    },
    {
      id: 'ind-stochrsi',
      name: 'Stoch RSI',
      group: 'osc',
      valueText: `${stochRsiK.toFixed(0)}/${stochRsiD.toFixed(0)}`,
      signal: stochRsiK > stochRsiD && stochRsiK < 85 ? 'BUY' : stochRsiK < stochRsiD && stochRsiK > 15 ? 'SELL' : 'NEUTRAL',
      note: stochRsiK > stochRsiD ? 'K crossed above D' : 'K below D',
    },
    {
      id: 'ind-stoch',
      name: 'Stochastic (14)',
      group: 'osc',
      valueText: `${stK.toFixed(0)}/${stD.toFixed(0)}`,
      signal: stK > stD && stK < 80 ? 'BUY' : stK < stD && stK > 20 ? 'SELL' : 'NEUTRAL',
      note: stK < 20 ? 'Oversold reversal watch' : stK > 80 ? 'Overbought extension' : 'Mid oscillator',
    },
    {
      id: 'ind-cci',
      name: 'CCI (20)',
      group: 'osc',
      valueText: cci.toFixed(0),
      signal: cci > 60 && cci <= 190 ? 'BUY' : cci < -200 ? 'BUY' : cci < -60 && cci >= -190 ? 'SELL' : cci > 200 ? 'SELL' : 'NEUTRAL',
      note: Math.abs(cci) > 100 ? 'Strong directional impulse' : 'Mean-reverting range',
    },
    {
      id: 'ind-wr',
      name: 'Williams %R',
      group: 'osc',
      valueText: wr.toFixed(0),
      signal: wr > -45 && wr < -10 ? 'BUY' : wr <= -88 ? 'BUY' : wr < -55 && wr > -90 ? 'SELL' : wr >= -10 ? 'SELL' : 'NEUTRAL',
      note: wr >= -20 ? 'Near high percentile' : wr <= -80 ? 'Near low percentile' : 'Balanced',
    },
    {
      id: 'ind-tsi',
      name: 'TSI (25,13)',
      group: 'osc',
      valueText: tsi.toFixed(1),
      signal: tsi > tsiSig ? 'BUY' : tsi < tsiSig ? 'SELL' : 'NEUTRAL',
      note: tsi >= 0 ? 'Positive double-smoothed drift' : 'Negative drift',
    },
    {
      id: 'ind-uo',
      name: 'Ultimate Osc',
      group: 'osc',
      valueText: uo.toFixed(1),
      signal: uo > 55 ? 'BUY' : uo < 45 ? 'SELL' : 'NEUTRAL',
      note: 'Multi-period buying pressure (7/14/28)',
    },
    {
      id: 'ind-ao',
      name: 'Awesome Osc',
      group: 'osc',
      valueText: ao >= 0 ? '+Bull' : '-Bear',
      signal: ao > 0 && ao >= aoPrev ? 'BUY' : ao < 0 && ao <= aoPrev ? 'SELL' : 'NEUTRAL',
      note: ao >= aoPrev ? 'Accelerating momentum' : 'Decelerating momentum',
    },

    // Trend Strength & Volume Flow (7)
    {
      id: 'ind-adx',
      name: 'ADX / DI (14)',
      group: 'flow',
      valueText: `${adx.toFixed(0)} (${pdi.toFixed(0)}/${mdi.toFixed(0)})`,
      signal: adx >= 20 ? (pdi > mdi ? 'BUY' : 'SELL') : 'NEUTRAL',
      note: adx >= 25 ? 'Strong directional trend' : 'Weak trend / range',
    },
    {
      id: 'ind-aroon',
      name: 'Aroon (14)',
      group: 'flow',
      valueText: `${aroonUp.toFixed(0)}/${aroonDn.toFixed(0)}`,
      signal: aroonUp > aroonDn + 15 ? 'BUY' : aroonDn > aroonUp + 15 ? 'SELL' : 'NEUTRAL',
      note: aroonUp >= 70 ? 'Fresh highs dominating' : aroonDn >= 70 ? 'Fresh lows dominating' : 'Consolidating',
    },
    {
      id: 'ind-vortex',
      name: 'Vortex (VI±)',
      group: 'flow',
      valueText: `${viPlus.toFixed(2)}/${viMinus.toFixed(2)}`,
      signal: viPlus > viMinus + 0.04 ? 'BUY' : viMinus > viPlus + 0.04 ? 'SELL' : 'NEUTRAL',
      note: viPlus > viMinus ? 'Positive vortex trend' : 'Negative vortex trend',
    },
    {
      id: 'ind-trix',
      name: 'TRIX (15)',
      group: 'flow',
      valueText: `${trix.toFixed(2)}`,
      signal: trix > trixSig ? 'BUY' : trix < trixSig ? 'SELL' : 'NEUTRAL',
      note: 'Triple-EMA trend filter',
    },
    {
      id: 'ind-obv',
      name: 'OBV Slope',
      group: 'flow',
      valueText: obvNow >= obvEma ? 'Above EMA' : 'Below EMA',
      signal: obvNow > obvEma && obvNow >= obvPrev ? 'BUY' : obvNow < obvEma && obvNow <= obvPrev ? 'SELL' : 'NEUTRAL',
      note: obvNow >= obvEma ? 'Net volume accumulation' : 'Net volume distribution',
    },
    {
      id: 'ind-cmf',
      name: 'CMF (20) / CKO',
      group: 'flow',
      valueText: `${cmf >= 0 ? '+' : ''}${cmf.toFixed(2)}`,
      signal: cmf > 0.04 && cko >= 0 ? 'BUY' : cmf < -0.04 && cko <= 0 ? 'SELL' : 'NEUTRAL',
      note: cko >= 0 ? 'Chaikin inflow positive' : 'Chaikin outflow negative',
    },
    {
      id: 'ind-bop',
      name: 'Force / BOP',
      group: 'flow',
      valueText: `${bop >= 0 ? '+' : ''}${bop.toFixed(2)}`,
      signal: bop > 0.08 && efi > 0 ? 'BUY' : bop < -0.08 && efi < 0 ? 'SELL' : 'NEUTRAL',
      note: `MFI ${mfi.toFixed(0)} · HV ${hv.toFixed(0)}%`,
    },
  ];

  const bullishCount = indicatorItems.filter((i) => i.signal === 'BUY').length;
  const bearishCount = indicatorItems.filter((i) => i.signal === 'SELL').length;
  const neutralCount = indicatorItems.length - bullishCount - bearishCount;

  const indicatorSummary: IndicatorConsensusSummary = {
    bullishCount,
    neutralCount,
    bearishCount,
    totalCount: indicatorItems.length,
    maVerdict: verdictFromItems(indicatorItems.filter((i) => i.group === 'ma')),
    oscVerdict: verdictFromItems(indicatorItems.filter((i) => i.group === 'osc')),
    flowVerdict: verdictFromItems(indicatorItems.filter((i) => i.group === 'flow')),
    items: indicatorItems,
  };

  // --------------------------------------------------------------------------
  // Multi-Engine Target Projection (Quant Envelope + Regression + Analog + Measured Pattern)
  // --------------------------------------------------------------------------
  const sqrtBars = Math.sqrt(horizonBars);
  const squeezeMult = sqzOn || bbPctl <= 25 ? 1.12 : 1;
  const volEnvelope =
    atr * sqrtBars * (horizon === 'short' ? 0.68 : horizon === 'macro' ? 0.78 : 0.72) * squeezeMult;
  const driftStrength = clamp(compositeScore / 100, -0.95, 0.95);
  let baseDelta = driftStrength * volEnvelope * 1.18;

  const regDelta =
    reg.slope *
    horizonBars *
    (horizon === 'short' ? 0.62 : horizon === 'macro' ? 0.32 : 0.48) *
    (0.6 + reg.r2 * 0.5);
  baseDelta = baseDelta * 0.74 + clamp(regDelta, -volEnvelope * 1.15, volEnvelope * 1.15) * 0.26;

  if (analogs && analogs.sampleCount >= 2) {
    const analogDelta = spot * (analogs.medianForwardPct / 100);
    baseDelta = baseDelta * 0.76 + clamp(analogDelta, -volEnvelope * 1.25, volEnvelope * 1.25) * 0.24;
  }

  if (odds && odds.n >= 8) {
    const oddsDelta = spot * odds.med * (horizonBars / 5) * 0.52;
    baseDelta = baseDelta * 0.85 + clamp(oddsDelta, -volEnvelope, volEnvelope) * 0.15;
  }

  const leadPat = activePatterns[0];
  if (
    leadPat &&
    leadPat.targetPrice != null &&
    ((bias === 'BULLISH' && leadPat.direction === 'Bullish') ||
      (bias === 'BEARISH' && leadPat.direction === 'Bearish'))
  ) {
    const patDelta = (leadPat.targetPrice - spot) * (horizon === 'short' ? 0.8 : 1.1);
    baseDelta = baseDelta * 0.84 + clamp(patDelta, -volEnvelope * 1.2, volEnvelope * 1.2) * 0.16;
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

  const oneSigmaPct = Number(((volEnvelope / spot) * 100).toFixed(2));
  const twoSigmaPct = Number((((volEnvelope * 1.96) / spot) * 100).toFixed(2));
  const expectedMove: ExpectedMoveEnvelope = {
    hvAnnualPct: Number(clamp(hv, 1, 400).toFixed(1)),
    atrPct: Number(((atr / spot) * 100).toFixed(2)),
    oneSigmaLow: Math.max(0.00001, spot - volEnvelope),
    oneSigmaHigh: spot + volEnvelope,
    twoSigmaLow: Math.max(0.00001, spot - volEnvelope * 1.96),
    twoSigmaHigh: spot + volEnvelope * 1.96,
    oneSigmaPct,
    twoSigmaPct,
  };

  // Ranked Key S/R + Institutional Pivot Ladder
  const rawLadder: PriceLadderLevel[] = [
    {
      label: 'Resistance 2 / R2',
      price: aboveLevels[1] ?? resistanceLevel + atr * 1.2,
      pctFromSpot: 0,
      side: 'res' as const,
    },
    {
      label: 'Key Resistance (R1)',
      price: resistanceLevel,
      pctFromSpot: 0,
      side: 'res' as const,
    },
    ...(vwapUp > spot * 1.001
      ? [{ label: 'VWAP +1σ Band', price: vwapUp, pctFromSpot: 0, side: 'res' as const }]
      : []),
    {
      label: 'Session VWAP / POC',
      price: extraStats?.pocP || vwap,
      pctFromSpot: 0,
      side: 'pivot' as const,
    },
    ...(vwapLo < spot * 0.999
      ? [{ label: 'VWAP -1σ Band', price: vwapLo, pctFromSpot: 0, side: 'sup' as const }]
      : []),
    {
      label: 'Key Support (S1)',
      price: supportLevel,
      pctFromSpot: 0,
      side: 'sup' as const,
    },
    {
      label: 'Support 2 / S2',
      price: belowLevels[1] ?? Math.max(0.00001, supportLevel - atr * 1.2),
      pctFromSpot: 0,
      side: 'sup' as const,
    },
  ]
    .map((lvl) => ({
      ...lvl,
      pctFromSpot: Number((((lvl.price - spot) / spot) * 100).toFixed(2)),
    }))
    .sort((a, b) => b.price - a.price);

  let entryZoneLow: number;
  let entryZoneHigh: number;
  let invalidationPrice: number;
  if (bias === 'BULLISH') {
    const anchor = nearBullZone
      ? nearBullZone.hi
      : spot > e20 && spot - e20 < atr * 1.6
        ? e20
        : spot - atr * 0.35;
    entryZoneLow = Math.max(0.00001, Math.min(anchor, spot) - atr * 0.25);
    entryZoneHigh = Math.max(entryZoneLow, spot + atr * 0.15);
    invalidationPrice = Math.max(0.00001, Math.min(supportLevel - atr * 0.45, spot - atr * 1.8));
  } else if (bias === 'BEARISH') {
    const anchor = nearBearZone
      ? nearBearZone.lo
      : spot < e20 && e20 - spot < atr * 1.6
        ? e20
        : spot + atr * 0.35;
    entryZoneLow = Math.max(0.00001, spot - atr * 0.15);
    entryZoneHigh = Math.max(entryZoneLow, Math.max(anchor, spot) + atr * 0.25);
    invalidationPrice = Math.max(resistanceLevel + atr * 0.45, spot + atr * 1.8);
  } else {
    entryZoneLow = Math.max(0.00001, supportLevel);
    entryZoneHigh = Math.max(entryZoneLow, supportLevel + atr * 0.45);
    invalidationPrice = Math.max(0.00001, supportLevel - atr * 0.65);
  }

  // --------------------------------------------------------------------------
  // 6-Step Pullback-Aware & Analog-Blended Trajectory Cone
  // --------------------------------------------------------------------------
  const trajectory: TrajectoryStep[] = [];
  const stretchPullbackDip =
    Math.abs(zStretch) > 1.25 ? clamp(-Math.sign(zStretch) * (Math.abs(zStretch) - 1.1) * 0.24, -0.35, 0.35) : 0;

  for (let s = 1; s <= 6; s++) {
    const frac = s / 6;
    const stepBar = Math.max(1, Math.round(horizonBars * frac));
    const curveFrac = Math.pow(frac, 0.9);
    const diffFrac = Math.sqrt(frac);

    const pullbackWave = Math.sin(frac * Math.PI) * (1 - frac) * stretchPullbackDip * atr * 1.9;
    let baseP = Math.max(0.00001, spot + (predictedTargetPrice - spot) * curveFrac + pullbackWave);

    let analogPrice: number | undefined;
    if (analogs && analogs.stepMedianReturnsPct[s - 1] != null) {
      analogPrice = Math.max(0.00001, spot * (1 + analogs.stepMedianReturnsPct[s - 1] / 100));
      const blendW = s === 6 ? 0.12 : 0.22;
      baseP = baseP * (1 - blendW) + analogPrice * blendW;
    }

    const bullP = Math.max(baseP, spot + (bullCaseTarget - spot) * diffFrac);
    const bearP = Math.max(0.00001, Math.min(baseP, spot + (bearCaseTarget - spot) * diffFrac));

    trajectory.push({
      stepLabel: `+${stepBar}b`,
      barsAhead: stepBar,
      basePrice: baseP,
      bullPrice: bullP,
      bearPrice: bearP,
      analogPrice,
    });
  }

  // --------------------------------------------------------------------------
  // 16 Detailed Factor Cards (grouped across Trend, Pattern, Structure, Flow)
  // --------------------------------------------------------------------------
  const wPct = (w: number) => Math.max(1, Math.round(w * 100));
  const factors: ForecastFactorScore[] = [
    {
      id: 'trend',
      name: 'EMA Ribbon & Ichimoku',
      category: 'trend',
      signal: signalOf(trendScore),
      score: trendScore,
      weightPct: wPct(weights.trend),
      summary: `${ribbonLabel} · ${superDir > 0 ? 'ST Bull' : 'ST Bear'}`,
      detail: `EMA9/20/50/100/200 (${ribbonAlign > 0 ? '+' : ''}${ribbonAlign}) · SuperTrend ${superDir > 0 ? 'Bull' : 'Bear'} · Cloud ${spot > cloudTop ? 'Above' : spot < cloudBot ? 'Below' : 'Inside'} · SMA50/200 ${sma50 > sma200 ? 'Golden' : 'Death'}`,
    },
    {
      id: 'htf',
      name: `${htfAlignment.tfLabel} Alignment`,
      category: 'trend',
      signal: signalOf(htfAlignment.score),
      score: htfAlignment.score,
      weightPct: wPct(weights.htf),
      summary: `${htfAlignment.trendBias} · RSI ${htfAlignment.htfRsi.toFixed(0)}`,
      detail: `${htfAlignment.summary} · ${htfAlignment.alignedWithLtf ? 'Higher timeframe confirms setup' : 'Caution: higher timeframe counter-trend'}`,
    },
    {
      id: 'analog',
      name: 'Pattern Analogs',
      category: 'pattern',
      signal: signalOf(analogScore),
      score: analogScore,
      weightPct: wPct(weights.analog),
      summary: analogs
        ? `${analogs.sampleCount} matches (${analogs.avgSimilarityPct}% sim)`
        : 'Scanning history',
      detail: analogs
        ? `Top ${analogs.sampleCount} 14-bar shape matches (${analogs.avgSimilarityPct}% sim): ${analogs.bullWinRatePct}% finished higher, median ${analogs.medianForwardPct >= 0 ? '+' : ''}${analogs.medianForwardPct}%`
        : 'Not enough non-overlapping historical analogs (>=64% similarity) yet',
    },
    {
      id: 'oscConsensus',
      name: 'StochRSI · CCI · W%R · TSI',
      category: 'flow',
      signal: signalOf(oscConsensusScore),
      score: oscConsensusScore,
      weightPct: wPct(weights.oscConsensus),
      summary: `Stoch ${stochRsiK.toFixed(0)} · CCI ${cci.toFixed(0)}`,
      detail: `StochRSI ${stochRsiK.toFixed(0)}/${stochRsiD.toFixed(0)} · CCI ${cci.toFixed(0)} · W%R ${wr.toFixed(0)} · TSI ${tsi.toFixed(1)} · UO ${uo.toFixed(0)}`,
    },
    {
      id: 'directional',
      name: 'ADX · Aroon · Vortex · TRIX',
      category: 'trend',
      signal: signalOf(directionalScore),
      score: directionalScore,
      weightPct: wPct(weights.directional),
      summary: `ADX ${adx.toFixed(0)} · VI ${viPlus > viMinus ? '+' : '-'}`,
      detail: `ADX ${adx.toFixed(1)} (+DI ${pdi.toFixed(0)}/-DI ${mdi.toFixed(0)}) · Aroon ${aroonUp.toFixed(0)}/${aroonDn.toFixed(0)} · Vortex ${viPlus.toFixed(2)}/${viMinus.toFixed(2)} · TRIX ${trix >= trixSig ? 'Bull' : 'Bear'}`,
    },
    {
      id: 'volumePressure',
      name: 'OBV · Force · Chaikin · BOP',
      category: 'flow',
      signal: signalOf(volumePressureScore),
      score: volumePressureScore,
      weightPct: wPct(weights.volumePressure),
      summary: `${obvNow >= obvEma ? 'OBV Accum' : 'OBV Dist'} · BOP ${bop >= 0 ? '+' : ''}${bop.toFixed(2)}`,
      detail: `OBV ${obvNow >= obvEma ? '>EMA14' : '<EMA14'} · Chaikin ${cko >= 0 ? '+' : ''}${Math.round(cko)} · ForceIdx ${efi >= 0 ? '+' : ''}${Math.round(efi)} · CMF ${cmf >= 0 ? '+' : ''}${cmf.toFixed(2)}`,
    },
    {
      id: 'bandHma',
      name: 'HMA · VWMA · VWAP Bands',
      category: 'trend',
      signal: signalOf(bandHmaScore),
      score: bandHmaScore,
      weightPct: wPct(weights.bandHma),
      summary: `${spot >= hma20 ? '>HMA20' : '<HMA20'} · ${vwma20 >= sma20 ? 'VWMA Lead' : 'VWMA Lag'}`,
      detail: `HMA20 ${fp(hma20)} (${hma20 >= hma20Prev ? '↑' : '↓'}) · VWMA20 ${fp(vwma20)} vs SMA20 ${fp(sma20)} · VWAP ±1σ ${fp(vwapLo)}–${fp(vwapUp)}`,
    },
    {
      id: 'smc',
      name: 'SMC / ICT Structure',
      category: 'structure',
      signal: signalOf(smcScore),
      score: smcScore,
      weightPct: wPct(weights.smc),
      summary: `${ictZone} (${ictPct}%)`,
      detail: `${recentBrk ? `${recentBrk.kind} ${recentBrk.dir > 0 ? 'Bull' : 'Bear'} · ` : ''}${ictZone} · ${nearBullZone ? `${nearBullZone.kind} ${fp(nearBullZone.hi)}` : nearBearZone ? `${nearBearZone.kind} ${fp(nearBearZone.lo)}` : 'Balanced OB/FVG'}`,
    },
    {
      id: 'pattern',
      name: 'Patterns & Hit Rate',
      category: 'pattern',
      signal: signalOf(patternScore),
      score: patternScore,
      weightPct: wPct(weights.pattern),
      summary: activePatterns[0]
        ? `${activePatterns[0].name}${activePatterns[0].likelihoodPct != null ? ` (${activePatterns[0].likelihoodPct}%)` : ''}`
        : 'Price Action',
      detail: activePatterns.length
        ? `${activePatterns.map((p) => `${p.name} ${p.likelihoodPct != null ? `${p.likelihoodPct}% hit` : ''}`).join(' · ')}`
        : `No major pattern in 10 bars · CLV ${clv >= 0 ? '+' : ''}${Math.round(clv * 100)}%`,
    },
    {
      id: 'sweep',
      name: 'Volatility & Sweep',
      category: 'structure',
      signal: signalOf(sweepScore),
      score: sweepScore,
      weightPct: wPct(weights.sweep),
      summary: lastSweep ? `${lastSweep.type === 'low' ? 'Bull Sweep' : 'Bear Sweep'}` : volRegimeLabel,
      detail: `${sweepText} · HV ${hv.toFixed(0)}% · BB ${bbPctl}th pctl`,
    },
    {
      id: 'breakout',
      name: 'Level Breakout',
      category: 'structure',
      signal: signalOf(breakoutScore),
      score: breakoutScore,
      weightPct: wPct(weights.breakout),
      summary: `${breakoutProbPct}% Prob`,
      detail: `${breakoutText} · Vol ${volRatio.toFixed(2)}x`,
    },
    {
      id: 'reg',
      name: 'Reg R² & Efficiency',
      category: 'trend',
      signal: signalOf(regScore),
      score: regScore,
      weightPct: wPct(weights.reg),
      summary: `R² ${(reg.r2 * 100).toFixed(0)}% · ER ${(effRatio * 100).toFixed(0)}%`,
      detail: `${lookback}-bar slope ${regSlopeAtr >= 0 ? '+' : ''}${(regSlopeAtr * 100).toFixed(1)}% ATR/bar · R² ${(reg.r2 * 100).toFixed(0)}% · Z ${zStretch >= 0 ? '+' : ''}${zStretch.toFixed(1)}σ`,
    },
    {
      id: 'div',
      name: 'RSI / MACD Div',
      category: 'pattern',
      signal: signalOf(divScore),
      score: divScore,
      weightPct: wPct(weights.div),
      summary: divergence.kind === 'None' ? 'No Divergence' : divergence.kind,
      detail: divergence.summary,
    },
    {
      id: 'sr',
      name: 'S/R, POC & Fib',
      category: 'structure',
      signal: signalOf(srScore),
      score: srScore,
      weightPct: wPct(weights.sr),
      summary: `S ${fp(supportLevel)} · R ${fp(resistanceLevel)}`,
      detail: `Support ${fp(supportLevel)} (${distSupAtr.toFixed(1)} ATR) · Resist ${fp(resistanceLevel)} (${distResAtr.toFixed(1)} ATR)${fib ? ` · Fib61.8 ${fp(fib.retracement618)}` : ''}`,
    },
    {
      id: 'flow',
      name: 'RSI · MACD · ROC · MFI',
      category: 'flow',
      signal: signalOf(flowScore),
      score: flowScore,
      weightPct: wPct(weights.flow),
      summary: `RSI ${rsi.toFixed(0)} · ROC ${roc >= 0 ? '+' : ''}${roc.toFixed(1)}%`,
      detail: `RSI ${rsi.toFixed(1)} · MFI ${mfi.toFixed(0)} · ROC(12) ${roc >= 0 ? '+' : ''}${roc.toFixed(2)}% · VWAP ${fp(vwap)}`,
    },
    {
      id: 'odds',
      name: 'Hist Odds & Donchian',
      category: 'pattern',
      signal: signalOf(Math.round((oddsScore + rangeScore) / 2)),
      score: clamp(Math.round((oddsScore + rangeScore) / 2), -100, 100),
      weightPct: wPct(weights.odds + weights.range),
      summary: odds && odds.n >= 5 ? `${(odds.up * 100).toFixed(0)}% Up · ${donchianPosPct}% Rng` : `${donchianPosPct}% Range`,
      detail: `Donchian ${donchianPosPct}% (${fp(dcLo)}–${fp(dcHi)})${odds && odds.n >= 5 ? ` · Analog win ${(odds.up * 100).toFixed(0)}% (n=${odds.n})` : ''} · Vol ${volRatio.toFixed(2)}x`,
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
    primaryBias === 'SHORT' ? Math.max(0.00001, bearCaseTarget) : bullCaseTarget;
  const primaryRisk = Math.max(1e-9, Math.abs(spot - primaryStop));
  const primaryReward = Math.abs(primaryT1 - spot);

  const brkUpStop = Math.max(0.00001, resistanceLevel - atr * 0.9);
  const brkUpT1 = resistanceLevel + atr * 1.6;
  const brkUpT2 = Math.max(bullCaseTarget, fib ? fib.ext1272 : resistanceLevel + atr * 2.8);
  const brkUpRR =
    Math.abs(brkUpT1 - resistanceLevel) / Math.max(1e-9, Math.abs(resistanceLevel - brkUpStop));

  const brkDnStop = supportLevel + atr * 0.9;
  const brkDnT1 = Math.max(0.00001, supportLevel - atr * 1.6);
  const brkDnT2 = Math.max(0.00001, Math.min(bearCaseTarget, supportLevel - atr * 2.8));
  const brkDnRR =
    Math.abs(supportLevel - brkDnT1) / Math.max(1e-9, Math.abs(brkDnStop - supportLevel));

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
        bias === 'BULLISH'
          ? Math.max(breakoutProbPct, confidencePct - 4)
          : Math.min(52, 100 - confidencePct),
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
        bias === 'BEARISH'
          ? Math.max(breakoutProbPct, confidencePct - 4)
          : Math.min(52, 100 - confidencePct),
        22,
        84
      ),
    },
  ];

  const catalysts: string[] = [
    `Indicator Tally: ${bullishCount} Buy / ${neutralCount} Neutral / ${bearishCount} Sell (MAs: ${indicatorSummary.maVerdict}, Flow: ${indicatorSummary.flowVerdict}).`,
    analogs
      ? `Historical Analogs (${analogs.avgSimilarityPct}% match): ${analogs.bullWinRatePct}% of ${analogs.sampleCount} similar setups rose (median ${analogs.medianForwardPct >= 0 ? '+' : ''}${analogs.medianForwardPct}%).`
      : `HTF & Regression: ${htfAlignment.summary} · R² ${(reg.r2 * 100).toFixed(0)}%, ER ${(effRatio * 100).toFixed(0)}%.`,
    divergence.kind !== 'None'
      ? `Momentum Divergence: ${divergence.summary}.`
      : activePatterns.length
        ? `Pattern Edge: ${activePatterns[0].name}${activePatterns[0].likelihoodPct != null ? ` (${activePatterns[0].likelihoodPct}% hit)` : ''} · ${ictZone} (${ictPct}%).`
        : `SMC & Flow: ${ictZone} (${ictPct}%) · OBV ${obvNow >= obvEma ? 'Accumulating' : 'Distributing'}, Vortex ${viPlus > viMinus ? 'Bull' : 'Bear'}.`,
  ];

  const riskFactors: string[] = [
    !htfAlignment.alignedWithLtf && htfRaw.trendBias !== 'NEUTRAL'
      ? `Counter-Trend Warning: ${htfAlignment.tfLabel} leans ${htfRaw.trendBias} while LTF signals ${bias}.`
      : bias === 'BULLISH'
        ? `Break below ${fp(invalidationPrice)} invalidates bullish structure and opens Breakdown Short.`
        : bias === 'BEARISH'
          ? `Strong reclaim above ${fp(invalidationPrice)} traps shorts toward ${fp(bullCaseTarget)}.`
          : `Choppy range (${fp(dcLo)}–${fp(dcHi)}, R² ${(reg.r2 * 100).toFixed(0)}%) risks stop hunts until breakout.`,
    `1σ Expected Move: ±${oneSigmaPct}% (${fp(expectedMove.oneSigmaLow)}–${fp(expectedMove.oneSigmaHigh)}) · HV ${expectedMove.hvAnnualPct}% annualized.`,
  ];

  const validation = includeValidation
    ? computeForecastWalkForwardValidation({
        candles,
        horizonBars,
        res,
        ind,
        priceInd,
      })
    : null;

  const headline = `${symbol} · ${regime} · ${bias === 'BULLISH' ? 'Upside Bias' : bias === 'BEARISH' ? 'Downside Bias' : 'Range Neutral'} → ${fp(predictedTargetPrice)} (${predictedChangePct >= 0 ? '+' : ''}${predictedChangePct.toFixed(2)}%)`;

  const summary = `16-engine (${regimeWeightMode} weights) scores ${symbol} at ${compositeScore >= 0 ? '+' : ''}${compositeScore}/100 (${bullishCount}/${indicatorItems.length} indicators bullish, ${htfAlignment.tfLabel} ${htfRaw.trendBias}). ${analogs ? `Historical analogs (${analogs.avgSimilarityPct}% sim) project ${analogs.medianForwardPct >= 0 ? '+' : ''}${analogs.medianForwardPct}% median move. ` : ''}Base target ${fp(predictedTargetPrice)} within 1σ band ${fp(expectedMove.oneSigmaLow)}–${fp(expectedMove.oneSigmaHigh)}.`;

  const resultObj: QuantPriceForecast = {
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
      volatilityState: `${volRegimeLabel} · ATR ${fp(atr)} (${((atr / spot) * 100).toFixed(2)}%) · HV ${expectedMove.hvAnnualPct}%`,
      ictZone,
      ictRangePct: ictPct,
      latestStructure: recentBrk
        ? `${recentBrk.kind} ${recentBrk.dir > 0 ? 'Bullish' : 'Bearish'} @ ${fp(recentBrk.p)} (${k - recentBrk.i}b ago)`
        : smc
          ? `${smc.trend > 0 ? 'Bullish HH/HL' : smc.trend < 0 ? 'Bearish LH/LL' : 'Balanced Structure'}`
          : 'Structure neutral',
      latestSweep: sweepText,
      nearestBullFvgOrOb: nearBullZone
        ? `${nearBullZone.kind}: ${fp(nearBullZone.lo)}–${fp(nearBullZone.hi)}`
        : `Support @ ${fp(supportLevel)}`,
      nearestBearFvgOrOb: nearBearZone
        ? `${nearBearZone.kind}: ${fp(nearBearZone.lo)}–${fp(nearBearZone.hi)}`
        : `Resist @ ${fp(resistanceLevel)}`,
      donchianPosPct,
      donchianRangeText: `${fp(dcLo)} – ${fp(dcHi)}`,
      breakoutCandidateText: breakoutText,
      breakoutProbPct,
      latestCandleSignals,
      vwapBiasText: `${spot >= vwap ? 'Above' : 'Below'} VWAP (${fp(vwap)}) · HMA20 ${spot >= hma20 ? '>' : '<'}`,
      flowSummaryText: `RSI ${rsi.toFixed(0)} · StochRSI ${stochRsiK.toFixed(0)} · ADX ${adx.toFixed(0)} · Vol ${volRatio.toFixed(2)}x`,
      trendQualityText: `${ribbonLabel} · R² ${(reg.r2 * 100).toFixed(0)}% · ER ${(effRatio * 100).toFixed(0)}%`,
      divergenceText: divergence.summary,
    },
    factors,
    plans,
    catalysts,
    riskFactors,
    trajectory,
    analogs,
    activePatterns,
    divergence,
    fibonacci: fib,
    validation,
    indicatorSummary,
    htfAlignment,
    expectedMove,
    keyLevelsLadder: rawLadder,
    trendMetrics: {
      regR2: Number((reg.r2 * 100).toFixed(0)),
      efficiencyRatio: Number((effRatio * 100).toFixed(0)),
      emaRibbonScore: ribbonAlign,
      ribbonLabel,
    },
    generatedAt: bar.t || Date.now(),
  };

  if (!symCache) {
    symCache = new Map();
    QUANT_FORECAST_CACHE.set(candles, symCache);
  }
  symCache.set(cacheKey, resultObj);
  return resultObj;
}
