import { Candle, FastInfoRow, MacroSignal, NseRangeConfig } from '../types';
import { ASSETS, MACRO_GROUP_LABEL, MACRO_NAME, YF_TF } from './symbols';
import { istStamp, localISODate, parseCSV, parseLiteralList, readStorageJson, writeStorageJson } from '../utils/format';
import { MAX_ALERT_AGE_MS, getMacroSignalAlarmKey, isPreferredAlertSymbol, normalizeAlarmSymbol } from '../utils/alertDedupe';
import { evaluateIndiaPerspective } from '../utils/indiaMacroLens';

export const MK = {
  spot: {
    rest: ['https://api.binance.com', 'https://data-api.binance.vision'],
    path: '/api/v3',
    ws: ['wss://stream.binance.com:9443', 'wss://data-stream.binance.vision'],
    idx: 0,
    wsIdx: 0,
  },
  fut: {
    rest: ['https://fapi.binance.com'],
    path: '/fapi/v1',
    ws: ['wss://fstream.binance.com'],
    idx: 0,
    wsIdx: 0,
  },
};

export const YF_API = 'https://eshan6704-marketapi2.hf.space';
export const NSE_DATA_BASE = `${YF_API}/api/`;
export const SNAP_URL = `${YF_API}/fastinfo/table`;
export const NIFTY_INDICES_URL = `${NSE_DATA_BASE}indices?filter=true`;
export const BHAVCOPY_BASE = `${NSE_DATA_BASE}bhavcopy/`;
export const CIRCULARS_BASE = `${NSE_DATA_BASE}nse_circulars`;
export const NSE_API = `${NSE_DATA_BASE}stock_hist/`;
export const DERIBIT_API = 'https://www.deribit.com/api/v2/public';
export const SNAP_STALE_AFTER_MS = 45000;

const IN_FLIGHT = new Map<string, Promise<unknown>>();
const TTL_CACHE = new Map<string, { at: number; val: unknown }>();
const EXCHANGE_INFO_TTL_MS = 12 * 60 * 60 * 1000;
const EXCHANGE_INFO_KEY_PREFIX = 'td-bn-exinfo-v1-';

function coalesceInFlight<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = IN_FLIGHT.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = loader().finally(() => {
    if (IN_FLIGHT.get(key) === p) IN_FLIGHT.delete(key);
  });
  IN_FLIGHT.set(key, p);
  return p;
}

function getCachedValue<T>(key: string, ttlMs: number): T | undefined {
  const hit = TTL_CACHE.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > ttlMs) {
    TTL_CACHE.delete(key);
    return undefined;
  }
  return hit.val as T;
}

function setBoundedCache<T>(map: Map<string, T>, key: string, val: T, maxEntries = 100) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

interface SlimExchangeSymbol {
  s: string;
  b: string;
  c?: string;
}

function readSlimExchangeInfo(market: 'spot' | 'fut') {
  const raw = readStorageJson<{ at?: number; list?: SlimExchangeSymbol[] } | null>(
    `${EXCHANGE_INFO_KEY_PREFIX}${market}`,
    null
  );
  if (!raw || typeof raw.at !== 'number' || !Array.isArray(raw.list)) return undefined;
  if (Date.now() - raw.at > EXCHANGE_INFO_TTL_MS) return undefined;
  return {
    symbols: raw.list.map((x) => ({
      symbol: x.s,
      baseAsset: x.b,
      quoteAsset: 'USDT',
      status: 'TRADING',
      contractType: x.c,
    })),
  };
}

function writeSlimExchangeInfo(market: 'spot' | 'fut', info: unknown) {
  const syms = (info as { symbols?: { symbol?: string; baseAsset?: string; quoteAsset?: string; status?: string; contractType?: string }[] })?.symbols;
  if (!Array.isArray(syms)) return;
  const list: SlimExchangeSymbol[] = [];
  for (const s of syms) {
    if (s.quoteAsset !== 'USDT' || s.status !== 'TRADING' || !s.symbol || !s.baseAsset) continue;
    if (market === 'fut' && s.contractType !== 'PERPETUAL' && s.contractType !== 'TRADIFI_PERPETUAL') continue;
    list.push(s.contractType ? { s: s.symbol, b: s.baseAsset, c: s.contractType } : { s: s.symbol, b: s.baseAsset });
  }
  if (list.length) {
    writeStorageJson(`${EXCHANGE_INFO_KEY_PREFIX}${market}`, { at: Date.now(), list });
  }
}

export async function binanceRest<T = unknown>(market: 'spot' | 'fut', path: string): Promise<T> {
  const isExchangeInfo = path === '/exchangeInfo';
  const ttlMs = isExchangeInfo
    ? EXCHANGE_INFO_TTL_MS
    : path.startsWith('/klines')
      ? 8000
      : path.startsWith('/ticker/24hr')
        ? 10000
        : 0;
  const cacheKey = `bn:${market}:${path}`;

  if (ttlMs > 0) {
    const cached = getCachedValue<T>(cacheKey, ttlMs);
    if (cached !== undefined) return cached;
    if (isExchangeInfo) {
      const stored = readSlimExchangeInfo(market);
      if (stored) {
        setBoundedCache(TTL_CACHE, cacheKey, { at: Date.now(), val: stored }, 120);
        return stored as unknown as T;
      }
    }
  }

  return coalesceInFlight<T>(cacheKey, async () => {
    const cfg = MK[market];
    for (let k = 0; k < cfg.rest.length; k++) {
      const j = (cfg.idx + k) % cfg.rest.length;
      try {
        const r = await fetch(cfg.rest[j] + cfg.path + path);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        cfg.idx = j;
        const data = (await r.json()) as T;
        if (ttlMs > 0) {
          setBoundedCache(TTL_CACHE, cacheKey, { at: Date.now(), val: data }, 120);
          if (isExchangeInfo) writeSlimExchangeInfo(market, data);
        }
        return data;
      } catch {
        // try next mirror
      }
    }
    throw new Error(`${market} endpoints failed`);
  });
}

const FASTEST_BN_FEED = new Map<string, { market: 'spot' | 'fut'; rttMs: number; at: number }>();
const FASTEST_BN_TTL_MS = 5 * 60 * 1000;

export function getCachedBestBinanceMarket(sym: string, fallback: 'spot' | 'fut' = 'spot'): 'spot' | 'fut' {
  const hit = FASTEST_BN_FEED.get(sym.trim().toUpperCase());
  return hit ? hit.market : fallback;
}

