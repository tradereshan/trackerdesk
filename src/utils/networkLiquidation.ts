import {
  BreakoutSetup,
  BreakoutTimeframe,
  BrokerProfile,
  Candle,
  MajorLevelAnalysisResult,
  MajorVolLevel,
} from '../types';
import {
  CollectiveFuturesCoinSnapshot,
  DetailedDerivativesSnapshot,
  PRIME_FOCUS_COINS,
} from '../services/networkDerivativesApi';
import { assetOf } from '../services/symbols';
import { buildBreakoutSetupFromCandles } from './breakoutScanner';
import { analyze, analyzeMajorVolatilityLevels, computeExtraStats, evaluate, smcAnalyze } from './patterns';
import { indicators, priceIndicators } from './indicators';
import { computeQuantPriceForecast, QuantPriceForecast } from './priceForecast';
import { evaluateVolatilitySqueeze, VolatilitySqueezeResult } from './volatilitySqueeze';

export interface LiquidationClusterBand {
  id: string;
  priceLow: number;
  priceHigh: number;
  midPrice: number;
  distPct: number;
  side: 'LONG_LIQ' | 'SHORT_LIQ';
  openInterestAtRiskUsd: number;
  marginAtRiskUsd: number;
  avgLeverage: number;
  bookDepthUsd: number;
  cascadeRatio: number; // openInterestAtRiskUsd / max(bookDepthUsd, 1)
  sourceTag: string;
  intensity01: number;
}

export interface MajorLevelPositionBreakdown {
  levelId: string;
  label: string;
  price: number;
  distPct: number;
  side: 'LONG_LIQ' | 'SHORT_LIQ';
  levelType: 'Major Resistance' | 'Major Support' | 'POC / Value Area' | '24h Extreme' | 'Swing Cluster';
  openPositionUsd: number;
  marginUsd: number;
  effectiveLeverage: number;
  bookWallUsd: number;
  cumLiqToReachUsd: number;
  cumMarginToReachUsd: number;
  breakoutProbPct: number;
  strengthScore: number;
  cascadeRisk: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME';
}

export type DerivativesRegime =
  | 'Aggressive New Longs (Price ↑ · OI ↑)'
  | 'Short Covering Rally (Price ↑ · OI ↓)'
  | 'Aggressive New Shorts (Price ↓ · OI ↑)'
  | 'Long Flush / Capitulation (Price ↓ · OI ↓)'
  | 'Balanced Accumulation / Chop';

export interface PredictionFactor {
  id: string;
  name: string;
  signal: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  score: number; // -100..+100
  weightPct: number;
  metricValue: string;
  explanation: string;
}

export interface HorizonPrediction {
  horizon: '1–4 Hours (Magnet Hunt)' | '12–48 Hours (Swing)' | '3–7 Days (Trend)';
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  confidencePct: number;
  targetPrice: number;
  targetMovePct: number;
  rangeLow: number;
  rangeHigh: number;
  thesis: string;
}

export interface CoinMovementPrediction {
  symbol: string;
  markPrice: number;
  overallBias: 'STRONG BULLISH' | 'BULLISH' | 'NEUTRAL / COILING' | 'BEARISH' | 'STRONG BEARISH';
  compositeScore: number; // -100..+100
  confidencePct: number;
  regime: DerivativesRegime;
  estimatedLongExposureUsd: number;
  estimatedShortExposureUsd: number;
  estimatedTotalMarginUsd: number;
  estimatedAvgLeverage: number;
  longLiqNear4PctUsd: number;
  shortLiqNear4PctUsd: number;
  magnetBias: 'UPSIDE SHORT SQUEEZE MAGNET' | 'DOWNSIDE LONG FLUSH MAGNET' | 'BALANCED TWO-WAY MAGNETS';
  primaryMagnetPrice: number;
  secondaryMagnetPrice: number;
  squeeze1h: VolatilitySqueezeResult | null;
  squeeze4h: VolatilitySqueezeResult | null;
  quantForecast: QuantPriceForecast | null;
  factors: PredictionFactor[];
  horizons: HorizonPrediction[];
  bullScenario: { trigger: string; targets: [number, number]; invalidation: number };
  bearScenario: { trigger: string; targets: [number, number]; invalidation: number };
  majorLevels: MajorLevelPositionBreakdown[];
  liqBands: LiquidationClusterBand[];
  summaryHeadline: string;
}

