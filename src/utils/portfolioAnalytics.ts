import { Candle, PortfolioAssetClass, PortfolioHoldingItem, SymbolSource } from '../types';

export interface EnrichedHolding {
  holding: PortfolioHoldingItem;
  livePrice: number;
  investedNative: number;
  valueNative: number;
  pnlNative: number;
  pnlPct: number;
  investedDisp: number;
  valueDisp: number;
  pnlDisp: number;
  weightPct: number;
  hitTarget: boolean;
  hitStop: boolean;
}

export interface RealizedExitItem {
  id: string;
  symbol: string;
  source: SymbolSource;
  assetClass: PortfolioAssetClass;
  qty: number;
  avgCost: number;
  exitPrice: number;
  currency: 'INR' | 'USD';
  realizedPnlNative: number;
  returnPct: number;
  notes?: string;
  exitedAtMs: number;
}

export interface BenchmarkPoint {
  dateLabel: string;
  timeMs: number;
  portfolioIndex: number; // base 100
  benchmarkIndex: number; // base 100
  alphaPct: number;
}

export interface BenchmarkComparisonResult {
  points: BenchmarkPoint[];
  portfolioReturnPct: number;
  benchmarkReturnPct: number;
  alphaPct: number;
  annVolPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  coveredCount: number;
  totalCount: number;
}

export interface RiskClusterBucket {
  id: string;
  label: string;
  count: number;
  valueDisp: number;
  weightPct: number;
  symbols: string[];
}

export interface PortfolioRiskSummary {
  hhiScore: number; // 0-10000
  concentrationTier: 'Diversified' | 'Moderate' | 'Concentrated';
  topHoldingSymbol: string;
  topHoldingPct: number;
  top3Pct: number;
  inrPct: number;
  usdPct: number;
  inrValueDisp: number;
  usdValueDisp: number;
  slProtectedCount: number;
  tpConfiguredCount: number;
  downsideAtStopsDisp: number; // negative or 0
  upsideAtTargetsDisp: number;
  clusters: RiskClusterBucket[];
}

export interface RebalanceRow {
  holding: PortfolioHoldingItem;
  livePrice: number;
  currency: 'INR' | 'USD';
  currentValDisp: number;
  currentWeightPct: number;
  targetWeightPct: number;
  targetValDisp: number;
  deltaDisp: number;
  deltaNative: number;
  deltaQty: number;
  action: 'BUY' | 'SELL' | 'HOLD';
}

export interface StressScenarioInput {
  equityShockPct: number; // applies to Stock + Index/ETF
  cryptoShockPct: number; // applies to Crypto
  commodityShockPct: number; // applies to Commodity
  usdInrShockPct: number; // % move in USD/INR rate (positive = INR weakens, USD assets gain in INR)
}

export interface StressTestResult {
  projectedTotalDisp: number;
  deltaDisp: number;
  deltaPct: number;
  projectedPnlDisp: number;
  rows: {
    symbol: string;
    assetClass: PortfolioAssetClass;
    currentValDisp: number;
    projectedValDisp: number;
    deltaDisp: number;
    shockAppliedPct: number;
  }[];
}

export function normalizeDayKey(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
}

export function holdingBucketId(h: PortfolioHoldingItem): { id: string; label: string } {
  const s = h.symbol.trim().toUpperCase();
  if (h.assetClass === 'Crypto') return { id: 'crypto', label: 'Crypto High-Beta' };
  if (h.assetClass === 'Commodity') return { id: 'commodity', label: 'Metals & Energy' };
  if (h.assetClass === 'Forex') return { id: 'fx', label: 'FX & Cash Equivalents' };
  if (h.source === 'nse' || s.endsWith('.NS') || s.endsWith('.BO') || /^\^(NSE|BSESN|CNX)/.test(s)) {
    return { id: 'india-eq', label: 'India Equities & Nifty' };
  }
  return { id: 'global-eq', label: 'Global / US Equities' };
}