export async function fetchFastestBinanceKlines(
  sym: string,
  tf: string,
  limit = 500,
  endTime?: number,
  preferredMarket?: 'spot' | 'fut'
): Promise<{ market: 'spot' | 'fut'; candles: Candle[] }> {
  const cleanSym = sym.trim().toUpperCase();
  const et = endTime && Number.isFinite(endTime) ? `&endTime=${Math.floor(endTime)}` : '';
  const query = `/klines?symbol=${encodeURIComponent(cleanSym)}&interval=${encodeURIComponent(tf)}&limit=${limit}${et}`;
  const knownAsset = ASSETS.find((a) => a.s === cleanSym);
  const desiredMarket: 'spot' | 'fut' =
    preferredMarket || (knownAsset?.m === 'fut' ? 'fut' : 'spot');
  const cachedEntry = FASTEST_BN_FEED.get(cleanSym);

  // Use recent cached market only if it matches desired market or desired wasn't forced
  if (
    cachedEntry &&
    Date.now() - cachedEntry.at < FASTEST_BN_TTL_MS &&
    (!preferredMarket && (knownAsset?.m === 'fut' || cachedEntry.market === 'spot'))
  ) {
    const primary = cachedEntry.market;
    const alt: 'spot' | 'fut' = primary === 'spot' ? 'fut' : 'spot';
    try {
      const raw = await binanceRest<unknown[][]>(primary, query);
      if (Array.isArray(raw) && raw.length) {
        return { market: primary, candles: raw.map(parseBinanceKline) };
      }
    } catch {
      // fall through to alt or full race
    }
    try {
      const rawAlt = await binanceRest<unknown[][]>(alt, query);
      if (Array.isArray(rawAlt) && rawAlt.length) {
        FASTEST_BN_FEED.set(cleanSym, { market: alt, rttMs: 0, at: Date.now() });
        return { market: alt, candles: rawAlt.map(parseBinanceKline) };
      }
    } catch {
      // fall through to parallel race
    }
  }

  const raceMarketMirrors = async (m: 'spot' | 'fut') => {
    const cfg = MK[m];
    const ac = new AbortController();
    const t0 = performance.now();
    try {
      const winner = await Promise.any(
        cfg.rest.map(async (base, restIdx) => {
          const r = await fetch(`${base}${cfg.path}${query}`, { signal: ac.signal });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const raw = (await r.json()) as unknown[][];
          if (!Array.isArray(raw) || !raw.length) throw new Error('Empty klines');
          return {
            market: m,
            restIdx,
            rttMs: Math.max(1, Math.round(performance.now() - t0)),
            candles: raw.map(parseBinanceKline),
          };
        })
      );
      ac.abort();
      MK[m].idx = winner.restIdx;
      FASTEST_BN_FEED.set(cleanSym, {
        market: winner.market,
        rttMs: winner.rttMs,
        at: Date.now(),
      });
      return { market: winner.market, candles: winner.candles };
    } catch {
      ac.abort();
      throw new Error(`${m} klines failed`);
    }
  };

  // Race primary market mirrors first (Spot preferred for Spot-capable pairs so WS streams stay fast & complete),
  // falling back immediately to the alternate market (e.g. Futures-only TradFi / perpetual pairs).
  const order: ('spot' | 'fut')[] = desiredMarket === 'fut' ? ['fut', 'spot'] : ['spot', 'fut'];
  const raceKey = `bn-race:${cleanSym}:${tf}:${limit}:${endTime ?? 'live'}:${desiredMarket}`;
  return coalesceInFlight(raceKey, async () => {
    for (const m of order) {
      try {
        return await raceMarketMirrors(m);
      } catch {
        // try alternate market
      }
    }
    throw new Error(`No active Binance crypto feed found for ${cleanSym}`);
  });
}

export const parseBinanceKline = (k: unknown[]): Candle => ({
  t: Number(k[0]),
  o: Number(k[1]),
  h: Number(k[2]),
  l: Number(k[3]),
  c: Number(k[4]),
  v: Number(k[5]),
  closed: Number(k[6]) < Date.now(),
});

export async function fetchYahooKlines(sym: string, tf: string, limit = 500): Promise<Candle[]> {
  const c = YF_TF[tf];
  if (!c) throw new Error(`Unsupported Yahoo timeframe: ${tf}`);
  const key = `yf:${sym}:${c[0]}:${c[1]}:${limit}`;
  const cached = getCachedValue<Candle[]>(key, 45_000);
  if (cached) return cached;

  return coalesceInFlight<Candle[]>(key, async () => {
    const r = await fetch(`${YF_API}/api/yf_history/${encodeURIComponent(sym)}?period=${c[1]}&interval=${c[0]}`);
    if (!r.ok) throw new Error(`Yahoo API HTTP ${r.status}`);
    const out: Candle[] = [];
    for (const x of parseCSV(await r.text())) {
      const rawDate = String(x.datetime ?? x.date ?? '').trim();
      if (!rawDate) continue;
      const t = Date.parse(rawDate.replace(' ', 'T'));
      const rawClose = String(x.close ?? '').trim();
      const rawOpen = String(x.open ?? '').trim();
      const rawHigh = String(x.high ?? '').trim();
      const rawLow = String(x.low ?? '').trim();
      if (!rawClose || !rawOpen || !rawHigh || !rawLow) continue;
      const cl = Number(rawClose);
      const op = Number(rawOpen);
      const hi = Number(rawHigh);
      const lo = Number(rawLow);
      if (
        !Number.isFinite(t) ||
        !Number.isFinite(cl) ||
        cl <= 0 ||
        !Number.isFinite(op) ||
        op <= 0 ||
        !Number.isFinite(hi) ||
        hi <= 0 ||
        !Number.isFinite(lo) ||
        lo <= 0
      ) {
        continue;
      }
      out.push({
        t,
        o: op,
        h: Math.max(hi, op, cl),
        l: Math.min(lo, op, cl),
        c: cl,
        v: Number(x.volume) || 0,
        closed: true,
      });
    }
    if (!out.length) throw new Error('Empty Yahoo history');
    const sliced = out.slice(-limit);
    setBoundedCache(TTL_CACHE, key, { at: Date.now(), val: sliced }, 120);
    return sliced;
  });
}

/* ---------- NSE date presets & parser ---------- */
export const NSE_PRESETS: [string, string][] = [
  ['ytd', 'Year to date'],
  ['mtd', 'This month'],
  ['qtd', 'This quarter'],
  ['fy', 'This FY (Apr–Mar)'],
  ['wtd', 'This week'],
  ['1m', 'Last 1 month'],
  ['3m', 'Last 3 months'],
  ['6m', 'Last 6 months'],
  ['1y', 'Last 1 year'],
  ['2y', 'Last 2 years'],
  ['3y', 'Last 3 years'],
  ['5y', 'Last 5 years'],
  ['lm', 'Last month'],
  ['lq', 'Last quarter'],
  ['lfy', 'Last FY'],
  ['custom', 'Custom'],
];

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dmy = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
};

