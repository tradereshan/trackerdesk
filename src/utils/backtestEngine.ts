import { BrokerProfile, Candle } from '../types';
import { atrArr, boll, emaArr, indicators, priceIndicators, rsiArr, smaArr } from './indicators';
import { computePositionMetrics } from './brokerConfig';

export type BacktestStrategyId =
  | 'ema_cross'
  | 'ema_ribbon'
  | 'hma_trend'
  | 'kama_adaptive'
  | 'supertrend'
  | 'donchian_breakout'
  | 'adx_di_trend'
  | 'ichimoku_tk'
  | 'chandelier_trend'
  | 'psar_trend'
  | 'rsi_reversion'
  | 'stoch_rsi'
  | 'macd_cross'
  | 'bb_reversion'
  | 'bb_squeeze'
  | 'zscore_reversion'
  | 'cci_reversion'
  | 'vwap_reclaim'
  | 'pv_divergence'
  | 'mfi_obv_flow'
  | 'grid_arithmetic'
  | 'grid_geometric'
  | 'grid_futures'
  | 'esp_grid';

export type BacktestDirection = 'both' | 'long' | 'short';
export type GridFuturesBias = 'neutral' | 'long' | 'short';
export type BacktestStrategyGroup = 'trend' | 'momentum' | 'volume' | 'grid';

export interface BacktestStrategyMeta {
  id: BacktestStrategyId;
  name: string;
  category: 'classic' | 'grid';
  group: BacktestStrategyGroup;
  tagline: string;
  description: string;
}

export const BACKTEST_STRATEGIES: BacktestStrategyMeta[] = [
  // Trend & Breakout (10)
  {
    id: 'ema_cross',
    name: 'EMA Crossover',
    category: 'classic',
    group: 'trend',
    tagline: 'Trend Following',
    description: 'Fast EMA crossing Slow EMA with optional EMA-200 macro trend filter and SL/TP targets.',
  },
  {
    id: 'ema_ribbon',
    name: 'EMA Ribbon Stack',
    category: 'classic',
    group: 'trend',
    tagline: '8 / 21 / 55 Alignment',
    description: 'Enters when 8 > 21 > 55 EMA stack aligns bullishly (or inversely bearishly) with momentum confirmation.',
  },
  {
    id: 'hma_trend',
    name: 'Hull MA Slope Flip',
    category: 'classic',
    group: 'trend',
    tagline: 'Low-Lag Trend',
    description: 'Zero-lag Hull Moving Average (20) directional slope turn for rapid trend capture.',
  },
  {
    id: 'kama_adaptive',
    name: 'Kaufman Adaptive (KAMA)',
    category: 'classic',
    group: 'trend',
    tagline: 'Efficiency Trend',
    description: 'Adapts smoothing speed to market noise using Kaufman Efficiency Ratio, filtering sideways whipsaws.',
  },
  {
    id: 'supertrend',
    name: 'Supertrend Flip',
    category: 'classic',
    group: 'trend',
    tagline: 'ATR Trend Rider',
    description: 'Tracks ATR volatility bands and flips Long/Short cleanly on structural trend shifts.',
  },
  {
    id: 'donchian_breakout',
    name: 'Donchian Breakout',
    category: 'classic',
    group: 'trend',
    tagline: 'Channel Breakout',
    description: 'Turtle-style N-bar high/low channel breakout with trailing exit or protective stops.',
  },
  {
    id: 'adx_di_trend',
    name: 'ADX / +DI / −DI Impulse',
    category: 'classic',
    group: 'trend',
    tagline: 'Regime Breakout',
    description: 'Enters +DI/−DI crossovers confirmed when ADX trend strength exceeds threshold (≥ 20).',
  },
  {
    id: 'ichimoku_tk',
    name: 'Ichimoku TK + Cloud',
    category: 'classic',
    group: 'trend',
    tagline: 'Kumo Confirmation',
    description: 'Tenkan/Kijun crossover confirmed above/below Span A/B Ichimoku Cloud.',
  },
  {
    id: 'chandelier_trend',
    name: 'Chandelier ATR Trail',
    category: 'classic',
    group: 'trend',
    tagline: 'Volatility Stop Flip',
    description: '22-bar highest-high / lowest-low ATR Chandelier trailing stop directional reversals.',
  },
  {
    id: 'psar_trend',
    name: 'Parabolic SAR Flip',
    category: 'classic',
    group: 'trend',
    tagline: 'Accelerating Trail',
    description: 'Captures accelerating price swings on Parabolic SAR stop-and-reverse flips.',
  },

  // Momentum & Mean-Reversion (7)
  {
    id: 'rsi_reversion',
    name: 'RSI Mean Reversion',
    category: 'classic',
    group: 'momentum',
    tagline: 'Oscillator Reversal',
    description: 'Enters when RSI recovers from oversold or rejects from overbought zones.',
  },
  {
    id: 'stoch_rsi',
    name: 'Stochastic RSI',
    category: 'classic',
    group: 'momentum',
    tagline: 'Fast Momentum Timing',
    description: 'Catches rapid K/D crosses inside oversold (<35) and overbought (>65) zones.',
  },
  {
    id: 'macd_cross',
    name: 'MACD Momentum',
    category: 'classic',
    group: 'momentum',
    tagline: 'Momentum Crossover',
    description: 'Trades MACD/Signal crossovers confirmed by positive/negative histogram expansion.',
  },
  {
    id: 'bb_reversion',
    name: 'Bollinger Bounce',
    category: 'classic',
    group: 'momentum',
    tagline: 'Volatility Band Reversion',
    description: 'Buys lower-band touches and sells upper-band rejections targeting mid-band or fixed R:R.',
  },
  {
    id: 'bb_squeeze',
    name: 'BB / Keltner Squeeze',
    category: 'classic',
    group: 'momentum',
    tagline: 'Compression Breakout',
    description: 'Fires Long/Short when Bollinger Bands expand out of Keltner compression with directional impulse.',
  },
  {
    id: 'zscore_reversion',
    name: 'Z-Score Reversion (±2σ)',
    category: 'classic',
    group: 'momentum',
    tagline: 'Statistical Mean Revert',
    description: 'Fades ±2.0σ statistical price extremes back toward the 20-bar rolling mean.',
  },
  {
    id: 'cci_reversion',
    name: 'CCI (±100) Cycle',
    category: 'classic',
    group: 'momentum',
    tagline: 'Commodity Channel',
    description: 'Enters when CCI(20) crosses back above −100 (Long) or breaks below +100 (Short).',
  },

  // Volume & Institutional Flow (3)
  {
    id: 'vwap_reclaim',
    name: 'VWAP + RVOL Reclaim',
    category: 'classic',
    group: 'volume',
    tagline: 'Institutional Fair Value',
    description: 'Buys/shorts price reclaiming VWAP backed by Relative Volume (RVOL ≥ 1.25×) surge.',
  },
  {
    id: 'pv_divergence',
    name: 'Price–Volume Divergence',
    category: 'classic',
    group: 'volume',
    tagline: 'CVD + OBV Flow Spread',
    description: 'Captures hidden accumulation (+1.25σ) and exhaustion (−1.25σ) between price and CVD/OBV flow.',
  },
  {
    id: 'mfi_obv_flow',
    name: 'MFI + OBV Money Flow',
    category: 'classic',
    group: 'volume',
    tagline: 'Smart-Money Flow',
    description: 'Combines Money Flow Index (MFI 14) turns with On-Balance Volume rising trend confirmation.',
  },

  // Grid Bots (3)
  {
    id: 'grid_arithmetic',
    name: 'Arithmetic Grid Bot',
    category: 'grid',
    group: 'grid',
    tagline: 'Equal Dollar Spacing',
    description: 'Places evenly spaced dollar grid levels between lower & upper bounds, harvesting range swings.',
  },
  {
    id: 'grid_geometric',
    name: 'Geometric Grid Bot',
    category: 'grid',
    group: 'grid',
    tagline: 'Equal % Step Spacing',
    description: 'Constant-percentage grid intervals suited for wide crypto volatility and compounding spread.',
  },
  {
    id: 'grid_futures',
    name: 'Futures / Bias Grid Bot',
    category: 'grid',
    group: 'grid',
    tagline: 'Leveraged Directional Grid',
    description: 'Grid trading with Neutral, Long, or Short bias, leverage multiplier, and out-of-range SL protection.',
  },
  {
    id: 'esp_grid',
    name: 'ESP High-Frequency Grid (esp_grid)',
    category: 'grid',
    group: 'grid',
    tagline: '24h High/Low $50 Spacing & Pyramid Strategy',
    description: 'Marks 24h High/Low range with fixed $50 spacing, starts trade at price + $50, min 0.002 BTC lot, 150x Shark Exchange margin, max 25 pyramid levels, 5 pt dip averaging, 100 pt TP or +60 pt net pyramid TP, and +10 pt trailing drop from high.',
  },
];

