import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  Bell,
  Briefcase,
  Download,
  Edit3,
  FileSpreadsheet,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  FastInfoRow,
  PageSheetTable,
  PortfolioAssetClass,
  PortfolioHoldingItem,
  SimPrefillTarget,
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
import { MACRO_NAME } from '../services/symbols';
import { useAppData } from '../contexts/AppDataContext';
import { useGoogleSheets } from '../contexts/GoogleSheetsContext';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { downloadLocal, readStorageJson, writeStorageJson } from '../utils/format';
import { EnrichedHolding, RealizedExitItem } from '../utils/portfolioAnalytics';
import {
  PortfolioBenchmarkTab,
  PortfolioRebalanceTab,
  PortfolioRiskStressTab,
  PortfolioWatchlistAndLedgerTab,
} from './PortfolioAnalyticsTabs';

type PortfolioSubTab = 'overview' | 'benchmark' | 'rebalance' | 'risk' | 'watchlist';

const LS_PORTFOLIO_TARGETS_KEY = 'cd-portfolio-targets-v1';
const LS_PORTFOLIO_REALIZED_KEY = 'cd-portfolio-realized-v1';

interface PortfolioViewProps {
  snapshotRows: FastInfoRow[];
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onSimulateSymbol?: (sym: string, src: SymbolSource, prefill?: Partial<SimPrefillTarget>) => void;
  onOpenGoogleSheets?: () => void;
  onToast?: (msg: string) => void;
}

const ASSET_CLASSES: PortfolioAssetClass[] = ['Stock', 'Crypto', 'Index/ETF', 'Commodity', 'Forex'];

const CLASS_COLORS: Record<PortfolioAssetClass, string> = {
  Stock: 'bg-blue-500',
  Crypto: 'bg-amber-500',
  'Index/ETF': 'bg-emerald-500',
  Commodity: 'bg-purple-500',
  Forex: 'bg-cyan-500',
};

function inferDefaults(rawSym: string): {
  source: SymbolSource;
  assetClass: PortfolioAssetClass;
  currency: 'INR' | 'USD';
} {
  const s = rawSym.trim().toUpperCase();
  if (/USDT$/.test(s)) return { source: 'bn', assetClass: 'Crypto', currency: 'USD' };
  if (/-USD$/.test(s)) return { source: 'yf', assetClass: 'Crypto', currency: 'USD' };
  if (/=F$/.test(s)) return { source: 'yf', assetClass: 'Commodity', currency: 'USD' };
  if (/=X$/.test(s)) return { source: 'yf', assetClass: 'Forex', currency: s.includes('INR') ? 'INR' : 'USD' };
  if (s.startsWith('^')) {
    return {
      source: 'yf',
      assetClass: 'Index/ETF',
      currency: /\^(NSE|BSESN|CNX)/i.test(s) ? 'INR' : 'USD',
    };
  }
  if (/\.(NS|BO)$/i.test(s)) return { source: 'yf', assetClass: 'Stock', currency: 'INR' };
  if (['AAPL', 'MSFT', 'NVDA', 'TSLA', 'GOOGL', 'AMZN', 'META', 'NFLX', 'AMD', 'SPY', 'QQQ'].includes(s)) {
    return { source: 'yf', assetClass: 'Stock', currency: 'USD' };
  }
  return { source: 'nse', assetClass: 'Stock', currency: 'INR' };
}

function fmtMoney(val: number, cur: 'USD' | 'INR'): string {
  const abs = Math.abs(val);
  const dec = abs >= 1000 ? 2 : abs >= 1 ? 2 : 4;
  const formatted = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
  const sign = val < 0 ? '-' : '';
  return `${sign}${cur === 'INR' ? '₹' : '$'}${formatted}`;
}

