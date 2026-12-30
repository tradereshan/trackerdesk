import {
  Asset,
  BreakoutSetup,
  BreakoutStatus,
  BreakoutTimeframe,
  BrokerProfile,
  Candle,
  HistoricalBacktestSummary,
  HistoricalBreakoutOutcome,
  HistoricalBreakoutSignal,
  RiskRewardSuggestion,
  VolatilityAlertInfo,
  VolatilityRegime,
  VolumeConfirmation,
} from '../types';
import { loadKlines } from '../services/marketApi';
import { computePositionMetrics, getDefaultBrokerById } from './brokerConfig';
import { atrArr } from './indicators';
import { evaluateLocalSignalDecision } from './signalDecisionEngine';

export const SCAN_TIMEFRAMES: BreakoutTimeframe[] = ['5m', '15m', '1h', '4h', '1d'];

const TF_MS: Record<BreakoutTimeframe, number> = {
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

export function roundByRef(val: number, ref: number): number {
  if (!Number.isFinite(val)) return 0;
  const a = Math.abs(ref || val);
  const dec = a >= 1000 ? 2 : a >= 50 ? 2 : a >= 1 ? 3 : a >= 0.05 ? 4 : 6;
  return Number(val.toFixed(dec));
}

export function fmtSetupPrice(val: number): string {
  if (!Number.isFinite(val)) return '—';
  const a = Math.abs(val);
  if (a >= 1000) return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (a >= 50) return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (a >= 1) return val.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  if (a >= 0.05) return val.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  return val.toFixed(6);
}

function computeAtr14(candles: Candle[]): number {
  const n = candles.length;
  if (n < 3) return 0;
  const arr = atrArr(candles, 14);
  const val = arr[n - 1];
  return Number.isFinite(val) && val > 0 ? val : Math.max(0, candles[n - 1].h - candles[n - 1].l);
}

function trueRangeAt(candles: Candle[], i: number): number {
  const c = candles[i];
  if (i <= 0) return Math.max(0, c.h - c.l);
  const pc = candles[i - 1].c;
  return Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc));
}

export function computeVolatilityAlert(
  candles: Candle[],
  setup?: BreakoutSetup | null,
  precomputedAtr14?: number
): VolatilityAlertInfo {
  const n = candles.length;
  const fallbackAtr = setup?.atr14 ?? 0;
  const refPrice = n ? candles[n - 1].c : setup?.currentPrice || 1;

  if (n < 25) {
    const atrPct = refPrice > 0 ? Number(((fallbackAtr / refPrice) * 100).toFixed(2)) : 0;
    return {
      regime: 'NORMAL',
      isAlert: false,
      title: 'Normal Volatility',
      detail: 'Insufficient candle depth to measure volatility regime.',
      atr14: fallbackAtr,
      atrPct,
      atrExpansion: 1,
      barTrRatio: 1,
      bbWidthPct: 0,
      bbWidthPercentile: 50,
      slToAtrRatio: 1,
      slWarning: null,
    };
  }

  const atr14 =
    precomputedAtr14 != null && Number.isFinite(precomputedAtr14) && precomputedAtr14 > 0
      ? precomputedAtr14
      : computeAtr14(candles);
  const atrPct = refPrice > 0 ? Number(((atr14 / refPrice) * 100).toFixed(2)) : 0;

  // Short-term (5-bar) vs baseline (20-bar) ATR expansion
  let atr5Sum = 0;
  for (let i = Math.max(1, n - 5); i < n; i++) atr5Sum += trueRangeAt(candles, i);
  const atr5 = atr5Sum / Math.min(5, n - 1);

  let atr20Sum = 0;
  const baseStart = Math.max(1, n - 25);
  const baseEnd = Math.max(baseStart + 1, n - 5);
  for (let i = baseStart; i < baseEnd; i++) atr20Sum += trueRangeAt(candles, i);
  const atr20 = atr20Sum / Math.max(1, baseEnd - baseStart);

  const atrExpansion = atr20 > 0 ? Number((atr5 / atr20).toFixed(2)) : 1;
  const curTr = trueRangeAt(candles, n - 1);
  const barTrRatio = atr14 > 0 ? Number((curTr / atr14).toFixed(2)) : 1;

  // 20-bar Bollinger Band Width % and percentile over up to 80 recent bars
  const bbWidths: number[] = [];
  const bbStart = Math.max(19, n - 80);
  for (let i = bbStart; i < n; i++) {
    let mean = 0;
    for (let j = i - 19; j <= i; j++) mean += candles[j].c;
    mean /= 20;
    if (mean <= 0) continue;
    let varSum = 0;
    for (let j = i - 19; j <= i; j++) {
      const d = candles[j].c - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / 20);
    bbWidths.push(((4 * std) / mean) * 100);
  }
  const bbWidthPct = bbWidths.length ? Number(bbWidths[bbWidths.length - 1].toFixed(2)) : 0;
  const sortedBb = [...bbWidths].sort((a, b) => a - b);
  const rankIdx = sortedBb.findIndex((w) => w >= bbWidthPct);
  const bbWidthPercentile =
    sortedBb.length > 1
      ? Math.round(((rankIdx < 0 ? sortedBb.length - 1 : rankIdx) / (sortedBb.length - 1)) * 100)
      : 50;

  let regime: VolatilityRegime = 'NORMAL';
  if (atrExpansion >= 1.55 || barTrRatio >= 1.85) {
    regime = 'EXTREME_SPIKE';
  } else if (bbWidthPercentile <= 18) {
    regime = 'SQUEEZE';
  } else if (atrExpansion >= 1.25 || bbWidthPercentile >= 82) {
    regime = 'ELEVATED';
  }

  const slDist = setup ? Math.abs(setup.entryPrice - setup.stopLoss) : atr14;
  const slToAtrRatio = atr14 > 0 ? Number((slDist / atr14).toFixed(2)) : 1;

  let slWarning: string | null = null;
  if (setup && slToAtrRatio < 0.65 && (regime === 'EXTREME_SPIKE' || regime === 'ELEVATED')) {
    slWarning = `SL distance (${slToAtrRatio.toFixed(2)}× ATR) is tight vs ${atrExpansion.toFixed(2)}× ATR spike — wicks may hunt a $${setup.appliedRiskUsd.toFixed(2)} cap stop; consider scaling lot down.`;
  } else if (setup && slToAtrRatio < 0.5) {
    slWarning = `SL is only ${slToAtrRatio.toFixed(2)}× ATR(14) — normal candle noise could trigger early stop-out.`;
  }

  let title = 'Normal Volatility Regime';
  let detail = `ATR(14) ${atrPct.toFixed(2)}% · Expansion ${atrExpansion.toFixed(2)}x · BB Width ${bbWidthPercentile}th pct`;
  if (regime === 'EXTREME_SPIKE') {
    title = `Volatility Spike Alert (${atrExpansion.toFixed(2)}x ATR · Bar ${barTrRatio.toFixed(1)}x)`;
    detail = `Range expanded ${Math.round((atrExpansion - 1) * 100)}% above 20-bar baseline (ATR ${atrPct.toFixed(2)}%). Expect wide wicks and fast target/SL sweeps.`;
  } else if (regime === 'SQUEEZE') {
    title = `Volatility Squeeze Alert (${bbWidthPercentile}th pct BB Width)`;
    detail = `Bollinger Band Width compressed to ${bbWidthPct.toFixed(2)}% (${bbWidthPercentile}th pct) — high energy coiling ahead of an explosive breakout.`;
  } else if (regime === 'ELEVATED') {
    title = `Elevated Volatility (${atrExpansion.toFixed(2)}x ATR · ${bbWidthPercentile}th pct)`;
    detail = `Volatility trending above baseline (ATR ${atrPct.toFixed(2)}%). Monitor candle closes rather than intrabar wicks.`;
  }

  return {
    regime,
    isAlert: regime !== 'NORMAL',
    title,
    detail,
    atr14,
    atrPct,
    atrExpansion,
    barTrRatio,
    bbWidthPct,
    bbWidthPercentile,
    slToAtrRatio,
    slWarning,
  };
}

