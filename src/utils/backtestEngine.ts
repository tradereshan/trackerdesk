import { BrokerProfile, Candle } from '../types';
import { atrArr, boll, emaArr, rsiArr, smaArr } from './indicators';
import { computePositionMetrics } from './brokerConfig';

export type BacktestStrategyId =
  | 'ema_cross'
  | 'rsi_reversion'
  | 'bb_reversion'
  | 'supertrend'
  | 'macd_cross'
  | 'donchian_breakout'
  | 'stoch_rsi'
  | 'grid_arithmetic'
  | 'grid_geometric'
  | 'grid_futures';

export type BacktestDirection = 'both' | 'long' | 'short';
export type GridFuturesBias = 'neutral' | 'long' | 'short';

export interface BacktestStrategyMeta {
  id: BacktestStrategyId;
  name: string;
  category: 'classic' | 'grid';
  tagline: string;
  description: string;
}

export const BACKTEST_STRATEGIES: BacktestStrategyMeta[] = [
  {
    id: 'ema_cross',
    name: 'EMA Crossover',
    category: 'classic',
    tagline: 'Trend Following',
    description: 'Fast EMA crossing Slow EMA with optional EMA-200 macro trend filter and SL/TP targets.',
  },
  {
    id: 'rsi_reversion',
    name: 'RSI Mean Reversion',
    category: 'classic',
    tagline: 'Oscillator Reversal',
    description: 'Enters when RSI recovers from oversold or rejects from overbought zones.',
  },
  {
    id: 'bb_reversion',
    name: 'Bollinger Bounce',
    category: 'classic',
    tagline: 'Volatility Band Reversion',
    description: 'Buys lower-band touches and sells upper-band rejections targeting mid-band or fixed R:R.',
  },
  {
    id: 'supertrend',
    name: 'Supertrend Flip',
    category: 'classic',
    tagline: 'ATR Trend Rider',
    description: 'Tracks ATR volatility bands and flips Long/Short cleanly on structural trend shifts.',
  },
  {
    id: 'macd_cross',
    name: 'MACD Momentum',
    category: 'classic',
    tagline: 'Momentum Crossover',
    description: 'Trades MACD/Signal crossovers confirmed by positive/negative histogram expansion.',
  },
  {
    id: 'donchian_breakout',
    name: 'Donchian Breakout',
    category: 'classic',
    tagline: 'Channel Breakout',
    description: 'Turtle-style N-bar high/low channel breakout with trailing exit or protective stops.',
  },
  {
    id: 'stoch_rsi',
    name: 'Stochastic RSI',
    category: 'classic',
    tagline: 'Fast Momentum Timing',
    description: 'Catches rapid K/D crosses inside oversold (<20) and overbought (>80) zones.',
  },
  {
    id: 'grid_arithmetic',
    name: 'Arithmetic Grid Bot',
    category: 'grid',
    tagline: 'Equal Dollar Spacing',
    description: 'Places evenly spaced dollar grid levels between lower & upper bounds, harvesting range swings.',
  },
  {
    id: 'grid_geometric',
    name: 'Geometric Grid Bot',
    category: 'grid',
    tagline: 'Equal % Step Spacing',
    description: 'Constant-percentage grid intervals suited for wide crypto volatility and compounding spread.',
  },
  {
    id: 'grid_futures',
    name: 'Futures / Bias Grid Bot',
    category: 'grid',
    tagline: 'Leveraged Directional Grid',
    description: 'Grid trading with Neutral, Long, or Short bias, leverage multiplier, and out-of-range SL protection.',
  },
];

export interface BacktestConfig {
  strategyId: BacktestStrategyId;
  initialCapital: number;
  positionSizePct: number; // % of equity per classic trade (1..100)
  feeBps: number; // per side in basis points (e.g. 5 = 0.05%)
  slippageBps: number; // per side in basis points
  direction: BacktestDirection;
  stopLossPct: number; // 0 = disabled
  takeProfitPct: number; // 0 = disabled
  // Classic indicators params
  fastPeriod: number;
  slowPeriod: number;
  useTrendFilter: boolean;
  rsiPeriod: number;
  rsiOversold: number;
  rsiOverbought: number;
  bbPeriod: number;
  bbStdDev: number;
  stPeriod: number;
  stMult: number;
  donchianEntry: number;
  donchianExit: number;
  // Grid params
  gridCount: number;
  gridLower: number;
  gridUpper: number;
  gridBias: GridFuturesBias;
  gridLeverage: number;
  gridStopLossOutsidePct: number; // e.g. 5% outside lower/upper triggers emergency stop; 0 = none
  // Optional broker fee overlay
  broker?: BrokerProfile | null;
  symbol?: string;
}

export interface BacktestTrade {
  id: number;
  side: 'LONG' | 'SHORT' | 'GRID_CYCLE';
  entryIdx: number;
  exitIdx: number;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  qty: number;
  notionalUsd: number;
  grossPnlUsd: number;
  feesUsd: number;
  netPnlUsd: number;
  pnlPct: number;
  reason: string;
}

export interface BacktestEquityPoint {
  t: number;
  i: number;
  equity: number;
  drawdownPct: number;
  buyHoldEquity: number;
}

export interface GridLevelInfo {
  index: number;
  price: number;
  fills: number;
  holdingQty: number;
}

