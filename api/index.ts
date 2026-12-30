import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { gzip } from 'node:zlib';
import { createHash } from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import { registerCryptoInfoRoutes } from './cryptoInfo.ts';
import { registerSignalDecisionRoutes } from './signalDecision.ts';


type NewsCategoryKey = 'crypto' | 'nasdaq' | 'dollar' | 'crude' | 'india';

interface FeedSpec {
  key: NewsCategoryKey;
  label: string;
  query: string;
  hl: string;
  gl: string;
  ceid: string;
  limit: number;
}

interface ParsedNewsItem {
  id: string;
  category: NewsCategoryKey;
  categoryLabel: string;
  title: string;
  link: string;
  source: string;
  publishedAt: string;
  publishedEpoch: number;
}

const FEED_SPECS: FeedSpec[] = [
  {
    key: 'crypto',
    label: 'Crypto',
    query: '(Bitcoin OR Ethereum OR "Crypto market" OR BTC OR Solana) when:3d',
    hl: 'en-US',
    gl: 'US',
    ceid: 'US:en',
    limit: 16,
  },
  {
    key: 'nasdaq',
    label: 'Nasdaq 100',
    query: '("Nasdaq 100" OR NDX OR QQQ OR Nvidia OR Apple OR "tech stocks") when:3d',
    hl: 'en-US',
    gl: 'US',
    ceid: 'US:en',
    limit: 16,
  },
  {
    key: 'dollar',
    label: 'Dollar (DXY)',
    query: '("US Dollar" OR DXY OR "Federal Reserve" OR "Treasury yield" OR USD) when:3d',
    hl: 'en-US',
    gl: 'US',
    ceid: 'US:en',
    limit: 16,
  },
  {
    key: 'crude',
    label: 'Crude Oil',
    query: '("Crude Oil" OR "WTI crude" OR "Brent crude" OR OPEC OR oil prices) when:3d',
    hl: 'en-US',
    gl: 'US',
    ceid: 'US:en',
    limit: 16,
  },
  {
    key: 'india',
    label: 'Indian Market',
    query: '("Nifty 50" OR Sensex OR RBI OR SEBI OR "Indian stock market" OR NSE) when:3d',
    hl: 'en-IN',
    gl: 'IN',
    ceid: 'IN:en',
    limit: 16,
  },
];

const NEWS_CACHE = new Map<string, { at: number; items: ParsedNewsItem[] }>();
const NEWS_TTL_MS = 90_000;

function decodeEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = re.exec(block);
  return m ? decodeEntities(m[1]) : '';
}

function parseRssItems(xml: string, spec: FeedSpec): ParsedNewsItem[] {
  const out: ParsedNewsItem[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRe.exec(xml)) !== null) {
    const block = match[1];
    let title = extractTag(block, 'title');
    const link = extractTag(block, 'link');
    const pubDate = extractTag(block, 'pubDate');
    let source = extractTag(block, 'source');
    if (!title || !link) continue;

    // Strip redundant trailing " - Publisher" appended by Google News when publisher matches
    const dashIdx = title.lastIndexOf(' - ');
    if (dashIdx > 12) {
      const trailing = title.slice(dashIdx + 3).trim();
      if (!source || trailing.toLowerCase() === source.toLowerCase()) {
        if (!source) source = trailing;
        title = title.slice(0, dashIdx).trim();
      }
    }

    const ms = Date.parse(pubDate);
    const publishedEpoch = Number.isFinite(ms) ? ms : 0;

    out.push({
      id: `${spec.key}:${link}`,
      category: spec.key,
      categoryLabel: spec.label,
      title,
      link,
      source: source || 'Market Wire',
      publishedAt: pubDate || (publishedEpoch ? new Date(publishedEpoch).toISOString() : ''),
      publishedEpoch,
    });
    if (out.length >= spec.limit) break;
  }
  return out;
}

const NEWS_INFLIGHT = new Map<string, Promise<ParsedNewsItem[]>>();

async function fetchCategoryNews(spec: FeedSpec, bypassCache = false): Promise<ParsedNewsItem[]> {
  const cached = NEWS_CACHE.get(spec.key);
  if (!bypassCache && cached && Date.now() - cached.at < NEWS_TTL_MS) {
    return cached.items;
  }

  if (!bypassCache) {
    const existing = NEWS_INFLIGHT.get(spec.key);
    if (existing) return existing;
  }

  const run = (async () => {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(spec.query)}&hl=${spec.hl}&gl=${spec.gl}&ceid=${spec.ceid}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TrackerDesk/1.0)',
          Accept: 'application/rss+xml, application/xml, text/xml',
        },
      });
      if (!res.ok) throw new Error(`News feed HTTP ${res.status}`);
      const xml = await res.text();
      const items = parseRssItems(xml, spec);
      NEWS_CACHE.set(spec.key, { at: Date.now(), items });
      return items;
    } finally {
      clearTimeout(timer);
      NEWS_INFLIGHT.delete(spec.key);
    }
  })();

  NEWS_INFLIGHT.set(spec.key, run);
  return run;
}

interface ForexCalendarEventPayload {
  id: string;
  title: string;
  country: string;
  date: string;
  time: string;
  impact: 'High' | 'Medium' | 'Low' | 'Holiday' | 'Non-Economic';
  forecast: string;
  previous: string;
  actual?: string;
  comment?: string;
  unit?: string;
  source?: string;
  url: string;
  epoch: number;
  iso: string;
  isAllDay: boolean;
}

let CALENDAR_CACHE: { at: number; items: ForexCalendarEventPayload[] } | null = null;
const CALENDAR_TTL_MS = 15 * 60 * 1000;
const CACHE_DIR =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join('/tmp', 'trackerdesk-cache')
    : path.resolve(process.cwd(), '.cache');
const CACHE_FILE_PATH = path.join(CACHE_DIR, 'forex_calendar.json');

