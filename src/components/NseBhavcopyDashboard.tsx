import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Search,
  ArrowUpRight,
  ArrowDownRight,
} from 'lucide-react';
import { PageSheetTable } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { BHAVCOPY_BASE } from '../services/marketApi';
import { bhavcopyDatePath, istStamp, localISODate, niftyNumber, parseCSV } from '../utils/format';

interface NseBhavcopyDashboardProps {
  theme?: string;
  onOpenNseStock: (sym: string) => void;
  onCacheConstituents?: (items: { sym: string; name: string }[]) => void;
}

type ScannerTab =
  | 'all'
  | 'movers'
  | 'accum'
  | 'distrib'
  | 'churn'
  | 'ticket'
  | 'closingHi'
  | 'gaps';

type SortCol =
  | 'symbol'
  | 'close'
  | 'pct'
  | 'gapPct'
  | 'vwapDiff'
  | 'dayPos'
  | 'rangePct'
  | 'turnoverCr'
  | 'avgTradeK'
  | 'trades'
  | 'delivQty'
  | 'delivPct'
  | 'delivCr';

interface BhavRow {
  symbol: string;
  series: string;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  close: number;
  avgPrice: number;
  volume: number;
  turnoverLacs: number;
  turnoverCr: number;
  trades: number;
  delivQty: number;
  delivPct: number;
  // Derived analytics
  chg: number;
  pct: number;
  gapPct: number;
  intradayPct: number;
  dayPos: number | null;
  rangePct: number;
  vwapDiff: number | null;
  avgTradeK: number; // average ₹ in thousands per trade
  delivCr: number; // estimated delivery turnover in ₹ Cr
}

interface ReturnBucket {
  id: number;
  label: string;
  min: number; // inclusive
  max: number; // exclusive
  count: number;
  isUp: boolean;
}

const BUCKET_DEFS: { label: string; min: number; max: number; isUp: boolean }[] = [
  { label: '<-7%', min: -Infinity, max: -7, isUp: false },
  { label: '-7..-5', min: -7, max: -5, isUp: false },
  { label: '-5..-3', min: -5, max: -3, isUp: false },
  { label: '-3..-1', min: -3, max: -1, isUp: false },
  { label: '-1..0', min: -1, max: 0, isUp: false },
  { label: '0..+1', min: 0, max: 1, isUp: true },
  { label: '+1..+3', min: 1, max: 3, isUp: true },
  { label: '+3..+5', min: 3, max: 5, isUp: true },
  { label: '+5..+7', min: 5, max: 7, isUp: true },
  { label: '>+7%', min: 7, max: Infinity, isUp: true },
];

function latestWeekdayIso(base = new Date()): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  while (d.getDay() === 0 || d.getDay() === 6) {
    d.setDate(d.getDate() - 1);
  }
  return localISODate(d);
}

function stepWeekdayIso(iso: string, delta: -1 | 1): string {
  const [y, m, day] = iso.split('-').map(Number);
  if (!y || !m || !day) return iso;
  const d = new Date(y, m - 1, day);
  do {
    d.setDate(d.getDate() + delta);
  } while (d.getDay() === 0 || d.getDay() === 6);
  return localISODate(d);
}