export interface BacktestResult {
  strategyId: BacktestStrategyId;
  strategyName: string;
  isGrid: boolean;
  initialCapital: number;
  finalEquity: number;
  netProfitUsd: number;
  netReturnPct: number;
  buyHoldReturnPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  maxDrawdownUsd: number;
  winRatePct: number;
  profitFactor: number;
  sharpeApprox: number;
  totalTrades: number;
  wins: number;
  losses: number;
  avgWinUsd: number;
  avgLossUsd: number;
  expectancyUsd: number;
  totalFeesUsd: number;
  realizedGridProfitUsd?: number;
  unrealizedPnlUsd?: number;
  gridLevels?: GridLevelInfo[];
  gridStepDesc?: string;
  stoppedOutByBoundary?: boolean;
  trades: BacktestTrade[];
  equityCurve: BacktestEquityPoint[];
}

export function isGridStrategy(id: BacktestStrategyId): boolean {
  return id === 'grid_arithmetic' || id === 'grid_geometric' || id === 'grid_futures';
}

export function defaultGridBoundsFromCandles(candles: Candle[], padPct = 8): { lower: number; upper: number } {
  if (!candles.length) return { lower: 90, upper: 110 };
  let hi = -Infinity;
  let lo = Infinity;
  const start = Math.max(0, candles.length - 200);
  for (let i = start; i < candles.length; i++) {
    if (candles[i].h > hi) hi = candles[i].h;
    if (candles[i].l < lo) lo = candles[i].l;
  }
  const last = candles[candles.length - 1].c;
  if (!Number.isFinite(hi) || !Number.isFinite(lo) || hi <= lo) {
    return {
      lower: Number((last * (1 - padPct / 100)).toPrecision(5)),
      upper: Number((last * (1 + padPct / 100)).toPrecision(5)),
    };
  }
  const margin = (hi - lo) * 0.04;
  return {
    lower: Number(Math.max(1e-8, lo - margin).toPrecision(5)),
    upper: Number((hi + margin).toPrecision(5)),
  };
}

function computeSupertrendSeries(candles: Candle[], period: number, mult: number): (1 | -1)[] {
  const n = candles.length;
  const dirs = new Array<1 | -1>(n).fill(1);
  if (!n) return dirs;
  const atr = atrArr(candles, Math.max(2, period));
  const upperBand = new Array<number>(n).fill(0);
  const lowerBand = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    const hl2 = (candles[i].h + candles[i].l) / 2;
    const basicUpper = hl2 + mult * atr[i];
    const basicLower = hl2 - mult * atr[i];
    if (i === 0) {
      upperBand[i] = basicUpper;
      lowerBand[i] = basicLower;
      dirs[i] = 1;
      continue;
    }
    upperBand[i] =
      basicUpper < upperBand[i - 1] || candles[i - 1].c > upperBand[i - 1]
        ? basicUpper
        : upperBand[i - 1];
    lowerBand[i] =
      basicLower > lowerBand[i - 1] || candles[i - 1].c < lowerBand[i - 1]
        ? basicLower
        : lowerBand[i - 1];

    if (dirs[i - 1] === 1) {
      dirs[i] = candles[i].c < lowerBand[i] ? -1 : 1;
    } else {
      dirs[i] = candles[i].c > upperBand[i] ? 1 : -1;
    }
  }
  return dirs;
}

function computeStochRsi(candles: Candle[], rsiPeriod = 14): { k: number[]; d: number[] } {
  const n = candles.length;
  const rsi = rsiArr(candles, rsiPeriod);
  const rawK = new Array<number>(n).fill(50);
  const stochLen = 14;
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - stochLen + 1);
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = start; j <= i; j++) {
      if (rsi[j] > hi) hi = rsi[j];
      if (rsi[j] < lo) lo = rsi[j];
    }
    rawK[i] = hi > lo ? ((rsi[i] - lo) / (hi - lo)) * 100 : 50;
  }
  const k = smaArr(rawK, 3).map((v, idx) => (v == null ? rawK[idx] : v));
  const d = smaArr(k, 3).map((v, idx) => (v == null ? k[idx] : v));
  return { k, d };
}

function resolveEffectiveSideFeeRate(config: BacktestConfig, samplePrice: number): number {
  const slip = Math.max(0, config.slippageBps || 0) / 10000;
  if (config.broker && config.symbol) {
    const m = computePositionMetrics({
      broker: config.broker,
      symbol: config.symbol,
      entryPrice: Math.max(samplePrice, 1),
      lotSize: Math.max(0.01, config.broker.defaultLotSize || 0.01),
    });
    const roundTurnRate = m.notionalUsd > 0 ? m.estChargesUsd / m.notionalUsd : 0;
    return Math.max(0, roundTurnRate / 2) + slip;
  }
  return Math.max(0, config.feeBps || 0) / 10000 + slip;
}

