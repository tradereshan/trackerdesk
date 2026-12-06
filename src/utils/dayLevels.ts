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

export interface TodayOpenRangeLevels {
  open: number;
  high: number;
  low: number;
  startIdx: number;
  startTime: number;
}

export interface PeriodHighLowLevels {
  high: number;
  low: number;
  open: number;
  label: string;
}

export interface ExtendedReferenceLevels {
  day24h: DayReferenceLevels | null;
  todayOpen: TodayOpenRangeLevels | null;
  week: PeriodHighLowLevels | null;
  month: PeriodHighLowLevels | null;
  htf: PeriodHighLowLevels | null;
}

export interface DayStartAnchor {
  dayKey: string;
  price: number;
  time: number;
}

const TF_MINUTES: Record<string, number> = {
  '1s': 1 / 60,
  '1m': 1,
  '3m': 3,
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '2h': 120,
  '4h': 240,
  '6h': 360,
  '12h': 720,
  '1d': 1440,
  '1w': 10080,
  '1wk': 10080,
  '1M': 43200,
};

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

export function resolveLargerCandleTf(
  currentTf: string,
  preferred: string | undefined,
  src: SymbolSource
): string {
  const pref = (preferred || 'auto').trim();
  if (pref && pref !== 'auto') {
    if (src === 'nse') {
      return pref === '1w' || pref === '1wk' ? '1wk' : pref === '1M' ? '1M' : '1d';
    }
    if (src === 'yf') {
      if (pref === '1w' || pref === '1wk') return '1wk';
      if (pref === '1M') return '1M';
      if (pref === '4h') return '4h';
      if (['15m', '30m', '1h', '1d'].includes(pref)) return pref;
      return '1d';
    }
    return pref === '1wk' ? '1w' : pref;
  }

  // Auto: pick natural next higher timeframe
  const mins = TF_MINUTES[currentTf] ?? 60;
  if (src === 'nse') {
    return mins < 1440 ? '1d' : mins < 10080 ? '1wk' : '1M';
  }
  if (mins <= 3) return '15m';
  if (mins <= 5) return '1h';
  if (mins <= 15) return '4h';
  if (mins <= 60) return src === 'bn' ? '4h' : '1d';
  if (mins < 1440) return '1d';
  if (mins < 10080) return src === 'bn' ? '1w' : '1wk';
  return '1M';
}

export function formatHtfBadgeLabel(tf: string): string {
  if (tf === '1wk' || tf === '1w') return '1W';
  if (tf === '1M') return '1M';
  return tf.toUpperCase();
}

