import { PortfolioHoldingItem, SimTradeItem } from '../types';
import { computeSimTradeMtm, DEFAULT_TAKER_FEE_PCT } from './quickTrade';

export interface LiquidationCalcInput {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  qty: number;
  leverage: number;
  marginUsedUsd: number;
  availableCashUsd: number;
  fxDivisor: number;
  maintenanceMarginRate?: number; // default 0.005 (0.5%) scaled gracefully for ultra-high lev
}

/**
 * Isolated liquidation uses only the margin allocated to this position.
 * For ultra-high leverage (e.g. 500x-1000x), MMR stays capped well below 1/leverage
 * so liquidation remains a realistic small buffer inside 1/leverage.
 */
export function computeIsolatedLiqPrice(input: LiquidationCalcInput): number | null {
  const { side, entryPrice, leverage } = input;
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || leverage <= 1) return null;
  const rawBufferPct = 1 / leverage;
  const mmr = Math.min(input.maintenanceMarginRate ?? 0.005, rawBufferPct * 0.25);
  const netMovePct = Math.max(1e-6, rawBufferPct - mmr);
  return side === 'LONG'
    ? Math.max(1e-8, entryPrice * (1 - netMovePct))
    : entryPrice * (1 + netMovePct);
}

/**
 * Cross liquidation pools free available buying power (`availableCashUsd`) with the trade margin
 * so price must move much further before exhausting the whole account buffer.
 */
export function computeCrossLiqPrice(input: LiquidationCalcInput): number | null {
  const { side, entryPrice, qty, marginUsedUsd, availableCashUsd, fxDivisor } = input;
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || qty <= 0 || fxDivisor <= 0) return null;
  const notionalUsd = (entryPrice * qty) / fxDivisor;
  if (notionalUsd <= 0) return null;
  const pooledBufferUsd = Math.max(marginUsedUsd, marginUsedUsd + Math.max(0, availableCashUsd));
  const rawBufferPct = pooledBufferUsd / notionalUsd;
  if (rawBufferPct >= 0.995 && side === 'LONG') return null; // unliquidatable on spot / overcollateralized LONG
  const mmr = Math.min(input.maintenanceMarginRate ?? 0.005, rawBufferPct * 0.15);
  const netMovePct = Math.max(1e-6, rawBufferPct - mmr);
  return side === 'LONG'
    ? Math.max(1e-8, entryPrice * (1 - netMovePct))
    : entryPrice * (1 + netMovePct);
}

export interface ClusterMatch {
  clusterId: string;
  clusterLabel: string;
  sameDirectionCount: number;
  hedgeCount: number;
  sameDirectionNotionalUsd: number;
  hedgeNotionalUsd: number;
  sameSymbolCount: number;
  equityPct: number;
  severity: 'HIGH' | 'MEDIUM' | 'HEDGE';
  message: string;
}

interface ClusterDef {
  id: string;
  label: string;
  match: (cleanSym: string) => boolean;
}

const METALS_EXACT = new Set([
  'GC=F',
  'SI=F',
  'XAUUSDT',
  'XAGUSDT',
  'XAUTUSDT',
  'XAUT',
  'PAXGUSDT',
  'PAXG',
  'GLD',
  'SLV',
  'GOLD',
  'SILVER',
]);
const ENERGY_EXACT = new Set(['CL=F', 'BZ=F', 'CLUSDT', 'NG=F', 'USO', 'CRUDEOIL', 'WTI', 'BRENT']);
const US_MEGACAP_EXACT = new Set([
  'AAPL',
  'NVDA',
  'MSFT',
  'GOOGL',
  'GOOG',
  'AMZN',
  'META',
  'TSLA',
  'AMD',
  'NFLX',
  '^IXIC',
  '^NDX',
  '^GSPC',
  '^DJI',
  'QQQ',
  'SPY',
]);
const INDIA_EQ_EXACT = new Set([
  '^NSEI',
  '^NSEBANK',
  'NIFTY',
  'BANKNIFTY',
  'RELIANCE',
  'TCS',
  'INFY',
  'HDFCBANK',
  'ICICIBANK',
  'SBIN',
  'LT',
  'BHARTIARTL',
]);
const CRYPTO_BASES = new Set([
  'BTC',
  'ETH',
  'SOL',
  'BNB',
  'XRP',
  'ADA',
  'AVAX',
  'DOGE',
  'LINK',
  'SUI',
  'TON',
  'ZEC',
  'LTC',
  'BCH',
  'DOT',
  'TRX',
  'UNI',
  'NEAR',
  'APT',
  'ARB',
  'OP',
]);

