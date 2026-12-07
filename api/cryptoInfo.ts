import express from 'express';
import { GoogleGenAI } from '@google/genai';

interface EtfSpec {
  ticker: string;
  name: string;
  issuer: string;
  etfType: 'Spot ETF' | 'Futures ETF' | '2x Leveraged' | 'Trust / ETP' | 'Basket ETF';
  exchangeHint?: string;
  expenseRatioPct?: number | null;
}

export interface LiveEtfRateItem {
  ticker: string;
  name: string;
  issuer: string;
  etfType: EtfSpec['etfType'];
  exchange: string;
  currency: string;
  price: number;
  prevClose: number | null;
  changeAbs: number | null;
  perf1dPct: number | null;
  perf1wPct: number | null;
  perf1mPct: number | null;
  perf3mPct: number | null;
  perfYtdPct: number | null;
  perf1yPct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  high52w: number | null;
  low52w: number | null;
  volume: number | null;
  dollarVolume: number | null;
  aumUsd: number | null;
  expenseRatioPct: number | null;
  navPrice: number | null;
  premiumDiscountPct: number | null;
  sparkline: number[];
  updatedAt: number;
}

export interface BenchmarkPerformance {
  ticker: string;
  label: string;
  price: number | null;
  perf1dPct: number | null;
  perf1wPct: number | null;
  perf1mPct: number | null;
  perf3mPct: number | null;
  perfYtdPct: number | null;
  perf1yPct: number | null;
}

export interface CryptoEtfsResponse {
  ok: true;
  symbol: string;
  baseAsset: string;
  hasDedicatedSpotEtf: boolean;
  etfStatusNote: string;
  benchmark: BenchmarkPerformance | null;
  etfs: LiveEtfRateItem[];
  summary: {
    count: number;
    totalAumUsd: number;
    totalDollarVolume: number;
    avg1dPct: number | null;
    avg1wPct: number | null;
    avg1mPct: number | null;
    avgYtdPct: number | null;
    avg1yPct: number | null;
    topPerformer1d: { ticker: string; pct: number } | null;
    topPerformer1m: { ticker: string; pct: number } | null;
  };
  fetchedAt: number;
  cached: boolean;
}

