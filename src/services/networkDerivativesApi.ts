import { Candle } from '../types';
import {
  binanceRest,
  fetchBinanceFuturesPulse,
  fetchCryptoFearGreed,
  fetchFastestBinanceKlines,
  FearGreedIndexData,
  FuturesOiPoint,
} from './marketApi';

export interface CollectiveFuturesCoinSnapshot {
  symbol: string;
  baseAsset: string;
  markPrice: number;
  indexPrice: number;
  basisPct: number;
  fundingRate: number; // raw 8h decimal
  annualizedFundingPct: number;
  nextFundingTime: number;
  priceChange24hPct: number;
  high24h: number;
  low24h: number;
  quoteVolume24h: number;
  openInterestUsd: number;
  openInterestQty: number;
  oiChange1hPct: number | null;
  oiChange4hPct: number | null;
  oiChange24hPct: number | null;
  globalLongPct: number | null;
  globalShortPct: number | null;
  globalLsRatio: number | null;
  topTraderLongPct: number | null;
  topTraderLsRatio: number | null;
  takerBuySellRatio: number | null;
  takerBuyVolUsd: number | null;
  takerSellVolUsd: number | null;
  oiHistory: FuturesOiPoint[];
}

export interface DetailedDerivativesSnapshot {
  symbol: string;
  markPrice: number;
  indexPrice: number;
  basisPct: number;
  fundingRate: number;
  annualizedFundingPct: number;
  nextFundingTime: number;
  openInterestUsd: number;
  openInterestQty: number;
  oiChange1hPct: number | null;
  oiChange4hPct: number | null;
  oiChange24hPct: number | null;
  oiHistory: { timestamp: number; oiQty: number; oiUsd: number }[];
  globalLsSeries: { timestamp: number; longPct: number; shortPct: number; ratio: number }[];
  topPosLsSeries: { timestamp: number; longPct: number; shortPct: number; ratio: number }[];
  topAccLsSeries: { timestamp: number; longPct: number; shortPct: number; ratio: number }[];
  takerSeries: { timestamp: number; buySellRatio: number; buyVol: number; sellVol: number }[];
  orderBookBids: { price: number; qty: number; usd: number }[];
  orderBookAsks: { price: number; qty: number; usd: number }[];
  fetchedAt: number;
}

export interface GlobalCryptoNetworkMacro {
  fearGreed: FearGreedIndexData | null;
  totalStablecoinMcapUsd: number | null;
  stablecoinChange24hPct: number | null;
  totalDefiTvlUsd: number | null;
  btcDominanceApproxPct: number | null;
  fetchedAt: number;
}

const CACHE = new Map<string, { at: number; val: unknown }>();
const IN_FLIGHT = new Map<string, Promise<unknown>>();

function getCached<T>(key: string, ttlMs: number): T | undefined {
  const hit = CACHE.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > ttlMs) {
    CACHE.delete(key);
    return undefined;
  }
  return hit.val as T;
}

function setCached(key: string, val: unknown) {
  CACHE.set(key, { at: Date.now(), val });
}

function coalesce<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const cur = IN_FLIGHT.get(key) as Promise<T> | undefined;
  if (cur) return cur;
  const p = fn().finally(() => {
    if (IN_FLIGHT.get(key) === p) IN_FLIGHT.delete(key);
  });
  IN_FLIGHT.set(key, p);
  return p;
}

const FAPI = 'https://fapi.binance.com';
const BYBIT_API = 'https://api.bybit.com/v5/market';

export const PRIME_FOCUS_COINS = [
  'BTCUSDT',
  'SOLUSDT',
  'XAUTUSDT',
  'CLUSDT',
  'ETHUSDT',
  'ZECUSDT',
] as const;

export const NETWORK_DEFAULT_COINS = [
  'BTCUSDT',
  'SOLUSDT',
  'XAUTUSDT',
  'CLUSDT',
  'ETHUSDT',
  'ZECUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'SUIUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'ADAUSDT',
  'LTCUSDT',
  'PAXGUSDT',
  'XAUUSDT',
];

interface RawPremiumItem {
  symbol?: string;
  markPrice?: string;
  indexPrice?: string;
  lastFundingRate?: string;
  nextFundingTime?: number;
}

interface RawTicker24Item {
  symbol?: string;
  priceChangePercent?: string;
  lastPrice?: string;
  highPrice?: string;
  lowPrice?: string;
  quoteVolume?: string;
}