interface LevelCandidate {
  price: number;
  touches: number;
  lastIdx: number;
  firstIdx: number;
  touchTimes: number[];
}

function detectHorizontalLevels(candles: Candle[], atr14: number): {
  resistances: LevelCandidate[];
  supports: LevelCandidate[];
} {
  const n = candles.length;
  // Exclude the latest 2 bars from level construction so breakouts are tested against prior structure
  const endIdx = n - 2;
  if (endIdx < 20) return { resistances: [], supports: [] };

  const ref = candles[endIdx - 1].c || 1;
  const tol = Math.max(atr14 * 0.45, ref * 0.0028);
  const L = 3;

  const rawHighs: { idx: number; p: number }[] = [];
  const rawLows: { idx: number; p: number }[] = [];

  for (let i = L; i < endIdx - L; i++) {
    let isH = true;
    let isL = true;
    for (let j = i - L; j <= i + L; j++) {
      if (j === i) continue;
      if (candles[j].h > candles[i].h) isH = false;
      if (candles[j].l < candles[i].l) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) rawHighs.push({ idx: i, p: candles[i].h });
    if (isL) rawLows.push({ idx: i, p: candles[i].l });
  }

  // Always include recent 24-bar consolidation ceiling / floor if near endIdx
  const winStart = Math.max(0, endIdx - 28);
  let recentHiIdx = winStart;
  let recentLoIdx = winStart;
  for (let i = winStart; i < endIdx; i++) {
    if (candles[i].h > candles[recentHiIdx].h) recentHiIdx = i;
    if (candles[i].l < candles[recentLoIdx].l) recentLoIdx = i;
  }
  rawHighs.push({ idx: recentHiIdx, p: candles[recentHiIdx].h });
  rawLows.push({ idx: recentLoIdx, p: candles[recentLoIdx].l });

  const clusterLevels = (pts: { idx: number; p: number }[], side: 'res' | 'sup'): LevelCandidate[] => {
    const out: LevelCandidate[] = [];
    const sorted = [...pts].sort((a, b) => a.p - b.p);
    for (const pt of sorted) {
      const hit = out.find((c) => Math.abs(c.price - pt.p) <= tol);
      if (hit) {
        const w = hit.touches;
        hit.price = (hit.price * w + pt.p) / (w + 1);
        hit.touches += 1;
        hit.lastIdx = Math.max(hit.lastIdx, pt.idx);
        hit.firstIdx = Math.min(hit.firstIdx, pt.idx);
      } else {
        out.push({ price: pt.p, touches: 1, lastIdx: pt.idx, firstIdx: pt.idx, touchTimes: [] });
      }
    }

    // Recount all historical bar wick touches within tolerance for stronger structural validation
    for (const lvl of out) {
      let barTouches = 0;
      let lastBar = -10;
      let firstBar = lvl.firstIdx;
      const times: number[] = [];
      for (let i = Math.max(0, endIdx - 110); i < endIdx; i++) {
        const near =
          side === 'res'
            ? candles[i].h >= lvl.price - tol * 0.75 && candles[i].h <= lvl.price + tol * 0.65 && candles[i].c <= lvl.price + tol * 0.25
            : candles[i].l <= lvl.price + tol * 0.75 && candles[i].l >= lvl.price - tol * 0.65 && candles[i].c >= lvl.price - tol * 0.25;
        if (near && i - lastBar >= 2) {
          barTouches++;
          lastBar = i;
          firstBar = Math.min(firstBar, i);
          times.push(candles[i].t);
        }
      }
      lvl.touches = Math.max(lvl.touches, barTouches);
      lvl.lastIdx = Math.max(lvl.lastIdx, lastBar);
      lvl.firstIdx = firstBar;
      lvl.touchTimes = times.slice(-6);
    }

    return out
      .filter((c) => c.touches >= 2)
      .sort((a, b) => b.touches * 10 + b.lastIdx - (a.touches * 10 + a.lastIdx));
  };

  return {
    resistances: clusterLevels(rawHighs, 'res'),
    supports: clusterLevels(rawLows, 'sup'),
  };
}

function computeVolumeStats(candles: Candle[], tf: BreakoutTimeframe) {
  const n = candles.length;
  const last = candles[n - 1];
  const prev = candles[n - 2];

  // 20-bar baseline excluding forming candle
  const baseline = candles.slice(Math.max(0, n - 22), n - 1).map((c) => c.v).filter((v) => v > 0);
  const volAvg20 = baseline.length ? baseline.reduce((a, b) => a + b, 0) / baseline.length : 0;

  const rawCurRvol = volAvg20 > 0 ? last.v / volAvg20 : 1;
  const prevRvol = volAvg20 > 0 ? prev.v / volAvg20 : 1;

  let curPaceRvol = rawCurRvol;
  if (!last.closed && volAvg20 > 0) {
    const tfMs = TF_MS[tf];
    const elapsed = Math.max(tfMs * 0.18, Math.min(tfMs, Date.now() - last.t));
    const projected = (last.v / (elapsed / tfMs)) / volAvg20;
    curPaceRvol = Math.max(rawCurRvol, Math.min(projected, rawCurRvol * 2.5));
  }

  // 3-bar average vs preceding 10 bars to verify volume expansion into the level
  const recent3 = candles.slice(-3).reduce((a, c) => a + c.v, 0) / 3;
  const prior10Slice = candles.slice(-13, -3);
  const prior10 = prior10Slice.length ? prior10Slice.reduce((a, c) => a + c.v, 0) / prior10Slice.length : 0;
  const volRamp = prior10 > 0 ? recent3 / prior10 : 1;

  // Directional OBV slope over last 15 bars
  let obvDelta5 = 0;
  let obv = 0;
  const obvSeries: number[] = [0];
  for (let i = Math.max(1, n - 16); i < n; i++) {
    if (candles[i].c > candles[i - 1].c) obv += candles[i].v;
    else if (candles[i].c < candles[i - 1].c) obv -= candles[i].v;
    obvSeries.push(obv);
  }
  if (obvSeries.length >= 6) {
    obvDelta5 = obvSeries[obvSeries.length - 1] - obvSeries[obvSeries.length - 6];
  }

  return {
    volAvg20,
    rawCurRvol,
    curPaceRvol,
    prevRvol,
    volRamp,
    obvDelta5,
  };
}