export interface BacktestConfig {
  strategyId: BacktestStrategyId;
  initialCapital: number;
  positionSizePct: number; // % of equity per base leg (5..100)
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
  // Pyramiding & Averaging (Scale-In) params
  pyramidEnabled?: boolean; // default true
  averageEnabled?: boolean; // default true
  maxEntries?: number; // total max legs per position (1..8, default 4)
  pyramidStepPct?: number; // favorable % move from last pyramid/entry leg to add winner
  pyramidSizeMult?: number; // size multiplier per pyramid leg vs base leg
  averageStepPct?: number; // adverse % move from last avg/entry leg to DCA scale-in
  averageSizeMult?: number; // size multiplier per average leg vs base leg
  moveSlToBreakevenOnPyramid?: boolean; // lock weighted breakeven SL once pyramiding
  // Grid params
  gridCount: number;
  gridLower: number;
  gridUpper: number;
  gridBias: GridFuturesBias;
  gridLeverage: number;
  gridStopLossOutsidePct: number; // e.g. 5% outside lower/upper triggers emergency stop; 0 = none
  // ESP Grid (esp_grid) advanced params
  espSpacingUsd?: number; // $50 fixed spacing
  espLotSize?: number; // min 0.002 BTC
  espLeverage?: number; // 150x Shark Exchange
  espFeeCoverPts?: number; // 40 pts covers fees (40 * 0.002 = $0.08)
  espMaxPyramid?: number; // max 25 legs
  espPyramidStepPts?: number; // +25 pts pyramid step
  espAvgDipPts?: number; // 5 pt dip average step
  espSingleTpPts?: number; // +100 pts individual TP
  espPyramidNetTpPts?: number; // +60 pts net pyramid/avg TP
  espTrailDipPts?: number; // +10 pts dip from extra high
  espMaxRiskPct?: number; // < 1% max available fund risk (default 0.95%)
  espTrailFlatAnchor?: boolean; // trail $50 anchor down on dips while flat
  // Optional broker & leverage overlay
  broker?: BrokerProfile | null;
  symbol?: string;
  leverage?: number;
}

export interface BacktestScaleEvent {
  idx: number;
  t: number;
  price: number;
  kind: 'PYRAMID' | 'AVERAGE';
  qty: number;
}

export interface BacktestTrade {
  id: number;
  side: 'LONG' | 'SHORT' | 'GRID_CYCLE';
  entryIdx: number;
  exitIdx: number;
  entryTime: number;
  exitTime: number;
  entryPrice: number; // Weighted average entry price across all legs
  exitPrice: number;
  qty: number;
  notionalUsd: number;
  grossPnlUsd: number;
  feesUsd: number;
  netPnlUsd: number;
  pnlPct: number;
  reason: string;
  legs?: number;
  pyramids?: number;
  averages?: number;
  scaleEvents?: BacktestScaleEvent[];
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

export interface BacktestScalingPreset {
  id: string;
  name: string;
  hint: string;
  patch: {
    positionSizePct: number;
    stopLossPct: number;
    takeProfitPct: number;
    pyramidEnabled: boolean;
    averageEnabled: boolean;
    maxEntries: number;
    pyramidStepPct: number;
    pyramidSizeMult: number;
    averageStepPct: number;
    averageSizeMult: number;
    moveSlToBreakevenOnPyramid: boolean;
  };
}

export const BACKTEST_SCALING_PRESETS: BacktestScalingPreset[] = [
  {
    id: 'balanced_multileg',
    name: 'Balanced Multi-Leg (Default)',
    hint: '30% base · +1.5% Pyramid (0.75x) & -2.0% Average (1.25x) · BE Lock',
    patch: {
      positionSizePct: 30,
      stopLossPct: 2.5,
      takeProfitPct: 5,
      pyramidEnabled: true,
      averageEnabled: true,
      maxEntries: 4,
      pyramidStepPct: 1.5,
      pyramidSizeMult: 0.75,
      averageStepPct: 2.0,
      averageSizeMult: 1.25,
      moveSlToBreakevenOnPyramid: true,
    },
  },
  {
    id: 'aggressive_pyramid',
    name: 'Aggressive Pyramid Runner',
    hint: '25% base · Scale winners +1.2% (1.0x up to 5 legs) · Trail BE lock · No DCA',
    patch: {
      positionSizePct: 25,
      stopLossPct: 2.0,
      takeProfitPct: 8.5,
      pyramidEnabled: true,
      averageEnabled: false,
      maxEntries: 5,
      pyramidStepPct: 1.2,
      pyramidSizeMult: 1.0,
      averageStepPct: 2.0,
      averageSizeMult: 1.0,
      moveSlToBreakevenOnPyramid: true,
    },
  },
  {
    id: 'dca_recovery',
    name: 'High-Conviction DCA Pullback',
    hint: '20% base · Average pullbacks -1.5% (1.35x up to 5 legs) · Wider 5% SL',
    patch: {
      positionSizePct: 20,
      stopLossPct: 5.0,
      takeProfitPct: 4.5,
      pyramidEnabled: false,
      averageEnabled: true,
      maxEntries: 5,
      pyramidStepPct: 1.5,
      pyramidSizeMult: 0.75,
      averageStepPct: 1.5,
      averageSizeMult: 1.35,
      moveSlToBreakevenOnPyramid: true,
    },
  },
  {
    id: 'single_shot',
    name: 'Strict Single-Entry',
    hint: '50% base leg · No pyramiding or averaging · Fixed 2% SL / 4% TP',
    patch: {
      positionSizePct: 50,
      stopLossPct: 2.0,
      takeProfitPct: 4.0,
      pyramidEnabled: false,
      averageEnabled: false,
      maxEntries: 1,
      pyramidStepPct: 1.5,
      pyramidSizeMult: 0.75,
      averageStepPct: 2.0,
      averageSizeMult: 1.25,
      moveSlToBreakevenOnPyramid: false,
    },
  },
];

export const LAST_BACKTEST_STORAGE_KEY = 'trackerdesk-last-backtest-v1';

export interface LastBacktestSnapshot {
  symbol: string;
  tf: string;
  strategyId: BacktestStrategyId;
  strategyName: string;
  initialCapital: number;
  winRatePct: number;
  rewardToRisk: number;
  totalTrades: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  sharpeApprox: number;
  updatedAt: number;
}

export interface SideBreakdownStats {
  trades: number;
  wins: number;
  winRatePct: number;
  netPnlUsd: number;
}

export interface LatestBacktestSignal {
  side: 'LONG' | 'SHORT' | 'FLAT';
  barIdx: number;
  time: number;
  price: number;
  reason: string;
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
  sortinoApprox: number;
  calmarApprox: number;
  totalTrades: number;
  wins: number;
  losses: number;
  avgWinUsd: number;
  avgLossUsd: number;
  rewardToRisk: number;
  expectancyUsd: number;
  totalFeesUsd: number;
  avgHoldBars: number;
  exposurePct: number;
  maxConsecWins: number;
  maxConsecLosses: number;
  longStats: SideBreakdownStats;
  shortStats: SideBreakdownStats;
  latestSignal: LatestBacktestSignal | null;
  pyramidAddsTotal?: number;
  averageAddsTotal?: number;
  avgLegsPerTrade?: number;
  maxLegsUsed?: number;
  realizedGridProfitUsd?: number;
  unrealizedPnlUsd?: number;
  gridLevels?: GridLevelInfo[];
  gridStepDesc?: string;
  stoppedOutByBoundary?: boolean;
  trades: BacktestTrade[];
  equityCurve: BacktestEquityPoint[];
}

export function isGridStrategy(id: BacktestStrategyId): boolean {
  return id === 'grid_arithmetic' || id === 'grid_geometric' || id === 'grid_futures' || id === 'esp_grid';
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

function estimateBarsPerYear(equityCurve: BacktestEquityPoint[]): number {
  const deltas: number[] = [];
  const stepLimit = Math.min(equityCurve.length, 48);
  for (let i = 1; i < stepLimit; i++) {
    const dt = equityCurve[i].t - equityCurve[i - 1].t;
    if (Number.isFinite(dt) && dt > 0) deltas.push(dt);
  }
  if (!deltas.length) return 252;
  deltas.sort((a, b) => a - b);
  const medMs = deltas[Math.floor(deltas.length / 2)];
  const MS_PER_YEAR = 365.25 * 86_400_000;
  // Daily or higher candles follow ~252 market sessions/yr (or ~365 for 24/7, conservative 252 baseline); intraday scales by true bars/yr
  if (medMs >= 20 * 3_600_000) {
    return Math.min(365, Math.max(52, Math.round(MS_PER_YEAR / medMs) >= 340 ? 252 : Math.round(MS_PER_YEAR / medMs)));
  }
  return Math.min(105_192, Math.max(252, Math.round(MS_PER_YEAR / medMs)));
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
  const rewardToRisk =
    avgLossUsd < 0 ? Math.max(0.1, Math.min(20, avgWinUsd / Math.abs(avgLossUsd))) : avgWinUsd > 0 ? 2.5 : 1;
  const netProfitUsd = finalEquity - initialCapital;
  const netReturnPct = initialCapital > 0 ? (netProfitUsd / initialCapital) * 100 : 0;
  const expectancyUsd = totalTrades > 0 ? trades.reduce((a, t) => a + t.netPnlUsd, 0) / totalTrades : 0;

  const rets: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    const prev = equityCurve[i - 1].equity;
    if (prev > 0) rets.push((equityCurve[i].equity - prev) / prev);
  }
  let sharpeApprox = 0;
  let sortinoApprox = 0;
  if (rets.length >= 5) {
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / rets.length;
    const sd = Math.sqrt(variance);
    const barsPerYear = estimateBarsPerYear(equityCurve);
    const annScale = Math.sqrt(barsPerYear);
    const rawSharpe = sd > 1e-12 ? (mean / sd) * annScale : 0;
    sharpeApprox = Math.max(-15, Math.min(20, rawSharpe));
    const downVariance = rets.reduce((a, b) => a + (b < 0 ? b * b : 0), 0) / rets.length;
    const downSd = Math.sqrt(downVariance);
    const rawSortino = downSd > 1e-12 ? (mean / downSd) * annScale : mean > 0 ? 9.99 : 0;
    sortinoApprox = Math.max(-15, Math.min(25, rawSortino));
  }
  const calmarApprox =
    maxDrawdownPct > 0.05 ? netReturnPct / maxDrawdownPct : netReturnPct > 0 ? 9.99 : 0;

  let maxConsecWins = 0;
  let maxConsecLosses = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let totalHoldBars = 0;

  let longTrades = 0;
  let longWins = 0;
  let longPnl = 0;
  let shortTrades = 0;
  let shortWins = 0;
  let shortPnl = 0;

  for (const t of trades) {
    totalHoldBars += Math.max(1, t.exitIdx - t.entryIdx);
    if (t.netPnlUsd > 0) {
      curWinStreak++;
      curLossStreak = 0;
      if (curWinStreak > maxConsecWins) maxConsecWins = curWinStreak;
    } else {
      curLossStreak++;
      curWinStreak = 0;
      if (curLossStreak > maxConsecLosses) maxConsecLosses = curLossStreak;
    }

    if (t.side === 'SHORT') {
      shortTrades++;
      if (t.netPnlUsd > 0) shortWins++;
      shortPnl += t.netPnlUsd;
    } else {
      longTrades++;
      if (t.netPnlUsd > 0) longWins++;
      longPnl += t.netPnlUsd;
    }
  }

  const avgHoldBars = totalTrades > 0 ? totalHoldBars / totalTrades : 0;
  const longStats: SideBreakdownStats = {
    trades: longTrades,
    wins: longWins,
    winRatePct: longTrades > 0 ? (longWins / longTrades) * 100 : 0,
    netPnlUsd: longPnl,
  };
  const shortStats: SideBreakdownStats = {
    trades: shortTrades,
    wins: shortWins,
    winRatePct: shortTrades > 0 ? (shortWins / shortTrades) * 100 : 0,
    netPnlUsd: shortPnl,
  };

  const pyramidAddsTotal = trades.reduce((a, t) => a + (t.pyramids || 0), 0);
  const averageAddsTotal = trades.reduce((a, t) => a + (t.averages || 0), 0);
  const totalLegs = trades.reduce((a, t) => a + (t.legs || 1), 0);
  const avgLegsPerTrade = totalTrades > 0 ? totalLegs / totalTrades : 1;
  const maxLegsUsed = trades.reduce((m, t) => Math.max(m, t.legs || 1), 0);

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
    sortinoApprox,
    calmarApprox,
    totalTrades,
    wins: winsArr.length,
    losses: lossArr.length,
    avgWinUsd,
    avgLossUsd,
    rewardToRisk,
    expectancyUsd,
    totalFeesUsd,
    avgHoldBars,
    exposurePct: extra?.exposurePct ?? 0,
    maxConsecWins,
    maxConsecLosses,
    longStats,
    shortStats,
    latestSignal: extra?.latestSignal ?? null,
    pyramidAddsTotal,
    averageAddsTotal,
    avgLegsPerTrade,
    maxLegsUsed,
    trades,
    equityCurve,
    ...extra,
  };
}