function normalizeClusterBase(sym: string): string {
  return sym
    .trim()
    .toUpperCase()
    .replace(/\.(NS|BO)$/i, '')
    .replace(/(USDT|USDC|[-/]USD|=X|=F)$/i, '');
}

const CORRELATION_CLUSTERS: ClusterDef[] = [
  {
    id: 'metals',
    label: 'Precious Metals',
    match: (s) =>
      METALS_EXACT.has(s) || /^(XAU|XAG|XAUT|PAXG)(USDT|USDC|[-/]?USD)?$/.test(s),
  },
  {
    id: 'energy',
    label: 'Crude & Energy',
    match: (s) =>
      ENERGY_EXACT.has(s) || /^(CL|BZ|NG)(USDT|USDC|[-/]?USD)?$/.test(s),
  },
  {
    id: 'fx-macro',
    label: 'Global FX & Dollar',
    match: (s) =>
      s === 'DXY' ||
      s === 'DX-Y.NYB' ||
      s.endsWith('=X') ||
      /^(USDINR|EURINR|GBPINR|JPYINR|EURUSD|GBPUSD|USDJPY|USDCHF|USDCAD|AUDUSD)$/.test(s),
  },
  {
    id: 'india-eq',
    label: 'India Equities & Nifty',
    match: (s) =>
      s.endsWith('.NS') ||
      s.endsWith('.BO') ||
      INDIA_EQ_EXACT.has(s) ||
      INDIA_EQ_EXACT.has(normalizeClusterBase(s)),
  },
  {
    id: 'us-megacap',
    label: 'US Tech & Indices',
    match: (s) => US_MEGACAP_EXACT.has(s),
  },
  {
    id: 'crypto-beta',
    label: 'Crypto High-Beta Basket',
    match: (s) => {
      if (
        METALS_EXACT.has(s) ||
        ENERGY_EXACT.has(s) ||
        /^(XAU|XAG|XAUT|PAXG|CL|BZ|NG)(USDT|USDC|[-/]?USD)?$/.test(s) ||
        s.endsWith('=X') ||
        s === 'DX-Y.NYB'
      ) {
        return false;
      }
      return (
        /USDT$|USDC$|[-/]USD$/.test(s) ||
        CRYPTO_BASES.has(normalizeClusterBase(s))
      );
    },
  },
];

function findCluster(symbol: string): ClusterDef | null {
  const s = symbol.trim().toUpperCase();
  for (const c of CORRELATION_CLUSTERS) {
    if (c.match(s)) return c;
  }
  return null;
}

