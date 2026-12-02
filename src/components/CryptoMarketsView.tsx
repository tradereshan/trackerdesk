import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Layers, LineChart, Waves } from 'lucide-react';
import { Candle, OrderBookGrouped, PageSheetTable, SymbolSource } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { fp, readStorageString, writeStorageString } from '../utils/format';
import { OrderBookPanel, TradesAndWhalesPanel } from './OrderBookAndTrades';
import { LiveOrderFlowCharts } from './LiveOrderFlowCharts';
import { CryptoFuturesPulseCard } from './CryptoFuturesPulseCard';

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

type MarketsFocus = 'all' | 'book' | 'whales';
const MARKETS_FOCUS_KEY = 'trackerdesk-markets-focus-v1';
const QUICK_PAIRS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'ZECUSDT'];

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
    const saved = readStorageString(MARKETS_FOCUS_KEY, 'all');
    return saved === 'book' || saved === 'whales' || saved === 'all' ? saved : 'all';
  });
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

  const showBookAndDepth = focus === 'all' || focus === 'book';
  const showImbalance = focus === 'all' || focus === 'book';
  const showTradesAnalysis = focus === 'all' || focus === 'whales';
  const showWhaleRolling = focus === 'all' || focus === 'whales';
  const showTapeAndWhales = focus === 'all' || focus === 'whales';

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
                    ? `Binance ${dataSource === 'fut' ? 'USD-M Futures' : 'Spot'} · Auto Fastest`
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
                  <span className="text-slate-400 text-[11px]">
                    Real-time depth, flow imbalance &amp; 5-exchange whale radar
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Workspace Focus Filter */}
            <div
              className="inline-flex max-w-full overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs"
              role="group"
              aria-label="Markets view focus"
            >
              {(
                [
                  { id: 'all', label: 'All Panels', shortLabel: 'All', icon: Activity },
                  { id: 'book', label: 'Order Book & Depth', shortLabel: 'Book', icon: Layers },
                  { id: 'whales', label: 'Trades & Whales', shortLabel: 'Whales', icon: Waves },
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
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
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
          <span className="text-[11px] font-mono text-slate-400 mr-1 shrink-0">Pair:</span>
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

      {/* Futures Derivatives Pulse: Funding Rate, OI & Long/Short Positioning */}
      {src === 'bn' && <CryptoFuturesPulseCard sym={sym} active={active && src === 'bn'} />}

      {/* Order Book + ±2% Cumulative Depth */}
      {showBookAndDepth && (
        <OrderBookPanel
          sym={sym}
          src={src}
          market={dataSource}
          lastPrice={lastPrice}
          active={active && showBookAndDepth}
          onGroupedChange={handleBookUpdate}
        />
      )}

      {/* Live Order Book Imbalance + Recent Trades Flow + Rolling Whale Charts */}
      <LiveOrderFlowCharts
        sym={sym}
        src={src}
        market={dataSource}
        theme={theme}
        active={active}
        showImbalance={showImbalance}
        showTradesAnalysis={showTradesAnalysis}
        showWhaleRolling={showWhaleRolling}
      />

      {/* Selected Pair Recent Trades + Multi-Exchange Whale Radar */}
      {showTapeAndWhales && (
        <TradesAndWhalesPanel
          sym={sym}
          src={src}
          market={dataSource}
          active={active && showTapeAndWhales}
          onSelectSymbol={(s, nextSrc) => onOpenChart(s, nextSrc)}
        />
      )}
    </div>
  );
};