function finalizeMetrics(
  strategyId: BacktestStrategyId,
  initialCapital: number,
  finalEquity: number,
  buyHoldReturnPct: number,
  trades: BacktestTrade[],
  equityCurve: BacktestEquityPoint[],
  totalFeesUsd: number,
  extra?: Partial<BacktestResult>
): BacktestResult {
  const meta = BACKTEST_STRATEGIES.find((s) => s.id === strategyId);
  let peak = initialCapital;
  let maxDrawdownPct = 0;
  let maxDrawdownUsd = 0;

  for (const pt of equityCurve) {
    if (pt.equity > peak) peak = pt.equity;
    const ddUsd = Math.max(0, peak - pt.equity);
    const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
    pt.drawdownPct = ddPct;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
    if (ddUsd > maxDrawdownUsd) maxDrawdownUsd = ddUsd;
  }

  const winsArr = trades.filter((t) => t.netPnlUsd > 0);
  const lossArr = trades.filter((t) => t.netPnlUsd <= 0);
  const grossWin = winsArr.reduce((acc, t) => acc + t.netPnlUsd, 0);
  const grossLoss = Math.abs(lossArr.reduce((acc, t) => acc + t.netPnlUsd, 0));
  const totalTrades = trades.length;
  const winRatePct = totalTrades > 0 ? (winsArr.length / totalTrades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0;
  const avgWinUsd = winsArr.length > 0 ? grossWin / winsArr.length : 0;
  const avgLossUsd = lossArr.length > 0 ? -grossLoss / lossArr.length : 0;
  const netProfitUsd = finalEquity - initialCapital;
  const netReturnPct = initialCapital > 0 ? (netProfitUsd / initialCapital) * 100 : 0;
  const expectancyUsd = totalTrades > 0 ? trades.reduce((a, t) => a + t.netPnlUsd, 0) / totalTrades : 0;

  // Approximate bar-return Sharpe ratio across equity curve
  const rets: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    const prev = equityCurve[i - 1].equity;
    if (prev > 0) rets.push((equityCurve[i].equity - prev) / prev);
  }
  let sharpeApprox = 0;
  if (rets.length > 2) {
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / rets.length;
    const sd = Math.sqrt(variance);
    sharpeApprox = sd > 1e-12 ? (mean / sd) * Math.sqrt(Math.min(rets.length, 252)) : 0;
  }

  return {
    strategyId,
    strategyName: meta?.name || strategyId,
    isGrid: isGridStrategy(strategyId),
    initialCapital,
    finalEquity,
    netProfitUsd,
    netReturnPct,
    buyHoldReturnPct,
    alphaPct: netReturnPct - buyHoldReturnPct,
    maxDrawdownPct,
    maxDrawdownUsd,
    winRatePct,
    profitFactor,
    sharpeApprox,
    totalTrades,
    wins: winsArr.length,
    losses: lossArr.length,
    avgWinUsd,
    avgLossUsd,
    expectancyUsd,
    totalFeesUsd,
    trades,
    equityCurve,
    ...extra,
  };
}

