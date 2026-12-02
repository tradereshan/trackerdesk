import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fetchFastestBinanceKlines } from '../services/marketApi';
import { SimPrefillTarget, SymbolSource } from '../types';
import { fp } from '../utils/format';
import { SqueezeRegime, VolatilitySqueezeResult, evaluateVolatilitySqueeze } from '../utils/volatilitySqueeze';

interface SqueezeScanRow {
  symbol: string;
  base: string;
  market: 'spot' | 'fut';
  result: VolatilitySqueezeResult;
}

interface VolatilitySqueezeRadarViewProps {
  onSelectSymbol: (
    sym: string,
    src: SymbolSource,
    explicitTf?: string,
    explicitMkt?: 'spot' | 'fut'
  ) => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
}

const RADAR_PAIRS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOTUSDT',
  'SUIUSDT',
  'TONUSDT',
  'LTCUSDT',
  'NEARUSDT',
  'APTUSDT',
  'ARBUSDT',
  'OPUSDT',
  'XAUTUSDT',
];

const REGIME_LABEL: Record<SqueezeRegime, string> = {
  SQUEEZE_TIGHT: 'Squeeze On',
  SQUEEZE_FIRING: 'Firing Breakout',
  EXPANDING: 'Expanding Vol',
  NORMAL: 'Normal',
};

