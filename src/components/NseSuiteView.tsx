import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, ExternalLink, ChevronLeft, ChevronRight } from 'lucide-react';
import { Candle, NseRangeConfig, PageSheetTable, ViewId } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { lazyWithRetry } from '../utils/lazyWithRetry';

const NseIndicesDashboard = lazyWithRetry(() =>
  import('./NseIndicesDashboard').then((m) => ({ default: m.NseIndicesDashboard }))
);
const NseBhavcopyDashboard = lazyWithRetry(() =>
  import('./NseBhavcopyDashboard').then((m) => ({ default: m.NseBhavcopyDashboard }))
);
const NseOptionChainDashboard = lazyWithRetry(() =>
  import('./NseOptionChainDashboard').then((m) => ({ default: m.NseOptionChainDashboard }))
);
const NseVolatilityAndBands = lazyWithRetry(() =>
  import('./NseVolatilityAndBands').then((m) => ({ default: m.NseVolatilityAndBands }))
);
const NseHistPanel = lazyWithRetry(() =>
  import('./StocksSuiteView').then((m) => ({ default: m.NseHistPanel }))
);
import {
  NSE_DATA_BASE,
  YF_API,
  fetchNseCirculars,
} from '../services/marketApi';
import {
  bhavcopyDatePath,
  istStamp,
  localISODate,
  niftyNumber,
  parseCSV,
} from '../utils/format';

interface NseSuiteViewProps {
  page: ViewId;
  theme?: string;
  onOpenNseStock: (sym: string) => void;
  onCacheConstituents: (items: { sym: string; name: string }[]) => void;
  onNavigate?: (view: ViewId) => void;
  sym?: string;
  nseRange?: NseRangeConfig;
  nseRows?: Candle[];
  nseExtra?: string[];
  nseErr?: string;
}

const CONS_INDICES = [
  'NIFTY 50',
  'NIFTY NEXT 50',
  'NIFTY BANK',
  'NIFTY FIN SERVICE',
  'NIFTY IT',
  'NIFTY AUTO',
  'NIFTY PHARMA',
  'NIFTY METAL',
  'NIFTY FMCG',
  'NIFTY PSU BANK',
  'NIFTY REALTY',
  'NIFTY MIDCAP 50',
];
const INDEX_HIST_PRESETS = [
  'NIFTY 50',
  'NIFTY BANK',
  'NIFTY IT',
  'NIFTY FIN SERVICE',
  'NIFTY MIDCAP 100',
];
const CIRC_DEPTS = [
  { code: '', label: 'All Depts' },
  { code: 'CMTR', label: 'CMTR (Equities)' },
  { code: 'FAOP', label: 'FAOP (F&O)' },
  { code: 'CD', label: 'CD (Currency)' },
  { code: 'SURV', label: 'SURV (Surveillance)' },
  { code: 'CML', label: 'CML (Listing)' },
];
const CONS_HIDE = /chart.*path|identifier|^meta|image|logo|url|^id$|^_/i;

function displayCell(v: unknown): string {
  return v == null || String(v).trim() === '' || String(v).trim() === '-' ? '—' : String(v).trim();
}

function displayPercent(v: unknown): string {
  const x = displayCell(v);
  return x === '—' ? '—' : `${x}%`;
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

function classifyEventPurpose(purpose: string): 'Results' | 'Dividend' | 'Fund Raising' | 'AGM / EGM' | 'Other' {
  const p = purpose.toLowerCase();
  if (/result|financial/.test(p)) return 'Results';
  if (/dividend/.test(p)) return 'Dividend';
  if (/fund\s*raising|rights|qip|preferential|debenture|ncd|bond/.test(p)) return 'Fund Raising';
  if (/agm|egm|general\s*meeting|postal\s*ballot|bonus|split/.test(p)) return 'AGM / EGM';
  return 'Other';
}

function getCircularStart(preset: string, customFrom: string): string {
  const now = new Date();
  if (preset === 'month') return localISODate(new Date(now.getFullYear(), now.getMonth(), 1));
  if (preset === 'quarter') return localISODate(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1));
  if (preset === 'year') return localISODate(new Date(now.getFullYear(), 0, 1));
  return customFrom;
}

const ctrlCls =
  'px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500';
const btnCls =
  'inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 transition-colors cursor-pointer disabled:opacity-50';
const primaryBtnCls =
  'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50';