function runClassicBacktest(candles: Candle[], config: BacktestConfig): BacktestResult {
  const n = candles.length;
  const closes = candles.map((c) => c.c);
  const initialCapital = Math.max(10, config.initialCapital || 10000);
  const sizeFrac = Math.min(1, Math.max(0.05, (config.positionSizePct || 100) / 100));
  const firstClose = closes[0] || 1;
  const feeRate = resolveEffectiveSideFeeRate(config, closes[n - 1] || firstClose);

  // Precompute indicators for selected strategy
  const fastEma = emaArr(closes, Math.max(2, config.fastPeriod));
  const slowEma = emaArr(closes, Math.max(3, config.slowPeriod));
  const ema200 = emaArr(closes, 200);
  const rsi = rsiArr(candles, Math.max(2, config.rsiPeriod));
  const bands = boll(candles, Math.max(5, config.bbPeriod), Math.max(0.5, config.bbStdDev));
  const stDirs = computeSupertrendSeries(candles, Math.max(3, config.stPeriod), Math.max(0.5, config.stMult));
  const macdFast = emaArr(closes, 12);
  const macdSlow = emaArr(closes, 26);
  const macdLine = closes.map((_, i) => macdFast[i] - macdSlow[i]);
  const macdSig = emaArr(macdLine, 9);
  const stochRsi = computeStochRsi(candles, Math.max(5, config.rsiPeriod));

  const donEntry = Math.max(3, config.donchianEntry);
  const donExit = Math.max(2, config.donchianExit);

  let equity = initialCapital;
  let totalFeesUsd = 0;
  let tradeId = 1;
  const trades: BacktestTrade[] = [];
  const equityCurve: BacktestEquityPoint[] = [];

  interface OpenPos {
    side: 'LONG' | 'SHORT';
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    qty: number;
    entryFee: number;
    slPrice: number | null;
    tpPrice: number | null;
  }
  let pos: OpenPos | null = null;

  const warmup = Math.max(
    15,
    config.strategyId === 'ema_cross'
      ? config.slowPeriod + 1
      : config.strategyId === 'donchian_breakout'
        ? donEntry + 1
        : config.strategyId === 'bb_reversion'
          ? config.bbPeriod + 1
          : 30
  );

  const closePos = (p: OpenPos, exitIdx: number, exitPrice: number, reason: string) => {
    const exitNotional = p.qty * exitPrice;
    const exitFee = exitNotional * feeRate;
    const rawDiff = p.side === 'LONG' ? exitPrice - p.entryPrice : p.entryPrice - exitPrice;
    const grossPnlUsd = rawDiff * p.qty;
    const feesUsd = p.entryFee + exitFee;
    const netPnlUsd = grossPnlUsd - feesUsd;
    const entryNotional = p.qty * p.entryPrice;

    equity += netPnlUsd;
    totalFeesUsd += feesUsd;

    trades.push({
      id: tradeId++,
      side: p.side,
      entryIdx: p.entryIdx,
      exitIdx,
      entryTime: p.entryTime,
      exitTime: candles[exitIdx].t,
      entryPrice: p.entryPrice,
      exitPrice,
      qty: p.qty,
      notionalUsd: entryNotional,
      grossPnlUsd,
      feesUsd,
      netPnlUsd,
      pnlPct: entryNotional > 0 ? (netPnlUsd / entryNotional) * 100 : 0,
      reason,
    });
  };

  for (let i = 0; i < n; i++) {
    const bar = candles[i];

    // 1. Check stop-loss / take-profit & strategy exit rules on existing position
    if (pos) {
      let exited = false;
      if (pos.side === 'LONG') {
        if (pos.slPrice !== null && bar.l <= pos.slPrice) {
          closePos(pos, i, pos.slPrice, 'Stop Loss');
          pos = null;
          exited = true;
        } else if (pos.tpPrice !== null && bar.h >= pos.tpPrice) {
          closePos(pos, i, pos.tpPrice, 'Take Profit');
          pos = null;
          exited = true;
        }
      } else {
        if (pos.slPrice !== null && bar.h >= pos.slPrice) {
          closePos(pos, i, pos.slPrice, 'Stop Loss');
          pos = null;
          exited = true;
        } else if (pos.tpPrice !== null && bar.l <= pos.tpPrice) {
          closePos(pos, i, pos.tpPrice, 'Take Profit');
          pos = null;
          exited = true;
        }
      }

      // Strategy-specific exit (mid-band TP or Donchian trailing channel)
      if (!exited && pos && i >= warmup) {
        if (config.strategyId === 'bb_reversion' && bands.mid[i] != null) {
          const mid = bands.mid[i]!;
          if ((pos.side === 'LONG' && bar.c >= mid) || (pos.side === 'SHORT' && bar.c <= mid)) {
            closePos(pos, i, bar.c, 'Mid-Band Target');
            pos = null;
          }
        } else if (config.strategyId === 'donchian_breakout') {
          let exitHi = -Infinity;
          let exitLo = Infinity;
          for (let j = Math.max(0, i - donExit); j < i; j++) {
            if (candles[j].h > exitHi) exitHi = candles[j].h;
            if (candles[j].l < exitLo) exitLo = candles[j].l;
          }
          if ((pos.side === 'LONG' && bar.c < exitLo) || (pos.side === 'SHORT' && bar.c > exitHi)) {
            closePos(pos, i, bar.c, 'Channel Trail Exit');
            pos = null;
          }
        }
      }
    }

    // 2. Evaluate entry signals
    let signal: 1 | -1 | 0 = 0;
    if (i >= warmup) {
      switch (config.strategyId) {
        case 'ema_cross': {
          const prevDiff = fastEma[i - 1] - slowEma[i - 1];
          const curDiff = fastEma[i] - slowEma[i];
          if (prevDiff <= 0 && curDiff > 0) signal = 1;
          else if (prevDiff >= 0 && curDiff < 0) signal = -1;
          if (config.useTrendFilter && i >= 200) {
            if (signal === 1 && bar.c < ema200[i]) signal = 0;
            if (signal === -1 && bar.c > ema200[i]) signal = 0;
          }
          break;
        }
        case 'rsi_reversion': {
          if (rsi[i - 1] < config.rsiOversold && rsi[i] >= config.rsiOversold) signal = 1;
          else if (rsi[i - 1] > config.rsiOverbought && rsi[i] <= config.rsiOverbought) signal = -1;
          break;
        }
        case 'bb_reversion': {
          const lo = bands.lo[i];
          const up = bands.up[i];
          const prevLo = bands.lo[i - 1];
          const prevUp = bands.up[i - 1];
          if (lo != null && prevLo != null && candles[i - 1].l <= prevLo && bar.c > lo) signal = 1;
          else if (up != null && prevUp != null && candles[i - 1].h >= prevUp && bar.c < up) signal = -1;
          break;
        }
        case 'supertrend': {
          if (stDirs[i - 1] === -1 && stDirs[i] === 1) signal = 1;
          else if (stDirs[i - 1] === 1 && stDirs[i] === -1) signal = -1;
          break;
        }
        case 'macd_cross': {
          const prev = macdLine[i - 1] - macdSig[i - 1];
          const cur = macdLine[i] - macdSig[i];
          if (prev <= 0 && cur > 0) signal = 1;
          else if (prev >= 0 && cur < 0) signal = -1;
          break;
        }
        case 'donchian_breakout': {
          let prevHi = -Infinity;
          let prevLo = Infinity;
          for (let j = Math.max(0, i - donEntry); j < i; j++) {
            if (candles[j].h > prevHi) prevHi = candles[j].h;
            if (candles[j].l < prevLo) prevLo = candles[j].l;
          }
          if (bar.c > prevHi && candles[i - 1].c <= prevHi) signal = 1;
          else if (bar.c < prevLo && candles[i - 1].c >= prevLo) signal = -1;
          break;
        }
        case 'stoch_rsi': {
          const prev = stochRsi.k[i - 1] - stochRsi.d[i - 1];
          const cur = stochRsi.k[i] - stochRsi.d[i];
          if (prev <= 0 && cur > 0 && stochRsi.k[i] < 35) signal = 1;
          else if (prev >= 0 && cur < 0 && stochRsi.k[i] > 65) signal = -1;
          break;
        }
      }
    }

    // Reverse or open position
    if (signal !== 0 && i < n - 1) {
      const wantSide: 'LONG' | 'SHORT' = signal === 1 ? 'LONG' : 'SHORT';
      if (pos && pos.side !== wantSide) {
        closePos(pos, i, bar.c, 'Opposite Signal');
        pos = null;
      }
      const allowed =
        config.direction === 'both' ||
        (config.direction === 'long' && wantSide === 'LONG') ||
        (config.direction === 'short' && wantSide === 'SHORT');

      if (!pos && allowed && equity > 1) {
        const allocUsd = equity * sizeFrac;
        const qty = allocUsd / bar.c;
        const entryFee = allocUsd * feeRate;
        const slPct = Math.max(0, config.stopLossPct) / 100;
        const tpPct = Math.max(0, config.takeProfitPct) / 100;
        pos = {
          side: wantSide,
          entryIdx: i,
          entryTime: bar.t,
          entryPrice: bar.c,
          qty,
          entryFee,
          slPrice: slPct > 0 ? (wantSide === 'LONG' ? bar.c * (1 - slPct) : bar.c * (1 + slPct)) : null,
          tpPrice: tpPct > 0 ? (wantSide === 'LONG' ? bar.c * (1 + tpPct) : bar.c * (1 - tpPct)) : null,
        };
      }
    }

    // Mark-to-market equity curve
    let mtm = equity;
    if (pos) {
      const diff = pos.side === 'LONG' ? bar.c - pos.entryPrice : pos.entryPrice - bar.c;
      mtm += diff * pos.qty - pos.entryFee;
    }
    equityCurve.push({
      t: bar.t,
      i,
      equity: mtm,
      drawdownPct: 0,
      buyHoldEquity: initialCapital * (bar.c / firstClose),
    });
  }

  // Close remaining open position at final candle close
  if (pos) {
    closePos(pos, n - 1, closes[n - 1], 'End of Backtest');
    if (equityCurve.length) {
      equityCurve[equityCurve.length - 1].equity = equity;
    }
  }

  const buyHoldReturnPct = ((closes[n - 1] - firstClose) / firstClose) * 100;
  return finalizeMetrics(
    config.strategyId,
    initialCapital,
    equity,
    buyHoldReturnPct,
    trades,
    equityCurve,
    totalFeesUsd
  );
}