export async function fetchAllFuturesMarketTickers(force = false): Promise<{
  premiumBySym: Map<string, RawPremiumItem>;
  tickerBySym: Map<string, RawTicker24Item>;
  topUsdtSymbols: string[];
}> {
  const key = 'all-fapi-tickers';
  if (!force) {
    const cached = getCached<{
      premiumBySym: Map<string, RawPremiumItem>;
      tickerBySym: Map<string, RawTicker24Item>;
      topUsdtSymbols: string[];
    }>(key, 15000);
    if (cached) return cached;
  }

  return coalesce(`${key}:${force ? '1' : '0'}`, async () => {
    const [premRaw, tickRaw] = await Promise.all([
      binanceRest<RawPremiumItem[]>('fut', '/premiumIndex'),
      binanceRest<RawTicker24Item[]>('fut', '/ticker/24hr'),
    ]);

    const premiumBySym = new Map<string, RawPremiumItem>();
    for (const row of Array.isArray(premRaw) ? premRaw : []) {
      if (row.symbol) premiumBySym.set(row.symbol, row);
    }

    const tickerBySym = new Map<string, RawTicker24Item>();
    const usdtRows: { sym: string; qv: number }[] = [];
    for (const row of Array.isArray(tickRaw) ? tickRaw : []) {
      if (!row.symbol) continue;
      tickerBySym.set(row.symbol, row);
      if (row.symbol.endsWith('USDT') && !row.symbol.includes('_')) {
        usdtRows.push({ sym: row.symbol, qv: Number(row.quoteVolume) || 0 });
      }
    }
    usdtRows.sort((a, b) => b.qv - a.qv);

    const out = {
      premiumBySym,
      tickerBySym,
      topUsdtSymbols: usdtRows.map((x) => x.sym),
    };
    setCached(key, out);
    return out;
  });
}

interface BybitTickerItem {
  symbol?: string;
  lastPrice?: string;
  markPrice?: string;
  indexPrice?: string;
  fundingRate?: string;
  nextFundingTime?: string;
  price24hPcnt?: string;
  highPrice24h?: string;
  lowPrice24h?: string;
  turnover24h?: string;
  openInterest?: string;
  openInterestValue?: string;
}

async function fetchBybitCoinNetworkSnapshot(symbol: string): Promise<CollectiveFuturesCoinSnapshot | null> {
  try {
    const [tickRes, oiRes] = await Promise.allSettled([
      fetch(`${BYBIT_API}/tickers?category=linear&symbol=${encodeURIComponent(symbol)}`).then((r) =>
        r.ok ? r.json() : null
      ),
      fetch(
        `${BYBIT_API}/open-interest?category=linear&symbol=${encodeURIComponent(symbol)}&intervalTime=1h&limit=25`
      ).then((r) => (r.ok ? r.json() : null)),
    ]);

    const tickRow =
      tickRes.status === 'fulfilled'
        ? (tickRes.value?.result?.list?.[0] as BybitTickerItem | undefined)
        : undefined;
    if (!tickRow) return null;

    const markPrice = Number(tickRow.markPrice) || Number(tickRow.lastPrice) || 0;
    if (!(markPrice > 0)) return null;
    const indexPrice = Number(tickRow.indexPrice) || markPrice;
    const fundingRate = Number(tickRow.fundingRate) || 0;
    const basisPct = indexPrice > 0 ? ((markPrice - indexPrice) / indexPrice) * 100 : 0;

    const rawOiList =
      oiRes.status === 'fulfilled' && Array.isArray(oiRes.value?.result?.list)
        ? (oiRes.value.result.list as { timestamp?: string; openInterest?: string }[])
        : [];
    const oiHistory: FuturesOiPoint[] = rawOiList
      .map((x) => {
        const ts = Number(x.timestamp) || 0;
        const qty = Number(x.openInterest) || 0;
        return { timestamp: ts, oiQty: qty, oiUsd: qty * markPrice };
      })
      .filter((x) => x.timestamp > 0 && x.oiUsd > 0)
      .sort((a, b) => a.timestamp - b.timestamp);

    const openInterestQty = Number(tickRow.openInterest) || oiHistory[oiHistory.length - 1]?.oiQty || 0;
    const openInterestUsd =
      Number(tickRow.openInterestValue) ||
      (openInterestQty > 0 ? openInterestQty * markPrice : oiHistory[oiHistory.length - 1]?.oiUsd || 0);

    const prev1 = oiHistory.length >= 2 ? oiHistory[oiHistory.length - 2].oiUsd : null;
    const prev4 = oiHistory.length >= 5 ? oiHistory[oiHistory.length - 5].oiUsd : null;
    const prev24 = oiHistory.length >= 12 ? oiHistory[0].oiUsd : null;
    const refOi = oiHistory[oiHistory.length - 1]?.oiUsd || openInterestUsd;

    return {
      symbol,
      baseAsset: symbol.replace(/USDT$/, ''),
      markPrice,
      indexPrice,
      basisPct,
      fundingRate,
      annualizedFundingPct: fundingRate * 3 * 365 * 100,
      nextFundingTime: Number(tickRow.nextFundingTime) || Date.now() + 3600000,
      priceChange24hPct: (Number(tickRow.price24hPcnt) || 0) * 100,
      high24h: Number(tickRow.highPrice24h) || markPrice,
      low24h: Number(tickRow.lowPrice24h) || markPrice,
      quoteVolume24h: Number(tickRow.turnover24h) || 0,
      openInterestUsd,
      openInterestQty,
      oiChange1hPct: prev1 && prev1 > 0 && refOi > 0 ? ((refOi - prev1) / prev1) * 100 : null,
      oiChange4hPct: prev4 && prev4 > 0 && refOi > 0 ? ((refOi - prev4) / prev4) * 100 : null,
      oiChange24hPct: prev24 && prev24 > 0 && refOi > 0 ? ((refOi - prev24) / prev24) * 100 : null,
      globalLongPct: null,
      globalShortPct: null,
      globalLsRatio: null,
      topTraderLongPct: null,
      topTraderLsRatio: null,
      takerBuySellRatio: null,
      takerBuyVolUsd: null,
      takerSellVolUsd: null,
      oiHistory,
    };
  } catch {
    return null;
  }
}

