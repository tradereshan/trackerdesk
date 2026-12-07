import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { BinanceFuturesPulse, fetchBinanceFuturesPulse } from '../services/marketApi';
import { usdCompact } from '../utils/format';

interface CryptoFuturesPulseCardProps {
  sym: string;
  active: boolean;
  onToast?: (msg: string) => void;
}

function formatCountdown(targetMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const CryptoFuturesPulseCard: React.FC<CryptoFuturesPulseCardProps> = ({
  sym,
  active,
}) => {
  const [data, setData] = useState<BinanceFuturesPulse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const load = useCallback(
    async (force = false) => {
      if (!sym) return;
      setLoading(true);
      setError('');
      try {
        const res = await fetchBinanceFuturesPulse(sym, force);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Futures data unavailable');
      } finally {
        setLoading(false);
      }
    },
    [sym]
  );

  useEffect(() => {
    if (!active) return;
    load(false);
    const id = window.setInterval(() => {
      if (!document.hidden) load(false);
    }, 30000);
    const onVis = () => {
      if (!document.hidden) load(false);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [active, load]);

  useEffect(() => {
    if (!active || !data?.nextFundingTime) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [active, data?.nextFundingTime]);

  const sparkPath = useMemo(() => {
    const pts = data?.oiHistory || [];
    if (pts.length < 2) return '';
    const W = 180;
    const H = 38;
    const vals = pts.map((p) => p.oiUsd);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = Math.max(1, max - min);
    return pts
      .map((p, i) => {
        const x = (i / (pts.length - 1)) * (W - 4) + 2;
        const y = H - 4 - ((p.oiUsd - min) / span) * (H - 8);
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }, [data?.oiHistory]);

  if (error && !data) {
    return (
      <section className="td-card p-3.5 flex items-center justify-between gap-3 text-xs">
        <div className="space-y-0.5">
          <h2 className="font-semibold text-slate-800 dark:text-slate-100">
            USD-M Futures Positioning &amp; Funding
          </h2>
          <p className="text-slate-500 dark:text-slate-400 font-mono">
            {error} — spot-only pair or perpetual contract inactive.
          </p>
        </div>
        <button
          type="button"
          onClick={() => load(true)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          Retry
        </button>
      </section>
    );
  }

  const fundingPct = data ? data.fundingRate * 100 : 0;
  const fundingBias =
    fundingPct >= 0.03
      ? 'Crowded Long'
      : fundingPct <= -0.02
        ? 'Crowded Short'
        : 'Balanced Carry';

  return (
    <section className="td-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Futures Pulse · {sym}
          </h2>
          <span className="text-[11px] font-mono text-slate-400">
            Funding · Open Interest · Long/Short Positioning
          </span>
        </div>

        <button
          type="button"
          onClick={() => load(true)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {!data ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 animate-pulse">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-24 rounded-lg bg-slate-100 dark:bg-slate-800/60" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Funding Rate & Basis */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>8h Funding Rate</span>
              <span className="font-mono tabular-nums">
                Next {formatCountdown(data.nextFundingTime, nowMs)}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div
                className={`font-mono text-xl font-bold tabular-nums ${
                  fundingPct > 0.025
                    ? 'text-amber-600 dark:text-amber-400'
                    : fundingPct < -0.01
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {fundingPct >= 0 ? '+' : ''}
                {fundingPct.toFixed(4)}%
              </div>
              <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-300 tabular-nums">
                APR {data.annualizedFundingPct >= 0 ? '+' : ''}
                {data.annualizedFundingPct.toFixed(1)}%
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 tabular-nums">
              <span>{fundingBias}</span>
              <span>
                Basis {data.basisPct >= 0 ? '+' : ''}
                {data.basisPct.toFixed(3)}%
              </span>
            </div>
          </div>

          {/* Open Interest + 12h Sparkline */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Open Interest (Notional)</span>
              <span className="font-mono tabular-nums">12h Trend</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {usdCompact(data.openInterestUsd)}
                </div>
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {data.oiChange1hPct != null && (
                    <span
                      className={
                        data.oiChange1hPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      1h {data.oiChange1hPct >= 0 ? '+' : ''}
                      {data.oiChange1hPct.toFixed(2)}%
                    </span>
                  )}
                  {data.oiChange4hPct != null && (
                    <span className="ml-2">
                      · 4h {data.oiChange4hPct >= 0 ? '+' : ''}
                      {data.oiChange4hPct.toFixed(2)}%
                    </span>
                  )}
                </div>
              </div>

              {sparkPath && (
                <svg viewBox="0 0 180 38" className="w-28 h-9 shrink-0">
                  <path
                    d={sparkPath}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.8}
                    className="text-blue-600 dark:text-blue-400"
                  />
                </svg>
              )}
            </div>
          </div>

          {/* Long / Short Positioning Ratios */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Account &amp; Top Trader Skew</span>
              <span className="font-mono tabular-nums">
                L/S {data.globalLsRatio != null ? data.globalLsRatio.toFixed(2) : '—'}
              </span>
            </div>

            {data.globalLongPct != null && data.globalShortPct != null ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    Global Long {data.globalLongPct.toFixed(1)}%
                  </span>
                  <span className="text-rose-600 dark:text-rose-400 font-semibold">
                    Short {data.globalShortPct.toFixed(1)}%
                  </span>
                </div>
                <div className="h-2 rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
                  <div
                    className="bg-emerald-500 h-full"
                    style={{ width: `${data.globalLongPct}%` }}
                  />
                  <div
                    className="bg-rose-500 h-full"
                    style={{ width: `${data.globalShortPct}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="text-xs font-mono text-slate-400">Global ratio unavailable</div>
            )}

            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/70 dark:border-slate-800 tabular-nums">
              <span>
                Top Traders:{' '}
                {data.topTraderLongPct != null ? `${data.topTraderLongPct.toFixed(1)}% L` : '—'}
              </span>
              <span>
                Ratio {data.topTraderLsRatio != null ? data.topTraderLsRatio.toFixed(2) : '—'}
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
