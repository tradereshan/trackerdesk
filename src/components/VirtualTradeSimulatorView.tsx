import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarClock,
  Download,
  Edit3,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  FastInfoRow,
  PageSheetTable,
  SimPrefillTarget,
  SimTradeItem,
  SymbolSource,
} from '../types';
import {
  LiveQuoteResult,
  detectAssetCurrency,
  fetchLiveQuote,
  findSnapshotQuote,
  getUsdInrRate,
} from '../services/liveQuote';
import { subscribeMiniTickers } from '../services/binanceWs';
import { useAppData } from '../contexts/AppDataContext';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { downloadLocal, istStamp } from '../utils/format';
import {
  analyzePortfolioCorrelation,
  computeCrossLiqPrice,
  computeDailyPnlSummary,
  computeIsolatedLiqPrice,
  playPriceAlertChime,
} from '../utils/simAnalytics';
import { computeSimTradeMtm } from '../utils/quickTrade';
import { lazyWithRetry } from '../utils/lazyWithRetry';

const SimDcaPlannerPanel = lazyWithRetry(() =>
  import('./SimDcaPlannerPanel').then((m) => ({ default: m.SimDcaPlannerPanel }))
);
const SimAnalyticsJournalPanel = lazyWithRetry(() =>
  import('./SimAnalyticsJournalPanel').then((m) => ({ default: m.SimAnalyticsJournalPanel }))
);
const SimAlertsPanel = lazyWithRetry(() =>
  import('./SimAlertsPanel').then((m) => ({ default: m.SimAlertsPanel }))
);
import {
  findImminentHighEvents,
  formatMacroCountdown,
  useMacroCalendarEvents,
} from '../services/macroCalendar';

interface VirtualTradeSimulatorViewProps {
  snapshotRows: FastInfoRow[];
  initialSymbol?: SimPrefillTarget | null;
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onToast?: (msg: string) => void;
}

const PRESETS: { sym: string; src: SymbolSource; label: string }[] = [
  { sym: 'BTCUSDT', src: 'bn', label: 'BTC' },
  { sym: 'ETHUSDT', src: 'bn', label: 'ETH' },
  { sym: 'SOLUSDT', src: 'bn', label: 'SOL' },
  { sym: 'RELIANCE', src: 'nse', label: 'RELIANCE' },
  { sym: 'TCS', src: 'nse', label: 'TCS' },
  { sym: 'AAPL', src: 'yf', label: 'AAPL' },
  { sym: 'NVDA', src: 'yf', label: 'NVDA' },
  { sym: 'GC=F', src: 'yf', label: 'GOLD' },
  { sym: '^NSEI', src: 'yf', label: 'NIFTY50' },
];

const LEVERAGE_OPTIONS = [1, 10, 25, 50, 75, 100, 150, 200, 250, 500, 1000] as const;

const SCENARIO_MIN_PCT = -0.5; // -50%
const SCENARIO_MAX_PCT = 0.2; // +20%
const MAX_LADDER_ROWS = 220;
const GUARDRAILS_KEY = 'trackerdesk-sim-guardrails-v1';

interface RiskGuardrailsConfig {
  enabled: boolean;
  maxRiskPerTradePct: number;
  maxDailyLossPct: number;
  maxOpenPositions: number;
  requireStopLoss: boolean;
}

const DEFAULT_GUARDRAILS: RiskGuardrailsConfig = {
  enabled: true,
  maxRiskPerTradePct: 3,
  maxDailyLossPct: 10,
  maxOpenPositions: 6,
  requireStopLoss: false,
};

function readGuardrails(): RiskGuardrailsConfig {
  try {
    const raw = window.localStorage.getItem(GUARDRAILS_KEY);
    if (!raw) return DEFAULT_GUARDRAILS;
    const p = JSON.parse(raw) as Partial<RiskGuardrailsConfig>;
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_GUARDRAILS.enabled,
      maxRiskPerTradePct:
        typeof p.maxRiskPerTradePct === 'number' && p.maxRiskPerTradePct > 0
          ? p.maxRiskPerTradePct
          : DEFAULT_GUARDRAILS.maxRiskPerTradePct,
      maxDailyLossPct:
        typeof p.maxDailyLossPct === 'number' && p.maxDailyLossPct > 0
          ? p.maxDailyLossPct
          : DEFAULT_GUARDRAILS.maxDailyLossPct,
      maxOpenPositions:
        typeof p.maxOpenPositions === 'number' && p.maxOpenPositions >= 1
          ? Math.floor(p.maxOpenPositions)
          : DEFAULT_GUARDRAILS.maxOpenPositions,
      requireStopLoss:
        typeof p.requireStopLoss === 'boolean'
          ? p.requireStopLoss
          : DEFAULT_GUARDRAILS.requireStopLoss,
    };
  } catch {
    return DEFAULT_GUARDRAILS;
  }
}

interface PriceStepProfile {
  options: number[];
  defaultStep: number;
}

function getPriceStepProfile(symbol: string, refPrice?: number): PriceStepProfile {
  const s = symbol.trim().toUpperCase();
  const p = refPrice != null && Number.isFinite(refPrice) && refPrice > 0 ? refPrice : undefined;

  if (s.startsWith('BTC') || (p != null && p >= 25000)) {
    return {
      options: [50, 100, 500, 1000, 2000, 5000, 10000],
      defaultStep: 1000,
    };
  }
  if (p != null && p >= 10000) {
    return {
      options: [25, 50, 100, 250, 500, 1000, 2500],
      defaultStep: 500,
    };
  }
  if (p != null && p >= 1500) {
    return {
      options: [5, 10, 25, 50, 100, 250, 500],
      defaultStep: 100,
    };
  }
  if (p != null && p >= 200) {
    return {
      options: [1, 2, 5, 10, 25, 50, 100],
      defaultStep: 10,
    };
  }
  if (p != null && p >= 20) {
    return {
      options: [0.5, 1, 2, 5, 10, 25, 50],
      defaultStep: 2,
    };
  }
  if (p != null && p >= 1) {
    return {
      options: [0.05, 0.1, 0.25, 0.5, 1, 2, 5],
      defaultStep: 0.25,
    };
  }
  if (p != null && p > 0) {
    return {
      options: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5],
      defaultStep: 0.025,
    };
  }
  return {
    options: [5, 10, 25, 50, 100, 250, 500],
    defaultStep: 25,
  };
}

function roundPriceClean(p: number): number {
  if (!Number.isFinite(p) || p <= 0) return 0;
  if (p >= 1000) return Number(p.toFixed(2));
  if (p >= 10) return Number(p.toFixed(2));
  if (p >= 1) return Number(p.toFixed(4));
  return Number(p.toFixed(6));
}

