import {
  BreakoutSetup,
  BreakoutTimeframe,
  BrokerProfile,
  Candle,
} from '../types';
import {
  CollectiveFuturesCoinSnapshot,
  DetailedDerivativesSnapshot,
  PRIME_FOCUS_COINS,
} from '../services/networkDerivativesApi';
import { assetOf } from '../services/symbols';
import { clamp } from './format';
import { indicators, priceIndicators } from './indicators';
import {
  analyze,
  analyzeMajorVolatilityLevels,
  computeExtraStats,
  evaluate,
  smcAnalyze,
} from './patterns';
import { evaluateVolatilitySqueeze, SqueezeRegime } from './volatilitySqueeze';
import { computeQuantPriceForecast } from './priceForecast';
import {
  buildBreakoutSetupFromCandles,
  recalculateSetupRisk,
} from './breakoutScanner';
import {
  CoinMovementPrediction,
  buildDeepCoinPredictionAndLiquidations,
  scoreCollectiveCoin,
} from './networkLiquidation';

export const OPPORTUNITY_TFS: BreakoutTimeframe[] = ['15m', '1h', '4h', '1d'];

export type OpportunityHorizonStyle = 'Intraday' | 'Swing' | 'Position';
export type OpportunityDirectionFilter = 'ALL' | 'LONG' | 'SHORT';
export type TradeCaseKind = 'breakout' | 'pullback' | 'liq_sweep' | 'counter';

export interface TimeframeResearchCell {
  tf: BreakoutTimeframe;
  candlesCount: number;
  lastClose: number;
  bias: 'BULL' | 'BEAR' | 'NEUTRAL';
  compositeScore: number; // -100 .. +100
  verdict: string;
  rsi14: number;
  smcTrend: number; // 1 | 0 | -1
  ictZone: string;
  squeezeRegime: SqueezeRegime;
  bbwPercentile: number;
  squeezeBars: number;
  quantBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  quantMovePct: number;
  quantConfidencePct: number;
  pocPrice: number | null;
  vahPrice: number | null;
  valPrice: number | null;
  nearestBullObMid: number | null;
  nearestBearObMid: number | null;
  nearestBullFvgMid: number | null;
  nearestBearFvgMid: number | null;
  nearestResPrice: number | null;
  nearestResDistPct: number | null;
  nearestResProbPct: number | null;
  nearestSupPrice: number | null;
  nearestSupDistPct: number | null;
  nearestSupProbPct: number | null;
  activeSetup: BreakoutSetup | null;
  atr14: number;
  topPatternNote: string | null;
}

export interface ResearchPillar {
  id: 'mtf' | 'deriv' | 'liq' | 'structure' | 'quant';
  label: string;
  score: number; // 0..100 favoring chosen tradeSide
  summary: string;
}

export interface TradeCaseScenario {
  caseId: TradeCaseKind;
  caseNumber: number;
  shortTitle: string;
  caseTitle: string;
  styleTag: string;
  tf: BreakoutTimeframe;
  horizonStyle: OpportunityHorizonStyle;
  side: 'LONG' | 'SHORT';
  winProbPct: number; // calibrated probability for this exact case
  confidenceLabel: 'Primary Setup' | 'Optimal Value' | 'Sweep Reversal' | 'Counter Hedge';
  triggerCondition: string;
  structuralBasis: string;
  entryPrice: number;
  entryZone: [number, number];
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  riskPct: number;
  rewardT1Pct: number;
  rewardT2Pct: number;
  rr1: number;
  rr2: number;
  lotSize: number;
  appliedRiskUsd: number;
  expectedReturnT1Usd: number;
  expectedReturnT2Usd: number;
  marginBlockedUsd: number;
  slMode: 'CALCULATED' | 'CAPPED';
  invalidationRule: string;
  isRecommended: boolean;
}

export interface OpportunityCandidate {
  symbol: string;
  baseAsset: string;
  displayName: string;
  isPrimeFocus: boolean;
  primeRank: number;
  markPrice: number;
  priceChange24hPct: number;
  openInterestUsd: number;
  oiChange4hPct: number | null;
  fundingRatePct: number;
  globalLongPct: number | null;
  topTraderLongPct: number | null;
  takerBuySellRatio: number | null;
  longLiqAt3PctUsd: number;
  shortLiqAt3PctUsd: number;
  estMarginUsd: number;
  estAvgLev: number;
  liqRegimeTag: string;

  // Individual Deep Analysis Output
  individualPrediction: CoinMovementPrediction | null;
  derivatives: DetailedDerivativesSnapshot | null;

  // Synthesized Opportunity Headline (anchored to best primary case)
  tradeSide: 'LONG' | 'SHORT';
  horizonStyle: OpportunityHorizonStyle;
  executionTf: BreakoutTimeframe;
  winProbPct: number;
  opportunityScore: number;
  alignedTfCount: number;
  htfAligned: boolean;
  ltfTriggered: boolean;
  strategyArchetype: string;
  grade: 'A+' | 'A' | 'B+' | 'B' | 'WATCH';

  // Primary Execution Values (mirrors Best Case)
  entryPrice: number;
  entryZone: [number, number];
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  riskPct: number;
  rewardT1Pct: number;
  rewardT2Pct: number;
  rr1: number;
  rr2: number;
  lotSize: number;
  appliedRiskUsd: number;
  expectedReturnT1Usd: number;
  expectedReturnT2Usd: number;
  marginBlockedUsd: number;
  slMode: 'CALCULATED' | 'CAPPED';

  // Multiple Entry/Exit Cases from Individual Research
  cases: TradeCaseScenario[];
  bestCaseId: TradeCaseKind;

  // Research Pillars & Evidence
  pillars: ResearchPillar[];
  tfCells: Record<BreakoutTimeframe, TimeframeResearchCell | null>;
  smcInventory: {
    poc1h: number | null;
    vah1h: number | null;
    val1h: number | null;
    poc4h: number | null;
    bullObPrice: number | null;
    bearObPrice: number | null;
    bullFvgMid: number | null;
    bearFvgMid: number | null;
    latestSweepText: string | null;
    bidWallUsd: number;
    askWallUsd: number;
  };
  evidence: string[];
  riskWarnings: string[];
  invalidationText: string;
  magnetTargetPrice: number;
  magnetSideLabel: string;
  hasActiveBreakout: boolean;
  squeezeFiringAny: boolean;
  updatedAt: number;
}

function roundPx(val: number, ref: number): number {
  if (!Number.isFinite(val)) return 0;
  const a = Math.abs(ref || val);
  const dec = a >= 1000 ? 2 : a >= 50 ? 2 : a >= 1 ? 3 : a >= 0.05 ? 4 : 6;
  return Number(val.toFixed(dec));
}

