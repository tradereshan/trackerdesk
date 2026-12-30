import { readStorageJson, writeStorageJson } from './format';

export type LedgerOutcome = 'OPEN' | 'WIN' | 'LOSS' | 'EXPIRED';

export interface SignalLedgerEntry {
  id: string;
  symbol: string;
  tf: string;
  horizon?: string;
  side: 'LONG' | 'SHORT';
  source: 'DECISION_GATE' | 'BREAKOUT_SCANNER' | 'OPPORTUNITY_FINDER';
  setupPattern?: string;
  action: string;
  entryPrice: number;
  stopLoss: number;
  target1: number;
  takePct: number;
  fakeoutScore: number;
  feePctRoundTrip: number;
  createdAt: number;
  resolvedAt?: number;
  exitPrice?: number;
  outcome: LedgerOutcome;
  maxFavorablePct: number;
  maxAdversePct: number;
  lastPrice?: number;
  rMultiple?: number;
}

export interface SignalLedgerStats {
  total: number;
  open: number;
  wins: number;
  losses: number;
  closed: number;
  winRatePct: number;
  avgR: number;
  expectancyR: number;
  bySide: {
    LONG: { closed: number; wins: number; winRatePct: number };
    SHORT: { closed: number; wins: number; winRatePct: number };
  };
}

const LEDGER_KEY = 'trackerdesk-signal-ledger-v1';
const MAX_ENTRIES = 240;
const DEDUPE_MS = 4 * 60 * 60 * 1000; // 4 hours per symbol/tf/side/source
const EXPIRE_MS = 7 * 24 * 60 * 60 * 1000; // expire untouched entries after 7d