function runGridBacktest(candles: Candle[], config: BacktestConfig): BacktestResult {
  const n = candles.length;
  const closes = candles.map((c) => c.c);
  const initialCapital = Math.max(10, config.initialCapital || 10000);
  const gridCount = Math.min(60, Math.max(3, Math.floor(config.gridCount || 12)));
  const firstClose = closes[0] || 1;
  const leverage = config.strategyId === 'grid_futures' ? Math.max(1, Math.min(25, config.gridLeverage || 3)) : 1;
  const feeRate = resolveEffectiveSideFeeRate(config, firstClose);

  const autoBounds = defaultGridBoundsFromCandles(candles, 8);
  let lower = Number(config.gridLower);
  let upper = Number(config.gridUpper);
  if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower <= 0 || upper <= lower) {
    lower = autoBounds.lower;
    upper = autoBounds.upper;
  }

  const isGeo = config.strategyId === 'grid_geometric';
  const prices: number[] = [];
  if (isGeo) {
    const ratio = Math.pow(upper / lower, 1 / gridCount);
    for (let g = 0; g <= gridCount; g++) {
      prices.push(lower * Math.pow(ratio, g));
    }
  } else {
    const step = (upper - lower) / gridCount;
    for (let g = 0; g <= gridCount; g++) {
      prices.push(lower + step * g);
    }
  }

  const totalExposureUsd = initialCapital * leverage;
  const usdPerGrid = totalExposureUsd / gridCount;
  const fillsPerLevel = new Array<number>(prices.length).fill(0);

  // Track grid slots: each grid band i covers buy at prices[i], take-profit sell at prices[i + 1]
  interface GridLot {
    levelIdx: number;
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    qty: number;
    entryFee: number;
    side: 'LONG' | 'SHORT';
  }

  const activeLots = new Map<number, GridLot>(); // keyed by levelIdx
  let realizedPnlUsd = 0;
  let totalFeesUsd = 0;
  let tradeId = 1;
  const trades: BacktestTrade[] = [];
  const equityCurve: BacktestEquityPoint[] = [];

  const isShortBias = config.strategyId === 'grid_futures' && config.gridBias === 'short';
  const isLongBias = config.strategyId === 'grid_futures' && config.gridBias === 'long';
  const slPad = Math.max(0, config.gridStopLossOutsidePct || 0) / 100;
  const stopLower = slPad > 0 ? lower * (1 - slPad) : null;
  const stopUpper = slPad > 0 ? upper * (1 + slPad) : null;
  let stoppedOutByBoundary = false;

  // Initialize grid inventory at candle 0 close
  const p0 = candles[0].c;
  for (let idx = 0; idx < gridCount; idx++) {
    if (!isShortBias) {
      // Standard & Long grids hold lots for levels above p0 (bought at market to sell higher)
      if (prices[idx] >= p0 || (isLongBias && idx >= Math.floor(gridCount * 0.35))) {
        const qty = usdPerGrid / p0;
        const fee = usdPerGrid * feeRate;
        activeLots.set(idx, {
          levelIdx: idx,
          entryIdx: 0,
          entryTime: candles[0].t,
          entryPrice: p0,
          qty,
          entryFee: fee,
          side: 'LONG',
        });
      }
    } else {
      // Short-bias grid opens short slots below current price to cover at lower grids
      if (prices[idx + 1] <= p0) {
        const qty = usdPerGrid / p0;
        const fee = usdPerGrid * feeRate;
        activeLots.set(idx, {
          levelIdx: idx,
          entryIdx: 0,
          entryTime: candles[0].t,
          entryPrice: p0,
          qty,
          entryFee: fee,
          side: 'SHORT',
        });
      }
    }
  }

  let prevRefPrice = p0;

  for (let i = 0; i < n; i++) {
    const bar = candles[i];

    if (!stoppedOutByBoundary) {
      // Construct conservative intra-bar waypoints
      const waypoints =
        bar.c >= bar.o ? [bar.o, bar.l, bar.h, bar.c] : [bar.o, bar.h, bar.l, bar.c];

      for (const wp of waypoints) {
        // Check emergency stop boundary if enabled
        if (
          (stopLower !== null && wp <= stopLower) ||
          (stopUpper !== null && wp >= stopUpper)
        ) {
          stoppedOutByBoundary = true;
          for (const [lvl, lot] of activeLots.entries()) {
            const exitNotional = lot.qty * wp;
            const exitFee = exitNotional * feeRate;
            const rawDiff = lot.side === 'LONG' ? wp - lot.entryPrice : lot.entryPrice - wp;
            const grossPnlUsd = rawDiff * lot.qty;
            const feesUsd = lot.entryFee + exitFee;
            const netPnlUsd = grossPnlUsd - feesUsd;
            realizedPnlUsd += netPnlUsd;
            totalFeesUsd += feesUsd;
            trades.push({
              id: tradeId++,
              side: lot.side,
              entryIdx: lot.entryIdx,
              exitIdx: i,
              entryTime: lot.entryTime,
              exitTime: bar.t,
              entryPrice: lot.entryPrice,
              exitPrice: wp,
              qty: lot.qty,
              notionalUsd: lot.qty * lot.entryPrice,
              grossPnlUsd,
              feesUsd,
              netPnlUsd,
              pnlPct: lot.qty * lot.entryPrice > 0 ? (netPnlUsd / (lot.qty * lot.entryPrice)) * 100 : 0,
              reason: `Grid Stop Boundary (${wp <= (stopLower ?? 0) ? 'Lower' : 'Upper'})`,
            });
            activeLots.delete(lvl);
          }
          break;
        }

        if (!isShortBias) {
          // Price moving down: fill empty buy grids
          if (wp < prevRefPrice) {
            for (let g = gridCount - 1; g >= 0; g--) {
              const buyPx = prices[g];
              if (wp <= buyPx && prevRefPrice > buyPx && !activeLots.has(g)) {
                const qty = usdPerGrid / buyPx;
                const entryFee = usdPerGrid * feeRate;
                fillsPerLevel[g]++;
                activeLots.set(g, {
                  levelIdx: g,
                  entryIdx: i,
                  entryTime: bar.t,
                  entryPrice: buyPx,
                  qty,
                  entryFee,
                  side: 'LONG',
                });
              }
            }
          }
          // Price moving up: close held grid lots at next level up (g + 1)
          if (wp > prevRefPrice) {
            for (let g = 0; g < gridCount; g++) {
              const sellPx = prices[g + 1];
              const lot = activeLots.get(g);
              if (lot && wp >= sellPx && prevRefPrice < sellPx) {
                const exitNotional = lot.qty * sellPx;
                const exitFee = exitNotional * feeRate;
                const grossPnlUsd = (sellPx - lot.entryPrice) * lot.qty;
                const feesUsd = lot.entryFee + exitFee;
                const netPnlUsd = grossPnlUsd - feesUsd;
                realizedPnlUsd += netPnlUsd;
                totalFeesUsd += feesUsd;
                fillsPerLevel[g + 1]++;
                trades.push({
                  id: tradeId++,
                  side: 'GRID_CYCLE',
                  entryIdx: lot.entryIdx,
                  exitIdx: i,
                  entryTime: lot.entryTime,
                  exitTime: bar.t,
                  entryPrice: lot.entryPrice,
                  exitPrice: sellPx,
                  qty: lot.qty,
                  notionalUsd: lot.qty * lot.entryPrice,
                  grossPnlUsd,
                  feesUsd,
                  netPnlUsd,
                  pnlPct: lot.qty * lot.entryPrice > 0 ? (netPnlUsd / (lot.qty * lot.entryPrice)) * 100 : 0,
                  reason: `Grid #${g + 1} → #${g + 2}`,
                });
                activeLots.delete(g);
              }
            }
          }
        } else {
          // Short-bias grid: sell rallies at prices[g + 1], cover dips at prices[g]
          if (wp > prevRefPrice) {
            for (let g = 0; g < gridCount; g++) {
              const sellPx = prices[g + 1];
              if (wp >= sellPx && prevRefPrice < sellPx && !activeLots.has(g)) {
                const qty = usdPerGrid / sellPx;
                const entryFee = usdPerGrid * feeRate;
                fillsPerLevel[g + 1]++;
                activeLots.set(g, {
                  levelIdx: g,
                  entryIdx: i,
                  entryTime: bar.t,
                  entryPrice: sellPx,
                  qty,
                  entryFee,
                  side: 'SHORT',
                });
              }
            }
          }
          if (wp < prevRefPrice) {
            for (let g = gridCount - 1; g >= 0; g--) {
              const coverPx = prices[g];
              const lot = activeLots.get(g);
              if (lot && wp <= coverPx && prevRefPrice > coverPx) {
                const exitNotional = lot.qty * coverPx;
                const exitFee = exitNotional * feeRate;
                const grossPnlUsd = (lot.entryPrice - coverPx) * lot.qty;
                const feesUsd = lot.entryFee + exitFee;
                const netPnlUsd = grossPnlUsd - feesUsd;
                realizedPnlUsd += netPnlUsd;
                totalFeesUsd += feesUsd;
                fillsPerLevel[g]++;
                trades.push({
                  id: tradeId++,
                  side: 'GRID_CYCLE',
                  entryIdx: lot.entryIdx,
                  exitIdx: i,
                  entryTime: lot.entryTime,
                  exitTime: bar.t,
                  entryPrice: lot.entryPrice,
                  exitPrice: coverPx,
                  qty: lot.qty,
                  notionalUsd: lot.qty * lot.entryPrice,
                  grossPnlUsd,
                  feesUsd,
                  netPnlUsd,
                  pnlPct: lot.qty * lot.entryPrice > 0 ? (netPnlUsd / (lot.qty * lot.entryPrice)) * 100 : 0,
                  reason: `Short Grid #${g + 2} → #${g + 1}`,
                });
                activeLots.delete(g);
              }
            }
          }
        }

        prevRefPrice = wp;
      }
    }

    // Mark-to-market unrealized PnL of remaining open grid inventory
    let openUnrealized = 0;
    for (const lot of activeLots.values()) {
      const diff = lot.side === 'LONG' ? bar.c - lot.entryPrice : lot.entryPrice - bar.c;
      openUnrealized += diff * lot.qty - lot.entryFee;
    }

    const totalEq = Math.max(0, initialCapital + realizedPnlUsd + openUnrealized);
    equityCurve.push({
      t: bar.t,
      i,
      equity: totalEq,
      drawdownPct: 0,
      buyHoldEquity: initialCapital * (bar.c / firstClose),
    });
  }

  const lastClose = closes[n - 1];
  let finalUnrealized = 0;
  for (const lot of activeLots.values()) {
    const diff = lot.side === 'LONG' ? lastClose - lot.entryPrice : lot.entryPrice - lastClose;
    finalUnrealized += diff * lot.qty - lot.entryFee;
  }
  const finalEquity = Math.max(0, initialCapital + realizedPnlUsd + finalUnrealized);
  const buyHoldReturnPct = ((lastClose - firstClose) / firstClose) * 100;

  const gridLevels: GridLevelInfo[] = prices.map((px, idx) => ({
    index: idx + 1,
    price: px,
    fills: fillsPerLevel[idx],
    holdingQty: activeLots.get(idx)?.qty || 0,
  }));

  const stepDesc = isGeo
    ? `${((Math.pow(upper / lower, 1 / gridCount) - 1) * 100).toFixed(2)}% per grid`
    : `$${((upper - lower) / gridCount).toFixed(lower >= 100 ? 2 : 4)} per grid`;

  return finalizeMetrics(
    config.strategyId,
    initialCapital,
    finalEquity,
    buyHoldReturnPct,
    trades,
    equityCurve,
    totalFeesUsd,
    {
      realizedGridProfitUsd: realizedPnlUsd,
      unrealizedPnlUsd: finalUnrealized,
      gridLevels,
      gridStepDesc: stepDesc,
      stoppedOutByBoundary,
    }
  );
}

