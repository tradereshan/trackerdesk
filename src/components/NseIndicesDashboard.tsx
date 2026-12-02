import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, ArrowUpRight, ArrowDownRight, Search } from 'lucide-react';
import { PageSheetTable, ViewId } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { NSE_DATA_BASE, YF_API } from '../services/marketApi';
import { istStamp, niftyNumber, niftyPercent, parseCSV } from '../utils/format';

interface NseIndicesDashboardProps {
  theme?: string;
  onOpenNseStock: (sym: string) => void;
  onCacheConstituents: (items: { sym: string; name: string }[]) => void;
  onNavigate?: (view: ViewId) => void;
}

type IndexCategory = 'benchmark' | 'sectoral' | 'broad' | 'thematic' | 'volatility';
type CatFilter = 'all' | IndexCategory;
type SortKey =
  | 'default'
  | 'pctDesc'
  | 'pctAsc'
  | 'm1Desc'
  | 'y1Desc'
  | 'breadthDesc'
  | 'peAsc'
  | 'dyDesc'
  | 'near52Hi'
  | 'nameAsc';

interface ExtractedIndex {
  rawIdx: number;
  symbol: string;
  category: IndexCategory;
  last: number;
  variation: number | null;
  pct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  yearHigh: number | null;
  yearLow: number | null;
  pe: number | null;
  pb: number | null;
  dy: number | null;
  advances: number | null;
  declines: number | null;
  unchanged: number | null;
  per30d: number | null;
  per365d: number | null;
  oneMonthAgoVal: number | null;
  // Extracted analytical derivations
  gapPct: number | null;
  bodyPct: number | null;
  dayRangePos: number | null; // 0..100
  daySpreadPct: number | null;
  w52Pos: number | null; // 0..100
  dist52HiPct: number | null;
  dist52LoPct: number | null;
  advPct: number | null;
  earningsYield: number | null;
  impliedRoe: number | null;
  alpha1d: number | null;
  alpha30d: number | null;
  alpha365d: number | null;
}

interface ConstituentRow {
  symbol: string;
  ltp: number;
  change: number;
  pchange: number;
  qty: number;
  valueCr: number;
  weightage: number | null;
  impactScore: number;
}

interface HistPoint {
  date: string;
  close: number;
  high: number;
  low: number;
}

const CORE_BENCHMARKS = new Set([
  'NIFTY 50',
  'NIFTY NEXT 50',
  'NIFTY BANK',
  'NIFTY FIN SERVICE',
  'NIFTY MID SELECT',
  'NIFTY 100',
  'NIFTY 200',
  'NIFTY 500',
  'INDIA VIX',
]);

const CORE_HERO_ORDER = [
  'NIFTY 50',
  'NIFTY BANK',
  'NIFTY IT',
  'NIFTY MIDCAP 100',
  'NIFTY SMLCAP 100',
  'INDIA VIX',
];

const ROTATION_CANDIDATES = [
  'NIFTY 50',
  'NIFTY BANK',
  'NIFTY IT',
  'NIFTY AUTO',
  'NIFTY PHARMA',
  'NIFTY METAL',
  'NIFTY FMCG',
  'NIFTY REALTY',
  'NIFTY PSU BANK',
  'NIFTY PVT BANK',
  'NIFTY OIL AND GAS',
  'NIFTY HEALTHCARE',
  'NIFTY MEDIA',
  'NIFTY CONSR DURBL',
  'NIFTY FIN SERVICE',
  'NIFTY CHEMICALS',
  'NIFTY MIDCAP 100',
  'NIFTY SMLCAP 100',
  'NIFTY INFRA',
  'NIFTY ENERGY',
];

const CAT_LABELS: Record<IndexCategory, string> = {
  benchmark: 'Benchmark',
  sectoral: 'Sectoral',
  broad: 'Broad Cap',
  thematic: 'Thematic',
  volatility: 'Volatility',
};

function classifyIndex(sym: string): IndexCategory {
  const s = sym.toUpperCase();
  if (/VIX/.test(s)) return 'volatility';
  if (CORE_BENCHMARKS.has(s)) return 'benchmark';
  if (
    /AUTO|BANK|FIN\s*SERVICE|FINSER|FMCG|NIFTY\s*IT|MEDIA|METAL|PHARMA|REALTY|HEALTH|CONSR\s*DURBL|OIL\s*AND\s*GAS|CHEMICAL|ENERGY|INFRA|COMMODIT|SERV\s*SECTOR|CONSUMPTION|TELECOM|TELCM/.test(
      s
    )
  ) {
    return 'sectoral';
  }
  if (/NEXT\s*50|100|200|500|MIDCAP|SMLCAP|SMALLCAP|MIDSML|MIDSMALL|LARGEMID|MICROCAP|TOTAL\s*MKT|MID\s*SELECT/.test(s)) {
    return 'broad';
  }
  return 'thematic';
}