function calibrateBrokerCasePlan(params: {
  id: string;
  symbol: string;
  baseAsset: string;
  tf: BreakoutTimeframe;
  side: 'LONG' | 'SHORT';
  markPrice: number;
  entryPrice: number;
  entryZone: [number, number];
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  atr: number;
  rvol?: number;
  status?: 'BREAKOUT' | 'NEAR BREAKOUT';
  broker?: BrokerProfile;
}): {
  entryPrice: number;
  entryZone: [number, number];
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  riskPct: number;
  rewardT1Pct: number;
  rewardT2Pct: number;
  rr1: number;
  rr2: number;
  lotSize: number;
  appliedRiskUsd: number;
  expectedReturnT1Usd: number;
  expectedReturnT2Usd: number;
  marginBlockedUsd: number;
  slMode: 'CALCULATED' | 'CAPPED';
} {
  const {
    id,
    symbol,
    baseAsset,
    tf,
    side,
    markPrice,
    entryPrice,
    entryZone,
    stopLoss,
    target1,
    target2,
    target3,
    atr,
    rvol = 1.1,
    status = 'NEAR BREAKOUT',
    broker,
  } = params;

  const asset = assetOf(symbol);
  const lotSize = broker?.defaultLotSize || 0.01;
  const maxRiskUsd = broker?.defaultSlCapUsd || 3;

  const calibrated = recalculateSetupRisk(
    {
      id,
      symbol,
      label: asset.l || baseAsset,
      name: asset.n || baseAsset,
      category: asset.cat || 'crypto',
      core: Boolean(asset.core),
      market: 'fut',
      tf,
      side,
      status,
      currentPrice: markPrice,
      levelPrice: entryPrice,
      levelTouches: 2,
      levelAgeBars: 24,
      distancePct: Number((((markPrice - entryPrice) / Math.max(1e-9, entryPrice)) * 100).toFixed(2)),
      absDistancePct: Math.abs(
        Number((((markPrice - entryPrice) / Math.max(1e-9, entryPrice)) * 100).toFixed(2))
      ),
      atr14: atr,
      rvol,
      volRamp: 1.0,
      volumeConfirmation: rvol >= 1.4 ? 'CONFIRMED' : 'BUILDING',
      candleConvictionPct: 60,
      obvRising: side === 'LONG',
      entryPrice,
      entryZone,
      structuralSlPrice: stopLoss,
      structuralRiskUsd: maxRiskUsd,
      stopLoss,
      appliedRiskUsd: maxRiskUsd,
      slMode: 'CAPPED',
      target1,
      target2,
      target3,
      expectedReturnT1Usd: 4,
      expectedReturnT2Usd: 7,
      expectedReturnT3Usd: 10,
      riskRewardT1: 1.5,
      riskRewardT2: 2.5,
      lotSize,
      notionalUsd: Number((entryPrice * lotSize).toFixed(2)),
      score: 65,
      detectedAt: Date.now(),
      breakoutBarTime: Date.now(),
      touchBarTimes: [],
      note: id,
    },
    lotSize,
    maxRiskUsd,
    broker
  );

  const ePx = calibrated.entryPrice;
  const slPx = calibrated.stopLoss;
  const riskPct = (Math.abs(ePx - slPx) / Math.max(1e-9, ePx)) * 100;
  const rewardT1Pct = (Math.abs(calibrated.target1 - ePx) / Math.max(1e-9, ePx)) * 100;
  const rewardT2Pct = (Math.abs(calibrated.target2 - ePx) / Math.max(1e-9, ePx)) * 100;
  const rr1 = Number((rewardT1Pct / Math.max(0.05, riskPct)).toFixed(2));
  const rr2 = Number((rewardT2Pct / Math.max(0.05, riskPct)).toFixed(2));

  return {
    entryPrice: ePx,
    entryZone: calibrated.entryZone,
    stopLoss: slPx,
    target1: calibrated.target1,
    target2: calibrated.target2,
    target3: calibrated.target3,
    riskPct: Number(riskPct.toFixed(2)),
    rewardT1Pct: Number(rewardT1Pct.toFixed(2)),
    rewardT2Pct: Number(rewardT2Pct.toFixed(2)),
    rr1,
    rr2,
    lotSize: calibrated.lotSize,
    appliedRiskUsd: calibrated.appliedRiskUsd,
    expectedReturnT1Usd: calibrated.expectedReturnT1Usd,
    expectedReturnT2Usd: calibrated.expectedReturnT2Usd,
    marginBlockedUsd: calibrated.marginBlockedUsd ?? 0,
    slMode: calibrated.slMode,
  };
}

function analyzeSingleTimeframe(
  symbol: string,
  tf: BreakoutTimeframe,
  candles: Candle[],
  broker?: BrokerProfile
): TimeframeResearchCell | null {
  if (!candles || candles.length < 30) return null;

  const asset = assetOf(symbol);
  const res = analyze(candles);
  const ev = evaluate(candles, res);
  const extra = computeExtraStats(candles);
  const smc = smcAnalyze(candles, res);
  const ind = indicators(candles, res);
  const priceInd = priceIndicators(candles, res);
  const major = analyzeMajorVolatilityLevels(candles, res, extra, smc);
  const sq = evaluateVolatilitySqueeze(candles);
  const horizon = tf === '15m' ? 'short' : tf === '1d' ? 'macro' : 'swing';

  const qf = computeQuantPriceForecast({
    symbol,
    tf,
    horizon,
    candles,
    res,
    ev,
    ind,
    priceInd,
    smc,
    extraStats: extra,
    majorLevels: major,
  });

  const setups = buildBreakoutSetupFromCandles(asset, tf, candles, {
    lotSize: broker?.defaultLotSize || 0.01,
    maxRiskUsd: broker?.defaultSlCapUsd || 3,
    broker,
  });

  const lastBar = candles[candles.length - 1];
  const lastClose = lastBar.c;
  const atr14 = Math.max(lastClose * 0.004, major?.atr14 || extra?.atr14 || lastClose * 0.01);

  const resLv = major?.levels.find((lv) => lv.side === 'res') || null;
  const supLv = major?.levels.find((lv) => lv.side === 'sup') || null;

  // Closest SMC Bullish / Bearish Order Block & FVG relative to lastClose
  const bullObs = smc.ob
    .filter((o) => o.type === 'bull' && (o.top + o.bot) / 2 <= lastClose * 1.01)
    .sort((a, b) => b.top - a.top);
  const bearObs = smc.ob
    .filter((o) => o.type === 'bear' && (o.top + o.bot) / 2 >= lastClose * 0.99)
    .sort((a, b) => a.bot - b.bot);

  const bullFvgs = smc.fvg
    .filter((f) => f.type === 'bull' && (f.top + f.bot) / 2 <= lastClose * 1.005)
    .sort((a, b) => b.top - a.top);
  const bearFvgs = smc.fvg
    .filter((f) => f.type === 'bear' && (f.top + f.bot) / 2 >= lastClose * 0.995)
    .sort((a, b) => a.bot - b.bot);

  const combinedTfBiasVal =
    ev.comp * 0.55 +
    (smc.trend > 0 ? 18 : smc.trend < 0 ? -18 : 0) +
    (qf?.bias === 'BULLISH' ? 20 : qf?.bias === 'BEARISH' ? -20 : 0);

  const bias: TimeframeResearchCell['bias'] =
    combinedTfBiasVal >= 14 ? 'BULL' : combinedTfBiasVal <= -14 ? 'BEAR' : 'NEUTRAL';

  let topPatternNote: string | null = null;
  for (let i = candles.length - 1; i >= Math.max(0, candles.length - 3); i--) {
    const p = res.best.get(i);
    if (p) {
      topPatternNote = `${p.name} (${p.dir > 0 ? 'Bull' : p.dir < 0 ? 'Bear' : 'Neutral'})`;
      break;
    }
  }

  return {
    tf,
    candlesCount: candles.length,
    lastClose,
    bias,
    compositeScore: ev.comp,
    verdict: ev.verdict,
    rsi14: Math.round(ev.rsi),
    smcTrend: smc.trend,
    ictZone: qf?.situation?.ictZone ?? 'Equilibrium',
    squeezeRegime: sq?.regime ?? 'NORMAL',
    bbwPercentile: sq?.bbwPercentile ?? 50,
    squeezeBars: sq?.squeezeBars ?? 0,
    quantBias: qf?.bias ?? 'NEUTRAL',
    quantMovePct: qf?.predictedChangePct ?? 0,
    quantConfidencePct: qf?.confidencePct ?? 50,
    pocPrice: extra?.pocP ?? null,
    vahPrice: extra?.vah ?? null,
    valPrice: extra?.val ?? null,
    nearestBullObMid: bullObs[0] ? roundPx((bullObs[0].top + bullObs[0].bot) / 2, lastClose) : null,
    nearestBearObMid: bearObs[0] ? roundPx((bearObs[0].top + bearObs[0].bot) / 2, lastClose) : null,
    nearestBullFvgMid: bullFvgs[0] ? roundPx((bullFvgs[0].top + bullFvgs[0].bot) / 2, lastClose) : null,
    nearestBearFvgMid: bearFvgs[0] ? roundPx((bearFvgs[0].top + bearFvgs[0].bot) / 2, lastClose) : null,
    nearestResPrice: resLv?.price ?? null,
    nearestResDistPct: resLv?.distPct ?? null,
    nearestResProbPct: resLv?.breakoutProbPct ?? null,
    nearestSupPrice: supLv?.price ?? null,
    nearestSupDistPct: supLv?.distPct ?? null,
    nearestSupProbPct: supLv?.breakoutProbPct ?? null,
    activeSetup: setups[0] || null,
    atr14,
    topPatternNote,
  };
}

