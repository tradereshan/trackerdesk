import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Bot,
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  LayoutGrid,
  LineChart,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Star,
  Table as TableIcon,
  Zap,
} from 'lucide-react';
import {
  AiCryptoScanSignal,
  CryptoSignalSide,
  CryptoSignalTimeframe,
  PageSheetTable,
  SimPrefillTarget,
  SymbolSource,
} from '../types';
import { useAppData } from '../contexts/AppDataContext';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { downloadLocal } from '../utils/format';
import { subscribeMiniTickers } from '../services/binanceWs';
import { loadKlines } from '../services/marketApi';
import { emaArr, rsiArr } from '../utils/indicators';

interface AiCryptoScannerViewProps {
  onSelectSymbol: (sym: string, src: SymbolSource, explicitTf?: string) => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onToast?: (msg: string) => void;
  embedded?: boolean;
}

type MtfBias = 'BULL' | 'BEAR' | 'NEUT';
const MTF_TFS = ['15m', '1h', '4h', '1d'] as const;
type MtfRecord = Partial<Record<(typeof MTF_TFS)[number], MtfBias>>;

function formatPriceVal(v: number): string {
  if (v < 0.0001) return v.toFixed(7);
  if (v < 0.01) return v.toFixed(6);
  if (v < 1) return v.toFixed(4);
  if (v < 10) return v.toFixed(3);
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function calculateDistancePct(from: number, to: number): string {
  if (from <= 0) return '0%';
  const pct = ((to - from) / from) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

export const AiCryptoScannerView: React.FC<AiCryptoScannerViewProps> = ({
  onSelectSymbol,
  onSimulateSymbol,
  onToast,
  embedded = false,
}) => {
  const { watchlist, addWatchlistItem, addHolding, addSimAlert } = useAppData();
  const [setups, setSetups] = useState<AiCryptoScanSignal[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [source, setSource] = useState<string>('');
  const [aiPowered, setAiPowered] = useState<boolean>(true);
  const [detectedAt, setDetectedAt] = useState<number>(0);
  const [search, setSearch] = useState<string>('');
  const [selectedSide, setSelectedSide] = useState<'ALL' | CryptoSignalSide>('ALL');
  const [selectedTf, setSelectedTf] = useState<'all' | CryptoSignalTimeframe>('all');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [mtfMap, setMtfMap] = useState<Record<string, MtfRecord>>({});

  const watchlistSet = useMemo(() => {
    const s = new Set<string>();
    for (const w of watchlist) s.add(w.symbol.toUpperCase());
    return s;
  }, [watchlist]);

  const fetchSetups = useCallback(async (refresh = false) => {
    setLoading(true);
    setError('');
    try {
      const url = `/api/ai-crypto-scanner${refresh ? '?refresh=1' : ''}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Failed to scan setups');
      setSetups(data.setups || []);
      setSource(data.source || 'gemini-4-hydrogen');
      setAiPowered(!!data.aiPowered);
      setDetectedAt(data.detectedAt || Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete AI crypto scan');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSetups(false);
  }, [fetchSetups]);

  // Real-time Binance !miniTicker@arr WebSocket price stream (zero REST polling)
  useEffect(() => {
    const unsub = subscribeMiniTickers((snap) => {
      setSetups((prev) => {
        if (!prev.length) return prev;
        let dirty = false;
        const next = prev.map((s) => {
          const t = snap.get(s.symbol);
          if (!t || t.price === s.currentPrice) return s;
          dirty = true;
          return { ...s, currentPrice: t.price };
        });
        return dirty ? next : prev;
      });
    });
    return unsub;
  }, []);

  // Multi-Timeframe Confluence (15m / 1h / 4h / 1d) computed on live Binance klines
  useEffect(() => {
    const uniqueSyms = [...new Set(setups.map((s) => s.symbol.toUpperCase()))].slice(0, 18);
    if (!uniqueSyms.length) return;
    let cancelled = false;

    const evalBias = (candles: { c: number }[]): MtfBias => {
      if (candles.length < 25) return 'NEUT';
      const closes = candles.map((x) => x.c);
      const e20 = emaArr(closes, 20);
      const e50 = emaArr(closes, Math.min(50, closes.length - 1));
      const rsi = rsiArr(candles as never, 14);
      const i = closes.length - 1;
      const last = closes[i];
      if (last > e20[i] && (e20[i] > e50[i] || rsi[i] >= 54)) return 'BULL';
      if (last < e20[i] && (e20[i] < e50[i] || rsi[i] <= 46)) return 'BEAR';
      return 'NEUT';
    };

    const run = async () => {
      for (let idx = 0; idx < uniqueSyms.length && !cancelled; idx += 3) {
        const batch = uniqueSyms.slice(idx, idx + 3);
        const batchResults = await Promise.all(
          batch.map(async (sym) => {
            const rec: MtfRecord = {};
            await Promise.all(
              MTF_TFS.map(async (tf) => {
                try {
                  const kl = await loadKlines(sym, tf, 75, 'auto');
                  rec[tf] = evalBias(kl);
                } catch {
                  rec[tf] = 'NEUT';
                }
              })
            );
            return [sym, rec] as const;
          })
        );
        if (cancelled) return;
        setMtfMap((prev) => {
          const next = { ...prev };
          for (const [sym, rec] of batchResults) next[sym] = rec;
          return next;
        });
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [setups]);

  const handlePinWatch = async (s: AiCryptoScanSignal, e?: React.MouseEvent) => {
    e?.stopPropagation();
    await addWatchlistItem({
      symbol: s.symbol.toUpperCase(),
      source: 'bn',
      label: s.name || s.baseAsset,
      notes: `${s.side} · ${s.setupName} (${s.timeframe})`,
    });
    onToast?.(`Pinned ${s.symbol} to Watchlist.`);
  };

  const handleAddPortfolio = async (s: AiCryptoScanSignal, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const px = s.currentPrice > 0 ? s.currentPrice : s.entryPrice;
    if (!px || px <= 0) return;
    await addHolding({
      symbol: s.symbol.toUpperCase(),
      source: 'bn',
      name: s.name || s.baseAsset,
      assetClass: 'Crypto',
      qty: 1,
      avgCost: px,
      currency: 'USD',
      stopLoss: s.stopLoss,
      targetPrice: s.target2,
      notes: `${s.setupName} (${s.timeframe})`,
    });
    onToast?.(`Added 1 ${s.baseAsset || s.symbol} to Portfolio @ $${formatPriceVal(px)}`);
  };

  const handleArmAlert = async (s: AiCryptoScanSignal, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const target = s.entryPrice > 0 ? s.entryPrice : s.currentPrice;
    const dir: 'ABOVE' | 'BELOW' = s.currentPrice >= target ? 'BELOW' : 'ABOVE';
    await addSimAlert({
      symbol: s.symbol.toUpperCase(),
      source: 'bn',
      targetPrice: target,
      direction: dir,
      label: `${s.setupName} (${s.timeframe})`,
      sound: true,
    });
    onToast?.(`Armed Breakout Alert on ${s.symbol} ${dir === 'ABOVE' ? '≥' : '≤'} $${formatPriceVal(target)}`);
  };

  const handleSimulate = (s: AiCryptoScanSignal, e?: React.MouseEvent) => {
    e?.stopPropagation();
    onSimulateSymbol?.({
      sym: s.symbol.toUpperCase(),
      src: 'bn',
      side: s.side,
      entryPrice: s.entryPrice > 0 ? s.entryPrice : s.currentPrice,
      stopLoss: s.stopLoss,
      takeProfit: s.target2,
      mode: 'replace',
    });
  };

  // Filtered setups
  const filteredSetups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return setups.filter((s) => {
      if (selectedSide !== 'ALL' && s.side !== selectedSide) return false;
      if (selectedTf !== 'all' && s.timeframe !== selectedTf) return false;
      if (q) {
        const hay = `${s.symbol} ${s.baseAsset} ${s.name} ${s.setupName} ${s.catalyst}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [setups, selectedSide, selectedTf, search]);

  const aiScannerSheetTables = useMemo<PageSheetTable[]>(() => {
    return [
      {
        tabName: 'Crypto - AI Scanner',
        description: `AI Crypto setups (${filteredSetups.length} signals)`,
        headers: [
          'Symbol',
          'Side',
          'Timeframe',
          'Status',
          'CurrentPrice',
          'EntryPrice',
          'StopLoss',
          'Target1',
          'Target2',
          'Target3',
          'RiskReward',
          'Confidence',
          'SetupName',
          'Catalyst',
        ],
        rows: filteredSetups.map((s) => [
          s.symbol,
          s.side,
          s.timeframe,
          s.status,
          s.currentPrice,
          s.entryPrice,
          s.stopLoss,
          s.target1,
          s.target2,
          s.target3,
          s.riskRewardRatio,
          s.confidence,
          s.setupName,
          s.catalyst,
        ]),
      },
    ];
  }, [filteredSetups]);

  usePublishPageSheet('aiCryptoScanner', aiScannerSheetTables);

  // Aggregate stats
  const stats = useMemo(() => {
    const total = setups.length;
    const longs = setups.filter((s) => s.side === 'LONG').length;
    const shorts = setups.filter((s) => s.side === 'SHORT').length;
    const avgRr = total
      ? (setups.reduce((acc, s) => acc + s.riskRewardRatio, 0) / total).toFixed(1)
      : '0.0';
    const topPick = [...setups].sort((a, b) => b.confidence - a.confidence)[0] || null;
    return { total, longs, shorts, avgRr, topPick };
  }, [setups]);

  const copyTradePlan = (s: AiCryptoScanSignal, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const text = [
      `🎯 ${s.symbol} (${s.baseAsset}) · ${s.side} Setup [${s.timeframe}]`,
      `Pattern: ${s.setupName}`,
      `Current: $${formatPriceVal(s.currentPrice)}`,
      `Entry Zone: $${formatPriceVal(s.entryZone[0])} - $${formatPriceVal(s.entryZone[1])}`,
      `Stop Loss: $${formatPriceVal(s.stopLoss)} (${calculateDistancePct(s.entryPrice, s.stopLoss)})`,
      `Target 1: $${formatPriceVal(s.target1)} (${calculateDistancePct(s.entryPrice, s.target1)})`,
      `Target 2: $${formatPriceVal(s.target2)} (${calculateDistancePct(s.entryPrice, s.target2)})`,
      `Target 3: $${formatPriceVal(s.target3)} (${calculateDistancePct(s.entryPrice, s.target3)})`,
      `Risk:Reward: 1 : ${s.riskRewardRatio} | Confidence: ${s.confidence}%`,
      `Thesis: ${s.reasoning}`,
      `Invalidation: ${s.invalidation}`,
    ].join('\n');

    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(s.id);
      onToast?.(`Copied ${s.symbol} trade plan to clipboard!`);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const exportCsv = () => {
    const head = [
      'Symbol',
      'Side',
      'Timeframe',
      'Current_Price',
      'Entry_Price',
      'Stop_Loss',
      'Target_1',
      'Target_2',
      'Target_3',
      'RR_Ratio',
      'Confidence',
      'Setup_Name',
      'Reasoning',
    ];
    const lines = [head.join(',')].concat(
      filteredSetups.map((s) =>
        [
          s.symbol,
          s.side,
          s.timeframe,
          s.currentPrice,
          s.entryPrice,
          s.stopLoss,
          s.target1,
          s.target2,
          s.target3,
          s.riskRewardRatio,
          s.confidence,
          s.setupName,
          s.reasoning,
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      )
    );
    downloadLocal(`ai-crypto-scanner-${Date.now()}.csv`, lines.join('\r\n'), 'text/csv');
  };

  return (
    <div className={`space-y-4 ${embedded ? '' : 'max-w-[1600px] mx-auto'}`}>
      {/* Scanner Control & Header Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500/20 via-blue-500/20 to-purple-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 border border-blue-500/30">
              <Sparkles className="w-5 h-5 text-blue-500 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <span>AI Crypto Trade Scanner</span>
                </h1>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-md font-semibold border border-purple-500/30 text-purple-600 dark:text-purple-400 bg-purple-50/60 dark:bg-purple-950/40 flex items-center gap-1">
                  <Bot className="w-3 h-3" />
                  <span>{aiPowered ? 'Gemini 4 Hydrogen AI' : 'Quant Algo Engine'}</span>
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  {detectedAt ? `Scanned ${new Date(detectedAt).toLocaleTimeString()}` : ''}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Real-time algorithmic smart money scanning: entry zones, strict stop loss, multi-tier profit targets & timeframes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`p-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  viewMode === 'cards'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
                title="Card View with Visual Price Progression"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`p-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
                title="Dense Table View"
              >
                <TableIcon className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={exportCsv}
              disabled={!filteredSetups.length}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              title="Export setups to CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export</span>
            </button>

            <button
              type="button"
              onClick={() => fetchSetups(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Scan Now</span>
            </button>
          </div>
        </div>

        {/* Live Market Overview Ribbon */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Active Setups
            </div>
            <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
              {stats.total} Setups
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Market Bias Ratio
            </div>
            <div className="flex items-center gap-2 mt-0.5 font-mono text-xs font-bold">
              <span className="text-emerald-600 dark:text-emerald-400">
                {stats.longs} Long ({stats.total ? Math.round((stats.longs / stats.total) * 100) : 0}%)
              </span>
              <span className="text-slate-300 dark:text-slate-700">/</span>
              <span className="text-rose-600 dark:text-rose-400">{stats.shorts} Short</span>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Avg Risk : Reward
            </div>
            <div className="text-base font-bold font-mono text-indigo-600 dark:text-indigo-400 mt-0.5">
              1 : {stats.avgRr}
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Top Session Pick
            </div>
            <div className="text-xs font-bold font-mono text-slate-900 dark:text-slate-100 truncate mt-0.5">
              {stats.topPick ? (
                <span className="flex items-center gap-1.5">
                  <span
                    className={
                      stats.topPick.side === 'LONG'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {stats.topPick.symbol} ({stats.topPick.side})
                  </span>
                  <span className="text-slate-400 font-normal">· {stats.topPick.confidence}% conf</span>
                </span>
              ) : (
                'Scanning…'
              )}
            </div>
          </div>
        </div>

        {/* Filter Controls Bar */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
          {/* Direction filters */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mr-1">
              Side:
            </span>
            <button
              type="button"
              onClick={() => setSelectedSide('ALL')}
              className={`px-2 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                selectedSide === 'ALL'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              All ({setups.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedSide('LONG')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer border transition-colors ${
                selectedSide === 'LONG'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
              }`}
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>Long Only ({stats.longs})</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedSide('SHORT')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer border transition-colors ${
                selectedSide === 'SHORT'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
              }`}
            >
              <ArrowDownRight className="w-3.5 h-3.5" />
              <span>Short Only ({stats.shorts})</span>
            </button>
          </div>

          {/* Timeframe filters */}
          <div className="flex items-center gap-1">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mr-1 hidden sm:inline">
              TF:
            </span>
            {(['all', '15m', '1h', '4h', '1d'] as const).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setSelectedTf(tf)}
                className={`px-2 py-1 rounded text-xs font-mono font-medium cursor-pointer transition-colors ${
                  selectedTf === tf
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {tf === 'all' ? 'All' : tf}
              </button>
            ))}
          </div>

          {/* Search bar */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search coin (BTC, SOL, SUI)…"
              className="w-48 sm:w-56 pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500 font-mono"
            />
          </div>
        </div>
      </section>

      {/* Loading state */}
      {loading && !setups.length && (
        <div className="p-16 text-center text-xs text-slate-400 space-y-3 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-900/50">
          <div className="w-10 h-10 mx-auto rounded-full bg-blue-500/10 text-blue-500 flex items-center justify-center animate-spin">
            <RefreshCw className="w-5 h-5" />
          </div>
          <div className="font-medium text-slate-700 dark:text-slate-300">
            Running quantitative multi-timeframe crypto scan…
          </div>
          <div className="text-[11px] text-slate-500 max-w-sm mx-auto">
            Evaluating live order flow, liquidity sweeps, fair value gaps, and risk-to-reward ratios on Binance pairs
          </div>
        </div>
      )}

      {/* Error state */}
      {error && (
        <div className="p-4 rounded-xl border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 text-xs">
          {error}
        </div>
      )}

      {/* Empty Filtered State */}
      {!loading && !filteredSetups.length && (
        <div className="p-12 text-center text-xs text-slate-400 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
          No trade setups match the selected timeframe, side, or search criteria.
        </div>
      )}

      {/* VIEW MODE 1: VISUAL CARDS */}
      {viewMode === 'cards' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredSetups.map((s) => {
            const isLong = s.side === 'LONG';
            const isExpanded = expandedId === s.id;

            return (
              <div
                key={s.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs hover:border-slate-300 dark:hover:border-slate-700 transition-all flex flex-col justify-between"
              >
                <div className="p-4 space-y-3">
                  {/* Card Header: Symbol, Side Badge, Timeframe, Confidence */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono font-bold text-xs shrink-0 ${
                          isLong
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                        }`}
                      >
                        {isLong ? (
                          <ArrowUpRight className="w-4 h-4" />
                        ) : (
                          <ArrowDownRight className="w-4 h-4" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                            {s.symbol}
                          </span>
                          <span className="text-xs text-slate-400 font-medium">
                            {s.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] mt-0.5">
                          <span
                            className={`font-semibold uppercase tracking-wider ${
                              isLong
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {s.side}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-mono font-semibold text-blue-600 dark:text-blue-400 px-1 py-0.2 rounded bg-blue-50 dark:bg-blue-950/40 border border-blue-500/20">
                            {s.timeframe}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-slate-500 dark:text-slate-400 font-medium">
                            {s.status}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/60 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-xs font-mono font-bold">
                        <span>{s.confidence}%</span>
                        <span className="text-[10px] font-normal opacity-70">conf</span>
                      </div>
                      <div className="text-[11px] font-mono font-semibold text-slate-500 mt-0.5">
                        R:R 1:{s.riskRewardRatio}
                      </div>
                    </div>
                  </div>

                  {/* Setup Name & Catalyst */}
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/40 text-xs space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>{s.setupName}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      {s.catalyst}
                    </div>
                  </div>

                  {/* Price Levels Matrix */}
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    <div className="p-2 rounded border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900">
                      <div className="text-[10px] text-slate-400 uppercase tracking-wider">
                        Current Price
                      </div>
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        ${formatPriceVal(s.currentPrice)}
                      </div>
                    </div>

                    <div className="p-2 rounded border border-blue-200 dark:border-blue-900/50 bg-blue-50/30 dark:bg-blue-950/20">
                      <div className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold uppercase tracking-wider">
                        Entry Level
                      </div>
                      <div className="text-xs font-bold text-blue-700 dark:text-blue-300 mt-0.5">
                        ${formatPriceVal(s.entryPrice)}
                      </div>
                    </div>

                    <div className="p-2 rounded border border-rose-200 dark:border-rose-900/50 bg-rose-50/30 dark:bg-rose-950/20">
                      <div className="text-[10px] text-rose-600 dark:text-rose-400 font-semibold uppercase tracking-wider flex items-center justify-between">
                        <span>Stop Loss</span>
                        <span>{calculateDistancePct(s.entryPrice, s.stopLoss)}</span>
                      </div>
                      <div className="text-xs font-bold text-rose-700 dark:text-rose-300 mt-0.5">
                        ${formatPriceVal(s.stopLoss)}
                      </div>
                    </div>

                    <div className="p-2 rounded border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/30 dark:bg-emerald-950/20">
                      <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold uppercase tracking-wider flex items-center justify-between">
                        <span>Target 1 (Base)</span>
                        <span>{calculateDistancePct(s.entryPrice, s.target1)}</span>
                      </div>
                      <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                        ${formatPriceVal(s.target1)}
                      </div>
                    </div>

                    <div className="p-2 rounded border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/30 dark:bg-emerald-950/20">
                      <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold uppercase tracking-wider flex items-center justify-between">
                        <span>Target 2 (Main)</span>
                        <span>{calculateDistancePct(s.entryPrice, s.target2)}</span>
                      </div>
                      <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                        ${formatPriceVal(s.target2)}
                      </div>
                    </div>

                    <div className="p-2 rounded border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/30 dark:bg-emerald-950/20">
                      <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold uppercase tracking-wider flex items-center justify-between">
                        <span>Target 3 (Runner)</span>
                        <span>{calculateDistancePct(s.entryPrice, s.target3)}</span>
                      </div>
                      <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                        ${formatPriceVal(s.target3)}
                      </div>
                    </div>
                  </div>

                  {/* Multi-Timeframe Confluence Strip (15m · 1h · 4h · 1d) */}
                  {(() => {
                    const mtf = mtfMap[s.symbol.toUpperCase()];
                    const matchSide = s.side === 'LONG' ? 'BULL' : 'BEAR';
                    const alignedCount = mtf ? MTF_TFS.filter((tf) => mtf[tf] === matchSide).length : 0;
                    return (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 text-[10px] font-mono tabular-nums">
                        <span className="text-slate-500 font-sans font-semibold">MTF Confluence</span>
                        <div className="flex items-center gap-1.5">
                          {MTF_TFS.map((tf) => {
                            const b = mtf?.[tf];
                            const col =
                              b === 'BULL'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : b === 'BEAR'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-400';
                            return (
                              <span key={tf} className={`font-semibold ${col}`}>
                                {tf}:{b ? (b === 'BULL' ? '▲' : b === 'BEAR' ? '▼' : '·') : '…'}
                              </span>
                            );
                          })}
                          {mtf && (
                            <span className="ml-1 font-bold text-slate-700 dark:text-slate-200">
                              {alignedCount}/4
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Expandable Technical Reasoning */}
                  {isExpanded && (
                    <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div>
                        <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                          <Bot className="w-3.5 h-3.5 text-blue-500" />
                          <span>AI Quantitative Confluence:</span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                          {s.reasoning}
                        </p>
                      </div>

                      <div>
                        <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>Invalidation Rule:</span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {s.invalidation}
                        </p>
                      </div>

                      {s.indicators && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-[10px] text-slate-400">
                          {s.indicators.rsi != null && (
                            <span>RSI: {s.indicators.rsi}</span>
                          )}
                          {s.indicators.trend && (
                            <span>Trend: {s.indicators.trend}</span>
                          )}
                          {s.indicators.support != null && (
                            <span>Support: ${formatPriceVal(s.indicators.support)}</span>
                          )}
                          {s.indicators.resistance != null && (
                            <span>Resistance: ${formatPriceVal(s.indicators.resistance)}</span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Card Actions Footer */}
                <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : s.id)}
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer select-none"
                  >
                    <span>{isExpanded ? 'Less' : 'Analysis & Rules'}</span>
                    {isExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => void handlePinWatch(s, e)}
                      className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
                        watchlistSet.has(s.symbol.toUpperCase())
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                      title="Pin to Watchlist"
                    >
                      <Star className={`w-3.5 h-3.5 ${watchlistSet.has(s.symbol.toUpperCase()) ? 'fill-current' : ''}`} />
                    </button>

                    <button
                      type="button"
                      onClick={(e) => void handleAddPortfolio(s, e)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                      title="Add 1 unit to Portfolio"
                    >
                      <Briefcase className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={(e) => void handleArmAlert(s, e)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                      title="Arm entry price alert"
                    >
                      <Bell className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={(e) => copyTradePlan(s, e)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                      title="Copy full setup plan to clipboard"
                    >
                      {copiedId === s.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {onSimulateSymbol && (
                      <button
                        type="button"
                        onClick={(e) => handleSimulate(s, e)}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 font-semibold text-xs transition-colors cursor-pointer"
                        title={`Simulate ${s.side} trade with SL & Target`}
                      >
                        <Play className="w-3 h-3" />
                        <span>Sim</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onSelectSymbol(s.symbol, 'bn', s.timeframe)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-semibold text-xs shadow-xs transition-colors cursor-pointer"
                      title={`Open ${s.symbol} on chart (${s.timeframe})`}
                    >
                      <LineChart className="w-3.5 h-3.5" />
                      <span>Chart</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* VIEW MODE 2: DENSE TABLE */}
      {viewMode === 'table' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto shadow-xs">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900 text-slate-400 font-mono text-[11px] border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-3 text-left">Symbol</th>
                <th className="py-2.5 px-2 text-center">Side</th>
                <th className="py-2.5 px-2 text-center">TF</th>
                <th className="py-2.5 px-3 text-right">Current Price</th>
                <th className="py-2.5 px-3 text-right">Entry</th>
                <th className="py-2.5 px-3 text-right">Stop Loss</th>
                <th className="py-2.5 px-3 text-right">Target 1</th>
                <th className="py-2.5 px-3 text-right">Target 2</th>
                <th className="py-2.5 px-3 text-right">Target 3</th>
                <th className="py-2.5 px-2 text-center">R:R</th>
                <th className="py-2.5 px-2 text-center">Conf</th>
                <th className="py-2.5 px-2 text-center">MTF (15m/1h/4h/1d)</th>
                <th className="py-2.5 px-3 text-left">Setup Pattern</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
              {filteredSetups.map((s) => {
                const isLong = s.side === 'LONG';
                const mtf = mtfMap[s.symbol.toUpperCase()];
                return (
                  <tr
                    key={s.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {s.symbol}
                    </td>

                    <td className="py-2.5 px-2 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold font-mono ${
                          isLong
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                        }`}
                      >
                        {isLong ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                        <span>{s.side}</span>
                      </span>
                    </td>

                    <td className="py-2.5 px-2 text-center whitespace-nowrap font-mono font-semibold text-blue-600 dark:text-blue-400">
                      {s.timeframe}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      ${formatPriceVal(s.currentPrice)}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono text-blue-600 dark:text-blue-400 font-semibold whitespace-nowrap">
                      ${formatPriceVal(s.entryPrice)}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono text-rose-600 dark:text-rose-400 whitespace-nowrap">
                      ${formatPriceVal(s.stopLoss)}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                      ${formatPriceVal(s.target1)}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono text-emerald-600 dark:text-emerald-400 font-bold whitespace-nowrap">
                      ${formatPriceVal(s.target2)}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                      ${formatPriceVal(s.target3)}
                    </td>

                    <td className="py-2.5 px-2 text-center font-mono font-semibold whitespace-nowrap">
                      1:{s.riskRewardRatio}
                    </td>

                    <td className="py-2.5 px-2 text-center font-mono whitespace-nowrap">
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-bold text-[11px]">
                        {s.confidence}%
                      </span>
                    </td>

                    <td className="py-2.5 px-2 text-center font-mono text-[10px] whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {MTF_TFS.map((tf) => {
                          const b = mtf?.[tf];
                          return (
                            <span
                              key={tf}
                              title={`${tf}: ${b || 'Loading'}`}
                              className={
                                b === 'BULL'
                                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                                  : b === 'BEAR'
                                    ? 'text-rose-600 dark:text-rose-400 font-bold'
                                    : 'text-slate-400'
                              }
                            >
                              {b === 'BULL' ? '▲' : b === 'BEAR' ? '▼' : '·'}
                            </span>
                          );
                        })}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 max-w-[200px] truncate">
                      {s.setupName}
                    </td>

                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => void handlePinWatch(s, e)}
                          className={`p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer ${
                            watchlistSet.has(s.symbol.toUpperCase()) ? 'text-amber-500' : 'text-slate-400'
                          }`}
                          title="Pin to Watchlist"
                        >
                          <Star className={`w-3.5 h-3.5 ${watchlistSet.has(s.symbol.toUpperCase()) ? 'fill-current' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => void handleAddPortfolio(s, e)}
                          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                          title="Add to Portfolio"
                        >
                          <Briefcase className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => void handleArmAlert(s, e)}
                          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                          title="Arm Entry Alert"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => copyTradePlan(s, e)}
                          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                          title="Copy trade plan"
                        >
                          {copiedId === s.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {onSimulateSymbol && (
                          <button
                            type="button"
                            onClick={(e) => handleSimulate(s, e)}
                            className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 font-semibold text-xs cursor-pointer inline-flex items-center gap-1"
                            title="Simulate trade"
                          >
                            <Play className="w-3 h-3" />
                            <span>Sim</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(s.symbol, 'bn', s.timeframe)}
                          className="px-2 py-1 rounded bg-blue-600 text-white font-semibold text-xs hover:bg-blue-700 cursor-pointer inline-flex items-center gap-1"
                        >
                          <LineChart className="w-3 h-3" />
                          <span>Chart</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Footer Info */}
      <footer className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 font-mono pt-1">
        <div>
          Showing {filteredSetups.length} of {setups.length} trade setups · Engine: {source}
        </div>
        <div>
          Live Binance tickers updated automatically · Risk management mandatory
        </div>
      </footer>
    </div>
  );
};
