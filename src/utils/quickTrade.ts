import { Candle, OrderBookGrouped, PortfolioHoldingItem, SimTradeItem, SymbolSource } from '../types';
import { fp } from './format';

export const MAX_SIM_LEVERAGE = 1000;
export const DEFAULT_TAKER_FEE_PCT = 0.04;
export const QUICK_TRADE_LEV_OPTIONS = [10, 20, 50, 75, 100, 125, 150, 200, 250, 500, 1000] as const;
export const QUICK_TRADE_LOT_MULTS = [0.5, 1, 2, 3, 5, 10, 20, 50] as const;

export function resolveDefaultLeverage(sym: string): number {
  const clean = sym.trim().toUpperCase();
  if (clean.includes('BTC')) return 150;
  if (clean.includes('ETH')) return 100;
  return 100;
}

export function resolveTradeLotSize(
  sym: string,
  src: SymbolSource,
  price: number,
  settings: {
    quickTradeLotMode?: 'mult' | 'fixed';
    quickTradeLotMult?: number;
    quickTradeDefaultLot?: number;
  }
): number {
  const minLot = resolveMinLotSize(sym, src, price);
  if (
    settings.quickTradeLotMode === 'fixed' &&
    Number.isFinite(settings.quickTradeDefaultLot) &&
    Number(settings.quickTradeDefaultLot) > 0
  ) {
    return Math.max(minLot, Number(settings.quickTradeDefaultLot));
  }
  const mult = Math.max(0.1, Number(settings.quickTradeLotMult) || 1);
  return Number((minLot * mult).toFixed(6));
}

export function computeTpSlPrices(
  entryPrice: number,
  side: 'LONG' | 'SHORT',
  slPct?: number,
  tpPct?: number
): { slPrice?: number; tpPrice?: number } {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return {};
  const dec = priceDecimalsFor(entryPrice);
  const slPrice =
    slPct && slPct > 0
      ? Number((side === 'LONG' ? entryPrice * (1 - slPct / 100) : entryPrice * (1 + slPct / 100)).toFixed(dec))
      : undefined;
  const tpPrice =
    tpPct && tpPct > 0
      ? Number((side === 'LONG' ? entryPrice * (1 + tpPct / 100) : entryPrice * (1 - tpPct / 100)).toFixed(dec))
      : undefined;
  return { slPrice, tpPrice };
}

const CRYPTO_MIN_LOT_MAP: Record<string, number> = {
  BTCUSDT: 0.001,
  PAXGUSDT: 0.001,
  XAUTUSDT: 0.001,
  ETHUSDT: 0.01,
  BNBUSDT: 0.01,
  XAUUSDT: 0.01,
  SOLUSDT: 0.1,
  LTCUSDT: 0.1,
  AVAXUSDT: 0.1,
  ZECUSDT: 0.1,
  XAGUSDT: 0.1,
  XPTUSDT: 0.1,
  XPDUSDT: 0.1,
  CLUSDT: 0.1,
  LINKUSDT: 1,
  SUIUSDT: 1,
  TONUSDT: 1,
  XRPUSDT: 1,
  ADAUSDT: 1,
  DOGEUSDT: 10,
  NATGASUSDT: 1,
  COPPERUSDT: 1,
};

/**
 * Resolves the exchange minimum lot / unit size for quick 1-click chart trading.
 */
export function resolveMinLotSize(sym: string, src: SymbolSource, price: number): number {
  const clean = sym.trim().toUpperCase();
  if (src === 'bn') {
    if (CRYPTO_MIN_LOT_MAP[clean] != null) return CRYPTO_MIN_LOT_MAP[clean];
    if (price >= 10000) return 0.001;
    if (price >= 500) return 0.01;
    if (price >= 20) return 0.1;
    if (price >= 1) return 1;
    if (price >= 0.05) return 10;
    return 100;
  }
  return 1;
}

