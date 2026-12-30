import type { Candle } from '../types';
import { emaArr } from './indicators';

export type BtcRegimeState = 'BULL_RISK_ON' | 'BEAR_RISK_OFF' | 'CHOP_CAUTION' | 'VOL_SHOCK';

export interface BtcRegimeSnapshot {
  state: BtcRegimeState;
  label: string;
  price: number;
  change24hPct: number;
  ema20: number;
  ema50: number;
  atrPct: number;
  sessionLabel: string;
  lowLiquidity: boolean;
  summary: string;
  updatedAt: number;
}

export interface RegimeGuardResult {
  status: 'ALLOW' | 'CAUTION' | 'BLOCK';
  badge: string;
  reason: string;
}

export function getMarketLiquiditySession(nowMs = Date.now()): {
  label: string;
  lowLiquidity: boolean;
} {
  const d = new Date(nowMs);
  const utcDay = d.getUTCDay();
  const utcHour = d.getUTCHours();
  const isWeekend = utcDay === 0 || utcDay === 6;

  if (isWeekend) {
    return { label: 'Weekend (Thin)', lowLiquidity: true };
  }
  if (utcHour >= 13 && utcHour < 20) {
    return { label: 'London / NY Peak', lowLiquidity: false };
  }
  if (utcHour >= 7 && utcHour < 13) {
    return { label: 'London Active', lowLiquidity: false };
  }
  if (utcHour >= 0 && utcHour < 7) {
    return { label: 'Asia Session', lowLiquidity: utcHour >= 3 && utcHour < 6 };
  }
  return { label: 'NY Late (Off-Peak)', lowLiquidity: true };
}

export function evaluateBtcRegimeFromCandles(
  candles: Candle[],
  tf = '1h'
): BtcRegimeSnapshot | null {
  if (!candles || candles.length < 30) return null;
  const n = candles.length;
  const last = candles[n - 1];
  const price = last.c;
  if (!(price > 0)) return null;

  const closes = candles.map((c) => c.c);
  const e20Arr = emaArr(closes, 20);
  const e50Arr = emaArr(closes, Math.min(50, Math.max(21, n - 1)));
  const ema20 = e20Arr[n - 1];
  const ema50 = e50Arr[n - 1];

  // Approximate 24h change based on timeframe
  const bars24h =
    tf === '5m' ? 288 : tf === '15m' ? 96 : tf === '1h' ? 24 : tf === '4h' ? 6 : 1;
  const refIdx = Math.max(0, n - 1 - Math.min(bars24h, n - 1));
  const refPrice = candles[refIdx].c || price;
  const change24hPct = ((price - refPrice) / refPrice) * 100;

  // ATR% over last 14 bars vs baseline
  const period = Math.min(14, n - 1);
  let trSum = 0;
  for (let i = n - period; i < n; i++) {
    const c = candles[i];
    const p = candles[i - 1].c;
    const tr = Math.max(c.h - c.l, Math.abs(c.h - p), Math.abs(c.l - p));
    trSum += tr;
  }
  const atrPct = ((trSum / period) / price) * 100;

  const basePeriod = Math.min(48, Math.max(period, n - 1));
  let baseTrSum = 0;
  for (let i = n - basePeriod; i < n; i++) {
    const c = candles[i];
    const p = candles[Math.max(0, i - 1)].c;
    const tr = Math.max(c.h - c.l, Math.abs(c.h - p), Math.abs(c.l - p));
    baseTrSum += tr;
  }
  const baseAtrPct = ((baseTrSum / basePeriod) / price) * 100 || atrPct;
  const volRatio = baseAtrPct > 0 ? atrPct / baseAtrPct : 1;

  const spreadPct = ema50 > 0 ? ((ema20 - ema50) / ema50) * 100 : 0;
  const session = getMarketLiquiditySession();

  let state: BtcRegimeState = 'CHOP_CAUTION';
  let label = 'BTC Chop / Caution';
  let summary = `BTC ${change24hPct >= 0 ? '+' : ''}${change24hPct.toFixed(2)}% · EMA spread ${spreadPct.toFixed(2)}% · ${session.label}`;

  if (volRatio >= 1.85 || atrPct >= 3.2) {
    state = 'VOL_SHOCK';
    label = 'BTC Volatility Shock';
    summary = `BTC ATR ${atrPct.toFixed(2)}% (${volRatio.toFixed(1)}× baseline) — elevated stop-hunt risk`;
  } else if (price > ema20 && ema20 >= ema50 && change24hPct > -0.6) {
    state = 'BULL_RISK_ON';
    label = 'BTC Risk-On Bull';
    summary = `BTC above EMA20/50 (${change24hPct >= 0 ? '+' : ''}${change24hPct.toFixed(2)}%) · favors LONG setups`;
  } else if (price < ema20 && ema20 <= ema50 && change24hPct < 0.6) {
    state = 'BEAR_RISK_OFF';
    label = 'BTC Risk-Off Bear';
    summary = `BTC below EMA20/50 (${change24hPct.toFixed(2)}%) · favors SHORT / caution on longs`;
  }

  return {
    state,
    label,
    price,
    change24hPct: Number(change24hPct.toFixed(2)),
    ema20,
    ema50,
    atrPct: Number(atrPct.toFixed(2)),
    sessionLabel: session.label,
    lowLiquidity: session.lowLiquidity,
    summary,
    updatedAt: Date.now(),
  };
}