export interface RangeLiquidationSimulation {
  targetPrice: number;
  movePct: number;
  direction: 'DUMP' | 'PUMP' | 'FLAT';
  liquidatedNotionalUsd: number;
  marginWipedUsd: number;
  pctOfTotalOi: number;
  orderBookCushionUsd: number;
  cascadeRatio: number;
  cascadeSeverity: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME';
  levelsTriggeredCount: number;
  sideLabel: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function roundPrice(p: number): number {
  if (!Number.isFinite(p) || p <= 0) return 0;
  if (p >= 10000) return Math.round(p);
  if (p >= 1000) return Number(p.toFixed(1));
  if (p >= 10) return Number(p.toFixed(2));
  if (p >= 0.1) return Number(p.toFixed(4));
  return Number(p.toFixed(6));
}

function estimateEffectiveLeverage(symbol: string, atrPct: number, oiToVolRatio: number): number {
  const isMegaCap = symbol === 'BTCUSDT' || symbol === 'ETHUSDT';
  const base = isMegaCap ? 22 : symbol === 'SOLUSDT' || symbol === 'XRPUSDT' || symbol === 'BNBUSDT' ? 19 : 14;
  // Higher volatility forces lower average leverage on exchanges
  const volAdj = atrPct > 2.2 ? -4 : atrPct > 1.3 ? -1.5 : 2.5;
  const specAdj = oiToVolRatio > 0.45 ? 2.5 : oiToVolRatio < 0.12 ? -1.5 : 0;
  return clamp(Math.round((base + volAdj + specAdj) * 10) / 10, 6, 35);
}

function estimateLongShortShares(params: {
  topTraderLongPct: number | null;
  globalLongPct: number | null;
  fundingRate: number;
  takerBuySellRatio: number | null;
}): { longShare: number; shortShare: number } {
  const weights: number[] = [];
  const vals: number[] = [];

  if (params.topTraderLongPct != null && Number.isFinite(params.topTraderLongPct)) {
    vals.push(clamp(params.topTraderLongPct / 100, 0.25, 0.78));
    weights.push(0.45);
  }
  if (params.globalLongPct != null && Number.isFinite(params.globalLongPct)) {
    vals.push(clamp(params.globalLongPct / 100, 0.25, 0.78));
    weights.push(0.30);
  }
  const fundSkew = clamp(0.5 + params.fundingRate * 420, 0.35, 0.72);
  vals.push(fundSkew);
  weights.push(0.15);

  if (params.takerBuySellRatio != null && Number.isFinite(params.takerBuySellRatio)) {
    const tSkew = clamp(params.takerBuySellRatio / (1 + params.takerBuySellRatio), 0.32, 0.68);
    vals.push(tSkew);
    weights.push(0.10);
  }

  let wSum = 0;
  let vSum = 0;
  for (let i = 0; i < vals.length; i++) {
    wSum += weights[i];
    vSum += vals[i] * weights[i];
  }
  const longShare = wSum > 0 ? clamp(vSum / wSum, 0.3, 0.75) : 0.52;
  return { longShare, shortShare: 1 - longShare };
}

/**
 * Fast collective score & risk summary used across all coins in the multi-coin tracker table.
 */
export function scoreCollectiveCoin(coin: CollectiveFuturesCoinSnapshot): {
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  score: number;
  estMarginUsd: number;
  estAvgLev: number;
  longLiqAt3PctUsd: number;
  shortLiqAt3PctUsd: number;
  regimeTag: string;
} {
  const oiToVol = coin.quoteVolume24h > 0 ? coin.openInterestUsd / coin.quoteVolume24h : 0.25;
  const rangePct = coin.markPrice > 0 ? ((coin.high24h - coin.low24h) / coin.markPrice) * 100 : 3.5;
  const avgLev = estimateEffectiveLeverage(coin.symbol, rangePct / 4, oiToVol);
  const estMarginUsd = avgLev > 0 ? coin.openInterestUsd / avgLev : coin.openInterestUsd * 0.05;

  const { longShare, shortShare } = estimateLongShortShares({
    topTraderLongPct: coin.topTraderLongPct,
    globalLongPct: coin.globalLongPct,
    fundingRate: coin.fundingRate,
    takerBuySellRatio: coin.takerBuySellRatio,
  });

  // Roughly ~42% of high-lev notional (25x-100x) clears inside a +/-3% liquidation sweep
  const nearSweepFraction = clamp(0.28 + (avgLev - 12) * 0.011, 0.26, 0.54);
  const longLiqAt3PctUsd = coin.openInterestUsd * longShare * nearSweepFraction;
  const shortLiqAt3PctUsd = coin.openInterestUsd * shortShare * nearSweepFraction;

  // Quick directional bias score from OI + Funding + Top Trader + Taker Flow + Price Position
  let score = 0;
  const oi4 = coin.oiChange4hPct ?? 0;
  const px24 = coin.priceChange24hPct;

  if (px24 > 0.5 && oi4 > 0.5) score += 22;
  else if (px24 < -0.5 && oi4 > 0.5) score -= 20;
  else if (px24 > 0.5 && oi4 < -1.0) score -= 8;
  else if (px24 < -0.5 && oi4 < -1.0) score += 10;

  if (coin.takerBuySellRatio != null) {
    score += clamp((coin.takerBuySellRatio - 1) * 90, -28, 28);
  }
  if (coin.topTraderLongPct != null && coin.globalLongPct != null) {
    // Smart money ahead of retail
    score += clamp((coin.topTraderLongPct - coin.globalLongPct) * 1.4, -22, 22);
  }
  const fPct = coin.fundingRate * 100;
  if (fPct > 0.035) score -= 18;
  else if (fPct < -0.015) score += 20;

  // Magnet skew (if shorts above > longs below by 25%+, price gravitates up)
  const magnetRatio = longLiqAt3PctUsd > 0 ? shortLiqAt3PctUsd / longLiqAt3PctUsd : 1;
  if (magnetRatio > 1.2) score += 14;
  else if (magnetRatio < 0.8) score -= 14;

  score = clamp(Math.round(score), -100, 100);
  const bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    score >= 16 ? 'BULLISH' : score <= -16 ? 'BEARISH' : 'NEUTRAL';

  let regimeTag = 'Balanced';
  if (px24 >= 0.8 && oi4 >= 0.8) regimeTag = 'New Longs';
  else if (px24 >= 0.8 && oi4 <= -0.8) regimeTag = 'Short Cover';
  else if (px24 <= -0.8 && oi4 >= 0.8) regimeTag = 'New Shorts';
  else if (px24 <= -0.8 && oi4 <= -0.8) regimeTag = 'Long Flush';

  return {
    bias,
    score,
    estMarginUsd,
    estAvgLev: avgLev,
    longLiqAt3PctUsd,
    shortLiqAt3PctUsd,
    regimeTag,
  };
}

export function buildDeepCoinPredictionAndLiquidations(params: {
  symbol: string;
  deriv: DetailedDerivativesSnapshot;
  ticker24?: CollectiveFuturesCoinSnapshot | null;
  candles15m: Candle[];
  candles1h: Candle[];
  candles4h: Candle[];
  candles1d: Candle[];
}): CoinMovementPrediction {
  const { symbol, deriv, ticker24, candles15m, candles1h, candles4h, candles1d } = params;
  const cMain = candles1h.length >= 20 ? candles1h : candles4h;
  const lastCandle = cMain[cMain.length - 1];
  const markPrice = deriv.markPrice || ticker24?.markPrice || lastCandle?.c || 0;
  const totalOi = deriv.openInterestUsd || ticker24?.openInterestUsd || 0;

  // Technical & volatility analysis on real candles
  const res1h = cMain.length >= 20 ? analyze(cMain) : null;
  const extra1h = cMain.length >= 15 ? computeExtraStats(cMain) : null;
  const smc1h = cMain.length >= 20 && res1h ? smcAnalyze(cMain, res1h) : null;
  const ind1h = cMain.length >= 20 && res1h ? indicators(cMain, res1h) : null;
  const priceInd1h = cMain.length >= 20 && res1h ? priceIndicators(cMain, res1h) : null;
  const ev1h = cMain.length >= 20 && res1h ? evaluate(cMain, res1h) : null;
  const majorRes: MajorLevelAnalysisResult | null =
    cMain.length >= 20 ? analyzeMajorVolatilityLevels(cMain, res1h, extra1h, smc1h) : null;

  const squeeze1h = candles1h.length >= 30 ? evaluateVolatilitySqueeze(candles1h) : null;
  const squeeze4h = candles4h.length >= 30 ? evaluateVolatilitySqueeze(candles4h) : null;

  const quantForecast =
    cMain.length >= 20
      ? computeQuantPriceForecast({
          symbol,
          tf: '1h',
          horizon: 'swing',
          candles: cMain,
          res: res1h,
          ev: ev1h,
          ind: ind1h,
          priceInd: priceInd1h,
          smc: smc1h,
          extraStats: extra1h,
          majorLevels: majorRes,
        })
      : null;

  const atrPct = majorRes?.atrPct || squeeze1h?.atrPct || 1.1;
  const qVol = ticker24?.quoteVolume24h || (cMain.slice(-24).reduce((s, b) => s + b.v * b.c, 0) || totalOi * 3);
  const oiToVol = qVol > 0 ? totalOi / qVol : 0.25;
  const avgLeverage = estimateEffectiveLeverage(symbol, atrPct, oiToVol);

  const latestGlobalLong =
    deriv.globalLsSeries[deriv.globalLsSeries.length - 1]?.longPct ?? ticker24?.globalLongPct ?? null;
  const latestTopLong =
    deriv.topPosLsSeries[deriv.topPosLsSeries.length - 1]?.longPct ?? ticker24?.topTraderLongPct ?? null;
  const latestTaker =
    deriv.takerSeries[deriv.takerSeries.length - 1]?.buySellRatio ?? ticker24?.takerBuySellRatio ?? null;

  const { longShare, shortShare } = estimateLongShortShares({
    topTraderLongPct: latestTopLong,
    globalLongPct: latestGlobalLong,
    fundingRate: deriv.fundingRate,
    takerBuySellRatio: latestTaker,
  });

  const estLongOi = totalOi * longShare;
  const estShortOi = totalOi * shortShare;
  const estTotalMargin = avgLeverage > 0 ? totalOi / avgLeverage : totalOi * 0.05;

  // Model volume-weighted recent entry anchors (from 1h + 15m + 4h candles)
  const anchorWindow = cMain.slice(-48);
  let volSum = 0;
  const entryAnchors = anchorWindow.map((b) => {
    const w = Math.max(1e-6, b.v * b.c);
    volSum += w;
    return { entry: (b.h + b.l + 2 * b.c) / 4, weight: w };
  });
  if (volSum <= 0 && markPrice > 0) {
    entryAnchors.push({ entry: markPrice, weight: 1 });
    volSum = 1;
  }

  // Standard leverage tiers distribution (sum = 1.0)
  const leverageTiers = [
    { lev: 100, weight: 0.07, mmr: 0.004 },
    { lev: 50, weight: 0.16, mmr: 0.005 },
    { lev: 25, weight: 0.26, mmr: 0.0065 },
    { lev: 15, weight: 0.23, mmr: 0.01 },
    { lev: 10, weight: 0.18, mmr: 0.0125 },
    { lev: 5, weight: 0.10, mmr: 0.02 },
  ];

  // Build binned liquidation clusters from -10% to +10% (28 steps across 0.7%–1% buckets)
  const bandOffsets = [
    -10, -8.5, -7.2, -6.0, -5.0, -4.0, -3.2, -2.5, -1.8, -1.2, -0.7, -0.35,
    0.35, 0.7, 1.2, 1.8, 2.5, 3.2, 4.0, 5.0, 6.0, 7.2, 8.5, 10,
  ];

  const bands: LiquidationClusterBand[] = [];
  for (let idx = 0; idx < bandOffsets.length - 1; idx++) {
    const aPct = bandOffsets[idx];
    const bPct = bandOffsets[idx + 1];
    // Skip dead center crossing 0
    if (aPct < 0 && bPct > 0) continue;

    const loPct = Math.min(aPct, bPct);
    const hiPct = Math.max(aPct, bPct);
    const pLo = markPrice * (1 + loPct / 100);
    const pHi = markPrice * (1 + hiPct / 100);
    const midP = (pLo + pHi) / 2;
    const isLongLiq = midP < markPrice;

    // Order book liquidity sitting inside this price bucket
    const depthPool = (isLongLiq ? deriv.orderBookBids : deriv.orderBookAsks)
      .filter((o) => o.price >= pLo && o.price <= pHi)
      .reduce((s, o) => s + o.usd, 0);

    bands.push({
      id: `band-${idx}`,
      priceLow: roundPrice(pLo),
      priceHigh: roundPrice(pHi),
      midPrice: roundPrice(midP),
      distPct: Number(((loPct + hiPct) / 2).toFixed(2)),
      side: isLongLiq ? 'LONG_LIQ' : 'SHORT_LIQ',
      openInterestAtRiskUsd: 0,
      marginAtRiskUsd: 0,
      avgLeverage: 0,
      bookDepthUsd: Math.round(depthPool),
      cascadeRatio: 0,
      sourceTag: '',
      intensity01: 0,
    });
  }

  // Distribute modeled entry anchors * leverage tiers into liquidation bands
  const bandLevWeighted = new Array(bands.length).fill(0);
  for (const anchor of entryAnchors) {
    const wFrac = anchor.weight / volSum;
    for (const tier of leverageTiers) {
      const longLiqP = anchor.entry * (1 - 1 / tier.lev + tier.mmr);
      const shortLiqP = anchor.entry * (1 + 1 / tier.lev - tier.mmr);

      const longNotional = estLongOi * wFrac * tier.weight;
      const shortNotional = estShortOi * wFrac * tier.weight;

      // Place long liquidation if strictly below current price (not already liquidated!)
      if (longLiqP > 0 && longLiqP < markPrice * 0.997) {
        const bIdx = bands.findIndex(
          (b) => b.side === 'LONG_LIQ' && longLiqP >= b.priceLow && longLiqP <= b.priceHigh
        );
        if (bIdx >= 0) {
          bands[bIdx].openInterestAtRiskUsd += longNotional;
          bands[bIdx].marginAtRiskUsd += longNotional / tier.lev;
          bandLevWeighted[bIdx] += longNotional * tier.lev;
        }
      }

      // Place short liquidation if strictly above current price
      if (shortLiqP > markPrice * 1.003) {
        const bIdx = bands.findIndex(
          (b) => b.side === 'SHORT_LIQ' && shortLiqP >= b.priceLow && shortLiqP <= b.priceHigh
        );
        if (bIdx >= 0) {
          bands[bIdx].openInterestAtRiskUsd += shortNotional;
          bands[bIdx].marginAtRiskUsd += shortNotional / tier.lev;
          bandLevWeighted[bIdx] += shortNotional * tier.lev;
        }
      }
    }
  }

  // Amplify bands overlapping real Major Structural Levels & Orderbook Walls (where traders visibly cluster stops/entries!)
  const structuralPrices: { price: number; weight: number; tag: string }[] = [];
  if (majorRes?.levels?.length) {
    for (const lv of majorRes.levels) {
      structuralPrices.push({
        price: lv.price,
        weight: clamp(lv.strengthScore / 65, 0.8, 1.9),
        tag: lv.chartLabel || lv.shortLabel || 'Major Level',
      });
    }
  }
  if (extra1h) {
    structuralPrices.push({ price: extra1h.pocP, weight: 1.45, tag: 'POC' });
    structuralPrices.push({ price: extra1h.vah, weight: 1.25, tag: 'VAH' });
    structuralPrices.push({ price: extra1h.val, weight: 1.25, tag: 'VAL' });
  }

  for (const b of bands) {
    for (const sp of structuralPrices) {
      if (sp.price >= b.priceLow && sp.price <= b.priceHigh) {
        b.openInterestAtRiskUsd *= 1 + (sp.weight - 0.7) * 0.45;
        b.marginAtRiskUsd *= 1 + (sp.weight - 0.7) * 0.45;
        if (!b.sourceTag) b.sourceTag = sp.tag;
      }
    }
    b.avgLeverage =
      b.openInterestAtRiskUsd > 0
        ? Math.round((bandLevWeighted[bands.indexOf(b)] / b.openInterestAtRiskUsd) * 10) / 10
        : avgLeverage;
    if (!Number.isFinite(b.avgLeverage) || b.avgLeverage <= 0) b.avgLeverage = avgLeverage;
    const cushion = Math.max(b.bookDepthUsd, totalOi * 0.0008, 50_000);
    b.cascadeRatio = Number((b.openInterestAtRiskUsd / cushion).toFixed(2));
  }

  const maxBandUsd = Math.max(1, ...bands.map((b) => b.openInterestAtRiskUsd));
  for (const b of bands) {
    b.intensity01 = clamp(b.openInterestAtRiskUsd / maxBandUsd, 0.04, 1);
  }

  // Build Major Levels + Open Position & Margin Breakdown
  const levelMap = new Map<string, MajorLevelPositionBreakdown>();
  const addMajorLevel = (
    id: string,
    label: string,
    price: number,
    levelType: MajorLevelPositionBreakdown['levelType'],
    breakoutProbPct: number,
    strengthScore: number,
    rawMajor?: MajorVolLevel
  ) => {
    if (!Number.isFinite(price) || price <= 0 || markPrice <= 0) return;
    const distPct = ((price - markPrice) / markPrice) * 100;
    if (Math.abs(distPct) > 15 || Math.abs(distPct) < 0.15) return;
    const side: 'LONG_LIQ' | 'SHORT_LIQ' = price < markPrice ? 'LONG_LIQ' : 'SHORT_LIQ';

    // Open position concentrated in +/-0.6% zone around this major level
    const zoneLo = price * 0.994;
    const zoneHi = price * 1.006;
    const overlappingBands = bands.filter((b) => b.priceHigh >= zoneLo && b.priceLow <= zoneHi);
    const baseOpenPos = overlappingBands.reduce((s, b) => s + b.openInterestAtRiskUsd, 0);
    const localOpenPos =
      baseOpenPos > 0
        ? baseOpenPos * (0.9 + strengthScore / 180)
        : totalOi * 0.028 * clamp(strengthScore / 70, 0.5, 1.6);

    const effLev =
      overlappingBands.length > 0
        ? overlappingBands.reduce((s, b) => s + b.avgLeverage, 0) / overlappingBands.length
        : clamp(Math.round((100 / Math.max(1.2, Math.abs(distPct) * 1.4)) * 10) / 10, 4, 50);
    const localMargin = localOpenPos / Math.max(2, effLev);

    const bookPool = (side === 'LONG_LIQ' ? deriv.orderBookBids : deriv.orderBookAsks)
      .filter((o) => o.price >= zoneLo && o.price <= zoneHi)
      .reduce((s, o) => s + o.usd, 0);

    // Cumulative liquidation triggered if price moves from markPrice to this major level
    const cumBands = bands.filter((b) =>
      side === 'LONG_LIQ'
        ? b.side === 'LONG_LIQ' && b.midPrice >= price && b.midPrice <= markPrice
        : b.side === 'SHORT_LIQ' && b.midPrice <= price && b.midPrice >= markPrice
    );
    const cumLiq = cumBands.reduce((s, b) => s + b.openInterestAtRiskUsd, 0) + localOpenPos * 0.35;
    const cumMargin = cumBands.reduce((s, b) => s + b.marginAtRiskUsd, 0) + localMargin * 0.35;

    const depthRatio = localOpenPos / Math.max(bookPool, totalOi * 0.001, 50_000);
    const cascadeRisk: MajorLevelPositionBreakdown['cascadeRisk'] =
      depthRatio >= 4 ? 'EXTREME' : depthRatio >= 2.2 ? 'HIGH' : depthRatio >= 1.1 ? 'MODERATE' : 'LOW';

    const dedupKey = `${side}:${Math.round(distPct * 2)}`;
    const existing = levelMap.get(dedupKey);
    if (!existing || strengthScore > existing.strengthScore) {
      levelMap.set(dedupKey, {
        levelId: rawMajor?.id || id,
        label,
        price: roundPrice(price),
        distPct: Number(distPct.toFixed(2)),
        side,
        levelType,
        openPositionUsd: Math.round(localOpenPos),
        marginUsd: Math.round(localMargin),
        effectiveLeverage: Math.round(effLev * 10) / 10,
        bookWallUsd: Math.round(bookPool),
        cumLiqToReachUsd: Math.round(cumLiq),
        cumMarginToReachUsd: Math.round(cumMargin),
        breakoutProbPct: Math.round(breakoutProbPct),
        strengthScore: Math.round(strengthScore),
        cascadeRisk,
      });
    }
  };

  if (majorRes?.levels) {
    for (const lv of majorRes.levels) {
      addMajorLevel(
        lv.id,
        lv.chartLabel || lv.shortLabel || (lv.side === 'res' ? 'Resistance' : 'Support'),
        lv.price,
        lv.side === 'res' ? 'Major Resistance' : 'Major Support',
        lv.breakoutProbPct,
        lv.strengthScore,
        lv
      );
    }
  }
  if (extra1h) {
    addMajorLevel('poc', 'Volume POC', extra1h.pocP, 'POC / Value Area', 55, 76);
    addMajorLevel('vah', 'Value Area High (VAH)', extra1h.vah, 'POC / Value Area', 62, 70);
    addMajorLevel('val', 'Value Area Low (VAL)', extra1h.val, 'POC / Value Area', 60, 70);
  }
  if (ticker24) {
    addMajorLevel('h24', '24h High Sweep', ticker24.high24h, '24h Extreme', 64, 78);
    addMajorLevel('l24', '24h Low Sweep', ticker24.low24h, '24h Extreme', 64, 78);
  }
  // Ensure top high-density liquidation clusters appear if major levels were sparse
  const sortedBySize = [...bands].sort((a, b) => b.openInterestAtRiskUsd - a.openInterestAtRiskUsd);
  for (const b of sortedBySize.slice(0, 4)) {
    addMajorLevel(
      b.id,
      b.side === 'LONG_LIQ' ? `Long Liq Cluster (${b.avgLeverage}x)` : `Short Liq Cluster (${b.avgLeverage}x)`,
      b.midPrice,
      'Swing Cluster',
      clamp(Math.round(45 + b.intensity01 * 35), 40, 85),
      Math.round(55 + b.intensity01 * 30)
    );
  }

  const majorLevels = Array.from(levelMap.values()).sort((a, b) => b.price - a.price);

  // Near-term (+/-4%) liquidation magnets
  const longLiqNear4PctUsd = bands
    .filter((b) => b.side === 'LONG_LIQ' && b.distPct >= -4.5)
    .reduce((s, b) => s + b.openInterestAtRiskUsd, 0);
  const shortLiqNear4PctUsd = bands
    .filter((b) => b.side === 'SHORT_LIQ' && b.distPct <= 4.5)
    .reduce((s, b) => s + b.openInterestAtRiskUsd, 0);

  // Orderbook defense within +/-4%
  const bidNear4Usd = deriv.orderBookBids
    .filter((o) => o.price >= markPrice * 0.96)
    .reduce((s, o) => s + o.usd, 0);
  const askNear4Usd = deriv.orderBookAsks
    .filter((o) => o.price <= markPrice * 1.04)
    .reduce((s, o) => s + o.usd, 0);

  // Multi-factor Movement Prediction Calculation
  const oiChg4 = deriv.oiChange4hPct ?? ticker24?.oiChange4hPct ?? 0;
  const oiChg24 = deriv.oiChange24hPct ?? ticker24?.oiChange24hPct ?? 0;
  const chg24 = ticker24?.priceChange24hPct ?? (cMain.length >= 25 ? ((markPrice - cMain[cMain.length - 25].c) / cMain[cMain.length - 25].c) * 100 : 0);
  const chg4 = cMain.length >= 5 ? ((markPrice - cMain[cMain.length - 5].c) / cMain[cMain.length - 5].c) * 100 : chg24 / 3;

  let regime: DerivativesRegime = 'Balanced Accumulation / Chop';
  if (chg4 >= 0.4 && oiChg4 >= 0.6) regime = 'Aggressive New Longs (Price ↑ · OI ↑)';
  else if (chg4 >= 0.4 && oiChg4 <= -0.6) regime = 'Short Covering Rally (Price ↑ · OI ↓)';
  else if (chg4 <= -0.4 && oiChg4 >= 0.6) regime = 'Aggressive New Shorts (Price ↓ · OI ↑)';
  else if (chg4 <= -0.4 && oiChg4 <= -0.6) regime = 'Long Flush / Capitulation (Price ↓ · OI ↓)';

  // Factor 1: Liquidation Magnet Asymmetry (22%)
  const liqSum = Math.max(1, shortLiqNear4PctUsd + longLiqNear4PctUsd);
  const rawMagSkew = ((shortLiqNear4PctUsd - longLiqNear4PctUsd) / liqSum) * 140;
  const bookAsym =
    bidNear4Usd + askNear4Usd > 0 ? ((bidNear4Usd - askNear4Usd) / (bidNear4Usd + askNear4Usd)) * 45 : 0;
  const f1Score = clamp(Math.round(rawMagSkew + bookAsym * 0.6), -100, 100);

  // Factor 2: OI + Price Quadrant Trend (16%)
  let f2Score = 0;
  if (chg4 > 0.3 && oiChg4 > 0.4) f2Score = clamp(Math.round(30 + oiChg4 * 8 + chg4 * 6), 15, 90);
  else if (chg4 < -0.3 && oiChg4 > 0.4) f2Score = clamp(Math.round(-30 - oiChg4 * 8 + chg4 * 6), -90, -15);
  else if (chg4 > 0.3 && oiChg4 < -0.5) f2Score = -18;
  else if (chg4 < -0.3 && oiChg4 < -0.5) f2Score = 22;
  else f2Score = clamp(Math.round(oiChg24 * 1.5), -25, 25);

  // Factor 3: Smart Money vs Retail Positioning (16%)
  const topVsRetail =
    latestTopLong != null && latestGlobalLong != null ? latestTopLong - latestGlobalLong : 0;
  const retailOvercrowded =
    latestGlobalLong != null ? (latestGlobalLong > 63 ? -(latestGlobalLong - 60) * 2.4 : latestGlobalLong < 40 ? (42 - latestGlobalLong) * 2.4 : 0) : 0;
  const f3Score = clamp(Math.round(topVsRetail * 2.5 + retailOvercrowded), -100, 100);

  // Factor 4: Funding Rate & Perp Basis Carry (12%)
  const fPct = deriv.fundingRate * 100;
  let f4Score = 0;
  if (fPct >= 0.03) f4Score = clamp(Math.round(-(fPct - 0.015) * 900), -95, -20);
  else if (fPct <= -0.01) f4Score = clamp(Math.round((-fPct + 0.005) * 1100), 20, 95);
  else f4Score = clamp(Math.round(deriv.basisPct * 60 - fPct * 250), -30, 30);

  // Factor 5: Taker Buy / Sell Aggressive Flow (14%)
  const takerAvg =
    deriv.takerSeries.length >= 3
      ? deriv.takerSeries.slice(-3).reduce((s, t) => s + t.buySellRatio, 0) / 3
      : latestTaker ?? 1;
  const f5Score = clamp(Math.round((takerAvg - 1) * 175), -100, 100);

  // Factor 6: Multi-Timeframe Structure & Volatility Squeeze (12%)
  let mtfScore = 0;
  const checkTf = (bars: Candle[], w: number) => {
    if (bars.length < 25) return;
    const c = bars[bars.length - 1].c;
    const slice20 = bars.slice(-20).reduce((s, x) => s + x.c, 0) / 20;
    const slice50 = bars.slice(-Math.min(50, bars.length)).reduce((s, x) => s + x.c, 0) / Math.min(50, bars.length);
    if (c > slice20 && slice20 > slice50) mtfScore += w;
    else if (c < slice20 && slice20 < slice50) mtfScore -= w;
    else if (c > slice20) mtfScore += w * 0.45;
    else mtfScore -= w * 0.45;
  };
  checkTf(candles15m, 25);
  checkTf(candles1h, 30);
  checkTf(candles4h, 25);
  checkTf(candles1d, 20);
  if (squeeze1h?.regime === 'SQUEEZE_FIRING') {
    mtfScore += squeeze1h.momentum >= 0 ? 18 : -18;
  }
  const f6Score = clamp(Math.round(mtfScore), -100, 100);

  // Factor 7: Technical Quant Forecast (8%)
  const f7Score = clamp(Math.round(quantForecast?.compositeScore ?? 0), -100, 100);

  const signalOf = (sc: number): PredictionFactor['signal'] =>
    sc >= 14 ? 'BULLISH' : sc <= -14 ? 'BEARISH' : 'NEUTRAL';

  const factors: PredictionFactor[] = [
    {
      id: 'magnet',
      name: 'Liquidation Magnet & Book Imbalance',
      signal: signalOf(f1Score),
      score: f1Score,
      weightPct: 22,
      metricValue: `↑ $${(shortLiqNear4PctUsd / 1e6).toFixed(1)}M vs ↓ $${(longLiqNear4PctUsd / 1e6).toFixed(1)}M`,
      explanation:
        f1Score > 12
          ? 'Denser short-liquidation liquidity rests above spot with thinner ask resistance — favors upside liquidity hunt.'
          : f1Score < -12
            ? 'Heavy long-liquidation cluster sits close below spot — vulnerable to downward stop/liq sweep.'
            : 'Near-term long and short liquidation pools are closely balanced.',
    },
    {
      id: 'oi_regime',
      name: 'OI + Price Flow Quadrant',
      signal: signalOf(f2Score),
      score: f2Score,
      weightPct: 16,
      metricValue: `4h OI ${oiChg4 >= 0 ? '+' : ''}${oiChg4.toFixed(2)}% · Px ${chg4 >= 0 ? '+' : ''}${chg4.toFixed(2)}%`,
      explanation: regime,
    },
    {
      id: 'smart_money',
      name: 'Top Traders vs Global Crowd Skew',
      signal: signalOf(f3Score),
      score: f3Score,
      weightPct: 16,
      metricValue: `Top ${latestTopLong != null ? latestTopLong.toFixed(1) : '—'}% L · Crowd ${latestGlobalLong != null ? latestGlobalLong.toFixed(1) : '—'}% L`,
      explanation:
        topVsRetail > 3
          ? 'Top trader positions hold a noticeably stronger long skew than retail accounts (smart-money accumulation).'
          : topVsRetail < -3
            ? 'Retail is crowded long relative to top trader positioning — classic contrarian long-squeeze risk.'
            : 'Top traders and retail accounts show aligned positioning.',
    },
    {
      id: 'funding',
      name: 'Funding Rate & Perp Basis',
      signal: signalOf(f4Score),
      score: f4Score,
      weightPct: 12,
      metricValue: `${fPct >= 0 ? '+' : ''}${fPct.toFixed(4)}% (Basis ${deriv.basisPct >= 0 ? '+' : ''}${deriv.basisPct.toFixed(3)}%)`,
      explanation:
        fPct >= 0.03
          ? 'Elevated positive funding indicates crowded leveraged longs paying carry — susceptible to sudden flush.'
          : fPct <= -0.01
            ? 'Negative funding means shorts are paying longs — creates strong upside short-squeeze fuel.'
            : 'Healthy neutral funding with low carry distortion.',
    },
    {
      id: 'taker',
      name: 'Aggressive Taker Buy / Sell Ratio',
      signal: signalOf(f5Score),
      score: f5Score,
      weightPct: 14,
      metricValue: `${takerAvg.toFixed(2)}x (3h avg)`,
      explanation:
        takerAvg >= 1.06
          ? 'Market-order buyers are absorbing asks faster than sellers across recent 1h intervals.'
          : takerAvg <= 0.94
            ? 'Market-order sellers dominate recent futures taker volume.'
            : 'Two-sided taker flow without extreme market-order aggression.',
    },
    {
      id: 'mtf',
      name: 'MTF Trend & Volatility Squeeze',
      signal: signalOf(f6Score),
      score: f6Score,
      weightPct: 12,
      metricValue: squeeze1h ? `${squeeze1h.regime} (BB ${squeeze1h.bbwPercentile}th %)` : 'Trend Check',
      explanation: squeeze1h?.squeezeOn
        ? `Bollinger inside Keltner tight squeeze (${squeeze1h.squeezeBars} bars) — sharp directional expansion imminent.`
        : `15m/1h/4h/1d EMA structure alignment scores ${f6Score >= 0 ? '+' : ''}${f6Score}.`,
    },
    {
      id: 'quant',
      name: 'Structural Pattern & SMC Forecast',
      signal: signalOf(f7Score),
      score: f7Score,
      weightPct: 8,
      metricValue: quantForecast ? `${quantForecast.bias} (${quantForecast.confidencePct}% conf)` : 'Neutral',
      explanation: quantForecast?.headline || 'Candlestick + SMC + Major Level statistical composite.',
    },
  ];

  const compositeScore = clamp(
    Math.round(factors.reduce((s, f) => s + f.score * (f.weightPct / 100), 0)),
    -100,
    100
  );

  const overallBias: CoinMovementPrediction['overallBias'] =
    compositeScore >= 36
      ? 'STRONG BULLISH'
      : compositeScore >= 14
        ? 'BULLISH'
        : compositeScore <= -36
          ? 'STRONG BEARISH'
          : compositeScore <= -14
            ? 'BEARISH'
            : 'NEUTRAL / COILING';

  const confidencePct = clamp(Math.round(48 + Math.abs(compositeScore) * 0.45), 42, 91);

  const magnetBias: CoinMovementPrediction['magnetBias'] =
    shortLiqNear4PctUsd > longLiqNear4PctUsd * 1.18
      ? 'UPSIDE SHORT SQUEEZE MAGNET'
      : longLiqNear4PctUsd > shortLiqNear4PctUsd * 1.18
        ? 'DOWNSIDE LONG FLUSH MAGNET'
        : 'BALANCED TWO-WAY MAGNETS';

  // Identify strongest upside and downside cluster magnets
  const topShortBand = bands
    .filter((b) => b.side === 'SHORT_LIQ' && b.distPct <= 6.5)
    .sort((a, b) => b.openInterestAtRiskUsd - a.openInterestAtRiskUsd)[0];
  const topLongBand = bands
    .filter((b) => b.side === 'LONG_LIQ' && b.distPct >= -6.5)
    .sort((a, b) => b.openInterestAtRiskUsd - a.openInterestAtRiskUsd)[0];

  const upMagnet = topShortBand?.midPrice || roundPrice(markPrice * (1 + Math.max(1.8, atrPct * 1.6) / 100));
  const dnMagnet = topLongBand?.midPrice || roundPrice(markPrice * (1 - Math.max(1.8, atrPct * 1.6) / 100));
  const primaryMagnetPrice = compositeScore >= 0 ? upMagnet : dnMagnet;
  const secondaryMagnetPrice = compositeScore >= 0 ? dnMagnet : upMagnet;

  // Compute Horizon Predictions (grounded in ATR + Liquidation Clusters + Composite Score)
  const atrVal = Math.max(markPrice * 0.004, majorRes?.atr14 || (markPrice * atrPct) / 100);
  const dirUnit = clamp(compositeScore / 55, -1, 1);

  const buildHorizon = (
    label: HorizonPrediction['horizon'],
    multAtr: number,
    biasBias: number
  ): HorizonPrediction => {
    const sc = clamp(Math.round(compositeScore * 0.8 + biasBias * 0.2), -100, 100);
    const b: HorizonPrediction['bias'] = sc >= 14 ? 'BULLISH' : sc <= -14 ? 'BEARISH' : 'NEUTRAL';
    const expMove = dirUnit * atrVal * multAtr * 0.72;
    const tgt =
      label.startsWith('1–4') && Math.abs(sc) >= 15
        ? sc > 0
          ? upMagnet
          : dnMagnet
        : roundPrice(markPrice + expMove);
    const pct = markPrice > 0 ? Number((((tgt - markPrice) / markPrice) * 100).toFixed(2)) : 0;
    const rLo = roundPrice(markPrice - atrVal * multAtr * (sc > 0 ? 0.55 : 1.05));
    const rHi = roundPrice(markPrice + atrVal * multAtr * (sc < 0 ? 0.55 : 1.05));
    return {
      horizon: label,
      bias: b,
      confidencePct: clamp(Math.round(46 + Math.abs(sc) * 0.42), 40, 90),
      targetPrice: tgt,
      targetMovePct: pct,
      rangeLow: rLo,
      rangeHigh: rHi,
      thesis:
        b === 'BULLISH'
          ? `Targets upside liquidity/resistance near ${roundPrice(tgt)} (${pct >= 0 ? '+' : ''}${pct}%), fueled by ${magnetBias === 'UPSIDE SHORT SQUEEZE MAGNET' ? 'short-liq squeeze clusters' : 'positive flow structure'}.`
          : b === 'BEARISH'
            ? `Gravitates toward downside liquidity pool near ${roundPrice(tgt)} (${pct}%), driven by ${fPct > 0.025 ? 'overheated long carry & long liq sweep' : 'seller dominance'}.`
            : `Expected two-way sweep between ${rLo} and ${rHi} before sustained expansion.`,
    };
  };

  const horizons: HorizonPrediction[] = [
    buildHorizon('1–4 Hours (Magnet Hunt)', 1.5, f1Score * 0.5 + f5Score * 0.5),
    buildHorizon('12–48 Hours (Swing)', 3.4, f2Score * 0.5 + f6Score * 0.5),
    buildHorizon('3–7 Days (Trend)', 6.5, f6Score * 0.6 + f7Score * 0.4),
  ];

  const nearestRes = majorLevels.find((m) => m.price > markPrice)?.price || roundPrice(markPrice * 1.022);
  const nearestSup = majorLevels.find((m) => m.price < markPrice)?.price || roundPrice(markPrice * 0.978);

  const bullT1 = upMagnet > markPrice ? upMagnet : roundPrice(markPrice + atrVal * 2.2);
  const bullT2 = roundPrice(Math.max(bullT1 * 1.018, markPrice + atrVal * 4.5));
  const bearT1 = dnMagnet < markPrice ? dnMagnet : roundPrice(markPrice - atrVal * 2.2);
  const bearT2 = roundPrice(Math.min(bearT1 * 0.982, markPrice - atrVal * 4.5));

  const summaryHeadline = `${symbol} shows ${overallBias} pressure (${compositeScore >= 0 ? '+' : ''}${compositeScore}/100, ${confidencePct}% conf) under "${regime}". Primary liquidity magnet sits at ${primaryMagnetPrice}.`;

  return {
    symbol,
    markPrice,
    overallBias,
    compositeScore,
    confidencePct,
    regime,
    estimatedLongExposureUsd: Math.round(estLongOi),
    estimatedShortExposureUsd: Math.round(estShortOi),
    estimatedTotalMarginUsd: Math.round(estTotalMargin),
    estimatedAvgLeverage: avgLeverage,
    longLiqNear4PctUsd: Math.round(longLiqNear4PctUsd),
    shortLiqNear4PctUsd: Math.round(shortLiqNear4PctUsd),
    magnetBias,
    primaryMagnetPrice,
    secondaryMagnetPrice,
    squeeze1h,
    squeeze4h,
    quantForecast,
    factors,
    horizons,
    bullScenario: {
      trigger: `Hold above ${nearestSup} & reclaim ${nearestRes} with rising OI + taker ratio > 1.05`,
      targets: [roundPrice(bullT1), roundPrice(bullT2)],
      invalidation: roundPrice(Math.min(nearestSup, markPrice - atrVal * 1.35)),
    },
    bearScenario: {
      trigger: `Lose ${nearestSup} support with expanding sell delta or funding long squeeze`,
      targets: [roundPrice(bearT1), roundPrice(bearT2)],
      invalidation: roundPrice(Math.max(nearestRes, markPrice + atrVal * 1.35)),
    },
    majorLevels,
    liqBands: bands,
    summaryHeadline,
  };
}

/**
 * Computes exact liquidations triggered, margin wiped, and orderbook absorption if price moves to targetPrice.
 */
export function simulateTargetPriceLiquidation(params: {
  targetPrice: number;
  prediction: CoinMovementPrediction;
  deriv: DetailedDerivativesSnapshot;
}): RangeLiquidationSimulation {
  const { targetPrice, prediction, deriv } = params;
  const spot = prediction.markPrice;
  if (!(spot > 0) || !Number.isFinite(targetPrice) || targetPrice <= 0) {
    return {
      targetPrice: spot,
      movePct: 0,
      direction: 'FLAT',
      liquidatedNotionalUsd: 0,
      marginWipedUsd: 0,
      pctOfTotalOi: 0,
      orderBookCushionUsd: 0,
      cascadeRatio: 0,
      cascadeSeverity: 'LOW',
      levelsTriggeredCount: 0,
      sideLabel: 'No move',
    };
  }

  const movePct = ((targetPrice - spot) / spot) * 100;
  const direction: RangeLiquidationSimulation['direction'] =
    movePct < -0.05 ? 'DUMP' : movePct > 0.05 ? 'PUMP' : 'FLAT';

  let liqUsd = 0;
  let marginUsd = 0;
  let triggeredBands = 0;

  for (const b of prediction.liqBands) {
    if (direction === 'DUMP' && b.side === 'LONG_LIQ' && b.priceHigh >= targetPrice) {
      // Partial inclusion if target sits inside the bucket
      const span = Math.max(1e-9, b.priceHigh - b.priceLow);
      const frac = targetPrice <= b.priceLow ? 1 : clamp((b.priceHigh - targetPrice) / span, 0, 1);
      if (frac > 0) {
        liqUsd += b.openInterestAtRiskUsd * frac;
        marginUsd += b.marginAtRiskUsd * frac;
        triggeredBands++;
      }
    } else if (direction === 'PUMP' && b.side === 'SHORT_LIQ' && b.priceLow <= targetPrice) {
      const span = Math.max(1e-9, b.priceHigh - b.priceLow);
      const frac = targetPrice >= b.priceHigh ? 1 : clamp((targetPrice - b.priceLow) / span, 0, 1);
      if (frac > 0) {
        liqUsd += b.openInterestAtRiskUsd * frac;
        marginUsd += b.marginAtRiskUsd * frac;
        triggeredBands++;
      }
    }
  }

  const bookPool =
    direction === 'DUMP'
      ? deriv.orderBookBids
          .filter((o) => o.price >= targetPrice && o.price <= spot)
          .reduce((s, o) => s + o.usd, 0)
      : direction === 'PUMP'
        ? deriv.orderBookAsks
            .filter((o) => o.price <= targetPrice && o.price >= spot)
            .reduce((s, o) => s + o.usd, 0)
        : 0;

  const totalOi = Math.max(1, deriv.openInterestUsd || prediction.estimatedLongExposureUsd + prediction.estimatedShortExposureUsd);
  const pctOfTotalOi = (liqUsd / totalOi) * 100;
  const cascadeRatio = Number((liqUsd / Math.max(bookPool, totalOi * 0.001, 100_000)).toFixed(2));
  const cascadeSeverity: RangeLiquidationSimulation['cascadeSeverity'] =
    cascadeRatio >= 5 || pctOfTotalOi >= 12
      ? 'EXTREME'
      : cascadeRatio >= 2.5 || pctOfTotalOi >= 6
        ? 'HIGH'
        : cascadeRatio >= 1.2 || pctOfTotalOi >= 2.5
          ? 'MODERATE'
          : 'LOW';

  return {
    targetPrice: roundPrice(targetPrice),
    movePct: Number(movePct.toFixed(2)),
    direction,
    liquidatedNotionalUsd: Math.round(liqUsd),
    marginWipedUsd: Math.round(marginUsd),
    pctOfTotalOi: Number(pctOfTotalOi.toFixed(2)),
    orderBookCushionUsd: Math.round(bookPool),
    cascadeRatio,
    cascadeSeverity,
    levelsTriggeredCount: triggeredBands,
    sideLabel:
      direction === 'DUMP'
        ? 'Long Positions Liquidated (Forced Sells)'
        : direction === 'PUMP'
          ? 'Short Positions Liquidated (Forced Buys)'
          : 'At Current Mark Price',
  };
}

export interface ConsolidatedCoinIntel {
  coin: CollectiveFuturesCoinSnapshot;
  isPrimeFocus: boolean;
  primeRank: number;
  liqRisk: ReturnType<typeof scoreCollectiveCoin>;
  chartAnalysis: {
    compositeScore: number;
    verdict: string;
    rsi14: number;
    squeezeRegime: string;
    bbwPercentile: number;
    smcTrend: number;
    pocPrice: number | null;
    nearestRes: { price: number; distPct: number; breakoutProbPct: number } | null;
    nearestSup: { price: number; distPct: number; breakoutProbPct: number } | null;
    quantBias: string | null;
    quantMovePct: number | null;
    primaryMagnetPrice: number;
  } | null;
  scanner: {
    topSetup: BreakoutSetup | null;
    allSetups: BreakoutSetup[];
  };
  combinedScore: number;
  combinedCall: 'STRONG BUY' | 'BULLISH' | 'NEUTRAL' | 'BEARISH' | 'STRONG SELL';
}

export function buildConsolidatedCoinIntel(params: {
  coin: CollectiveFuturesCoinSnapshot;
  candles: Candle[];
  tf: BreakoutTimeframe;
  broker?: BrokerProfile;
  lotSize?: number;
  maxRiskUsd?: number;
}): ConsolidatedCoinIntel {
  const { coin, candles, tf, broker, lotSize = 0.01, maxRiskUsd = 3 } = params;
  const liqRisk = scoreCollectiveCoin(coin);
  const primeIdx = (PRIME_FOCUS_COINS as readonly string[]).indexOf(coin.symbol);
  const isPrimeFocus = primeIdx >= 0;
  const primeRank = isPrimeFocus ? primeIdx : 99;

  let chartAnalysis: ConsolidatedCoinIntel['chartAnalysis'] = null;
  let allSetups: BreakoutSetup[] = [];

  if (candles.length >= 30) {
    const res = analyze(candles);
    const ev = evaluate(candles, res);
    const extra = computeExtraStats(candles);
    const smc = smcAnalyze(candles, res);
    const ind = indicators(candles, res);
    const priceInd = priceIndicators(candles, res);
    const major = analyzeMajorVolatilityLevels(candles, res, extra, smc);
    const sq = evaluateVolatilitySqueeze(candles);
    const qf = computeQuantPriceForecast({
      symbol: coin.symbol,
      tf,
      horizon: 'swing',
      candles,
      res,
      ev,
      ind,
      priceInd,
      smc,
      extraStats: extra,
      majorLevels: major,
    });

    const asset = assetOf(coin.symbol);
    allSetups = buildBreakoutSetupFromCandles(asset, tf, candles, {
      lotSize,
      maxRiskUsd,
      broker,
    });

    const resLevel = major?.levels.find((lv) => lv.side === 'res') || null;
    const supLevel = major?.levels.find((lv) => lv.side === 'sup') || null;

    const shortMagBias = liqRisk.shortLiqAt3PctUsd >= liqRisk.longLiqAt3PctUsd;
    const primaryMagnetPrice = shortMagBias
      ? resLevel?.price || roundPrice(coin.markPrice * 1.028)
      : supLevel?.price || roundPrice(coin.markPrice * 0.972);

    chartAnalysis = {
      compositeScore: ev.comp,
      verdict: ev.verdict,
      rsi14: Math.round(ev.rsi),
      squeezeRegime: sq?.regime ?? 'NORMAL',
      bbwPercentile: sq?.bbwPercentile ?? 50,
      smcTrend: smc.trend,
      pocPrice: extra?.pocP ?? null,
      nearestRes: resLevel
        ? {
            price: resLevel.price,
            distPct: resLevel.distPct,
            breakoutProbPct: resLevel.breakoutProbPct,
          }
        : null,
      nearestSup: supLevel
        ? {
            price: supLevel.price,
            distPct: supLevel.distPct,
            breakoutProbPct: supLevel.breakoutProbPct,
          }
        : null,
      quantBias: qf?.bias ?? null,
      quantMovePct: qf?.predictedChangePct ?? null,
      primaryMagnetPrice,
    };
  }

  const topSetup = allSetups[0] || null;
  const chartComp = chartAnalysis?.compositeScore ?? 0;
  const setupSignal = topSetup
    ? (topSetup.side === 'LONG' ? 1 : -1) * clamp(Math.round(topSetup.score * 0.75), 10, 80)
    : 0;

  const combinedScore = clamp(
    Math.round(liqRisk.score * 0.45 + chartComp * 0.35 + setupSignal * 0.2),
    -100,
    100
  );

  const combinedCall: ConsolidatedCoinIntel['combinedCall'] =
    combinedScore >= 36
      ? 'STRONG BUY'
      : combinedScore >= 14
        ? 'BULLISH'
        : combinedScore <= -36
          ? 'STRONG SELL'
          : combinedScore <= -14
            ? 'BEARISH'
            : 'NEUTRAL';

  return {
    coin,
    isPrimeFocus,
    primeRank,
    liqRisk,
    chartAnalysis,
    scanner: {
      topSetup,
      allSetups,
    },
    combinedScore,
    combinedCall,
  };
}

