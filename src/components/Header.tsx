import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, BellOff, Bookmark, ChevronDown, Command, FileSpreadsheet, Menu, Moon, Search, SlidersHorizontal, Star, Sun, X } from 'lucide-react';
import { Candle, NavGroupId, SymbolMode, SymbolSource, ViewId } from '../types';
import { ASSETS, NAV_GROUPS, VIEW_LABELS, YF_NAMES, assetOf, yfGroup } from '../services/symbols';
import { useGoogleSheets } from '../contexts/GoogleSheetsContext';
import { formatPriceChange } from '../utils/dayLevels';
import { fp, fv, readStorageJson, writeStorageJson } from '../utils/format';

export interface PickerItem {
  key: string;
  k: SymbolSource;
  s: string;
  t: string;
  q: string;
  n: string;
  g: string;
  known: boolean;
  blob: string;
}

const GROUPS: [string, string, string][] = [
  ['usdt', 'Crypto · USDT', 'USDT'],
  ['perp', 'Crypto · USDT futures only', 'FUT'],
  ['inidx', 'Indices · India', 'IDX'],
  ['wdidx', 'Indices · World', 'IDX'],
  ['cmd', 'Commodities', 'CMD'],
  ['fx', 'Forex', 'FX'],
  ['instk', 'Stocks · India', 'IN'],
  ['stk', 'Stocks · Global', 'STK'],
  ['nse', 'NSE stocks', 'NSE'],
];

const CATS_BY: Record<SymbolMode, { id: string; label: string; groups?: string[] }[]> = {
  crypto: [
    { id: 'all', label: 'All' },
    { id: 'pin', label: '★ Pinned' },
    { id: 'usdt', label: 'Spot', groups: ['usdt'] },
    { id: 'perp', label: 'Futures', groups: ['perp'] },
  ],
  yf: [
    { id: 'all', label: 'All' },
    { id: 'pin', label: '★ Pinned' },
    { id: 'idx', label: 'Indices', groups: ['inidx', 'wdidx'] },
    { id: 'stk', label: 'Stocks', groups: ['instk', 'stk'] },
    { id: 'cmd', label: 'Commodities', groups: ['cmd'] },
    { id: 'fx', label: 'Forex', groups: ['fx'] },
  ],
  nse: [
    { id: 'all', label: 'All' },
    { id: 'pin', label: '★ Pinned' },
  ],
};

function gIdx(g: string) {
  return GROUPS.findIndex((x) => x[0] === g);
}

function rankItem(x: PickerItem, q: string): number {
  const sl = x.s.toLowerCase();
  const tl = x.t.toLowerCase();
  if (sl === q || tl === q) return 0;
  if (sl.startsWith(q) || tl.startsWith(q)) return 1;
  if (x.blob.split(/[\s·/&.\-]+/).some((w) => w.startsWith(q))) return 2;
  if (x.blob.includes(q)) return 4;
  return -1;
}

let cachedMeasureCtx: CanvasRenderingContext2D | null = null;

function measureMonoText(text: string): number {
  if (typeof document === 'undefined') return (text || '').length * 7.5;
  try {
    if (!cachedMeasureCtx) {
      const canvas = document.createElement('canvas');
      cachedMeasureCtx = canvas.getContext('2d');
      if (cachedMeasureCtx) {
        cachedMeasureCtx.font =
          '500 12px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
      }
    }
    if (!cachedMeasureCtx) return (text || '').length * 7.5;
    return cachedMeasureCtx.measureText(text).width;
  } catch {
    return (text || '').length * 7.5;
  }
}

function tfToMs(tfStr?: string): number {
  if (!tfStr) return 900_000;
  const match = tfStr.trim().match(/^(\d+)([smhdwkM]?)$/i);
  if (!match) return 900_000;
  const val = parseInt(match[1], 10);
  const unit = (match[2] || 'm').toLowerCase();
  switch (unit) {
    case 's': return val * 1_000;
    case 'm': return val * 60_000;
    case 'h': return val * 3_600_000;
    case 'd': return val * 86_400_000;
    case 'w':
    case 'k': return val * 7 * 86_400_000;
    case 'M': return val * 30 * 86_400_000;
    default: return val * 60_000;
  }
}

function fmtTrendVol(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs === 0) return '0';
  return new Intl.NumberFormat('en', {
    notation: 'compact',
    maximumFractionDigits: abs >= 10 ? 1 : 2,
  }).format(v);
}