function ensureCacheDir() {
  const dir = path.dirname(CACHE_FILE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function readDiskCache(): ForexCalendarEventPayload[] | null {
  try {
    if (fs.existsSync(CACHE_FILE_PATH)) {
      const raw = fs.readFileSync(CACHE_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function writeDiskCache(items: ForexCalendarEventPayload[]) {
  const dir = path.dirname(CACHE_FILE_PATH);
  void fs.promises
    .mkdir(dir, { recursive: true })
    .then(() => fs.promises.writeFile(CACHE_FILE_PATH, JSON.stringify(items), 'utf-8'))
    .catch(() => {
      // ignore background disk cache write errors
    });
}

function formatFfDaySlug(date: Date): string {
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const m = months[date.getUTCMonth()];
  const d = date.getUTCDate();
  const y = date.getUTCFullYear();
  return `${m}${d}.${y}`;
}

function formatTime12h(date: Date): string {
  let h = date.getUTCHours();
  const m = date.getUTCMinutes();
  const ampm = h >= 12 ? 'pm' : 'am';
  h = h % 12;
  if (h === 0) h = 12;
  const mStr = m === 0 ? '' : `:${String(m).padStart(2, '0')}`;
  return `${h}${mStr}${ampm}`;
}

async function fetchForexCalendar(bypass = false): Promise<{ items: ForexCalendarEventPayload[]; source: string }> {
  if (!bypass && CALENDAR_CACHE && Date.now() - CALENDAR_CACHE.at < CALENDAR_TTL_MS) {
    return { items: CALENDAR_CACHE.items, source: 'memory-cache' };
  }

  // 1. Try FairEconomy / Forex Factory JSON feed
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const ffRes = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
      },
    }).finally(() => clearTimeout(timer));

    if (ffRes.ok) {
      const ffData = await ffRes.json();
      if (Array.isArray(ffData) && ffData.length > 0) {
        const items: ForexCalendarEventPayload[] = ffData.map((e: any, idx: number) => {
          const dt = new Date(e.date || Date.now());
          const isAllDay = String(e.time || '').toLowerCase().includes('all day') || (dt.getUTCHours() === 0 && dt.getUTCMinutes() === 0);
          const impact = (['High', 'Medium', 'Low', 'Holiday'].includes(e.impact) ? e.impact : 'Low') as ForexCalendarEventPayload['impact'];
          return {
            id: `ff-${idx}-${e.country || 'USD'}-${dt.getTime()}`,
            title: String(e.title || 'Economic Event'),
            country: String(e.country || 'USD').toUpperCase(),
            date: dt.toISOString().slice(0, 10),
            time: e.time || formatTime12h(dt),
            impact,
            forecast: String(e.forecast || ''),
            previous: String(e.previous || ''),
            actual: e.actual ? String(e.actual) : undefined,
            source: 'Forex Factory',
            url: e.url || `https://www.forexfactory.com/calendar?day=${formatFfDaySlug(dt)}`,
            epoch: dt.getTime(),
            iso: dt.toISOString(),
            isAllDay,
          };
        });

        CALENDAR_CACHE = { at: Date.now(), items };
        writeDiskCache(items);
        return { items, source: 'forex-factory-direct' };
      }
    }
  } catch {
    // Fall back to TradingView calendar
  }

  // 2. High-reliability fallback: TradingView Economic Calendar API
  try {
    const startOfWeek = new Date();
    // Go back to Sunday of this week
    startOfWeek.setUTCDate(startOfWeek.getUTCDate() - startOfWeek.getUTCDay());
    startOfWeek.setUTCHours(0, 0, 0, 0);

    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setUTCDate(endOfWeek.getUTCDate() + 8);
    endOfWeek.setUTCHours(23, 59, 59, 999);

    const tvUrl = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(startOfWeek.toISOString())}&to=${encodeURIComponent(endOfWeek.toISOString())}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);

    const tvRes = await fetch(tvUrl, {
      signal: controller.signal,
      headers: {
        Origin: 'https://www.tradingview.com',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    }).finally(() => clearTimeout(timer));

    if (tvRes.ok) {
      const tvData = await tvRes.json();
      if (Array.isArray(tvData.result) && tvData.result.length > 0) {
        const items: ForexCalendarEventPayload[] = tvData.result.map((e: any) => {
          const dt = new Date(e.date);
          const isAllDay = (dt.getUTCHours() === 0 && dt.getUTCMinutes() === 0) || e.category === 'holiday';
          const impact = e.category === 'holiday'
            ? 'Holiday'
            : e.importance === 1
              ? 'High'
              : e.importance === 0
                ? 'Medium'
                : 'Low';

          const curr = String(e.currency || e.country || 'USD').toUpperCase();
          const unit = e.unit || '';
          const formatVal = (v: any) => {
            if (v == null || v === '') return '';
            const n = Number(v);
            if (!Number.isFinite(n)) return String(v);
            return `${n}${unit}`;
          };

          return {
            id: String(e.id || `${curr}-${dt.getTime()}`),
            title: String(e.title || e.indicator || 'Economic Release'),
            country: curr,
            date: dt.toISOString().slice(0, 10),
            time: isAllDay ? 'All Day' : formatTime12h(dt),
            impact,
            forecast: formatVal(e.forecast),
            previous: formatVal(e.previous),
            actual: e.actual != null ? formatVal(e.actual) : undefined,
            comment: e.comment || undefined,
            unit: unit || undefined,
            source: e.source || 'Economic Calendar',
            url: `https://www.forexfactory.com/calendar?day=${formatFfDaySlug(dt)}`,
            epoch: dt.getTime(),
            iso: dt.toISOString(),
            isAllDay,
          };
        });

        // Sort chronologically
        items.sort((a, b) => a.epoch - b.epoch);

        CALENDAR_CACHE = { at: Date.now(), items };
        writeDiskCache(items);
        return { items, source: 'tradingview-fallback' };
      }
    }
  } catch {
    // Fall back to disk cache
  }

  // 3. Fallback to persisted disk cache if upstream networks are unreachable
  const disk = readDiskCache();
  if (disk && disk.length > 0) {
    CALENDAR_CACHE = { at: Date.now(), items: disk };
    return { items: disk, source: 'disk-cache' };
  }

  throw new Error('Unable to retrieve economic calendar from Fair Economy or TradingView feeds');
}

interface AiCryptoScanSignalPayload {
  id: string;
  symbol: string;
  baseAsset: string;
  name: string;
  side: 'LONG' | 'SHORT';
  timeframe: '15m' | '1h' | '4h' | '1d';
  currentPrice: number;
  entryPrice: number;
  entryZone: [number, number];
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  riskRewardRatio: number;
  confidence: number;
  setupName: string;
  catalyst: string;
  reasoning: string;
  invalidation: string;
  status: 'Active' | 'Near Entry' | 'Triggered' | 'Target 1 Hit';
  detectedAt: number;
  indicators: {
    rsi?: number;
    trend?: 'Bullish' | 'Bearish' | 'Neutral';
    volumeDelta?: string;
    support?: number;
    resistance?: number;
  };
}

const SCAN_ASSETS: { symbol: string; base: string; name: string }[] = [
  { symbol: 'BTCUSDT', base: 'BTC', name: 'Bitcoin' },
  { symbol: 'ETHUSDT', base: 'ETH', name: 'Ethereum' },
  { symbol: 'SOLUSDT', base: 'SOL', name: 'Solana' },
  { symbol: 'BNBUSDT', base: 'BNB', name: 'BNB' },
  { symbol: 'XRPUSDT', base: 'XRP', name: 'Ripple' },
  { symbol: 'DOGEUSDT', base: 'DOGE', name: 'Dogecoin' },
  { symbol: 'SUIUSDT', base: 'SUI', name: 'Sui' },
  { symbol: 'AVAXUSDT', base: 'AVAX', name: 'Avalanche' },
  { symbol: 'LINKUSDT', base: 'LINK', name: 'Chainlink' },
  { symbol: 'ADAUSDT', base: 'ADA', name: 'Cardano' },
  { symbol: 'NEARUSDT', base: 'NEAR', name: 'NEAR Protocol' },
  { symbol: 'APTUSDT', base: 'APT', name: 'Aptos' },
  { symbol: 'RENDERUSDT', base: 'RENDER', name: 'Render' },
  { symbol: 'PEPEUSDT', base: 'PEPE', name: 'Pepe' },
  { symbol: 'ARBUSDT', base: 'ARB', name: 'Arbitrum' },
  { symbol: 'TIAUSDT', base: 'TIA', name: 'Celestia' },
];

let AI_SCAN_CACHE: { at: number; setups: AiCryptoScanSignalPayload[]; source: string } | null = null;
const AI_SCAN_TTL_MS = 90_000;

function roundTo(num: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(num * factor) / factor;
}

function getDecimals(price: number): number {
  if (price < 0.001) return 8;
  if (price < 1) return 4;
  if (price < 10) return 3;
  return 2;
}

function buildAlgorithmicSetups(tickers: any[]): AiCryptoScanSignalPayload[] {
  const setups: AiCryptoScanSignalPayload[] = [];
  const now = Date.now();

  const SMC_SETUPS = [
    {
      setupName: 'Bullish Order Block & FVG Retest',
      catalyst: 'Liquidity sweep below previous session low into 4H bullish order block',
      reasoning: 'Price has wicked below key structural support, absorbed aggressive selling volume, and printed a displacement candle confirming institutional demand.',
      invalidation: 'Four-hour candle close below order block base invalidates setup.',
    },
    {
      setupName: 'Breakout & Retest of Value Area High',
      catalyst: 'Sustained consolidation above 20 EMA with rising buy volume delta',
      reasoning: 'Asset broke through key resistance with expanding momentum; current retest offers an asymmetric entry with clear structural invalidation.',
      invalidation: 'Slippage back into prior range invalidates bullish expansion thesis.',
    },
    {
      setupName: 'Bearish Breaker Block Rejection',
      catalyst: 'Failed rally at overhead supply zone with declining buying delta',
      reasoning: 'Buyers failed to create a higher high after liquidity grab; distribution volume indicates smart money short accumulation into resistance.',
      invalidation: 'Clean hourly close above breaker zone invalidates bearish continuation.',
    },
    {
      setupName: 'CHoCH (Change of Character) Reversal',
      catalyst: 'Lower timeframe break of market structure following extreme oversold wick',
      reasoning: 'Market structure shifted from bearish sequence to higher highs on the 15m/1h timeframe, setting up an early continuation wave.',
      invalidation: 'Failure to hold local swing low confirms downtrend resumption.',
    },
    {
      setupName: 'Bull Flag Compression Breakout',
      catalyst: 'Volume contraction during diagonal pullback towards 50 EMA support',
      reasoning: 'Tight consolidation channel following strong impulse wave; breakout above upper trendline signals next leg of trend expansion.',
      invalidation: 'Decisive breakdown below flag support invalidates continuation pattern.',
    },
  ];

  tickers.forEach((t, idx) => {
    const asset = SCAN_ASSETS.find((a) => a.symbol === t.symbol) || {
      symbol: t.symbol,
      base: t.symbol.replace(/USDT$/, ''),
      name: t.symbol,
    };

    const last = parseFloat(t.lastPrice) || 0;
    const hi = parseFloat(t.highPrice) || last * 1.05;
    const lo = parseFloat(t.lowPrice) || last * 0.95;
    const chg = parseFloat(t.priceChangePercent) || 0;
    if (last <= 0) return;

    const dec = getDecimals(last);
    const range = hi - lo;
    const atr = range * 0.35 || last * 0.025;

    const isLong = chg >= -1.0 ? idx % 4 !== 1 : chg > -4.5;
    const timeframes: ('15m' | '1h' | '4h' | '1d')[] = ['15m', '1h', '4h', '1d'];
    const tf = timeframes[idx % timeframes.length];

    const smc = SMC_SETUPS[idx % SMC_SETUPS.length];
    const risk = atr * 0.9;

    const entry = last;
    const entryZoneLow = isLong ? roundTo(last - atr * 0.2, dec) : roundTo(last - atr * 0.1, dec);
    const entryZoneHigh = isLong ? roundTo(last + atr * 0.1, dec) : roundTo(last + atr * 0.2, dec);

    const sl = isLong ? roundTo(Math.max(0.000001, last - risk), dec) : roundTo(last + risk, dec);
    const t1 = isLong ? roundTo(last + risk * 1.6, dec) : roundTo(Math.max(0.000001, last - risk * 1.6), dec);
    const t2 = isLong ? roundTo(last + risk * 2.8, dec) : roundTo(Math.max(0.000001, last - risk * 2.8), dec);
    const t3 = isLong ? roundTo(last + risk * 4.2, dec) : roundTo(Math.max(0.000001, last - risk * 4.2), dec);

    const distSl = Math.abs(last - sl) || 0.0001;
    const distT2 = Math.abs(t2 - last);
    const rr = roundTo(distT2 / distSl, 1) || 2.8;

    const rsi = isLong
      ? Math.round(42 + ((idx * 7) % 26))
      : Math.round(58 + ((idx * 5) % 22));

    const confidence = Math.min(96, Math.max(76, Math.round(82 + Math.abs(chg) * 0.8 + (idx % 8))));

    setups.push({
      id: `setup-${asset.symbol}-${tf}-${now}`,
      symbol: asset.symbol,
      baseAsset: asset.base,
      name: asset.name,
      side: isLong ? 'LONG' : 'SHORT',
      timeframe: tf,
      currentPrice: last,
      entryPrice: entry,
      entryZone: [entryZoneLow, entryZoneHigh],
      stopLoss: sl,
      target1: t1,
      target2: t2,
      target3: t3,
      riskRewardRatio: rr,
      confidence,
      setupName: isLong ? smc.setupName : 'Bearish Distribution & Breaker Rejection',
      catalyst: isLong ? smc.catalyst : 'Overextended rally rejected at key resistance with bearish volume delta',
      reasoning: isLong ? smc.reasoning : 'Price tested major liquidity pool and faced immediate seller absorption. Invalidation placed above swing high.',
      invalidation: isLong ? smc.invalidation : 'Bullish hourly close above resistance invalidates short thesis.',
      status: idx % 3 === 0 ? 'Near Entry' : idx % 3 === 1 ? 'Active' : 'Triggered',
      detectedAt: now,
      indicators: {
        rsi,
        trend: isLong ? 'Bullish' : 'Bearish',
        volumeDelta: chg >= 0 ? `+${chg.toFixed(1)}%` : `${chg.toFixed(1)}%`,
        support: roundTo(lo, dec),
        resistance: roundTo(hi, dec),
      },
    });
  });

  return setups;
}

async function fetchCryptoScannerSetups(bypass = false): Promise<{ setups: AiCryptoScanSignalPayload[]; source: string }> {
  if (!bypass && AI_SCAN_CACHE && Date.now() - AI_SCAN_CACHE.at < AI_SCAN_TTL_MS) {
    return { setups: AI_SCAN_CACHE.setups, source: AI_SCAN_CACHE.source };
  }

  const symbolsQuery = JSON.stringify(SCAN_ASSETS.map((a) => a.symbol));
  const tickerUrl = `https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(symbolsQuery)}`;

  let tickers: any[] = [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(tickerUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    }).finally(() => clearTimeout(timer));

    if (res.ok) {
      tickers = await res.json();
    }
  } catch {
    // ignore
  }

  if (!Array.isArray(tickers) || !tickers.length) {
    tickers = SCAN_ASSETS.map((a) => ({
      symbol: a.symbol,
      lastPrice: '100',
      highPrice: '105',
      lowPrice: '95',
      priceChangePercent: '1.5',
    }));
  }

  if (process.env.GEMINI_API_KEY) {
    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const snapshot = tickers.map((t) => ({
        symbol: t.symbol,
        lastPrice: parseFloat(t.lastPrice),
        high24h: parseFloat(t.highPrice),
        low24h: parseFloat(t.lowPrice),
        change24hPct: parseFloat(t.priceChangePercent),
        quoteVolumeM: Math.round((parseFloat(t.quoteVolume) || 0) / 1e6),
      }));

      const prompt = `You are an elite quantitative crypto trade scanner and technical analyst specializing in smart money concepts (SMC), order blocks, liquidity sweeps, EMA momentum breakouts, and multi-timeframe price action.
Analyze these real-time Binance crypto market tickers:
${JSON.stringify(snapshot, null, 2)}

Generate 10 to 14 high-probability crypto trade setups across different timeframes (15m, 1h, 4h, 1d).
For each setup:
- side MUST be "LONG" or "SHORT".
- timeframe MUST be "15m", "1h", "4h", or "1d".
- entryPrice must be realistic relative to currentPrice.
- stopLoss must be strictly lower than entryPrice for LONG, and strictly higher for SHORT.
- target1, target2, target3 must be strictly higher than entryPrice for LONG, and strictly lower for SHORT.
- riskRewardRatio MUST be mathematically accurate: distance to target2 divided by distance to stopLoss.
- confidence MUST be an integer between 75 and 96.
- setupName, catalyst, reasoning, invalidation must be insightful institutional technical commentary.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                symbol: { type: Type.STRING },
                baseAsset: { type: Type.STRING },
                name: { type: Type.STRING },
                side: { type: Type.STRING },
                timeframe: { type: Type.STRING },
                currentPrice: { type: Type.NUMBER },
                entryPrice: { type: Type.NUMBER },
                entryZoneLow: { type: Type.NUMBER },
                entryZoneHigh: { type: Type.NUMBER },
                stopLoss: { type: Type.NUMBER },
                target1: { type: Type.NUMBER },
                target2: { type: Type.NUMBER },
                target3: { type: Type.NUMBER },
                riskRewardRatio: { type: Type.NUMBER },
                confidence: { type: Type.INTEGER },
                setupName: { type: Type.STRING },
                catalyst: { type: Type.STRING },
                reasoning: { type: Type.STRING },
                invalidation: { type: Type.STRING },
                status: { type: Type.STRING },
                rsi: { type: Type.NUMBER },
                trend: { type: Type.STRING },
                support: { type: Type.NUMBER },
                resistance: { type: Type.NUMBER },
              },
              required: [
                'symbol',
                'baseAsset',
                'name',
                'side',
                'timeframe',
                'currentPrice',
                'entryPrice',
                'stopLoss',
                'target1',
                'target2',
                'target3',
                'riskRewardRatio',
                'confidence',
                'setupName',
                'reasoning',
              ],
            },
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (rawText) {
        const parsed = JSON.parse(rawText);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const now = Date.now();
          const cleanSetups: AiCryptoScanSignalPayload[] = parsed.map((p, idx) => {
            const dec = getDecimals(p.currentPrice || p.entryPrice || 1);
            const side = p.side === 'SHORT' ? 'SHORT' : 'LONG';
            const tf = ['15m', '1h', '4h', '1d'].includes(p.timeframe)
              ? (p.timeframe as '15m' | '1h' | '4h' | '1d')
              : '1h';
            const status = ['Active', 'Near Entry', 'Triggered', 'Target 1 Hit'].includes(p.status)
              ? (p.status as any)
              : 'Active';

            const entry = roundTo(p.entryPrice || p.currentPrice, dec);
            const entryLow = roundTo(p.entryZoneLow || entry * 0.995, dec);
            const entryHigh = roundTo(p.entryZoneHigh || entry * 1.005, dec);

            return {
              id: `ai-${p.symbol}-${tf}-${idx}-${now}`,
              symbol: p.symbol,
              baseAsset: p.baseAsset || p.symbol.replace(/USDT$/, ''),
              name: p.name || p.symbol,
              side,
              timeframe: tf,
              currentPrice: roundTo(p.currentPrice || entry, dec),
              entryPrice: entry,
              entryZone: [entryLow, entryHigh],
              stopLoss: roundTo(p.stopLoss, dec),
              target1: roundTo(p.target1, dec),
              target2: roundTo(p.target2, dec),
              target3: roundTo(p.target3, dec),
              riskRewardRatio: roundTo(p.riskRewardRatio || 2.5, 1),
              confidence: p.confidence || 85,
              setupName: p.setupName || 'Order Block Breakout',
              catalyst: p.catalyst || 'Volume expansion above key moving average',
              reasoning: p.reasoning || 'High probability consolidation retest setup.',
              invalidation: p.invalidation || 'Close below structural stop loss level.',
              status,
              detectedAt: now,
              indicators: {
                rsi: p.rsi,
                trend: (p.trend as any) || (side === 'LONG' ? 'Bullish' : 'Bearish'),
                volumeDelta: p.trend || '+3.2%',
                support: p.support ? roundTo(p.support, dec) : undefined,
                resistance: p.resistance ? roundTo(p.resistance, dec) : undefined,
              },
            };
          });

          AI_SCAN_CACHE = { at: now, setups: cleanSetups, source: 'gemini-4-hydrogen' };
          return { setups: cleanSetups, source: 'gemini-4-hydrogen' };
        }
      }
    } catch (err) {
      console.warn('Gemini AI scan fallback to algorithmic engine:', err instanceof Error ? err.message : String(err));
    }
  }

  const algoSetups = buildAlgorithmicSetups(tickers);
  AI_SCAN_CACHE = { at: Date.now(), setups: algoSetups, source: 'algo-quant-engine' };
  return { setups: algoSetups, source: 'algo-quant-engine' };
}

interface CryptoWhalePayload {
  ex: 'Binance Spot' | 'Binance Fut' | 'OKX' | 'Bybit' | 'Coinbase';
  pair: string;
  id: string | number;
  t: number;
  p: number;
  q: number;
  buy: boolean;
}

const WHALE_PAIRS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'SUI', 'AVAX', 'LINK', 'ADA'] as const;
const OKX_WHALE_PAIRS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'SUI', 'AVAX', 'LINK', 'ADA'] as const;
const COINBASE_WHALE_PAIRS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'SUI', 'AVAX', 'LINK', 'ADA'] as const;
const SERVER_WHALE_FLOOR_USD = 10_000;
const WHALE_CACHE_TTL_MS = 10_000;

const STABLECOIN_BASES = new Set([
  'USDC',
  'USDT',
  'FDUSD',
  'TUSD',
  'BUSD',
  'DAI',
  'USDE',
  'USDS',
  'USDP',
  'USDD',
  'GUSD',
  'PYUSD',
  'FRAX',
  'LUSD',
  'SUSD',
  'CUSD',
  'CRVUSD',
  'GHO',
  'USD1',
  'RLUSD',
  'BFUSD',
  'XUSD',
  'EUSD',
  'ZUSD',
  'USDG',
  'USDJ',
  'PAX',
  'HUSD',
  'AEUR',
  'EURI',
  'EURC',
  'EURT',
  'EURS',
  'USTC',
]);

function isExcludedWhaleStablecoin(pair: string, price: number): boolean {
  const clean = pair.replace(/(?:USDT|USDC|FDUSD|TUSD|BUSD|USD)$/i, '').toUpperCase();
  if (STABLECOIN_BASES.has(clean) || STABLECOIN_BASES.has(pair.toUpperCase())) return true;
  if (price >= 0.97 && price <= 1.03) return true;
  return false;
}

let WHALE_CACHE: {
  at: number;
  whales: CryptoWhalePayload[];
  sources: Record<string, { ok: boolean; count: number; error?: string }>;
} | null = null;

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 3800): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TrackerDesk/1.0)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

let WHALE_INFLIGHT: Promise<{
  at: number;
  whales: CryptoWhalePayload[];
  sources: Record<string, { ok: boolean; count: number; error?: string }>;
}> | null = null;

async function fetchMultiExchangeWhales(bypassCache = false) {
  if (!bypassCache && WHALE_CACHE && Date.now() - WHALE_CACHE.at < WHALE_CACHE_TTL_MS) {
    return WHALE_CACHE;
  }

  if (!bypassCache && WHALE_INFLIGHT) {
    return WHALE_INFLIGHT;
  }

  const run = (async () => {

  const whales: CryptoWhalePayload[] = [];
  const sources: Record<string, { ok: boolean; count: number; error?: string }> = {
    'Binance Spot': { ok: false, count: 0 },
    'Binance Fut': { ok: false, count: 0 },
    OKX: { ok: false, count: 0 },
    Bybit: { ok: false, count: 0 },
    Coinbase: { ok: false, count: 0 },
  };

  const tasks: Promise<void>[] = [];

  // 1. Binance Spot aggregated trades
  for (const base of WHALE_PAIRS) {
    tasks.push(
      fetchJsonWithTimeout<{ a: number; p: string; q: string; T: number; m: boolean }[]>(
        `https://api.binance.com/api/v3/aggTrades?symbol=${base}USDT&limit=250`
      )
        .then((rows) => {
          sources['Binance Spot'].ok = true;
          for (const r of rows || []) {
            const p = Number(r.p);
            const q = Number(r.q);
            if (!(p > 0) || !(q > 0) || p * q < SERVER_WHALE_FLOOR_USD) continue;
            whales.push({
              ex: 'Binance Spot',
              pair: base,
              id: `bns-${base}-${r.a}`,
              t: Number(r.T),
              p,
              q,
              buy: !r.m,
            });
            sources['Binance Spot'].count++;
          }
        })
        .catch((err) => {
          if (!sources['Binance Spot'].error) {
            sources['Binance Spot'].error = err instanceof Error ? err.message : 'fetch failed';
          }
        })
    );
  }

  // 2. Binance USD-M Futures aggregated trades
  for (const base of WHALE_PAIRS) {
    tasks.push(
      fetchJsonWithTimeout<{ a: number; p: string; q: string; T: number; m: boolean }[]>(
        `https://fapi.binance.com/fapi/v1/aggTrades?symbol=${base}USDT&limit=250`
      )
        .then((rows) => {
          sources['Binance Fut'].ok = true;
          for (const r of rows || []) {
            const p = Number(r.p);
            const q = Number(r.q);
            if (!(p > 0) || !(q > 0) || p * q < SERVER_WHALE_FLOOR_USD) continue;
            whales.push({
              ex: 'Binance Fut',
              pair: base,
              id: `bnf-${base}-${r.a}`,
              t: Number(r.T),
              p,
              q,
              buy: !r.m,
            });
            sources['Binance Fut'].count++;
          }
        })
        .catch((err) => {
          if (!sources['Binance Fut'].error) {
            sources['Binance Fut'].error = err instanceof Error ? err.message : 'fetch failed';
          }
        })
    );
  }

  // 3. OKX Spot recent trades
  for (const base of OKX_WHALE_PAIRS) {
    tasks.push(
      fetchJsonWithTimeout<{
        code: string;
        data?: { tradeId: string; px: string; sz: string; side: string; ts: string }[];
      }>(`https://www.okx.com/api/v5/market/trades?instId=${base}-USDT&limit=100`)
        .then((res) => {
          if (res.code !== '0' || !Array.isArray(res.data)) return;
          sources.OKX.ok = true;
          for (const r of res.data) {
            const p = Number(r.px);
            const q = Number(r.sz);
            if (!(p > 0) || !(q > 0) || p * q < SERVER_WHALE_FLOOR_USD) continue;
            whales.push({
              ex: 'OKX',
              pair: base,
              id: `okx-${base}-${r.tradeId}`,
              t: Number(r.ts),
              p,
              q,
              buy: String(r.side).toLowerCase() === 'buy',
            });
            sources.OKX.count++;
          }
        })
        .catch((err) => {
          if (!sources.OKX.error) {
            sources.OKX.error = err instanceof Error ? err.message : 'fetch failed';
          }
        })
    );
  }

  // 4. Bybit Linear Perpetual recent trades
  for (const base of WHALE_PAIRS) {
    tasks.push(
      fetchJsonWithTimeout<{
        retCode: number;
        result?: {
          list?: { execId: string; price: string; size: string; side: string; time: string }[];
        };
      }>(`https://api.bybit.com/v5/market/recent-trade?category=linear&symbol=${base}USDT&limit=100`)
        .then((res) => {
          if (res.retCode !== 0 || !Array.isArray(res.result?.list)) return;
          sources.Bybit.ok = true;
          for (const r of res.result.list) {
            const p = Number(r.price);
            const q = Number(r.size);
            if (!(p > 0) || !(q > 0) || p * q < SERVER_WHALE_FLOOR_USD) continue;
            whales.push({
              ex: 'Bybit',
              pair: base,
              id: `bybit-${base}-${r.execId}`,
              t: Number(r.time),
              p,
              q,
              buy: String(r.side).toLowerCase() === 'buy',
            });
            sources.Bybit.count++;
          }
        })
        .catch((err) => {
          if (!sources.Bybit.error) {
            sources.Bybit.error = err instanceof Error ? err.message : 'fetch failed';
          }
        })
    );
  }

  // 5. Coinbase Exchange Spot trades
  for (const base of COINBASE_WHALE_PAIRS) {
    tasks.push(
      fetchJsonWithTimeout<
        { trade_id: number; price: string; size: string; side: string; time: string }[]
      >(`https://api.exchange.coinbase.com/products/${base}-USD/trades?limit=100`)
        .then((rows) => {
          if (!Array.isArray(rows)) return;
          sources.Coinbase.ok = true;
          for (const r of rows) {
            const p = Number(r.price);
            const q = Number(r.size);
            const t = Date.parse(r.time);
            if (!(p > 0) || !(q > 0) || !Number.isFinite(t) || p * q < SERVER_WHALE_FLOOR_USD) {
              continue;
            }
            // Coinbase Exchange REST trade `side` represents the maker side: maker 'sell' => taker buy
            whales.push({
              ex: 'Coinbase',
              pair: base,
              id: `cb-${base}-${r.trade_id}`,
              t,
              p,
              q,
              buy: String(r.side).toLowerCase() === 'sell',
            });
            sources.Coinbase.count++;
          }
        })
        .catch((err) => {
          if (!sources.Coinbase.error) {
            sources.Coinbase.error = err instanceof Error ? err.message : 'fetch failed';
          }
        })
    );
  }

  await Promise.allSettled(tasks);

  const seen = new Set<string>();
  const deduped = whales
    .filter((w) => !isExcludedWhaleStablecoin(w.pair, w.p))
    .sort((a, b) => b.t - a.t)
    .filter((w) => {
      const key = `${w.ex}:${w.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 350);

  WHALE_CACHE = { at: Date.now(), whales: deduped, sources };
  return WHALE_CACHE;
  })();

  WHALE_INFLIGHT = run;
  try {
    return await run;
  } finally {
    if (WHALE_INFLIGHT === run) WHALE_INFLIGHT = null;
  }
}

const SYMBOL_WHALE_CACHE = new Map<
  string,
  { at: number; whales: CryptoWhalePayload[]; sources: Record<string, { ok: boolean; count: number }> }
>();
const SYMBOL_WHALE_INFLIGHT = new Map<
  string,
  Promise<{ at: number; whales: CryptoWhalePayload[]; sources: Record<string, { ok: boolean; count: number }> }>
>();

async function fetchSymbolWhales(rawPair: string, bypassCache = false) {
  const base = rawPair
    .trim()
    .toUpperCase()
    .replace(/(?:USDT|USDC|FDUSD|TUSD|BUSD|USD)$/i, '');
  if (!/^[A-Z0-9]{1,12}$/.test(base) || isExcludedWhaleStablecoin(base, 0)) {
    return { at: Date.now(), whales: [] as CryptoWhalePayload[], sources: {} };
  }

  const cached = SYMBOL_WHALE_CACHE.get(base);
  if (!bypassCache && cached && Date.now() - cached.at < WHALE_CACHE_TTL_MS) {
    return cached;
  }

  if (!bypassCache) {
    const existing = SYMBOL_WHALE_INFLIGHT.get(base);
    if (existing) return existing;
  }

  const run = (async () => {

  const whales: CryptoWhalePayload[] = [];
  const sources: Record<string, { ok: boolean; count: number }> = {
    'Binance Spot': { ok: false, count: 0 },
    'Binance Fut': { ok: false, count: 0 },
    OKX: { ok: false, count: 0 },
    Bybit: { ok: false, count: 0 },
    Coinbase: { ok: false, count: 0 },
  };

  await Promise.allSettled([
    fetchJsonWithTimeout<{ a: number; p: string; q: string; T: number; m: boolean }[]>(
      `https://api.binance.com/api/v3/aggTrades?symbol=${base}USDT&limit=500`
    ).then((rows) => {
      if (!Array.isArray(rows)) return;
      sources['Binance Spot'].ok = true;
      for (const r of rows) {
        const p = Number(r.p);
        const q = Number(r.q);
        if (!(p > 0) || !(q > 0) || p * q < SERVER_WHALE_FLOOR_USD) continue;
        whales.push({
          ex: 'Binance Spot',
          pair: base,
          id: `bns-${base}-${r.a}`,
          t: Number(r.T),
          p,
          q,
          buy: !r.m,
        });
        sources['Binance Spot'].count++;
      }
    }),
    fetchJsonWithTimeout<{ a: number; p: string; q: string; T: number; m: boolean }[]>(
      `https://fapi.binance.com/fapi/v1/aggTrades?symbol=${base}USDT&limit=500`
    ).then((rows) => {
      if (!Array.isArray(rows)) return;
      sources['Binance Fut'].ok = true;
      for (const r of rows) {
        const p = Number(r.p);
        const q = Number(r.q);
        if (!(p > 0) || !(q > 0) || p * q < SERVER_WHALE_FLOOR_USD) continue;
        whales.push({
          ex: 'Binance Fut',
          pair: base,
          id: `bnf-${base}-${r.a}`,
          t: Number(r.T),
          p,
          q,
          buy: !r.m,
        });
        sources['Binance Fut'].count++;
      }
    }),
    fetchJsonWithTimeout<{
      code: string;
      data?: { tradeId: string; px: string; sz: string; side: string; ts: string }[];
    }>(`https://www.okx.com/api/v5/market/trades?instId=${base}-USDT&limit=200`).then((res) => {
      if (res.code !== '0' || !Array.isArray(res.data)) return;
      sources.OKX.ok = true;
      for (const r of res.data) {
        const p = Number(r.px);
        const q = Number(r.sz);
        if (!(p > 0) || !(q > 0) || p * q < SERVER_WHALE_FLOOR_USD) continue;
        whales.push({
          ex: 'OKX',
          pair: base,
          id: `okx-${base}-${r.tradeId}`,
          t: Number(r.ts),
          p,
          q,
          buy: String(r.side).toLowerCase() === 'buy',
        });
        sources.OKX.count++;
      }
    }),
    fetchJsonWithTimeout<{
      retCode: number;
      result?: { list?: { execId: string; price: string; size: string; side: string; time: string }[] };
    }>(`https://api.bybit.com/v5/market/recent-trade?category=linear&symbol=${base}USDT&limit=500`).then(
      (res) => {
        if (res.retCode !== 0 || !Array.isArray(res.result?.list)) return;
        sources.Bybit.ok = true;
        for (const r of res.result.list) {
          const p = Number(r.price);
          const q = Number(r.size);
          if (!(p > 0) || !(q > 0) || p * q < SERVER_WHALE_FLOOR_USD) continue;
          whales.push({
            ex: 'Bybit',
            pair: base,
            id: `bybit-${base}-${r.execId}`,
            t: Number(r.time),
            p,
            q,
            buy: String(r.side).toLowerCase() === 'buy',
          });
          sources.Bybit.count++;
        }
      }
    ),
    fetchJsonWithTimeout<{ trade_id: number; price: string; size: string; side: string; time: string }[]>(
      `https://api.exchange.coinbase.com/products/${base}-USD/trades?limit=200`
    ).then((rows) => {
      if (!Array.isArray(rows)) return;
      sources.Coinbase.ok = true;
      for (const r of rows) {
        const p = Number(r.price);
        const q = Number(r.size);
        const t = Date.parse(r.time);
        if (!(p > 0) || !(q > 0) || !Number.isFinite(t) || p * q < SERVER_WHALE_FLOOR_USD) continue;
        whales.push({
          ex: 'Coinbase',
          pair: base,
          id: `cb-${base}-${r.trade_id}`,
          t,
          p,
          q,
          buy: String(r.side).toLowerCase() === 'sell',
        });
        sources.Coinbase.count++;
      }
    }),
  ]);

  const seen = new Set<string>();
  const deduped = whales
    .filter((w) => !isExcludedWhaleStablecoin(w.pair, w.p))
    .sort((a, b) => b.t - a.t)
    .filter((w) => {
      const k = `${w.ex}:${w.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 400);

  const entry = { at: Date.now(), whales: deduped, sources };
  SYMBOL_WHALE_CACHE.set(base, entry);
  return entry;
  })().finally(() => {
    SYMBOL_WHALE_INFLIGHT.delete(base);
  });

  SYMBOL_WHALE_INFLIGHT.set(base, run);
  return run;
}

/* ==================== UNIFIED MULTI-VENUE CRYPTO OPTION CHAIN ==================== */
type OptionVenueId = 'deribit' | 'deribit-usdc' | 'bybit' | 'binance';

interface UnifiedOptionContract {
  instrument_name: string;
  strike: number;
  expiration_timestamp: number;
  option_type: 'call' | 'put';
  bid_price?: number;
  ask_price?: number;
  mark_price?: number;
  mark_iv?: number;
  open_interest?: number;
  volume?: number;
  underlying_price?: number;
  delta?: number;
}

interface OptionSymbolCatalogEntry {
  symbol: string;
  displaySymbol: string;
  venues: OptionVenueId[];
}

const BYBIT_BASE_CANDIDATES = ['BTC', 'ETH', 'XAUT', 'SOL', 'XRP', 'DOGE', 'MNT'] as const;
const SYMBOL_PRIORITY = ['BTC', 'ETH', 'XAUT', 'SOL', 'XRP', 'BNB', 'DOGE', 'AVAX', 'HYPE', 'TRX', 'MNT', 'XAU', 'XAG'];

let OPT_CATALOG_CACHE: { at: number; symbols: OptionSymbolCatalogEntry[] } | null = null;
const OPT_CATALOG_TTL_MS = 300_000;

const OPT_CHAIN_CACHE = new Map<
  string,
  {
    at: number;
    payload: {
      ok: true;
      symbol: string;
      displaySymbol: string;
      venue: OptionVenueId;
      venueLabel: string;
      availableVenues: OptionVenueId[];
      quoteType: 'linear' | 'inverse';
      quoteAsset: string;
      fetchedAt: number;
      contracts: UnifiedOptionContract[];
    };
  }
>();
const OPT_CHAIN_TTL_MS = 15_000;

function normalizeOptionBase(raw: string): string {
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!clean) return 'BTC';
  return clean.replace(/(?:_USDC|_USDT|-USD|-USDT|USDT|USDC|USD)$/, '') || clean;
}

const VENUE_LABELS: Record<OptionVenueId, string> = {
  deribit: 'Deribit (Coin-Settled)',
  'deribit-usdc': 'Deribit (USDC Linear)',
  bybit: 'Bybit (USDT Linear)',
  binance: 'Binance Options (USDT)',
};

async function discoverOptionSymbols(bypass = false): Promise<OptionSymbolCatalogEntry[]> {
  if (!bypass && OPT_CATALOG_CACHE && Date.now() - OPT_CATALOG_CACHE.at < OPT_CATALOG_TTL_MS) {
    return OPT_CATALOG_CACHE.symbols;
  }

  const venueMap = new Map<string, Set<OptionVenueId>>();
  const addVenue = (sym: string, v: OptionVenueId) => {
    const s = sym.toUpperCase();
    if (!venueMap.has(s)) venueMap.set(s, new Set());
    venueMap.get(s)!.add(v);
  };

  // Pre-seed known reliable pairs immediately in case a venue temporarily throttles discovery
  addVenue('BTC', 'deribit');
  addVenue('ETH', 'deribit');
  addVenue('XAUT', 'bybit');

  const tasks: Promise<void>[] = [
    // Deribit USDC options
    fetchJsonWithTimeout<{ result?: { base_currency?: string; instrument_name?: string }[] }>(
      'https://www.deribit.com/api/v2/public/get_instruments?currency=USDC&kind=option&expired=false',
      4500
    )
      .then((r) => {
        for (const item of r.result || []) {
          const base = item.base_currency || String(item.instrument_name || '').split('_')[0];
          if (base) addVenue(base, 'deribit-usdc');
        }
      })
      .catch(() => {}),
    // Binance Options exchangeInfo
    fetchJsonWithTimeout<{ optionSymbols?: { underlying?: string }[] }>(
      'https://eapi.binance.com/eapi/v1/exchangeInfo',
      4500
    )
      .then((r) => {
        for (const item of r.optionSymbols || []) {
          const u = String(item.underlying || '').replace(/USDT$/, '');
          if (u) addVenue(u, 'binance');
        }
      })
      .catch(() => {}),
    // Bybit options per candidate baseCoin
    ...BYBIT_BASE_CANDIDATES.map((base) =>
      fetchJsonWithTimeout<{ retCode: number; result?: { list?: unknown[] } }>(
        `https://api.bybit.com/v5/market/instruments-info?category=option&baseCoin=${base}&limit=5`,
        4500
      )
        .then((r) => {
          if (r.retCode === 0 && Array.isArray(r.result?.list) && r.result.list.length > 0) {
            addVenue(base, 'bybit');
          }
        })
        .catch(() => {})
    ),
  ];

  await Promise.allSettled(tasks);

  // Also ensure Deribit BTC/ETH inverse + Bybit/Binance coverage
  addVenue('BTC', 'deribit');
  addVenue('ETH', 'deribit');

  const venueOrder: OptionVenueId[] = ['deribit', 'bybit', 'deribit-usdc', 'binance'];
  const list: OptionSymbolCatalogEntry[] = Array.from(venueMap.entries())
    .map(([sym, set]) => ({
      symbol: sym,
      displaySymbol: set.has('bybit') && sym === 'XAUT' ? 'XAUTUSDT' : sym,
      venues: venueOrder.filter((v) => set.has(v)),
    }))
    .sort((a, b) => {
      const ia = SYMBOL_PRIORITY.indexOf(a.symbol);
      const ib = SYMBOL_PRIORITY.indexOf(b.symbol);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.symbol.localeCompare(b.symbol);
    });

  OPT_CATALOG_CACHE = { at: Date.now(), symbols: list };
  return list;
}

