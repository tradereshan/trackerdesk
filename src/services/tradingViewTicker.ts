import { FastInfoRow, SymbolSource } from '../types';
import { parseCSV } from '../utils/format';

export type TickerCategory = 'indices' | 'futures' | 'crypto' | 'commodities' | 'forex';
export type BreakoutStatus = 'BO_UP' | 'BO_DN' | 'NEAR_UP' | 'NEAR_DN' | 'RANGE';

export interface TvTickerSpec {
  tvTicker: string;
  name: string;
  code: string;
  shortName?: string;
  category: TickerCategory;
  chartSym: string;
  chartSrc: SymbolSource;
  threshold?: number;
  isSpecialWatch?: boolean;
}

export interface TvTickerData extends TvTickerSpec {
  price: number;
  open: number;
  high: number;
  low: number;
  chgPct: number;
  chgAbs: number;
  perf1W?: number;
  perf1M?: number;
  hi52?: number;
  lo52?: number;
  status: BreakoutStatus;
  statusDetail?: string;
  updatedAt: number;
}

export const TV_MONITORED_TICKERS: TvTickerSpec[] = [
  // 1. Global Indices
  {
    tvTicker: 'SP:SPX',
    name: 'S&P 500',
    code: 'SPX',
    shortName: 'S&P',
    category: 'indices',
    chartSym: '^GSPC',
    chartSrc: 'yf',
    threshold: 1.2,
    isSpecialWatch: true,
  },
  {
    tvTicker: 'NASDAQ:NDX',
    name: 'Nasdaq 100',
    code: 'NDX',
    shortName: 'Nasdaq',
    category: 'indices',
    chartSym: '^NDX',
    chartSrc: 'yf',
    threshold: 1.5,
    isSpecialWatch: true,
  },
  {
    tvTicker: 'DJ:DJI',
    name: 'Dow Jones',
    code: 'DOW',
    shortName: 'Dow',
    category: 'indices',
    chartSym: '^DJI',
    chartSrc: 'yf',
    threshold: 1.2,
  },
  {
    tvTicker: 'TVC:RUT',
    name: 'Russell 2000',
    code: 'RUT',
    shortName: 'Russell',
    category: 'indices',
    chartSym: '^RUT',
    chartSrc: 'yf',
    threshold: 1.5,
  },
  {
    tvTicker: 'TVC:US10Y',
    name: 'US 10Y Bond Yield',
    code: 'US10Y',
    shortName: 'US10Y',
    category: 'indices',
    chartSym: '^TNX',
    chartSrc: 'yf',
    threshold: 1.8,
    isSpecialWatch: true,
  },
  {
    tvTicker: 'NSE:NIFTY',
    name: 'Nifty 50',
    code: 'NIFTY',
    shortName: 'Nifty',
    category: 'indices',
    chartSym: '^NSEI',
    chartSrc: 'yf',
    threshold: 1.0,
    isSpecialWatch: true,
  },
  {
    tvTicker: 'NSE:BANKNIFTY',
    name: 'Bank Nifty',
    code: 'BNK',
    shortName: 'BankNifty',
    category: 'indices',
    chartSym: '^NSEBANK',
    chartSrc: 'yf',
    threshold: 1.25,
  },
  {
    tvTicker: 'BSE:SENSEX',
    name: 'BSE Sensex',
    code: 'BSE',
    shortName: 'Sensex',
    category: 'indices',
    chartSym: '^BSESN',
    chartSrc: 'yf',
    threshold: 1.0,
  },
  {
    tvTicker: 'XETR:DAX',
    name: 'DAX 40',
    code: 'DAX',
    shortName: 'DAX',
    category: 'indices',
    chartSym: '^GDAXI',
    chartSrc: 'yf',
    threshold: 1.2,
  },
  {
    tvTicker: 'FTSE:UKX',
    name: 'FTSE 100',
    code: 'FTSE',
    shortName: 'FTSE',
    category: 'indices',
    chartSym: '^FTSE',
    chartSrc: 'yf',
    threshold: 1.0,
  },
  {
    tvTicker: 'TVC:NI225',
    name: 'Nikkei 225',
    code: 'NIK',
    shortName: 'Nikkei',
    category: 'indices',
    chartSym: '^N225',
    chartSrc: 'yf',
    threshold: 1.5,
  },
  {
    tvTicker: 'TVC:HSI',
    name: 'Hang Seng',
    code: 'HSI',
    shortName: 'HangSeng',
    category: 'indices',
    chartSym: '^HSI',
    chartSrc: 'yf',
    threshold: 1.5,
  },

  // 2. Index Futures
  {
    tvTicker: 'CME_MINI:ES1!',
    name: 'E-mini S&P',
    code: 'ES1!',
    shortName: 'ES',
    category: 'futures',
    chartSym: 'ES=F',
    chartSrc: 'yf',
    threshold: 1.2,
  },
  {
    tvTicker: 'CME_MINI:NQ1!',
    name: 'E-mini NQ',
    code: 'NQ1!',
    shortName: 'NQ',
    category: 'futures',
    chartSym: 'NQ=F',
    chartSrc: 'yf',
    threshold: 1.5,
  },
  {
    tvTicker: 'CBOT_MINI:YM1!',
    name: 'E-mini Dow',
    code: 'YM1!',
    shortName: 'YM',
    category: 'futures',
    chartSym: 'YM=F',
    chartSrc: 'yf',
    threshold: 1.2,
  },
  {
    tvTicker: 'NSEIX:NIFTY1!',
    name: 'GIFT Nifty',
    code: 'NIFTY1!',
    shortName: 'GIFT',
    category: 'futures',
    chartSym: '^NSEI',
    chartSrc: 'yf',
    threshold: 1.0,
  },

  // 3. Crypto
  {
    tvTicker: 'CRYPTO:BTCUSD',
    name: 'Bitcoin',
    code: 'BTC',
    category: 'crypto',
    chartSym: 'BTCUSDT',
    chartSrc: 'bn',
    threshold: 3.5,
    isSpecialWatch: true,
  },
  {
    tvTicker: 'CRYPTO:ETHUSD',
    name: 'Ethereum',
    code: 'ETH',
    category: 'crypto',
    chartSym: 'ETHUSDT',
    chartSrc: 'bn',
    threshold: 3.5,
  },
  {
    tvTicker: 'CRYPTO:SOLUSD',
    name: 'Solana',
    code: 'SOL',
    category: 'crypto',
    chartSym: 'SOLUSDT',
    chartSrc: 'bn',
    threshold: 4.5,
  },
  {
    tvTicker: 'CRYPTO:BNBUSD',
    name: 'BNB',
    code: 'BNB',
    category: 'crypto',
    chartSym: 'BNBUSDT',
    chartSrc: 'bn',
    threshold: 3.5,
  },
  {
    tvTicker: 'CRYPTO:XRPUSD',
    name: 'XRP',
    code: 'XRP',
    category: 'crypto',
    chartSym: 'XRPUSDT',
    chartSrc: 'bn',
    threshold: 4.0,
  },
  {
    tvTicker: 'CRYPTO:DOGEUSD',
    name: 'Dogecoin',
    code: 'DOGE',
    category: 'crypto',
    chartSym: 'DOGEUSDT',
    chartSrc: 'bn',
    threshold: 5.0,
  },

  // 4. Commodities
  {
    tvTicker: 'COMEX:GC1!',
    name: 'Gold Futures',
    code: 'GOLD',
    shortName: 'Gold',
    category: 'commodities',
    chartSym: 'GC=F',
    chartSrc: 'yf',
    threshold: 1.25,
    isSpecialWatch: true,
  },
  {
    tvTicker: 'COMEX:SI1!',
    name: 'Silver Futures',
    code: 'SILVER',
    shortName: 'Silver',
    category: 'commodities',
    chartSym: 'SI=F',
    chartSrc: 'yf',
    threshold: 2.0,
  },
  {
    tvTicker: 'NYMEX:CL1!',
    name: 'WTI Crude',
    code: 'CRUDE',
    shortName: 'Crude',
    category: 'commodities',
    chartSym: 'CL=F',
    chartSrc: 'yf',
    threshold: 2.0,
    isSpecialWatch: true,
  },
  {
    tvTicker: 'NYMEX:BZ1!',
    name: 'Brent Crude',
    code: 'BRENT',
    shortName: 'Brent',
    category: 'commodities',
    chartSym: 'BZ=F',
    chartSrc: 'yf',
    threshold: 2.0,
  },
  {
    tvTicker: 'NYMEX:NG1!',
    name: 'Natural Gas',
    code: 'NATGAS',
    shortName: 'NatGas',
    category: 'commodities',
    chartSym: 'NG=F',
    chartSrc: 'yf',
    threshold: 3.0,
  },
  {
    tvTicker: 'COMEX:HG1!',
    name: 'Copper Futures',
    code: 'COPPER',
    shortName: 'Copper',
    category: 'commodities',
    chartSym: 'HG=F',
    chartSrc: 'yf',
    threshold: 2.0,
  },

  // 5. Forex & Dollar
  {
    tvTicker: 'TVC:DXY',
    name: 'Dollar Index',
    code: 'DXY',
    shortName: 'DXY',
    category: 'forex',
    chartSym: 'DX-Y.NYB',
    chartSrc: 'yf',
    threshold: 0.5,
    isSpecialWatch: true,
  },
  {
    tvTicker: 'FX_IDC:USDINR',
    name: 'USD / INR',
    code: 'USD/INR',
    shortName: 'USD/INR',
    category: 'forex',
    chartSym: 'USDINR=X',
    chartSrc: 'yf',
    threshold: 0.35,
  },
  {
    tvTicker: 'FX:EURUSD',
    name: 'EUR / USD',
    code: 'EUR/USD',
    shortName: 'EUR/USD',
    category: 'forex',
    chartSym: 'EURUSD=X',
    chartSrc: 'yf',
    threshold: 0.4,
  },
  {
    tvTicker: 'FX:GBPUSD',
    name: 'GBP / USD',
    code: 'GBP/USD',
    shortName: 'GBP/USD',
    category: 'forex',
    chartSym: 'GBPUSD=X',
    chartSrc: 'yf',
    threshold: 0.45,
  },
  {
    tvTicker: 'FX:USDJPY',
    name: 'USD / JPY',
    code: 'USD/JPY',
    shortName: 'USD/JPY',
    category: 'forex',
    chartSym: 'USDJPY=X',
    chartSrc: 'yf',
    threshold: 0.5,
  },
  {
    tvTicker: 'FX:USDCHF',
    name: 'USD / CHF',
    code: 'USD/CHF',
    shortName: 'USD/CHF',
    category: 'forex',
    chartSym: 'USDCHF=X',
    chartSrc: 'yf',
    threshold: 0.4,
  },
  {
    tvTicker: 'FX:AUDUSD',
    name: 'AUD / USD',
    code: 'AUD/USD',
    shortName: 'AUD/USD',
    category: 'forex',
    chartSym: 'AUDUSD=X',
    chartSrc: 'yf',
    threshold: 0.5,
  },
  {
    tvTicker: 'FX:USDCAD',
    name: 'USD / CAD',
    code: 'USD/CAD',
    shortName: 'USD/CAD',
    category: 'forex',
    chartSym: 'USDCAD=X',
    chartSrc: 'yf',
    threshold: 0.4,
  },
];