export function nsePresetRange(id: string): { start: string; end: string } {
  const t = new Date(),
    y = t.getFullYear(),
    m = t.getMonth(),
    d = t.getDate();
  let s = new Date(y, 0, 1),
    e = new Date(y, m, d);
  switch (id) {
    case 'mtd':
      s = new Date(y, m, 1);
      break;
    case 'qtd':
      s = new Date(y, Math.floor(m / 3) * 3, 1);
      break;
    case 'fy':
      s = new Date(m >= 3 ? y : y - 1, 3, 1);
      break;
    case 'wtd':
      s = new Date(y, m, d - ((t.getDay() + 6) % 7));
      break;
    case '1m':
      s = new Date(y, m - 1, d);
      break;
    case '3m':
      s = new Date(y, m - 3, d);
      break;
    case '6m':
      s = new Date(y, m - 6, d);
      break;
    case '1y':
      s = new Date(y, m, d - 364);
      break;
    case '2y':
      s = new Date(y - 2, m, d);
      break;
    case '3y':
      s = new Date(y - 3, m, d);
      break;
    case '5y':
      s = new Date(y - 5, m, d);
      break;
    case 'lm':
      s = new Date(y, m - 1, 1);
      e = new Date(y, m, 0);
      break;
    case 'lq': {
      const q = Math.floor(m / 3) * 3;
      s = new Date(y, q - 3, 1);
      e = new Date(y, q, 0);
      break;
    }
    case 'lfy': {
      const fy = m >= 3 ? y : y - 1;
      s = new Date(fy - 1, 3, 1);
      e = new Date(fy, 3, 0);
      break;
    }
  }
  return { start: localISODate(s), end: localISODate(e) };
}

export const nseDefault = (series = 'EQ'): NseRangeConfig => ({
  preset: 'ytd',
  ...nsePresetRange('ytd'),
  series,
});

export function countNseChunks(start: string, end: string): number {
  const s = new Date(start + 'T00:00:00');
  const e = new Date(end + 'T00:00:00');
  if (!(s <= e)) return 0;
  let n = 0;
  for (let a = s; a <= e; ) {
    const nxt = addDays(a, 364);
    const b = nxt > e ? e : nxt;
    n++;
    a = addDays(b, 1);
  }
  return n;
}

const MONS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function parseNseDate(raw: string): { ds: string; t: number } | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  // Match DD-Mon-YYYY or DD-Mon-YY
  let m = /^(\d{1,2})[-/\s]([A-Za-z]{3,})[-/\s](\d{2,4})$/.exec(s);
  if (m) {
    const mon = MONS[m[2].slice(0, 3).toLowerCase()];
    if (mon) {
      const yr = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      const dd = String(Number(m[1])).padStart(2, '0');
      const mm = String(mon).padStart(2, '0');
      const ds = `${yr}-${mm}-${dd}`;
      const t = Date.UTC(yr, mon - 1, Number(m[1]), 10, 0, 0);
      return { ds, t };
    }
  }
  // Match YYYY-MM-DD
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) {
    const ds = `${m[1]}-${m[2]}-${m[3]}`;
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 10, 0, 0);
    return { ds, t };
  }
  // Match DD-MM-YYYY
  m = /^(\d{2})-(\d{2})-(\d{4})/.exec(s);
  if (m) {
    const ds = `${m[3]}-${m[2]}-${m[1]}`;
    const t = Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 10, 0, 0);
    return { ds, t };
  }
  const ts = Date.parse(s);
  if (!Number.isNaN(ts)) {
    const d = new Date(ts);
    const ds = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    return { ds, t: ts };
  }
  return null;
}

const numClean = (v: unknown): number => {
  if (v == null || v === '' || v === '-' || v === 'NA' || v === 'NaN') return NaN;
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : NaN;
};

const KNOWN_NSE_KEYS = new Set([
  'CH_TIMESTAMP',
  'mTIMESTAMP',
  'TIMESTAMP',
  'Date',
  'DATE',
  'date',
  'CH_OPENING_PRICE',
  'OPEN_PRICE',
  'Open',
  'open',
  'CH_TRADE_HIGH_PRICE',
  'HIGH_PRICE',
  'High',
  'high',
  'CH_TRADE_LOW_PRICE',
  'LOW_PRICE',
  'Low',
  'low',
  'CH_CLOSING_PRICE',
  'CLOSE_PRICE',
  'Close',
  'close',
  'CH_TOT_TRADED_QTY',
  'TTL_TRD_QNTY',
  'Volume',
  'volume',
  'COP_DELIV_QTY',
  'DELIV_QTY',
  'delivery_qty',
  'COP_DELIV_PERC',
  'DELIV_PER',
  'delivery_pct',
  'CH_TOTAL_TRADES',
  'NO_OF_TRADES',
  'trades',
  'CH_TOT_TRADED_VAL',
  'TURNOVER_LACS',
  'turnover',
  'VWAP',
  'vwap',
  'CH_PREVIOUS_CLS_PRICE',
  'PREV_CLOSE',
  'prev_close',
  'CH_LAST_TRADED_PRICE',
  'LTP',
  'ltp',
  'CH_52WEEK_HIGH_PRICE',
  '52W_HIGH',
  'CH_52WEEK_LOW_PRICE',
  '52W_LOW',
  'CH_SERIES',
  'SERIES',
  'CH_SYMBOL',
  'SYMBOL',
  '_id',
]);

export function nseParse(rawRows: Record<string, string>[]): { candles: Candle[]; extra: string[] } {
  const byDate = new Map<string, Candle>();
  const extraKeys = new Set<string>();
  const pick = (r: Record<string, string>, keys: string[]) => {
    for (const k of keys) {
      if (r[k] != null && r[k] !== '') return r[k];
    }
    return '';
  };

  for (const r of rawRows) {
    const dt = parseNseDate(pick(r, ['CH_TIMESTAMP', 'mTIMESTAMP', 'TIMESTAMP', 'Date', 'DATE', 'date', 'TIMESTAMP_DT']));
    if (!dt) continue;
    const c = numClean(pick(r, ['CH_CLOSING_PRICE', 'CLOSE_PRICE', 'Close', 'close']));
    if (!Number.isFinite(c)) continue;
    const o = numClean(pick(r, ['CH_OPENING_PRICE', 'OPEN_PRICE', 'Open', 'open']));
    const h = numClean(pick(r, ['CH_TRADE_HIGH_PRICE', 'HIGH_PRICE', 'High', 'high']));
    const l = numClean(pick(r, ['CH_TRADE_LOW_PRICE', 'LOW_PRICE', 'Low', 'low']));
    const v = numClean(pick(r, ['CH_TOT_TRADED_QTY', 'TTL_TRD_QNTY', 'Volume', 'volume']));
    const dq = numClean(pick(r, ['COP_DELIV_QTY', 'DELIV_QTY', 'delivery_qty']));
    let dp = numClean(pick(r, ['COP_DELIV_PERC', 'DELIV_PER', 'delivery_pct']));
    if (!Number.isFinite(dp) && Number.isFinite(dq) && Number.isFinite(v) && v > 0) dp = (dq / v) * 100;
    const tr = numClean(pick(r, ['CH_TOTAL_TRADES', 'NO_OF_TRADES', 'trades']));
    const to = numClean(pick(r, ['CH_TOT_TRADED_VAL', 'TURNOVER_LACS', 'turnover']));
    const vw = numClean(pick(r, ['VWAP', 'vwap']));
    const pc = numClean(pick(r, ['CH_PREVIOUS_CLS_PRICE', 'PREV_CLOSE', 'prev_close']));
    const lt = numClean(pick(r, ['CH_LAST_TRADED_PRICE', 'LTP', 'ltp']));
    const h52 = numClean(pick(r, ['CH_52WEEK_HIGH_PRICE', '52W_HIGH']));
    const l52 = numClean(pick(r, ['CH_52WEEK_LOW_PRICE', '52W_LOW']));
    const openVal = Number.isFinite(o) ? o : c;
    const base = Number.isFinite(pc) && pc > 0 ? pc : openVal;
    const chg = base > 0 ? ((c - base) / base) * 100 : NaN;

    const extra: Record<string, string | number | null> = {};
    for (const [k, val] of Object.entries(r)) {
      if (!KNOWN_NSE_KEYS.has(k) && val !== '' && val != null) {
        extraKeys.add(k);
        extra[k] = val;
      }
    }

    byDate.set(dt.ds, {
      t: dt.t,
      ds: dt.ds,
      o: openVal,
      h: Number.isFinite(h) ? h : Math.max(openVal, c),
      l: Number.isFinite(l) ? l : Math.min(openVal, c),
      c,
      v: Number.isFinite(v) ? v : 0,
      closed: true,
      dq,
      dp,
      tr,
      to,
      vw,
      pc,
      lt,
      h52,
      l52,
      chg,
      extra,
    });
  }

  const candles = [...byDate.values()].sort((a, b) => a.t - b.t);
  return { candles, extra: [...extraKeys] };
}

