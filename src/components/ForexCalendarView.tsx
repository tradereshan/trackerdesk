import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  ExternalLink,
  Flame,
  LineChart,
  RefreshCw,
  Search,
} from 'lucide-react';
import { ForexCalendarEvent, ForexImpact, PageSheetTable, SymbolSource } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { downloadLocal } from '../utils/format';
import { cachedFetchJson } from '../utils/networkCache';

interface ForexCalendarViewProps {
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  embedded?: boolean;
}

const CURRENCY_CHART_MAP: Record<string, { sym: string; src: SymbolSource; label: string }> = {
  USD: { sym: 'DX-Y.NYB', src: 'yf', label: 'DXY · US Dollar Index' },
  EUR: { sym: 'EURUSD=X', src: 'yf', label: 'EUR/USD' },
  GBP: { sym: 'GBPUSD=X', src: 'yf', label: 'GBP/USD' },
  JPY: { sym: 'USDJPY=X', src: 'yf', label: 'USD/JPY' },
  CAD: { sym: 'USDCAD=X', src: 'yf', label: 'USD/CAD' },
  AUD: { sym: 'AUDUSD=X', src: 'yf', label: 'AUD/USD' },
  NZD: { sym: 'NZDUSD=X', src: 'yf', label: 'NZD/USD' },
  CHF: { sym: 'USDCHF=X', src: 'yf', label: 'USD/CHF' },
  INR: { sym: 'USDINR=X', src: 'yf', label: 'USD/INR' },
  CNY: { sym: 'USDINR=X', src: 'yf', label: 'USD/INR' },
};

const CURRENCY_FLAGS: Record<string, string> = {
  USD: '🇺🇸',
  EUR: '🇪🇺',
  GBP: '🇬🇧',
  JPY: '🇯🇵',
  CAD: '🇨🇦',
  AUD: '🇦🇺',
  NZD: '🇳🇿',
  CHF: '🇨🇭',
  INR: '🇮🇳',
  CNY: '🇨🇳',
};

const POPULAR_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'NZD', 'CHF', 'INR', 'CNY'];

function getImpactStyles(impact: ForexImpact) {
  switch (impact) {
    case 'High':
      return {
        badge: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-300 dark:border-rose-900/60',
        dot: 'bg-rose-500',
        folderColor: '#e11d48',
        label: 'High Impact',
      };
    case 'Medium':
      return {
        badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-800/60',
        dot: 'bg-amber-500',
        folderColor: '#d97706',
        label: 'Medium Impact',
      };
    case 'Low':
      return {
        badge: 'bg-yellow-500/10 text-yellow-700 dark:text-yellow-400 border-yellow-200 dark:border-yellow-900/40',
        dot: 'bg-yellow-500',
        folderColor: '#ca8a04',
        label: 'Low Impact',
      };
    case 'Holiday':
      return {
        badge: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800',
        dot: 'bg-slate-400',
        folderColor: '#64748b',
        label: 'Bank Holiday',
      };
    default:
      return {
        badge: 'bg-slate-500/10 text-slate-500 border-slate-200 dark:border-slate-800',
        dot: 'bg-slate-400',
        folderColor: '#94a3b8',
        label: 'Non-Economic',
      };
  }
}

function FolderIcon({ color, className = 'w-3.5 h-3.5' }: { color: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill={color} stroke="none">
      <path d="M2.5 5A1.5 1.5 0 0 1 4 3.5h5.5c.4 0 .78.16 1.06.44L12.5 5.88c.28.28.66.44 1.06.44H20A1.5 1.5 0 0 1 21.5 7.8v10.4a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18.2V5z" />
    </svg>
  );
}

function formatCountdown(targetMs: number, now: number): string {
  const diff = targetMs - now;
  if (diff <= 0) return 'Released';
  const hours = Math.floor(diff / 3600000);
  const minutes = Math.floor((diff % 3600000) / 60000);
  if (hours > 24) {
    const days = Math.floor(hours / 24);
    return `in ${days}d ${hours % 24}h`;
  }
  if (hours > 0) {
    return `in ${hours}h ${minutes}m`;
  }
  return `in ${minutes}m`;
}