export function analyzePortfolioCorrelation(params: {
  ticketSym: string;
  ticketSide: 'LONG' | 'SHORT';
  ticketNotionalUsd: number;
  openTrades: { symbol: string; side: 'LONG' | 'SHORT'; notionalUsd: number }[];
  holdings: PortfolioHoldingItem[];
  usdInr: number;
  accountEquityUsd: number;
}): ClusterMatch | null {
  const {
    ticketSym,
    ticketSide,
    ticketNotionalUsd,
    openTrades,
    holdings,
    usdInr,
    accountEquityUsd,
  } = params;
  const cleanTicket = ticketSym.trim().toUpperCase();
  if (!cleanTicket || ticketNotionalUsd <= 0) return null;

  const targetCluster = findCluster(cleanTicket);
  const ticketBase = normalizeClusterBase(cleanTicket);
  const existingExposures: { symbol: string; side: 'LONG' | 'SHORT'; notionalUsd: number }[] = [
    ...openTrades,
    ...holdings.map((h) => ({
      symbol: h.symbol.trim().toUpperCase(),
      side: 'LONG' as const,
      notionalUsd: (h.avgCost * h.qty) / (h.currency === 'INR' ? usdInr : 1),
    })),
  ];

  let sameSymbolCount = 0;
  let sameDirectionCount = 0;
  let hedgeCount = 0;
  let sameDirectionNotionalUsd = ticketNotionalUsd;
  let hedgeNotionalUsd = 0;

  for (const pos of existingExposures) {
    const cleanPos = pos.symbol.trim().toUpperCase();
    const sameSym =
      cleanPos === cleanTicket ||
      (ticketBase.length > 0 && normalizeClusterBase(cleanPos) === ticketBase);
    const sameCluster = targetCluster ? targetCluster.match(cleanPos) : false;

    if (!sameSym && !sameCluster) continue;
    if (sameSym) sameSymbolCount++;

    if (pos.side === ticketSide) {
      sameDirectionCount++;
      sameDirectionNotionalUsd += pos.notionalUsd;
    } else {
      hedgeCount++;
      hedgeNotionalUsd += pos.notionalUsd;
    }
  }

  if (sameDirectionCount === 0 && hedgeCount === 0) return null;

  const equityPct =
    accountEquityUsd > 0 ? (sameDirectionNotionalUsd / accountEquityUsd) * 100 : 0;

  if (sameDirectionCount === 0 && hedgeCount > 0) {
    return {
      clusterId: targetCluster?.id || cleanTicket,
      clusterLabel: targetCluster?.label || cleanTicket,
      sameDirectionCount: 0,
      hedgeCount,
      sameDirectionNotionalUsd,
      hedgeNotionalUsd,
      sameSymbolCount,
      equityPct,
      severity: 'HEDGE',
      message: `Counter-direction hedge against ${hedgeCount} existing ${targetCluster?.label || cleanTicket} position${hedgeCount > 1 ? 's' : ''} ($${hedgeNotionalUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} opposite notional).`,
    };
  }

  const severity: 'HIGH' | 'MEDIUM' =
    sameSymbolCount > 0 || equityPct >= 150 || sameDirectionCount >= 2 ? 'HIGH' : 'MEDIUM';

  const parts: string[] = [];
  if (sameSymbolCount > 0) {
    parts.push(`Stacks onto ${sameSymbolCount} existing ${cleanTicket} ${ticketSide} holding/trade`);
  } else {
    parts.push(
      `Correlated with ${sameDirectionCount} open ${targetCluster?.label || cleanTicket} ${ticketSide} exposure${sameDirectionCount > 1 ? 's' : ''}`
    );
  }
  parts.push(
    `combined ${ticketSide} notional ~$${sameDirectionNotionalUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} (${equityPct.toFixed(0)}% of equity).`
  );

  return {
    clusterId: targetCluster?.id || cleanTicket,
    clusterLabel: targetCluster?.label || cleanTicket,
    sameDirectionCount,
    hedgeCount,
    sameDirectionNotionalUsd,
    hedgeNotionalUsd,
    sameSymbolCount,
    equityPct,
    severity,
    message: parts.join(' — '),
  };
}

export interface EquityPoint {
  idx: number;
  label: string;
  equityUsd: number;
  pnlUsd: number;
}

export interface SimJournalStats {
  totalClosed: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  profitFactor: number;
  expectancyUsd: number;
  avgWinUsd: number;
  avgLossUsd: number;
  avgWinLossRatio: number;
  bestTradeUsd: number;
  worstTradeUsd: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  totalFeesUsd: number;
  longWins: number;
  longTotal: number;
  shortWins: number;
  shortTotal: number;
  equityCurve: EquityPoint[];
}

