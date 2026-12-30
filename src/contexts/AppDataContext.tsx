import React, {
  Component,
  ErrorInfo,
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import {
  AlertConditionKind,
  PortfolioHoldingItem,
  SimPendingOrder,
  SimPriceAlert,
  SimTradeItem,
  SymbolSource,
  WatchlistEntry,
} from '../types';
import { isCryptoHolding, isCryptoSimTrade } from '../services/googleSheetsSync';
import { readStorageJson, writeStorageJson } from '../utils/format';
import { normalizeAlarmSymbol } from '../utils/alertDedupe';

const LS_PORTFOLIO_KEY = 'cd-portfolio-v1';
const LS_SIM_KEY = 'cd-sim-state-v1';
const LS_SIM_ALERTS_KEY = 'cd-sim-alerts-v1';
const LS_WATCHLIST_KEY = 'cd-watchlist-v1';
const DEFAULT_SIM_CAPITAL_USD = 100000;

function makeSafeId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.slice(0, 64);
}

function cleanStr(v: string | undefined, maxLen: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function cleanPosNum(v: number | undefined | null, allowZero = false): number | undefined {
  if (v == null || !Number.isFinite(v)) return undefined;
  if (allowZero ? v < 0 : v <= 0) return undefined;
  return v;
}

interface LocalSimState {
  cashUsd: number;
  startingCapitalUsd: number;
  trades: SimTradeItem[];
  orders: SimPendingOrder[];
}

function readLocalPortfolio(): PortfolioHoldingItem[] {
  const raw = readStorageJson<unknown>(LS_PORTFOLIO_KEY, []);
  return Array.isArray(raw) ? (raw as PortfolioHoldingItem[]) : [];
}

function writeLocalPortfolio(items: PortfolioHoldingItem[]) {
  writeStorageJson(LS_PORTFOLIO_KEY, items);
}

function readLocalSim(): LocalSimState {
  const raw = readStorageJson<Record<string, unknown> | null>(LS_SIM_KEY, null);
  if (raw && typeof raw === 'object') {
    return {
      cashUsd: Number.isFinite(Number(raw.cashUsd)) ? Number(raw.cashUsd) : DEFAULT_SIM_CAPITAL_USD,
      startingCapitalUsd:
        Number.isFinite(Number(raw.startingCapitalUsd)) && Number(raw.startingCapitalUsd) > 0
          ? Number(raw.startingCapitalUsd)
          : DEFAULT_SIM_CAPITAL_USD,
      trades: Array.isArray(raw.trades) ? (raw.trades as SimTradeItem[]) : [],
      orders: Array.isArray(raw.orders) ? (raw.orders as SimPendingOrder[]) : [],
    };
  }
  return { cashUsd: DEFAULT_SIM_CAPITAL_USD, startingCapitalUsd: DEFAULT_SIM_CAPITAL_USD, trades: [], orders: [] };
}

function writeLocalSim(state: LocalSimState) {
  writeStorageJson(LS_SIM_KEY, state);
}

function readLocalSimAlerts(): SimPriceAlert[] {
  const raw = readStorageJson<unknown>(LS_SIM_ALERTS_KEY, []);
  return Array.isArray(raw) ? (raw as SimPriceAlert[]) : [];
}

function writeLocalSimAlerts(alerts: SimPriceAlert[]) {
  writeStorageJson(LS_SIM_ALERTS_KEY, alerts);
}

function readLocalWatchlist(): WatchlistEntry[] {
  const raw = readStorageJson<unknown>(LS_WATCHLIST_KEY, null);
  if (Array.isArray(raw)) return raw as WatchlistEntry[];
  return [
    { id: 'wl_seed_btc', symbol: 'BTCUSDT', source: 'bn', label: 'Bitcoin' },
    { id: 'wl_seed_nifty', symbol: '^NSEI', source: 'yf', label: 'Nifty 50' },
    { id: 'wl_seed_gold', symbol: 'GC=F', source: 'yf', label: 'Gold Futures' },
    { id: 'wl_seed_rel', symbol: 'RELIANCE', source: 'nse', label: 'Reliance Industries' },
  ];
}

function writeLocalWatchlist(items: WatchlistEntry[]) {
  writeStorageJson(LS_WATCHLIST_KEY, items);
}

export interface AddPortfolioInput {
  symbol: string;
  source: SymbolSource;
  name?: string;
  assetClass: PortfolioHoldingItem['assetClass'];
  qty: number;
  avgCost: number;
  currency: 'INR' | 'USD';
  targetPrice?: number;
  stopLoss?: number;
  notes?: string;
}

export interface OpenSimTradeInput {
  symbol: string;
  source: SymbolSource;
  side: 'LONG' | 'SHORT';
  qty: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  leverage: number;
  marginMode?: 'ISOLATED' | 'CROSS';
  feePaidUsd?: number;
  fundingRatePer8h?: number;
  tp1Price?: number;
  tp1ClosePct?: number;
  moveSlToBeOnTp1?: boolean;
  trailingStopPct?: number;
  marginUsedUsd: number;
  currency: 'INR' | 'USD';
  notes?: string;
}

export interface PlaceSimOrderInput {
  symbol: string;
  source: SymbolSource;
  side: 'LONG' | 'SHORT';
  orderType: 'LIMIT' | 'STOP_CONDITIONAL';
  triggerPrice: number;
  qty: number;
  leverage: number;
  marginMode: 'ISOLATED' | 'CROSS';
  marginReservedUsd: number;
  feeRatePct?: number;
  fundingRatePer8h?: number;
  currency: 'INR' | 'USD';
  stopLoss?: number;
  takeProfit?: number;
  tp1Price?: number;
  tp1ClosePct?: number;
  moveSlToBeOnTp1?: boolean;
  trailingStopPct?: number;
  notes?: string;
}

export interface AddSimAlertInput {
  symbol: string;
  source: SymbolSource;
  targetPrice: number;
  direction: 'ABOVE' | 'BELOW';
  conditionKind?: AlertConditionKind;
  tf?: string;
  threshold?: number;
  label?: string;
  sound?: boolean;
}

export interface AddWatchlistInput {
  symbol: string;
  source: SymbolSource;
  label?: string;
  alertAbove?: number;
  alertBelow?: number;
  notes?: string;
}

interface AppDataContextValue {
  holdings: PortfolioHoldingItem[];
  simCashUsd: number;
  simStartingCapitalUsd: number;
  simTrades: SimTradeItem[];
  simOrders: SimPendingOrder[];
  simAlerts: SimPriceAlert[];
  watchlist: WatchlistEntry[];
  addHolding: (input: AddPortfolioInput) => Promise<void>;
  updateHolding: (id: string, patch: Partial<AddPortfolioInput>) => Promise<void>;
  deleteHolding: (id: string) => Promise<void>;
  openSimTrade: (input: OpenSimTradeInput) => Promise<void>;
  scaleInSimTrade: (
    id: string,
    addQty: number,
    fillPrice: number,
    addMarginUsd: number,
    addFeeUsd?: number
  ) => Promise<void>;
  partialCloseSimTrade: (
    trade: SimTradeItem,
    closePct: number,
    exitPrice: number,
    realizedPnlUsd: number,
    opts?: { feeUsd?: number; markTp1Executed?: boolean; moveSlToBe?: boolean }
  ) => Promise<void>;
  updateSimTradeTargets: (
    id: string,
    patch: {
      stopLoss?: number | null;
      takeProfit?: number | null;
      tp1Price?: number | null;
      tp1ClosePct?: number | null;
      tp1Executed?: boolean;
      moveSlToBeOnTp1?: boolean;
      trailingStopPct?: number | null;
      trailingPeakPrice?: number | null;
      trailingStopPrice?: number | null;
      notes?: string;
    }
  ) => Promise<void>;
  closeSimTrade: (trade: SimTradeItem, exitPrice: number, realizedPnlUsd: number, exitFeeUsd?: number) => Promise<void>;
  deleteSimTrade: (id: string) => Promise<void>;
  placeSimOrder: (input: PlaceSimOrderInput) => Promise<void>;
  cancelSimOrder: (id: string) => Promise<void>;
  fillSimOrder: (order: SimPendingOrder, fillPrice: number) => Promise<void>;
  addSimAlert: (input: AddSimAlertInput) => Promise<void>;
  toggleSimAlert: (id: string, active?: boolean) => Promise<void>;
  triggerSimAlert: (id: string) => Promise<void>;
  deleteSimAlert: (id: string) => Promise<void>;
  updateSimFund: (cashUsd: number, startingCapitalUsd?: number) => Promise<void>;
  resetSimAccount: (startingCapitalUsd?: number) => Promise<void>;
  addWatchlistItem: (input: AddWatchlistInput) => Promise<void>;
  updateWatchlistItem: (
    id: string,
    patch: { label?: string; alertAbove?: number | null; alertBelow?: number | null; notes?: string }
  ) => Promise<void>;
  removeWatchlistItem: (id: string) => Promise<void>;
  applySheetSyncPull: (payload: {
    cryptoHoldings: PortfolioHoldingItem[];
    cryptoSimTrades: SimTradeItem[];
    watchlist: WatchlistEntry[];
  }) => void;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);

export const AppDataProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [holdings, setHoldings] = useState<PortfolioHoldingItem[]>(readLocalPortfolio);
  const [sim, setSim] = useState<LocalSimState>(readLocalSim);
  const [simAlerts, setSimAlerts] = useState<SimPriceAlert[]>(readLocalSimAlerts);
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>(readLocalWatchlist);

  const addHolding = useCallback(async (input: AddPortfolioInput) => {
    const symbol = input.symbol.trim().toUpperCase().slice(0, 32);
    if (!symbol) throw new Error('Symbol is required');
    const qty = cleanPosNum(input.qty);
    const avgCost = cleanPosNum(input.avgCost, true);
    if (qty == null || avgCost == null) throw new Error('Valid quantity and cost are required');
    const name = cleanStr(input.name, 120);
    const targetPrice = cleanPosNum(input.targetPrice, true);
    const stopLoss = cleanPosNum(input.stopLoss, true);
    const notes = cleanStr(input.notes, 300);
    const id = makeSafeId('ph');

    const item: PortfolioHoldingItem = {
      id,
      symbol,
      source: input.source,
      name,
      assetClass: input.assetClass,
      qty,
      avgCost,
      currency: input.currency,
      targetPrice,
      stopLoss,
      notes,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    };
    setHoldings((prev) => {
      const next = [item, ...prev];
      writeLocalPortfolio(next);
      return next;
    });
  }, []);

  const updateHolding = useCallback(async (id: string, patch: Partial<AddPortfolioInput>) => {
    setHoldings((prev) => {
      const next = prev.map((h) =>
        h.id === id
          ? {
              ...h,
              ...patch,
              updatedAtMs: Date.now(),
            }
          : h
      );
      writeLocalPortfolio(next);
      return next;
    });
  }, []);

  const deleteHolding = useCallback(async (id: string) => {
    setHoldings((prev) => {
      const next = prev.filter((h) => h.id !== id);
      writeLocalPortfolio(next);
      return next;
    });
  }, []);

  const openSimTrade = useCallback(async (input: OpenSimTradeInput) => {
    const symbol = input.symbol.trim().toUpperCase().slice(0, 32);
    const qty = cleanPosNum(input.qty);
    const entryPrice = cleanPosNum(input.entryPrice);
    const marginUsedUsd = cleanPosNum(input.marginUsedUsd);
    if (!symbol || qty == null || entryPrice == null || marginUsedUsd == null) {
      throw new Error('Invalid simulated trade parameters');
    }
    const leverage = Math.min(1000, Math.max(1, Number(input.leverage) || 1));
    const marginMode = input.marginMode === 'CROSS' ? 'CROSS' : 'ISOLATED';
    const feePaidUsd = cleanPosNum(input.feePaidUsd, true) ?? 0;
    const fundingRatePer8h = cleanPosNum(input.fundingRatePer8h, true);
    const stopLoss = cleanPosNum(input.stopLoss);
    const takeProfit = cleanPosNum(input.takeProfit);
    const tp1Price = cleanPosNum(input.tp1Price);
    const tp1ClosePct =
      tp1Price != null ? Math.min(90, Math.max(10, Number(input.tp1ClosePct) || 50)) : undefined;
    const trailingStopPct = cleanPosNum(input.trailingStopPct);
    const trailingStopPrice =
      trailingStopPct != null
        ? Number(
            (input.side === 'LONG'
              ? entryPrice * (1 - trailingStopPct / 100)
              : entryPrice * (1 + trailingStopPct / 100)
            ).toFixed(6)
          )
        : undefined;
    const notes = cleanStr(input.notes, 300);
    const id = makeSafeId('tr');

    setSim((prev) => {
      const totalRequired = marginUsedUsd + feePaidUsd;
      if (totalRequired > prev.cashUsd + 0.01) {
        throw new Error('Insufficient virtual buying power');
      }
      const trade: SimTradeItem = {
        id,
        symbol,
        source: input.source,
        side: input.side,
        qty,
        entryPrice,
        stopLoss,
        takeProfit,
        leverage,
        marginMode,
        feePaidUsd: Number(feePaidUsd.toFixed(2)),
        fundingRatePer8h,
        tp1Price,
        tp1ClosePct,
        tp1Executed: false,
        moveSlToBeOnTp1: Boolean(input.moveSlToBeOnTp1),
        trailingStopPct,
        trailingPeakPrice: trailingStopPct != null ? entryPrice : undefined,
        trailingStopPrice,
        marginUsedUsd,
        currency: input.currency,
        status: 'OPEN',
        realizedPnlUsd: 0,
        notes,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      const next: LocalSimState = {
        ...prev,
        cashUsd: Math.max(0, Number((prev.cashUsd - totalRequired).toFixed(2))),
        trades: [trade, ...prev.trades],
      };
      writeLocalSim(next);
      return next;
    });
  }, []);

  const scaleInSimTrade = useCallback(
    async (
      id: string,
      addQty: number,
      fillPrice: number,
      addMarginUsd: number,
      addFeeUsd = 0
    ) => {
      const cleanQty = cleanPosNum(addQty);
      const cleanFill = cleanPosNum(fillPrice);
      const cleanMargin = cleanPosNum(addMarginUsd);
      const cleanFee = cleanPosNum(addFeeUsd, true) ?? 0;
      if (cleanQty == null || cleanFill == null || cleanMargin == null) {
        throw new Error('Invalid scale-in parameters');
      }
      setSim((prev) => {
        if (cleanMargin + cleanFee > prev.cashUsd + 0.01) {
          throw new Error('Insufficient virtual buying power to scale in');
        }
        const target = prev.trades.find((t) => t.id === id && t.status === 'OPEN');
        if (!target) {
          throw new Error('Open trade not found');
        }
        const newQty = Number((target.qty + cleanQty).toFixed(6));
        const blendedEntry = Number(
          ((target.entryPrice * target.qty + cleanFill * cleanQty) / newQty).toFixed(6)
        );
        const next: LocalSimState = {
          ...prev,
          cashUsd: Math.max(0, Number((prev.cashUsd - cleanMargin - cleanFee).toFixed(2))),
          trades: prev.trades.map((t) =>
            t.id === id
              ? {
                  ...t,
                  qty: newQty,
                  entryPrice: blendedEntry,
                  marginUsedUsd: Number((t.marginUsedUsd + cleanMargin).toFixed(2)),
                  feePaidUsd: Number(((t.feePaidUsd ?? 0) + cleanFee).toFixed(2)),
                  updatedAtMs: Date.now(),
                }
              : t
          ),
        };
        writeLocalSim(next);
        return next;
      });
    },
    []
  );

  const partialCloseSimTrade = useCallback(
    async (
      trade: SimTradeItem,
      closePct: number,
      exitPrice: number,
      realizedPnlUsd: number,
      opts?: { feeUsd?: number; markTp1Executed?: boolean; moveSlToBe?: boolean }
    ) => {
      if (trade.status !== 'OPEN' || !Number.isFinite(exitPrice) || exitPrice <= 0) return;
      const pct = Math.min(99, Math.max(1, closePct));
      const frac = pct / 100;
      const closeQty = Number((trade.qty * frac).toFixed(6));
      const remQty = Number((trade.qty - closeQty).toFixed(6));
      const releasedMargin = Number((trade.marginUsedUsd * frac).toFixed(2));
      const remMargin = Math.max(0.01, Number((trade.marginUsedUsd - releasedMargin).toFixed(2)));
      const exitFee = Math.max(0, opts?.feeUsd ?? 0);
      const netRealized = Number((realizedPnlUsd - exitFee).toFixed(2));
      const creditUsd = Math.max(0, releasedMargin + netRealized);

      setSim((prev) => {
        const partialRecord: SimTradeItem = {
          ...trade,
          id: makeSafeId('trp'),
          qty: closeQty,
          exitPrice,
          marginUsedUsd: releasedMargin,
          feePaidUsd: Number(exitFee.toFixed(2)),
          status: 'CLOSED',
          realizedPnlUsd: netRealized,
          notes: `${pct.toFixed(0)}% Partial Close${trade.notes ? ` · ${trade.notes}` : ''}`.slice(0, 300),
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        };
        const next: LocalSimState = {
          ...prev,
          cashUsd: Math.max(0, Number((prev.cashUsd + creditUsd).toFixed(2))),
          trades: [
            partialRecord,
            ...prev.trades.map((t) =>
              t.id === trade.id
                ? {
                    ...t,
                    qty: remQty,
                    marginUsedUsd: remMargin,
                    tp1Executed: opts?.markTp1Executed ? true : t.tp1Executed,
                    stopLoss: opts?.moveSlToBe ? t.entryPrice : t.stopLoss,
                    updatedAtMs: Date.now(),
                  }
                : t
            ),
          ],
        };
        writeLocalSim(next);
        return next;
      });
    },
    []
  );

  const updateSimTradeTargets = useCallback(
    async (
      id: string,
      patch: {
        stopLoss?: number | null;
        takeProfit?: number | null;
        tp1Price?: number | null;
        tp1ClosePct?: number | null;
        tp1Executed?: boolean;
        moveSlToBeOnTp1?: boolean;
        trailingStopPct?: number | null;
        trailingPeakPrice?: number | null;
        trailingStopPrice?: number | null;
        notes?: string;
      }
    ) => {
      setSim((prev) => {
        const next: LocalSimState = {
          ...prev,
          trades: prev.trades.map((t) =>
            t.id === id
              ? {
                  ...t,
                  stopLoss: patch.stopLoss === null ? undefined : (patch.stopLoss ?? t.stopLoss),
                  takeProfit:
                    patch.takeProfit === null ? undefined : (patch.takeProfit ?? t.takeProfit),
                  tp1Price: patch.tp1Price === null ? undefined : (patch.tp1Price ?? t.tp1Price),
                  tp1ClosePct:
                    patch.tp1ClosePct === null ? undefined : (patch.tp1ClosePct ?? t.tp1ClosePct),
                  tp1Executed: patch.tp1Executed !== undefined ? patch.tp1Executed : t.tp1Executed,
                  moveSlToBeOnTp1:
                    patch.moveSlToBeOnTp1 !== undefined ? patch.moveSlToBeOnTp1 : t.moveSlToBeOnTp1,
                  trailingStopPct:
                    patch.trailingStopPct === null
                      ? undefined
                      : (patch.trailingStopPct ?? t.trailingStopPct),
                  trailingPeakPrice:
                    patch.trailingPeakPrice === null
                      ? undefined
                      : (patch.trailingPeakPrice ?? t.trailingPeakPrice),
                  trailingStopPrice:
                    patch.trailingStopPrice === null
                      ? undefined
                      : (patch.trailingStopPrice ?? t.trailingStopPrice),
                  notes: patch.notes !== undefined ? patch.notes : t.notes,
                  updatedAtMs: Date.now(),
                }
              : t
          ),
        };
        writeLocalSim(next);
        return next;
      });
    },
    []
  );

  const closeSimTrade = useCallback(
    async (trade: SimTradeItem, exitPrice: number, realizedPnlUsd: number, exitFeeUsd = 0) => {
      if (trade.status !== 'OPEN' || !Number.isFinite(exitPrice) || exitPrice <= 0) return;
      const netRealized = realizedPnlUsd - Math.max(0, exitFeeUsd);
      const creditUsd = Math.max(0, trade.marginUsedUsd + netRealized);

      setSim((prev) => {
        const next: LocalSimState = {
          ...prev,
          cashUsd: Math.max(0, Number((prev.cashUsd + creditUsd).toFixed(2))),
          trades: prev.trades.map((t) =>
            t.id === trade.id
              ? {
                  ...t,
                  status: 'CLOSED',
                  exitPrice,
                  feePaidUsd: Number(((t.feePaidUsd ?? 0) + Math.max(0, exitFeeUsd)).toFixed(2)),
                  realizedPnlUsd: Number(netRealized.toFixed(2)),
                  updatedAtMs: Date.now(),
                }
              : t
          ),
        };
        writeLocalSim(next);
        return next;
      });
    },
    []
  );

  const deleteSimTrade = useCallback(async (id: string) => {
    setSim((prev) => {
      const next = { ...prev, trades: prev.trades.filter((t) => t.id !== id) };
      writeLocalSim(next);
      return next;
    });
  }, []);

  const placeSimOrder = useCallback(async (input: PlaceSimOrderInput) => {
    const symbol = input.symbol.trim().toUpperCase().slice(0, 32);
    const qty = cleanPosNum(input.qty);
    const triggerPrice = cleanPosNum(input.triggerPrice);
    const marginReservedUsd = cleanPosNum(input.marginReservedUsd);
    if (!symbol || qty == null || triggerPrice == null || marginReservedUsd == null) {
      throw new Error('Invalid limit/conditional order parameters');
    }
    const order: SimPendingOrder = {
      id: makeSafeId('ord'),
      symbol,
      source: input.source,
      side: input.side,
      orderType: input.orderType,
      triggerPrice,
      qty,
      leverage: Math.min(1000, Math.max(1, Number(input.leverage) || 1)),
      marginMode: input.marginMode === 'CROSS' ? 'CROSS' : 'ISOLATED',
      marginReservedUsd,
      feeRatePct: cleanPosNum(input.feeRatePct, true),
      fundingRatePer8h: cleanPosNum(input.fundingRatePer8h, true),
      currency: input.currency,
      stopLoss: cleanPosNum(input.stopLoss),
      takeProfit: cleanPosNum(input.takeProfit),
      tp1Price: cleanPosNum(input.tp1Price),
      tp1ClosePct: cleanPosNum(input.tp1ClosePct),
      moveSlToBeOnTp1: Boolean(input.moveSlToBeOnTp1),
      trailingStopPct: cleanPosNum(input.trailingStopPct),
      notes: cleanStr(input.notes, 300),
      createdAtMs: Date.now(),
    };
    setSim((prev) => {
      if (marginReservedUsd > prev.cashUsd + 0.01) {
        throw new Error('Insufficient free buying power to reserve margin');
      }
      const next: LocalSimState = {
        ...prev,
        cashUsd: Math.max(0, Number((prev.cashUsd - marginReservedUsd).toFixed(2))),
        orders: [order, ...prev.orders],
      };
      writeLocalSim(next);
      return next;
    });
  }, []);

  const cancelSimOrder = useCallback(async (id: string) => {
    setSim((prev) => {
      const target = prev.orders.find((o) => o.id === id);
      if (!target) return prev;
      const next: LocalSimState = {
        ...prev,
        cashUsd: Number((prev.cashUsd + target.marginReservedUsd).toFixed(2)),
        orders: prev.orders.filter((o) => o.id !== id),
      };
      writeLocalSim(next);
      return next;
    });
  }, []);

  const fillSimOrder = useCallback(async (order: SimPendingOrder, fillPrice: number) => {
    const cleanFill = cleanPosNum(fillPrice);
    if (cleanFill == null) return;
    setSim((prev) => {
      if (!prev.orders.some((o) => o.id === order.id)) return prev;
      const feeUsd =
        order.feeRatePct && order.feeRatePct > 0
          ? Number(((order.marginReservedUsd * order.leverage * order.feeRatePct) / 100).toFixed(2))
          : 0;
      const trailingStopPrice =
        order.trailingStopPct != null
          ? Number(
              (order.side === 'LONG'
                ? cleanFill * (1 - order.trailingStopPct / 100)
                : cleanFill * (1 + order.trailingStopPct / 100)
              ).toFixed(6)
            )
          : undefined;
      const newTrade: SimTradeItem = {
        id: makeSafeId('tr'),
        symbol: order.symbol,
        source: order.source,
        side: order.side,
        qty: order.qty,
        entryPrice: cleanFill,
        stopLoss: order.stopLoss,
        takeProfit: order.takeProfit,
        leverage: order.leverage,
        marginMode: order.marginMode,
        feePaidUsd: feeUsd,
        fundingRatePer8h: order.fundingRatePer8h,
        tp1Price: order.tp1Price,
        tp1ClosePct: order.tp1ClosePct,
        tp1Executed: false,
        moveSlToBeOnTp1: order.moveSlToBeOnTp1,
        trailingStopPct: order.trailingStopPct,
        trailingPeakPrice: order.trailingStopPct != null ? cleanFill : undefined,
        trailingStopPrice,
        marginUsedUsd: order.marginReservedUsd,
        currency: order.currency,
        status: 'OPEN',
        realizedPnlUsd: 0,
        notes: `${order.orderType === 'LIMIT' ? 'Limit Fill' : 'Conditional Fill'}${order.notes ? ` · ${order.notes}` : ''}`.slice(0, 300),
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      const next: LocalSimState = {
        ...prev,
        cashUsd: Math.max(0, Number((prev.cashUsd - feeUsd).toFixed(2))),
        orders: prev.orders.filter((o) => o.id !== order.id),
        trades: [newTrade, ...prev.trades],
      };
      writeLocalSim(next);
      return next;
    });
  }, []);

  const addSimAlert = useCallback(async (input: AddSimAlertInput) => {
    const symbol = input.symbol.trim().toUpperCase().slice(0, 32);
    const kind = input.conditionKind || 'PRICE';
    const targetPrice =
      kind === 'PRICE' ? cleanPosNum(input.targetPrice) : cleanPosNum(input.targetPrice, true) ?? 0;
    if (!symbol || targetPrice == null) throw new Error('Enter a valid symbol and alert parameters');
    const item: SimPriceAlert = {
      id: makeSafeId('al'),
      symbol,
      source: input.source,
      targetPrice,
      direction: input.direction,
      conditionKind: kind,
      tf: input.tf,
      threshold:
        input.threshold != null && Number.isFinite(input.threshold) ? input.threshold : undefined,
      label: cleanStr(input.label, 80),
      sound: input.sound !== false,
      active: true,
      createdAtMs: Date.now(),
    };
    const normSym = normalizeAlarmSymbol(symbol) || symbol;
    const tfKey = kind === 'PRICE' ? '' : input.tf || '1h';
    setSimAlerts((prev) => {
      const existingIdx = prev.findIndex((a) => {
        const aNorm = normalizeAlarmSymbol(a.symbol) || a.symbol.toUpperCase();
        const aKind = a.conditionKind || 'PRICE';
        const aTf = aKind === 'PRICE' ? '' : a.tf || '1h';
        return aNorm === normSym && aKind === kind && a.direction === input.direction && aTf === tfKey;
      });
      if (existingIdx !== -1) {
        const existing = prev[existingIdx];
        const updated: SimPriceAlert = {
          ...existing,
          symbol,
          source: input.source,
          targetPrice,
          direction: input.direction,
          conditionKind: kind,
          tf: input.tf,
          threshold: item.threshold,
          label: item.label ?? existing.label,
          sound: item.sound,
          active: true,
          triggeredAtMs: undefined,
          createdAtMs: Date.now(),
        };
        const next = [updated, ...prev.filter((_, i) => i !== existingIdx)];
        writeLocalSimAlerts(next);
        return next;
      }
      const next = [item, ...prev];
      writeLocalSimAlerts(next);
      return next;
    });
  }, []);

  const toggleSimAlert = useCallback(async (id: string, active?: boolean) => {
    setSimAlerts((prev) => {
      const next = prev.map((a) =>
        a.id === id
          ? {
              ...a,
              active: active !== undefined ? active : !a.active,
              triggeredAtMs: active === true ? undefined : a.triggeredAtMs,
            }
          : a
      );
      writeLocalSimAlerts(next);
      return next;
    });
  }, []);

  const triggerSimAlert = useCallback(async (id: string) => {
    setSimAlerts((prev) => {
      const next = prev.map((a) =>
        a.id === id ? { ...a, active: false, triggeredAtMs: Date.now() } : a
      );
      writeLocalSimAlerts(next);
      return next;
    });
  }, []);

  const deleteSimAlert = useCallback(async (id: string) => {
    setSimAlerts((prev) => {
      const next = prev.filter((a) => a.id !== id);
      writeLocalSimAlerts(next);
      return next;
    });
  }, []);

  const updateSimFund = useCallback(async (cashUsd: number, startingCapitalUsd?: number) => {
    const cleanCash = Math.max(0, Math.min(1000000000, Number(cashUsd)));
    if (!Number.isFinite(cleanCash)) {
      throw new Error('Enter a valid fund amount');
    }
    setSim((prev) => {
      const nextCash = Number(cleanCash.toFixed(2));
      const nextStarting =
        startingCapitalUsd != null && Number.isFinite(startingCapitalUsd) && startingCapitalUsd > 0
          ? Number(Math.max(1, Math.min(1000000000, startingCapitalUsd)).toFixed(2))
          : Math.max(1, Number((prev.startingCapitalUsd + (nextCash - prev.cashUsd)).toFixed(2)));
      const next: LocalSimState = {
        ...prev,
        cashUsd: nextCash,
        startingCapitalUsd: nextStarting,
      };
      writeLocalSim(next);
      return next;
    });
  }, []);

  const resetSimAccount = useCallback(async (startingCapitalUsd = DEFAULT_SIM_CAPITAL_USD) => {
    const parsed = Number(startingCapitalUsd);
    const cap = Number.isFinite(parsed)
      ? Math.max(1, Math.min(1000000000, Number(parsed.toFixed(2))))
      : DEFAULT_SIM_CAPITAL_USD;
    const next: LocalSimState = {
      cashUsd: cap,
      startingCapitalUsd: cap,
      trades: [],
      orders: [],
    };
    setSim(next);
    writeLocalSim(next);
  }, []);

  const addWatchlistItem = useCallback(async (input: AddWatchlistInput) => {
    const symbol = input.symbol.trim().toUpperCase().slice(0, 32);
    if (!symbol) return;

    const label = cleanStr(input.label, 100);
    const alertAbove = cleanPosNum(input.alertAbove);
    const alertBelow = cleanPosNum(input.alertBelow);
    const notes = cleanStr(input.notes, 200);
    const id = makeSafeId('wl');

    setWatchlist((prev) => {
      if (prev.some((w) => w.symbol.toUpperCase() === symbol && w.source === input.source)) {
        return prev;
      }
      const item: WatchlistEntry = {
        id,
        symbol,
        source: input.source,
        label,
        alertAbove,
        alertBelow,
        notes,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      const next = [item, ...prev];
      writeLocalWatchlist(next);
      return next;
    });
  }, []);

  const updateWatchlistItem = useCallback(
    async (
      id: string,
      patch: { label?: string; alertAbove?: number | null; alertBelow?: number | null; notes?: string }
    ) => {
      setWatchlist((prev) => {
        const next = prev.map((w) =>
          w.id === id
            ? {
                ...w,
                label: patch.label !== undefined ? patch.label : w.label,
                alertAbove: patch.alertAbove === null ? undefined : (patch.alertAbove ?? w.alertAbove),
                alertBelow: patch.alertBelow === null ? undefined : (patch.alertBelow ?? w.alertBelow),
                notes: patch.notes !== undefined ? patch.notes : w.notes,
                updatedAtMs: Date.now(),
              }
            : w
        );
        writeLocalWatchlist(next);
        return next;
      });
    },
    []
  );

  const removeWatchlistItem = useCallback(async (id: string) => {
    setWatchlist((prev) => {
      const next = prev.filter((w) => w.id !== id);
      writeLocalWatchlist(next);
      return next;
    });
  }, []);

  const applySheetSyncPull = useCallback(
    (payload: {
      cryptoHoldings: PortfolioHoldingItem[];
      cryptoSimTrades: SimTradeItem[];
      watchlist: WatchlistEntry[];
    }) => {
      setHoldings((prev) => {
        const nonCrypto = prev.filter((h) => !isCryptoHolding(h));
        const next = [...payload.cryptoHoldings, ...nonCrypto];
        writeLocalPortfolio(next);
        return next;
      });

      setSim((prev) => {
        const nonCryptoTrades = prev.trades.filter((t) => !isCryptoSimTrade(t));
        const nextTrades = [...payload.cryptoSimTrades, ...nonCryptoTrades];
        const nextSim: LocalSimState = {
          ...prev,
          trades: nextTrades,
        };
        writeLocalSim(nextSim);
        return nextSim;
      });

      setWatchlist(() => {
        const next = [...payload.watchlist];
        writeLocalWatchlist(next);
        return next;
      });
    },
    []
  );

  const value = useMemo<AppDataContextValue>(
    () => ({
      holdings,
      simCashUsd: sim.cashUsd,
      simStartingCapitalUsd: sim.startingCapitalUsd,
      simTrades: sim.trades,
      simOrders: sim.orders,
      simAlerts,
      watchlist,
      addHolding,
      updateHolding,
      deleteHolding,
      openSimTrade,
      scaleInSimTrade,
      partialCloseSimTrade,
      updateSimTradeTargets,
      closeSimTrade,
      deleteSimTrade,
      placeSimOrder,
      cancelSimOrder,
      fillSimOrder,
      addSimAlert,
      toggleSimAlert,
      triggerSimAlert,
      deleteSimAlert,
      updateSimFund,
      resetSimAccount,
      addWatchlistItem,
      updateWatchlistItem,
      removeWatchlistItem,
      applySheetSyncPull,
    }),
    [
      holdings,
      sim.cashUsd,
      sim.startingCapitalUsd,
      sim.trades,
      sim.orders,
      simAlerts,
      watchlist,
      addHolding,
      updateHolding,
      deleteHolding,
      openSimTrade,
      scaleInSimTrade,
      partialCloseSimTrade,
      updateSimTradeTargets,
      closeSimTrade,
      deleteSimTrade,
      placeSimOrder,
      cancelSimOrder,
      fillSimOrder,
      addSimAlert,
      toggleSimAlert,
      triggerSimAlert,
      deleteSimAlert,
      updateSimFund,
      resetSimAccount,
      addWatchlistItem,
      updateWatchlistItem,
      removeWatchlistItem,
      applySheetSyncPull,
    ]
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
};

export function useAppData(): AppDataContextValue {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error('useAppData must be used inside AppDataProvider');
  return ctx;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Unexpected application error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('TrackerDesk ErrorBoundary:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      const isStaleChunk =
        this.state.message.includes('Failed to fetch dynamically imported module') ||
        this.state.message.includes('error loading dynamically imported module') ||
        this.state.message.includes('Importing a module script failed') ||
        this.state.message.includes('ChunkLoadError');
      return (
        <div className="min-h-screen flex items-center justify-center bg-[var(--page)] text-[var(--text)] p-6">
          <div className="td-card p-6 max-w-md w-full space-y-3">
            <h2 className="text-base font-bold text-rose-600 dark:text-rose-400">
              {isStaleChunk ? 'New version available' : 'Something went wrong'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 font-mono break-words">
              {isStaleChunk
                ? 'A newer deployment is live, so this view needs a quick reload to load the latest files.'
                : this.state.message}
            </p>
            <div className="flex items-center gap-2">
              {!isStaleChunk && (
                <button
                  type="button"
                  onClick={() => this.setState({ hasError: false, message: '' })}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
                >
                  Try again
                </button>
              )}
              <button
                type="button"
                onClick={() => window.location.reload()}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                  isStaleChunk
                    ? 'bg-blue-600 text-white hover:bg-blue-700'
                    : 'border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {isStaleChunk ? 'Reload to update' : 'Reload workspace'}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