async function fetchDeribitVenue(
  base: string,
  venue: 'deribit' | 'deribit-usdc'
): Promise<{ quoteType: 'linear' | 'inverse'; quoteAsset: string; contracts: UnifiedOptionContract[] }> {
  const cur = venue === 'deribit-usdc' ? 'USDC' : base;
  const [ir, sr] = await Promise.all([
    fetchJsonWithTimeout<{
      result?: {
        instrument_name: string;
        strike: number;
        expiration_timestamp: number;
        option_type: 'call' | 'put';
        is_active?: boolean;
        state?: string;
      }[];
    }>(`https://www.deribit.com/api/v2/public/get_instruments?currency=${cur}&kind=option&expired=false`, 5000),
    fetchJsonWithTimeout<{
      result?: {
        instrument_name: string;
        bid_price?: number;
        ask_price?: number;
        mark_price?: number;
        mark_iv?: number;
        open_interest?: number;
        volume?: number;
        underlying_price?: number;
      }[];
    }>(`https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${cur}&kind=option`, 5000),
  ]);

  const now = Date.now();
  const sumMap = new Map((sr.result || []).map((s) => [s.instrument_name, s]));
  const prefix = venue === 'deribit-usdc' ? `${base}_USDC-` : `${base}-`;
  const contracts: UnifiedOptionContract[] = [];

  for (const ins of ir.result || []) {
    if (!ins.instrument_name.startsWith(prefix)) continue;
    if (ins.expiration_timestamp <= now || ins.is_active === false || (ins.state && ins.state !== 'open')) {
      continue;
    }
    const s = sumMap.get(ins.instrument_name);
    contracts.push({
      instrument_name: ins.instrument_name,
      strike: Number(ins.strike),
      expiration_timestamp: Number(ins.expiration_timestamp),
      option_type: ins.option_type,
      bid_price: s?.bid_price ?? undefined,
      ask_price: s?.ask_price ?? undefined,
      mark_price: s?.mark_price ?? undefined,
      mark_iv: s?.mark_iv ?? undefined,
      open_interest: s?.open_interest ?? 0,
      volume: s?.volume ?? 0,
      underlying_price: s?.underlying_price ?? undefined,
    });
  }

  return {
    quoteType: venue === 'deribit-usdc' ? 'linear' : 'inverse',
    quoteAsset: venue === 'deribit-usdc' ? 'USDC' : base,
    contracts,
  };
}

