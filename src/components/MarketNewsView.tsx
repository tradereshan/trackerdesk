import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, RefreshCw, Search, TrendingUp } from 'lucide-react';
import { MarketNewsCategory, MarketNewsItem, PageSheetTable, SymbolSource } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { istStamp } from '../utils/format';

interface MarketNewsViewProps {
  onSelectSymbol: (sym: string, src: SymbolSource) => void;
}

const NEWS_TABS: { id: MarketNewsCategory; label: string; benchmark?: { sym: string; src: SymbolSource; tag: string } }[] = [
  { id: 'all', label: 'All Markets' },
  { id: 'crypto', label: 'Crypto', benchmark: { sym: 'BTCUSDT', src: 'bn', tag: 'BTC/USDT' } },
  { id: 'nasdaq', label: 'Nasdaq 100', benchmark: { sym: '^NDX', src: 'yf', tag: '^NDX' } },
  { id: 'dollar', label: 'Dollar (DXY)', benchmark: { sym: 'DX-Y.NYB', src: 'yf', tag: 'DXY' } },
  { id: 'crude', label: 'Crude Oil', benchmark: { sym: 'CL=F', src: 'yf', tag: 'WTI CL=F' } },
  { id: 'india', label: 'Indian Market', benchmark: { sym: '^NSEI', src: 'yf', tag: 'NIFTY 50' } },
];

function formatNewsAge(epochMs: number, nowMs: number): string {
  if (!epochMs || !Number.isFinite(epochMs)) return 'Recent';
  const diffSec = Math.max(0, Math.floor((nowMs - epochMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `${hrs}h ${remMins}m ago` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export const MarketNewsView: React.FC<MarketNewsViewProps> = ({ onSelectSymbol }) => {
  const [category, setCategory] = useState<MarketNewsCategory>('all');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<MarketNewsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [partialErrors, setPartialErrors] = useState<{ category: string; message: string }[]>([]);
  const [fetchedAt, setFetchedAt] = useState<number>(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadNews = useCallback(async (cat: MarketNewsCategory, force = false) => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ category: cat });
      if (force) qs.set('refresh', '1');
      const res = await fetch(`/api/market-news?${qs.toString()}`, { cache: 'no-store' });
      const data = (await res.json()) as {
        items?: MarketNewsItem[];
        fetchedAt?: number;
        error?: string;
        partialErrors?: { category: string; message: string }[];
      };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setItems(Array.isArray(data.items) ? data.items : []);
      setFetchedAt(data.fetchedAt || Date.now());
      setPartialErrors(Array.isArray(data.partialErrors) ? data.partialErrors : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch live market news');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNews(category, false);
  }, [category, loadNews]);

  // Keep relative ages updating smoothly
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: items.length };
    for (const it of items) {
      map[it.category] = (map[it.category] || 0) + 1;
    }
    return map;
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        it.source.toLowerCase().includes(q) ||
        it.categoryLabel.toLowerCase().includes(q)
    );
  }, [items, search]);

  const newsSheetTables = useMemo<PageSheetTable[]>(() => {
    return [
      {
        tabName: 'Market - News',
        description: `Market News headlines (filter: ${category})`,
        headers: ['Category', 'Title', 'Source', 'PublishedAt', 'Link'],
        rows: filtered.map((it) => [
          it.categoryLabel || it.category,
          it.title,
          it.source,
          it.publishedAt || (it.publishedEpoch ? new Date(it.publishedEpoch).toISOString() : ''),
          it.link,
        ]),
      },
    ];
  }, [filtered, category]);

  usePublishPageSheet('marketNews', newsSheetTables);

  return (
    <section className="td-card p-4 sm:p-5 space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Market News Wire
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live headlines focused on Crypto, Nasdaq 100, US Dollar, Crude Oil &amp; Indian equities
            {fetchedAt > 0 && (
              <span className="font-mono text-slate-400 dark:text-slate-500">
                {' '}· Updated {istStamp(fetchedAt)}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter headlines or source…"
              aria-label="Filter market news"
              className="w-48 sm:w-56 pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <button
            type="button"
            onClick={() => loadNews(category, true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Category Filter Bar + Quick Chart Links */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          role="tablist"
          aria-label="News market focus"
        >
          {NEWS_TABS.map((tab) => {
            const active = category === tab.id;
            const count = category === 'all' ? counts[tab.id] : active ? items.length : undefined;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
                {typeof count === 'number' && count > 0 && (
                  <span className="ml-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Benchmark Quick Chart Shortcuts */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400 dark:text-slate-500 hidden xl:inline">Open chart:</span>
          {NEWS_TABS.filter((t) => t.benchmark && (category === 'all' || category === t.id)).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectSymbol(t.benchmark!.sym, t.benchmark!.src)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 font-mono text-[11px] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <TrendingUp className="w-3 h-3" />
              <span>{t.benchmark!.tag}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Partial feed warning if one RSS source timed out */}
      {partialErrors.length > 0 && !error && (
        <div className="text-xs text-amber-600 dark:text-amber-400 font-mono">
          Some feeds delayed: {partialErrors.map((e) => e.category).join(', ')}
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="p-4 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-rose-700 dark:text-rose-300">
            Could not load market news: {error}
          </span>
          <button
            type="button"
            onClick={() => loadNews(category, true)}
            className="px-3 py-1 rounded-md bg-rose-600 text-white font-medium hover:bg-rose-700 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !items.length && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="p-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800/80 space-y-2 animate-pulse"
            >
              <div className="h-3 w-40 bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-4 w-full bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-4 w-3/4 bg-slate-200 dark:bg-slate-800 rounded" />
            </div>
          ))}
        </div>
      )}

      {/* News Feed List */}
      {!loading && !error && filtered.length === 0 && (
        <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
          <p>{search ? `No headlines match "${search}".` : 'No recent headlines returned for this category.'}</p>
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="px-3 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Clear filter
            </button>
          )}
        </div>
      )}

      {filtered.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filtered.map((item) => {
            const catAccent =
              item.category === 'crypto'
                ? 'text-amber-600 dark:text-amber-400'
                : item.category === 'nasdaq'
                  ? 'text-blue-600 dark:text-blue-400'
                  : item.category === 'dollar'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : item.category === 'crude'
                      ? 'text-orange-600 dark:text-orange-400'
                      : 'text-indigo-600 dark:text-indigo-400';

            return (
              <a
                key={item.id}
                href={item.link}
                target="_blank"
                rel="noopener noreferrer"
                className="group p-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800/90 hover:border-blue-500/60 dark:hover:border-blue-500/60 hover:bg-slate-50/70 dark:hover:bg-slate-900/50 transition-colors flex flex-col justify-between gap-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <span className={`font-semibold shrink-0 ${catAccent}`}>
                      {item.categoryLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                      {item.source}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                    {formatNewsAge(item.publishedEpoch, nowMs)}
                  </span>
                </div>

                <div className="flex items-start justify-between gap-2.5">
                  <h2 className="text-[13px] font-semibold leading-snug text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors line-clamp-2">
                    {item.title}
                  </h2>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-500 shrink-0 mt-0.5 transition-colors" />
                </div>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
};
