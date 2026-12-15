import React, { useMemo, useState } from 'react';
import { Award, CalendarDays, Edit3 } from 'lucide-react';
import { SimTradeItem } from '../types';
import {
  DailyPnlSummary,
  computeDailyPnlSummary,
  computeSimJournalStats,
} from '../utils/simAnalytics';

interface SimAnalyticsJournalPanelProps {
  closedTrades: SimTradeItem[];
  startingCapitalUsd: number;
  currentEquityUsd: number;
  dailyPnl?: DailyPnlSummary;
  onUpdateTradeNote: (id: string, note: string) => Promise<void>;
  onToast?: (msg: string) => void;
}

function fmtUsd(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtSignedUsd(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const SimAnalyticsJournalPanel: React.FC<SimAnalyticsJournalPanelProps> = ({
  closedTrades,
  startingCapitalUsd,
  currentEquityUsd,
  dailyPnl: dailyPnlProp,
  onUpdateTradeNote,
  onToast,
}) => {
  const stats = useMemo(
    () => computeSimJournalStats(closedTrades, startingCapitalUsd, currentEquityUsd),
    [closedTrades, startingCapitalUsd, currentEquityUsd]
  );

  const dailyPnl = useMemo(
    () =>
      dailyPnlProp ??
      computeDailyPnlSummary({
        trades: closedTrades,
        startingCapitalUsd,
      }),
    [dailyPnlProp, closedTrades, startingCapitalUsd]
  );

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  const chartSvg = useMemo(() => {
    const pts = stats.equityCurve;
    if (pts.length < 2) return null;
    const W = 620;
    const H = 136;
    const padX = 12;
    const padY = 14;
    const vals = pts.map((p) => p.equityUsd);
    const minV = Math.min(...vals, startingCapitalUsd);
    const maxV = Math.max(...vals, startingCapitalUsd);
    const spanV = Math.max(1, maxV - minV);
    const xOf = (i: number) => padX + (i / Math.max(1, pts.length - 1)) * (W - padX * 2);
    const yOf = (v: number) => H - padY - ((v - minV) / spanV) * (H - padY * 2);

    const linePath = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xOf(idx).toFixed(1)} ${yOf(p.equityUsd).toFixed(1)}`)
      .join(' ');
    const baseY = yOf(startingCapitalUsd);
    const areaPath = `${linePath} L ${xOf(pts.length - 1).toFixed(1)} ${H - padY} L ${xOf(0).toFixed(1)} ${H - padY} Z`;
    const isUp = currentEquityUsd >= startingCapitalUsd;

    return { W, H, linePath, areaPath, baseY, isUp, pts, xOf, yOf };
  }, [stats.equityCurve, startingCapitalUsd, currentEquityUsd]);

  return (
    <section className="td-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Award className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Trade Journal &amp; Performance Analytics
          </h2>
        </div>
        <div className="text-[11px] font-mono text-slate-500">
          {stats.totalClosed} closed trades · Long {stats.longWins}/{stats.longTotal} wins · Short{' '}
          {stats.shortWins}/{stats.shortTotal} wins
        </div>
      </div>

      {/* Key Performance Ratios */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 font-mono tabular-nums text-xs">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
          <div className="text-[10px] text-slate-400">Win Rate</div>
          <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
            {stats.winRatePct.toFixed(1)}%
          </div>
          <div className="text-[10px] text-slate-400">
            {stats.winCount}W / {stats.lossCount}L
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
          <div className="text-[10px] text-slate-400">Expectancy / Trade</div>
          <div
            className={`font-bold mt-0.5 ${
              stats.expectancyUsd >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {stats.expectancyUsd >= 0 ? '+' : ''}
            {fmtUsd(stats.expectancyUsd)}
          </div>
          <div className="text-[10px] text-slate-400">
            PF {stats.profitFactor === Infinity ? '∞' : stats.profitFactor.toFixed(2)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
          <div className="text-[10px] text-slate-400">Avg Win / Loss</div>
          <div className="font-bold text-blue-600 dark:text-blue-400 mt-0.5">
            {stats.avgWinLossRatio === Infinity ? '∞' : `${stats.avgWinLossRatio.toFixed(2)} R`}
          </div>
          <div className="text-[10px] text-slate-400">
            {fmtUsd(stats.avgWinUsd)} / {fmtUsd(stats.avgLossUsd)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
          <div className="text-[10px] text-slate-400">Best Trade</div>
          <div className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
            {stats.bestTradeUsd >= 0 ? '+' : ''}
            {fmtUsd(stats.bestTradeUsd)}
          </div>
          <div className="text-[10px] text-slate-400">Single trade peak</div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
          <div className="text-[10px] text-slate-400">Worst Trade</div>
          <div className="font-bold text-rose-600 dark:text-rose-400 mt-0.5">
            {fmtUsd(stats.worstTradeUsd)}
          </div>
          <div className="text-[10px] text-slate-400">Max single loss</div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
          <div className="text-[10px] text-slate-400">Max Drawdown</div>
          <div className="font-bold text-amber-600 dark:text-amber-400 mt-0.5">
            -{stats.maxDrawdownPct.toFixed(2)}%
          </div>
          <div className="text-[10px] text-slate-400">-{fmtUsd(stats.maxDrawdownUsd)}</div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
          <div className="text-[10px] text-slate-400">Est. Fees Paid</div>
          <div className="font-bold text-slate-800 dark:text-slate-100 mt-0.5">
            {fmtUsd(stats.totalFeesUsd)}
          </div>
          <div className="text-[10px] text-slate-400">Cumulative paper fees</div>
        </div>
      </div>

      {/* Daily P&L Tracker (IST) */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Daily P&amp;L Tracker (IST)
            </h3>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500">
            {dailyPnl.greenDays}G / {dailyPnl.redDays}R days
            {dailyPnl.winStreakDays > 0 ? ` · ${dailyPnl.winStreakDays}d green streak` : ''}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono tabular-nums text-xs">
          <div className="rounded-md border border-slate-200/80 dark:border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">Today Net P&amp;L</div>
            <div
              className={`font-bold mt-0.5 ${
                dailyPnl.todayNetPnlUsd >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {fmtSignedUsd(dailyPnl.todayNetPnlUsd)}
            </div>
            <div className="text-[10px] text-slate-400">
              {dailyPnl.todayReturnPct >= 0 ? '+' : ''}
              {dailyPnl.todayReturnPct.toFixed(2)}% day
            </div>
          </div>

          <div className="rounded-md border border-slate-200/80 dark:border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">Realized Today</div>
            <div
              className={`font-bold mt-0.5 ${
                dailyPnl.todayRealizedUsd >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {fmtSignedUsd(dailyPnl.todayRealizedUsd)}
            </div>
            <div className="text-[10px] text-slate-400">
              {dailyPnl.todayClosedCount} closed · {dailyPnl.todayWins}W/{dailyPnl.todayLosses}L
            </div>
          </div>

          <div className="rounded-md border border-slate-200/80 dark:border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">Open Net (After Fees)</div>
            <div
              className={`font-bold mt-0.5 ${
                dailyPnl.todayOpenNetUsd >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {fmtSignedUsd(dailyPnl.todayOpenNetUsd)}
            </div>
            <div className="text-[10px] text-slate-400">{dailyPnl.todayOpenCount} open</div>
          </div>

          <div className="rounded-md border border-slate-200/80 dark:border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">Fees Today</div>
            <div className="font-bold text-slate-700 dark:text-slate-200 mt-0.5">
              {dailyPnl.todayFeesUsd > 0 ? `-${fmtUsd(dailyPnl.todayFeesUsd)}` : '$0.00'}
            </div>
            <div className="text-[10px] text-slate-400">Closed + est. open</div>
          </div>

          <div className="rounded-md border border-slate-200/80 dark:border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">Best Day</div>
            <div className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
              {fmtSignedUsd(dailyPnl.bestDayUsd)}
            </div>
            <div className="text-[10px] text-slate-400">Closed session peak</div>
          </div>

          <div className="rounded-md border border-slate-200/80 dark:border-slate-800 p-2">
            <div className="text-[10px] text-slate-400">Worst Day</div>
            <div className="font-bold text-rose-600 dark:text-rose-400 mt-0.5">
              {fmtSignedUsd(dailyPnl.worstDayUsd)}
            </div>
            <div className="text-[10px] text-slate-400">Max daily loss</div>
          </div>
        </div>

        {dailyPnl.dailyRows.length > 0 ? (
          <div className="overflow-x-auto max-h-52 overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs font-mono tabular-nums">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                <tr>
                  <th className="py-1.5 px-2.5 text-left">Date (IST)</th>
                  <th className="py-1.5 px-2.5 text-right">Closed</th>
                  <th className="py-1.5 px-2.5 text-right">W / L</th>
                  <th className="py-1.5 px-2.5 text-left">Instruments</th>
                  <th className="py-1.5 px-2.5 text-right">Fees</th>
                  <th className="py-1.5 px-2.5 text-right">Realized P&amp;L</th>
                  <th className="py-1.5 px-2.5 text-right">Day %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {dailyPnl.dailyRows.map((row) => (
                  <tr
                    key={row.dateKey}
                    className={
                      row.isToday
                        ? 'bg-blue-50/40 dark:bg-blue-950/20'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                    }
                  >
                    <td className="py-1.5 px-2.5 font-semibold text-slate-800 dark:text-slate-100">
                      {row.label}
                    </td>
                    <td className="py-1.5 px-2.5 text-right text-slate-600 dark:text-slate-300">
                      {row.closedCount}
                    </td>
                    <td className="py-1.5 px-2.5 text-right text-slate-600 dark:text-slate-300">
                      {row.wins}/{row.losses}
                    </td>
                    <td className="py-1.5 px-2.5 text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                      {row.symbols.slice(0, 3).join(', ')}
                      {row.symbols.length > 3 ? ` +${row.symbols.length - 3}` : ''}
                    </td>
                    <td className="py-1.5 px-2.5 text-right text-slate-500 dark:text-slate-400">
                      {row.feesUsd > 0 ? `-${fmtUsd(row.feesUsd)}` : '$0.00'}
                    </td>
                    <td
                      className={`py-1.5 px-2.5 text-right font-bold ${
                        row.realizedPnlUsd >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {fmtSignedUsd(row.realizedPnlUsd)}
                    </td>
                    <td
                      className={`py-1.5 px-2.5 text-right font-semibold ${
                        row.dayReturnPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {row.dayReturnPct >= 0 ? '+' : ''}
                      {row.dayReturnPct.toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 py-3 text-center text-[11px] font-mono text-slate-400">
            {dailyPnl.todayOpenCount > 0
              ? `Live open positions today: ${fmtSignedUsd(dailyPnl.todayOpenNetUsd)} net of fees. Close a trade to log a settled daily session.`
              : 'No closed or open trades recorded yet for daily P&L logging.'}
          </div>
        )}
      </div>

      {/* Equity Curve */}
      {chartSvg ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-2.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
            <span>Account Equity Curve ({chartSvg.pts.length} checkpoints)</span>
            <span>
              Start {fmtUsd(startingCapitalUsd)} → Current {fmtUsd(currentEquityUsd)}
            </span>
          </div>
          <svg
            viewBox={`0 0 ${chartSvg.W} ${chartSvg.H}`}
            className="w-full h-28 block"
            role="img"
            aria-label="Simulated account equity curve"
          >
            <path
              d={chartSvg.areaPath}
              fill={chartSvg.isUp ? 'rgb(16 185 129 / 0.14)' : 'rgb(244 63 94 / 0.14)'}
            />
            <line
              x1={12}
              y1={chartSvg.baseY}
              x2={chartSvg.W - 12}
              y2={chartSvg.baseY}
              stroke="rgb(148 163 184 / 0.45)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            <path
              d={chartSvg.linePath}
              fill="none"
              stroke={chartSvg.isUp ? 'rgb(16 185 129)' : 'rgb(244 63 94)'}
              strokeWidth="2"
            />
            {chartSvg.pts.map((p, i) => (
              <circle
                key={`${p.label}-${i}`}
                cx={chartSvg.xOf(i)}
                cy={chartSvg.yOf(p.equityUsd)}
                r={i === chartSvg.pts.length - 1 ? 3.5 : 2.2}
                fill={p.pnlUsd >= 0 ? 'rgb(16 185 129)' : 'rgb(244 63 94)'}
              >
                <title>{`${p.label}: ${fmtUsd(p.equityUsd)}`}</title>
              </circle>
            ))}
          </svg>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 py-5 text-center text-xs font-mono text-slate-400">
          Close at least one simulated trade to build your equity curve &amp; R-multiple stats.
        </div>
      )}

      {/* Journal Notes Editor for Recent Closed Trades */}
      {closedTrades.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-mono font-semibold text-slate-500">
            Recent Setup Notes &amp; Trade Reflections
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-lg max-h-56 overflow-y-auto">
            {closedTrades.slice(0, 12).map((t) => (
              <div key={t.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-bold text-slate-900 dark:text-slate-100">{t.symbol}</span>
                    <span
                      className={
                        t.side === 'LONG'
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-rose-600 dark:text-rose-400 font-semibold'
                      }
                    >
                      {t.side} {t.leverage}x
                    </span>
                    <span
                      className={`font-bold ${
                        t.realizedPnlUsd >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {t.realizedPnlUsd >= 0 ? '+' : ''}
                      {fmtUsd(t.realizedPnlUsd)}
                    </span>
                  </div>
                  {editingNoteId === t.id ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        await onUpdateTradeNote(t.id, noteDraft.trim());
                        setEditingNoteId(null);
                        onToast?.('Saved trade journal note.');
                      }}
                      className="flex items-center gap-1.5 pt-1"
                    >
                      <input
                        type="text"
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="Add setup thesis, mistake, or lesson..."
                        className="flex-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <button
                        type="submit"
                        className="px-2 py-1 rounded bg-blue-600 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingNoteId(null)}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {t.notes || 'No setup note recorded yet.'}
                    </div>
                  )}
                </div>

                {editingNoteId !== t.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingNoteId(t.id);
                      setNoteDraft(t.notes || '');
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 hover:border-blue-500 cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Note</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