function getIsoWeekKey(ms: number, useUtc: boolean): string {
  const d = new Date(useUtc ? ms : ms + 19_800_000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const date = d.getUTCDate();
  const day = d.getUTCDay(); // 0 = Sun ... 6 = Sat
  const diffToMon = (day + 6) % 7;
  const mon = new Date(Date.UTC(year, month, date - diffToMon));
  return `${mon.getUTCFullYear()}-${String(mon.getUTCMonth() + 1).padStart(2, '0')}-${String(mon.getUTCDate()).padStart(2, '0')}`;
}

function getMonthKey(ms: number, useUtc: boolean): string {
  const d = new Date(useUtc ? ms : ms + 19_800_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getDayKey(ms: number, useUtc: boolean): string {
  if (!useUtc) return indiaDayKey(ms);
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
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
  if (tf === '1d' || tf === '1wk' || tf === '1w' || tf === '1M') {
    return { idx: n - 1, foundBoundary: true };
  }

  if (src === 'bn') {
    // Crypto daily candle opens at 00:00 UTC
    const todayUtc = getDayKey(lastBar.t, true);
    for (let i = n - 1; i > 0; i--) {
      if (getDayKey(candles[i - 1].t, true) !== todayUtc) {
        return { idx: i, foundBoundary: true };
      }
    }
    const d0 = new Date(candles[0].t);
    const atUtcMidnight = d0.getUTCHours() === 0 && d0.getUTCMinutes() <= 35;
    return { idx: 0, foundBoundary: atUtcMidnight };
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

  if (tf === '1d' || tf === '1wk' || tf === '1w' || tf === '1M') {
    const prevBar = n >= 2 ? candles[n - 2] : null;
    open24h = prevBar && prevBar.c > 0 ? prevBar.c : lastBar.o;
    chg24hPct = open24h > 0 ? ((lastBar.c - open24h) / open24h) * 100 : null;
    high24h = lastBar.h;
    low24h = lastBar.l;
    label24h = tf === '1wk' || tf === '1w' ? '1W' : tf === '1M' ? '1M' : '24h';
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

export function computeTodayOpenRange(params: {
  candles: Candle[];
  dailyCandles?: Candle[];
  sym: string;
  src: SymbolSource;
  tf: string;
}): TodayOpenRangeLevels | null {
  const { candles, dailyCandles, sym, src, tf } = params;
  const n = candles.length;
  if (!n) return null;
  const lastBar = candles[n - 1];
  const useUtc = src === 'bn';

  const latestDaily =
    dailyCandles && dailyCandles.length > 0 ? dailyCandles[dailyCandles.length - 1] : null;
  const { idx, foundBoundary } = findDayStartInCandles(candles, sym.trim().toUpperCase(), src, tf);

  let open = lastBar.o;
  let high = lastBar.h;
  let low = lastBar.l;
  let startIdx = foundBoundary ? idx : -1;
  let startTime = idx >= 0 ? candles[idx].t : lastBar.t;

  // Prefer intraday scan when boundary is cleanly present in active chart bars
  if (foundBoundary && idx >= 0 && idx < n) {
    open = candles[idx].o;
    startTime = candles[idx].t;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = idx; i < n; i++) {
      if (candles[i].h > hi) hi = candles[i].h;
      if (candles[i].l < lo) lo = candles[i].l;
    }
    high = Number.isFinite(hi) ? hi : lastBar.h;
    low = Number.isFinite(lo) ? lo : lastBar.l;
  }

  if (latestDaily) {
    const sameDay = getDayKey(latestDaily.t, useUtc) === getDayKey(lastBar.t, useUtc);
    if (sameDay) {
      if (!foundBoundary || idx < 0) {
        open = latestDaily.o;
        startTime = latestDaily.t;
        startIdx = candles.findIndex((b) => b.t >= latestDaily.t);
      }
      high = Math.max(high, latestDaily.h, lastBar.h, lastBar.c);
      low = Math.min(low, latestDaily.l, lastBar.l, lastBar.c);
    }
  }

  high = Math.max(high, lastBar.c);
  low = Math.min(low, lastBar.c);

  return { open, high, low, startIdx, startTime };
}

export function computePeriodHighLow(params: {
  candles: Candle[];
  dailyCandles?: Candle[];
  src: SymbolSource;
  period: 'week' | 'month';
}): PeriodHighLowLevels | null {
  const { candles, dailyCandles, src, period } = params;
  const n = candles.length;
  if (!n) return null;
  const lastBar = candles[n - 1];
  const useUtc = src === 'bn';

  const sourceBars = dailyCandles && dailyCandles.length > 0 ? dailyCandles : candles;
  const refTime = lastBar.t;
  const targetKey =
    period === 'week' ? getIsoWeekKey(refTime, useUtc) : getMonthKey(refTime, useUtc);

  let hi = -Infinity;
  let lo = Infinity;
  let open = NaN;
  let matched = false;

  for (let i = 0; i < sourceBars.length; i++) {
    const b = sourceBars[i];
    const key = period === 'week' ? getIsoWeekKey(b.t, useUtc) : getMonthKey(b.t, useUtc);
    if (key === targetKey) {
      matched = true;
      if (!Number.isFinite(open)) open = b.o;
      if (b.h > hi) hi = b.h;
      if (b.l < lo) lo = b.l;
    }
  }

  // Merge active chart candles belonging to the same period so live ticks are always reflected
  for (let i = n - 1; i >= 0; i--) {
    const b = candles[i];
    const key = period === 'week' ? getIsoWeekKey(b.t, useUtc) : getMonthKey(b.t, useUtc);
    if (key !== targetKey) break;
    matched = true;
    if (!Number.isFinite(open)) open = b.o;
    if (b.h > hi) hi = b.h;
    if (b.l < lo) lo = b.l;
  }

  if (!matched || !Number.isFinite(hi) || !Number.isFinite(lo)) return null;

  hi = Math.max(hi, lastBar.c);
  lo = Math.min(lo, lastBar.c);

  return {
    high: hi,
    low: lo,
    open: Number.isFinite(open) ? open : lastBar.o,
    label: period === 'week' ? 'WK' : 'MO',
  };
}

export function computeLargerTfCandleLevels(params: {
  candles: Candle[];
  htfCandles?: Candle[];
  dailyCandles?: Candle[];
  resolvedTf: string;
  src: SymbolSource;
}): PeriodHighLowLevels | null {
  const { candles, htfCandles, dailyCandles, resolvedTf, src } = params;
  if (!candles.length) return null;
  const lastBar = candles[candles.length - 1];
  const label = formatHtfBadgeLabel(resolvedTf);

  if (resolvedTf === '1M') {
    const m = computePeriodHighLow({ candles, dailyCandles, src, period: 'month' });
    return m ? { ...m, label } : null;
  }

  if (resolvedTf === '1w' || resolvedTf === '1wk') {
    if (htfCandles && htfCandles.length > 0) {
      const latest = htfCandles[htfCandles.length - 1];
      return {
        high: Math.max(latest.h, lastBar.h, lastBar.c),
        low: Math.min(latest.l, lastBar.l, lastBar.c),
        open: latest.o,
        label,
      };
    }
    const w = computePeriodHighLow({ candles, dailyCandles, src, period: 'week' });
    return w ? { ...w, label } : null;
  }

  if (resolvedTf === '1d') {
    const srcArr = dailyCandles && dailyCandles.length > 0 ? dailyCandles : htfCandles;
    if (srcArr && srcArr.length > 0) {
      const latest = srcArr[srcArr.length - 1];
      let hi = latest.h;
      let lo = latest.l;
      for (let i = candles.length - 1; i >= 0; i--) {
        if (candles[i].t < latest.t) break;
        if (candles[i].h > hi) hi = candles[i].h;
        if (candles[i].l < lo) lo = candles[i].l;
      }
      return {
        high: Math.max(hi, lastBar.c),
        low: Math.min(lo, lastBar.c),
        open: latest.o,
        label,
      };
    }
  }

  // Handle 4h on Yahoo (synthesized from 1h bars if htfCandles has 1h bars)
  if (resolvedTf === '4h' && src === 'yf' && htfCandles && htfCandles.length > 0) {
    const bucketMs = 4 * 3_600_000;
    const targetBucket = Math.floor(lastBar.t / bucketMs) * bucketMs;
    let hi = -Infinity;
    let lo = Infinity;
    let open = NaN;
    for (const b of htfCandles) {
      if (Math.floor(b.t / bucketMs) * bucketMs === targetBucket) {
        if (!Number.isFinite(open)) open = b.o;
        if (b.h > hi) hi = b.h;
        if (b.l < lo) lo = b.l;
      }
    }
    for (let i = candles.length - 1; i >= 0; i--) {
      if (candles[i].t < targetBucket) break;
      if (!Number.isFinite(open)) open = candles[i].o;
      if (candles[i].h > hi) hi = candles[i].h;
      if (candles[i].l < lo) lo = candles[i].l;
    }
    if (Number.isFinite(hi) && Number.isFinite(lo)) {
      return {
        high: Math.max(hi, lastBar.c),
        low: Math.min(lo, lastBar.c),
        open: Number.isFinite(open) ? open : lastBar.o,
        label,
      };
    }
  }

  if (htfCandles && htfCandles.length > 0) {
    const latest = htfCandles[htfCandles.length - 1];
    const mins = TF_MINUTES[resolvedTf] ?? 60;
    const bucketMs = Math.max(60_000, mins * 60_000);
    const barEnd = latest.t + bucketMs;
    let hi = latest.h;
    let lo = latest.l;
    // Merge intraday chart candles inside the active HTF candle window
    for (let i = candles.length - 1; i >= 0; i--) {
      const b = candles[i];
      if (b.t < latest.t) break;
      if (b.t <= barEnd) {
        if (b.h > hi) hi = b.h;
        if (b.l < lo) lo = b.l;
      }
    }
    return {
      high: Math.max(hi, lastBar.c),
      low: Math.min(lo, lastBar.c),
      open: latest.o,
      label,
    };
  }

  // Pure fallback using current chart candles grouped into bucketMs
  const mins = TF_MINUTES[resolvedTf] ?? 240;
  const bucketMs = Math.max(60_000, mins * 60_000);
  const bucketStart = Math.floor(lastBar.t / bucketMs) * bucketMs;
  let hi = -Infinity;
  let lo = Infinity;
  let open = lastBar.o;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i].t < bucketStart) break;
    open = candles[i].o;
    if (candles[i].h > hi) hi = candles[i].h;
    if (candles[i].l < lo) lo = candles[i].l;
  }
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null;
  return { high: hi, low: lo, open, label };
}

export function formatRefLabel(
  prefix: string,
  levelPrice: number,
  currentPrice: number,
  showPct: boolean,
  compactPct = false
): string {
  const diff = currentPrice - levelPrice;
  const deltaStr = formatPriceChange(diff, currentPrice);
  const head = prefix ? `${prefix} ${deltaStr}` : deltaStr;
  if (!showPct || !Number.isFinite(levelPrice) || levelPrice === 0) return head;
  const pct = (diff / Math.abs(levelPrice)) * 100;
  if (!Number.isFinite(pct)) return head;
  const dec = compactPct || Math.abs(pct) >= 10 ? 1 : 2;
  const pctStr = `${pct > 0 ? '+' : pct < 0 ? '-' : ''}${Math.abs(pct).toFixed(dec)}%`;
  return `${head} (${pctStr})`;
}

export function formatOffscreenRefBadge(
  prefix: string,
  levelPrice: number,
  currentPrice: number,
  showPct: boolean,
  arrow: '▲' | '▼'
): string {
  const tag = prefix || '24h';
  if (showPct && Number.isFinite(levelPrice) && levelPrice !== 0) {
    const pct = ((currentPrice - levelPrice) / Math.abs(levelPrice)) * 100;
    if (Number.isFinite(pct)) {
      const dec = Math.abs(pct) >= 10 ? 1 : 2;
      const pctStr = `${pct > 0 ? '+' : pct < 0 ? '-' : ''}${Math.abs(pct).toFixed(dec)}%`;
      return `${arrow} ${tag} ${pctStr}`;
    }
  }
  return `${arrow} ${tag} ${formatPriceChange(currentPrice - levelPrice, currentPrice)}`;
}

export function computePreviousDayLevels(params: {
  candles: Candle[];
  dailyCandles?: Candle[];
  src: SymbolSource;
}): { open: number; high: number; low: number; close: number } | null {
  const { candles, dailyCandles, src } = params;
  const n = candles.length;
  if (!n) return null;
  const lastBar = candles[n - 1];
  const useUtc = src === 'bn';
  const todayKey = getDayKey(lastBar.t, useUtc);

  if (dailyCandles && dailyCandles.length >= 2) {
    for (let i = dailyCandles.length - 1; i >= 0; i--) {
      const b = dailyCandles[i];
      if (getDayKey(b.t, useUtc) !== todayKey) {
        return { open: b.o, high: b.h, low: b.l, close: b.c };
      }
    }
  }

  // Fallback: scan intraday candles for most recent day key != todayKey
  let prevKey = '';
  let hi = -Infinity;
  let lo = Infinity;
  let open = NaN;
  let close = NaN;
  for (let i = n - 1; i >= 0; i--) {
    const b = candles[i];
    const k = getDayKey(b.t, useUtc);
    if (k === todayKey) continue;
    if (!prevKey) {
      prevKey = k;
      close = b.c;
    } else if (k !== prevKey) {
      break;
    }
    open = b.o;
    if (b.h > hi) hi = b.h;
    if (b.l < lo) lo = b.l;
  }

  if (!prevKey || !Number.isFinite(hi) || !Number.isFinite(lo)) return null;
  return {
    open: Number.isFinite(open) ? open : close,
    high: hi,
    low: lo,
    close: Number.isFinite(close) ? close : open,
  };
}

export function computePreviousPeriodHighLow(params: {
  candles: Candle[];
  dailyCandles?: Candle[];
  src: SymbolSource;
  period: 'week' | 'month';
}): PeriodHighLowLevels | null {
  const { candles, dailyCandles, src, period } = params;
  const n = candles.length;
  if (!n) return null;
  const lastBar = candles[n - 1];
  const useUtc = src === 'bn';
  const sourceBars = dailyCandles && dailyCandles.length > 0 ? dailyCandles : candles;
  const currentKey =
    period === 'week' ? getIsoWeekKey(lastBar.t, useUtc) : getMonthKey(lastBar.t, useUtc);

  let prevKey = '';
  let hi = -Infinity;
  let lo = Infinity;
  let open = NaN;

  for (let i = sourceBars.length - 1; i >= 0; i--) {
    const b = sourceBars[i];
    const key = period === 'week' ? getIsoWeekKey(b.t, useUtc) : getMonthKey(b.t, useUtc);
    if (key === currentKey) continue;
    if (!prevKey) {
      prevKey = key;
    } else if (key !== prevKey) {
      break;
    }
    open = b.o;
    if (b.h > hi) hi = b.h;
    if (b.l < lo) lo = b.l;
  }

  if (!prevKey || !Number.isFinite(hi) || !Number.isFinite(lo)) return null;
  return {
    high: hi,
    low: lo,
    open: Number.isFinite(open) ? open : hi,
    label: period === 'week' ? 'PW' : 'PM',
  };
}

export function computePreviousLargerTfCandleLevels(params: {
  candles: Candle[];
  htfCandles?: Candle[];
  dailyCandles?: Candle[];
  resolvedTf: string;
  src: SymbolSource;
}): PeriodHighLowLevels | null {
  const { candles, htfCandles, dailyCandles, resolvedTf, src } = params;
  if (!candles.length) return null;
  const lastBar = candles[candles.length - 1];
  const label = `P${formatHtfBadgeLabel(resolvedTf)}`;

  if (resolvedTf === '1M') {
    const pm = computePreviousPeriodHighLow({ candles, dailyCandles, src, period: 'month' });
    return pm ? { ...pm, label } : null;
  }

  if (resolvedTf === '1w' || resolvedTf === '1wk') {
    if (htfCandles && htfCandles.length >= 2) {
      const prev = htfCandles[htfCandles.length - 2];
      return { high: prev.h, low: prev.l, open: prev.o, label };
    }
    const pw = computePreviousPeriodHighLow({ candles, dailyCandles, src, period: 'week' });
    return pw ? { ...pw, label } : null;
  }

  if (resolvedTf === '1d') {
    const srcArr = dailyCandles && dailyCandles.length >= 2 ? dailyCandles : htfCandles;
    if (srcArr && srcArr.length >= 2) {
      const pd = computePreviousDayLevels({ candles, dailyCandles: srcArr, src });
      if (pd) return { high: pd.high, low: pd.low, open: pd.open, label };
      const prev = srcArr[srcArr.length - 2];
      return { high: prev.h, low: prev.l, open: prev.o, label };
    }
    const pd = computePreviousDayLevels({ candles, src });
    return pd ? { high: pd.high, low: pd.low, open: pd.open, label } : null;
  }

  if (resolvedTf === '4h' && src === 'yf' && htfCandles && htfCandles.length >= 2) {
    const bucketMs = 4 * 3_600_000;
    const currentBucket = Math.floor(lastBar.t / bucketMs) * bucketMs;
    let prevBucket = -1;
    let hi = -Infinity;
    let lo = Infinity;
    let open = NaN;
    for (let i = htfCandles.length - 1; i >= 0; i--) {
      const b = htfCandles[i];
      const bk = Math.floor(b.t / bucketMs) * bucketMs;
      if (bk >= currentBucket) continue;
      if (prevBucket < 0) prevBucket = bk;
      else if (bk !== prevBucket) break;
      open = b.o;
      if (b.h > hi) hi = b.h;
      if (b.l < lo) lo = b.l;
    }
    if (prevBucket >= 0 && Number.isFinite(hi) && Number.isFinite(lo)) {
      return { high: hi, low: lo, open: Number.isFinite(open) ? open : hi, label };
    }
  }

  if (htfCandles && htfCandles.length >= 2) {
    const prev = htfCandles[htfCandles.length - 2];
    return { high: prev.h, low: prev.l, open: prev.o, label };
  }

  const mins = TF_MINUTES[resolvedTf] ?? 240;
  const bucketMs = Math.max(60_000, mins * 60_000);
  const currentBucket = Math.floor(lastBar.t / bucketMs) * bucketMs;
  let prevBucket = -1;
  let hi = -Infinity;
  let lo = Infinity;
  let open = NaN;
  for (let i = candles.length - 1; i >= 0; i--) {
    const b = candles[i];
    const bk = Math.floor(b.t / bucketMs) * bucketMs;
    if (bk >= currentBucket) continue;
    if (prevBucket < 0) prevBucket = bk;
    else if (bk !== prevBucket) break;
    open = b.o;
    if (b.h > hi) hi = b.h;
    if (b.l < lo) lo = b.l;
  }
  if (prevBucket < 0 || !Number.isFinite(hi) || !Number.isFinite(lo)) return null;
  return { high: hi, low: lo, open: Number.isFinite(open) ? open : hi, label };
}

