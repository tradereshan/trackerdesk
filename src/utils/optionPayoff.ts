export interface OptionLegInput {
  id: string;
  side: 'BUY' | 'SELL';
  type: 'call' | 'put';
  strike: number;
  qty: number;
  premiumUsd: number;
  ivPct: number; // e.g. 58 for 58%
  expiryMs: number;
  delta?: number;
}

export interface NetOptionGreeks {
  delta: number;
  gamma: number;
  thetaPerDay: number;
  vega: number; // per 1% IV change
}

export interface PayoffCurvePoint {
  price: number;
  expiryPnl: number;
  theoreticalPnl: number;
}

export interface StrategyPayoffSummary {
  points: PayoffCurvePoint[];
  netDebitCredit: number; // negative = net debit (paid), positive = net credit (received)
  maxProfit: number | 'Unlimited';
  maxLoss: number | 'Unlimited';
  breakevens: number[];
  netGreeks: NetOptionGreeks;
  minGridPnl: number;
  maxGridPnl: number;
}

function normCdf(x: number): number {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * z);
  const y = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-z * z));
  return 0.5 * (1 + sign * y);
}

function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

export function blackScholesPriceAndGreeks(params: {
  spot: number;
  strike: number;
  timeYears: number;
  vol: number; // decimal e.g. 0.58
  type: 'call' | 'put';
  rate?: number;
}): { price: number; delta: number; gamma: number; thetaPerDay: number; vega: number } {
  const { spot, strike, timeYears, vol, type, rate = 0.04 } = params;
  if (spot <= 0 || strike <= 0) {
    return { price: 0, delta: 0, gamma: 0, thetaPerDay: 0, vega: 0 };
  }
  const T = Math.max(timeYears, 1 / 365 / 24);
  const sigma = Math.max(0.05, Math.min(4, vol > 3 ? vol / 100 : vol));
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(spot / strike) + (rate + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const disc = Math.exp(-rate * T);

  const nd1 = normCdf(d1);
  const nd2 = normCdf(d2);
  const nPdf = normPdf(d1);

  const price =
    type === 'call'
      ? Math.max(0, spot * nd1 - strike * disc * nd2)
      : Math.max(0, strike * disc * normCdf(-d2) - spot * normCdf(-d1));

  const delta = type === 'call' ? nd1 : nd1 - 1;
  const gamma = nPdf / (spot * sigma * sqrtT);
  const vega = (spot * nPdf * sqrtT) / 100; // per 1% IV move
  const thetaAnnual =
    type === 'call'
      ? -(spot * nPdf * sigma) / (2 * sqrtT) - rate * strike * disc * nd2
      : -(spot * nPdf * sigma) / (2 * sqrtT) + rate * strike * disc * normCdf(-d2);

  return {
    price,
    delta,
    gamma,
    thetaPerDay: thetaAnnual / 365,
    vega,
  };
}

export function evaluateOptionStrategy(
  legs: OptionLegInput[],
  spot: number,
  nowMs = Date.now()
): StrategyPayoffSummary | null {
  if (!legs.length || spot <= 0) return null;

  const strikes = legs.map((l) => l.strike).filter((k) => k > 0);
  if (!strikes.length) return null;

  const minStrike = Math.min(...strikes, spot);
  const maxStrike = Math.max(...strikes, spot);
  const span = Math.max(spot * 0.35, (maxStrike - minStrike) * 1.45);
  const lowPrice = Math.max(spot * 0.05, spot - span);
  const highPrice = spot + span;
  const steps = 120;
  const stepSize = (highPrice - lowPrice) / steps;

  let netDebitCredit = 0;
  const netGreeks: NetOptionGreeks = { delta: 0, gamma: 0, thetaPerDay: 0, vega: 0 };

  for (const leg of legs) {
    const dir = leg.side === 'BUY' ? 1 : -1;
    // Buying costs premium (negative cashflow), Selling receives premium (positive cashflow)
    netDebitCredit += -dir * leg.premiumUsd * leg.qty;

    const T = Math.max(1 / 365 / 24, (leg.expiryMs - nowMs) / (365 * 24 * 3600 * 1000));
    const g = blackScholesPriceAndGreeks({
      spot,
      strike: leg.strike,
      timeYears: T,
      vol: (leg.ivPct || 55) / 100,
      type: leg.type,
    });
    netGreeks.delta += dir * (leg.delta != null && Number.isFinite(leg.delta) ? leg.delta : g.delta) * leg.qty;
    netGreeks.gamma += dir * g.gamma * leg.qty;
    netGreeks.thetaPerDay += dir * g.thetaPerDay * leg.qty;
    netGreeks.vega += dir * g.vega * leg.qty;
  }

  const expiryPnlAt = (s: number): number => {
    let total = netDebitCredit;
    for (const leg of legs) {
      const dir = leg.side === 'BUY' ? 1 : -1;
      const intrinsic = leg.type === 'call' ? Math.max(0, s - leg.strike) : Math.max(0, leg.strike - s);
      total += dir * intrinsic * leg.qty;
    }
    return total;
  };

  const theoreticalPnlAt = (s: number): number => {
    let total = netDebitCredit;
    for (const leg of legs) {
      const dir = leg.side === 'BUY' ? 1 : -1;
      const T = Math.max(1 / 365 / 24, (leg.expiryMs - nowMs) / (365 * 24 * 3600 * 1000));
      const bs = blackScholesPriceAndGreeks({
        spot: s,
        strike: leg.strike,
        timeYears: T,
        vol: (leg.ivPct || 55) / 100,
        type: leg.type,
      });
      total += dir * bs.price * leg.qty;
    }
    return total;
  };

  const points: PayoffCurvePoint[] = [];
  const breakevens: number[] = [];
  let minGridPnl = Infinity;
  let maxGridPnl = -Infinity;

  for (let i = 0; i <= steps; i++) {
    const price = lowPrice + i * stepSize;
    const expiryPnl = expiryPnlAt(price);
    const theoreticalPnl = theoreticalPnlAt(price);
    points.push({ price, expiryPnl, theoreticalPnl });
    minGridPnl = Math.min(minGridPnl, expiryPnl, theoreticalPnl);
    maxGridPnl = Math.max(maxGridPnl, expiryPnl, theoreticalPnl);

    if (i > 0) {
      const prev = points[i - 1];
      if ((prev.expiryPnl <= 0 && expiryPnl > 0) || (prev.expiryPnl >= 0 && expiryPnl < 0)) {
        const frac = Math.abs(prev.expiryPnl) / (Math.abs(prev.expiryPnl) + Math.abs(expiryPnl));
        const be = prev.price + frac * stepSize;
        if (!breakevens.length || Math.abs(breakevens[breakevens.length - 1] - be) > spot * 0.005) {
          breakevens.push(be);
        }
      }
    }
  }

  // Asymptotic slope at right tail (+infinity): net call qty
  let rightSlope = 0;
  let leftSlope = 0;
  for (const leg of legs) {
    const dir = leg.side === 'BUY' ? 1 : -1;
    if (leg.type === 'call') rightSlope += dir * leg.qty;
    else leftSlope += -dir * leg.qty; // as S -> 0, put grows at -1 slope as S increases -> -(+1) if short put
  }

  // Evaluate exact kink points (0 and all strikes) for max profit / loss inside bounded range
  const checkPrices = [0.0001, ...strikes, highPrice * 2];
  let bestProfit = -Infinity;
  let worstLoss = Infinity;
  for (const p of checkPrices) {
    const val = expiryPnlAt(p);
    if (val > bestProfit) bestProfit = val;
    if (val < worstLoss) worstLoss = val;
  }

  const maxProfit: number | 'Unlimited' =
    rightSlope > 1e-6 ? 'Unlimited' : bestProfit;
  const maxLoss: number | 'Unlimited' =
    rightSlope < -1e-6 ? 'Unlimited' : leftSlope < -1e-6 ? worstLoss : worstLoss;

  return {
    points,
    netDebitCredit,
    maxProfit,
    maxLoss,
    breakevens,
    netGreeks,
    minGridPnl,
    maxGridPnl,
  };
}