export function computeSimJournalStats(
  closedTrades: SimTradeItem[],
  startingCapitalUsd: number,
  currentEquityUsd: number
): SimJournalStats {
  const chronological = [...closedTrades].sort(
    (a, b) => (a.updatedAtMs || a.createdAtMs || 0) - (b.updatedAtMs || b.createdAtMs || 0)
  );
  const wins = chronological.filter((t) => t.realizedPnlUsd > 0);
  const losses = chronological.filter((t) => t.realizedPnlUsd < 0);
  const grossWin = wins.reduce((s, t) => s + t.realizedPnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.realizedPnlUsd, 0));
  const avgWinUsd = wins.length ? grossWin / wins.length : 0;
  const avgLossUsd = losses.length ? grossLoss / losses.length : 0;
  const avgWinLossRatio = avgLossUsd > 0 ? avgWinUsd / avgLossUsd : avgWinUsd > 0 ? Infinity : 0;
  const totalNet = chronological.reduce((s, t) => s + t.realizedPnlUsd, 0);
  const expectancyUsd = chronological.length ? totalNet / chronological.length : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;
  const bestTradeUsd = chronological.length
    ? Math.max(...chronological.map((t) => t.realizedPnlUsd))
    : 0;
  const worstTradeUsd = chronological.length
    ? Math.min(...chronological.map((t) => t.realizedPnlUsd))
    : 0;
  const totalFeesUsd = chronological.reduce((s, t) => s + (t.feePaidUsd ?? 0), 0);

  let running = startingCapitalUsd > 0 ? startingCapitalUsd : 100000;
  let peak = running;
  let maxDdUsd = 0;
  let maxDdPct = 0;

  const equityCurve: EquityPoint[] = [
    { idx: 0, label: 'Start', equityUsd: running, pnlUsd: 0 },
  ];

  chronological.forEach((t, idx) => {
    running = Math.max(0, running + t.realizedPnlUsd);
    if (running > peak) peak = running;
    const ddUsd = Math.max(0, peak - running);
    const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
    if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    equityCurve.push({
      idx: idx + 1,
      label: `${t.symbol} ${t.side}`,
      equityUsd: Number(running.toFixed(2)),
      pnlUsd: t.realizedPnlUsd,
    });
  });

  if (Math.abs(currentEquityUsd - running) > 0.01) {
    equityCurve.push({
      idx: equityCurve.length,
      label: 'Live Equity',
      equityUsd: Number(currentEquityUsd.toFixed(2)),
      pnlUsd: Number((currentEquityUsd - running).toFixed(2)),
    });
  }

  const longTrades = chronological.filter((t) => t.side === 'LONG');
  const shortTrades = chronological.filter((t) => t.side === 'SHORT');

  return {
    totalClosed: chronological.length,
    winCount: wins.length,
    lossCount: losses.length,
    winRatePct: chronological.length ? (wins.length / chronological.length) * 100 : 0,
    profitFactor,
    expectancyUsd,
    avgWinUsd,
    avgLossUsd,
    avgWinLossRatio,
    bestTradeUsd,
    worstTradeUsd,
    maxDrawdownUsd: maxDdUsd,
    maxDrawdownPct: maxDdPct,
    totalFeesUsd,
    longWins: longTrades.filter((t) => t.realizedPnlUsd > 0).length,
    longTotal: longTrades.length,
    shortWins: shortTrades.filter((t) => t.realizedPnlUsd > 0).length,
    shortTotal: shortTrades.length,
    equityCurve,
  };
}

export interface DailyPnlRow {
  dateKey: string;
  label: string;
  closedCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  realizedPnlUsd: number;
  feesUsd: number;
  symbols: string[];
  dayReturnPct: number;
  isToday: boolean;
}

export interface DailyPnlSummary {
  todayKey: string;
  todayRealizedUsd: number;
  todayOpenNetUsd: number;
  todayOpenGrossUsd: number;
  todayOpenFeesUsd: number;
  todayNetPnlUsd: number;
  todayReturnPct: number;
  todayClosedCount: number;
  todayOpenCount: number;
  todayWins: number;
  todayLosses: number;
  todayFeesUsd: number;
  bestDayUsd: number;
  worstDayUsd: number;
  greenDays: number;
  redDays: number;
  winStreakDays: number;
  dailyRows: DailyPnlRow[];
}

export function toCalendarDateKey(ms: number, timeZone = 'Asia/Kolkata'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ms));
  } catch {
    const d = new Date(ms);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
}

function formatDateKeyLabel(dateKey: string, todayKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  const [y, m, d] = parts.map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const formatted = new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: dateKey.slice(0, 4) === todayKey.slice(0, 4) ? undefined : '2-digit',
    timeZone: 'UTC',
  }).format(dt);
  return dateKey === todayKey ? `Today · ${formatted}` : formatted;
}