export const VolatilitySqueezeRadarView: React.FC<VolatilitySqueezeRadarViewProps> = ({
  onSelectSymbol,
  onSimulateSymbol,
}) => {
  const [tf, setTf] = useState<'15m' | '1h' | '4h' | '1d'>('1h');
  const [filter, setFilter] = useState<'all' | 'squeeze' | 'firing'>('all');
  const [rows, setRows] = useState<SqueezeScanRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [lastScanAt, setLastScanAt] = useState(0);

  const runScan = useCallback(async () => {
    setLoading(true);
    try {
      const results = await Promise.allSettled(
        RADAR_PAIRS.map(async (sym) => {
          const { market, candles } = await fetchFastestBinanceKlines(sym, tf, 140);
          const evaluated = evaluateVolatilitySqueeze(candles);
          if (!evaluated) return null;
          return {
            symbol: sym,
            base: sym.replace(/USDT$/, ''),
            market,
            result: evaluated,
          } as SqueezeScanRow;
        })
      );

      const list: SqueezeScanRow[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) list.push(r.value);
      }

      // Prioritize Firing > Tight Squeeze (sorted by longest squeeze bars & tightest compression) > Expanding > Normal
      const rankWeight = (reg: SqueezeRegime) =>
        reg === 'SQUEEZE_FIRING' ? 0 : reg === 'SQUEEZE_TIGHT' ? 1 : reg === 'EXPANDING' ? 2 : 3;

      list.sort((a, b) => {
        const wa = rankWeight(a.result.regime);
        const wb = rankWeight(b.result.regime);
        if (wa !== wb) return wa - wb;
        if (a.result.squeezeBars !== b.result.squeezeBars) {
          return b.result.squeezeBars - a.result.squeezeBars;
        }
        return a.result.compressionRatio - b.result.compressionRatio;
      });

      setRows(list);
      setLastScanAt(Date.now());
    } finally {
      setLoading(false);
    }
  }, [tf]);

  useEffect(() => {
    runScan();
  }, [runScan]);

  const filtered = useMemo(() => {
    if (filter === 'squeeze') return rows.filter((r) => r.result.regime === 'SQUEEZE_TIGHT');
    if (filter === 'firing') return rows.filter((r) => r.result.regime === 'SQUEEZE_FIRING');
    return rows;
  }, [rows, filter]);

  const counts = useMemo(
    () => ({
      squeeze: rows.filter((r) => r.result.regime === 'SQUEEZE_TIGHT').length,
      firing: rows.filter((r) => r.result.regime === 'SQUEEZE_FIRING').length,
      expanding: rows.filter((r) => r.result.regime === 'EXPANDING').length,
    }),
    [rows]
  );

  return (
    <section className="td-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Volatility Squeeze &amp; Expansion Radar
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Bollinger (20,2) inside Keltner (20,1.5) · {counts.squeeze} Tight Squeeze ·{' '}
            {counts.firing} Firing · {counts.expanding} Expanding
            {lastScanAt ? ` · Scanned ${new Date(lastScanAt).toLocaleTimeString()}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
            {(['15m', '1h', '4h', '1d'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTf(t)}
                className={`px-2.5 py-1 rounded-md font-mono font-semibold cursor-pointer ${
                  tf === t
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
            {(
              [
                ['all', `All (${rows.length})`],
                ['squeeze', `Squeeze (${counts.squeeze})`],
                ['firing', `Firing (${counts.firing})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                  filter === id
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={runScan}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Scan Now</span>
          </button>
        </div>
      </div>

      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
        <table className="w-full text-xs font-mono tabular-nums">
          <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 text-[11px]">
            <tr>
              <th className="py-2 px-3 text-left">Pair</th>
              <th className="py-2 px-3 text-right">Last Price</th>
              <th className="py-2 px-3 text-left">Volatility State</th>
              <th className="py-2 px-3 text-right">Squeeze Bars</th>
              <th className="py-2 px-3 text-right">BB / KC Ratio</th>
              <th className="py-2 px-3 text-right">BBW %ile</th>
              <th className="py-2 px-3 text-right">ATR %</th>
              <th className="py-2 px-3 text-right">Momentum</th>
              <th className="py-2 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map(({ symbol, base, market, result }) => {
              const bullMom = result.momentum >= 0;
              return (
                <tr
                  key={symbol}
                  className="hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
                >
                  <td className="py-2 px-3 font-bold text-slate-900 dark:text-slate-100">
                    {base}
                    <span className="text-[10px] font-normal text-slate-400 ml-1">/USDT</span>
                  </td>
                  <td className="py-2 px-3 text-right text-slate-800 dark:text-slate-200">
                    {fp(result.lastClose)}
                  </td>
                  <td className="py-2 px-3">
                    <span
                      className={`font-semibold ${
                        result.regime === 'SQUEEZE_FIRING'
                          ? 'text-blue-600 dark:text-blue-400'
                          : result.regime === 'SQUEEZE_TIGHT'
                            ? 'text-amber-600 dark:text-amber-400'
                            : result.regime === 'EXPANDING'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500'
                      }`}
                    >
                      {REGIME_LABEL[result.regime]}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right">
                    {result.squeezeBars > 0 ? `${result.squeezeBars}b` : '—'}
                  </td>
                  <td className="py-2 px-3 text-right">
                    <span
                      className={
                        result.compressionRatio < 1
                          ? 'text-amber-600 dark:text-amber-400 font-semibold'
                          : 'text-slate-500'
                      }
                    >
                      {result.compressionRatio.toFixed(2)}×
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right">{result.bbwPercentile}%</td>
                  <td className="py-2 px-3 text-right">{result.atrPct.toFixed(2)}%</td>
                  <td
                    className={`py-2 px-3 text-right font-semibold ${
                      bullMom
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {bullMom ? '▲' : '▼'} {result.momentum >= 0 ? '+' : ''}
                    {result.momentum.toFixed(2)}%
                  </td>
                  <td className="py-2 px-3 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSelectSymbol(symbol, 'bn', tf, market)}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-[11px] font-sans font-medium cursor-pointer"
                    >
                      Chart
                    </button>
                    {onSimulateSymbol && (
                      <button
                        type="button"
                        onClick={() =>
                          onSimulateSymbol({
                            sym: symbol,
                            src: 'bn',
                            side: bullMom ? 'LONG' : 'SHORT',
                            entryPrice: result.lastClose,
                            mode: 'replace',
                          })
                        }
                        className="px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 text-[11px] font-sans font-medium cursor-pointer"
                      >
                        Sim
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {!filtered.length && (
              <tr>
                <td colSpan={9} className="py-8 text-center text-slate-400 font-sans">
                  {loading
                    ? `Scanning ${RADAR_PAIRS.length} pairs for Bollinger/Keltner volatility squeezes…`
                    : 'No pairs currently match this squeeze filter.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};