interface BacktestSeriesCache {
  closes: number[];
  emaCache: Map<number, number[]>;
  atr14?: number[];
  rsiCache: Map<number, number[]>;
  bbCache: Map<string, ReturnType<typeof boll>>;
  stCache: Map<string, (1 | -1)[]>;
  stochRsiCache: Map<number, { k: number[]; d: number[] }>;
  macd?: { line: number[]; sig: number[] };
  ind?: ReturnType<typeof indicators> | null;
  pInd?: ReturnType<typeof priceIndicators> | null;
}

const BACKTEST_SERIES_WEAK_CACHE = new WeakMap<Candle[], BacktestSeriesCache>();

function getBacktestSeriesCache(candles: Candle[]): BacktestSeriesCache {
  let entry = BACKTEST_SERIES_WEAK_CACHE.get(candles);
  if (!entry) {
    entry = {
      closes: candles.map((c) => c.c),
      emaCache: new Map(),
      rsiCache: new Map(),
      bbCache: new Map(),
      stCache: new Map(),
      stochRsiCache: new Map(),
    };
    BACKTEST_SERIES_WEAK_CACHE.set(candles, entry);
  }
  return entry;
}

function getCachedEma(candles: Candle[], cache: BacktestSeriesCache, period: number): number[] {
  const p = Math.max(2, Math.floor(period));
  let res = cache.emaCache.get(p);
  if (!res) {
    res = emaArr(cache.closes, p);
    cache.emaCache.set(p, res);
  }
  return res;
}

function getCachedAtr14(candles: Candle[], cache: BacktestSeriesCache): number[] {
  if (!cache.atr14) cache.atr14 = atrArr(candles, 14);
  return cache.atr14;
}

function getCachedRsi(candles: Candle[], cache: BacktestSeriesCache, period: number): number[] {
  const p = Math.max(2, Math.floor(period));
  let res = cache.rsiCache.get(p);
  if (!res) {
    res = rsiArr(candles, p);
    cache.rsiCache.set(p, res);
  }
  return res;
}

function getCachedBands(candles: Candle[], cache: BacktestSeriesCache, period: number, stdDev: number) {
  const p = Math.max(5, Math.floor(period));
  const d = Math.max(0.5, stdDev);
  const key = `${p}|${d}`;
  let res = cache.bbCache.get(key);
  if (!res) {
    res = boll(candles, p, d);
    cache.bbCache.set(key, res);
  }
  return res;
}

function getCachedSupertrend(candles: Candle[], cache: BacktestSeriesCache, period: number, mult: number) {
  const p = Math.max(3, Math.floor(period));
  const m = Math.max(0.5, mult);
  const key = `${p}|${m}`;
  let res = cache.stCache.get(key);
  if (!res) {
    res = computeSupertrendSeries(candles, p, m);
    cache.stCache.set(key, res);
  }
  return res;
}

function getCachedMacd(candles: Candle[], cache: BacktestSeriesCache) {
  if (!cache.macd) {
    const f = getCachedEma(candles, cache, 12);
    const s = getCachedEma(candles, cache, 26);
    const line = cache.closes.map((_, i) => f[i] - s[i]);
    const sig = emaArr(line, 9);
    cache.macd = { line, sig };
  }
  return cache.macd;
}

function getCachedStochRsi(candles: Candle[], cache: BacktestSeriesCache, period: number) {
  const p = Math.max(5, Math.floor(period));
  let res = cache.stochRsiCache.get(p);
  if (!res) {
    res = computeStochRsi(candles, p);
    cache.stochRsiCache.set(p, res);
  }
  return res;
}

function getCachedInd(candles: Candle[], cache: BacktestSeriesCache) {
  if (cache.ind === undefined) {
    const atr = getCachedAtr14(candles, cache);
    const rsi = getCachedRsi(candles, cache, 14);
    cache.ind = indicators(candles, { atr, rsi });
  }
  return cache.ind;
}

function getCachedPriceInd(candles: Candle[], cache: BacktestSeriesCache) {
  if (cache.pInd === undefined) {
    const atr = getCachedAtr14(candles, cache);
    const e20 = getCachedEma(candles, cache, 20);
    cache.pInd = priceIndicators(candles, { atr, e20 });
  }
  return cache.pInd;
}