const SCAN_FIELDS = [
  'name',
  'description',
  'open',
  'high',
  'low',
  'close',
  'change',
  'change_abs',
  'gap',
  'volume',
  'Perf.W',
  'Perf.1M',
  'price_52_week_high',
  'price_52_week_low',
];

interface CachedTvResult {
  data: Record<string, TvTickerData>;
  rows: FastInfoRow[];
  at: number;
}

let cachedSnapshot: CachedTvResult | null = null;
let lastRequestAt = 0;
const MIN_REQUEST_INTERVAL_MS = 20000;

/**
 * Classifies Breakout / Breakdown status for a ticker item based on TradingView metrics:
 * - BO_UP (Breakout): price breaking out above threshold or near 52W high
 * - BO_DN (Breakdown): price breaking down below -threshold or near 52W low
 * - NEAR_UP (~HI): within 0.25% of day high
 * - NEAR_DN (~LO): within 0.25% of day low
 * - RANGE: normal trading
 */
export function classifyBreakoutStatus(
  price: number,
  high: number,
  low: number,
  chgPct: number,
  threshold = 1.25,
  hi52?: number,
  lo52?: number
): { status: BreakoutStatus; detail: string } {
  if (!Number.isFinite(price) || price <= 0) return { status: 'RANGE', detail: 'Normal' };

  if (hi52 && hi52 > 0 && price >= hi52 * 0.998) {
    return { status: 'BO_UP', detail: `52W High Breakout (${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%)` };
  }
  if (lo52 && lo52 > 0 && price <= lo52 * 1.002) {
    return { status: 'BO_DN', detail: `52W Low Breakdown (${chgPct.toFixed(2)}%)` };
  }

  if (chgPct >= threshold) {
    return { status: 'BO_UP', detail: `Breakout Surge +${chgPct.toFixed(2)}% (≥${threshold}%)` };
  }
  if (chgPct <= -threshold) {
    return { status: 'BO_DN', detail: `Breakdown Drop ${chgPct.toFixed(2)}% (≤-${threshold}%)` };
  }

  if (high > 0 && (high - price) / high <= 0.0025) {
    return { status: 'NEAR_UP', detail: 'Testing Day High' };
  }
  if (low > 0 && (price - low) / low <= 0.0025) {
    return { status: 'NEAR_DN', detail: 'Testing Day Low' };
  }

  return { status: 'RANGE', detail: 'Inside Range' };
}