async function fetchPerCoinNetworkSnapshot(
  symbol: string,
  prem?: RawPremiumItem,
  tick?: RawTicker24Item,
  force = false
): Promise<CollectiveFuturesCoinSnapshot | null> {
  const pulse = await fetchBinanceFuturesPulse(symbol, force).catch(() => null);
  if (!pulse && !prem) {
    // Fallback to Bybit Linear Perp for assets like XAUTUSDT that trade USD-M perps on Bybit
    const bybitSnap = await fetchBybitCoinNetworkSnapshot(symbol);
    if (bybitSnap) return bybitSnap;
  }

  const [hist24Res, takerRes] = await Promise.allSettled([
    fetch(`${FAPI}/futures/data/openInterestHist?symbol=${encodeURIComponent(symbol)}&period=1h&limit=25`).then((r) =>
      r.ok ? r.json() : []
    ),
    fetch(`${FAPI}/futures/data/takerlongshortRatio?symbol=${encodeURIComponent(symbol)}&period=1h&limit=4`).then((r) =>
      r.ok ? r.json() : []
    ),
  ]);

  const markPrice = pulse?.markPrice || Number(prem?.markPrice) || Number(tick?.lastPrice) || 0;
  if (!(markPrice > 0)) {
    const bybitSnap = await fetchBybitCoinNetworkSnapshot(symbol);
    if (bybitSnap) return bybitSnap;
    return null;
  }

  const indexPrice = pulse?.indexPrice || Number(prem?.indexPrice) || markPrice;
  const fundingRate = pulse?.fundingRate ?? (Number(prem?.lastFundingRate) || 0);
  const basisPct = indexPrice > 0 ? ((markPrice - indexPrice) / indexPrice) * 100 : 0;

  let oiHistory: FuturesOiPoint[] = pulse?.oiHistory || [];
  if (hist24Res.status === 'fulfilled' && Array.isArray(hist24Res.value) && hist24Res.value.length) {
    oiHistory = (hist24Res.value as { timestamp?: number; sumOpenInterest?: string; sumOpenInterestValue?: string }[])
      .map((x) => ({
        timestamp: Number(x.timestamp) || 0,
        oiQty: Number(x.sumOpenInterest) || 0,
        oiUsd: Number(x.sumOpenInterestValue) || 0,
      }))
      .filter((x) => x.timestamp > 0 && x.oiUsd > 0)
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  const latestOi = oiHistory[oiHistory.length - 1]?.oiUsd || pulse?.openInterestUsd || 0;
  const firstOi24h = oiHistory.length >= 12 ? oiHistory[0].oiUsd : null;
  const oiChange24hPct =
    firstOi24h && firstOi24h > 0 && latestOi > 0 ? ((latestOi - firstOi24h) / firstOi24h) * 100 : null;

  let takerBuySellRatio: number | null = null;
  let takerBuyVolUsd: number | null = null;
  let takerSellVolUsd: number | null = null;
  if (takerRes.status === 'fulfilled' && Array.isArray(takerRes.value) && takerRes.value.length) {
    const last = takerRes.value[takerRes.value.length - 1] as {
      buySellRatio?: string;
      buyVol?: string;
      sellVol?: string;
    };
    const ratio = Number(last.buySellRatio);
    const bv = Number(last.buyVol);
    const sv = Number(last.sellVol);
    if (Number.isFinite(ratio)) takerBuySellRatio = ratio;
    if (Number.isFinite(bv)) takerBuyVolUsd = bv * markPrice;
    if (Number.isFinite(sv)) takerSellVolUsd = sv * markPrice;
  }

  return {
    symbol,
    baseAsset: symbol.replace(/USDT$/, ''),
    markPrice,
    indexPrice,
    basisPct,
    fundingRate,
    annualizedFundingPct: fundingRate * 3 * 365 * 100,
    nextFundingTime: pulse?.nextFundingTime || Number(prem?.nextFundingTime) || Date.now() + 3600000,
    priceChange24hPct: Number(tick?.priceChangePercent) || 0,
    high24h: Number(tick?.highPrice) || markPrice,
    low24h: Number(tick?.lowPrice) || markPrice,
    quoteVolume24h: Number(tick?.quoteVolume) || 0,
    openInterestUsd: pulse?.openInterestUsd || latestOi,
    openInterestQty: pulse?.openInterestQty || 0,
    oiChange1hPct: pulse?.oiChange1hPct ?? null,
    oiChange4hPct: pulse?.oiChange4hPct ?? null,
    oiChange24hPct,
    globalLongPct: pulse?.globalLongPct ?? null,
    globalShortPct: pulse?.globalShortPct ?? null,
    globalLsRatio: pulse?.globalLsRatio ?? null,
    topTraderLongPct: pulse?.topTraderLongPct ?? null,
    topTraderLsRatio: pulse?.topTraderLsRatio ?? null,
    takerBuySellRatio,
    takerBuyVolUsd,
    takerSellVolUsd,
    oiHistory,
  };
}

export async function fetchCollectiveFuturesUniverse(
  symbols: string[],
  force = false
): Promise<{
  coins: CollectiveFuturesCoinSnapshot[];
  allUsdtPerps: string[];
}> {
  const uniq = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  const cacheKey = `universe:${uniq.join(',')}`;
  if (!force) {
    const cached = getCached<{ coins: CollectiveFuturesCoinSnapshot[]; allUsdtPerps: string[] }>(
      cacheKey,
      25000
    );
    if (cached) return cached;
  }

  return coalesce(`${cacheKey}:${force ? '1' : '0'}`, async () => {
    const { premiumBySym, tickerBySym, topUsdtSymbols } = await fetchAllFuturesMarketTickers(force);

    // Process in chunks of 5 to keep browser requests smooth and rate-limit friendly
    const results: CollectiveFuturesCoinSnapshot[] = [];
    for (let i = 0; i < uniq.length; i += 5) {
      const chunk = uniq.slice(i, i + 5);
      const settled = await Promise.allSettled(
        chunk.map((sym) =>
          fetchPerCoinNetworkSnapshot(sym, premiumBySym.get(sym), tickerBySym.get(sym), force)
        )
      );
      for (const s of settled) {
        if (s.status === 'fulfilled' && s.value) results.push(s.value);
      }
    }

    results.sort((a, b) => b.openInterestUsd - a.openInterestUsd);
    const out = { coins: results, allUsdtPerps: topUsdtSymbols };
    setCached(cacheKey, out);
    return out;
  });
}

export async function fetchDetailedDerivativesSnapshot(
  rawSym: string,
  force = false
): Promise<DetailedDerivativesSnapshot> {
  const symbol = rawSym.trim().toUpperCase() || 'BTCUSDT';
  const cacheKey = `detail:${symbol}`;
  if (!force) {
    const cached = getCached<DetailedDerivativesSnapshot>(cacheKey, 15000);
    if (cached) return cached;
  }

  return coalesce(`${cacheKey}:${force ? '1' : '0'}`, async () => {
    const [premRes, oiRes, oiHistRes, globalLsRes, topPosRes, topAccRes, takerRes, depthRes] =
      await Promise.allSettled([
        fetch(`${FAPI}/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`).then((r) =>
          r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))
        ),
        fetch(`${FAPI}/fapi/v1/openInterest?symbol=${encodeURIComponent(symbol)}`).then((r) =>
          r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))
        ),
        fetch(
          `${FAPI}/futures/data/openInterestHist?symbol=${encodeURIComponent(symbol)}&period=1h&limit=25`
        ).then((r) => (r.ok ? r.json() : [])),
        fetch(
          `${FAPI}/futures/data/globalLongShortAccountRatio?symbol=${encodeURIComponent(symbol)}&period=1h&limit=12`
        ).then((r) => (r.ok ? r.json() : [])),
        fetch(
          `${FAPI}/futures/data/topLongShortPositionRatio?symbol=${encodeURIComponent(symbol)}&period=1h&limit=12`
        ).then((r) => (r.ok ? r.json() : [])),
        fetch(
          `${FAPI}/futures/data/topLongShortAccountRatio?symbol=${encodeURIComponent(symbol)}&period=1h&limit=12`
        ).then((r) => (r.ok ? r.json() : [])),
        fetch(
          `${FAPI}/futures/data/takerlongshortRatio?symbol=${encodeURIComponent(symbol)}&period=1h&limit=12`
        ).then((r) => (r.ok ? r.json() : [])),
        fetch(`${FAPI}/fapi/v1/depth?symbol=${encodeURIComponent(symbol)}&limit=100`).then((r) =>
          r.ok ? r.json() : null
        ),
      ]);

    const prem = premRes.status === 'fulfilled' ? (premRes.value as RawPremiumItem) : null;
    const markPrice = Number(prem?.markPrice) || 0;

    // If contract isn't active on Binance USD-M (e.g. XAUTUSDT), fallback cleanly to Bybit Linear Perp
    if (!(markPrice > 0)) {
      const [bbTickRes, bbOiRes, bbDepthRes, bbLsRes] = await Promise.allSettled([
        fetch(`${BYBIT_API}/tickers?category=linear&symbol=${encodeURIComponent(symbol)}`).then((r) =>
          r.ok ? r.json() : null
        ),
        fetch(
          `${BYBIT_API}/open-interest?category=linear&symbol=${encodeURIComponent(symbol)}&intervalTime=1h&limit=25`
        ).then((r) => (r.ok ? r.json() : null)),
        fetch(`${BYBIT_API}/orderbook?category=linear&symbol=${encodeURIComponent(symbol)}&limit=50`).then((r) =>
          r.ok ? r.json() : null
        ),
        fetch(
          `${BYBIT_API}/account-ratio?category=linear&symbol=${encodeURIComponent(symbol)}&period=1h&limit=12`
        ).then((r) => (r.ok ? r.json() : null)),
      ]);

      const bbRow =
        bbTickRes.status === 'fulfilled'
          ? (bbTickRes.value?.result?.list?.[0] as BybitTickerItem | undefined)
          : undefined;
      const bbMark = Number(bbRow?.markPrice) || Number(bbRow?.lastPrice) || 0;
      if (bbMark > 0 && bbRow) {
        const bbIndex = Number(bbRow.indexPrice) || bbMark;
        const bbFunding = Number(bbRow.fundingRate) || 0;
        const rawOi =
          bbOiRes.status === 'fulfilled' && Array.isArray(bbOiRes.value?.result?.list)
            ? (bbOiRes.value.result.list as { timestamp?: string; openInterest?: string }[])
            : [];
        const bbOiHistory = rawOi
          .map((x) => {
            const ts = Number(x.timestamp) || 0;
            const qty = Number(x.openInterest) || 0;
            return { timestamp: ts, oiQty: qty, oiUsd: qty * bbMark };
          })
          .filter((x) => x.timestamp > 0 && x.oiUsd > 0)
          .sort((a, b) => a.timestamp - b.timestamp);

        const bbOiQty = Number(bbRow.openInterest) || bbOiHistory[bbOiHistory.length - 1]?.oiQty || 0;
        const bbOiUsd =
          Number(bbRow.openInterestValue) ||
          (bbOiQty > 0 ? bbOiQty * bbMark : bbOiHistory[bbOiHistory.length - 1]?.oiUsd || 0);
        const p1 = bbOiHistory.length >= 2 ? bbOiHistory[bbOiHistory.length - 2].oiUsd : null;
        const p4 = bbOiHistory.length >= 5 ? bbOiHistory[bbOiHistory.length - 5].oiUsd : null;
        const p24 = bbOiHistory.length >= 12 ? bbOiHistory[0].oiUsd : null;
        const rOi = bbOiHistory[bbOiHistory.length - 1]?.oiUsd || bbOiUsd;

        const rawLs =
          bbLsRes.status === 'fulfilled' && Array.isArray(bbLsRes.value?.result?.list)
            ? (bbLsRes.value.result.list as { timestamp?: string; buyRatio?: string; sellRatio?: string }[])
            : [];
        const bbGlobalLs = rawLs
          .map((x) => {
            const b = Number(x.buyRatio) || 0.5;
            const s = Number(x.sellRatio) || 0.5;
            return {
              timestamp: Number(x.timestamp) || 0,
              longPct: b * 100,
              shortPct: s * 100,
              ratio: s > 0 ? b / s : 1,
            };
          })
          .filter((x) => x.timestamp > 0)
          .sort((a, b) => a.timestamp - b.timestamp);

        const rawOb = bbDepthRes.status === 'fulfilled' ? bbDepthRes.value?.result : null;
        const bbBids = (Array.isArray(rawOb?.b) ? rawOb.b : [])
          .map(([p, q]: [string, string]) => {
            const price = Number(p) || 0;
            const qty = Number(q) || 0;
            return { price, qty, usd: price * qty };
          })
          .filter((x: { price: number; qty: number }) => x.price > 0 && x.qty > 0);
        const bbAsks = (Array.isArray(rawOb?.a) ? rawOb.a : [])
          .map(([p, q]: [string, string]) => {
            const price = Number(p) || 0;
            const qty = Number(q) || 0;
            return { price, qty, usd: price * qty };
          })
          .filter((x: { price: number; qty: number }) => x.price > 0 && x.qty > 0);

        const bbOut: DetailedDerivativesSnapshot = {
          symbol,
          markPrice: bbMark,
          indexPrice: bbIndex,
          basisPct: bbIndex > 0 ? ((bbMark - bbIndex) / bbIndex) * 100 : 0,
          fundingRate: bbFunding,
          annualizedFundingPct: bbFunding * 3 * 365 * 100,
          nextFundingTime: Number(bbRow.nextFundingTime) || Date.now() + 3600000,
          openInterestUsd: bbOiUsd,
          openInterestQty: bbOiQty,
          oiChange1hPct: p1 && p1 > 0 && rOi > 0 ? ((rOi - p1) / p1) * 100 : null,
          oiChange4hPct: p4 && p4 > 0 && rOi > 0 ? ((rOi - p4) / p4) * 100 : null,
          oiChange24hPct: p24 && p24 > 0 && rOi > 0 ? ((rOi - p24) / p24) * 100 : null,
          oiHistory: bbOiHistory,
          globalLsSeries: bbGlobalLs,
          topPosLsSeries: [],
          topAccLsSeries: [],
          takerSeries: [],
          orderBookBids: bbBids,
          orderBookAsks: bbAsks,
          fetchedAt: Date.now(),
        };
        setCached(cacheKey, bbOut);
        return bbOut;
      }
    }

    const indexPrice = Number(prem?.indexPrice) || markPrice;
    const fundingRate = Number(prem?.lastFundingRate) || 0;
    const basisPct = indexPrice > 0 ? ((markPrice - indexPrice) / indexPrice) * 100 : 0;

    const oiQty =
      oiRes.status === 'fulfilled' && oiRes.value?.openInterest != null
        ? Number(oiRes.value.openInterest) || 0
        : 0;

    const oiHistory = (
      oiHistRes.status === 'fulfilled' && Array.isArray(oiHistRes.value) ? oiHistRes.value : []
    )
      .map((r: { timestamp?: number; sumOpenInterest?: string; sumOpenInterestValue?: string }) => ({
        timestamp: Number(r.timestamp) || 0,
        oiQty: Number(r.sumOpenInterest) || 0,
        oiUsd: Number(r.sumOpenInterestValue) || 0,
      }))
      .filter((x: { timestamp: number; oiUsd: number }) => x.timestamp > 0 && x.oiUsd > 0)
      .sort((a: { timestamp: number }, b: { timestamp: number }) => a.timestamp - b.timestamp);

    const openInterestUsd =
      oiQty > 0 && markPrice > 0 ? oiQty * markPrice : oiHistory[oiHistory.length - 1]?.oiUsd || 0;

    const prev1 = oiHistory.length >= 2 ? oiHistory[oiHistory.length - 2].oiUsd : null;
    const prev4 = oiHistory.length >= 5 ? oiHistory[oiHistory.length - 5].oiUsd : null;
    const prev24 = oiHistory.length >= 12 ? oiHistory[0].oiUsd : null;
    const refOi = oiHistory[oiHistory.length - 1]?.oiUsd || openInterestUsd;

    const parseLs = (raw: unknown) =>
      (Array.isArray(raw) ? raw : [])
        .map((x: { timestamp?: number; longAccount?: string; shortAccount?: string; longShortRatio?: string }) => ({
          timestamp: Number(x.timestamp) || 0,
          longPct: (Number(x.longAccount) || 0) * 100,
          shortPct: (Number(x.shortAccount) || 0) * 100,
          ratio: Number(x.longShortRatio) || 1,
        }))
        .filter((x) => x.timestamp > 0)
        .sort((a, b) => a.timestamp - b.timestamp);

    const takerSeries = (
      takerRes.status === 'fulfilled' && Array.isArray(takerRes.value) ? takerRes.value : []
    )
      .map((x: { timestamp?: number; buySellRatio?: string; buyVol?: string; sellVol?: string }) => ({
        timestamp: Number(x.timestamp) || 0,
        buySellRatio: Number(x.buySellRatio) || 1,
        buyVol: Number(x.buyVol) || 0,
        sellVol: Number(x.sellVol) || 0,
      }))
      .filter((x: { timestamp: number }) => x.timestamp > 0)
      .sort((a: { timestamp: number }, b: { timestamp: number }) => a.timestamp - b.timestamp);

    const depth =
      depthRes.status === 'fulfilled' && depthRes.value
        ? (depthRes.value as { bids?: [string, string][]; asks?: [string, string][] })
        : null;

    const orderBookBids = (depth?.bids || [])
      .map(([p, q]) => {
        const price = Number(p) || 0;
        const qty = Number(q) || 0;
        return { price, qty, usd: price * qty };
      })
      .filter((x) => x.price > 0 && x.qty > 0);

    const orderBookAsks = (depth?.asks || [])
      .map(([p, q]) => {
        const price = Number(p) || 0;
        const qty = Number(q) || 0;
        return { price, qty, usd: price * qty };
      })
      .filter((x) => x.price > 0 && x.qty > 0);

    const out: DetailedDerivativesSnapshot = {
      symbol,
      markPrice,
      indexPrice,
      basisPct,
      fundingRate,
      annualizedFundingPct: fundingRate * 3 * 365 * 100,
      nextFundingTime: Number(prem?.nextFundingTime) || Date.now() + 3600000,
      openInterestUsd,
      openInterestQty: oiQty,
      oiChange1hPct: prev1 && prev1 > 0 && refOi > 0 ? ((refOi - prev1) / prev1) * 100 : null,
      oiChange4hPct: prev4 && prev4 > 0 && refOi > 0 ? ((refOi - prev4) / prev4) * 100 : null,
      oiChange24hPct: prev24 && prev24 > 0 && refOi > 0 ? ((refOi - prev24) / prev24) * 100 : null,
      oiHistory,
      globalLsSeries: parseLs(globalLsRes.status === 'fulfilled' ? globalLsRes.value : []),
      topPosLsSeries: parseLs(topPosRes.status === 'fulfilled' ? topPosRes.value : []),
      topAccLsSeries: parseLs(topAccRes.status === 'fulfilled' ? topAccRes.value : []),
      takerSeries,
      orderBookBids,
      orderBookAsks,
      fetchedAt: Date.now(),
    };
    setCached(cacheKey, out);
    return out;
  });
}

