import React, { useMemo, useRef, useState } from 'react';
import { Candle, NseRangeConfig, PageSheetTable, SymbolSource, ViewId } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { YF_API } from '../services/marketApi';
import { fp, fv, istStamp, niftyNumber, parseCSV } from '../utils/format';
import { NseFinancialsDashboard, StockSuiteTabStrip } from './NseFinancialsDashboard';
import { CompanyInfoDashboard } from './CompanyInfoDashboard';

/* ---------- Helper dates ---------- */
const MON_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fDate(ds?: string): string {
  if (!ds) return '—';
  const [y, m, d] = ds.split('-');
  const mName = MON_NAMES[Number(m) - 1] || m;
  return `${d}-${mName}-${y.slice(2)}`;
}

/* ==================== 1. NSE HISTORY & DELIVERY PANEL ==================== */
interface NseHistPanelProps {
  sym: string;
  nseRange: NseRangeConfig;
  nseRows: Candle[];
  nseExtra: string[];
  nseErr: string;
}

export const NseHistPanel: React.FC<NseHistPanelProps> = ({
  sym,
  nseRange,
  nseRows,
  nseExtra,
  nseErr,
}) => {
  const [sortCol, setSortCol] = useState<{ idx: number; dir: number }>({ idx: 0, dir: -1 });

  const cols = useMemo(() => {
    if (!nseRows.length) return [];
    const base: { label: string; get: (x: Candle) => string | number | null | undefined; kind: 'date' | 'n' | 'pct' | 'big' | 'del' | 'ex' }[] = [
      { label: 'Date', get: (x) => x.ds || '', kind: 'date' },
      { label: 'Open', get: (x) => x.o, kind: 'n' },
      { label: 'High', get: (x) => x.h, kind: 'n' },
      { label: 'Low', get: (x) => x.l, kind: 'n' },
      { label: 'Close', get: (x) => x.c, kind: 'n' },
      { label: 'Chg %', get: (x) => x.chg, kind: 'pct' },
      { label: 'VWAP', get: (x) => x.vw, kind: 'n' },
      { label: 'Volume', get: (x) => x.v, kind: 'big' },
      { label: 'Deliv qty', get: (x) => x.dq, kind: 'big' },
      { label: 'Deliv %', get: (x) => x.dp, kind: 'del' },
      { label: 'Trades', get: (x) => x.tr, kind: 'big' },
      { label: 'Turnover', get: (x) => x.to, kind: 'big' },
      { label: 'Prev close', get: (x) => x.pc, kind: 'n' },
      { label: 'LTP', get: (x) => x.lt, kind: 'n' },
      { label: '52W high', get: (x) => x.h52, kind: 'n' },
      { label: '52W low', get: (x) => x.l52, kind: 'n' },
      ...nseExtra.map((k) => ({
        label: k.replace(/_/g, ' '),
        get: (x: Candle) => x.extra?.[k],
        kind: 'ex' as const,
      })),
    ];
    return base.filter((c) =>
      nseRows.some((x) => {
        const v = c.get(x);
        return c.kind === 'date' || c.kind === 'ex'
          ? v != null && String(v) !== ''
          : Number.isFinite(v as number);
      })
    );
  }, [nseRows, nseExtra]);

  const histSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!nseRows.length || !cols.length) return [];
    return [
      {
        tabName: 'NSE - Stock History',
        description: `${sym} (${nseRange.series}) NSE EOD delivery history`,
        headers: ['Symbol', 'Series', ...cols.map((c) => c.label)],
        rows: nseRows.slice(0, 1500).map((r) => [sym, nseRange.series, ...cols.map((c) => c.get(r) ?? '')]),
      },
    ];
  }, [nseRows, cols, sym, nseRange.series]);

  usePublishPageSheet('nseHist', histSheetTables);

  if (!nseRows.length) {
    return (
      <section className="td-card p-4">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 mb-2">Stock history</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {nseErr
            ? `Could not load: ${nseErr}`
            : 'No history loaded yet. Search an NSE stock above and press Load, or click one in NSE → Constituents.'}
        </p>
      </section>
    );
  }

  const n = nseRows.length;
  const first = nseRows[0];
  const last = nseRows[n - 1];
  const basePrice = first.pc && first.pc > 0 ? first.pc : first.o;
  const ret = ((last.c / basePrice) - 1) * 100;
  const hi = Math.max(...nseRows.map((x) => x.h));
  const lo = Math.min(...nseRows.map((x) => x.l));
  const vol = nseRows.reduce((a, x) => a + x.v, 0);
  const hasDel = nseRows.some((x) => Number.isFinite(x.dp));
  const dqSum = nseRows.reduce(
    (a, x) => a + (Number.isFinite(x.dq) ? (x.dq as number) : Number.isFinite(x.dp) ? ((x.dp as number) / 100) * x.v : 0),
    0
  );
  const avgDp = hasDel && vol > 0 ? (dqSum / vol) * 100 : NaN;
  const dps = nseRows.filter((x) => Number.isFinite(x.dp));
  const rec = dps.slice(-5);
  const recAvg = rec.length ? rec.reduce((a, x) => a + (x.dp as number), 0) / rec.length : NaN;
  const trSum = nseRows.reduce((a, x) => a + (Number.isFinite(x.tr) ? (x.tr as number) : 0), 0);

  const notes: React.ReactNode[] = [];
  if (hasDel && Number.isFinite(avgDp)) {
    const lvl =
      avgDp >= 60
        ? 'high: most traded shares are taken for delivery, a sign of investor / positional conviction'
        : avgDp >= 45
          ? 'healthy: a solid base of genuine investor participation'
          : avgDp >= 30
            ? 'moderate: a mix of investors and intraday traders'
            : 'low: trading is dominated by intraday / speculative activity';
    notes.push(
      <span key="avg">
        Delivery averaged <b>{avgDp.toFixed(1)}%</b> of volume over the range (volume-weighted) — {lvl}.
      </span>
    );
    if (rec.length >= 3 && Number.isFinite(recAvg)) {
      const d = recAvg - avgDp;
      notes.push(
        <span key="rec">
          Last {rec.length} sessions averaged <b>{recAvg.toFixed(1)}%</b>,{' '}
          {d > 5
            ? 'above the range average — participation is rising'
            : d < -5
              ? 'below the range average — conviction is fading'
              : 'in line with the range average'}
          .
        </span>
      );
    }
    const tail = nseRows.slice(-10).filter((x) => Number.isFinite(x.dp));
    let acc = 0, dist = 0;
    tail.forEach((x) => {
      if ((x.dp || 0) > avgDp) {
        if ((x.chg || 0) > 0) acc++;
        else if ((x.chg || 0) < 0) dist++;
      }
    });
    notes.push(
      acc > dist ? (
        <span key="acc">
          Price rose on above-average delivery in <b>{acc}</b> of the last {tail.length} sessions — looks like{' '}
          <b>accumulation</b>.
        </span>
      ) : dist > acc ? (
        <span key="dist">
          Price fell on above-average delivery in <b>{dist}</b> of the last {tail.length} sessions — looks like{' '}
          <b>distribution</b> (holders selling).
        </span>
      ) : (
        <span key="neutral">No clear accumulation or distribution tilt in the last {tail.length} sessions.</span>
      )
    );
    const top = [...dps].sort((a, b) => (b.dp || 0) - (a.dp || 0)).slice(0, 3);
    notes.push(
      <span key="top">
        Highest-delivery days:{' '}
        {top.map((x, idx) => (
          <React.Fragment key={x.ds}>
            {idx > 0 ? ' · ' : ''}
            {fDate(x.ds)} <b>{(x.dp || 0).toFixed(1)}%</b> ({(x.chg || 0) >= 0 ? '+' : ''}
            {(x.chg || 0).toFixed(1)}%)
          </React.Fragment>
        ))}
        .
      </span>
    );
  } else {
    notes.push(<span key="nodel">This response has no delivery columns for the selected series.</span>);
  }

  const safeIdx = sortCol.idx < cols.length ? sortCol.idx : 0;
  const sortedRows = [...nseRows].sort((a, b) => {
    const g = cols[safeIdx]?.get;
    if (!g) return 0;
    const x = g(a), y = g(b);
    return (
      sortCol.dir *
      (typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x ?? '').localeCompare(String(y ?? '')))
    );
  });

  return (
    <section className="td-card p-4 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
          Stock history{' '}
          <span className="font-mono font-normal text-slate-400">
            · {sym} · {fDate(first.ds)} → {fDate(last.ds)} · series {nseRange.series}
          </span>
        </h2>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 tabular-nums">
        <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
          <small className="text-[11px] text-slate-500 block">Sessions</small>
          <b className="text-sm font-mono">{n}</b>
        </div>
        <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
          <small className="text-[11px] text-slate-500 block">Return</small>
          <b className={`text-sm font-mono ${ret >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
            {ret >= 0 ? '+' : ''}
            {ret.toFixed(2)}%
          </b>
        </div>
        <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
          <small className="text-[11px] text-slate-500 block">Range high / low</small>
          <b className="text-xs font-mono">
            {fp(hi)} / {fp(lo)}
          </b>
        </div>
        <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
          <small className="text-[11px] text-slate-500 block">Avg volume</small>
          <b className="text-sm font-mono">{fv(vol / n)}</b>
        </div>
        {hasDel && (
          <>
            <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
              <small className="text-[11px] text-slate-500 block">Delivery % (range)</small>
              <b className="text-sm font-mono">{avgDp.toFixed(1)}%</b>
            </div>
            <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
              <small className="text-[11px] text-slate-500 block">Delivery % (last)</small>
              <b className="text-sm font-mono">{(last.dp || 0).toFixed(1)}%</b>
            </div>
          </>
        )}
        {trSum > 0 && (
          <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
            <small className="text-[11px] text-slate-500 block">Avg shares / trade</small>
            <b className="text-sm font-mono">{fv(vol / trSum)}</b>
          </div>
        )}
      </div>

      <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
        {notes.map((item, idx) => (
          <li key={idx}>{item}</li>
        ))}
      </ul>

      <div className="overflow-x-auto max-h-[60vh] border border-slate-100 dark:border-slate-800 rounded-lg">
        <table className="w-full text-xs font-mono text-left tabular-nums">
          <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr>
              {cols.map((c, idx) => (
                <th
                  key={c.label}
                  onClick={() =>
                    setSortCol((prev) => ({
                      idx,
                      dir: prev.idx === idx ? -prev.dir : -1,
                    }))
                  }
                  className={`py-2 px-2.5 cursor-pointer select-none ${
                    c.kind === 'date' || c.kind === 'ex' ? '' : 'text-right'
                  }`}
                >
                  {c.label}
                  {safeIdx === idx ? (sortCol.dir > 0 ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {sortedRows.map((row, ri) => (
              <tr key={`${row.ds}-${ri}`} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                {cols.map((c) => {
                  const v = c.get(row);
                  if (c.kind === 'date') return <td key={c.label} className="py-1.5 px-2.5">{fDate(String(v))}</td>;
                  if (c.kind === 'ex') return <td key={c.label} className="py-1.5 px-2.5">{String(v ?? '')}</td>;
                  if (!Number.isFinite(v as number)) {
                    return <td key={c.label} className="py-1.5 px-2.5 text-right text-slate-400">—</td>;
                  }
                  const num = v as number;
                  if (c.kind === 'pct') {
                    const cls = num > 0 ? 'text-emerald-600 dark:text-emerald-400' : num < 0 ? 'text-rose-600 dark:text-rose-400' : '';
                    return (
                      <td key={c.label} className={`py-1.5 px-2.5 text-right ${cls}`}>
                        {num > 0 ? '+' : ''}
                        {num.toFixed(2)}%
                      </td>
                    );
                  }
                  if (c.kind === 'del') {
                    const pctW = Math.min(100, Math.max(0, num));
                    return (
                      <td
                        key={c.label}
                        className="py-1.5 px-2.5 text-right"
                        style={{
                          background: `linear-gradient(90deg, rgba(38,112,206,0.22) ${pctW}%, transparent ${pctW}%)`,
                        }}
                      >
                        {num.toFixed(1)}%
                      </td>
                    );
                  }
                  if (c.kind === 'big') return <td key={c.label} className="py-1.5 px-2.5 text-right">{fv(num)}</td>;
                  return <td key={c.label} className="py-1.5 px-2.5 text-right">{niftyNumber(num)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};

/* ==================== 2. YAHOO-POWERED NSE STOCK FUNDAMENTALS SUITE ==================== */
interface NseYahooToolsPanelProps {
  page: ViewId;
  sym: string;
  src: SymbolSource;
  onChangePage?: (p: ViewId) => void;
}

function nseYfHuman(k: string): string {
  return String(k)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (x) => x.toUpperCase());
}

function nseYfDisplay(v: unknown): string {
  if (v == null || v === '' || v === 'NaN') return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

const ctrlCls2 =
  'px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100';
const primaryBtn2 =
  'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50';

export const NseYahooToolsPanel: React.FC<NseYahooToolsPanelProps> = ({ page, sym, src, onChangePage }) => {
  if (page === 'nseYfInfo') {
    return <CompanyInfoDashboard page={page} sym={sym} src={src} onChangePage={onChangePage} />;
  }
  if (['nseIncome', 'nseBalance', 'nseCashflow', 'nseActions'].includes(page)) {
    return <NseFinancialsDashboard page={page} sym={sym} src={src} onChangePage={onChangePage} />;
  }
  return <NseYahooNewsPanel page={page} sym={sym} src={src} onChangePage={onChangePage} />;
};

const NseYahooNewsPanel: React.FC<NseYahooToolsPanelProps> = ({ page, sym, src, onChangePage }) => {
  const yfSym = useMemo(() => {
    const x = String(sym || '').trim().toUpperCase();
    if (!x) return '';
    if (src === 'yf') return x;
    return x.endsWith('.NS') ? x : `${x}.NS`;
  }, [sym, src]);

  const cacheRef = useRef<Map<string, { rows: Record<string, string>[]; empty: boolean; at: number }>>(new Map());
  const [, setRenderTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [statusMap, setStatusMap] = useState<Record<string, string>>({});
  const [newsSearch, setNewsSearch] = useState('');

  const keyFor = () => {
    if (!yfSym) return '';
    if (page === 'nseNews') return 'events|all';
    return '';
  };

  const loadData = async () => {
    if (!yfSym) {
      setStatusMap((prev) => ({ ...prev, [page]: 'Search or select a stock first.' }));
      return;
    }
    const key = keyFor();
    const url = page === 'nseNews' ? `${YF_API}/api/events` : '';
    if (!url || !key) return;
    setLoading(true);
    setStatusMap((prev) => ({ ...prev, [page]: `Loading ${yfSym}…` }));
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (r.status === 204) {
        cacheRef.current.set(key, { rows: [], empty: true, at: Date.now() });
      } else {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const rows = parseCSV(await r.text()).filter((x) =>
          Object.values(x).some((v) => String(v ?? '').trim() !== '')
        );
        cacheRef.current.set(key, { rows, empty: !rows.length, at: Date.now() });
      }
      setStatusMap((prev) => ({ ...prev, [page]: `Loaded ${yfSym} · ${istStamp(Date.now())}` }));
      setRenderTick((t) => t + 1);
    } catch (e) {
      setStatusMap((prev) => ({
        ...prev,
        [page]: `Could not load: ${e instanceof Error ? e.message : 'Request failed'}`,
      }));
    } finally {
      setLoading(false);
    }
  };

  const cached = cacheRef.current.get(keyFor());
  const rows = cached?.rows || [];
  const statusText =
    statusMap[page] ||
    (cached
      ? `${rows.length} rows · received ${istStamp(cached.at)}`
      : `Press Load to fetch data for ${yfSym || 'selected ticker'} (manual only).`);

  let displayRows = rows;
  if (page === 'nseNews') {
    const cleanSym = String(sym || '').replace(/\.NS$/i, '').toUpperCase();
    const q = newsSearch.trim().toLowerCase();
    displayRows = rows
      .filter((r) => String(r.symbol || '').toUpperCase() === cleanSym)
      .filter((r) => !q || Object.values(r).join(' ').toLowerCase().includes(q));
  }
  const keys = displayRows.length ? Object.keys(displayRows[0]) : [];

  const newsEventsSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!keys.length) return [];
    return [
      {
        tabName: 'Stocks - News & Events',
        description: `NSE corporate events for ${sym || yfSym}`,
        headers: keys,
        rows: displayRows.slice(0, 500).map((r) => keys.map((k) => r[k] ?? '')),
      },
    ];
  }, [displayRows, keys, sym, yfSym]);

  usePublishPageSheet('nseNews', newsEventsSheetTables);

  const title = 'Company News & Events';

  return (
    <div className="space-y-4">
      <div className="td-card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs uppercase tracking-wider text-slate-500 font-semibold">
                Stock Analysis &amp; Financials Suite
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400">
                {yfSym || 'Selected Ticker'}
              </span>
            </div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {title}
            </h1>
            {page === 'nseNews' && (
              <p className="text-[11px] text-slate-500">Shows NSE corporate events matched to {sym || 'selected ticker'}.</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {page === 'nseNews' && (
              <input
                type="search"
                value={newsSearch}
                onChange={(e) => setNewsSearch(e.target.value)}
                placeholder="Search event purpose…"
                className={`${ctrlCls2} w-44`}
              />
            )}
            <button type="button" onClick={loadData} disabled={loading} className={primaryBtn2}>
              {loading ? 'Loading…' : 'Load'}
            </button>
          </div>
        </div>
        <StockSuiteTabStrip page={page} onChangePage={onChangePage} statusMsg={statusText} />
      </div>

      <section className="td-card p-4 space-y-3">

      <div className="overflow-x-auto max-h-[65vh] border border-slate-100 dark:border-slate-800 rounded-lg">
        <table className="w-full text-xs font-mono text-left tabular-nums">
          {keys.length > 0 && (
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                {keys.map((k) => (
                  <th key={k} className="py-2 px-2.5">{nseYfHuman(k)}</th>
                ))}
              </tr>
            </thead>
          )}
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {displayRows.length ? (
              displayRows.map((r, ri) => (
                <tr key={ri} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                  {keys.map((k) => {
                    const raw = String(r[k] ?? '');
                    return (
                      <td key={k} className="py-1.5 px-2.5">
                        {/^https:\/\//i.test(raw) ? (
                          <a href={raw} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                            Open source
                          </a>
                        ) : (
                          nseYfDisplay(r[k])
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={Math.max(1, keys.length)} className="py-8 text-center text-slate-400">
                  {cached ? 'No rows returned for this ticker.' : 'Press Load to fetch data.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      </section>
    </div>
  );
};