/**
 * Fetches TradingView scanner data for all monitored global indices, futures, crypto, commodities & forex.
 * Uses client-side caching & rate-limit throttling to prevent TradingView rate limits.
 */
export async function fetchTradingViewTickerData(force = false): Promise<CachedTvResult> {
  const now = Date.now();

  if (cachedSnapshot && !force && now - cachedSnapshot.at < MIN_REQUEST_INTERVAL_MS) {
    return cachedSnapshot;
  }
  if (force && now - lastRequestAt < 8000 && cachedSnapshot) {
    return cachedSnapshot;
  }

  lastRequestAt = now;

  const specByTvTicker = new Map<string, TvTickerSpec>();
  TV_MONITORED_TICKERS.forEach((spec) => {
    specByTvTicker.set(spec.tvTicker, spec);
  });

  let allRaw: { s: string; d: unknown[] }[] = [];

  try {
    const res = await fetch(`/api/tv-ticker${force ? '?refresh=1' : ''}`, {
      cache: 'no-store',
    });
    const ctype = res.headers.get('content-type') || '';
    if (res.ok && ctype.includes('application/json')) {
      const json = await res.json();
      if (Array.isArray(json?.data) && json.data.length > 0) {
        allRaw = json.data;
      }
    }
  } catch {
    // fallback to proxying each scan path or direct public feeds
  }

  if (!allRaw.length) {
    const queryScanner = async (
      path: 'global' | 'futures' | 'forex' | 'coin',
      tickers: string[]
    ): Promise<{ s: string; d: unknown[] }[]> => {
      if (!tickers.length) return [];
      try {
        const targetUrl = `https://scanner.tradingview.com/${path}/scan`;
        const bodyObj = {
          columns: SCAN_FIELDS,
          ignore_unknown_fields: true,
          options: { lang: 'en' },
          range: [0, Math.max(tickers.length, 10)],
          symbols: { tickers },
        };
        const res = await fetch('/api/tv-scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: targetUrl, body: bodyObj }),
        });
        const ctype = res.headers.get('content-type') || '';
        if (!res.ok || !ctype.includes('application/json')) return [];
        const data = await res.json();
        return Array.isArray(data?.data) ? data.data : [];
      } catch {
        return [];
      }
    };

    const globalTickers: string[] = [];
    const futTickers: string[] = [];
    const fxTickers: string[] = [];
    const coinTickers: string[] = [];

    TV_MONITORED_TICKERS.forEach((spec) => {
      if (spec.category === 'indices') globalTickers.push(spec.tvTicker);
      else if (spec.category === 'futures' || spec.category === 'commodities') futTickers.push(spec.tvTicker);
      else if (spec.category === 'forex') {
        if (spec.tvTicker === 'TVC:DXY') globalTickers.push(spec.tvTicker);
        else fxTickers.push(spec.tvTicker);
      } else if (spec.category === 'crypto') coinTickers.push(spec.tvTicker);
    });

    const [globalRaw, futRaw, fxRaw, coinRaw] = await Promise.all([
      queryScanner('global', [...new Set(globalTickers)]),
      queryScanner('futures', [...new Set(futTickers)]),
      queryScanner('forex', [...new Set(fxTickers)]),
      queryScanner('coin', [...new Set(coinTickers)]),
    ]);

    allRaw = [...globalRaw, ...futRaw, ...fxRaw, ...coinRaw];
  }

  // Browser-direct fallback (for static deploys or if TradingView scanner is blocked/rate-limited)
  if (allRaw.length < 20) {
    const existingTv = new Set(allRaw.map((r) => r.s));
    const missingCrypto = TV_MONITORED_TICKERS.filter((s) => s.chartSrc === 'bn' && !existingTv.has(s.tvTicker));
    const missingOther = TV_MONITORED_TICKERS.filter((s) => s.chartSrc !== 'bn' && !existingTv.has(s.tvTicker));

    const directTasks: Promise<void>[] = [];

    if (missingCrypto.length > 0) {
      directTasks.push(
        (async () => {
          try {
            const syms = encodeURIComponent(JSON.stringify(missingCrypto.map((s) => s.chartSym)));
            const r = await fetch(`https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${syms}`, {
              cache: 'no-store',
            });
            if (!r.ok) return;
            const arr = (await r.json()) as Array<{
              symbol?: string;
              openPrice?: string;
              highPrice?: string;
              lowPrice?: string;
              lastPrice?: string;
              priceChangePercent?: string;
              priceChange?: string;
              volume?: string;
            }>;
            if (!Array.isArray(arr)) return;
            const bySym = new Map(arr.map((x) => [String(x.symbol || '').toUpperCase(), x]));
            for (const spec of missingCrypto) {
              const row = bySym.get(spec.chartSym.toUpperCase());
              const close = Number(row?.lastPrice || 0);
              if (!Number.isFinite(close) || close <= 0) continue;
              const open = Number(row?.openPrice || close);
              const high = Number(row?.highPrice || close);
              const low = Number(row?.lowPrice || close);
              const chgPct = Number(row?.priceChangePercent || 0);
              const chgAbs = Number(row?.priceChange || close - open);
              const vol = Number(row?.volume || 0);
              allRaw.push({
                s: spec.tvTicker,
                d: [spec.chartSym, spec.name, open, high, low, close, chgPct, chgAbs, 0, vol, null, null, null, null],
              });
              existingTv.add(spec.tvTicker);
            }
          } catch {
            // ignore direct Binance fallback error
          }
        })()
      );
    }

    if (missingOther.length > 0) {
      directTasks.push(
        (async () => {
          try {
            const r = await fetch('https://eshan6704-marketapi2.hf.space/fastinfo/table', {
              cache: 'no-store',
            });
            if (!r.ok) return;
            const csvText = await r.text();
            const parsed = parseCSV(csvText);
            if (!Array.isArray(parsed) || !parsed.length) return;
            const bySym = new Map(
              parsed.map((x) => [String(x.symbol || '').trim().toUpperCase(), x])
            );
            for (const spec of missingOther) {
              const row = bySym.get(spec.chartSym.toUpperCase());
              const close = Number(row?.price || 0);
              if (!Number.isFinite(close) || close <= 0) continue;
              const prevRaw = Number(row?.prev_close || 0);
              const prev = Number.isFinite(prevRaw) && prevRaw > 0 ? prevRaw : close;
              const chgRaw =
                row?.change_pct != null && row.change_pct !== '' ? Number(row.change_pct) : NaN;
              const chgPct = Number.isFinite(chgRaw)
                ? chgRaw
                : prev > 0
                  ? ((close - prev) / prev) * 100
                  : 0;
              const chgAbs = prev > 0 ? close - prev : 0;
              allRaw.push({
                s: spec.tvTicker,
                d: [
                  spec.chartSym,
                  spec.name,
                  prev,
                  Math.max(close, prev),
                  Math.min(close, prev),
                  close,
                  chgPct,
                  chgAbs,
                  0,
                  0,
                  null,
                  null,
                  null,
                  null,
                ],
              });
              existingTv.add(spec.tvTicker);
            }
          } catch {
            // ignore direct fastinfo CSV fallback error
          }
        })()
      );
    }

    await Promise.all(directTasks);
  }

  if (!allRaw.length && cachedSnapshot) {
    return cachedSnapshot;
  }

  const resultMap: Record<string, TvTickerData> = {};
  const fastInfoRows: FastInfoRow[] = [];

  allRaw.forEach((row) => {
    const tvSym = row.s;
    const spec = specByTvTicker.get(tvSym);
    if (!spec) return;

    const d = Array.isArray(row.d) ? row.d : [];
    const open = Number(d[2]) || 0;
    const high = Number(d[3]) || 0;
    const low = Number(d[4]) || 0;
    const close = Number(d[5]) || 0;
    const chgPct = Number(d[6]) || 0;
    const chgAbs = Number(d[7]) || 0;
    const perf1W = d[10] != null ? Number(d[10]) : undefined;
    const perf1M = d[11] != null ? Number(d[11]) : undefined;
    const hi52 = d[12] != null ? Number(d[12]) : undefined;
    const lo52 = d[13] != null ? Number(d[13]) : undefined;

    const { status, detail } = classifyBreakoutStatus(
      close,
      high,
      low,
      chgPct,
      spec.threshold,
      hi52,
      lo52
    );

    const tickerItem: TvTickerData = {
      ...spec,
      price: close,
      open,
      high,
      low,
      chgPct,
      chgAbs,
      perf1W,
      perf1M,
      hi52,
      lo52,
      status,
      statusDetail: detail,
      updatedAt: now,
    };

    resultMap[spec.tvTicker] = tickerItem;

    fastInfoRows.push({
      symbol: spec.chartSym,
      group: spec.category,
      price: String(close),
      prev_close: String(open > 0 ? open : close / (1 + chgPct / 100)),
      change_pct: String(chgPct),
      status: 'ok',
      is_live: 'true',
      source: 'tradingview',
    });
  });

  const snapshot: CachedTvResult = {
    data: resultMap,
    rows: fastInfoRows,
    at: now,
  };

  if (fastInfoRows.length > 0) {
    cachedSnapshot = snapshot;
  }
  return snapshot;
}