export function nseWeekly(d: Candle[]): Candle[] {
  const out: Candle[] = [];
  let key: number | null = null;
  let cur: Candle | null = null;
  for (const x of d) {
    const ms = x.t + 19800000;
    const wk = Math.floor(ms / 864e5 - ((new Date(ms).getUTCDay() + 6) % 7));
    if (wk !== key || !cur) {
      key = wk;
      cur = {
        t: x.t,
        ds: x.ds,
        o: x.o,
        h: x.h,
        l: x.l,
        c: x.c,
        v: x.v,
        closed: true,
        dq: Number.isFinite(x.dq) ? x.dq : NaN,
        tr: Number.isFinite(x.tr) ? x.tr : NaN,
        to: Number.isFinite(x.to) ? x.to : NaN,
        dp: NaN,
        vw: NaN,
        pc: x.pc,
        extra: {},
      };
      out.push(cur);
    } else {
      cur.h = Math.max(cur.h, x.h);
      cur.l = Math.min(cur.l, x.l);
      cur.c = x.c;
      cur.v += x.v;
      if (Number.isFinite(x.dq)) cur.dq = (Number.isFinite(cur.dq) ? cur.dq! : 0) + x.dq!;
      if (Number.isFinite(x.tr)) cur.tr = (Number.isFinite(cur.tr) ? cur.tr! : 0) + x.tr!;
      if (Number.isFinite(x.to)) cur.to = (Number.isFinite(cur.to) ? cur.to! : 0) + x.to!;
    }
  }
  out.forEach((w) => {
    w.dp = Number.isFinite(w.dq) && w.v > 0 ? (w.dq! / w.v) * 100 : NaN;
    const base = w.pc && w.pc > 0 ? w.pc : w.o;
    w.chg = base > 0 ? ((w.c - base) / base) * 100 : NaN;
  });
  return out;
}

const NSE_HIST_CACHE = new Map<string, { at: number; candles: Candle[]; extra: string[] }>();