export function runStrategyBacktest(candles: Candle[], config: BacktestConfig): BacktestResult {
  if (candles.length < 10) {
    throw new Error('At least 10 historical candles are required to run a backtest.');
  }
  if (isGridStrategy(config.strategyId)) {
    return runGridBacktest(candles, config);
  }
  return runClassicBacktest(candles, config);
}

export function runAllStrategyComparison(candles: Candle[], baseConfig: BacktestConfig): BacktestResult[] {
  const autoBounds = defaultGridBoundsFromCandles(candles, 8);
  const useBounds =
    Number.isFinite(baseConfig.gridLower) &&
    Number.isFinite(baseConfig.gridUpper) &&
    baseConfig.gridUpper > baseConfig.gridLower
      ? { lower: baseConfig.gridLower, upper: baseConfig.gridUpper }
      : autoBounds;

  return BACKTEST_STRATEGIES.map((meta) =>
    runStrategyBacktest(candles, {
      ...baseConfig,
      strategyId: meta.id,
      gridLower: useBounds.lower,
      gridUpper: useBounds.upper,
    })
  ).sort((a, b) => b.netReturnPct - a.netReturnPct);
}

export interface OptimizeCell {
  rowIdx: number;
  colIdx: number;
  rowLabel: string;
  colLabel: string;
  valid: boolean;
  patch: Partial<BacktestConfig>;
  netReturnPct: number;
  profitFactor: number;
  winRatePct: number;
  maxDrawdownPct: number;
  totalTrades: number;
  isReturnPct: number;
  oosReturnPct: number;
  oosProfitFactor: number;
  oosTrades: number;
}