export interface TickerMarketStatus {
  isOpen: boolean;
  hoursToOpen: number | null;
  hoursText: string | null;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function getTzWeekdayAndMin(now: Date, tz: string): { wd: number; curMin: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  let weekday = 'Mon';
  let hh = 0;
  let mm = 0;
  for (const p of parts) {
    if (p.type === 'weekday') weekday = p.value;
    else if (p.type === 'hour') hh = Number(p.value === '24' ? '0' : p.value || 0);
    else if (p.type === 'minute') mm = Number(p.value || 0);
  }
  return { wd: WEEKDAY_INDEX[weekday] ?? 1, curMin: hh * 60 + mm };
}

function fmtHoursDecimal(mins: number): { hoursToOpen: number; hoursText: string } {
  const hrs = Math.max(0.1, Math.round((mins / 60) * 10) / 10);
  return { hoursToOpen: hrs, hoursText: hrs.toFixed(1) };
}

function cashMarketStatus(now: Date, tz: string, openMin: number, closeMin: number): TickerMarketStatus {
  const { wd, curMin } = getTzWeekdayAndMin(now, tz);
  if (wd >= 1 && wd <= 5 && curMin >= openMin && curMin < closeMin) {
    return { isOpen: true, hoursToOpen: null, hoursText: null };
  }
  for (let d = 0; d <= 7; d++) {
    const candWd = (wd + d) % 7;
    if (candWd < 1 || candWd > 5) continue;
    const mins = d * 1440 + openMin - curMin;
    if (mins > 0) {
      const { hoursToOpen, hoursText } = fmtHoursDecimal(mins);
      return { isOpen: false, hoursToOpen, hoursText };
    }
  }
  return { isOpen: false, hoursToOpen: null, hoursText: null };
}

function globexStatus(now: Date): TickerMarketStatus {
  const { wd, curMin } = getTzWeekdayAndMin(now, 'America/New_York');
  const openMin = 18 * 60;
  const breakStartMin = 17 * 60;

  const isOpen =
    (wd === 0 && curMin >= openMin) ||
    (wd >= 1 && wd <= 4 && (curMin < breakStartMin || curMin >= openMin)) ||
    (wd === 5 && curMin < breakStartMin);

  if (isOpen) return { isOpen: true, hoursToOpen: null, hoursText: null };

  let mins: number;
  if ((wd === 0 && curMin < openMin) || (wd >= 1 && wd <= 4 && curMin >= breakStartMin && curMin < openMin)) {
    mins = openMin - curMin;
  } else {
    const daysToSun = (7 - wd) % 7;
    mins = daysToSun * 1440 + openMin - curMin;
  }
  const { hoursToOpen, hoursText } = fmtHoursDecimal(Math.max(1, mins));
  return { isOpen: false, hoursToOpen, hoursText };
}

function forexStatus(now: Date): TickerMarketStatus {
  const { wd, curMin } = getTzWeekdayAndMin(now, 'America/New_York');
  const openMin = 17 * 60;
  const closed = (wd === 5 && curMin >= openMin) || wd === 6 || (wd === 0 && curMin < openMin);
  if (!closed) return { isOpen: true, hoursToOpen: null, hoursText: null };
  const daysToSun = (7 - wd) % 7;
  const mins = daysToSun * 1440 + openMin - curMin;
  const { hoursToOpen, hoursText } = fmtHoursDecimal(Math.max(1, mins));
  return { isOpen: false, hoursToOpen, hoursText };
}

function giftNiftyStatus(now: Date): TickerMarketStatus {
  const { wd, curMin } = getTzWeekdayAndMin(now, 'Asia/Kolkata');
  const inDay = wd >= 1 && wd <= 5 && curMin >= 390 && curMin < 930;
  const inNightStart = wd >= 1 && wd <= 5 && curMin >= 995;
  const inNightEnd = wd >= 2 && wd <= 6 && curMin < 165;
  if (inDay || inNightStart || inNightEnd) {
    return { isOpen: true, hoursToOpen: null, hoursText: null };
  }
  for (let d = 0; d <= 7; d++) {
    const candWd = (wd + d) % 7;
    if (candWd < 1 || candWd > 5) continue;
    for (const openM of [390, 995]) {
      const mins = d * 1440 + openM - curMin;
      if (mins > 0) {
        const { hoursToOpen, hoursText } = fmtHoursDecimal(mins);
        return { isOpen: false, hoursToOpen, hoursText };
      }
    }
  }
  return { isOpen: false, hoursToOpen: null, hoursText: null };
}

export function getTickerMarketStatus(
  spec: Pick<TvTickerSpec, 'tvTicker' | 'category'>,
  now: Date = new Date()
): TickerMarketStatus {
  if (spec.category === 'crypto') {
    return { isOpen: true, hoursToOpen: null, hoursText: null };
  }
  if (spec.category === 'commodities') {
    return globexStatus(now);
  }
  if (spec.category === 'forex') {
    return spec.tvTicker === 'TVC:DXY' ? globexStatus(now) : forexStatus(now);
  }
  if (spec.category === 'futures') {
    return spec.tvTicker === 'NSEIX:NIFTY1!' ? giftNiftyStatus(now) : globexStatus(now);
  }
  // Global cash indices
  const id = spec.tvTicker;
  if (id === 'NSE:NIFTY' || id === 'NSE:BANKNIFTY' || id === 'BSE:SENSEX') {
    return cashMarketStatus(now, 'Asia/Kolkata', 9 * 60 + 15, 15 * 60 + 30);
  }
  if (id === 'XETR:DAX') {
    return cashMarketStatus(now, 'Europe/Berlin', 9 * 60, 17 * 60 + 30);
  }
  if (id === 'FTSE:UKX') {
    return cashMarketStatus(now, 'Europe/London', 8 * 60, 16 * 60 + 30);
  }
  if (id === 'TVC:NI225') {
    return cashMarketStatus(now, 'Asia/Tokyo', 9 * 60, 15 * 60 + 30);
  }
  if (id === 'TVC:HSI') {
    return cashMarketStatus(now, 'Asia/Hong_Kong', 9 * 60 + 30, 16 * 60);
  }
  if (id === 'TVC:US10Y') {
    return globexStatus(now);
  }
  return cashMarketStatus(now, 'America/New_York', 9 * 60 + 30, 16 * 60);
}