export function computePortfolioRiskSummary(
  items: EnrichedHolding[],
  totalValDisp: number
): PortfolioRiskSummary {
  if (!items.length || totalValDisp <= 0) {
    return {
      hhiScore: 0,
      concentrationTier: 'Diversified',
      topHoldingSymbol: '—',
      topHoldingPct: 0,
      top3Pct: 0,
      inrPct: 0,
      usdPct: 0,
      inrValueDisp: 0,
      usdValueDisp: 0,
      slProtectedCount: 0,
      tpConfiguredCount: 0,
      downsideAtStopsDisp: 0,
      upsideAtTargetsDisp: 0,
      clusters: [],
    };
  }

  const sortedWeights = [...items].sort((a, b) => b.valueDisp - a.valueDisp);
  let hhiScore = 0;
  let inrValueDisp = 0;
  let usdValueDisp = 0;
  let slProtectedCount = 0;
  let tpConfiguredCount = 0;
  let downsideAtStopsDisp = 0;
  let upsideAtTargetsDisp = 0;

  const clusterMap = new Map<string, RiskClusterBucket>();

  for (const item of items) {
    const wPct = totalValDisp > 0 ? (item.valueDisp / totalValDisp) * 100 : 0;
    hhiScore += wPct * wPct;

    if (item.holding.currency === 'INR') inrValueDisp += item.valueDisp;
    else usdValueDisp += item.valueDisp;

    const scale = item.valueNative > 0 ? item.valueDisp / item.valueNative : 1;

    if (item.holding.stopLoss != null && item.holding.stopLoss > 0) {
      slProtectedCount++;
      const diffNative = (item.holding.stopLoss - item.livePrice) * item.holding.qty;
      if (diffNative < 0) {
        downsideAtStopsDisp += diffNative * scale;
      }
    }

    if (item.holding.targetPrice != null && item.holding.targetPrice > 0) {
      tpConfiguredCount++;
      const diffNative = (item.holding.targetPrice - item.livePrice) * item.holding.qty;
      if (diffNative > 0) {
        upsideAtTargetsDisp += diffNative * scale;
      }
    }

    const b = holdingBucketId(item.holding);
    const existing = clusterMap.get(b.id) || {
      id: b.id,
      label: b.label,
      count: 0,
      valueDisp: 0,
      weightPct: 0,
      symbols: [],
    };
    existing.count += 1;
    existing.valueDisp += item.valueDisp;
    existing.symbols.push(item.holding.symbol);
    clusterMap.set(b.id, existing);
  }

  const clusters = [...clusterMap.values()]
    .map((c) => ({
      ...c,
      weightPct: totalValDisp > 0 ? (c.valueDisp / totalValDisp) * 100 : 0,
    }))
    .sort((a, b) => b.valueDisp - a.valueDisp);

  const topHoldingPct = sortedWeights[0] ? (sortedWeights[0].valueDisp / totalValDisp) * 100 : 0;
  const top3Pct = sortedWeights
    .slice(0, 3)
    .reduce((acc, x) => acc + (x.valueDisp / totalValDisp) * 100, 0);

  const concentrationTier: PortfolioRiskSummary['concentrationTier'] =
    hhiScore >= 3200 || topHoldingPct >= 45
      ? 'Concentrated'
      : hhiScore >= 1800 || topHoldingPct >= 28
        ? 'Moderate'
        : 'Diversified';

  return {
    hhiScore: Math.round(hhiScore),
    concentrationTier,
    topHoldingSymbol: sortedWeights[0]?.holding.symbol || '—',
    topHoldingPct,
    top3Pct,
    inrPct: totalValDisp > 0 ? (inrValueDisp / totalValDisp) * 100 : 0,
    usdPct: totalValDisp > 0 ? (usdValueDisp / totalValDisp) * 100 : 0,
    inrValueDisp,
    usdValueDisp,
    slProtectedCount,
    tpConfiguredCount,
    downsideAtStopsDisp,
    upsideAtTargetsDisp,
    clusters,
  };
}