export function loadSignalLedger(): SignalLedgerEntry[] {
  const raw = readStorageJson<SignalLedgerEntry[]>(LEDGER_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

function saveSignalLedger(entries: SignalLedgerEntry[]): SignalLedgerEntry[] {
  const trimmed = entries.slice(0, MAX_ENTRIES);
  writeStorageJson(LEDGER_KEY, trimmed);
  return trimmed;
}

export function recordSignalLedgerEntry(input: {
  symbol: string;
  tf: string;
  horizon?: string;
  side: 'LONG' | 'SHORT';
  source: SignalLedgerEntry['source'];
  setupPattern?: string;
  action: string;
  entryPrice: number;
  stopLoss: number;
  target1: number;
  takePct: number;
  fakeoutScore: number;
  feePctRoundTrip?: number;
}): { added: boolean; entries: SignalLedgerEntry[] } {
  const sym = input.symbol.toUpperCase().trim();
  if (!sym || !(input.entryPrice > 0) || !(input.stopLoss > 0) || !(input.target1 > 0)) {
    return { added: false, entries: loadSignalLedger() };
  }
  const now = Date.now();
  const current = loadSignalLedger();
  const dup = current.find(
    (e) =>
      e.symbol === sym &&
      e.tf === input.tf &&
      e.side === input.side &&
      e.source === input.source &&
      now - e.createdAt < DEDUPE_MS
  );
  if (dup) {
    return { added: false, entries: current };
  }

  const entry: SignalLedgerEntry = {
    id: `${sym}-${input.tf}-${input.side}-${now}`,
    symbol: sym,
    tf: input.tf,
    horizon: input.horizon,
    side: input.side,
    source: input.source,
    setupPattern: input.setupPattern,
    action: input.action,
    entryPrice: input.entryPrice,
    stopLoss: input.stopLoss,
    target1: input.target1,
    takePct: input.takePct,
    fakeoutScore: input.fakeoutScore,
    feePctRoundTrip: input.feePctRoundTrip ?? 0.08,
    createdAt: now,
    outcome: 'OPEN',
    maxFavorablePct: 0,
    maxAdversePct: 0,
    lastPrice: input.entryPrice,
  };

  return { added: true, entries: saveSignalLedger([entry, ...current]) };
}

export function resolveLedgerWithPrices(
  priceMap: Record<string, number>
): SignalLedgerEntry[] {
  const entries = loadSignalLedger();
  if (!entries.length) return entries;
  const now = Date.now();
  let changed = false;

  const updated = entries.map((e) => {
    if (e.outcome !== 'OPEN') return e;
    const px = priceMap[e.symbol.toUpperCase()];
    if (!px || !(px > 0)) {
      if (now - e.createdAt > EXPIRE_MS) {
        changed = true;
        return { ...e, outcome: 'EXPIRED' as const, resolvedAt: now };
      }
      return e;
    }

    const dir = e.side === 'LONG' ? 1 : -1;
    const movePct = ((px - e.entryPrice) / e.entryPrice) * 100 * dir;
    const riskDist = Math.abs(e.entryPrice - e.stopLoss);
    const maxFavorablePct = Math.max(e.maxFavorablePct, movePct);
    const maxAdversePct = Math.min(e.maxAdversePct, movePct);

    const hitTarget = e.side === 'LONG' ? px >= e.target1 : px <= e.target1;
    const hitStop = e.side === 'LONG' ? px <= e.stopLoss : px >= e.stopLoss;
    const feeR =
      riskDist > 0 ? ((e.entryPrice * (e.feePctRoundTrip / 100)) / riskDist) : 0;

    if (hitTarget || hitStop) {
      changed = true;
      const exitPrice = hitTarget ? e.target1 : e.stopLoss;
      const rawR =
        riskDist > 0 ? (((exitPrice - e.entryPrice) * dir) / riskDist) : hitTarget ? 1.5 : -1;
      return {
        ...e,
        outcome: (hitTarget ? 'WIN' : 'LOSS') as LedgerOutcome,
        resolvedAt: now,
        exitPrice,
        lastPrice: px,
        maxFavorablePct: Number(maxFavorablePct.toFixed(2)),
        maxAdversePct: Number(maxAdversePct.toFixed(2)),
        rMultiple: Number((rawR - feeR).toFixed(2)),
      };
    }

    if (
      Math.abs(px - (e.lastPrice ?? 0)) / e.entryPrice > 0.0005 ||
      Math.abs(maxFavorablePct - e.maxFavorablePct) > 0.05
    ) {
      changed = true;
    }
    const unrealizedR = riskDist > 0 ? (((px - e.entryPrice) * dir) / riskDist) - feeR : 0;
    return {
      ...e,
      lastPrice: px,
      maxFavorablePct: Number(maxFavorablePct.toFixed(2)),
      maxAdversePct: Number(maxAdversePct.toFixed(2)),
      rMultiple: Number(unrealizedR.toFixed(2)),
    };
  });

  return changed ? saveSignalLedger(updated) : entries;
}

export function clearSignalLedger(): void {
  saveSignalLedger([]);
}

export function computeSignalLedgerStats(entries: SignalLedgerEntry[]): SignalLedgerStats {
  const open = entries.filter((e) => e.outcome === 'OPEN').length;
  const wins = entries.filter((e) => e.outcome === 'WIN');
  const losses = entries.filter((e) => e.outcome === 'LOSS');
  const closedArr = [...wins, ...losses];
  const closed = closedArr.length;
  const winRatePct = closed > 0 ? Math.round((wins.length / closed) * 100) : 0;
  const sumR = closedArr.reduce((acc, e) => acc + (e.rMultiple ?? 0), 0);
  const avgR = closed > 0 ? Number((sumR / closed).toFixed(2)) : 0;

  const avgWinR =
    wins.length > 0 ? wins.reduce((a, b) => a + (b.rMultiple ?? 0), 0) / wins.length : 0;
  const avgLossR =
    losses.length > 0
      ? Math.abs(losses.reduce((a, b) => a + (b.rMultiple ?? 0), 0) / losses.length)
      : 0;
  const pWin = closed > 0 ? wins.length / closed : 0;
  const expectancyR = closed > 0 ? Number((pWin * avgWinR - (1 - pWin) * avgLossR).toFixed(2)) : 0;

  const longClosed = closedArr.filter((e) => e.side === 'LONG');
  const longWins = longClosed.filter((e) => e.outcome === 'WIN').length;
  const shortClosed = closedArr.filter((e) => e.side === 'SHORT');
  const shortWins = shortClosed.filter((e) => e.outcome === 'WIN').length;

  return {
    total: entries.length,
    open,
    wins: wins.length,
    losses: losses.length,
    closed,
    winRatePct,
    avgR,
    expectancyR,
    bySide: {
      LONG: {
        closed: longClosed.length,
        wins: longWins,
        winRatePct: longClosed.length ? Math.round((longWins / longClosed.length) * 100) : 0,
      },
      SHORT: {
        closed: shortClosed.length,
        wins: shortWins,
        winRatePct: shortClosed.length ? Math.round((shortWins / shortClosed.length) * 100) : 0,
      },
    },
  };
}

export function exportSignalLedgerCsv(entries: SignalLedgerEntry[]): string {
  const header = [
    'Time',
    'Symbol',
    'TF',
    'Side',
    'Source',
    'Pattern',
    'Action',
    'Entry',
    'StopLoss',
    'Target1',
    'TakePct',
    'FakeoutScore',
    'Outcome',
    'ExitPrice',
    'RMultiple',
    'MFE%',
    'MAE%',
  ];
  const rows = entries.map((e) => [
    new Date(e.createdAt).toISOString(),
    e.symbol,
    e.tf,
    e.side,
    e.source,
    e.setupPattern || '',
    e.action,
    e.entryPrice,
    e.stopLoss,
    e.target1,
    e.takePct,
    e.fakeoutScore,
    e.outcome,
    e.exitPrice ?? '',
    e.rMultiple ?? '',
    e.maxFavorablePct,
    e.maxAdversePct,
  ]);
  return [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
}