export function buildBreakoutSetupFromCandles(
  asset: Asset,
  tf: BreakoutTimeframe,
  candles: Candle[],
  opts: { lotSize: number; maxRiskUsd: number; broker?: BrokerProfile }
): BreakoutSetup[] {
  const n = candles.length;
  if (n < 35) return [];

  const last = candles[n - 1];
  const prev = candles[n - 2];
  const prev2 = candles[n - 3];
  const price = last.c;
  if (!Number.isFinite(price) || price <= 0) return [];

  const atr14 = computeAtr14(candles);
  const volInfo = computeVolatilityAlert(candles, null, atr14);
  const { resistances, supports } = detectHorizontalLevels(candles, atr14);
  const volStats = computeVolumeStats(candles, tf);
  const broker = opts.broker || getDefaultBrokerById('dana');
  const lotSize = opts.lotSize > 0 ? opts.lotSize : broker.defaultLotSize || 0.01;
  const maxRiskUsd = opts.maxRiskUsd > 0 ? opts.maxRiskUsd : broker.defaultSlCapUsd || 3.0;

  const candidates: BreakoutSetup[] = [];

  const evaluateSide = (side: 'LONG' | 'SHORT', levels: LevelCandidate[]) => {
    const oppositeLevels = side === 'LONG' ? resistances : supports;
    for (const lvl of levels.slice(0, 6)) {
      const L = lvl.price;
      const distPct = ((price - L) / L) * 100;
      const absDistPct = Math.abs(distPct);

      let status: BreakoutStatus | null = null;
      let breakoutBarWasPrev = false;

      if (side === 'LONG') {
        const freshAbove = price > L && price - L <= Math.max(atr14 * 1.9, L * 0.024);
        const justBrokeNow = last.c > L && prev2.c <= L * 1.003;
        const justBrokePrev = prev.c > L && prev2.c <= L && last.c >= L * 0.996;
        if (freshAbove && (justBrokeNow || justBrokePrev)) {
          status = 'BREAKOUT';
          breakoutBarWasPrev = !justBrokeNow && justBrokePrev;
        } else {
          // Near breakout: approaching resistance from just below (or testing wick)
          const nearPctLimit = Math.min(1.4, Math.max(0.45, (atr14 * 1.2 / L) * 100));
          const belowOrTesting = price <= L && (L - price) / L * 100 <= nearPctLimit;
          const wickTested = last.h >= L * 0.9975 && price >= L * (1 - nearPctLimit / 100);
          const avg3 = (last.c + prev.c + prev2.c) / 3;
          const pushingUp = last.c >= avg3 * 0.992 || last.c >= prev.c;
          if ((belowOrTesting || wickTested) && pushingUp) {
            status = 'NEAR BREAKOUT';
          }
        }
      } else {
        const freshBelow = price < L && L - price <= Math.max(atr14 * 1.9, L * 0.024);
        const justBrokeNow = last.c < L && prev2.c >= L * 0.997;
        const justBrokePrev = prev.c < L && prev2.c >= L && last.c <= L * 1.004;
        if (freshBelow && (justBrokeNow || justBrokePrev)) {
          status = 'BREAKOUT';
          breakoutBarWasPrev = !justBrokeNow && justBrokePrev;
        } else {
          const nearPctLimit = Math.min(1.4, Math.max(0.45, (atr14 * 1.2 / L) * 100));
          const aboveOrTesting = price >= L && (price - L) / L * 100 <= nearPctLimit;
          const wickTested = last.l <= L * 1.0025 && price <= L * (1 + nearPctLimit / 100);
          const avg3 = (last.c + prev.c + prev2.c) / 3;
          const pushingDown = last.c <= avg3 * 1.008 || last.c <= prev.c;
          if ((aboveOrTesting || wickTested) && pushingDown) {
            status = 'NEAR BREAKOUT';
          }
        }
      }

      if (!status) continue;

      const rvol = breakoutBarWasPrev
        ? Math.max(volStats.prevRvol, volStats.rawCurRvol)
        : volStats.curPaceRvol;

      const range = Math.max(1e-12, last.h - last.l);
      const candleConvictionPct = Math.round(
        side === 'LONG' ? ((last.c - last.l) / range) * 100 : ((last.h - last.c) / range) * 100
      );

      const obvAligned = side === 'LONG' ? volStats.obvDelta5 >= 0 : volStats.obvDelta5 <= 0;

      let volumeConfirmation: VolumeConfirmation = 'WEAK';
      if (
        (rvol >= 1.45 && (candleConvictionPct >= 52 || obvAligned)) ||
        (rvol >= 1.25 && volStats.volRamp >= 1.22 && obvAligned)
      ) {
        volumeConfirmation = 'CONFIRMED';
      } else if (rvol >= 1.08 || volStats.volRamp >= 1.15) {
        volumeConfirmation = 'BUILDING';
      }

      // Entry Price & Zone
      const triggerBuf = Math.max(L * 0.0008, atr14 * 0.08);
      const entryPrice =
        status === 'BREAKOUT'
          ? roundByRef(price, price)
          : roundByRef(side === 'LONG' ? L + triggerBuf : L - triggerBuf, price);
      const entryZone: [number, number] =
        side === 'LONG'
          ? [roundByRef(Math.min(L, entryPrice), price), roundByRef(Math.max(L + triggerBuf, entryPrice), price)]
          : [roundByRef(Math.min(L - triggerBuf, entryPrice), price), roundByRef(Math.max(L, entryPrice), price)];

      // Contract-accurate Dollar-per-Point & Margin Blocked from active Broker
      const posMetrics = computePositionMetrics({
        broker,
        symbol: asset.s,
        category: asset.cat || 'crypto',
        entryPrice,
        lotSize,
      });
      const dpp = posMetrics.dollarPerPoint;

      // Calculated Structural Stop Loss (recent pullback swing clamped between 0.45*ATR and 1.65*ATR)
      const tailBars = candles.slice(-6);
      const recentLow = Math.min(...tailBars.map((b) => b.l));
      const recentHigh = Math.max(...tailBars.map((b) => b.h));
      const rawStructDist =
        side === 'LONG'
          ? entryPrice - (recentLow - atr14 * 0.2)
          : recentHigh + atr14 * 0.2 - entryPrice;
      const minStructDist = Math.max(atr14 * 0.45, entryPrice * 0.0022);
      const maxStructDist = Math.max(atr14 * 1.65, entryPrice * 0.018);
      const structDist = Math.max(minStructDist, Math.min(maxStructDist, rawStructDist));

      const structuralSlPrice = roundByRef(
        side === 'LONG' ? entryPrice - structDist : entryPrice + structDist,
        price
      );
      const structuralRiskUsd = structDist * dpp;

      // Strict Rule: "Use either 3$ or calculated sl which ever less."
      const appliedRiskUsd = Math.min(maxRiskUsd, structuralRiskUsd);
      const slMode: 'CALCULATED' | 'CAPPED' =
        structuralRiskUsd <= maxRiskUsd ? 'CALCULATED' : 'CAPPED';
      const appliedSlDist = dpp > 0 ? appliedRiskUsd / dpp : structDist;
      const stopLoss = roundByRef(
        side === 'LONG' ? entryPrice - appliedSlDist : entryPrice + appliedSlDist,
        price
      );

      // Targets anchored to ATR & R multiples so T1/T2/T3 remain realistic even when $3 cap tightens SL
      const baseMove = Math.max(appliedSlDist * 1.5, Math.min(structDist, atr14 * 1.4), entryPrice * 0.0035);
      let t1Dist = Math.max(appliedSlDist * 1.6, baseMove * 1.0);
      const t2Dist = Math.max(t1Dist * 1.65, appliedSlDist * 2.6, baseMove * 1.9);
      const t3Dist = Math.max(t2Dist * 1.5, appliedSlDist * 4.0, baseMove * 3.1);

      // Snap T1 to next higher/lower technical level if aligned cleanly
      const nextTech = oppositeLevels
        .map((c) => c.price)
        .filter((p) => (side === 'LONG' ? p > entryPrice + appliedSlDist * 1.3 : p < entryPrice - appliedSlDist * 1.3))
        .sort((a, b) => (side === 'LONG' ? a - b : b - a))[0];
      if (nextTech !== undefined) {
        const techDist = Math.abs(nextTech - entryPrice);
        if (techDist >= appliedSlDist * 1.4 && techDist <= t2Dist * 0.95) {
          t1Dist = techDist;
        }
      }

      const target1 = roundByRef(side === 'LONG' ? entryPrice + t1Dist : entryPrice - t1Dist, price);
      const target2 = roundByRef(side === 'LONG' ? entryPrice + t2Dist : entryPrice - t2Dist, price);
      const target3 = roundByRef(side === 'LONG' ? entryPrice + t3Dist : entryPrice - t3Dist, price);

      const expectedReturnT1Usd = t1Dist * dpp;
      const expectedReturnT2Usd = t2Dist * dpp;
      const expectedReturnT3Usd = t3Dist * dpp;
      const riskRewardT1 = appliedRiskUsd > 0 ? Number((expectedReturnT1Usd / appliedRiskUsd).toFixed(2)) : 0;
      const riskRewardT2 = appliedRiskUsd > 0 ? Number((expectedReturnT2Usd / appliedRiskUsd).toFixed(2)) : 0;

      // Detect Break-and-Retest confirmation vs Liquidity-Sweep (failed breakout trap)
      const upperWickRatio = (last.h - Math.max(last.o, last.c)) / range;
      const lowerWickRatio = (Math.min(last.o, last.c) - last.l) / range;
      const lookbackBars = candles.slice(Math.max(0, n - 7), n - 1);

      let setupPattern: NonNullable<BreakoutSetup['setupPattern']> =
        status === 'BREAKOUT' ? 'FRESH_BREAKOUT' : 'COILING';
      let trapRisk: NonNullable<BreakoutSetup['trapRisk']> =
        volumeConfirmation === 'WEAK' ? 'MODERATE' : 'LOW';
      let patternNote = '';

      if (side === 'LONG') {
        const sweptAbove =
          (last.h > L * 1.0012 && last.c < L * 0.9995 && upperWickRatio >= 0.38) ||
          (prev.h > L * 1.0012 && prev.c < L && last.c < L);
        const retestHeld =
          lookbackBars.some((b) => b.c > L * 1.0005) &&
          last.l <= L + Math.max(atr14 * 0.55, L * 0.005) &&
          last.c > L &&
          last.c >= last.o;
        if (sweptAbove) {
          setupPattern = 'LIQUIDITY_SWEEP';
          trapRisk = 'HIGH';
          patternNote = 'Wick swept above resistance & closed back inside — trap risk';
        } else if (retestHeld) {
          setupPattern = 'BREAK_RETEST';
          trapRisk = volumeConfirmation === 'WEAK' ? 'MODERATE' : 'LOW';
          patternNote = 'Broke resistance, retested zone, and bounced green';
        } else if (status === 'BREAKOUT' && upperWickRatio >= 0.5) {
          trapRisk = 'HIGH';
          patternNote = 'Long upper rejection wick on breakout candle';
        }
      } else {
        const sweptBelow =
          (last.l < L * 0.9988 && last.c > L * 1.0005 && lowerWickRatio >= 0.38) ||
          (prev.l < L * 0.9988 && prev.c > L && last.c > L);
        const retestHeld =
          lookbackBars.some((b) => b.c < L * 0.9995) &&
          last.h >= L - Math.max(atr14 * 0.55, L * 0.005) &&
          last.c < L &&
          last.c <= last.o;
        if (sweptBelow) {
          setupPattern = 'LIQUIDITY_SWEEP';
          trapRisk = 'HIGH';
          patternNote = 'Wick swept below support & closed back inside — trap risk';
        } else if (retestHeld) {
          setupPattern = 'BREAK_RETEST';
          trapRisk = volumeConfirmation === 'WEAK' ? 'MODERATE' : 'LOW';
          patternNote = 'Broke support, retested zone, and rejected red';
        } else if (status === 'BREAKOUT' && lowerWickRatio >= 0.5) {
          trapRisk = 'HIGH';
          patternNote = 'Long lower absorption wick on breakdown candle';
        }
      }

      // Composite Quality Score (0 - 100)
      let score = 30;
      if (status === 'BREAKOUT') score += 20;
      else score += Math.max(6, Math.round(16 - absDistPct * 8));
      if (volumeConfirmation === 'CONFIRMED') score += 26;
      else if (volumeConfirmation === 'BUILDING') score += 15;
      else score += 4;
      score += Math.min(12, lvl.touches * 3);
      score += Math.round((candleConvictionPct / 100) * 7);
      if (obvAligned) score += 5;
      if (setupPattern === 'BREAK_RETEST') score += 8;
      else if (setupPattern === 'LIQUIDITY_SWEEP') score -= 18;
      else if (trapRisk === 'HIGH') score -= 10;
      score = Math.max(12, Math.min(98, score));

      // Calibrated Decision Gate score derived directly from setup metrics
      const dirSign = side === 'LONG' ? 1 : -1;
      const volScore =
        volumeConfirmation === 'CONFIRMED' ? 72 : volumeConfirmation === 'BUILDING' ? 28 : -32;
      const patternScore =
        setupPattern === 'BREAK_RETEST'
          ? 78
          : setupPattern === 'LIQUIDITY_SWEEP'
            ? -68
            : status === 'BREAKOUT'
              ? 42
              : 14;
      const gateResult = evaluateLocalSignalDecision({
        symbol: asset.s,
        tf,
        horizon: 'short',
        horizonLabel: `${tf} breakout`,
        currentPrice: price,
        regime:
          setupPattern === 'LIQUIDITY_SWEEP'
            ? 'Range / Chop'
            : status === 'BREAKOUT' && volumeConfirmation === 'CONFIRMED'
              ? side === 'LONG'
                ? 'Trending Bull'
                : 'Trending Bear'
              : status === 'BREAKOUT'
                ? 'Breakout Watch'
                : 'Coiled Squeeze',
        bias: side === 'LONG' ? 'BULLISH' : 'BEARISH',
        confidencePct: score,
        compositeScore: dirSign * Math.round((score - 25) * 1.1),
        ictZone:
          setupPattern === 'BREAK_RETEST'
            ? side === 'LONG'
              ? 'Discount'
              : 'Premium'
            : 'Equilibrium',
        divergenceKind: setupPattern === 'LIQUIDITY_SWEEP'
          ? side === 'LONG'
            ? 'Regular Bearish'
            : 'Regular Bullish'
          : 'None',
        factors: [
          { name: 'Level Structure', category: 'structure', score: dirSign * Math.min(85, lvl.touches * 22), weight: 25, signal: side === 'LONG' ? 'Bullish' : 'Bearish', detail: `${lvl.touches} touches` },
          { name: 'Volume / RVOL', category: 'flow', score: dirSign * volScore, weight: 30, signal: volScore > 0 ? (side === 'LONG' ? 'Bullish' : 'Bearish') : 'Neutral', detail: `${rvol.toFixed(2)}x RVOL` },
          { name: 'Candle Pattern', category: 'pattern', score: dirSign * patternScore, weight: 25, signal: patternScore > 0 ? (side === 'LONG' ? 'Bullish' : 'Bearish') : (side === 'LONG' ? 'Bearish' : 'Bullish'), detail: setupPattern },
          { name: 'OBV & Close', category: 'trend', score: dirSign * (obvAligned ? candleConvictionPct - 15 : -25), weight: 20, signal: obvAligned ? (side === 'LONG' ? 'Bullish' : 'Bearish') : 'Neutral', detail: `${candleConvictionPct}% close` },
        ],
        plans: [
          {
            tag: 'Primary Plan',
            title: `${side} ${status}`,
            bias: side,
            probabilityPct: score,
            entryZone: `${fmtSetupPrice(entryZone[0])}-${fmtSetupPrice(entryZone[1])}`,
            stopLoss,
            target1,
            target2,
            rrText: `1 : ${riskRewardT1.toFixed(2)}`,
          },
        ],
      });

      const decisionGate: NonNullable<BreakoutSetup['decisionGate']> = {
        action: gateResult.decisions.recommendedAction.choice,
        takePct: Math.round(gateResult.decisions.takeSignal.probability * 100),
        fakeoutScore: Number(gateResult.decisions.fakeoutRisk.score.toFixed(1)),
        setupQuality: Number(gateResult.decisions.setupQuality.score.toFixed(1)),
        sizing: gateResult.decisions.positionSizing.choice,
      };

      const note =
        patternNote ||
        (status === 'BREAKOUT'
          ? `${side === 'LONG' ? 'Upside' : 'Downside'} close through ${fmtSetupPrice(L)} (${lvl.touches} touches) · RVOL ${rvol.toFixed(2)}x`
          : `Coiling ${absDistPct.toFixed(2)}% ${side === 'LONG' ? 'below' : 'above'} ${fmtSetupPrice(L)} (${lvl.touches} touches) · RVOL ${rvol.toFixed(2)}x`);

      candidates.push({
        id: `${asset.s}-${tf}-${side}-${roundByRef(L, price)}`,
        symbol: asset.s,
        label: asset.l,
        name: asset.n,
        category: asset.cat || 'crypto',
        core: Boolean(asset.core),
        market: asset.m === 'fut' ? 'fut' : 'spot',
        tf,
        side,
        status,
        currentPrice: price,
        levelPrice: roundByRef(L, price),
        levelTouches: lvl.touches,
        levelAgeBars: Math.max(1, n - 1 - lvl.firstIdx),
        distancePct: Number(distPct.toFixed(2)),
        absDistancePct: Number(absDistPct.toFixed(2)),
        atr14,
        rvol: Number(rvol.toFixed(2)),
        volRamp: Number(volStats.volRamp.toFixed(2)),
        volumeConfirmation,
        candleConvictionPct,
        obvRising: volStats.obvDelta5 >= 0,
        entryPrice,
        entryZone,
        structuralSlPrice,
        structuralRiskUsd: Number(structuralRiskUsd.toFixed(2)),
        stopLoss,
        appliedRiskUsd: Number(appliedRiskUsd.toFixed(2)),
        slMode,
        target1,
        target2,
        target3,
        expectedReturnT1Usd: Number(expectedReturnT1Usd.toFixed(2)),
        expectedReturnT2Usd: Number(expectedReturnT2Usd.toFixed(2)),
        expectedReturnT3Usd: Number(expectedReturnT3Usd.toFixed(2)),
        riskRewardT1,
        riskRewardT2,
        lotSize,
        notionalUsd: Number(posMetrics.notionalUsd.toFixed(2)),
        score,
        detectedAt: Date.now(),
        breakoutBarTime: breakoutBarWasPrev ? prev.t : last.t,
        touchBarTimes: lvl.touchTimes,
        note,
        volatilityRegime: volInfo.regime,
        atrExpansionRatio: volInfo.atrExpansion,
        bbWidthPercentile: volInfo.bbWidthPercentile,
        brokerId: broker.id,
        brokerName: broker.name,
        dollarPerPoint: Number(dpp.toFixed(6)),
        pointsPerDollarAt001: posMetrics.pointsPerDollarAt001,
        marginDivisor: posMetrics.marginDivisor,
        marginBlockedUsd: Number(posMetrics.marginBlockedUsd.toFixed(2)),
        estChargesUsd: Number(posMetrics.estChargesUsd.toFixed(2)),
        setupPattern,
        trapRisk,
        patternNote: patternNote || undefined,
        decisionGate,
      });
    }
  };

  evaluateSide('LONG', resistances);
  evaluateSide('SHORT', supports);

  // Deduplicate: keep highest score per side per symbol+timeframe
  const bestBySide = new Map<string, BreakoutSetup>();
  for (const c of candidates) {
    const existing = bestBySide.get(c.side);
    if (!existing || c.score > existing.score) {
      bestBySide.set(c.side, c);
    }
  }
  return [...bestBySide.values()].sort((a, b) => b.score - a.score);
}

