import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { NSE_DATA_BASE } from '../services/marketApi';
import { PageSheetTable } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { bhavcopyDatePath, istStamp, localISODate, niftyNumber, parseCSV } from '../utils/format';

export type NseScreenMode = 'volatility' | 'priceBands' | 'mostActive' | 'stockRange';

interface NseVolatilityAndBandsProps {
  mode: NseScreenMode;
  theme?: string;
  onOpenNseStock: (sym: string) => void;
}

function latestWeekdayIso(base = new Date()): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return localISODate(d);
}

function stepWeekdayIso(iso: string, delta: -1 | 1): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(y, m - 1, d);
  do {
    dt.setDate(dt.getDate() + delta);
  } while (dt.getDay() === 0 || dt.getDay() === 6);
  return localISODate(dt);
}

function nNum(v: unknown): number {
  if (v == null || v === '' || v === '-' || v === 'NA' || v === 'NaN') return NaN;
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : NaN;
}

function parseIndianUnitCr(v: unknown): number {
  const s = String(v || '').replace(/,/g, '').trim();
  if (!s || s === '-') return 0;
  const num = parseFloat(s);
  if (!Number.isFinite(num)) return 0;
  if (/Cr/i.test(s)) return num;
  if (/L/i.test(s)) return num / 100;
  return num / 1e7;
}

function getCssPalette() {
  const cs = getComputedStyle(document.documentElement);
  const dark = document.documentElement.classList.contains('dark');
  return {
    bg: cs.getPropertyValue('--card').trim() || (dark ? '#0e131d' : '#ffffff'),
    tx: cs.getPropertyValue('--text').trim() || (dark ? '#f1f5f9' : '#0f172a'),
    mute: cs.getPropertyValue('--mute').trim() || (dark ? '#94a3b8' : '#64748b'),
    line: cs.getPropertyValue('--line').trim() || (dark ? '#1e293b' : '#e2e8f0'),
    grid: cs.getPropertyValue('--grid').trim() || (dark ? '#151c28' : '#f1f5f9'),
    up: cs.getPropertyValue('--up').trim() || (dark ? '#10b981' : '#059669'),
    down: cs.getPropertyValue('--down').trim() || (dark ? '#ef4444' : '#dc2626'),
    acc: cs.getPropertyValue('--accent').trim() || '#f59e0b',
    acc2: cs.getPropertyValue('--accent2').trim() || '#3b82f6',
  };
}

const ctrlCls =
  'px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500';

/* ============================================================================
   1. EQUITY VOLATILITY ANALYTICS
   ============================================================================ */
interface VolRow {
  date: string;
  symbol: string;
  close: number;
  prevClose: number;
  logRetPct: number;
  prevDailyPct: number;
  currDailyPct: number;
  annVolPct: number;
  volShiftBps: number;
  sigmaZ: number;
}

const VOL_BUCKETS = [
  { id: 0, label: '<20%', min: 0, max: 20 },
  { id: 1, label: '20-30%', min: 20, max: 30 },
  { id: 2, label: '30-40%', min: 30, max: 40 },
  { id: 3, label: '40-55%', min: 40, max: 55 },
  { id: 4, label: '55-75%', min: 55, max: 75 },
  { id: 5, label: '75-100%', min: 75, max: 100 },
  { id: 6, label: '>100%', min: 100, max: Infinity },
];

