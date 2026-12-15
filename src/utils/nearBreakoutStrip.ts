import { SymbolSource } from '../types';
import { TvTickerData, TickerMarketStatus } from '../services/tradingViewTicker';
import { isPreferredAlertSymbol, normalizeAlarmSymbol } from './alertDedupe';
import { evaluateIndiaPerspective } from './indiaMacroLens';

export interface PreferredCryptoMiniSpec {
  tvTicker: string;
  chartSym: string;
  code: string;
  name: string;
  category: 'crypto' | 'commodities';
  market: 'spot' | 'fut';
  threshold: number;
}

/**
 * Preferred crypto & tokenized-metal symbols already streaming via Binance !miniTicker@arr
 * that are not listed in TV_MONITORED_TICKERS (reused at zero extra network cost).
 */
export const PREFERRED_CRYPTO_MINI_SPECS: PreferredCryptoMiniSpec[] = [
  { tvTicker: 'BINANCE:ZECUSDT', chartSym: 'ZECUSDT', code: 'ZEC', name: 'Zcash', category: 'crypto', market: 'spot', threshold: 4.5 },
  { tvTicker: 'BYBIT:XAUTUSDT', chartSym: 'XAUTUSDT', code: 'XAUT', name: 'Tether Gold', category: 'commodities', market: 'fut', threshold: 1.5 },
  { tvTicker: 'BINANCE:PAXGUSDT', chartSym: 'PAXGUSDT', code: 'PAXG', name: 'PAX Gold', category: 'commodities', market: 'spot', threshold: 1.5 },
  { tvTicker: 'BINANCE:ADAUSDT', chartSym: 'ADAUSDT', code: 'ADA', name: 'Cardano', category: 'crypto', market: 'spot', threshold: 4.5 },
  { tvTicker: 'BINANCE:TRXUSDT', chartSym: 'TRXUSDT', code: 'TRX', name: 'TRON', category: 'crypto', market: 'spot', threshold: 3.8 },
  { tvTicker: 'BINANCE:AVAXUSDT', chartSym: 'AVAXUSDT', code: 'AVAX', name: 'Avalanche', category: 'crypto', market: 'spot', threshold: 4.5 },
  { tvTicker: 'BINANCE:TONUSDT', chartSym: 'TONUSDT', code: 'TON', name: 'Toncoin', category: 'crypto', market: 'spot', threshold: 4.5 },
  { tvTicker: 'BINANCE:LINKUSDT', chartSym: 'LINKUSDT', code: 'LINK', name: 'Chainlink', category: 'crypto', market: 'spot', threshold: 4.5 },
  { tvTicker: 'BINANCE:SUIUSDT', chartSym: 'SUIUSDT', code: 'SUI', name: 'Sui', category: 'crypto', market: 'spot', threshold: 5.0 },
  { tvTicker: 'BINANCE:LTCUSDT', chartSym: 'LTCUSDT', code: 'LTC', name: 'Litecoin', category: 'crypto', market: 'spot', threshold: 4.0 },
  { tvTicker: 'BINANCE:BCHUSDT', chartSym: 'BCHUSDT', code: 'BCH', name: 'Bitcoin Cash', category: 'crypto', market: 'spot', threshold: 4.0 },
  { tvTicker: 'BINANCE:DOTUSDT', chartSym: 'DOTUSDT', code: 'DOT', name: 'Polkadot', category: 'crypto', market: 'spot', threshold: 4.5 },
  { tvTicker: 'BINANCE:SHIBUSDT', chartSym: 'SHIBUSDT', code: 'SHIB', name: 'Shiba Inu', category: 'crypto', market: 'spot', threshold: 5.5 },
];

export type NearBreakDirection = 'UP' | 'DN';