export function evaluateRegimeGuard(params: {
  symbol: string;
  side: 'LONG' | 'SHORT';
  regime: BtcRegimeSnapshot | null;
  fundingRatePct?: number; // e.g. +0.05 means 0.05% per 8h
}): RegimeGuardResult {
  const { symbol, side, regime, fundingRatePct } = params;
  const sym = symbol.toUpperCase();
  const isBtc = sym.startsWith('BTC');
  const isCrypto =
    sym.endsWith('USDT') ||
    sym.endsWith('BUSD') ||
    sym.endsWith('USDC') ||
    sym.includes('-USD') ||
    isBtc;

  // Check funding crowding for crypto perpetuals
  if (typeof fundingRatePct === 'number' && Number.isFinite(fundingRatePct)) {
    if (side === 'LONG' && fundingRatePct >= 0.06) {
      return {
        status: 'BLOCK',
        badge: 'CROWDED LONG',
        reason: `Elevated funding (+${fundingRatePct.toFixed(3)}%) signals crowded longs & flush risk.`,
      };
    }
    if (side === 'SHORT' && fundingRatePct <= -0.05) {
      return {
        status: 'BLOCK',
        badge: 'CROWDED SHORT',
        reason: `Deeply negative funding (${fundingRatePct.toFixed(3)}%) signals squeeze risk.`,
      };
    }
    if (side === 'LONG' && fundingRatePct >= 0.035) {
      return {
        status: 'CAUTION',
        badge: 'WARM FUNDING',
        reason: `Funding (+${fundingRatePct.toFixed(3)}%) is warming — trim size or wait pullback.`,
      };
    }
    if (side === 'SHORT' && fundingRatePct <= -0.025) {
      return {
        status: 'CAUTION',
        badge: 'NEG FUNDING',
        reason: `Negative funding (${fundingRatePct.toFixed(3)}%) warns of short-squeeze bounce.`,
      };
    }
  }

  if (!regime) {
    return { status: 'ALLOW', badge: 'LIVE', reason: 'No macro regime blocker active.' };
  }

  if (regime.state === 'VOL_SHOCK' && isCrypto) {
    return {
      status: 'BLOCK',
      badge: 'VOL SHOCK',
      reason: `BTC volatility shock (${regime.atrPct.toFixed(2)}% ATR) — avoid chasing crypto entries.`,
    };
  }

  if (!isBtc && isCrypto) {
    if (regime.state === 'BEAR_RISK_OFF' && side === 'LONG') {
      return {
        status: 'BLOCK',
        badge: 'BTC BEAR',
        reason: `Counter-trend altcoin LONG while BTC is Risk-Off Bear (${regime.change24hPct.toFixed(2)}%).`,
      };
    }
    if (regime.state === 'BULL_RISK_ON' && side === 'SHORT') {
      return {
        status: 'CAUTION',
        badge: 'VS BTC BULL',
        reason: `Counter-trend altcoin SHORT while BTC is Risk-On Bull (+${regime.change24hPct.toFixed(2)}%).`,
      };
    }
  }

  if (regime.state === 'CHOP_CAUTION') {
    return {
      status: 'CAUTION',
      badge: 'CHOP',
      reason: `BTC is ranging/choppy — favor retests or reduce size.`,
    };
  }

  if (regime.lowLiquidity && isCrypto) {
    return {
      status: 'CAUTION',
      badge: 'THIN LIQ',
      reason: `${regime.sessionLabel} — expect wider wicks and false breaks.`,
    };
  }

  return {
    status: 'ALLOW',
    badge: 'ALIGNED',
    reason: `Regime (${regime.label}) and ${regime.sessionLabel} support execution.`,
  };
}