const ETF_CATALOG_BY_BASE: Record<string, { hasSpot: boolean; note: string; benchYf: string; etfs: EtfSpec[] }> = {
  BTC: {
    hasSpot: true,
    note: 'US Spot & Futures Bitcoin ETFs trading on NASDAQ, NYSE Arca & CBOE.',
    benchYf: 'BTC-USD',
    etfs: [
      { ticker: 'IBIT', name: 'iShares Bitcoin Trust ETF', issuer: 'BlackRock', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
      { ticker: 'FBTC', name: 'Fidelity Wise Origin Bitcoin Fund', issuer: 'Fidelity', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
      { ticker: 'GBTC', name: 'Grayscale Bitcoin Trust ETF', issuer: 'Grayscale', etfType: 'Spot ETF', expenseRatioPct: 1.50 },
      { ticker: 'BTC', name: 'Grayscale Bitcoin Mini Trust ETF', issuer: 'Grayscale', etfType: 'Spot ETF', expenseRatioPct: 0.15 },
      { ticker: 'ARKB', name: 'ARK 21Shares Bitcoin ETF', issuer: 'ARK / 21Shares', etfType: 'Spot ETF', expenseRatioPct: 0.21 },
      { ticker: 'BITB', name: 'Bitwise Bitcoin ETF', issuer: 'Bitwise', etfType: 'Spot ETF', expenseRatioPct: 0.20 },
      { ticker: 'HODL', name: 'VanEck Bitcoin ETF', issuer: 'VanEck', etfType: 'Spot ETF', expenseRatioPct: 0.20 },
      { ticker: 'BRRR', name: 'Coinshares Valkyrie Bitcoin Fund', issuer: 'Valkyrie', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
      { ticker: 'BITO', name: 'ProShares Bitcoin ETF', issuer: 'ProShares', etfType: 'Futures ETF', expenseRatioPct: 0.95 },
      { ticker: 'BITX', name: '2x Bitcoin Strategy ETF', issuer: 'Volatility Shares', etfType: '2x Leveraged', expenseRatioPct: 1.85 },
    ],
  },
  ETH: {
    hasSpot: true,
    note: 'US Spot & Futures Ethereum ETFs trading on NASDAQ, NYSE Arca & CBOE.',
    benchYf: 'ETH-USD',
    etfs: [
      { ticker: 'ETHA', name: 'iShares Ethereum Trust ETF', issuer: 'BlackRock', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
      { ticker: 'FETH', name: 'Fidelity Ethereum Fund', issuer: 'Fidelity', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
      { ticker: 'ETHE', name: 'Grayscale Ethereum Trust ETF', issuer: 'Grayscale', etfType: 'Spot ETF', expenseRatioPct: 2.50 },
      { ticker: 'ETH', name: 'Grayscale Ethereum Mini Trust ETF', issuer: 'Grayscale', etfType: 'Spot ETF', expenseRatioPct: 0.15 },
      { ticker: 'ETHW', name: 'Bitwise Ethereum ETF', issuer: 'Bitwise', etfType: 'Spot ETF', expenseRatioPct: 0.20 },
      { ticker: 'ETHV', name: 'VanEck Ethereum ETF', issuer: 'VanEck', etfType: 'Spot ETF', expenseRatioPct: 0.20 },
      { ticker: 'EZET', name: 'Franklin Ethereum ETF', issuer: 'Franklin Templeton', etfType: 'Spot ETF', expenseRatioPct: 0.19 },
      { ticker: 'CETH', name: '21Shares Core Ethereum ETF', issuer: '21Shares', etfType: 'Spot ETF', expenseRatioPct: 0.21 },
      { ticker: 'ETHU', name: '2x Ether ETF', issuer: 'Volatility Shares', etfType: '2x Leveraged', expenseRatioPct: 0.94 },
    ],
  },
  SOL: {
    hasSpot: true,
    note: 'Solana Futures, Leveraged, Staking ETFs & Institutional Trusts.',
    benchYf: 'SOL-USD',
    etfs: [
      { ticker: 'SOLZ', name: 'Solana ETF (Futures)', issuer: 'Volatility Shares', etfType: 'Futures ETF', expenseRatioPct: 0.95 },
      { ticker: 'SOLT', name: '2x Solana ETF', issuer: 'Volatility Shares', etfType: '2x Leveraged', expenseRatioPct: 1.85 },
      { ticker: 'GSOL', name: 'Grayscale Solana Trust', issuer: 'Grayscale', etfType: 'Trust / ETP', expenseRatioPct: 2.50 },
      { ticker: 'QSOL.TO', name: '3iQ Solana Staking ETF', issuer: '3iQ', etfType: 'Spot ETF' },
      { ticker: 'SOLQ.TO', name: '3iQ Solana Staking ETF (CAD)', issuer: '3iQ', etfType: 'Spot ETF' },
      { ticker: 'BITW', name: 'Bitwise 10 Crypto Index Fund', issuer: 'Bitwise', etfType: 'Basket ETF' },
      { ticker: 'GDLC', name: 'Grayscale Digital Large Cap Fund', issuer: 'Grayscale', etfType: 'Basket ETF' },
    ],
  },
  XRP: {
    hasSpot: true,
    note: 'XRP Leveraged, Futures & Multi-Asset Crypto Institutional Funds.',
    benchYf: 'XRP-USD',
    etfs: [
      { ticker: 'XXRP', name: 'Teucrium 2x Long Daily XRP ETF', issuer: 'Teucrium', etfType: '2x Leveraged', expenseRatioPct: 1.89 },
      { ticker: 'UXRP', name: 'ProShares Ultra XRP ETF', issuer: 'ProShares', etfType: '2x Leveraged' },
      { ticker: 'XRPI', name: 'XRP ETF (Futures)', issuer: 'Volatility Shares', etfType: 'Futures ETF' },
      { ticker: 'BITW', name: 'Bitwise 10 Crypto Index Fund', issuer: 'Bitwise', etfType: 'Basket ETF' },
      { ticker: 'GDLC', name: 'Grayscale Digital Large Cap Fund', issuer: 'Grayscale', etfType: 'Basket ETF' },
    ],
  },
  DOGE: {
    hasSpot: false,
    note: 'Dogecoin ETFs & Multi-Asset Crypto Funds tracking DOGE exposure.',
    benchYf: 'DOGE-USD',
    etfs: [
      { ticker: 'DOJE', name: 'REX-Osprey DOGE ETF', issuer: 'REX / Osprey', etfType: 'Futures ETF' },
      { ticker: 'BITW', name: 'Bitwise 10 Crypto Index Fund', issuer: 'Bitwise', etfType: 'Basket ETF' },
      { ticker: 'GDLC', name: 'Grayscale Digital Large Cap Fund', issuer: 'Grayscale', etfType: 'Basket ETF' },
      { ticker: 'BITQ', name: 'Bitwise Crypto Industry Innovators ETF', issuer: 'Bitwise', etfType: 'Basket ETF', expenseRatioPct: 0.85 },
    ],
  },
  LTC: {
    hasSpot: false,
    note: 'Grayscale Litecoin Trust & Multi-Asset Crypto Index Funds.',
    benchYf: 'LTC-USD',
    etfs: [
      { ticker: 'LTCN', name: 'Grayscale Litecoin Trust', issuer: 'Grayscale', etfType: 'Trust / ETP', expenseRatioPct: 2.50 },
      { ticker: 'BITW', name: 'Bitwise 10 Crypto Index Fund', issuer: 'Bitwise', etfType: 'Basket ETF' },
      { ticker: 'GDLC', name: 'Grayscale Digital Large Cap Fund', issuer: 'Grayscale', etfType: 'Basket ETF' },
    ],
  },
  LINK: {
    hasSpot: false,
    note: 'Grayscale Chainlink Trust & Institutional Crypto Index Funds.',
    benchYf: 'LINK-USD',
    etfs: [
      { ticker: 'GLNK', name: 'Grayscale Chainlink Trust', issuer: 'Grayscale', etfType: 'Trust / ETP', expenseRatioPct: 2.50 },
      { ticker: 'BITW', name: 'Bitwise 10 Crypto Index Fund', issuer: 'Bitwise', etfType: 'Basket ETF' },
    ],
  },
  BCH: {
    hasSpot: false,
    note: 'Grayscale Bitcoin Cash Trust & Multi-Asset Crypto Index Funds.',
    benchYf: 'BCH-USD',
    etfs: [
      { ticker: 'BCHG', name: 'Grayscale Bitcoin Cash Trust', issuer: 'Grayscale', etfType: 'Trust / ETP', expenseRatioPct: 2.50 },
      { ticker: 'BITW', name: 'Bitwise 10 Crypto Index Fund', issuer: 'Bitwise', etfType: 'Basket ETF' },
    ],
  },
  ZEC: {
    hasSpot: false,
    note: 'Grayscale Zcash Trust & Crypto Ecosystem ETFs.',
    benchYf: 'ZEC-USD',
    etfs: [
      { ticker: 'ZCSH', name: 'Grayscale Zcash Trust', issuer: 'Grayscale', etfType: 'Trust / ETP', expenseRatioPct: 2.50 },
      { ticker: 'BITQ', name: 'Bitwise Crypto Industry Innovators ETF', issuer: 'Bitwise', etfType: 'Basket ETF', expenseRatioPct: 0.85 },
      { ticker: 'IBIT', name: 'iShares Bitcoin Trust ETF (Macro Proxy)', issuer: 'BlackRock', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
    ],
  },
  XAUT: {
    hasSpot: true,
    note: 'Physical Gold ETFs tracking Spot Gold (XAUT / XAU underlying benchmark).',
    benchYf: 'GC=F',
    etfs: [
      { ticker: 'GLD', name: 'SPDR Gold Shares', issuer: 'State Street', etfType: 'Spot ETF', expenseRatioPct: 0.40 },
      { ticker: 'IAU', name: 'iShares Gold Trust', issuer: 'BlackRock', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
      { ticker: 'GLDM', name: 'SPDR Gold MiniShares Trust', issuer: 'State Street', etfType: 'Spot ETF', expenseRatioPct: 0.10 },
      { ticker: 'SGOL', name: 'abrdn Physical Gold Shares ETF', issuer: 'abrdn', etfType: 'Spot ETF', expenseRatioPct: 0.17 },
    ],
  },
  PAXG: {
    hasSpot: true,
    note: 'Physical Gold ETFs tracking Spot Gold (PAXG / XAU underlying benchmark).',
    benchYf: 'GC=F',
    etfs: [
      { ticker: 'GLD', name: 'SPDR Gold Shares', issuer: 'State Street', etfType: 'Spot ETF', expenseRatioPct: 0.40 },
      { ticker: 'IAU', name: 'iShares Gold Trust', issuer: 'BlackRock', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
      { ticker: 'GLDM', name: 'SPDR Gold MiniShares Trust', issuer: 'State Street', etfType: 'Spot ETF', expenseRatioPct: 0.10 },
    ],
  },
  CL: {
    hasSpot: true,
    note: 'WTI & Brent Crude Oil Futures ETFs tracking energy benchmark.',
    benchYf: 'CL=F',
    etfs: [
      { ticker: 'USO', name: 'United States Oil Fund', issuer: 'USCF', etfType: 'Futures ETF', expenseRatioPct: 0.60 },
      { ticker: 'BNO', name: 'United States Brent Oil Fund', issuer: 'USCF', etfType: 'Futures ETF', expenseRatioPct: 1.04 },
      { ticker: 'DBO', name: 'Invesco DB Oil Fund', issuer: 'Invesco', etfType: 'Futures ETF', expenseRatioPct: 0.77 },
    ],
  },
};

const BROAD_CRYPTO_ETFS: EtfSpec[] = [
  { ticker: 'BITW', name: 'Bitwise 10 Crypto Index Fund', issuer: 'Bitwise', etfType: 'Basket ETF' },
  { ticker: 'GDLC', name: 'Grayscale Digital Large Cap Fund', issuer: 'Grayscale', etfType: 'Basket ETF' },
  { ticker: 'NCIQ', name: 'Hashdex Nasdaq Crypto Index US ETF', issuer: 'Hashdex', etfType: 'Basket ETF', expenseRatioPct: 0.25 },
  { ticker: 'BITQ', name: 'Bitwise Crypto Industry Innovators ETF', issuer: 'Bitwise', etfType: 'Basket ETF', expenseRatioPct: 0.85 },
  { ticker: 'IBIT', name: 'iShares Bitcoin Trust ETF (Market Leader)', issuer: 'BlackRock', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
  { ticker: 'ETHA', name: 'iShares Ethereum Trust ETF (Alt Leader)', issuer: 'BlackRock', etfType: 'Spot ETF', expenseRatioPct: 0.25 },
];

const COINGECKO_ID_MAP: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  XRP: 'ripple',
  BNB: 'binancecoin',
  DOGE: 'dogecoin',
  ADA: 'cardano',
  AVAX: 'avalanche-2',
  SUI: 'sui',
  LINK: 'chainlink',
  LTC: 'litecoin',
  BCH: 'bitcoin-cash',
  ZEC: 'zcash',
  DOT: 'polkadot',
  NEAR: 'near',
  APT: 'aptos',
  ARB: 'arbitrum',
  OP: 'optimism',
  TON: 'the-open-network',
  TRX: 'tron',
  SHIB: 'shiba-inu',
  PEPE: 'pepe',
  UNI: 'uniswap',
  AAVE: 'aave',
  TAO: 'bittensor',
  RENDER: 'render-token',
  FET: 'fetch-ai',
  INJ: 'injective-protocol',
  TIA: 'celestia',
  SEI: 'sei-network',
  HBAR: 'hedera-hashgraph',
  XLM: 'stellar',
  ATOM: 'cosmos',
  FIL: 'filecoin',
  ETC: 'ethereum-classic',
  XAUT: 'tether-gold',
  PAXG: 'pax-gold',
  WIF: 'dogwifcoin',
  BONK: 'bonk',
  ICP: 'internet-computer',
  ONDO: 'ondo-finance',
  ENA: 'ethena',
  PENGU: 'pudgy-penguins',
  TRUMP: 'official-trump',
};

const ETF_CACHE = new Map<string, { at: number; data: CryptoEtfsResponse }>();
const ETF_INFLIGHT = new Map<string, Promise<CryptoEtfsResponse>>();
const ETF_TTL_MS = 2 * 60 * 1000;

const YF_INFO_CACHE = new Map<string, { at: number; data: YfInfoExtra | null }>();
const YF_INFO_INFLIGHT = new Map<string, Promise<YfInfoExtra | null>>();
const YF_INFO_TTL_MS = 6 * 60 * 60 * 1000; // AUM & expense ratio rarely change intraday

const COIN_INFO_CACHE = new Map<string, { at: number; data: Record<string, unknown> }>();
const COIN_INFO_INFLIGHT = new Map<string, Promise<Record<string, unknown>>>();
const COIN_INFO_TTL_MS = 10 * 60 * 1000;

const CG_PROFILE_CACHE = new Map<string, { at: number; data: Record<string, any> }>();
const CG_PROFILE_INFLIGHT = new Map<string, Promise<Record<string, any> | null>>();
const CG_PROFILE_TTL_MS = 60 * 60 * 1000; // CoinGecko static descriptions, links & metadata

const GEMINI_INFO_CACHE = new Map<string, { at: number; data: Record<string, unknown> }>();
const GEMINI_INFO_INFLIGHT = new Map<string, Promise<Record<string, unknown>>>();
const GEMINI_INFO_TTL_MS = 30 * 60 * 1000;
let GEMINI_INFO_COOLDOWN_UNTIL = 0;

function parseBaseAsset(rawSymbol: string): { cleanSym: string; baseAsset: string } {
  const cleanSym = rawSymbol.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '');
  let base = cleanSym
    .replace(/USDT$/i, '')
    .replace(/USDC$/i, '')
    .replace(/BUSD$/i, '')
    .replace(/PERP$/i, '')
    .replace(/-USD$/i, '')
    .replace(/USD$/i, '');
  if (base === 'CRUDE' || base === 'WTI') base = 'CL';
  if (!base) base = cleanSym;
  return { cleanSym, baseAsset: base };
}

function parseCsvSimple(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function toFiniteNum(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function stripHtmlTags(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<a\b[^>]*>(.*?)<\/a>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractJsonObj(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // try slicing outermost braces
  }
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(candidate.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore
    }
  }
  throw new Error('Could not parse structured AI response.');
}

interface YahooChartStats {
  ticker: string;
  longName: string;
  exchange: string;
  currency: string;
  price: number;
  prevClose: number | null;
  changeAbs: number | null;
  perf1dPct: number | null;
  perf1wPct: number | null;
  perf1mPct: number | null;
  perf3mPct: number | null;
  perfYtdPct: number | null;
  perf1yPct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  high52w: number | null;
  low52w: number | null;
  volume: number | null;
  sparkline: number[];
}

function calcPerfSinceDays(timestamps: number[], closes: number[], currentPrice: number, daysAgo: number): number | null {
  if (!timestamps.length || !closes.length || !Number.isFinite(currentPrice) || currentPrice <= 0) return null;
  const targetSec = Math.floor(Date.now() / 1000) - daysAgo * 86400;
  let refClose: number | null = null;
  for (let i = timestamps.length - 1; i >= 0; i--) {
    const c = closes[i];
    if (!Number.isFinite(c) || c <= 0) continue;
    if (timestamps[i] <= targetSec) {
      refClose = c;
      break;
    }
  }
  if (refClose == null || refClose <= 0) return null;
  return ((currentPrice - refClose) / refClose) * 100;
}

function calcPerfYtd(timestamps: number[], closes: number[], currentPrice: number): number | null {
  if (!timestamps.length || !closes.length || !Number.isFinite(currentPrice) || currentPrice <= 0) return null;
  const now = new Date();
  const jan1Sec = Math.floor(Date.UTC(now.getUTCFullYear(), 0, 1) / 1000);
  // Prefer last close before Jan 1 UTC, else first close of the year
  let refClose: number | null = null;
  for (let i = timestamps.length - 1; i >= 0; i--) {
    const c = closes[i];
    if (!Number.isFinite(c) || c <= 0) continue;
    if (timestamps[i] < jan1Sec) {
      refClose = c;
      break;
    }
  }
  if (refClose == null) {
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (Number.isFinite(c) && c > 0 && timestamps[i] >= jan1Sec) {
        refClose = c;
        break;
      }
    }
  }
  if (refClose == null || refClose <= 0) return null;
  return ((currentPrice - refClose) / refClose) * 100;
}

async function fetchYahooChart1Y(ticker: string): Promise<YahooChartStats | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1d`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(5500),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            symbol?: string;
            longName?: string;
            shortName?: string;
            fullExchangeName?: string;
            exchangeName?: string;
            currency?: string;
            regularMarketPrice?: number;
            regularMarketTime?: number;
            chartPreviousClose?: number;
            previousClose?: number;
            regularMarketDayHigh?: number;
            regularMarketDayLow?: number;
            fiftyTwoWeekHigh?: number;
            fiftyTwoWeekLow?: number;
            regularMarketVolume?: number;
          };
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              close?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const item = json?.chart?.result?.[0];
    const meta = item?.meta;
    if (!meta) return null;

    const rawTs = item?.timestamp || [];
    const rawCloses = item?.indicators?.quote?.[0]?.close || [];
    const ts: number[] = [];
    const closes: number[] = [];
    for (let i = 0; i < Math.min(rawTs.length, rawCloses.length); i++) {
      const c = rawCloses[i];
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
        ts.push(rawTs[i]);
        closes.push(c);
      }
    }

    const price = toFiniteNum(meta.regularMarketPrice) ?? (closes.length ? closes[closes.length - 1] : null);
    if (price == null || price <= 0) return null;

    let prevClose = toFiniteNum(meta.previousClose);
    if ((prevClose == null || prevClose <= 0) && closes.length >= 1) {
      const lastBarSec = ts[ts.length - 1] || 0;
      const regSec = toFiniteNum(meta.regularMarketTime) ?? Math.floor(Date.now() / 1000);
      const lastDayUtc = new Date(lastBarSec * 1000).toISOString().slice(0, 10);
      const regDayUtc = new Date(regSec * 1000).toISOString().slice(0, 10);
      if (lastDayUtc === regDayUtc || Math.abs(regSec - lastBarSec) < 20 * 3600) {
        prevClose = closes.length >= 2 ? closes[closes.length - 2] : closes[0];
      } else {
        prevClose = closes[closes.length - 1];
      }
    }

    const changeAbs = prevClose != null && prevClose > 0 ? price - prevClose : null;
    const perf1dPct = prevClose != null && prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : null;
    const perf1wPct = calcPerfSinceDays(ts, closes, price, 7);
    const perf1mPct = calcPerfSinceDays(ts, closes, price, 30);
    const perf3mPct = calcPerfSinceDays(ts, closes, price, 90);
    const perfYtdPct = calcPerfYtd(ts, closes, price);
    const firstClose = closes.length >= 180 ? (toFiniteNum(meta.chartPreviousClose) ?? closes[0]) : null;
    const perf1yPct = firstClose != null && firstClose > 0 ? ((price - firstClose) / firstClose) * 100 : null;

    return {
      ticker: meta.symbol || ticker,
      longName: meta.longName || meta.shortName || ticker,
      exchange: meta.fullExchangeName || meta.exchangeName || 'US Market',
      currency: meta.currency || 'USD',
      price,
      prevClose,
      changeAbs,
      perf1dPct,
      perf1wPct,
      perf1mPct,
      perf3mPct,
      perfYtdPct,
      perf1yPct,
      dayHigh: toFiniteNum(meta.regularMarketDayHigh),
      dayLow: toFiniteNum(meta.regularMarketDayLow),
      high52w: toFiniteNum(meta.fiftyTwoWeekHigh) ?? (closes.length ? Math.max(...closes) : null),
      low52w: toFiniteNum(meta.fiftyTwoWeekLow) ?? (closes.length ? Math.min(...closes) : null),
      volume: toFiniteNum(meta.regularMarketVolume),
      sparkline: closes.slice(-30),
    };
  } catch {
    return null;
  }
}

interface YfInfoExtra {
  aumUsd: number | null;
  expenseRatioPct: number | null;
  navPrice: number | null;
  volume: number | null;
  longName: string | null;
}

async function fetchYfInfoExtra(ticker: string, bypass = false): Promise<YfInfoExtra | null> {
  const key = ticker.trim().toUpperCase();
  if (!bypass) {
    const cached = YF_INFO_CACHE.get(key);
    if (cached && Date.now() - cached.at < YF_INFO_TTL_MS) {
      return cached.data;
    }
    const inflight = YF_INFO_INFLIGHT.get(key);
    if (inflight) return inflight;
  }

  const run = (async (): Promise<YfInfoExtra | null> => {
    try {
      const r = await fetch(`https://eshan6704-marketapi2.hf.space/api/yf_info/${encodeURIComponent(ticker)}`, {
        signal: AbortSignal.timeout(4500),
      });
      if (!r.ok || r.status === 204) return null;
      const tbl = parseCsvSimple(await r.text());
      if (tbl.length < 2) return null;
      const hdr = tbl[0];
      const row = tbl[1];
      const getField = (k: string) => {
        const idx = hdr.indexOf(k);
        return idx >= 0 ? row[idx] : undefined;
      };
      const aumUsd = toFiniteNum(getField('totalAssets')) ?? toFiniteNum(getField('marketCap'));
      const rawEr =
        toFiniteNum(getField('netExpenseRatio')) ??
        toFiniteNum(getField('annualReportExpenseRatio'));
      // yfinance sometimes reports 0.25 (pct) or 0.0025 (ratio)
      let expenseRatioPct: number | null = null;
      if (rawEr != null && rawEr > 0) {
        expenseRatioPct = rawEr < 0.05 ? rawEr * 100 : rawEr;
      }
      const navPrice = toFiniteNum(getField('navPrice'));
      const volume = toFiniteNum(getField('regularMarketVolume')) ?? toFiniteNum(getField('volume'));
      const longName = getField('longName') || getField('shortName') || null;
      const out = { aumUsd, expenseRatioPct, navPrice, volume, longName };
      YF_INFO_CACHE.set(key, { at: Date.now(), data: out });
      return out;
    } catch {
      return YF_INFO_CACHE.get(key)?.data ?? null;
    }
  })().finally(() => {
    YF_INFO_INFLIGHT.delete(key);
  });

  YF_INFO_INFLIGHT.set(key, run);
  return run;
}

async function fetchCryptoEtfs(rawSymbol: string, bypass = false): Promise<CryptoEtfsResponse> {
  const { cleanSym, baseAsset } = parseBaseAsset(rawSymbol || 'BTCUSDT');
  const cacheKey = baseAsset;

  if (!bypass) {
    const cached = ETF_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.at < ETF_TTL_MS) {
      return { ...cached.data, symbol: cleanSym, cached: true };
    }
    const inflight = ETF_INFLIGHT.get(cacheKey);
    if (inflight) return inflight;
  }

  const run = (async (): Promise<CryptoEtfsResponse> => {
    const entry = ETF_CATALOG_BY_BASE[baseAsset];
    const etfSpecs: EtfSpec[] = entry ? entry.etfs : BROAD_CRYPTO_ETFS;
    const benchTicker = entry?.benchYf || `${baseAsset}-USD`;
    const hasDedicatedSpotEtf = Boolean(entry?.hasSpot);
    const etfStatusNote = entry
      ? entry.note
      : `No dedicated US single-asset spot ETF currently active for ${baseAsset}. Showing live Institutional Crypto Index & Basket ETFs tracking ${baseAsset} market beta.`;

    const [benchStats, etfResults] = await Promise.all([
      fetchYahooChart1Y(benchTicker),
      Promise.all(
        etfSpecs.map(async (spec): Promise<LiveEtfRateItem | null> => {
          const [chart, info] = await Promise.all([
            fetchYahooChart1Y(spec.ticker),
            fetchYfInfoExtra(spec.ticker, false),
          ]);
          if (!chart || !Number.isFinite(chart.price) || chart.price <= 0) return null;

          const vol = chart.volume ?? info?.volume ?? null;
          const dollarVolume = vol != null && vol > 0 ? vol * chart.price : null;
          const navPrice = info?.navPrice && info.navPrice > 0 ? info.navPrice : null;
          const premiumDiscountPct =
            navPrice != null && navPrice > 0 ? ((chart.price - navPrice) / navPrice) * 100 : null;
          const expenseRatioPct =
            info?.expenseRatioPct != null && info.expenseRatioPct > 0
              ? Number(info.expenseRatioPct.toFixed(2))
              : (spec.expenseRatioPct ?? null);

          return {
            ticker: spec.ticker,
            name: spec.name || info?.longName || chart.longName,
            issuer: spec.issuer,
            etfType: spec.etfType,
            exchange: chart.exchange,
            currency: chart.currency,
            price: chart.price,
            prevClose: chart.prevClose,
            changeAbs: chart.changeAbs,
            perf1dPct: chart.perf1dPct,
            perf1wPct: chart.perf1wPct,
            perf1mPct: chart.perf1mPct,
            perf3mPct: chart.perf3mPct,
            perfYtdPct: chart.perfYtdPct,
            perf1yPct: chart.perf1yPct,
            dayHigh: chart.dayHigh,
            dayLow: chart.dayLow,
            high52w: chart.high52w,
            low52w: chart.low52w,
            volume: vol,
            dollarVolume,
            aumUsd: info?.aumUsd ?? null,
            expenseRatioPct,
            navPrice,
            premiumDiscountPct,
            sparkline: chart.sparkline,
            updatedAt: Date.now(),
          };
        })
      ),
    ]);

    const etfs = etfResults.filter((x): x is LiveEtfRateItem => x !== null);
    etfs.sort((a, b) => (b.aumUsd || b.dollarVolume || 0) - (a.aumUsd || a.dollarVolume || 0));

    const avgField = (fn: (e: LiveEtfRateItem) => number | null): number | null => {
      const vals = etfs.map(fn).filter((v): v is number => v != null && Number.isFinite(v));
      if (!vals.length) return null;
      return vals.reduce((s, v) => s + v, 0) / vals.length;
    };

    const with1d = etfs.filter((e) => e.perf1dPct != null).sort((a, b) => (b.perf1dPct ?? -999) - (a.perf1dPct ?? -999));
    const with1m = etfs.filter((e) => e.perf1mPct != null).sort((a, b) => (b.perf1mPct ?? -999) - (a.perf1mPct ?? -999));

    const payload: CryptoEtfsResponse = {
      ok: true,
      symbol: cleanSym,
      baseAsset,
      hasDedicatedSpotEtf,
      etfStatusNote,
      benchmark: benchStats
        ? {
            ticker: benchStats.ticker,
            label: `${baseAsset} Spot Benchmark`,
            price: benchStats.price,
            perf1dPct: benchStats.perf1dPct,
            perf1wPct: benchStats.perf1wPct,
            perf1mPct: benchStats.perf1mPct,
            perf3mPct: benchStats.perf3mPct,
            perfYtdPct: benchStats.perfYtdPct,
            perf1yPct: benchStats.perf1yPct,
          }
        : null,
      etfs,
      summary: {
        count: etfs.length,
        totalAumUsd: etfs.reduce((s, e) => s + (e.aumUsd || 0), 0),
        totalDollarVolume: etfs.reduce((s, e) => s + (e.dollarVolume || 0), 0),
        avg1dPct: avgField((e) => e.perf1dPct),
        avg1wPct: avgField((e) => e.perf1wPct),
        avg1mPct: avgField((e) => e.perf1mPct),
        avgYtdPct: avgField((e) => e.perfYtdPct),
        avg1yPct: avgField((e) => e.perf1yPct),
        topPerformer1d: with1d[0] && with1d[0].perf1dPct != null ? { ticker: with1d[0].ticker, pct: with1d[0].perf1dPct } : null,
        topPerformer1m: with1m[0] && with1m[0].perf1mPct != null ? { ticker: with1m[0].ticker, pct: with1m[0].perf1mPct } : null,
      },
      fetchedAt: Date.now(),
      cached: false,
    };

    if (etfs.length > 0) {
      ETF_CACHE.set(cacheKey, { at: Date.now(), data: payload });
    }
    return payload;
  })().finally(() => {
    ETF_INFLIGHT.delete(cacheKey);
  });

  ETF_INFLIGHT.set(cacheKey, run);
  return run;
}

