import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Bookmark,
  Calculator,
  Compass,
  FlaskConical,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { NavGroupId, SymbolSource, ViewId, WorkspacePreset } from '../types';
import { ASSETS, NAV_GROUPS, VIEW_LABELS, YF_NAMES } from '../services/symbols';
import { BACKTEST_STRATEGIES, BacktestStrategyId } from '../utils/backtestEngine';

interface CommandPaletteModalProps {
  open: boolean;
  sym: string;
  src: SymbolSource;
  currentPrice: number | null;
  theme: 'slate' | 'paper';
  soundMuted: boolean;
  cleanChart: boolean;
  dynamicBinanceSyms: Map<string, { base: string; n: string; kind: 'spot' | 'fut' }>;
  cachedNseSymbols: { sym: string; name: string }[];
  presets: WorkspacePreset[];
  onClose: () => void;
  onSelectSymbol: (sym: string, src: SymbolSource) => void;
  onSelectNav: (nav: NavGroupId, view?: ViewId) => void;
  onOpenBacktest?: (strategyId?: BacktestStrategyId) => void;
  onOpenToolsTab?: (tab: 'position' | 'monteCarlo' | 'taxFee' | 'margin') => void;
  onApplyPreset: (preset: WorkspacePreset) => void;
  onOpenPresetsModal: () => void;
  onOpenNotifications: () => void;
  onSimulateCurrent: () => void;
  onQuickPriceAlert: () => void;
  onToggleTheme: () => void;
  onToggleSoundMute: () => void;
  onToggleCleanChart: () => void;
  onResetChartView: () => void;
  onExportChartPng: () => void;
}

type PaletteCategory = 'all' | 'symbols' | 'views' | 'strategies' | 'presets' | 'actions';

