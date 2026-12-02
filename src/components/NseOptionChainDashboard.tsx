import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, ChevronLeft, ChevronRight } from 'lucide-react';
import { PageSheetTable } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { NSE_DATA_BASE } from '../services/marketApi';
import { bhavcopyDatePath, istStamp, localISODate, nextTuesdayDate, parseCSV } from '../utils/format';

interface NseOptionChainDashboardProps {
  theme?: string;
}

interface ChainRow {
  strike: number;
  ceOi: number;
  ceChgOi: number;
  ceVol: number;
  ceIv: number;
  ceLtp: number;
  ceNetChg: number;
  ceBid: number;
  ceAsk: number;
  peBid: number;
  peAsk: number;
  peNetChg: number;
  peLtp: number;
  peIv: number;
  peVol: number;
  peChgOi: number;
  peOi: number;
}

function nNum(v: unknown): number {
  if (v == null || v === '' || v === '-') return 0;
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

function fmtInt(n: number): string {
  if (!Number.isFinite(n) || n === 0) return '—';
  return Math.round(n).toLocaleString('en-IN');
}

function fmtDec(n: number, dp = 2): string {
  if (!Number.isFinite(n) || n === 0) return '—';
  return n.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

function fmtSigned(n: number): string {
  if (!Number.isFinite(n) || n === 0) return '—';
  return `${n > 0 ? '+' : ''}${Math.round(n).toLocaleString('en-IN')}`;
}

function shiftIsoDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return localISODate(new Date(y, m - 1, d + delta));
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

export const NseOptionChainDashboard: React.FC<NseOptionChainDashboardProps> = ({ theme }) => {
  const [symbol, setSymbol] = useState<'NIFTY' | 'BANKNIFTY' | 'FINNIFTY'>('NIFTY');
  const [expiry, setExpiry] = useState<string>(() => nextTuesdayDate());
  const [search, setSearch] = useState('');
  const [nearAtmOnly, setNearAtmOnly] = useState(true);
  const [chartMetric, setChartMetric] = useState<'oi' | 'chgOi' | 'vol'>('oi');
  const [rows, setRows] = useState<ChainRow[]>([]);
  const [emptyState, setEmptyState] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [usedExpiry, setUsedExpiry] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const oiCanvasRef = useRef<HTMLCanvasElement>(null);

  const loadChain = useCallback(async (sym = symbol, expIso = expiry) => {
    const expDmy = bhavcopyDatePath(expIso);
    if (!expDmy) {
      setErrMsg('Choose a valid expiry date.');
      return;
    }
    setLoading(true);
    setErrMsg('');
    setEmptyState(false);
    setUsedExpiry(expDmy);
    try {
      const url = `${NSE_DATA_BASE}index_chain/${encodeURIComponent(sym)}?${new URLSearchParams({
        expiry: expDmy,
      })}`;
      const r = await fetch(url, { cache: 'no-store' });
      if (r.status === 204) {
        setRows([]);
        setEmptyState(true);
        setLoadedAt(Date.now());
      } else {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const raw = parseCSV(await r.text());
        const parsed: ChainRow[] = raw
          .map((x) => ({
            strike: nNum(x['Strike Price']),
            ceOi: nNum(x['Open Interest CE']),
            ceChgOi: nNum(x['Change in Open Interest CE']),
            ceVol: nNum(x['Traded Volume CE']),
            ceIv: nNum(x['Implied Volatility CE']),
            ceLtp: nNum(x['Last Traded Price CE']),
            ceNetChg: nNum(x['Net Change CE']),
            ceBid: nNum(x['Bid Price CE']),
            ceAsk: nNum(x['Ask Price CE']),
            peBid: nNum(x['Bid Price PE']),
            peAsk: nNum(x['Ask Price PE']),
            peNetChg: nNum(x['Net Change PE']),
            peLtp: nNum(x['Last Traded Price PE']),
            peIv: nNum(x['Implied Volatility PE']),
            peVol: nNum(x['Traded Volume PE']),
            peChgOi: nNum(x['Change in Open Interest PE']),
            peOi: nNum(x['Open Interest PE']),
          }))
          .filter((x) => x.strike > 0)
          .sort((a, b) => a.strike - b.strike);
        if (!parsed.length) {
          setRows([]);
          setEmptyState(true);
        } else {
          setRows(parsed);
        }
        setLoadedAt(Date.now());
      }
    } catch (e) {
      setRows([]);
      setErrMsg(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }, [symbol, expiry]);

  useEffect(() => {
    loadChain(symbol, expiry);
  }, [symbol, expiry, loadChain]);

  // Extracted Derivatives Analytics
  const analytics = useMemo(() => {
    if (!rows.length) return null;
    let totalCeOi = 0;
    let totalPeOi = 0;
    let totalCeChg = 0;
    let totalPeChg = 0;
    let totalCeVol = 0;
    let totalPeVol = 0;
    let maxCeRow = rows[0];
    let maxPeRow = rows[0];
    let atmRow: ChainRow | null = null;
    let bestParityGap = Infinity;

    for (const r of rows) {
      totalCeOi += r.ceOi;
      totalPeOi += r.peOi;
      totalCeChg += r.ceChgOi;
      totalPeChg += r.peChgOi;
      totalCeVol += r.ceVol;
      totalPeVol += r.peVol;
      if (r.ceOi > maxCeRow.ceOi) maxCeRow = r;
      if (r.peOi > maxPeRow.peOi) maxPeRow = r;

      if (r.ceLtp > 0 && r.peLtp > 0) {
        const gap = Math.abs(r.ceLtp - r.peLtp);
        if (gap < bestParityGap) {
          bestParityGap = gap;
          atmRow = r;
        }
      }
    }

    const activeFallbackIdx = Math.floor(rows.length / 2);
    const atmStrike = atmRow ? atmRow.strike : rows[activeFallbackIdx]?.strike || 0;
    const synthSpot = atmRow ? atmRow.strike + atmRow.ceLtp - atmRow.peLtp : atmStrike;

    // Calculate Max Pain Strike across active strikes near spot
    let maxPainStrike = atmStrike;
    let minPainVal = Infinity;
    const painCandidates = rows.filter(
      (r) => Math.abs(r.strike - synthSpot) <= Math.max(2500, synthSpot * 0.15)
    );
    const evalList = painCandidates.length ? painCandidates : rows;
    for (const cand of evalList) {
      let pain = 0;
      const settle = cand.strike;
      for (const r of evalList) {
        if (settle > r.strike) pain += (settle - r.strike) * r.ceOi;
        if (settle < r.strike) pain += (r.strike - settle) * r.peOi;
      }
      if (pain < minPainVal) {
        minPainVal = pain;
        maxPainStrike = settle;
      }
    }

    const pcrOi = totalCeOi > 0 ? totalPeOi / totalCeOi : 0;
    const pcrVol = totalCeVol > 0 ? totalPeVol / totalCeVol : 0;
    const atmStraddle = atmRow ? atmRow.ceLtp + atmRow.peLtp : 0;
    const atmIvCe = atmRow?.ceIv || 0;
    const atmIvPe = atmRow?.peIv || 0;

    return {
      totalCeOi,
      totalPeOi,
      totalCeChg,
      totalPeChg,
      totalCeVol,
      totalPeVol,
      pcrOi,
      pcrVol,
      maxCeStrike: maxCeRow.strike,
      maxCeOi: maxCeRow.ceOi,
      maxPeStrike: maxPeRow.strike,
      maxPeOi: maxPeRow.peOi,
      atmStrike,
      synthSpot,
      maxPainStrike,
      atmStraddle,
      atmIvCe,
      atmIvPe,
    };
  }, [rows]);

  // Visible strikes window around ATM
  const chartRows = useMemo(() => {
    if (!rows.length || !analytics) return [];
    const atmIdx = rows.findIndex((r) => r.strike >= analytics.atmStrike);
    const mid = atmIdx >= 0 ? atmIdx : Math.floor(rows.length / 2);
    const start = Math.max(0, mid - 14);
    const end = Math.min(rows.length, mid + 15);
    return rows.slice(start, end);
  }, [rows, analytics]);

  const tableRows = useMemo(() => {
    const q = search.trim();
    if (q) return rows.filter((r) => String(r.strike).includes(q));
    if (nearAtmOnly && analytics) {
      const atmIdx = rows.findIndex((r) => r.strike >= analytics.atmStrike);
      const mid = atmIdx >= 0 ? atmIdx : Math.floor(rows.length / 2);
      return rows.slice(Math.max(0, mid - 16), Math.min(rows.length, mid + 17));
    }
    return rows;
  }, [rows, search, nearAtmOnly, analytics]);

  const nseChainSheetTables = useMemo<PageSheetTable[]>(() => {
    return [
      {
        tabName: 'NSE - Option Chain',
        description: `${symbol} option chain (expiry ${usedExpiry || expiry})`,
        headers: [
          'Symbol',
          'Expiry',
          'Strike',
          'CE_OI',
          'CE_ChgOI',
          'CE_Vol',
          'CE_IV',
          'CE_LTP',
          'PE_LTP',
          'PE_IV',
          'PE_Vol',
          'PE_ChgOI',
          'PE_OI',
        ],
        rows: tableRows.map((r) => [
          symbol,
          usedExpiry || expiry,
          r.strike,
          r.ceOi,
          r.ceChgOi,
          r.ceVol,
          r.ceIv,
          r.ceLtp,
          r.peLtp,
          r.peIv,
          r.peVol,
          r.peChgOi,
          r.peOi,
        ]),
      },
    ];
  }, [tableRows, symbol, usedExpiry, expiry]);

  usePublishPageSheet('indexChain', nseChainSheetTables);

  // Render Strike-by-Strike OI / ΔOI / Volume Canvas Chart
  useEffect(() => {
    const cv = oiCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(300, host.clientWidth || 640);
      const H = 230;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const C = getCssPalette();
      if (!chartRows.length || !analytics) {
        g.fillStyle = C.mute;
        g.font = '11px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(loading ? 'Loading NSE Option Chain…' : 'No strike distribution loaded', W / 2, H / 2);
        return;
      }

      const pad = { l: 50, r: 16, t: 22, b: 30 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(60, H - pad.t - pad.b);

      const getVals = (r: ChainRow): [number, number] => {
        if (chartMetric === 'chgOi') return [r.ceChgOi, r.peChgOi];
        if (chartMetric === 'vol') return [r.ceVol, r.peVol];
        return [r.ceOi, r.peOi];
      };

      const pairs = chartRows.map(getVals);
      const maxVal = Math.max(1, ...pairs.flatMap(([a, b]) => [Math.abs(a), Math.abs(b)]));
      const hasNeg = chartMetric === 'chgOi' && pairs.some(([a, b]) => a < 0 || b < 0);
      const zeroY = hasNeg ? pad.t + ph * 0.65 : pad.t + ph;
      const posH = zeroY - pad.t;
      const negH = pad.t + ph - zeroY;

      // Grid lines
      g.strokeStyle = C.line;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(pad.l, zeroY);
      g.lineTo(pad.l + pw, zeroY);
      g.moveTo(pad.l, pad.t + posH * 0.5);
      g.lineTo(pad.l + pw, pad.t + posH * 0.5);
      g.stroke();

      g.fillStyle = C.mute;
      g.font = '9.5px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      const fmtAxis = (v: number) =>
        v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(Math.round(v));
      g.fillText(fmtAxis(maxVal), pad.l - 5, pad.t + 5);
      g.fillText(fmtAxis(maxVal / 2), pad.l - 5, pad.t + posH * 0.5);
      g.fillText('0', pad.l - 5, zeroY);

      const slotW = pw / chartRows.length;
      const barW = Math.max(3, Math.min(11, slotW * 0.36));

      chartRows.forEach((r, idx) => {
        const cx = pad.l + idx * slotW + slotW / 2;
        const [ce, pe] = getVals(r);

        // Highlight ATM strike column
        if (r.strike === analytics.atmStrike) {
          g.fillStyle = C.grid;
          g.fillRect(cx - slotW / 2, pad.t, slotW, ph);
          g.strokeStyle = C.acc2;
          g.setLineDash([3, 3]);
          g.beginPath();
          g.moveTo(cx, pad.t);
          g.lineTo(cx, pad.t + ph);
          g.stroke();
          g.setLineDash([]);
        }

        // CE Bar (Crimson/Red = Call Resistance Wall)
        const hCe = (Math.abs(ce) / maxVal) * (ce >= 0 ? posH - 4 : Math.max(10, negH));
        g.fillStyle = C.down;
        g.globalAlpha = 0.85;
        if (ce >= 0) g.fillRect(cx - barW - 1, zeroY - hCe, barW, hCe);
        else g.fillRect(cx - barW - 1, zeroY, barW, hCe);

        // PE Bar (Emerald/Green = Put Support Wall)
        const hPe = (Math.abs(pe) / maxVal) * (pe >= 0 ? posH - 4 : Math.max(10, negH));
        g.fillStyle = C.up;
        if (pe >= 0) g.fillRect(cx + 1, zeroY - hPe, barW, hPe);
        else g.fillRect(cx + 1, zeroY, barW, hPe);
        g.globalAlpha = 1;

        // X Strike labels (every 2nd or 3rd strike to prevent collision)
        const step = chartRows.length > 20 ? 3 : 2;
        if (idx % step === 0 || r.strike === analytics.atmStrike) {
          g.fillStyle = r.strike === analytics.atmStrike ? C.acc2 : C.mute;
          g.font = `${r.strike === analytics.atmStrike ? '700' : '500'} 9.5px "JetBrains Mono", monospace`;
          g.textAlign = 'center';
          g.textBaseline = 'top';
          g.fillText(String(r.strike), cx, pad.t + ph + 6);
        }
      });

      // Top Legend
      g.font = '600 10px "JetBrains Mono", monospace';
      g.textBaseline = 'top';
      g.textAlign = 'left';
      g.fillStyle = C.down;
      g.fillText('■ Calls (Resistance)', pad.l + 4, 4);
      g.fillStyle = C.up;
      g.fillText('■ Puts (Support)', pad.l + 145, 4);
      g.fillStyle = C.acc2;
      g.fillText(`ATM ${analytics.atmStrike} · MaxPain ${analytics.maxPainStrike}`, pad.l + 275, 4);
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [chartRows, analytics, chartMetric, loading, theme]);

  return (
    <div className="space-y-4">
      {/* 1. CONTROLS & DERIVATIVES ANALYTICS SUMMARY */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              NSE Index Option Chain &amp; OI Structure
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {symbol} · Expiry {usedExpiry || bhavcopyDatePath(expiry)} · {rows.length} strikes
              {loadedAt ? ` · Updated ${istStamp(loadedAt)}` : ''}
              {errMsg ? ` · ${errMsg}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              {(['NIFTY', 'BANKNIFTY', 'FINNIFTY'] as const).map((idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSymbol(idx)}
                  className={`px-2.5 py-1 rounded font-mono whitespace-nowrap cursor-pointer ${
                    symbol === idx
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {idx}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <button
                type="button"
                title="Previous week (-7 days)"
                onClick={() => setExpiry((e) => shiftIsoDays(e, -7))}
                className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <input
                type="date"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') loadChain(symbol, expiry);
                }}
                className="px-2 py-1 text-xs font-mono bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
              />
              <button
                type="button"
                title="Next week (+7 days)"
                onClick={() => setExpiry((e) => shiftIsoDays(e, 7))}
                className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => loadChain(symbol, expiry)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Loading…' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {analytics && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
            <div className="space-y-0.5">
              <div className="text-[11px] font-sans text-slate-400">Put-Call Ratio &amp; Sentiment</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                OI PCR{' '}
                <span
                  className={
                    analytics.pcrOi >= 1.05
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : analytics.pcrOi <= 0.75
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }
                >
                  {analytics.pcrOi.toFixed(2)}
                </span>{' '}
                · Vol PCR {analytics.pcrVol.toFixed(2)}
              </div>
              <div className="text-[10.5px] text-slate-500">
                CE OI {fmtInt(analytics.totalCeOi)} vs PE OI {fmtInt(analytics.totalPeOi)}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] font-sans text-slate-400">Synthetic Spot · ATM Straddle</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                Spot ~{analytics.synthSpot.toFixed(0)} · ATM {analytics.atmStrike}
              </div>
              <div className="text-[10.5px] text-slate-500">
                Straddle ₹{analytics.atmStraddle.toFixed(1)} · IV {analytics.atmIvCe.toFixed(1)}% /{' '}
                {analytics.atmIvPe.toFixed(1)}%
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] font-sans text-slate-400">OI Walls &amp; Max Pain Anchor</div>
              <div className="font-bold">
                <span className="text-emerald-600 dark:text-emerald-400">
                  Sup {analytics.maxPeStrike}
                </span>
                {' · '}
                <span className="text-rose-600 dark:text-rose-400">Res {analytics.maxCeStrike}</span>
              </div>
              <div className="text-[10.5px] text-slate-500">
                Max Pain Strike: <strong className="text-blue-600 dark:text-blue-400">{analytics.maxPainStrike}</strong>
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] font-sans text-slate-400">Net Session OI Buildup</div>
              <div className="font-bold">
                <span className={analytics.totalCeChg >= 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}>
                  CE Δ {fmtSigned(analytics.totalCeChg)}
                </span>
              </div>
              <div className="text-[10.5px] font-bold">
                <span className={analytics.totalPeChg >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                  PE Δ {fmtSigned(analytics.totalPeChg)}
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 2. STRIKE-BY-STRIKE OI WALL CHART */}
      <section className="td-card p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Strike-by-Strike Call vs Put {chartMetric === 'oi' ? 'Open Interest' : chartMetric === 'chgOi' ? 'Change in OI' : 'Volume'} Wall (ATM ± 14)
            </h3>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
            {(
              [
                ['oi', 'Total OI'],
                ['chgOi', 'Δ OI'],
                ['vol', 'Volume'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setChartMetric(m)}
                className={`px-2.5 py-0.5 rounded font-mono cursor-pointer ${
                  chartMetric === m ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="w-full h-[230px]">
          <canvas ref={oiCanvasRef} className="w-full h-full" />
        </div>
      </section>

      {/* 3. ENHANCED OPTION CHAIN MATRIX WITH MAX OI HIGHLIGHTS */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setNearAtmOnly(true)}
                className={`px-2.5 py-1 rounded font-mono cursor-pointer ${
                  nearAtmOnly ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Near ATM (±16)
              </button>
              <button
                type="button"
                onClick={() => setNearAtmOnly(false)}
                className={`px-2.5 py-1 rounded font-mono cursor-pointer ${
                  !nearAtmOnly ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All Strikes ({rows.length})
              </button>
            </div>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter strike…"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 w-32 font-mono focus:outline-none focus:border-blue-500"
            />
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            Highlighted rows = Max Call OI / Max Put OI / ATM Strike
          </span>
        </div>

        <div className="overflow-x-auto max-h-[68vh] border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono text-right tabular-nums">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 z-10">
              <tr>
                <th colSpan={7} className="py-1.5 px-2 text-center border-r border-slate-200 dark:border-slate-800 text-rose-600 dark:text-rose-400">
                  CALLS (CE · Resistance)
                </th>
                <th rowSpan={2} className="py-1.5 px-2.5 text-center bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100">
                  Strike
                </th>
                <th colSpan={7} className="py-1.5 px-2 text-center border-l border-slate-200 dark:border-slate-800 text-emerald-600 dark:text-emerald-400">
                  PUTS (PE · Support)
                </th>
              </tr>
              <tr>
                <th className="py-1 px-2">OI</th>
                <th className="py-1 px-2">Δ OI</th>
                <th className="py-1 px-2">Vol</th>
                <th className="py-1 px-2">IV%</th>
                <th className="py-1 px-2">LTP</th>
                <th className="py-1 px-2">Chg</th>
                <th className="py-1 px-2 border-r border-slate-200 dark:border-slate-800">Bid/Ask</th>
                <th className="py-1 px-2 border-l border-slate-200 dark:border-slate-800">Bid/Ask</th>
                <th className="py-1 px-2">Chg</th>
                <th className="py-1 px-2">LTP</th>
                <th className="py-1 px-2">IV%</th>
                <th className="py-1 px-2">Vol</th>
                <th className="py-1 px-2">Δ OI</th>
                <th className="py-1 px-2">OI</th>
              </tr>
            </thead>
            <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
              {tableRows.length ? (
                tableRows.map((r) => {
                  const isAtm = analytics && r.strike === analytics.atmStrike;
                  const isMaxCe = analytics && r.strike === analytics.maxCeStrike && analytics.maxCeOi > 0;
                  const isMaxPe = analytics && r.strike === analytics.maxPeStrike && analytics.maxPeOi > 0;
                  const ceOiBar = analytics && analytics.maxCeOi > 0 ? Math.min(100, (r.ceOi / analytics.maxCeOi) * 100) : 0;
                  const peOiBar = analytics && analytics.maxPeOi > 0 ? Math.min(100, (r.peOi / analytics.maxPeOi) * 100) : 0;

                  const ceRowBg = isMaxCe ? 'bg-rose-50/70 dark:bg-rose-950/30 font-semibold' : r.strike < (analytics?.synthSpot || 0) ? 'bg-slate-50/40 dark:bg-slate-900/30' : '';
                  const peRowBg = isMaxPe ? 'bg-emerald-50/70 dark:bg-emerald-950/30 font-semibold' : r.strike > (analytics?.synthSpot || 0) ? 'bg-slate-50/40 dark:bg-slate-900/30' : '';

                  return (
                    <tr
                      key={r.strike}
                      className={`hover:bg-blue-50/30 dark:hover:bg-blue-950/20 ${
                        isAtm ? 'ring-1 ring-inset ring-blue-500/60 bg-blue-50/30 dark:bg-blue-950/20' : ''
                      }`}
                    >
                      <td className={`py-1.5 px-2 relative ${ceRowBg}`}>
                        <span
                          style={{ width: `${ceOiBar}%` }}
                          className="absolute inset-y-0 right-0 bg-rose-500/15 pointer-events-none"
                        />
                        <span className="relative">{fmtInt(r.ceOi)}</span>
                      </td>
                      <td className={`py-1.5 px-2 ${ceRowBg} ${r.ceChgOi > 0 ? 'text-rose-600 dark:text-rose-400' : r.ceChgOi < 0 ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>
                        {fmtSigned(r.ceChgOi)}
                      </td>
                      <td className={`py-1.5 px-2 ${ceRowBg}`}>{fmtInt(r.ceVol)}</td>
                      <td className={`py-1.5 px-2 text-slate-500 ${ceRowBg}`}>{fmtDec(r.ceIv, 1)}</td>
                      <td className={`py-1.5 px-2 font-semibold ${ceRowBg}`}>{fmtDec(r.ceLtp)}</td>
                      <td className={`py-1.5 px-2 ${ceRowBg} ${r.ceNetChg > 0 ? 'text-emerald-600 dark:text-emerald-400' : r.ceNetChg < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                        {fmtDec(r.ceNetChg)}
                      </td>
                      <td className={`py-1.5 px-2 text-slate-400 border-r border-slate-200 dark:border-slate-800 ${ceRowBg}`}>
                        {r.ceBid > 0 || r.ceAsk > 0 ? `${r.ceBid.toFixed(1)} / ${r.ceAsk.toFixed(1)}` : '—'}
                      </td>

                      <td className={`py-1.5 px-2.5 text-center font-bold ${isAtm ? 'bg-blue-600 text-white' : 'bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100'}`}>
                        {r.strike}
                      </td>

                      <td className={`py-1.5 px-2 text-slate-400 border-l border-slate-200 dark:border-slate-800 ${peRowBg}`}>
                        {r.peBid > 0 || r.peAsk > 0 ? `${r.peBid.toFixed(1)} / ${r.peAsk.toFixed(1)}` : '—'}
                      </td>
                      <td className={`py-1.5 px-2 ${peRowBg} ${r.peNetChg > 0 ? 'text-emerald-600 dark:text-emerald-400' : r.peNetChg < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                        {fmtDec(r.peNetChg)}
                      </td>
                      <td className={`py-1.5 px-2 font-semibold ${peRowBg}`}>{fmtDec(r.peLtp)}</td>
                      <td className={`py-1.5 px-2 text-slate-500 ${peRowBg}`}>{fmtDec(r.peIv, 1)}</td>
                      <td className={`py-1.5 px-2 ${peRowBg}`}>{fmtInt(r.peVol)}</td>
                      <td className={`py-1.5 px-2 ${peRowBg} ${r.peChgOi > 0 ? 'text-emerald-600 dark:text-emerald-400' : r.peChgOi < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                        {fmtSigned(r.peChgOi)}
                      </td>
                      <td className={`py-1.5 px-2 relative ${peRowBg}`}>
                        <span
                          style={{ width: `${peOiBar}%` }}
                          className="absolute inset-y-0 left-0 bg-emerald-500/15 pointer-events-none"
                        />
                        <span className="relative">{fmtInt(r.peOi)}</span>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={15} className="py-10 text-center text-slate-400">
                    {loading
                      ? 'Loading option chain…'
                      : emptyState
                        ? 'No option chain data for this expiry date. Try stepping -7 or +7 days.'
                        : 'Select index and expiry to inspect option chain.'}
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