export function priceDecimalsFor(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 2;
  if (price >= 1000) return 2;
  if (price >= 1) return 2;
  if (price >= 0.01) return 4;
  return 6;
}

export function deriveBidAskQuote(
  candles: Candle[],
  groupedBook: OrderBookGrouped | null | undefined,
  src: SymbolSource
): { bid: number; ask: number; mid: number } | null {
  const lastClose = candles[candles.length - 1]?.c;
  if (!Number.isFinite(lastClose) || lastClose <= 0) return null;

  const topBid = groupedBook?.bids?.[0]?.p;
  const topAsk = groupedBook?.asks?.[0]?.p;
  if (
    topBid != null &&
    topAsk != null &&
    Number.isFinite(topBid) &&
    Number.isFinite(topAsk) &&
    topBid > 0 &&
    topAsk >= topBid &&
    Math.abs(topBid - lastClose) / lastClose < 0.02
  ) {
    return {
      bid: topBid,
      ask: topAsk,
      mid: (topBid + topAsk) / 2,
    };
  }

  const dec = priceDecimalsFor(lastClose);
  const factor = Math.pow(10, dec);
  const minTick = 1 / factor;
  const halfSpread = Math.max(minTick, lastClose * (src === 'bn' ? 0.00005 : 0.00015));
  const bid = Number(Math.max(minTick, lastClose - halfSpread).toFixed(dec));
  const ask = Number((lastClose + halfSpread).toFixed(dec));
  return {
    bid,
    ask: ask > bid ? ask : Number((bid + minTick).toFixed(dec)),
    mid: lastClose,
  };
}

export function formatLotQty(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (qty >= 1000) return qty.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return Number(qty.toFixed(6)).toString();
}

export function formatSignedUsd(usd: number): string {
  if (!Number.isFinite(usd)) return '$0.00';
  const sign = usd > 0 ? '+' : usd < 0 ? '-' : '';
  return `${sign}$${Math.abs(usd).toFixed(2)}`;
}

export function computeSimTradeMtm(
  trade: SimTradeItem,
  markPrice: number,
  usdInr: number,
  feeRatePct = DEFAULT_TAKER_FEE_PCT
): {
  pnlUsd: number;
  grossPnlUsd: number;
  feesUsd: number;
  estExitFeeUsd: number;
  roePct: number;
  priceDiff: number;
} {
  const safeMark = Number.isFinite(markPrice) && markPrice > 0 ? markPrice : trade.entryPrice;
  const priceDiff =
    trade.side === 'LONG' ? safeMark - trade.entryPrice : trade.entryPrice - safeMark;
  const div = trade.currency === 'INR' ? (usdInr > 0 ? usdInr : 84.5) : 1;
  const grossPnlUsd = (priceDiff * trade.qty) / div;
  const safeFeeRate = Math.max(0, Number.isFinite(feeRatePct) ? feeRatePct : DEFAULT_TAKER_FEE_PCT) / 100;
  const entryNotionalUsd = (trade.entryPrice * trade.qty) / div;
  const markNotionalUsd = (safeMark * trade.qty) / div;
  const entryFeeUsd =
    trade.feePaidUsd != null && Number.isFinite(trade.feePaidUsd) && trade.feePaidUsd > 0
      ? trade.feePaidUsd
      : entryNotionalUsd * safeFeeRate;
  const estExitFeeUsd = markNotionalUsd * safeFeeRate;
  const feesUsd = entryFeeUsd + estExitFeeUsd;
  const pnlUsd = grossPnlUsd - feesUsd;
  const roePct = trade.marginUsedUsd > 0 ? (pnlUsd / trade.marginUsedUsd) * 100 : 0;
  return { pnlUsd, grossPnlUsd, feesUsd, estExitFeeUsd, roePct, priceDiff };
}