async function resolveCoinGeckoId(baseAsset: string): Promise<string | null> {
  if (COINGECKO_ID_MAP[baseAsset]) return COINGECKO_ID_MAP[baseAsset];
  try {
    const r = await fetch(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(baseAsset)}`, {
      signal: AbortSignal.timeout(4500),
      headers: { Accept: 'application/json' },
    });
    if (!r.ok) return null;
    const json = (await r.json()) as {
      coins?: Array<{ id: string; symbol: string; market_cap_rank: number | null }>;
    };
    const exact = (json?.coins || [])
      .filter((c) => c.symbol?.toUpperCase() === baseAsset)
      .sort((a, b) => (a.market_cap_rank ?? 999999) - (b.market_cap_rank ?? 999999));
    return exact[0]?.id || json?.coins?.[0]?.id || null;
  } catch {
    return null;
  }
}

async function fetchBinance24hAndTechnicals(cleanSym: string) {
  let price: number | null = null;
  let change24hPct: number | null = null;
  let high24h: number | null = null;
  let low24h: number | null = null;
  let volume24hUsd: number | null = null;
  let high200d: number | null = null;
  let low200d: number | null = null;
  let ema50: number | null = null;
  let ema200: number | null = null;
  let fib1272: number | null = null;
  let fib1618: number | null = null;
  let atr14: number | null = null;

  try {
    const [tRes, kRes] = await Promise.all([
      fetch(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${encodeURIComponent(cleanSym)}`, {
        signal: AbortSignal.timeout(4500),
      }).catch(() => null),
      fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(cleanSym)}&interval=1d&limit=250`, {
        signal: AbortSignal.timeout(5000),
      }).catch(() => null),
    ]);

    let tickOk = tRes && tRes.ok ? await tRes.json() : null;
    let klinesOk = kRes && kRes.ok ? await kRes.json() : null;

    if (!tickOk) {
      const sRes = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(cleanSym)}`, {
        signal: AbortSignal.timeout(4500),
      }).catch(() => null);
      if (sRes && sRes.ok) tickOk = await sRes.json();
    }
    if (!Array.isArray(klinesOk) || !klinesOk.length) {
      const skRes = await fetch(
        `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(cleanSym)}&interval=1d&limit=250`,
        { signal: AbortSignal.timeout(5000) }
      ).catch(() => null);
      if (skRes && skRes.ok) klinesOk = await skRes.json();
    }

    if (tickOk) {
      price = toFiniteNum(tickOk.lastPrice);
      change24hPct = toFiniteNum(tickOk.priceChangePercent);
      high24h = toFiniteNum(tickOk.highPrice);
      low24h = toFiniteNum(tickOk.lowPrice);
      volume24hUsd = toFiniteNum(tickOk.quoteVolume);
    }

    if (Array.isArray(klinesOk) && klinesOk.length > 20) {
      const highs = klinesOk.map((k: unknown[]) => Number(k[2])).filter(Number.isFinite);
      const lows = klinesOk.map((k: unknown[]) => Number(k[3])).filter(Number.isFinite);
      const closes = klinesOk.map((k: unknown[]) => Number(k[4])).filter(Number.isFinite);

      if (highs.length && lows.length && closes.length) {
        if (price == null) price = closes[closes.length - 1];
        high200d = Math.max(...highs.slice(-200));
        low200d = Math.min(...lows.slice(-200));
        const range = high200d - low200d;
        if (range > 0) {
          fib1272 = low200d + range * 1.272;
          fib1618 = low200d + range * 1.618;
        }
        const calcEma = (arr: number[], period: number) => {
          if (arr.length < period) return null;
          const k = 2 / (period + 1);
          let ema = arr.slice(0, period).reduce((a, b) => a + b, 0) / period;
          for (let i = period; i < arr.length; i++) ema = arr[i] * k + ema * (1 - k);
          return ema;
        };
        ema50 = calcEma(closes, 50);
        ema200 = calcEma(closes, Math.min(200, closes.length));

        const trs: number[] = [];
        for (let i = Math.max(1, closes.length - 14); i < closes.length; i++) {
          const tr = Math.max(
            highs[i] - lows[i],
            Math.abs(highs[i] - closes[i - 1]),
            Math.abs(lows[i] - closes[i - 1])
          );
          if (Number.isFinite(tr)) trs.push(tr);
        }
        if (trs.length) atr14 = trs.reduce((a, b) => a + b, 0) / trs.length;
      }
    }
  } catch {
    // non-fatal
  }

  return {
    price,
    change24hPct,
    high24h,
    low24h,
    volume24hUsd,
    high200d,
    low200d,
    ema50,
    ema200,
    fib1272,
    fib1618,
    atr14,
  };
}