export interface OptimizeGridResult {
  strategyId: BacktestStrategyId;
  rowParamLabel: string;
  colParamLabel: string;
  rowValues: string[];
  colValues: string[];
  cells: OptimizeCell[][];
  bestCell: OptimizeCell | null;
  splitBarIdx: number;
  totalBars: number;
}

function getGridAxesForStrategy(strategyId: BacktestStrategyId): {
  rowParamLabel: string;
  colParamLabel: string;
  rows: { label: string; apply: (c: BacktestConfig) => Partial<BacktestConfig> }[];
  cols: { label: string; apply: (c: BacktestConfig) => Partial<BacktestConfig> }[];
  isValidPair?: (rowValIdx: number, colValIdx: number) => boolean;
} {
  switch (strategyId) {
    case 'ema_cross': {
      const fasts = [5, 8, 9, 12, 15];
      const slows = [18, 21, 30, 50, 100];
      return {
        rowParamLabel: 'Fast EMA',
        colParamLabel: 'Slow EMA',
        rows: fasts.map((v) => ({ label: String(v), apply: () => ({ fastPeriod: v }) })),
        cols: slows.map((v) => ({ label: String(v), apply: () => ({ slowPeriod: v }) })),
        isValidPair: (ri, ci) => fasts[ri] < slows[ci],
      };
    }
    case 'rsi_reversion': {
      const osVals = [20, 25, 30, 35, 40];
      const obVals = [60, 65, 70, 75, 80];
      return {
        rowParamLabel: 'Oversold',
        colParamLabel: 'Overbought',
        rows: osVals.map((v) => ({ label: String(v), apply: () => ({ rsiOversold: v }) })),
        cols: obVals.map((v) => ({ label: String(v), apply: () => ({ rsiOverbought: v }) })),
      };
    }
    case 'bb_reversion': {
      const periods = [10, 15, 20, 25, 30];
      const devs = [1.5, 1.75, 2.0, 2.25, 2.5];
      return {
        rowParamLabel: 'BB Period',
        colParamLabel: 'Std Dev',
        rows: periods.map((v) => ({ label: String(v), apply: () => ({ bbPeriod: v }) })),
        cols: devs.map((v) => ({ label: String(v), apply: () => ({ bbStdDev: v }) })),
      };
    }
    case 'supertrend': {
      const periods = [7, 10, 14, 20, 25];
      const mults = [1.5, 2.0, 2.5, 3.0, 4.0];
      return {
        rowParamLabel: 'ATR Period',
        colParamLabel: 'ATR Mult',
        rows: periods.map((v) => ({ label: String(v), apply: () => ({ stPeriod: v }) })),
        cols: mults.map((v) => ({ label: `${v}x`, apply: () => ({ stMult: v }) })),
      };
    }
    case 'donchian_breakout': {
      const entries = [10, 15, 20, 30, 45];
      const exits = [5, 8, 10, 15, 20];
      return {
        rowParamLabel: 'Entry Bars',
        colParamLabel: 'Exit Bars',
        rows: entries.map((v) => ({ label: String(v), apply: () => ({ donchianEntry: v }) })),
        cols: exits.map((v) => ({ label: String(v), apply: () => ({ donchianExit: v }) })),
        isValidPair: (ri, ci) => exits[ci] < entries[ri],
      };
    }
    case 'grid_arithmetic':
    case 'grid_geometric':
    case 'grid_futures': {
      const counts = [6, 10, 14, 20, 30];
      const stops = [0, 3, 5, 8, 12];
      return {
        rowParamLabel: 'Grid Lines',
        colParamLabel: 'Out Stop %',
        rows: counts.map((v) => ({ label: String(v), apply: () => ({ gridCount: v }) })),
        cols: stops.map((v) => ({ label: v === 0 ? 'Off' : `${v}%`, apply: () => ({ gridStopLossOutsidePct: v }) })),
      };
    }
    default: {
      const sls = [1.0, 1.5, 2.5, 4.0, 6.0];
      const tps = [2.0, 4.0, 6.0, 8.0, 12.0];
      return {
        rowParamLabel: 'Stop Loss %',
        colParamLabel: 'Take Profit %',
        rows: sls.map((v) => ({ label: `${v}%`, apply: () => ({ stopLossPct: v }) })),
        cols: tps.map((v) => ({ label: `${v}%`, apply: () => ({ takeProfitPct: v }) })),
      };
    }
  }
}

