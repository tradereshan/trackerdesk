import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, BookOpen, Layers, LayoutGrid, LineChart, Radio, Waves, Zap } from 'lucide-react';
import { Candle, OrderBookGrouped, PageSheetTable, SymbolSource } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { fp, readStorageString, writeStorageString } from '../utils/format';
import { OrderBookPanel, TradesAndWhalesPanel } from './OrderBookAndTrades';
import { LiveOrderFlowCharts } from './LiveOrderFlowCharts';
import { CryptoFuturesPulseCard } from './CryptoFuturesPulseCard';
import { CoinInfoTab } from './CoinInfoTab';

interface CryptoMarketsViewProps {
  sym: string;
  src: SymbolSource;
  dataSource: 'spot' | 'fut';
  theme: 'slate' | 'paper';
  candles: Candle[];
  active: boolean;
  onGroupedChange: (grouped: OrderBookGrouped | null) => void;
  onSelectSymbol: (sym: string, src: SymbolSource) => void;
  onOpenChart: (sym?: string, src?: SymbolSource) => void;
}

type MarketsFocus = 'overview' | 'book' | 'trades' | 'whales' | 'info';
const MARKETS_FOCUS_KEY = 'trackerdesk-markets-focus-v2';
const QUICK_PAIRS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT', 'ZECUSDT'];