interface HeaderProps {
  nav: NavGroupId;
  page: ViewId;
  sym: string;
  src: SymbolSource;
  tf?: string;
  dataSource?: 'spot' | 'fut';
  mode: SymbolMode;
  symKind: SymbolMode | null;
  candles: Candle[];
  wsStatus: 'connecting' | 'live' | 'error' | 'idle';
  wsLabel: string;
  lastMessageAtRef?: React.RefObject<number>;
  theme: 'slate' | 'paper';
  macroAlertCount: number;
  notificationCount?: number;
  soundMuted?: boolean;
  dynamicBinanceSyms: Map<string, { base: string; n: string; kind: 'spot' | 'fut' }>;
  cachedNseSymbols: { sym: string; name: string }[];
  sheetHasPending?: boolean;
  hasChartControls?: boolean;
  chartControlsOpen?: boolean;
  onToggleChartControls?: () => void;
  onToggleTheme: () => void;
  onOpenNav: () => void;
  onOpenSearch?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenWorkspacePresets?: () => void;
  onSelectSymbol: (sym: string, src: SymbolSource) => void;
  onSelectView?: (view: ViewId) => void;
  onOpenMacroAlerts: () => void;
  onOpenGoogleSheets?: () => void;
  onToast: (msg: string) => void;
}