export function runParameterGridOptimization(
  candles: Candle[],
  baseConfig: BacktestConfig
): OptimizeGridResult {
  const axes = getGridAxesForStrategy(baseConfig.strategyId);
  const splitBarIdx = Math.max(20, Math.floor(candles.length * 0.7));
  const isCandles = candles.slice(0, splitBarIdx);
  const oosCandles = candles.slice(Math.max(0, splitBarIdx - 35)); // small indicator warmup overlap, evaluation on full vs IS/OOS
  const canWalkForward = isCandles.length >= 25 && oosCandles.length >= 25;

  const cells: OptimizeCell[][] = [];
  let bestCell: OptimizeCell | null = null;

  for (let ri = 0; ri < axes.rows.length; ri++) {
    const rowCells: OptimizeCell[] = [];
    for (let ci = 0; ci < axes.cols.length; ci++) {
      const valid = axes.isValidPair ? axes.isValidPair(ri, ci) : true;
      const patch: Partial<BacktestConfig> = {
        ...axes.rows[ri].apply(baseConfig),
        ...axes.cols[ci].apply(baseConfig),
      };

      if (!valid) {
        rowCells.push({
          rowIdx: ri,
          colIdx: ci,
          rowLabel: axes.rows[ri].label,
          colLabel: axes.cols[ci].label,
          valid: false,
          patch,
          netReturnPct: 0,
          profitFactor: 0,
          winRatePct: 0,
          maxDrawdownPct: 0,
          totalTrades: 0,
          isReturnPct: 0,
          oosReturnPct: 0,
          oosProfitFactor: 0,
          oosTrades: 0,
        });
        continue;
      }

      const cellConfig: BacktestConfig = { ...baseConfig, ...patch };
      const fullRes = runStrategyBacktest(candles, cellConfig);
      const isRes = canWalkForward ? runStrategyBacktest(isCandles, cellConfig) : fullRes;
      const oosRes = canWalkForward ? runStrategyBacktest(oosCandles, cellConfig) : fullRes;

      const cell: OptimizeCell = {
        rowIdx: ri,
        colIdx: ci,
        rowLabel: axes.rows[ri].label,
        colLabel: axes.cols[ci].label,
        valid: true,
        patch,
        netReturnPct: fullRes.netReturnPct,
        profitFactor: fullRes.profitFactor,
        winRatePct: fullRes.winRatePct,
        maxDrawdownPct: fullRes.maxDrawdownPct,
        totalTrades: fullRes.totalTrades,
        isReturnPct: isRes.netReturnPct,
        oosReturnPct: oosRes.netReturnPct,
        oosProfitFactor: oosRes.profitFactor,
        oosTrades: oosRes.totalTrades,
      };

      if (!bestCell || cell.netReturnPct > bestCell.netReturnPct) {
        bestCell = cell;
      }
      rowCells.push(cell);
    }
    cells.push(rowCells);
  }

  return {
    strategyId: baseConfig.strategyId,
    rowParamLabel: axes.rowParamLabel,
    colParamLabel: axes.colParamLabel,
    rowValues: axes.rows.map((r) => r.label),
    colValues: axes.cols.map((c) => c.label),
    cells,
    bestCell,
    splitBarIdx,
    totalBars: candles.length,
  };
}