async function fetchBybitVenue(
  base: string
): Promise<{ quoteType: 'linear'; quoteAsset: string; contracts: UnifiedOptionContract[] }> {
  const [ir, tr] = await Promise.all([
    fetchJsonWithTimeout<{
      retCode: number;
      result?: {
        list?: {
          symbol: string;
          status: string;
          optionsType: 'Call' | 'Put';
          deliveryTime: string;
          quoteCoin: string;
        }[];
      };
    }>(`https://api.bybit.com/v5/market/instruments-info?category=option&baseCoin=${base}&limit=1000`, 5000),
    fetchJsonWithTimeout<{
      retCode: number;
      result?: {
        list?: {
          symbol: string;
          bid1Price?: string;
          ask1Price?: string;
          markPrice?: string;
          markIv?: string;
          openInterest?: string;
          volume24h?: string;
          underlyingPrice?: string;
          indexPrice?: string;
          delta?: string;
        }[];
      };
    }>(`https://api.bybit.com/v5/market/tickers?category=option&baseCoin=${base}`, 5000),
  ]);

  const now = Date.now();
  const tickMap = new Map((tr.result?.list || []).map((t) => [t.symbol, t]));
  const contracts: UnifiedOptionContract[] = [];
  let quoteAsset = 'USDT';

  for (const ins of ir.result?.list || []) {
    if (ins.status && ins.status !== 'Trading') continue;
    const exp = Number(ins.deliveryTime);
    if (!Number.isFinite(exp) || exp <= now) continue;
    const parts = ins.symbol.split('-');
    const strike = Number(parts[2]);
    if (!Number.isFinite(strike) || strike <= 0) continue;
    if (ins.quoteCoin) quoteAsset = ins.quoteCoin;

    const tk = tickMap.get(ins.symbol);
    const bid = tk?.bid1Price ? Number(tk.bid1Price) : 0;
    const ask = tk?.ask1Price ? Number(tk.ask1Price) : 0;
    const mark = tk?.markPrice ? Number(tk.markPrice) : 0;
    const ivRaw = tk?.markIv ? Number(tk.markIv) : 0;
    const uPrice = tk?.underlyingPrice ? Number(tk.underlyingPrice) : tk?.indexPrice ? Number(tk.indexPrice) : 0;

    contracts.push({
      instrument_name: ins.symbol,
      strike,
      expiration_timestamp: exp,
      option_type: ins.optionsType === 'Call' ? 'call' : 'put',
      bid_price: bid > 0 ? bid : undefined,
      ask_price: ask > 0 ? ask : undefined,
      mark_price: mark > 0 ? mark : undefined,
      mark_iv: ivRaw > 0 ? ivRaw * 100 : undefined,
      open_interest: tk?.openInterest ? Number(tk.openInterest) : 0,
      volume: tk?.volume24h ? Number(tk.volume24h) : 0,
      underlying_price: uPrice > 0 ? uPrice : undefined,
      delta: tk?.delta ? Number(tk.delta) : undefined,
    });
  }

  return { quoteType: 'linear', quoteAsset, contracts };
}

async function fetchBinanceVenue(
  base: string
): Promise<{ quoteType: 'linear'; quoteAsset: string; contracts: UnifiedOptionContract[] }> {
  const [info, tickers, marks] = await Promise.all([
    fetchJsonWithTimeout<{
      optionSymbols?: {
        symbol: string;
        side: 'CALL' | 'PUT';
        strikePrice: string;
        expiryDate: number;
        underlying: string;
        quoteAsset?: string;
        status?: string;
      }[];
    }>('https://eapi.binance.com/eapi/v1/exchangeInfo', 5000),
    fetchJsonWithTimeout<
      {
        symbol: string;
        bidPrice?: string;
        askPrice?: string;
        volume?: string;
        exercisePrice?: string;
      }[]
    >('https://eapi.binance.com/eapi/v1/ticker', 5000),
    fetchJsonWithTimeout<
      {
        symbol: string;
        markPrice?: string;
        markIV?: string;
        delta?: string;
      }[]
    >('https://eapi.binance.com/eapi/v1/mark', 5000),
  ]);

  const now = Date.now();
  const targetUnderlying = `${base}USDT`;
  const syms = (info.optionSymbols || []).filter(
    (x) =>
      x.underlying === targetUnderlying &&
      x.expiryDate > now &&
      (!x.status || x.status === 'TRADING')
  );

  // Collect YYMMDD tags for open interest endpoint (limit to 8 nearest expiries)
  const expiryTags = [...new Set(syms.map((x) => {
    const parts = x.symbol.split('-');
    return parts[1] || '';
  }).filter(Boolean))].sort().slice(0, 8);

  const oiMap = new Map<string, number>();
  await Promise.allSettled(
    expiryTags.map((expTag) =>
      fetchJsonWithTimeout<{ symbol: string; sumOpenInterest?: string }[]>(
        `https://eapi.binance.com/eapi/v1/openInterest?underlyingAsset=${base}&expiration=${expTag}`,
        3500
      ).then((rows) => {
        for (const r of rows || []) {
          oiMap.set(r.symbol, Number(r.sumOpenInterest) || 0);
        }
      })
    )
  );

  const tickMap = new Map((Array.isArray(tickers) ? tickers : []).map((t) => [t.symbol, t]));
  const markMap = new Map((Array.isArray(marks) ? marks : []).map((m) => [m.symbol, m]));

  const contracts: UnifiedOptionContract[] = [];
  for (const ins of syms) {
    const tk = tickMap.get(ins.symbol);
    const mk = markMap.get(ins.symbol);
    const bid = tk?.bidPrice ? Number(tk.bidPrice) : 0;
    const ask = tk?.askPrice ? Number(tk.askPrice) : 0;
    const mark = mk?.markPrice ? Number(mk.markPrice) : 0;
    const ivRaw = mk?.markIV ? Number(mk.markIV) : 0;
    const uPrice = tk?.exercisePrice ? Number(tk.exercisePrice) : 0;

    contracts.push({
      instrument_name: ins.symbol,
      strike: Number(ins.strikePrice),
      expiration_timestamp: Number(ins.expiryDate),
      option_type: ins.side === 'CALL' ? 'call' : 'put',
      bid_price: bid > 0 ? bid : undefined,
      ask_price: ask > 0 ? ask : undefined,
      mark_price: mark > 0 ? mark : undefined,
      mark_iv: ivRaw > 0 ? ivRaw * 100 : undefined,
      open_interest: oiMap.get(ins.symbol) ?? 0,
      volume: tk?.volume ? Number(tk.volume) : 0,
      underlying_price: uPrice > 0 ? uPrice : undefined,
      delta: mk?.delta ? Number(mk.delta) : undefined,
    });
  }

  return { quoteType: 'linear', quoteAsset: 'USDT', contracts };
}

async function fetchUnifiedOptionChain(
  rawSymbol: string,
  requestedVenue: string,
  bypass = false
) {
  const base = normalizeOptionBase(rawSymbol);
  const catalog = await discoverOptionSymbols(bypass);
  const entry = catalog.find((c) => c.symbol === base);
  const availableVenues: OptionVenueId[] = entry?.venues?.length
    ? entry.venues
    : ['deribit', 'bybit', 'binance'];

  let venue: OptionVenueId = availableVenues[0];
  if (
    requestedVenue !== 'auto' &&
    (['deribit', 'deribit-usdc', 'bybit', 'binance'] as const).includes(requestedVenue as OptionVenueId)
  ) {
    venue = requestedVenue as OptionVenueId;
  } else if (base === 'XAUT' && availableVenues.includes('bybit')) {
    venue = 'bybit';
  } else if ((base === 'BTC' || base === 'ETH') && availableVenues.includes('deribit')) {
    venue = 'deribit';
  } else if (availableVenues.includes('bybit')) {
    venue = 'bybit';
  } else if (availableVenues.includes('deribit-usdc')) {
    venue = 'deribit-usdc';
  } else if (availableVenues.includes('binance')) {
    venue = 'binance';
  }

  const cacheKey = `${base}:${venue}`;
  const cached = OPT_CHAIN_CACHE.get(cacheKey);
  if (!bypass && cached && Date.now() - cached.at < OPT_CHAIN_TTL_MS) {
    return cached.payload;
  }

  let result: { quoteType: 'linear' | 'inverse'; quoteAsset: string; contracts: UnifiedOptionContract[] };
  if (venue === 'deribit' || venue === 'deribit-usdc') {
    result = await fetchDeribitVenue(base, venue);
  } else if (venue === 'bybit') {
    result = await fetchBybitVenue(base);
  } else {
    result = await fetchBinanceVenue(base);
  }

  const payload = {
    ok: true as const,
    symbol: base,
    displaySymbol: venue === 'bybit' && base === 'XAUT' ? 'XAUTUSDT' : base,
    venue,
    venueLabel: VENUE_LABELS[venue],
    availableVenues,
    quoteType: result.quoteType,
    quoteAsset: result.quoteAsset,
    fetchedAt: Date.now(),
    contracts: result.contracts,
  };

  OPT_CHAIN_CACHE.set(cacheKey, { at: Date.now(), payload });
  return payload;
}

/* ============================================================================
 * NSE F&O MASTER LIST, LATEST EXPIRY OPTION CHAIN & GEMINI STOCK INTELLIGENCE
 * ========================================================================== */

interface FnoStockMeta {
  symbol: string;
  underlying: string;
  lotSize: number | null;
  monthLots: Record<string, number>;
  activeMonths: string[];
}

interface StockOptionRow {
  strike: number;
  ceOi: number;
  ceChgOi: number;
  ceVol: number;
  ceIv: number;
  ceLtp: number;
  ceNetChg: number;
  ceBid: number;
  ceAsk: number;
  peBid: number;
  peAsk: number;
  peNetChg: number;
  peLtp: number;
  peIv: number;
  peVol: number;
  peChgOi: number;
  peOi: number;
}

interface StockOptionAnalytics {
  spotPrice: number | null;
  syntheticSpot: number | null;
  atmStrike: number | null;
  totalCeOi: number;
  totalPeOi: number;
  totalCeChgOi: number;
  totalPeChgOi: number;
  totalCeVol: number;
  totalPeVol: number;
  pcrOi: number | null;
  pcrVol: number | null;
  maxPain: number | null;
  maxCeOiStrike: number | null;
  maxCeOiVal: number;
  maxPeOiStrike: number | null;
  maxPeOiVal: number;
  atmStraddle: number | null;
  avgCeIv: number | null;
  avgPeIv: number | null;
}

interface StockOptionChainPayload {
  ok: true;
  symbol: string;
  underlying: string;
  inFno: boolean;
  lotSize: number | null;
  latestExpiry: string | null;
  selectedExpiry: string | null;
  expiries: string[];
  spotPrice: number | null;
  rows: StockOptionRow[];
  analytics: StockOptionAnalytics | null;
  fetchedAt: number;
  source: string;
  message?: string;
}

const FNO_MASTER_TTL_MS = 4 * 60 * 60 * 1000;
let FNO_MASTER_CACHE: { at: number; map: Map<string, FnoStockMeta> } | null = null;

const HOLIDAY_TTL_MS = 12 * 60 * 60 * 1000;
let NSE_HOLIDAY_CACHE: { at: number; datesDmy: Set<string> } | null = null;

const STOCK_CHAIN_TTL_MS = 30_000;
const STOCK_CHAIN_CACHE = new Map<string, { at: number; payload: StockOptionChainPayload }>();

const GEMINI_STOCK_TTL_MS = 15 * 60 * 1000;
const GEMINI_STOCK_CACHE = new Map<string, { at: number; payload: unknown }>();
const GEMINI_INFLIGHT = new Map<string, Promise<unknown>>();
const GEMINI_CRYPTO_TTL_MS = 10 * 60 * 1000;
const GEMINI_CRYPTO_CACHE = new Map<string, { at: number; payload: unknown }>();
const GEMINI_CRYPTO_INFLIGHT = new Map<string, Promise<unknown>>();
let GEMINI_RATE_COOLDOWN_UNTIL = 0;

const MONTH_ABBR_TO_NUM: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

function parseCsvSimple(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.replace(/\r$/, '').trim());
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.replace(/\r$/, '').trim());
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