export async function fetchGlobalCryptoNetworkMacro(force = false): Promise<GlobalCryptoNetworkMacro> {
  const cacheKey = 'global-network-macro';
  if (!force) {
    const cached = getCached<GlobalCryptoNetworkMacro>(cacheKey, 120000);
    if (cached) return cached;
  }

  return coalesce(`${cacheKey}:${force ? '1' : '0'}`, async () => {
    const [fngRes, stableRes, chainsRes] = await Promise.allSettled([
      fetchCryptoFearGreed(force),
      fetch('https://stablecoins.llama.fi/stablecoins?includePrices=false').then((r) =>
        r.ok ? r.json() : null
      ),
      fetch('https://api.llama.fi/v2/chains').then((r) => (r.ok ? r.json() : null)),
    ]);

    let totalStablecoinMcapUsd: number | null = null;
    let stablecoinChange24hPct: number | null = null;
    if (stableRes.status === 'fulfilled' && stableRes.value?.peggedAssets) {
      const assets = stableRes.value.peggedAssets as {
        circulating?: { peggedUSD?: number };
        circulatingPrevDay?: { peggedUSD?: number };
      }[];
      let nowSum = 0;
      let prevSum = 0;
      for (const a of assets) {
        const cur = Number(a.circulating?.peggedUSD) || 0;
        const prev = Number(a.circulatingPrevDay?.peggedUSD) || 0;
        if (cur > 0) nowSum += cur;
        if (prev > 0) prevSum += prev;
      }
      if (nowSum > 0) {
        totalStablecoinMcapUsd = nowSum;
        if (prevSum > 0) stablecoinChange24hPct = ((nowSum - prevSum) / prevSum) * 100;
      }
    }

    let totalDefiTvlUsd: number | null = null;
    if (chainsRes.status === 'fulfilled' && Array.isArray(chainsRes.value)) {
      const sumTvl = (chainsRes.value as { tvl?: number }[]).reduce(
        (acc, c) => acc + (Number(c.tvl) || 0),
        0
      );
      if (sumTvl > 0) totalDefiTvlUsd = sumTvl;
    }

    const out: GlobalCryptoNetworkMacro = {
      fearGreed: fngRes.status === 'fulfilled' ? fngRes.value : null,
      totalStablecoinMcapUsd,
      stablecoinChange24hPct,
      totalDefiTvlUsd,
      btcDominanceApproxPct: null,
      fetchedAt: Date.now(),
    };
    setCached(cacheKey, out);
    return out;
  });
}

