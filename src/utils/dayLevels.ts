import { Candle, SymbolSource } from '../types';
import { MiniTickerEntry } from '../services/binanceWs';
import { indiaDayKey, timeParts } from './format';

export interface DayReferenceLevels {
  high24h: number;
  low24h: number;
  open24h: number;
  chg24hPct: number | null;
  rangePct: number;
  posPct: number;
  label24h: string;
  dayStartPrice: number;
  dayStartIdx: number;
  dayStartTime: number;
}

export interface DayStartAnchor {
  dayKey: string;
  price: number;
  time: number;
}

export function formatPriceChange(diff: number, refPrice: number): string {
  if (!Number.isFinite(diff)) return '—';
  const a = Math.abs(diff);
  if (a < 1e-12) return '0.00';
  const sign = diff > 0 ? '+' : '-';
  const ref = Math.abs(refPrice || diff);
  if (ref < 0.01) {
    return `${sign}${Number(a.toPrecision(4))}`;
  }
  let decimals = 2;
  if (ref >= 10000) decimals = a >= 100 ? 0 : a >= 1 ? 1 : 2;
  else if (ref >= 1000) decimals = a >= 100 ? 1 : 2;
  else if (ref >= 10) decimals = 2;
  else if (ref >= 1) decimals = a >= 0.1 ? 2 : 3;
  else decimals = 4;

  const formatted = a.toLocaleString('en-IN', {
    minimumFractionDigits: Math.min(2, decimals),
    maximumFractionDigits: decimals,
  });
  return `${sign}${formatted}`;
}

export function findDayStartInCandles(
  candles: Candle[],
  sym: string,
  src: SymbolSource,
  tf: string
): { idx: number; foundBoundary: boolean } {
  const n = candles.length;
  if (!n) return { idx: -1, foundBoundary: false };
  const lastBar = candles[n - 1];
  if (tf === '1d' || tf === '1wk') {
    return { idx: n - 1, foundBoundary: true };
  }

  const isEquitySessionSrc =
    src === 'nse' || (src === 'yf' && !/=X$|=F$/i.test(sym));
  const todayKey = indiaDayKey(lastBar.t);

  if (isEquitySessionSrc) {
    for (let i = n - 1; i > 0; i--) {
      if (lastBar.t - candles[i].t > 28 * 3_600_000) break;
      if (candles[i].t - candles[i - 1].t >= 4 * 3_600_000) {
        return { idx: i, foundBoundary: true };
      }
    }
  }

  for (let i = n - 1; i > 0; i--) {
    if (indiaDayKey(candles[i - 1].t) !== todayKey) {
      return { idx: i, foundBoundary: true };
    }
  }

  // All bars belong to today; check if bar 0 is right at 00:00 IST (within 35m) or equity session start
  const tp0 = timeParts(candles[0].t);
  const atMidnight = tp0.hour === 0 && tp0.minute <= 35;
  return { idx: 0, foundBoundary: atMidnight || isEquitySessionSrc };
}

export function computeDayReferenceLevels(params: {
  candles: Candle[];
  sym: string;
  src: SymbolSource;
  tf?: string;
  bnTicker?: MiniTickerEntry | null;
  fallbackDayStart?: DayStartAnchor | null;
}): DayReferenceLevels | null {
  const { candles, sym, src, tf = '1h', fallbackDayStart = null } = params;
  const cleanSym = sym.trim().toUpperCase();
  const n = candles.length;
  const lastBar = n ? candles[n - 1] : null;

  if (!lastBar) {
    return null;
  }

  let high24h: number;
  let low24h: number;
  let open24h: number;
  let chg24hPct: number | null;
  let label24h = '24h';

  if (tf === '1d' || tf === '1wk') {
    const prevBar = n >= 2 ? candles[n - 2] : null;
    open24h = prevBar && prevBar.c > 0 ? prevBar.c : lastBar.o;
    chg24hPct = open24h > 0 ? ((lastBar.c - open24h) / open24h) * 100 : null;
    high24h = lastBar.h;
    low24h = lastBar.l;
    label24h = tf === '1wk' ? '1W' : '24h';
  } else {
    // Calculate 24h high/low strictly from chart candle timestamps (x-axis time)
    const cutoff = lastBar.t - 86_400_000;
    let hi = -Infinity;
    let lo = Infinity;
    let firstInIdx = n - 1;
    for (let i = n - 1; i >= 0; i--) {
      const c = candles[i];
      if (c.t < cutoff) break;
      firstInIdx = i;
      if (c.h > hi) hi = c.h;
      if (c.l < lo) lo = c.l;
    }
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) {
      hi = Math.max(...candles.map((c) => c.h));
      lo = Math.min(...candles.map((c) => c.l));
    }
    const prevBeforeWindow = firstInIdx > 0 ? candles[firstInIdx - 1] : null;
    open24h =
      prevBeforeWindow && prevBeforeWindow.c > 0
        ? prevBeforeWindow.c
        : candles[firstInIdx]?.o || lastBar.o;
    chg24hPct = open24h > 0 ? ((lastBar.c - open24h) / open24h) * 100 : null;
    high24h = hi;
    low24h = lo;
  }

  const rangePct = low24h > 0 ? ((high24h - low24h) / low24h) * 100 : 0;
  const posPct =
    high24h > low24h
      ? Math.max(0, Math.min(100, ((lastBar.c - low24h) / (high24h - low24h)) * 100))
      : 50;

  const { idx, foundBoundary } = findDayStartInCandles(candles, cleanSym, src, tf);
  const todayKey = indiaDayKey(lastBar.t);

  let dayStartIdx = idx;
  let dayStartPrice = candles[Math.max(0, idx)].o;
  let dayStartTime = candles[Math.max(0, idx)].t;

  if (!foundBoundary) {
    if (fallbackDayStart && fallbackDayStart.dayKey === todayKey) {
      dayStartIdx = -1;
      dayStartPrice = fallbackDayStart.price;
      dayStartTime = fallbackDayStart.time;
    } else {
      dayStartIdx = -1;
    }
  }

  return {
    high24h,
    low24h,
    open24h,
    chg24hPct,
    rangePct,
    posPct,
    label24h,
    dayStartPrice,
    dayStartIdx,
    dayStartTime,
  };
}