async function fetchCoinInfoData(rawSymbol: string, bypass = false) {
  const { cleanSym, baseAsset } = parseBaseAsset(rawSymbol || 'BTCUSDT');
  const cacheKey = cleanSym;

  if (!bypass) {
    const cached = COIN_INFO_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.at < COIN_INFO_TTL_MS) {
      return { ...cached.data, cached: true };
    }
    const inflight = COIN_INFO_INFLIGHT.get(cacheKey);
    if (inflight) return inflight;
  }

  const run = (async () => {
    const [cgId, bnData] = await Promise.all([
      resolveCoinGeckoId(baseAsset),
      fetchBinance24hAndTechnicals(cleanSym),
    ]);

    let cg: Record<string, any> | null = null;
    if (cgId) {
      const cachedCg = !bypass ? CG_PROFILE_CACHE.get(cgId) : undefined;
      if (cachedCg && Date.now() - cachedCg.at < CG_PROFILE_TTL_MS) {
        cg = cachedCg.data;
      } else {
        let inflightCg = CG_PROFILE_INFLIGHT.get(cgId);
        if (!inflightCg) {
          inflightCg = (async () => {
            try {
              const cgRes = await fetch(
                `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(
                  cgId
                )}?localization=false&tickers=false&market_data=true&community_data=true&developer_data=true&sparkline=false`,
                {
                  signal: AbortSignal.timeout(6000),
                  headers: {
                    Accept: 'application/json',
                    'User-Agent': 'TrackerDesk/1.0',
                  },
                }
              );
              if (cgRes.ok) {
                const json = (await cgRes.json()) as Record<string, any>;
                CG_PROFILE_CACHE.set(cgId, { at: Date.now(), data: json });
                return json;
              }
            } catch {
              // non-fatal fallback to Binance / cached profile
            }
            return CG_PROFILE_CACHE.get(cgId)?.data ?? null;
          })().finally(() => {
            CG_PROFILE_INFLIGHT.delete(cgId);
          });
          CG_PROFILE_INFLIGHT.set(cgId, inflightCg);
        }
        cg = await inflightCg;
      }
    }

    const md = cg?.market_data || {};
    const links = cg?.links || {};
    const dev = cg?.developer_data || {};
    const currentPrice = bnData.price ?? toFiniteNum(md.current_price?.usd);

    const payload = {
      ok: true as const,
      symbol: cleanSym,
      baseAsset,
      coingeckoId: cgId,
      name: cg?.name || (baseAsset === 'CL' ? 'WTI Crude Oil Perpetual' : baseAsset),
      image: cg?.image?.large || cg?.image?.small || null,
      categories: Array.isArray(cg?.categories) ? cg.categories.filter(Boolean).slice(0, 8) : [],
      genesisDate: cg?.genesis_date || null,
      hashingAlgorithm: cg?.hashing_algorithm || null,
      description: stripHtmlTags(cg?.description?.en),
      links: {
        homepage: Array.isArray(links.homepage) ? links.homepage.find((u: unknown) => typeof u === 'string' && u.startsWith('http')) || null : null,
        whitepaper: typeof links.whitepaper === 'string' && links.whitepaper.startsWith('http') ? links.whitepaper : null,
        github: Array.isArray(links.repos_url?.github) ? links.repos_url.github.find((u: unknown) => typeof u === 'string' && u.startsWith('http')) || null : null,
        explorer: Array.isArray(links.blockchain_site) ? links.blockchain_site.find((u: unknown) => typeof u === 'string' && u.startsWith('http')) || null : null,
        twitter: typeof links.twitter_screen_name === 'string' && links.twitter_screen_name ? `https://x.com/${links.twitter_screen_name}` : null,
        subreddit: typeof links.subreddit_url === 'string' && links.subreddit_url.startsWith('http') ? links.subreddit_url : null,
      },
      market: {
        price: currentPrice,
        change24hPct: bnData.change24hPct ?? toFiniteNum(md.price_change_percentage_24h),
        change7dPct: toFiniteNum(md.price_change_percentage_7d),
        change30dPct: toFiniteNum(md.price_change_percentage_30d),
        change1yPct: toFiniteNum(md.price_change_percentage_1y),
        marketCapUsd: toFiniteNum(md.market_cap?.usd),
        fdvUsd: toFiniteNum(md.fully_diluted_valuation?.usd),
        marketCapRank: toFiniteNum(cg?.market_cap_rank ?? md.market_cap_rank),
        volume24hUsd: bnData.volume24hUsd ?? toFiniteNum(md.total_volume?.usd),
        circulatingSupply: toFiniteNum(md.circulating_supply),
        totalSupply: toFiniteNum(md.total_supply),
        maxSupply: toFiniteNum(md.max_supply),
        athUsd: toFiniteNum(md.ath?.usd),
        athChangePct: toFiniteNum(md.ath_change_percentage?.usd),
        athDate: md.ath_date?.usd || null,
        atlUsd: toFiniteNum(md.atl?.usd),
        atlDate: md.atl_date?.usd || null,
        high24h: bnData.high24h ?? toFiniteNum(md.high_24h?.usd),
        low24h: bnData.low24h ?? toFiniteNum(md.low_24h?.usd),
      },
      sentiment: {
        upPct: toFiniteNum(cg?.sentiment_votes_up_percentage),
        downPct: toFiniteNum(cg?.sentiment_votes_down_percentage),
        watchlistCount: toFiniteNum(cg?.watchlist_portfolio_users),
      },
      developer: {
        stars: toFiniteNum(dev.stars),
        forks: toFiniteNum(dev.forks),
        subscribers: toFiniteNum(dev.subscribers),
        commits4w: toFiniteNum(dev.commit_count_4_weeks),
      },
      technicalLevels: {
        high200d: bnData.high200d,
        low200d: bnData.low200d,
        ema50: bnData.ema50,
        ema200: bnData.ema200,
        fib1272: bnData.fib1272,
        fib1618: bnData.fib1618,
        atr14: bnData.atr14,
      },
      fetchedAt: Date.now(),
      cached: false,
    };

    COIN_INFO_CACHE.set(cacheKey, { at: Date.now(), data: payload });
    return payload;
  })().finally(() => {
    COIN_INFO_INFLIGHT.delete(cacheKey);
  });

  COIN_INFO_INFLIGHT.set(cacheKey, run);
  return run;
}