export function computeDailyPnlSummary(params: {
  trades: SimTradeItem[];
  getOpenMarkPrice?: (trade: SimTradeItem) => number;
  startingCapitalUsd: number;
  usdInr?: number;
  feeRatePct?: number;
  nowMs?: number;
  timeZone?: string;
}): DailyPnlSummary {
  const {
    trades,
    getOpenMarkPrice,
    startingCapitalUsd,
    usdInr = 84.5,
    feeRatePct = DEFAULT_TAKER_FEE_PCT,
    nowMs = Date.now(),
    timeZone = 'Asia/Kolkata',
  } = params;

  const todayKey = toCalendarDateKey(nowMs, timeZone);
  const openTrades = trades.filter((t) => t.status === 'OPEN');
  const closedTrades = trades.filter((t) => t.status === 'CLOSED');

  const buckets = new Map<
    string,
    {
      closedCount: number;
      wins: number;
      losses: number;
      realizedPnlUsd: number;
      feesUsd: number;
      symbols: Set<string>;
    }
  >();

  let priorRealizedBeforeToday = 0;

  for (const t of closedTrades) {
    const closeMs = t.updatedAtMs || t.createdAtMs || nowMs;
    const key = toCalendarDateKey(closeMs, timeZone);
    if (key < todayKey) {
      priorRealizedBeforeToday += t.realizedPnlUsd;
    }
    let entry = buckets.get(key);
    if (!entry) {
      entry = {
        closedCount: 0,
        wins: 0,
        losses: 0,
        realizedPnlUsd: 0,
        feesUsd: 0,
        symbols: new Set<string>(),
      };
      buckets.set(key, entry);
    }
    entry.closedCount += 1;
    if (t.realizedPnlUsd > 0) entry.wins += 1;
    else if (t.realizedPnlUsd < 0) entry.losses += 1;
    entry.realizedPnlUsd += t.realizedPnlUsd;
    entry.feesUsd += t.feePaidUsd ?? 0;
    entry.symbols.add(t.symbol);
  }

  let todayOpenNetUsd = 0;
  let todayOpenGrossUsd = 0;
  let todayOpenFeesUsd = 0;
  for (const t of openTrades) {
    const mark = getOpenMarkPrice ? getOpenMarkPrice(t) : t.entryPrice;
    const mtm = computeSimTradeMtm(t, mark, usdInr, feeRatePct);
    todayOpenNetUsd += mtm.pnlUsd;
    todayOpenGrossUsd += mtm.grossPnlUsd;
    todayOpenFeesUsd += mtm.feesUsd;
  }

  const sortedKeysAsc = Array.from(buckets.keys()).sort((a, b) => a.localeCompare(b));
  let cumulativeEq = startingCapitalUsd > 0 ? startingCapitalUsd : 100000;
  const rowsAsc: DailyPnlRow[] = [];

  for (const key of sortedKeysAsc) {
    const b = buckets.get(key)!;
    const baseCap = Math.max(1, cumulativeEq);
    const dayReturnPct = (b.realizedPnlUsd / baseCap) * 100;
    cumulativeEq = Math.max(0, cumulativeEq + b.realizedPnlUsd);
    rowsAsc.push({
      dateKey: key,
      label: formatDateKeyLabel(key, todayKey),
      closedCount: b.closedCount,
      wins: b.wins,
      losses: b.losses,
      winRatePct: b.closedCount > 0 ? (b.wins / b.closedCount) * 100 : 0,
      realizedPnlUsd: b.realizedPnlUsd,
      feesUsd: b.feesUsd,
      symbols: Array.from(b.symbols),
      dayReturnPct,
      isToday: key === todayKey,
    });
  }

  const todayBucket = buckets.get(todayKey);
  const todayRealizedUsd = todayBucket?.realizedPnlUsd ?? 0;
  const todayClosedFeesUsd = todayBucket?.feesUsd ?? 0;
  const todayNetPnlUsd = todayRealizedUsd + todayOpenNetUsd;
  const todayFeesUsd = todayClosedFeesUsd + todayOpenFeesUsd;
  const todayCapitalBase = Math.max(
    1,
    (startingCapitalUsd > 0 ? startingCapitalUsd : 100000) + priorRealizedBeforeToday
  );
  const todayReturnPct = (todayNetPnlUsd / todayCapitalBase) * 100;

  let bestDayUsd = 0;
  let worstDayUsd = 0;
  let greenDays = 0;
  let redDays = 0;
  for (const r of rowsAsc) {
    if (r.realizedPnlUsd > bestDayUsd) bestDayUsd = r.realizedPnlUsd;
    if (r.realizedPnlUsd < worstDayUsd) worstDayUsd = r.realizedPnlUsd;
    if (r.realizedPnlUsd > 0) greenDays += 1;
    else if (r.realizedPnlUsd < 0) redDays += 1;
  }

  let winStreakDays = 0;
  for (let i = rowsAsc.length - 1; i >= 0; i--) {
    if (rowsAsc[i].realizedPnlUsd > 0) winStreakDays += 1;
    else break;
  }

  return {
    todayKey,
    todayRealizedUsd,
    todayOpenNetUsd,
    todayOpenGrossUsd,
    todayOpenFeesUsd,
    todayNetPnlUsd,
    todayReturnPct,
    todayClosedCount: todayBucket?.closedCount ?? 0,
    todayOpenCount: openTrades.length,
    todayWins: todayBucket?.wins ?? 0,
    todayLosses: todayBucket?.losses ?? 0,
    todayFeesUsd,
    bestDayUsd,
    worstDayUsd,
    greenDays,
    redDays,
    winStreakDays,
    dailyRows: rowsAsc.reverse(),
  };
}

export {
  isGlobalSoundMuted,
  setGlobalSoundMuted,
  playPriceAlertChime,
} from './sound';