function runClassicBacktest(candles: Candle[], config: BacktestConfig): BacktestResult {
  const n = candles.length;
  const cache = getBacktestSeriesCache(candles);
  const closes = cache.closes;
  const initialCapital = Math.max(10, config.initialCapital || 10000);
  const sizeFrac = Math.min(1, Math.max(0.05, (config.positionSizePct || 30) / 100));
  const firstClose = closes[0] || 1;
  const feeRate = resolveEffectiveSideFeeRate(config, closes[n - 1] || firstClose);
  const effectiveLeverage = Math.max(
    1,
    Math.min(25, config.leverage ?? (config.gridLeverage > 1 ? config.gridLeverage : 1))
  );

  // Pyramiding & Averaging settings (ON by default when omitted)
  const pyramidEnabled = config.pyramidEnabled !== false;
  const averageEnabled = config.averageEnabled !== false;
  const maxEntries = Math.max(1, Math.min(8, Math.floor(config.maxEntries ?? 4)));
  const pyramidStepPct = Math.max(0.25, config.pyramidStepPct ?? 1.5);
  const pyramidSizeMult = Math.max(0.2, Math.min(3, config.pyramidSizeMult ?? 0.75));
  const averageStepPct = Math.max(0.25, config.averageStepPct ?? 2.0);
  const averageSizeMult = Math.max(0.2, Math.min(3, config.averageSizeMult ?? 1.25));
  const moveSlToBreakevenOnPyramid = config.moveSlToBreakevenOnPyramid !== false;

  // Lazy per-strategy indicators backed by WeakMap series cache (zero redundant recomputation)
  const sid = config.strategyId;
  const fastEma = sid === 'ema_cross' ? getCachedEma(candles, cache, config.fastPeriod) : [];
  const slowEma = sid === 'ema_cross' ? getCachedEma(candles, cache, config.slowPeriod) : [];
  const ema8 = sid === 'ema_ribbon' ? getCachedEma(candles, cache, 8) : [];
  const ema200 = config.useTrendFilter ? getCachedEma(candles, cache, 200) : [];
  const rsi = sid === 'rsi_reversion' ? getCachedRsi(candles, cache, config.rsiPeriod) : [];
  const bands =
    sid === 'bb_reversion'
      ? getCachedBands(candles, cache, config.bbPeriod, config.bbStdDev)
      : { mid: [] as (number | null)[], up: [] as (number | null)[], lo: [] as (number | null)[] };
  const stDirs = sid === 'supertrend' ? getCachedSupertrend(candles, cache, config.stPeriod, config.stMult) : [];
  const macdPair = sid === 'macd_cross' ? getCachedMacd(candles, cache) : null;
  const macdLine = macdPair ? macdPair.line : [];
  const macdSig = macdPair ? macdPair.sig : [];
  const stochRsi = sid === 'stoch_rsi' ? getCachedStochRsi(candles, cache, config.rsiPeriod) : { k: [], d: [] };

  const needFullInd =
    sid === 'adx_di_trend' ||
    sid === 'bb_squeeze' ||
    sid === 'zscore_reversion' ||
    sid === 'cci_reversion' ||
    sid === 'vwap_reclaim' ||
    sid === 'pv_divergence' ||
    sid === 'mfi_obv_flow';
  const needPriceInd =
    sid === 'ema_ribbon' ||
    sid === 'hma_trend' ||
    sid === 'kama_adaptive' ||
    sid === 'ichimoku_tk' ||
    sid === 'chandelier_trend' ||
    sid === 'psar_trend' ||
    sid === 'vwap_reclaim';

  const ind = needFullInd ? getCachedInd(candles, cache) : null;
  const pInd = needPriceInd ? getCachedPriceInd(candles, cache) : null;

  const donEntry = Math.max(3, config.donchianEntry);
  const donExit = Math.max(2, config.donchianExit);

  let equity = initialCapital;
  let totalFeesUsd = 0;
  let tradeId = 1;
  let barsInMarket = 0;
  let lastSignalEvent: LatestBacktestSignal | null = null;
  const trades: BacktestTrade[] = [];
  const equityCurve: BacktestEquityPoint[] = [];

  interface OpenPos {
    side: 'LONG' | 'SHORT';
    entryIdx: number;
    entryTime: number;
    entryPrice: number; // Weighted avg entry
    qty: number;
    totalCostUsd: number;
    baseAllocUsd: number;
    entryFee: number;
    slPrice: number | null;
    tpPrice: number | null;
    legCount: number;
    pyramidCount: number;
    averageCount: number;
    lastPyramidPrice: number;
    lastAveragePrice: number;
    scaleEvents: BacktestScaleEvent[];
  }
  let pos: OpenPos | null = null;

  const warmup = Math.max(
    18,
    sid === 'ema_cross'
      ? config.slowPeriod + 1
      : sid === 'donchian_breakout'
        ? donEntry + 1
        : sid === 'bb_reversion'
          ? config.bbPeriod + 1
          : sid === 'ichimoku_tk' || sid === 'ema_ribbon'
            ? 55
            : 30
  );

  const slPct = Math.max(0, config.stopLossPct) / 100;
  const tpPct = Math.max(0, config.takeProfitPct) / 100;

  const recomputeStops = (p: OpenPos) => {
    let nextSl: number | null =
      slPct > 0
        ? p.side === 'LONG'
          ? p.entryPrice * (1 - slPct)
          : p.entryPrice * (1 + slPct)
        : null;

    if (moveSlToBreakevenOnPyramid && p.pyramidCount > 0) {
      const beSl = p.side === 'LONG' ? p.entryPrice * 1.0005 : p.entryPrice * 0.9995;
      if (p.side === 'LONG') {
        nextSl = nextSl != null ? Math.max(nextSl, beSl) : beSl;
      } else {
        nextSl = nextSl != null ? Math.min(nextSl, beSl) : beSl;
      }
    }

    p.slPrice = nextSl;
    p.tpPrice =
      tpPct > 0
        ? p.side === 'LONG'
          ? p.entryPrice * (1 + tpPct)
          : p.entryPrice * (1 - tpPct)
        : null;
  };

  const closePos = (p: OpenPos, exitIdx: number, exitPrice: number, reason: string) => {
    const exitNotional = p.qty * exitPrice;
    const exitFee = exitNotional * feeRate;
    const rawDiff = p.side === 'LONG' ? exitPrice - p.entryPrice : p.entryPrice - exitPrice;
    const grossPnlUsd = rawDiff * p.qty;
    const feesUsd = p.entryFee + exitFee;
    const netPnlUsd = grossPnlUsd - feesUsd;
    const entryNotional = p.totalCostUsd;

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
      legs: p.legCount,
      pyramids: p.pyramidCount,
      averages: p.averageCount,
      scaleEvents: p.scaleEvents,
    });
  };

  const tryAverageScale = (p: OpenPos, bar: Candle, barIdx: number): boolean => {
    if (!averageEnabled || p.legCount >= maxEntries || barIdx >= n - 1) return false;
    const avgTrig =
      p.side === 'LONG'
        ? p.lastAveragePrice * (1 - averageStepPct / 100)
        : p.lastAveragePrice * (1 + averageStepPct / 100);
    const insideSl =
      p.side === 'LONG'
        ? p.slPrice === null || avgTrig > p.slPrice
        : p.slPrice === null || avgTrig < p.slPrice;
    const hitAvg = p.side === 'LONG' ? bar.l <= avgTrig : bar.h >= avgTrig;
    if (!insideSl || !hitAvg) return false;

    const availUsd = Math.max(0, equity * effectiveLeverage - p.totalCostUsd);
    const desiredUsd = p.baseAllocUsd * Math.pow(averageSizeMult, p.averageCount + 1);
    const addUsd = Math.min(availUsd, desiredUsd);
    if (addUsd < Math.max(10, equity * 0.02)) return false;

    const fillPx =
      p.side === 'LONG'
        ? Math.max(bar.l, Math.min(bar.o, avgTrig))
        : Math.min(bar.h, Math.max(bar.o, avgTrig));
    const addQty = addUsd / fillPx;
    const addFee = addUsd * feeRate;
    p.qty += addQty;
    p.totalCostUsd += addUsd;
    p.entryPrice = p.totalCostUsd / p.qty;
    p.entryFee += addFee;
    p.legCount++;
    p.averageCount++;
    p.lastAveragePrice = fillPx;
    p.scaleEvents.push({
      idx: barIdx,
      t: bar.t,
      price: fillPx,
      kind: 'AVERAGE',
      qty: addQty,
    });
    recomputeStops(p);
    return true;
  };

  const tryPyramidScale = (p: OpenPos, bar: Candle, barIdx: number): boolean => {
    if (!pyramidEnabled || p.legCount >= maxEntries || barIdx >= n - 1) return false;
    const pyrTrig =
      p.side === 'LONG'
        ? p.lastPyramidPrice * (1 + pyramidStepPct / 100)
        : p.lastPyramidPrice * (1 - pyramidStepPct / 100);
    const hitPyr = p.side === 'LONG' ? bar.h >= pyrTrig : bar.l <= pyrTrig;
    if (!hitPyr) return false;

    const availUsd = Math.max(0, equity * effectiveLeverage - p.totalCostUsd);
    const desiredUsd = p.baseAllocUsd * Math.pow(pyramidSizeMult, p.pyramidCount + 1);
    const addUsd = Math.min(availUsd, desiredUsd);
    if (addUsd < Math.max(10, equity * 0.02)) return false;

    const fillPx =
      p.side === 'LONG'
        ? Math.min(bar.h, Math.max(bar.o, pyrTrig))
        : Math.max(bar.l, Math.min(bar.o, pyrTrig));
    const addQty = addUsd / fillPx;
    const addFee = addUsd * feeRate;
    p.qty += addQty;
    p.totalCostUsd += addUsd;
    p.entryPrice = p.totalCostUsd / p.qty;
    p.entryFee += addFee;
    p.legCount++;
    p.pyramidCount++;
    p.lastPyramidPrice = fillPx;
    p.scaleEvents.push({
      idx: barIdx,
      t: bar.t,
      price: fillPx,
      kind: 'PYRAMID',
      qty: addQty,
    });
    recomputeStops(p);
    return true;
  };

  for (let i = 0; i < n; i++) {
    const bar = candles[i];

    // 1. Intrabar OHLC path execution:
    // Bullish bar (c >= o): O -> L -> H -> C ; Bearish bar (c < o): O -> H -> L -> C
    // Also prevents both averaging and pyramiding on the same candle, and prevents post-DCA immediate TP on same candle bounce unless legitimately crossed after open.
    if (pos) {
      let exited = false;
      let scaledThisBar = false;
      const bullishBar = bar.c >= bar.o;

      const checkSlHit = (p: OpenPos) => {
        if (p.side === 'LONG' ? p.slPrice !== null && bar.l <= p.slPrice : p.slPrice !== null && bar.h >= p.slPrice) {
          closePos(
            p,
            i,
            p.slPrice!,
            p.pyramidCount > 0 && moveSlToBreakevenOnPyramid ? 'BE / Trail Stop' : 'Stop Loss'
          );
          pos = null;
          exited = true;
          return true;
        }
        return false;
      };

      const checkTpHit = (p: OpenPos) => {
        if (p.side === 'LONG' ? p.tpPrice !== null && bar.h >= p.tpPrice : p.tpPrice !== null && bar.l <= p.tpPrice) {
          closePos(p, i, p.tpPrice!, 'Take Profit');
          pos = null;
          exited = true;
          return true;
        }
        return false;
      };

      if (pos.side === 'LONG') {
        if (bullishBar) {
          // O -> L -> H -> C: Adverse leg (DCA then SL) before Favorable leg (TP or Pyramid)
          scaledThisBar = tryAverageScale(pos, bar, i);
          if (!checkSlHit(pos)) {
            if (!scaledThisBar && !checkTpHit(pos)) {
              tryPyramidScale(pos, bar, i);
            }
          }
        } else {
          // O -> H -> L -> C: Favorable leg (TP before adverse SL/DCA)
          if (!checkTpHit(pos)) {
            scaledThisBar = tryPyramidScale(pos, bar, i);
            if (!scaledThisBar) {
              tryAverageScale(pos, bar, i);
            }
            checkSlHit(pos);
          }
        }
      } else {
        // SHORT position
        if (bullishBar) {
          // O -> L -> H -> C: Favorable leg down first (TP before adverse SL/DCA up)
          if (!checkTpHit(pos)) {
            scaledThisBar = tryPyramidScale(pos, bar, i);
            if (!scaledThisBar) {
              tryAverageScale(pos, bar, i);
            }
            checkSlHit(pos);
          }
        } else {
          // O -> H -> L -> C: Adverse leg up first (DCA then SL) before Favorable leg down
          scaledThisBar = tryAverageScale(pos, bar, i);
          if (!checkSlHit(pos)) {
            if (!scaledThisBar && !checkTpHit(pos)) {
              tryPyramidScale(pos, bar, i);
            }
          }
        }
      }

      // Strategy-specific close-of-bar exit (mid-band TP, Donchian trail, Z-Score 0σ target)
      if (!exited && pos && i >= warmup) {
        if (sid === 'bb_reversion' && bands.mid[i] != null) {
          const mid = bands.mid[i]!;
          if ((pos.side === 'LONG' && bar.c >= mid) || (pos.side === 'SHORT' && bar.c <= mid)) {
            closePos(pos, i, bar.c, 'Mid-Band Target');
            pos = null;
            exited = true;
          }
        } else if (sid === 'zscore_reversion' && ind) {
          const z = ind.zscore[i];
          if ((pos.side === 'LONG' && z >= 0) || (pos.side === 'SHORT' && z <= 0)) {
            closePos(pos, i, bar.c, 'Z-Score Mean (0σ)');
            pos = null;
            exited = true;
          }
        } else if (sid === 'donchian_breakout') {
          let exitHi = -Infinity;
          let exitLo = Infinity;
          for (let j = Math.max(0, i - donExit); j < i; j++) {
            if (candles[j].h > exitHi) exitHi = candles[j].h;
            if (candles[j].l < exitLo) exitLo = candles[j].l;
          }
          if ((pos.side === 'LONG' && bar.c < exitLo) || (pos.side === 'SHORT' && bar.c > exitHi)) {
            closePos(pos, i, bar.c, 'Channel Trail Exit');
            pos = null;
            exited = true;
          }
        }
      }
    }

    // 3. Evaluate entry signals across all 20 classic/quant strategies
    let signal: 1 | -1 | 0 = 0;
    if (i >= warmup) {
      switch (config.strategyId) {
        case 'ema_cross': {
          const prevDiff = fastEma[i - 1] - slowEma[i - 1];
          const curDiff = fastEma[i] - slowEma[i];
          if (prevDiff <= 0 && curDiff > 0) signal = 1;
          else if (prevDiff >= 0 && curDiff < 0) signal = -1;
          break;
        }
        case 'ema_ribbon': {
          if (pInd) {
            const bullNow = ema8[i] > pInd.ema21[i] && pInd.ema21[i] > pInd.ema55[i];
            const bullPrev = ema8[i - 1] > pInd.ema21[i - 1] && pInd.ema21[i - 1] > pInd.ema55[i - 1];
            const bearNow = ema8[i] < pInd.ema21[i] && pInd.ema21[i] < pInd.ema55[i];
            const bearPrev = ema8[i - 1] < pInd.ema21[i - 1] && pInd.ema21[i - 1] < pInd.ema55[i - 1];
            if (bullNow && !bullPrev) signal = 1;
            else if (bearNow && !bearPrev) signal = -1;
          }
          break;
        }
        case 'hma_trend': {
          if (pInd && i >= 2) {
            const slopeNow = pInd.hma20[i] - pInd.hma20[i - 1];
            const slopePrev = pInd.hma20[i - 1] - pInd.hma20[i - 2];
            if (slopePrev <= 0 && slopeNow > 0 && bar.c > pInd.hma20[i]) signal = 1;
            else if (slopePrev >= 0 && slopeNow < 0 && bar.c < pInd.hma20[i]) signal = -1;
          }
          break;
        }
        case 'kama_adaptive': {
          if (pInd && i >= 2) {
            if (candles[i - 1].c <= pInd.kama20[i - 1] && bar.c > pInd.kama20[i]) signal = 1;
            else if (candles[i - 1].c >= pInd.kama20[i - 1] && bar.c < pInd.kama20[i]) signal = -1;
          }
          break;
        }
        case 'supertrend': {
          if (stDirs[i - 1] === -1 && stDirs[i] === 1) signal = 1;
          else if (stDirs[i - 1] === 1 && stDirs[i] === -1) signal = -1;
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
        case 'adx_di_trend': {
          if (ind) {
            const prev = ind.pdi[i - 1] - ind.mdi[i - 1];
            const cur = ind.pdi[i] - ind.mdi[i];
            if (ind.adx[i] >= 20) {
              if (prev <= 0 && cur > 0) signal = 1;
              else if (prev >= 0 && cur < 0) signal = -1;
            }
          }
          break;
        }
        case 'ichimoku_tk': {
          if (pInd) {
            const cloudTop = Math.max(pInd.spanA[i], pInd.spanB[i]);
            const cloudBot = Math.min(pInd.spanA[i], pInd.spanB[i]);
            const prevTk = pInd.tenkan[i - 1] - pInd.kijun[i - 1];
            const curTk = pInd.tenkan[i] - pInd.kijun[i];
            if (prevTk <= 0 && curTk > 0 && bar.c > cloudTop) signal = 1;
            else if (prevTk >= 0 && curTk < 0 && bar.c < cloudBot) signal = -1;
          }
          break;
        }
        case 'chandelier_trend': {
          if (pInd) {
            if (pInd.chandelierDir[i - 1] === -1 && pInd.chandelierDir[i] === 1) signal = 1;
            else if (pInd.chandelierDir[i - 1] === 1 && pInd.chandelierDir[i] === -1) signal = -1;
          }
          break;
        }
        case 'psar_trend': {
          if (pInd) {
            if (pInd.psarDir[i - 1] === -1 && pInd.psarDir[i] === 1) signal = 1;
            else if (pInd.psarDir[i - 1] === 1 && pInd.psarDir[i] === -1) signal = -1;
          }
          break;
        }
        case 'rsi_reversion': {
          if (rsi[i - 1] < config.rsiOversold && rsi[i] >= config.rsiOversold) signal = 1;
          else if (rsi[i - 1] > config.rsiOverbought && rsi[i] <= config.rsiOverbought) signal = -1;
          break;
        }
        case 'stoch_rsi': {
          const prev = stochRsi.k[i - 1] - stochRsi.d[i - 1];
          const cur = stochRsi.k[i] - stochRsi.d[i];
          if (prev <= 0 && cur > 0 && stochRsi.k[i] < 35) signal = 1;
          else if (prev >= 0 && cur < 0 && stochRsi.k[i] > 65) signal = -1;
          break;
        }
        case 'macd_cross': {
          const prev = macdLine[i - 1] - macdSig[i - 1];
          const cur = macdLine[i] - macdSig[i];
          if (prev <= 0 && cur > 0) signal = 1;
          else if (prev >= 0 && cur < 0) signal = -1;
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
        case 'bb_squeeze': {
          if (ind) {
            const released = ind.sqzOn[i - 1] && !ind.sqzOn[i];
            const momFlipBull = ind.sqzVal[i] > 0 && ind.sqzVal[i - 1] <= 0 && !ind.sqzOn[i];
            const momFlipBear = ind.sqzVal[i] < 0 && ind.sqzVal[i - 1] >= 0 && !ind.sqzOn[i];
            if ((released && ind.sqzVal[i] > 0) || momFlipBull) signal = 1;
            else if ((released && ind.sqzVal[i] < 0) || momFlipBear) signal = -1;
          }
          break;
        }
        case 'zscore_reversion': {
          if (ind) {
            if (ind.zscore[i - 1] < -2.0 && ind.zscore[i] >= -2.0) signal = 1;
            else if (ind.zscore[i - 1] > 2.0 && ind.zscore[i] <= 2.0) signal = -1;
          }
          break;
        }
        case 'cci_reversion': {
          if (ind) {
            if (ind.cci[i - 1] < -100 && ind.cci[i] >= -100) signal = 1;
            else if (ind.cci[i - 1] > 100 && ind.cci[i] <= 100) signal = -1;
          }
          break;
        }
        case 'vwap_reclaim': {
          if (pInd && ind) {
            const v = pInd.vwap[i];
            const pv = pInd.vwap[i - 1];
            const rvolOk = ind.rvol[i] >= 1.25;
            if (candles[i - 1].c <= pv && bar.c > v && rvolOk) signal = 1;
            else if (candles[i - 1].c >= pv && bar.c < v && rvolOk) signal = -1;
          }
          break;
        }
        case 'pv_divergence': {
          if (ind) {
            if (ind.pvDivScore[i - 1] < 1.25 && ind.pvDivScore[i] >= 1.25) signal = 1;
            else if (ind.pvDivScore[i - 1] > -1.25 && ind.pvDivScore[i] <= -1.25) signal = -1;
          }
          break;
        }
        case 'mfi_obv_flow': {
          if (ind) {
            const obvRising = i >= 5 && ind.obv[i] > ind.obv[i - 5];
            const obvFalling = i >= 5 && ind.obv[i] < ind.obv[i - 5];
            if (ind.mfi[i - 1] < 30 && ind.mfi[i] >= 30 && obvRising) signal = 1;
            else if (ind.mfi[i - 1] > 70 && ind.mfi[i] <= 70 && obvFalling) signal = -1;
          }
          break;
        }
      }

      if (config.useTrendFilter && i >= 200) {
        if (signal === 1 && bar.c < ema200[i]) signal = 0;
        if (signal === -1 && bar.c > ema200[i]) signal = 0;
      }
    }

    // 4. Reverse, Pyramid-on-Signal (optional same-side repeat signal), or Open New Position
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
        pos = {
          side: wantSide,
          entryIdx: i,
          entryTime: bar.t,
          entryPrice: bar.c,
          qty,
          totalCostUsd: allocUsd,
          baseAllocUsd: allocUsd,
          entryFee,
          slPrice: slPct > 0 ? (wantSide === 'LONG' ? bar.c * (1 - slPct) : bar.c * (1 + slPct)) : null,
          tpPrice: tpPct > 0 ? (wantSide === 'LONG' ? bar.c * (1 + tpPct) : bar.c * (1 - tpPct)) : null,
          legCount: 1,
          pyramidCount: 0,
          averageCount: 0,
          lastPyramidPrice: bar.c,
          lastAveragePrice: bar.c,
          scaleEvents: [],
        };
      }
    }

    if (signal !== 0) {
      lastSignalEvent = {
        side: signal === 1 ? 'LONG' : 'SHORT',
        barIdx: i,
        time: bar.t,
        price: bar.c,
        reason: `${BACKTEST_STRATEGIES.find((s) => s.id === config.strategyId)?.name || config.strategyId} signal`,
      };
    }

    // Mark-to-market equity curve
    let mtm = equity;
    if (pos) {
      barsInMarket++;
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
    totalFeesUsd,
    {
      exposurePct: n > 0 ? (barsInMarket / n) * 100 : 0,
      latestSignal:
        lastSignalEvent || {
          side: 'FLAT',
          barIdx: n - 1,
          time: candles[n - 1].t,
          price: closes[n - 1],
          reason: 'No entry trigger in lookback window',
        },
    }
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

  interface GridLot {
    levelIdx: number;
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    qty: number;
    entryFee: number;
    side: 'LONG' | 'SHORT';
  }

  const activeLots = new Map<number, GridLot>();
  let realizedPnlUsd = 0;
  let totalFeesUsd = 0;
  let barsInMarket = 0;
  let tradeId = 1;
  const trades: BacktestTrade[] = [];
  const equityCurve: BacktestEquityPoint[] = [];

  const isShortBias = config.strategyId === 'grid_futures' && config.gridBias === 'short';
  const isLongBias = config.strategyId === 'grid_futures' && config.gridBias === 'long';
  const slPad = Math.max(0, config.gridStopLossOutsidePct || 0) / 100;
  const stopLower = slPad > 0 ? lower * (1 - slPad) : null;
  const stopUpper = slPad > 0 ? upper * (1 + slPad) : null;
  let stoppedOutByBoundary = false;

  const p0 = candles[0].c;
  for (let idx = 0; idx < gridCount; idx++) {
    if (!isShortBias) {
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
      const waypoints =
        bar.c >= bar.o ? [bar.o, bar.l, bar.h, bar.c] : [bar.o, bar.h, bar.l, bar.c];

      for (const wp of waypoints) {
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

    if (activeLots.size > 0) barsInMarket++;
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
      exposurePct: n > 0 ? (barsInMarket / n) * 100 : 0,
      latestSignal: {
        side: isShortBias ? 'SHORT' : 'LONG',
        barIdx: n - 1,
        time: candles[n - 1].t,
        price: lastClose,
        reason: `${config.gridCount}-level ${config.gridBias.toUpperCase()} grid active`,
      },
      realizedGridProfitUsd: realizedPnlUsd,
      unrealizedPnlUsd: finalUnrealized,
      gridLevels,
      gridStepDesc: stepDesc,
      stoppedOutByBoundary,
    }
  );
}

function runEspGridBacktest(candles: Candle[], config: BacktestConfig): BacktestResult {
  const n = candles.length;
  const initialCapital = Math.max(10, config.initialCapital || 10000);
  const leverage = Math.max(1, config.espLeverage ?? 150); // Shark Exchange 150x margin
  const minLot = Math.max(0.002, config.espLotSize ?? 0.002); // Always trade min 0.002 BTC lot
  const fixedSpacing = Math.max(1, config.espSpacingUsd ?? 50); // $50 fixed spacing
  const feeCoverPts = Math.max(0, config.espFeeCoverPts ?? 40); // 40 * 0.002 = $0.08 fee cover
  const maxPyramid = Math.min(50, Math.max(1, Math.floor(config.espMaxPyramid ?? 25))); // max 25 pyramid/scale legs
  const pyramidStepPts = Math.max(1, config.espPyramidStepPts ?? 25); // +25 pt pyramid step
  const avgDipPts = Math.max(1, config.espAvgDipPts ?? 5); // 5 pt dip averaging
  const singleTpPts = Math.max(5, config.espSingleTpPts ?? 100); // 100 pt gap from opening
  const pyramidNetTpPts = Math.max(5, config.espPyramidNetTpPts ?? 60); // +60 net gap in pyramid/avg
  const trailDipPts = Math.max(1, config.espTrailDipPts ?? 10); // +10 dip from extra high
  const maxRiskPct = Math.min(0.99, Math.max(0.1, config.espMaxRiskPct ?? 0.95)); // Strictly < 1% of available fund
  const trailFlatAnchor = config.espTrailFlatAnchor !== false;

  // Mark 24h High / Low range using timestamps (last 24h window) with fallback to 24 bars
  const endTime = candles[n - 1].t;
  const cutoff24h = endTime - 24 * 3_600_000;
  let high24 = -Infinity;
  let low24 = Infinity;
  let count24 = 0;
  for (let i = n - 1; i >= 0; i--) {
    if (candles[i].t >= cutoff24h || count24 < 24) {
      if (candles[i].h > high24) high24 = candles[i].h;
      if (candles[i].l < low24) low24 = candles[i].l;
      count24++;
    } else {
      break;
    }
  }
  if (!Number.isFinite(high24) || !Number.isFinite(low24) || high24 <= low24) {
    high24 = candles[n - 1].c + fixedSpacing * 5;
    low24 = Math.max(1, candles[n - 1].c - fixedSpacing * 5);
  }

  // Build $50-spaced grid levels across the 24h High/Low range (capped at 60 display lines centered in range)
  const gridPrices: number[] = [];
  const startGridPx = Math.floor(low24 / fixedSpacing) * fixedSpacing;
  const endGridPx = Math.ceil(high24 / fixedSpacing) * fixedSpacing;
  const rawSteps = Math.max(1, Math.round((endGridPx - startGridPx) / fixedSpacing));
  const displayStep = rawSteps > 60 ? Math.ceil(rawSteps / 60) * fixedSpacing : fixedSpacing;
  for (let px = startGridPx; px <= endGridPx + 1e-6; px += displayStep) {
    gridPrices.push(Number(px.toFixed(2)));
  }
  const gridFills = new Array<number>(gridPrices.length).fill(0);

  const markGridFill = (px: number) => {
    if (!gridPrices.length) return;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let g = 0; g < gridPrices.length; g++) {
      const d = Math.abs(gridPrices[g] - px);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = g;
      }
    }
    gridFills[bestIdx]++;
  };

  let realizedPnlUsd = 0;
  let totalFeesUsd = 0;
  let barsInMarket = 0;
  let tradeId = 1;
  const trades: BacktestTrade[] = [];
  const equityCurve: BacktestEquityPoint[] = [];

  interface EspLeg {
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    qty: number;
    kind: 'BASE' | 'PYRAMID' | 'AVERAGE';
    legPeak: number;
    trailArmed: boolean;
    entryFee: number;
    exitFeeEst: number;
  }

  let activeLegs: EspLeg[] = [];
  let basketPeak = 0;
  let basketTrailingArmed = false;
  let highestLegEntry = 0;
  let lowestLegEntry = Infinity;
  let anchorPrice = candles[0].c;
  let lastUtcDay = Math.floor(candles[0].t / 86_400_000);
  const firstClose = candles[0].c || 1;
  let lastSignalReason = 'ESP Grid initialized on 24h High/Low $50 spacing';

  const calcFeePerSide = (qty: number) => (feeCoverPts / 2) * qty; // 20 * 0.002 = $0.04/side ($0.08 round-trip)

  const openLeg = (
    entryIdx: number,
    entryTime: number,
    price: number,
    kind: 'BASE' | 'PYRAMID' | 'AVERAGE'
  ) => {
    const qty = minLot; // Always 0.002 BTC minimum lot
    const eFee = calcFeePerSide(qty);
    const xFee = calcFeePerSide(qty);
    activeLegs.push({
      entryIdx,
      entryTime,
      entryPrice: price,
      qty,
      kind,
      legPeak: price,
      trailArmed: false,
      entryFee: eFee,
      exitFeeEst: xFee,
    });
    markGridFill(price);
    if (activeLegs.length === 1) {
      basketPeak = price;
      basketTrailingArmed = false;
      highestLegEntry = price;
      lowestLegEntry = price;
    } else {
      if (price > highestLegEntry) highestLegEntry = price;
      if (price < lowestLegEntry) lowestLegEntry = price;
      if (price > basketPeak) basketPeak = price;
    }
  };

  const closeBasket = (legsToClose: EspLeg[], exitIdx: number, exitTime: number, exitPx: number, reason: string) => {
    if (!legsToClose.length) return;
    const totalQty = legsToClose.reduce((s, l) => s + l.qty, 0);
    const weightedEntry =
      totalQty > 0 ? legsToClose.reduce((s, l) => s + l.entryPrice * l.qty, 0) / totalQty : legsToClose[0].entryPrice;
    const grossPnlUsd = legsToClose.reduce((s, l) => s + (exitPx - l.entryPrice) * l.qty, 0);
    const feesUsd = legsToClose.reduce((s, l) => s + l.entryFee + l.exitFeeEst, 0);
    const netPnlUsd = grossPnlUsd - feesUsd;
    const notionalUsd = weightedEntry * totalQty;
    const marginUsd = notionalUsd / leverage;

    realizedPnlUsd += netPnlUsd;
    totalFeesUsd += feesUsd;

    const pyramids = legsToClose.filter((l) => l.kind === 'PYRAMID').length;
    const averages = legsToClose.filter((l) => l.kind === 'AVERAGE').length;
    const scaleEvents: BacktestScaleEvent[] = legsToClose
      .slice(1)
      .map((l) => ({
        idx: l.entryIdx,
        t: l.entryTime,
        price: l.entryPrice,
        kind: l.kind === 'PYRAMID' ? 'PYRAMID' : 'AVERAGE',
        qty: l.qty,
      }));

    trades.push({
      id: tradeId++,
      side: 'LONG',
      entryIdx: legsToClose[0].entryIdx,
      exitIdx,
      entryTime: legsToClose[0].entryTime,
      exitTime,
      entryPrice: weightedEntry,
      exitPrice: exitPx,
      qty: totalQty,
      notionalUsd,
      grossPnlUsd,
      feesUsd,
      netPnlUsd,
      pnlPct: marginUsd > 0 ? (netPnlUsd / marginUsd) * 100 : 0,
      reason,
      legs: legsToClose.length,
      pyramids,
      averages,
      scaleEvents,
    });
    markGridFill(exitPx);
    lastSignalReason = reason;
  };

  for (let i = 0; i < n; i++) {
    const bar = candles[i];
    const utcDay = Math.floor(bar.t / 86_400_000);
    if (utcDay !== lastUtcDay) {
      lastUtcDay = utcDay;
      if (activeLegs.length === 0) {
        // New day start: mark anchor at day's first bar
        anchorPrice = bar.o;
      }
    }

    // Wait after 1st bar/minute on session start
    if (i === 0) {
      anchorPrice = bar.c;
      equityCurve.push({
        t: bar.t,
        i,
        equity: initialCapital,
        drawdownPct: 0,
        buyHoldEquity: initialCapital * (bar.c / firstClose),
      });
      continue;
    }

    const waypoints = bar.c >= bar.o ? [bar.o, bar.l, bar.h, bar.c] : [bar.o, bar.h, bar.l, bar.c];

    for (const wp of waypoints) {
      if (activeLegs.length > 0) {
        if (wp > basketPeak) basketPeak = wp;
        for (const leg of activeLegs) {
          if (wp > leg.legPeak) leg.legPeak = wp;
        }

        const availableEq = Math.max(10, initialCapital + realizedPnlUsd);
        const maxRiskUsd = availableEq * (maxRiskPct / 100); // Strictly < 1% of available funds

        // Check total unrealized net PnL vs < 1% available fund risk guard
        const openNetPnl = activeLegs.reduce(
          (s, l) => s + (wp - l.entryPrice) * l.qty - (l.entryFee + l.exitFeeEst),
          0
        );
        if (-openNetPnl >= maxRiskUsd) {
          closeBasket(
            activeLegs,
            i,
            bar.t,
            wp,
            `ESP <1% Fund Risk Guard (-$${Math.abs(openNetPnl).toFixed(2)} cap)`
          );
          activeLegs = [];
          anchorPrice = wp;
          continue;
        }

        // Check multi-leg pyramid / average net +60 pt TP + extra-high 10 pt dip trailing
        if (activeLegs.length > 1) {
          const totalQty = activeLegs.reduce((s, l) => s + l.qty, 0);
          const avgEntry = activeLegs.reduce((s, l) => s + l.entryPrice * l.qty, 0) / totalQty;
          const peakNetGap = basketPeak - avgEntry;
          if (peakNetGap >= pyramidNetTpPts) {
            basketTrailingArmed = true;
          }
          if (basketTrailingArmed && basketPeak - wp >= trailDipPts) {
            const netGap = wp - avgEntry;
            closeBasket(
              activeLegs,
              i,
              bar.t,
              wp,
              `ESP ${activeLegs.length}L Basket Net TP (+${netGap.toFixed(1)} pts · Peak +${peakNetGap.toFixed(1)}, -${trailDipPts} dip)`
            );
            activeLegs = [];
            anchorPrice = wp;
            continue;
          }
        }

        // Check individual trade +100 pt TP + extra-high 10 pt dip trailing
        const remainingLegs: EspLeg[] = [];
        const legsToCloseIndividually: EspLeg[] = [];
        for (const leg of activeLegs) {
          const peakGain = leg.legPeak - leg.entryPrice;
          if (peakGain >= singleTpPts) {
            leg.trailArmed = true;
          }
          if (leg.trailArmed && leg.legPeak - wp >= trailDipPts) {
            legsToCloseIndividually.push(leg);
          } else {
            remainingLegs.push(leg);
          }
        }

        if (legsToCloseIndividually.length > 0) {
          for (const leg of legsToCloseIndividually) {
            const gain = wp - leg.entryPrice;
            const peakG = leg.legPeak - leg.entryPrice;
            closeBasket(
              [leg],
              i,
              bar.t,
              wp,
              `ESP Leg TP (+${gain.toFixed(1)} pts · Peak +${peakG.toFixed(1)}, -${trailDipPts} dip)`
            );
          }
          activeLegs = remainingLegs;
          if (activeLegs.length === 0) {
            anchorPrice = wp;
            continue;
          }
          highestLegEntry = Math.max(...activeLegs.map((l) => l.entryPrice));
          lowestLegEntry = Math.min(...activeLegs.map((l) => l.entryPrice));
        }
      }

      // Entry / Pyramid / Average logic
      const availableEq = Math.max(10, initialCapital + realizedPnlUsd);
      const maxRiskUsd = availableEq * (maxRiskPct / 100);
      const usedMargin = activeLegs.reduce((s, l) => s + (l.qty * l.entryPrice) / leverage, 0);
      const newLegMargin = (minLot * wp) / leverage;
      const openUnrealizedNow = activeLegs.reduce(
        (s, l) => s + (wp - l.entryPrice) * l.qty - (l.entryFee + l.exitFeeEst),
        0
      );

      if (activeLegs.length === 0) {
        const triggerPx = anchorPrice + fixedSpacing;
        if (wp >= triggerPx) {
          if (newLegMargin <= maxRiskUsd) {
            const fillPx = Math.max(bar.l, Math.min(bar.h, triggerPx));
            openLeg(i, bar.t, fillPx, 'BASE');
          }
        } else if (trailFlatAnchor && wp <= anchorPrice - fixedSpacing) {
          anchorPrice = wp;
        }
      } else if (activeLegs.length < maxPyramid) {
        const canScaleWithinRisk =
          usedMargin + newLegMargin <= maxRiskUsd &&
          -openUnrealizedNow + calcFeePerSide(minLot) * 2 < maxRiskUsd * 0.9;

        if (canScaleWithinRisk) {
          if (wp >= highestLegEntry + pyramidStepPts) {
            openLeg(i, bar.t, wp, 'PYRAMID');
          } else if (wp <= lowestLegEntry - avgDipPts) {
            openLeg(i, bar.t, wp, 'AVERAGE');
          }
        }
      }
    }

    if (activeLegs.length > 0) barsInMarket++;
    const openUnrealized = activeLegs.reduce(
      (s, l) => s + (bar.c - l.entryPrice) * l.qty - (l.entryFee + l.exitFeeEst),
      0
    );

    const totalEq = Math.max(0, initialCapital + realizedPnlUsd + openUnrealized);
    equityCurve.push({
      t: bar.t,
      i,
      equity: totalEq,
      drawdownPct: 0,
      buyHoldEquity: initialCapital * (bar.c / firstClose),
    });
  }

  const lastClose = candles[n - 1].c;
  const finalUnrealized = activeLegs.reduce(
    (s, l) => s + (lastClose - l.entryPrice) * l.qty - (l.entryFee + l.exitFeeEst),
    0
  );
  const finalEquity = Math.max(0, initialCapital + realizedPnlUsd + finalUnrealized);
  const buyHoldReturnPct = ((lastClose - firstClose) / firstClose) * 100;

  const openHoldingQty = activeLegs.reduce((s, l) => s + l.qty, 0);
  const gridLevels: GridLevelInfo[] = gridPrices.map((px, idx) => {
    const legAtLevel = activeLegs.reduce(
      (sum, leg) => (Math.abs(leg.entryPrice - px) <= displayStep / 2 ? sum + leg.qty : sum),
      0
    );
    return {
      index: idx + 1,
      price: px,
      fills: gridFills[idx],
      holdingQty: legAtLevel > 0 ? legAtLevel : idx === 0 && openHoldingQty > 0 && gridPrices.length === 1 ? openHoldingQty : 0,
    };
  });

  const roundTripFeeSample = feeCoverPts * minLot;
  const sampleMargin = (minLot * lastClose) / leverage;

  return finalizeMetrics(
    'esp_grid',
    initialCapital,
    finalEquity,
    buyHoldReturnPct,
    trades,
    equityCurve,
    totalFeesUsd,
    {
      exposurePct: n > 0 ? (barsInMarket / n) * 100 : 0,
      latestSignal: {
        side: activeLegs.length > 0 ? 'LONG' : 'FLAT',
        barIdx: n - 1,
        time: candles[n - 1].t,
        price: lastClose,
        reason:
          activeLegs.length > 0
            ? `ESP ${activeLegs.length}L Open (${openHoldingQty.toFixed(3)} BTC · Peak ${basketPeak.toFixed(1)})`
            : `${lastSignalReason} · Next trigger ${(anchorPrice + fixedSpacing).toFixed(1)}`,
      },
      realizedGridProfitUsd: realizedPnlUsd,
      unrealizedPnlUsd: finalUnrealized,
      gridLevels,
      gridStepDesc: `$${fixedSpacing} Fixed ($${low24.toFixed(0)}–$${high24.toFixed(0)} 24h) · ${minLot} BTC @ ${leverage}x ($${sampleMargin.toFixed(2)} margin, $${roundTripFeeSample.toFixed(2)} fee)`,
    }
  );
}