export function formatQuickTradeLineTitle(
  trade: SimTradeItem,
  markPrice: number,
  usdInr: number,
  showPnl: boolean,
  feeRatePct = DEFAULT_TAKER_FEE_PCT
): string {
  const base = `${trade.side} ${trade.leverage}×`;
  if (!showPnl || !Number.isFinite(markPrice) || markPrice <= 0) return base;
  const { pnlUsd, roePct } = computeSimTradeMtm(trade, markPrice, usdInr, feeRatePct);
  return `${base} ${formatSignedUsd(pnlUsd)} (${roePct >= 0 ? '+' : ''}${roePct.toFixed(1)}%)`;
}

export interface NetSymbolPositionSummary {
  kind: 'TRADE' | 'SPOT';
  count: number;
  netSide: 'LONG' | 'SHORT' | 'FLAT';
  netQty: number;
  longQty: number;
  shortQty: number;
  avgEntry: number | null;
  pnlUsd: number;
  feesUsd: number;
  roePct: number;
  marginUsd: number;
  avgLeverage: number;
}

export interface NetPositionLineParts {
  sideTag: string;
  qtyText: string;
  returnText: string;
  compactReturnText: string;
  isProfit: boolean;
  netSide: 'LONG' | 'SHORT' | 'FLAT';
  count: number;
}

/**
 * Aggregates all open positions (or multiple spot holdings if no open sim trades)
 * on the same symbol into net side, net quantity, net breakeven/avg entry, and fee-adjusted net return.
 */
export function computeNetSymbolPosition(
  openTrades: SimTradeItem[],
  matchingHoldings: PortfolioHoldingItem[],
  markPrice: number,
  usdInr = 84.5,
  feeRatePct = DEFAULT_TAKER_FEE_PCT
): NetSymbolPositionSummary | null {
  const safeUsdInr = usdInr > 0 ? usdInr : 84.5;

  if (openTrades.length > 0) {
    let longQty = 0;
    let shortQty = 0;
    let totalMarginUsd = 0;
    let totalPnlUsd = 0;
    let totalFeesUsd = 0;
    let levWeightedSum = 0;
    let longCostDiv = 0;
    let shortCostDiv = 0;
    let longQtyDiv = 0;
    let shortQtyDiv = 0;

    for (const t of openTrades) {
      const mtm = computeSimTradeMtm(t, markPrice, safeUsdInr, feeRatePct);
      totalPnlUsd += mtm.pnlUsd;
      totalFeesUsd += mtm.feesUsd;
      totalMarginUsd += t.marginUsedUsd;
      levWeightedSum += t.marginUsedUsd * t.leverage;
      const div = t.currency === 'INR' ? safeUsdInr : 1;
      if (t.side === 'LONG') {
        longQty += t.qty;
        longCostDiv += (t.entryPrice * t.qty) / div;
        longQtyDiv += t.qty / div;
      } else {
        shortQty += t.qty;
        shortCostDiv += (t.entryPrice * t.qty) / div;
        shortQtyDiv += t.qty / div;
      }
    }

    const signedNetQty = longQty - shortQty;
    const isFlat = Math.abs(signedNetQty) <= 1e-8;
    const netSide: 'LONG' | 'SHORT' | 'FLAT' = isFlat
      ? 'FLAT'
      : signedNetQty > 0
        ? 'LONG'
        : 'SHORT';
    const netQty = isFlat ? 0 : Math.abs(signedNetQty);

    let avgEntry: number | null = null;
    const netSignedDiv = longQtyDiv - shortQtyDiv;
    if (!isFlat && Math.abs(netSignedDiv) > 1e-9) {
      const candidate = (longCostDiv - shortCostDiv) / netSignedDiv;
      if (Number.isFinite(candidate) && candidate > 0) {
        avgEntry = candidate;
      }
    }

    const cleanPnl = Math.abs(totalPnlUsd) < 0.005 ? 0 : totalPnlUsd;
    const roePct = totalMarginUsd > 0 ? (cleanPnl / totalMarginUsd) * 100 : 0;
    const avgLeverage =
      totalMarginUsd > 0 ? levWeightedSum / totalMarginUsd : openTrades[0].leverage;

    return {
      kind: 'TRADE',
      count: openTrades.length,
      netSide,
      netQty,
      longQty,
      shortQty,
      avgEntry,
      pnlUsd: cleanPnl,
      feesUsd: totalFeesUsd,
      roePct,
      marginUsd: totalMarginUsd,
      avgLeverage,
    };
  }

  const validHoldings = matchingHoldings.filter((h) => h.qty > 0 && h.avgCost > 0);
  if (validHoldings.length > 0) {
    let totalQty = 0;
    let totalCostUsd = 0;
    let totalPnlUsd = 0;
    let weightedEntrySum = 0;

    for (const h of validHoldings) {
      const div = h.currency === 'INR' ? safeUsdInr : 1;
      const safeMark = Number.isFinite(markPrice) && markPrice > 0 ? markPrice : h.avgCost;
      const costUsd = (h.avgCost * h.qty) / div;
      const pnlUsd = ((safeMark - h.avgCost) * h.qty) / div;
      totalQty += h.qty;
      totalCostUsd += costUsd;
      totalPnlUsd += pnlUsd;
      weightedEntrySum += h.avgCost * h.qty;
    }

    const cleanPnl = Math.abs(totalPnlUsd) < 0.005 ? 0 : totalPnlUsd;
    const roePct = totalCostUsd > 0 ? (cleanPnl / totalCostUsd) * 100 : 0;
    const avgEntry = totalQty > 0 ? weightedEntrySum / totalQty : null;

    return {
      kind: 'SPOT',
      count: validHoldings.length,
      netSide: 'LONG',
      netQty: totalQty,
      longQty: totalQty,
      shortQty: 0,
      avgEntry,
      pnlUsd: cleanPnl,
      feesUsd: 0,
      roePct,
      marginUsd: totalCostUsd,
      avgLeverage: 1,
    };
  }

  return null;
}