const BYBIT_INTERVAL: Record<string, string> = {
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

export async function fetchBestCandlesForPerp(
  rawSym: string,
  tf: string,
  limit = 160
): Promise<{ candles: Candle[]; market: 'spot' | 'fut' }> {
  const sym = rawSym.trim().toUpperCase();
  const key = `perp-kline:${sym}:${tf}:${limit}`;
  const cached = getCached<{ candles: Candle[]; market: 'spot' | 'fut' }>(key, 20000);
  if (cached) return cached;

  return coalesce(key, async () => {
    try {
      const res = await fetchFastestBinanceKlines(sym, tf, limit, undefined, 'fut');
      if (res.candles.length > 0) {
        const out = { candles: res.candles, market: res.market };
        setCached(key, out);
        return out;
      }
    } catch {
      // Fall through to Bybit Linear Perp klines (e.g., XAUTUSDT)
    }

    const bbTf = BYBIT_INTERVAL[tf] || '60';
    const r = await fetch(
      `${BYBIT_API}/kline?category=linear&symbol=${encodeURIComponent(sym)}&interval=${bbTf}&limit=${Math.min(limit, 200)}`
    );
    if (!r.ok) throw new Error(`Kline feed unavailable for ${sym}`);
    const json = (await r.json()) as { result?: { list?: string[][] } };
    const rows = Array.isArray(json?.result?.list) ? json.result.list : [];
    const candles: Candle[] = rows
      .map((row) => ({
        t: Number(row[0]) || 0,
        o: Number(row[1]) || 0,
        h: Number(row[2]) || 0,
        l: Number(row[3]) || 0,
        c: Number(row[4]) || 0,
        v: Number(row[5]) || 0,
        closed: true,
      }))
      .filter((c) => c.t > 0 && c.c > 0)
      .sort((a, b) => a.t - b.t);

    if (candles.length > 0) {
      candles[candles.length - 1].closed = false;
      const out = { candles, market: 'fut' as const };
      setCached(key, out);
      return out;
    }

    throw new Error(`No candles found for ${sym}`);
  });
}