export const CryptoMarketsView: React.FC<CryptoMarketsViewProps> = ({
  sym,
  src,
  dataSource,
  theme,
  candles,
  active,
  onGroupedChange,
  onSelectSymbol,
  onOpenChart,
}) => {
  const [focus, setFocus] = useState<MarketsFocus>(() => {
    const saved = readStorageString(MARKETS_FOCUS_KEY, 'overview');
    if (saved === 'all') return 'overview';
    if (saved === 'book' || saved === 'trades' || saved === 'whales' || saved === 'overview' || saved === 'info') {
      return saved;
    }
    return 'overview';
  });

  const [overviewSubTab, setOverviewSubTab] = useState<'both' | 'trades' | 'whales'>('both');
  const [latestBook, setLatestBook] = useState<OrderBookGrouped | null>(null);

  const handleBookUpdate = useCallback(
    (g: OrderBookGrouped | null) => {
      setLatestBook(g);
      onGroupedChange(g);
    },
    [onGroupedChange]
  );

  useEffect(() => {
    writeStorageString(MARKETS_FOCUS_KEY, focus);
  }, [focus]);

  const marketsSheetTables = useMemo<PageSheetTable[]>(() => {
    const bidRows = (latestBook?.bids || []).slice(0, 50).map((b, idx) => [
      sym,
      dataSource,
      'BID',
      idx + 1,
      b.p,
      b.q,
      Number((b.p * b.q).toFixed(2)),
    ]);
    const askRows = (latestBook?.asks || []).slice(0, 50).map((a, idx) => [
      sym,
      dataSource,
      'ASK',
      idx + 1,
      a.p,
      a.q,
      Number((a.p * a.q).toFixed(2)),
    ]);
    return [
      {
        tabName: 'Crypto - OrderBook',
        description: `Live ${sym} (${dataSource}) grouped order book depth`,
        headers: ['Symbol', 'Market', 'Side', 'Level', 'Price', 'Qty', 'NotionalUSD'],
        rows: [...askRows.reverse(), ...bidRows],
      },
    ];
  }, [latestBook, sym, dataSource]);

  usePublishPageSheet('markets', marketsSheetTables);

  const lastCandle = candles.length ? candles[candles.length - 1] : null;
  const firstCandle = candles.length ? candles[0] : null;
  const lastPrice = lastCandle ? lastCandle.c : null;
  const sessionChgPct =
    lastCandle && firstCandle && firstCandle.o > 0
      ? ((lastCandle.c - firstCandle.o) / firstCandle.o) * 100
      : null;

  const pairList = QUICK_PAIRS.includes(sym) ? QUICK_PAIRS : [sym, ...QUICK_PAIRS];

  return (
    <div className="space-y-4">
      {/* Top Crypto Markets Command Strip */}
      <section className="td-card p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                  Crypto Microstructure &amp; Order Flow
                </h1>
                <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400">
                  {sym}
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {src === 'bn'
                    ? `Binance ${dataSource === 'fut' ? 'USD-M Futures' : 'Spot'} · Real-time 100ms`
                    : 'Non-Binance'}
                </span>
              </div>
              {lastPrice != null && (
                <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums mt-0.5">
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    {fp(lastPrice)}
                  </span>
                  {sessionChgPct != null && (
                    <span
                      className={
                        sessionChgPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-rose-600 dark:text-rose-400 font-semibold'
                      }
                    >
                      {sessionChgPct >= 0 ? '+' : ''}
                      {sessionChgPct.toFixed(2)}%
                    </span>
                  )}
                  <span className="text-slate-400 text-[11px] hidden sm:inline">
                    Live diff-depth book, taker flow CVD &amp; 5-exchange whale radar
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Workspace Sub-Tabs Filter */}
            <div
              className="inline-flex max-w-full overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs"
              role="group"
              aria-label="Microstructure view tabs"
            >
              {(
                [
                  { id: 'overview', label: 'Terminal', shortLabel: 'Terminal', icon: LayoutGrid },
                  { id: 'book', label: 'Order Book & Depth', shortLabel: 'Book', icon: Layers },
                  { id: 'trades', label: 'Recent Trades & Flow', shortLabel: 'Trades', icon: Activity },
                  { id: 'whales', label: 'Whale Radar & Intelligence', shortLabel: 'Whales', icon: Waves },
                  { id: 'info', label: 'Coin Info & Targets', shortLabel: 'Info', icon: BookOpen },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const selected = focus === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFocus(item.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      selected
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">{item.label}</span>
                    <span className="sm:hidden">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => onOpenChart()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <LineChart className="w-3.5 h-3.5 text-blue-500" />
              <span>Chart</span>
            </button>
          </div>
        </div>

        {/* Quick Pair Switcher Bar */}
        <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 overflow-x-auto sm:flex-wrap pb-0.5 sm:pb-0">
          <span className="text-[11px] font-mono text-slate-400 mr-1 shrink-0">Pairs:</span>
          {pairList.map((pair) => {
            const activePair = sym === pair;
            return (
              <button
                key={pair}
                type="button"
                onClick={() => onSelectSymbol(pair, 'bn')}
                className={`px-2.5 py-1 rounded-md font-mono text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activePair
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {pair.replace(/USDT$/, '')}
              </button>
            );
          })}
        </div>
      </section>

      {/* ==================== SUB-VIEW 1: UNIFIED TERMINAL (SIDE-BY-SIDE PRO DESK) ==================== */}
      {focus === 'overview' && (
        <div className="space-y-4">
          {/* Derivatives Pulse (Funding Rate, OI, Long/Short Ratio) */}
          {src === 'bn' && <CryptoFuturesPulseCard sym={sym} active={active && src === 'bn'} />}

          {/* Side-by-side terminal grid */}
          <div className="space-y-4">
            {/* Order Book with Depth */}
            <OrderBookPanel
              sym={sym}
              src={src}
              market={dataSource}
              lastPrice={lastPrice}
              active={active}
              onGroupedChange={handleBookUpdate}
              onSelectPrice={(p) => onOpenChart()}
            />

            {/* Sub-view switcher between Live Trades and Whale Radar */}
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Live Market Tape &amp; Radar
                </span>
              </div>
              <div
                className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs font-mono"
                role="group"
              >
                <button
                  type="button"
                  onClick={() => setOverviewSubTab('both')}
                  className={`px-2.5 py-1 rounded cursor-pointer transition-colors ${
                    overviewSubTab === 'both'
                      ? 'bg-blue-600 text-white font-bold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Both Side-by-Side
                </button>
                <button
                  type="button"
                  onClick={() => setOverviewSubTab('trades')}
                  className={`px-2.5 py-1 rounded cursor-pointer transition-colors ${
                    overviewSubTab === 'trades'
                      ? 'bg-blue-600 text-white font-bold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Recent Trades Only
                </button>
                <button
                  type="button"
                  onClick={() => setOverviewSubTab('whales')}
                  className={`px-2.5 py-1 rounded cursor-pointer transition-colors ${
                    overviewSubTab === 'whales'
                      ? 'bg-blue-600 text-white font-bold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Whale Orders Only
                </button>
              </div>
            </div>

            {/* Trades & Whales Panel */}
            <TradesAndWhalesPanel
              sym={sym}
              src={src}
              market={dataSource}
              active={active}
              viewMode={overviewSubTab}
              onSelectSymbol={(s, nextSrc) => onOpenChart(s, nextSrc)}
              onSelectPrice={(p) => onOpenChart()}
            />
          </div>
        </div>
      )}

      {/* ==================== SUB-VIEW 2: DEDICATED ORDER BOOK & DEPTH ==================== */}
      {focus === 'book' && (
        <div className="space-y-4">
          <OrderBookPanel
            sym={sym}
            src={src}
            market={dataSource}
            lastPrice={lastPrice}
            active={active}
            onGroupedChange={handleBookUpdate}
            onSelectPrice={(p) => onOpenChart()}
          />

          {/* Live Order Book Imbalance History Curve (1m / 5m / 15m) */}
          <LiveOrderFlowCharts
            sym={sym}
            src={src}
            market={dataSource}
            theme={theme}
            active={active}
            showImbalance={true}
            showTradesAnalysis={false}
            showWhaleRolling={false}
          />
        </div>
      )}

      {/* ==================== SUB-VIEW 3: RECENT TRADES TAPE & FLOW ANALYSIS ==================== */}
      {focus === 'trades' && (
        <div className="space-y-4">
          {/* Order Flow CVD & Buy/Sell Volume Breakdown */}
          <LiveOrderFlowCharts
            sym={sym}
            src={src}
            market={dataSource}
            theme={theme}
            active={active}
            showImbalance={false}
            showTradesAnalysis={true}
            showWhaleRolling={false}
          />

          {/* Dedicated High-Resolution Live Trade Tape with Pause & Filters */}
          <TradesAndWhalesPanel
            sym={sym}
            src={src}
            market={dataSource}
            active={active}
            viewMode="trades"
            onSelectSymbol={(s, nextSrc) => onOpenChart(s, nextSrc)}
            onSelectPrice={(p) => onOpenChart()}
          />
        </div>
      )}

      {/* ==================== SUB-VIEW 4: WHALE RADAR & INTELLIGENCE ==================== */}
      {focus === 'whales' && (
        <div className="space-y-4">
          {/* Rolling Whale Tracker (Price vs Time Bubbles with direct labels + Net Flow Line) */}
          <LiveOrderFlowCharts
            sym={sym}
            src={src}
            market={dataSource}
            theme={theme}
            active={active}
            showImbalance={false}
            showTradesAnalysis={false}
            showWhaleRolling={true}
          />

          {/* Dedicated 5-Exchange Whale Intelligence Table */}
          <TradesAndWhalesPanel
            sym={sym}
            src={src}
            market={dataSource}
            active={active}
            viewMode="whales"
            onSelectSymbol={(s, nextSrc) => onOpenChart(s, nextSrc)}
            onSelectPrice={(p) => onOpenChart()}
          />
        </div>
      )}

      {/* ==================== SUB-VIEW 5: COIN INFO & TARGETS ==================== */}
      {focus === 'info' && (
        <CoinInfoTab
          sym={sym}
          src={src}
          lastPrice={lastPrice}
          dataSource={dataSource}
          theme={theme}
          onSelectSymbol={onSelectSymbol}
          onOpenChart={onOpenChart}
        />
      )}
    </div>
  );
};