const FeedAgeBadge: React.FC<{
  wsStatus: 'connecting' | 'live' | 'error' | 'idle';
  wsLabel: string;
  lastMessageAtRef?: React.RefObject<number>;
  statusDotClass: string;
}> = React.memo(({ wsStatus, wsLabel, lastMessageAtRef, statusDotClass }) => {
  const [liveSec, setLiveSec] = useState(0);

  useEffect(() => {
    if (wsStatus !== 'live' || !lastMessageAtRef) return;
    const sync = () => {
      if (document.hidden) return;
      const last = lastMessageAtRef.current ?? Date.now();
      setLiveSec(Math.max(0, Math.floor((Date.now() - last) / 1000)));
    };
    sync();
    const timer = setInterval(sync, 1000);
    const onVis = () => {
      if (!document.hidden) sync();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [wsStatus, lastMessageAtRef]);

  const displayLabel = wsStatus === 'live' && lastMessageAtRef ? `${liveSec}s` : wsLabel;

  return (
    <div
      className="hidden md:inline-flex items-center justify-center gap-1 w-11 shrink-0 h-7 text-[10px] font-mono font-medium tabular-nums text-slate-500 dark:text-slate-400 select-none"
      title={`Feed status: ${wsStatus.toUpperCase()} · Live age: ${displayLabel}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClass}`} />
      <span className="tabular-nums truncate text-center">{displayLabel}</span>
    </div>
  );
});

export const Header: React.FC<HeaderProps> = React.memo(({
  nav,
  page,
  sym,
  src,
  tf,
  dataSource = 'spot',
  mode,
  symKind,
  candles,
  wsStatus,
  wsLabel,
  lastMessageAtRef,
  theme,
  macroAlertCount,
  notificationCount = 0,
  soundMuted = false,
  sheetHasPending = false,
  hasChartControls = false,
  chartControlsOpen = false,
  onToggleChartControls,
  dynamicBinanceSyms,
  cachedNseSymbols,
  onToggleTheme,
  onOpenNav,
  onOpenSearch,
  onOpenCommandPalette,
  onOpenWorkspacePresets,
  onSelectSymbol,
  onSelectView,
  onOpenMacroAlerts,
  onOpenGoogleSheets,
  onToast,
}) => {
  const { sheetStatus, autoPageSyncActive, hasPendingPush } = useGoogleSheets();
  const [query, setQuery] = useState(sym);
  const [ddOpen, setDdOpen] = useState(false);
  const [ddCat, setDdCat] = useState('all');
  const [ddIdx, setDdIdx] = useState(0);
  const [showStatsTip, setShowStatsTip] = useState(false);

  const [pins, setPins] = useState<string[]>(() => {
    const p = readStorageJson<unknown>('cd-pins-v1', null);
    return Array.isArray(p)
      ? (p as string[])
      : [...ASSETS.slice(0, 5).map((a) => 'bn:' + a.s), 'yf:^NSEI', 'yf:^NSEBANK'];
  });

  const [recents, setRecents] = useState<string[]>(() => {
    const r = readStorageJson<unknown>('cd-recent-v1', []);
    return Array.isArray(r) ? (r as string[]) : [];
  });

  const activeSymbolText = ddOpen ? (query || sym) : sym;
  const inputStyle = useMemo(() => {
    if (ddOpen) {
      return { width: '148px' };
    }
    const textWidth = measureMonoText(activeSymbolText || 'BTC');
    return { width: `${Math.max(54, Math.ceil(textWidth) + 8)}px` };
  }, [activeSymbolText, ddOpen]);

  const searchWrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!ddOpen) setQuery(sym);
  }, [sym, ddOpen]);

  const hasFormingCandle = candles.length >= 2 && !candles[candles.length - 1]?.closed;
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!hasFormingCandle) return;
    const timer = setInterval(() => {
      if (!document.hidden) setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [hasFormingCandle]);

  const currentPrice = candles.length ? candles[candles.length - 1].c : null;
  const prevPriceRef = useRef<number | null>(null);
  const [flashClass, setFlashClass] = useState<'flash-up' | 'flash-dn' | ''>('');

  useEffect(() => {
    prevPriceRef.current = null;
    setFlashClass('');
  }, [sym, src]);

  useEffect(() => {
    if (currentPrice == null) return;
    const prev = prevPriceRef.current;
    prevPriceRef.current = currentPrice;
    if (prev == null || prev === currentPrice) return;
    setFlashClass(currentPrice > prev ? 'flash-up' : 'flash-dn');
    const t = setTimeout(() => setFlashClass(''), 420);
    return () => clearTimeout(t);
  }, [currentPrice]);

  const lastBar = candles.length ? candles[candles.length - 1] : null;
  const prevBar = candles.length >= 2 ? candles[candles.length - 2] : null;
  const lastBarClosed = Boolean(lastBar?.closed);
  const lastBarT = lastBar?.t ?? 0;
  const prevBarT = prevBar?.t ?? 0;

  // 20-bar completed averages only change when a candle closes or symbol/timeframe reloads
  const baselineStats20 = useMemo(() => {
    if (!candles.length) return { avgVol20: null, avgRange20: null, sampleCount: 0 };
    const endIdx = lastBarClosed ? candles.length : candles.length - 1;
    const startIdx = Math.max(0, endIdx - 20);
    const count = endIdx - startIdx;
    if (count <= 0) return { avgVol20: null, avgRange20: null, sampleCount: 0 };
    let sumVol = 0;
    let sumRange = 0;
    for (let i = startIdx; i < endIdx; i++) {
      const bar = candles[i];
      sumVol += bar.v;
      sumRange += Math.abs(bar.h - bar.l);
    }
    return {
      avgVol20: sumVol / count,
      avgRange20: sumRange / count,
      sampleCount: count,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sym, src, tf, candles.length, candles[0]?.o, lastBar?.o, lastBarClosed, lastBarT, prevBarT]);

  const rollingStats = useMemo(() => {
    if (!lastBar) return null;

    const tfMs = tfToMs(tf || '1h');
    const isForming = !lastBar.closed && prevBar != null;
    const elapsed = isForming ? Math.max(0, Math.min(tfMs, nowTick - lastBar.t)) : tfMs;
    const frac = isForming && tfMs > 0 ? Math.max(0, 1 - elapsed / tfMs) : 0;

    // Volume: rolling 1-bar window vs 20-bar completed avg, plus current candle volume
    const rollingVol = isForming && prevBar ? lastBar.v + prevBar.v * frac : lastBar.v;
    const curVol = lastBar.v;

    // Price change: rolling 1-bar change divided by avg |high - low| of last 20 completed candles, plus current candle %
    const curPriceDiff = lastBar.c - lastBar.o;
    const curPricePct = lastBar.o > 0 ? (curPriceDiff / lastBar.o) * 100 : 0;
    const anchorPrice = isForming && prevBar ? prevBar.c - (prevBar.c - prevBar.o) * frac : lastBar.o;
    const rollingPriceDiff = lastBar.c - anchorPrice;

    const { avgVol20, avgRange20, sampleCount } = baselineStats20;
    const volRatio = avgVol20 != null && avgVol20 > 0 ? rollingVol / avgVol20 : null;
    const priceRatio = avgRange20 != null && avgRange20 > 1e-12 ? rollingPriceDiff / avgRange20 : null;

    return {
      rollingVol,
      avgVol20,
      volRatio,
      curVol,
      rollingPriceDiff,
      avgRange20,
      priceRatio,
      curPriceDiff,
      curPricePct,
      refPrice: lastBar.c || lastBar.o || 1,
      sampleCount,
    };
  }, [lastBar, prevBar, tf, nowTick, baselineStats20]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setDdOpen(false);
        setQuery(sym);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [sym]);

  const allItems = useMemo<PickerItem[]>(() => {
    const items: PickerItem[] = [];
    const seenBn = new Set<string>();
    for (const a of ASSETS) {
      seenBn.add(a.s);
      const kind = a.m === 'fut' ? 'fut' : 'spot';
      items.push({
        key: 'bn:' + a.s,
        k: 'bn',
        s: a.s,
        t: a.l,
        q: 'USDT',
        n: a.n,
        g: kind === 'fut' ? 'perp' : 'usdt',
        known: true,
        blob: `${a.s} ${a.l} ${a.n}`.toLowerCase(),
      });
    }
    dynamicBinanceSyms.forEach((m, s) => {
      if (seenBn.has(s)) return;
      seenBn.add(s);
      items.push({
        key: 'bn:' + s,
        k: 'bn',
        s,
        t: m.base,
        q: 'USDT',
        n: m.n || '',
        g: m.kind === 'fut' ? 'perp' : 'usdt',
        known: !!m.n,
        blob: `${s} ${m.base} ${m.n || ''}`.toLowerCase(),
      });
    });

    const seenNse = new Set<string>();
    Object.entries(YF_NAMES).forEach(([s, [n, x]]) => {
      items.push({
        key: 'yf:' + s,
        k: 'yf',
        s,
        t: s,
        q: '',
        n,
        g: yfGroup(s, x),
        known: true,
        blob: `${s} ${n} ${x}`.toLowerCase(),
      });
      if (/\.NS$/.test(s)) {
        const b = s.replace(/\.NS$/, '');
        seenNse.add(b);
        items.push({
          key: 'nse:' + b,
          k: 'nse',
          s: b,
          t: b,
          q: '',
          n,
          g: 'nse',
          known: true,
          blob: `${b} ${n}`.toLowerCase(),
        });
      }
    });

    for (const c of cachedNseSymbols) {
      if (seenNse.has(c.sym)) continue;
      seenNse.add(c.sym);
      items.push({
        key: 'nse:' + c.sym,
        k: 'nse',
        s: c.sym,
        t: c.sym,
        q: '',
        n: c.name,
        g: 'nse',
        known: true,
        blob: `${c.sym} ${c.name}`.toLowerCase(),
      });
    }
    return items;
  }, [dynamicBinanceSyms, cachedNseSymbols]);

  const itemsByKey = useMemo(() => new Map(allItems.map((x) => [x.key, x])), [allItems]);

  const targetKind: SymbolSource = symKind === 'yf' ? 'yf' : symKind === 'nse' ? 'nse' : 'bn';
  const cats = CATS_BY[symKind || 'crypto'];
  const activeCat = cats.find((c) => c.id === ddCat) || cats[0];

  const pinSet = useMemo(() => new Set(pins), [pins]);

  const sections = useMemo(() => {
    const q = (ddOpen && query !== sym ? query : '').trim().toLowerCase();
    const base = allItems.filter((x) => x.k === targetKind);
    let pool = base;
    if (activeCat.id === 'pin') {
      pool = pins.map((k) => itemsByKey.get(k)).filter((x): x is PickerItem => !!x && x.k === targetKind);
    } else if (activeCat.groups) {
      pool = base.filter((x) => activeCat.groups!.includes(x.g));
    }

    const byName = (a: PickerItem, b: PickerItem) => Number(b.known) - Number(a.known) || a.t.localeCompare(b.t);
    const out: { title: string | null; items: PickerItem[]; more: number }[] = [];

    if (q) {
      const matched = pool
        .map((x) => ({ x, r: rankItem(x, q) }))
        .filter((o) => o.r >= 0)
        .sort(
          (a, b) =>
            a.r - b.r ||
            (pinSet.has(b.x.key) ? 1 : 0) - (pinSet.has(a.x.key) ? 1 : 0) ||
            gIdx(a.x.g) - gIdx(b.x.g) ||
            Number(b.x.known) - Number(a.x.known) ||
            a.x.s.length - b.x.s.length
        )
        .slice(0, 40)
        .map((o) => o.x);
      out.push({ title: null, items: matched, more: 0 });
    } else if (activeCat.id === 'pin') {
      out.push({ title: 'Pinned', items: pool, more: 0 });
    } else if (activeCat.id === 'all') {
      const pinned = pins
        .map((k) => itemsByKey.get(k))
        .filter((x): x is PickerItem => !!x && x.k === targetKind);
      if (pinned.length) out.push({ title: '★ Pinned', items: pinned, more: 0 });
      const rec = recents
        .map((k) => itemsByKey.get(k))
        .filter((x): x is PickerItem => !!x && x.k === targetKind && !pinSet.has(x.key))
        .slice(0, 5);
      if (rec.length) out.push({ title: 'Recent', items: rec, more: 0 });
      for (const [g, title] of GROUPS) {
        const all = base.filter((x) => x.g === g).sort(byName);
        if (!all.length) continue;
        const cap = all.length <= 8 ? all.length : g === 'nse' ? 12 : 5;
        out.push({ title, items: all.slice(0, cap), more: Math.max(0, all.length - cap) });
      }
    } else {
      let budget = 250;
      for (const [g, title] of GROUPS) {
        if (!activeCat.groups?.includes(g)) continue;
        const all = pool.filter((x) => x.g === g).sort(byName);
        if (!all.length) continue;
        const take = all.slice(0, budget);
        budget -= take.length;
        out.push({ title, items: take, more: Math.max(0, all.length - take.length) });
      }
    }
    return out;
  }, [allItems, itemsByKey, targetKind, activeCat, pins, pinSet, recents, ddOpen, query, sym]);

  const flatItems = useMemo(() => sections.flatMap((s) => s.items), [sections]);

  useEffect(() => {
    setDdIdx(0);
  }, [flatItems.length, activeCat.id]);

  const togglePin = (key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = pins.includes(key) ? pins.filter((x) => x !== key) : [...pins, key];
    setPins(next);
    writeStorageJson('cd-pins-v1', next);
  };

  const pickItem = (item: PickerItem) => {
    const nextRec = [item.key, ...recents.filter((x) => x !== item.key)].slice(0, 8);
    setRecents(nextRec);
    writeStorageJson('cd-recent-v1', nextRec);
    setDdOpen(false);
    setQuery(item.s);
    onSelectSymbol(item.s, item.k);
  };

  const commitFreeText = (raw: string) => {
    const up = raw.trim().toUpperCase();
    if (!up) {
      setQuery(sym);
      setDdOpen(false);
      return;
    }
    const tk = up.replace(/[^A-Z0-9^=.\-&]/g, '');
    const al = up.replace(/[^A-Z0-9]/g, '');
    if (mode === 'nse') {
      const b = tk.replace(/\.NS$/, '');
      if (/^[A-Z0-9&-]{1,20}$/.test(b)) {
        setDdOpen(false);
        onSelectSymbol(b, 'nse');
        return;
      }
      onToast(`"${raw}" doesn't look like an NSE symbol. Try TCS, RELIANCE or HDFCBANK.`);
    } else if (mode === 'yf') {
      if (/^[A-Z0-9^=.\-&]{1,20}$/.test(tk)) {
        setDdOpen(false);
        onSelectSymbol(tk, 'yf');
        return;
      }
      onToast(`"${raw}" doesn't look like a Yahoo ticker. Try AAPL, RELIANCE.NS, ^NSEI or GC=F.`);
    } else {
      if (itemsByKey.has('bn:' + al)) {
        pickItem(itemsByKey.get('bn:' + al)!);
        return;
      }
      if (al && itemsByKey.has('bn:' + al + 'USDT')) {
        pickItem(itemsByKey.get('bn:' + al + 'USDT')!);
        return;
      }
      if (/^[A-Z0-9]{3,15}USDT$/.test(al)) {
        setDdOpen(false);
        onSelectSymbol(al, 'bn');
        return;
      }
      onToast(`"${raw}" isn't a Binance USDT pair. Try BTC, SOL or PEPE.`);
    }
    setQuery(sym);
    setDdOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!ddOpen) setDdOpen(true);
      else setDdIdx((prev) => (flatItems.length ? Math.min(flatItems.length - 1, prev + 1) : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setDdIdx((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (ddOpen && flatItems[ddIdx] && query.trim() !== '') {
        pickItem(flatItems[ddIdx]);
      } else {
        commitFreeText(query);
      }
    } else if (e.key === 'Escape') {
      setDdOpen(false);
      setQuery(sym);
      inputRef.current?.blur();
    }
  };

  const navGroup = NAV_GROUPS.find((g) => g.id === nav);
  const resolvedViewValue: ViewId =
    nav === 'crypto' &&
    (page === 'cryptoScanners' ||
      page === 'networkLiqTracker' ||
      page === 'opportunityFinder' ||
      page === 'coinAnalysis')
      ? 'cryptoScanners'
      : page;
  const placeholder =
    symKind === 'yf'
      ? 'Search stock, index, forex…'
      : symKind === 'nse'
        ? 'Search NSE stock…'
        : 'Search coin…';

  const statusDotClass =
    wsStatus === 'live'
      ? 'bg-emerald-500'
      : wsStatus === 'error'
        ? 'bg-rose-500'
        : wsStatus === 'connecting'
          ? 'bg-amber-500'
          : 'bg-slate-400';



  const assetTitle =
    src === 'nse'
      ? YF_NAMES[sym + '.NS']?.[0] || sym
      : src === 'yf'
        ? YF_NAMES[sym]?.[0] || sym
        : assetOf(sym).n || sym;

  const sheetsNeedsAttention =
    (autoPageSyncActive && sheetStatus === 'connected') ||
    sheetHasPending ||
    hasPendingPush ||
    sheetStatus === 'disconnected' ||
    sheetStatus === 'expired';

  return (
    <header className="border-b border-[var(--line)] bg-[var(--surface)]/95 backdrop-blur-sm px-2 sm:px-3.5 h-11 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30">
      {/* Left: Brand + Mobile Menu + Integrated Symbol Selector Bar */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpenNav}
          className="lg:hidden inline-flex items-center justify-center gap-1.5 h-7 px-2 rounded-lg border border-[var(--line)] bg-[var(--card-subtle)] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          aria-label="Open navigation menu"
          title={`Menu · ${wsLabel}`}
        >
          <Menu className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">{navGroup?.label}</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectView?.(navGroup?.views[0] || 'chart')}
          className="hidden lg:inline-flex items-center text-sm font-extrabold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
        >
          TrackerDesk
        </button>

        <span className="hidden lg:inline-block h-4 w-px bg-[var(--line)] shrink-0" aria-hidden="true" />

        {symKind && (
          <div ref={searchWrapRef} className="relative flex items-center min-w-0">
            <div
              className={`h-7 flex items-center rounded-lg border transition-colors min-w-0 overflow-hidden ${
                ddOpen
                  ? 'border-blue-500 dark:border-blue-400 bg-white dark:bg-slate-900 shadow-xs'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/90 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {/* Symbol Combobox Segment */}
              <div
                className="flex items-center gap-1 pl-2 pr-1 h-full cursor-text min-w-0"
                onClick={() => inputRef.current?.focus()}
              >
                <Search className="w-3 h-3 text-slate-400 shrink-0 pointer-events-none" />
                <input
                  ref={inputRef}
                  data-global-search="true"
                  type="text"
                  value={ddOpen ? query : sym}
                  onFocus={() => {
                    setQuery('');
                    setDdOpen(true);
                    onOpenSearch?.();
                  }}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    if (!ddOpen) setDdOpen(true);
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder={`${placeholder} (/)`}
                  aria-label="Symbol search"
                  style={inputStyle}
                  className="text-xs font-mono font-semibold tracking-tight bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 placeholder:font-sans placeholder:font-normal focus:outline-none min-w-0 transition-[width] duration-150"
                />
                {ddOpen && query ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setQuery('');
                      inputRef.current?.focus();
                    }}
                    aria-label="Clear search query"
                    className="p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (ddOpen) {
                        setDdOpen(false);
                        setQuery(sym);
                      } else {
                        inputRef.current?.focus();
                      }
                    }}
                    aria-label="Toggle symbol list"
                    className="p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  >
                    <ChevronDown
                      className={`w-3 h-3 transition-transform duration-150 ${ddOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                )}
              </div>

              {/* Integrated Live Price & Change Segment */}
              {currentPrice != null && (
                <button
                  type="button"
                  onClick={() => {
                    const txt = fp(currentPrice);
                    navigator.clipboard?.writeText(txt).catch(() => {});
                    onToast(`Copied ${txt}`);
                  }}
                  title="Live symbol price · Click to copy"
                  className={`h-full flex items-center gap-1.5 px-2 border-l border-slate-200/80 dark:border-slate-800 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 transition-colors cursor-pointer shrink-0 ${flashClass}`}
                >
                  <span className="font-mono text-xs font-bold tabular-nums tracking-tight text-slate-900 dark:text-slate-100">
                    {fp(currentPrice)}
                  </span>
                  {rollingStats && (
                    <span
                      className={`hidden sm:inline font-mono text-[10px] font-semibold tabular-nums ${
                        rollingStats.curPriceDiff > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : rollingStats.curPriceDiff < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {rollingStats.curPricePct >= 0 ? '+' : ''}
                      {rollingStats.curPricePct.toFixed(2)}%
                    </span>
                  )}
                </button>
              )}
            </div>

            {assetTitle && assetTitle !== sym && (
              <span
                className="hidden 2xl:inline ml-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 max-w-[108px] truncate"
                title={assetTitle}
              >
                {assetTitle}
              </span>
            )}

            {ddOpen && (
              <div className="fixed left-2 right-2 top-11 sm:top-auto sm:right-auto sm:absolute sm:left-0 sm:mt-1.5 sm:w-[420px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl z-50 flex flex-col overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-1 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-1">
                    {cats.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setDdCat(c.id)}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          activeCat.id === c.id
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                  <span className="hidden sm:inline font-mono text-[10px] text-slate-400">
                    ↑↓ · ↵
                  </span>
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100/60 dark:divide-slate-800/60">
                  {sections.length === 0 || flatItems.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                      {activeCat.id === 'pin' && !query
                        ? 'Nothing pinned yet. Click ★ on any symbol to keep it at the top.'
                        : query
                          ? `No match for "${query}". Press Enter to try it as a ticker.`
                          : 'No symbols available.'}
                    </div>
                  ) : (
                    (() => {
                      let flatPointer = 0;
                      return sections.map((sec, si) => {
                        if (!sec.items.length) return null;
                        const isCompactPinned = sec.title === '★ Pinned' && !query && activeCat.id === 'all';
                        return (
                          <div key={sec.title || `sec-${si}`} className="py-1">
                            {sec.title && (
                              <div className="px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                {sec.title}
                              </div>
                            )}
                            {isCompactPinned ? (
                              <div className="grid grid-cols-2 gap-1 px-2 py-1">
                                {sec.items.map((item) => {
                                  const myIdx = flatPointer++;
                                  const highlighted = myIdx === ddIdx;
                                  const isCurrent = item.key === `${src}:${sym}`;
                                  return (
                                    <div
                                      key={item.key}
                                      onClick={() => pickItem(item)}
                                      className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-md border text-xs cursor-pointer transition-colors ${
                                        highlighted
                                          ? 'border-blue-400/60 bg-slate-100 dark:bg-slate-800'
                                          : isCurrent
                                            ? 'border-blue-500/40 bg-blue-50/70 dark:bg-blue-950/30'
                                            : 'border-slate-200/70 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                                      }`}
                                    >
                                      <div className="min-w-0">
                                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                                          {item.t}
                                          {item.q && (
                                            <span className="text-slate-400 font-normal">/{item.q}</span>
                                          )}
                                        </div>
                                        {item.n && (
                                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                            {item.n}
                                          </div>
                                        )}
                                      </div>
                                      <button
                                        type="button"
                                        onClick={(e) => togglePin(item.key, e)}
                                        className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-amber-500 cursor-pointer shrink-0"
                                        title="Unpin"
                                      >
                                        <Star className="w-3 h-3" fill="currentColor" />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              sec.items.map((item) => {
                                const myIdx = flatPointer++;
                                const highlighted = myIdx === ddIdx;
                                const isCurrent = item.key === `${src}:${sym}`;
                                const pinned = pinSet.has(item.key);
                                const gm = GROUPS[gIdx(item.g)];
                                return (
                                  <div
                                    key={item.key}
                                    onClick={() => pickItem(item)}
                                    className={`flex items-center justify-between gap-2 px-2.5 py-1 text-xs cursor-pointer transition-colors ${
                                      highlighted
                                        ? 'bg-slate-100 dark:bg-slate-800'
                                        : isCurrent
                                          ? 'bg-blue-50/60 dark:bg-blue-950/30'
                                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                                    }`}
                                  >
                                    <div className="flex items-baseline gap-2 min-w-0">
                                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                        {item.t}
                                        {item.q && (
                                          <span className="text-slate-400 font-normal">/{item.q}</span>
                                        )}
                                      </span>
                                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                        {item.n}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      {query && gm && (
                                        <span className="font-mono text-[10px] text-slate-400">
                                          {gm[2]}
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={(e) => togglePin(item.key, e)}
                                        className={`p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer ${
                                          pinned ? 'text-amber-500' : 'text-slate-300 dark:text-slate-600'
                                        }`}
                                        title="Pin to top"
                                      >
                                        <Star className="w-3.5 h-3.5" fill={pinned ? 'currentColor' : 'none'} />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })
                            )}
                            {sec.more > 0 && (
                              <div className="px-2.5 py-1 text-[10.5px] text-slate-400">
                                +{sec.more} more — type to search
                              </div>
                            )}
                          </div>
                        );
                      });
                    })()
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {hasChartControls && onToggleChartControls && (
          <button
            type="button"
            onClick={onToggleChartControls}
            aria-label={chartControlsOpen ? 'Hide chart toolbar (H)' : 'Show chart toolbar (H)'}
            aria-expanded={chartControlsOpen}
            title={chartControlsOpen ? 'Hide chart toolbar (H)' : 'Show chart toolbar (H)'}
            className={`inline-flex items-center justify-center h-7 w-7 rounded-lg border transition-colors cursor-pointer shrink-0 ${
              chartControlsOpen
                ? 'border-blue-500/60 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
        )}

        {navGroup && navGroup.views.length > 1 && (
          <select
            value={resolvedViewValue}
            onChange={(e) => onSelectView?.(e.target.value as ViewId)}
            aria-label="Section view mode"
            className="h-7 max-w-[100px] sm:max-w-[168px] lg:max-w-[190px] truncate px-1.5 sm:px-2 text-[11px] font-semibold rounded-lg border border-[var(--line)] bg-[var(--card-subtle)] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer"
          >
            {navGroup.views.map((vid) => (
              <option key={vid} value={vid}>
                {VIEW_LABELS[vid]}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Right: Unboxed Micro-Telemetry + Feed Age + Utility Actions */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {symKind && rollingStats && (
          <div
            className="relative hidden lg:flex items-center gap-2 h-7 px-1 cursor-default font-mono text-[10.5px] tabular-nums"
            onMouseEnter={() => setShowStatsTip(true)}
            onMouseLeave={() => setShowStatsTip(false)}
          >
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <span className="text-slate-400 dark:text-slate-500">Δ</span>
              <span
                className={`font-semibold ${
                  rollingStats.curPriceDiff > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : rollingStats.curPriceDiff < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {formatPriceChange(rollingStats.curPriceDiff, rollingStats.refPrice)}
              </span>
              <span className="hidden xl:inline text-slate-400 dark:text-slate-500">/</span>
              <span className="hidden xl:inline text-slate-500 dark:text-slate-400">
                {rollingStats.avgRange20 != null
                  ? formatPriceChange(rollingStats.avgRange20, rollingStats.refPrice).replace(/^\+/, '')
                  : '—'}
              </span>
            </span>

            <span className="h-3 w-px bg-slate-200 dark:bg-slate-800" aria-hidden="true" />

            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <span className="text-slate-400 dark:text-slate-500">Vol</span>
              <span
                className={`font-semibold ${
                  rollingStats.avgVol20 != null && rollingStats.rollingVol >= rollingStats.avgVol20
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {fmtTrendVol(rollingStats.curVol)}
              </span>
              <span className="hidden xl:inline text-slate-400 dark:text-slate-500">/</span>
              <span className="hidden xl:inline text-slate-500 dark:text-slate-400">
                {rollingStats.avgVol20 != null ? fmtTrendVol(rollingStats.avgVol20) : '—'}
              </span>
            </span>

            {showStatsTip && (
              <div className="absolute right-0 top-full mt-1.5 w-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-lg z-50 text-xs space-y-2 tabular-nums">
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Price Change ({tf || '1h'})
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Current candle</span>
                    <span
                      className={`font-mono font-semibold ${
                        rollingStats.curPriceDiff > 0
                          ? 'text-emerald-500'
                          : rollingStats.curPriceDiff < 0
                            ? 'text-rose-500'
                            : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {formatPriceChange(rollingStats.curPriceDiff, rollingStats.refPrice)} (
                      {rollingStats.curPricePct >= 0 ? '+' : ''}
                      {rollingStats.curPricePct.toFixed(2)}%)
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Rolling</span>
                    <span
                      className={`font-mono font-medium ${
                        rollingStats.rollingPriceDiff > 0
                          ? 'text-emerald-500'
                          : rollingStats.rollingPriceDiff < 0
                            ? 'text-rose-500'
                            : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {formatPriceChange(rollingStats.rollingPriceDiff, rollingStats.refPrice)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">
                      Avg{rollingStats.sampleCount || 20} |H-L|
                    </span>
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                      {rollingStats.avgRange20 != null
                        ? formatPriceChange(rollingStats.avgRange20, rollingStats.refPrice).replace(/^\+/, '')
                        : '—'}
                    </span>
                  </div>
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-2 space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Volume ({tf || '1h'})
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Current candle</span>
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                      {fv(rollingStats.curVol)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Rolling</span>
                    <span
                      className={`font-mono font-medium ${
                        rollingStats.avgVol20 != null && rollingStats.rollingVol >= rollingStats.avgVol20
                          ? 'text-emerald-500'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {fv(rollingStats.rollingVol)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">
                      Avg{rollingStats.sampleCount || 20}
                    </span>
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                      {rollingStats.avgVol20 != null ? fv(rollingStats.avgVol20) : '—'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <FeedAgeBadge
          wsStatus={wsStatus}
          wsLabel={wsLabel}
          lastMessageAtRef={lastMessageAtRef}
          statusDotClass={statusDotClass}
        />

        <span className="hidden md:inline-block h-4 w-px bg-[var(--line)] shrink-0" aria-hidden="true" />

        <div className="flex items-center gap-1 shrink-0">
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              title="Command Palette (Ctrl/Cmd + K)"
              aria-label="Open Command Palette"
              className="hidden md:inline-flex items-center gap-1.5 h-7 px-2 rounded-md border border-[var(--line)] bg-[var(--card-subtle)] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:border-slate-300 dark:hover:border-slate-700 text-[11px] transition-colors cursor-pointer shrink-0"
            >
              <Command className="w-3 h-3" />
              <span className="font-mono font-semibold">K</span>
            </button>
          )}

          {onOpenWorkspacePresets && (
            <button
              type="button"
              onClick={onOpenWorkspacePresets}
              title="Workspace Presets"
              aria-label="Workspace Presets"
              className="hidden sm:inline-flex items-center justify-center h-7 w-7 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <Bookmark className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenMacroAlerts}
            className={`inline-flex items-center justify-center gap-1 h-7 px-1.5 rounded-md text-xs font-mono font-semibold transition-colors cursor-pointer shrink-0 ${
              notificationCount + macroAlertCount > 0
                ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400 hover:bg-amber-100/80 dark:hover:bg-amber-950/50'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title={
              soundMuted
                ? 'Alert & Notification Center (Audio Muted)'
                : 'Alert & Notification Center'
            }
            aria-label="Alert and Notification Center"
          >
            {soundMuted ? <BellOff className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
            {notificationCount + macroAlertCount > 0 && (
              <span className="tabular-nums">{notificationCount + macroAlertCount}</span>
            )}
          </button>

          {onOpenGoogleSheets && (
            <button
              type="button"
              onClick={onOpenGoogleSheets}
              title={
                autoPageSyncActive && sheetStatus === 'connected'
                  ? 'Google Sheets 1m Active-Tab Auto-Sync ON (Connected)'
                  : sheetStatus === 'disconnected' || sheetStatus === 'expired'
                    ? `Google Sheets ${sheetStatus} — click to reconnect`
                    : sheetHasPending || hasPendingPush
                      ? 'Google Sheets Sync (pending local edits ready to push)'
                      : 'Open Google Sheets Sync'
              }
              className={`relative items-center justify-center h-7 w-7 rounded-md transition-colors cursor-pointer shrink-0 ${
                sheetsNeedsAttention ? 'inline-flex' : 'hidden sm:inline-flex'
              } ${
                page === 'googleSheets'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {autoPageSyncActive && sheetStatus === 'connected' ? (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-500" />
              ) : sheetHasPending || hasPendingPush || sheetStatus === 'disconnected' || sheetStatus === 'expired' ? (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-500" />
              ) : null}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle light and dark theme"
            className="inline-flex items-center justify-center h-7 w-7 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            {theme === 'slate' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </header>
  );
});