export const NseSuiteView: React.FC<NseSuiteViewProps> = ({
  page,
  theme,
  onOpenNseStock,
  onCacheConstituents,
  onNavigate,
  sym,
  nseRange,
  nseRows,
  nseExtra,
  nseErr,
}) => {
  const todayIso = useMemo(() => localISODate(new Date()), []);
  const weekdayIso = useMemo(() => latestWeekdayIso(new Date()), []);
  const monthStartIso = useMemo(() => {
    const d = new Date();
    return localISODate(new Date(d.getFullYear(), d.getMonth(), 1));
  }, []);
  const autoLoadedRef = useRef<Partial<Record<ViewId, boolean>>>({});

  /* 3. NSE Circulars */
  const [circPreset, setCircPreset] = useState('month');
  const [circFrom, setCircFrom] = useState(monthStartIso);
  const [circTo, setCircTo] = useState(todayIso);
  const [circDept, setCircDept] = useState('');
  const [circCatFilter, setCircCatFilter] = useState('ALL');
  const [circSearch, setCircSearch] = useState('');
  const [circRows, setCircRows] = useState<Record<string, string>[]>([]);
  const [circLoading, setCircLoading] = useState(false);
  const [circAt, setCircAt] = useState(0);
  const [circErr, setCircErr] = useState('');
  const [circMeta, setCircMeta] = useState({ from: '', to: '', dept: '' });

  const loadCirculars = async (overrideDept?: string, overrideFrom?: string) => {
    const from = bhavcopyDatePath(overrideFrom ?? circFrom);
    const to = bhavcopyDatePath(circTo);
    const dept = (overrideDept !== undefined ? overrideDept : circDept).trim().toUpperCase();
    if (!from || !to) {
      setCircErr('Select valid start and end dates.');
      return;
    }
    if (from.split('-').reverse().join('') > to.split('-').reverse().join('')) {
      setCircErr('Start date must be on or before end date.');
      return;
    }
    if (circLoading) return;
    setCircLoading(true);
    setCircErr('');
    setCircMeta({ from, to, dept: dept || 'ALL' });
    try {
      const rows = await fetchNseCirculars(from, to, dept);
      setCircRows(rows);
      setCircCatFilter('ALL');
      setCircAt(Date.now());
    } catch (e) {
      setCircRows([]);
      setCircErr(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setCircLoading(false);
    }
  };

  /* 5. Index Range */
  const [irDate, setIrDate] = useState(weekdayIso);
  const [irSearch, setIrSearch] = useState('');
  const [irSort, setIrSort] = useState<{ key: string; dir: number }>({ key: 'Change(%)', dir: -1 });
  const [irRows, setIrRows] = useState<Record<string, string>[]>([]);
  const [irLoading, setIrLoading] = useState(false);
  const [irAt, setIrAt] = useState(0);
  const [irErr, setIrErr] = useState('');

  const loadIndexRange = async (overrideIso?: string, allowFallback = false) => {
    const startIso = overrideIso ?? irDate;
    if (!bhavcopyDatePath(startIso)) {
      setIrErr('Choose a valid date.');
      return;
    }
    if (irLoading) return;
    setIrLoading(true);
    setIrErr('');
    let candidate = startIso;
    let lastError = 'Request failed';
    try {
      const maxTries = allowFallback ? 4 : 1;
      for (let attempt = 0; attempt < maxTries; attempt++) {
        const path = bhavcopyDatePath(candidate);
        try {
          const r = await fetch(`${NSE_DATA_BASE}highlow/${encodeURIComponent(path)}`, { cache: 'no-store' });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const rows = parseCSV(await r.text());
          if (!rows.length) throw new Error('No CSV rows were returned.');
          setIrDate(candidate);
          setIrRows(rows);
          setIrAt(Date.now());
          setIrLoading(false);
          return;
        } catch (e) {
          lastError = e instanceof Error ? e.message : 'Request failed';
          candidate = stepWeekdayIso(candidate, -1);
        }
      }
      setIrRows([]);
      setIrErr(lastError);
    } finally {
      setIrLoading(false);
    }
  };

  /* 6. FII/DII */
  const [fiiRows, setFiiRows] = useState<Record<string, string>[]>([]);
  const [fiiLoading, setFiiLoading] = useState(false);
  const [fiiAt, setFiiAt] = useState(0);
  const [fiiErr, setFiiErr] = useState('');
  const fiiCanvasRef = useRef<HTMLCanvasElement>(null);

  const loadFiiDii = async () => {
    if (fiiLoading) return;
    setFiiLoading(true);
    setFiiErr('');
    try {
      const r = await fetch(`${NSE_DATA_BASE}fiidii`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = parseCSV(await r.text());
      if (!rows.length || !('netValue' in rows[0])) throw new Error('Unexpected FII/DII CSV fields.');
      setFiiRows(rows);
      setFiiAt(Date.now());
    } catch (e) {
      setFiiRows([]);
      setFiiErr(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setFiiLoading(false);
    }
  };

  /* 7. Events */
  const [evtSearch, setEvtSearch] = useState('');
  const [evtCatFilter, setEvtCatFilter] = useState<'All' | 'Results' | 'Dividend' | 'Fund Raising' | 'AGM / EGM' | 'Other'>('All');
  const [evtRows, setEvtRows] = useState<Record<string, string>[]>([]);
  const [evtLoading, setEvtLoading] = useState(false);
  const [evtAt, setEvtAt] = useState(0);
  const [evtErr, setEvtErr] = useState('');

  const loadEvents = async () => {
    if (evtLoading) return;
    setEvtLoading(true);
    setEvtErr('');
    try {
      const r = await fetch(`${NSE_DATA_BASE}events`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = parseCSV(await r.text());
      if (!rows.length || !('date' in rows[0])) throw new Error('Unexpected events CSV fields.');
      setEvtRows(rows);
      setEvtAt(Date.now());
    } catch (e) {
      setEvtRows([]);
      setEvtErr(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setEvtLoading(false);
    }
  };

  /* 11. Pre-open */
  const [preKey, setPreKey] = useState('NIFTY');
  const [preSearch, setPreSearch] = useState('');
  const [preRows, setPreRows] = useState<Record<string, string>[]>([]);
  const [preEmpty, setPreEmpty] = useState(false);
  const [preLoading, setPreLoading] = useState(false);
  const [preAt, setPreAt] = useState(0);
  const [preErr, setPreErr] = useState('');

  const loadPreopen = async (overrideKey?: string) => {
    const key = overrideKey ?? preKey;
    if (preLoading) return;
    setPreLoading(true);
    setPreErr('');
    setPreEmpty(false);
    try {
      const r = await fetch(`${NSE_DATA_BASE}preopen?${new URLSearchParams({ key })}`, { cache: 'no-store' });
      if (r.status === 204) {
        setPreRows([]);
        setPreEmpty(true);
        setPreAt(Date.now());
      } else {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const rows = parseCSV(await r.text());
        if (!rows.length) throw new Error('The API returned no pre-open CSV rows.');
        setPreRows(rows);
        setPreAt(Date.now());
      }
    } catch (e) {
      setPreRows([]);
      setPreErr(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setPreLoading(false);
    }
  };

  /* 12. Index History */
  const [ihName, setIhName] = useState('NIFTY 50');
  const [ihPreset, setIhPreset] = useState('month');
  const [ihFrom, setIhFrom] = useState(monthStartIso);
  const [ihTo, setIhTo] = useState(todayIso);
  const [ihSearch, setIhSearch] = useState('');
  const [ihRows, setIhRows] = useState<Record<string, string>[]>([]);
  const [ihEmpty, setIhEmpty] = useState(false);
  const [ihLoading, setIhLoading] = useState(false);
  const [ihAt, setIhAt] = useState(0);
  const [ihErr, setIhErr] = useState('');
  const ihCanvasRef = useRef<HTMLCanvasElement>(null);

  const loadIndexHistory = async (overrideIdx?: string, overrideFrom?: string) => {
    const idx = (overrideIdx ?? ihName).trim();
    const from = bhavcopyDatePath(overrideFrom ?? ihFrom);
    const to = bhavcopyDatePath(ihTo);
    if (!idx || !from || !to) {
      setIhErr('Enter an index name and valid date range.');
      return;
    }
    if (from.split('-').reverse().join('') > to.split('-').reverse().join('')) {
      setIhErr('Start date must be on or before end date.');
      return;
    }
    if (ihLoading) return;
    setIhLoading(true);
    setIhEmpty(false);
    setIhErr('');
    try {
      const params = new URLSearchParams({ index_name: idx, start: from, end: to });
      const r = await fetch(`${NSE_DATA_BASE}index_hist?${params}`, { cache: 'no-store' });
      if (r.status === 204) {
        setIhRows([]);
        setIhEmpty(true);
        setIhAt(Date.now());
      } else {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const rows = parseCSV(await r.text());
        if (!rows.length) throw new Error('The API returned no index-history CSV rows.');
        setIhRows(rows);
        setIhAt(Date.now());
      }
    } catch (e) {
      setIhRows([]);
      setIhErr(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setIhLoading(false);
    }
  };

  const ihExtracted = useMemo(() => {
    if (!ihRows.length) return null;
    const pts = ihRows
      .map((r) => {
        const dt = String(r.HistoricalDate || r.Index_Date || r.date || r['Index Date'] || '').trim();
        const close = Number(String(r.CLOSE ?? r.Closing_Index_Value ?? r.close ?? r['Closing Index Value'] ?? '').replace(/,/g, ''));
        const high = Number(String(r.HIGH ?? r.High_Index_Value ?? r.high ?? r['High Index Value'] ?? close).replace(/,/g, ''));
        const low = Number(String(r.LOW ?? r.Low_Index_Value ?? r.low ?? r['Low Index Value'] ?? close).replace(/,/g, ''));
        return { dt, close, high: Number.isFinite(high) ? high : close, low: Number.isFinite(low) ? low : close };
      })
      .filter((p) => Number.isFinite(p.close) && p.close > 0)
      .reverse();
    if (!pts.length) return null;
    const first = pts[0].close;
    const last = pts[pts.length - 1].close;
    const retPct = first > 0 ? ((last - first) / first) * 100 : 0;
    const peak = Math.max(...pts.map((p) => p.high));
    const trough = Math.min(...pts.map((p) => p.low));
    let runningPeak = pts[0].close;
    let maxDd = 0;
    let upDays = 0;
    let avgSwingPct = 0;
    const dailyRets: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].close > runningPeak) runningPeak = pts[i].close;
      const dd = runningPeak > 0 ? ((pts[i].close - runningPeak) / runningPeak) * 100 : 0;
      if (dd < maxDd) maxDd = dd;
      if (pts[i].low > 0) avgSwingPct += ((pts[i].high - pts[i].low) / pts[i].low) * 100;
      if (i > 0) {
        if (pts[i].close > pts[i - 1].close) upDays++;
        if (pts[i - 1].close > 0) dailyRets.push(Math.log(pts[i].close / pts[i - 1].close));
      }
    }
    avgSwingPct = pts.length ? avgSwingPct / pts.length : 0;
    let annVolPct = 0;
    if (dailyRets.length > 1) {
      const mean = dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length;
      const variance = dailyRets.reduce((a, b) => a + (b - mean) ** 2, 0) / (dailyRets.length - 1);
      annVolPct = Math.sqrt(variance) * Math.sqrt(252) * 100;
    }
    return { pts, first, last, retPct, peak, trough, maxDd, upDays, sessions: pts.length, avgSwingPct, annVolPct };
  }, [ihRows]);

  useEffect(() => {
    if (page !== 'indexHistory') return;
    const cv = ihCanvasRef.current;
    if (!cv || !cv.parentElement || !ihExtracted || ihExtracted.pts.length < 2) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(280, host.clientWidth || 600);
      const H = 175;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const pal = getCssPalette();
      const pts = ihExtracted.pts;
      const pad = { l: 58, r: 16, t: 14, b: 22 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(40, H - pad.t - pad.b);
      const minV = Math.min(...pts.map((p) => p.low));
      const maxV = Math.max(...pts.map((p) => p.high));
      const span = Math.max(1e-6, maxV - minV);
      const xOf = (i: number) => pad.l + (i / (pts.length - 1)) * pw;
      const yOf = (v: number) => pad.t + ph - ((v - minV) / span) * ph;

      g.strokeStyle = pal.line;
      g.lineWidth = 1;
      g.fillStyle = pal.mute;
      g.font = '10px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      for (const frac of [0, 0.5, 1]) {
        const y = pad.t + ph * (1 - frac);
        const val = minV + span * frac;
        g.beginPath();
        g.moveTo(pad.l, y);
        g.lineTo(pad.l + pw, y);
        g.stroke();
        g.fillText(val.toLocaleString('en-IN', { maximumFractionDigits: 0 }), pad.l - 6, y);
      }

      const col = ihExtracted.retPct >= 0 ? pal.up : pal.down;
      g.beginPath();
      g.moveTo(xOf(0), pad.t + ph);
      pts.forEach((p, i) => g.lineTo(xOf(i), yOf(p.close)));
      g.lineTo(xOf(pts.length - 1), pad.t + ph);
      g.closePath();
      g.fillStyle = ihExtracted.retPct >= 0 ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)';
      g.fill();

      g.strokeStyle = col;
      g.lineWidth = 2;
      g.beginPath();
      pts.forEach((p, i) => {
        if (i === 0) g.moveTo(xOf(i), yOf(p.close));
        else g.lineTo(xOf(i), yOf(p.close));
      });
      g.stroke();

      g.fillStyle = pal.mute;
      g.textBaseline = 'top';
      g.textAlign = 'left';
      g.fillText(pts[0].dt, pad.l, pad.t + ph + 5);
      g.textAlign = 'right';
      g.fillText(pts[pts.length - 1].dt, pad.l + pw, pad.t + ph + 5);
    };
    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [page, ihExtracted, theme]);

  /* FII/DII Flow Canvas */
  useEffect(() => {
    if (page !== 'fiiDii' || !fiiRows.length) return;
    const cv = fiiCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(300, host.clientWidth || 640);
      const H = 190;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const pal = getCssPalette();
      const items = fiiRows.map((r) => ({
        cat: String(r.category || '').trim(),
        buy: Math.max(0, Number(r.buyValue) || 0),
        sell: Math.max(0, Number(r.sellValue) || 0),
        net: Number(r.netValue) || 0,
      }));
      if (!items.length) return;

      const pad = { l: 64, r: 16, t: 24, b: 28 };
      const pw = Math.max(100, W - pad.l - pad.r);
      const ph = Math.max(60, H - pad.t - pad.b);
      const minVal = Math.min(0, ...items.map((x) => x.net));
      const maxVal = Math.max(1, ...items.map((x) => Math.max(x.buy, x.sell, x.net)));
      const span = Math.max(1, maxVal - minVal);
      const yOf = (v: number) => pad.t + ph - ((v - minVal) / span) * ph;
      const yZero = yOf(0);

      g.strokeStyle = pal.line;
      g.lineWidth = 1;
      g.fillStyle = pal.mute;
      g.font = '10px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      for (const frac of [0, 0.5, 1]) {
        const val = minVal + span * frac;
        const y = yOf(val);
        g.beginPath();
        g.moveTo(pad.l, y);
        g.lineTo(pad.l + pw, y);
        g.stroke();
        g.fillText(`₹${Math.round(val).toLocaleString('en-IN')}`, pad.l - 6, y);
      }

      if (minVal < 0) {
        g.strokeStyle = pal.mute;
        g.setLineDash([3, 3]);
        g.beginPath();
        g.moveTo(pad.l, yZero);
        g.lineTo(pad.l + pw, yZero);
        g.stroke();
        g.setLineDash([]);
      }

      const grpW = pw / items.length;
      const barW = Math.min(34, Math.max(14, (grpW * 0.62) / 3));
      const gap = Math.max(4, barW * 0.25);

      items.forEach((it, idx) => {
        const cx = pad.l + grpW * idx + grpW / 2;
        const bars = [
          { label: 'Buy', val: it.buy, col: pal.up },
          { label: 'Sell', val: it.sell, col: pal.down },
          { label: 'Net', val: it.net, col: it.net >= 0 ? pal.acc2 : pal.acc },
        ];
        const totalW = bars.length * barW + (bars.length - 1) * gap;
        const x0 = cx - totalW / 2;

        bars.forEach((b, j) => {
          const x = x0 + j * (barW + gap);
          const yVal = yOf(b.val);
          const top = Math.min(yVal, yZero);
          const h = Math.max(2, Math.abs(yZero - yVal));
          g.fillStyle = b.col;
          g.fillRect(x, top, barW, h);

          g.fillStyle = pal.tx;
          g.textAlign = 'center';
          g.font = '10px "JetBrains Mono", monospace';
          const lbl = `${b.val >= 0 && b.label === 'Net' ? '+' : ''}${Math.round(b.val).toLocaleString('en-IN')}`;
          if (b.val >= 0) {
            g.textBaseline = 'bottom';
            g.fillText(lbl, x + barW / 2, top - 2);
          } else {
            g.textBaseline = 'top';
            g.fillText(lbl, x + barW / 2, top + h + 2);
          }
        });

        g.fillStyle = pal.tx;
        g.font = 'bold 11px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'top';
        g.fillText(it.cat, cx, pad.t + ph + 8);
      });
    };
    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [page, fiiRows, theme]);

  /* 14. Constituents */
  const [consIdx, setConsIdx] = useState(CONS_INDICES[0]);
  const [consQuery, setConsQuery] = useState('');
  const [consSort, setConsSort] = useState<{ key: string | null; dir: number }>({ key: null, dir: 1 });
  const [consLoading, setConsLoading] = useState(false);
  const [consErr, setConsErr] = useState('');
  const consCacheRef = useRef<Record<string, { rows: Record<string, string>[]; at: number }>>({});
  const [, forceConsTick] = useState(0);
  const consCanvasRef = useRef<HTMLCanvasElement>(null);

  const loadCons = async (targetIdx: string, force = false) => {
    if (consLoading) return;
    if (!force && consCacheRef.current[targetIdx]) {
      forceConsTick((x) => x + 1);
      return;
    }
    setConsLoading(true);
    setConsErr('');
    try {
      const url = `${YF_API}/api/index_constituents?index=${encodeURIComponent(targetIdx)}&noofrecords=0`;
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = parseCSV(await r.text()).filter((x) =>
        Object.values(x).some((v) => String(v).trim() !== '')
      );
      if (!rows.length) throw new Error('The response had no rows.');
      consCacheRef.current[targetIdx] = { rows, at: Date.now() };
      const allSyms: { sym: string; name: string }[] = [];
      Object.values(consCacheRef.current).forEach((entry) => {
        entry.rows.forEach((row) => {
          const sy = String(row.symbol || row.Symbol || '').trim();
          const nm = String(row.companyName || row['Company Name'] || '');
          if (/^[A-Z0-9&-]+$/.test(sy)) allSyms.push({ sym: sy, name: nm });
        });
      });
      onCacheConstituents(allSyms);
      forceConsTick((x) => x + 1);
    } catch (e) {
      setConsErr(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setConsLoading(false);
    }
  };

  /* Auto-load each NSE view once upon opening */
  const cachedCons = consCacheRef.current[consIdx];
  const rawConsRows = cachedCons?.rows || [];
  const consCols = rawConsRows.length
    ? Object.keys(rawConsRows[0])
        .filter((k) => !CONS_HIDE.test(k) && rawConsRows.some((r) => r[k] !== '' && r[k] != null))
        .sort((a, b) => {
          const rank = (x: string) => (/^symbol$/i.test(x) ? 0 : /company|name/i.test(x) ? 1 : 2);
          return rank(a) - rank(b);
        })
    : [];
  const symKey = consCols.find((k) => /^symbol$/i.test(k));

  const consSummary = rawConsRows.length
    ? (() => {
        const parsed = rawConsRows
          .map((r) => ({
            sym: symKey ? String(r[symKey] || '').trim() : '',
            ltp: Number(r.ltp ?? r.lastPrice ?? 0),
            pchange: Number(r.pchange ?? r.perChange ?? 0),
            wt: Number(r.weightage ?? 0),
            val: Number(r.totaltradedvalue ?? 0),
          }))
          .filter((x) => x.sym);
        const up = parsed.filter((x) => x.pchange > 0).length;
        const dn = parsed.filter((x) => x.pchange < 0).length;
        const totalVal = parsed.reduce((s, x) => s + (Number.isFinite(x.val) ? x.val : 0), 0);
        const byPct = [...parsed].filter((x) => Number.isFinite(x.pchange)).sort((a, b) => b.pchange - a.pchange);
        const gainers = byPct.slice(0, 3);
        const losers = [...byPct].reverse().slice(0, 3);
        const drivers = [...parsed]
          .filter((x) => x.wt > 0 && Number.isFinite(x.pchange))
          .sort((a, b) => Math.abs(b.wt * b.pchange) - Math.abs(a.wt * a.pchange))
          .slice(0, 3);
        const topWeights = [...parsed]
          .filter((x) => x.wt > 0)
          .sort((a, b) => b.wt - a.wt)
          .slice(0, 10);
        const top5Sum = topWeights.slice(0, 5).reduce((s, x) => s + x.wt, 0);
        const top10Sum = topWeights.reduce((s, x) => s + x.wt, 0);
        return { up, dn, flat: parsed.length - up - dn, total: parsed.length, totalVal, gainers, losers, drivers, topWeights, top5Sum, top10Sum };
      })()
    : null;

  useEffect(() => {
    if (page !== 'nseCons' || !consSummary?.topWeights.length) return;
    const cv = consCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(280, host.clientWidth || 600);
      const H = 148;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const pal = getCssPalette();
      const items = consSummary.topWeights;
      const maxW = Math.max(1, ...items.map((x) => x.wt));
      const pad = { l: 8, r: 8, t: 16, b: 30 };
      const pw = Math.max(100, W - pad.l - pad.r);
      const ph = Math.max(40, H - pad.t - pad.b);
      const slotW = pw / items.length;
      const barW = Math.min(36, Math.max(12, slotW * 0.56));

      g.strokeStyle = pal.line;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(pad.l, pad.t + ph);
      g.lineTo(pad.l + pw, pad.t + ph);
      g.stroke();

      items.forEach((it, idx) => {
        const cx = pad.l + slotW * idx + slotW / 2;
        const h = Math.max(4, (it.wt / maxW) * ph);
        const y = pad.t + ph - h;
        const x = cx - barW / 2;
        g.fillStyle = it.pchange > 0 ? pal.up : it.pchange < 0 ? pal.down : pal.acc2;
        g.fillRect(x, y, barW, h);

        g.fillStyle = pal.tx;
        g.font = '10px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'bottom';
        g.fillText(`${it.wt.toFixed(1)}%`, cx, y - 2);

        g.fillStyle = pal.mute;
        g.textBaseline = 'top';
        g.fillText(it.sym.slice(0, 8), cx, pad.t + ph + 4);
        g.fillStyle = it.pchange >= 0 ? pal.up : pal.down;
        g.fillText(`${it.pchange >= 0 ? '+' : ''}${it.pchange.toFixed(1)}%`, cx, pad.t + ph + 16);
      });
    };
    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [page, consSummary, theme]);

  useEffect(() => {
    if (autoLoadedRef.current[page]) return;
    if (page === 'nseCirculars') {
      autoLoadedRef.current.nseCirculars = true;
      loadCirculars('');
    } else if (page === 'indexRange') {
      autoLoadedRef.current.indexRange = true;
      loadIndexRange(irDate, true);
    } else if (page === 'fiiDii') {
      autoLoadedRef.current.fiiDii = true;
      loadFiiDii();
    } else if (page === 'events') {
      autoLoadedRef.current.events = true;
      loadEvents();
    } else if (page === 'preopen') {
      autoLoadedRef.current.preopen = true;
      loadPreopen();
    } else if (page === 'indexHistory') {
      autoLoadedRef.current.indexHistory = true;
      loadIndexHistory('NIFTY 50');
    } else if (page === 'nseCons') {
      autoLoadedRef.current.nseCons = true;
      loadCons(consIdx, false);
    }
  }, [page]);

  const handledDirectly =
    page === 'nseCirculars' ||
    page === 'indexRange' ||
    page === 'fiiDii' ||
    page === 'events' ||
    page === 'preopen' ||
    page === 'indexHistory' ||
    page === 'nseCons';

  const nseSuiteSheetTables = useMemo<PageSheetTable[]>(() => {
    const csvToTable = (
      tabName: string,
      description: string,
      raw: Record<string, string>[]
    ): PageSheetTable[] => {
      if (!raw.length) return [];
      const headers = Object.keys(raw[0]).filter((k) => !CONS_HIDE.test(k));
      return [
        {
          tabName,
          description,
          headers,
          rows: raw.slice(0, 1500).map((r) => headers.map((h) => r[h] ?? '')),
        },
      ];
    };

    if (page === 'nseCirculars') {
      return [
        {
          tabName: 'NSE - Circulars',
          description: `NSE Circulars (${circMeta.from || circFrom} to ${circMeta.to || circTo})`,
          headers: ['Date', 'DisplayNo', 'Department', 'Category', 'Company', 'Subject', 'FileLink'],
          rows: circRows.slice(0, 1000).map((r) => [
            r.cirDisplayDate || r.cirDate || '',
            r.circDisplayNo || r.circNumber || '',
            r.circDepartment || '',
            r.circCategory || '',
            r.circCompany || '',
            r.sub || '',
            r.circFilelink || '',
          ]),
        },
      ];
    }
    if (page === 'indexRange') {
      return csvToTable('NSE - Index Range', `NSE Index 52W High/Low Range (${irDate})`, irRows);
    }
    if (page === 'fiiDii') {
      return csvToTable('NSE - FII DII Flow', 'FII / DII Institutional Activity', fiiRows);
    }
    if (page === 'events') {
      return csvToTable('NSE - Corporate Events', 'NSE Corporate Actions & Board Meetings', evtRows);
    }
    if (page === 'preopen') {
      return csvToTable('NSE - Pre-Open', `NSE Pre-Open Market (${preKey})`, preRows);
    }
    if (page === 'indexHistory') {
      return csvToTable('NSE - Index History', `NSE Historical Index Values (${ihName})`, ihRows);
    }
    if (page === 'nseCons') {
      return csvToTable('NSE - Constituents', `NSE Index Constituents (${consIdx})`, rawConsRows);
    }
    return [];
  }, [
    page,
    circRows,
    circMeta,
    circFrom,
    circTo,
    irRows,
    irDate,
    fiiRows,
    evtRows,
    preRows,
    preKey,
    ihRows,
    ihName,
    rawConsRows,
    consIdx,
  ]);

  usePublishPageSheet(page, nseSuiteSheetTables, handledDirectly);

  /* -------------------- RENDER BY ACTIVE VIEW -------------------- */
  const nseFallback = (
    <div className="td-card p-6 text-xs text-slate-500 dark:text-slate-400">Loading NSE module…</div>
  );

  if (page === 'indianIndices') {
    return (
      <Suspense fallback={nseFallback}>
        <NseIndicesDashboard
          theme={theme}
          onOpenNseStock={onOpenNseStock}
          onCacheConstituents={onCacheConstituents}
          onNavigate={onNavigate}
        />
      </Suspense>
    );
  }

  if (page === 'nseBhavcopy') {
    return (
      <Suspense fallback={nseFallback}>
        <NseBhavcopyDashboard
          theme={theme}
          onOpenNseStock={onOpenNseStock}
          onCacheConstituents={onCacheConstituents}
        />
      </Suspense>
    );
  }

  if (page === 'volatility' || page === 'priceBands' || page === 'mostActive' || page === 'stockRange') {
    return (
      <Suspense fallback={nseFallback}>
        <NseVolatilityAndBands
          mode={page}
          theme={theme}
          onOpenNseStock={onOpenNseStock}
        />
      </Suspense>
    );
  }

  if (page === 'indexChain') {
    return (
      <Suspense fallback={nseFallback}>
        <NseOptionChainDashboard theme={theme} />
      </Suspense>
    );
  }

  if (page === 'nseHist') {
    return (
      <Suspense fallback={nseFallback}>
        <NseHistPanel
          sym={sym || 'RELIANCE.NS'}
          nseRange={nseRange || { preset: 'mtd', start: '2025-01-01', end: '2025-12-31', series: 'EQ' }}
          nseRows={nseRows || []}
          nseExtra={nseExtra || []}
          nseErr={nseErr || ''}
        />
      </Suspense>
    );
  }

  if (page === 'nseCirculars') {
    const q = circSearch.trim().toLowerCase();
    const catCounts = new Map<string, number>();
    let nseCount = 0;
    let nclCount = 0;
    for (const r of circRows) {
      const cat = String(r.circCategory || 'Other').trim();
      catCounts.set(cat, (catCounts.get(cat) || 0) + 1);
      if (/clearing|ncl/i.test(String(r.circCompany || ''))) nclCount++;
      else nseCount++;
    }
    const topCats = [...catCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);

    const filtered = circRows.filter((r) => {
      if (circCatFilter !== 'ALL' && String(r.circCategory || 'Other').trim() !== circCatFilter) return false;
      if (!q) return true;
      return `${r.sub || ''} ${r.circDisplayNo || ''} ${r.circNumber || ''} ${r.circDepartment || ''} ${r.circCategory || ''} ${r.circCompany || ''}`
        .toLowerCase()
        .includes(q);
    });
    const groups = new Map<string, Record<string, string>[]>();
    filtered.forEach((r) => {
      const d = r.cirDisplayDate || r.cirDate || 'Date unavailable';
      if (!groups.has(d)) groups.set(d, []);
      groups.get(d)!.push(r);
    });
    return (
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">NSE Circulars &amp; Regulatory Notices</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Source: MarketAPI2 <code>/api/nse_circulars</code>. Click any department preset or open circular PDFs directly.
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {filtered.length}{filtered.length < circRows.length ? ` of ${circRows.length}` : ''} circulars
            {circMeta.from ? ` · ${circMeta.from} to ${circMeta.to}` : ''}
            {circMeta.dept ? ` · ${circMeta.dept}` : ''}
            {circErr ? ` · Error: ${circErr}` : circAt ? ` · ${istStamp(circAt)}` : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {CIRC_DEPTS.map((d) => (
            <button
              key={d.label}
              type="button"
              onClick={() => {
                setCircDept(d.code);
                loadCirculars(d.code);
              }}
              className={`px-2.5 py-1 rounded-md border font-mono text-[11px] font-semibold transition-colors cursor-pointer ${
                circDept.trim().toUpperCase() === d.code
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1 text-slate-500">
            <span>Period</span>
            <select
              value={circPreset}
              onChange={(e) => {
                const p = e.target.value;
                setCircPreset(p);
                if (p !== 'custom') {
                  const nextFrom = getCircularStart(p, circFrom);
                  setCircFrom(nextFrom);
                  loadCirculars(circDept, nextFrom);
                }
              }}
              className={ctrlCls}
            >
              <option value="month">This month</option>
              <option value="quarter">This quarter</option>
              <option value="year">This year</option>
              <option value="custom">Custom dates</option>
            </select>
          </label>
          <input
            type="date"
            disabled={circPreset !== 'custom'}
            value={circFrom}
            onChange={(e) => {
              setCircPreset('custom');
              setCircFrom(e.target.value);
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') loadCirculars(); }}
            className={`${ctrlCls} font-mono disabled:opacity-60`}
          />
          <input
            type="date"
            value={circTo}
            onChange={(e) => setCircTo(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') loadCirculars(); }}
            className={`${ctrlCls} font-mono`}
          />
          <input
            type="text"
            maxLength={12}
            value={circDept}
            onChange={(e) => setCircDept(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') loadCirculars(); }}
            placeholder="Dept (blank=ALL)"
            className={`${ctrlCls} w-28 font-mono uppercase`}
          />
          <button type="button" onClick={() => loadCirculars()} disabled={circLoading} className={primaryBtnCls}>
            <RefreshCw className={`w-3.5 h-3.5 ${circLoading ? 'animate-spin' : ''}`} />
            <span>{circLoading ? 'Loading…' : 'Reload'}</span>
          </button>
          <input
            type="search"
            value={circSearch}
            onChange={(e) => setCircSearch(e.target.value)}
            placeholder="Search subject, number, category…"
            className={`${ctrlCls} w-56`}
          />
        </div>

        {circRows.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
              <div className="flex flex-wrap items-center gap-4">
                <span>
                  <span className="text-slate-400">Total:</span>{' '}
                  <b className="text-slate-900 dark:text-slate-100">{circRows.length}</b>
                </span>
                <span>
                  <span className="text-slate-400">NSE / NCL Split:</span>{' '}
                  <b className="text-blue-600 dark:text-blue-400">{nseCount}</b> /{' '}
                  <b className="text-amber-600 dark:text-amber-400">{nclCount}</b>
                </span>
                <span>
                  <span className="text-slate-400">Trading Days:</span>{' '}
                  <b className="text-slate-900 dark:text-slate-100">{new Set(circRows.map((r) => r.cirDisplayDate || r.cirDate)).size}</b>
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => setCircCatFilter('ALL')}
                className={`px-2 py-0.5 rounded border cursor-pointer ${
                  circCatFilter === 'ALL'
                    ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-50/50 dark:bg-blue-950/30 font-bold'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                All ({circRows.length})
              </button>
              {topCats.map(([cat, count]) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCircCatFilter(circCatFilter === cat ? 'ALL' : cat)}
                  className={`px-2 py-0.5 rounded border cursor-pointer ${
                    circCatFilter === cat
                      ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-50/50 dark:bg-blue-950/30 font-bold'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {cat} ({count})
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-4">
          {filtered.length ? (
            [...groups].map(([date, items]) => (
              <div key={date} className="space-y-2">
                <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 border-b border-slate-100 dark:border-slate-800 pb-1">
                  {date} <span className="font-normal text-slate-400">· {items.length} circular{items.length === 1 ? '' : 's'}</span>
                </h3>
                <div className="td-stagger-cards grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {items.map((r, i) => {
                    const url = /^https:\/\//i.test(r.circFilelink || '') ? r.circFilelink : '#';
                    return (
                      <article
                        key={`${r.circDisplayNo || r.circNumber}-${i}`}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                          <div className="flex flex-wrap items-center gap-2">
                            <b className="text-slate-900 dark:text-slate-100">{r.circDisplayNo || r.circNumber || 'Circular'}</b>
                            {r.circCategory && <span className="text-blue-600 dark:text-blue-400">{r.circCategory}</span>}
                          </div>
                          {r.circDepartment && <span className="text-slate-400 truncate max-w-[200px]">{r.circDepartment}</span>}
                        </div>
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-200 leading-snug">{r.sub || 'Untitled circular'}</p>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
                          <span className="truncate font-mono">
                            {r.circCompany || 'NSE'}
                            {r.circFileSize && r.circFileSize !== '-' ? ` · ${r.circFileSize}` : ''}
                            {r.circFilename ? ` · ${r.circFilename}` : ''}
                          </span>
                          {url !== '#' ? (
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-semibold hover:underline shrink-0"
                            >
                              <span>Open {(r.fileExt || 'file').toUpperCase()}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span>No document link</span>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            ))
          ) : (
            <p className="text-xs text-slate-400 py-8 text-center">
              {circLoading
                ? 'Loading NSE circulars…'
                : circRows.length
                  ? 'No circulars match your filter or search.'
                  : 'No circulars returned for this period/department.'}
            </p>
          )}
        </div>
      </section>
    );
  }

  if (page === 'indexRange') {
    const q = irSearch.trim().toLowerCase();
    const filtered = irRows.filter((r) => !q || Object.values(r).join(' ').toLowerCase().includes(q));
    const sorted = [...filtered].sort((a, b) => {
      const k = irSort.key;
      const getVal = (row: Record<string, string>): number | string => {
        if (k === 'Day Pos') {
          const hi = Number(row['High Index Value']);
          const lo = Number(row['Low Index Value']);
          const cl = Number(row['Closing Index Value']);
          return Number.isFinite(hi) && Number.isFinite(lo) && hi > lo && Number.isFinite(cl)
            ? ((cl - lo) / (hi - lo)) * 100
            : -999;
        }
        const raw = row[k];
        const num = Number(raw);
        return Number.isFinite(num) && raw !== '' && raw !== '-' ? num : String(raw || '');
      };
      const va = getVal(a);
      const vb = getVal(b);
      if (typeof va === 'number' && typeof vb === 'number') return irSort.dir * (va - vb);
      return irSort.dir * String(va).localeCompare(String(vb));
    });
    const shown = sorted.slice(0, 500);

    const irAnalytics = irRows.length > 0 ? (() => {
      let up = 0;
      let dn = 0;
      let turnover = 0;
      let best: { name: string; pct: number } | null = null;
      let worst: { name: string; pct: number } | null = null;
      let lowPe: { name: string; pe: number } | null = null;
      for (const r of irRows) {
        const name = String(r['Index Name'] || '').trim();
        const pct = Number(r['Change(%)']);
        const trn = Number(r['Turnover (Rs. Cr.)']);
        const pe = Number(r['P/E']);
        if (Number.isFinite(pct)) {
          if (pct > 0) up++;
          else if (pct < 0) dn++;
          if (!best || pct > best.pct) best = { name, pct };
          if (!worst || pct < worst.pct) worst = { name, pct };
        }
        if (Number.isFinite(trn) && trn > 0) turnover += trn;
        if (Number.isFinite(pe) && pe > 0 && (!lowPe || pe < lowPe.pe)) lowPe = { name, pe };
      }
      return { up, dn, total: irRows.length, turnover, best, worst, lowPe };
    })() : null;

    const sortArrow = (k: string) => (irSort.key === k ? (irSort.dir > 0 ? ' ▲' : ' ▼') : '');
    const toggleIrSort = (k: string) =>
      setIrSort((prev) => ({ key: k, dir: prev.key === k ? -prev.dir : -1 }));

    return (
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">NSE Index Range &amp; Valuation Matrix</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Source: MarketAPI2 <code>/api/highlow/DD-MM-YYYY</code> · Click any column header to sort indices.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const prev = stepWeekdayIso(irDate, -1);
                setIrDate(prev);
                loadIndexRange(prev, false);
              }}
              disabled={irLoading}
              className={btnCls}
              title="Previous weekday"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <input
              type="date"
              value={irDate}
              onChange={(e) => {
                setIrDate(e.target.value);
                loadIndexRange(e.target.value, false);
              }}
              className={`${ctrlCls} font-mono`}
            />
            <button
              type="button"
              onClick={() => {
                const next = stepWeekdayIso(irDate, 1);
                setIrDate(next);
                loadIndexRange(next, false);
              }}
              disabled={irLoading}
              className={btnCls}
              title="Next weekday"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => loadIndexRange(irDate, false)} disabled={irLoading} className={primaryBtnCls}>
              <RefreshCw className={`w-3.5 h-3.5 ${irLoading ? 'animate-spin' : ''}`} />
              <span>{irLoading ? 'Loading…' : 'Reload'}</span>
            </button>
            <input
              type="search"
              value={irSearch}
              onChange={(e) => setIrSearch(e.target.value)}
              placeholder="Search index…"
              className={`${ctrlCls} w-44`}
            />
            <span className="text-[11px] font-mono text-slate-400">
              {filtered.length}{q ? ` of ${irRows.length}` : ''} indices
              {irErr ? ` · Error: ${irErr}` : irAt ? ` · ${istStamp(irAt)}` : ''}
            </span>
          </div>
        </div>
        {irAnalytics && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
            <div>
              <div className="text-[10.5px] text-slate-400">Index Breadth ({irAnalytics.total})</div>
              <div className="font-bold">
                <span className="text-emerald-600 dark:text-emerald-400">{irAnalytics.up} Up</span> ·{' '}
                <span className="text-rose-600 dark:text-rose-400">{irAnalytics.dn} Down</span>
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-slate-400">Top Gainer / Loser</div>
              <div className="font-bold truncate">
                <span className="text-emerald-600 dark:text-emerald-400">
                  {irAnalytics.best ? `${irAnalytics.best.name.replace(/^NIFTY\s*/i, '')} +${irAnalytics.best.pct.toFixed(2)}%` : '—'}
                </span>
                {' / '}
                <span className="text-rose-600 dark:text-rose-400">
                  {irAnalytics.worst ? `${irAnalytics.worst.name.replace(/^NIFTY\s*/i, '')} ${irAnalytics.worst.pct.toFixed(2)}%` : '—'}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-slate-400">Aggregate Turnover</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                ₹{irAnalytics.turnover.toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-slate-400">Lowest Value Multiple</div>
              <div className="font-bold text-blue-600 dark:text-blue-400 truncate">
                {irAnalytics.lowPe ? `${irAnalytics.lowPe.name} (PE ${irAnalytics.lowPe.pe.toFixed(1)})` : '—'}
              </div>
            </div>
          </div>
        )}
        <div className="overflow-x-auto max-h-[70vh] border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono text-left tabular-nums">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 select-none">
              <tr>
                <th onClick={() => toggleIrSort('Index Name')} className="py-2 px-2.5 cursor-pointer">Index{sortArrow('Index Name')}</th>
                <th className="py-2 px-2.5">Date</th>
                <th className="py-2 px-2.5 text-right">Open</th>
                <th className="py-2 px-2.5 text-right">High</th>
                <th className="py-2 px-2.5 text-right">Low</th>
                <th onClick={() => toggleIrSort('Closing Index Value')} className="py-2 px-2.5 text-right cursor-pointer">Close{sortArrow('Closing Index Value')}</th>
                <th onClick={() => toggleIrSort('Day Pos')} className="py-2 px-2.5 text-right cursor-pointer">Day Pos{sortArrow('Day Pos')}</th>
                <th onClick={() => toggleIrSort('Points Change')} className="py-2 px-2.5 text-right cursor-pointer">Points{sortArrow('Points Change')}</th>
                <th onClick={() => toggleIrSort('Change(%)')} className="py-2 px-2.5 text-right cursor-pointer">Change %{sortArrow('Change(%)')}</th>
                <th onClick={() => toggleIrSort('P/E')} className="py-2 px-2.5 text-right cursor-pointer">P/E · P/B · DY{sortArrow('P/E')}</th>
                <th onClick={() => toggleIrSort('Turnover (Rs. Cr.)')} className="py-2 px-2.5 text-right cursor-pointer">Turnover (₹ Cr){sortArrow('Turnover (Rs. Cr.)')}</th>
              </tr>
            </thead>
            <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
              {shown.length ? (
                shown.map((r, i) => {
                  const hi = Number(r['High Index Value']);
                  const lo = Number(r['Low Index Value']);
                  const cl = Number(r['Closing Index Value']);
                  const pts = Number(r['Points Change']);
                  const pct = Number(r['Change(%)']);
                  const pos = Number.isFinite(hi) && Number.isFinite(lo) && hi > lo && Number.isFinite(cl)
                    ? Math.min(100, Math.max(0, ((cl - lo) / (hi - lo)) * 100))
                    : null;
                  const cls = Number.isFinite(pct)
                    ? pct > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : pct < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : ''
                    : '';
                  return (
                    <tr key={`${irDate}-${r['Index Name'] || i}`} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                      <td className="py-1.5 px-2.5 font-bold text-slate-900 dark:text-slate-100">{displayCell(r['Index Name'])}</td>
                      <td className="py-1.5 px-2.5 text-slate-400">{displayCell(r['Index Date'])}</td>
                      <td className="py-1.5 px-2.5 text-right">{displayCell(r['Open Index Value'])}</td>
                      <td className="py-1.5 px-2.5 text-right">{displayCell(r['High Index Value'])}</td>
                      <td className="py-1.5 px-2.5 text-right">{displayCell(r['Low Index Value'])}</td>
                      <td className="py-1.5 px-2.5 text-right font-semibold">{displayCell(r['Closing Index Value'])}</td>
                      <td className="py-1.5 px-2.5 text-right">
                        {pos != null ? (
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <span className="w-12 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden inline-block">
                              <span
                                style={{ width: `${pos}%` }}
                                className={`block h-full ${pos >= 60 ? 'bg-emerald-500' : pos <= 40 ? 'bg-rose-500' : 'bg-amber-500'}`}
                              />
                            </span>
                            <span className="w-8">{pos.toFixed(0)}%</span>
                          </div>
                        ) : '—'}
                      </td>
                      <td className={`py-1.5 px-2.5 text-right ${cls}`}>
                        {Number.isFinite(pts) ? `${pts > 0 ? '+' : ''}${pts.toFixed(2)}` : displayCell(r['Points Change'])}
                      </td>
                      <td className={`py-1.5 px-2.5 text-right font-semibold ${cls}`}>{displayPercent(r['Change(%)'])}</td>
                      <td className="py-1.5 px-2.5 text-right text-slate-500">
                        {displayCell(r['P/E'])} · {displayCell(r['P/B'])} · {displayPercent(r['Div Yield'])}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">{displayCell(r['Turnover (Rs. Cr.)'])}</td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={11} className="py-8 text-center text-slate-400">
                    {irLoading ? 'Loading index valuation matrix…' : irRows.length ? 'No matching indices.' : 'Select a trading weekday to load.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  if (page === 'fiiDii') {
    const fiiAnalytics = fiiRows.length > 0 ? (() => {
      let totalBuy = 0;
      let totalSell = 0;
      let totalNet = 0;
      let fiiNet: number | null = null;
      let diiNet: number | null = null;
      let latestDate = '';
      for (const r of fiiRows) {
        const b = Number(r.buyValue) || 0;
        const s = Number(r.sellValue) || 0;
        const n = Number(r.netValue) || 0;
        totalBuy += b;
        totalSell += s;
        totalNet += n;
        if (!latestDate && r.date) latestDate = String(r.date);
        if (/fii|fpi/i.test(String(r.category))) fiiNet = n;
        if (/dii/i.test(String(r.category))) diiNet = n;
      }
      const ratio = totalSell > 0 ? totalBuy / totalSell : 0;
      const spread = fiiNet != null && diiNet != null ? fiiNet - diiNet : null;
      return { totalBuy, totalSell, totalNet, ratio, fiiNet, diiNet, spread, latestDate };
    })() : null;

    return (
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">FII / DII Institutional Flow Analytics</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Source: MarketAPI2 <code>/api/fiidii</code> · Cash &amp; provisional institutional flow values in ₹ Crores.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={loadFiiDii} disabled={fiiLoading} className={primaryBtnCls}>
              <RefreshCw className={`w-3.5 h-3.5 ${fiiLoading ? 'animate-spin' : ''}`} />
              <span>{fiiLoading ? 'Loading…' : 'Refresh FII/DII'}</span>
            </button>
            <span className="text-[11px] font-mono text-slate-400">
              {fiiErr ? `Error: ${fiiErr}` : fiiAt ? `received ${istStamp(fiiAt)}` : ''}
            </span>
          </div>
        </div>

        {fiiAnalytics && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
            <div>
              <div className="text-[10.5px] text-slate-400">Combined Institutional Net ({fiiAnalytics.latestDate})</div>
              <div className={`text-base font-bold ${fiiAnalytics.totalNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {fiiAnalytics.totalNet > 0 ? '+' : ''}₹{niftyNumber(fiiAnalytics.totalNet)} Cr
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-slate-400">FII/DII Divergence Spread</div>
              <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                {fiiAnalytics.spread != null ? `${fiiAnalytics.spread > 0 ? '+' : ''}₹${niftyNumber(fiiAnalytics.spread)} Cr` : '—'}
              </div>
              <div className="text-[10.5px] text-slate-400">
                {fiiAnalytics.fiiNet != null && fiiAnalytics.diiNet != null
                  ? fiiAnalytics.fiiNet * fiiAnalytics.diiNet < 0
                    ? fiiAnalytics.fiiNet > 0 ? 'FII buying absorbed DII supply' : 'DII domestic absorption vs FII supply'
                    : fiiAnalytics.fiiNet > 0 ? 'Synchronized institutional buying' : 'Synchronized institutional selling'
                  : ''}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-slate-400">Gross Institutional Turnover</div>
              <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                ₹{niftyNumber(fiiAnalytics.totalBuy + fiiAnalytics.totalSell)} Cr
              </div>
              <div className="text-[10.5px] text-slate-400">
                Buy ₹{niftyNumber(fiiAnalytics.totalBuy)} / Sell ₹{niftyNumber(fiiAnalytics.totalSell)}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-slate-400">Buy / Sell Aggression Ratio</div>
              <div className={`text-base font-bold ${fiiAnalytics.ratio >= 1 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {fiiAnalytics.ratio.toFixed(2)}x
              </div>
            </div>
          </div>
        )}

        {fiiRows.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
              <span>Institutional Gross Buy / Sell / Net Comparison (₹ Cr)</span>
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />Buy</span>
                <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" />Sell</span>
                <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm bg-blue-500 inline-block" />Net (+ / -)</span>
              </div>
            </div>
            <div className="w-full h-[190px]">
              <canvas ref={fiiCanvasRef} className="w-full h-full" />
            </div>
          </div>
        )}

        <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono text-left tabular-nums">
            <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2.5">Date</th>
                <th className="py-2 px-2.5">Category</th>
                <th className="py-2 px-2.5 text-right">Buy Value (₹ Cr)</th>
                <th className="py-2 px-2.5 text-right">Sell Value (₹ Cr)</th>
                <th className="py-2 px-2.5 text-right">Net Flow (₹ Cr)</th>
                <th className="py-2 px-2.5 text-right">Buy / Sell Ratio</th>
              </tr>
            </thead>
            <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
              {fiiRows.length ? (
                fiiRows.map((r, i) => {
                  const buy = Number(r.buyValue);
                  const sell = Number(r.sellValue);
                  const net = Number(r.netValue);
                  const ratio = Number.isFinite(buy) && Number.isFinite(sell) && sell > 0 ? buy / sell : null;
                  const cls = net > 0 ? 'text-emerald-600 dark:text-emerald-400' : net < 0 ? 'text-rose-600 dark:text-rose-400' : '';
                  return (
                    <tr key={`${r.date || ''}-${r.category || i}`} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                      <td className="py-2 px-2.5 text-slate-500">{displayCell(r.date)}</td>
                      <td className="py-2 px-2.5 font-bold text-slate-900 dark:text-slate-100">{displayCell(r.category)}</td>
                      <td className="py-2 px-2.5 text-right text-emerald-600 dark:text-emerald-400">{niftyNumber(r.buyValue)}</td>
                      <td className="py-2 px-2.5 text-right text-rose-600 dark:text-rose-400">{niftyNumber(r.sellValue)}</td>
                      <td className={`py-2 px-2.5 text-right font-bold ${cls}`}>
                        {Number.isFinite(net) && net > 0 ? '+' : ''}{niftyNumber(r.netValue)}
                      </td>
                      <td className="py-2 px-2.5 text-right text-slate-600 dark:text-slate-300">
                        {ratio != null ? `${ratio.toFixed(2)}x` : '—'}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    {fiiLoading ? 'Loading FII / DII institutional flows…' : 'Press Refresh FII/DII to load the latest flows.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  if (page === 'events') {
    const q = evtSearch.trim().toLowerCase();
    const catCounts: Record<'Results' | 'Dividend' | 'Fund Raising' | 'AGM / EGM' | 'Other', number> = {
      Results: 0,
      Dividend: 0,
      'Fund Raising': 0,
      'AGM / EGM': 0,
      Other: 0,
    };
    for (const r of evtRows) {
      catCounts[classifyEventPurpose(r.purpose || r.bm_desc || '')]++;
    }
    const filtered = evtRows.filter((r) => {
      if (evtCatFilter !== 'All' && classifyEventPurpose(r.purpose || r.bm_desc || '') !== evtCatFilter) return false;
      if (!q) return true;
      return Object.values(r).join(' ').toLowerCase().includes(q);
    });
    const groups = new Map<string, Record<string, string>[]>();
    filtered.forEach((r) => {
      const d = r.date || 'Date unavailable';
      if (!groups.has(d)) groups.set(d, []);
      groups.get(d)!.push(r);
    });
    const busiest = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0];

    return (
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Corporate Event &amp; Board Meeting Calendar</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Source: MarketAPI2 <code>/api/events</code> · Click any symbol to inspect daily chart &amp; technicals.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={loadEvents} disabled={evtLoading} className={primaryBtnCls}>
              <RefreshCw className={`w-3.5 h-3.5 ${evtLoading ? 'animate-spin' : ''}`} />
              <span>{evtLoading ? 'Loading…' : 'Refresh events'}</span>
            </button>
            <input
              type="search"
              value={evtSearch}
              onChange={(e) => setEvtSearch(e.target.value)}
              placeholder="Search symbol, company, purpose…"
              className={`${ctrlCls} w-56`}
            />
            <span className="text-[11px] font-mono text-slate-400">
              {filtered.length}{filtered.length < evtRows.length ? ` of ${evtRows.length}` : ''} events
              {busiest ? ` · Peak: ${busiest[0]} (${busiest[1].length})` : ''}
              {evtErr ? ` · Error: ${evtErr}` : evtAt ? ` · ${istStamp(evtAt)}` : ''}
            </span>
          </div>
        </div>

        {evtRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] font-mono">
            {(['All', 'Results', 'Dividend', 'Fund Raising', 'AGM / EGM', 'Other'] as const).map((cat) => {
              const count = cat === 'All' ? evtRows.length : catCounts[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setEvtCatFilter(cat)}
                  className={`px-2.5 py-1 rounded border cursor-pointer transition-colors ${
                    evtCatFilter === cat
                      ? 'border-blue-600 bg-blue-600 text-white font-bold'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>
        )}

        <div className="space-y-4">
          {filtered.length ? (
            [...groups].map(([date, items]) => (
              <div key={date} className="space-y-2">
                <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 border-b border-slate-100 dark:border-slate-800 pb-1">
                  {date} <span className="font-normal text-slate-400">· {items.length} event{items.length === 1 ? '' : 's'}</span>
                </h3>
                <div className="td-stagger-cards grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                  {items.map((r, i) => (
                    <article
                      key={`${r.symbol}-${i}`}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => r.symbol && onOpenNseStock(r.symbol)}
                          className="font-mono font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
                        >
                          {r.symbol}
                        </button>
                        <span className="text-[11px] text-slate-500 truncate">{r.company}</span>
                      </div>
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-200">{r.purpose || 'Company event'}</p>
                      {r.bm_desc && <p className="text-[11px] text-slate-400 line-clamp-2">{r.bm_desc}</p>}
                    </article>
                  ))}
                </div>
              </div>
            ))
          ) : (
            <p className="text-xs text-slate-400 py-8 text-center">
              {evtLoading ? 'Loading corporate event calendar…' : evtRows.length ? 'No matching events.' : 'No corporate events available.'}
            </p>
          )}
        </div>
      </section>
    );
  }

  if (page === 'preopen' || page === 'indexHistory') {
    const isPre = page === 'preopen';
    const rows = isPre ? preRows : ihRows;
    const empty = isPre ? preEmpty : ihEmpty;
    const loading = isPre ? preLoading : ihLoading;
    const err = isPre ? preErr : ihErr;
    const at = isPre ? preAt : ihAt;
    const q = (isPre ? preSearch : ihSearch).trim().toLowerCase();
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const shown = rows.filter((r) => !q || Object.values(r).join(' ').toLowerCase().includes(q));

    const preAnalytics = isPre && rows.length > 0 ? (() => {
      let up = 0;
      let dn = 0;
      let sumPct = 0;
      let cntPct = 0;
      let best: { sym: string; pct: number } | null = null;
      let worst: { sym: string; pct: number } | null = null;
      for (const r of rows) {
        const sym = String(r.symbol || r.Symbol || '').trim();
        const pct = Number(r.pChange ?? r.perChange ?? r.pct_change ?? r.change_pct);
        if (Number.isFinite(pct)) {
          if (pct > 0) up++;
          else if (pct < 0) dn++;
          sumPct += pct;
          cntPct++;
          if (sym && (!best || pct > best.pct)) best = { sym, pct };
          if (sym && (!worst || pct < worst.pct)) worst = { sym, pct };
        }
      }
      return { up, dn, total: rows.length, avgGap: cntPct ? sumPct / cntPct : 0, best, worst };
    })() : null;

    return (
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {isPre ? 'NSE Pre-Open Market Equilibrium' : 'NSE Index Historical Analytics'}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isPre
                ? 'Source: MarketAPI2 /api/preopen?key=… · Active during NSE Pre-Open session (09:00–09:08 IST).'
                : 'Source: MarketAPI2 /api/index_hist · Extracted drawdown, annualized volatility & trend curve.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {isPre ? (
              <div className="flex flex-wrap items-center gap-1">
                {['NIFTY', 'BANKNIFTY', 'FO', 'SME', 'ALL'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setPreKey(k);
                      loadPreopen(k);
                    }}
                    className={`px-2.5 py-1 rounded border font-mono text-[11px] font-semibold cursor-pointer ${
                      preKey === k
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>
            ) : (
              <>
                <input
                  type="text"
                  value={ihName}
                  onChange={(e) => setIhName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') loadIndexHistory(); }}
                  placeholder="e.g. NIFTY 50"
                  className={`${ctrlCls} w-36`}
                />
                <select
                  value={ihPreset}
                  onChange={(e) => {
                    const p = e.target.value;
                    setIhPreset(p);
                    if (p !== 'custom') {
                      const nextFrom = getCircularStart(p, ihFrom);
                      setIhFrom(nextFrom);
                      loadIndexHistory(ihName, nextFrom);
                    }
                  }}
                  className={ctrlCls}
                >
                  <option value="month">This month</option>
                  <option value="quarter">This quarter</option>
                  <option value="year">This year</option>
                  <option value="custom">Custom dates</option>
                </select>
                <input
                  type="date"
                  disabled={ihPreset !== 'custom'}
                  value={ihFrom}
                  onChange={(e) => {
                    setIhPreset('custom');
                    setIhFrom(e.target.value);
                  }}
                  className={`${ctrlCls} font-mono disabled:opacity-60`}
                />
                <input
                  type="date"
                  value={ihTo}
                  onChange={(e) => setIhTo(e.target.value)}
                  className={`${ctrlCls} font-mono`}
                />
              </>
            )}
            <button
              type="button"
              onClick={() => (isPre ? loadPreopen() : loadIndexHistory())}
              disabled={loading}
              className={primaryBtnCls}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Loading…' : isPre ? 'Refresh' : 'Load'}</span>
            </button>
            <input
              type="search"
              value={isPre ? preSearch : ihSearch}
              onChange={(e) => (isPre ? setPreSearch : setIhSearch)(e.target.value)}
              placeholder="Search rows…"
              className={`${ctrlCls} w-40`}
            />
            <span className="text-[11px] font-mono text-slate-400">
              {shown.length}{q ? ` of ${rows.length}` : ''} rows
              {err ? ` · Error: ${err}` : at ? ` · ${istStamp(at)}` : ''}
            </span>
          </div>
        </div>
        {!isPre && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">Quick select:</span>
            {INDEX_HIST_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setIhName(preset);
                  loadIndexHistory(preset);
                }}
                className={`px-2 py-0.5 rounded border font-mono cursor-pointer transition-colors ${
                  ihName === preset
                    ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-50/50 dark:bg-blue-950/30'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        )}
        {isPre && preAnalytics && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
            <div>
              <div className="text-[10.5px] text-slate-400">Pre-Open Breadth ({preAnalytics.total})</div>
              <div className="font-bold">
                <span className="text-emerald-600 dark:text-emerald-400">{preAnalytics.up} Gap Up</span> ·{' '}
                <span className="text-rose-600 dark:text-rose-400">{preAnalytics.dn} Gap Down</span>
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-slate-400">Average Indicative Gap</div>
              <div className={`font-bold ${preAnalytics.avgGap >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {preAnalytics.avgGap >= 0 ? '+' : ''}{preAnalytics.avgGap.toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-slate-400">Strongest Gap Up</div>
              <div className="font-bold text-emerald-600 dark:text-emerald-400">
                {preAnalytics.best ? (
                  <button type="button" onClick={() => onOpenNseStock(preAnalytics.best!.sym)} className="hover:underline cursor-pointer">
                    {preAnalytics.best.sym} +{preAnalytics.best.pct.toFixed(2)}%
                  </button>
                ) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-slate-400">Weakest Gap Down</div>
              <div className="font-bold text-rose-600 dark:text-rose-400">
                {preAnalytics.worst ? (
                  <button type="button" onClick={() => onOpenNseStock(preAnalytics.worst!.sym)} className="hover:underline cursor-pointer">
                    {preAnalytics.worst.sym} {preAnalytics.worst.pct.toFixed(2)}%
                  </button>
                ) : '—'}
              </div>
            </div>
          </div>
        )}
        {!isPre && ihExtracted && (
          <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs font-mono tabular-nums">
              <div>
                <div className="text-[10.5px] text-slate-400">Period Return ({ihExtracted.sessions}d)</div>
                <div className={`font-bold ${ihExtracted.retPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {ihExtracted.retPct >= 0 ? '+' : ''}{ihExtracted.retPct.toFixed(2)}%
                </div>
              </div>
              <div>
                <div className="text-[10.5px] text-slate-400">Latest / Start Close</div>
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  {niftyNumber(ihExtracted.last)} / {niftyNumber(ihExtracted.first)}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] text-slate-400">Range (Peak / Trough)</div>
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  {niftyNumber(ihExtracted.peak)} / {niftyNumber(ihExtracted.trough)}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] text-slate-400">Max Drawdown · Win Days</div>
                <div className="font-bold text-rose-600 dark:text-rose-400">
                  {ihExtracted.maxDd.toFixed(2)}%{' '}
                  <span className="text-slate-500 font-normal">({ihExtracted.upDays}/{Math.max(1, ihExtracted.sessions - 1)})</span>
                </div>
              </div>
              <div>
                <div className="text-[10.5px] text-slate-400">Ann. Vol · Avg Range</div>
                <div className="font-bold text-blue-600 dark:text-blue-400">
                  {ihExtracted.annVolPct.toFixed(1)}% · {ihExtracted.avgSwingPct.toFixed(2)}%
                </div>
              </div>
            </div>
            <div className="w-full h-[175px]">
              <canvas ref={ihCanvasRef} className="w-full h-full" />
            </div>
          </div>
        )}
        <div className="overflow-x-auto max-h-[70vh] border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono text-left tabular-nums">
            {cols.length > 0 && (
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  {cols.map((k) => (
                    <th key={k} className="py-2 px-2.5">
                      {k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
              {shown.length ? (
                shown.slice(0, 400).map((r, i) => (
                  <tr key={`${page}-${isPre ? preKey : ihName}-${i}`} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                    {cols.map((k) => {
                      const val = displayCell(r[k]);
                      const isSym = isPre && /^symbol$/i.test(k) && val !== '—';
                      return (
                        <td key={k} className="py-1.5 px-2.5">
                          {isSym ? (
                            <button
                              type="button"
                              onClick={() => onOpenNseStock(val)}
                              className="font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                            >
                              {val}
                            </button>
                          ) : (
                            val
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={Math.max(1, cols.length)} className="py-10 text-center text-slate-400 space-y-1">
                    {loading ? (
                      <div>Loading {isPre ? 'pre-open order book' : 'index historical sessions'}…</div>
                    ) : rows.length ? (
                      <div>No matching rows.</div>
                    ) : empty ? (
                      isPre ? (
                        <>
                          <div className="font-semibold text-slate-600 dark:text-slate-300">
                            NSE Pre-Open feed returned HTTP 204 (Market outside pre-open matching window)
                          </div>
                          <div className="text-[11px]">
                            NSE Pre-Open Call Auction runs Monday–Friday 09:00 to 09:08 IST. Switch segments or check back during session open.
                          </div>
                        </>
                      ) : (
                        <div>No index-history records for this date range.</div>
                      )
                    ) : (
                      <div>Press Refresh to fetch data.</div>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  /* 14. Constituents (page === 'nseCons') */
  const cq = consQuery.trim().toLowerCase();
  const consFiltered = rawConsRows.filter((r) => !cq || consCols.slice(0, 2).some((k) => String(r[k] || '').toLowerCase().includes(cq)));
  const consSorted = consSort.key && consCols.includes(consSort.key)
    ? [...consFiltered].sort((a, b) => {
        const sk = consSort.key!;
        const x = a[sk], y = b[sk];
        const nx = x !== '' && x != null && Number.isFinite(Number(x));
        const ny = y !== '' && y != null && Number.isFinite(Number(y));
        return consSort.dir * (nx && ny ? Number(x) - Number(y) : String(x).localeCompare(String(y)));
      })
    : consFiltered;

  return (
    <section className="td-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Index Constituents &amp; Weights</h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Source: MarketAPI2 <code>/api/index_constituents</code>. Click any stock to inspect under NSE → NSE Daily.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={consIdx}
            onChange={(e) => {
              const next = e.target.value;
              setConsIdx(next);
              setConsSort({ key: null, dir: 1 });
              loadCons(next, false);
            }}
            className={ctrlCls}
          >
            {CONS_INDICES.map((idx) => (
              <option key={idx} value={idx}>{idx}</option>
            ))}
          </select>
          <input
            type="search"
            value={consQuery}
            onChange={(e) => setConsQuery(e.target.value)}
            placeholder="Filter stock…"
            className={`${ctrlCls} w-40`}
          />
          <button
            type="button"
            onClick={() => loadCons(consIdx, true)}
            disabled={consLoading}
            className={primaryBtnCls}
          >
            {rawConsRows.length ? 'Refresh' : 'Load'}
          </button>
          <span className="text-[11px] font-mono text-slate-400">
            {rawConsRows.length
              ? `${consSorted.length}${consSorted.length < rawConsRows.length ? ' of ' + rawConsRows.length : ''} stocks · ${consIdx} · ${istStamp(cachedCons.at)}`
              : consLoading
                ? 'Loading…'
                : consErr
                  ? `Failed: ${consErr}`
                  : `Press Load to fetch ${consIdx}.`}
          </span>
        </div>
      </div>

      {consSummary && (
        <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
            <div className="space-y-1">
              <div className="text-[10.5px] text-slate-400">Constituent Breadth · Turnover</div>
              <div className="font-bold">
                <span className="text-emerald-600 dark:text-emerald-400">{consSummary.up} Up</span> ·{' '}
                <span className="text-rose-600 dark:text-rose-400">{consSummary.dn} Down</span>
                {consSummary.totalVal > 0 && (
                  <span className="text-slate-500 font-normal"> · ₹{consSummary.totalVal.toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr</span>
                )}
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                <span style={{ width: `${(consSummary.up / Math.max(1, consSummary.total)) * 100}%` }} className="bg-emerald-500 h-full" />
                <span style={{ width: `${(consSummary.dn / Math.max(1, consSummary.total)) * 100}%` }} className="bg-rose-500 h-full" />
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[10.5px] text-emerald-600 dark:text-emerald-400 font-semibold">Top Gainers</div>
              <div className="flex flex-wrap gap-x-2.5 gap-y-0.5">
                {consSummary.gainers.map((g) => (
                  <button key={g.sym} type="button" onClick={() => onOpenNseStock(g.sym)} className="hover:underline cursor-pointer">
                    <b className="text-slate-800 dark:text-slate-100">{g.sym}</b>{' '}
                    <span className="text-emerald-600 dark:text-emerald-400">+{g.pchange.toFixed(2)}%</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[10.5px] text-rose-600 dark:text-rose-400 font-semibold">Top Losers</div>
              <div className="flex flex-wrap gap-x-2.5 gap-y-0.5">
                {consSummary.losers.map((l) => (
                  <button key={l.sym} type="button" onClick={() => onOpenNseStock(l.sym)} className="hover:underline cursor-pointer">
                    <b className="text-slate-800 dark:text-slate-100">{l.sym}</b>{' '}
                    <span className="text-rose-600 dark:text-rose-400">{l.pchange.toFixed(2)}%</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[10.5px] text-blue-600 dark:text-blue-400 font-semibold">
                Top Weightage Drivers {consSummary.top5Sum > 0 ? `(Top5: ${consSummary.top5Sum.toFixed(1)}%)` : ''}
              </div>
              <div className="flex flex-wrap gap-x-2.5 gap-y-0.5">
                {consSummary.drivers.map((d) => (
                  <button key={d.sym} type="button" onClick={() => onOpenNseStock(d.sym)} className="hover:underline cursor-pointer">
                    <b className="text-slate-800 dark:text-slate-100">{d.sym}</b>{' '}
                    <span className={d.pchange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                      {d.wt.toFixed(1)}% ({d.pchange >= 0 ? '+' : ''}{d.pchange.toFixed(1)}%)
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {consSummary.topWeights.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                <span>
                  Top-10 Index Weightage Concentration ({consSummary.top10Sum.toFixed(1)}% of index)
                </span>
                <span>Bar color = Constituent day direction</span>
              </div>
              <div className="w-full h-[148px]">
                <canvas ref={consCanvasRef} className="w-full h-full" />
              </div>
            </div>
          )}
        </div>
      )}

      <div className="overflow-x-auto max-h-[70vh] border border-slate-100 dark:border-slate-800 rounded-lg">
        <table className="w-full text-xs font-mono text-left tabular-nums">
          {consCols.length > 0 && (
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                {consCols.map((k) => {
                  const isNum = rawConsRows[0]?.[k] !== '' && Number.isFinite(Number(rawConsRows[0]?.[k]));
                  return (
                    <th
                      key={k}
                      onClick={() =>
                        setConsSort((prev) => ({
                          key: k,
                          dir: prev.key === k ? -prev.dir : 1,
                        }))
                      }
                      className={`py-2 px-2.5 cursor-pointer select-none ${isNum ? 'text-right' : ''}`}
                    >
                      {k.replace(/([a-z])([A-Z])/g, '$1 $2')}
                      {consSort.key === k ? (consSort.dir > 0 ? ' ▲' : ' ▼') : ''}
                    </th>
                  );
                })}
              </tr>
            </thead>
          )}
          <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
            {consSorted.length ? (
              consSorted.map((r, i) => {
                const sy = symKey ? String(r[symKey]).trim() : '';
                const clickable = /^[A-Z0-9&-]+$/.test(sy);
                return (
                  <tr
                    key={`${consIdx}-${sy}-${i}`}
                    onClick={() => clickable && onOpenNseStock(sy)}
                    className={clickable ? 'hover:bg-blue-50/50 dark:hover:bg-blue-950/30 cursor-pointer' : ''}
                  >
                    {consCols.map((k) => {
                      const v = r[k];
                      const isNum = v !== '' && v != null && Number.isFinite(Number(v));
                      if (!isNum) {
                        return (
                          <td key={k} className={`py-1.5 px-2.5 ${k === symKey ? 'font-bold text-blue-600 dark:text-blue-400' : ''}`}>
                            {v ?? ''}
                          </td>
                        );
                      }
                      const n = Number(v);
                      const isPct = /pchange|percent|perchange|change|chg|%/i.test(k);
                      const isWt = /^weightage$/i.test(k);
                      const cls = isPct ? (n > 0 ? 'text-emerald-600 dark:text-emerald-400' : n < 0 ? 'text-rose-600 dark:text-rose-400' : '') : '';
                      return (
                        <td key={k} className={`py-1.5 px-2.5 text-right ${cls}`}>
                          {isWt ? (
                            <div className="inline-flex items-center justify-end gap-2">
                              <span className="w-14 h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden inline-block">
                                <span style={{ width: `${Math.min(100, Math.max(0, n * 6))}%` }} className="block h-full bg-blue-500" />
                              </span>
                              <span>{n.toFixed(2)}%</span>
                            </div>
                          ) : (
                            <>
                              {isPct && n > 0 ? '+' : ''}
                              {niftyNumber(v)}
                            </>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={Math.max(1, consCols.length)} className="py-8 text-center text-slate-400">
                  {rawConsRows.length
                    ? 'No stock matches.'
                    : consLoading
                      ? 'Loading constituents…'
                      : consErr
                        ? `Could not load: ${consErr}`
                        : `Press Load to fetch ${consIdx}. NSE data is fetched only when you ask.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};