interface PaletteItem {
  id: string;
  category: Exclude<PaletteCategory, 'all'>;
  title: string;
  subtitle: string;
  badge: string;
  searchBlob: string;
  run: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  sym,
  src,
  currentPrice,
  theme,
  soundMuted,
  cleanChart,
  dynamicBinanceSyms,
  cachedNseSymbols,
  presets,
  onClose,
  onSelectSymbol,
  onSelectNav,
  onOpenBacktest,
  onOpenToolsTab,
  onApplyPreset,
  onOpenPresetsModal,
  onOpenNotifications,
  onSimulateCurrent,
  onQuickPriceAlert,
  onToggleTheme,
  onToggleSoundMute,
  onToggleCleanChart,
  onResetChartView,
  onExportChartPng,
}) => {
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState<PaletteCategory>('all');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCat('all');
    setActiveIdx(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    if (!open) return [];
    const list: PaletteItem[] = [];

    // 1. Actions
    list.push(
      {
        id: 'act-backtest',
        category: 'actions',
        title: `Backtest Strategies on ${sym}`,
        subtitle: `Test ${BACKTEST_STRATEGIES.length} trend, volume & grid presets with Pyramiding/Averaging`,
        badge: 'Backtester',
        searchBlob: `backtest strategy grid pyramid average ${sym}`,
        run: () => onOpenBacktest ? onOpenBacktest() : onSelectNav('tools', 'backtest'),
      },
      {
        id: 'act-montecarlo',
        category: 'actions',
        title: 'Monte Carlo Drawdown Simulator',
        subtitle: 'Stress-test win rate, R:R & Kelly sizing over 500–1,000 randomized paths',
        badge: 'Risk Tool',
        searchBlob: 'monte carlo kelly risk drawdown probability simulation',
        run: () => onOpenToolsTab ? onOpenToolsTab('monteCarlo') : onSelectNav('tools', 'toolsCalc'),
      },
      {
        id: 'act-possize',
        category: 'actions',
        title: `Position Size & Risk Calculator (${sym})`,
        subtitle: 'Calculate exact units, margin & Half-Kelly from live price and SL',
        badge: 'Calculator',
        searchBlob: `position size risk kelly calculator units ${sym}`,
        run: () => onOpenToolsTab ? onOpenToolsTab('position') : onSelectNav('tools', 'toolsCalc'),
      },
      {
        id: 'act-sim',
        category: 'actions',
        title: `Simulate Trade on ${sym}`,
        subtitle: 'Open Virtual Trade Simulator prefilled with active ticker',
        badge: 'Simulator',
        searchBlob: `simulate trade paper simulator ${sym}`,
        run: () => onSimulateCurrent(),
      },
      {
        id: 'act-alert',
        category: 'actions',
        title: `Set Quick Alert on ${sym}`,
        subtitle:
          currentPrice != null
            ? `Arm live +1% / target alert near ${currentPrice}`
            : 'Open Price Alerts manager',
        badge: 'Alert',
        searchBlob: `alert bell price watch ${sym}`,
        run: () => onQuickPriceAlert(),
      },
      {
        id: 'act-save-preset',
        category: 'actions',
        title: 'Save or Switch Workspace Preset…',
        subtitle: 'Snapshot current chart layout, timeframe, and overlays',
        badge: 'Workspace',
        searchBlob: 'save layout workspace preset snapshot template',
        run: () => onOpenPresetsModal(),
      },
      {
        id: 'act-notif',
        category: 'actions',
        title: 'Open Unified Notification Center',
        subtitle: 'View macro alerts, price triggers, breakouts & simulator fills',
        badge: 'Alerts',
        searchBlob: 'notifications bell alerts macro log',
        run: () => onOpenNotifications(),
      },
      {
        id: 'act-mute',
        category: 'actions',
        title: soundMuted ? 'Unmute Alert Sounds' : 'Mute Alert Sounds',
        subtitle: 'Toggle audio chimes across price, macro & simulator triggers',
        badge: 'Audio',
        searchBlob: 'mute unmute sound audio bell',
        run: () => onToggleSoundMute(),
      },
      {
        id: 'act-theme',
        category: 'actions',
        title: theme === 'slate' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
        subtitle: 'Toggle Slate Dark / Paper Light surface theme',
        badge: 'Theme',
        searchBlob: 'theme dark light paper slate mode',
        run: () => onToggleTheme(),
      },
      {
        id: 'act-clean',
        category: 'actions',
        title: cleanChart ? 'Show Analysis Overlays & Side Panels' : 'Switch to Clean Chart Mode',
        subtitle: 'Toggle indicator & pattern overlays on main chart',
        badge: 'Chart',
        searchBlob: 'clean chart overlays indicators analysis toggle',
        run: () => onToggleCleanChart(),
      },
      {
        id: 'act-reset',
        category: 'actions',
        title: 'Reset Chart Zoom & Scroll',
        subtitle: 'Snap visible chart window back to live bars',
        badge: 'Chart',
        searchBlob: 'reset zoom fit chart',
        run: () => onResetChartView(),
      },
      {
        id: 'act-png',
        category: 'actions',
        title: 'Export Chart Snapshot (PNG)',
        subtitle: 'Download high-resolution PNG of current 1×1 chart',
        badge: 'Export',
        searchBlob: 'export png snapshot screenshot image download',
        run: () => onExportChartPng(),
      }
    );

    // 2. Presets
    for (const preset of presets) {
      list.push({
        id: `preset-${preset.id}`,
        category: 'presets',
        title: preset.name,
        subtitle:
          preset.description ||
          `${preset.sym} (${preset.src.toUpperCase()}) · ${preset.tf} · ${preset.layoutMode}`,
        badge: preset.isStarter ? 'Starter' : 'Saved',
        searchBlob: `preset workspace ${preset.name} ${preset.sym} ${preset.description || ''}`.toLowerCase(),
        run: () => onApplyPreset(preset),
      });
    }

    // 3. Workspaces / Views
    for (const grp of NAV_GROUPS) {
      for (const vid of grp.views) {
        const label = VIEW_LABELS[vid] || vid;
        list.push({
          id: `view-${grp.id}-${vid}`,
          category: 'views',
          title: label,
          subtitle: `${grp.label} · ${grp.sub}`,
          badge: grp.label,
          searchBlob: `${label} ${grp.label} ${grp.sub} ${vid}`.toLowerCase(),
          run: () => onSelectNav(grp.id, vid),
        });
      }
    }

    // Extra Yahoo stock sub-views accessible directly
    const extraStockViews: ViewId[] = [
      'nseYfInfo',
      'nseIncome',
      'nseBalance',
      'nseCashflow',
      'nseActions',
      'nseNews',
    ];
    for (const vid of extraStockViews) {
      const label = VIEW_LABELS[vid];
      list.push({
        id: `view-nseStk-${vid}`,
        category: 'views',
        title: label,
        subtitle: `Stocks · Fundamentals & corporate statements for ${sym}`,
        badge: 'Stocks',
        searchBlob: `${label} stocks fundamentals yahoo ${vid}`.toLowerCase(),
        run: () => onSelectNav('nseStk', vid),
      });
    }

    // 3b. Backtest Strategies (all 23 quant & grid strategies searchable directly)
    for (const strat of BACKTEST_STRATEGIES) {
      list.push({
        id: `strat-${strat.id}`,
        category: 'strategies',
        title: strat.name,
        subtitle: `${strat.tagline} · ${strat.description}`,
        badge: strat.group.toUpperCase(),
        searchBlob: `backtest strategy ${strat.name} ${strat.tagline} ${strat.description} ${strat.group}`.toLowerCase(),
        run: () => (onOpenBacktest ? onOpenBacktest(strat.id) : onSelectNav('tools', 'backtest')),
      });
    }

    // 4. Symbols
    const seen = new Set<string>();
    for (const a of ASSETS) {
      const key = `bn:${a.s}`;
      seen.add(key);
      list.push({
        id: key,
        category: 'symbols',
        title: `${a.l} (${a.s})`,
        subtitle: `${a.n} · Binance ${a.m === 'fut' ? 'Futures' : 'Spot'}`,
        badge: a.m === 'fut' ? 'FUT' : 'CRYPTO',
        searchBlob: `${a.s} ${a.l} ${a.n} crypto binance`.toLowerCase(),
        run: () => onSelectSymbol(a.s, 'bn'),
      });
    }

    for (const [s, meta] of dynamicBinanceSyms.entries()) {
      const key = `bn:${s}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        id: key,
        category: 'symbols',
        title: s,
        subtitle: `Binance ${meta.kind === 'fut' ? 'Futures' : 'Spot'} (${meta.base}/USDT)`,
        badge: meta.kind === 'fut' ? 'FUT' : 'USDT',
        searchBlob: `${s} ${meta.base} binance`.toLowerCase(),
        run: () => onSelectSymbol(s, 'bn'),
      });
    }

    for (const [s, [name, exch]] of Object.entries(YF_NAMES)) {
      const key = `yf:${s}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({
          id: key,
          category: 'symbols',
          title: `${s} — ${name}`,
          subtitle: `${exch} · Yahoo Finance`,
          badge: 'YF',
          searchBlob: `${s} ${name} ${exch} yahoo`.toLowerCase(),
          run: () => onSelectSymbol(s, 'yf'),
        });
      }
      if (/\.NS$/i.test(s)) {
        const baseNse = s.replace(/\.NS$/i, '').toUpperCase();
        const nseKey = `nse:${baseNse}`;
        if (!seen.has(nseKey)) {
          seen.add(nseKey);
          list.push({
            id: nseKey,
            category: 'symbols',
            title: `${baseNse} — ${name}`,
            subtitle: 'NSE India Equity',
            badge: 'NSE',
            searchBlob: `${baseNse} ${name} nse india`.toLowerCase(),
            run: () => onSelectSymbol(baseNse, 'nse'),
          });
        }
      }
    }

    for (const item of cachedNseSymbols) {
      const baseNse = item.sym.replace(/\.NS$/i, '').toUpperCase();
      const nseKey = `nse:${baseNse}`;
      if (seen.has(nseKey)) continue;
      seen.add(nseKey);
      list.push({
        id: nseKey,
        category: 'symbols',
        title: `${baseNse}${item.name ? ` — ${item.name}` : ''}`,
        subtitle: 'NSE India Equity',
        badge: 'NSE',
        searchBlob: `${baseNse} ${item.name || ''} nse india`.toLowerCase(),
        run: () => onSelectSymbol(baseNse, 'nse'),
      });
    }

    return list;
  }, [
    open,
    sym,
    currentPrice,
    theme,
    soundMuted,
    cleanChart,
    presets,
    dynamicBinanceSyms,
    cachedNseSymbols,
    onSimulateCurrent,
    onQuickPriceAlert,
    onOpenPresetsModal,
    onOpenNotifications,
    onToggleSoundMute,
    onToggleTheme,
    onToggleCleanChart,
    onResetChartView,
    onExportChartPng,
    onApplyPreset,
    onSelectNav,
    onOpenBacktest,
    onOpenToolsTab,
    onSelectSymbol,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = cat === 'all' ? allItems : allItems.filter((i) => i.category === cat);
    if (!q) {
      // Compact uncluttered initial view: Actions, Presets, top Views, top Strategies, core Symbols
      if (cat === 'all') {
        const acts = base.filter((i) => i.category === 'actions').slice(0, 6);
        const pres = base.filter((i) => i.category === 'presets').slice(0, 3);
        const views = base.filter((i) => i.category === 'views').slice(0, 5);
        const strats = base.filter((i) => i.category === 'strategies').slice(0, 4);
        const syms = base.filter((i) => i.category === 'symbols').slice(0, 6);
        return [...acts, ...pres, ...views, ...strats, ...syms];
      }
      return base.slice(0, 35);
    }

    const scored: { item: PaletteItem; score: number }[] = [];
    for (const item of base) {
      const titleLow = item.title.toLowerCase();
      let score = -1;
      if (titleLow === q) score = 0;
      else if (titleLow.startsWith(q)) score = 1;
      else if (titleLow.includes(q)) score = 2;
      else if (item.searchBlob.includes(q)) score = 3;
      if (score >= 0) {
        // Prefer views/actions/presets slightly when tied on relevance
        const catWeight =
          item.category === 'actions'
            ? 0.0
            : item.category === 'presets'
              ? 0.1
              : item.category === 'views'
                ? 0.2
                : 0.3;
        scored.push({ item, score: score + catWeight });
      }
    }
    scored.sort((a, b) => a.score - b.score || a.item.title.localeCompare(b.item.title));
    const results = scored.slice(0, 45).map((s) => s.item);

    // Direct ticker jump fallback when typing an arbitrary symbol
    const upper = query.trim().toUpperCase();
    if (/^[A-Z0-9.\-^=]{2,15}$/.test(upper) && (cat === 'all' || cat === 'symbols')) {
      const looksNse = upper.endsWith('.NS') || upper.endsWith('.BO');
      const looksYf = upper.startsWith('^') || upper.includes('=F') || upper.includes('=X');
      const looksCrypto = upper.endsWith('USDT') || src === 'bn';
      const fallbackSrc: SymbolSource = looksNse || looksYf ? 'yf' : looksCrypto ? 'bn' : 'nse';
      const fallbackTarget =
        fallbackSrc === 'bn' && !upper.endsWith('USDT') && !upper.includes('USD')
          ? `${upper}USDT`
          : upper;
      if (!results.some((r) => r.id === `${fallbackSrc}:${fallbackTarget}`)) {
        results.push({
          id: `custom-${fallbackSrc}-${fallbackTarget}`,
          category: 'symbols',
          title: `Open Ticker ${fallbackTarget}`,
          subtitle: `Jump directly on ${fallbackSrc.toUpperCase()} feed`,
          badge: 'JUMP',
          searchBlob: fallbackTarget.toLowerCase(),
          run: () => onSelectSymbol(fallbackTarget, fallbackSrc),
        });
      }
    }
    return results;
  }, [allItems, cat, query, src, onSelectSymbol]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, cat]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-palette-idx="${activeIdx}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, open]);

  if (!open) return null;

  const executeItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? Math.min(filtered.length - 1, i + 1) : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeItem(filtered[activeIdx]);
    }
  };

  const iconFor = (item: PaletteItem) => {
    if (item.category === 'presets') return <Bookmark className="w-3.5 h-3.5 text-amber-500" />;
    if (item.category === 'views') return <Compass className="w-3.5 h-3.5 text-blue-500" />;
    if (item.category === 'strategies') return <FlaskConical className="w-3.5 h-3.5 text-indigo-500" />;
    if (item.category === 'symbols') return <Activity className="w-3.5 h-3.5 text-emerald-500" />;
    if (item.id === 'act-backtest') return <FlaskConical className="w-3.5 h-3.5 text-indigo-500" />;
    if (item.id === 'act-montecarlo') return <ShieldCheck className="w-3.5 h-3.5 text-violet-500" />;
    if (item.id === 'act-possize') return <Calculator className="w-3.5 h-3.5 text-blue-500" />;
    if (item.id === 'act-sim') return <Play className="w-3.5 h-3.5 text-emerald-500" />;
    if (item.id === 'act-alert' || item.id === 'act-notif')
      return <Bell className="w-3.5 h-3.5 text-amber-500" />;
    if (item.id === 'act-mute')
      return soundMuted ? (
        <VolumeX className="w-3.5 h-3.5 text-rose-500" />
      ) : (
        <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
      );
    if (item.id === 'act-theme') return <Sun className="w-3.5 h-3.5 text-amber-500" />;
    if (item.id === 'act-reset') return <RefreshCw className="w-3.5 h-3.5 text-slate-500" />;
    return <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-3 bg-slate-950/55 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global Command Palette"
        className="w-full max-w-2xl rounded-xl border border-[var(--line-strong)] bg-[var(--card)] shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Search Header */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--line)]">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to ticker, screen, workspace preset, or action…"
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive Scope Filters */}
        <div className="flex flex-wrap items-center gap-1.5 px-4 py-2 border-b border-[var(--line)] bg-[var(--card-subtle)]">
          <div className="td-segmented">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'symbols', label: 'Tickers' },
                { id: 'views', label: 'Screens' },
                { id: 'strategies', label: 'Backtests' },
                { id: 'presets', label: 'Presets' },
                { id: 'actions', label: 'Actions' },
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCat(c.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  cat === c.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <span className="ml-auto hidden sm:inline-flex items-center gap-1.5 text-[10px] text-slate-400">
            <span className="td-kbd">↑↓</span>
            <span>navigate</span>
            <span className="td-kbd">↵</span>
            <span>run</span>
            <span className="td-kbd">Esc</span>
          </span>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-[54vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
          {filtered.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-slate-400 font-mono">
              No matching command, workspace, or ticker.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-palette-idx={idx}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => executeItem(item)}
                  className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${
                    active
                      ? 'bg-blue-50/80 dark:bg-blue-950/35'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="shrink-0">{iconFor(item)}</span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono text-[10px] font-medium text-slate-400 shrink-0">
                    {item.badge}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