export function formatNetPositionLineParts(
  summary: NetSymbolPositionSummary,
  showPnl: boolean
): NetPositionLineParts {
  const isMulti = summary.count >= 2;
  const sideLabel =
    summary.kind === 'SPOT'
      ? isMulti
        ? `NET ${summary.count} SPOT`
        : 'SPOT'
      : summary.netSide === 'FLAT'
        ? isMulti
          ? `NET ${summary.count} HEDGED`
          : 'HEDGED'
        : isMulti
          ? `NET ${summary.count} ${summary.netSide}`
          : summary.netSide;

  const qtyText =
    summary.netSide === 'FLAT'
      ? `${formatLotQty(summary.longQty)}/${formatLotQty(summary.shortQty)}`
      : formatLotQty(summary.netQty);

  const roeSign = summary.roePct > 0 ? '+' : '';
  const returnText = showPnl
    ? `${formatSignedUsd(summary.pnlUsd)} (${roeSign}${summary.roePct.toFixed(1)}%)`
    : 'PnL hidden';
  const compactReturnText = showPnl ? formatSignedUsd(summary.pnlUsd) : '—';

  return {
    sideTag: sideLabel,
    qtyText,
    returnText,
    compactReturnText,
    isProfit: summary.pnlUsd >= 0,
    netSide: summary.netSide,
    count: summary.count,
  };
}

export function matchesChartSymbol(
  itemSym: string,
  itemSrc: string | undefined,
  chartSym: string,
  chartSrc: SymbolSource
): boolean {
  const a = String(itemSym || '').trim().toUpperCase();
  const b = String(chartSym || '').trim().toUpperCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const aBase = a.replace(/\.(NS|BO)$/i, '');
  const bBase = b.replace(/\.(NS|BO)$/i, '');
  return (
    aBase === bBase &&
    (chartSrc === 'nse' || itemSrc === 'nse' || /\.(NS|BO)$/i.test(a) || /\.(NS|BO)$/i.test(b))
  );
}