function nNum(v: unknown): number {
  if (v == null || v === '' || v === '-' || v === 'NA' || v === 'NaN') return NaN;
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : NaN;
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

function fmtCr(cr: number): string {
  if (!Number.isFinite(cr)) return '—';
  if (cr >= 1000) return `₹${cr.toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
  if (cr >= 10) return `₹${cr.toFixed(1)} Cr`;
  return `₹${cr.toFixed(2)} Cr`;
}

function fmtTicket(k: number): string {
  if (!Number.isFinite(k) || k <= 0) return '—';
  if (k >= 100) return `₹${(k / 100).toFixed(2)}L`;
  return `₹${k.toFixed(1)}k`;
}

export const NseBhavcopyDashboard: React.FC<NseBhavcopyDashboardProps> = ({
  theme,
  onOpenNseStock,
  onCacheConstituents,
}) => {
  const [bhavDate, setBhavDate] = useState<string>(() => latestWeekdayIso());
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [loadedDatePath, setLoadedDatePath] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // Interactive filters & scanners
  const [scanner, setScanner] = useState<ScannerTab>('all');
  const [seriesFilter, setSeriesFilter] = useState<'ALL' | 'EQ' | 'BE'>('ALL');
  const [minTurnoverCr, setMinTurnoverCr] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeBucketId, setActiveBucketId] = useState<number | null>(null);
  const [sortCol, setSortCol] = useState<SortCol>('turnoverCr');
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  const [rowLimit, setRowLimit] = useState<number>(150);

  // Canvas refs & hover states
  const histCanvasRef = useRef<HTMLCanvasElement>(null);
  const scatterCanvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverBucketId, setHoverBucketId] = useState<number | null>(null);
  const [scatterHoverSym, setScatterHoverSym] = useState<string | null>(null);
  const didAutoFallbackRef = useRef(false);

  const fetchDateRows = useCallback(async (iso: string) => {
    const path = bhavcopyDatePath(iso);
    if (!path) throw new Error('Select a valid date.');
    const r = await fetch(BHAVCOPY_BASE + encodeURIComponent(path), { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const rows = parseCSV(await r.text()).filter((x) => String(x.symbol || '').trim());
    if (!rows.length || !('close' in rows[0])) {
      throw new Error('No bhavcopy rows available for this date.');
    }
    return { rows, path };
  }, []);

  const loadBhavcopy = useCallback(
    async (targetIso: string, allowAutoFallback = false) => {
      setLoading(true);
      setErrMsg('');
      let tryIso = targetIso;
      const attempts = allowAutoFallback ? 4 : 1;
      let lastErr = '';

      for (let i = 0; i < attempts; i++) {
        try {
          const { rows, path } = await fetchDateRows(tryIso);
          setRawRows(rows);
          setLoadedDatePath(path);
          setLoadedAt(Date.now());
          if (tryIso !== targetIso) setBhavDate(tryIso);
          if (onCacheConstituents) {
            onCacheConstituents(
              rows
                .map((r) => String(r.symbol || '').trim())
                .filter((s) => /^[A-Z0-9&-]+$/.test(s))
                .slice(0, 2000)
                .map((s) => ({ sym: s, name: 'NSE Equity' }))
            );
          }
          setLoading(false);
          return;
        } catch (e) {
          lastErr = e instanceof Error ? e.message : 'Request failed';
          if (allowAutoFallback && i < attempts - 1) {
            tryIso = stepWeekdayIso(tryIso, -1);
          }
        }
      }

      setRawRows([]);
      setErrMsg(lastErr || 'Failed to load bhavcopy');
      setLoading(false);
    },
    [fetchDateRows, onCacheConstituents]
  );

  // Auto-load on mount once
  useEffect(() => {
    if (!didAutoFallbackRef.current) {
      didAutoFallbackRef.current = true;
      loadBhavcopy(bhavDate, true);
    }
  }, [bhavDate, loadBhavcopy]);

  // Parse & compute derived analytics per Bhavcopy row
  const extractedRows = useMemo<BhavRow[]>(() => {
    const out: BhavRow[] = [];
    for (const r of rawRows) {
      const symbol = String(r.symbol || '').trim();
      const series = String(r.series || '').trim().toUpperCase();
      const prevClose = nNum(r.prev_close);
      const open = nNum(r.open);
      const high = nNum(r.high);
      const low = nNum(r.low);
      const close = nNum(r.close);
      if (!symbol || !Number.isFinite(close) || close <= 0) continue;

      const avgPrice = nNum(r.avg_price);
      const volume = Math.max(0, nNum(r.volume) || 0);
      const turnoverLacs = Math.max(0, nNum(r.turnover_lacs) || 0);
      const turnoverCr = turnoverLacs / 100;
      const trades = Math.max(0, nNum(r.trades) || 0);
      const delivQty = Math.max(0, nNum(r.delivery_qty) || 0);
      const delivPctRaw = nNum(r.delivery_pct);
      const delivPct = Number.isFinite(delivPctRaw)
        ? Math.min(100, Math.max(0, delivPctRaw))
        : volume > 0 && delivQty > 0
          ? Math.min(100, (delivQty / volume) * 100)
          : 0;

      const basePrev = Number.isFinite(prevClose) && prevClose > 0 ? prevClose : open;
      const chg = Number.isFinite(basePrev) && basePrev > 0 ? close - basePrev : 0;
      const pct = Number.isFinite(basePrev) && basePrev > 0 ? (chg / basePrev) * 100 : 0;
      const gapPct =
        Number.isFinite(open) && Number.isFinite(prevClose) && prevClose > 0
          ? ((open - prevClose) / prevClose) * 100
          : 0;
      const intradayPct =
        Number.isFinite(open) && open > 0 ? ((close - open) / open) * 100 : 0;
      const dayPos =
        Number.isFinite(high) && Number.isFinite(low) && high > low
          ? Math.min(100, Math.max(0, ((close - low) / (high - low)) * 100))
          : null;
      const rangePct =
        Number.isFinite(high) && Number.isFinite(low) && low > 0
          ? ((high - low) / low) * 100
          : 0;
      const vwapDiff =
        Number.isFinite(avgPrice) && avgPrice > 0
          ? ((close - avgPrice) / avgPrice) * 100
          : null;
      const avgTradeK = trades > 0 && turnoverLacs > 0 ? (turnoverLacs * 100) / trades : 0;
      const delivCr = turnoverCr * (delivPct / 100);

      out.push({
        symbol,
        series,
        prevClose: Number.isFinite(prevClose) ? prevClose : close,
        open: Number.isFinite(open) ? open : close,
        high: Number.isFinite(high) ? high : close,
        low: Number.isFinite(low) ? low : close,
        close,
        avgPrice: Number.isFinite(avgPrice) ? avgPrice : close,
        volume,
        turnoverLacs,
        turnoverCr,
        trades,
        delivQty,
        delivPct,
        chg,
        pct,
        gapPct,
        intradayPct,
        dayPos,
        rangePct,
        vwapDiff,
        avgTradeK,
        delivCr,
      });
    }
    return out;
  }, [rawRows]);

  // Series breakdown
  const seriesRows = useMemo(() => {
    if (seriesFilter === 'ALL') return extractedRows;
    return extractedRows.filter((r) => r.series === seriesFilter);
  }, [extractedRows, seriesFilter]);

  const bhavSheetTables = useMemo<PageSheetTable[]>(() => {
    return [
      {
        tabName: 'NSE - Bhavcopy',
        description: `NSE Bhavcopy (${loadedDatePath || bhavDate}, ${seriesRows.length} rows)`,
        headers: [
          'Date',
          'Symbol',
          'Series',
          'PrevClose',
          'Open',
          'High',
          'Low',
          'Close',
          'AvgPrice',
          'ChgPct',
          'GapPct',
          'Volume',
          'TurnoverCr',
          'Trades',
          'DeliveryQty',
          'DeliveryPct',
          'DeliveryCr',
        ],
        rows: seriesRows.slice(0, 2000).map((r) => [
          loadedDatePath || bhavDate,
          r.symbol,
          r.series,
          r.prevClose,
          r.open,
          r.high,
          r.low,
          r.close,
          r.avgPrice,
          Number(r.pct.toFixed(2)),
          Number(r.gapPct.toFixed(2)),
          r.volume,
          Number(r.turnoverCr.toFixed(2)),
          r.trades,
          r.delivQty,
          Number(r.delivPct.toFixed(2)),
          Number(r.delivCr.toFixed(2)),
        ]),
      },
    ];
  }, [seriesRows, loadedDatePath, bhavDate]);

  usePublishPageSheet('nseBhavcopy', bhavSheetTables);

  // Market-wide KPIs & Extremes
  const marketStats = useMemo(() => {
    const n = seriesRows.length;
    let up = 0;
    let dn = 0;
    let flat = 0;
    let aboveVwap = 0;
    let closeNearHi = 0;
    let totalTurnoverCr = 0;
    let totalDelivCr = 0;
    let totalTrades = 0;
    let accumCount = 0;
    let churnCount = 0;
    let gapUpCount = 0;
    let gapDnCount = 0;
    let eqCount = 0;
    let beCount = 0;

    let topGainer: BhavRow | null = null;
    let topLoser: BhavRow | null = null;
    let topTurnover: BhavRow | null = null;
    let topDelivVal: BhavRow | null = null;

    const pcts: number[] = [];

    for (const r of seriesRows) {
      if (r.series === 'EQ') eqCount++;
      else if (r.series === 'BE') beCount++;

      if (r.pct > 0.01) up++;
      else if (r.pct < -0.01) dn++;
      else flat++;

      pcts.push(r.pct);
      if (r.vwapDiff != null && r.vwapDiff > 0) aboveVwap++;
      if (r.dayPos != null && r.dayPos >= 80) closeNearHi++;
      totalTurnoverCr += r.turnoverCr;
      totalDelivCr += r.delivCr;
      totalTrades += r.trades;

      if (r.delivPct >= 60 && r.pct >= 1 && r.turnoverCr >= 5) accumCount++;
      if (r.delivPct < 25 && r.turnoverCr >= 20) churnCount++;
      if (r.gapPct >= 2) gapUpCount++;
      if (r.gapPct <= -2) gapDnCount++;

      // For top gainer/loser require meaningful liquidity (>= ₹1 Cr) if available
      if (r.turnoverCr >= 1) {
        if (!topGainer || r.pct > topGainer.pct) topGainer = r;
        if (!topLoser || r.pct < topLoser.pct) topLoser = r;
      }
      if (!topTurnover || r.turnoverCr > topTurnover.turnoverCr) topTurnover = r;
      if (!topDelivVal || r.delivCr > topDelivVal.delivCr) topDelivVal = r;
    }

    if (!topGainer && seriesRows.length) {
      topGainer = [...seriesRows].sort((a, b) => b.pct - a.pct)[0];
    }
    if (!topLoser && seriesRows.length) {
      topLoser = [...seriesRows].sort((a, b) => a.pct - b.pct)[0];
    }

    pcts.sort((a, b) => a - b);
    const medianPct = pcts.length ? pcts[Math.floor(pcts.length / 2)] : 0;
    const aggDelivPct = totalTurnoverCr > 0 ? (totalDelivCr / totalTurnoverCr) * 100 : 0;
    const avgTicketK = totalTrades > 0 ? (totalTurnoverCr * 10000) / totalTrades : 0;

    return {
      n,
      eqCount,
      beCount,
      up,
      dn,
      flat,
      advPct: n > 0 ? (up / n) * 100 : 0,
      aboveVwapPct: n > 0 ? (aboveVwap / n) * 100 : 0,
      closeNearHi,
      totalTurnoverCr,
      totalDelivCr,
      aggDelivPct,
      totalTrades,
      avgTicketK,
      accumCount,
      churnCount,
      gapUpCount,
      gapDnCount,
      medianPct,
      topGainer,
      topLoser,
      topTurnover,
      topDelivVal,
    };
  }, [seriesRows]);

  // Histogram Return Buckets
  const buckets = useMemo<ReturnBucket[]>(() => {
    const out: ReturnBucket[] = BUCKET_DEFS.map((d, id) => ({
      id,
      label: d.label,
      min: d.min,
      max: d.max,
      count: 0,
      isUp: d.isUp,
    }));
    for (const r of seriesRows) {
      const b = out.find((x) => r.pct >= x.min && r.pct < x.max);
      if (b) b.count++;
    }
    return out;
  }, [seriesRows]);

  // Scatter Matrix: Top 160 active stocks by Turnover
  const scatterPoints = useMemo(() => {
    return [...seriesRows]
      .filter((r) => r.turnoverCr > 0.25 && r.trades > 10)
      .sort((a, b) => b.turnoverCr - a.turnoverCr)
      .slice(0, 160);
  }, [seriesRows]);

  const scatterHoverRow = useMemo(
    () => (scatterHoverSym ? scatterPoints.find((p) => p.symbol === scatterHoverSym) || null : null),
    [scatterPoints, scatterHoverSym]
  );

  // Mover showcase boards (Top 8 Gainers & Top 8 Losers with liquidity >= ₹2 Cr)
  const moversBoard = useMemo(() => {
    const liquid = seriesRows.filter((r) => r.turnoverCr >= 2);
    const pool = liquid.length >= 16 ? liquid : seriesRows;
    const sorted = [...pool].sort((a, b) => b.pct - a.pct);
    return {
      gainers: sorted.slice(0, 8),
      losers: [...sorted].reverse().slice(0, 8),
    };
  }, [seriesRows]);

  // Canvas 1: Return Distribution Histogram
  useEffect(() => {
    const cv = histCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(260, host.clientWidth || 500);
      const H = 220;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const C = getCssPalette();
      if (!seriesRows.length) {
        g.fillStyle = C.mute;
        g.font = '11px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(loading ? 'Loading NSE Bhavcopy…' : 'No distribution data', W / 2, H / 2);
        return;
      }

      const pad = { l: 38, r: 12, t: 22, b: 28 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(60, H - pad.t - pad.b);
      const maxC = Math.max(1, ...buckets.map((b) => b.count));

      // Horizontal baseline grid
      g.strokeStyle = C.line;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(pad.l, pad.t + ph);
      g.lineTo(pad.l + pw, pad.t + ph);
      g.moveTo(pad.l, pad.t + ph * 0.5);
      g.lineTo(pad.l + pw, pad.t + ph * 0.5);
      g.stroke();

      g.fillStyle = C.mute;
      g.font = '9.5px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      g.fillText(String(maxC), pad.l - 5, pad.t + 4);
      g.fillText(String(Math.round(maxC / 2)), pad.l - 5, pad.t + ph * 0.5);
      g.fillText('0', pad.l - 5, pad.t + ph);

      // Zero divider line between -1..0 (id 4) and 0..+1 (id 5)
      const zeroX = pad.l + pw * 0.5;
      g.strokeStyle = C.mute;
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(zeroX, pad.t);
      g.lineTo(zeroX, pad.t + ph);
      g.stroke();
      g.setLineDash([]);

      const slotW = pw / buckets.length;
      const barW = Math.max(10, slotW * 0.68);

      buckets.forEach((b, i) => {
        const cx = pad.l + i * slotW + slotW / 2;
        const h = (b.count / maxC) * (ph - 4);
        const y = pad.t + ph - h;
        const isSel = activeBucketId === b.id;
        const isHov = hoverBucketId === b.id;

        if (isSel || isHov) {
          g.fillStyle = C.grid;
          g.fillRect(pad.l + i * slotW, pad.t, slotW, ph);
        }

        g.fillStyle = b.isUp ? C.up : C.down;
        g.globalAlpha = activeBucketId != null && !isSel ? 0.35 : isSel || isHov ? 1 : 0.8;
        g.fillRect(cx - barW / 2, y, barW, h);
        g.globalAlpha = 1;

        if (isSel) {
          g.strokeStyle = C.tx;
          g.lineWidth = 1.2;
          g.strokeRect(cx - barW / 2, y, barW, h);
        }

        if (b.count > 0) {
          g.fillStyle = C.tx;
          g.font = '600 9.5px "JetBrains Mono", monospace';
          g.textAlign = 'center';
          g.textBaseline = 'bottom';
          g.fillText(String(b.count), cx, Math.max(pad.t + 10, y - 2));
        }

        g.fillStyle = isSel ? C.tx : C.mute;
        g.font = `${isSel ? '700' : '500'} 9px "JetBrains Mono", monospace`;
        g.textAlign = 'center';
        g.textBaseline = 'top';
        g.fillText(b.label, cx, pad.t + ph + 6);
      });
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [buckets, seriesRows.length, activeBucketId, hoverBucketId, loading, theme]);

  // Canvas 2: Turnover vs Delivery % Quadrant Scatter (Top 160 active)
  useEffect(() => {
    const cv = scatterCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(260, host.clientWidth || 500);
      const H = 220;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const C = getCssPalette();
      if (scatterPoints.length < 2) {
        g.fillStyle = C.mute;
        g.font = '11px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(loading ? 'Mapping turnover vs delivery…' : 'Not enough active symbols', W / 2, H / 2);
        return;
      }

      const pad = { l: 42, r: 16, t: 18, b: 26 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(60, H - pad.t - pad.b);

      const logs = scatterPoints.map((p) => Math.log10(Math.max(0.25, p.turnoverCr)));
      const minLog = Math.min(...logs) - 0.1;
      const maxLog = Math.max(...logs) + 0.1;
      const xOf = (cr: number) =>
        pad.l + ((Math.log10(Math.max(0.25, cr)) - minLog) / Math.max(0.2, maxLog - minLog)) * pw;
      const yOf = (deliv: number) => pad.t + ph - (Math.min(100, Math.max(0, deliv)) / 100) * ph;

      // Grid & 50% Delivery Threshold Line
      const y50 = yOf(50);
      const y25 = yOf(25);
      g.strokeStyle = C.line;
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      g.beginPath();
      g.moveTo(pad.l, y50);
      g.lineTo(pad.l + pw, y50);
      g.moveTo(pad.l, y25);
      g.lineTo(pad.l + pw, y25);
      g.stroke();
      g.setLineDash([]);

      // Border frame bottom & left
      g.strokeStyle = C.line;
      g.beginPath();
      g.moveTo(pad.l, pad.t);
      g.lineTo(pad.l, pad.t + ph);
      g.lineTo(pad.l + pw, pad.t + ph);
      g.stroke();

      // Zone labels
      g.font = '600 9px "JetBrains Mono", monospace';
      g.fillStyle = C.acc2;
      g.textAlign = 'right';
      g.textBaseline = 'top';
      g.fillText('DELIVERY ACCUMULATION / DISTR (≥50%)', pad.l + pw - 4, pad.t + 2);
      g.fillStyle = C.acc;
      g.textBaseline = 'bottom';
      g.fillText('INTRADAY CHURN (<25%)', pad.l + pw - 4, pad.t + ph - 2);

      // Y ticks
      g.fillStyle = C.mute;
      g.font = '9.5px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      for (const lv of [0, 25, 50, 75, 100]) {
        g.fillText(`${lv}%`, pad.l - 5, yOf(lv));
      }

      // X ticks
      const tickVals = [10, 50, 250, 1000, 3000].filter(
        (v) => Math.log10(v) >= minLog && Math.log10(v) <= maxLog
      );
      g.textAlign = 'center';
      g.textBaseline = 'top';
      for (const tv of tickVals) {
        g.fillText(`₹${tv}Cr`, xOf(tv), pad.t + ph + 6);
      }

      // Dots (draw largest turnover last or hover on top)
      for (let i = scatterPoints.length - 1; i >= 0; i--) {
        const pt = scatterPoints[i];
        const x = xOf(pt.turnoverCr);
        const y = yOf(pt.delivPct);
        const isHov = pt.symbol === scatterHoverSym;
        const r = isHov ? 6 : pt.avgTradeK >= 60 ? 4.4 : 3.1;
        g.fillStyle = pt.pct > 0.05 ? C.up : pt.pct < -0.05 ? C.down : C.mute;
        g.globalAlpha = isHov ? 1 : 0.72;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = 1;

        if (isHov || i < 4) {
          g.font = '600 9px "JetBrains Mono", monospace';
          g.fillStyle = C.tx;
          g.textAlign = x > pad.l + pw * 0.78 ? 'right' : 'left';
          g.textBaseline = 'middle';
          g.fillText(pt.symbol, x > pad.l + pw * 0.78 ? x - 7 : x + 7, y);
        }
      }
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [scatterPoints, scatterHoverSym, loading, theme]);

  // Apply Scanners + Search + Histogram Bucket + Turnover Threshold + Sort
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = seriesRows.filter((r) => {
      if (minTurnoverCr > 0 && r.turnoverCr < minTurnoverCr) return false;
      if (activeBucketId != null) {
        const b = BUCKET_DEFS[activeBucketId];
        if (b && !(r.pct >= b.min && r.pct < b.max)) return false;
      }
      if (q && !`${r.symbol} ${r.series}`.toLowerCase().includes(q)) return false;

      switch (scanner) {
        case 'accum':
          return r.delivPct >= 60 && r.pct >= 1 && r.turnoverCr >= 5;
        case 'distrib':
          return r.delivPct >= 60 && r.pct <= -1 && r.turnoverCr >= 5;
        case 'churn':
          return r.delivPct < 25 && r.turnoverCr >= 20;
        case 'ticket':
          return r.avgTradeK >= 50 && r.turnoverCr >= 10;
        case 'closingHi':
          return (
            r.dayPos != null &&
            r.dayPos >= 88 &&
            r.vwapDiff != null &&
            r.vwapDiff > 0 &&
            r.pct >= 1 &&
            r.turnoverCr >= 5
          );
        case 'gaps':
          return Math.abs(r.gapPct) >= 2 && r.turnoverCr >= 2;
        default:
          return true;
      }
    });

    list = [...list].sort((a, b) => {
      if (sortCol === 'symbol') return sortDir * a.symbol.localeCompare(b.symbol);
      const va = a[sortCol] ?? -Infinity;
      const vb = b[sortCol] ?? -Infinity;
      return sortDir * (va - vb);
    });

    return list;
  }, [seriesRows, minTurnoverCr, activeBucketId, searchQuery, scanner, sortCol, sortDir]);

  const toggleSort = (col: SortCol) => {
    if (sortCol === col) {
      setSortDir((d) => (d === -1 ? 1 : -1));
    } else {
      setSortCol(col);
      setSortDir(col === 'symbol' ? 1 : -1);
    }
  };

  const handleSelectScanner = (next: ScannerTab) => {
    setScanner(next);
    if (next === 'accum') {
      setSortCol('delivCr');
      setSortDir(-1);
    } else if (next === 'distrib') {
      setSortCol('pct');
      setSortDir(1);
    } else if (next === 'churn') {
      setSortCol('turnoverCr');
      setSortDir(-1);
    } else if (next === 'ticket') {
      setSortCol('avgTradeK');
      setSortDir(-1);
    } else if (next === 'closingHi') {
      setSortCol('dayPos');
      setSortDir(-1);
    } else if (next === 'gaps') {
      setSortCol('gapPct');
      setSortDir(-1);
    } else {
      setSortCol('turnoverCr');
      setSortDir(-1);
    }
  };

  const handleExportCsv = () => {
    if (!filteredRows.length) return;
    const headers = [
      'symbol',
      'series',
      'prev_close',
      'open',
      'high',
      'low',
      'close',
      'pct_change',
      'gap_pct',
      'day_pos_pct',
      'avg_price',
      'vwap_diff_pct',
      'volume',
      'turnover_cr',
      'trades',
      'avg_trade_k',
      'delivery_qty',
      'delivery_pct',
      'delivery_cr',
    ];
    const csvLines = [
      headers.join(','),
      ...filteredRows.map((r) =>
        [
          r.symbol,
          r.series,
          r.prevClose,
          r.open,
          r.high,
          r.low,
          r.close,
          r.pct.toFixed(2),
          r.gapPct.toFixed(2),
          r.dayPos != null ? r.dayPos.toFixed(1) : '',
          r.avgPrice,
          r.vwapDiff != null ? r.vwapDiff.toFixed(2) : '',
          r.volume,
          r.turnoverCr.toFixed(2),
          r.trades,
          r.avgTradeK.toFixed(2),
          r.delivQty,
          r.delivPct.toFixed(2),
          r.delivCr.toFixed(2),
        ].join(',')
      ),
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nse_bhavcopy_${loadedDatePath || bhavDate}_${scanner}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sortArrow = (col: SortCol) => (sortCol === col ? (sortDir > 0 ? ' ▲' : ' ▼') : '');
  const shownRows = rowLimit > 0 ? filteredRows.slice(0, rowLimit) : filteredRows;

  return (
    <div className="space-y-4">
      {/* 1. CONTROL BAR + MARKET-WIDE BHAVCOPY INTELLIGENCE */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              NSE Bhavcopy Analytics
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {marketStats.n.toLocaleString('en-IN')} securities
              {marketStats.eqCount ? ` · EQ ${marketStats.eqCount}` : ''}
              {marketStats.beCount ? ` · BE ${marketStats.beCount}` : ''}
              {loadedDatePath ? ` · Session ${loadedDatePath}` : ''}
              {loadedAt ? ` · Updated ${istStamp(loadedAt)}` : ''}
              {errMsg ? ` · ${errMsg}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <button
                type="button"
                title="Previous weekday"
                onClick={() => {
                  const prev = stepWeekdayIso(bhavDate, -1);
                  setBhavDate(prev);
                  loadBhavcopy(prev, false);
                }}
                disabled={loading}
                className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <input
                type="date"
                value={bhavDate}
                onChange={(e) => setBhavDate(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') loadBhavcopy(bhavDate, false);
                }}
                className="px-2 py-1 text-xs font-mono bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
              />
              <button
                type="button"
                title="Next weekday"
                onClick={() => {
                  const next = stepWeekdayIso(bhavDate, 1);
                  setBhavDate(next);
                  loadBhavcopy(next, false);
                }}
                disabled={loading}
                className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => loadBhavcopy(bhavDate, false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Loading…' : 'Load session'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!filteredRows.length}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Extracted 4-Column Session Intelligence Strip */}
        {seriesRows.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
            <div className="space-y-1">
              <div className="text-[11px] font-sans text-slate-400">Cash Market Breadth &amp; Close Strength</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                <span className="text-emerald-600 dark:text-emerald-400">{marketStats.up} Adv</span>
                {' · '}
                <span className="text-rose-600 dark:text-rose-400">{marketStats.dn} Dec</span>
                <span className="text-slate-500 font-normal"> ({marketStats.advPct.toFixed(0)}%)</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                <span
                  style={{ width: `${marketStats.advPct}%` }}
                  className="bg-emerald-500 h-full"
                />
                <span
                  style={{ width: `${marketStats.n > 0 ? (marketStats.dn / marketStats.n) * 100 : 0}%` }}
                  className="bg-rose-500 h-full"
                />
              </div>
              <div className="text-[10.5px] text-slate-500">
                {marketStats.aboveVwapPct.toFixed(0)}% above VWAP · Median{' '}
                {marketStats.medianPct >= 0 ? '+' : ''}
                {marketStats.medianPct.toFixed(2)}%
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-sans text-slate-400">Cash Turnover &amp; Delivery Absorption</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {fmtCr(marketStats.totalTurnoverCr)}
                <span className="text-blue-600 dark:text-blue-400">
                  {' '}
                  · {marketStats.aggDelivPct.toFixed(1)}% Deliv
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <span
                  style={{ width: `${Math.min(100, marketStats.aggDelivPct)}%` }}
                  className="block bg-blue-500 h-full"
                />
              </div>
              <div className="text-[10.5px] text-slate-500">
                Deliv {fmtCr(marketStats.totalDelivCr)} · Avg Ticket {fmtTicket(marketStats.avgTicketK)}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-sans text-slate-400">Positional vs. Speculative Activity</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                <span className="text-emerald-600 dark:text-emerald-400">
                  {marketStats.accumCount} Deliv Accum
                </span>
                {' · '}
                <span className="text-amber-600 dark:text-amber-400">
                  {marketStats.churnCount} Heavy Churn
                </span>
              </div>
              <div className="text-[10.5px] text-slate-500">
                Strong Close (≥80% range): {marketStats.closeNearHi} stocks
              </div>
              <div className="text-[10.5px] text-slate-500">
                Gaps ≥2%: {marketStats.gapUpCount} Up / {marketStats.gapDnCount} Down
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-sans text-slate-400">Session Leaders (Click to Open)</div>
              <div className="font-bold truncate">
                {marketStats.topGainer && (
                  <button
                    type="button"
                    onClick={() => onOpenNseStock(marketStats.topGainer!.symbol)}
                    className="text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    {marketStats.topGainer.symbol} +{marketStats.topGainer.pct.toFixed(1)}%
                  </button>
                )}
                {' · '}
                {marketStats.topLoser && (
                  <button
                    type="button"
                    onClick={() => onOpenNseStock(marketStats.topLoser!.symbol)}
                    className="text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    {marketStats.topLoser.symbol} {marketStats.topLoser.pct.toFixed(1)}%
                  </button>
                )}
              </div>
              <div className="text-[10.5px] text-slate-500 truncate">
                Turnover:{' '}
                {marketStats.topTurnover && (
                  <button
                    type="button"
                    onClick={() => onOpenNseStock(marketStats.topTurnover!.symbol)}
                    className="font-semibold text-slate-700 dark:text-slate-200 hover:text-blue-500 cursor-pointer"
                  >
                    {marketStats.topTurnover.symbol} ({fmtCr(marketStats.topTurnover.turnoverCr)})
                  </button>
                )}
              </div>
              <div className="text-[10.5px] text-slate-500 truncate">
                Deliv Val:{' '}
                {marketStats.topDelivVal && (
                  <button
                    type="button"
                    onClick={() => onOpenNseStock(marketStats.topDelivVal!.symbol)}
                    className="font-semibold text-slate-700 dark:text-slate-200 hover:text-blue-500 cursor-pointer"
                  >
                    {marketStats.topDelivVal.symbol} ({fmtCr(marketStats.topDelivVal.delivCr)})
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 2. VISUAL CHARTS: RETURN HISTOGRAM + TURNOVER VS DELIVERY MATRIX */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section className="xl:col-span-6 td-card p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Return Distribution (Click Bar to Filter)
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                {activeBucketId != null
                  ? `Filtering: ${BUCKET_DEFS[activeBucketId].label} return band`
                  : `${seriesRows.length} securities across 10 return bands`}
              </p>
            </div>
            {activeBucketId != null && (
              <button
                type="button"
                onClick={() => setActiveBucketId(null)}
                className="px-2 py-1 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Clear band
              </button>
            )}
          </div>
          <div className="w-full h-[220px]">
            <canvas
              ref={histCanvasRef}
              onMouseMove={(e) => {
                if (!buckets.length) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const padL = 38;
                const padR = 12;
                const pw = Math.max(60, rect.width - padL - padR);
                const x = e.clientX - rect.left - padL;
                if (x < 0 || x > pw) {
                  setHoverBucketId(null);
                  return;
                }
                const idx = Math.min(buckets.length - 1, Math.max(0, Math.floor((x / pw) * buckets.length)));
                setHoverBucketId(idx);
              }}
              onMouseLeave={() => setHoverBucketId(null)}
              onClick={() => {
                if (hoverBucketId == null) return;
                setActiveBucketId((prev) => (prev === hoverBucketId ? null : hoverBucketId));
              }}
              className="w-full h-full cursor-pointer"
            />
          </div>
        </section>

        <section className="xl:col-span-6 td-card p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Turnover (₹ Cr) vs. Delivery Conviction (Top 160)
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                Green = Up · Red = Down · Click dot to open stock chart
              </p>
            </div>
          </div>
          <div className="relative w-full h-[220px]">
            <canvas
              ref={scatterCanvasRef}
              onMouseMove={(e) => {
                if (scatterPoints.length < 2) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const pad = { l: 42, r: 16, t: 18, b: 26 };
                const pw = Math.max(60, rect.width - pad.l - pad.r);
                const ph = Math.max(60, rect.height - pad.t - pad.b);
                const logs = scatterPoints.map((p) => Math.log10(Math.max(0.25, p.turnoverCr)));
                const minLog = Math.min(...logs) - 0.1;
                const maxLog = Math.max(...logs) + 0.1;
                const mx = e.clientX - rect.left;
                const my = e.clientY - rect.top;

                let best: { sym: string; dist: number } | null = null;
                for (const pt of scatterPoints) {
                  const x =
                    pad.l +
                    ((Math.log10(Math.max(0.25, pt.turnoverCr)) - minLog) /
                      Math.max(0.2, maxLog - minLog)) *
                      pw;
                  const y = pad.t + ph - (Math.min(100, Math.max(0, pt.delivPct)) / 100) * ph;
                  const dist = Math.hypot(mx - x, my - y);
                  if (dist <= 14 && (!best || dist < best.dist)) {
                    best = { sym: pt.symbol, dist };
                  }
                }
                setScatterHoverSym(best ? best.sym : null);
              }}
              onMouseLeave={() => setScatterHoverSym(null)}
              onClick={() => {
                if (scatterHoverSym) onOpenNseStock(scatterHoverSym);
              }}
              className="w-full h-full cursor-pointer"
            />
            {scatterHoverRow && (
              <div className="absolute top-5 left-12 pointer-events-none px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow text-[11px] font-mono tabular-nums space-y-0.5">
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  {scatterHoverRow.symbol}{' '}
                  <span
                    className={
                      scatterHoverRow.pct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {scatterHoverRow.pct >= 0 ? '+' : ''}
                    {scatterHoverRow.pct.toFixed(2)}%
                  </span>
                </div>
                <div className="text-slate-500">
                  Close {niftyNumber(scatterHoverRow.close)} · {fmtCr(scatterHoverRow.turnoverCr)} · Deliv{' '}
                  {scatterHoverRow.delivPct.toFixed(1)}%
                </div>
                <div className="text-slate-500">
                  Avg Ticket {fmtTicket(scatterHoverRow.avgTradeK)} · Deliv Val {fmtCr(scatterHoverRow.delivCr)}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 3. TOP GAINERS & LOSERS LEADERBOARD WHEN MOVERS TAB IS SELECTED OR QUICK STRIP */}
      {scanner === 'movers' && seriesRows.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="td-card p-4 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                <ArrowUpRight className="w-3.5 h-3.5" /> Top Gainers (Turnover ≥ ₹2 Cr)
              </h3>
              <span className="text-[11px] font-mono text-slate-400">Close · Chg % · Deliv % · Turnover</span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
              {moversBoard.gainers.map((g) => (
                <button
                  key={g.symbol}
                  type="button"
                  onClick={() => onOpenNseStock(g.symbol)}
                  className="w-full flex items-center justify-between py-2 px-1.5 hover:bg-slate-50 dark:hover:bg-slate-900/50 cursor-pointer text-left"
                >
                  <div>
                    <span className="font-bold text-slate-900 dark:text-slate-100">{g.symbol}</span>
                    <span className="text-slate-400 ml-2">₹{niftyNumber(g.close)}</span>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="text-slate-500">Deliv {g.delivPct.toFixed(1)}%</span>
                    <span className="text-slate-500 w-20 text-right">{fmtCr(g.turnoverCr)}</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold w-16 text-right">
                      +{g.pct.toFixed(2)}%
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </section>

          <section className="td-card p-4 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                <ArrowDownRight className="w-3.5 h-3.5" /> Top Losers (Turnover ≥ ₹2 Cr)
              </h3>
              <span className="text-[11px] font-mono text-slate-400">Close · Chg % · Deliv % · Turnover</span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
              {moversBoard.losers.map((l) => (
                <button
                  key={l.symbol}
                  type="button"
                  onClick={() => onOpenNseStock(l.symbol)}
                  className="w-full flex items-center justify-between py-2 px-1.5 hover:bg-slate-50 dark:hover:bg-slate-900/50 cursor-pointer text-left"
                >
                  <div>
                    <span className="font-bold text-slate-900 dark:text-slate-100">{l.symbol}</span>
                    <span className="text-slate-400 ml-2">₹{niftyNumber(l.close)}</span>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="text-slate-500">Deliv {l.delivPct.toFixed(1)}%</span>
                    <span className="text-slate-500 w-20 text-right">{fmtCr(l.turnoverCr)}</span>
                    <span className="text-rose-600 dark:text-rose-400 font-bold w-16 text-right">
                      {l.pct.toFixed(2)}%
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* 4. SCANNERS + QUANTITATIVE BHAVCOPY EXPLORER */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Actionable Scanners */}
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]">
            {(
              [
                ['all', 'All Stocks'],
                ['movers', 'Top Movers'],
                ['accum', 'High Deliv Buying'],
                ['distrib', 'High Deliv Selling'],
                ['churn', 'Intraday Churn'],
                ['ticket', 'Big Tickets'],
                ['closingHi', 'Close Near High'],
                ['gaps', 'Gap Movers ≥2%'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectScanner(id)}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  scanner === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Filters & Search */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              {(['ALL', 'EQ', 'BE'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSeriesFilter(s)}
                  className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                    seriesFilter === s
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>

            <select
              value={minTurnoverCr}
              onChange={(e) => setMinTurnoverCr(Number(e.target.value))}
              className="px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
            >
              <option value={0}>Turnover: All</option>
              <option value={5}>≥ ₹5 Cr</option>
              <option value={25}>≥ ₹25 Cr</option>
              <option value={100}>≥ ₹100 Cr</option>
              <option value={250}>≥ ₹250 Cr</option>
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter symbol…"
                className="pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 w-40 focus:outline-none focus:border-blue-500"
              />
            </div>

            <select
              value={rowLimit}
              onChange={(e) => setRowLimit(Number(e.target.value))}
              className="px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
            >
              <option value={100}>Show 100</option>
              <option value={250}>Show 250</option>
              <option value={0}>Show All ({filteredRows.length})</option>
            </select>

            <span className="text-[11px] font-mono text-slate-400">
              {shownRows.length} of {filteredRows.length}
            </span>
          </div>
        </div>

        {/* High-Density Extracted Bhavcopy Matrix */}
        <div className="overflow-x-auto max-h-[68vh] border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono text-left tabular-nums">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 z-10">
              <tr>
                <th onClick={() => toggleSort('symbol')} className="py-2 px-2.5 cursor-pointer select-none">
                  Symbol{sortArrow('symbol')}
                </th>
                <th onClick={() => toggleSort('close')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Close{sortArrow('close')}
                </th>
                <th onClick={() => toggleSort('pct')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Chg %{sortArrow('pct')}
                </th>
                <th onClick={() => toggleSort('gapPct')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Gap %{sortArrow('gapPct')}
                </th>
                <th onClick={() => toggleSort('vwapDiff')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  vs VWAP{sortArrow('vwapDiff')}
                </th>
                <th onClick={() => toggleSort('dayPos')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Day Pos{sortArrow('dayPos')}
                </th>
                <th onClick={() => toggleSort('rangePct')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Range %{sortArrow('rangePct')}
                </th>
                <th onClick={() => toggleSort('turnoverCr')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Turnover{sortArrow('turnoverCr')}
                </th>
                <th onClick={() => toggleSort('avgTradeK')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Avg Ticket{sortArrow('avgTradeK')}
                </th>
                <th onClick={() => toggleSort('trades')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Trades{sortArrow('trades')}
                </th>
                <th onClick={() => toggleSort('delivPct')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Deliv %{sortArrow('delivPct')}
                </th>
                <th onClick={() => toggleSort('delivCr')} className="py-2 px-2.5 text-right cursor-pointer select-none">
                  Deliv Val{sortArrow('delivCr')}
                </th>
              </tr>
            </thead>
            <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
              {shownRows.length ? (
                shownRows.map((r) => {
                  const pctCls =
                    r.pct > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : r.pct < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500';
                  const vwapCls =
                    r.vwapDiff != null
                      ? r.vwapDiff >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-400';
                  const gapCls =
                    r.gapPct > 0.05
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : r.gapPct < -0.05
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-400';
                  return (
                    <tr
                      key={`${r.symbol}-${r.series}`}
                      onClick={() => onOpenNseStock(r.symbol)}
                      className="hover:bg-blue-50/40 dark:hover:bg-blue-950/30 cursor-pointer"
                    >
                      <td className="py-1.5 px-2.5">
                        <span className="font-bold text-blue-600 dark:text-blue-400">{r.symbol}</span>
                        {r.series !== 'EQ' && (
                          <span className="ml-1.5 text-[10px] text-slate-400">{r.series}</span>
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-semibold text-slate-900 dark:text-slate-100">
                        {niftyNumber(r.close)}
                      </td>
                      <td className={`py-1.5 px-2.5 text-right font-semibold ${pctCls}`}>
                        {r.pct > 0 ? '+' : ''}
                        {r.pct.toFixed(2)}%
                      </td>
                      <td className={`py-1.5 px-2.5 text-right ${gapCls}`}>
                        {r.gapPct > 0 ? '+' : ''}
                        {r.gapPct.toFixed(2)}%
                      </td>
                      <td className={`py-1.5 px-2.5 text-right ${vwapCls}`}>
                        {r.vwapDiff != null
                          ? `${r.vwapDiff >= 0 ? '+' : ''}${r.vwapDiff.toFixed(2)}%`
                          : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">
                        {r.dayPos != null ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <span className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden inline-block">
                              <span
                                style={{ width: `${r.dayPos}%` }}
                                className={`block h-full ${
                                  r.dayPos >= 75
                                    ? 'bg-emerald-500'
                                    : r.dayPos <= 25
                                      ? 'bg-rose-500'
                                      : 'bg-blue-500'
                                }`}
                              />
                            </span>
                            <span className="w-8 text-right">{r.dayPos.toFixed(0)}%</span>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-slate-500">
                        {r.rangePct.toFixed(1)}%
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-semibold text-slate-800 dark:text-slate-200">
                        {fmtCr(r.turnoverCr)}
                      </td>
                      <td
                        className={`py-1.5 px-2.5 text-right ${
                          r.avgTradeK >= 60 ? 'text-blue-600 dark:text-blue-400 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {fmtTicket(r.avgTradeK)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-slate-500">
                        {r.trades.toLocaleString('en-IN')}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <span className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden inline-block">
                            <span
                              style={{ width: `${r.delivPct}%` }}
                              className={`block h-full ${
                                r.delivPct >= 60
                                  ? 'bg-emerald-500'
                                  : r.delivPct < 25
                                    ? 'bg-amber-500'
                                    : 'bg-blue-500'
                              }`}
                            />
                          </span>
                          <span
                            className={`w-11 text-right font-semibold ${
                              r.delivPct >= 60
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : r.delivPct < 25
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : ''
                            }`}
                          >
                            {r.delivPct.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-slate-700 dark:text-slate-300">
                        {fmtCr(r.delivCr)}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={12} className="py-10 text-center text-slate-400">
                    {loading
                      ? 'Loading NSE Bhavcopy session…'
                      : seriesRows.length
                        ? 'No stocks match the active scanner or filters.'
                        : 'Select a trading session date and click Load session.'}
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