export function computeRebalancePlan(params: {
  items: EnrichedHolding[];
  targetsPct: Record<string, number>;
  freshCashDisp: number;
  displayCur: 'USD' | 'INR';
  usdInr: number;
  thresholdPct?: number;
}): RebalanceRow[] {
  const { items, targetsPct, freshCashDisp, displayCur, usdInr, thresholdPct = 1 } = params;
  const currentTotal = items.reduce((a, x) => a + x.valueDisp, 0);
  const targetPool = Math.max(0, currentTotal + (Number.isFinite(freshCashDisp) ? freshCashDisp : 0));

  return items.map((item) => {
    const tWeight = Math.max(0, targetsPct[item.holding.id] ?? item.weightPct);
    const targetValDisp = (targetPool * tWeight) / 100;
    const deltaDisp = targetValDisp - item.valueDisp;
    const convToNative =
      item.holding.currency === displayCur
        ? 1
        : item.holding.currency === 'INR' && displayCur === 'USD'
          ? usdInr
          : 1 / usdInr;
    const deltaNative = deltaDisp * convToNative;
    const deltaQty = item.livePrice > 0 ? deltaNative / item.livePrice : 0;

    const driftPct = tWeight - item.weightPct;
    let action: RebalanceRow['action'] = 'HOLD';
    if (Math.abs(driftPct) >= thresholdPct || Math.abs(deltaDisp) >= Math.max(25, targetPool * 0.01)) {
      action = deltaDisp > 0 ? 'BUY' : deltaDisp < 0 ? 'SELL' : 'HOLD';
    }

    return {
      holding: item.holding,
      livePrice: item.livePrice,
      currency: item.holding.currency,
      currentValDisp: item.valueDisp,
      currentWeightPct: item.weightPct,
      targetWeightPct: tWeight,
      targetValDisp,
      deltaDisp,
      deltaNative,
      deltaQty,
      action,
    };
  });
}

export function computeStressTestImpact(params: {
  items: EnrichedHolding[];
  totalCostDisp: number;
  displayCur: 'USD' | 'INR';
  shock: StressScenarioInput;
}): StressTestResult {
  const { items, totalCostDisp, displayCur, shock } = params;
  const currentTotal = items.reduce((a, x) => a + x.valueDisp, 0);
  let projectedTotalDisp = 0;

  const rows = items.map((item) => {
    let classShock = 0;
    if (item.holding.assetClass === 'Stock' || item.holding.assetClass === 'Index/ETF') {
      classShock = shock.equityShockPct;
    } else if (item.holding.assetClass === 'Crypto') {
      classShock = shock.cryptoShockPct;
    } else if (item.holding.assetClass === 'Commodity') {
      classShock = shock.commodityShockPct;
    }

    // FX impact when converting native currency to display currency
    let fxShock = 0;
    if (item.holding.currency !== displayCur) {
      if (displayCur === 'INR' && item.holding.currency === 'USD') {
        fxShock = shock.usdInrShockPct;
      } else if (displayCur === 'USD' && item.holding.currency === 'INR') {
        fxShock = -shock.usdInrShockPct;
      }
    }

    const totalFactor = (1 + classShock / 100) * (1 + fxShock / 100);
    const projectedValDisp = Math.max(0, item.valueDisp * totalFactor);
    const deltaDisp = projectedValDisp - item.valueDisp;
    const shockAppliedPct = (totalFactor - 1) * 100;
    projectedTotalDisp += projectedValDisp;

    return {
      symbol: item.holding.symbol,
      assetClass: item.holding.assetClass,
      currentValDisp: item.valueDisp,
      projectedValDisp,
      deltaDisp,
      shockAppliedPct,
    };
  });

  const deltaDisp = projectedTotalDisp - currentTotal;
  const deltaPct = currentTotal > 0 ? (deltaDisp / currentTotal) * 100 : 0;
  const projectedPnlDisp = projectedTotalDisp - totalCostDisp;

  return {
    projectedTotalDisp,
    deltaDisp,
    deltaPct,
    projectedPnlDisp,
    rows: rows.sort((a, b) => Math.abs(b.deltaDisp) - Math.abs(a.deltaDisp)),
  };
}