export async function fetchNseKlines(
  sym: string,
  tf: string,
  range: NseRangeConfig,
  force = false,
  onProgress?: (msg: string) => void
): Promise<{ candles: Candle[]; dailyRows: Candle[]; extra: string[] }> {
  const { start, end, series } = range;
  const key = `${sym}|${start}|${end}|${series}`;
  let hit = NSE_HIST_CACHE.get(key);
  if (!hit || force) {
    const s = new Date(start + 'T00:00:00');
    const e = new Date(end + 'T00:00:00');
    if (!(s <= e)) throw new Error('Start date is after the end date.');
    const chunks: [string, string][] = [];
    for (let a = s; a <= e; ) {
      const nxt = addDays(a, 364);
      const b = nxt > e ? e : nxt;
      chunks.push([localISODate(a), localISODate(b)]);
      a = addDays(b, 1);
    }
    let all: Record<string, string>[] = [];
    for (let i = 0; i < chunks.length; i++) {
      onProgress?.(chunks.length > 1 ? `Loading ${i + 1}/${chunks.length}…` : 'Loading…');
      const r = await fetch(
        `${NSE_API}${encodeURIComponent(sym)}?start=${dmy(chunks[i][0])}&end=${dmy(chunks[i][1])}&series=${encodeURIComponent(series)}`,
        { cache: 'no-store' }
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = parseCSV(await r.text()).filter((x) => Object.values(x).some((v) => String(v).trim() !== ''));
      all = all.concat(rows);
    }
    if (!all.length) throw new Error(`No rows for ${sym} (series ${series}) in this range.`);
    hit = { at: Date.now(), ...nseParse(all) };
    if (!hit.candles.length) throw new Error(`No parseable OHLCV rows for ${sym}.`);
    setBoundedCache(NSE_HIST_CACHE, key, hit, 30);
  }
  const candles = tf === '1wk' ? nseWeekly(hit.candles) : hit.candles.map((x) => ({ ...x }));
  return { candles, dailyRows: hit.candles, extra: hit.extra };
}

export async function loadKlines(
  sym: string,
  tf: string,
  limit: number,
  market: 'spot' | 'fut' | 'auto' | 'yf' | 'nse',
  nseRange?: NseRangeConfig,
  endTime?: number
): Promise<Candle[]> {
  if (market === 'nse') {
    const { candles } = await fetchNseKlines(sym, tf, nseRange || nseDefault());
    return candles;
  }
  if (market === 'yf') return fetchYahooKlines(sym, tf, limit);
  if (market === 'auto') {
    const { candles } = await fetchFastestBinanceKlines(sym, tf, limit, endTime);
    return candles;
  }
  const et = endTime && Number.isFinite(endTime) ? `&endTime=${Math.floor(endTime)}` : '';
  const query = `/klines?symbol=${sym}&interval=${tf}&limit=${limit}${et}`;
  try {
    const raw = await binanceRest<unknown[][]>(market, query);
    if (Array.isArray(raw) && raw.length) return raw.map(parseBinanceKline);
  } catch {
    // Fallback to alternate Binance market (e.g., futures-only or transient mirror issue)
  }
  const alt: 'spot' | 'fut' = market === 'spot' ? 'fut' : 'spot';
  const rawAlt = await binanceRest<unknown[][]>(alt, query);
  return rawAlt.map(parseBinanceKline);
}

/* ---------- Macro Radar Alert computation ---------- */
function macroName(r: FastInfoRow): string {
  if (MACRO_NAME[r.symbol]) return MACRO_NAME[r.symbol];
  const s = String(r.symbol || '').replace(/\.NS$/, '').replace(/^\^/, '');
  if (/^[A-Z]{3,6}=F$/.test(s)) return s.slice(0, -2) + ' futures';
  if (/^[A-Z]{6}=X$/.test(s)) return s.slice(0, 3) + ' / ' + s.slice(3, 6);
  if (/^[A-Z0-9]+-USD$/.test(s)) return s.slice(0, -4);
  return s.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const macroPct = (v: number | null | undefined) => (v != null && Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(2)}%` : '—');

function macroTime(v: string | undefined): number {
  if (v == null || v === '') return NaN;
  const n = Number(v);
  if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
  const z = /[zZ]|[+-]\d{2}:?\d{2}$/.test(String(v)) ? String(v) : `${v}Z`;
  return Date.parse(z);
}

export function macroThreshold(r: FastInfoRow): number {
  const g = String(r.group || '').toLowerCase();
  const sym = String(r.symbol || '').toUpperCase();
  if (/VIX/.test(sym)) return 15;
  if (/USDINR|EURINR|GBPINR|JPYINR/.test(sym)) return 0.45;
  if (g === 'crypto') return 5;
  if (g === 'forex_major' || g === 'forex_emerging') return 0.75;
  if (g === 'commodities') {
    return /GC=F|SI=F|XAU|XAG|PAXG/.test(sym) ? 2.0 : 2.5;
  }
  if (g === 'global_indices' || g === 'indian_indices') return 1.5;
  if (g === 'nifty50_stocks') return 5;
  if (g === 'bonds') return 1.5;
  return 3;
}

export function computeMacroAlerts(snapshotRows: FastInfoRow[], snapshotAt: number) {
  const now = Date.now();
  const receivedAt = Number(snapshotAt) || 0;
  const age = receivedAt ? Math.max(0, now - receivedAt) : Infinity;
  const stale = !receivedAt || age > SNAP_STALE_AFTER_MS;

  const rows = snapshotRows.map((r) => {
    const time = macroTime(r.last_trade_epoch || r.last_trade_utc || r.last_trade_local);
    const rowAge = Number.isFinite(time) ? now - time : Infinity;
    const price = Number(r.price);
    const chg = r.change_pct === '' || r.change_pct == null ? NaN : Number(r.change_pct);
    const valid = r.status === 'ok' && Number.isFinite(price);
    const threshold = macroThreshold(r);
    const fresh = rowAge >= -5 * 60e3 && rowAge <= MAX_ALERT_AGE_MS;
    const alert = !stale && valid && fresh && Number.isFinite(chg) && Math.abs(chg) >= threshold;
    return {
      ...r,
      name: macroName(r),
      groupName: MACRO_GROUP_LABEL[r.group || ''] || r.group || 'Other',
      time,
      price,
      change: Number.isFinite(chg) ? chg : null,
      threshold,
      fresh,
      valid,
      alert,
    };
  });

  const signals: MacroSignal[] = [];
  if (stale) {
    return { signals, snapshotState: { receivedAt, age, stale } };
  }

  const signalIdxByKey = new Map<string, number>();
  const add = (kind: MacroSignal['kind'], title: string, detail: string, atMs?: number) => {
    const nextSig: MacroSignal = {
      kind,
      title,
      detail,
      atMs: atMs && Number.isFinite(atMs) ? atMs : receivedAt || now,
    };
    const key = getMacroSignalAlarmKey(nextSig);
    const existingIdx = signalIdxByKey.get(key);
    if (existingIdx != null) {
      signals[existingIdx] = nextSig;
    } else {
      signalIdxByKey.set(key, signals.length);
      signals.push(nextSig);
    }
  };

  // Deduplicate alert-triggering snapshot rows per canonical symbol and keep only preferred India/Global/Crypto/Gold/FX universe
  const bestAlertBySym = new Map<string, { row: (typeof rows)[number]; normSym: string }>();
  for (const r of rows) {
    if (!r.alert || !isPreferredAlertSymbol(r.symbol)) continue;
    const normSym = normalizeAlarmSymbol(r.symbol) || r.symbol.toUpperCase();
    const prev = bestAlertBySym.get(normSym);
    if (!prev || Math.abs(r.change || 0) > Math.abs(prev.row.change || 0)) {
      bestAlertBySym.set(normSym, { row: r, normSym });
    }
  }

  bestAlertBySym.forEach(({ row: r, normSym }) => {
    const chg = r.change || 0;
    const persp = evaluateIndiaPerspective(r.symbol, chg, true);
    const stamp = Number.isFinite(r.time) ? istStamp(r.time) : 'time unavailable';
    const sigTime = Number.isFinite(r.time) ? r.time : receivedAt || now;

    let kind: MacroSignal['kind'] = chg > 0 ? 'opportunity' : 'warning';
    let title = `${chg > 0 ? 'BREAKOUT' : 'BREAKDOWN'} · ${r.symbol}`;
    let lead = macroPct(chg);

    if (persp.isInvertedForIndia) {
      // Dollar / INR / Crude / Yield: falling is GREEN ('opportunity') for Indian market
      kind = persp.sentiment === 'positive' ? 'opportunity' : persp.sentiment === 'negative' ? 'warning' : 'watch';
      if (normSym === 'USDINR' || normSym === 'EURINR' || normSym === 'GBPINR' || normSym === 'JPYINR') {
        title = chg < 0 ? `INR ▲ (USD FALL) · ${r.symbol}` : `INR ▼ (USD UP) · ${r.symbol}`;
        lead = chg < 0 ? `Rupee stronger ${macroPct(chg)}` : `Rupee weaker ${macroPct(chg)}`;
      } else if (normSym === 'DXY' || normSym === 'USDJPY') {
        title = chg < 0 ? `DOLLAR FALL (INR/GOLD ▲) · ${r.symbol}` : `DOLLAR SURGE (INR/GOLD ▼) · ${r.symbol}`;
        lead = chg < 0 ? `Dollar down ${macroPct(chg)}` : `Dollar up ${macroPct(chg)}`;
      } else {
        title = chg < 0 ? `INDIA TAILWIND (DROP) · ${r.symbol}` : `INDIA HEADWIND (SPIKE) · ${r.symbol}`;
        lead = `${macroPct(chg)}`;
      }
    }

    add(kind, title, `${lead} · ${r.name} · ${stamp}`, sigTime);
  });

  const findSym = (s: string) => rows.find((r) => r.valid && r.fresh && r.change != null && r.symbol === s) || null;
  const pick = (tests: ((r: (typeof rows)[number]) => boolean)[]) => {
    for (const test of tests) {
      const x = rows.find((r) => test(r) && r.valid && r.fresh && r.change != null);
      if (x) return x;
    }
    return null;
  };

  const nasdaq = pick([(r) => /^\^NDX$|^NDX$|^NQ=F$|^MNQ=F$/i.test(r.symbol)]) || findSym('^IXIC');
  const gold =
    pick([(r) => /^XAUT(?:USDT|USD|[-/]USD)?$/i.test(r.symbol), (r) => /^PAXG(?:USDT|USD|[-/]USD)?$/i.test(r.symbol), (r) => r.symbol === 'GC=F']);
  const btc =
    pick([(r) => /^BTC(?:USDT|USD|-USD)?$/i.test(r.symbol)]);
  const dxy = pick([(r) => /^DX-Y\.NYB$|^DXY$/i.test(r.symbol)]);
  const usdInr = findSym('USDINR=X'),
    wti = findSym('CL=F'),
    brent = findSym('BZ=F'),
    sp = findSym('^GSPC'),
    nifty = findSym('^NSEI');
  const vix = pick([(r) => /^\^VIX$|^VIX$/i.test(r.symbol)]),
    indiaVix = pick([(r) => /INDIA.?VIX|INDIAVIX/i.test(r.symbol)]);

  const usdPairs = rows
    .filter(
      (r) =>
        r.group === 'forex_major' &&
        r.valid &&
        r.fresh &&
        r.change != null &&
        /^[A-Z]{6}=X$/.test(r.symbol) &&
        r.symbol.includes('USD') &&
        isPreferredAlertSymbol(r.symbol)
    )
    .map((r) => (r.symbol.startsWith('USD') ? r.change! : -r.change!));
  const usdStrength = usdPairs.length ? usdPairs.reduce((a, b) => a + b, 0) / usdPairs.length : null;

  const cryptos = rows.filter(
    (r) =>
      r.group === 'crypto' &&
      r.valid &&
      r.fresh &&
      r.change != null &&
      !/PAXG|XAUT/i.test(r.symbol) &&
      isPreferredAlertSymbol(r.symbol)
  );
  const cryptoDown = cryptos.filter((r) => r.change! < 0).length,
    cryptoUp = cryptos.filter((r) => r.change! > 0).length;
  const cryptoAvg = cryptos.length ? cryptos.reduce((a, r) => a + r.change!, 0) / cryptos.length : null;

  const equities = rows.filter((r) => r.group === 'global_indices' && r.valid && r.fresh && r.change != null && !/VIX/i.test(r.symbol));
  const globalDown = equities.filter((r) => r.change! < 0).length,
    globalUp = equities.filter((r) => r.change! > 0).length;

  if (nasdaq && nasdaq.change! <= -2 && cryptos.length && cryptoDown / cryptos.length >= 0.65)
    add('warning', 'RISK-OFF · NASDAQ + CRYPTO', `${nasdaq.symbol} ${macroPct(nasdaq.change)} · crypto down ${cryptoDown}/${cryptos.length} · avg ${macroPct(cryptoAvg)}`);
  else if (nasdaq && nasdaq.change! >= 2 && cryptos.length && cryptoUp / cryptos.length >= 0.65)
    add('opportunity', 'RISK-ON · NASDAQ + CRYPTO', `${nasdaq.symbol} ${macroPct(nasdaq.change)} · crypto up ${cryptoUp}/${cryptos.length} · avg ${macroPct(cryptoAvg)}`);

  if (nasdaq && nasdaq.change! <= -2 && gold && gold.change! >= 1)
    add('watch', 'DIVERGENCE · GOLD UP / NASDAQ DOWN', `${gold.symbol} ${macroPct(gold.change)} · ${nasdaq.symbol} ${macroPct(nasdaq.change)}`);

  if (nifty && nifty.change! <= -1.5 && gold && gold.change! >= 1)
    add('watch', 'INDIA SAFE HAVEN · GOLD UP / NIFTY DOWN', `${gold.symbol} ${macroPct(gold.change)} · ^NSEI ${macroPct(nifty.change)}`);

  if ((dxy && dxy.change! <= -0.4) || (usdInr && usdInr.change! <= -0.35)) {
    const legs = [
      dxy && dxy.change! <= -0.4 ? `DXY ${macroPct(dxy.change)}` : null,
      usdInr && usdInr.change! <= -0.35 ? `USDINR ${macroPct(usdInr.change)}` : null,
    ].filter(Boolean);
    add('opportunity', 'DOLLAR FALL · RUPEE & INDIA MARKET ▲', `${legs.join(' · ')} · Rupee stronger & liquidity tailwind for Nifty, Gold & Crypto`);
  }

  if (usdInr && usdInr.change! >= 0.4 && ((gold && gold.change! >= 1.5) || (btc && btc.change! >= 3.5))) {
    const legs = [
      `USDINR ${macroPct(usdInr.change)}`,
      gold && gold.change! >= 1.5 ? `${gold.symbol} ${macroPct(gold.change)}` : null,
      btc && btc.change! >= 3.5 ? `${btc.symbol} ${macroPct(btc.change)}` : null,
    ].filter(Boolean);
    add('opportunity', 'INDIA HEDGE · INR WEAK / GOLD & CRYPTO UP', legs.join(' · '));
  }

  if (usdStrength != null && Math.abs(usdStrength) >= 0.25 && gold && Math.abs(gold.change!) >= 0.75 && Math.sign(usdStrength) !== Math.sign(gold.change!))
    add(usdStrength > 0 ? 'warning' : 'opportunity', `${usdStrength > 0 ? 'USD UP' : 'USD DOWN'} · GOLD DIVERGENCE`, `FX basket ${macroPct(usdStrength)} · ${gold.symbol} ${macroPct(gold.change)}`);

  const crude = [wti, brent].filter((x): x is NonNullable<typeof x> => !!x && x.change! >= 2);
  if (crude.length && usdInr && usdInr.change! >= 0.5)
    add('warning', 'CRUDE UP + USD/INR UP', `${crude.map((x) => `${x.symbol} ${macroPct(x.change)}`).join(' · ')} · USDINR ${macroPct(usdInr.change)}`);

  if (vix && nasdaq && vix.change! >= 10 && nasdaq.change! <= -1)
    add('warning', 'RISK-OFF · VIX UP / NASDAQ DOWN', `${vix.symbol} ${macroPct(vix.change)} · ${nasdaq.symbol} ${macroPct(nasdaq.change)}`);

  if (indiaVix && nifty && indiaVix.change! >= 10 && nifty.change! <= -1)
    add('warning', 'INDIA RISK-OFF · VIX UP / NIFTY DOWN', `${indiaVix.symbol} ${macroPct(indiaVix.change)} · ^NSEI ${macroPct(nifty.change)}`);

  if (nifty && sp && nifty.change! * sp.change! < 0 && Math.abs(nifty.change!) >= 1 && Math.abs(sp.change!) >= 1)
    add('watch', 'DIVERGENCE · NIFTY / S&P 500', `^NSEI ${macroPct(nifty.change)} · ^GSPC ${macroPct(sp.change)}`);

  if (equities.length && globalDown / equities.length >= 0.7)
    add('warning', 'GLOBAL INDICES · BROADLY DOWN', `${globalDown}/${equities.length} indices negative`);
  else if (equities.length && globalUp / equities.length >= 0.7)
    add('opportunity', 'GLOBAL INDICES · BROADLY UP', `${globalUp}/${equities.length} indices positive`);

  signals.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));

  return { signals, snapshotState: { receivedAt, age, stale } };
}

/* ---------- Deribit Options ---------- */
export interface DeribitInstrument {
  instrument_name: string;
  strike: number;
  expiration_timestamp: number;
  option_type: 'call' | 'put';
  kind: string;
  is_active?: boolean;
  state?: string;
}

export interface DeribitSummary {
  instrument_name: string;
  bid_price?: number;
  ask_price?: number;
  mark_price?: number;
  mark_iv?: number;
  open_interest?: number;
  volume?: number;
  underlying_price?: number;
}

const DERIBIT_CACHE = new Map<string, { at: number; ins: DeribitInstrument[]; summaries: DeribitSummary[] }>();

export async function fetchDeribitChain(under: string) {
  const cached = DERIBIT_CACHE.get(under);
  if (cached && Date.now() - cached.at < 30000) {
    return cached;
  }
  return coalesceInFlight(`deribit:${under}`, async () => {
    const [ir, sr] = await Promise.all([
      fetch(`${DERIBIT_API}/get_instruments?currency=${encodeURIComponent(under)}&kind=option&expired=false`, { cache: 'no-store' }),
      fetch(`${DERIBIT_API}/get_book_summary_by_currency?currency=${encodeURIComponent(under)}&kind=option`, { cache: 'no-store' }),
    ]);
    if (!ir.ok || !sr.ok) throw new Error(`Deribit HTTP ${!ir.ok ? ir.status : sr.status}`);
    const [ij, sj] = await Promise.all([ir.json(), sr.json()]);
    if (ij.error) throw new Error(ij.error.message || 'Instrument request failed');
    if (sj.error) throw new Error(sj.error.message || 'Summary request failed');
    const val = {
      at: Date.now(),
      ins: (ij.result || []) as DeribitInstrument[],
      summaries: (sj.result || []) as DeribitSummary[],
    };
    setBoundedCache(DERIBIT_CACHE, under, val, 16);
    return val;
  });
}

/* ---------- TradingView Scanner POST ---------- */
export async function postTradingViewScan(url: string, body: string, proxyPrefix = '') {
  const px = proxyPrefix.trim();
  if (px) {
    const target = px + encodeURIComponent(url);
    const r = await fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  // Try local server proxy first to prevent browser CORS blocks
  try {
    const r = await fetch('/api/tv-scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, body }),
    });
    if (r.ok) {
      return await r.json();
    }
  } catch {
    // fallback to direct request
  }

  let r: Response;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  } catch {
    r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body });
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/* ---------- MarketAPI2 Circulars helper ---------- */
export async function fetchNseCirculars(from: string, to: string, dept: string) {
  const params = new URLSearchParams({ from_date: from, to_date: to, dept });
  const r = await fetch(`${CIRCULARS_BASE}?${params.toString()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const csv = parseCSV(await r.text());
  const raw = csv.find((row) => row.data != null)?.data;
  if (!raw) throw new Error('No circular data was found in the API response.');
  const rows = parseLiteralList(raw);
  if (!Array.isArray(rows)) throw new Error('Unexpected circular data format.');
  return rows.filter((x): x is Record<string, string> => !!x && typeof x === 'object');
}

/* ---------- Crypto Fear & Greed Index (alternative.me) ---------- */
export interface FearGreedPoint {
  value: number;
  classification: string;
  timestamp: number;
  dateLabel: string;
  timeUntilUpdateSec?: number;
}

export interface FearGreedIndexData {
  current: FearGreedPoint;
  yesterday: FearGreedPoint | null;
  weekAgo: FearGreedPoint | null;
  monthAgo: FearGreedPoint | null;
  avg7d: number | null;
  avg30d: number | null;
  min30d: number | null;
  max30d: number | null;
  history: FearGreedPoint[];
  fetchedAt: number;
  source: string;
}

const FNG_CACHE_KEY = 'fng:crypto:30d';
const FNG_TTL_MS = 5 * 60 * 1000;

interface RawFngEntry {
  value?: string | number;
  value_classification?: string;
  timestamp?: string | number;
  time_until_update?: string | number;
}

function normalizeFearGreedPayload(
  rawList: RawFngEntry[],
  fetchedAt: number,
  source: string
): FearGreedIndexData {
  const points: FearGreedPoint[] = [];
  for (const row of rawList) {
    const val = Number(row.value);
    const tsSec = Number(row.timestamp);
    if (!Number.isFinite(val) || !Number.isFinite(tsSec)) continue;
    const ms = tsSec > 1e12 ? tsSec : tsSec * 1000;
    const d = new Date(ms);
    const dateLabel = d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
    const untilSec = Number(row.time_until_update);
    points.push({
      value: Math.max(0, Math.min(100, Math.round(val))),
      classification: String(row.value_classification || 'Neutral').trim(),
      timestamp: ms,
      dateLabel,
      timeUntilUpdateSec: Number.isFinite(untilSec) && untilSec > 0 ? untilSec : undefined,
    });
  }

  if (!points.length) {
    throw new Error('No valid Crypto Fear & Greed records returned');
  }

  // Sort newest-first to pick snapshots cleanly, then reverse for chronological chart series
  const desc = [...points].sort((a, b) => b.timestamp - a.timestamp);
  const current = desc[0];
  const yesterday = desc[1] ?? null;
  const weekAgo = desc[7] ?? desc[desc.length - 1] ?? null;
  const monthAgo = desc[desc.length - 1] ?? null;

  const slice7 = desc.slice(0, Math.min(7, desc.length));
  const avg7d = slice7.length
    ? slice7.reduce((sum, p) => sum + p.value, 0) / slice7.length
    : null;
  const avg30d = desc.length
    ? desc.reduce((sum, p) => sum + p.value, 0) / desc.length
    : null;
  const min30d = desc.reduce((m, p) => Math.min(m, p.value), desc[0].value);
  const max30d = desc.reduce((m, p) => Math.max(m, p.value), desc[0].value);

  return {
    current,
    yesterday,
    weekAgo,
    monthAgo,
    avg7d,
    avg30d,
    min30d,
    max30d,
    history: [...desc].reverse(),
    fetchedAt,
    source,
  };
}

export async function fetchCryptoFearGreed(force = false): Promise<FearGreedIndexData> {
  if (!force) {
    const cached = getCachedValue<FearGreedIndexData>(FNG_CACHE_KEY, FNG_TTL_MS);
    if (cached) return cached;
  }

  return coalesceInFlight<FearGreedIndexData>(`${FNG_CACHE_KEY}:${force ? 'force' : 'normal'}`, async () => {
    try {
      const res = await fetch(`/api/fear-greed${force ? '?refresh=1' : ''}`, { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as {
          ok?: boolean;
          at?: number;
          source?: string;
          data?: RawFngEntry[];
        };
        if (Array.isArray(json?.data) && json.data.length > 0) {
          const parsed = normalizeFearGreedPayload(
            json.data,
            Number(json.at) || Date.now(),
            json.source || 'alternative.me'
          );
          setBoundedCache(TTL_CACHE, FNG_CACHE_KEY, { at: Date.now(), val: parsed }, 120);
          return parsed;
        }
      }
    } catch {
      // Fall back to direct public API call
    }

    const directRes = await fetch('https://api.alternative.me/fng/?limit=30&format=json', {
      cache: 'no-store',
    });
    if (!directRes.ok) {
      throw new Error(`Fear & Greed API HTTP ${directRes.status}`);
    }
    const directJson = (await directRes.json()) as {
      data?: RawFngEntry[];
      metadata?: { error?: string | null };
    };
    if (!Array.isArray(directJson?.data) || !directJson.data.length) {
      throw new Error(directJson?.metadata?.error || 'No Fear & Greed data available');
    }
    const parsed = normalizeFearGreedPayload(directJson.data, Date.now(), 'alternative.me');
    setBoundedCache(TTL_CACHE, FNG_CACHE_KEY, { at: Date.now(), val: parsed }, 120);
    return parsed;
  });
}

export interface FuturesOiPoint {
  timestamp: number;
  oiQty: number;
  oiUsd: number;
}

export interface BinanceFuturesPulse {
  symbol: string;
  markPrice: number;
  indexPrice: number;
  basisPct: number;
  fundingRate: number; // raw 8h decimal, e.g. 0.0001 = 0.01%
  annualizedFundingPct: number;
  nextFundingTime: number;
  openInterestQty: number;
  openInterestUsd: number;
  oiChange1hPct: number | null;
  oiChange4hPct: number | null;
  oiHistory: FuturesOiPoint[];
  globalLongPct: number | null;
  globalShortPct: number | null;
  globalLsRatio: number | null;
  topTraderLongPct: number | null;
  topTraderShortPct: number | null;
  topTraderLsRatio: number | null;
  fetchedAt: number;
}

export async function fetchBinanceFuturesPulse(
  rawSym: string,
  force = false
): Promise<BinanceFuturesPulse> {
  const symbol = rawSym.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'BTCUSDT';
  const cacheKey = `bn-fut-pulse:${symbol}`;
  if (!force) {
    const cached = getCachedValue<BinanceFuturesPulse>(cacheKey, 15000);
    if (cached) return cached;
  }

  return coalesceInFlight<BinanceFuturesPulse>(`${cacheKey}:${force ? 'force' : 'normal'}`, async () => {
    const base = 'https://fapi.binance.com';
    const [premRes, oiRes, oiHistRes, globalLsRes, topLsRes] = await Promise.allSettled([
      fetch(`${base}/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`).then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))
      ),
      fetch(`${base}/fapi/v1/openInterest?symbol=${encodeURIComponent(symbol)}`).then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))
      ),
      fetch(
        `${base}/futures/data/openInterestHist?symbol=${encodeURIComponent(symbol)}&period=1h&limit=12`
      ).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      fetch(
        `${base}/futures/data/globalLongShortAccountRatio?symbol=${encodeURIComponent(symbol)}&period=1h&limit=4`
      ).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      fetch(
        `${base}/futures/data/topLongShortPositionRatio?symbol=${encodeURIComponent(symbol)}&period=1h&limit=4`
      ).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
    ]);

    if (premRes.status !== 'fulfilled' || !premRes.value || premRes.value.code) {
      throw new Error(`${symbol} USD-M perpetual feed unavailable`);
    }

    const prem = premRes.value as {
      markPrice?: string;
      indexPrice?: string;
      lastFundingRate?: string;
      nextFundingTime?: number;
    };
    const markPrice = Number(prem.markPrice) || 0;
    const indexPrice = Number(prem.indexPrice) || markPrice;
    const basisPct = indexPrice > 0 ? ((markPrice - indexPrice) / indexPrice) * 100 : 0;
    const fundingRate = Number(prem.lastFundingRate) || 0;
    const annualizedFundingPct = fundingRate * 3 * 365 * 100;
    const nextFundingTime = Number(prem.nextFundingTime) || Date.now() + 3600000;

    let openInterestQty = 0;
    if (oiRes.status === 'fulfilled' && oiRes.value && oiRes.value.openInterest != null) {
      openInterestQty = Number(oiRes.value.openInterest) || 0;
    }

    const oiHistory: FuturesOiPoint[] = [];
    if (oiHistRes.status === 'fulfilled' && Array.isArray(oiHistRes.value)) {
      for (const row of oiHistRes.value as {
        timestamp?: number;
        sumOpenInterest?: string;
        sumOpenInterestValue?: string;
      }[]) {
        const ts = Number(row.timestamp);
        const qty = Number(row.sumOpenInterest);
        const usd = Number(row.sumOpenInterestValue);
        if (Number.isFinite(ts) && Number.isFinite(usd)) {
          oiHistory.push({ timestamp: ts, oiQty: Number.isFinite(qty) ? qty : 0, oiUsd: usd });
        }
      }
      oiHistory.sort((a, b) => a.timestamp - b.timestamp);
    }

    const latestHist = oiHistory[oiHistory.length - 1];
    const openInterestUsd =
      openInterestQty > 0 && markPrice > 0
        ? openInterestQty * markPrice
        : latestHist?.oiUsd ?? 0;

    const prev1h = oiHistory.length >= 2 ? oiHistory[oiHistory.length - 2].oiUsd : null;
    const prev4h = oiHistory.length >= 5 ? oiHistory[oiHistory.length - 5].oiUsd : null;
    const refOi = latestHist?.oiUsd || openInterestUsd;
    const oiChange1hPct = prev1h && prev1h > 0 && refOi > 0 ? ((refOi - prev1h) / prev1h) * 100 : null;
    const oiChange4hPct = prev4h && prev4h > 0 && refOi > 0 ? ((refOi - prev4h) / prev4h) * 100 : null;

    let globalLongPct: number | null = null;
    let globalShortPct: number | null = null;
    let globalLsRatio: number | null = null;
    if (globalLsRes.status === 'fulfilled' && Array.isArray(globalLsRes.value) && globalLsRes.value.length) {
      const last = globalLsRes.value[globalLsRes.value.length - 1] as {
        longAccount?: string;
        shortAccount?: string;
        longShortRatio?: string;
      };
      const la = Number(last.longAccount);
      const sa = Number(last.shortAccount);
      const lr = Number(last.longShortRatio);
      if (Number.isFinite(la)) globalLongPct = la * 100;
      if (Number.isFinite(sa)) globalShortPct = sa * 100;
      if (Number.isFinite(lr)) globalLsRatio = lr;
    }

    let topTraderLongPct: number | null = null;
    let topTraderShortPct: number | null = null;
    let topTraderLsRatio: number | null = null;
    if (topLsRes.status === 'fulfilled' && Array.isArray(topLsRes.value) && topLsRes.value.length) {
      const last = topLsRes.value[topLsRes.value.length - 1] as {
        longAccount?: string;
        shortAccount?: string;
        longShortRatio?: string;
      };
      const la = Number(last.longAccount);
      const sa = Number(last.shortAccount);
      const lr = Number(last.longShortRatio);
      if (Number.isFinite(la)) topTraderLongPct = la * 100;
      if (Number.isFinite(sa)) topTraderShortPct = sa * 100;
      if (Number.isFinite(lr)) topTraderLsRatio = lr;
    }

    const result: BinanceFuturesPulse = {
      symbol,
      markPrice,
      indexPrice,
      basisPct,
      fundingRate,
      annualizedFundingPct,
      nextFundingTime,
      openInterestQty,
      openInterestUsd,
      oiChange1hPct,
      oiChange4hPct,
      oiHistory,
      globalLongPct,
      globalShortPct,
      globalLsRatio,
      topTraderLongPct,
      topTraderShortPct,
      topTraderLsRatio,
      fetchedAt: Date.now(),
    };
    setBoundedCache(TTL_CACHE, cacheKey, { at: Date.now(), val: result }, 120);
    return result;
  });
}