export function evaluateMultiTimeframeOpportunity(params: {
  coin: CollectiveFuturesCoinSnapshot;
  candlesByTf: Partial<Record<BreakoutTimeframe, Candle[]>>;
  deriv?: DetailedDerivativesSnapshot | null;
  broker?: BrokerProfile;
}): OpportunityCandidate | null {
  const { coin, candlesByTf, deriv = null, broker } = params;
  const c15Raw = candlesByTf['15m'] || [];
  const c1hRaw = candlesByTf['1h'] || [];
  const c4hRaw = candlesByTf['4h'] || [];
  const c1dRaw = candlesByTf['1d'] || [];

  const tfCells: Record<BreakoutTimeframe, TimeframeResearchCell | null> = {
    '5m': null,
    '15m': analyzeSingleTimeframe(coin.symbol, '15m', c15Raw, broker),
    '1h': analyzeSingleTimeframe(coin.symbol, '1h', c1hRaw, broker),
    '4h': analyzeSingleTimeframe(coin.symbol, '4h', c4hRaw, broker),
    '1d': analyzeSingleTimeframe(coin.symbol, '1d', c1dRaw, broker),
  };

  const validCells = OPPORTUNITY_TFS.map((t) => tfCells[t]).filter(
    (c): c is TimeframeResearchCell => c !== null
  );
  if (validCells.length === 0) return null;

  // Build synthetic DetailedDerivativesSnapshot fallback if deep fetch failed/skipped so Individual Analysis still runs
  const fallbackDeriv: DetailedDerivativesSnapshot = deriv && deriv.markPrice > 0
    ? deriv
    : {
        symbol: coin.symbol,
        markPrice: coin.markPrice,
        indexPrice: coin.indexPrice,
        basisPct: coin.basisPct,
        fundingRate: coin.fundingRate,
        annualizedFundingPct: coin.annualizedFundingPct,
        nextFundingTime: coin.nextFundingTime,
        openInterestUsd: coin.openInterestUsd,
        openInterestQty: coin.openInterestQty,
        oiChange1hPct: coin.oiChange1hPct,
        oiChange4hPct: coin.oiChange4hPct,
        oiChange24hPct: coin.oiChange24hPct,
        oiHistory: [],
        globalLsSeries:
          coin.globalLongPct != null
            ? [
                {
                  timestamp: Date.now(),
                  longPct: coin.globalLongPct,
                  shortPct: coin.globalShortPct ?? 100 - coin.globalLongPct,
                  ratio: coin.globalLsRatio ?? 1,
                },
              ]
            : [],
        topPosLsSeries:
          coin.topTraderLongPct != null
            ? [
                {
                  timestamp: Date.now(),
                  longPct: coin.topTraderLongPct,
                  shortPct: 100 - coin.topTraderLongPct,
                  ratio: coin.topTraderLsRatio ?? 1,
                },
              ]
            : [],
        topAccLsSeries: [],
        takerSeries:
          coin.takerBuySellRatio != null
            ? [
                {
                  timestamp: Date.now(),
                  buySellRatio: coin.takerBuySellRatio,
                  buyVol: coin.takerBuyVolUsd ?? 0,
                  sellVol: coin.takerSellVolUsd ?? 0,
                },
              ]
            : [],
        orderBookBids: [],
        orderBookAsks: [],
        fetchedAt: Date.now(),
      };

  const individualPrediction = buildDeepCoinPredictionAndLiquidations({
    symbol: coin.symbol,
    deriv: fallbackDeriv,
    ticker24: coin,
    candles15m: c15Raw,
    candles1h: c1hRaw.length ? c1hRaw : c4hRaw,
    candles4h: c4hRaw,
    candles1d: c1dRaw,
  });

  const liq = scoreCollectiveCoin(coin);
  const asset = assetOf(coin.symbol);
  const primeIdx = (PRIME_FOCUS_COINS as readonly string[]).indexOf(coin.symbol);
  const isPrimeFocus = primeIdx >= 0;
  const primeRank = isPrimeFocus ? primeIdx : 99;

  // Weighted directional consensus: Combine MTF Chart + Individual 7-Factor Prediction
  const tfWeights: Record<BreakoutTimeframe, number> = {
    '5m': 0.5,
    '15m': 1.0,
    '1h': 1.6,
    '4h': 1.9,
    '1d': 1.5,
  };

  let weightedTech = 0;
  let totalW = 0;
  for (const cell of validCells) {
    const w = tfWeights[cell.tf];
    const dirBoost =
      cell.compositeScore +
      (cell.smcTrend > 0 ? 15 : smcSign(cell.smcTrend) * 15) +
      (cell.quantBias === 'BULLISH' ? 14 : cell.quantBias === 'BEARISH' ? -14 : 0) +
      (cell.activeSetup ? (cell.activeSetup.side === 'LONG' ? 24 : -24) : 0);
    weightedTech += dirBoost * w;
    totalW += w;
  }
  const avgTechSignal = totalW > 0 ? weightedTech / totalW : 0;
  const indivComp = individualPrediction?.compositeScore ?? liq.score;
  const combinedDirectionalSignal = avgTechSignal * 0.52 + indivComp * 0.34 + liq.score * 0.14;

  const tradeSide: 'LONG' | 'SHORT' = combinedDirectionalSignal >= 0 ? 'LONG' : 'SHORT';
  const counterSide: 'LONG' | 'SHORT' = tradeSide === 'LONG' ? 'SHORT' : 'LONG';
  const dirSign = tradeSide === 'LONG' ? 1 : -1;

  const expectedBias = tradeSide === 'LONG' ? 'BULL' : 'BEAR';
  const alignedCells = validCells.filter((c) => c.bias === expectedBias);
  const opposingCells = validCells.filter(
    (c) => c.bias !== 'NEUTRAL' && c.bias !== expectedBias
  );
  const alignedTfCount = alignedCells.length;

  const c15 = tfCells['15m'];
  const c1h = tfCells['1h'];
  const c4h = tfCells['4h'];
  const c1d = tfCells['1d'];

  const htfAligned = Boolean(
    (c4h && c4h.bias === expectedBias) || (c1d && c1d.bias === expectedBias)
  );
  const ltfTriggered = Boolean(
    (c15 && (c15.bias === expectedBias || c15.activeSetup?.side === tradeSide)) ||
      (c1h && (c1h.bias === expectedBias || c1h.activeSetup?.side === tradeSide))
  );

  const activeMatchingSetups = validCells
    .map((c) => c.activeSetup)
    .filter((s): s is BreakoutSetup => Boolean(s && s.side === tradeSide))
    .sort((a, b) => b.score - a.score);
  const bestActiveSetup = activeMatchingSetups[0] || null;

  let executionTf: BreakoutTimeframe = '1h';
  if (bestActiveSetup) executionTf = bestActiveSetup.tf;
  else if (c15?.squeezeRegime === 'SQUEEZE_FIRING' || c15?.bias === expectedBias) {
    executionTf = c1h?.bias === expectedBias ? '1h' : '15m';
  } else if (c4h?.bias === expectedBias && c1d?.bias === expectedBias) {
    executionTf = '4h';
  } else if (c1h) {
    executionTf = '1h';
  } else {
    executionTf = validCells[0].tf;
  }

  const horizonStyle: OpportunityHorizonStyle =
    executionTf === '15m'
      ? 'Intraday'
      : executionTf === '1h'
        ? htfAligned && c4h?.bias === expectedBias
          ? 'Swing'
          : 'Intraday'
        : executionTf === '4h'
          ? 'Swing'
          : 'Position';

  const execCell = tfCells[executionTf] || c1h || validCells[0];
  const markPrice = coin.markPrice > 0 ? coin.markPrice : execCell.lastClose;
  const atr = execCell.atr14 || markPrice * 0.012;
  const atr4h = c4h?.atr14 || atr * 1.9;

  // Individual Research Anchors (SMC OB, FVG, POC/VAH/VAL, Major Liq Clusters)
  const smcRes1h = c1hRaw.length >= 25 ? smcAnalyze(c1hRaw, analyze(c1hRaw)) : null;
  const latestSweep = smcRes1h?.sweeps?.[smcRes1h.sweeps.length - 1] || null;
  const latestSweepText = latestSweep
    ? `${latestSweep.type === 'high' ? 'Buy-Side High Sweep' : 'Sell-Side Low Sweep'} @ ${roundPx(latestSweep.p, markPrice)}`
    : null;

  const bidWallUsd = fallbackDeriv.orderBookBids
    .filter((b) => b.price >= markPrice * 0.96)
    .reduce((s, b) => s + b.usd, 0);
  const askWallUsd = fallbackDeriv.orderBookAsks
    .filter((a) => a.price <= markPrice * 1.04)
    .reduce((s, a) => s + a.usd, 0);

  const smcInventory = {
    poc1h: c1h?.pocPrice ?? execCell.pocPrice ?? null,
    vah1h: c1h?.vahPrice ?? execCell.vahPrice ?? null,
    val1h: c1h?.valPrice ?? execCell.valPrice ?? null,
    poc4h: c4h?.pocPrice ?? null,
    bullObPrice: c1h?.nearestBullObMid ?? c4h?.nearestBullObMid ?? null,
    bearObPrice: c1h?.nearestBearObMid ?? c4h?.nearestBearObMid ?? null,
    bullFvgMid: c1h?.nearestBullFvgMid ?? c4h?.nearestBullFvgMid ?? null,
    bearFvgMid: c1h?.nearestBearFvgMid ?? c4h?.nearestBearFvgMid ?? null,
    latestSweepText,
    bidWallUsd: Math.round(bidWallUsd),
    askWallUsd: Math.round(askWallUsd),
  };

  // Top Liquidation Bands from Individual Analysis
  const topShortLiqBand = individualPrediction.liqBands
    .filter((b) => b.side === 'SHORT_LIQ' && b.distPct <= 6.0)
    .sort((a, b) => b.openInterestAtRiskUsd - a.openInterestAtRiskUsd)[0] || null;
  const topLongLiqBand = individualPrediction.liqBands
    .filter((b) => b.side === 'LONG_LIQ' && b.distPct >= -6.0)
    .sort((a, b) => b.openInterestAtRiskUsd - a.openInterestAtRiskUsd)[0] || null;

  const majorResAnchor =
    individualPrediction.majorLevels.find((m) => m.price > markPrice * 1.002) || null;
  const majorSupAnchor =
    individualPrediction.majorLevels.find((m) => m.price < markPrice * 0.998) || null;

  // Compute 5 Research Pillars first so case probabilities are genuinely weighted
  const rawAlignedAvg =
    validCells.reduce((s, c) => s + c.compositeScore * dirSign, 0) / validCells.length;
  const mtfConfluenceScore = Math.round(
    clamp(
      32 + alignedTfCount * 14 - opposingCells.length * 11 + rawAlignedAvg * 0.42 + (htfAligned ? 8 : -6),
      15,
      96
    )
  );

  const takerEdge =
    coin.takerBuySellRatio != null ? (coin.takerBuySellRatio - 1) * dirSign * 110 : 0;
  const oiEdge =
    coin.oiChange4hPct != null
      ? coin.priceChange24hPct * dirSign > 0 && coin.oiChange4hPct > 0.5
        ? 16
        : coin.oiChange4hPct < -2
          ? -8
          : 4
      : 0;
  const smartRetailEdge =
    coin.topTraderLongPct != null && coin.globalLongPct != null
      ? (coin.topTraderLongPct - coin.globalLongPct) * dirSign * 1.4
      : 0;
  const fPct = coin.fundingRate * 100;
  const fundingEdge =
    tradeSide === 'LONG'
      ? fPct < -0.005
        ? 16
        : fPct > 0.035
          ? -18
          : 6
      : fPct > 0.025
        ? 16
        : fPct < -0.02
          ? -18
          : 6;

  const derivativesEdgeScore = Math.round(
    clamp(50 + takerEdge + oiEdge + smartRetailEdge + fundingEdge, 18, 95)
  );

  const favorableLiq = tradeSide === 'LONG' ? liq.shortLiqAt3PctUsd : liq.longLiqAt3PctUsd;
  const adverseLiq = tradeSide === 'LONG' ? liq.longLiqAt3PctUsd : liq.shortLiqAt3PctUsd;
  const liqRatio = adverseLiq > 0 ? favorableLiq / adverseLiq : 1;
  const liqMagnetScore = Math.round(
    clamp(48 + (liqRatio - 1) * 34 + (liq.score * dirSign > 10 ? 12 : -5), 20, 96)
  );

  const squeezeFiringAny = validCells.some(
    (c) => c.squeezeRegime === 'SQUEEZE_FIRING' || c.squeezeRegime === 'SQUEEZE_TIGHT'
  );
  const squeezeBoost = validCells.some((c) => c.squeezeRegime === 'SQUEEZE_FIRING')
    ? 22
    : validCells.some((c) => c.squeezeRegime === 'SQUEEZE_TIGHT')
      ? 14
      : 0;
  const breakoutBoost = bestActiveSetup
    ? bestActiveSetup.status === 'BREAKOUT'
      ? 24
      : 15
    : 0;
  const probBoost =
    tradeSide === 'LONG'
      ? ((execCell.nearestResProbPct ?? 50) - 50) * 0.4
      : ((execCell.nearestSupProbPct ?? 50) - 50) * 0.4;
  const structureVolatilityScore = Math.round(
    clamp(44 + squeezeBoost + breakoutBoost + probBoost, 20, 96)
  );

  const avgQuantAligned =
    validCells.reduce(
      (s, c) =>
        s +
        (c.quantBias === (tradeSide === 'LONG' ? 'BULLISH' : 'BEARISH')
          ? Math.min(25, Math.abs(c.quantMovePct) * 4 + c.quantConfidencePct * 0.15)
          : c.quantBias === 'NEUTRAL'
            ? 2
            : -14),
      0
    ) / validCells.length;
  const quantForecastScore = Math.round(clamp(50 + avgQuantAligned * 1.9, 18, 95));

  const opportunityScore = Math.round(
    clamp(
      mtfConfluenceScore * 0.30 +
        structureVolatilityScore * 0.23 +
        derivativesEdgeScore * 0.19 +
        liqMagnetScore * 0.15 +
        quantForecastScore * 0.13,
      20,
      95
    )
  );

  const baseWinProb = Math.round(
    clamp(42 + opportunityScore * 0.42 + (alignedTfCount >= 3 ? 4 : 0), 46, 84)
  );

  // =========================================================================
  // BUILD 4 DISTINCT TRADING CASES FROM INDIVIDUAL ANALYSIS
  // =========================================================================
  const cases: TradeCaseScenario[] = [];

  // --- CASE 1: Primary Trend / Breakout Continuation ---
  {
    const boSide = tradeSide;
    let boEntry = markPrice;
    let boZone: [number, number] = [roundPx(markPrice * 0.9985, markPrice), roundPx(markPrice * 1.0015, markPrice)];
    let boSl = markPrice;
    let boT1 = markPrice;
    let boT2 = markPrice;
    let boT3 = markPrice;

    if (bestActiveSetup) {
      boEntry = bestActiveSetup.entryPrice;
      boZone = bestActiveSetup.entryZone;
      boSl = bestActiveSetup.stopLoss;
      boT1 = bestActiveSetup.target1;
      boT2 = bestActiveSetup.target2;
      boT3 = bestActiveSetup.target3;
    } else if (boSide === 'LONG') {
      const breakLv = execCell.nearestResPrice || majorResAnchor?.price || roundPx(markPrice + atr * 0.65, markPrice);
      const useLevel = breakLv > markPrice && breakLv <= markPrice * 1.028 ? breakLv : markPrice;
      boEntry = roundPx(useLevel, markPrice);
      boZone = [roundPx(boEntry - atr * 0.2, markPrice), roundPx(boEntry + atr * 0.22, markPrice)];
      const supFloor = execCell.nearestSupPrice && execCell.nearestSupPrice < boEntry ? execCell.nearestSupPrice : boEntry - atr * 1.25;
      boSl = roundPx(Math.max(boEntry * 0.93, Math.min(boEntry - atr * 1.05, supFloor)), markPrice);
      const rDist = Math.max(boEntry * 0.004, boEntry - boSl);
      const magUp = topShortLiqBand && topShortLiqBand.midPrice > boEntry + rDist * 1.2 ? topShortLiqBand.midPrice : boEntry + rDist * 1.75;
      boT1 = roundPx(magUp, markPrice);
      boT2 = roundPx(Math.max(boT1 + atr * 1.2, individualPrediction.bullScenario.targets[1] || boEntry + rDist * 2.9), markPrice);
      boT3 = roundPx(boEntry + Math.max(rDist * 4.2, atr4h * 2.5), markPrice);
    } else {
      const breakLv = execCell.nearestSupPrice || majorSupAnchor?.price || roundPx(markPrice - atr * 0.65, markPrice);
      const useLevel = breakLv < markPrice && breakLv >= markPrice * 0.972 ? breakLv : markPrice;
      boEntry = roundPx(useLevel, markPrice);
      boZone = [roundPx(boEntry - atr * 0.22, markPrice), roundPx(boEntry + atr * 0.2, markPrice)];
      const resCeil = execCell.nearestResPrice && execCell.nearestResPrice > boEntry ? execCell.nearestResPrice : boEntry + atr * 1.25;
      boSl = roundPx(Math.min(boEntry * 1.07, Math.max(boEntry + atr * 1.05, resCeil)), markPrice);
      const rDist = Math.max(boEntry * 0.004, boSl - boEntry);
      const magDn = topLongLiqBand && topLongLiqBand.midPrice < boEntry - rDist * 1.2 ? topLongLiqBand.midPrice : boEntry - rDist * 1.75;
      boT1 = roundPx(magDn, markPrice);
      boT2 = roundPx(Math.min(boT1 - atr * 1.2, individualPrediction.bearScenario.targets[1] || boEntry - rDist * 2.9), markPrice);
      boT3 = roundPx(boEntry - Math.max(rDist * 4.2, atr4h * 2.5), markPrice);
    }

    const plan = calibrateBrokerCasePlan({
      id: `${coin.symbol}-${executionTf}-case1`,
      symbol: coin.symbol,
      baseAsset: coin.baseAsset,
      tf: executionTf,
      side: boSide,
      markPrice,
      entryPrice: boEntry,
      entryZone: boZone,
      stopLoss: boSl,
      target1: boT1,
      target2: boT2,
      target3: boT3,
      atr,
      rvol: bestActiveSetup?.rvol || 1.25,
      status: bestActiveSetup?.status || 'NEAR BREAKOUT',
      broker,
    });

    const case1Prob = Math.round(clamp(baseWinProb + (bestActiveSetup ? 3 : 0) + (squeezeFiringAny ? 2 : 0), 46, 84));
    cases.push({
      caseId: 'breakout',
      caseNumber: 1,
      shortTitle: 'Breakout / Mom.',
      caseTitle: `Case 1 · ${executionTf} ${boSide === 'LONG' ? 'Breakout' : 'Breakdown'} Continuation`,
      styleTag: 'Momentum',
      tf: executionTf,
      horizonStyle,
      side: boSide,
      winProbPct: case1Prob,
      confidenceLabel: 'Primary Setup',
      triggerCondition:
        boSide === 'LONG'
          ? `${executionTf} candle close/hold above ${plan.entryPrice} with RVOL ≥ 1.2x & taker buy dominance.`
          : `${executionTf} candle close/break below ${plan.entryPrice} with expanding sell delta & OI drop/short add.`,
      structuralBasis: bestActiveSetup
        ? `Active ${bestActiveSetup.tf} ${bestActiveSetup.status} (Score ${bestActiveSetup.score}) targeting ${boSide === 'LONG' ? 'Short' : 'Long'} Liq cluster`
        : `${alignedTfCount}/4 MTF consensus + ${squeezeFiringAny ? 'BBW Squeeze Firing' : '7-Factor Quant Alignment'}`,
      ...plan,
      invalidationRule: `Close back ${boSide === 'LONG' ? 'below' : 'above'} ${plan.stopLoss} invalidates momentum expansion.`,
      isRecommended: true,
    });
  }

  // --- CASE 2: Optimal Pullback / SMC Order Block, FVG & POC Value Entry ---
  {
    const pbSide = tradeSide;
    const pbTf: BreakoutTimeframe = c4h ? '4h' : executionTf;
    const pbAtr = c4h?.atr14 || atr * 1.4;
    let pbEntry = markPrice;
    let anchorDesc = 'Volume Profile POC / Value Area';

    if (pbSide === 'LONG') {
      const candidates = [
        { p: smcInventory.bullObPrice, label: 'SMC Bullish Order Block' },
        { p: smcInventory.bullFvgMid, label: 'Bullish Fair Value Gap (FVG)' },
        { p: smcInventory.val1h, label: '1h Volume Value Area Low (VAL)' },
        { p: smcInventory.poc1h, label: '1h Volume POC Support' },
        { p: majorSupAnchor?.price, label: majorSupAnchor?.label || 'Major Structural Support' },
      ].filter((x): x is { p: number; label: string } => x.p != null && x.p < markPrice * 0.996 && x.p > markPrice * 0.90);

      candidates.sort((a, b) => b.p - a.p); // closest discount zone under current price
      if (candidates[0]) {
        pbEntry = roundPx(candidates[0].p, markPrice);
        anchorDesc = candidates[0].label;
      } else {
        pbEntry = roundPx(markPrice - pbAtr * 0.85, markPrice);
        anchorDesc = '0.85 ATR Discount Retrace';
      }

      const pbZone: [number, number] = [roundPx(pbEntry - pbAtr * 0.2, markPrice), roundPx(pbEntry + pbAtr * 0.2, markPrice)];
      const pbSl = roundPx(Math.max(pbEntry * 0.92, pbEntry - pbAtr * 0.95), markPrice);
      const rDist = Math.max(pbEntry * 0.004, pbEntry - pbSl);
      const pbT1 = roundPx(Math.max(markPrice * 1.003, pbEntry + rDist * 1.9), markPrice);
      const pbT2 = roundPx(Math.max(pbT1 * 1.01, individualPrediction.primaryMagnetPrice > markPrice ? individualPrediction.primaryMagnetPrice : pbEntry + rDist * 3.2), markPrice);
      const pbT3 = roundPx(pbEntry + rDist * 4.5, markPrice);

      const plan = calibrateBrokerCasePlan({
        id: `${coin.symbol}-${pbTf}-case2`,
        symbol: coin.symbol,
        baseAsset: coin.baseAsset,
        tf: pbTf,
        side: 'LONG',
        markPrice,
        entryPrice: pbEntry,
        entryZone: pbZone,
        stopLoss: pbSl,
        target1: pbT1,
        target2: pbT2,
        target3: pbT3,
        atr: pbAtr,
        broker,
      });

      const case2Prob = Math.round(clamp(baseWinProb + (htfAligned ? 5 : 1), 48, 86));
      cases.push({
        caseId: 'pullback',
        caseNumber: 2,
        shortTitle: 'Pullback / Value',
        caseTitle: `Case 2 · Patient Pullback into ${anchorDesc}`,
        styleTag: 'Patient Limit',
        tf: pbTf,
        horizonStyle: pbTf === '4h' ? 'Swing' : 'Intraday',
        side: 'LONG',
        winProbPct: case2Prob,
        confidenceLabel: 'Optimal Value',
        triggerCondition: `Limit bid fill on controlled retrace into ${plan.entryZone[0]} – ${plan.entryZone[1]} with lower-wick rejection.`,
        structuralBasis: `Anchored directly at ${anchorDesc} (${pbTf}) for superior R:R (${plan.rr2}R T2) without chasing spot.`,
        ...plan,
        invalidationRule: `Clean ${pbTf} close below ${plan.stopLoss} breaks the ${anchorDesc} demand shelf.`,
        isRecommended: case2Prob > (cases[0]?.winProbPct ?? 0) && plan.rr2 >= 2.2,
      });
    } else {
      const candidates = [
        { p: smcInventory.bearObPrice, label: 'SMC Bearish Order Block' },
        { p: smcInventory.bearFvgMid, label: 'Bearish Fair Value Gap (FVG)' },
        { p: smcInventory.vah1h, label: '1h Volume Value Area High (VAH)' },
        { p: smcInventory.poc1h, label: '1h Volume POC Resistance' },
        { p: majorResAnchor?.price, label: majorResAnchor?.label || 'Major Structural Resistance' },
      ].filter((x): x is { p: number; label: string } => x.p != null && x.p > markPrice * 1.004 && x.p < markPrice * 1.10);

      candidates.sort((a, b) => a.p - b.p);
      if (candidates[0]) {
        pbEntry = roundPx(candidates[0].p, markPrice);
        anchorDesc = candidates[0].label;
      } else {
        pbEntry = roundPx(markPrice + pbAtr * 0.85, markPrice);
        anchorDesc = '0.85 ATR Premium Rally';
      }

      const pbZone: [number, number] = [roundPx(pbEntry - pbAtr * 0.2, markPrice), roundPx(pbEntry + pbAtr * 0.2, markPrice)];
      const pbSl = roundPx(Math.min(pbEntry * 1.08, pbEntry + pbAtr * 0.95), markPrice);
      const rDist = Math.max(pbEntry * 0.004, pbSl - pbEntry);
      const pbT1 = roundPx(Math.min(markPrice * 0.997, pbEntry - rDist * 1.9), markPrice);
      const pbT2 = roundPx(Math.min(pbT1 * 0.99, individualPrediction.primaryMagnetPrice < markPrice ? individualPrediction.primaryMagnetPrice : pbEntry - rDist * 3.2), markPrice);
      const pbT3 = roundPx(pbEntry - rDist * 4.5, markPrice);

      const plan = calibrateBrokerCasePlan({
        id: `${coin.symbol}-${pbTf}-case2`,
        symbol: coin.symbol,
        baseAsset: coin.baseAsset,
        tf: pbTf,
        side: 'SHORT',
        markPrice,
        entryPrice: pbEntry,
        entryZone: pbZone,
        stopLoss: pbSl,
        target1: pbT1,
        target2: pbT2,
        target3: pbT3,
        atr: pbAtr,
        broker,
      });

      const case2Prob = Math.round(clamp(baseWinProb + (htfAligned ? 5 : 1), 48, 86));
      cases.push({
        caseId: 'pullback',
        caseNumber: 2,
        shortTitle: 'Rally / Supply',
        caseTitle: `Case 2 · Relief Rally Short into ${anchorDesc}`,
        styleTag: 'Patient Limit',
        tf: pbTf,
        horizonStyle: pbTf === '4h' ? 'Swing' : 'Intraday',
        side: 'SHORT',
        winProbPct: case2Prob,
        confidenceLabel: 'Optimal Value',
        triggerCondition: `Limit offer fill on bounce into ${plan.entryZone[0]} – ${plan.entryZone[1]} with upper-wick supply rejection.`,
        structuralBasis: `Anchored at ${anchorDesc} (${pbTf}) yielding ${plan.rr2}R T2 against tight structural supply.`,
        ...plan,
        invalidationRule: `Clean ${pbTf} close above ${plan.stopLoss} invalidates ${anchorDesc} supply cap.`,
        isRecommended: case2Prob > (cases[0]?.winProbPct ?? 0) && plan.rr2 >= 2.2,
      });
    }
  }

  // --- CASE 3: Liquidation Sweep & Stop-Hunt Trap Reversal ---
  {
    const sweepSide = tradeSide; // trap opposing stops first, then snap in main/liq direction
    const sweepTf: BreakoutTimeframe = c15 ? '15m' : '1h';
    if (sweepSide === 'LONG') {
      const liqPocket = topLongLiqBand?.midPrice || coin.low24h || roundPx(markPrice * 0.974, markPrice);
      const sweepEntry = roundPx(
        Math.min(markPrice * 0.992, Math.max(markPrice * 0.935, liqPocket)),
        markPrice
      );
      const bandHi = topLongLiqBand?.priceHigh || sweepEntry * 1.003;
      const bandLo = topLongLiqBand?.priceLow || sweepEntry * 0.993;
      const sweepSl = roundPx(Math.min(bandLo * 0.994, sweepEntry - atr * 0.95), markPrice);
      const rDist = Math.max(sweepEntry * 0.004, sweepEntry - sweepSl);
      const pocRet = smcInventory.poc1h && smcInventory.poc1h > sweepEntry + rDist ? smcInventory.poc1h : markPrice;
      const sweepT1 = roundPx(Math.max(sweepEntry + rDist * 1.8, pocRet), markPrice);
      const sweepT2 = roundPx(Math.max(sweepT1 + atr * 1.5, topShortLiqBand?.midPrice || sweepEntry + rDist * 3.1), markPrice);
      const sweepT3 = roundPx(sweepEntry + rDist * 4.4, markPrice);

      const plan = calibrateBrokerCasePlan({
        id: `${coin.symbol}-${sweepTf}-case3`,
        symbol: coin.symbol,
        baseAsset: coin.baseAsset,
        tf: sweepTf,
        side: 'LONG',
        markPrice,
        entryPrice: sweepEntry,
        entryZone: [roundPx(Math.min(bandLo, sweepEntry * 0.998), markPrice), roundPx(Math.max(bandHi, sweepEntry * 1.002), markPrice)],
        stopLoss: sweepSl,
        target1: sweepT1,
        target2: sweepT2,
        target3: sweepT3,
        atr,
        broker,
      });

      const liqVolM = ((topLongLiqBand?.openInterestAtRiskUsd || liq.longLiqAt3PctUsd) / 1e6).toFixed(1);
      const case3Prob = Math.round(clamp(baseWinProb - 4 + (topLongLiqBand ? 4 : 0), 44, 78));
      cases.push({
        caseId: 'liq_sweep',
        caseNumber: 3,
        shortTitle: 'Liq Sweep Trap',
        caseTitle: 'Case 3 · Downside Long-Liquidation Sweep & Snapback',
        styleTag: 'Liq Reversal',
        tf: sweepTf,
        horizonStyle: 'Intraday',
        side: 'LONG',
        winProbPct: case3Prob,
        confidenceLabel: 'Sweep Reversal',
        triggerCondition: `Sharp wick flush into $${liqVolM}M long-liq pocket (${plan.entryPrice}) followed by ${sweepTf} reclaim + rising buy delta.`,
        structuralBasis: `Captures forced-selling exhaustion around ${topLongLiqBand ? `${topLongLiqBand.distPct}% band (${topLongLiqBand.avgLeverage}x lev)` : '24h Low liquidity'} targeting bounce back to POC.`,
        ...plan,
        invalidationRule: `If price accepts below ${plan.stopLoss} with rising OI, liquidation cascade is continuing — stay flat.`,
        isRecommended: false,
      });
    } else {
      const liqPocket = topShortLiqBand?.midPrice || coin.high24h || roundPx(markPrice * 1.026, markPrice);
      const sweepEntry = roundPx(
        Math.max(markPrice * 1.008, Math.min(markPrice * 1.065, liqPocket)),
        markPrice
      );
      const bandLo = topShortLiqBand?.priceLow || sweepEntry * 0.997;
      const bandHi = topShortLiqBand?.priceHigh || sweepEntry * 1.007;
      const sweepSl = roundPx(Math.max(bandHi * 1.006, sweepEntry + atr * 0.95), markPrice);
      const rDist = Math.max(sweepEntry * 0.004, sweepSl - sweepEntry);
      const pocRet = smcInventory.poc1h && smcInventory.poc1h < sweepEntry - rDist ? smcInventory.poc1h : markPrice;
      const sweepT1 = roundPx(Math.min(sweepEntry - rDist * 1.8, pocRet), markPrice);
      const sweepT2 = roundPx(Math.min(sweepT1 - atr * 1.5, topLongLiqBand?.midPrice || sweepEntry - rDist * 3.1), markPrice);
      const sweepT3 = roundPx(sweepEntry - rDist * 4.4, markPrice);

      const plan = calibrateBrokerCasePlan({
        id: `${coin.symbol}-${sweepTf}-case3`,
        symbol: coin.symbol,
        baseAsset: coin.baseAsset,
        tf: sweepTf,
        side: 'SHORT',
        markPrice,
        entryPrice: sweepEntry,
        entryZone: [roundPx(Math.min(bandLo, sweepEntry * 0.998), markPrice), roundPx(Math.max(bandHi, sweepEntry * 1.002), markPrice)],
        stopLoss: sweepSl,
        target1: sweepT1,
        target2: sweepT2,
        target3: sweepT3,
        atr,
        broker,
      });

      const liqVolM = ((topShortLiqBand?.openInterestAtRiskUsd || liq.shortLiqAt3PctUsd) / 1e6).toFixed(1);
      const case3Prob = Math.round(clamp(baseWinProb - 4 + (topShortLiqBand ? 4 : 0), 44, 78));
      cases.push({
        caseId: 'liq_sweep',
        caseNumber: 3,
        shortTitle: 'Squeeze Fade',
        caseTitle: 'Case 3 · Upside Short-Squeeze Spike & Mean-Reversion Fade',
        styleTag: 'Liq Reversal',
        tf: sweepTf,
        horizonStyle: 'Intraday',
        side: 'SHORT',
        winProbPct: case3Prob,
        confidenceLabel: 'Sweep Reversal',
        triggerCondition: `Stop-run spike clearing $${liqVolM}M short-liq band (${plan.entryPrice}) followed by ${sweepTf} rejection back below spike wick.`,
        structuralBasis: `Fades exhausted short-covering climax around ${topShortLiqBand ? `+${topShortLiqBand.distPct}% band (${topShortLiqBand.avgLeverage}x lev)` : '24h High sweep'} back into Volume POC.`,
        ...plan,
        invalidationRule: `Holding above ${plan.stopLoss} signals genuine breakout continuation — exit short immediately.`,
        isRecommended: false,
      });
    }
  }

  // --- CASE 4: Alternative / Counter-Scenario Hedge (If Primary Bias Fails) ---
  {
    const altSide = counterSide;
    const altTf: BreakoutTimeframe = c4h ? '4h' : '1h';
    const altScenario = altSide === 'SHORT' ? individualPrediction.bearScenario : individualPrediction.bullScenario;

    let altEntry = markPrice;
    let altSl = markPrice;
    let altT1 = altScenario.targets[0];
    let altT2 = altScenario.targets[1];
    let altT3 = markPrice;

    if (altSide === 'SHORT') {
      const supBreak = majorSupAnchor?.price || c1h?.nearestSupPrice || roundPx(markPrice * 0.982, markPrice);
      altEntry = roundPx(Math.min(markPrice * 0.996, supBreak), markPrice);
      altSl = roundPx(Math.max(altScenario.invalidation, altEntry + atr * 1.15), markPrice);
      const rDist = Math.max(altEntry * 0.004, altSl - altEntry);
      altT1 = roundPx(Math.min(altT1, altEntry - rDist * 1.7), markPrice);
      altT2 = roundPx(Math.min(altT2, altEntry - rDist * 2.9), markPrice);
      altT3 = roundPx(altEntry - rDist * 4.2, markPrice);
    } else {
      const resBreak = majorResAnchor?.price || c1h?.nearestResPrice || roundPx(markPrice * 1.018, markPrice);
      altEntry = roundPx(Math.max(markPrice * 1.004, resBreak), markPrice);
      altSl = roundPx(Math.min(altScenario.invalidation, altEntry - atr * 1.15), markPrice);
      const rDist = Math.max(altEntry * 0.004, altEntry - altSl);
      altT1 = roundPx(Math.max(altT1, altEntry + rDist * 1.7), markPrice);
      altT2 = roundPx(Math.max(altT2, altEntry + rDist * 2.9), markPrice);
      altT3 = roundPx(altEntry + rDist * 4.2, markPrice);
    }

    const plan = calibrateBrokerCasePlan({
      id: `${coin.symbol}-${altTf}-case4`,
      symbol: coin.symbol,
      baseAsset: coin.baseAsset,
      tf: altTf,
      side: altSide,
      markPrice,
      entryPrice: altEntry,
      entryZone: [roundPx(altEntry * 0.9985, markPrice), roundPx(altEntry * 1.0015, markPrice)],
      stopLoss: altSl,
      target1: altT1,
      target2: altT2,
      target3: altT3,
      atr,
      broker,
    });

    const counterProb = Math.round(clamp(100 - baseWinProb + (opposingCells.length > 0 ? 5 : -3), 24, 54));
    cases.push({
      caseId: 'counter',
      caseNumber: 4,
      shortTitle: `${altSide} Counter`,
      caseTitle: `Case 4 · Counter ${altSide} Failure Scenario`,
      styleTag: 'Hedge / Flip',
      tf: altTf,
      horizonStyle: 'Swing',
      side: altSide,
      winProbPct: counterProb,
      confidenceLabel: 'Counter Hedge',
      triggerCondition: altScenario.trigger,
      structuralBasis: `Contingency if primary ${tradeSide} thesis fails at ${plan.entryPrice}, flipping flow toward ${altSide === 'SHORT' ? 'downside long liquidations' : 'upside short squeeze'}.`,
      ...plan,
      invalidationRule: `Reclaim back ${altSide === 'SHORT' ? 'above' : 'below'} ${plan.stopLoss} restores primary ${tradeSide} regime.`,
      isRecommended: false,
    });
  }

  // Pick highest-scoring actionable primary case (Case 1 vs Case 2)
  const sortedActionable = [...cases]
    .filter((c) => c.caseId !== 'counter')
    .sort((a, b) => b.winProbPct + b.rr2 * 2 - (a.winProbPct + a.rr2 * 2));
  const bestCase = sortedActionable[0] || cases[0];
  cases.forEach((c) => {
    c.isRecommended = c.caseId === bestCase.caseId;
  });

  const winProbPct = bestCase.winProbPct;
  const grade: OpportunityCandidate['grade'] =
    winProbPct >= 74 && alignedTfCount >= 3
      ? 'A+'
      : winProbPct >= 68
        ? 'A'
        : winProbPct >= 62
          ? 'B+'
          : winProbPct >= 56
            ? 'B'
            : 'WATCH';

  let strategyArchetype = 'Multi-Timeframe Trend Alignment';
  if (bestActiveSetup && squeezeFiringAny) {
    strategyArchetype = `${executionTf} Squeeze Breakout Trigger`;
  } else if (bestActiveSetup) {
    strategyArchetype = `${executionTf} Structural Level ${bestActiveSetup.status === 'BREAKOUT' ? 'Breakout' : 'Watch'}`;
  } else if (squeezeFiringAny && liqRatio >= 1.15) {
    strategyArchetype = `Volatility Squeeze + ${tradeSide === 'LONG' ? 'Short' : 'Long'} Liq Magnet`;
  } else if (alignedTfCount >= 3) {
    strategyArchetype = `${alignedTfCount}/4 MTF Confluence ${tradeSide === 'LONG' ? 'Continuation' : 'Breakdown'}`;
  } else if (liqRatio >= 1.25) {
    strategyArchetype = `Liquidity Magnet ${tradeSide === 'LONG' ? 'Short Hunt' : 'Long Flush'}`;
  }

  const magnetTargetPrice = individualPrediction.primaryMagnetPrice;
  const magnetSideLabel =
    tradeSide === 'LONG'
      ? `Short Liq Magnet ($${(individualPrediction.shortLiqNear4PctUsd / 1e6).toFixed(1)}M w/in +4%)`
      : `Long Liq Magnet ($${(individualPrediction.longLiqNear4PctUsd / 1e6).toFixed(1)}M w/in -4%)`;

  const evidence: string[] = [];
  evidence.push(
    `Individual 7-Factor Model scores ${individualPrediction.compositeScore >= 0 ? '+' : ''}${individualPrediction.compositeScore}/100 (${individualPrediction.overallBias}) under "${individualPrediction.regime}".`
  );
  evidence.push(
    `${alignedTfCount}/${validCells.length} timeframes (${OPPORTUNITY_TFS.filter((t) => tfCells[t]?.bias === expectedBias).join(', ') || executionTf}) align ${tradeSide === 'LONG' ? 'Bullish' : 'Bearish'} with ${execCell.verdict} on ${executionTf}.`
  );
  if (bestActiveSetup) {
    evidence.push(
      `Active ${bestActiveSetup.tf} ${bestActiveSetup.status} signal at ${bestActiveSetup.levelPrice} (${bestActiveSetup.rvol.toFixed(1)}x RVOL · Score ${bestActiveSetup.score}).`
    );
  }
  const squeezeCell = validCells.find(
    (c) => c.squeezeRegime === 'SQUEEZE_FIRING' || c.squeezeRegime === 'SQUEEZE_TIGHT'
  );
  if (squeezeCell) {
    evidence.push(
      `${squeezeCell.tf} Bollinger-Keltner ${squeezeCell.squeezeRegime === 'SQUEEZE_FIRING' ? 'Squeeze Firing' : 'Tight Coiled Squeeze'} (${squeezeCell.bbwPercentile}th %ile bandwidth).`
    );
  }
  evidence.push(
    `Volume Profile 1h POC at ${smcInventory.poc1h ?? '—'}${smcInventory.bullObPrice ? ` · Bull OB ${smcInventory.bullObPrice}` : ''}${smcInventory.bearObPrice ? ` · Bear OB ${smcInventory.bearObPrice}` : ''}.`
  );
  evidence.push(
    `${magnetSideLabel} vs $${((tradeSide === 'LONG' ? individualPrediction.longLiqNear4PctUsd : individualPrediction.shortLiqNear4PctUsd) / 1e6).toFixed(1)}M opposing risk.`
  );

  const riskWarnings: string[] = [];
  if (opposingCells.length > 0) {
    riskWarnings.push(
      `Counter-trend divergence on ${opposingCells.map((c) => `${c.tf} (${c.bias})`).join(', ')} — monitor Case 4 hedge trigger.`
    );
  }
  if (tradeSide === 'LONG' && fPct > 0.03) {
    riskWarnings.push(`Elevated positive funding (+${fPct.toFixed(3)}%) signals crowded longs — favor Case 2 Pullback entry over chasing.`);
  } else if (tradeSide === 'SHORT' && fPct < -0.02) {
    riskWarnings.push(`Negative funding (${fPct.toFixed(3)}%) carries short-squeeze risk — wait for Case 2 Relief Rally or Case 3 Squeeze Fade.`);
  }
  if (execCell.rsi14 >= 72 && tradeSide === 'LONG') {
    riskWarnings.push(`RSI extended (${execCell.rsi14}) on ${executionTf}; Case 2 Pullback offers cleaner R:R.`);
  } else if (execCell.rsi14 <= 28 && tradeSide === 'SHORT') {
    riskWarnings.push(`RSI oversold (${execCell.rsi14}) on ${executionTf}; prefer Case 2 Relief Rally fill.`);
  }

  const invalidationText = bestCase.invalidationRule;

  const pillars: ResearchPillar[] = [
    {
      id: 'mtf',
      label: 'MTF Chart & SMC Confluence',
      score: mtfConfluenceScore,
      summary: `${alignedTfCount}/${validCells.length} TFs aligned · Avg score ${Math.round(rawAlignedAvg)}`,
    },
    {
      id: 'structure',
      label: 'Volatility & Breakout Structure',
      score: structureVolatilityScore,
      summary: bestActiveSetup
        ? `${bestActiveSetup.tf} ${bestActiveSetup.status} (${bestActiveSetup.rvol.toFixed(1)}x vol)`
        : `${execCell.squeezeRegime.replace('_', ' ')} (${execCell.bbwPercentile}%ile)`,
    },
    {
      id: 'deriv',
      label: 'Derivatives & Smart Money',
      score: derivativesEdgeScore,
      summary: `Taker ${coin.takerBuySellRatio?.toFixed(2) ?? '—'}x · Fund ${fPct >= 0 ? '+' : ''}${fPct.toFixed(3)}%`,
    },
    {
      id: 'liq',
      label: 'Liquidation Magnet Edge',
      score: liqMagnetScore,
      summary: `Ratio ${liqRatio.toFixed(2)}x toward ${tradeSide === 'LONG' ? 'Short' : 'Long'} stops`,
    },
    {
      id: 'quant',
      label: 'Quant & 7-Factor Prediction',
      score: quantForecastScore,
      summary: `${individualPrediction.overallBias} (${individualPrediction.confidencePct}% conf)`,
    },
  ];

  return {
    symbol: coin.symbol,
    baseAsset: coin.baseAsset,
    displayName: asset.n || coin.baseAsset,
    isPrimeFocus,
    primeRank,
    markPrice,
    priceChange24hPct: coin.priceChange24hPct,
    openInterestUsd: coin.openInterestUsd,
    oiChange4hPct: coin.oiChange4hPct,
    fundingRatePct: Number(fPct.toFixed(4)),
    globalLongPct: coin.globalLongPct,
    topTraderLongPct: coin.topTraderLongPct,
    takerBuySellRatio: coin.takerBuySellRatio,
    longLiqAt3PctUsd: liq.longLiqAt3PctUsd,
    shortLiqAt3PctUsd: liq.shortLiqAt3PctUsd,
    estMarginUsd: liq.estMarginUsd,
    estAvgLev: liq.estAvgLev,
    liqRegimeTag: liq.regimeTag,
    individualPrediction,
    derivatives: fallbackDeriv,
    tradeSide,
    horizonStyle: bestCase.horizonStyle,
    executionTf: bestCase.tf,
    winProbPct,
    opportunityScore,
    alignedTfCount,
    htfAligned,
    ltfTriggered,
    strategyArchetype,
    grade,
    entryPrice: bestCase.entryPrice,
    entryZone: bestCase.entryZone,
    stopLoss: bestCase.stopLoss,
    target1: bestCase.target1,
    target2: bestCase.target2,
    target3: bestCase.target3,
    riskPct: bestCase.riskPct,
    rewardT1Pct: bestCase.rewardT1Pct,
    rewardT2Pct: bestCase.rewardT2Pct,
    rr1: bestCase.rr1,
    rr2: bestCase.rr2,
    lotSize: bestCase.lotSize,
    appliedRiskUsd: bestCase.appliedRiskUsd,
    expectedReturnT1Usd: bestCase.expectedReturnT1Usd,
    expectedReturnT2Usd: bestCase.expectedReturnT2Usd,
    marginBlockedUsd: bestCase.marginBlockedUsd,
    slMode: bestCase.slMode,
    cases,
    bestCaseId: bestCase.caseId,
    pillars,
    tfCells,
    smcInventory,
    evidence,
    riskWarnings,
    invalidationText,
    magnetTargetPrice,
    magnetSideLabel,
    hasActiveBreakout: Boolean(bestActiveSetup),
    squeezeFiringAny,
    updatedAt: Date.now(),
  };
}

function smcSign(v: number): number {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}