function formatEventTime(epoch: number, tz: 'local' | 'utc' | 'ist'): string {
  const d = new Date(epoch);
  if (tz === 'utc') {
    return d.toISOString().slice(11, 16) + ' UTC';
  }
  if (tz === 'ist') {
    return (
      d.toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }) + ' IST'
    );
  }
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const ForexCalendarView: React.FC<ForexCalendarViewProps> = ({
  onSelectSymbol,
  embedded = false,
}) => {
  const [events, setEvents] = useState<ForexCalendarEvent[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [sourceTag, setSourceTag] = useState<string>('');
  const [fetchedAt, setFetchedAt] = useState<number>(0);
  const [search, setSearch] = useState<string>('');
  const [selectedCurrency, setSelectedCurrency] = useState<string>('ALL');
  const [selectedImpact, setSelectedImpact] = useState<string>('ALL');
  const [selectedDateFilter, setSelectedDateFilter] = useState<'all' | 'today' | 'tomorrow' | 'upcoming'>('all');
  const [timezone, setTimezone] = useState<'local' | 'utc' | 'ist'>('local');
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState<number>(Date.now());

  // Keep countdowns fresh every 30s
  useEffect(() => {
    const interval = setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  const loadCalendar = useCallback(async (refresh = false) => {
    setLoading(true);
    setError('');
    try {
      const url = `/api/forex-calendar${refresh ? '?refresh=1' : ''}`;
      const data = await cachedFetchJson<{
        ok?: boolean;
        error?: string;
        events?: ForexCalendarEvent[];
        source?: string;
        fetchedAt?: number;
      }>(url, {
        cacheKey: 'forex-calendar:all',
        ttlMs: 3 * 60_000,
        persistKey: 'forex-calendar:all',
        persistTtlMs: 12 * 60_000,
        force: refresh,
        validate: (d) => Boolean(d?.ok),
      });
      setEvents(data.events || []);
      setSourceTag(data.source || 'forex-factory');
      setFetchedAt(data.fetchedAt || Date.now());

      // Auto-expand all days by default
      const dayMap: Record<string, boolean> = {};
      (data.events || []).forEach((e: ForexCalendarEvent) => {
        dayMap[e.date] = true;
      });
      setExpandedDays(dayMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch Forex Factory calendar');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCalendar(false);
  }, [loadCalendar]);

  // Today's ISO date string
  const todayStr = useMemo(() => new Date(now).toISOString().slice(0, 10), [now]);
  const tomorrowStr = useMemo(() => {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }, [now]);

  // Next high-impact event
  const nextHighImpact = useMemo(() => {
    return events.find((e) => e.impact === 'High' && e.epoch > now);
  }, [events, now]);

  // Filtered events
  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((e) => {
      // Currency filter
      if (selectedCurrency !== 'ALL' && e.country !== selectedCurrency) {
        return false;
      }
      // Impact filter
      if (selectedImpact !== 'ALL') {
        if (selectedImpact === 'High' && e.impact !== 'High') return false;
        if (selectedImpact === 'Medium' && e.impact !== 'Medium' && e.impact !== 'High') return false;
        if (selectedImpact === 'Holiday' && e.impact !== 'Holiday') return false;
      }
      // Date filter
      if (selectedDateFilter === 'today' && e.date !== todayStr) return false;
      if (selectedDateFilter === 'tomorrow' && e.date !== tomorrowStr) return false;
      if (selectedDateFilter === 'upcoming' && e.epoch <= now) return false;

      // Text search
      if (q) {
        const hay = `${e.title} ${e.country} ${e.impact} ${e.comment || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, search, selectedCurrency, selectedImpact, selectedDateFilter, todayStr, tomorrowStr, now]);

  // Group events by date
  const groupedByDate = useMemo(() => {
    const map = new Map<string, ForexCalendarEvent[]>();
    for (const e of filteredEvents) {
      const list = map.get(e.date) || [];
      list.push(e);
      map.set(e.date, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredEvents]);

  const calendarSheetTables = useMemo<PageSheetTable[]>(() => {
    return [
      {
        tabName: 'Market - Forex Calendar',
        description: 'Forex Factory Economic Calendar & High Impact Events',
        headers: ['Date', 'Time', 'Currency', 'Impact', 'Event', 'Actual', 'Forecast', 'Previous', 'URL'],
        rows: filteredEvents.map((e) => [
          e.date,
          e.time,
          e.country,
          e.impact,
          e.title,
          e.actual || '',
          e.forecast || '',
          e.previous || '',
          e.url,
        ]),
      },
    ];
  }, [filteredEvents]);

  usePublishPageSheet('forexCalendar', calendarSheetTables);

  // Counts for pills
  const counts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let holiday = 0;
    const currCounts: Record<string, number> = {};
    for (const e of events) {
      if (e.impact === 'High') high++;
      if (e.impact === 'Medium') medium++;
      if (e.impact === 'Holiday') holiday++;
      currCounts[e.country] = (currCounts[e.country] || 0) + 1;
    }
    return { high, medium, holiday, currCounts };
  }, [events]);

  const toggleDay = (dateStr: string) => {
    setExpandedDays((prev) => ({ ...prev, [dateStr]: !prev[dateStr] }));
  };

  const exportCsv = () => {
    const head = ['Title', 'Currency', 'Impact', 'Date', 'Time_UTC', 'Actual', 'Forecast', 'Previous', 'URL'];
    const lines = [head.join(',')].concat(
      filteredEvents.map((e) =>
        [
          e.title,
          e.country,
          e.impact,
          e.date,
          e.time,
          e.actual || '',
          e.forecast || '',
          e.previous || '',
          e.url,
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      )
    );
    downloadLocal(`forex-factory-calendar-${todayStr}.csv`, lines.join('\r\n'), 'text/csv');
  };

  return (
    <div className={`space-y-4 ${embedded ? '' : 'max-w-[1600px] mx-auto'}`}>
      {/* Header & Meta Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 border border-blue-500/20">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <span>Forex Factory Calendar & Economic Events</span>
                </h1>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-blue-500/30 text-blue-600 dark:text-blue-400 bg-blue-50/50 dark:bg-blue-950/40">
                  {sourceTag === 'forex-factory-direct'
                    ? 'Fair Economy Feed'
                    : sourceTag === 'tradingview-fallback'
                      ? 'TradingView Feed'
                      : 'Live Real-time'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Real economic calendar releases · Red folders, high impact CPI, GDP, FOMC & interest rates
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Timezone Switcher */}
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 text-xs bg-slate-50 dark:bg-slate-900">
              {(
                [
                  { id: 'local', label: 'Local' },
                  { id: 'ist', label: 'IST' },
                  { id: 'utc', label: 'UTC' },
                ] as const
              ).map((tz) => (
                <button
                  key={tz.id}
                  type="button"
                  onClick={() => setTimezone(tz.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    timezone === tz.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tz.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={exportCsv}
              disabled={!filteredEvents.length}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              title="Export calendar to CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>

            <button
              type="button"
              onClick={() => loadCalendar(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Next High Impact Release Banner */}
        {nextHighImpact && (
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/20 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold bg-rose-600 text-white shrink-0">
                <Flame className="w-3 h-3" />
                <span>NEXT HIGH IMPACT</span>
              </span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                {nextHighImpact.country}
              </span>
              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                {nextHighImpact.title}
              </span>
              <span className="text-slate-500 font-mono text-[11px] hidden sm:inline">
                {formatEventTime(nextHighImpact.epoch, timezone)}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 font-mono">
              <span className="text-rose-600 dark:text-rose-400 font-bold">
                {formatCountdown(nextHighImpact.epoch, now)}
              </span>
              {CURRENCY_CHART_MAP[nextHighImpact.country] && onSelectSymbol && (
                <button
                  type="button"
                  onClick={() => {
                    const mapped = CURRENCY_CHART_MAP[nextHighImpact.country];
                    onSelectSymbol(mapped.sym, mapped.src);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-rose-500 cursor-pointer"
                  title={`Open chart for ${CURRENCY_CHART_MAP[nextHighImpact.country].label}`}
                >
                  <LineChart className="w-3 h-3 text-rose-500" />
                  <span>Chart {CURRENCY_CHART_MAP[nextHighImpact.country].sym}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Filter Toolbar */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
          {/* Impact Selector */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mr-1">
              Impact:
            </span>
            <button
              type="button"
              onClick={() => setSelectedImpact('ALL')}
              className={`px-2 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                selectedImpact === 'ALL'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              All ({events.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedImpact('High')}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs font-semibold cursor-pointer border transition-colors ${
                selectedImpact === 'High'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
              }`}
            >
              <FolderIcon color={selectedImpact === 'High' ? '#ffffff' : '#e11d48'} />
              <span>Red Folders ({counts.high})</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedImpact('Medium')}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs font-semibold cursor-pointer border transition-colors ${
                selectedImpact === 'Medium'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'border-amber-200 dark:border-amber-900/60 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30'
              }`}
            >
              <FolderIcon color={selectedImpact === 'Medium' ? '#ffffff' : '#d97706'} />
              <span>Medium+ ({counts.high + counts.medium})</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedImpact('Holiday')}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs font-medium cursor-pointer border transition-colors ${
                selectedImpact === 'Holiday'
                  ? 'bg-slate-700 text-white border-slate-700'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <FolderIcon color={selectedImpact === 'Holiday' ? '#ffffff' : '#64748b'} />
              <span>Holidays ({counts.holiday})</span>
            </button>
          </div>

          {/* Date range filter */}
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'all', label: 'This Week' },
                { id: 'today', label: 'Today' },
                { id: 'tomorrow', label: 'Tomorrow' },
                { id: 'upcoming', label: 'Upcoming' },
              ] as const
            ).map((df) => (
              <button
                key={df.id}
                type="button"
                onClick={() => setSelectedDateFilter(df.id)}
                className={`px-2 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                  selectedDateFilter === df.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {df.label}
              </button>
            ))}
          </div>
        </div>

        {/* Currency Selector Bar & Search */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1 text-xs">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mr-1">
              Currency:
            </span>
            <button
              type="button"
              onClick={() => setSelectedCurrency('ALL')}
              className={`px-2 py-0.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                selectedCurrency === 'ALL'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              All
            </button>
            {POPULAR_CURRENCIES.map((curr) => {
              const count = counts.currCounts[curr] || 0;
              if (!count && curr !== 'USD' && curr !== 'EUR' && curr !== 'INR') return null;
              const flag = CURRENCY_FLAGS[curr] || '🌐';
              return (
                <button
                  key={curr}
                  type="button"
                  onClick={() => setSelectedCurrency(curr)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono font-medium cursor-pointer transition-colors ${
                    selectedCurrency === curr
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{flag}</span>
                  <span>{curr}</span>
                  <span className="text-[10px] opacity-75">({count})</span>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search release, CPI, GDP, FOMC…"
              className="w-56 sm:w-64 pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>
      </section>

      {/* Error state */}
      {error && (
        <div className="p-4 rounded-xl border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 text-xs">
          {error}
        </div>
      )}

      {/* Loading state */}
      {loading && !events.length && (
        <div className="p-12 text-center text-xs text-slate-400 space-y-2">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-blue-500" />
          <div>Loading official Forex Factory economic calendar…</div>
        </div>
      )}

      {/* Empty Filtered State */}
      {!loading && !filteredEvents.length && (
        <div className="p-12 text-center text-xs text-slate-400 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
          No economic events match the current filter or search criteria. Try selecting "All" impact or clear the search.
        </div>
      )}

      {/* Day by Day Sections */}
      <div className="space-y-3">
        {groupedByDate.map(([dateStr, dayEvents]) => {
          const isToday = dateStr === todayStr;
          const isTomorrow = dateStr === tomorrowStr;
          const dateObj = new Date(dateStr + 'T00:00:00Z');
          const dayLabel = dateObj.toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'short',
            day: 'numeric',
            timeZone: 'UTC',
          });
          const isExpanded = expandedDays[dateStr] ?? true;
          const highCount = dayEvents.filter((e) => e.impact === 'High').length;

          return (
            <div
              key={dateStr}
              className={`rounded-xl border transition-all ${
                isToday
                  ? 'border-blue-400 dark:border-blue-700/80 bg-white dark:bg-slate-900 shadow-sm'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
              }`}
            >
              {/* Day Section Header */}
              <button
                type="button"
                onClick={() => toggleDay(dateStr)}
                className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer select-none rounded-t-xl"
              >
                <div className="flex items-center gap-2.5">
                  <span className="font-semibold text-xs sm:text-sm text-slate-900 dark:text-slate-100">
                    {dayLabel}
                  </span>
                  {isToday && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-600 text-white uppercase tracking-wider">
                      Today
                    </span>
                  )}
                  {isTomorrow && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      Tomorrow
                    </span>
                  )}
                  <span className="text-xs text-slate-400">· {dayEvents.length} events</span>
                </div>

                <div className="flex items-center gap-2">
                  {highCount > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-300 dark:border-rose-900/60">
                      <FolderIcon color="#e11d48" className="w-3 h-3" />
                      <span>{highCount} Red Folder{highCount > 1 ? 's' : ''}</span>
                    </span>
                  )}
                  <span className="text-xs text-slate-400 font-mono">
                    {isExpanded ? 'Hide ▲' : 'Show ▼'}
                  </span>
                </div>
              </button>

              {/* Day Event Table */}
              {isExpanded && (
                <div className="border-t border-slate-100 dark:border-slate-800 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50/70 dark:bg-slate-900/70 text-slate-400 font-mono text-[11px] border-b border-slate-100 dark:border-slate-800">
                      <tr>
                        <th className="py-2 px-3 text-left w-24">Time</th>
                        <th className="py-2 px-2.5 text-center w-16">Currency</th>
                        <th className="py-2 px-2 text-center w-12">Impact</th>
                        <th className="py-2 px-3 text-left">Event Release</th>
                        <th className="py-2 px-3 text-right w-24">Actual</th>
                        <th className="py-2 px-3 text-right w-24">Forecast</th>
                        <th className="py-2 px-3 text-right w-24">Previous</th>
                        <th className="py-2 px-3 text-right w-36">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 tabular-nums">
                      {dayEvents.map((e) => {
                        const isPast = e.epoch < now;
                        const isNear = !isPast && e.epoch - now < 3600000;
                        const impactStyle = getImpactStyles(e.impact);
                        const flag = CURRENCY_FLAGS[e.country] || '🌐';
                        const chartInfo = CURRENCY_CHART_MAP[e.country];

                        return (
                          <tr
                            key={e.id}
                            className={`transition-colors ${
                              isNear
                                ? 'bg-amber-50/30 dark:bg-amber-950/20'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            {/* Time */}
                            <td className="py-2.5 px-3 whitespace-nowrap font-mono text-slate-600 dark:text-slate-300">
                              <div className="flex items-center gap-1.5">
                                {isNear && (
                                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                                )}
                                <span>{e.isAllDay ? 'All Day' : formatEventTime(e.epoch, timezone)}</span>
                              </div>
                            </td>

                            {/* Currency */}
                            <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-800 dark:text-slate-200">
                                <span>{flag}</span>
                                <span>{e.country}</span>
                              </span>
                            </td>

                            {/* Impact Folder */}
                            <td className="py-2.5 px-2 text-center whitespace-nowrap">
                              <div
                                className="inline-flex items-center justify-center p-1 rounded hover:opacity-80"
                                title={impactStyle.label}
                              >
                                <FolderIcon color={impactStyle.folderColor} className="w-4 h-4" />
                              </div>
                            </td>

                            {/* Title & Comment */}
                            <td className="py-2.5 px-3">
                              <div className="flex flex-col">
                                <a
                                  href={e.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 hover:underline flex items-baseline gap-1.5"
                                >
                                  <span>{e.title}</span>
                                  <ExternalLink className="w-2.5 h-2.5 opacity-40 shrink-0" />
                                </a>
                                {e.comment && (
                                  <span className="text-[11px] text-slate-400 line-clamp-1 mt-0.5">
                                    {e.comment}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Actual */}
                            <td className="py-2.5 px-3 text-right font-mono font-semibold">
                              {e.actual ? (
                                <span className="text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                                  {e.actual}
                                </span>
                              ) : (
                                <span className="text-slate-400 font-normal">
                                  {isPast ? '—' : 'Pending'}
                                </span>
                              )}
                            </td>

                            {/* Forecast */}
                            <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                              {e.forecast || '—'}
                            </td>

                            {/* Previous */}
                            <td className="py-2.5 px-3 text-right font-mono text-slate-400">
                              {e.previous || '—'}
                            </td>

                            {/* Actions: Open Chart + Forex Factory Link */}
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {chartInfo && onSelectSymbol && (
                                  <button
                                    type="button"
                                    onClick={() => onSelectSymbol(chartInfo.sym, chartInfo.src)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer text-[11px]"
                                    title={`Chart ${chartInfo.label}`}
                                  >
                                    <LineChart className="w-3 h-3 text-blue-500" />
                                    <span>Chart</span>
                                  </button>
                                )}
                                <a
                                  href={e.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-1.5 py-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                  title="View event details on Forex Factory"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer info bar */}
      <footer className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 font-mono">
        <div>
          Showing {filteredEvents.length} of {events.length} events · Updated{' '}
          {fetchedAt ? new Date(fetchedAt).toLocaleTimeString() : '—'}
        </div>
        <div className="flex items-center gap-2">
          <span>Powered by Fair Economy / Forex Factory weekly calendar feed</span>
        </div>
      </footer>
    </div>
  );
};