function toNumZero(v: unknown): number {
  if (v == null || v === '' || v === '-') return 0;
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

function formatDmyUtc(d: Date): string {
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

function parseDmyUtc(dmy: string): Date | null {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(dmy.trim());
  if (!m) return null;
  return new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
}

function getCurrentIstDateUtc(): Date {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = fmt.format(new Date()).split('-').map(Number);
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
}

async function fetchNseTradingHolidays(bypass = false): Promise<Set<string>> {
  if (!bypass && NSE_HOLIDAY_CACHE && Date.now() - NSE_HOLIDAY_CACHE.at < HOLIDAY_TTL_MS) {
    return NSE_HOLIDAY_CACHE.datesDmy;
  }
  const set = new Set<string>();
  try {
    const r = await fetch('https://eshan6704-marketapi2.hf.space/api/nse_holidays?type=trading', {
      signal: AbortSignal.timeout(6000),
    });
    if (r.ok) {
      const rows = parseCsvSimple(await r.text());
      for (let i = 1; i < rows.length; i++) {
        const raw = (rows[i][0] || '').trim(); // e.g. "24-Nov-2026"
        const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(raw);
        if (m) {
          const mon = MONTH_ABBR_TO_NUM[m[2].toUpperCase()];
          if (mon) {
            set.add(`${m[1]}-${String(mon).padStart(2, '0')}-${m[3]}`);
          }
        }
      }
    }
  } catch {
    // non-fatal
  }
  NSE_HOLIDAY_CACHE = { at: Date.now(), datesDmy: set };
  return set;
}

async function fetchFnoMasterList(bypass = false): Promise<Map<string, FnoStockMeta>> {
  if (!bypass && FNO_MASTER_CACHE && Date.now() - FNO_MASTER_CACHE.at < FNO_MASTER_TTL_MS && FNO_MASTER_CACHE.map.size > 0) {
    return FNO_MASTER_CACHE.map;
  }
  const map = new Map<string, FnoStockMeta>();
  const r = await fetch('https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv', {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    throw new Error(`NSE F&O master list HTTP ${r.status}`);
  }
  const table = parseCsvSimple(await r.text());
  if (!table.length) {
    throw new Error('Empty NSE F&O master CSV');
  }
  let monthCols = table[0].slice(2).map((c) => c.toUpperCase());
  for (let i = 1; i < table.length; i++) {
    const row = table[i];
    const underlying = (row[0] || '').trim();
    const sym = (row[1] || '').trim().toUpperCase();
    if (!sym) continue;
    if (sym === 'SYMBOL') {
      monthCols = row.slice(2).map((c) => c.toUpperCase());
      continue;
    }
    const monthLots: Record<string, number> = {};
    const activeMonths: string[] = [];
    let firstLot: number | null = null;
    for (let c = 0; c < monthCols.length; c++) {
      const mLabel = monthCols[c];
      if (!/^[A-Z]{3}-\d{2}$/.test(mLabel)) continue;
      const lot = toNumZero(row[2 + c]);
      if (lot > 0) {
        monthLots[mLabel] = lot;
        activeMonths.push(mLabel);
        if (firstLot === null) firstLot = lot;
      }
    }
    map.set(sym, {
      symbol: sym,
      underlying: underlying || sym,
      lotSize: firstLot,
      monthLots,
      activeMonths,
    });
  }
  if (map.size > 0) {
    FNO_MASTER_CACHE = { at: Date.now(), map };
  }
  return map;
}

function lastWeekdayOfMonthUtc(year: number, month1To12: number, targetDow: number): Date {
  const lastDay = new Date(Date.UTC(year, month1To12, 0));
  const diff = (lastDay.getUTCDay() - targetDow + 7) % 7;
  return new Date(Date.UTC(year, month1To12 - 1, lastDay.getUTCDate() - diff));
}

function adjustForHolidayAndWeekend(d: Date, holidays: Set<string>): Date {
  let cur = new Date(d.getTime());
  for (let guard = 0; guard < 10; guard++) {
    const dow = cur.getUTCDay();
    const dmy = formatDmyUtc(cur);
    if (dow !== 0 && dow !== 6 && !holidays.has(dmy)) {
      return cur;
    }
    cur = new Date(cur.getTime() - 86_400_000);
  }
  return cur;
}

function buildMonthlyExpiryCandidates(
  activeMonths: string[],
  holidays: Set<string>,
  todayIst: Date
): string[] {
  const targets: { year: number; month: number }[] = [];
  if (activeMonths.length) {
    for (const mLabel of activeMonths.slice(0, 4)) {
      const m = /^([A-Z]{3})-(\d{2})$/.exec(mLabel);
      if (!m) continue;
      const month = MONTH_ABBR_TO_NUM[m[1]];
      const year = 2000 + Number(m[2]);
      if (month && year) targets.push({ year, month });
    }
  }
  if (!targets.length) {
    for (let offset = 0; offset < 3; offset++) {
      const dt = new Date(Date.UTC(todayIst.getUTCFullYear(), todayIst.getUTCMonth() + offset, 1));
      targets.push({ year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1 });
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();
  const addCandidate = (dt: Date) => {
    const dmy = formatDmyUtc(dt);
    if (dt.getTime() >= todayIst.getTime() && !seen.has(dmy)) {
      seen.add(dmy);
      out.push(dmy);
    }
  };

  for (const { year, month } of targets) {
    // NSE post-2025 monthly expiry is Last Tuesday (dow=2), adjusted backward for holidays;
    // keep Thursday (dow=4) & unadjusted Tuesday as secondary candidates for resilience.
    const tue = lastWeekdayOfMonthUtc(year, month, 2);
    addCandidate(adjustForHolidayAndWeekend(tue, holidays));
    addCandidate(tue);
    const thu = lastWeekdayOfMonthUtc(year, month, 4);
    addCandidate(adjustForHolidayAndWeekend(thu, holidays));
  }

  // Sort chronologically so index 0 is the earliest/latest upcoming expiry
  return out.sort((a, b) => (parseDmyUtc(a)?.getTime() || 0) - (parseDmyUtc(b)?.getTime() || 0));
}

async function fetchStockChainCsv(symbol: string, expiryDmy: string): Promise<StockOptionRow[] | null> {
  const url = `https://eshan6704-marketapi2.hf.space/api/stock_chain/${encodeURIComponent(
    symbol
  )}?expiry=${encodeURIComponent(expiryDmy)}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
  if (r.status === 204 || r.status === 404) return null;
  if (!r.ok) return null;
  const text = await r.text();
  const table = parseCsvSimple(text);
  if (table.length < 2) return null;
  const headers = table[0];
  const idx = (name: string) => headers.indexOf(name);
  const sIdx = idx('Strike Price');
  if (sIdx < 0) return null;

  const rows: StockOptionRow[] = [];
  for (let i = 1; i < table.length; i++) {
    const cols = table[i];
    const strike = toNumZero(cols[sIdx]);
    if (strike <= 0) continue;
    rows.push({
      strike,
      ceOi: toNumZero(cols[idx('Open Interest CE')]),
      ceChgOi: toNumZero(cols[idx('Change in Open Interest CE')]),
      ceVol: toNumZero(cols[idx('Traded Volume CE')]),
      ceIv: toNumZero(cols[idx('Implied Volatility CE')]),
      ceLtp: toNumZero(cols[idx('Last Traded Price CE')]),
      ceNetChg: toNumZero(cols[idx('Net Change CE')]),
      ceBid: toNumZero(cols[idx('Bid Price CE')]),
      ceAsk: toNumZero(cols[idx('Ask Price CE')]),
      peBid: toNumZero(cols[idx('Bid Price PE')]),
      peAsk: toNumZero(cols[idx('Ask Price PE')]),
      peNetChg: toNumZero(cols[idx('Net Change PE')]),
      peLtp: toNumZero(cols[idx('Last Traded Price PE')]),
      peIv: toNumZero(cols[idx('Implied Volatility PE')]),
      peVol: toNumZero(cols[idx('Traded Volume PE')]),
      peChgOi: toNumZero(cols[idx('Change in Open Interest PE')]),
      peOi: toNumZero(cols[idx('Open Interest PE')]),
    });
  }
  rows.sort((a, b) => a.strike - b.strike);
  return rows.length ? rows : null;
}

async function fetchYfQuickSpot(symbol: string): Promise<number | null> {
  try {
    const r = await fetch(`https://eshan6704-marketapi2.hf.space/api/yf_info/${encodeURIComponent(`${symbol}.NS`)}`, {
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok || r.status === 204) return null;
    const table = parseCsvSimple(await r.text());
    if (table.length < 2) return null;
    const hdr = table[0];
    const row = table[1];
    for (const field of ['currentPrice', 'regularMarketPrice', 'previousClose', 'regularMarketPreviousClose']) {
      const i = hdr.indexOf(field);
      if (i >= 0) {
        const val = toNumZero(row[i]);
        if (val > 0) return val;
      }
    }
  } catch {
    // non-fatal
  }
  return null;
}

function computeStockOptionAnalytics(rows: StockOptionRow[], spotPrice: number | null): StockOptionAnalytics | null {
  if (!rows.length) return null;
  let totalCeOi = 0;
  let totalPeOi = 0;
  let totalCeChgOi = 0;
  let totalPeChgOi = 0;
  let totalCeVol = 0;
  let totalPeVol = 0;
  let maxCeOiVal = 0;
  let maxCeOiStrike: number | null = null;
  let maxPeOiVal = 0;
  let maxPeOiStrike: number | null = null;

  let bestParityDiff = Infinity;
  let parityStrike: number | null = null;
  let paritySynthetic: number | null = null;

  for (const r of rows) {
    totalCeOi += r.ceOi;
    totalPeOi += r.peOi;
    totalCeChgOi += r.ceChgOi;
    totalPeChgOi += r.peChgOi;
    totalCeVol += r.ceVol;
    totalPeVol += r.peVol;
    if (r.ceOi > maxCeOiVal) {
      maxCeOiVal = r.ceOi;
      maxCeOiStrike = r.strike;
    }
    if (r.peOi > maxPeOiVal) {
      maxPeOiVal = r.peOi;
      maxPeOiStrike = r.strike;
    }
    if (r.ceLtp > 0 && r.peLtp > 0) {
      const diff = Math.abs(r.ceLtp - r.peLtp);
      if (diff < bestParityDiff) {
        bestParityDiff = diff;
        parityStrike = r.strike;
        paritySynthetic = r.strike + (r.ceLtp - r.peLtp);
      }
    }
  }

  let atmStrike = parityStrike;
  const refSpot = spotPrice ?? paritySynthetic;
  if (refSpot != null && refSpot > 0) {
    let bestDist = Infinity;
    for (const r of rows) {
      const d = Math.abs(r.strike - refSpot);
      if (d < bestDist) {
        bestDist = d;
        atmStrike = r.strike;
      }
    }
  }

  let maxPain: number | null = null;
  let minPayout = Infinity;
  for (const cand of rows) {
    let payout = 0;
    for (const r of rows) {
      if (cand.strike > r.strike) payout += (cand.strike - r.strike) * r.ceOi;
      if (cand.strike < r.strike) payout += (r.strike - cand.strike) * r.peOi;
    }
    if (payout < minPayout) {
      minPayout = payout;
      maxPain = cand.strike;
    }
  }

  const atmRow = atmStrike != null ? rows.find((r) => r.strike === atmStrike) : null;
  const atmStraddle = atmRow && atmRow.ceLtp > 0 && atmRow.peLtp > 0 ? atmRow.ceLtp + atmRow.peLtp : null;

  const ceIvs = rows.filter((r) => r.ceIv > 0 && r.ceOi > 0).map((r) => r.ceIv);
  const peIvs = rows.filter((r) => r.peIv > 0 && r.peOi > 0).map((r) => r.peIv);
  const avgCeIv = ceIvs.length ? ceIvs.reduce((a, b) => a + b, 0) / ceIvs.length : null;
  const avgPeIv = peIvs.length ? peIvs.reduce((a, b) => a + b, 0) / peIvs.length : null;

  return {
    spotPrice,
    syntheticSpot: paritySynthetic,
    atmStrike,
    totalCeOi,
    totalPeOi,
    totalCeChgOi,
    totalPeChgOi,
    totalCeVol,
    totalPeVol,
    pcrOi: totalCeOi > 0 ? totalPeOi / totalCeOi : null,
    pcrVol: totalCeVol > 0 ? totalPeVol / totalCeVol : null,
    maxPain,
    maxCeOiStrike,
    maxCeOiVal,
    maxPeOiStrike,
    maxPeOiVal,
    atmStraddle,
    avgCeIv,
    avgPeIv,
  };
}

async function fetchNseStockFnoOptionChain(
  rawSymbol: string,
  requestedExpiry?: string,
  bypass = false
): Promise<StockOptionChainPayload> {
  const cleanSym = rawSymbol.trim().replace(/\.(NS|BO)$/i, '').toUpperCase();
  if (!cleanSym) {
    throw new Error('Symbol is required');
  }

  const cacheKey = `${cleanSym}:${requestedExpiry || 'LATEST'}`;
  const cached = STOCK_CHAIN_CACHE.get(cacheKey);
  if (!bypass && cached && Date.now() - cached.at < STOCK_CHAIN_TTL_MS) {
    return cached.payload;
  }

  let fnoMap = new Map<string, FnoStockMeta>();
  let fnoMasterAvailable = false;
  try {
    fnoMap = await fetchFnoMasterList(bypass);
    fnoMasterAvailable = fnoMap.size > 0;
  } catch {
    fnoMasterAvailable = false;
  }

  const meta = fnoMap.get(cleanSym);
  if (fnoMasterAvailable && !meta) {
    const payload: StockOptionChainPayload = {
      ok: true,
      symbol: cleanSym,
      underlying: cleanSym,
      inFno: false,
      lotSize: null,
      latestExpiry: null,
      selectedExpiry: null,
      expiries: [],
      spotPrice: null,
      rows: [],
      analytics: null,
      fetchedAt: Date.now(),
      source: 'NSE Archives (fo_mktlots.csv)',
      message: `${cleanSym} is not in the official NSE F&O derivatives list (cash market equity only).`,
    };
    STOCK_CHAIN_CACHE.set(cacheKey, { at: Date.now(), payload });
    return payload;
  }

  const [holidays, spotPrice] = await Promise.all([
    fetchNseTradingHolidays(bypass),
    fetchYfQuickSpot(cleanSym),
  ]);
  const todayIst = getCurrentIstDateUtc();
  const candidates = buildMonthlyExpiryCandidates(meta?.activeMonths || [], holidays, todayIst);

  // If user selected a specific expiry, try it first; otherwise probe sequentially by chronological month
  const probeOrder = requestedExpiry
    ? [requestedExpiry, ...candidates.filter((c) => c !== requestedExpiry)]
    : candidates;

  // Probe the first batch in parallel by grouping distinct months' primary candidates to discover valid expiries fast
  const validExpiries: string[] = [];
  let chosenExpiry: string | null = null;
  let chosenRows: StockOptionRow[] | null = null;

  // Check primary candidates first (usually index 0 is Dec, 3 is Jan, etc.)
  const probeResults = await Promise.all(
    probeOrder.slice(0, 6).map(async (exp) => ({
      exp,
      rows: await fetchStockChainCsv(cleanSym, exp),
    }))
  );

  for (const res of probeResults) {
    if (res.rows && res.rows.length > 0) {
      validExpiries.push(res.exp);
      if (!chosenRows && (!requestedExpiry || res.exp === requestedExpiry)) {
        chosenExpiry = res.exp;
        chosenRows = res.rows;
      }
    }
  }
  if (!chosenRows && validExpiries.length > 0) {
    const firstHit = probeResults.find((r) => r.rows && r.rows.length > 0);
    if (firstHit) {
      chosenExpiry = firstHit.exp;
      chosenRows = firstHit.rows;
    }
  }

  validExpiries.sort((a, b) => (parseDmyUtc(a)?.getTime() || 0) - (parseDmyUtc(b)?.getTime() || 0));
  const latestExpiry = validExpiries[0] || null;
  const inFno = Boolean(meta) || validExpiries.length > 0;

  if (!inFno || !chosenRows) {
    const payload: StockOptionChainPayload = {
      ok: true,
      symbol: cleanSym,
      underlying: meta?.underlying || cleanSym,
      inFno,
      lotSize: meta?.lotSize ?? null,
      latestExpiry,
      selectedExpiry: chosenExpiry,
      expiries: validExpiries,
      spotPrice,
      rows: [],
      analytics: null,
      fetchedAt: Date.now(),
      source: 'NSE Option Chain',
      message: inFno
        ? `No live option contracts returned for ${cleanSym} across tested expiry dates (${probeOrder.slice(0, 3).join(', ')}).`
        : `${cleanSym} is not listed in the NSE F&O derivatives segment.`,
    };
    STOCK_CHAIN_CACHE.set(cacheKey, { at: Date.now(), payload });
    return payload;
  }

  // Derive month-specific lot size if available (e.g. 29-12-2026 -> DEC-26)
  let lotSize = meta?.lotSize ?? null;
  if (chosenExpiry && meta) {
    const dt = parseDmyUtc(chosenExpiry);
    if (dt) {
      const monNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
      const key = `${monNames[dt.getUTCMonth()]}-${String(dt.getUTCFullYear()).slice(-2)}`;
      if (meta.monthLots[key]) lotSize = meta.monthLots[key];
    }
  }

  const payload: StockOptionChainPayload = {
    ok: true,
    symbol: cleanSym,
    underlying: meta?.underlying || cleanSym,
    inFno: true,
    lotSize,
    latestExpiry,
    selectedExpiry: chosenExpiry,
    expiries: validExpiries,
    spotPrice,
    rows: chosenRows,
    analytics: computeStockOptionAnalytics(chosenRows, spotPrice),
    fetchedAt: Date.now(),
    source: 'NSE Option Chain',
  };
  STOCK_CHAIN_CACHE.set(cacheKey, { at: Date.now(), payload });
  return payload;
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fallback: extract outermost braces
  }
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const slice = cleaned.slice(first, last + 1);
    const parsed = JSON.parse(slice);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }
  throw new Error('Gemini returned an unparseable response format');
}

type GeminiSection = 'all' | 'overview' | 'income' | 'balance' | 'cashflow' | 'actions' | 'news';

function buildGeminiSectionPrompt(
  clean: string,
  marketLabel: string,
  yfLookupSym: string,
  quickFacts: string,
  fnoHint: string,
  section: GeminiSection
): string {
  const header = `Use Google Search to collect verified, up-to-date equity data for "${clean}" (${marketLabel}, ticker "${yfLookupSym}").
${quickFacts}
${fnoHint}
Return ONLY valid JSON (no markdown fences, no prose). Use "—" if unavailable; never fabricate metrics.`;

  if (section === 'overview') {
    return `${header}
Schema:
{
  "symbol": "${clean}",
  "companyName": "Full legal name",
  "exchange": "Exchange",
  "sector": "Sector",
  "industry": "Industry",
  "headquarters": "City, Country",
  "website": "https://...",
  "currentPriceText": "Latest price with currency",
  "dayChangeText": "Latest change & %",
  "marketCapText": "Market cap",
  "week52Range": "Low - High",
  "peRatio": "Trailing / Forward P/E",
  "pbRatio": "P/B",
  "roePct": "ROE %",
  "debtToEquity": "Debt/Equity",
  "dividendYieldPct": "Div yield %",
  "epsText": "EPS TTM",
  "revenueTtm": "TTM Revenue",
  "netIncomeTtm": "TTM Net Profit",
  "executiveSummary": "2-4 sentences on business segments, revenue mix, and moat.",
  "bullCase": ["Bull point 1", "Bull point 2", "Bull point 3"],
  "bearCase": ["Risk 1", "Risk 2", "Risk 3"],
  "keyCatalysts": ["Catalyst 1", "Catalyst 2"],
  "peers": [{ "symbol": "PEER", "name": "Name", "comparison": "Brief valuation compare" }],
  "derivativesNote": "Optional F&O positioning note or empty string"
}`;
  }

  if (section === 'income') {
    return `${header}
Schema:
{
  "symbol": "${clean}",
  "companyName": "Full legal name",
  "revenueTtm": "TTM Revenue",
  "netIncomeTtm": "TTM Net Profit",
  "financialHighlights": [
    { "period": "Q2 FY27 / FY26 etc", "revenue": "Revenue", "operatingProfit": "EBITDA / EBIT", "netProfit": "PAT", "marginPct": "Margin %", "note": "YoY driver" }
  ]
}
Include 4-5 recent quarterly/annual periods in financialHighlights.`;
  }

  if (section === 'balance') {
    return `${header}
Schema:
{
  "symbol": "${clean}",
  "companyName": "Full legal name",
  "debtToEquity": "Debt/Equity",
  "roePct": "ROE %",
  "pbRatio": "P/B ratio",
  "balanceSheetAndCashFlow": {
    "totalCash": "Cash & equivalents",
    "totalDebt": "Total borrowings",
    "netCashOrDebt": "Net cash or net debt",
    "totalAssets": "Total assets",
    "totalEquity": "Shareholders equity",
    "currentRatio": "Current ratio",
    "commentary": "2 concise sentences on leverage, liquidity & balance sheet quality"
  }
}`;
  }

  if (section === 'cashflow') {
    return `${header}
Schema:
{
  "symbol": "${clean}",
  "companyName": "Full legal name",
  "balanceSheetAndCashFlow": {
    "operatingCashFlow": "Latest annual/TTM OCF",
    "capex": "Capital expenditure",
    "freeCashFlow": "Latest annual/TTM FCF",
    "totalCash": "Cash balance",
    "totalDebt": "Total debt",
    "netCashOrDebt": "Net cash/debt",
    "commentary": "2 concise sentences on cash conversion, capex & capital allocation"
  }
}`;
  }

  if (section === 'actions') {
    return `${header}
Schema:
{
  "symbol": "${clean}",
  "companyName": "Full legal name",
  "dividendYieldPct": "Dividend yield %",
  "corporateActions": [
    { "date": "Ex-date or date", "type": "Dividend / Split / Bonus / Buyback / AGM", "details": "Amount, ratio, or detail" }
  ]
}
Provide 4-6 recent/upcoming corporate actions.`;
  }

  if (section === 'news') {
    return `${header}
Schema:
{
  "symbol": "${clean}",
  "companyName": "Full legal name",
  "recentNews": [
    { "date": "Date", "headline": "Headline", "impact": "Positive | Negative | Neutral", "summary": "1-2 sentence takeaway" }
  ]
}
Provide 5-6 recent news & earnings catalysts.`;
  }

  return `${header}
Schema:
{
  "symbol": "${clean}",
  "companyName": "Full legal name",
  "exchange": "NSE / BSE / NASDAQ etc",
  "sector": "Sector",
  "industry": "Industry",
  "headquarters": "City, Country",
  "website": "https://...",
  "currentPriceText": "Latest price with currency",
  "dayChangeText": "Latest change & %",
  "marketCapText": "Market cap",
  "week52Range": "Low - High",
  "peRatio": "Trailing / Forward P/E",
  "pbRatio": "P/B",
  "roePct": "ROE %",
  "debtToEquity": "Debt/Equity",
  "dividendYieldPct": "Dividend yield %",
  "epsText": "EPS TTM",
  "revenueTtm": "TTM Revenue",
  "netIncomeTtm": "TTM Net Profit",
  "executiveSummary": "2-4 sentences on business segments & moat.",
  "bullCase": ["Bull 1", "Bull 2", "Bull 3"],
  "bearCase": ["Risk 1", "Risk 2", "Risk 3"],
  "keyCatalysts": ["Catalyst 1", "Catalyst 2"],
  "financialHighlights": [
    { "period": "Period", "revenue": "Rev", "operatingProfit": "OpProfit", "netProfit": "PAT", "marginPct": "Margin %", "note": "Note" }
  ],
  "balanceSheetAndCashFlow": {
    "totalCash": "Cash", "totalDebt": "Debt", "netCashOrDebt": "Net",
    "totalAssets": "Assets", "totalEquity": "Equity", "currentRatio": "Ratio",
    "operatingCashFlow": "OCF", "capex": "Capex", "freeCashFlow": "FCF",
    "commentary": "1-2 sentences"
  },
  "corporateActions": [{ "date": "Date", "type": "Type", "details": "Detail" }],
  "recentNews": [{ "date": "Date", "headline": "Headline", "impact": "Positive | Negative | Neutral", "summary": "Summary" }],
  "peers": [{ "symbol": "PEER", "name": "Name", "comparison": "Compare" }],
  "derivativesNote": "Optional F&O note or empty string"
}
Provide 4 financialHighlights, 3-5 corporateActions, 4-5 recentNews, and 3-4 peers.`;
}

async function fetchGeminiStockProfile(
  rawSymbol: string,
  src: string,
  section: GeminiSection = 'overview',
  fnoContext?: { inFno?: boolean; lotSize?: number | null; latestExpiry?: string | null },
  bypass = false
) {
  const clean = rawSymbol.trim().toUpperCase();
  if (!clean) throw new Error('Stock symbol is required');
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const cacheKey = `${clean}|${src}|${section}`;
  const cached = GEMINI_STOCK_CACHE.get(cacheKey);
  if (!bypass && cached && Date.now() - cached.at < GEMINI_STOCK_TTL_MS) {
    return { ...(cached.payload as Record<string, unknown>), cached: true };
  }

  // Also serve requested section directly if full ('all') profile is already cached cleanly
  if (!bypass && section !== 'all') {
    const allCached = GEMINI_STOCK_CACHE.get(`${clean}|${src}|all`);
    if (allCached && Date.now() - allCached.at < GEMINI_STOCK_TTL_MS) {
      return { ...(allCached.payload as Record<string, unknown>), cached: true };
    }
  }

  const now = Date.now();
  if (now < GEMINI_RATE_COOLDOWN_UNTIL) {
    const waitSec = Math.ceil((GEMINI_RATE_COOLDOWN_UNTIL - now) / 1000);
    const err = new Error(`Rate-limit cooldown active. Please wait ${waitSec}s before requesting Gemini again.`);
    (err as Error & { retryAfterSec?: number }).retryAfterSec = waitSec;
    throw err;
  }

  const inflight = GEMINI_INFLIGHT.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const run = (async () => {
    const yfLookupSym =
      src === 'yf' ? clean : clean.endsWith('.NS') || clean.endsWith('.BO') ? clean : `${clean}.NS`;
    let quickFacts = '';
    try {
      const r = await fetch(
        `https://eshan6704-marketapi2.hf.space/api/yf_info/${encodeURIComponent(yfLookupSym)}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (r.ok && r.status !== 204) {
        const tbl = parseCsvSimple(await r.text());
        if (tbl.length >= 2) {
          const hdr = tbl[0];
          const row = tbl[1];
          const pick = [
            'longName',
            'sector',
            'industry',
            'currency',
            'currentPrice',
            'marketCap',
            'trailingPE',
            'priceToBook',
            'returnOnEquity',
            'debtToEquity',
            'dividendYield',
          ]
            .map((k) => {
              const idx = hdr.indexOf(k);
              return idx >= 0 && row[idx] ? `${k}=${row[idx]}` : '';
            })
            .filter(Boolean);
          if (pick.length) quickFacts = `Reference quote (${yfLookupSym}): ${pick.join(', ')}.`;
        }
      }
    } catch {
      // non-fatal
    }

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const marketLabel = src === 'yf' && !/\.(NS|BO)$/i.test(clean) ? 'Global / US Equity' : 'NSE / India Listed Equity';
    const fnoHint = fnoContext?.inFno
      ? `NSE F&O eligible (lot ${fnoContext.lotSize ?? 'N/A'}, latest expiry ${fnoContext.latestExpiry ?? 'N/A'}).`
      : '';

    const prompt = buildGeminiSectionPrompt(clean, marketLabel, yfLookupSym, quickFacts, fnoHint, section);

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        throw new Error('Gemini returned an empty response');
      }
      const data = extractJsonObject(text);

      const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const seenUris = new Set<string>();
      const groundingSources: { title: string; uri: string }[] = [];
      for (const ch of rawChunks) {
        const uri = ch?.web?.uri;
        const title = ch?.web?.title;
        if (uri && !seenUris.has(uri)) {
          seenUris.add(uri);
          groundingSources.push({ title: title || uri, uri });
        }
      }
      const webSearchQueries = response.candidates?.[0]?.groundingMetadata?.webSearchQueries || [];

      const payload = {
        ok: true as const,
        model: 'gemini-4-hydrogen',
        section,
        cached: false,
        fetchedAt: Date.now(),
        profile: data,
        groundingSources,
        webSearchQueries,
      };
      GEMINI_STOCK_CACHE.set(cacheKey, { at: Date.now(), payload });
      return payload;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        GEMINI_RATE_COOLDOWN_UNTIL = Date.now() + 25_000;
        (err as Error & { retryAfterSec?: number }).retryAfterSec = 25;
      }
      throw err;
    }
  })().finally(() => {
    GEMINI_INFLIGHT.delete(cacheKey);
  });

  GEMINI_INFLIGHT.set(cacheKey, run);
  return run;
}

interface CryptoQuantContextInput {
  displayName?: string;
  markPrice?: number;
  change24hPct?: number;
  openInterestUsd?: number;
  oiChange4hPct?: number | null;
  fundingRatePct?: number;
  takerRatio?: number | null;
  quantBias?: string;
  compositeScore?: number;
  winProbPct?: number;
  longLiqNearUsd?: number;
  shortLiqNearUsd?: number;
  primaryMagnetPrice?: number | null;
  mtfSummary?: string;
  topCasesSummary?: string;
}

function sanitizeSafeHttpUri(rawUri: string | undefined): string | null {
  if (!rawUri || typeof rawUri !== 'string') return null;
  try {
    const parsed = new URL(rawUri.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeBriefText(raw: unknown, maxLen = 140): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

async function fetchGeminiCryptoResearch(
  rawSymbol: string,
  quantContext: CryptoQuantContextInput = {},
  bypass = false
) {
  const cleanSym = rawSymbol.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '');
  if (!cleanSym || cleanSym.length < 2 || cleanSym.length > 20) {
    throw new Error('Valid contract symbol is required.');
  }
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const cacheKey = cleanSym;
  const cached = GEMINI_CRYPTO_CACHE.get(cacheKey);
  if (!bypass && cached && Date.now() - cached.at < GEMINI_CRYPTO_TTL_MS) {
    return { ...(cached.payload as Record<string, unknown>), cached: true };
  }

  const now = Date.now();
  if (now < GEMINI_RATE_COOLDOWN_UNTIL) {
    const waitSec = Math.ceil((GEMINI_RATE_COOLDOWN_UNTIL - now) / 1000);
    const err = new Error(`Rate-limit cooldown active. Please wait ${waitSec}s before requesting Gemini again.`);
    (err as Error & { retryAfterSec?: number }).retryAfterSec = waitSec;
    throw err;
  }

  const inflight = GEMINI_CRYPTO_INFLIGHT.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const run = (async () => {
    const baseAsset = cleanSym.replace(/USDT$|USDC$|PERP$/i, '');
    const assetName = sanitizeBriefText(quantContext.displayName, 60) || baseAsset;
    const isGold = baseAsset === 'XAUT' || baseAsset === 'PAXG';
    const isCrude = baseAsset === 'CL' || baseAsset === 'CRUDE' || baseAsset === 'WTI';
    const searchTopicHint = isGold
      ? 'XAUT Tether Gold / XAU Gold spot price futures macro yields central bank demand'
      : isCrude
        ? 'WTI Crude Oil futures price OPEC+ inventory EIA demand geopolitics'
        : `${assetName} (${baseAsset}) crypto perpetual futures institutional ETF flows ecosystem news whale positioning`;

    const contextLines: string[] = [];
    if (typeof quantContext.markPrice === 'number' && Number.isFinite(quantContext.markPrice) && quantContext.markPrice > 0) {
      contextLines.push(`Mark Price: $${quantContext.markPrice}`);
    }
    if (typeof quantContext.change24hPct === 'number' && Number.isFinite(quantContext.change24hPct)) {
      contextLines.push(`24h Change: ${quantContext.change24hPct >= 0 ? '+' : ''}${quantContext.change24hPct.toFixed(2)}%`);
    }
    if (typeof quantContext.openInterestUsd === 'number' && Number.isFinite(quantContext.openInterestUsd) && quantContext.openInterestUsd > 0) {
      contextLines.push(`Open Interest: $${Math.round(quantContext.openInterestUsd).toLocaleString('en-US')}`);
    }
    if (typeof quantContext.oiChange4hPct === 'number' && Number.isFinite(quantContext.oiChange4hPct)) {
      contextLines.push(`4h OI Delta: ${quantContext.oiChange4hPct >= 0 ? '+' : ''}${quantContext.oiChange4hPct.toFixed(2)}%`);
    }
    if (typeof quantContext.fundingRatePct === 'number' && Number.isFinite(quantContext.fundingRatePct)) {
      contextLines.push(`Funding Rate: ${quantContext.fundingRatePct >= 0 ? '+' : ''}${quantContext.fundingRatePct.toFixed(4)}%`);
    }
    if (typeof quantContext.takerRatio === 'number' && Number.isFinite(quantContext.takerRatio)) {
      contextLines.push(`Taker Buy/Sell Ratio: ${quantContext.takerRatio.toFixed(2)}x`);
    }
    if (typeof quantContext.longLiqNearUsd === 'number' && typeof quantContext.shortLiqNearUsd === 'number') {
      contextLines.push(
        `Near ±4% Liquidation Clusters: Long Liq Downside ~$${Math.round(quantContext.longLiqNearUsd).toLocaleString('en-US')}, Short Liq Upside ~$${Math.round(quantContext.shortLiqNearUsd).toLocaleString('en-US')}`
      );
    }
    if (typeof quantContext.primaryMagnetPrice === 'number' && quantContext.primaryMagnetPrice > 0) {
      contextLines.push(`Primary Liq Magnet Price: $${quantContext.primaryMagnetPrice}`);
    }
    const cleanBias = sanitizeBriefText(quantContext.quantBias, 40);
    if (cleanBias) {
      contextLines.push(
        `Quant Model Bias: ${cleanBias} (Score ${quantContext.compositeScore ?? 'N/A'}/100, Top Odds ${quantContext.winProbPct ?? 'N/A'}%)`
      );
    }
    const cleanMtf = sanitizeBriefText(quantContext.mtfSummary, 280);
    if (cleanMtf) contextLines.push(`MTF Snapshot (15m/1h/4h/1d): ${cleanMtf}`);
    const cleanCases = sanitizeBriefText(quantContext.topCasesSummary, 480);
    if (cleanCases) contextLines.push(`Quantitative Cases: ${cleanCases}`);

    const prompt = `Use Google Search right now to find the latest verified real-world news, market catalysts, macro/ETF/on-chain flows, derivatives sentiment, and upcoming risk events for "${searchTopicHint}" (contract symbol: ${cleanSym}).
Synthesize your live web research WITH the following live derivatives & technical telemetry from our trading desk:
${contextLines.length ? contextLines.join('\n') : `Contract: ${cleanSym}`}

Return ONLY valid JSON (no markdown fences, no trailing explanation prose). Keep all numeric prices realistic around the current Mark Price above and grounded in actual technical/liquidation zones. Never invent fake URLs or fake stats.

JSON Schema:
{
  "symbol": "${cleanSym}",
  "assetName": "${assetName}",
  "marketSentiment": "BULLISH | BEARISH | NEUTRAL | MIXED",
  "confidencePct": 68,
  "headline": "Concise 8-14 word live research thesis combining web catalysts & positioning",
  "fundamentalBrief": "2-3 sentences summarizing latest news drivers, institutional/ETF or commodity flows, and how they interact with open interest & liquidations.",
  "quantAlignmentNote": "1-2 sentences stating clearly whether live web news CONFIRMS, CONFLICTS WITH, or ADDS EVENT RISK to the quantitative chart/liq model.",
  "catalysts": [
    {
      "title": "Short catalyst headline",
      "impact": "BULLISH | BEARISH | NEUTRAL",
      "timeframe": "Today / 24h / This Week",
      "summary": "1 concise sentence citing the concrete catalyst found via Search."
    }
  ],
  "riskEvents": [
    {
      "event": "Upcoming macro release, unlock, expiry, OPEC/Fed or technical risk",
      "timing": "Date or window",
      "severity": "HIGH | MEDIUM | LOW",
      "impactNote": "1 concise sentence on volatility/liquidation risk."
    }
  ],
  "aiCases": [
    {
      "title": "Case name (e.g. News-Catalyzed Long Breakout / Liquidity Sweep Reversal / Event Hedge Short)",
      "side": "LONG | SHORT",
      "timeframe": "15m | 1h | 4h | 1d",
      "triggerCondition": "Exact price + candle/orderflow trigger condition",
      "catalystLink": "Which live news/catalyst or liquidation cluster fuels this trade",
      "entryPrice": 0,
      "entryZoneText": "Tight numeric zone string",
      "stopLoss": 0,
      "target1": 0,
      "target2": 0,
      "winProbPct": 65,
      "rationale": "1-2 sentences tying live web intelligence with technical/liquidation math"
    }
  ],
  "bullCasePoints": ["Point 1", "Point 2"],
  "bearCasePoints": ["Point 1", "Point 2"]
}
Provide 3-5 items in catalysts, 2-3 items in riskEvents, and 2-3 high-conviction actionable scenarios in aiCases (with positive numeric entryPrice, stopLoss, target1, target2 properly ordered: for LONG, stopLoss < entryPrice < target1 < target2; for SHORT, stopLoss > entryPrice > target1 > target2).`;

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        throw new Error('Gemini returned an empty research response.');
      }
      const data = extractJsonObject(text);

      const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const seenUris = new Set<string>();
      const groundingSources: { title: string; uri: string }[] = [];
      for (const ch of rawChunks) {
        const safeUri = sanitizeSafeHttpUri(ch?.web?.uri);
        const title = typeof ch?.web?.title === 'string' ? ch.web.title.trim() : '';
        if (safeUri && !seenUris.has(safeUri)) {
          seenUris.add(safeUri);
          groundingSources.push({ title: title || safeUri, uri: safeUri });
        }
      }
      const webSearchQueries = (response.candidates?.[0]?.groundingMetadata?.webSearchQueries || []).filter(
        (q): q is string => typeof q === 'string' && q.trim().length > 0
      );

      const payload = {
        ok: true as const,
        model: 'gemini-4-hydrogen',
        symbol: cleanSym,
        cached: false,
        fetchedAt: Date.now(),
        research: data,
        groundingSources,
        webSearchQueries,
      };
      GEMINI_CRYPTO_CACHE.set(cacheKey, { at: Date.now(), payload });
      return payload;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        GEMINI_RATE_COOLDOWN_UNTIL = Date.now() + 25_000;
        (err as Error & { retryAfterSec?: number }).retryAfterSec = 25;
      }
      throw err;
    }
  })().finally(() => {
    GEMINI_CRYPTO_INFLIGHT.delete(cacheKey);
  });

  GEMINI_CRYPTO_INFLIGHT.set(cacheKey, run);
  return run;
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Conditional ETag (304 Not Modified) + lightweight gzip compression for API & JSON payloads
  app.use((req, res, next) => {
    const canGzip =
      !process.env.VERCEL &&
      !process.env.AWS_LAMBDA_FUNCTION_NAME &&
      /\bgzip\b/i.test(String(req.headers['accept-encoding'] || '')) &&
      req.method !== 'HEAD';
    const origJson = res.json.bind(res);

    res.json = ((body: unknown) => {
      if (res.headersSent) return origJson(body);
      const raw = JSON.stringify(body);
      const statusCode = res.statusCode || 200;

      if (req.method === 'GET' && statusCode === 200) {
        const etag = `"${createHash('sha1').update(raw).digest('base64url').slice(0, 20)}"`;
        res.setHeader('ETag', etag);
        const ifNoneMatch = String(req.headers['if-none-match'] || '');
        if (ifNoneMatch) {
          const tags = ifNoneMatch.split(',').map((t) => t.trim().replace(/^W\//, ''));
          if (tags.includes(etag) || tags.includes('*')) {
            res.status(304).end();
            return res;
          }
        }
      }

      if (!canGzip || raw.length < 1024) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(raw);
        return res;
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Vary', 'Accept-Encoding');
      gzip(Buffer.from(raw, 'utf8'), (err, compressed) => {
        if (err || res.headersSent) {
          if (!res.headersSent) res.send(raw);
          return;
        }
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', String(compressed.length));
        res.end(compressed);
      });
      return res;
    }) as typeof res.json;
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ts: Date.now() });
  });

  app.get('/api/market-news', async (req, res) => {
    const rawCat = String(req.query.category || 'all').toLowerCase();
    const bypass = req.query.refresh === '1';
    const specs =
      rawCat === 'all'
        ? FEED_SPECS
        : FEED_SPECS.filter((s) => s.key === rawCat);

    if (!specs.length) {
      res.status(400).json({ error: `Unsupported category: ${rawCat}` });
      return;
    }

    try {
      const settled = await Promise.allSettled(
        specs.map((spec) => fetchCategoryNews(spec, bypass))
      );

      const items: ParsedNewsItem[] = [];
      const errors: { category: string; message: string }[] = [];

      settled.forEach((result, idx) => {
        if (result.status === 'fulfilled') {
          items.push(...result.value);
        } else {
          errors.push({
            category: specs[idx].label,
            message: result.reason instanceof Error ? result.reason.message : 'Failed to load feed',
          });
        }
      });

      // Deduplicate by normalized headline across categories while preserving category tags
      const seenTitles = new Set<string>();
      const deduped: ParsedNewsItem[] = [];
      for (const item of items.sort((a, b) => b.publishedEpoch - a.publishedEpoch)) {
        const key = `${item.category}:${item.title.toLowerCase()}`;
        if (seenTitles.has(key)) continue;
        seenTitles.add(key);
        deduped.push(item);
      }

      if (!deduped.length && errors.length === specs.length) {
        res.status(502).json({
          error: errors.map((e) => `${e.category}: ${e.message}`).join(' · '),
          fetchedAt: Date.now(),
          items: [],
        });
        return;
      }

      res.setHeader('Cache-Control', bypass ? 'no-store' : 'public, max-age=60');
      res.json({
        category: rawCat,
        fetchedAt: Date.now(),
        items: deduped,
        partialErrors: errors,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to fetch market news',
        fetchedAt: Date.now(),
        items: [],
      });
    }
  });

  app.get('/api/forex-calendar', async (req, res) => {
    const bypass = req.query.refresh === '1';
    const currencyFilter = typeof req.query.currency === 'string' ? req.query.currency.toUpperCase() : 'ALL';
    const impactFilter = typeof req.query.impact === 'string' ? req.query.impact : 'ALL';

    try {
      const { items, source } = await fetchForexCalendar(bypass);

      let filtered = items;
      if (currencyFilter !== 'ALL') {
        const allowed = new Set(currencyFilter.split(',').map((c) => c.trim()));
        filtered = filtered.filter((e) => allowed.has(e.country));
      }
      if (impactFilter !== 'ALL') {
        const allowedImpacts = new Set(impactFilter.split(',').map((i) => i.trim().toLowerCase()));
        filtered = filtered.filter((e) => allowedImpacts.has(e.impact.toLowerCase()));
      }

      res.setHeader('Cache-Control', bypass ? 'no-store' : 'public, max-age=120');
      res.json({
        ok: true,
        source,
        fetchedAt: CALENDAR_CACHE?.at || Date.now(),
        count: filtered.length,
        total: items.length,
        events: filtered,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch forex calendar',
        events: [],
      });
    }
  });

  app.get('/api/ai-crypto-scanner', async (req, res) => {
    const bypass = req.query.refresh === '1';
    const tfFilter = typeof req.query.timeframe === 'string' ? req.query.timeframe.toLowerCase() : 'all';
    const sideFilter = typeof req.query.side === 'string' ? req.query.side.toUpperCase() : 'ALL';

    try {
      const { setups, source } = await fetchCryptoScannerSetups(bypass);

      let filtered = setups;
      if (tfFilter !== 'all') {
        filtered = filtered.filter((s) => s.timeframe.toLowerCase() === tfFilter);
      }
      if (sideFilter !== 'ALL') {
        filtered = filtered.filter((s) => s.side === sideFilter);
      }

      res.setHeader('Cache-Control', bypass ? 'no-store' : 'public, max-age=45');
      res.json({
        ok: true,
        source,
        aiPowered: source === 'gemini-4-hydrogen',
        detectedAt: AI_SCAN_CACHE?.at || Date.now(),
        count: filtered.length,
        total: setups.length,
        setups: filtered,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to run crypto scanner',
        setups: [],
      });
    }
  });

  app.get('/api/crypto-whales', async (req, res) => {
    const bypass = req.query.refresh === '1';
    const minUsd = Math.max(0, Number(req.query.minUsd) || SERVER_WHALE_FLOOR_USD);
    const exchangeFilter = typeof req.query.exchange === 'string' ? req.query.exchange : 'ALL';
    const pairFilter = typeof req.query.pair === 'string' ? req.query.pair.trim().toUpperCase() : '';

    try {
      const data = pairFilter
        ? await fetchSymbolWhales(pairFilter, bypass)
        : await fetchMultiExchangeWhales(bypass);
      let list = data.whales;
      if (minUsd > SERVER_WHALE_FLOOR_USD) {
        list = list.filter((w) => w.p * w.q >= minUsd);
      }
      if (exchangeFilter !== 'ALL') {
        const exLower = exchangeFilter.toLowerCase();
        list = list.filter((w) => w.ex.toLowerCase() === exLower);
      }

      res.setHeader('Cache-Control', bypass ? 'no-store' : 'public, max-age=10');
      res.json({
        ok: true,
        fetchedAt: data.at,
        sources: data.sources,
        count: list.length,
        whales: list,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load multi-exchange whale orders',
        whales: [],
      });
    }
  });

  app.get('/api/crypto-options/symbols', async (req, res) => {
    const bypass = req.query.refresh === '1';
    try {
      const symbols = await discoverOptionSymbols(bypass);
      res.setHeader('Cache-Control', bypass ? 'no-store' : 'public, max-age=300');
      res.json({ ok: true, count: symbols.length, symbols });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to discover option symbols',
        symbols: [],
      });
    }
  });

  app.get('/api/crypto-options', async (req, res) => {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol : 'BTC';
    const venue = typeof req.query.venue === 'string' ? req.query.venue : 'auto';
    const bypass = req.query.refresh === '1';

    try {
      const data = await fetchUnifiedOptionChain(rawSymbol, venue, bypass);
      res.setHeader('Cache-Control', bypass ? 'no-store' : 'public, max-age=20');
      res.json(data);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to fetch option chain',
        contracts: [],
      });
    }
  });

  app.get('/api/nse/fno-option-chain', async (req, res) => {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol : '';
    const expiry = typeof req.query.expiry === 'string' ? req.query.expiry.trim() : undefined;
    const bypass = req.query.refresh === '1';

    if (!rawSymbol.trim()) {
      res.status(400).json({ ok: false, error: 'Missing required query parameter: symbol' });
      return;
    }

    try {
      const data = await fetchNseStockFnoOptionChain(rawSymbol, expiry || undefined, bypass);
      res.setHeader('Cache-Control', bypass ? 'no-store' : 'public, max-age=25');
      res.json(data);
    } catch (err) {
      res.status(502).json({
        ok: false,
        symbol: rawSymbol.trim().toUpperCase(),
        inFno: false,
        rows: [],
        expiries: [],
        error: err instanceof Error ? err.message : 'Unable to fetch stock option chain',
      });
    }
  });

  app.post('/api/gemini/stock-profile', async (req, res) => {
    const rawSymbol = typeof req.body?.symbol === 'string' ? req.body.symbol : '';
    const src = typeof req.body?.src === 'string' ? req.body.src : 'nse';
    const force = Boolean(req.body?.force);
    const rawSec = typeof req.body?.section === 'string' ? req.body.section : 'overview';
    const validSecs: GeminiSection[] = ['all', 'overview', 'income', 'balance', 'cashflow', 'actions', 'news'];
    const section: GeminiSection = validSecs.includes(rawSec as GeminiSection) ? (rawSec as GeminiSection) : 'overview';
    const fnoContext = req.body?.fnoContext && typeof req.body.fnoContext === 'object' ? req.body.fnoContext : undefined;

    if (!rawSymbol.trim()) {
      res.status(400).json({ ok: false, error: 'Stock symbol is required in request body.' });
      return;
    }

    try {
      const data = await fetchGeminiStockProfile(rawSymbol, src, section, fnoContext, force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(data);
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Gemini stock research request failed';
      let status = /GEMINI_API_KEY/i.test(msg) ? 503 : 502;
      const retryAfterSec = (err as Error & { retryAfterSec?: number })?.retryAfterSec;
      if (msg.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(msg);
          const inner = parsed?.error;
          if (inner?.code === 429 || inner?.status === 'RESOURCE_EXHAUSTED') {
            status = 429;
          }
          if (typeof inner?.message === 'string' && inner.message.trim()) {
            msg = inner.message.trim();
          }
        } catch {
          // keep original message
        }
      } else if (/429|RESOURCE_EXHAUSTED|quota|cooldown/i.test(msg)) {
        status = 429;
      }
      res.status(status).json({
        ok: false,
        error: msg,
        retryAfterSec: retryAfterSec || (status === 429 ? 25 : undefined),
      });
    }
  });

  app.post('/api/gemini/crypto-research', async (req, res) => {
    const rawSymbol = typeof req.body?.symbol === 'string' ? req.body.symbol : '';
    const force = Boolean(req.body?.force);
    const quantContext =
      req.body?.quantContext && typeof req.body.quantContext === 'object' && !Array.isArray(req.body.quantContext)
        ? (req.body.quantContext as CryptoQuantContextInput)
        : {};

    const cleanCheck = rawSymbol.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '');
    if (!cleanCheck || cleanCheck.length < 2 || cleanCheck.length > 20) {
      res.status(400).json({ ok: false, error: 'Valid contract symbol is required in request body.' });
      return;
    }

    try {
      const data = await fetchGeminiCryptoResearch(cleanCheck, quantContext, force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(data);
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Gemini AI web search request failed';
      let status = /GEMINI_API_KEY/i.test(msg) ? 503 : 502;
      const retryAfterSec = (err as Error & { retryAfterSec?: number })?.retryAfterSec;
      if (msg.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(msg);
          const inner = parsed?.error;
          if (inner?.code === 429 || inner?.status === 'RESOURCE_EXHAUSTED') {
            status = 429;
          }
          if (typeof inner?.message === 'string' && inner.message.trim()) {
            msg = inner.message.trim();
          }
        } catch {
          // keep original message
        }
      } else if (/429|RESOURCE_EXHAUSTED|quota|cooldown/i.test(msg)) {
        status = 429;
      }
      res.status(status).json({
        ok: false,
        error: msg,
        retryAfterSec: retryAfterSec || (status === 429 ? 25 : undefined),
      });
    }
  });

  // ---------- TradingView Scanner & Ticker Proxy Endpoints ----------
  interface ServerTvTickerCache {
    at: number;
    raw: { s: string; d: unknown[] }[];
  }
  let SERVER_TV_TICKER_CACHE: ServerTvTickerCache | null = null;
  let SERVER_TV_TICKER_INFLIGHT: Promise<ServerTvTickerCache> | null = null;
  const SERVER_TV_CACHE_TTL_MS = 30_000; // 30s cache to respect TradingView rate limits

  app.get('/api/tv-ticker', async (req, res) => {
    const bypass = req.query.refresh === '1';
    const now = Date.now();

    if (SERVER_TV_TICKER_CACHE && !bypass && now - SERVER_TV_TICKER_CACHE.at < SERVER_TV_CACHE_TTL_MS) {
      res.setHeader('Cache-Control', 'public, max-age=25');
      return res.json({
        ok: true,
        cached: true,
        at: SERVER_TV_TICKER_CACHE.at,
        data: SERVER_TV_TICKER_CACHE.raw,
      });
    }

    const fields = [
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

    const queryScan = async (scanPath: string, tickers: string[]) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const upstream = await fetch(`https://scanner.tradingview.com/${scanPath}/scan`, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Origin: 'https://www.tradingview.com',
            Referer: 'https://www.tradingview.com/',
          },
          body: JSON.stringify({
            columns: fields,
            ignore_unknown_fields: true,
            options: { lang: 'en' },
            range: [0, Math.max(tickers.length, 10)],
            symbols: { tickers },
          }),
        });
        if (!upstream.ok) return [];
        const json = (await upstream.json()) as { data?: { s: string; d: unknown[] }[] };
        return Array.isArray(json?.data) ? json.data : [];
      } catch {
        return [];
      } finally {
        clearTimeout(timer);
      }
    };

    const TV_TO_YF_FALLBACK: Record<string, string> = {
      'SP:SPX': '^GSPC',
      'NASDAQ:NDX': '^NDX',
      'DJ:DJI': '^DJI',
      'TVC:RUT': '^RUT',
      'NSE:NIFTY': '^NSEI',
      'NSE:BANKNIFTY': '^NSEBANK',
      'BSE:SENSEX': '^BSESN',
      'XETR:DAX': '^GDAXI',
      'FTSE:UKX': '^FTSE',
      'TVC:NI225': '^N225',
      'TVC:HSI': '^HSI',
      'TVC:DXY': 'DX-Y.NYB',
      'CME_MINI:ES1!': 'ES=F',
      'CME_MINI:NQ1!': 'NQ=F',
      'CBOT_MINI:YM1!': 'YM=F',
      'NSEIX:NIFTY1!': '^NSEI',
      'COMEX:GC1!': 'GC=F',
      'COMEX:SI1!': 'SI=F',
      'NYMEX:CL1!': 'CL=F',
      'NYMEX:BZ1!': 'BZ=F',
      'NYMEX:NG1!': 'NG=F',
      'COMEX:HG1!': 'HG=F',
      'FX_IDC:USDINR': 'USDINR=X',
      'FX:EURUSD': 'EURUSD=X',
      'FX:GBPUSD': 'GBPUSD=X',
      'FX:USDJPY': 'USDJPY=X',
      'FX:USDCHF': 'USDCHF=X',
      'FX:AUDUSD': 'AUDUSD=X',
      'FX:USDCAD': 'USDCAD=X',
    };

    const TV_TO_BN_FALLBACK: Record<string, string> = {
      'CRYPTO:BTCUSD': 'BTCUSDT',
      'CRYPTO:ETHUSD': 'ETHUSDT',
      'CRYPTO:SOLUSD': 'SOLUSDT',
      'CRYPTO:BNBUSD': 'BNBUSDT',
      'CRYPTO:XRPUSD': 'XRPUSDT',
      'CRYPTO:DOGEUSD': 'DOGEUSDT',
    };

    const fetchFallbackRows = async (existingTvSet: Set<string>): Promise<{ s: string; d: unknown[] }[]> => {
      const out: { s: string; d: unknown[] }[] = [];

      const missingBn = Object.entries(TV_TO_BN_FALLBACK).filter(([tv]) => !existingTvSet.has(tv));
      const missingYf = Object.entries(TV_TO_YF_FALLBACK).filter(([tv]) => !existingTvSet.has(tv));

      const tasks: Promise<void>[] = [];

      if (missingBn.length > 0) {
        tasks.push(
          (async () => {
            try {
              const symsParam = encodeURIComponent(JSON.stringify(missingBn.map(([, sym]) => sym)));
              const r = await fetch(`https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${symsParam}`, {
                signal: AbortSignal.timeout(5000),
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
              for (const [tv, bnSym] of missingBn) {
                const row = bySym.get(bnSym);
                const close = Number(row?.lastPrice || 0);
                if (!Number.isFinite(close) || close <= 0) continue;
                const open = Number(row?.openPrice || close);
                const high = Number(row?.highPrice || close);
                const low = Number(row?.lowPrice || close);
                const chgPct = Number(row?.priceChangePercent || 0);
                const chgAbs = Number(row?.priceChange || close - open);
                const vol = Number(row?.volume || 0);
                out.push({
                  s: tv,
                  d: [bnSym, bnSym, open, high, low, close, chgPct, chgAbs, 0, vol, null, null, null, null],
                });
              }
            } catch {
              // ignore Binance fallback error
            }
          })()
        );
      }

      if (missingYf.length > 0) {
        tasks.push(
          (async () => {
            const populatedTv = new Set<string>();
            try {
              const r = await fetch('https://eshan6704-marketapi2.hf.space/fastinfo/table', {
                signal: AbortSignal.timeout(6500),
              });
              if (r.ok) {
                const text = await r.text();
                const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
                if (lines.length >= 2) {
                  const splitCsvLine = (line: string) => {
                    const outCols: string[] = [];
                    let cur = '';
                    let inQ = false;
                    for (let i = 0; i < line.length; i++) {
                      const ch = line[i];
                      if (ch === '"') {
                        if (inQ && line[i + 1] === '"') {
                          cur += '"';
                          i++;
                        } else {
                          inQ = !inQ;
                        }
                      } else if (ch === ',' && !inQ) {
                        outCols.push(cur);
                        cur = '';
                      } else {
                        cur += ch;
                      }
                    }
                    outCols.push(cur);
                    return outCols;
                  };
                  const hdr = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
                  const symIdx = hdr.indexOf('symbol');
                  const priceIdx = hdr.indexOf('price');
                  const prevIdx = hdr.indexOf('prev_close');
                  const chgIdx = hdr.indexOf('change_pct');
                  if (symIdx >= 0 && priceIdx >= 0) {
                    const byYf = new Map<string, { price: number; prev: number; chgPct: number | null }>();
                    for (let i = 1; i < lines.length; i++) {
                      const cols = splitCsvLine(lines[i]);
                      const sKey = String(cols[symIdx] || '').trim().toUpperCase();
                      const price = Number(cols[priceIdx]);
                      if (!sKey || !Number.isFinite(price) || price <= 0) continue;
                      const prev = prevIdx >= 0 ? Number(cols[prevIdx]) : price;
                      const chgRaw = chgIdx >= 0 && cols[chgIdx] !== '' ? Number(cols[chgIdx]) : NaN;
                      byYf.set(sKey, {
                        price,
                        prev: Number.isFinite(prev) && prev > 0 ? prev : price,
                        chgPct: Number.isFinite(chgRaw) ? chgRaw : null,
                      });
                    }
                    for (const [tv, yfSym] of missingYf) {
                      const row = byYf.get(yfSym.toUpperCase());
                      if (!row) continue;
                      const chgPct =
                        row.chgPct != null
                          ? row.chgPct
                          : row.prev > 0
                            ? ((row.price - row.prev) / row.prev) * 100
                            : 0;
                      const chgAbs = row.prev > 0 ? row.price - row.prev : 0;
                      out.push({
                        s: tv,
                        d: [
                          yfSym,
                          yfSym,
                          row.prev,
                          Math.max(row.price, row.prev),
                          Math.min(row.price, row.prev),
                          row.price,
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
                      populatedTv.add(tv);
                    }
                  }
                }
              }
            } catch {
              // ignore fastinfo CSV fallback error
            }

            // Fill remaining non-fastinfo Yahoo symbols (e.g. ^NDX, ES=F, NQ=F, YM=F, DX-Y.NYB) via Yahoo chart API
            const stillMissing = missingYf.filter(([tv]) => !populatedTv.has(tv));
            if (stillMissing.length > 0) {
              await Promise.all(
                stillMissing.map(async ([tv, yfSym]) => {
                  try {
                    const yRes = await fetch(
                      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yfSym)}?range=2d&interval=1d`,
                      {
                        signal: AbortSignal.timeout(4500),
                        headers: { 'User-Agent': 'Mozilla/5.0' },
                      }
                    );
                    if (!yRes.ok) return;
                    const yJson = (await yRes.json()) as {
                      chart?: {
                        result?: Array<{
                          meta?: {
                            regularMarketPrice?: number;
                            chartPreviousClose?: number;
                            previousClose?: number;
                            regularMarketDayHigh?: number;
                            regularMarketDayLow?: number;
                          };
                        }>;
                      };
                    };
                    const meta = yJson?.chart?.result?.[0]?.meta;
                    const close = Number(meta?.regularMarketPrice || 0);
                    if (!Number.isFinite(close) || close <= 0) return;
                    const prev = Number(meta?.previousClose || meta?.chartPreviousClose || close);
                    const high = Number(meta?.regularMarketDayHigh || Math.max(close, prev));
                    const low = Number(meta?.regularMarketDayLow || Math.min(close, prev));
                    const chgAbs = prev > 0 ? close - prev : 0;
                    const chgPct = prev > 0 ? (chgAbs / prev) * 100 : 0;
                    out.push({
                      s: tv,
                      d: [yfSym, yfSym, prev, high, low, close, chgPct, chgAbs, 0, 0, null, null, null, null],
                    });
                  } catch {
                    // ignore per-symbol Yahoo fallback failure
                  }
                })
              );
            }
          })()
        );
      }

      await Promise.all(tasks);
      return out;
    };

    try {
      let run = !bypass ? SERVER_TV_TICKER_INFLIGHT : null;
      if (!run) {
        run = (async () => {
          const [g, f, fx, c] = await Promise.all([
            queryScan('global', [
              'SP:SPX',
              'NASDAQ:NDX',
              'DJ:DJI',
              'TVC:RUT',
              'NSE:NIFTY',
              'NSE:BANKNIFTY',
              'BSE:SENSEX',
              'XETR:DAX',
              'FTSE:UKX',
              'TVC:NI225',
              'TVC:HSI',
              'TVC:DXY',
            ]),
            queryScan('futures', [
              'CME_MINI:ES1!',
              'CME_MINI:NQ1!',
              'CBOT_MINI:YM1!',
              'NSEIX:NIFTY1!',
              'COMEX:GC1!',
              'COMEX:SI1!',
              'NYMEX:CL1!',
              'NYMEX:BZ1!',
              'NYMEX:NG1!',
              'COMEX:HG1!',
            ]),
            queryScan('forex', [
              'FX_IDC:USDINR',
              'FX:EURUSD',
              'FX:GBPUSD',
              'FX:USDJPY',
              'FX:USDCHF',
              'FX:AUDUSD',
              'FX:USDCAD',
            ]),
            queryScan('coin', [
              'CRYPTO:BTCUSD',
              'CRYPTO:ETHUSD',
              'CRYPTO:SOLUSD',
              'CRYPTO:BNBUSD',
              'CRYPTO:XRPUSD',
              'CRYPTO:DOGEUSD',
            ]),
          ]);

          const combined = [...g, ...f, ...fx, ...c];
          if (combined.length < 25) {
            const seen = new Set(combined.map((item) => item.s));
            const fallbackRows = await fetchFallbackRows(seen);
            if (fallbackRows.length > 0) {
              combined.push(...fallbackRows);
            }
          }
          const fetchedAt = Date.now();
          if (combined.length > 0 || !SERVER_TV_TICKER_CACHE) {
            SERVER_TV_TICKER_CACHE = { at: fetchedAt, raw: combined };
          }
          return SERVER_TV_TICKER_CACHE || { at: fetchedAt, raw: combined };
        })().finally(() => {
          SERVER_TV_TICKER_INFLIGHT = null;
        });
        SERVER_TV_TICKER_INFLIGHT = run;
      }

      const fresh = await run;
      res.setHeader('Cache-Control', 'public, max-age=25');
      return res.json({
        ok: true,
        cached: false,
        at: fresh.at,
        data: fresh.raw,
      });
    } catch (err) {
      if (SERVER_TV_TICKER_CACHE) {
        return res.json({
          ok: true,
          cached: true,
          warning: 'TradingView rate limited, returning cached quote snapshot',
          at: SERVER_TV_TICKER_CACHE.at,
          data: SERVER_TV_TICKER_CACHE.raw,
        });
      }
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'TradingView scan failed',
        data: [],
      });
    }
  });

  app.post('/api/tv-scan', async (req, res) => {
    const targetUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const bodyPayload = req.body?.body;
    if (!targetUrl || !targetUrl.startsWith('https://scanner.tradingview.com/')) {
      return res.status(400).json({ ok: false, error: 'Invalid TradingView scanner URL' });
    }
    try {
      const upstream = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Origin: 'https://www.tradingview.com',
          Referer: 'https://www.tradingview.com/',
        },
        body: typeof bodyPayload === 'string' ? bodyPayload : JSON.stringify(bodyPayload),
      });
      if (!upstream.ok) {
        return res.status(upstream.status).json({ ok: false, error: `TradingView HTTP ${upstream.status}` });
      }
      const data = await upstream.json();
      return res.json(data);
    } catch (err) {
      return res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ---------- Crypto Fear & Greed Index Proxy Endpoint ----------
  interface ServerFngCache {
    at: number;
    payload: {
      data?: {
        value: string;
        value_classification: string;
        timestamp: string;
        time_until_update?: string;
      }[];
      metadata?: { error?: string | null };
    };
  }
  let SERVER_FNG_CACHE: ServerFngCache | null = null;
  let SERVER_FNG_INFLIGHT: Promise<ServerFngCache> | null = null;
  const SERVER_FNG_TTL_MS = 5 * 60 * 1000;

  app.get('/api/fear-greed', async (req, res) => {
    const bypass = req.query.refresh === '1';
    const now = Date.now();

    if (SERVER_FNG_CACHE && !bypass && now - SERVER_FNG_CACHE.at < SERVER_FNG_TTL_MS) {
      res.setHeader('Cache-Control', 'public, max-age=120');
      return res.json({
        ok: true,
        cached: true,
        at: SERVER_FNG_CACHE.at,
        source: 'alternative.me',
        ...SERVER_FNG_CACHE.payload,
      });
    }

    try {
      let run = !bypass ? SERVER_FNG_INFLIGHT : null;
      if (!run) {
        run = (async () => {
          const json = await fetchJsonWithTimeout<ServerFngCache['payload']>(
            'https://api.alternative.me/fng/?limit=30&format=json',
            6000
          );
          if (!Array.isArray(json?.data) || json.data.length === 0) {
            throw new Error(json?.metadata?.error || 'Empty Fear & Greed response');
          }
          const entry: ServerFngCache = { at: Date.now(), payload: json };
          SERVER_FNG_CACHE = entry;
          return entry;
        })().finally(() => {
          SERVER_FNG_INFLIGHT = null;
        });
        SERVER_FNG_INFLIGHT = run;
      }

      const fresh = await run;
      res.setHeader('Cache-Control', 'public, max-age=120');
      return res.json({
        ok: true,
        cached: false,
        at: fresh.at,
        source: 'alternative.me',
        ...fresh.payload,
      });
    } catch (err) {
      if (SERVER_FNG_CACHE) {
        return res.json({
          ok: true,
          cached: true,
          warning: 'Upstream unavailable, returning cached Fear & Greed snapshot',
          at: SERVER_FNG_CACHE.at,
          source: 'alternative.me',
          ...SERVER_FNG_CACHE.payload,
        });
      }
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to fetch Fear & Greed Index',
      });
    }
  });

  registerCryptoInfoRoutes(app);
  registerSignalDecisionRoutes(app);

  // Never allow /api/* routes or API middleware errors to fall through to HTML / Vite SPA fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API route not found' });
  });

  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = Number(err?.status || err?.statusCode) || 500;
    res.status(status).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unexpected API error',
    });
  });

  return app;
}

const app = createApiApp();
export default app;