async function fetchGeminiCoinIntelligence(
  rawSymbol: string,
  coinName: string,
  currentPrice: number | null,
  bypass = false
) {
  const { cleanSym, baseAsset } = parseBaseAsset(rawSymbol || 'BTCUSDT');
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const cacheKey = cleanSym;
  if (!bypass) {
    const cached = GEMINI_INFO_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.at < GEMINI_INFO_TTL_MS) {
      return { ...cached.data, cached: true };
    }
  }

  const now = Date.now();
  if (now < GEMINI_INFO_COOLDOWN_UNTIL) {
    const waitSec = Math.ceil((GEMINI_INFO_COOLDOWN_UNTIL - now) / 1000);
    const err = new Error(`Rate-limit cooldown active. Wait ${waitSec}s before refreshing web intelligence.`);
    (err as Error & { retryAfterSec?: number }).retryAfterSec = waitSec;
    throw err;
  }

  const inflight = GEMINI_INFO_INFLIGHT.get(cacheKey);
  if (inflight) return inflight;

  const run = (async () => {
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const priceHint = currentPrice && currentPrice > 0 ? `Current Live Market Price: $${currentPrice}` : '';
    const prompt = `Use Google Search right now to research "${coinName} (${baseAsset})" (crypto ticker ${cleanSym}).
Find verified real-world details about:
1. Its core business model, protocol architecture, revenue/fee model, tokenomics utility, real-world/enterprise partnerships, and competitive moat.
2. Price targets and forecasts published by various real-world sources (institutional banks/asset managers like Standard Chartered, VanEck, Bernstein, Ark Invest, Grayscale, Bitwise; crypto analyst consensus surveys; on-chain/quant research platforms). Collect 5 to 8 distinct real source targets if available, clearly stating each source's name, category, target USD price, timeline/horizon, bias, and brief rationale.
3. Its ETF / institutional fund status (Spot ETF, Futures ETF, SEC filings, AUM/net flow trends).

${priceHint}

Return ONLY valid JSON (no markdown fences, no prose outside JSON):
{
  "businessSummary": "3-4 concise sentences explaining what the project does, its business/revenue model, and core ecosystem utility.",
  "revenueAndFeeModel": "1-2 sentences on how the protocol/network generates fees, burns/distributes value, or rewards stakers/validators.",
  "keyAdoptionHighlights": ["3-5 concrete ecosystem, institutional, or partnership facts found via Search"],
  "etfAndInstitutionalBrief": "2 sentences summarizing Spot/Futures ETF availability, AUM/inflow momentum, or pending SEC ETF applications.",
  "consensusBearPrice": 0,
  "consensusBasePrice": 0,
  "consensusBullPrice": 0,
  "targets": [
    {
      "source": "Exact firm, bank, research desk, or forecast platform name",
      "sourceType": "Institutional Desk | Analyst Consensus | Quant / AI Model | On-Chain Research | Market Technicals",
      "targetPrice": 0,
      "targetRange": "Optional range string e.g. $140,000 - $150,000",
      "horizon": "e.g. 2026 / 12 Months / End of Year / Near Term",
      "bias": "BULLISH | NEUTRAL | BEARISH",
      "confidence": "High | Medium | Speculative",
      "rationale": "1 concise sentence explaining the catalyst/thesis behind this target."
    }
  ],
  "riskFactors": ["2-4 key protocol, regulatory, unlock, or macro risks"]
}`;

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) throw new Error('Empty AI web intelligence response.');
      const parsed = extractJsonObj(text);

      const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const seenUris = new Set<string>();
      const groundingSources: { title: string; uri: string }[] = [];
      for (const ch of rawChunks) {
        const uri = typeof ch?.web?.uri === 'string' ? ch.web.uri.trim() : '';
        if (uri && (uri.startsWith('https://') || uri.startsWith('http://')) && !seenUris.has(uri)) {
          seenUris.add(uri);
          groundingSources.push({
            title: typeof ch?.web?.title === 'string' && ch.web.title.trim() ? ch.web.title.trim() : uri,
            uri,
          });
        }
      }
      const webSearchQueries = (response.candidates?.[0]?.groundingMetadata?.webSearchQueries || []).filter(
        (q): q is string => typeof q === 'string' && q.trim().length > 0
      );

      const payload = {
        ok: true as const,
        symbol: cleanSym,
        baseAsset,
        fetchedAt: Date.now(),
        cached: false,
        intelligence: parsed,
        groundingSources,
        webSearchQueries,
      };
      GEMINI_INFO_CACHE.set(cacheKey, { at: Date.now(), data: payload });
      return payload;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        GEMINI_INFO_COOLDOWN_UNTIL = Date.now() + 25_000;
        (err as Error & { retryAfterSec?: number }).retryAfterSec = 25;
      }
      throw err;
    }
  })().finally(() => {
    GEMINI_INFO_INFLIGHT.delete(cacheKey);
  });

  GEMINI_INFO_INFLIGHT.set(cacheKey, run);
  return run;
}