/**
 * Recalculates risk/reward, margin blocked, and broker charges instantly without re-fetching klines.
 */
export function recalculateSetupRisk(
  setup: BreakoutSetup,
  lotSize: number,
  maxRiskUsd: number,
  broker?: BrokerProfile
): BreakoutSetup {
  const activeBroker = broker || getDefaultBrokerById('dana');
  const safeLot = lotSize > 0 ? lotSize : activeBroker.defaultLotSize || 0.01;
  const safeCap = maxRiskUsd > 0 ? maxRiskUsd : activeBroker.defaultSlCapUsd || 3.0;

  const posMetrics = computePositionMetrics({
    broker: activeBroker,
    symbol: setup.symbol,
    category: setup.category,
    entryPrice: setup.entryPrice,
    lotSize: safeLot,
  });
  const dpp = posMetrics.dollarPerPoint;

  const structDist = Math.abs(setup.entryPrice - setup.structuralSlPrice);
  const structuralRiskUsd = structDist * dpp;
  const appliedRiskUsd = Math.min(safeCap, structuralRiskUsd);
  const slMode: 'CALCULATED' | 'CAPPED' =
    structuralRiskUsd <= safeCap ? 'CALCULATED' : 'CAPPED';
  const appliedSlDist = dpp > 0 ? appliedRiskUsd / dpp : structDist;
  const stopLoss = roundByRef(
    setup.side === 'LONG' ? setup.entryPrice - appliedSlDist : setup.entryPrice + appliedSlDist,
    setup.currentPrice
  );
  const t1Dist = Math.abs(setup.target1 - setup.entryPrice);
  const t2Dist = Math.abs(setup.target2 - setup.entryPrice);
  const t3Dist = Math.abs(setup.target3 - setup.entryPrice);
  const expectedReturnT1Usd = t1Dist * dpp;
  const expectedReturnT2Usd = t2Dist * dpp;
  const expectedReturnT3Usd = t3Dist * dpp;

  return {
    ...setup,
    lotSize: safeLot,
    structuralRiskUsd: Number(structuralRiskUsd.toFixed(2)),
    appliedRiskUsd: Number(appliedRiskUsd.toFixed(2)),
    slMode,
    stopLoss,
    expectedReturnT1Usd: Number(expectedReturnT1Usd.toFixed(2)),
    expectedReturnT2Usd: Number(expectedReturnT2Usd.toFixed(2)),
    expectedReturnT3Usd: Number(expectedReturnT3Usd.toFixed(2)),
    riskRewardT1: appliedRiskUsd > 0 ? Number((expectedReturnT1Usd / appliedRiskUsd).toFixed(2)) : 0,
    riskRewardT2: appliedRiskUsd > 0 ? Number((expectedReturnT2Usd / appliedRiskUsd).toFixed(2)) : 0,
    notionalUsd: Number(posMetrics.notionalUsd.toFixed(2)),
    brokerId: activeBroker.id,
    brokerName: activeBroker.name,
    dollarPerPoint: Number(dpp.toFixed(6)),
    pointsPerDollarAt001: posMetrics.pointsPerDollarAt001,
    marginDivisor: posMetrics.marginDivisor,
    marginBlockedUsd: Number(posMetrics.marginBlockedUsd.toFixed(2)),
    estChargesUsd: Number(posMetrics.estChargesUsd.toFixed(2)),
  };
}