function nNum(v: unknown): number | null {
  if (v == null) return null;
  const s = String(v).replace(/,/g, '').trim();
  if (!s || s === '-' || s === 'NA' || s === 'NaN') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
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

function formatDmy(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

export const NseIndicesDashboard: React.FC<NseIndicesDashboardProps> = ({
  theme,
  onOpenNseStock,
  onCacheConstituents,
  onNavigate,
}) => {
  const [scopeAll, setScopeAll] = useState(true);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [errMsg, setErrMsg] = useState('');

  // Filters & interactive modes
  const [catFilter, setCatFilter] = useState<CatFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('default');
  const [viewMode, setViewMode] = useState<'cards' | 'matrix'>('cards');
  const [rotHorizon, setRotHorizon] = useState<'1d' | '30d' | '365d'>('1d');
  const [rotAlphaMode, setRotAlphaMode] = useState<'abs' | 'alpha'>('abs');
  const [scatterHorizon, setScatterHorizon] = useState<'365d' | '30d'>('365d');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('NIFTY 50');

  // Interactive hover refs on canvas
  const rotCanvasRef = useRef<HTMLCanvasElement>(null);
  const scatterCanvasRef = useRef<HTMLCanvasElement>(null);
  const histCanvasRef = useRef<HTMLCanvasElement>(null);
  const [rotHoverIdx, setRotHoverIdx] = useState<number | null>(null);
  const [scatterHoverSym, setScatterHoverSym] = useState<string | null>(null);

  // Selected Index deep-dive data (constituents + 30D history)
  const [consRows, setConsRows] = useState<ConstituentRow[]>([]);
  const [consLoading, setConsLoading] = useState(false);
  const [consErr, setConsErr] = useState('');
  const consCacheRef = useRef<Record<string, ConstituentRow[]>>({});

  const [histPts, setHistPts] = useState<HistPoint[]>([]);
  const [histLoading, setHistLoading] = useState(false);
  const histCacheRef = useRef<Record<string, HistPoint[]>>({});

  const loadIndices = useCallback(async (allFlag = scopeAll) => {
    setLoading(true);
    setErrMsg('');
    try {
      const url = `${NSE_DATA_BASE}indices?filter=${allFlag ? 'false' : 'true'}`;
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = parseCSV(await r.text()).filter((x) => String(x.indexSymbol || '').trim());
      if (!rows.length || !('last' in rows[0])) {
        throw new Error('Unexpected NSE indices CSV response.');
      }
      setRawRows(rows);
      setLoadedAt(Date.now());
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }, [scopeAll]);

  useEffect(() => {
    loadIndices(scopeAll);
  }, [scopeAll, loadIndices]);

  // Extract & enrich every NSE index row
  const extractedList = useMemo<ExtractedIndex[]>(() => {
    const niftyRow = rawRows.find(
      (r) => String(r.indexSymbol || '').trim().toUpperCase() === 'NIFTY 50'
    );
    const nPct = niftyRow ? nNum(niftyRow.percentChange) : null;
    const n30 = niftyRow ? nNum(niftyRow.perChange30d) : null;
    const n365 = niftyRow ? nNum(niftyRow.perChange365d) : null;

    return rawRows
      .map((r, rawIdx) => {
        const symbol = String(r.indexSymbol || '').trim();
        const last = nNum(r.last) ?? 0;
        const variation = nNum(r.variation);
        const pct = nNum(r.percentChange);
        const open = nNum(r.open);
        const high = nNum(r.high);
        const low = nNum(r.low);
        const prevClose = nNum(r.previousClose);
        const yearHigh = nNum(r.yearHigh);
        const yearLow = nNum(r.yearLow);
        const peRaw = nNum(r.pe);
        const pbRaw = nNum(r.pb);
        const dyRaw = nNum(r.dy);
        const pe = peRaw && peRaw > 0 ? peRaw : null;
        const pb = pbRaw && pbRaw > 0 ? pbRaw : null;
        const dy = dyRaw != null && dyRaw >= 0 && pe !== null ? dyRaw : null;
        const advances = nNum(r.advances);
        const declines = nNum(r.declines);
        const unchanged = nNum(r.unchanged);
        const per30d = nNum(r.perChange30d);
        const per365d = nNum(r.perChange365d);
        const oneMonthAgoVal = nNum(r.oneMonthAgoVal);

        const gapPct =
          open != null && prevClose != null && prevClose > 0
            ? ((open - prevClose) / prevClose) * 100
            : null;
        const bodyPct = open != null && open > 0 && last > 0 ? ((last - open) / open) * 100 : null;
        const dayRangePos =
          high != null && low != null && high > low && last > 0
            ? Math.min(100, Math.max(0, ((last - low) / (high - low)) * 100))
            : null;
        const daySpreadPct = high != null && low != null && low > 0 ? ((high - low) / low) * 100 : null;
        const w52Pos =
          yearHigh != null && yearLow != null && yearHigh > yearLow && last > 0
            ? Math.min(100, Math.max(0, ((last - yearLow) / (yearHigh - yearLow)) * 100))
            : null;
        const dist52HiPct = yearHigh != null && yearHigh > 0 && last > 0 ? ((last - yearHigh) / yearHigh) * 100 : null;
        const dist52LoPct = yearLow != null && yearLow > 0 && last > 0 ? ((last - yearLow) / yearLow) * 100 : null;
        const advTot = (advances ?? 0) + (declines ?? 0);
        const advPct = advTot > 0 && advances != null ? (advances / advTot) * 100 : null;
        const earningsYield = pe ? 100 / pe : null;
        const impliedRoe = pe && pb ? (pb / pe) * 100 : null;

        return {
          rawIdx,
          symbol,
          category: classifyIndex(symbol),
          last,
          variation,
          pct,
          open,
          high,
          low,
          prevClose,
          yearHigh,
          yearLow,
          pe,
          pb,
          dy,
          advances,
          declines,
          unchanged,
          per30d,
          per365d,
          oneMonthAgoVal,
          gapPct,
          bodyPct,
          dayRangePos,
          daySpreadPct,
          w52Pos,
          dist52HiPct,
          dist52LoPct,
          advPct,
          earningsYield,
          impliedRoe,
          alpha1d: pct != null && nPct != null ? pct - nPct : null,
          alpha30d: per30d != null && n30 != null ? per30d - n30 : null,
          alpha365d: per365d != null && n365 != null ? per365d - n365 : null,
        };
      })
      .filter((x) => x.last > 0);
  }, [rawRows]);

  // Keep selectedSymbol valid
  const selectedIndex = useMemo(() => {
    const found = extractedList.find((x) => x.symbol === selectedSymbol);
    return found || extractedList[0] || null;
  }, [extractedList, selectedSymbol]);

  // Auto-load constituents + 30D history whenever selected index changes
  useEffect(() => {
    if (!selectedIndex) return;
    const targetSym = selectedIndex.symbol;

    // 1. Constituents (skip India VIX)
    if (!/VIX/i.test(targetSym)) {
      const cached = consCacheRef.current[targetSym];
      if (cached) {
        setConsRows(cached);
        setConsErr('');
        setConsLoading(false);
      } else {
        let cancelled = false;
        setConsLoading(true);
        setConsErr('');
        fetch(
          `${YF_API}/api/index_constituents?index=${encodeURIComponent(targetSym)}&noofrecords=0`,
          { cache: 'no-store' }
        )
          .then(async (r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const rows = parseCSV(await r.text());
            const parsed: ConstituentRow[] = rows
              .map((row) => {
                const symbol = String(row.symbol || row.Symbol || '').trim();
                const ltp = nNum(row.ltp) ?? 0;
                const change = nNum(row.change) ?? 0;
                const pchange = nNum(row.pchange) ?? 0;
                const qty = nNum(row.totaltradedquantity) ?? 0;
                const valueCr = nNum(row.totaltradedvalue) ?? 0;
                const weightage = nNum(row.weightage);
                return {
                  symbol,
                  ltp,
                  change,
                  pchange,
                  qty,
                  valueCr,
                  weightage,
                  impactScore: (weightage ?? 0) * pchange,
                };
              })
              .filter((r2) => r2.symbol && r2.ltp > 0);

            consCacheRef.current[targetSym] = parsed;
            if (!cancelled) {
              setConsRows(parsed);
              onCacheConstituents(
                parsed
                  .filter((p) => /^[A-Z0-9&-]+$/.test(p.symbol))
                  .map((p) => ({ sym: p.symbol, name: `${targetSym} constituent` }))
              );
            }
          })
          .catch((e) => {
            if (!cancelled) {
              setConsRows([]);
              setConsErr(e instanceof Error ? e.message : 'Constituents unavailable');
            }
          })
          .finally(() => {
            if (!cancelled) setConsLoading(false);
          });
        return () => {
          cancelled = true;
        };
      }
    } else {
      setConsRows([]);
      setConsErr('Volatility index has no stock constituents.');
    }
  }, [selectedIndex?.symbol, onCacheConstituents]);

  useEffect(() => {
    if (!selectedIndex) return;
    const targetSym = selectedIndex.symbol;
    if (/VIX/i.test(targetSym)) {
      setHistPts([]);
      return;
    }
    const cached = histCacheRef.current[targetSym];
    if (cached) {
      setHistPts(cached);
      return;
    }
    let cancelled = false;
    setHistLoading(true);
    const endD = new Date();
    const startD = new Date(endD.getTime() - 45 * 86400_000);
    const params = new URLSearchParams({
      index_name: targetSym,
      start: formatDmy(startD),
      end: formatDmy(endD),
    });
    fetch(`${NSE_DATA_BASE}index_hist?${params}`, { cache: 'no-store' })
      .then(async (r) => {
        if (r.status === 204 || !r.ok) return [];
        const rows = parseCSV(await r.text());
        return rows
          .map((row) => ({
            date: String(row.HistoricalDate || row.Index_Date || row.date || '').trim(),
            close: nNum(row.CLOSE ?? row.Closing_Index_Value ?? row.close) ?? 0,
            high: nNum(row.HIGH ?? row.High_Index_Value ?? row.high) ?? 0,
            low: nNum(row.LOW ?? row.Low_Index_Value ?? row.low) ?? 0,
          }))
          .filter((pt) => pt.close > 0)
          .reverse();
      })
      .then((pts) => {
        histCacheRef.current[targetSym] = pts;
        if (!cancelled) setHistPts(pts);
      })
      .catch(() => {
        if (!cancelled) setHistPts([]);
      })
      .finally(() => {
        if (!cancelled) setHistLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedIndex?.symbol]);

  // Global extracted market-wide KPIs
  const marketStats = useMemo(() => {
    const eqIndices = extractedList.filter((x) => x.category !== 'volatility');
    const up = eqIndices.filter((x) => (x.pct ?? 0) > 0).length;
    const dn = eqIndices.filter((x) => (x.pct ?? 0) < 0).length;
    const flat = eqIndices.length - up - dn;
    const avgPct = eqIndices.length
      ? eqIndices.reduce((s, x) => s + (x.pct ?? 0), 0) / eqIndices.length
      : 0;

    const sorted1d = [...eqIndices]
      .filter((x) => x.pct != null)
      .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
    const sorted30d = [...eqIndices]
      .filter((x) => x.per30d != null)
      .sort((a, b) => (b.per30d ?? 0) - (a.per30d ?? 0));
    const sorted365d = [...eqIndices]
      .filter((x) => x.per365d != null)
      .sort((a, b) => (b.per365d ?? 0) - (a.per365d ?? 0));

    const withPe = eqIndices.filter((x) => x.pe != null && x.pe > 0).sort((a, b) => a.pe! - b.pe!);
    const medianPe = withPe.length ? withPe[Math.floor(withPe.length / 2)].pe : null;
    const withDy = eqIndices.filter((x) => x.dy != null && x.dy > 0).sort((a, b) => b.dy! - a.dy!);
    const near52HiCount = eqIndices.filter((x) => x.dist52HiPct != null && x.dist52HiPct >= -5).length;
    const deepDrawdownCount = eqIndices.filter(
      (x) => x.dist52HiPct != null && x.dist52HiPct <= -20
    ).length;

    const vix = extractedList.find((x) => /INDIA VIX/i.test(x.symbol)) || null;
    const nifty50 = extractedList.find((x) => x.symbol === 'NIFTY 50') || null;

    return {
      total: eqIndices.length,
      up,
      dn,
      flat,
      avgPct,
      topGainer: sorted1d[0] || null,
      topLoser: sorted1d[sorted1d.length - 1] || null,
      top30d: sorted30d[0] || null,
      top365d: sorted365d[0] || null,
      cheapestPe: withPe[0] || null,
      highestDy: withDy[0] || null,
      medianPe,
      near52HiCount,
      deepDrawdownCount,
      vix,
      nifty50,
    };
  }, [extractedList]);

  // Core Hero 6 indices
  const heroIndices = useMemo(() => {
    const out: ExtractedIndex[] = [];
    for (const name of CORE_HERO_ORDER) {
      const hit = extractedList.find((x) => x.symbol === name);
      if (hit) out.push(hit);
    }
    if (out.length < 6) {
      for (const x of extractedList) {
        if (out.length >= 6) break;
        if (!out.some((y) => y.symbol === x.symbol)) out.push(x);
      }
    }
    return out;
  }, [extractedList]);

  // Sectoral & Key Rotation Bar data
  const rotationSeries = useMemo(() => {
    const pool = extractedList.filter((x) => x.category !== 'volatility');
    let list = pool.filter((x) => ROTATION_CANDIDATES.includes(x.symbol));
    if (list.length < 6) list = pool.slice(0, 18);

    const getVal = (x: ExtractedIndex) => {
      if (rotAlphaMode === 'alpha') {
        return rotHorizon === '1d' ? x.alpha1d : rotHorizon === '30d' ? x.alpha30d : x.alpha365d;
      }
      return rotHorizon === '1d' ? x.pct : rotHorizon === '30d' ? x.per30d : x.per365d;
    };

    return list
      .map((item) => ({ item, val: getVal(item) }))
      .filter((x): x is { item: ExtractedIndex; val: number } => x.val != null && Number.isFinite(x.val))
      .sort((a, b) => b.val - a.val)
      .slice(0, 18);
  }, [extractedList, rotHorizon, rotAlphaMode]);

  // Scatter Matrix data (P/E vs Return)
  const scatterPoints = useMemo(() => {
    return extractedList
      .filter((x) => {
        if (x.category === 'volatility' || x.pe == null || x.pe <= 0 || x.pe > 90) return false;
        const ret = scatterHorizon === '365d' ? x.per365d : x.per30d;
        return ret != null && Number.isFinite(ret);
      })
      .map((x) => ({
        item: x,
        pe: x.pe!,
        ret: scatterHorizon === '365d' ? x.per365d! : x.per30d!,
      }));
  }, [extractedList, scatterHorizon]);

  // Filtered & sorted index cards/rows
  const filteredIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = extractedList.filter((x) => {
      if (catFilter !== 'all' && x.category !== catFilter) return false;
      if (q && !x.symbol.toLowerCase().includes(q)) return false;
      return true;
    });

    const numCmp = (a: number | null, b: number | null, dir: 1 | -1) => {
      if (a == null && b == null) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      return (a - b) * dir;
    };

    switch (sortBy) {
      case 'pctDesc':
        list = [...list].sort((a, b) => numCmp(a.pct, b.pct, -1));
        break;
      case 'pctAsc':
        list = [...list].sort((a, b) => numCmp(a.pct, b.pct, 1));
        break;
      case 'm1Desc':
        list = [...list].sort((a, b) => numCmp(a.per30d, b.per30d, -1));
        break;
      case 'y1Desc':
        list = [...list].sort((a, b) => numCmp(a.per365d, b.per365d, -1));
        break;
      case 'breadthDesc':
        list = [...list].sort((a, b) => numCmp(a.advPct, b.advPct, -1));
        break;
      case 'peAsc':
        list = [...list].sort((a, b) => numCmp(a.pe, b.pe, 1));
        break;
      case 'dyDesc':
        list = [...list].sort((a, b) => numCmp(a.dy, b.dy, -1));
        break;
      case 'near52Hi':
        list = [...list].sort((a, b) => numCmp(a.dist52HiPct, b.dist52HiPct, -1));
        break;
      case 'nameAsc':
        list = [...list].sort((a, b) => a.symbol.localeCompare(b.symbol));
        break;
      default:
        break;
    }
    return list;
  }, [extractedList, catFilter, searchQuery, sortBy]);

  const nseIndicesSheetTables = useMemo<PageSheetTable[]>(() => {
    const tables: PageSheetTable[] = [
      {
        tabName: 'NSE - Indices',
        description: `All NSE India indices (${filteredIndices.length} indices)`,
        headers: [
          'Index',
          'Category',
          'Last',
          'Variation',
          'ChgPct',
          'Open',
          'High',
          'Low',
          'PrevClose',
          'PE',
          'PB',
          'DivYield',
          'Advances',
          'Declines',
          'Perf30D',
          'Perf365D',
          'YearHigh',
          'YearLow',
        ],
        rows: filteredIndices.map((x) => [
          x.symbol,
          x.category,
          x.last,
          x.variation ?? '',
          x.pct ?? '',
          x.open ?? '',
          x.high ?? '',
          x.low ?? '',
          x.prevClose ?? '',
          x.pe ?? '',
          x.pb ?? '',
          x.dy ?? '',
          x.advances ?? '',
          x.declines ?? '',
          x.per30d ?? '',
          x.per365d ?? '',
          x.yearHigh ?? '',
          x.yearLow ?? '',
        ]),
      },
    ];
    if (selectedIndex && consRows.length > 0) {
      tables.push({
        tabName: 'NSE - Index Constituents',
        description: `Constituents of ${selectedIndex.symbol}`,
        headers: ['Index', 'Symbol', 'LTP', 'Change', 'ChgPct', 'Volume', 'ValueCr', 'WeightagePct'],
        rows: consRows.map((c) => [
          selectedIndex.symbol,
          c.symbol,
          c.ltp,
          c.change,
          c.pchange,
          c.qty,
          c.valueCr,
          c.weightage ?? '',
        ]),
      });
    }
    return tables;
  }, [filteredIndices, selectedIndex, consRows]);

  usePublishPageSheet('indianIndices', nseIndicesSheetTables);

  // Canvas 1: Sectoral Rotation Horizontal Bar Chart
  useEffect(() => {
    const cv = rotCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(300, host.clientWidth || 540);
      const H = Math.max(250, Math.min(380, rotationSeries.length * 19 + 34));
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const C = getCssPalette();
      if (!rotationSeries.length) {
        g.fillStyle = C.mute;
        g.font = '11px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(loading ? 'Loading NSE indices…' : 'No sectoral return data', W / 2, H / 2);
        return;
      }

      const pad = { l: 130, r: 58, t: 10, b: 18 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(60, H - pad.t - pad.b);
      const maxAbs = Math.max(0.5, ...rotationSeries.map((r) => Math.abs(r.val)));
      const zeroX = pad.l + pw / 2;
      const halfW = pw * 0.48;

      // Center zero axis
      g.strokeStyle = C.line;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(zeroX, pad.t);
      g.lineTo(zeroX, pad.t + ph);
      g.stroke();

      const rowH = ph / rotationSeries.length;
      const barH = Math.max(7, Math.min(13, rowH * 0.66));

      rotationSeries.forEach((row, idx) => {
        const cy = pad.t + idx * rowH + rowH / 2;
        const isSel = row.item.symbol === selectedSymbol;
        const isHov = idx === rotHoverIdx;
        if (isSel || isHov) {
          g.fillStyle = C.grid;
          g.fillRect(0, cy - rowH / 2, W, rowH);
        }

        // Index label (clean short name)
        const shortName = row.item.symbol.replace(/^NIFTY\s*/i, '');
        g.font = `${isSel ? '700' : '500'} 10.5px "JetBrains Mono", monospace`;
        g.fillStyle = isSel ? C.acc2 : C.tx;
        g.textAlign = 'right';
        g.textBaseline = 'middle';
        g.fillText(shortName.slice(0, 17), pad.l - 8, cy);

        // Bar
        const w = (Math.abs(row.val) / maxAbs) * halfW;
        const col = row.val >= 0 ? C.up : C.down;
        g.fillStyle = col;
        g.globalAlpha = isSel || isHov ? 0.96 : 0.78;
        if (row.val >= 0) g.fillRect(zeroX, cy - barH / 2, w, barH);
        else g.fillRect(zeroX - w, cy - barH / 2, w, barH);
        g.globalAlpha = 1;

        // Value text
        g.fillStyle = col;
        g.font = '600 10px "JetBrains Mono", monospace';
        g.textAlign = row.val >= 0 ? 'left' : 'right';
        const valText = `${row.val >= 0 ? '+' : ''}${row.val.toFixed(2)}%`;
        const txtX = row.val >= 0 ? zeroX + w + 5 : zeroX - w - 5;
        g.fillText(valText, txtX, cy);
      });

      g.fillStyle = C.mute;
      g.font = '9.5px "JetBrains Mono", monospace';
      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.fillText(rotAlphaMode === 'alpha' ? '0% (NIFTY 50)' : '0%', zeroX, pad.t + ph + 3);
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [rotationSeries, selectedSymbol, rotHoverIdx, rotAlphaMode, loading, theme]);

  // Canvas 2: Valuation (P/E) vs Momentum Scatter Matrix
  useEffect(() => {
    const cv = scatterCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(260, host.clientWidth || 400);
      const H = 290;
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
        g.fillText('Load all NSE indices to view Valuation × Momentum map', W / 2, H / 2);
        return;
      }

      const pad = { l: 48, r: 16, t: 22, b: 28 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(60, H - pad.t - pad.b);

      const pes = scatterPoints.map((x) => x.pe).sort((a, b) => a - b);
      const rets = scatterPoints.map((x) => x.ret);
      const medPe = pes[Math.floor(pes.length / 2)];
      const minPe = Math.max(4, Math.min(...pes) - 2);
      const maxPe = Math.max(...pes) + 2;
      const minRet = Math.min(-5, ...rets) - 2;
      const maxRet = Math.max(5, ...rets) + 2;

      const xOf = (pe: number) => pad.l + ((pe - minPe) / Math.max(1, maxPe - minPe)) * pw;
      const yOf = (ret: number) => pad.t + ph - ((ret - minRet) / Math.max(1, maxRet - minRet)) * ph;

      // Grid & Quadrant lines
      const qx = xOf(medPe);
      const qy = yOf(0);
      g.strokeStyle = C.line;
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      g.beginPath();
      g.moveTo(qx, pad.t);
      g.lineTo(qx, pad.t + ph);
      g.moveTo(pad.l, qy);
      g.lineTo(pad.l + pw, qy);
      g.stroke();
      g.setLineDash([]);

      // Quadrant titles
      g.font = '600 9px "JetBrains Mono", monospace';
      g.fillStyle = C.up;
      g.textAlign = 'left';
      g.textBaseline = 'top';
      g.fillText('VALUE LEADERS (Low P/E · +Ret)', pad.l + 4, pad.t + 2);
      g.fillStyle = C.acc2;
      g.textAlign = 'right';
      g.fillText('GROWTH PREMIUM (High P/E · +Ret)', pad.l + pw - 4, pad.t + 2);
      g.fillStyle = C.mute;
      g.textAlign = 'left';
      g.textBaseline = 'bottom';
      g.fillText('DEEP VALUE (-Ret)', pad.l + 4, pad.t + ph - 2);
      g.fillStyle = C.down;
      g.textAlign = 'right';
      g.fillText('EXPENSIVE LAGGARD', pad.l + pw - 4, pad.t + ph - 2);

      // Axis ticks
      g.fillStyle = C.mute;
      g.font = '9.5px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      g.fillText(`${maxRet.toFixed(0)}%`, pad.l - 5, pad.t + 6);
      g.fillText(`0%`, pad.l - 5, qy);
      g.fillText(`${minRet.toFixed(0)}%`, pad.l - 5, pad.t + ph - 6);

      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.fillText(`P/E ${minPe.toFixed(0)}`, pad.l, pad.t + ph + 6);
      g.fillText(`Med ${medPe.toFixed(1)}`, qx, pad.t + ph + 6);
      g.fillText(`P/E ${maxPe.toFixed(0)}`, pad.l + pw - 8, pad.t + ph + 6);

      // Dots
      for (const pt of scatterPoints) {
        const x = xOf(pt.pe);
        const y = yOf(pt.ret);
        const isSel = pt.item.symbol === selectedSymbol;
        const isHov = pt.item.symbol === scatterHoverSym;
        const col = pt.ret >= 0 ? (pt.pe <= medPe ? C.up : C.acc2) : C.down;
        const r = isSel || isHov ? 5.5 : pt.item.category === 'sectoral' ? 3.8 : 3.0;

        g.fillStyle = col;
        g.globalAlpha = isSel || isHov ? 1 : 0.72;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = 1;

        if (isSel || isHov || pt.item.symbol === 'NIFTY 50' || pt.item.symbol === 'NIFTY BANK') {
          const short = pt.item.symbol.replace(/^NIFTY\s*/i, '');
          g.font = '600 9px "JetBrains Mono", monospace';
          g.fillStyle = C.tx;
          g.textAlign = x > pad.l + pw * 0.75 ? 'right' : 'left';
          g.textBaseline = 'middle';
          g.fillText(short, x > pad.l + pw * 0.75 ? x - 7 : x + 7, y);
        }
      }
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [scatterPoints, selectedSymbol, scatterHoverSym, theme]);

  // Canvas 3: Selected Index 30-Day Price Sparkline
  useEffect(() => {
    const cv = histCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(220, host.clientWidth || 320);
      const H = 110;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const C = getCssPalette();
      if (histPts.length < 2) {
        g.fillStyle = C.mute;
        g.font = '10.5px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(
          histLoading ? 'Fetching recent sessions…' : 'Recent session curve unavailable for this index',
          W / 2,
          H / 2
        );
        return;
      }

      const pad = { l: 8, r: 8, t: 14, b: 18 };
      const pw = W - pad.l - pad.r;
      const ph = H - pad.t - pad.b;
      const vals = histPts.map((x) => x.close);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const span = Math.max(1e-6, maxV - minV);
      const xOf = (i: number) => pad.l + (i / (histPts.length - 1)) * pw;
      const yOf = (v: number) => pad.t + ph - ((v - minV) / span) * ph;

      const isUp = vals[vals.length - 1] >= vals[0];
      const col = isUp ? C.up : C.down;

      g.beginPath();
      g.moveTo(xOf(0), pad.t + ph);
      histPts.forEach((p, i) => g.lineTo(xOf(i), yOf(p.close)));
      g.lineTo(xOf(histPts.length - 1), pad.t + ph);
      g.closePath();
      g.fillStyle = isUp ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)';
      g.fill();

      g.strokeStyle = col;
      g.lineWidth = 1.8;
      g.beginPath();
      histPts.forEach((p, i) => {
        if (i === 0) g.moveTo(xOf(i), yOf(p.close));
        else g.lineTo(xOf(i), yOf(p.close));
      });
      g.stroke();

      g.fillStyle = C.mute;
      g.font = '9.5px "JetBrains Mono", monospace';
      g.textBaseline = 'top';
      g.textAlign = 'left';
      g.fillText(histPts[0].date, pad.l, pad.t + ph + 3);
      g.textAlign = 'right';
      g.fillText(`${histPts[histPts.length - 1].date}`, pad.l + pw, pad.t + ph + 3);
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [histPts, histLoading, theme]);

  // Constituents analytics for the selected index
  const consAnalytics = useMemo(() => {
    if (!consRows.length) return null;
    const up = consRows.filter((r) => r.pchange > 0).length;
    const dn = consRows.filter((r) => r.pchange < 0).length;
    const flat = consRows.length - up - dn;
    const byPct = [...consRows].sort((a, b) => b.pchange - a.pchange);
    const gainers = byPct.slice(0, 5);
    const losers = [...byPct].reverse().slice(0, 5);
    const topDrivers = [...consRows]
      .filter((r) => r.weightage != null)
      .sort((a, b) => Math.abs(b.impactScore) - Math.abs(a.impactScore))
      .slice(0, 6);
    const totalTurnover = consRows.reduce((s, r) => s + r.valueCr, 0);
    return { up, dn, flat, gainers, losers, topDrivers, totalTurnover };
  }, [consRows]);

  const scatterHoverPoint = useMemo(
    () => (scatterHoverSym ? scatterPoints.find((p) => p.item.symbol === scatterHoverSym) : null),
    [scatterPoints, scatterHoverSym]
  );

  const catCounts = useMemo(() => {
    const counts: Record<CatFilter, number> = {
      all: extractedList.length,
      benchmark: 0,
      sectoral: 0,
      broad: 0,
      thematic: 0,
      volatility: 0,
    };
    for (const x of extractedList) counts[x.category]++;
    return counts;
  }, [extractedList]);

  return (
    <div className="space-y-4">
      {/* 1. CONTROL BAR + CORE BENCHMARKS HERO STRIP */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              NSE Indices &amp; Sectoral Intelligence
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {extractedList.length} live NSE indices extracted · Valuation, Breadth, 52W Range &amp;
              Constituent Drivers
              {loadedAt ? ` · Updated ${istStamp(loadedAt)}` : ''}
              {errMsg ? ` · Error: ${errMsg}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Key Benchmarks vs Full 139 Indices */}
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setScopeAll(true)}
                className={`px-2.5 py-1 rounded font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                  scopeAll
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                All NSE (139)
              </button>
              <button
                type="button"
                onClick={() => setScopeAll(false)}
                className={`px-2.5 py-1 rounded font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                  !scopeAll
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Core (9)
              </button>
            </div>

            {onNavigate && (
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => onNavigate('indexRange')}
                  className="px-2 py-1 rounded text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer whitespace-nowrap"
                >
                  Daily OHLC
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('indexChain')}
                  className="px-2 py-1 rounded text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer whitespace-nowrap"
                >
                  Option Chain
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => loadIndices(scopeAll)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* 6 Core Benchmark Pulse Strip */}
        {heroIndices.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            {heroIndices.map((idx) => {
              const isSel = selectedIndex?.symbol === idx.symbol;
              const isVix = idx.category === 'volatility';
              const isPos = (idx.pct ?? 0) > 0;
              const isNeg = (idx.pct ?? 0) < 0;
              const chgColor = isPos
                ? isVix
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
                : isNeg
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-500';
              return (
                <button
                  key={idx.symbol}
                  type="button"
                  onClick={() => setSelectedSymbol(idx.symbol)}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer space-y-1.5 ${
                    isSel
                      ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/25'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 truncate">
                      {idx.symbol}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {idx.pe ? `PE ${idx.pe.toFixed(1)}` : isVix ? 'VOL' : ''}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-1 font-mono tabular-nums">
                    <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {niftyNumber(idx.last)}
                    </span>
                    <span className={`text-xs font-semibold ${chgColor}`}>
                      {idx.pct != null ? `${idx.pct > 0 ? '+' : ''}${idx.pct.toFixed(2)}%` : '—'}
                    </span>
                  </div>
                  {/* 52W Range Slider Mini Track */}
                  <div className="space-y-0.5">
                    <div className="h-1 w-full rounded-full bg-slate-200 dark:bg-slate-800 relative overflow-hidden">
                      {idx.w52Pos != null && (
                        <span
                          style={{ width: `${idx.w52Pos}%` }}
                          className={`block h-full ${
                            isVix
                              ? 'bg-amber-500'
                              : idx.w52Pos >= 70
                                ? 'bg-emerald-500'
                                : idx.w52Pos <= 30
                                  ? 'bg-rose-500'
                                  : 'bg-blue-500'
                          }`}
                        />
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                      <span>
                        30d:{' '}
                        {idx.per30d != null
                          ? `${idx.per30d > 0 ? '+' : ''}${idx.per30d.toFixed(1)}%`
                          : '—'}
                      </span>
                      <span>
                        {idx.advances != null && idx.declines != null
                          ? `${idx.advances}↑ ${idx.declines}↓`
                          : `52W ${idx.w52Pos != null ? `${idx.w52Pos.toFixed(0)}%` : '—'}`}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* 4-Column Unboxed Extracted Market-Wide Analytics Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="space-y-0.5">
            <div className="text-[11px] text-slate-400">Index Breadth &amp; Volatility</div>
            <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              <span className="text-emerald-600 dark:text-emerald-400">{marketStats.up} Advancing</span>
              {' · '}
              <span className="text-rose-600 dark:text-rose-400">{marketStats.dn} Declining</span>
            </div>
            <div className="text-[11px] font-mono text-slate-500">
              Avg 1D: {marketStats.avgPct >= 0 ? '+' : ''}
              {marketStats.avgPct.toFixed(2)}% · VIX{' '}
              {marketStats.vix ? niftyNumber(marketStats.vix.last) : '—'}
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="text-[11px] text-slate-400">Daily Outperformer / Laggard</div>
            <div className="font-mono font-bold tabular-nums truncate">
              {marketStats.topGainer && (
                <button
                  type="button"
                  onClick={() => setSelectedSymbol(marketStats.topGainer!.symbol)}
                  className="text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {marketStats.topGainer.symbol.replace(/^NIFTY\s*/i, '')}{' '}
                  {niftyPercent(marketStats.topGainer.pct)}
                </button>
              )}
              {' · '}
              {marketStats.topLoser && (
                <button
                  type="button"
                  onClick={() => setSelectedSymbol(marketStats.topLoser!.symbol)}
                  className="text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  {marketStats.topLoser.symbol.replace(/^NIFTY\s*/i, '')}{' '}
                  {niftyPercent(marketStats.topLoser.pct)}
                </button>
              )}
            </div>
            <div className="text-[11px] font-mono text-slate-500 truncate">
              30D: {marketStats.top30d?.symbol.replace(/^NIFTY\s*/i, '') || '—'}{' '}
              {marketStats.top30d ? niftyPercent(marketStats.top30d.per30d) : ''} · 1Y:{' '}
              {marketStats.top365d?.symbol.replace(/^NIFTY\s*/i, '') || '—'}{' '}
              {marketStats.top365d ? niftyPercent(marketStats.top365d.per365d) : ''}
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="text-[11px] text-slate-400">52-Week Structure</div>
            <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {marketStats.near52HiCount} near 52W High (≤5%)
            </div>
            <div className="text-[11px] font-mono text-slate-500">
              {marketStats.deepDrawdownCount} in &gt;20% drawdown from 52W peak
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="text-[11px] text-slate-400">Extracted Valuation Multiples</div>
            <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              Median P/E {marketStats.medianPe ? marketStats.medianPe.toFixed(1) : '—'}
              {marketStats.cheapestPe
                ? ` · Low ${marketStats.cheapestPe.symbol.replace(/^NIFTY\s*/i, '')} (${marketStats.cheapestPe.pe?.toFixed(1)})`
                : ''}
            </div>
            <div className="text-[11px] font-mono text-slate-500">
              Top Yield:{' '}
              {marketStats.highestDy
                ? `${marketStats.highestDy.symbol.replace(/^NIFTY\s*/i, '')} (${marketStats.highestDy.dy?.toFixed(2)}%)`
                : '—'}
            </div>
          </div>
        </div>
      </section>

      {/* 2. SECTORAL ROTATION CHART + VALUATION VS MOMENTUM SCATTER */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Sectoral Performance & Alpha Rotation Bar Chart */}
        <section className="xl:col-span-7 td-card p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Sectoral &amp; Key Index Rotation (Click Bar to Inspect)
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                {rotAlphaMode === 'alpha'
                  ? 'Relative Alpha (Index Return − NIFTY 50 Return)'
                  : 'Absolute Percentage Return across Horizon'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5">
                {(['1d', '30d', '365d'] as const).map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setRotHorizon(h)}
                    className={`px-2 py-0.5 rounded font-mono uppercase cursor-pointer ${
                      rotHorizon === h
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {h === '365d' ? '1Y' : h}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => setRotAlphaMode('abs')}
                  className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                    rotAlphaMode === 'abs'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Return %
                </button>
                <button
                  type="button"
                  onClick={() => setRotAlphaMode('alpha')}
                  className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                    rotAlphaMode === 'alpha'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  vs Nifty50
                </button>
              </div>
            </div>
          </div>

          <div className="w-full overflow-hidden">
            <canvas
              ref={rotCanvasRef}
              onMouseMove={(e) => {
                if (!rotationSeries.length) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ph = Math.max(60, rect.height - 28);
                const y = e.clientY - rect.top - 10;
                if (y < 0 || y > ph) {
                  setRotHoverIdx(null);
                  return;
                }
                const idx = Math.min(
                  rotationSeries.length - 1,
                  Math.max(0, Math.floor((y / ph) * rotationSeries.length))
                );
                setRotHoverIdx(idx);
              }}
              onMouseLeave={() => setRotHoverIdx(null)}
              onClick={() => {
                if (rotHoverIdx != null && rotationSeries[rotHoverIdx]) {
                  setSelectedSymbol(rotationSeries[rotHoverIdx].item.symbol);
                }
              }}
              className="w-full cursor-pointer"
            />
          </div>
        </section>

        {/* Right: Valuation (P/E) vs Momentum Scatter Matrix */}
        <section className="xl:col-span-5 td-card p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Valuation (P/E) × Momentum Quadrant
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                {scatterPoints.length} indices mapped · Click dot to inspect
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              {(['365d', '30d'] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setScatterHorizon(h)}
                  className={`px-2 py-0.5 rounded font-mono uppercase cursor-pointer ${
                    scatterHorizon === h
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {h === '365d' ? '1Y Ret' : '30D Ret'}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full h-[290px]">
            <canvas
              ref={scatterCanvasRef}
              onMouseMove={(e) => {
                if (scatterPoints.length < 2) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const pad = { l: 48, r: 16, t: 22, b: 28 };
                const pw = Math.max(60, rect.width - pad.l - pad.r);
                const ph = Math.max(60, rect.height - pad.t - pad.b);
                const pes = scatterPoints.map((x) => x.pe);
                const rets = scatterPoints.map((x) => x.ret);
                const minPe = Math.max(4, Math.min(...pes) - 2);
                const maxPe = Math.max(...pes) + 2;
                const minRet = Math.min(-5, ...rets) - 2;
                const maxRet = Math.max(5, ...rets) + 2;
                const mx = e.clientX - rect.left;
                const my = e.clientY - rect.top;

                let best: { sym: string; dist: number } | null = null;
                for (const pt of scatterPoints) {
                  const x = pad.l + ((pt.pe - minPe) / Math.max(1, maxPe - minPe)) * pw;
                  const y = pad.t + ph - ((pt.ret - minRet) / Math.max(1, maxRet - minRet)) * ph;
                  const dist = Math.hypot(mx - x, my - y);
                  if (dist <= 16 && (!best || dist < best.dist)) {
                    best = { sym: pt.item.symbol, dist };
                  }
                }
                setScatterHoverSym(best ? best.sym : null);
              }}
              onMouseLeave={() => setScatterHoverSym(null)}
              onClick={() => {
                if (scatterHoverSym) setSelectedSymbol(scatterHoverSym);
              }}
              className="w-full h-full cursor-pointer"
            />
            {scatterHoverPoint && (
              <div className="absolute top-6 left-14 pointer-events-none px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow text-[11px] font-mono tabular-nums space-y-0.5">
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  {scatterHoverPoint.item.symbol}
                </div>
                <div className="text-slate-500">
                  P/E {scatterHoverPoint.pe.toFixed(2)} · P/B{' '}
                  {scatterHoverPoint.item.pb?.toFixed(2) ?? '—'} · ROE{' '}
                  {scatterHoverPoint.item.impliedRoe != null
                    ? `${scatterHoverPoint.item.impliedRoe.toFixed(1)}%`
                    : '—'}
                </div>
                <div
                  className={
                    scatterHoverPoint.ret >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {scatterHorizon === '365d' ? '1Y' : '30D'}:{' '}
                  {scatterHoverPoint.ret >= 0 ? '+' : ''}
                  {scatterHoverPoint.ret.toFixed(2)}% · 52W Pos{' '}
                  {scatterHoverPoint.item.w52Pos?.toFixed(0) ?? '—'}%
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 3. SELECTED INDEX DEEP-DIVE EXTRACTOR + CONSTITUENT MOVERS */}
      {selectedIndex && (
        <section className="td-card p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {selectedIndex.symbol} · Extracted Intelligence
              </h3>
              <span className="text-xs font-mono text-slate-500">
                {CAT_LABELS[selectedIndex.category]} · Last {niftyNumber(selectedIndex.last)} (
                <span
                  className={
                    (selectedIndex.pct ?? 0) >= 0
                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'text-rose-600 dark:text-rose-400 font-semibold'
                  }
                >
                  {(selectedIndex.variation ?? 0) > 0 ? '+' : ''}
                  {niftyNumber(selectedIndex.variation)} / {niftyPercent(selectedIndex.pct)}
                </span>
                )
              </span>
            </div>

            <div className="text-[11px] font-mono text-slate-400">
              {selectedIndex.alpha1d != null && (
                <span>
                  1D Alpha vs Nifty:{' '}
                  <strong
                    className={
                      selectedIndex.alpha1d >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {selectedIndex.alpha1d >= 0 ? '+' : ''}
                    {selectedIndex.alpha1d.toFixed(2)}%
                  </strong>
                  {' · '}
                </span>
              )}
              {selectedIndex.alpha30d != null && (
                <span>
                  30D Alpha:{' '}
                  <strong
                    className={
                      selectedIndex.alpha30d >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {selectedIndex.alpha30d >= 0 ? '+' : ''}
                    {selectedIndex.alpha30d.toFixed(2)}%
                  </strong>
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Left 5 cols: Valuation, Range Bars, 30D Trend Sparkline */}
            <div className="xl:col-span-5 space-y-4">
              {/* Intraday & 52W Range Visual Bars */}
              <div className="space-y-3 text-xs font-mono tabular-nums">
                <div>
                  <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                    <span>Intraday Low {niftyNumber(selectedIndex.low)}</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Day Pos {selectedIndex.dayRangePos != null ? `${selectedIndex.dayRangePos.toFixed(0)}%` : '—'}
                    </span>
                    <span>High {niftyNumber(selectedIndex.high)}</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    {selectedIndex.dayRangePos != null && (
                      <div
                        style={{ width: `${selectedIndex.dayRangePos}%` }}
                        className="h-full bg-blue-500"
                      />
                    )}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                    <span>52W Low {niftyNumber(selectedIndex.yearLow)}</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      52W Pos {selectedIndex.w52Pos != null ? `${selectedIndex.w52Pos.toFixed(0)}%` : '—'} · Peak{' '}
                      {selectedIndex.dist52HiPct != null ? `${selectedIndex.dist52HiPct.toFixed(1)}%` : '—'}
                    </span>
                    <span>High {niftyNumber(selectedIndex.yearHigh)}</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    {selectedIndex.w52Pos != null && (
                      <div
                        style={{ width: `${selectedIndex.w52Pos}%` }}
                        className={`h-full ${
                          selectedIndex.w52Pos >= 70
                            ? 'bg-emerald-500'
                            : selectedIndex.w52Pos <= 30
                              ? 'bg-rose-500'
                              : 'bg-amber-500'
                        }`}
                      />
                    )}
                  </div>
                </div>
              </div>

              {/* Extracted Fundamental & Technical Metrics Grid */}
              <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
                <div>
                  <div className="text-[10px] text-slate-400">P/E · P/B</div>
                  <div className="font-bold">
                    {selectedIndex.pe ? selectedIndex.pe.toFixed(2) : '—'} ·{' '}
                    {selectedIndex.pb ? selectedIndex.pb.toFixed(2) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Div / Earn Yield</div>
                  <div className="font-bold">
                    {selectedIndex.dy != null ? `${selectedIndex.dy.toFixed(2)}%` : '—'} ·{' '}
                    {selectedIndex.earningsYield != null
                      ? `${selectedIndex.earningsYield.toFixed(1)}%`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Implied ROE</div>
                  <div className="font-bold text-blue-600 dark:text-blue-400">
                    {selectedIndex.impliedRoe != null ? `${selectedIndex.impliedRoe.toFixed(1)}%` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Opening Gap</div>
                  <div
                    className={`font-bold ${
                      (selectedIndex.gapPct ?? 0) >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {selectedIndex.gapPct != null
                      ? `${selectedIndex.gapPct >= 0 ? '+' : ''}${selectedIndex.gapPct.toFixed(2)}%`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">30D / 365D Ret</div>
                  <div className="font-bold">
                    {niftyPercent(selectedIndex.per30d)} / {niftyPercent(selectedIndex.per365d)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Adv / Dec</div>
                  <div className="font-bold">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {selectedIndex.advances ?? '—'}
                    </span>
                    {' / '}
                    <span className="text-rose-600 dark:text-rose-400">
                      {selectedIndex.declines ?? '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 45-Day Session Trajectory */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[10.5px] font-mono text-slate-400 mb-1">
                  Recent Session Trajectory ({selectedIndex.symbol})
                </div>
                <div className="w-full h-[110px]">
                  <canvas ref={histCanvasRef} className="w-full h-full" />
                </div>
              </div>
            </div>

            {/* Right 7 cols: Live Constituent Breakdown (Gainers / Losers / Weight Drivers) */}
            <div className="xl:col-span-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Extracted Index Constituents ({selectedIndex.symbol})
                </span>
                {consAnalytics && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    Breadth: <strong className="text-emerald-600 dark:text-emerald-400">{consAnalytics.up} Up</strong> ·{' '}
                    <strong className="text-rose-600 dark:text-rose-400">{consAnalytics.dn} Down</strong> · Turnover ₹
                    {consAnalytics.totalTurnover.toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr
                  </span>
                )}
              </div>

              {consLoading ? (
                <div className="py-10 text-center text-xs font-mono text-slate-400">
                  Extracting constituents &amp; weight drivers for {selectedIndex.symbol}…
                </div>
              ) : consAnalytics ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
                  {/* Top Gainers */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                      <ArrowUpRight className="w-3.5 h-3.5" /> Top Gainers
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70 border border-slate-100 dark:border-slate-800 rounded-lg">
                      {consAnalytics.gainers.map((g) => (
                        <button
                          key={g.symbol}
                          type="button"
                          onClick={() => onOpenNseStock(g.symbol)}
                          className="w-full flex items-center justify-between px-2.5 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                        >
                          <div>
                            <div className="font-bold text-slate-800 dark:text-slate-100">
                              {g.symbol}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              LTP {niftyNumber(g.ltp)}
                              {g.weightage != null ? ` · Wt ${g.weightage.toFixed(1)}%` : ''}
                            </div>
                          </div>
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            +{g.pchange.toFixed(2)}%
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Top Losers */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                      <ArrowDownRight className="w-3.5 h-3.5" /> Top Losers
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70 border border-slate-100 dark:border-slate-800 rounded-lg">
                      {consAnalytics.losers.map((l) => (
                        <button
                          key={l.symbol}
                          type="button"
                          onClick={() => onOpenNseStock(l.symbol)}
                          className="w-full flex items-center justify-between px-2.5 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                        >
                          <div>
                            <div className="font-bold text-slate-800 dark:text-slate-100">
                              {l.symbol}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              LTP {niftyNumber(l.ltp)}
                              {l.weightage != null ? ` · Wt ${l.weightage.toFixed(1)}%` : ''}
                            </div>
                          </div>
                          <span className="text-rose-600 dark:text-rose-400 font-semibold">
                            {l.pchange.toFixed(2)}%
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Top Weightage / Index Point Drivers */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                      Index Weight Drivers
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70 border border-slate-100 dark:border-slate-800 rounded-lg">
                      {consAnalytics.topDrivers.map((d) => (
                        <button
                          key={d.symbol}
                          type="button"
                          onClick={() => onOpenNseStock(d.symbol)}
                          className="w-full flex items-center justify-between px-2.5 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                        >
                          <div>
                            <div className="font-bold text-slate-800 dark:text-slate-100">
                              {d.symbol}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              Wt {d.weightage?.toFixed(2)}% · {d.pchange >= 0 ? '+' : ''}
                              {d.pchange.toFixed(2)}%
                            </div>
                          </div>
                          <span
                            className={`font-semibold ${
                              d.impactScore >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {d.impactScore >= 0 ? '+' : ''}
                            {d.impactScore.toFixed(1)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="py-10 text-center text-xs font-mono text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                  {consErr || 'Select a benchmark or sectoral index to view live constituent breakdown.'}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* 4. INDEX DIRECTORY: FILTERABLE VISUAL CARDS GRID OR SORTABLE QUANTITATIVE MATRIX */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Category Segmented Filter */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              {(
                [
                  ['all', `All (${catCounts.all})`],
                  ['benchmark', `Benchmarks (${catCounts.benchmark})`],
                  ['sectoral', `Sectoral (${catCounts.sectoral})`],
                  ['broad', `Broad Cap (${catCounts.broad})`],
                  ['thematic', `Thematic (${catCounts.thematic})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCatFilter(id)}
                  className={`px-2.5 py-1 rounded font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                    catFilter === id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter index…"
                className="pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 w-44 focus:outline-none focus:border-blue-500"
              />
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
            >
              <option value="default">Sort: NSE Order</option>
              <option value="pctDesc">Sort: Top 1D Gainers</option>
              <option value="pctAsc">Sort: Top 1D Losers</option>
              <option value="m1Desc">Sort: Best 30D Return</option>
              <option value="y1Desc">Sort: Best 1Y Return</option>
              <option value="breadthDesc">Sort: Strongest Breadth</option>
              <option value="near52Hi">Sort: Nearest 52W High</option>
              <option value="peAsc">Sort: Lowest P/E</option>
              <option value="dyDesc">Sort: Highest Div Yield</option>
              <option value="nameAsc">Sort: Name A–Z</option>
            </select>

            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`px-2.5 py-1 rounded font-mono cursor-pointer ${
                  viewMode === 'cards'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Visual Cards
              </button>
              <button
                type="button"
                onClick={() => setViewMode('matrix')}
                className={`px-2.5 py-1 rounded font-mono cursor-pointer ${
                  viewMode === 'matrix'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Extracted Matrix
              </button>
            </div>
          </div>
        </div>

        {viewMode === 'cards' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 max-h-[72vh] overflow-y-auto pr-1">
            {filteredIndices.map((idx) => {
              const isSel = selectedIndex?.symbol === idx.symbol;
              const isPos = (idx.pct ?? 0) > 0;
              const isNeg = (idx.pct ?? 0) < 0;
              return (
                <button
                  key={idx.symbol}
                  type="button"
                  onClick={() => setSelectedSymbol(idx.symbol)}
                  className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer space-y-2.5 ${
                    isSel
                      ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/25'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                        {idx.symbol}
                      </div>
                      <div className="text-[10.5px] font-mono text-slate-400">
                        {CAT_LABELS[idx.category]}
                        {idx.alpha1d != null
                          ? ` · Alpha ${idx.alpha1d >= 0 ? '+' : ''}${idx.alpha1d.toFixed(2)}%`
                          : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {niftyNumber(idx.last)}
                      </div>
                      <div
                        className={`text-xs font-semibold ${
                          isPos
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isNeg
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {idx.variation != null
                          ? `${idx.variation > 0 ? '+' : ''}${niftyNumber(idx.variation)} (${niftyPercent(idx.pct)})`
                          : niftyPercent(idx.pct)}
                      </div>
                    </div>
                  </div>

                  {/* Dual Visual Bars: Day Pos & 52W Pos */}
                  <div className="grid grid-cols-2 gap-3 text-[10px] font-mono tabular-nums">
                    <div>
                      <div className="flex justify-between text-slate-400 mb-0.5">
                        <span>Day Range</span>
                        <span>{idx.dayRangePos != null ? `${idx.dayRangePos.toFixed(0)}%` : '—'}</span>
                      </div>
                      <div className="h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        {idx.dayRangePos != null && (
                          <span
                            style={{ width: `${idx.dayRangePos}%` }}
                            className="block h-full bg-blue-500"
                          />
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-400 mb-0.5">
                        <span>52W Pos</span>
                        <span>{idx.dist52HiPct != null ? `${idx.dist52HiPct.toFixed(1)}% Hi` : '—'}</span>
                      </div>
                      <div className="h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        {idx.w52Pos != null && (
                          <span
                            style={{ width: `${idx.w52Pos}%` }}
                            className={`block h-full ${
                              idx.w52Pos >= 70
                                ? 'bg-emerald-500'
                                : idx.w52Pos <= 30
                                  ? 'bg-rose-500'
                                  : 'bg-amber-500'
                            }`}
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Extracted Footer Metrics */}
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[10.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    <span>
                      {idx.pe ? `PE ${idx.pe.toFixed(1)} · PB ${idx.pb?.toFixed(1) ?? '—'}` : 'Valuation —'}
                      {idx.dy != null ? ` · DY ${idx.dy.toFixed(1)}%` : ''}
                    </span>
                    <span>
                      30d {niftyPercent(idx.per30d)} · 1Y {niftyPercent(idx.per365d)}
                    </span>
                  </div>
                </button>
              );
            })}
            {!filteredIndices.length && (
              <div className="col-span-full py-10 text-center text-xs text-slate-400">
                {loading ? 'Loading NSE indices…' : 'No indices match your current filter.'}
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[70vh] border border-slate-100 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs font-mono text-left tabular-nums">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-2.5">Index</th>
                  <th className="py-2 px-2.5 text-right">Last</th>
                  <th className="py-2 px-2.5 text-right">1D Chg / %</th>
                  <th className="py-2 px-2.5 text-right">Gap %</th>
                  <th className="py-2 px-2.5 text-right">Day Pos</th>
                  <th className="py-2 px-2.5 text-right">52W Pos / Hi%</th>
                  <th className="py-2 px-2.5 text-right">Alpha (Nifty)</th>
                  <th className="py-2 px-2.5 text-right">P/E · P/B · DY</th>
                  <th className="py-2 px-2.5 text-right">Imp ROE</th>
                  <th className="py-2 px-2.5 text-right">Adv / Dec</th>
                  <th className="py-2 px-2.5 text-right">30D · 1Y</th>
                </tr>
              </thead>
              <tbody className="td-stagger-rows divide-y divide-slate-100 dark:divide-slate-800/70">
                {filteredIndices.map((idx) => {
                  const isPos = (idx.pct ?? 0) > 0;
                  const isNeg = (idx.pct ?? 0) < 0;
                  const cls = isPos
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : isNeg
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-500';
                  return (
                    <tr
                      key={idx.symbol}
                      onClick={() => setSelectedSymbol(idx.symbol)}
                      className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/60 ${
                        selectedIndex?.symbol === idx.symbol ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                      }`}
                    >
                      <td className="py-1.5 px-2.5 font-semibold text-slate-900 dark:text-slate-100">
                        {idx.symbol}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">{niftyNumber(idx.last)}</td>
                      <td className={`py-1.5 px-2.5 text-right font-semibold ${cls}`}>
                        {idx.variation != null
                          ? `${idx.variation > 0 ? '+' : ''}${niftyNumber(idx.variation)} · ${niftyPercent(idx.pct)}`
                          : niftyPercent(idx.pct)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">
                        {idx.gapPct != null
                          ? `${idx.gapPct > 0 ? '+' : ''}${idx.gapPct.toFixed(2)}%`
                          : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">
                        {idx.dayRangePos != null ? `${idx.dayRangePos.toFixed(0)}%` : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">
                        {idx.w52Pos != null ? `${idx.w52Pos.toFixed(0)}%` : '—'} /{' '}
                        {idx.dist52HiPct != null ? `${idx.dist52HiPct.toFixed(1)}%` : '—'}
                      </td>
                      <td
                        className={`py-1.5 px-2.5 text-right ${
                          (idx.alpha1d ?? 0) >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {idx.alpha1d != null
                          ? `${idx.alpha1d >= 0 ? '+' : ''}${idx.alpha1d.toFixed(2)}%`
                          : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">
                        {idx.pe ? idx.pe.toFixed(1) : '—'} · {idx.pb ? idx.pb.toFixed(1) : '—'} ·{' '}
                        {idx.dy != null ? `${idx.dy.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-blue-600 dark:text-blue-400">
                        {idx.impliedRoe != null ? `${idx.impliedRoe.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">
                        {idx.advances ?? '—'} / {idx.declines ?? '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">
                        {niftyPercent(idx.per30d)} / {niftyPercent(idx.per365d)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
