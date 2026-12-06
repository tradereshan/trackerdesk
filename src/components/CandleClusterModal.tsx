import React, { useMemo } from 'react';
import { Candle } from '../types';
import { fp } from '../utils/format';
import {
  CandleClusterData,
  computeCandleCluster,
  formatClusterVol,
} from '../utils/candleCluster';
import { candleClusterStore, LiveTrade } from '../services/candleClusterStream';
import { X, Layers, Activity } from 'lucide-react';

interface CandleClusterModalProps {
  candle: Candle | null;
  sym: string;
  tf: string;
  numLevels: number;
  onUpdateNumLevels: (levels: number) => void;
  isOpen: boolean;
  onClose: () => void;
  theme?: string;
}

export const CandleClusterModal: React.FC<CandleClusterModalProps> = ({
  candle,
  sym,
  tf,
  numLevels,
  onUpdateNumLevels,
  isOpen,
  onClose,
}) => {
  // Subscribe to live trades for the current candle
  const [tradeCount, setTradeCount] = React.useState(0);

  React.useEffect(() => {
    if (!isOpen || !candle) return;
    const unsub = candleClusterStore.subscribe(() => {
      setTradeCount((c) => c + 1);
    });
    return unsub;
  }, [isOpen, candle?.t]);

  const clusterData: CandleClusterData | null = useMemo(() => {
    if (!candle) return null;
    const trades: LiveTrade[] = candleClusterStore.getTradesForCandle(candle.t);
    return computeCandleCluster(candle, numLevels, trades);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candle, numLevels, tradeCount]);

  if (!isOpen || !candle || !clusterData) return null;

  const isUp = candle.c >= candle.o;
  const candleColor = isUp ? 'text-emerald-500' : 'text-rose-500';
  const bodyBorderColor = isUp ? 'border-emerald-500 bg-emerald-500/10' : 'border-rose-500 bg-rose-500/10';

  const range = candle.h - candle.l;
  const levels = clusterData.levels;

  // Find index of close and open in levels
  const closeIdx = levels.findIndex((l) => l.isCloseLevel);
  const openIdx = levels.findIndex((l) => l.isOpenLevel);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="relative w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 shrink-0">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-500" />
            <div>
              <h2 className="text-sm font-bold tracking-tight text-slate-800 dark:text-slate-100 uppercase">
                Candlestick vs Cluster Chart
              </h2>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                {sym} · {tf} · Live Current Candle
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Number of levels selector */}
            <div className="flex items-center gap-1 bg-slate-200 dark:bg-slate-800 rounded-lg p-0.5 text-[11px] font-mono">
              {[8, 10, 12, 16].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => onUpdateNumLevels(cnt)}
                  className={`px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                    numLevels === cnt
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {cnt}L
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content Body matching exact diagram */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4">
          <div className="text-center font-bold font-mono tracking-wider text-xs sm:text-sm border-b border-slate-200 dark:border-slate-800 pb-2">
            <span className="border-b-2 border-slate-800 dark:border-slate-200 pb-0.5">
              CANDLESTICK VS CLUSTER CHART
            </span>
          </div>

          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-4 gap-2 text-center text-[10.5px] font-mono bg-slate-100 dark:bg-slate-800/60 rounded-lg p-2">
            <div>
              <span className="text-slate-400 block text-[9px] uppercase">Range</span>
              <span className="font-bold text-slate-700 dark:text-slate-200">{fp(range)}</span>
            </div>
            <div>
              <span className="text-slate-400 block text-[9px] uppercase">Step/Lvl</span>
              <span className="font-bold text-slate-700 dark:text-slate-200">{fp(clusterData.step)}</span>
            </div>
            <div>
              <span className="text-slate-400 block text-[9px] uppercase">Volume</span>
              <span className="font-bold text-slate-700 dark:text-slate-200">{formatClusterVol(clusterData.totalVol)}</span>
            </div>
            <div>
              <span className="text-slate-400 block text-[9px] uppercase">Net Delta</span>
              <span
                className={`font-bold ${
                  clusterData.netDelta >= 0 ? 'text-emerald-500' : 'text-rose-500'
                }`}
              >
                {clusterData.netDelta >= 0 ? '+' : ''}
                {formatClusterVol(clusterData.netDelta)}
              </span>
            </div>
          </div>

          {/* Main Diagram Layout: Candlestick (Left) vs Cluster (Right) */}
          <div className="grid grid-cols-12 gap-3 items-stretch pt-2">
            {/* Left: Graphic Candlestick with High, Close, Open, Low arrows */}
            <div className="col-span-4 flex flex-col justify-between py-1 relative">
              {/* High pointer */}
              <div className="flex items-center justify-between text-[11px] font-bold font-mono text-slate-700 dark:text-slate-300">
                <span>HIGH</span>
                <span className="text-slate-400">────►</span>
              </div>

              {/* Candlestick visual illustration */}
              <div className="flex justify-center my-1 relative h-64">
                {/* Wick line from High down to Low */}
                <div className="w-0.5 bg-slate-800 dark:bg-slate-200 h-full mx-auto" />

                {/* Candle body rectangle */}
                <div
                  className={`absolute w-10 sm:w-12 rounded-sm border-2 ${
                    isUp
                      ? 'bg-emerald-500 border-emerald-600'
                      : 'bg-rose-500 border-rose-600'
                  }`}
                  style={{
                    top: isUp
                      ? `${Math.max(10, Math.min(80, (closeIdx / levels.length) * 100))}%`
                      : `${Math.max(10, Math.min(80, (openIdx / levels.length) * 100))}%`,
                    bottom: isUp
                      ? `${Math.max(10, Math.min(80, 100 - (openIdx / levels.length) * 100))}%`
                      : `${Math.max(10, Math.min(80, 100 - (closeIdx / levels.length) * 100))}%`,
                  }}
                />
              </div>

              {/* Close pointer */}
              <div className="flex items-center justify-between text-[11px] font-bold font-mono text-slate-700 dark:text-slate-300">
                <span className={isUp ? 'text-emerald-500' : 'text-rose-500'}>CLOSE</span>
                <span className="text-slate-400">────►</span>
              </div>

              {/* Open pointer */}
              <div className="flex items-center justify-between text-[11px] font-bold font-mono text-slate-700 dark:text-slate-300">
                <span className="text-slate-500 dark:text-slate-400">OPEN</span>
                <span className="text-slate-400">────►</span>
              </div>

              {/* Low pointer */}
              <div className="flex items-center justify-between text-[11px] font-bold font-mono text-slate-700 dark:text-slate-300">
                <span>LOW</span>
                <span className="text-slate-400">────►</span>
              </div>
            </div>

            {/* Right: Cluster Column divided into N levels from High to Low */}
            <div className="col-span-8 flex flex-col font-mono text-[11px] sm:text-xs">
              <div className="flex-1 space-y-1">
                {levels.map((lvl, idx) => {
                  return (
                    <div
                      key={lvl.levelIndex}
                      className={`relative flex items-center justify-between px-2 py-1 rounded transition-colors ${
                        lvl.isBody
                          ? `${bodyBorderColor} border font-semibold`
                          : 'bg-slate-50 dark:bg-slate-800/40'
                      } ${lvl.isPoc ? 'ring-1 ring-amber-500/60' : ''}`}
                    >
                      {/* Price level tag */}
                      <span className="text-[9px] text-slate-400 dark:text-slate-500 w-12 text-left truncate">
                        {fp(lvl.priceMid)}
                      </span>

                      {/* Sellers (Left) */}
                      <span className="w-16 text-right font-bold text-rose-500 dark:text-rose-400">
                        {formatClusterVol(lvl.sellVol)}
                      </span>

                      {/* Multiply sign */}
                      <span className="text-slate-400 dark:text-slate-500 px-1 font-normal select-none">
                        ×
                      </span>

                      {/* Buyers (Right) */}
                      <span className="w-16 text-left font-bold text-emerald-600 dark:text-emerald-400">
                        {formatClusterVol(lvl.buyVol)}
                      </span>

                      {/* POC Tag if highest volume */}
                      {lvl.isPoc && (
                        <span className="text-[8.5px] px-1 py-0.2 rounded bg-amber-500/20 text-amber-500 font-bold ml-1 shrink-0">
                          POC
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Bottom explanatory legend exactly as in picture */}
              <div className="flex items-center justify-between pt-3 px-1 text-[10.5px] font-bold">
                <div className="text-rose-500">
                  <span>Left side represents</span>
                  <span className="block text-xs uppercase tracking-wider font-extrabold">Sellers</span>
                </div>
                <div className="text-right text-emerald-500">
                  <span>Right side represents</span>
                  <span className="block text-xs uppercase tracking-wider font-extrabold">Buyers</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-blue-500 animate-pulse" />
            <span>Real-time trade cluster active</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700 transition-colors font-semibold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