export function runStrategyBacktest(candles: Candle[], config: BacktestConfig): BacktestResult {
  if (candles.length < 10) {
    throw new Error('At least 10 historical candles are required to run a backtest.');
  }
  if (config.strategyId === 'esp_grid') {
    return runEspGridBacktest(candles, config);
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
  wfScore?: number;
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

function getGridAxesForStrategy(
  strategyId: BacktestStrategyId,
  config: BacktestConfig,
  optimizeMode: 'strategy' | 'scaling' = 'strategy'
): {
  rowParamLabel: string;
  colParamLabel: string;
  rows: { label: string; apply: (c: BacktestConfig) => Partial<BacktestConfig> }[];
  cols: { label: string; apply: (c: BacktestConfig) => Partial<BacktestConfig> }[];
  isValidPair?: (rowValIdx: number, colValIdx: number) => boolean;
} {
  if (optimizeMode === 'scaling' && !isGridStrategy(strategyId)) {
    if (config.pyramidEnabled !== false || config.averageEnabled !== false) {
      const pyrSteps = [0.75, 1.25, 1.5, 2.5, 3.5];
      const avgSteps = [1.0, 1.5, 2.0, 3.0, 4.0];
      return {
        rowParamLabel: 'Pyramid %',
        colParamLabel: 'Average %',
        rows: pyrSteps.map((v) => ({ label: `${v}%`, apply: () => ({ pyramidStepPct: v }) })),
        cols: avgSteps.map((v) => ({ label: `${v}%`, apply: () => ({ averageStepPct: v }) })),
      };
    }
    const sls = [1.0, 1.5, 2.5, 4.0, 6.0];
    const tps = [2.0, 4.0, 6.0, 8.0, 12.0];
    return {
      rowParamLabel: 'Stop Loss %',
      colParamLabel: 'Take Profit %',
      rows: sls.map((v) => ({ label: `${v}%`, apply: () => ({ stopLossPct: v }) })),
      cols: tps.map((v) => ({ label: `${v}%`, apply: () => ({ takeProfitPct: v }) })),
    };
  }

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
    case 'esp_grid': {
      const pyrSteps = [15, 20, 25, 35, 50];
      const avgDips = [3, 5, 8, 12, 15];
      return {
        rowParamLabel: 'Pyramid Step',
        colParamLabel: 'Avg Dip',
        rows: pyrSteps.map((v) => ({ label: `+${v} pts`, apply: () => ({ espPyramidStepPts: v }) })),
        cols: avgDips.map((v) => ({ label: `-${v} pts`, apply: () => ({ espAvgDipPts: v }) })),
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
  baseConfig: BacktestConfig,
  optimizeMode: 'strategy' | 'scaling' = 'strategy'
): OptimizeGridResult {
  const axes = getGridAxesForStrategy(baseConfig.strategyId, baseConfig, optimizeMode);
  const splitBarIdx = Math.max(20, Math.floor(candles.length * 0.7));
  const isCandles = candles.slice(0, splitBarIdx);
  const oosCandles = candles.slice(Math.max(0, splitBarIdx - 55));
  const canWalkForward = isCandles.length >= 25 && oosCandles.length >= 25;

  const cells: OptimizeCell[][] = [];
  let bestCell: OptimizeCell | null = null;
  let bestWfScore = -Infinity;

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
          wfScore: -999,
        });
        continue;
      }

      const cellConfig: BacktestConfig = { ...baseConfig, ...patch };
      const fullRes = runStrategyBacktest(candles, cellConfig);
      const isRes = canWalkForward ? runStrategyBacktest(isCandles, cellConfig) : fullRes;
      const oosRes = canWalkForward ? runStrategyBacktest(oosCandles, cellConfig) : fullRes;

      // Walk-forward blended score rewards consistent out-of-sample profitability & controlled drawdown over in-sample curve-fitting
      const wfScore = canWalkForward
        ? oosRes.netReturnPct * 0.65 +
          isRes.netReturnPct * 0.25 +
          Math.min(2.5, oosRes.profitFactor - 1) * 4 -
          fullRes.maxDrawdownPct * 0.2 +
          (oosRes.totalTrades >= 2 ? 2 : -5)
        : fullRes.netReturnPct - fullRes.maxDrawdownPct * 0.25;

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
        wfScore: Number(wfScore.toFixed(2)),
      };

      if (!bestCell || wfScore > bestWfScore) {
        bestWfScore = wfScore;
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
