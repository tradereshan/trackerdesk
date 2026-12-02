import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { MultiChartSlot, SymbolSource } from '../types';
import { fp, fv } from '../utils/format';

type ColorMetric = 'change' | 'gap' | 'Perf.W' | 'Perf.1M' | 'Perf.YTD' | 'RSI';
type SizeMode = 'cap' | 'equal';

interface HeatmapTileItem {
  id: string;
  symbol: string;
  chartSym: string;
  chartSrc: SymbolSource;
  name: string;
  sector: string;
  price: number;
  weight: number;
  change: number;
  gap: number | null;
  perfW: number | null;
  perf1M: number | null;
  perfYTD: number | null;
  rsi: number | null;
  volume: number | null;
  marketCap: number | null;
  currency?: string;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PositionedSector {
  sector: string;
  rect: Rect;
  avgMove: number;
  items: { item: HeatmapTileItem; rect: Rect }[];
}

export interface TvSelectedHeatmapProps {
  title: string;
  rows: Record<string, any>[];
  allRows?: Record<string, any>[];
  mode: string;
  mcapField: string;
  theme: 'slate' | 'paper';
  sectorFilter: string;
  onToggleSectorFilter?: (sector: string) => void;
  resolveTarget: (row: Record<string, any>) => { sym: string; src: SymbolSource } | null;
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onOpenMultiChart?: (slots: MultiChartSlot[]) => void;
}

function classifyCryptoSector(base: string): string {
  if (/^(BTC|ETH|SOL|BNB|ADA|AVAX|DOT|NEAR|SUI|APT|TON|ATOM|TRX|XRP|LTC|BCH|ETC|ALGO|HBAR|SEI|TIA)$/.test(base)) {
    return 'Layer 1 & Majors';
  }
  if (/^(ARB|OP|POL|MATIC|STRK|ZK|MNT|IMX|METIS|STX)$/.test(base)) {
    return 'Layer 2 & Scaling';
  }
  if (/^(UNI|AAVE|MKR|LDO|CRV|SNX|COMP|PENDLE|ENA|JUP|CAKE|RUNE|INJ|DYDX|GMX|1INCH|SUSHI)$/.test(base)) {
    return 'DeFi & Protocols';
  }
  if (/^(FET|TAO|RNDR|RENDER|WLD|ARKM|GRT|FIL|AR|THETA|AKT|NMR|IO)$/.test(base)) {
    return 'AI & DePIN';
  }
  if (/^(DOGE|SHIB|PEPE|WIF|BONK|FLOKI|MEME|BOME|PNUT|NEIRO|PENGU|TRUMP)$/.test(base)) {
    return 'Meme & Cultural';
  }
  if (/^(LINK|PYTH|QNT|XLM|VET|ICP|GALA|AXS|SAND|MANA|CHZ|ENS|ZRO|EIGEN|W)$/.test(base)) {
    return 'Infra & Gaming';
  }
  return 'Altcoins & Mid Cap';
}

/* ---------- Pure Squarified Treemap Solver ---------- */
function worstAspect(row: { area: number }[], width: number): number {
  if (!row.length || width <= 0) return Infinity;
  const sum = row.reduce((a, b) => a + b.area, 0);
  if (sum <= 0) return Infinity;
  let minA = Infinity;
  let maxA = 0;
  for (const r of row) {
    if (r.area < minA) minA = r.area;
    if (r.area > maxA) maxA = r.area;
  }
  const w2 = width * width;
  const s2 = sum * sum;
  return Math.max((w2 * maxA) / s2, s2 / (w2 * Math.max(minA, 1e-9)));
}

function squarify<T>(
  nodes: { item: T; weight: number }[],
  rect: Rect
): { item: T; rect: Rect }[] {
  if (!nodes.length || rect.w <= 1 || rect.h <= 1) return [];
  const totalW = nodes.reduce((s, n) => s + Math.max(1e-6, n.weight), 0);
  if (totalW <= 0) return [];
  const totalArea = rect.w * rect.h;
  const scaled = [...nodes]
    .sort((a, b) => b.weight - a.weight)
    .map((n) => ({
      item: n.item,
      area: (Math.max(1e-6, n.weight) / totalW) * totalArea,
    }));

  const out: { item: T; rect: Rect }[] = [];
  let rx = rect.x;
  let ry = rect.y;
  let rw = rect.w;
  let rh = rect.h;

  const layoutRow = (row: { item: T; area: number }[], horizontal: boolean) => {
    const rowSum = row.reduce((a, b) => a + b.area, 0);
    if (rowSum <= 0) return;
    if (horizontal) {
      const stripW = rowSum / Math.max(rh, 1);
      let cy = ry;
      for (const cell of row) {
        const cellH = cell.area / Math.max(stripW, 1e-6);
        out.push({ item: cell.item, rect: { x: rx, y: cy, w: stripW, h: cellH } });
        cy += cellH;
      }
      rx += stripW;
      rw = Math.max(0, rw - stripW);
    } else {
      const stripH = rowSum / Math.max(rw, 1);
      let cx = rx;
      for (const cell of row) {
        const cellW = cell.area / Math.max(stripH, 1e-6);
        out.push({ item: cell.item, rect: { x: cx, y: ry, w: cellW, h: stripH } });
        cx += cellW;
      }
      ry += stripH;
      rh = Math.max(0, rh - stripH);
    }
  };

  let row: { item: T; area: number }[] = [];
  for (const node of scaled) {
    const horizontal = rw >= rh;
    const shortSide = Math.max(1, Math.min(rw, rh));
    if (!row.length) {
      row.push(node);
      continue;
    }
    const candidate = [...row, node];
    if (worstAspect(candidate, shortSide) <= worstAspect(row, shortSide)) {
      row = candidate;
    } else {
      layoutRow(row, horizontal);
      row = [node];
    }
  }
  if (row.length) {
    layoutRow(row, rw >= rh);
  }
  return out;
}

function getMetricValue(item: HeatmapTileItem, metric: ColorMetric): number | null {
  switch (metric) {
    case 'gap':
      return item.gap;
    case 'Perf.W':
      return item.perfW;
    case 'Perf.1M':
      return item.perf1M;
    case 'Perf.YTD':
      return item.perfYTD;
    case 'RSI':
      return item.rsi;
    case 'change':
    default:
      return item.change;
  }
}

function getTileStyle(
  val: number | null,
  metric: ColorMetric,
  theme: 'slate' | 'paper'
): { bg: string; text: string; subText: string } {
  const dark = theme === 'slate';
  if (val == null || !Number.isFinite(val)) {
    return dark
      ? { bg: '#1e293b', text: '#cbd5e1', subText: '#94a3b8' }
      : { bg: '#e2e8f0', text: '#1e293b', subText: '#475569' };
  }

  if (metric === 'RSI') {
    if (val >= 72) return { bg: dark ? '#991b1b' : '#dc2626', text: '#ffffff', subText: 'rgba(255,255,255,0.85)' };
    if (val >= 62) return { bg: dark ? '#b45309' : '#d97706', text: '#ffffff', subText: 'rgba(255,255,255,0.85)' };
    if (val <= 30) return { bg: dark ? '#047857' : '#059669', text: '#ffffff', subText: 'rgba(255,255,255,0.85)' };
    if (val <= 40) return { bg: dark ? '#0e7490' : '#0891b2', text: '#ffffff', subText: 'rgba(255,255,255,0.85)' };
    return dark
      ? { bg: '#263244', text: '#e2e8f0', subText: '#94a3b8' }
      : { bg: '#cbd5e1', text: '#0f172a', subText: '#334155' };
  }

  const cap =
    metric === 'gap'
      ? 3
      : metric === 'change'
        ? 5
        : metric === 'Perf.W'
          ? 10
          : metric === 'Perf.1M'
            ? 18
            : 30;
  const t = Math.min(1, Math.abs(val) / cap);
  if (Math.abs(val) < 0.08) {
    return dark
      ? { bg: '#283244', text: '#e2e8f0', subText: '#94a3b8' }
      : { bg: '#cbd5e1', text: '#0f172a', subText: '#334155' };
  }
  if (val > 0) {
    if (dark) {
      const r = Math.round(16 - t * 10);
      const g = Math.round(82 + t * 88);
      const b = Math.round(62 + t * 44);
      return { bg: `rgb(${r}, ${g}, ${b})`, text: '#ffffff', subText: 'rgba(255,255,255,0.85)' };
    }
    const r = Math.round(134 - t * 124);
    const g = Math.round(239 - t * 114);
    const b = Math.round(172 - t * 94);
    const bright = t < 0.35;
    return {
      bg: `rgb(${r}, ${g}, ${b})`,
      text: bright ? '#064e3b' : '#ffffff',
      subText: bright ? '#065f46' : 'rgba(255,255,255,0.88)',
    };
  }
  if (dark) {
    const r = Math.round(98 + t * 114);
    const g = Math.round(38 - t * 14);
    const b = Math.round(46 - t * 14);
    return { bg: `rgb(${r}, ${g}, ${b})`, text: '#ffffff', subText: 'rgba(255,255,255,0.85)' };
  }
  const r = Math.round(252 - t * 54);
  const g = Math.round(165 - t * 128);
  const b = Math.round(165 - t * 128);
  const bright = t < 0.35;
  return {
    bg: `rgb(${r}, ${g}, ${b})`,
    text: bright ? '#7f1d1d' : '#ffffff',
    subText: bright ? '#991b1b' : 'rgba(255,255,255,0.88)',
  };
}

export const TvSelectedHeatmap: React.FC<TvSelectedHeatmapProps> = ({
  title,
  rows,
  allRows,
  mode,
  mcapField,
  theme,
  sectorFilter,
  onToggleSectorFilter,
  resolveTarget,
  onSelectSymbol,
  onOpenMultiChart,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [metric, setMetric] = useState<ColorMetric>('change');
  const [sizeMode, setSizeMode] = useState<SizeMode>('cap');
  // Grouping: 'all' = flat unsegmented whole-index treemap; 'sector' = segmented sector boxes
  const [groupBy, setGroupBy] = useState<'all' | 'sector'>('all');
  // View Scope: 'whole' = all index constituents; 'filtered' = restricted to active sectorFilter
  const [viewScope, setViewScope] = useState<'whole' | 'filtered'>('whole');
  const [hovered, setHovered] = useState<{ item: HeatmapTileItem; x: number; y: number } | null>(null);
  const mapHostRef = useRef<HTMLDivElement>(null);
  const [mapSize, setMapSize] = useState<{ w: number; h: number }>({ w: 1200, h: 600 });

  // Effective rows to plot on heatmap based on viewScope
  const activeRows = useMemo(() => {
    if (viewScope === 'whole' && allRows && allRows.length > 0) {
      return allRows;
    }
    return rows;
  }, [viewScope, allRows, rows]);

  useEffect(() => {
    if (!expanded) return;
    const el = mapHostRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 120) {
        const h = Math.max(460, Math.min(760, Math.round(w * 0.52)));
        setMapSize({ w, h });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded, activeRows.length]);

  const items = useMemo<HeatmapTileItem[]>(() => {
    const out: HeatmapTileItem[] = [];
    for (let i = 0; i < activeRows.length; i++) {
      const r = activeRows[i];
      const sym = String(r.name || '').trim();
      const close = Number(r.close);
      if (!sym || !Number.isFinite(close) || close <= 0) continue;
      const target = resolveTarget(r);
      const mcap = Number(r[mcapField]);
      const vol = Number(r.volume);
      const fallbackWeight = Number.isFinite(vol) && vol > 0 ? vol * close : 1;
      const weight = Number.isFinite(mcap) && mcap > 0 ? mcap : fallbackWeight;

      let sector = 'Other';
      if (mode === 'Stock indices') {
        sector = String(r.sector || 'Unclassified').trim() || 'Unclassified';
      } else if (mode === 'Crypto') {
        sector = classifyCryptoSector(sym.toUpperCase());
      } else if (
        mode === 'Global indices & futures' ||
        mode === 'Global indices' ||
        mode === 'Index futures'
      ) {
        sector = String(r.region || r._kindLabel || 'Global Benchmarks');
      } else {
        sector = String(r._kindLabel || mode || 'Assets');
      }

      const rawGap =
        mode === 'Crypto'
          ? null
          : r._gap != null
            ? Number(r._gap)
            : r.gap != null
              ? Number(r.gap)
              : null;

      out.push({
        id: String(r.full || `${sym}-${i}`),
        symbol: sym,
        chartSym: target?.sym || sym,
        chartSrc: target?.src || 'yf',
        name: String(r.description || sym),
        sector,
        price: close,
        weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
        change: Number(r.change) || 0,
        gap: rawGap != null && Number.isFinite(rawGap) ? rawGap : null,
        perfW: r['Perf.W'] != null ? Number(r['Perf.W']) : null,
        perf1M: r['Perf.1M'] != null ? Number(r['Perf.1M']) : null,
        perfYTD: r['Perf.YTD'] != null ? Number(r['Perf.YTD']) : null,
        rsi: r.RSI != null ? Number(r.RSI) : null,
        volume: Number.isFinite(vol) && vol > 0 ? vol : null,
        marketCap: Number.isFinite(mcap) && mcap > 0 ? mcap : null,
        currency: r.currency ? String(r.currency) : undefined,
      });
    }
    return out;
  }, [activeRows, mode, mcapField, resolveTarget]);

  const metricAvailability = useMemo(() => {
    return {
      change: items.length > 0,
      gap: mode !== 'Crypto' && items.some((x) => x.gap != null && Number.isFinite(x.gap)),
      'Perf.W': items.some((x) => x.perfW != null && Number.isFinite(x.perfW)),
      'Perf.1M': items.some((x) => x.perf1M != null && Number.isFinite(x.perf1M)),
      'Perf.YTD': items.some((x) => x.perfYTD != null && Number.isFinite(x.perfYTD)),
      RSI: items.some((x) => x.rsi != null && Number.isFinite(x.rsi)),
    };
  }, [items, mode]);

  const activeMetric: ColorMetric = metricAvailability[metric] ? metric : 'change';
  const hasAnyWeightData = useMemo(
    () => items.some((x) => x.marketCap != null || x.volume != null),
    [items]
  );
  const effectiveSizeMode: SizeMode = hasAnyWeightData ? sizeMode : 'equal';

  const breadth = useMemo(() => {
    if (!items.length) {
      return { adv: 0, dec: 0, flat: 0, total: 0, median: 0 };
    }
    const vals = items
      .map((x) => getMetricValue(x, activeMetric))
      .filter((v): v is number => v != null && Number.isFinite(v));
    const adv = vals.filter((v) => v > 0.05).length;
    const dec = vals.filter((v) => v < -0.05).length;
    const flat = vals.length - adv - dec;
    const sorted = [...vals].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length === 0
        ? 0
        : sorted.length % 2 === 1
          ? sorted[mid]
          : (sorted[mid - 1] + sorted[mid]) / 2;
    return { adv, dec, flat, total: items.length, median };
  }, [items, activeMetric]);

  const sectorStats = useMemo(() => {
    const grouped = new Map<string, HeatmapTileItem[]>();
    for (const it of items) {
      const arr = grouped.get(it.sector);
      if (arr) arr.push(it);
      else grouped.set(it.sector, [it]);
    }
    return Array.from(grouped.entries())
      .map(([sector, list]) => {
        const totalW = list.reduce((s, x) => s + (effectiveSizeMode === 'equal' ? 1 : x.weight), 0);
        let weightedMove = 0;
        let wSum = 0;
        for (const x of list) {
          const mv = getMetricValue(x, activeMetric);
          if (mv == null || !Number.isFinite(mv)) continue;
          const w = effectiveSizeMode === 'equal' ? 1 : x.weight;
          weightedMove += mv * w;
          wSum += w;
        }
        const avgMove = wSum > 0 ? weightedMove / wSum : 0;
        return { sector, items: list, totalW, avgMove };
      })
      .sort((a, b) => b.totalW - a.totalW);
  }, [items, effectiveSizeMode, activeMetric]);

  const positionedSectors = useMemo<PositionedSector[]>(() => {
    if (!expanded || !items.length || mapSize.w < 100 || mapSize.h < 100) return [];

    // Flat whole-index view: no sector partitioning or sector sub-boxes
    if (groupBy === 'all') {
      const tileBoxes = squarify(
        items.map((it) => ({
          item: it,
          weight: effectiveSizeMode === 'equal' ? 1 : Math.max(1, it.weight),
        })),
        { x: 0, y: 0, w: mapSize.w, h: mapSize.h }
      );
      return [
        {
          sector: 'Whole Index',
          rect: { x: 0, y: 0, w: mapSize.w, h: mapSize.h },
          avgMove: breadth.median,
          items: tileBoxes,
        },
      ];
    }

    if (!sectorStats.length) return [];
    const outerGap = 4;
    const sectorBoxes = squarify(
      sectorStats.map((s) => ({ item: s, weight: s.totalW })),
      { x: 0, y: 0, w: mapSize.w, h: mapSize.h }
    );

    return sectorBoxes.map(({ item: sGroup, rect }) => {
      const innerX = rect.x + outerGap / 2;
      const innerY = rect.y + outerGap / 2;
      const innerW = Math.max(0, rect.w - outerGap);
      const innerH = Math.max(0, rect.h - outerGap);
      const headerH = innerH >= 52 && innerW >= 72 ? 20 : 0;
      const bodyRect: Rect = {
        x: innerX,
        y: innerY + headerH,
        w: innerW,
        h: Math.max(0, innerH - headerH),
      };
      const tileBoxes = squarify(
        sGroup.items.map((it) => ({
          item: it,
          weight: effectiveSizeMode === 'equal' ? 1 : Math.max(1, it.weight),
        })),
        bodyRect
      );
      return {
        sector: sGroup.sector,
        rect: { x: innerX, y: innerY, w: innerW, h: innerH },
        avgMove: sGroup.avgMove,
        items: tileBoxes,
      };
    });
  }, [expanded, groupBy, items, sectorStats, mapSize, effectiveSizeMode, breadth.median]);

  const top4ForGrid = useMemo<MultiChartSlot[]>(() => {
    const picks = [...items]
      .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
      .slice(0, 4);
    return picks.map((it, i) => ({
      id: `slot-${i + 1}`,
      sym: it.chartSrc === 'nse' ? `${it.chartSym}.NS` : it.chartSym,
      src: (it.chartSrc === 'nse' ? 'yf' : it.chartSrc) as SymbolSource,
      tf: it.chartSrc === 'bn' ? '1h' : '1d',
      dataSource: 'spot',
    }));
  }, [items]);

  const metricLabel =
    activeMetric === 'RSI'
      ? 'RSI 14'
      : activeMetric === 'gap'
        ? 'Gap %'
        : activeMetric === 'Perf.W'
          ? '1W %'
          : activeMetric === 'Perf.1M'
            ? '1M %'
            : activeMetric === 'Perf.YTD'
              ? 'YTD %'
              : '1D %';

  const formatMetric = (val: number | null) => {
    if (val == null || !Number.isFinite(val)) return '—';
    if (activeMetric === 'RSI') return val.toFixed(1);
    return `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`;
  };

  if (!items.length) return null;

  return (
    <section id="tv-selected-heatmap" className="td-card p-4 space-y-3">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <LayoutGrid className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            {title} · Constituent Heatmap
          </h2>
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            {items.length} tiles · {groupBy === 'all' ? 'Whole Index' : `${sectorStats.length} sectors`}
          </span>
          {sectorFilter !== 'all' && (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
              <span>Sector: {sectorFilter}</span>
              {onToggleSectorFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setViewScope('whole');
                    onToggleSectorFilter('all');
                  }}
                  className="ml-0.5 px-1.5 py-0.2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-700 dark:text-amber-300 rounded font-sans text-[10px] cursor-pointer"
                  title="Clear sector filter and view whole index"
                >
                  Clear Filter ×
                </button>
              )}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {expanded && (
            <>
              {/* Grouping Toggle: Whole Index (flat / unsegmented) vs By Sector */}
              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setGroupBy('all')}
                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    groupBy === 'all'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  title="Unsegmented whole-index heatmap without sector partitioning"
                >
                  Whole Index
                </button>
                <button
                  type="button"
                  onClick={() => setGroupBy('sector')}
                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    groupBy === 'sector'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  title="Group constituents into sector boxes"
                >
                  By Sector
                </button>
              </div>

              {/* Scope Toggle: Visible when a sector filter is active and allRows has all constituents */}
              {allRows && allRows.length > 0 && sectorFilter !== 'all' && (
                <div className="inline-flex items-center rounded-lg border border-amber-500/40 bg-amber-50/50 dark:bg-amber-950/20 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setViewScope('whole')}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      viewScope === 'whole'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-amber-800 dark:text-amber-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title="View whole index without sector filter"
                  >
                    Whole ({allRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewScope('filtered')}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      viewScope === 'filtered'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-amber-800 dark:text-amber-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title={`View only ${sectorFilter} constituents`}
                  >
                    {sectorFilter} ({rows.length})
                  </button>
                </div>
              )}

              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
                {(
                  [
                    ['change', '1D %'],
                    ...(mode !== 'Crypto' ? ([['gap', 'Gap %']] as const) : []),
                    ['Perf.W', '1W %'],
                    ['Perf.1M', '1M %'],
                    ['Perf.YTD', 'YTD %'],
                    ['RSI', 'RSI 14'],
                  ] as readonly (readonly [ColorMetric, string])[]
                ).map(([id, lbl]) => {
                  const disabled = !metricAvailability[id];
                  const active = activeMetric === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      disabled={disabled}
                      onClick={() => setMetric(id)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                        disabled
                          ? 'opacity-35 cursor-not-allowed text-slate-400'
                          : active
                            ? 'bg-blue-600 text-white cursor-pointer shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer'
                      }`}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>

              {hasAnyWeightData && (
                <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
                  {(
                    [
                      ['cap', 'Weighted'],
                      ['equal', 'Equal Size'],
                    ] as const
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSizeMode(id)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                        effectiveSizeMode === id
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              )}

              {onOpenMultiChart && top4ForGrid.length >= 2 && (
                <button
                  type="button"
                  onClick={() => onOpenMultiChart(top4ForGrid)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-blue-500/40 bg-blue-50/70 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 text-[11px] font-semibold hover:bg-blue-100 dark:hover:bg-blue-950/50 whitespace-nowrap cursor-pointer transition-colors"
                  title="Open top 4 movers in a synchronized 2×2 Multi-Chart Grid"
                >
                  <LayoutGrid className="w-3 h-3" />
                  <span>Top 4 in 2×2 Grid</span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{expanded ? 'Collapse' : 'Expand'}</span>
          </button>
        </div>
      </div>

      {expanded && (
        <>
          {/* Breadth Summary Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--line)] text-xs tabular-nums">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                <TrendingUp className="w-3.5 h-3.5" />
                {breadth.adv} Advancing
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="inline-flex items-center gap-1 font-mono font-semibold text-rose-600 dark:text-rose-400">
                <TrendingDown className="w-3.5 h-3.5" />
                {breadth.dec} Declining
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="font-mono text-slate-600 dark:text-slate-300">
                Median {metricLabel}:{' '}
                <strong
                  className={
                    activeMetric === 'RSI'
                      ? 'text-slate-900 dark:text-slate-100'
                      : breadth.median >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {formatMetric(breadth.median)}
                </strong>
              </span>
              {mode === 'Stock indices' && sectorFilter !== 'all' && onToggleSectorFilter && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setViewScope('whole');
                      onToggleSectorFilter('all');
                    }}
                    className="font-mono text-blue-600 dark:text-blue-400 hover:underline cursor-pointer inline-flex items-center gap-1 font-semibold"
                    title="Click to reset sector filter and view whole index"
                  >
                    <span>Sector: {sectorFilter}</span>
                    <span className="text-[10px] px-1.5 py-0.2 bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 rounded">
                      Reset to Whole Index
                    </span>
                  </button>
                </>
              )}
            </div>

            {breadth.total > 0 && (
              <div className="flex items-center gap-2">
                <div className="w-32 h-2 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 flex">
                  <div
                    className="bg-emerald-500 h-full transition-all"
                    style={{ width: `${(breadth.adv / breadth.total) * 100}%` }}
                  />
                  <div
                    className="bg-slate-400 h-full transition-all"
                    style={{ width: `${(breadth.flat / breadth.total) * 100}%` }}
                  />
                  <div
                    className="bg-rose-500 h-full transition-all"
                    style={{ width: `${(breadth.dec / breadth.total) * 100}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  Click tile for chart
                </span>
              </div>
            )}
          </div>

          {/* Squarified Treemap Canvas */}
          <div
            ref={mapHostRef}
            className="relative w-full overflow-hidden rounded-lg bg-[var(--chart)] select-none border border-[var(--line)]/60"
            style={{ height: `${mapSize.h}px` }}
            onMouseLeave={() => setHovered(null)}
          >
            {positionedSectors.map((sec) => {
              const isWholeFlat = groupBy === 'all';
              const hasHeader = !isWholeFlat && sec.rect.h >= 52 && sec.rect.w >= 72;
              return (
                <div
                  key={sec.sector}
                  className={`absolute overflow-hidden ${
                    isWholeFlat ? '' : 'rounded border border-[var(--line)]/80'
                  }`}
                  style={{
                    left: sec.rect.x,
                    top: sec.rect.y,
                    width: sec.rect.w,
                    height: sec.rect.h,
                  }}
                >
                  {hasHeader && (
                    <button
                      type="button"
                      onClick={() => {
                        if (mode === 'Stock indices' && onToggleSectorFilter) {
                          const nextSec = sectorFilter === sec.sector ? 'all' : sec.sector;
                          onToggleSectorFilter(nextSec);
                          if (nextSec !== 'all') {
                            setViewScope('filtered');
                          } else {
                            setViewScope('whole');
                          }
                        }
                      }}
                      title={
                        mode === 'Stock indices'
                          ? `Click to ${sectorFilter === sec.sector ? 'clear filter' : `isolate ${sec.sector}`}`
                          : sec.sector
                      }
                      className={`w-full h-[20px] px-1.5 flex items-center justify-between gap-1 bg-slate-100 dark:bg-slate-900/95 border-b border-[var(--line)]/70 text-[10px] font-semibold text-slate-700 dark:text-slate-200 ${
                        mode === 'Stock indices'
                          ? 'hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer'
                          : 'cursor-default'
                      }`}
                    >
                      <span className="truncate">{sec.sector}</span>
                      <span
                        className={`font-mono shrink-0 tabular-nums ${
                          activeMetric === 'RSI'
                            ? 'text-slate-500 dark:text-slate-400'
                            : sec.avgMove >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatMetric(sec.avgMove)}
                      </span>
                    </button>
                  )}

                  {sec.items.map(({ item, rect }) => {
                    if (rect.w < 2 || rect.h < 2) return null;
                    const localX = isWholeFlat ? rect.x : rect.x - sec.rect.x;
                    const localY = isWholeFlat ? rect.y : rect.y - sec.rect.y;
                    const val = getMetricValue(item, activeMetric);
                    const style = getTileStyle(val, activeMetric, theme);
                    const showSym = rect.w >= 28 && rect.h >= 15;
                    const showPct = rect.w >= 40 && rect.h >= 28;
                    const showPrice = rect.w >= 76 && rect.h >= 46;
                    const showName = rect.w >= 105 && rect.h >= 66;
                    const symFont =
                      rect.w >= 120 && rect.h >= 75
                        ? 'text-sm'
                        : rect.w >= 65 && rect.h >= 42
                          ? 'text-xs'
                          : rect.w >= 36 && rect.h >= 22
                            ? 'text-[10px]'
                            : 'text-[9px]';

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectSymbol?.(item.chartSym, item.chartSrc)}
                        onMouseMove={(e) => {
                          const hostRect = mapHostRef.current?.getBoundingClientRect();
                          if (!hostRect) return;
                          setHovered({
                            item,
                            x: e.clientX - hostRect.left,
                            y: e.clientY - hostRect.top,
                          });
                        }}
                        style={{
                          left: localX + 0.5,
                          top: localY + 0.5,
                          width: Math.max(0, rect.w - 1),
                          height: Math.max(0, rect.h - 1),
                          backgroundColor: style.bg,
                          color: style.text,
                        }}
                        className="absolute overflow-hidden flex flex-col items-center justify-center text-center px-1 transition-[filter] hover:brightness-110 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-400"
                      >
                        {showSym && (
                          <span className={`font-mono font-bold leading-tight truncate max-w-full ${symFont}`}>
                            {item.symbol}
                          </span>
                        )}
                        {showPct && (
                          <span
                            className="font-mono font-semibold text-[11px] leading-tight tabular-nums"
                            style={{ color: style.subText }}
                          >
                            {formatMetric(val)}
                          </span>
                        )}
                        {showPrice && (
                          <span
                            className="font-mono text-[10px] leading-tight mt-0.5 tabular-nums opacity-85"
                            style={{ color: style.subText }}
                          >
                            {fp(item.price)}
                          </span>
                        )}
                        {showName && (
                          <span
                            className="text-[10px] leading-tight truncate max-w-[92%] mt-0.5 opacity-80"
                            style={{ color: style.subText }}
                          >
                            {item.name}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}

            {/* Floating Inspection Tooltip */}
            {hovered && (
              <div
                className="pointer-events-none absolute z-30 w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm p-3 shadow-xl text-xs"
                style={{
                  left: Math.min(Math.max(8, hovered.x + 14), Math.max(8, mapSize.w - 268)),
                  top: Math.min(Math.max(8, hovered.y + 14), Math.max(8, mapSize.h - 175)),
                }}
              >
                <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {hovered.item.symbol}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {hovered.item.name}
                    </div>
                  </div>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                    {fp(hovered.item.price)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-y-1 gap-x-3 pt-2 text-[11px] tabular-nums">
                  <span className="text-slate-500">Group</span>
                  <span className="text-right font-medium truncate text-slate-800 dark:text-slate-200">
                    {hovered.item.sector}
                  </span>

                  <span className="text-slate-500">1D %</span>
                  <span
                    className={`text-right font-mono font-semibold ${
                      hovered.item.change >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {hovered.item.change >= 0 ? '+' : ''}
                    {hovered.item.change.toFixed(2)}%
                  </span>

                  {mode !== 'Crypto' && hovered.item.gap != null && (
                    <>
                      <span className="text-slate-500">Gap %</span>
                      <span
                        className={`text-right font-mono font-semibold ${
                          hovered.item.gap >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {hovered.item.gap >= 0 ? '+' : ''}
                        {hovered.item.gap.toFixed(2)}%
                      </span>
                    </>
                  )}

                  {hovered.item.perfW != null && (
                    <>
                      <span className="text-slate-500">1W / 1M</span>
                      <span className="text-right font-mono text-slate-700 dark:text-slate-200">
                        {hovered.item.perfW >= 0 ? '+' : ''}
                        {hovered.item.perfW.toFixed(1)}% /{' '}
                        {hovered.item.perf1M != null
                          ? `${hovered.item.perf1M >= 0 ? '+' : ''}${hovered.item.perf1M.toFixed(1)}%`
                          : '—'}
                      </span>
                    </>
                  )}

                  {hovered.item.marketCap != null && (
                    <>
                      <span className="text-slate-500">Mkt Cap</span>
                      <span className="text-right font-mono text-slate-700 dark:text-slate-200">
                        {fv(hovered.item.marketCap)}
                      </span>
                    </>
                  )}

                  {hovered.item.volume != null && (
                    <>
                      <span className="text-slate-500">Volume</span>
                      <span className="text-right font-mono text-slate-700 dark:text-slate-200">
                        {fv(hovered.item.volume)}
                      </span>
                    </>
                  )}

                  {hovered.item.rsi != null && (
                    <>
                      <span className="text-slate-500">RSI 14</span>
                      <span className="text-right font-mono text-slate-700 dark:text-slate-200">
                        {hovered.item.rsi.toFixed(1)}
                      </span>
                    </>
                  )}
                </div>

                <div className="mt-2 pt-1.5 border-t border-slate-100 dark:border-slate-800 text-[10px] text-blue-600 dark:text-blue-400 font-medium flex items-center justify-between">
                  <span>Click tile to open full chart</span>
                  <ArrowUpRight className="w-3 h-3" />
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};