export function computePortfolioBenchmarkSeries(params: {
  items: EnrichedHolding[];
  holdingCandles: Map<string, Candle[]>;
  benchmarkCandles: Candle[];
}): BenchmarkComparisonResult {
  const { items, holdingCandles, benchmarkCandles } = params;
  if (!items.length || benchmarkCandles.length < 3) {
    return {
      points: [],
      portfolioReturnPct: 0,
      benchmarkReturnPct: 0,
      alphaPct: 0,
      annVolPct: 0,
      maxDrawdownPct: 0,
      sharpeRatio: 0,
      coveredCount: 0,
      totalCount: items.length,
    };
  }

  // Build date -> close lookup for benchmark and each covered holding
  const benchStart = benchmarkCandles[0].c;
  if (!benchStart || benchStart <= 0) {
    return {
      points: [],
      portfolioReturnPct: 0,
      benchmarkReturnPct: 0,
      alphaPct: 0,
      annVolPct: 0,
      maxDrawdownPct: 0,
      sharpeRatio: 0,
      coveredCount: 0,
      totalCount: items.length,
    };
  }

  const holdingLookups: { weight: number; byDay: Map<string, number>; fallbackClose: number }[] = [];
  let coveredWeightSum = 0;

  for (const item of items) {
    const key = `${item.holding.source}:${item.holding.symbol.toUpperCase()}`;
    const candles = holdingCandles.get(key);
    if (!candles || candles.length < 3) continue;
    const byDay = new Map<string, number>();
    for (const c of candles) {
      if (Number.isFinite(c.c) && c.c > 0) {
        byDay.set(normalizeDayKey(c.t), c.c);
      }
    }
    if (byDay.size < 3) continue;
    holdingLookups.push({
      weight: Math.max(0.0001, item.valueDisp),
      byDay,
      fallbackClose: candles[0].c,
    });
    coveredWeightSum += Math.max(0.0001, item.valueDisp);
  }

  if (!holdingLookups.length || coveredWeightSum <= 0) {
    return {
      points: [],
      portfolioReturnPct: 0,
      benchmarkReturnPct: 0,
      alphaPct: 0,
      annVolPct: 0,
      maxDrawdownPct: 0,
      sharpeRatio: 0,
      coveredCount: 0,
      totalCount: items.length,
    };
  }

  // Normalize weights to sum to 1 and capture initial prices via carry-forward from earliest benchmark day
  const lastSeen = holdingLookups.map((h) => h.fallbackClose);
  const startPrices: number[] = holdingLookups.map((h, idx) => {
    const day0 = normalizeDayKey(benchmarkCandles[0].t);
    return h.byDay.get(day0) ?? lastSeen[idx];
  });

  const points: BenchmarkPoint[] = [];
  const dailyReturns: number[] = [];
  let prevPortIdx: number | null = null;
  let peakIdx = 100;
  let maxDd = 0;

  for (let i = 0; i < benchmarkCandles.length; i++) {
    const bc = benchmarkCandles[i];
    const dayKey = normalizeDayKey(bc.t);
    let portIdx = 0;

    for (let j = 0; j < holdingLookups.length; j++) {
      const hl = holdingLookups[j];
      const dayClose = hl.byDay.get(dayKey);
      if (dayClose != null && dayClose > 0) {
        lastSeen[j] = dayClose;
      }
      const normW = hl.weight / coveredWeightSum;
      const ratio = startPrices[j] > 0 ? lastSeen[j] / startPrices[j] : 1;
      portIdx += normW * ratio * 100;
    }

    const benchIdx = (bc.c / benchStart) * 100;
    if (prevPortIdx != null && prevPortIdx > 0) {
      dailyReturns.push((portIdx - prevPortIdx) / prevPortIdx);
    }
    prevPortIdx = portIdx;

    if (portIdx > peakIdx) peakIdx = portIdx;
    const dd = peakIdx > 0 ? ((portIdx - peakIdx) / peakIdx) * 100 : 0;
    if (dd < maxDd) maxDd = dd;

    points.push({
      dateLabel: dayKey.slice(5),
      timeMs: bc.t,
      portfolioIndex: portIdx,
      benchmarkIndex: benchIdx,
      alphaPct: portIdx - benchIdx,
    });
  }

  const lastPt = points[points.length - 1];
  const portfolioReturnPct = lastPt ? lastPt.portfolioIndex - 100 : 0;
  const benchmarkReturnPct = lastPt ? lastPt.benchmarkIndex - 100 : 0;
  const alphaPct = portfolioReturnPct - benchmarkReturnPct;

  let annVolPct = 0;
  let sharpeRatio = 0;
  if (dailyReturns.length >= 2) {
    const mean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
    const variance =
      dailyReturns.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(1, dailyReturns.length - 1);
    const std = Math.sqrt(variance);
    annVolPct = std * Math.sqrt(252) * 100;
    const annReturnPct = mean * 252 * 100;
    sharpeRatio = annVolPct > 0.01 ? (annReturnPct - 6) / annVolPct : 0;
  }

  return {
    points,
    portfolioReturnPct,
    benchmarkReturnPct,
    alphaPct,
    annVolPct,
    maxDrawdownPct: Math.abs(maxDd),
    sharpeRatio,
    coveredCount: holdingLookups.length,
    totalCount: items.length,
  };
}