const VolatilityPanel: React.FC<{ theme?: string; onOpenNseStock: (s: string) => void }> = ({
  theme,
  onOpenNseStock,
}) => {
  const [dateIso, setDateIso] = useState(() => latestWeekdayIso());
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [errMsg, setErrMsg] = useState('');
  const [search, setSearch] = useState('');
  const [scanner, setScanner] = useState<'all' | 'calm' | 'elevated' | 'expanding' | 'shock'>('all');
  const [bucketId, setBucketId] = useState<number | null>(null);
  const [sortKey, setSortKey] = useState<'annVolPct' | 'sigmaZ' | 'logRetPct' | 'volShiftBps' | 'symbol'>('annVolPct');
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const didInit = useRef(false);

  const loadVol = useCallback(async (iso: string, fallback = false) => {
    setLoading(true);
    setErrMsg('');
    let tryIso = iso;
    const tries = fallback ? 4 : 1;
    let lastErr = '';
    for (let i = 0; i < tries; i++) {
      const path = bhavcopyDatePath(tryIso);
      try {
        const r = await fetch(`${NSE_DATA_BASE}equity_volatility/${encodeURIComponent(path)}`, {
          cache: 'no-store',
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const rows = parseCSV(await r.text()).filter((x) => String(x.symbol || '').trim());
        if (!rows.length) throw new Error('Empty volatility CSV');
        setRawRows(rows);
        setLoadedAt(Date.now());
        if (tryIso !== iso) setDateIso(tryIso);
        setLoading(false);
        return;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : 'Request failed';
        if (fallback && i < tries - 1) tryIso = stepWeekdayIso(tryIso, -1);
      }
    }
    setRawRows([]);
    setErrMsg(lastErr || 'Failed');
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!didInit.current) {
      didInit.current = true;
      loadVol(dateIso, true);
    }
  }, [dateIso, loadVol]);

  const parsed = useMemo<VolRow[]>(() => {
    return rawRows
      .map((r) => {
        const symbol = String(r.symbol || '').trim();
        const close = nNum(r['underlying_close_price_(a)']);
        const prevClose = nNum(r['underlying_previous_day_close_price_(b)']);
        const logRet = nNum(r['underlying_log_returns_(c)_=_ln(a/b)']);
        const prevDaily = nNum(r['previous_day_underlying_volatility_(d)']);
        const currDaily = nNum(
          r['current_day_underlying_daily_volatility_(e)_=_sqrt(0995*d*d_+_0005*c*c)']
        );
        const annVol = nNum(r['underlying_annualised_volatility_(f)_=_e*sqrt(365)']);
        if (!symbol || !Number.isFinite(annVol) || !Number.isFinite(close)) return null;
        const prevDailyPct = (Number.isFinite(prevDaily) ? prevDaily : 0) * 100;
        const currDailyPct = (Number.isFinite(currDaily) ? currDaily : 0) * 100;
        const logRetPct = (Number.isFinite(logRet) ? logRet : 0) * 100;
        const annVolPct = annVol * 100;
        const volShiftBps = (currDailyPct - prevDailyPct) * 100;
        const sigmaZ = prevDaily > 0 && Number.isFinite(logRet) ? Math.abs(logRet) / prevDaily : 0;
        return {
          date: String(r.date || '').trim(),
          symbol,
          close,
          prevClose: Number.isFinite(prevClose) ? prevClose : close,
          logRetPct,
          prevDailyPct,
          currDailyPct,
          annVolPct,
          volShiftBps,
          sigmaZ,
        };
      })
      .filter((x): x is VolRow => x !== null);
  }, [rawRows]);

  const stats = useMemo(() => {
    if (!parsed.length) return null;
    const sortedVol = [...parsed].map((x) => x.annVolPct).sort((a, b) => a - b);
    const medianVol = sortedVol[Math.floor(sortedVol.length / 2)];
    const calmCount = parsed.filter((x) => x.annVolPct < 25).length;
    const highCount = parsed.filter((x) => x.annVolPct >= 60).length;
    const expandingCount = parsed.filter((x) => x.volShiftBps > 0.5).length;
    const shockCount = parsed.filter((x) => x.sigmaZ >= 2).length;
    const topShock = [...parsed].sort((a, b) => b.sigmaZ - a.sigmaZ)[0];
    const highestVol = [...parsed].sort((a, b) => b.annVolPct - a.annVolPct)[0];
    return {
      total: parsed.length,
      medianVol,
      calmCount,
      highCount,
      expandingCount,
      shockCount,
      topShock,
      highestVol,
    };
  }, [parsed]);

  const histCounts = useMemo(() => {
    return VOL_BUCKETS.map((b) => ({
      ...b,
      count: parsed.filter((x) => x.annVolPct >= b.min && x.annVolPct < b.max).length,
    }));
  }, [parsed]);

  useEffect(() => {
    const cv = cvRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(280, host.clientWidth || 640);
      const H = 185;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const C = getCssPalette();
      if (!parsed.length) {
        g.fillStyle = C.mute;
        g.font = '11px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(loading ? 'Loading 5,000+ volatility regimes…' : 'No data', W / 2, H / 2);
        return;
      }
      const pad = { l: 42, r: 14, t: 20, b: 26 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(50, H - pad.t - pad.b);
      const maxC = Math.max(1, ...histCounts.map((b) => b.count));

      g.strokeStyle = C.line;
      g.beginPath();
      g.moveTo(pad.l, pad.t + ph);
      g.lineTo(pad.l + pw, pad.t + ph);
      g.stroke();

      const slotW = pw / histCounts.length;
      const barW = Math.max(18, slotW * 0.62);
      histCounts.forEach((b, i) => {
        const cx = pad.l + i * slotW + slotW / 2;
        const h = (b.count / maxC) * (ph - 4);
        const y = pad.t + ph - h;
        const isSel = bucketId === b.id;
        g.fillStyle = b.id <= 1 ? C.up : b.id <= 3 ? C.acc2 : b.id <= 4 ? C.acc : C.down;
        g.globalAlpha = bucketId != null && !isSel ? 0.35 : 0.85;
        g.fillRect(cx - barW / 2, y, barW, h);
        g.globalAlpha = 1;
        g.fillStyle = C.tx;
        g.font = '600 9.5px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'bottom';
        g.fillText(b.count.toLocaleString('en-IN'), cx, y - 2);
        g.fillStyle = isSel ? C.tx : C.mute;
        g.textBaseline = 'top';
        g.fillText(b.label, cx, pad.t + ph + 6);
      });
    };
    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [histCounts, parsed.length, bucketId, loading, theme]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = parsed.filter((x) => {
      if (q && !x.symbol.toLowerCase().includes(q)) return false;
      if (bucketId != null) {
        const b = VOL_BUCKETS[bucketId];
        if (b && !(x.annVolPct >= b.min && x.annVolPct < b.max)) return false;
      }
      if (scanner === 'calm') return x.annVolPct < 25;
      if (scanner === 'elevated') return x.annVolPct >= 60;
      if (scanner === 'expanding') return x.volShiftBps > 0.5;
      if (scanner === 'shock') return x.sigmaZ >= 2;
      return true;
    });
    list = [...list].sort((a, b) => {
      if (sortKey === 'symbol') return sortDir * a.symbol.localeCompare(b.symbol);
      return sortDir * (a[sortKey] - b[sortKey]);
    });
    return list;
  }, [parsed, search, bucketId, scanner, sortKey, sortDir]);

  const toggleSort = (k: typeof sortKey) => {
    if (sortKey === k) setSortDir((d) => (d === -1 ? 1 : -1));
    else {
      setSortKey(k);
      setSortDir(k === 'symbol' ? 1 : -1);
    }
  };

  const volSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!shown.length) return [];
    return [
      {
        tabName: 'NSE - Volatility',
        description: `NSE Equity Volatility Regimes (${dateIso})`,
        headers: ['Symbol', 'Date', 'PrevClose', 'Close', 'LogReturnPct', 'SigmaZ', 'DailyVolPct', 'VolShiftBps', 'AnnVolPct'],
        rows: shown.slice(0, 2000).map((r) => [
          r.symbol,
          r.date || dateIso,
          Number(r.prevClose.toFixed(2)),
          Number(r.close.toFixed(2)),
          Number(r.logRetPct.toFixed(2)),
          Number(r.sigmaZ.toFixed(2)),
          Number(r.currDailyPct.toFixed(3)),
          Number(r.volShiftBps.toFixed(2)),
          Number(r.annVolPct.toFixed(2)),
        ]),
      },
    ];
  }, [shown, dateIso]);
  usePublishPageSheet('volatility', volSheetTables);

  return (
    <div className="space-y-4">
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              NSE Equity Volatility Regimes &amp; Sigma Shocks
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {parsed.length.toLocaleString('en-IN')} securities · Source: MarketAPI2 /api/equity_volatility
              {loadedAt ? ` · Updated ${istStamp(loadedAt)}` : ''}
              {errMsg ? ` · ${errMsg}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  const p = stepWeekdayIso(dateIso, -1);
                  setDateIso(p);
                  loadVol(p, false);
                }}
                className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <input
                type="date"
                value={dateIso}
                onChange={(e) => setDateIso(e.target.value)}
                className="px-2 py-1 text-xs font-mono bg-transparent focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  const n = stepWeekdayIso(dateIso, 1);
                  setDateIso(n);
                  loadVol(n, false);
                }}
                className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => loadVol(dateIso, false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Loading…' : 'Load'}</span>
            </button>
          </div>
        </div>

        {stats && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
            <div>
              <div className="text-[11px] font-sans text-slate-400">Market Median Annualized Vol</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {stats.medianVol.toFixed(1)}% p.a.
              </div>
              <div className="text-[10.5px] text-slate-500">
                Calm (&lt;25%): {stats.calmCount} · High (≥60%): {stats.highCount}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-400">Volatility Regime Shift</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                <span className="text-amber-600 dark:text-amber-400">{stats.expandingCount} Expanding</span>
                {' · '}
                <span>{stats.total - stats.expandingCount} Cooling</span>
              </div>
              <div className="text-[10.5px] text-slate-500">EWMA daily vol delta vs prior close</div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-400">2σ Single-Day Return Shocks</div>
              <div className="font-bold text-rose-600 dark:text-rose-400">{stats.shockCount} outliers (|r| ≥ 2σ)</div>
              <div className="text-[10.5px] text-slate-500 truncate">
                Max Z:{' '}
                {stats.topShock && (
                  <button
                    type="button"
                    onClick={() => onOpenNseStock(stats.topShock.symbol)}
                    className="font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {stats.topShock.symbol} ({stats.topShock.sigmaZ.toFixed(1)}σ)
                  </button>
                )}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-400">Highest Annualized Vol</div>
              <div className="font-bold truncate">
                {stats.highestVol && (
                  <button
                    type="button"
                    onClick={() => onOpenNseStock(stats.highestVol.symbol)}
                    className="text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    {stats.highestVol.symbol} ({stats.highestVol.annVolPct.toFixed(1)}%)
                  </button>
                )}
              </div>
              <div className="text-[10.5px] text-slate-500">Click any stock row to inspect daily chart</div>
            </div>
          </div>
        )}
      </section>

      <section className="td-card p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Annualized Volatility Distribution (Click Bar to Filter)
          </h3>
          {bucketId != null && (
            <button
              type="button"
              onClick={() => setBucketId(null)}
              className="text-[11px] font-mono px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 cursor-pointer"
            >
              Clear band ({VOL_BUCKETS[bucketId].label})
            </button>
          )}
        </div>
        <div className="w-full h-[185px]">
          <canvas
            ref={cvRef}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const pw = Math.max(60, rect.width - 56);
              const x = e.clientX - rect.left - 42;
              if (x < 0 || x > pw) return;
              const idx = Math.min(histCounts.length - 1, Math.max(0, Math.floor((x / pw) * histCounts.length)));
              setBucketId((prev) => (prev === idx ? null : idx));
            }}
            className="w-full h-full cursor-pointer"
          />
        </div>
      </section>

      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]">
            {(
              [
                ['all', 'All'],
                ['shock', '2σ Return Shock'],
                ['elevated', 'High Vol ≥60%'],
                ['expanding', 'Vol Expanding'],
                ['calm', 'Low Vol <25%'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setScanner(id);
                  if (id === 'shock') {
                    setSortKey('sigmaZ');
                    setSortDir(-1);
                  } else if (id === 'expanding') {
                    setSortKey('volShiftBps');
                    setSortDir(-1);
                  } else if (id === 'calm') {
                    setSortKey('annVolPct');
                    setSortDir(1);
                  } else {
                    setSortKey('annVolPct');
                    setSortDir(-1);
                  }
                }}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                  scanner === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search symbol…"
                className="pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 w-44"
              />
            </div>
            <span className="text-[11px] font-mono text-slate-400">{shown.length} matching</span>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[65vh] border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono text-left tabular-nums">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th onClick={() => toggleSort('symbol')} className="py-2 px-2.5 cursor-pointer">Symbol</th>
                <th className="py-2 px-2.5 text-right">Prev Close</th>
                <th className="py-2 px-2.5 text-right">Close</th>
                <th onClick={() => toggleSort('logRetPct')} className="py-2 px-2.5 text-right cursor-pointer">Log Return</th>
                <th onClick={() => toggleSort('sigmaZ')} className="py-2 px-2.5 text-right cursor-pointer">Move Sigma (Z)</th>
                <th className="py-2 px-2.5 text-right">Daily Vol</th>
                <th onClick={() => toggleSort('volShiftBps')} className="py-2 px-2.5 text-right cursor-pointer">Vol Shift (bps)</th>
                <th onClick={() => toggleSort('annVolPct')} className="py-2 px-2.5 text-right cursor-pointer">Annualized Vol</th>
              </tr>
            </thead>
            <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
              {shown.slice(0, 300).map((r) => (
                <tr
                  key={r.symbol}
                  onClick={() => onOpenNseStock(r.symbol)}
                  className="hover:bg-blue-50/40 dark:hover:bg-blue-950/30 cursor-pointer"
                >
                  <td className="py-1.5 px-2.5 font-bold text-blue-600 dark:text-blue-400">{r.symbol}</td>
                  <td className="py-1.5 px-2.5 text-right">{niftyNumber(r.prevClose)}</td>
                  <td className="py-1.5 px-2.5 text-right font-semibold">{niftyNumber(r.close)}</td>
                  <td className={`py-1.5 px-2.5 text-right ${r.logRetPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {r.logRetPct >= 0 ? '+' : ''}{r.logRetPct.toFixed(2)}%
                  </td>
                  <td className={`py-1.5 px-2.5 text-right font-semibold ${r.sigmaZ >= 2 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>
                    {r.sigmaZ.toFixed(2)}σ
                  </td>
                  <td className="py-1.5 px-2.5 text-right">{r.currDailyPct.toFixed(2)}%</td>
                  <td className={`py-1.5 px-2.5 text-right ${r.volShiftBps > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                    {r.volShiftBps >= 0 ? '+' : ''}{r.volShiftBps.toFixed(1)}
                  </td>
                  <td className={`py-1.5 px-2.5 text-right font-bold ${r.annVolPct >= 60 ? 'text-rose-600 dark:text-rose-400' : r.annVolPct < 25 ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>
                    {r.annVolPct.toFixed(2)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

/* ============================================================================
   2. PRICE BAND CIRCUIT HITTERS
   ============================================================================ */
interface BandRow {
  symbol: string;
  series: string;
  ltp: number;
  change: number;
  pChange: number;
  priceBand: number;
  highPrice: number;
  lowPrice: number;
  nearWKH: number;
  yearHigh: number;
  yearLow: number;
  turnoverText: string;
  turnoverCr: number;
  volText: string;
}

const PriceBandsPanel: React.FC<{ onOpenNseStock: (s: string) => void }> = ({ onOpenNseStock }) => {
  const [bandType, setBandType] = useState<'both' | 'upper' | 'lower'>('both');
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [errMsg, setErrMsg] = useState('');
  const [search, setSearch] = useState('');

  const loadBands = useCallback(async (type = bandType) => {
    setLoading(true);
    setErrMsg('');
    try {
      const r = await fetch(
        `${NSE_DATA_BASE}price_band_hitters?${new URLSearchParams({ band: type, view: 'AllSec' })}`,
        { cache: 'no-store' }
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = parseCSV(await r.text()).filter((x) => String(x.symbol || '').trim());
      setRawRows(rows);
      setLoadedAt(Date.now());
    } catch (e) {
      setRawRows([]);
      setErrMsg(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }, [bandType]);

  useEffect(() => {
    loadBands(bandType);
  }, [bandType, loadBands]);

  const parsed = useMemo<BandRow[]>(() => {
    return rawRows.map((r) => ({
      symbol: String(r.symbol || '').trim(),
      series: String(r.series || '').trim(),
      ltp: nNum(r.ltp) || 0,
      change: nNum(r.change) || 0,
      pChange: nNum(r.pChange) || 0,
      priceBand: nNum(r.priceBand) || 0,
      highPrice: nNum(r.highPrice) || 0,
      lowPrice: nNum(r.lowPrice) || 0,
      nearWKH: nNum(r.nearWKH) || 0,
      yearHigh: nNum(r.yearHigh) || 0,
      yearLow: nNum(r.yearLow) || 0,
      turnoverText: String(r.turnover || '—'),
      turnoverCr: parseIndianUnitCr(r.turnover),
      volText: String(r.totalTradedVol || '—'),
    }));
  }, [rawRows]);

  const stats = useMemo(() => {
    const up = parsed.filter((x) => x.pChange > 0).length;
    const dn = parsed.filter((x) => x.pChange < 0).length;
    const totCr = parsed.reduce((s, x) => s + x.turnoverCr, 0);
    const b20 = parsed.filter((x) => x.priceBand === 20).length;
    const b10 = parsed.filter((x) => x.priceBand === 10).length;
    const b5 = parsed.filter((x) => x.priceBand <= 5).length;
    const nearHi = parsed.filter((x) => x.nearWKH <= 5).length;
    const topTrn = [...parsed].sort((a, b) => b.turnoverCr - a.turnoverCr)[0] || null;
    return { total: parsed.length, up, dn, totCr, b20, b10, b5, nearHi, topTrn };
  }, [parsed]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parsed.filter((r) => !q || `${r.symbol} ${r.series}`.toLowerCase().includes(q));
  }, [parsed, search]);

  const bandSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!shown.length) return [];
    return [
      {
        tabName: 'NSE - Price Bands',
        description: `NSE Price Band Hitters (${bandType})`,
        headers: ['Symbol', 'Series', 'LTP', 'Change', 'ChgPct', 'PriceBandPct', 'DayLow', 'DayHigh', 'YearLow', 'YearHigh', 'TurnoverCr', 'Volume'],
        rows: shown.slice(0, 2000).map((r) => [
          r.symbol,
          r.series,
          Number(r.ltp.toFixed(2)),
          Number(r.change.toFixed(2)),
          Number(r.pChange.toFixed(2)),
          r.priceBand,
          Number(r.lowPrice.toFixed(2)),
          Number(r.highPrice.toFixed(2)),
          Number(r.yearLow.toFixed(2)),
          Number(r.yearHigh.toFixed(2)),
          Number(r.turnoverCr.toFixed(2)),
          r.volText,
        ]),
      },
    ];
  }, [shown, bandType]);
  usePublishPageSheet('priceBands', bandSheetTables);

  return (
    <div className="space-y-4">
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              NSE Price Band / Circuit Hitters
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {parsed.length} circuit hitters · Source: MarketAPI2 /api/price_band_hitters
              {loadedAt ? ` · Updated ${istStamp(loadedAt)}` : ''}
              {errMsg ? ` · ${errMsg}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              {(['both', 'upper', 'lower'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setBandType(t)}
                  className={`px-2.5 py-1 rounded font-mono capitalize cursor-pointer ${
                    bandType === t ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter symbol…"
              className={`${ctrlCls} w-40`}
            />
            <button
              type="button"
              onClick={() => loadBands(bandType)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
          <div>
            <div className="text-[11px] font-sans text-slate-400">Upper vs Lower Freeze Split</div>
            <div className="font-bold">
              <span className="text-emerald-600 dark:text-emerald-400">{stats.up} Upper Lock</span>
              {' · '}
              <span className="text-rose-600 dark:text-rose-400">{stats.dn} Lower Lock</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-slate-400">Band Bracket Distribution</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              20%: {stats.b20} · 10%: {stats.b10} · ≤5%: {stats.b5}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-slate-400">Circuit Turnover &amp; 52W Breakouts</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              ₹{stats.totCr.toFixed(1)} Cr · {stats.nearHi} near 52W Hi
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-slate-400">Top Value Circuit Stock</div>
            <div className="font-bold truncate">
              {stats.topTrn ? (
                <button
                  type="button"
                  onClick={() => onOpenNseStock(stats.topTrn!.symbol)}
                  className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  {stats.topTrn.symbol} (₹{stats.topTrn.turnoverCr.toFixed(1)} Cr)
                </button>
              ) : '—'}
            </div>
          </div>
        </div>
      </section>

      <section className="td-card p-4">
        <div className="overflow-x-auto max-h-[68vh] border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono text-left tabular-nums">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2.5">Symbol</th>
                <th className="py-2 px-2.5">Series</th>
                <th className="py-2 px-2.5 text-right">LTP</th>
                <th className="py-2 px-2.5 text-right">Chg %</th>
                <th className="py-2 px-2.5 text-right">Band</th>
                <th className="py-2 px-2.5 text-right">Day Low / High</th>
                <th className="py-2 px-2.5 text-right">52W Low / High</th>
                <th className="py-2 px-2.5 text-right">Dist 52W Hi</th>
                <th className="py-2 px-2.5 text-right">Volume</th>
                <th className="py-2 px-2.5 text-right">Turnover</th>
              </tr>
            </thead>
            <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
              {shown.length ? (
                shown.map((r) => (
                  <tr
                    key={`${r.symbol}-${r.series}`}
                    onClick={() => onOpenNseStock(r.symbol)}
                    className="hover:bg-blue-50/40 dark:hover:bg-blue-950/30 cursor-pointer"
                  >
                    <td className="py-1.5 px-2.5 font-bold text-blue-600 dark:text-blue-400">{r.symbol}</td>
                    <td className="py-1.5 px-2.5 text-slate-500">{r.series}</td>
                    <td className="py-1.5 px-2.5 text-right font-semibold">{niftyNumber(r.ltp)}</td>
                    <td className={`py-1.5 px-2.5 text-right font-bold ${r.pChange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {r.pChange >= 0 ? '+' : ''}{r.pChange.toFixed(2)}%
                    </td>
                    <td className="py-1.5 px-2.5 text-right">{r.priceBand}%</td>
                    <td className="py-1.5 px-2.5 text-right text-slate-500">
                      {niftyNumber(r.lowPrice)} / {niftyNumber(r.highPrice)}
                    </td>
                    <td className="py-1.5 px-2.5 text-right text-slate-500">
                      {niftyNumber(r.yearLow)} / {niftyNumber(r.yearHigh)}
                    </td>
                    <td className="py-1.5 px-2.5 text-right">-{r.nearWKH.toFixed(1)}%</td>
                    <td className="py-1.5 px-2.5 text-right">{r.volText}</td>
                    <td className="py-1.5 px-2.5 text-right font-semibold">{r.turnoverText}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-400">
                    {loading ? 'Loading price band hitters…' : 'No hitters match your search.'}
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

/* ============================================================================
   3. MOST ACTIVE SECURITIES & ETFS
   ============================================================================ */
interface ActiveRow {
  symbol: string;
  volume: string;
  valueText: string;
  valueCr: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  close: number;
  pctChange: number;
  gapPct: number;
  dayPos: number | null;
  w52Pos: number | null;
  high52: number;
  low52: number;
}

const MostActivePanel: React.FC<{ theme?: string; onOpenNseStock: (s: string) => void }> = ({
  theme,
  onOpenNseStock,
}) => {
  const [maType, setMaType] = useState<'securities' | 'etf'>('securities');
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [errMsg, setErrMsg] = useState('');
  const [search, setSearch] = useState('');
  const cvRef = useRef<HTMLCanvasElement>(null);

  const loadActive = useCallback(async (type = maType) => {
    setLoading(true);
    setErrMsg('');
    try {
      const r = await fetch(
        `${NSE_DATA_BASE}most_active?${new URLSearchParams({ type, sort: 'value' })}`,
        { cache: 'no-store' }
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = parseCSV(await r.text()).filter((x) => String(x.symbol || '').trim());
      setRawRows(rows);
      setLoadedAt(Date.now());
    } catch (e) {
      setRawRows([]);
      setErrMsg(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }, [maType]);

  useEffect(() => {
    loadActive(maType);
  }, [maType, loadActive]);

  const parsed = useMemo<ActiveRow[]>(() => {
    return rawRows.map((r) => {
      const prevClose = nNum(r.prev_close) || 0;
      const open = nNum(r.open) || 0;
      const high = nNum(r.high) || 0;
      const low = nNum(r.low) || 0;
      const close = nNum(r.close) || 0;
      const high52 = nNum(r.high_52w) || 0;
      const low52 = nNum(r.low_52w) || 0;
      const gapPct = prevClose > 0 && open > 0 ? ((open - prevClose) / prevClose) * 100 : 0;
      const dayPos = high > low && close > 0 ? Math.min(100, Math.max(0, ((close - low) / (high - low)) * 100)) : null;
      const w52Pos = high52 > low52 && close > 0 ? Math.min(100, Math.max(0, ((close - low52) / (high52 - low52)) * 100)) : null;
      return {
        symbol: String(r.symbol || '').trim(),
        volume: String(r.volume || '—'),
        valueText: String(r.value || '—'),
        valueCr: parseIndianUnitCr(r.value),
        prevClose,
        open,
        high,
        low,
        close,
        pctChange: nNum(r.pct_change) || 0,
        gapPct,
        dayPos,
        w52Pos,
        high52,
        low52,
      };
    });
  }, [rawRows]);

  const stats = useMemo(() => {
    const totCr = parsed.reduce((s, x) => s + x.valueCr, 0);
    const up = parsed.filter((x) => x.pctChange > 0).length;
    const dn = parsed.filter((x) => x.pctChange < 0).length;
    const topGain = [...parsed].sort((a, b) => b.pctChange - a.pctChange)[0] || null;
    const topLoss = [...parsed].sort((a, b) => a.pctChange - b.pctChange)[0] || null;
    return { total: parsed.length, totCr, up, dn, topGain, topLoss };
  }, [parsed]);

  useEffect(() => {
    const cv = cvRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(300, host.clientWidth || 640);
      const top = parsed.slice(0, 12);
      const H = Math.max(180, top.length * 22 + 24);
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const C = getCssPalette();
      if (!top.length) return;

      const pad = { l: 105, r: 100, t: 10, b: 14 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(40, H - pad.t - pad.b);
      const maxCr = Math.max(1, ...top.map((t) => t.valueCr));
      const rowH = ph / top.length;
      const barH = Math.max(9, rowH * 0.6);

      top.forEach((t, i) => {
        const cy = pad.t + i * rowH + rowH / 2;
        const w = (t.valueCr / maxCr) * pw;
        const col = t.pctChange >= 0 ? C.up : C.down;

        g.fillStyle = C.tx;
        g.font = '600 10.5px "JetBrains Mono", monospace';
        g.textAlign = 'right';
        g.textBaseline = 'middle';
        g.fillText(t.symbol.slice(0, 13), pad.l - 8, cy);

        g.fillStyle = col;
        g.globalAlpha = 0.8;
        g.fillRect(pad.l, cy - barH / 2, w, barH);
        g.globalAlpha = 1;

        g.fillStyle = C.tx;
        g.textAlign = 'left';
        g.fillText(
          `₹${t.valueCr.toFixed(0)} Cr (${t.pctChange >= 0 ? '+' : ''}${t.pctChange.toFixed(1)}%)`,
          pad.l + w + 6,
          cy
        );
      });
    };
    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [parsed, theme]);

  const shown = useMemo(
    () =>
      parsed.filter(
        (r) => !search.trim() || r.symbol.toLowerCase().includes(search.trim().toLowerCase())
      ),
    [parsed, search]
  );

  const activeSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!shown.length) return [];
    return [
      {
        tabName: 'NSE - Most Active',
        description: `Most Active (${maType})`,
        headers: ['Type', 'Symbol', 'PrevClose', 'Open', 'High', 'Low', 'Close', 'ChgPct', 'GapPct', 'Volume', 'ValueCr', '52WHigh', '52WLow'],
        rows: shown.slice(0, 1000).map((r) => [
          maType,
          r.symbol,
          Number(r.prevClose.toFixed(2)),
          Number(r.open.toFixed(2)),
          Number(r.high.toFixed(2)),
          Number(r.low.toFixed(2)),
          Number(r.close.toFixed(2)),
          Number(r.pctChange.toFixed(2)),
          Number(r.gapPct.toFixed(2)),
          r.volume,
          Number(r.valueCr.toFixed(2)),
          Number(r.high52.toFixed(2)),
          Number(r.low52.toFixed(2)),
        ]),
      },
    ];
  }, [shown, maType]);
  usePublishPageSheet('mostActive', activeSheetTables);

  return (
    <div className="space-y-4">
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Most Active by Value ({maType === 'etf' ? 'ETFs' : 'Equities'})
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Top {parsed.length} liquid instruments · Source: MarketAPI2 /api/most_active
              {loadedAt ? ` · Updated ${istStamp(loadedAt)}` : ''}
              {errMsg ? ` · ${errMsg}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              {(['securities', 'etf'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setMaType(t)}
                  className={`px-2.5 py-1 rounded font-mono uppercase cursor-pointer ${
                    maType === t ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter symbol…"
              className={`${ctrlCls} w-40`}
            />
            <button
              type="button"
              onClick={() => loadActive(maType)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
          <div>
            <div className="text-[11px] font-sans text-slate-400">Aggregate Active Value</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              ₹{stats.totCr.toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-slate-400">Top-20 Breadth</div>
            <div className="font-bold">
              <span className="text-emerald-600 dark:text-emerald-400">{stats.up} Advancing</span> ·{' '}
              <span className="text-rose-600 dark:text-rose-400">{stats.dn} Declining</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-slate-400">Strongest Liquid Gainer</div>
            <div className="font-bold truncate">
              {stats.topGain ? (
                <button
                  type="button"
                  onClick={() => onOpenNseStock(stats.topGain!.symbol)}
                  className="text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {stats.topGain.symbol} +{stats.topGain.pctChange.toFixed(2)}%
                </button>
              ) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-slate-400">Sharpest Liquid Decliner</div>
            <div className="font-bold truncate">
              {stats.topLoss ? (
                <button
                  type="button"
                  onClick={() => onOpenNseStock(stats.topLoss!.symbol)}
                  className="text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  {stats.topLoss.symbol} {stats.topLoss.pctChange.toFixed(2)}%
                </button>
              ) : '—'}
            </div>
          </div>
        </div>
      </section>

      <section className="td-card p-4 space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Turnover Concentration (Top 12)
        </h3>
        <div className="w-full overflow-hidden">
          <canvas
            ref={cvRef}
            onClick={(e) => {
              const top = parsed.slice(0, 12);
              if (!top.length) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const y = e.clientY - rect.top - 10;
              const ph = Math.max(40, rect.height - 24);
              const idx = Math.floor((y / ph) * top.length);
              if (top[idx]) onOpenNseStock(top[idx].symbol);
            }}
            className="w-full cursor-pointer"
          />
        </div>
      </section>

      <section className="td-card p-4">
        <div className="overflow-x-auto max-h-[65vh] border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono text-left tabular-nums">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2.5">Symbol</th>
                <th className="py-2 px-2.5 text-right">Value</th>
                <th className="py-2 px-2.5 text-right">Volume</th>
                <th className="py-2 px-2.5 text-right">Close</th>
                <th className="py-2 px-2.5 text-right">Chg %</th>
                <th className="py-2 px-2.5 text-right">Gap %</th>
                <th className="py-2 px-2.5 text-right">Day Pos</th>
                <th className="py-2 px-2.5 text-right">52W Pos</th>
              </tr>
            </thead>
            <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
              {shown.map((r) => (
                <tr
                  key={r.symbol}
                  onClick={() => onOpenNseStock(r.symbol)}
                  className="hover:bg-blue-50/40 dark:hover:bg-blue-950/30 cursor-pointer"
                >
                  <td className="py-1.5 px-2.5 font-bold text-blue-600 dark:text-blue-400">{r.symbol}</td>
                  <td className="py-1.5 px-2.5 text-right font-semibold">{r.valueText}</td>
                  <td className="py-1.5 px-2.5 text-right text-slate-500">{r.volume}</td>
                  <td className="py-1.5 px-2.5 text-right font-semibold">{niftyNumber(r.close)}</td>
                  <td className={`py-1.5 px-2.5 text-right font-bold ${r.pctChange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {r.pctChange >= 0 ? '+' : ''}{r.pctChange.toFixed(2)}%
                  </td>
                  <td className="py-1.5 px-2.5 text-right">{r.gapPct >= 0 ? '+' : ''}{r.gapPct.toFixed(2)}%</td>
                  <td className="py-1.5 px-2.5 text-right">{r.dayPos != null ? `${r.dayPos.toFixed(0)}%` : '—'}</td>
                  <td className="py-1.5 px-2.5 text-right">{r.w52Pos != null ? `${r.w52Pos.toFixed(0)}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

/* ============================================================================
   4. STOCK 52-WEEK RANGE ANALYTICS & MONTHLY CLUSTERING
   ============================================================================ */
interface StockRangeRow {
  symbol: string;
  series: string;
  high52: number;
  highDate: string;
  low52: number;
  lowDate: string;
  spreadPct: number;
  highYm: string;
  lowYm: string;
}

const MON_MAP: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

function parseDMonYToYm(s: string): string {
  const m = /^\d{1,2}-([A-Za-z]{3})-(\d{4})$/.exec(s.trim());
  if (!m) return '';
  const mm = MON_MAP[m[1].toUpperCase()];
  return mm ? `${m[2]}-${String(mm).padStart(2, '0')}` : '';
}

const StockRangePanel: React.FC<{ theme?: string; onOpenNseStock: (s: string) => void }> = ({
  theme,
  onOpenNseStock,
}) => {
  const [dateIso, setDateIso] = useState(() => latestWeekdayIso());
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [errMsg, setErrMsg] = useState('');
  const [seriesFilter, setSeriesFilter] = useState<'ALL' | 'EQ' | 'BE'>('ALL');
  const [scanner, setScanner] = useState<'all' | 'latestHi' | 'latestLo' | 'multibagger'>('all');
  const [search, setSearch] = useState('');
  const cvRef = useRef<HTMLCanvasElement>(null);
  const didInit = useRef(false);

  const loadRange = useCallback(async (iso: string, fallback = false) => {
    setLoading(true);
    setErrMsg('');
    let tryIso = iso;
    const tries = fallback ? 4 : 1;
    let lastErr = '';
    for (let i = 0; i < tries; i++) {
      const path = bhavcopyDatePath(tryIso);
      try {
        const r = await fetch(`${NSE_DATA_BASE}stock_highlow/${encodeURIComponent(path)}`, {
          cache: 'no-store',
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const rows = parseCSV(await r.text()).filter((x) => String(x.SYMBOL || '').trim());
        if (!rows.length) throw new Error('Empty stock range CSV');
        setRawRows(rows);
        setLoadedAt(Date.now());
        if (tryIso !== iso) setDateIso(tryIso);
        setLoading(false);
        return;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : 'Request failed';
        if (fallback && i < tries - 1) tryIso = stepWeekdayIso(tryIso, -1);
      }
    }
    setRawRows([]);
    setErrMsg(lastErr || 'Failed');
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!didInit.current) {
      didInit.current = true;
      loadRange(dateIso, true);
    }
  }, [dateIso, loadRange]);

  const parsed = useMemo<StockRangeRow[]>(() => {
    return rawRows
      .map((r) => {
        const symbol = String(r.SYMBOL || '').trim();
        const series = String(r.SERIES || '').trim().toUpperCase();
        const high52 = nNum(r.Adjusted_52_Week_High);
        const low52 = nNum(r.Adjusted_52_Week_Low);
        if (!symbol || !Number.isFinite(high52) || !Number.isFinite(low52) || low52 <= 0) return null;
        const highDate = String(r['52_Week_High_Date'] || '').trim();
        const lowDate = String(r['52_Week_Low_DT'] || '').trim();
        return {
          symbol,
          series,
          high52,
          highDate,
          low52,
          lowDate,
          spreadPct: ((high52 - low52) / low52) * 100,
          highYm: parseDMonYToYm(highDate),
          lowYm: parseDMonYToYm(lowDate),
        };
      })
      .filter((x): x is StockRangeRow => x !== null);
  }, [rawRows]);

  const seriesFiltered = useMemo(
    () => (seriesFilter === 'ALL' ? parsed : parsed.filter((r) => r.series === seriesFilter)),
    [parsed, seriesFilter]
  );

  const monthStats = useMemo(() => {
    const map = new Map<string, { hi: number; lo: number }>();
    for (const r of seriesFiltered) {
      if (r.highYm) {
        const cur = map.get(r.highYm) || { hi: 0, lo: 0 };
        cur.hi++;
        map.set(r.highYm, cur);
      }
      if (r.lowYm) {
        const cur = map.get(r.lowYm) || { hi: 0, lo: 0 };
        cur.lo++;
        map.set(r.lowYm, cur);
      }
    }
    const timeline = [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-12);
    const activeYm = dateIso.slice(0, 7);
    const activeCur = map.get(activeYm) || { hi: 0, lo: 0 };
    const spreads = [...seriesFiltered].map((x) => x.spreadPct).sort((a, b) => a - b);
    const medSpread = spreads.length ? spreads[Math.floor(spreads.length / 2)] : 0;
    const baggerCount = seriesFiltered.filter((x) => x.spreadPct >= 100).length;
    return { timeline, activeYm, activeCur, medSpread, baggerCount };
  }, [seriesFiltered, dateIso]);

  useEffect(() => {
    const cv = cvRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(280, host.clientWidth || 640);
      const H = 190;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const C = getCssPalette();
      const tl = monthStats.timeline;
      if (!tl.length) return;

      const pad = { l: 42, r: 12, t: 20, b: 26 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(50, H - pad.t - pad.b);
      const maxVal = Math.max(1, ...tl.flatMap(([, v]) => [v.hi, v.lo]));

      g.strokeStyle = C.line;
      g.beginPath();
      g.moveTo(pad.l, pad.t + ph);
      g.lineTo(pad.l + pw, pad.t + ph);
      g.stroke();

      const slotW = pw / tl.length;
      const barW = Math.max(5, slotW * 0.34);
      tl.forEach(([ym, v], i) => {
        const cx = pad.l + i * slotW + slotW / 2;
        const h1 = (v.hi / maxVal) * (ph - 4);
        const h2 = (v.lo / maxVal) * (ph - 4);
        g.fillStyle = C.up;
        g.fillRect(cx - barW - 1, pad.t + ph - h1, barW, h1);
        g.fillStyle = C.down;
        g.fillRect(cx + 1, pad.t + ph - h2, barW, h2);

        g.fillStyle = C.mute;
        g.font = '9.5px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'top';
        g.fillText(ym.slice(2), cx, pad.t + ph + 6);
      });

      g.font = '600 10px "JetBrains Mono", monospace';
      g.textBaseline = 'top';
      g.textAlign = 'left';
      g.fillStyle = C.up;
      g.fillText('■ 52W Highs Made in Month', pad.l + 4, 4);
      g.fillStyle = C.down;
      g.fillText('■ 52W Lows Made in Month', pad.l + 195, 4);
    };
    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [monthStats, theme]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return seriesFiltered
      .filter((r) => {
        if (q && !r.symbol.toLowerCase().includes(q)) return false;
        if (scanner === 'latestHi') return r.highYm === monthStats.activeYm;
        if (scanner === 'latestLo') return r.lowYm === monthStats.activeYm;
        if (scanner === 'multibagger') return r.spreadPct >= 100;
        return true;
      })
      .sort((a, b) => b.spreadPct - a.spreadPct);
  }, [seriesFiltered, search, scanner, monthStats.activeYm]);

  const rangeSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!shown.length) return [];
    return [
      {
        tabName: 'NSE - 52W Stock Range',
        description: `NSE 52W High/Low (${dateIso})`,
        headers: ['Symbol', 'Series', 'High52W', 'HighDate', 'Low52W', 'LowDate', 'SpreadPct'],
        rows: shown.slice(0, 2000).map((r) => [
          r.symbol,
          r.series,
          Number(r.high52.toFixed(2)),
          r.highDate,
          Number(r.low52.toFixed(2)),
          r.lowDate,
          Number(r.spreadPct.toFixed(2)),
        ]),
      },
    ];
  }, [shown, dateIso]);
  usePublishPageSheet('stockRange', rangeSheetTables);

  return (
    <div className="space-y-4">
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              NSE Stock 52-Week High/Low Clustering
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {seriesFiltered.length.toLocaleString('en-IN')} securities · Source: MarketAPI2 /api/stock_highlow
              {loadedAt ? ` · Updated ${istStamp(loadedAt)}` : ''}
              {errMsg ? ` · ${errMsg}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="date"
              value={dateIso}
              onChange={(e) => setDateIso(e.target.value)}
              className={`${ctrlCls} font-mono`}
            />
            <button
              type="button"
              onClick={() => loadRange(dateIso, false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Load</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
          <div>
            <div className="text-[11px] font-sans text-slate-400">Current Month Peaks vs Troughs</div>
            <div className="font-bold">
              <span className="text-emerald-600 dark:text-emerald-400">{monthStats.activeCur.hi} Highs</span>
              {' · '}
              <span className="text-rose-600 dark:text-rose-400">{monthStats.activeCur.lo} Lows</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-slate-400">Median 52W Amplitude</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              +{monthStats.medSpread.toFixed(1)}% (Low → High)
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-slate-400">100%+ Spread Stocks</div>
            <div className="font-bold text-blue-600 dark:text-blue-400">
              {monthStats.baggerCount.toLocaleString('en-IN')} securities ≥2x
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-slate-400">Universe Parsed</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              {seriesFiltered.length.toLocaleString('en-IN')} instruments
            </div>
          </div>
        </div>
      </section>

      <section className="td-card p-4 space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          12-Month Clustering of 52-Week Highs vs Lows
        </h3>
        <div className="w-full h-[190px]">
          <canvas ref={cvRef} className="w-full h-full" />
        </div>
      </section>

      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]">
            {(
              [
                ['all', 'All'],
                ['latestHi', `${monthStats.activeYm} Highs`],
                ['latestLo', `${monthStats.activeYm} Lows`],
                ['multibagger', 'Spread ≥100%'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setScanner(id)}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                  scanner === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              {(['ALL', 'EQ', 'BE'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSeriesFilter(s)}
                  className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                    seriesFilter === s ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search symbol…"
              className={`${ctrlCls} w-40`}
            />
          </div>
        </div>

        <div className="overflow-x-auto max-h-[62vh] border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono text-left tabular-nums">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2.5">Symbol</th>
                <th className="py-2 px-2.5">Series</th>
                <th className="py-2 px-2.5 text-right">52W High</th>
                <th className="py-2 px-2.5">High Date</th>
                <th className="py-2 px-2.5 text-right">52W Low</th>
                <th className="py-2 px-2.5">Low Date</th>
                <th className="py-2 px-2.5 text-right">52W Spread</th>
              </tr>
            </thead>
            <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
              {shown.slice(0, 300).map((r) => (
                <tr
                  key={`${r.symbol}-${r.series}`}
                  onClick={() => onOpenNseStock(r.symbol)}
                  className="hover:bg-blue-50/40 dark:hover:bg-blue-950/30 cursor-pointer"
                >
                  <td className="py-1.5 px-2.5 font-bold text-blue-600 dark:text-blue-400">{r.symbol}</td>
                  <td className="py-1.5 px-2.5 text-slate-500">{r.series}</td>
                  <td className="py-1.5 px-2.5 text-right text-emerald-600 dark:text-emerald-400 font-semibold">
                    {niftyNumber(r.high52)}
                  </td>
                  <td className="py-1.5 px-2.5 text-slate-500">{r.highDate}</td>
                  <td className="py-1.5 px-2.5 text-right text-rose-600 dark:text-rose-400 font-semibold">
                    {niftyNumber(r.low52)}
                  </td>
                  <td className="py-1.5 px-2.5 text-slate-500">{r.lowDate}</td>
                  <td className="py-1.5 px-2.5 text-right font-semibold">+{r.spreadPct.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

export const NseVolatilityAndBands: React.FC<NseVolatilityAndBandsProps> = ({
  mode,
  theme,
  onOpenNseStock,
}) => {
  if (mode === 'volatility') return <VolatilityPanel theme={theme} onOpenNseStock={onOpenNseStock} />;
  if (mode === 'priceBands') return <PriceBandsPanel onOpenNseStock={onOpenNseStock} />;
  if (mode === 'mostActive') return <MostActivePanel theme={theme} onOpenNseStock={onOpenNseStock} />;
  return <StockRangePanel theme={theme} onOpenNseStock={onOpenNseStock} />;
};
