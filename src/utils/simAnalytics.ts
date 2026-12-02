import { PortfolioHoldingItem, SimTradeItem } from '../types';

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

const CORRELATION_CLUSTERS: ClusterDef[] = [
  {
    id: 'crypto-beta',
    label: 'Crypto High-Beta Basket',
    match: (s) =>
      /USDT$|USDC$|USD$/.test(s) ||
      ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'AVAX', 'DOGE', 'LINK', 'SUI', 'TON'].some(
        (b) => s.startsWith(b)
      ),
  },
  {
    id: 'us-megacap',
    label: 'US Tech & Indices',
    match: (s) =>
      [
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
        '^GSPC',
        'QQQ',
        'SPY',
      ].includes(s),
  },
  {
    id: 'india-eq',
    label: 'India Equities & Nifty',
    match: (s) =>
      s.endsWith('.NS') ||
      s.endsWith('.BO') ||
      s === '^NSEI' ||
      s === '^NSEBANK' ||
      ['RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'LT', 'BHARTIARTL'].includes(
        s
      ),
  },
  {
    id: 'metals',
    label: 'Precious Metals',
    match: (s) => ['GC=F', 'SI=F', 'XAUUSDT', 'XAGUSDT', 'GLD', 'SLV'].includes(s),
  },
  {
    id: 'energy',
    label: 'Crude & Energy',
    match: (s) => ['CL=F', 'BZ=F', 'CLUSDT', 'NG=F', 'USO'].includes(s),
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
      cleanPos.replace(/USDT$/, '') === cleanTicket.replace(/USDT$/, '');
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

const SOUND_MUTE_KEY = 'trackerdesk-sound-muted-v1';

export function isGlobalSoundMuted(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SOUND_MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setGlobalSoundMuted(muted: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SOUND_MUTE_KEY, muted ? '1' : '0');
    }
  } catch {
    // ignore storage limits
  }
}

export function playPriceAlertChime(force = false) {
  if (!force && isGlobalSoundMuted()) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [880, 1174.66].forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, now + i * 0.14);
      g.gain.setValueAtTime(0.001, now + i * 0.14);
      g.gain.exponentialRampToValueAtTime(0.09, now + i * 0.14 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.22);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(now + i * 0.14);
      o.stop(now + i * 0.14 + 0.24);
    });
    setTimeout(() => ctx.close().catch(() => undefined), 700);
  } catch {
    // ignore audio restrictions
  }
}