export interface NearBreakoutStripItem {
  id: string;
  canonSym: string;
  tvTicker: string;
  code: string;
  name: string;
  category: TvTickerData['category'];
  chartSym: string;
  chartSrc: SymbolSource;
  price: number;
  high: number;
  low: number;
  chgPct: number;
  direction: NearBreakDirection;
  isBreakingNow: boolean;
  breakLevel: number;
  levelSource: 'DAY' | '52W';
  distToBreakPct: number;
  expectedTarget: number;
  targetPctFromPrice: number;
  sentiment: 'positive' | 'negative' | 'neutral';
  indiaNote?: string;
  priorityScore: number;
}

const CORE_PRIORITY_CODES = new Set([
  'BTC',
  'ETH',
  'SOL',
  'ZEC',
  'XAUT',
  'GOLD',
  'SILVER',
  'CRUDE',
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
  'DXY',
  'USDINR',
]);

function evaluateNearBreakoutCandidate(
  item: TvTickerData,
  indiaLens: boolean
): NearBreakoutStripItem | null {
  const rawKey = item.chartSym || item.code;
  if (!isPreferredAlertSymbol(rawKey)) return null;

  const price = item.price;
  let high = item.high;
  let low = item.low;
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(high) || !Number.isFinite(low)) {
    return null;
  }

  if (high <= low) {
    high = price * 1.01;
    low = price * 0.99;
  }

  const range = high - low;
  const rangePct = (range / price) * 100;
  const minRangePct =
    item.category === 'forex' ? 0.14 : item.category === 'crypto' ? 0.45 : 0.22;
  
  const isMajorMove = Math.abs(item.chgPct) >= 1.2; // e.g. major fall or up (like US market drop 2% in night)

  if (rangePct < minRangePct && !isMajorMove && item.status !== 'BO_UP' && item.status !== 'BO_DN' && item.status !== 'NEAR_UP' && item.status !== 'NEAR_DN') {
    return null;
  }

  const threshold = item.threshold ?? (item.category === 'forex' ? 0.45 : item.category === 'crypto' ? 4.0 : 1.5);
  const nearLimitPct = Math.max(0.28, Math.min(1.25, threshold * 0.48));
  const posInRange = (price - low) / range; // 0 = at low, 1 = at high

  const distToDayHiPct = Math.max(0, ((high - price) / price) * 100);
  const distToDayLoPct = Math.max(0, ((price - low) / price) * 100);

  const has52Hi = Boolean(item.hi52 && item.hi52 > 0 && price <= item.hi52);
  const distTo52HiPct = has52Hi ? ((item.hi52! - price) / price) * 100 : Infinity;

  const has52Lo = Boolean(item.lo52 && item.lo52 > 0 && price >= item.lo52);
  const distTo52LoPct = has52Lo ? ((price - item.lo52!) / price) * 100 : Infinity;

  const nearDayUp =
    (item.status === 'NEAR_UP' ||
      (posInRange >= 0.78 && distToDayHiPct <= nearLimitPct) ||
      (item.status === 'BO_UP' && posInRange >= 0.85 && distToDayHiPct <= 0.45) ||
      (isMajorMove && item.chgPct > 0)) &&
    posInRange >= 0.3;

  const nearDayDn =
    (item.status === 'NEAR_DN' ||
      (posInRange <= 0.22 && distToDayLoPct <= nearLimitPct) ||
      (item.status === 'BO_DN' && posInRange <= 0.15 && distToDayLoPct <= 0.45) ||
      (isMajorMove && item.chgPct < 0)) &&
    posInRange < 0.7;

  const near52Up = distTo52HiPct <= 0.9;
  const near52Dn = distTo52LoPct <= 0.9;

  let direction: NearBreakDirection | null = null;
  let breakLevel = 0;
  let levelSource: 'DAY' | '52W' = 'DAY';
  let distToBreakPct = 0;

  if (near52Up && (!near52Dn || distTo52HiPct <= distTo52LoPct)) {
    direction = 'UP';
    breakLevel = item.hi52!;
    levelSource = '52W';
    distToBreakPct = distTo52HiPct;
  } else if (near52Dn) {
    direction = 'DN';
    breakLevel = item.lo52!;
    levelSource = '52W';
    distToBreakPct = distTo52LoPct;
  } else if (nearDayUp) {
    direction = 'UP';
    breakLevel = high;
    levelSource = 'DAY';
    distToBreakPct = distToDayHiPct;
  } else if (nearDayDn) {
    direction = 'DN';
    breakLevel = low;
    levelSource = 'DAY';
    distToBreakPct = distToDayLoPct;
  }

  if (!direction || breakLevel <= 0) {
    if (isMajorMove) {
      direction = item.chgPct >= 0 ? 'UP' : 'DN';
      breakLevel = direction === 'UP' ? high : low;
      levelSource = 'DAY';
      distToBreakPct = Math.max(0.1, 1.0 - Math.abs(item.chgPct) * 0.2);
    } else {
      return null;
    }
  }

  const isBreakingNow =
    (direction === 'UP' && (item.status === 'BO_UP' || (isMajorMove && item.chgPct >= 1.5))) ||
    (direction === 'DN' && (item.status === 'BO_DN' || (isMajorMove && item.chgPct <= -1.5))) ||
    distToBreakPct <= 0.05;

  const rawMeasuredMove = range * (levelSource === '52W' ? 0.85 : 0.618);
  const minMove = price * Math.max(0.0035, Math.min(0.012, threshold * 0.004));
  const maxMove = price * Math.max(0.018, Math.min(0.09, threshold * 0.022));
  const move = Math.max(minMove, Math.min(maxMove, rawMeasuredMove));

  const expectedTarget =
    direction === 'UP' ? breakLevel + move : Math.max(price * 0.1, breakLevel - move);
  const targetPctFromPrice = ((expectedTarget - price) / price) * 100;

  const persp = evaluateIndiaPerspective(rawKey, direction === 'UP' ? 1 : -1, indiaLens);
  const canonSym = normalizeAlarmSymbol(rawKey) || item.code.toUpperCase();
  const coreBoost = CORE_PRIORITY_CODES.has(canonSym) ? 1.2 : 0;
  const fiftyTwoBoost = levelSource === '52W' ? 0.8 : 0;
  const majorBoost = isMajorMove ? 1.5 : 0;
  const priorityScore = Math.max(0, 5 - distToBreakPct * 3) + coreBoost + fiftyTwoBoost + majorBoost;

  return {
    id: item.tvTicker,
    canonSym,
    tvTicker: item.tvTicker,
    code: item.code,
    name: item.name,
    category: item.category,
    chartSym: item.chartSym,
    chartSrc: item.chartSrc,
    price,
    high,
    low,
    chgPct: item.chgPct,
    direction,
    isBreakingNow,
    breakLevel,
    levelSource,
    distToBreakPct,
    expectedTarget,
    targetPctFromPrice,
    sentiment: persp.sentiment,
    indiaNote: persp.isInvertedForIndia ? persp.impactTag : undefined,
    priorityScore,
  };
}

/**
 * Builds the curated, deduplicated list of user-preferred open-market and offline/closed-market
 * major fall/up or near-breakout/breakdown symbols along with expected targets.
 */
export function buildPreferredNearBreakouts(params: {
  tickerMap: Record<string, TvTickerData>;
  extraCryptoMap: Record<string, TvTickerData>;
  marketStatusByTicker: Record<string, TickerMarketStatus>;
  indiaLens: boolean;
}): NearBreakoutStripItem[] {
  const { tickerMap, extraCryptoMap, indiaLens } = params;
  const byCanon = new Map<string, NearBreakoutStripItem>();

  const consider = (item: TvTickerData) => {
    const evaluated = evaluateNearBreakoutCandidate(item, indiaLens);
    if (!evaluated) return;

    const existing = byCanon.get(evaluated.canonSym);
    if (!existing || evaluated.priorityScore > existing.priorityScore) {
      byCanon.set(evaluated.canonSym, evaluated);
    }
  };

  Object.values(tickerMap).forEach((item) => consider(item));
  Object.values(extraCryptoMap).forEach((item) => consider(item));

  return [...byCanon.values()].sort((a, b) => b.priorityScore - a.priorityScore);
}