function fmtUsd(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPrice(v: number, cur: 'USD' | 'INR'): string {
  const abs = Math.abs(v);
  const dec = abs >= 1000 ? 2 : abs >= 10 ? 2 : 4;
  return `${cur === 'INR' ? '₹' : '$'}${v.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: dec,
  })}`;
}

interface ScenarioRung {
  price: number;
  movePct: number;
  primaryPnlUsd: number;
  primaryRoePct: number;
  deltaFromLiveUsd: number;
  deltaRoePct: number;
  pnlUsd: number;
  roePct: number;
  projectedEquityUsd: number;
  accountReturnPct: number;
  isLiq: boolean;
  tags: string[];
  isAnchor: boolean;
}

export const VirtualTradeSimulatorView: React.FC<VirtualTradeSimulatorViewProps> = ({
  snapshotRows,
  initialSymbol,
  onSelectSymbol,
  onToast,
}) => {
  const {
    simCashUsd,
    simStartingCapitalUsd,
    simTrades,
    simOrders,
    simAlerts,
    holdings,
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
    deleteSimAlert,
    updateSimFund,
    resetSimAccount,
  } = useAppData();

  const usdInr = useMemo(() => getUsdInrRate(snapshotRows), [snapshotRows]);

  // Order Ticket State
  const [sym, setSym] = useState(initialSymbol?.sym || 'BTCUSDT');
  const [src, setSrc] = useState<SymbolSource>(initialSymbol?.src || 'bn');
  const [side, setSide] = useState<'LONG' | 'SHORT'>(initialSymbol?.side || 'LONG');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT' | 'STOP_CONDITIONAL'>('MARKET');
  const [marginMode, setMarginMode] = useState<'ISOLATED' | 'CROSS'>('ISOLATED');
  const [entryPrice, setEntryPrice] = useState(
    initialSymbol?.entryPrice != null ? String(initialSymbol.entryPrice) : ''
  );
  const [entryPriceManual, setEntryPriceManual] = useState(
    initialSymbol?.entryPrice != null
  );
  const [qty, setQty] = useState('');
  const [leverage, setLeverage] = useState<number>(10);
  const [feeRatePct, setFeeRatePct] = useState<string>('0.04');
  const [fundingRatePct, setFundingRatePct] = useState<string>('0.01');
  const [stopLoss, setStopLoss] = useState(
    initialSymbol?.stopLoss != null ? String(initialSymbol.stopLoss) : ''
  );
  const [takeProfit, setTakeProfit] = useState(
    initialSymbol?.takeProfit != null ? String(initialSymbol.takeProfit) : ''
  );
  const [advancedExitOpen, setAdvancedExitOpen] = useState(false);
  const [tp1Price, setTp1Price] = useState('');
  const [tp1ClosePct, setTp1ClosePct] = useState('50');
  const [moveSlToBeOnTp1, setMoveSlToBeOnTp1] = useState(true);
  const [trailingStopPct, setTrailingStopPct] = useState('');
  const [notes, setNotes] = useState('');
  const [ticketBusy, setTicketBusy] = useState(false);

  // Market quotes cache
  const [quotes, setQuotes] = useState<Map<string, LiveQuoteResult>>(new Map());
  const [refreshing, setRefreshing] = useState(false);

  // Fund editor & reset confirmation panel state (avoids window.confirm)
  const [fundEditOpen, setFundEditOpen] = useState(false);
  const [fundInput, setFundInput] = useState<string>('');
  const [resetOpen, setResetOpen] = useState(false);
  const [resetCap, setResetCap] = useState<string>('100000');

  // Target edit state
  const [editingTradeId, setEditingTradeId] = useState<string | null>(null);
  const [editSl, setEditSl] = useState('');
  const [editTp, setEditTp] = useState('');
  const [editTp1, setEditTp1] = useState('');
  const [editTrailPct, setEditTrailPct] = useState('');

  // Auto SL/TP/Trailing/Limit trigger monitor
  const [autoExecuteTargets, setAutoExecuteTargets] = useState(true);
  const autoClosingIdsRef = useRef<Set<string>>(new Set());
  const fillingOrderIdsRef = useRef<Set<string>>(new Set());

  // Desk sub-section tabs
  const [deskTab, setDeskTab] = useState<'positions' | 'dca' | 'journal' | 'alerts'>('positions');

  // Pre-trade Risk Guardrails
  const [guardrails, setGuardrails] = useState<RiskGuardrailsConfig>(readGuardrails);
  const [guardrailsOpen, setGuardrailsOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(GUARDRAILS_KEY, JSON.stringify(guardrails));
    } catch {
      // ignore quota
    }
  }, [guardrails]);

  // Price Range Return Simulator (-50% to +20% with price-scaled steps)
  const [scenarioTargetId, setScenarioTargetId] = useState<string>('ticket');
  const [scenarioTargetManual, setScenarioTargetManual] = useState<boolean>(false);
  const [forecastBase, setForecastBase] = useState<'buy' | 'live'>('buy');
  const [priceStep, setPriceStep] = useState<number>(
    () => getPriceStepProfile(initialSymbol?.sym || 'BTCUSDT').defaultStep
  );
  const [manualStepLocked, setManualStepLocked] = useState(false);
  const [whatIfPrice, setWhatIfPrice] = useState<number | null>(null);

  useEffect(() => {
    if (initialSymbol) {
      setSym(initialSymbol.sym);
      setSrc(initialSymbol.src);
      if (initialSymbol.side) setSide(initialSymbol.side);
      if (initialSymbol.entryPrice != null) {
        setEntryPrice(String(initialSymbol.entryPrice));
        setEntryPriceManual(true);
        setScenarioTargetId('ticket');
        setScenarioTargetManual(true);
      } else if (initialSymbol.mode !== 'levels') {
        setEntryPriceManual(false);
        setScenarioTargetManual(false);
      }
      if (initialSymbol.stopLoss != null) {
        setStopLoss(String(initialSymbol.stopLoss));
        setScenarioTargetId('ticket');
        setScenarioTargetManual(true);
      }
      if (initialSymbol.takeProfit != null) {
        setTakeProfit(String(initialSymbol.takeProfit));
        setScenarioTargetId('ticket');
        setScenarioTargetManual(true);
      }
      setManualStepLocked(false);
    }
  }, [initialSymbol]);

  const loadTicketQuote = useCallback(
    async (targetSym: string, targetSrc: SymbolSource, force = false) => {
      const clean = targetSym.trim().toUpperCase();
      if (!clean) return;
      const q = await fetchLiveQuote(clean, targetSrc, snapshotRows, force);
      if (q) {
        setQuotes((prev) => {
          const next = new Map(prev);
          next.set(`${targetSrc}:${clean}`, q);
          return next;
        });
        if (!entryPriceManual) {
          setEntryPrice(String(q.price));
        }
      }
    },
    [snapshotRows, entryPriceManual]
  );

  // Auto-load live price when switching ticket symbol
  useEffect(() => {
    if (initialSymbol?.entryPrice == null) {
      setEntryPriceManual(false);
    }
    loadTicketQuote(sym, src, false);
  }, [sym, src, loadTicketQuote, initialSymbol?.entryPrice]);

  const openTrades = useMemo(() => simTrades.filter((t) => t.status === 'OPEN'), [simTrades]);
  const closedTrades = useMemo(() => simTrades.filter((t) => t.status === 'CLOSED'), [simTrades]);

  // Auto-select real bought position (Open Sim Trade or Portfolio Holding) for forecasting unless user manually picks another target
  useEffect(() => {
    if (scenarioTargetManual) return;
    if (initialSymbol) {
      const initClean = initialSymbol.sym.trim().toUpperCase();
      const matchOpen = openTrades.find(
        (t) => t.symbol.toUpperCase() === initClean && t.source === initialSymbol.src
      );
      if (matchOpen) {
        setScenarioTargetId(matchOpen.id);
        return;
      }
      const matchHolding = holdings.find(
        (h) => h.symbol.toUpperCase() === initClean && h.source === initialSymbol.src
      );
      if (matchHolding) {
        setScenarioTargetId(`holding:${matchHolding.id}`);
        return;
      }
    }
    if (openTrades.length > 0) {
      setScenarioTargetId(openTrades[0].id);
    } else if (holdings.length > 0) {
      setScenarioTargetId(`holding:${holdings[0].id}`);
    } else {
      setScenarioTargetId('ticket');
    }
  }, [scenarioTargetManual, initialSymbol, openTrades, holdings]);

  // Reset scenario target cleanly if referenced open trade or holding was deleted/closed
  useEffect(() => {
    if (scenarioTargetId === 'ticket') return;
    const isHoldingTarget = scenarioTargetId.startsWith('holding:');
    const exists = isHoldingTarget
      ? holdings.some((h) => `holding:${h.id}` === scenarioTargetId)
      : openTrades.some((t) => t.id === scenarioTargetId);
    if (!exists) {
      setScenarioTargetManual(false);
      if (openTrades.length > 0) {
        setScenarioTargetId(openTrades[0].id);
      } else if (holdings.length > 0) {
        setScenarioTargetId(`holding:${holdings[0].id}`);
      } else {
        setScenarioTargetId('ticket');
      }
    }
  }, [scenarioTargetId, openTrades, holdings]);

  const { events: macroEvents } = useMacroCalendarEvents(true);
  const [macroNowMs, setMacroNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setMacroNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const imminentMacro = useMemo(
    () => findImminentHighEvents(macroEvents, sym, src, macroNowMs, 120),
    [macroEvents, sym, src, macroNowMs]
  );

  const openPositionsMacroAlerts = useMemo(() => {
    if (!macroEvents.length || !openTrades.length) return [];
    const seen = new Set<string>();
    const hits: { symbol: string; eventTitle: string; country: string; epoch: number }[] = [];
    for (const t of openTrades) {
      const check = findImminentHighEvents(macroEvents, t.symbol, t.source, macroNowMs, 60);
      if (check.urgentCount > 0 && check.imminent[0]) {
        const key = `${t.symbol}:${check.imminent[0].title}`;
        if (!seen.has(key)) {
          seen.add(key);
          hits.push({
            symbol: t.symbol,
            eventTitle: check.imminent[0].title,
            country: check.imminent[0].country,
            epoch: check.imminent[0].epoch,
          });
        }
      }
    }
    return hits;
  }, [macroEvents, openTrades, macroNowMs]);

  const refreshAllQuotes = useCallback(
    async (force = false) => {
      setRefreshing(true);
      try {
        const targets = new Map<string, { sym: string; src: SymbolSource }>();
        targets.set(`${src}:${sym.trim().toUpperCase()}`, { sym: sym.trim().toUpperCase(), src });
        for (const t of openTrades) {
          targets.set(`${t.source}:${t.symbol.toUpperCase()}`, { sym: t.symbol, src: t.source });
        }
        for (const o of simOrders) {
          targets.set(`${o.source}:${o.symbol.toUpperCase()}`, { sym: o.symbol, src: o.source });
        }
        for (const h of holdings) {
          targets.set(`${h.source}:${h.symbol.toUpperCase()}`, { sym: h.symbol, src: h.source });
        }
        const results = await Promise.all(
          [...targets.values()].map(async (item) => {
            const q = await fetchLiveQuote(item.sym, item.src, snapshotRows, force);
            return [`${item.src}:${item.sym.toUpperCase()}`, q] as const;
          })
        );
        setQuotes((prev) => {
          const next = new Map(prev);
          for (const [k, q] of results) {
            if (q) next.set(k, q);
          }
          return next;
        });
      } finally {
        setRefreshing(false);
      }
    },
    [openTrades, simOrders, holdings, src, sym, snapshotRows]
  );

  useEffect(() => {
    const trackedItems = [
      ...openTrades.map((t) => ({ symbol: t.symbol, source: t.source })),
      ...simOrders.map((o) => ({ symbol: o.symbol, source: o.source })),
      ...holdings.map((h) => ({ symbol: h.symbol, source: h.source })),
    ];
    if (!trackedItems.length) return;
    let cancelled = false;
    setQuotes((prev) => {
      const next = new Map(prev);
      for (const item of trackedItems) {
        const snap = findSnapshotQuote(item.symbol, item.source, snapshotRows);
        if (snap) next.set(`${item.source}:${item.symbol.toUpperCase()}`, snap);
      }
      return next;
    });
    Promise.all(
      trackedItems.map(async (item) => {
        const q = await fetchLiveQuote(item.symbol, item.source, snapshotRows, false);
        return [`${item.source}:${item.symbol.toUpperCase()}`, q] as const;
      })
    ).then((res) => {
      if (cancelled) return;
      setQuotes((prev) => {
        const next = new Map(prev);
        for (const [k, q] of res) {
          if (q) next.set(k, q);
        }
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [openTrades, simOrders, holdings, snapshotRows]);

  const bnTrackedKey = useMemo(() => {
    const syms = new Set<string>();
    if (src === 'bn' && sym.trim()) syms.add(sym.trim().toUpperCase());
    for (const t of openTrades) {
      if (t.source === 'bn' && t.symbol.trim()) syms.add(t.symbol.trim().toUpperCase());
    }
    for (const o of simOrders) {
      if (o.source === 'bn' && o.symbol.trim()) syms.add(o.symbol.trim().toUpperCase());
    }
    for (const h of holdings) {
      if (h.source === 'bn' && h.symbol.trim()) syms.add(h.symbol.trim().toUpperCase());
    }
    return [...syms].sort().join(',');
  }, [src, sym, openTrades, simOrders, holdings]);

  // Real-time Binance !miniTicker@arr WebSocket price stream for simulated positions, orders & holdings
  useEffect(() => {
    if (!bnTrackedKey) return;
    const targetSyms = bnTrackedKey.split(',').filter(Boolean);
    return subscribeMiniTickers((snap) => {
      setQuotes((prev) => {
        let dirty = false;
        const next = new Map(prev);
        for (const symUpper of targetSyms) {
          const tick = snap.get(symUpper);
          if (!tick) continue;
          const k = `bn:${symUpper}`;
          const old = next.get(k);
          if (old && old.price === tick.price) continue;
          dirty = true;
          next.set(k, {
            symbol: symUpper,
            source: 'bn',
            price: tick.price,
            changePct: tick.chgPct24h,
            currency: 'USD',
            at: tick.eventTime || Date.now(),
          });
        }
        return dirty ? next : prev;
      });
    });
  }, [bnTrackedKey]);

  // Background 15s refresh for non-Binance instruments (NSE / Yahoo) so live marks stay fresh
  useEffect(() => {
    const needsPoll =
      src !== 'bn' ||
      openTrades.some((t) => t.source !== 'bn') ||
      simOrders.some((o) => o.source !== 'bn') ||
      holdings.some((h) => h.source !== 'bn');
    if (!needsPoll) return;
    const timer = window.setInterval(() => {
      void refreshAllQuotes(false);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [src, openTrades, simOrders, holdings, refreshAllQuotes]);

  const ticketCur = useMemo(() => detectAssetCurrency(sym, src), [sym, src]);
  const fxDivisor = ticketCur === 'INR' ? usdInr : 1;
  const ticketLiveQuote =
    quotes.get(`${src}:${sym.trim().toUpperCase()}`) ?? findSnapshotQuote(sym, src, snapshotRows);

  // Keep ticket Fill Price synced to live quote unless user manually overrode it
  useEffect(() => {
    if (!entryPriceManual && ticketLiveQuote?.price && ticketLiveQuote.price > 0) {
      setEntryPrice(String(ticketLiveQuote.price));
    }
  }, [entryPriceManual, ticketLiveQuote?.price]);

  const feePctNum = Math.max(0, Math.min(2, Number(feeRatePct) || 0));
  const fundingPctNum = Math.max(0, Math.min(2, Number(fundingRatePct) || 0));

  const ticketPreview = useMemo(() => {
    const p = Number(entryPrice);
    const q = Number(qty);
    if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(q) || q <= 0) {
      return null;
    }
    const notionalUsd = (p * q) / fxDivisor;
    const marginUsd = notionalUsd / leverage;
    const entryFeeUsd = (notionalUsd * feePctNum) / 100;
    const roundTurnFeeUsd = entryFeeUsd * 2;
    const dailyFundingUsd = (notionalUsd * fundingPctNum * 3) / 100; // 3 x 8h windows
    const sl = Number(stopLoss);
    const tp = Number(takeProfit);
    const riskDist = Number.isFinite(sl) && sl > 0 ? Math.abs(p - sl) : null;
    const rewardDist = Number.isFinite(tp) && tp > 0 ? Math.abs(tp - p) : null;
    const riskUsd = riskDist != null ? (riskDist * q) / fxDivisor : null;
    const rewardUsd = rewardDist != null ? (rewardDist * q) / fxDivisor : null;
    const rr = riskDist && rewardDist ? rewardDist / riskDist : null;
    const isoLiqPrice = computeIsolatedLiqPrice({
      side,
      entryPrice: p,
      qty: q,
      leverage,
      marginUsedUsd: marginUsd,
      availableCashUsd: Math.max(0, simCashUsd - marginUsd),
      fxDivisor,
    });
    const crossLiqPrice = computeCrossLiqPrice({
      side,
      entryPrice: p,
      qty: q,
      leverage,
      marginUsedUsd: marginUsd,
      availableCashUsd: Math.max(0, simCashUsd - marginUsd),
      fxDivisor,
    });
    const liqPrice = marginMode === 'CROSS' ? crossLiqPrice : isoLiqPrice;
    return {
      notionalUsd,
      marginUsd,
      entryFeeUsd,
      roundTurnFeeUsd,
      dailyFundingUsd,
      riskUsd,
      rewardUsd,
      rr,
      liqPrice,
      isoLiqPrice,
      crossLiqPrice,
    };
  }, [
    entryPrice,
    qty,
    fxDivisor,
    leverage,
    feePctNum,
    fundingPctNum,
    stopLoss,
    takeProfit,
    side,
    simCashUsd,
    marginMode,
  ]);

  const sizeByCashPct = (pct: number) => {
    const p = Number(entryPrice);
    if (!Number.isFinite(p) || p <= 0) return;
    const allocUsd = simCashUsd * pct * leverage;
    const targetQty = (allocUsd * fxDivisor) / p;
    setQty(targetQty >= 10 ? targetQty.toFixed(2) : targetQty.toFixed(4));
  };

  const applySlPct = (pct: number) => {
    const p = Number(entryPrice);
    if (!Number.isFinite(p) || p <= 0) return;
    const targetSl = side === 'LONG' ? p * (1 - pct) : p * (1 + pct);
    setStopLoss(String(roundPriceClean(targetSl)));
  };

  const applyTpPct = (pct: number) => {
    const p = Number(entryPrice);
    if (!Number.isFinite(p) || p <= 0) return;
    const targetTp = side === 'LONG' ? p * (1 + pct) : p * (1 - pct);
    setTakeProfit(String(roundPriceClean(targetTp)));
  };

  const applyTpByR = (rMult: number) => {
    const p = Number(entryPrice);
    const sl = Number(stopLoss);
    if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(sl) || sl <= 0 || sl === p) {
      onToast?.('Set a Stop Loss first to compute R-multiple Take Profit.');
      return;
    }
    const riskDist = Math.abs(p - sl);
    const targetTp = side === 'LONG' ? p + riskDist * rMult : p - riskDist * rMult;
    if (targetTp > 0) setTakeProfit(String(roundPriceClean(targetTp)));
  };

  const handleOpenTrade = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sym.trim().toUpperCase();
    const p = Number(entryPrice);
    const q = Number(qty);
    if (!clean || !Number.isFinite(p) || p <= 0 || !Number.isFinite(q) || q <= 0 || !ticketPreview) {
      onToast?.('Enter valid entry price and quantity.');
      return;
    }
    const totalOutlay =
      orderType === 'MARKET'
        ? ticketPreview.marginUsd + ticketPreview.entryFeeUsd
        : ticketPreview.marginUsd;
    if (totalOutlay > simCashUsd + 0.01) {
      onToast?.('Insufficient virtual buying power for this margin & fee requirement.');
      return;
    }
    if (guardrails.enabled && guardrailStatus.breaches.length > 0) {
      onToast?.(`Risk Guardrail blocked order: ${guardrailStatus.breaches[0]}`);
      return;
    }
    const tp1Num = tp1Price.trim() ? Number(tp1Price) : undefined;
    const tp1PctNum = tp1ClosePct.trim() ? Number(tp1ClosePct) : 50;
    const trailNum = trailingStopPct.trim() ? Number(trailingStopPct) : undefined;

    setTicketBusy(true);
    try {
      if (orderType === 'MARKET') {
        await openSimTrade({
          symbol: clean,
          source: src,
          side,
          qty: q,
          entryPrice: p,
          stopLoss: stopLoss.trim() ? Number(stopLoss) : undefined,
          takeProfit: takeProfit.trim() ? Number(takeProfit) : undefined,
          leverage,
          marginMode,
          feePaidUsd: Number(ticketPreview.entryFeeUsd.toFixed(2)),
          fundingRatePer8h: fundingPctNum,
          tp1Price: tp1Num && tp1Num > 0 ? tp1Num : undefined,
          tp1ClosePct: tp1Num && tp1Num > 0 ? tp1PctNum : undefined,
          moveSlToBeOnTp1,
          trailingStopPct: trailNum && trailNum > 0 ? trailNum : undefined,
          marginUsedUsd: Number(ticketPreview.marginUsd.toFixed(2)),
          currency: ticketCur,
          notes: notes.trim() || undefined,
        });
        onToast?.(
          `Executed ${marginMode.toLowerCase()} ${side} ${q} ${clean} @ ${fmtPrice(p, ticketCur)}`
        );
      } else {
        await placeSimOrder({
          symbol: clean,
          source: src,
          side,
          orderType,
          triggerPrice: p,
          qty: q,
          leverage,
          marginMode,
          marginReservedUsd: Number(ticketPreview.marginUsd.toFixed(2)),
          feeRatePct: feePctNum,
          fundingRatePer8h: fundingPctNum,
          currency: ticketCur,
          stopLoss: stopLoss.trim() ? Number(stopLoss) : undefined,
          takeProfit: takeProfit.trim() ? Number(takeProfit) : undefined,
          tp1Price: tp1Num && tp1Num > 0 ? tp1Num : undefined,
          tp1ClosePct: tp1Num && tp1Num > 0 ? tp1PctNum : undefined,
          moveSlToBeOnTp1,
          trailingStopPct: trailNum && trailNum > 0 ? trailNum : undefined,
          notes: notes.trim() || undefined,
        });
        onToast?.(
          `Placed ${orderType === 'LIMIT' ? 'Limit' : 'Conditional'} ${side} ${q} ${clean} @ ${fmtPrice(p, ticketCur)}`
        );
      }
      setQty('');
      setStopLoss('');
      setTakeProfit('');
      setTp1Price('');
      setTrailingStopPct('');
      setNotes('');
      setEntryPriceManual(false);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Failed to submit paper order');
    } finally {
      setTicketBusy(false);
    }
  };

  const computeTradeMtmUsd = useCallback(
    (t: SimTradeItem, markPrice: number): number => {
      const diff = t.side === 'LONG' ? markPrice - t.entryPrice : t.entryPrice - markPrice;
      const div = t.currency === 'INR' ? usdInr : 1;
      return (diff * t.qty) / div;
    },
    [usdInr]
  );

  const openEnriched = useMemo(() => {
    return openTrades.map((t) => {
      const q =
        quotes.get(`${t.source}:${t.symbol.toUpperCase()}`) ??
        findSnapshotQuote(t.symbol, t.source, snapshotRows);
      const mark = q?.price ?? t.entryPrice;
      const mtmUsd = computeTradeMtmUsd(t, mark);
      const mtmNet = computeSimTradeMtm(t, mark, usdInr, feePctNum);
      const roePct = mtmNet.roePct;
      const div = t.currency === 'INR' ? usdInr : 1;
      const mode = t.marginMode || 'ISOLATED';
      const isoLiq = computeIsolatedLiqPrice({
        side: t.side,
        entryPrice: t.entryPrice,
        qty: t.qty,
        leverage: t.leverage,
        marginUsedUsd: t.marginUsedUsd,
        availableCashUsd: simCashUsd,
        fxDivisor: div,
      });
      const crossLiq = computeCrossLiqPrice({
        side: t.side,
        entryPrice: t.entryPrice,
        qty: t.qty,
        leverage: t.leverage,
        marginUsedUsd: t.marginUsedUsd,
        availableCashUsd: simCashUsd,
        fxDivisor: div,
      });
      const liqPrice = mode === 'CROSS' ? crossLiq : isoLiq;

      const hitTp1 =
        Boolean(q) &&
        !t.tp1Executed &&
        t.tp1Price != null &&
        ((t.side === 'LONG' && mark >= t.tp1Price) || (t.side === 'SHORT' && mark <= t.tp1Price));
      const hitTp =
        Boolean(q) &&
        t.takeProfit != null &&
        ((t.side === 'LONG' && mark >= t.takeProfit) || (t.side === 'SHORT' && mark <= t.takeProfit));
      const hitSl =
        Boolean(q) &&
        t.stopLoss != null &&
        ((t.side === 'LONG' && mark <= t.stopLoss) || (t.side === 'SHORT' && mark >= t.stopLoss));
      const hitTrail =
        Boolean(q) &&
        t.trailingStopPrice != null &&
        ((t.side === 'LONG' && mark <= t.trailingStopPrice) ||
          (t.side === 'SHORT' && mark >= t.trailingStopPrice));

      return {
        trade: t,
        mark,
        hasLive: Boolean(q),
        mtmUsd,
        netMtmUsd: mtmNet.pnlUsd,
        estFeesUsd: mtmNet.feesUsd,
        estExitFeeUsd: mtmNet.estExitFeeUsd,
        roePct,
        isoLiq,
        crossLiq,
        liqPrice,
        hitTp1,
        hitTp,
        hitSl,
        hitTrail,
      };
    });
  }, [openTrades, quotes, snapshotRows, computeTradeMtmUsd, usdInr, feePctNum, simCashUsd]);

  const holdingsEnriched = useMemo(() => {
    return holdings.map((h) => {
      const q =
        quotes.get(`${h.source}:${h.symbol.toUpperCase()}`) ??
        findSnapshotQuote(h.symbol, h.source, snapshotRows);
      const mark = q?.price ?? h.avgCost;
      const div = h.currency === 'INR' ? usdInr : 1;
      const costUsd = (h.avgCost * h.qty) / div;
      const mtmUsd = ((mark - h.avgCost) * h.qty) / div;
      const roePct = costUsd > 0 ? (mtmUsd / costUsd) * 100 : 0;
      return { holding: h, mark, costUsd, mtmUsd, roePct };
    });
  }, [holdings, quotes, snapshotRows, usdInr]);

  // Monitor Pending Limit / Conditional Orders + Trailing Stop Watermarks + Partial TP1 + Full TP/SL
  useEffect(() => {
    if (simOrders.length > 0) {
      for (const ord of simOrders) {
        if (fillingOrderIdsRef.current.has(ord.id)) continue;
        const q =
          quotes.get(`${ord.source}:${ord.symbol.toUpperCase()}`) ??
          findSnapshotQuote(ord.symbol, ord.source, snapshotRows);
        if (!q || q.price <= 0) continue;
        const mark = q.price;
        const triggered =
          ord.orderType === 'LIMIT'
            ? ord.side === 'LONG'
              ? mark <= ord.triggerPrice
              : mark >= ord.triggerPrice
            : ord.side === 'LONG'
              ? mark >= ord.triggerPrice
              : mark <= ord.triggerPrice;
        if (!triggered) continue;
        fillingOrderIdsRef.current.add(ord.id);
        fillSimOrder(ord, ord.triggerPrice)
          .then(() => {
            playPriceAlertChime();
            onToast?.(
              `Filled ${ord.orderType === 'LIMIT' ? 'Limit' : 'Conditional'} ${ord.side} ${ord.qty} ${ord.symbol} @ ${fmtPrice(ord.triggerPrice, ord.currency)}`
            );
          })
          .catch(() => undefined)
          .finally(() => {
            fillingOrderIdsRef.current.delete(ord.id);
          });
      }
    }

    if (!openEnriched.length) return;

    // Track dynamic trailing stop peak & stop ratchet whenever live quotes advance
    for (const item of openEnriched) {
      if (!item.hasLive) continue;
      const t = item.trade;
      if (t.trailingStopPct && t.trailingStopPct > 0) {
        const curPeak = t.trailingPeakPrice ?? t.entryPrice;
        const improved = t.side === 'LONG' ? item.mark > curPeak : item.mark < curPeak;
        if (improved) {
          const nextTrailStop = roundPriceClean(
            t.side === 'LONG'
              ? item.mark * (1 - t.trailingStopPct / 100)
              : item.mark * (1 + t.trailingStopPct / 100)
          );
          updateSimTradeTargets(t.id, {
            trailingPeakPrice: item.mark,
            trailingStopPrice: nextTrailStop,
          }).catch(() => undefined);
        }
      }
    }

    if (!autoExecuteTargets) return;

    for (const item of openEnriched) {
      const t = item.trade;
      if (autoClosingIdsRef.current.has(t.id)) continue;

      if (item.hitTp1 && t.tp1Price != null) {
        const closePct = t.tp1ClosePct ?? 50;
        const execPrice = t.tp1Price;
        const fullPnlUsd = computeTradeMtmUsd(t, execPrice);
        const partialPnlUsd = fullPnlUsd * (closePct / 100);
        const div = t.currency === 'INR' ? usdInr : 1;
        const exitFeeUsd = (((execPrice * t.qty * (closePct / 100)) / div) * feePctNum) / 100;
        autoClosingIdsRef.current.add(t.id);
        partialCloseSimTrade(t, closePct, execPrice, partialPnlUsd, {
          feeUsd: exitFeeUsd,
          markTp1Executed: true,
          moveSlToBe: Boolean(t.moveSlToBeOnTp1),
        })
          .then(() => {
            playPriceAlertChime();
            onToast?.(
              `TP1 ${closePct}% closed on ${t.symbol} @ ${fmtPrice(execPrice, t.currency)}${
                t.moveSlToBeOnTp1 ? ' · SL moved to BE' : ''
              }`
            );
          })
          .catch(() => undefined)
          .finally(() => {
            autoClosingIdsRef.current.delete(t.id);
          });
        continue;
      }

      if (!item.hitTp && !item.hitSl && !item.hitTrail) continue;
      const reason = item.hitTp ? 'TP' : item.hitTrail ? 'Trailing SL' : 'SL';
      const execPrice = item.hitTp
        ? (t.takeProfit ?? item.mark)
        : item.hitTrail
          ? (t.trailingStopPrice ?? item.mark)
          : (t.stopLoss ?? item.mark);
      const grossPnlUsd = computeTradeMtmUsd(t, execPrice);
      const div = t.currency === 'INR' ? usdInr : 1;
      const exitFeeUsd = (((execPrice * t.qty) / div) * feePctNum) / 100;
      autoClosingIdsRef.current.add(t.id);
      closeSimTrade(t, execPrice, grossPnlUsd, exitFeeUsd)
        .then(() => {
          playPriceAlertChime();
          const netPnl = grossPnlUsd - exitFeeUsd;
          onToast?.(
            `Auto-closed ${t.symbol} @ ${fmtPrice(execPrice, t.currency)} (${reason} hit · ${
              netPnl >= 0 ? '+' : ''
            }${fmtUsd(netPnl)})`
          );
        })
        .catch(() => undefined)
        .finally(() => {
          autoClosingIdsRef.current.delete(t.id);
        });
    }
  }, [
    simOrders,
    quotes,
    snapshotRows,
    fillSimOrder,
    openEnriched,
    autoExecuteTargets,
    computeTradeMtmUsd,
    closeSimTrade,
    partialCloseSimTrade,
    updateSimTradeTargets,
    usdInr,
    feePctNum,
    onToast,
  ]);

  const metrics = useMemo(() => {
    const marginInUse = openTrades.reduce((a, t) => a + t.marginUsedUsd, 0);
    const unrealizedUsd = openEnriched.reduce((a, x) => a + x.netMtmUsd, 0);
    const liquidationUnrealizedUsd = openEnriched.reduce(
      (a, x) => a + (x.mtmUsd - x.estExitFeeUsd),
      0
    );
    const realizedUsd = closedTrades.reduce((a, t) => a + t.realizedPnlUsd, 0);
    const equityUsd = simCashUsd + marginInUse + liquidationUnrealizedUsd;
    const totalReturnPct =
      simStartingCapitalUsd > 0
        ? ((equityUsd - simStartingCapitalUsd) / simStartingCapitalUsd) * 100
        : 0;

    let longNotionalUsd = 0;
    let shortNotionalUsd = 0;
    for (const item of openEnriched) {
      const div = item.trade.currency === 'INR' ? usdInr : 1;
      const notional = (item.mark * item.trade.qty) / div;
      if (item.trade.side === 'LONG') longNotionalUsd += notional;
      else shortNotionalUsd += notional;
    }

    const wins = closedTrades.filter((t) => t.realizedPnlUsd > 0);
    const losses = closedTrades.filter((t) => t.realizedPnlUsd < 0);
    const grossWin = wins.reduce((a, t) => a + t.realizedPnlUsd, 0);
    const grossLoss = Math.abs(losses.reduce((a, t) => a + t.realizedPnlUsd, 0));
    const winRate = closedTrades.length ? (wins.length / closedTrades.length) * 100 : 0;
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;

    return {
      equityUsd,
      marginInUse,
      unrealizedUsd,
      realizedUsd,
      totalReturnPct,
      longNotionalUsd,
      shortNotionalUsd,
      winRate,
      profitFactor,
    };
  }, [openTrades, openEnriched, closedTrades, simCashUsd, simStartingCapitalUsd, usdInr]);

  const dailyPnl = useMemo(() => {
    const markById = new Map(openEnriched.map((o) => [o.trade.id, o.mark]));
    return computeDailyPnlSummary({
      trades: simTrades,
      getOpenMarkPrice: (t) => markById.get(t.id) ?? t.entryPrice,
      startingCapitalUsd: simStartingCapitalUsd,
      usdInr,
      feeRatePct: feePctNum,
    });
  }, [openEnriched, simTrades, simStartingCapitalUsd, usdInr, feePctNum]);

  const correlationWarning = useMemo(() => {
    if (!ticketPreview) return null;
    return analyzePortfolioCorrelation({
      ticketSym: sym,
      ticketSide: side,
      ticketNotionalUsd: ticketPreview.notionalUsd,
      openTrades: openEnriched.map((o) => ({
        symbol: o.trade.symbol,
        side: o.trade.side,
        notionalUsd: (o.mark * o.trade.qty) / (o.trade.currency === 'INR' ? usdInr : 1),
      })),
      holdings,
      usdInr,
      accountEquityUsd: metrics.equityUsd,
    });
  }, [ticketPreview, sym, side, openEnriched, holdings, usdInr, metrics.equityUsd]);

  const guardrailStatus = useMemo(() => {
    const todayNetUsd = dailyPnl.todayNetPnlUsd;
    const baseCap = simStartingCapitalUsd > 0 ? simStartingCapitalUsd : metrics.equityUsd;
    const dailyLossPct =
      baseCap > 0 && todayNetUsd < 0 ? (Math.abs(todayNetUsd) / baseCap) * 100 : 0;
    const ticketRiskPct =
      metrics.equityUsd > 0 && ticketPreview?.riskUsd != null
        ? (ticketPreview.riskUsd / metrics.equityUsd) * 100
        : null;

    const breaches: string[] = [];
    if (guardrails.requireStopLoss && !stopLoss.trim()) {
      breaches.push('Stop Loss required by guardrails');
    }
    if (guardrails.maxOpenPositions > 0 && openTrades.length >= guardrails.maxOpenPositions) {
      breaches.push(`Max open positions (${openTrades.length}/${guardrails.maxOpenPositions}) reached`);
    }
    if (guardrails.maxDailyLossPct > 0 && dailyLossPct >= guardrails.maxDailyLossPct) {
      breaches.push(
        `Daily drawdown -${dailyLossPct.toFixed(1)}% hit -${guardrails.maxDailyLossPct}% limit`
      );
    }
    if (
      guardrails.maxRiskPerTradePct > 0 &&
      ticketRiskPct != null &&
      ticketRiskPct > guardrails.maxRiskPerTradePct
    ) {
      breaches.push(
        `SL risk ${ticketRiskPct.toFixed(1)}% exceeds ${guardrails.maxRiskPerTradePct}% per-trade cap`
      );
    }

    return { dailyLossPct, ticketRiskPct, breaches };
  }, [
    dailyPnl.todayNetPnlUsd,
    metrics.equityUsd,
    simStartingCapitalUsd,
    ticketPreview?.riskUsd,
    guardrails,
    stopLoss,
    openTrades.length,
  ]);

  const sizeByRiskPct = (riskPct: number) => {
    const p = Number(entryPrice);
    const sl = Number(stopLoss);
    if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(sl) || sl <= 0 || sl === p) {
      onToast?.('Set a Stop Loss first to calculate risk-based position size.');
      return;
    }
    const riskBudgetUsd = Math.max(0, metrics.equityUsd) * riskPct;
    const riskPerUnitUsd = Math.abs(p - sl) / fxDivisor;
    if (riskPerUnitUsd <= 0) return;
    let targetQty = riskBudgetUsd / riskPerUnitUsd;
    const maxQtyByMargin = (simCashUsd * leverage * fxDivisor) / p;
    if (targetQty > maxQtyByMargin) {
      targetQty = maxQtyByMargin;
      onToast?.('Capped quantity to maximum available buying power.');
    }
    setQty(targetQty >= 10 ? targetQty.toFixed(2) : targetQty.toFixed(4));
  };

  // Scenario Simulator Subject (Open Position, Portfolio Holding, or Ticket Setup)
  const scenarioSubject = useMemo(() => {
    const selectedOpen =
      scenarioTargetId !== 'ticket' && !scenarioTargetId.startsWith('holding:')
        ? openEnriched.find((o) => o.trade.id === scenarioTargetId)
        : null;

    if (selectedOpen) {
      const t = selectedOpen.trade;
      const div = t.currency === 'INR' ? usdInr : 1;
      const notional = (t.entryPrice * t.qty) / div;
      const margin = t.marginUsedUsd > 0 ? t.marginUsedUsd : notional / t.leverage;
      return {
        mode: 'position' as const,
        tradeId: t.id,
        symbol: t.symbol,
        source: t.source,
        side: t.side,
        entryPrice: t.entryPrice,
        liveMark: selectedOpen.mark,
        qty: t.qty,
        leverage: t.leverage,
        marginMode: (t.marginMode || 'ISOLATED') as 'ISOLATED' | 'CROSS',
        marginUsd: margin,
        fundingRatePer8h: t.fundingRatePer8h ?? fundingPctNum,
        currency: t.currency,
        div,
        stopLoss: t.stopLoss ?? null,
        takeProfit: t.takeProfit ?? null,
        tp1Price: !t.tp1Executed ? (t.tp1Price ?? null) : null,
        trailingStopPrice: t.trailingStopPrice ?? null,
        currentMtmUsd: selectedOpen.mtmUsd,
        isPreviewQty: false,
      };
    }

    const selectedHolding = scenarioTargetId.startsWith('holding:')
      ? holdingsEnriched.find((item) => `holding:${item.holding.id}` === scenarioTargetId)
      : null;

    if (selectedHolding) {
      const h = selectedHolding.holding;
      const div = h.currency === 'INR' ? usdInr : 1;
      return {
        mode: 'holding' as const,
        tradeId: `holding:${h.id}`,
        symbol: h.symbol,
        source: h.source,
        side: 'LONG' as const,
        entryPrice: h.avgCost,
        liveMark: selectedHolding.mark,
        qty: h.qty,
        leverage: 1,
        marginMode: 'ISOLATED' as const,
        marginUsd: selectedHolding.costUsd,
        fundingRatePer8h: 0,
        currency: h.currency,
        div,
        stopLoss: h.stopLoss ?? null,
        takeProfit: h.targetPrice ?? null,
        tp1Price: null,
        trailingStopPrice: null,
        currentMtmUsd: selectedHolding.mtmUsd,
        isPreviewQty: false,
      };
    }

    const parsedEntry = Number(entryPrice);
    const refEntry =
      Number.isFinite(parsedEntry) && parsedEntry > 0
        ? parsedEntry
        : ticketLiveQuote?.price && ticketLiveQuote.price > 0
          ? ticketLiveQuote.price
          : 0;
    const parsedQty = Number(qty);
    const hasExplicitQty = Number.isFinite(parsedQty) && parsedQty > 0;
    const previewQty =
      refEntry > 0 ? (Math.max(100, simCashUsd * 0.1) * leverage * fxDivisor) / refEntry : 0;
    const simQty = hasExplicitQty ? parsedQty : previewQty;
    const simMargin = refEntry > 0 && simQty > 0 ? (refEntry * simQty) / fxDivisor / leverage : 0;
    const slNum = Number(stopLoss);
    const tpNum = Number(takeProfit);
    const tp1Num = Number(tp1Price);

    return {
      mode: 'ticket' as const,
      tradeId: null,
      symbol: sym.trim().toUpperCase() || 'BTCUSDT',
      source: src,
      side,
      entryPrice: refEntry,
      liveMark: ticketLiveQuote?.price ?? refEntry,
      qty: simQty,
      leverage,
      marginMode,
      marginUsd: simMargin,
      fundingRatePer8h: fundingPctNum,
      currency: ticketCur,
      div: fxDivisor,
      stopLoss: Number.isFinite(slNum) && slNum > 0 ? slNum : null,
      takeProfit: Number.isFinite(tpNum) && tpNum > 0 ? tpNum : null,
      tp1Price: Number.isFinite(tp1Num) && tp1Num > 0 ? tp1Num : null,
      trailingStopPrice: null,
      currentMtmUsd: 0,
      isPreviewQty: !hasExplicitQty,
    };
  }, [
    scenarioTargetId,
    openEnriched,
    holdingsEnriched,
    usdInr,
    entryPrice,
    ticketLiveQuote,
    qty,
    simCashUsd,
    leverage,
    marginMode,
    fundingPctNum,
    fxDivisor,
    stopLoss,
    takeProfit,
    tp1Price,
    sym,
    src,
    side,
    ticketCur,
  ]);

  const priceStepProfile = useMemo(() => {
    const buyRef = scenarioSubject.entryPrice > 0 ? scenarioSubject.entryPrice : scenarioSubject.liveMark;
    const liveRef = scenarioSubject.liveMark > 0 ? scenarioSubject.liveMark : scenarioSubject.entryPrice;
    const refForStep = forecastBase === 'buy' ? buyRef : liveRef;
    return getPriceStepProfile(scenarioSubject.symbol, refForStep);
  }, [scenarioSubject.symbol, scenarioSubject.liveMark, scenarioSubject.entryPrice, forecastBase]);

  // Auto-select smart step scaled to symbol price unless user manually picked an option in range
  useEffect(() => {
    if (!manualStepLocked || !priceStepProfile.options.includes(priceStep)) {
      setPriceStep(priceStepProfile.defaultStep);
    }
  }, [priceStepProfile, manualStepLocked, priceStep]);

  // Reset slider position cleanly (prefer live mark inside [-50%, +20%] so real live return highlights immediately)
  const lastScenarioAnchorKeyRef = useRef<string>('');
  useEffect(() => {
    const buyRef = scenarioSubject.entryPrice > 0 ? scenarioSubject.entryPrice : scenarioSubject.liveMark;
    const liveRef = scenarioSubject.liveMark > 0 ? scenarioSubject.liveMark : scenarioSubject.entryPrice;
    const anchorRef = forecastBase === 'buy' ? buyRef : liveRef;
    const liveReady = quotes.has(`${scenarioSubject.source}:${scenarioSubject.symbol.toUpperCase()}`);
    const identityKey = `${scenarioSubject.tradeId ?? 'ticket'}:${scenarioSubject.symbol}:${forecastBase}:${anchorRef > 0 ? 'ready' : 'empty'}:${liveReady ? 'live' : 'init'}`;
    if (lastScenarioAnchorKeyRef.current === identityKey) return;
    lastScenarioAnchorKeyRef.current = identityKey;
    if (anchorRef > 0) {
      const minP = anchorRef * (1 + SCENARIO_MIN_PCT);
      const maxP = anchorRef * (1 + SCENARIO_MAX_PCT);
      const initialTarget =
        liveRef >= minP && liveRef <= maxP ? liveRef : anchorRef;
      setWhatIfPrice(roundPriceClean(initialTarget));
    } else {
      setWhatIfPrice(null);
    }
  }, [scenarioSubject.symbol, scenarioSubject.source, scenarioSubject.tradeId, scenarioSubject.liveMark, scenarioSubject.entryPrice, forecastBase, quotes]);

  const scenarioStats = useMemo(() => {
    const liveRef =
      scenarioSubject.liveMark > 0 ? scenarioSubject.liveMark : scenarioSubject.entryPrice;
    const buyRef =
      scenarioSubject.entryPrice > 0 ? scenarioSubject.entryPrice : liveRef;
    const anchorRef = forecastBase === 'buy' ? buyRef : liveRef;
    if (!Number.isFinite(anchorRef) || anchorRef <= 0 || scenarioSubject.qty <= 0) {
      return null;
    }

    const minP = Math.max(1e-8, anchorRef * (1 + SCENARIO_MIN_PCT)); // -50% from selected base
    const maxP = anchorRef * (1 + SCENARIO_MAX_PCT); // +20% from selected base
    const span = maxP - minP;
    const estSteps = span / priceStep;
    const isWindowed = estSteps > MAX_LADDER_ROWS;
    const activeTarget = whatIfPrice != null ? Math.min(maxP, Math.max(minP, whatIfPrice)) : anchorRef;
    const hasSeparateRef = Math.abs(buyRef - liveRef) / anchorRef > 1e-4;

    const freeCashAfterMargin =
      scenarioSubject.mode === 'ticket'
        ? Math.max(0, simCashUsd - scenarioSubject.marginUsd)
        : simCashUsd;
    const isoLiqPrice =
      scenarioSubject.mode === 'holding'
        ? null
        : computeIsolatedLiqPrice({
            side: scenarioSubject.side,
            entryPrice: buyRef,
            qty: scenarioSubject.qty,
            leverage: scenarioSubject.leverage,
            marginUsedUsd: scenarioSubject.marginUsd,
            availableCashUsd: freeCashAfterMargin,
            fxDivisor: scenarioSubject.div,
          });
    const crossLiqPrice =
      scenarioSubject.mode === 'holding'
        ? null
        : computeCrossLiqPrice({
            side: scenarioSubject.side,
            entryPrice: buyRef,
            qty: scenarioSubject.qty,
            leverage: scenarioSubject.leverage,
            marginUsedUsd: scenarioSubject.marginUsd,
            availableCashUsd: freeCashAfterMargin,
            fxDivisor: scenarioSubject.div,
          });
    const liqPrice = scenarioSubject.marginMode === 'CROSS' ? crossLiqPrice : isoLiqPrice;
    const notionalUsd = (buyRef * scenarioSubject.qty) / scenarioSubject.div;
    const estRoundTurnFeeUsd =
      scenarioSubject.mode === 'holding' ? 0 : ((notionalUsd * feePctNum) / 100) * 2;
    const est24hFundingUsd =
      scenarioSubject.mode === 'holding'
        ? 0
        : (notionalUsd * (scenarioSubject.fundingRatePer8h || 0) * 3) / 100;

    const evalRung = (p: number, tags: string[], isAnchor: boolean): ScenarioRung => {
      const movePct = ((p - anchorRef) / anchorRef) * 100;
      const diffFromLive = scenarioSubject.side === 'LONG' ? p - liveRef : liveRef - p;
      const deltaFromLiveUsd = (diffFromLive * scenarioSubject.qty) / scenarioSubject.div;
      const deltaRoePct =
        scenarioSubject.marginUsd > 0 ? (deltaFromLiveUsd / scenarioSubject.marginUsd) * 100 : 0;

      const diffFromBuy = scenarioSubject.side === 'LONG' ? p - buyRef : buyRef - p;
      const pnlUsd = (diffFromBuy * scenarioSubject.qty) / scenarioSubject.div;
      const roePct = scenarioSubject.marginUsd > 0 ? (pnlUsd / scenarioSubject.marginUsd) * 100 : 0;

      const primaryPnlUsd = forecastBase === 'buy' ? pnlUsd : deltaFromLiveUsd;
      const primaryRoePct = forecastBase === 'buy' ? roePct : deltaRoePct;

      const projectedEquityUsd =
        scenarioSubject.mode === 'position'
          ? metrics.equityUsd + deltaFromLiveUsd
          : scenarioSubject.mode === 'holding'
            ? scenarioSubject.marginUsd + pnlUsd
            : metrics.equityUsd + pnlUsd;
      const accountReturnPct =
        scenarioSubject.mode === 'holding'
          ? roePct
          : simStartingCapitalUsd > 0
            ? ((projectedEquityUsd - simStartingCapitalUsd) / simStartingCapitalUsd) * 100
            : 0;
      const isLiq =
        liqPrice != null
          ? scenarioSubject.side === 'LONG'
            ? p <= liqPrice
            : p >= liqPrice
          : scenarioSubject.leverage > 1 && roePct <= -90;
      return {
        price: p,
        movePct,
        primaryPnlUsd,
        primaryRoePct,
        deltaFromLiveUsd,
        deltaRoePct,
        pnlUsd,
        roePct,
        projectedEquityUsd,
        accountReturnPct,
        isLiq,
        tags,
        isAnchor,
      };
    };

    const priceMap = new Map<string, { price: number; tags: Set<string>; isAnchor: boolean }>();
    const addPoint = (rawP: number, tag?: string, isAnchor = false) => {
      if (!Number.isFinite(rawP) || rawP <= 0) return;
      const rounded = roundPriceClean(rawP);
      const key = rounded.toFixed(6);
      const existing = priceMap.get(key);
      if (existing) {
        if (tag) existing.tags.add(tag);
        if (isAnchor) existing.isAnchor = true;
      } else {
        priceMap.set(key, {
          price: rounded,
          tags: new Set(tag ? [tag] : []),
          isAnchor,
        });
      }
    };

    // Always include key percentage anchors centered on selected base (Buy or Live) across [-50%, +20%]
    addPoint(minP, '-50%', true);
    addPoint(anchorRef * 0.7, '-30%', true);
    addPoint(anchorRef * 0.8, '-20%', true);
    addPoint(anchorRef * 0.9, '-10%', true);
    addPoint(anchorRef, forecastBase === 'buy' ? 'BUY 0%' : 'LIVE 0%', true);
    addPoint(anchorRef * 1.1, '+10%', true);
    addPoint(maxP, '+20%', true);

    if (hasSeparateRef) {
      const secondaryRef = forecastBase === 'buy' ? liveRef : buyRef;
      const secondaryLabel = forecastBase === 'buy' ? 'LIVE' : 'BUY';
      if (secondaryRef >= minP && secondaryRef <= maxP) {
        addPoint(secondaryRef, secondaryLabel, true);
      }
    }
    if (
      scenarioSubject.stopLoss != null &&
      scenarioSubject.stopLoss >= minP &&
      scenarioSubject.stopLoss <= maxP
    ) {
      addPoint(scenarioSubject.stopLoss, 'SL', true);
    }
    if (
      scenarioSubject.tp1Price != null &&
      scenarioSubject.tp1Price >= minP &&
      scenarioSubject.tp1Price <= maxP
    ) {
      addPoint(scenarioSubject.tp1Price, 'TP1', true);
    }
    if (
      scenarioSubject.takeProfit != null &&
      scenarioSubject.takeProfit >= minP &&
      scenarioSubject.takeProfit <= maxP
    ) {
      addPoint(scenarioSubject.takeProfit, 'TP', true);
    }
    if (liqPrice != null && liqPrice >= minP && liqPrice <= maxP) {
      addPoint(liqPrice, scenarioSubject.marginMode === 'CROSS' ? 'CROSS LIQ' : 'ISO LIQ', true);
    }

    // Generate clean step-aligned levels across the range
    const rawFirst = Math.ceil(minP / priceStep) * priceStep;
    const rawLast = Math.floor(maxP / priceStep) * priceStep;

    let stepGridAdded = 0;
    if (!isWindowed) {
      for (let p = rawFirst; p <= rawLast + priceStep * 1e-6; p += priceStep) {
        addPoint(p);
        stepGridAdded++;
      }
    } else {
      const centerStep = Math.round(activeTarget / priceStep) * priceStep;
      const winMin = Math.max(rawFirst, centerStep - 80 * priceStep);
      const winMax = Math.min(rawLast, centerStep + 80 * priceStep);
      for (let p = winMin; p <= winMax + priceStep * 1e-6; p += priceStep) {
        addPoint(p);
        stepGridAdded++;
      }
    }

    const rungs = [...priceMap.values()]
      .sort((a, b) => b.price - a.price)
      .map((item) => evalRung(item.price, [...item.tags], item.isAnchor));

    const minRung = evalRung(minP, ['-50%'], true);
    const maxRung = evalRung(maxP, ['+20%'], true);
    const liveNowRung = evalRung(liveRef, ['LIVE'], true);
    const isLiveInRange = liveRef >= minP && liveRef <= maxP;
    const activeRung = evalRung(activeTarget, ['WHAT-IF'], true);
    const maxAbsPnl = Math.max(
      1,
      Math.abs(minRung.primaryPnlUsd),
      Math.abs(maxRung.primaryPnlUsd)
    );

    const sliderMin = rawFirst <= rawLast ? rawFirst : roundPriceClean(minP);
    const sliderMax = rawFirst <= rawLast ? rawLast : roundPriceClean(maxP);
    const sliderStep = rawFirst <= rawLast ? priceStep : Number(((maxP - minP) / 60).toFixed(4));

    return {
      anchorRef,
      liveRef,
      buyRef,
      hasSeparateRef,
      isLiveInRange,
      minP,
      maxP,
      isoLiqPrice,
      crossLiqPrice,
      liqPrice,
      estRoundTurnFeeUsd,
      est24hFundingUsd,
      minRung,
      maxRung,
      liveNowRung,
      activeRung,
      maxAbsPnl,
      rungs,
      totalEstSteps: Math.max(stepGridAdded, Math.round(estSteps)),
      isWindowed,
      sliderMin,
      sliderMax,
      sliderStep,
    };
  }, [
    scenarioSubject,
    forecastBase,
    priceStep,
    whatIfPrice,
    metrics.equityUsd,
    simStartingCapitalUsd,
    simCashUsd,
    feePctNum,
  ]);

  const exportHistoryCsv = () => {
    const header = [
      'id',
      'status',
      'symbol',
      'source',
      'side',
      'leverage',
      'qty',
      'entryPrice',
      'exitPrice',
      'currency',
      'marginUsedUsd',
      'realizedPnlUsd',
    ];
    const lines = [header.join(',')].concat(
      simTrades.map((t) =>
        [
          t.id,
          t.status,
          t.symbol,
          t.source,
          t.side,
          t.leverage,
          t.qty,
          t.entryPrice,
          t.exitPrice ?? '',
          t.currency,
          t.marginUsedUsd,
          t.realizedPnlUsd,
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      )
    );
    downloadLocal('trackerdesk-paper-trades.csv', lines.join('\r\n'), 'text/csv');
  };

  const simSheetTables = useMemo<PageSheetTable[]>(() => {
    const openMap = new Map(openEnriched.map((o) => [o.trade.id, o]));
    return [
      {
        tabName: 'Trade Simulator',
        description: `Equity $${metrics.equityUsd.toFixed(2)} · Unrealized $${metrics.unrealizedUsd.toFixed(2)} · Realized $${metrics.realizedUsd.toFixed(2)}`,
        headers: [
          'Status',
          'Symbol',
          'Feed',
          'Side',
          'Leverage',
          'Qty',
          'EntryPrice',
          'MarkOrExitPrice',
          'Currency',
          'MarginUsedUSD',
          'PnLUSD',
          'StopLoss',
          'TakeProfit',
          'Notes',
        ],
        rows: simTrades.map((t) => {
          const openItem = openMap.get(t.id);
          const markOrExit =
            t.status === 'OPEN' ? (openItem?.mark ?? t.entryPrice) : (t.exitPrice ?? t.entryPrice);
          const pnlUsd = t.status === 'OPEN' ? (openItem?.netMtmUsd ?? 0) : t.realizedPnlUsd;
          return [
            t.status,
            t.symbol,
            t.source.toUpperCase(),
            t.side,
            `${t.leverage}x`,
            t.qty,
            t.entryPrice,
            Number(markOrExit.toFixed(4)),
            t.currency,
            Number(t.marginUsedUsd.toFixed(2)),
            Number(pnlUsd.toFixed(2)),
            t.stopLoss ?? '',
            t.takeProfit ?? '',
            t.notes || '',
          ];
        }),
      },
    ];
  }, [simTrades, openEnriched, metrics]);
  usePublishPageSheet('simulator', simSheetTables);

  // Payoff SVG Curve Geometry (-20% to +10% anchored from Buy or Live)
  const payoffChart = useMemo(() => {
    if (!scenarioStats) return null;
    const W = 560;
    const H = 128;
    const padX = 10;
    const padY = 14;
    const innerW = W - padX * 2;
    const innerH = H - padY * 2;

    const minP = scenarioStats.minP;
    const maxP = scenarioStats.maxP;
    const spanP = Math.max(1e-9, maxP - minP);
    const maxAbs = scenarioStats.maxAbsPnl;

    const xOf = (p: number) => padX + ((p - minP) / spanP) * innerW;
    const yOfPnl = (pnl: number) => padY + innerH / 2 - (pnl / maxAbs) * (innerH / 2 - 4);
    const yZero = yOfPnl(0);

    const xMin = xOf(minP);
    const xMax = xOf(maxP);
    const yMin = yOfPnl(scenarioStats.minRung.primaryPnlUsd);
    const yMax = yOfPnl(scenarioStats.maxRung.primaryPnlUsd);
    const xAnchor = xOf(scenarioStats.anchorRef);
    const xActive = xOf(scenarioStats.activeRung.price);
    const yActive = yOfPnl(scenarioStats.activeRung.primaryPnlUsd);

    const isLong = scenarioSubject.side === 'LONG';
    const gainArea = isLong
      ? `M ${xAnchor} ${yZero} L ${xMax} ${yMax} L ${xMax} ${yZero} Z`
      : `M ${xMin} ${yMin} L ${xAnchor} ${yZero} L ${xMin} ${yZero} Z`;
    const lossArea = isLong
      ? `M ${xMin} ${yMin} L ${xAnchor} ${yZero} L ${xMin} ${yZero} Z`
      : `M ${xAnchor} ${yZero} L ${xMax} ${yMax} L ${xMax} ${yZero} Z`;

    const secondaryRef = forecastBase === 'buy' ? scenarioStats.liveRef : scenarioStats.buyRef;

    return {
      W,
      H,
      xMin,
      xMax,
      yMin,
      yMax,
      yZero,
      xAnchor,
      xSecondary:
        scenarioStats.hasSeparateRef && secondaryRef >= minP && secondaryRef <= maxP
          ? xOf(secondaryRef)
          : null,
      xActive,
      yActive,
      xSl:
        scenarioSubject.stopLoss != null &&
        scenarioSubject.stopLoss >= minP &&
        scenarioSubject.stopLoss <= maxP
          ? xOf(scenarioSubject.stopLoss)
          : null,
      xTp:
        scenarioSubject.takeProfit != null &&
        scenarioSubject.takeProfit >= minP &&
        scenarioSubject.takeProfit <= maxP
          ? xOf(scenarioSubject.takeProfit)
          : null,
      xTp1:
        scenarioSubject.tp1Price != null &&
        scenarioSubject.tp1Price >= minP &&
        scenarioSubject.tp1Price <= maxP
          ? xOf(scenarioSubject.tp1Price)
          : null,
      xTrail:
        scenarioSubject.trailingStopPrice != null &&
        scenarioSubject.trailingStopPrice >= minP &&
        scenarioSubject.trailingStopPrice <= maxP
          ? xOf(scenarioSubject.trailingStopPrice)
          : null,
      xLiq:
        scenarioStats.liqPrice != null &&
        scenarioStats.liqPrice >= minP &&
        scenarioStats.liqPrice <= maxP
          ? xOf(scenarioStats.liqPrice)
          : null,
      gainArea,
      lossArea,
    };
  }, [scenarioStats, scenarioSubject, forecastBase]);

  const marginUtilPct =
    metrics.equityUsd > 0 ? Math.min(100, (metrics.marginInUse / metrics.equityUsd) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Top Account Equity Strip */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Play className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Virtual Trade Simulator &amp; Paper Desk
              </h1>
              <span className="font-mono text-[11px] text-slate-400">
                Local paper desk
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              Live mark-to-market execution + -50% to +20% scenario return matrix · USD/INR {usdInr.toFixed(2)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => refreshAllQuotes(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Mark to Market</span>
            </button>

            <button
              type="button"
              onClick={exportHistoryCsv}
              disabled={!simTrades.length}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setFundInput(String(simCashUsd));
                setFundEditOpen((x) => !x);
                setResetOpen(false);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-300/60 dark:border-blue-800/60 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit Fund</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setResetOpen((x) => !x);
                setFundEditOpen(false);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-rose-300/60 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Account</span>
            </button>
          </div>
        </div>

        {fundEditOpen && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const parsed = Number(fundInput);
              if (!Number.isFinite(parsed) || parsed < 0) {
                onToast?.('Enter a valid non-negative fund amount.');
                return;
              }
              await updateSimFund(parsed);
              setFundEditOpen(false);
              onToast?.(`Updated available paper fund to ${fmtUsd(parsed)}.`);
            }}
            className="rounded-lg border border-blue-300/60 dark:border-blue-800/60 bg-blue-50/40 dark:bg-blue-950/20 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="space-y-0.5">
              <div className="font-semibold text-blue-700 dark:text-blue-300">
                Edit Available Paper Fund (USD)
              </div>
              <div className="text-slate-600 dark:text-slate-400">
                Adjust free buying power without closing or deleting existing positions.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                {[1000, 5000, 10000, 50000, 100000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setFundInput(String(preset))}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] hover:border-blue-500 cursor-pointer"
                  >
                    ${preset >= 1000 ? `${preset / 1000}k` : preset}
                  </button>
                ))}
              </div>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={fundInput}
                onChange={(e) => setFundInput(e.target.value)}
                placeholder="Enter USD amount"
                aria-label="Available paper fund in USD"
                className="w-32 px-2.5 py-1 font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="submit"
                className="px-3 py-1 rounded bg-blue-600 text-white font-semibold hover:bg-blue-700 cursor-pointer"
              >
                Save Fund
              </button>
              <button
                type="button"
                onClick={() => setFundEditOpen(false)}
                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {resetOpen && (
          <div className="rounded-lg border border-rose-300/60 dark:border-rose-800/60 bg-rose-50/40 dark:bg-rose-950/20 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-rose-700 dark:text-rose-300">
                Reset Virtual Paper Account
              </div>
              <div className="text-slate-600 dark:text-slate-400">
                Clears open &amp; closed trades and resets virtual cash balance.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                {[10000, 50000, 100000, 500000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setResetCap(String(preset))}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] hover:border-rose-500 cursor-pointer"
                  >
                    ${preset / 1000}k
                  </button>
                ))}
              </div>
              <input
                type="number"
                step="any"
                min="1"
                value={resetCap}
                onChange={(e) => setResetCap(e.target.value)}
                placeholder="Custom USD"
                aria-label="Reset starting capital in USD"
                className="w-28 px-2 py-1 font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={async () => {
                  const cap = Number(resetCap);
                  if (!Number.isFinite(cap) || cap < 1) {
                    onToast?.('Enter a valid starting fund of at least $1.');
                    return;
                  }
                  await resetSimAccount(cap);
                  setResetOpen(false);
                  onToast?.(`Paper account reset to ${fmtUsd(cap)}.`);
                }}
                className="px-3 py-1 rounded bg-rose-600 text-white font-semibold hover:bg-rose-700 cursor-pointer"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setResetOpen(false)}
                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] text-slate-500">Total Account Equity</div>
            <div className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtUsd(metrics.equityUsd)}
            </div>
            <div
              className={`font-mono text-[11px] tabular-nums ${
                metrics.totalReturnPct >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {metrics.totalReturnPct >= 0 ? '+' : ''}
              {metrics.totalReturnPct.toFixed(2)}% vs start
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDeskTab('journal')}
            title="Open Daily P&L Tracker"
            className="text-left rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 hover:border-blue-500/60 p-3 cursor-pointer transition-colors"
          >
            <div className="flex items-center justify-between gap-1">
              <div className="text-[11px] text-slate-500">Today Net P&amp;L</div>
              <span className="font-mono text-[9.5px] text-slate-400">IST</span>
            </div>
            <div
              className={`mt-1 font-mono text-base font-bold tabular-nums ${
                dailyPnl.todayNetPnlUsd >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {dailyPnl.todayNetPnlUsd >= 0 ? '+' : ''}
              {fmtUsd(dailyPnl.todayNetPnlUsd)}
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums">
              {dailyPnl.todayReturnPct >= 0 ? '+' : ''}
              {dailyPnl.todayReturnPct.toFixed(2)}% · {dailyPnl.todayWins}W/{dailyPnl.todayLosses}L
            </div>
          </button>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="flex items-center justify-between gap-1">
              <div className="text-[11px] text-slate-500">Free Buying Power</div>
              <button
                type="button"
                onClick={() => {
                  setFundInput(String(simCashUsd));
                  setFundEditOpen(true);
                  setResetOpen(false);
                }}
                title="Edit available fund"
                aria-label="Edit available fund"
                className="inline-flex items-center gap-0.5 text-[10px] font-mono text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <Edit3 className="w-2.5 h-2.5" />
                <span>Edit</span>
              </button>
            </div>
            <div className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtUsd(simCashUsd)}
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums">
              Margin {fmtUsd(metrics.marginInUse)} ({marginUtilPct.toFixed(0)}%)
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] text-slate-500">Open Net Unrealized</div>
            <div
              className={`mt-1 font-mono text-base font-bold tabular-nums ${
                metrics.unrealizedUsd >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {metrics.unrealizedUsd >= 0 ? '+' : ''}
              {fmtUsd(metrics.unrealizedUsd)}
            </div>
            <div className="font-mono text-[11px] text-slate-400">
              {openTrades.length} open (after fees)
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] text-slate-500">Realized Closed P&amp;L</div>
            <div
              className={`mt-1 font-mono text-base font-bold tabular-nums ${
                metrics.realizedUsd >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {metrics.realizedUsd >= 0 ? '+' : ''}
              {fmtUsd(metrics.realizedUsd)}
            </div>
            <div className="font-mono text-[11px] text-slate-400">{closedTrades.length} closed</div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] text-slate-500">Win Rate &amp; Profit Factor</div>
            <div className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.winRate.toFixed(1)}%
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums">
              PF: {metrics.profitFactor === Infinity ? '∞' : metrics.profitFactor.toFixed(2)}
            </div>
          </div>
        </div>
      </section>

      {/* Main Split: Order Ticket + Open Positions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Order Ticket */}
        <section className="td-card p-4 lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Simulated Order Ticket
            </h2>
            {ticketLiveQuote && (
              <button
                type="button"
                onClick={() => {
                  setEntryPriceManual(false);
                  setEntryPrice(String(ticketLiveQuote.price));
                }}
                title="Sync Fill Price to Live Market Price"
                className="inline-flex items-center gap-1.5 font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {fmtPrice(ticketLiveQuote.price, ticketCur)}
                </span>
                {ticketLiveQuote.changePct != null && (
                  <span
                    className={
                      ticketLiveQuote.changePct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {ticketLiveQuote.changePct >= 0 ? '+' : ''}
                    {ticketLiveQuote.changePct.toFixed(2)}%
                  </span>
                )}
              </button>
            )}
          </div>

          {/* All Market Presets */}
          <div className="flex flex-wrap gap-1">
            {PRESETS.map((p) => (
              <button
                key={`${p.src}:${p.sym}`}
                type="button"
                onClick={() => {
                  setSym(p.sym);
                  setSrc(p.src);
                  setManualStepLocked(false);
                }}
                className={`px-1.5 py-0.5 text-[10px] font-mono rounded border cursor-pointer transition-colors ${
                  sym.toUpperCase() === p.sym && src === p.src
                    ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleOpenTrade} className="space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">Symbol</label>
                <input
                  type="text"
                  required
                  value={sym}
                  onChange={(e) => {
                    setSym(e.target.value.toUpperCase());
                    setManualStepLocked(false);
                  }}
                  placeholder="BTCUSDT / RELIANCE / AAPL"
                  className="w-full px-2.5 py-1.5 font-mono font-semibold rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Feed</label>
                <select
                  value={src}
                  onChange={(e) => setSrc(e.target.value as SymbolSource)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                >
                  <option value="bn">Binance</option>
                  <option value="nse">NSE</option>
                  <option value="yf">Yahoo</option>
                </select>
              </div>
            </div>

            {/* Order Type */}
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 font-mono text-[11px]">
              {(
                [
                  { id: 'MARKET', label: 'Market' },
                  { id: 'LIMIT', label: 'Limit' },
                  { id: 'STOP_CONDITIONAL', label: 'Stop Cond.' },
                ] as const
              ).map((ot) => (
                <button
                  key={ot.id}
                  type="button"
                  onClick={() => {
                    setOrderType(ot.id);
                    if (ot.id !== 'MARKET') setEntryPriceManual(true);
                  }}
                  className={`py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                    orderType === ot.id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  {ot.label}
                </button>
              ))}
            </div>

            {/* Side */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSide('LONG')}
                className={`py-2 rounded-lg font-mono font-bold text-xs border transition-colors cursor-pointer ${
                  side === 'LONG'
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                LONG / BUY
              </button>
              <button
                type="button"
                onClick={() => setSide('SHORT')}
                className={`py-2 rounded-lg font-mono font-bold text-xs border transition-colors cursor-pointer ${
                  side === 'SHORT'
                    ? 'bg-rose-600 border-rose-600 text-white'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                SHORT / SELL
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-slate-500">
                    {orderType === 'MARKET'
                      ? `Fill (${ticketCur})`
                      : orderType === 'LIMIT'
                        ? `Limit (${ticketCur})`
                        : `Trigger (${ticketCur})`}{' '}
                    {orderType === 'MARKET' ? (entryPriceManual ? '· Custom' : '· Live') : ''}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setEntryPriceManual(false);
                      loadTicketQuote(sym, src, true);
                    }}
                    className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Live
                  </button>
                </div>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={entryPrice}
                  onChange={(e) => {
                    setEntryPriceManual(true);
                    setEntryPrice(e.target.value);
                  }}
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Quantity / Units</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
            </div>

            {/* Quick Capital & Risk Sizing Buttons */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] text-slate-500">Size by Cash:</span>
                <div className="flex gap-1">
                  {[0.05, 0.1, 0.25, 0.5].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => sizeByCashPct(pct)}
                      className="px-2 py-0.5 font-mono text-[10px] rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {pct * 100}%
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] text-slate-500">Size by Equity Risk:</span>
                <div className="flex gap-1">
                  {[0.01, 0.02, 0.03].map((rp) => (
                    <button
                      key={rp}
                      type="button"
                      onClick={() => sizeByRiskPct(rp)}
                      title={`Size quantity so Stop Loss risks ${(rp * 100).toFixed(0)}% of account equity`}
                      className="px-2 py-0.5 font-mono text-[10px] rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {rp * 100}% Risk
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Margin Mode + Leverage + Fee/Funding Drag */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Margin Mode</label>
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 font-mono text-[11px]">
                  {(['ISOLATED', 'CROSS'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMarginMode(m)}
                      className={`py-1 rounded-md font-semibold cursor-pointer ${
                        marginMode === m
                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {m === 'ISOLATED' ? 'Isolated' : 'Cross'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="sim-leverage-select" className="block text-[11px] text-slate-500 mb-1">
                  Leverage
                </label>
                <select
                  id="sim-leverage-select"
                  value={leverage}
                  onChange={(e) => setLeverage(Number(e.target.value))}
                  aria-label="Leverage"
                  className="w-full px-2.5 py-1.5 font-mono font-bold text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  {LEVERAGE_OPTIONS.map((lev) => (
                    <option key={lev} value={lev}>
                      {lev}x
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Fee % (per side)</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  max="2"
                  value={feeRatePct}
                  onChange={(e) => setFeeRatePct(e.target.value)}
                  className="w-full px-2.5 py-1 font-mono text-[11px] rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Funding % / 8h</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  max="2"
                  value={fundingRatePct}
                  onChange={(e) => setFundingRatePct(e.target.value)}
                  className="w-full px-2.5 py-1 font-mono text-[11px] rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
            </div>

            {/* Stop Loss / Take Profit + Quick Presets */}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-500">Stop Loss ({ticketCur})</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
                <div className="flex gap-1">
                  {[0.01, 0.02, 0.05].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => applySlPct(pct)}
                      className="flex-1 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      -{pct * 100}%
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-500">Take Profit ({ticketCur})</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={takeProfit}
                  onChange={(e) => setTakeProfit(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
                <div className="flex gap-1">
                  {[0.02, 0.05, 0.1].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => applyTpPct(pct)}
                      className="flex-1 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-800 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                    >
                      +{pct * 100}%
                    </button>
                  ))}
                  {[2, 3].map((r) => (
                    <button
                      key={`r-${r}`}
                      type="button"
                      onClick={() => applyTpByR(r)}
                      title={`Set Take Profit at ${r}R`}
                      className="px-1.5 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-800 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 cursor-pointer"
                    >
                      {r}R
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Partial TP1 & Trailing Stop Options */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 p-2 space-y-2">
              <button
                type="button"
                onClick={() => setAdvancedExitOpen((x) => !x)}
                className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                <span>Partial TP1 &amp; Trailing Stop</span>
                <span className="font-mono text-[10px] text-slate-400">
                  {advancedExitOpen ? 'Hide' : 'Configure'}
                </span>
              </button>
              {advancedExitOpen && (
                <div className="space-y-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">
                        TP1 Price ({ticketCur})
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={tp1Price}
                        onChange={(e) => setTp1Price(e.target.value)}
                        placeholder="Partial target"
                        className="w-full px-2 py-1 font-mono text-[11px] rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">
                        TP1 Close %
                      </label>
                      <input
                        type="number"
                        step="5"
                        min="10"
                        max="90"
                        value={tp1ClosePct}
                        onChange={(e) => setTp1ClosePct(e.target.value)}
                        className="w-full px-2 py-1 font-mono text-[11px] rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 items-end">
                    <label className="inline-flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={moveSlToBeOnTp1}
                        onChange={(e) => setMoveSlToBeOnTp1(e.target.checked)}
                        className="rounded border-slate-300 accent-blue-600"
                      />
                      <span>Move SL to BE on TP1</span>
                    </label>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">
                        Trailing Stop %
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        max="50"
                        value={trailingStopPct}
                        onChange={(e) => setTrailingStopPct(e.target.value)}
                        placeholder="e.g. 2.5"
                        className="w-full px-2 py-1 font-mono text-[11px] rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Trade note / setup thesis (optional)"
                maxLength={120}
                className="w-full px-2.5 py-1.5 text-[11px] rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              />
            </div>

            {/* Pre-Trade Risk Summary */}
            {ticketPreview && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 space-y-1 font-mono text-[11px] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-500">Notional Value</span>
                  <span className="font-semibold">{fmtUsd(ticketPreview.notionalUsd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Required Margin ({marginMode === 'CROSS' ? 'Cross' : 'Iso'})</span>
                  <span
                    className={`font-bold ${
                      ticketPreview.marginUsd + ticketPreview.entryFeeUsd > simCashUsd
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {fmtUsd(ticketPreview.marginUsd)}
                  </span>
                </div>
                {ticketPreview.liqPrice != null && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Est. Liquidation</span>
                    <span className="text-amber-600 dark:text-amber-400 text-right">
                      {fmtPrice(ticketPreview.liqPrice, ticketCur)}
                      {ticketPreview.crossLiqPrice != null &&
                        ticketPreview.isoLiqPrice != null &&
                        Math.abs(ticketPreview.crossLiqPrice - ticketPreview.isoLiqPrice) > 1e-4 && (
                          <span className="block text-[9px] text-slate-400">
                            Iso {fmtPrice(ticketPreview.isoLiqPrice, ticketCur)} · Cross{' '}
                            {fmtPrice(ticketPreview.crossLiqPrice, ticketCur)}
                          </span>
                        )}
                    </span>
                  </div>
                )}
                {(ticketPreview.roundTurnFeeUsd > 0 || ticketPreview.dailyFundingUsd > 0) && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Est. Fee + 24h Fund</span>
                    <span className="text-slate-600 dark:text-slate-300">
                      -{fmtUsd(ticketPreview.roundTurnFeeUsd)} / -{fmtUsd(ticketPreview.dailyFundingUsd)}
                    </span>
                  </div>
                )}
                {ticketPreview.rr != null && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Risk / Reward</span>
                    <span className="font-semibold text-blue-600 dark:text-blue-400">
                      1 : {ticketPreview.rr.toFixed(2)} ({fmtUsd(ticketPreview.riskUsd || 0)} risk /{' '}
                      {fmtUsd(ticketPreview.rewardUsd || 0)} reward)
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Cross-Asset Correlation Warning */}
            {correlationWarning && (
              <div
                className={`rounded-lg border p-2.5 text-[11px] space-y-0.5 ${
                  correlationWarning.severity === 'HIGH'
                    ? 'border-rose-300 dark:border-rose-800/70 bg-rose-50/60 dark:bg-rose-950/25 text-rose-800 dark:text-rose-200'
                    : correlationWarning.severity === 'MEDIUM'
                      ? 'border-amber-300 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/25 text-amber-800 dark:text-amber-200'
                      : 'border-blue-300 dark:border-blue-800/70 bg-blue-50/50 dark:bg-blue-950/25 text-blue-800 dark:text-blue-200'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 font-semibold">
                  <div className="flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {correlationWarning.severity === 'HEDGE'
                        ? `Correlation Hedge · ${correlationWarning.clusterLabel}`
                        : `${correlationWarning.clusterLabel} Exposure`}
                    </span>
                  </div>
                  <span className="font-mono text-[10px]">
                    {correlationWarning.equityPct.toFixed(0)}% eq
                  </span>
                </div>
                <p className="text-[10px] leading-snug opacity-90">{correlationWarning.message}</p>
              </div>
            )}

            {/* Pre-Event Macro Volatility Risk Countdown */}
            {imminentMacro.imminent.length > 0 ? (
              <div
                className={`rounded-lg border p-2.5 text-[11px] space-y-1 ${
                  imminentMacro.urgentCount > 0
                    ? 'border-rose-300 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
                    : 'border-amber-300 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {imminentMacro.urgentCount > 0
                        ? 'High-Impact Macro Volatility < 60m'
                        : 'Upcoming Macro Volatility Window'}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] font-bold shrink-0 tabular-nums">
                    {formatMacroCountdown(imminentMacro.imminent[0].epoch, macroNowMs)}
                  </span>
                </div>
                {imminentMacro.imminent.slice(0, 2).map((ev, i) => {
                  const stats = [
                    ev.forecast ? `Fcst ${ev.forecast}` : '',
                    ev.previous ? `Prev ${ev.previous}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <div
                      key={`${ev.epoch}-${ev.country}-${i}`}
                      className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums opacity-90"
                    >
                      <span className="truncate">
                        {ev.country} · {ev.title}
                      </span>
                      <span className="shrink-0">
                        {stats || formatMacroCountdown(ev.epoch, macroNowMs)}
                      </span>
                    </div>
                  );
                })}
                <p className="text-[10px] leading-snug opacity-85">
                  Expect wider simulated spreads and sharp stop hunts around release.
                </p>
              </div>
            ) : (
              imminentMacro.nextUpcoming &&
              imminentMacro.nextUpcoming.epoch - macroNowMs <= 24 * 3600_000 && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 px-2.5 py-1.5 text-[10px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <CalendarClock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="truncate">
                      Next High-Impact: {imminentMacro.nextUpcoming.country} {imminentMacro.nextUpcoming.title}
                    </span>
                  </span>
                  <span className="font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                    {formatMacroCountdown(imminentMacro.nextUpcoming.epoch, macroNowMs)}
                  </span>
                </div>
              )
            )}

            {/* Pre-Trade Risk Guardrails Strip */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 p-2.5 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ShieldCheck
                    className={`w-3.5 h-3.5 shrink-0 ${
                      guardrails.enabled
                        ? guardrailStatus.breaches.length > 0
                          ? 'text-rose-500'
                          : 'text-emerald-500'
                        : 'text-slate-400'
                    }`}
                  />
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Risk Guardrails
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
                  <button
                    type="button"
                    onClick={() =>
                      setGuardrails((prev) => ({ ...prev, enabled: !prev.enabled }))
                    }
                    className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                      guardrails.enabled
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-400'
                    }`}
                  >
                    {guardrails.enabled ? 'Active' : 'Paused'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGuardrailsOpen((x) => !x)}
                    className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {guardrailsOpen ? 'Hide' : 'Rules'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] text-slate-500 tabular-nums">
                <span>
                  Pos {openTrades.length}/{guardrails.maxOpenPositions}
                </span>
                <span>
                  Today DD {guardrailStatus.dailyLossPct.toFixed(1)}%/{guardrails.maxDailyLossPct}%
                </span>
                <span>
                  SL Risk{' '}
                  {guardrailStatus.ticketRiskPct != null
                    ? `${guardrailStatus.ticketRiskPct.toFixed(1)}%/${guardrails.maxRiskPerTradePct}%`
                    : guardrails.requireStopLoss
                      ? 'Req'
                      : '—'}
                </span>
              </div>

              {guardrails.enabled && guardrailStatus.breaches.length > 0 && (
                <div className="rounded border border-rose-300 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 px-2 py-1 text-[10px] font-mono text-rose-700 dark:text-rose-300">
                  Blocked: {guardrailStatus.breaches[0]}
                </div>
              )}

              {guardrailsOpen && (
                <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 font-mono text-[10px]">
                  <div>
                    <label className="block text-slate-500 mb-0.5">Max Risk/Trade %</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.1"
                      max="50"
                      value={guardrails.maxRiskPerTradePct}
                      onChange={(e) =>
                        setGuardrails((prev) => ({
                          ...prev,
                          maxRiskPerTradePct: Math.max(0.1, Number(e.target.value) || 0.1),
                        }))
                      }
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Max Daily Loss %</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="100"
                      value={guardrails.maxDailyLossPct}
                      onChange={(e) =>
                        setGuardrails((prev) => ({
                          ...prev,
                          maxDailyLossPct: Math.max(0.5, Number(e.target.value) || 0.5),
                        }))
                      }
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-0.5">Max Open Trades</label>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      max="50"
                      value={guardrails.maxOpenPositions}
                      onChange={(e) =>
                        setGuardrails((prev) => ({
                          ...prev,
                          maxOpenPositions: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        }))
                      }
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 self-end pb-1 text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={guardrails.requireStopLoss}
                      onChange={(e) =>
                        setGuardrails((prev) => ({ ...prev, requireStopLoss: e.target.checked }))
                      }
                      className="rounded border-slate-300 accent-blue-600"
                    />
                    <span>Require SL</span>
                  </label>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={
                ticketBusy ||
                !ticketPreview ||
                (guardrails.enabled && guardrailStatus.breaches.length > 0) ||
                (orderType === 'MARKET'
                  ? ticketPreview.marginUsd + ticketPreview.entryFeeUsd > simCashUsd + 0.01
                  : ticketPreview.marginUsd > simCashUsd + 0.01)
              }
              className={`w-full py-2.5 rounded-lg font-mono font-bold text-xs text-white disabled:opacity-40 cursor-pointer ${
                side === 'LONG' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              {ticketBusy
                ? 'Submitting…'
                : orderType === 'MARKET'
                  ? `Execute Simulated ${side}`
                  : orderType === 'LIMIT'
                    ? `Place Limit ${side}`
                    : `Place Conditional ${side}`}
            </button>
          </form>
        </section>

        {/* Open Positions + Price Range Scenario Matrix + Closed Trades Ledger */}
        <div className="lg:col-span-8 space-y-4">
          {/* Price Range Return Simulator (-50% to +20% in step of 5 / 100 / 500 / 1000) */}
          <section className="td-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Price Range &amp; Return Forecast (-50% to +20%)
                  </h2>
                  {scenarioSubject.isPreviewQty && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400">
                      10% cash preview
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {scenarioSubject.symbol} · {scenarioSubject.side} {scenarioSubject.leverage}x · Qty{' '}
                  {scenarioSubject.qty >= 10
                    ? scenarioSubject.qty.toFixed(2)
                    : scenarioSubject.qty.toFixed(4)}{' '}
                  · Buy{' '}
                  {scenarioStats
                    ? fmtPrice(scenarioStats.buyRef, scenarioSubject.currency)
                    : scenarioSubject.entryPrice > 0
                      ? fmtPrice(scenarioSubject.entryPrice, scenarioSubject.currency)
                      : '—'}
                  {scenarioStats?.hasSeparateRef && (
                    <span> · Live {fmtPrice(scenarioStats.liveRef, scenarioSubject.currency)}</span>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(openEnriched.length > 0 || holdingsEnriched.length > 0) && (
                  <select
                    value={scenarioTargetId}
                    onChange={(e) => {
                      setScenarioTargetId(e.target.value);
                      setScenarioTargetManual(true);
                      setManualStepLocked(false);
                    }}
                    aria-label="Scenario target"
                    className="px-2 py-1 text-[11px] font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  >
                    {openEnriched.map((o) => (
                      <option key={o.trade.id} value={o.trade.id}>
                        Open: {o.trade.symbol} ({o.trade.side} {o.trade.leverage}x · {o.netMtmUsd >= 0 ? '+' : ''}
                        {fmtUsd(o.netMtmUsd)})
                      </option>
                    ))}
                    {holdingsEnriched.map((item) => (
                      <option key={`holding:${item.holding.id}`} value={`holding:${item.holding.id}`}>
                        Holding: {item.holding.symbol} (Qty {item.holding.qty} · {item.mtmUsd >= 0 ? '+' : ''}
                        {fmtUsd(item.mtmUsd)})
                      </option>
                    ))}
                    <option value="ticket">Ticket: {sym.toUpperCase()} ({side})</option>
                  </select>
                )}

                <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px] font-mono">
                  <button
                    type="button"
                    onClick={() => setForecastBase('buy')}
                    className={`px-2 py-0.5 rounded-md font-semibold cursor-pointer transition-colors ${
                      forecastBase === 'buy'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    From Buy
                  </button>
                  <button
                    type="button"
                    onClick={() => setForecastBase('live')}
                    className={`px-2 py-0.5 rounded-md font-semibold cursor-pointer transition-colors ${
                      forecastBase === 'live'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    From Live
                  </button>
                </div>

                <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-[11px] font-mono">
                  <label htmlFor="sim-step-select" className="text-[10px] text-slate-400">
                    Step
                  </label>
                  <select
                    id="sim-step-select"
                    value={priceStep}
                    onChange={(e) => {
                      setPriceStep(Number(e.target.value));
                      setManualStepLocked(true);
                    }}
                    aria-label="Scenario price step"
                    className="bg-transparent font-semibold text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer"
                  >
                    {priceStepProfile.options.map((stepOpt) => (
                      <option key={stepOpt} value={stepOpt} className="bg-white dark:bg-slate-900">
                        {stepOpt.toLocaleString('en-US', { maximumFractionDigits: 6 })}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {scenarioStats ? (
              <div className="space-y-3">
                {/* Summary Bounds + Interactive What-If Price Slider */}
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3 space-y-2.5">
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-400">
                        Downside (-50% {forecastBase === 'buy' ? 'Buy' : 'Live'})
                      </div>
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        {fmtPrice(scenarioStats.minP, scenarioSubject.currency)}
                      </div>
                      <div
                        className={`text-[11px] font-semibold ${
                          scenarioStats.minRung.primaryPnlUsd >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {scenarioStats.minRung.primaryPnlUsd >= 0 ? '+' : ''}
                        {fmtUsd(scenarioStats.minRung.primaryPnlUsd)} (
                        {scenarioStats.minRung.primaryRoePct >= 0 ? '+' : ''}
                        {scenarioStats.minRung.primaryRoePct.toFixed(1)}% ROE)
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] text-slate-400">
                        Upside (+20% {forecastBase === 'buy' ? 'Buy' : 'Live'})
                      </div>
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        {fmtPrice(scenarioStats.maxP, scenarioSubject.currency)}
                      </div>
                      <div
                        className={`text-[11px] font-semibold ${
                          scenarioStats.maxRung.primaryPnlUsd >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {scenarioStats.maxRung.primaryPnlUsd >= 0 ? '+' : ''}
                        {fmtUsd(scenarioStats.maxRung.primaryPnlUsd)} (
                        {scenarioStats.maxRung.primaryRoePct >= 0 ? '+' : ''}
                        {scenarioStats.maxRung.primaryRoePct.toFixed(1)}% ROE)
                      </div>
                    </div>

                    <div className="rounded-md bg-blue-500/10 border border-blue-500/20 px-2 py-1 -my-1">
                      <div className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                        At Live Now (vs Buy)
                      </div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        {fmtPrice(scenarioStats.liveNowRung.price, scenarioSubject.currency)}
                      </div>
                      <div
                        className={`text-[11px] font-bold ${
                          scenarioStats.liveNowRung.pnlUsd >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {scenarioStats.liveNowRung.pnlUsd >= 0 ? '+' : ''}
                        {fmtUsd(scenarioStats.liveNowRung.pnlUsd)} (
                        {scenarioStats.liveNowRung.roePct >= 0 ? '+' : ''}
                        {scenarioStats.liveNowRung.roePct.toFixed(1)}% ROE)
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] text-slate-400">Selected What-If Price</div>
                      <div className="font-bold text-blue-600 dark:text-blue-400">
                        {fmtPrice(scenarioStats.activeRung.price, scenarioSubject.currency)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {scenarioStats.activeRung.movePct >= 0 ? '+' : ''}
                        {scenarioStats.activeRung.movePct.toFixed(2)}% vs{' '}
                        {forecastBase === 'buy' ? 'Buy' : 'Live'}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] text-slate-400">
                        Forecast P&amp;L (from {forecastBase === 'buy' ? 'Buy' : 'Live'})
                      </div>
                      <div
                        className={`font-bold ${
                          scenarioStats.activeRung.primaryPnlUsd >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {scenarioStats.activeRung.primaryPnlUsd >= 0 ? '+' : ''}
                        {fmtUsd(scenarioStats.activeRung.primaryPnlUsd)} (
                        {scenarioStats.activeRung.primaryRoePct >= 0 ? '+' : ''}
                        {scenarioStats.activeRung.primaryRoePct.toFixed(1)}%)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Eq: {fmtUsd(scenarioStats.activeRung.projectedEquityUsd)}
                      </div>
                    </div>
                  </div>

                  {/* Interactive Price Slider + Quick Jump Pills */}
                  <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800/80">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-500">
                        Drag Forecast Slider from {forecastBase === 'buy' ? 'Buy' : 'Live'} (step {priceStep})
                        {scenarioStats.liqPrice != null && (
                          <span className="ml-2 text-amber-600 dark:text-amber-400">
                            · {scenarioSubject.marginMode === 'CROSS' ? 'Cross' : 'Iso'} Liq{' '}
                            {fmtPrice(scenarioStats.liqPrice, scenarioSubject.currency)}
                          </span>
                        )}
                        {(scenarioStats.estRoundTurnFeeUsd > 0 ||
                          scenarioStats.est24hFundingUsd > 0) && (
                          <span className="ml-2 text-slate-400">
                            · Est. Fee {fmtUsd(scenarioStats.estRoundTurnFeeUsd)} / 24h Fund{' '}
                            {fmtUsd(scenarioStats.est24hFundingUsd)}
                          </span>
                        )}
                      </span>
                      <div className="flex flex-wrap gap-1 items-center">
                        {[-0.5, -0.3, -0.2, -0.1, 0, 0.1, 0.2].map((pct) => {
                          const targetP = roundPriceClean(scenarioStats.anchorRef * (1 + pct));
                          return (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => setWhatIfPrice(targetP)}
                              className="px-1.5 py-0.5 font-mono text-[10px] rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              {pct === 0
                                ? forecastBase === 'buy'
                                  ? '0% Buy'
                                  : '0% Live'
                                : `${pct > 0 ? '+' : ''}${Math.round(pct * 100)}%`}
                            </button>
                          );
                        })}
                        {scenarioStats.hasSeparateRef && scenarioStats.isLiveInRange && (
                          <button
                            type="button"
                            onClick={() => setWhatIfPrice(roundPriceClean(scenarioStats.liveRef))}
                            className="px-1.5 py-0.5 font-mono text-[10px] rounded border border-blue-400/60 bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold hover:bg-blue-500/20 cursor-pointer"
                          >
                            Live
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            const targetP = scenarioStats.activeRung.price;
                            const dir =
                              targetP >= (scenarioStats.liveRef || targetP) ? 'ABOVE' : 'BELOW';
                            await addSimAlert({
                              symbol: scenarioSubject.symbol,
                              source: scenarioSubject.source,
                              targetPrice: targetP,
                              direction: dir,
                              label: 'What-If Level',
                              sound: true,
                            });
                            onToast?.(
                              `Price alert set for ${scenarioSubject.symbol} ${dir} ${fmtPrice(
                                targetP,
                                scenarioSubject.currency
                              )}`
                            );
                          }}
                          title="Set live price alert at selected What-If price"
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 font-mono text-[10px] rounded border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 cursor-pointer"
                        >
                          <Bell className="w-3 h-3" />
                          <span>Alert</span>
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={scenarioStats.sliderMin}
                      max={scenarioStats.sliderMax}
                      step={scenarioStats.sliderStep}
                      value={Math.min(
                        scenarioStats.sliderMax,
                        Math.max(scenarioStats.sliderMin, scenarioStats.activeRung.price)
                      )}
                      onChange={(e) => setWhatIfPrice(Number(e.target.value))}
                      aria-label="Forecast exit price between -50% and +20%"
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>

                  {/* Payoff Curve SVG (-50% to +20%) */}
                  {payoffChart && (
                    <div className="w-full overflow-hidden rounded border border-slate-200/70 dark:border-slate-800 bg-white/70 dark:bg-slate-950/60">
                      <svg
                        viewBox={`0 0 ${payoffChart.W} ${payoffChart.H}`}
                        className="w-full h-24 block"
                        role="img"
                        aria-label="Forecast profit and loss curve from -50% to +20%"
                      >
                        <path d={payoffChart.gainArea} fill="rgb(16 185 129 / 0.18)" />
                        <path d={payoffChart.lossArea} fill="rgb(244 63 94 / 0.18)" />
                        <line
                          x1={payoffChart.xMin}
                          y1={payoffChart.yZero}
                          x2={payoffChart.xMax}
                          y2={payoffChart.yZero}
                          stroke="rgb(148 163 184 / 0.5)"
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                        <line
                          x1={payoffChart.xAnchor}
                          y1={8}
                          x2={payoffChart.xAnchor}
                          y2={payoffChart.H - 8}
                          stroke="rgb(100 116 139 / 0.55)"
                          strokeDasharray="2 3"
                          strokeWidth="1"
                        />
                        {payoffChart.xSecondary != null && (
                          <line
                            x1={payoffChart.xSecondary}
                            y1={8}
                            x2={payoffChart.xSecondary}
                            y2={payoffChart.H - 8}
                            stroke="rgb(59 130 246 / 0.7)"
                            strokeDasharray="2 2"
                            strokeWidth="1.2"
                          />
                        )}
                        {payoffChart.xLiq != null && (
                          <line
                            x1={payoffChart.xLiq}
                            y1={8}
                            x2={payoffChart.xLiq}
                            y2={payoffChart.H - 8}
                            stroke="rgb(245 158 11 / 0.9)"
                            strokeDasharray="2 2"
                            strokeWidth="1.4"
                          />
                        )}
                        {payoffChart.xSl != null && (
                          <line
                            x1={payoffChart.xSl}
                            y1={8}
                            x2={payoffChart.xSl}
                            y2={payoffChart.H - 8}
                            stroke="rgb(244 63 94 / 0.85)"
                            strokeDasharray="3 2"
                            strokeWidth="1.2"
                          />
                        )}
                        {payoffChart.xTrail != null && (
                          <line
                            x1={payoffChart.xTrail}
                            y1={8}
                            x2={payoffChart.xTrail}
                            y2={payoffChart.H - 8}
                            stroke="rgb(249 115 22 / 0.85)"
                            strokeDasharray="2 2"
                            strokeWidth="1.2"
                          />
                        )}
                        {payoffChart.xTp1 != null && (
                          <line
                            x1={payoffChart.xTp1}
                            y1={8}
                            x2={payoffChart.xTp1}
                            y2={payoffChart.H - 8}
                            stroke="rgb(20 184 166 / 0.85)"
                            strokeDasharray="3 2"
                            strokeWidth="1.2"
                          />
                        )}
                        {payoffChart.xTp != null && (
                          <line
                            x1={payoffChart.xTp}
                            y1={8}
                            x2={payoffChart.xTp}
                            y2={payoffChart.H - 8}
                            stroke="rgb(16 185 129 / 0.85)"
                            strokeDasharray="3 2"
                            strokeWidth="1.2"
                          />
                        )}
                        <line
                          x1={payoffChart.xMin}
                          y1={payoffChart.yMin}
                          x2={payoffChart.xMax}
                          y2={payoffChart.yMax}
                          stroke={scenarioSubject.side === 'LONG' ? 'rgb(16 185 129)' : 'rgb(244 63 94)'}
                          strokeWidth="2"
                        />
                        <line
                          x1={payoffChart.xActive}
                          y1={6}
                          x2={payoffChart.xActive}
                          y2={payoffChart.H - 6}
                          stroke="rgb(37 99 235)"
                          strokeWidth="1.5"
                        />
                        <circle
                          cx={payoffChart.xActive}
                          cy={payoffChart.yActive}
                          r="4"
                          fill="rgb(37 99 235)"
                          stroke="#ffffff"
                          strokeWidth="1.5"
                        />
                      </svg>
                    </div>
                  )}
                </div>

                {scenarioStats.isWindowed && (
                  <div className="text-[11px] font-mono text-amber-600 dark:text-amber-400 px-1">
                    Note: {scenarioStats.totalEstSteps.toLocaleString()} steps span -50% to +20% at step{' '}
                    {priceStep}. Table displays ±80 steps centered on the active slider price; use the slider
                    above or pick a larger step above for the full view.
                  </div>
                )}

                {/* Step Price Ladder Table */}
                <div className="overflow-x-auto max-h-80 overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-10">
                      <tr>
                        <th className="py-2 px-2.5 text-left">Target Price</th>
                        <th className="py-2 px-2.5 text-right">
                          {forecastBase === 'buy' ? 'vs Buy %' : 'vs Live %'}
                        </th>
                        <th className="py-2 px-2.5 text-right">
                          {forecastBase === 'buy' ? 'Sim P&L' : 'From Live P&L'}
                        </th>
                        <th className="py-2 px-2.5 text-right">ROE %</th>
                        <th className="py-2 px-2.5 text-right">Proj. Equity</th>
                        {scenarioSubject.mode === 'ticket' && (
                          <th className="py-2 px-2.5 text-right">Apply</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums font-mono">
                      {scenarioStats.rungs.map((r) => {
                        const isSelected = Math.abs(r.price - scenarioStats.activeRung.price) < 1e-6;
                        const isCenterAnchor =
                          r.tags.includes('BUY 0%') || r.tags.includes('LIVE 0%');
                        const barWidth = Math.min(
                          100,
                          (Math.abs(r.primaryPnlUsd) / scenarioStats.maxAbsPnl) * 100
                        );
                        return (
                          <tr
                            key={`${r.price}-${r.tags.join(',')}`}
                            onClick={() => setWhatIfPrice(r.price)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-blue-500/10 dark:bg-blue-500/15'
                                : isCenterAnchor
                                  ? 'bg-slate-100/80 dark:bg-slate-800/60'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                            }`}
                          >
                            <td className="py-1.5 px-2.5 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-slate-900 dark:text-slate-100">
                                  {fmtPrice(r.price, scenarioSubject.currency)}
                                </span>
                                {r.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className={`px-1 py-0 rounded text-[9px] font-bold ${
                                      tag === 'TP' || tag.startsWith('+')
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : tag === 'TP1'
                                          ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                                          : tag === 'SL' || tag.startsWith('-')
                                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                            : tag === 'LIVE' || tag === 'LIVE 0%'
                                              ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                              : tag === 'BUY' || tag === 'BUY 0%' || tag.includes('LIQ')
                                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                                : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                                    }`}
                                  >
                                    {tag}
                                  </span>
                                ))}
                                {r.isLiq && !r.tags.some((t) => t.includes('LIQ')) && (
                                  <span className="px-1 py-0 rounded text-[9px] font-bold bg-amber-500/20 text-amber-700 dark:text-amber-300">
                                    LIQ
                                  </span>
                                )}
                              </div>
                            </td>
                            <td
                              className={`py-1.5 px-2.5 text-right ${
                                r.movePct > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : r.movePct < 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              {r.movePct > 0 ? '+' : ''}
                              {r.movePct.toFixed(2)}%
                            </td>
                            <td className="py-1.5 px-2.5 text-right relative">
                              <div className="relative inline-flex items-center justify-end w-full">
                                <span
                                  className={`font-bold relative z-10 ${
                                    r.primaryPnlUsd > 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : r.primaryPnlUsd < 0
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {r.primaryPnlUsd >= 0 ? '+' : ''}
                                  {fmtUsd(r.primaryPnlUsd)}
                                </span>
                                {barWidth > 2 && (
                                  <svg
                                    viewBox="0 0 100 12"
                                    preserveAspectRatio="none"
                                    aria-hidden="true"
                                    className="w-12 h-2 ml-2 shrink-0 rounded overflow-hidden bg-slate-100 dark:bg-slate-800/70"
                                  >
                                    <rect
                                      x="0"
                                      y="0"
                                      width={barWidth}
                                      height="12"
                                      fill={r.primaryPnlUsd >= 0 ? 'rgb(16 185 129)' : 'rgb(244 63 94)'}
                                      opacity="0.75"
                                    />
                                  </svg>
                                )}
                              </div>
                            </td>
                            <td
                              className={`py-1.5 px-2.5 text-right font-semibold ${
                                r.primaryRoePct > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : r.primaryRoePct < 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              {r.primaryRoePct >= 0 ? '+' : ''}
                              {r.primaryRoePct.toFixed(1)}%
                            </td>
                            <td className="py-1.5 px-2.5 text-right text-slate-700 dark:text-slate-300">
                              <div>{fmtUsd(r.projectedEquityUsd)}</div>
                              <div className="text-[10px] text-slate-400">
                                {r.accountReturnPct >= 0 ? '+' : ''}
                                {r.accountReturnPct.toFixed(2)}% acct
                              </div>
                            </td>
                            {scenarioSubject.mode === 'ticket' && (
                              <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                                {Math.abs(r.movePct) > 0.01 && (
                                  <button
                                    type="button"
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      if (r.primaryPnlUsd >= 0) {
                                        setTakeProfit(String(r.price));
                                        onToast?.(
                                          `Set Take Profit to ${fmtPrice(r.price, scenarioSubject.currency)}`
                                        );
                                      } else {
                                        setStopLoss(String(r.price));
                                        onToast?.(
                                          `Set Stop Loss to ${fmtPrice(r.price, scenarioSubject.currency)}`
                                        );
                                      }
                                    }}
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                                      r.primaryPnlUsd >= 0
                                        ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
                                        : 'border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15'
                                    }`}
                                  >
                                    {r.primaryPnlUsd >= 0 ? 'Set TP' : 'Set SL'}
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-slate-400 font-mono">
                Loading live market price to forecast -50% to +20% price steps.
              </div>
            )}
          </section>

          {/* Desk Navigation Tabs */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-1">
            {(
              [
                {
                  id: 'positions',
                  label: `Positions & Orders (${openEnriched.length}${
                    simOrders.length ? ` · ${simOrders.length} pending` : ''
                  })`,
                },
                { id: 'dca', label: 'DCA / Scale-In' },
                { id: 'journal', label: `Journal & Analytics (${closedTrades.length})` },
                {
                  id: 'alerts',
                  label: `Alerts & Signals (${simAlerts.filter((a) => a.active).length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setDeskTab(tab.id)}
                className={`px-3 py-1.5 rounded-md font-mono text-[11px] font-semibold cursor-pointer transition-colors ${
                  deskTab === tab.id
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {deskTab === 'positions' && (
            <>
              {/* Pending Limit & Conditional Orders */}
              {simOrders.length > 0 && (
                <section className="td-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Pending Limit &amp; Conditional Orders ({simOrders.length})
                    </h2>
                    <span className="font-mono text-[11px] text-slate-400">
                      Auto-executes when live mark crosses trigger
                    </span>
                  </div>
                  <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-2 px-2.5 text-left">Instrument</th>
                          <th className="py-2 px-2.5 text-left">Type / Side</th>
                          <th className="py-2 px-2.5 text-right">Qty</th>
                          <th className="py-2 px-2.5 text-right">Trigger</th>
                          <th className="py-2 px-2.5 text-right">Live</th>
                          <th className="py-2 px-2.5 text-right">Margin Reserved</th>
                          <th className="py-2 px-2.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums font-mono">
                        {simOrders.map((ord) => {
                          const oq =
                            quotes.get(`${ord.source}:${ord.symbol.toUpperCase()}`) ??
                            findSnapshotQuote(ord.symbol, ord.source, snapshotRows);
                          const liveP = oq?.price;
                          return (
                            <tr key={ord.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                              <td className="py-2 px-2.5">
                                <div className="font-bold text-slate-900 dark:text-slate-100">
                                  {ord.symbol}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {ord.leverage}x · {ord.marginMode === 'CROSS' ? 'Cross' : 'Iso'}
                                </div>
                              </td>
                              <td className="py-2 px-2.5">
                                <span
                                  className={`font-bold ${
                                    ord.side === 'LONG'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {ord.orderType === 'LIMIT' ? 'LIMIT' : 'STOP'} {ord.side}
                                </span>
                              </td>
                              <td className="py-2 px-2.5 text-right">{ord.qty}</td>
                              <td className="py-2 px-2.5 text-right font-semibold">
                                {fmtPrice(ord.triggerPrice, ord.currency)}
                              </td>
                              <td className="py-2 px-2.5 text-right text-slate-500">
                                {liveP ? fmtPrice(liveP, ord.currency) : '—'}
                              </td>
                              <td className="py-2 px-2.5 text-right">{fmtUsd(ord.marginReservedUsd)}</td>
                              <td className="py-2 px-2.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const fillP = liveP && liveP > 0 ? liveP : ord.triggerPrice;
                                      await fillSimOrder(ord, fillP);
                                      onToast?.(
                                        `Filled ${ord.side} ${ord.qty} ${ord.symbol} @ ${fmtPrice(fillP, ord.currency)}`
                                      );
                                    }}
                                    className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-semibold hover:bg-blue-700 cursor-pointer"
                                  >
                                    Fill Now
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => cancelSimOrder(ord.id)}
                                    className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 text-[10px] hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Open Positions */}
              <section className="td-card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Open Simulated Positions ({openEnriched.length})
                    </h2>
                    {openEnriched.length > 0 && (
                      <span className="font-mono text-[11px] text-slate-400">
                        Long {fmtUsd(metrics.longNotionalUsd)} · Short {fmtUsd(metrics.shortNotionalUsd)}
                      </span>
                    )}
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoExecuteTargets}
                      onChange={(e) => setAutoExecuteTargets(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700 accent-blue-600 cursor-pointer"
                    />
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Auto-close on TP1 / Trail / SL / TP</span>
                  </label>
                </div>

                {openPositionsMacroAlerts.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/25 px-2.5 py-1.5 text-[11px] text-rose-800 dark:text-rose-200">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <CalendarClock className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                      <span>
                        Pre-event volatility watch ({openPositionsMacroAlerts.map((a) => `${a.symbol}: ${a.country} ${a.eventTitle} (${formatMacroCountdown(a.epoch, macroNowMs)})`).join(' · ')})
                      </span>
                    </span>
                  </div>
                )}

                <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2 px-2.5 text-left">Instrument</th>
                        <th className="py-2 px-2.5 text-left">Side</th>
                        <th className="py-2 px-2.5 text-right">Qty</th>
                        <th className="py-2 px-2.5 text-right">Entry / Liq</th>
                        <th className="py-2 px-2.5 text-right">Mark</th>
                        <th className="py-2 px-2.5 text-right">SL / TP / Trail</th>
                        <th className="py-2 px-2.5 text-right">MTM P&amp;L</th>
                        <th className="py-2 px-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                      {openEnriched.map(
                        ({ trade: t, mark, mtmUsd, netMtmUsd, estFeesUsd, roePct, liqPrice, hitTp1, hitSl, hitTp, hitTrail }) => {
                          const div = t.currency === 'INR' ? usdInr : 1;
                          const runPartial = async (pct: number) => {
                            const exitFeeUsd =
                              (((mark * t.qty * (pct / 100)) / div) * feePctNum) / 100;
                            const partialUsd = mtmUsd * (pct / 100);
                            await partialCloseSimTrade(t, pct, mark, partialUsd, {
                              feeUsd: exitFeeUsd,
                            });
                            onToast?.(
                              `Scaled out ${pct}% of ${t.symbol} @ ${fmtPrice(mark, t.currency)} (${
                                partialUsd >= 0 ? '+' : ''
                              }${fmtUsd(partialUsd)})`
                            );
                          };
                          return (
                            <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                              <td className="py-2 px-2.5">
                                <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                  {t.symbol}
                                </div>
                                <div className="font-mono text-[10px] text-slate-400">
                                  {t.leverage}x · {t.marginMode === 'CROSS' ? 'Cross' : 'Iso'} ·{' '}
                                  {fmtUsd(t.marginUsedUsd)}
                                </div>
                              </td>
                              <td className="py-2 px-2.5 font-mono font-bold">
                                <span
                                  className={
                                    t.side === 'LONG'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }
                                >
                                  {t.side}
                                </span>
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono">{t.qty}</td>
                              <td className="py-2 px-2.5 text-right font-mono">
                                <div>{fmtPrice(t.entryPrice, t.currency)}</div>
                                {liqPrice != null && (
                                  <div className="text-[10px] text-amber-600 dark:text-amber-400">
                                    Liq {fmtPrice(liqPrice, t.currency)}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-semibold">
                                {fmtPrice(mark, t.currency)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono text-[11px]">
                                {editingTradeId === t.id ? (
                                  <div className="flex flex-col gap-1 items-end">
                                    <input
                                      type="number"
                                      step="any"
                                      value={editSl}
                                      onChange={(e) => setEditSl(e.target.value)}
                                      placeholder="SL"
                                      className="w-24 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right"
                                    />
                                    <input
                                      type="number"
                                      step="any"
                                      value={editTp1}
                                      onChange={(e) => setEditTp1(e.target.value)}
                                      placeholder="TP1"
                                      className="w-24 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right"
                                    />
                                    <input
                                      type="number"
                                      step="any"
                                      value={editTp}
                                      onChange={(e) => setEditTp(e.target.value)}
                                      placeholder="TP"
                                      className="w-24 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right"
                                    />
                                    <input
                                      type="number"
                                      step="0.1"
                                      min="0"
                                      value={editTrailPct}
                                      onChange={(e) => setEditTrailPct(e.target.value)}
                                      placeholder="Trail %"
                                      className="w-24 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right"
                                    />
                                    <div className="flex gap-1">
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          const trailPctVal = editTrailPct.trim()
                                            ? Number(editTrailPct)
                                            : null;
                                          const trailStopVal =
                                            trailPctVal && trailPctVal > 0
                                              ? roundPriceClean(
                                                  t.side === 'LONG'
                                                    ? mark * (1 - trailPctVal / 100)
                                                    : mark * (1 + trailPctVal / 100)
                                                )
                                              : null;
                                          await updateSimTradeTargets(t.id, {
                                            stopLoss: editSl.trim() ? Number(editSl) : null,
                                            tp1Price: editTp1.trim() ? Number(editTp1) : null,
                                            takeProfit: editTp.trim() ? Number(editTp) : null,
                                            trailingStopPct: trailPctVal,
                                            trailingPeakPrice: trailPctVal ? mark : null,
                                            trailingStopPrice: trailStopVal,
                                          });
                                          setEditingTradeId(null);
                                          onToast?.('Updated SL / TP / Trailing targets.');
                                        }}
                                        className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] cursor-pointer"
                                      >
                                        Save
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingTradeId(null)}
                                        className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[10px] cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingTradeId(t.id);
                                      setEditSl(t.stopLoss != null ? String(t.stopLoss) : '');
                                      setEditTp1(t.tp1Price != null ? String(t.tp1Price) : '');
                                      setEditTp(t.takeProfit != null ? String(t.takeProfit) : '');
                                      setEditTrailPct(
                                        t.trailingStopPct != null ? String(t.trailingStopPct) : ''
                                      );
                                    }}
                                    className="text-right hover:underline cursor-pointer"
                                    title="Click to edit SL / TP1 / TP / Trailing Stop"
                                  >
                                    {t.tp1Price != null && !t.tp1Executed && (
                                      <div className={hitTp1 ? 'font-bold text-teal-600' : 'text-teal-600 dark:text-teal-400'}>
                                        TP1 {fmtPrice(t.tp1Price, t.currency)} ({t.tp1ClosePct ?? 50}%)
                                      </div>
                                    )}
                                    <div className={hitTp ? 'font-bold text-emerald-600' : 'text-slate-500'}>
                                      TP {t.takeProfit != null ? fmtPrice(t.takeProfit, t.currency) : '—'}
                                      {hitTp ? ' HIT' : ''}
                                    </div>
                                    <div className={hitSl ? 'font-bold text-rose-600' : 'text-slate-500'}>
                                      SL {t.stopLoss != null ? fmtPrice(t.stopLoss, t.currency) : '—'}
                                      {hitSl ? ' HIT' : ''}
                                    </div>
                                    {t.trailingStopPrice != null && (
                                      <div className={hitTrail ? 'font-bold text-orange-600' : 'text-orange-600 dark:text-orange-400'}>
                                        Trail {fmtPrice(t.trailingStopPrice, t.currency)} ({t.trailingStopPct}%)
                                      </div>
                                    )}
                                  </button>
                                )}
                              </td>
                              <td
                                className={`py-2 px-2.5 text-right font-mono font-bold ${
                                  netMtmUsd >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                <div>
                                  {netMtmUsd >= 0 ? '+' : ''}
                                  {fmtUsd(netMtmUsd)}
                                </div>
                                <div className="text-[10px]">
                                  {roePct >= 0 ? '+' : ''}
                                  {roePct.toFixed(1)}% ROE
                                </div>
                                <div className="text-[9.5px] font-normal text-slate-400">
                                  Fees -{fmtUsd(estFeesUsd)}
                                </div>
                              </td>
                              <td className="py-2 px-2.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => runPartial(25)}
                                    title="Partial Close 25%"
                                    className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300 hover:border-blue-500 cursor-pointer"
                                  >
                                    -25%
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => runPartial(50)}
                                    title="Partial Close 50%"
                                    className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300 hover:border-blue-500 cursor-pointer"
                                  >
                                    -50%
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setScenarioTargetId(t.id);
                                      setScenarioTargetManual(true);
                                      setManualStepLocked(false);
                                    }}
                                    title="Simulate -50% to +20% price ladder for this position"
                                    className={`p-1 rounded border cursor-pointer ${
                                      scenarioTargetId === t.id
                                        ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-500/10'
                                        : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:border-blue-500 hover:text-blue-600'
                                    }`}
                                  >
                                    <SlidersHorizontal className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await updateSimTradeTargets(t.id, {
                                        stopLoss: t.entryPrice,
                                        takeProfit: t.takeProfit ?? null,
                                      });
                                      onToast?.(
                                        `Moved ${t.symbol} SL to breakeven (${fmtPrice(t.entryPrice, t.currency)})`
                                      );
                                    }}
                                    title="Move Stop Loss to Breakeven"
                                    className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-800 text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300 hover:border-blue-500 cursor-pointer"
                                  >
                                    BE
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const tpRef = t.takeProfit ?? mark * (t.side === 'LONG' ? 1.02 : 0.98);
                                      const dir = tpRef >= mark ? 'ABOVE' : 'BELOW';
                                      await addSimAlert({
                                        symbol: t.symbol,
                                        source: t.source,
                                        targetPrice: tpRef,
                                        direction: dir,
                                        label: `${t.symbol} Target`,
                                        sound: true,
                                      });
                                      onToast?.(
                                        `Alert set for ${t.symbol} ${dir} ${fmtPrice(tpRef, t.currency)}`
                                      );
                                    }}
                                    title="Set Price Alert"
                                    className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-blue-500 hover:text-blue-600 cursor-pointer"
                                  >
                                    <Bell className="w-3.5 h-3.5" />
                                  </button>
                                  {onSelectSymbol && (
                                    <button
                                      type="button"
                                      onClick={() => onSelectSymbol(t.symbol, t.source)}
                                      title="Open Chart"
                                      className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-blue-500 hover:text-blue-600 cursor-pointer"
                                    >
                                      <TrendingUp className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const exitFeeUsd = (((mark * t.qty) / div) * feePctNum) / 100;
                                      await closeSimTrade(t, mark, mtmUsd, exitFeeUsd);
                                      const netUsd = mtmUsd - exitFeeUsd;
                                      onToast?.(
                                        `Closed ${t.symbol} @ ${fmtPrice(mark, t.currency)} (${
                                          netUsd >= 0 ? '+' : ''
                                        }${fmtUsd(netUsd)})`
                                      );
                                    }}
                                    className="px-2 py-1 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold text-[11px] hover:opacity-90 cursor-pointer"
                                  >
                                    Close Mkt
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        }
                      )}
                      {!openEnriched.length && (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-slate-400">
                            No open simulated positions. Submit a paper trade from the order ticket on the left.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Closed Trades History */}
              <section className="td-card p-4 space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Closed Paper Trade History ({closedTrades.length})
                </h2>
                <div className="overflow-x-auto max-h-80 overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                      <tr>
                        <th className="py-2 px-2.5 text-left">Instrument</th>
                        <th className="py-2 px-2.5 text-left">Side</th>
                        <th className="py-2 px-2.5 text-right">Qty</th>
                        <th className="py-2 px-2.5 text-right">Entry → Exit</th>
                        <th className="py-2 px-2.5 text-right">Realized P&amp;L</th>
                        <th className="py-2 px-2.5 text-right">Closed</th>
                        <th className="py-2 px-2.5 text-right" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                      {closedTrades.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                          <td className="py-1.5 px-2.5 font-mono font-bold">{t.symbol}</td>
                          <td className="py-1.5 px-2.5 font-mono">
                            <span
                              className={
                                t.side === 'LONG'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }
                            >
                              {t.side} {t.leverage}x
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono">{t.qty}</td>
                          <td className="py-1.5 px-2.5 text-right font-mono text-slate-600 dark:text-slate-300">
                            {fmtPrice(t.entryPrice, t.currency)} →{' '}
                            {t.exitPrice != null ? fmtPrice(t.exitPrice, t.currency) : '—'}
                          </td>
                          <td
                            className={`py-1.5 px-2.5 text-right font-mono font-bold ${
                              t.realizedPnlUsd >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {t.realizedPnlUsd >= 0 ? '+' : ''}
                            {fmtUsd(t.realizedPnlUsd)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono text-[11px] text-slate-400">
                            {t.updatedAtMs ? istStamp(t.updatedAtMs) : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => deleteSimTrade(t.id)}
                              aria-label={`Delete closed trade ${t.symbol}`}
                              className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      {!closedTrades.length && (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-slate-400">
                            Closed paper trades will appear here with realized P&amp;L and profit statistics.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          <Suspense fallback={<div className="td-card p-5 text-xs text-slate-500 dark:text-slate-400">Loading desk panel…</div>}>
            {deskTab === 'dca' && (
              <SimDcaPlannerPanel
                openEnriched={openEnriched.map((o) => ({ trade: o.trade, mark: o.mark }))}
                holdingsEnriched={holdingsEnriched.map((h) => ({
                  holding: h.holding,
                  mark: h.mark,
                  costUsd: h.costUsd,
                }))}
                defaultSym={sym.trim().toUpperCase() || 'BTCUSDT'}
                defaultSrc={src}
                defaultLivePrice={ticketLiveQuote?.price ?? Number(entryPrice) ?? 0}
                defaultCur={ticketCur}
                usdInr={usdInr}
                simCashUsd={simCashUsd}
                feeRatePct={feePctNum}
                quotes={quotes}
                onExecuteScaleIn={async (trade, addQty, fillPrice, addMarginUsd, addFeeUsd) => {
                  await scaleInSimTrade(trade.id, addQty, fillPrice, addMarginUsd, addFeeUsd);
                }}
                onPlaceLimitTranche={async (params) => {
                  const div = params.currency === 'INR' ? usdInr : 1;
                  const notionalUsd = (params.triggerPrice * params.qty) / div;
                  const marginReservedUsd = notionalUsd / params.leverage;
                  await placeSimOrder({
                    symbol: params.symbol,
                    source: params.source,
                    side: params.side,
                    orderType: 'LIMIT',
                    triggerPrice: params.triggerPrice,
                    qty: params.qty,
                    leverage: params.leverage,
                    marginMode: params.marginMode,
                    marginReservedUsd: Number(marginReservedUsd.toFixed(2)),
                    feeRatePct: feePctNum,
                    fundingRatePer8h: fundingPctNum,
                    currency: params.currency,
                    notes: 'DCA Tranche',
                  });
                }}
                onToast={onToast}
              />
            )}

            {deskTab === 'journal' && (
              <SimAnalyticsJournalPanel
                closedTrades={closedTrades}
                startingCapitalUsd={simStartingCapitalUsd}
                currentEquityUsd={metrics.equityUsd}
                dailyPnl={dailyPnl}
                onUpdateTradeNote={async (id, note) => {
                  await updateSimTradeTargets(id, { notes: note });
                }}
                onToast={onToast}
              />
            )}

            {deskTab === 'alerts' && (
              <SimAlertsPanel
                alerts={simAlerts}
                defaultSymbol={sym.trim().toUpperCase() || 'BTCUSDT'}
                defaultSource={src}
                livePrice={ticketLiveQuote?.price ?? null}
                onAddAlert={async (input) => {
                  await addSimAlert(input);
                }}
                onToggleAlert={toggleSimAlert}
                onDeleteAlert={deleteSimAlert}
                onToast={onToast}
              />
            )}
          </Suspense>
        </div>
      </div>
    </div>
  );
};