export async function scanBreakoutUniverse(params: {
  assets: Asset[];
  timeframes: BreakoutTimeframe[];
  lotSize: number;
  maxRiskUsd: number;
  broker?: BrokerProfile;
  onProgress?: (done: number, total: number) => void;
}): Promise<{ setups: BreakoutSetup[]; scannedTasks: number; failedTasks: number }> {
  const { assets, timeframes, lotSize, maxRiskUsd, broker, onProgress } = params;
  const tasks: { asset: Asset; tf: BreakoutTimeframe }[] = [];
  for (const asset of assets) {
    for (const tf of timeframes) {
      tasks.push({ asset, tf });
    }
  }

  const total = tasks.length;
  let done = 0;
  let failedTasks = 0;
  const setups: BreakoutSetup[] = [];
  const concurrency = 10;
  let cursor = 0;

  const worker = async () => {
    while (cursor < tasks.length) {
      const idx = cursor++;
      const { asset, tf } = tasks[idx];
      try {
        // Try asset's native market first; fallback between spot and fut if needed
        let candles: Candle[] = [];
        const primaryMkt: 'spot' | 'fut' = asset.m === 'fut' ? 'fut' : 'spot';
        try {
          candles = await loadKlines(asset.s, tf, 150, primaryMkt);
        } catch {
          const fallbackMkt: 'spot' | 'fut' = primaryMkt === 'fut' ? 'spot' : 'fut';
          candles = await loadKlines(asset.s, tf, 150, fallbackMkt);
        }
        const found = buildBreakoutSetupFromCandles(asset, tf, candles, {
          lotSize,
          maxRiskUsd,
          broker,
        });
        if (found.length) setups.push(...found);
      } catch {
        failedTasks++;
      } finally {
        done++;
        onProgress?.(done, total);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, () => worker()));

  setups.sort((a, b) => {
    // Prioritize Confirmed breakouts + Core assets + Volume Confirmation + Score
    if (a.status !== b.status) return a.status === 'BREAKOUT' ? -1 : 1;
    if (a.volumeConfirmation !== b.volumeConfirmation) {
      const rank = { CONFIRMED: 0, BUILDING: 1, WEAK: 2 };
      return rank[a.volumeConfirmation] - rank[b.volumeConfirmation];
    }
    return b.score - a.score;
  });

  return { setups, scannedTasks: total, failedTasks };
}

/**
 * Walks historical OHLCV bars for the active symbol + timeframe to detect past level breakouts
 * using the exact same detector and simulates forward SL/T1/T2 outcomes for live backtesting.
 */
export function runHistoricalBreakoutBacktest(
  candles: Candle[],
  setup: BreakoutSetup,
  activeTf: BreakoutTimeframe,
  maxRiskUsd: number,
  broker?: BrokerProfile
): HistoricalBacktestSummary {
  const n = candles.length;
  const empty: HistoricalBacktestSummary = {
    signals: [],
    total: 0,
    decided: 0,
    winsT1: 0,
    winsT2: 0,
    losses: 0,
    winRatePct: 0,
    t2HitRatePct: 0,
    volConfirmedTotal: 0,
    volConfirmedWinRatePct: 0,
    longDecided: 0,
    longWinRatePct: 0,
    shortDecided: 0,
    shortWinRatePct: 0,
    avgR: 0,
    avgMfeR: 0,
    expectancyUsd: 0,
  };
  if (n < 50) return empty;

  const asset: Asset = {
    s: setup.symbol,
    l: setup.label,
    n: setup.name,
    m: setup.market,
    cat: setup.category,
    core: setup.core,
  };

  // Clone with closed:true so historical bars use true bar volume without Date.now() pace skew
  const closedCandles = candles.map((c) => (c.closed ? c : { ...c, closed: true }));
  const lotSize = setup.lotSize > 0 ? setup.lotSize : 0.01;
  const safeCap = maxRiskUsd > 0 ? maxRiskUsd : 3.0;

  const allSignals: HistoricalBreakoutSignal[] = [];
  const startIdx = 40;
  const endIdx = n - 4; // leave at least 3 forward bars to evaluate outcome

  for (let i = startIdx; i < endIdx; i++) {
    // 160-bar sliding window matches live scan depth and executes quickly across 1000-2000 bars
    const winStart = Math.max(0, i - 160);
    const slice = closedCandles.slice(winStart, i + 1);
    const detected = buildBreakoutSetupFromCandles(asset, activeTf, slice, {
      lotSize,
      maxRiskUsd: safeCap,
      broker,
    });
    const bo = detected.find((d) => d.status === 'BREAKOUT');
    if (!bo) continue;

    // Deduplicate consecutive triggers on the same level/side within 6 bars
    const dup = allSignals.some(
      (prev) =>
        prev.side === bo.side &&
        i - prev.barIdx <= 6 &&
        Math.abs(prev.levelPrice - bo.levelPrice) / Math.max(1e-9, bo.levelPrice) < 0.008
    );
    if (dup) continue;

    // Simulate forward outcome over up to 28 bars
    const riskDist = Math.max(1e-9, Math.abs(bo.entryPrice - bo.stopLoss));
    let hitT1 = false;
    let hitT2 = false;
    let hitSl = false;
    let resolveIdx = Math.min(n - 1, i + 28);
    let maxFavorable = 0;

    const horizon = Math.min(n - 1, i + 28);
    for (let j = i + 1; j <= horizon; j++) {
      const bar = candles[j];
      if (bo.side === 'LONG') {
        const fav = Math.max(0, bar.h - bo.entryPrice);
        if (fav > maxFavorable) maxFavorable = fav;
        const slTouched = bar.l <= bo.stopLoss;
        const t1Touched = bar.h >= bo.target1;
        const t2Touched = bar.h >= bo.target2;
        if (slTouched && !hitT1) {
          hitSl = true;
          resolveIdx = j;
          break;
        }
        if (t2Touched) {
          hitT1 = true;
          hitT2 = true;
          resolveIdx = j;
          break;
        }
        if (t1Touched) {
          hitT1 = true;
          if (!hitSl) resolveIdx = j;
        }
        if (slTouched && hitT1) {
          // Stopped out while trailing after T1 was already captured
          resolveIdx = j;
          break;
        }
      } else {
        const fav = Math.max(0, bo.entryPrice - bar.l);
        if (fav > maxFavorable) maxFavorable = fav;
        const slTouched = bar.h >= bo.stopLoss;
        const t1Touched = bar.l <= bo.target1;
        const t2Touched = bar.l <= bo.target2;
        if (slTouched && !hitT1) {
          hitSl = true;
          resolveIdx = j;
          break;
        }
        if (t2Touched) {
          hitT1 = true;
          hitT2 = true;
          resolveIdx = j;
          break;
        }
        if (t1Touched) {
          hitT1 = true;
          if (!hitSl) resolveIdx = j;
        }
        if (slTouched && hitT1) {
          resolveIdx = j;
          break;
        }
      }
    }

    let outcome: HistoricalBreakoutOutcome = 'OPEN';
    let realizedR = 0;
    if (hitT2) {
      outcome = 'WIN_T2';
      realizedR = bo.riskRewardT2;
    } else if (hitT1) {
      outcome = 'WIN_T1';
      realizedR = bo.riskRewardT1;
    } else if (hitSl) {
      outcome = 'LOSS';
      realizedR = -1;
    } else {
      const endBar = candles[horizon];
      const unrealized = bo.side === 'LONG' ? endBar.c - bo.entryPrice : bo.entryPrice - endBar.c;
      realizedR = Number((unrealized / riskDist).toFixed(2));
    }

    const levelStartIdx = Math.max(0, i - Math.min(24, bo.levelAgeBars));
    const levelEndIdx = Math.min(n - 1, i + 4);

    allSignals.push({
      id: `hist-${setup.symbol}-${activeTf}-${i}-${bo.side}`,
      barIdx: i,
      barTime: candles[i].t,
      levelStartTime: candles[levelStartIdx].t,
      levelEndTime: candles[levelEndIdx].t,
      side: bo.side,
      levelPrice: bo.levelPrice,
      levelTouches: bo.levelTouches,
      entryPrice: bo.entryPrice,
      stopLoss: bo.stopLoss,
      target1: bo.target1,
      target2: bo.target2,
      rvol: bo.rvol,
      volumeConfirmation: bo.volumeConfirmation,
      outcome,
      realizedR: Number(realizedR.toFixed(2)),
      mfeR: Number((maxFavorable / riskDist).toFixed(2)),
      barsToResolve: Math.max(1, resolveIdx - i),
    });
  }

  // Keep strictly the most recent 50 breakout signals for historical win-rate accuracy
  const signals = allSignals.slice(-50);

  const decidedList = signals.filter((s) => s.outcome !== 'OPEN');
  const winsT2List = decidedList.filter((s) => s.outcome === 'WIN_T2');
  const winsT1List = decidedList.filter((s) => s.outcome === 'WIN_T1' || s.outcome === 'WIN_T2');
  const lossList = decidedList.filter((s) => s.outcome === 'LOSS');

  const volConfirmedDecided = decidedList.filter((s) => s.volumeConfirmation !== 'WEAK');
  const volConfirmedWins = volConfirmedDecided.filter(
    (s) => s.outcome === 'WIN_T1' || s.outcome === 'WIN_T2'
  );

  const longDecidedList = decidedList.filter((s) => s.side === 'LONG');
  const longWins = longDecidedList.filter(
    (s) => s.outcome === 'WIN_T1' || s.outcome === 'WIN_T2'
  );
  const shortDecidedList = decidedList.filter((s) => s.side === 'SHORT');
  const shortWins = shortDecidedList.filter(
    (s) => s.outcome === 'WIN_T1' || s.outcome === 'WIN_T2'
  );

  const avgR = decidedList.length
    ? decidedList.reduce((a, b) => a + b.realizedR, 0) / decidedList.length
    : 0;
  const avgMfeR = signals.length
    ? signals.reduce((a, b) => a + b.mfeR, 0) / signals.length
    : 0;

  return {
    signals,
    total: signals.length,
    decided: decidedList.length,
    winsT1: winsT1List.length,
    winsT2: winsT2List.length,
    losses: lossList.length,
    winRatePct: decidedList.length ? Math.round((winsT1List.length / decidedList.length) * 100) : 0,
    t2HitRatePct: decidedList.length ? Math.round((winsT2List.length / decidedList.length) * 100) : 0,
    volConfirmedTotal: volConfirmedDecided.length,
    volConfirmedWinRatePct: volConfirmedDecided.length
      ? Math.round((volConfirmedWins.length / volConfirmedDecided.length) * 100)
      : 0,
    longDecided: longDecidedList.length,
    longWinRatePct: longDecidedList.length
      ? Math.round((longWins.length / longDecidedList.length) * 100)
      : 0,
    shortDecided: shortDecidedList.length,
    shortWinRatePct: shortDecidedList.length
      ? Math.round((shortWins.length / shortDecidedList.length) * 100)
      : 0,
    avgR: Number(avgR.toFixed(2)),
    avgMfeR: Number(avgMfeR.toFixed(2)),
    expectancyUsd: Number((avgR * setup.appliedRiskUsd).toFixed(2)),
  };
}

export function buildRiskRewardSuggestion(
  setup: BreakoutSetup,
  backtest: HistoricalBacktestSummary,
  maxRiskUsd: number
): RiskRewardSuggestion {
  const rr1 = Math.max(0.1, setup.riskRewardT1);
  const breakevenWinPct = Math.round((1 / (1 + rr1)) * 100);

  let verdict: RiskRewardSuggestion['verdict'] = 'SELECTIVE';
  if (
    backtest.decided >= 3 &&
    backtest.winRatePct >= breakevenWinPct + 8 &&
    setup.volumeConfirmation !== 'WEAK'
  ) {
    verdict = 'FAVORABLE';
  } else if (
    (backtest.decided >= 3 && backtest.winRatePct < breakevenWinPct - 5) ||
    setup.volumeConfirmation === 'WEAK'
  ) {
    verdict = 'CAUTIOUS';
  }

  const targetPlan =
    backtest.decided >= 2 && backtest.t2HitRatePct >= 40 && backtest.avgMfeR >= 2.2
      ? `Scale 50% at T1 (+$${setup.expectedReturnT1Usd.toFixed(2)}, ${setup.riskRewardT1}R), move SL to Entry, and hold 50% for T2 (+$${setup.expectedReturnT2Usd.toFixed(2)}, ${setup.riskRewardT2}R · Hist T2 rate ${backtest.t2HitRatePct}%).`
      : `Book 70%–100% near T1 (+$${setup.expectedReturnT1Usd.toFixed(2)}, ${setup.riskRewardT1}R) and trail tightly; avg historical peak excursion is ${backtest.avgMfeR.toFixed(1)}R.`;

  const marginText =
    setup.marginBlockedUsd != null
      ? ` Est. margin blocked: $${setup.marginBlockedUsd.toFixed(2)}${setup.estChargesUsd ? `, charges ~$${setup.estChargesUsd.toFixed(2)}` : ''} (${setup.brokerName || 'Dana'}).`
      : '';

  const riskPlan =
    setup.slMode === 'CAPPED'
      ? `Using $${setup.appliedRiskUsd.toFixed(2)} cap (less than Calc SL $${setup.structuralRiskUsd.toFixed(2)} at ${setup.lotSize} lot, $${setup.pointsPerDollarAt001 ?? 100} move/$1). Requires ${breakevenWinPct}% win rate for 1:${setup.riskRewardT1} R:R.${marginText}`
      : `Calculated structural SL ($${setup.appliedRiskUsd.toFixed(2)}) is already below your $${maxRiskUsd.toFixed(2)} cap at ${setup.lotSize} lot. Keep stop outside ${fmtSetupPrice(setup.stopLoss)}.${marginText}`;

  const volumeAdvice =
    setup.volumeConfirmation === 'CONFIRMED'
      ? `Strong RVOL (${setup.rvol.toFixed(2)}x) confirms genuine level break.${backtest.volConfirmedTotal > 0 ? ` Past vol-confirmed setups won ${backtest.volConfirmedWinRatePct}% (${backtest.volConfirmedTotal} trades).` : ''}`
      : setup.volumeConfirmation === 'BUILDING'
        ? `Volume is building (${setup.rvol.toFixed(2)}x RVOL, ${setup.volRamp.toFixed(2)}x ramp). Wait for candle close above/below ${fmtSetupPrice(setup.levelPrice)} with RVOL ≥ 1.25x for cleaner follow-through.`
        : `Low volume (${setup.rvol.toFixed(2)}x RVOL) — avoid chasing premature wicks; wait for volume surge ≥ 1.25x before committing ${setup.lotSize} lot.`;

  const headline =
    verdict === 'FAVORABLE'
      ? `High-edge R:R (1:${setup.riskRewardT1} T1 / 1:${setup.riskRewardT2} T2 · ${backtest.winRatePct}% hist hit vs ${breakevenWinPct}% BE)`
      : verdict === 'SELECTIVE'
        ? `Selective setup (${backtest.decided > 0 ? `${backtest.winRatePct}% hist hit vs ${breakevenWinPct}% BE` : `Need ≥${breakevenWinPct}% win rate for 1:${setup.riskRewardT1} R:R`})`
        : `Caution — wait for stronger volume or tighter pullback (${setup.rvol.toFixed(2)}x RVOL · ${breakevenWinPct}% BE required)`;

  return {
    headline,
    targetPlan,
    riskPlan,
    volumeAdvice,
    breakevenWinPct,
    verdict,
  };
}