export function registerCryptoInfoRoutes(app: express.Express) {
  app.get('/api/crypto-etfs', async (req, res) => {
    const rawSym = typeof req.query.symbol === 'string' ? req.query.symbol : 'BTCUSDT';
    const bypass = req.query.refresh === '1';
    try {
      const data = await fetchCryptoEtfs(rawSym, bypass);
      res.setHeader('Cache-Control', bypass ? 'no-store' : 'private, max-age=60, stale-while-revalidate=120');
      res.json(data);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch live ETF rates & performance',
      });
    }
  });

  app.get('/api/crypto-coin-info', async (req, res) => {
    const rawSym = typeof req.query.symbol === 'string' ? req.query.symbol : 'BTCUSDT';
    const bypass = req.query.refresh === '1';
    try {
      const data = await fetchCoinInfoData(rawSym, bypass);
      res.setHeader('Cache-Control', bypass ? 'no-store' : 'private, max-age=120, stale-while-revalidate=300');
      res.json(data);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch live coin info',
      });
    }
  });

  app.post('/api/gemini/crypto-info', async (req, res) => {
    const rawSym = typeof req.body?.symbol === 'string' ? req.body.symbol : 'BTCUSDT';
    const coinName = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : rawSym;
    const currentPrice = toFiniteNum(req.body?.currentPrice);
    const force = Boolean(req.body?.force);

    try {
      const data = await fetchGeminiCoinIntelligence(rawSym, coinName, currentPrice, force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load web intelligence';
      const status = /GEMINI_API_KEY/i.test(msg)
        ? 503
        : /429|RESOURCE_EXHAUSTED|quota|cooldown/i.test(msg)
          ? 429
          : 502;
      const retryAfterSec = (err as Error & { retryAfterSec?: number })?.retryAfterSec;
      res.status(status).json({
        ok: false,
        error: msg,
        retryAfterSec: retryAfterSec || (status === 429 ? 25 : undefined),
      });
    }
  });
}