export const PortfolioView: React.FC<PortfolioViewProps> = ({
  snapshotRows,
  onSelectSymbol,
  onSimulateSymbol,
  onOpenGoogleSheets,
  onToast,
}) => {
  const {
    holdings,
    watchlist,
    simCashUsd,
    simTrades,
    addHolding,
    updateHolding,
    deleteHolding,
    addSimAlert,
  } = useAppData();
  const {
    config: sheetConfig,
    needsAuth: sheetNeedsAuth,
    hasPendingPush,
    diffSummary,
    requestPushNow,
  } = useGoogleSheets();

  const [activeTab, setActiveTab] = useState<PortfolioSubTab>('overview');
  const [displayCur, setDisplayCur] = useState<'USD' | 'INR'>('USD');
  const [includeSim, setIncludeSim] = useState(false);
  const [quotes, setQuotes] = useState<Map<string, LiveQuoteResult>>(new Map());
  const [refreshing, setRefreshing] = useState(false);

  // Target weights & Realized Exits persisted locally
  const [targetsPct, setTargetsPct] = useState<Record<string, number>>(() =>
    readStorageJson<Record<string, number>>(LS_PORTFOLIO_TARGETS_KEY, {})
  );
  const [realizedExits, setRealizedExits] = useState<RealizedExitItem[]>(() => {
    const raw = readStorageJson<unknown>(LS_PORTFOLIO_REALIZED_KEY, []);
    return Array.isArray(raw) ? (raw as RealizedExitItem[]) : [];
  });

  // Inline Sell / Partial Exit dialog state
  const [sellTarget, setSellTarget] = useState<{ holding: PortfolioHoldingItem; livePrice: number } | null>(null);
  const [sellQty, setSellQty] = useState('');
  const [sellPrice, setSellPrice] = useState('');

  // Add / Edit Form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sym, setSym] = useState('');
  const [src, setSrc] = useState<SymbolSource>('nse');
  const [name, setName] = useState('');
  const [assetClass, setAssetClass] = useState<PortfolioAssetClass>('Stock');
  const [qty, setQty] = useState('');
  const [avgCost, setAvgCost] = useState('');
  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');
  const [targetPrice, setTargetPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [fetchingCost, setFetchingCost] = useState(false);

  const usdInr = useMemo(() => getUsdInrRate(snapshotRows), [snapshotRows]);

  const updateTargets = useCallback((next: Record<string, number>) => {
    setTargetsPct(next);
    writeStorageJson(LS_PORTFOLIO_TARGETS_KEY, next);
  }, []);

  const persistRealized = useCallback((next: RealizedExitItem[]) => {
    setRealizedExits(next);
    writeStorageJson(LS_PORTFOLIO_REALIZED_KEY, next);
  }, []);

  const toDisplay = useCallback(
    (amount: number, fromCur: 'INR' | 'USD') => {
      if (fromCur === displayCur) return amount;
      if (fromCur === 'INR' && displayCur === 'USD') return amount / usdInr;
      return amount * usdInr;
    },
    [displayCur, usdInr]
  );

  const refreshQuotes = useCallback(
    async (force = false) => {
      if (!holdings.length) return;
      setRefreshing(true);
      try {
        const res = await Promise.all(
          holdings.map(async (h) => {
            const q = await fetchLiveQuote(h.symbol, h.source, snapshotRows, force);
            return [`${h.source}:${h.symbol.toUpperCase()}`, q] as const;
          })
        );
        setQuotes((prev) => {
          const next = new Map(prev);
          for (const [k, q] of res) {
            if (q) next.set(k, q);
          }
          return next;
        });
      } finally {
        setRefreshing(false);
      }
    },
    [holdings, snapshotRows]
  );

  useEffect(() => {
    if (!holdings.length) return;
    let cancelled = false;
    setQuotes((prev) => {
      const next = new Map(prev);
      for (const h of holdings) {
        const snap = findSnapshotQuote(h.symbol, h.source, snapshotRows);
        if (snap) next.set(`${h.source}:${h.symbol.toUpperCase()}`, snap);
      }
      return next;
    });
    Promise.all(
      holdings.map(async (h) => {
        const q = await fetchLiveQuote(h.symbol, h.source, snapshotRows, false);
        return [`${h.source}:${h.symbol.toUpperCase()}`, q] as const;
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
  }, [holdings, snapshotRows]);

  const bnHoldingsKey = useMemo(
    () =>
      [...new Set(holdings.filter((h) => h.source === 'bn').map((h) => h.symbol.trim().toUpperCase()))]
        .sort()
        .join(','),
    [holdings]
  );

  // Real-time Binance !miniTicker@arr WebSocket price stream for crypto holdings
  useEffect(() => {
    if (!bnHoldingsKey) return;
    const targetSyms = bnHoldingsKey.split(',').filter(Boolean);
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
  }, [bnHoldingsKey]);

  const resetForm = () => {
    setEditingId(null);
    setSym('');
    setSrc('nse');
    setName('');
    setAssetClass('Stock');
    setQty('');
    setAvgCost('');
    setCurrency('INR');
    setTargetPrice('');
    setStopLoss('');
    setNotes('');
  };

  const handleEditStart = (h: PortfolioHoldingItem) => {
    setEditingId(h.id);
    setSym(h.symbol);
    setSrc(h.source);
    setName(h.name || '');
    setAssetClass(h.assetClass);
    setQty(String(h.qty));
    setAvgCost(String(h.avgCost));
    setCurrency(h.currency);
    setTargetPrice(h.targetPrice != null ? String(h.targetPrice) : '');
    setStopLoss(h.stopLoss != null ? String(h.stopLoss) : '');
    setNotes(h.notes || '');
  };

  const handleFetchCostPrice = async () => {
    const clean = sym.trim().toUpperCase();
    if (!clean) return;
    setFetchingCost(true);
    try {
      const q = await fetchLiveQuote(clean, src, snapshotRows, true);
      if (q) {
        setAvgCost(String(q.price));
        setCurrency(q.currency);
        onToast?.(`Loaded live price for ${clean}: ${q.price} ${q.currency}`);
      } else {
        onToast?.(`No live quote found for ${clean} (${src.toUpperCase()}).`);
      }
    } finally {
      setFetchingCost(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSym = sym.trim().toUpperCase();
    const numQty = Number(qty);
    const numCost = Number(avgCost);
    if (!cleanSym || !Number.isFinite(numQty) || numQty <= 0 || !Number.isFinite(numCost) || numCost < 0) {
      onToast?.('Enter a valid symbol, positive quantity, and cost basis.');
      return;
    }
    const numTarget = targetPrice.trim() ? Number(targetPrice) : undefined;
    const numStop = stopLoss.trim() ? Number(stopLoss) : undefined;
    setSubmitting(true);
    try {
      if (editingId) {
        await updateHolding(editingId, {
          name: name.trim(),
          assetClass,
          qty: numQty,
          avgCost: numCost,
          currency,
          targetPrice: numTarget,
          stopLoss: numStop,
          notes: notes.trim(),
        });
        onToast?.(`Updated ${cleanSym} holding.`);
      } else {
        await addHolding({
          symbol: cleanSym,
          source: src,
          name: name.trim() || MACRO_NAME[cleanSym] || undefined,
          assetClass,
          qty: numQty,
          avgCost: numCost,
          currency,
          targetPrice: numTarget,
          stopLoss: numStop,
          notes: notes.trim() || undefined,
        });
        onToast?.(`Added ${cleanSym} to portfolio.`);
      }
      resetForm();
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Unable to save holding');
    } finally {
      setSubmitting(false);
    }
  };

  const enrichedBase = useMemo(() => {
    return holdings.map((h) => {
      const q = quotes.get(`${h.source}:${h.symbol.toUpperCase()}`);
      const livePrice = q?.price ?? h.avgCost;
      const investedNative = h.qty * h.avgCost;
      const valueNative = h.qty * livePrice;
      const pnlNative = valueNative - investedNative;
      const pnlPct = investedNative > 0 ? (pnlNative / investedNative) * 100 : 0;

      const investedDisp = toDisplay(investedNative, h.currency);
      const valueDisp = toDisplay(valueNative, h.currency);
      const pnlDisp = toDisplay(pnlNative, h.currency);

      const hitTarget = Boolean(q && h.targetPrice != null && h.targetPrice > 0 && q.price >= h.targetPrice);
      const hitStop = Boolean(q && h.stopLoss != null && h.stopLoss > 0 && q.price <= h.stopLoss);

      return {
        holding: h,
        quote: q || null,
        livePrice,
        investedNative,
        valueNative,
        pnlNative,
        pnlPct,
        investedDisp,
        valueDisp,
        pnlDisp,
        hitTarget,
        hitStop,
      };
    });
  }, [holdings, quotes, toDisplay]);

  const rawTotalValDisp = useMemo(
    () => enrichedBase.reduce((a, x) => a + x.valueDisp, 0),
    [enrichedBase]
  );

  const enriched = useMemo<(typeof enrichedBase[number] & EnrichedHolding)[]>(() => {
    return enrichedBase.map((x) => ({
      ...x,
      weightPct: rawTotalValDisp > 0 ? (x.valueDisp / rawTotalValDisp) * 100 : 0,
    }));
  }, [enrichedBase, rawTotalValDisp]);

  const simEquityDisp = useMemo(() => {
    const openMarginUsd = simTrades
      .filter((t) => t.status === 'OPEN')
      .reduce((acc, t) => acc + t.marginUsedUsd, 0);
    return toDisplay(simCashUsd + openMarginUsd, 'USD');
  }, [simCashUsd, simTrades, toDisplay]);

  const summary = useMemo(() => {
    const totalVal = enriched.reduce((a, x) => a + x.valueDisp, 0);
    const totalCost = enriched.reduce((a, x) => a + x.investedDisp, 0);
    const totalPnl = totalVal - totalCost;
    const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;

    const byClass = new Map<PortfolioAssetClass, number>();
    ASSET_CLASSES.forEach((c) => byClass.set(c, 0));
    for (const x of enriched) {
      byClass.set(x.holding.assetClass, (byClass.get(x.holding.assetClass) || 0) + x.valueDisp);
    }
    const alloc = [...byClass.entries()]
      .filter(([, v]) => v > 0)
      .map(([cls, val]) => ({
        cls,
        val,
        pct: totalVal > 0 ? (val / totalVal) * 100 : 0,
      }))
      .sort((a, b) => b.val - a.val);

    const sortedPerf = [...enriched].sort((a, b) => b.pnlPct - a.pnlPct);
    return {
      totalVal,
      combinedVal: totalVal + (includeSim ? simEquityDisp : 0),
      totalCost,
      totalPnl,
      totalPnlPct,
      alloc,
      best: sortedPerf[0] || null,
      worst: sortedPerf.length > 1 ? sortedPerf[sortedPerf.length - 1] : null,
    };
  }, [enriched, includeSim, simEquityDisp]);

  const handleOpenSell = (holding: PortfolioHoldingItem, livePrice: number) => {
    setSellTarget({ holding, livePrice });
    setSellQty(String(holding.qty));
    setSellPrice(String(livePrice));
  };

  const handleConfirmSell = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sellTarget) return;
    const h = sellTarget.holding;
    const q = Number(sellQty);
    const px = Number(sellPrice);
    if (!Number.isFinite(q) || q <= 0 || q > h.qty + 1e-8 || !Number.isFinite(px) || px < 0) {
      onToast?.('Enter a valid quantity (up to holding qty) and exit price.');
      return;
    }
    const realizedNative = (px - h.avgCost) * q;
    const costRemoved = h.avgCost * q;
    const retPct = costRemoved > 0 ? (realizedNative / costRemoved) * 100 : 0;

    const exitEntry: RealizedExitItem = {
      id: `rx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      symbol: h.symbol,
      source: h.source,
      assetClass: h.assetClass,
      qty: q,
      avgCost: h.avgCost,
      exitPrice: px,
      currency: h.currency,
      realizedPnlNative: realizedNative,
      returnPct: retPct,
      notes: h.notes,
      exitedAtMs: Date.now(),
    };

    if (q >= h.qty - 1e-8) {
      await deleteHolding(h.id);
    } else {
      await updateHolding(h.id, { qty: Number((h.qty - q).toFixed(6)) });
    }
    persistRealized([exitEntry, ...realizedExits].slice(0, 200));
    setSellTarget(null);
    onToast?.(
      `Logged ${q} ${h.symbol} exit @ ${fmtMoney(px, h.currency)} (${realizedNative >= 0 ? '+' : ''}${fmtMoney(realizedNative, h.currency)})`
    );
  };

  const handleArmHoldingAlert = async (h: PortfolioHoldingItem, livePrice: number) => {
    const target = h.targetPrice && h.targetPrice > 0 ? h.targetPrice : Number((livePrice * 1.05).toFixed(livePrice >= 100 ? 2 : 4));
    const dir: 'ABOVE' | 'BELOW' = target >= livePrice ? 'ABOVE' : 'BELOW';
    await addSimAlert({
      symbol: h.symbol.toUpperCase(),
      source: h.source,
      targetPrice: target,
      direction: dir,
      label: `Portfolio ${h.symbol} Target`,
      sound: true,
    });
    onToast?.(`Armed price alert on ${h.symbol} ${dir === 'ABOVE' ? '≥' : '≤'} ${fmtMoney(target, h.currency)}`);
  };

  const exportCsv = () => {
    const header = [
      'symbol',
      'source',
      'name',
      'assetClass',
      'qty',
      'avgCost',
      'livePrice',
      'currency',
      'investedNative',
      'valueNative',
      'pnlNative',
      'pnlPct',
      'targetPrice',
      'stopLoss',
    ];
    const lines = [header.join(',')].concat(
      enriched.map((x) =>
        [
          x.holding.symbol,
          x.holding.source,
          x.holding.name || '',
          x.holding.assetClass,
          x.holding.qty,
          x.holding.avgCost,
          x.livePrice,
          x.holding.currency,
          x.investedNative.toFixed(2),
          x.valueNative.toFixed(2),
          x.pnlNative.toFixed(2),
          x.pnlPct.toFixed(2),
          x.holding.targetPrice ?? '',
          x.holding.stopLoss ?? '',
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      )
    );
    downloadLocal('trackerdesk-portfolio.csv', lines.join('\r\n'), 'text/csv');
  };

  const portfolioSheetTables = useMemo<PageSheetTable[]>(() => {
    const tables: PageSheetTable[] = [
      {
        tabName: 'Portfolio - All',
        description: `Live valuation in ${displayCur} (USD/INR ${usdInr.toFixed(2)})`,
        headers: [
          'Symbol',
          'Feed',
          'Name',
          'AssetClass',
          'Qty',
          'AvgCost',
          'LivePrice',
          'WeightPct',
          'NativeCurrency',
          `Invested (${displayCur})`,
          `Value (${displayCur})`,
          `PnL (${displayCur})`,
          'PnLPct',
          'TargetPrice',
          'StopLoss',
          'Notes',
        ],
        rows: enriched.map((x) => [
          x.holding.symbol,
          x.holding.source.toUpperCase(),
          x.holding.name || '',
          x.holding.assetClass,
          x.holding.qty,
          x.holding.avgCost,
          Number(x.livePrice.toFixed(4)),
          Number(x.weightPct.toFixed(2)),
          x.holding.currency,
          Number(x.investedDisp.toFixed(2)),
          Number(x.valueDisp.toFixed(2)),
          Number(x.pnlDisp.toFixed(2)),
          Number(x.pnlPct.toFixed(2)),
          x.holding.targetPrice ?? '',
          x.holding.stopLoss ?? '',
          x.holding.notes || '',
        ]),
      },
    ];
    if (realizedExits.length > 0) {
      tables.push({
        tabName: 'Portfolio - Realized Exits',
        description: 'Logged partial and full exits',
        headers: ['Symbol', 'AssetClass', 'Qty', 'AvgCost', 'ExitPrice', 'Currency', 'RealizedPnL', 'ReturnPct', 'ExitedAt'],
        rows: realizedExits.map((r) => [
          r.symbol,
          r.assetClass,
          r.qty,
          r.avgCost,
          r.exitPrice,
          r.currency,
          Number(r.realizedPnlNative.toFixed(2)),
          Number(r.returnPct.toFixed(2)),
          new Date(r.exitedAtMs).toISOString(),
        ]),
      });
    }
    return tables;
  }, [enriched, displayCur, usdInr, realizedExits]);
  usePublishPageSheet('portfolio', portfolioSheetTables);

  return (
    <div className="space-y-4">
      {/* Header & KPI Cards */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Multi-Asset Portfolio Tracker
              </h1>
              <span className="font-mono text-[11px] text-slate-400">
                Local storage mode
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              Live valuation across NSE equities, Global stocks, Crypto, Commodities &amp; FX · FX 1 USD = ₹{usdInr.toFixed(2)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIncludeSim((v) => !v)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
                includeSim
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Include Paper Simulator Cash & Margin in Net Worth"
            >
              {includeSim ? 'Spot + Sim Net Worth' : '+ Include Paper Sim'}
            </button>

            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
              {(['USD', 'INR'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setDisplayCur(c)}
                  className={`px-2.5 py-1 rounded-md font-mono font-semibold cursor-pointer ${
                    displayCur === c
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => refreshQuotes(true)}
              disabled={refreshing || !holdings.length}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh Quotes</span>
            </button>

            <button
              type="button"
              onClick={exportCsv}
              disabled={!holdings.length}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>

            {sheetConfig && !sheetNeedsAuth && hasPendingPush ? (
              <button
                type="button"
                onClick={requestPushNow}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Sync to Sheet ({diffSummary.totalChanges})</span>
              </button>
            ) : (
              onOpenGoogleSheets && (
                <button
                  type="button"
                  onClick={onOpenGoogleSheets}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{sheetConfig ? 'Google Sheet Linked' : 'Google Sheets Sync'}</span>
                </button>
              )
            )}
          </div>
        </div>

        {/* Summary KPI Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {includeSim ? 'Combined Net Worth' : 'Net Portfolio Value'}
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtMoney(summary.combinedVal, displayCur)}
            </div>
            <div className="font-mono text-[11px] text-slate-400 mt-0.5 tabular-nums">
              {includeSim
                ? `Spot ${fmtMoney(summary.totalVal, displayCur)} + Sim ${fmtMoney(simEquityDisp, displayCur)}`
                : `${holdings.length} positions · ${watchlist.length} watched`}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Invested Cost Basis</div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtMoney(summary.totalCost, displayCur)}
            </div>
            <div className="font-mono text-[11px] text-slate-400 mt-0.5">Converted at live FX</div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Unrealized P&amp;L</div>
            <div
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                summary.totalPnl >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {summary.totalPnl >= 0 ? '+' : ''}
              {fmtMoney(summary.totalPnl, displayCur)}
            </div>
            <div
              className={`font-mono text-[11px] mt-0.5 tabular-nums ${
                summary.totalPnlPct >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {summary.totalPnlPct >= 0 ? '+' : ''}
              {summary.totalPnlPct.toFixed(2)}% return
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Best / Laggard</div>
            {summary.best ? (
              <>
                <div className="mt-1 font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400 truncate tabular-nums">
                  {summary.best.holding.symbol} ({summary.best.pnlPct >= 0 ? '+' : ''}
                  {summary.best.pnlPct.toFixed(2)}%)
                </div>
                {summary.worst && (
                  <div className="mt-1 font-mono text-xs font-semibold text-rose-600 dark:text-rose-400 truncate tabular-nums">
                    {summary.worst.holding.symbol} ({summary.worst.pnlPct >= 0 ? '+' : ''}
                    {summary.worst.pnlPct.toFixed(2)}%)
                  </div>
                )}
              </>
            ) : (
              <div className="mt-1 font-mono text-xs text-slate-400">Add positions below</div>
            )}
          </div>
        </div>

        {/* Asset Class Allocation Bar */}
        {summary.alloc.length > 0 && (
          <div className="space-y-1.5">
            <div className="h-2.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 flex">
              {summary.alloc.map((a) => (
                <div
                  key={a.cls}
                  className={CLASS_COLORS[a.cls]}
                  style={{ width: `${a.pct}%` }}
                  title={`${a.cls}: ${a.pct.toFixed(1)}% (${fmtMoney(a.val, displayCur)})`}
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
              {summary.alloc.map((a) => (
                <span key={a.cls} className="inline-flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-sm ${CLASS_COLORS[a.cls]}`} />
                  <span>
                    {a.cls}: {a.pct.toFixed(1)}% ({fmtMoney(a.val, displayCur)})
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Portfolio Desk Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-slate-100 dark:border-slate-800">
          {(
            [
              { id: 'overview', label: `Overview & Holdings (${holdings.length})` },
              { id: 'benchmark', label: 'Benchmark & Performance' },
              { id: 'rebalance', label: 'Rebalance & Targets' },
              { id: 'risk', label: 'Risk & Stress Test' },
              { id: 'watchlist', label: `Watchlist (${watchlist.length}) & Exits (${realizedExits.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                activeTab === t.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </section>

      {activeTab === 'benchmark' && <PortfolioBenchmarkTab enriched={enriched} />}

      {activeTab === 'rebalance' && (
        <PortfolioRebalanceTab
          enriched={enriched}
          displayCur={displayCur}
          usdInr={usdInr}
          targetsPct={targetsPct}
          onChangeTarget={(id, val) => updateTargets({ ...targetsPct, [id]: val })}
          onBulkTargets={updateTargets}
          onSimulateSymbol={onSimulateSymbol}
        />
      )}

      {activeTab === 'risk' && (
        <PortfolioRiskStressTab
          enriched={enriched}
          totalValDisp={summary.totalVal}
          totalCostDisp={summary.totalCost}
          displayCur={displayCur}
        />
      )}

      {activeTab === 'watchlist' && (
        <PortfolioWatchlistAndLedgerTab
          snapshotRows={snapshotRows}
          realizedExits={realizedExits}
          onDeleteRealized={(id) => persistRealized(realizedExits.filter((r) => r.id !== id))}
          onClearRealized={() => persistRealized([])}
          onSelectSymbol={onSelectSymbol}
          onSimulateSymbol={onSimulateSymbol}
          onPrefillHoldingForm={(s, targetSrc, px) => {
            setEditingId(null);
            setSym(s);
            setSrc(targetSrc);
            const inf = inferDefaults(s);
            setAssetClass(inf.assetClass);
            setCurrency(detectAssetCurrency(s, targetSrc));
            if (px != null && px > 0) setAvgCost(String(px));
            setActiveTab('overview');
          }}
          onToast={onToast}
        />
      )}

      {activeTab === 'overview' && (
        <>
          {/* Inline Partial / Full Exit Ledger Bar */}
          {sellTarget && (
            <section className="td-card p-4 space-y-2 border border-amber-300 dark:border-amber-800/70">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Log Realized Exit · {sellTarget.holding.symbol} (Holding {sellTarget.holding.qty} @{' '}
                  {fmtMoney(sellTarget.holding.avgCost, sellTarget.holding.currency)})
                </div>
                <div className="flex items-center gap-1.5 text-[11px] font-mono">
                  {[0.25, 0.5, 1].map((frac) => (
                    <button
                      key={frac}
                      type="button"
                      onClick={() => setSellQty(String(Number((sellTarget.holding.qty * frac).toFixed(6))))}
                      className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {frac * 100}%
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setSellTarget(null)}
                    className="px-2 py-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              <form onSubmit={handleConfirmSell} className="flex flex-wrap items-end gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Sell Qty</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    max={sellTarget.holding.qty}
                    required
                    value={sellQty}
                    onChange={(e) => setSellQty(e.target.value)}
                    className="w-32 px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    Exit Price ({sellTarget.holding.currency})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={sellPrice}
                    onChange={(e) => setSellPrice(e.target.value)}
                    className="w-36 px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  />
                </div>
                <div className="pb-1.5 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                  Est. Realized:{' '}
                  {(() => {
                    const q = Number(sellQty) || 0;
                    const p = Number(sellPrice) || 0;
                    const pnl = (p - sellTarget.holding.avgCost) * q;
                    return (
                      <strong className={pnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                        {pnl >= 0 ? '+' : ''}
                        {fmtMoney(pnl, sellTarget.holding.currency)}
                      </strong>
                    );
                  })()}
                </div>
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 cursor-pointer"
                >
                  Confirm Exit &amp; Log
                </button>
              </form>
            </section>
          )}

          {/* Add / Edit Holding Form */}
          <section className="td-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {editingId ? 'Edit Holding' : 'Add Holding Position'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <div className="lg:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">Symbol</label>
            <input
              type="text"
              required
              disabled={Boolean(editingId)}
              value={sym}
              onChange={(e) => {
                const v = e.target.value;
                setSym(v);
                if (!editingId && v.trim()) {
                  const inf = inferDefaults(v);
                  setSrc(inf.source);
                  setAssetClass(inf.assetClass);
                  setCurrency(inf.currency);
                }
              }}
              placeholder="RELIANCE / BTCUSDT / AAPL"
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 disabled:opacity-60"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">Feed &amp; Class</label>
            <div className="grid grid-cols-2 gap-1">
              <select
                disabled={Boolean(editingId)}
                value={src}
                onChange={(e) => {
                  const nextSrc = e.target.value as SymbolSource;
                  setSrc(nextSrc);
                  setCurrency(detectAssetCurrency(sym, nextSrc));
                }}
                className="px-1.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                <option value="nse">NSE</option>
                <option value="yf">Yahoo</option>
                <option value="bn">Binance</option>
              </select>
              <select
                value={assetClass}
                onChange={(e) => setAssetClass(e.target.value as PortfolioAssetClass)}
                className="px-1.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                {ASSET_CLASSES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">Quantity</label>
            <input
              type="number"
              step="any"
              min="0"
              required
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder="e.g. 25"
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />
          </div>

          <div className="lg:col-span-2">
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] text-slate-500">Avg Cost ({currency})</label>
              <button
                type="button"
                onClick={handleFetchCostPrice}
                disabled={fetchingCost || !sym.trim()}
                className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40 cursor-pointer"
              >
                {fetchingCost ? 'Loading…' : 'Use live'}
              </button>
            </div>
            <div className="flex gap-1">
              <input
                type="number"
                step="any"
                min="0"
                required
                value={avgCost}
                onChange={(e) => setAvgCost(e.target.value)}
                placeholder="0.00"
                className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              />
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as 'INR' | 'USD')}
                className="px-1.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                <option value="INR">INR</option>
                <option value="USD">USD</option>
              </select>
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">Target / Stop (Opt.)</label>
            <div className="grid grid-cols-2 gap-1">
              <input
                type="number"
                step="any"
                min="0"
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                placeholder="Target"
                className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              />
              <input
                type="number"
                step="any"
                min="0"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                placeholder="Stop"
                className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              />
            </div>
          </div>

          <div className="lg:col-span-2 flex items-end gap-1.5">
            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{submitting ? 'Saving…' : editingId ? 'Save Changes' : 'Add Holding'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Holdings Table */}
      <section className="td-card p-4">
        <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2.5 text-left">Asset</th>
                <th className="py-2 px-2.5 text-left">Class</th>
                <th className="py-2 px-2.5 text-right">Qty</th>
                <th className="py-2 px-2.5 text-right">Avg Cost</th>
                <th className="py-2 px-2.5 text-right">Live Price</th>
                <th className="py-2 px-2.5 text-right">Market Value ({displayCur})</th>
                <th className="py-2 px-2.5 text-right">Unrealized P&amp;L</th>
                <th className="py-2 px-2.5 text-right">Target / Stop</th>
                <th className="py-2 px-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
              {enriched.map(({ holding: h, quote, livePrice, valueDisp, pnlDisp, pnlPct, weightPct, hitTarget, hitStop }) => (
                <tr key={h.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                  <td className="py-2 px-2.5">
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {h.symbol}
                      <span className="ml-1.5 text-[10px] font-normal text-slate-400 uppercase">
                        {h.source} · {weightPct.toFixed(1)}%
                      </span>
                    </div>
                    {h.name && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                        {h.name}
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-2.5 text-slate-600 dark:text-slate-300">{h.assetClass}</td>
                  <td className="py-2 px-2.5 text-right font-mono">{h.qty}</td>
                  <td className="py-2 px-2.5 text-right font-mono text-slate-600 dark:text-slate-300">
                    {fmtMoney(h.avgCost, h.currency)}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {fmtMoney(livePrice, h.currency)}
                    {quote?.changePct != null && (
                      <div
                        className={`text-[10px] ${
                          quote.changePct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {quote.changePct >= 0 ? '+' : ''}
                        {quote.changePct.toFixed(2)}%
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {fmtMoney(valueDisp, displayCur)}
                  </td>
                  <td
                    className={`py-2 px-2.5 text-right font-mono font-semibold ${
                      pnlDisp >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    <div>
                      {pnlDisp >= 0 ? '+' : ''}
                      {fmtMoney(pnlDisp, displayCur)}
                    </div>
                    <div className="text-[10px]">
                      {pnlPct >= 0 ? '+' : ''}
                      {pnlPct.toFixed(2)}%
                    </div>
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono text-[11px]">
                    {h.targetPrice == null && h.stopLoss == null ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <div className="space-y-0.5">
                        {h.targetPrice != null && (
                          <div className={hitTarget ? 'font-bold text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}>
                            TP {fmtMoney(h.targetPrice, h.currency)} {hitTarget ? 'HIT' : ''}
                          </div>
                        )}
                        {h.stopLoss != null && (
                          <div className={hitStop ? 'font-bold text-rose-600 dark:text-rose-400' : 'text-slate-500'}>
                            SL {fmtMoney(h.stopLoss, h.currency)} {hitStop ? 'HIT' : ''}
                          </div>
                        )}
                        {h.targetPrice != null && h.stopLoss != null && h.targetPrice > h.stopLoss && (
                          <div className="w-20 ml-auto h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-blue-500"
                              style={{
                                width: `${Math.max(
                                  4,
                                  Math.min(
                                    100,
                                    ((livePrice - h.stopLoss) / (h.targetPrice - h.stopLoss)) * 100
                                  )
                                )}%`,
                              }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleOpenSell(h, livePrice)}
                        title="Log Partial / Full Exit"
                        className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-amber-500 hover:text-amber-600 cursor-pointer"
                      >
                        <ArrowDownRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleArmHoldingAlert(h, livePrice)}
                        title="Arm Price Alert at Target / +5%"
                        className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-amber-500 hover:text-amber-600 cursor-pointer"
                      >
                        <Bell className="w-3.5 h-3.5" />
                      </button>
                      {onSelectSymbol && (
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(h.symbol, h.source)}
                          title="Open in Chart"
                          className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-blue-500 hover:text-blue-600 cursor-pointer"
                        >
                          <TrendingUp className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {onSimulateSymbol && (
                        <button
                          type="button"
                          onClick={() =>
                            onSimulateSymbol(h.symbol, h.source, {
                              side: 'LONG',
                              entryPrice: livePrice,
                              stopLoss: h.stopLoss,
                              takeProfit: h.targetPrice,
                              mode: 'replace',
                            })
                          }
                          title="Simulate Trade with Targets"
                          className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-emerald-500 hover:text-emerald-600 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleEditStart(h)}
                        title="Edit Holding"
                        className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteHolding(h.id)}
                        title="Remove Holding"
                        className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {holdings.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    No holdings added yet. Enter a symbol (e.g. RELIANCE, BTCUSDT, AAPL) above to start tracking your live portfolio.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
        </>
      )}
    </div>
  );
};
