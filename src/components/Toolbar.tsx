import React, { useEffect, useRef, useState } from 'react';
import { Camera, ChevronDown, Columns2, Keyboard, LayoutGrid, Maximize2, Minimize2, RotateCcw, SlidersHorizontal, Square, X } from 'lucide-react';
import { Candle, CandlePatternGroupId, ChartLayoutMode, NseRangeConfig, PatternCategory, SessionDef, SymbolSource } from '../types';
import { PANES, PaneCategory, PaneId } from '../utils/indicators';
import { PATTERN_CATEGORIES, SR_BASIS_EXPLANATION } from '../utils/patterns';
import { NSE_PRESETS, countNseChunks, nsePresetRange } from '../services/marketApi';
import { NORMAL_TFS, NSE_TFS, TFS } from '../services/symbols';
import { ChartTimezone, istStamp, localISODate } from '../utils/format';
import {
  DEFAULT_SESSION_AXIS_MARKETS,
  GLOBAL_SESSIONS,
  GlobalSessionId,
} from '../utils/marketSessions';

export const MAX_STUDY_PANES = 3;
export type VolumeProfileRange = 'visible' | 'recent100' | 'all';
export type VolumeProfileStyle = 'va' | 'delta';

export type ChartControlGroupId =
  | 'chart'
  | 'layout'
  | 'zoom'
  | 'levels'
  | 'calendar'
  | 'sim'
  | 'options';

export interface ChartControlGroupMeta {
  id: ChartControlGroupId;
  name: string;
  shortName: string;
  summary: string;
}

export const CHART_CONTROL_GROUPS: ChartControlGroupMeta[] = [
  { id: 'chart', name: 'Chart & Studies', shortName: 'Chart & Studies', summary: 'Timeframe, candle style, indicators, analysis' },
  { id: 'layout', name: 'Multi-Chart', shortName: 'Multi-Chart', summary: '1×1, 2×1, 2×2 grid layout' },
  { id: 'zoom', name: 'Zoom & View', shortName: 'Zoom & View', summary: 'Fit, reset, PNG export, fullscreen, keys' },
  { id: 'levels', name: 'S/R & Sessions', shortName: 'S/R & Sess', summary: 'Next S/R & breakout lines, market sessions' },
  { id: 'calendar', name: 'Calendar Events', shortName: 'Calendar', summary: 'Macro event pins & live countdown' },
  { id: 'sim', name: 'Simulation', shortName: 'Simulation', summary: 'Send price level to simulator or price alert' },
  { id: 'options', name: 'Chart Tools', shortName: 'Tools', summary: 'Drawings, patterns, bar replay & compare' },
];

export const DEFAULT_CONTROL_GROUPS: Record<ChartControlGroupId, boolean> = {
  chart: true,
  layout: true,
  zoom: true,
  levels: true,
  calendar: true,
  sim: true,
  options: true,
};

export interface ChartSettingsState {
  ctype: 'candle' | 'ha' | 'ohlc' | 'line' | 'area';
  pane: PaneId;
  panes: PaneId[];
  ema: boolean;
  ema9_200: boolean;
  bbOn: boolean;
  showSMA: boolean;
  showHMA: boolean;
  showVWMA: boolean;
  showVWAP: boolean;
  showVwapBands: boolean;
  showPSAR: boolean;
  showPivots: boolean;
  showIchi: boolean;
  showST: boolean;
  showKC: boolean;
  showDC: boolean;
  showEmaRibbon?: boolean;
  showKama?: boolean;
  showChandelier?: boolean;
  showLinReg?: boolean;
  autoFibOn?: boolean;
  divergencesOn?: boolean;
  forecastOverlayOn?: boolean;
  chartRegimeHudOn?: boolean;
  showAvwap?: boolean;
  volAnalysisOn?: boolean;
  pvDivOn?: boolean;
  dayLevelsOn: boolean;
  refLevelsHidden?: boolean;
  todayOpenLevelsOn?: boolean;
  weekLevelsOn?: boolean;
  monthLevelsOn?: boolean;
  htfCandleLevelsOn?: boolean;
  htfCandleTf?: string;
  prevDayLevelsOn?: boolean;
  prevWeekLevelsOn?: boolean;
  prevMonthLevelsOn?: boolean;
  prevHtfLevelsOn?: boolean;
  refOffscreenBadgesOn?: boolean;
  refMidZoneOn?: boolean;
  refPctAndBiasOn?: boolean;
  swOn: boolean;
  chartPatternsOn: boolean;
  keyOnly: boolean;
  minScore: number;
  patternCats: Record<PatternCategory, boolean>;
  patternLabelsOn: boolean;
  patternGroups: Record<CandlePatternGroupId, boolean>;
  srOn: boolean;
  majorVolLevelsOn: boolean;
  majorVolHideText: boolean;
  vpOn: boolean;
  vpRange: VolumeProfileRange;
  vpStyle: VolumeProfileStyle;
  rngOn: boolean;
  smcOn: boolean;
  projOn: boolean;
  sessionOn: boolean;
  sessionAxisOn: boolean;
  sessionAxisLinesOn?: boolean;
  sessionAxisMarkets?: Record<GlobalSessionId, boolean>;
  macroEventsOn?: boolean;
  keyLevelsOn?: boolean;
  candleClusterOn?: boolean;
  candleClusterLevels?: number;
  lowerTfZoomOn?: boolean;
  lowerTfZoomTf?: string;
  higherTfCandleOn?: boolean;
  higherTfCandleTf?: string;
  quickTradeOn?: boolean;
  quickTradeLotMult?: number;
  quickTradeLotMode?: 'mult' | 'fixed';
  quickTradeDefaultLot?: number;
  quickTradeLeverage?: number;
  quickTradeMarginMode?: 'ISOLATED' | 'CROSS';
  quickTradeShowPnl?: boolean;
  quickTradeSlPct?: number;
  quickTradeTpPct?: number;
  quickTradeSlTpOn?: boolean;
  openingRangeOn: boolean;
  cleanChart: boolean;
  liveImbalanceOn: boolean;
  recentTradesOn: boolean;
  whaleTrackingOn: boolean;
  layoutMode: ChartLayoutMode;
  controlGroups?: Partial<Record<ChartControlGroupId, boolean>>;
  showGroupNames?: boolean;
  autoHideControls2s?: boolean;
  hoverRevealControls?: boolean;
  volumeUnderlayOn?: boolean;
  quickTfBar?: boolean;
  chartTz?: ChartTimezone;
  yAxisMode?: 'linear' | 'log';
  yAxisStep?: number;
  yAxisSpan?: number;
  yAxisGridOn?: boolean;
}

interface ToolbarProps {
  src: SymbolSource;
  sym: string;
  tf: string;
  dataSource: 'spot' | 'fut';
  settings: ChartSettingsState;
  sessions: SessionDef[];
  candles: Candle[];
  showNseBar: boolean;
  nseRange: NseRangeConfig;
  nsePending: boolean;
  nseLoadingMsg: string;
  variant?: 'floating' | 'bar';
  onChangeTf: (tf: string) => void;
  onUpdateSettings: (patch: Partial<ChartSettingsState>) => void;
  onUpdateSessions: (sessions: SessionDef[]) => void;
  onUpdateNseRange: (next: NseRangeConfig, pending: boolean) => void;
  onTriggerNseLoad: () => void;
  onFitAll: () => void;
  onResetView: () => void;
  onToggleFullscreen: () => void;
  onExportPng: () => void;
  onMenuOpenChange?: (open: boolean) => void;
  isFullscreen?: boolean;
}

export interface NseRangeBarProps {
  src: SymbolSource;
  sym: string;
  nseRange: NseRangeConfig;
  nsePending: boolean;
  nseLoadingMsg: string;
  onUpdateNseRange: (next: NseRangeConfig, pending: boolean) => void;
  onTriggerNseLoad: () => void;
}

export const NseRangeBar: React.FC<NseRangeBarProps> = ({
  src,
  sym,
  nseRange,
  nsePending,
  nseLoadingMsg,
  onUpdateNseRange,
  onTriggerNseLoad,
}) => {
  const todayIso = localISODate(new Date());
  const chunks = countNseChunks(nseRange.start, nseRange.end);
  const ctrlClass =
    'px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500 shrink-0';

  return (
    <div className="td-card px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
      <select
        value={nseRange.preset}
        onChange={(e) => {
          const p = e.target.value;
          if (p === 'custom') onUpdateNseRange({ ...nseRange, preset: 'custom' }, true);
          else onUpdateNseRange({ ...nseRange, preset: p, ...nsePresetRange(p) }, true);
        }}
        aria-label="NSE date preset"
        className={ctrlClass}
      >
        {NSE_PRESETS.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>

      <label className="flex items-center gap-1 text-slate-500">
        <span>From</span>
        <input
          type="date"
          max={todayIso}
          value={nseRange.start}
          onChange={(e) =>
            onUpdateNseRange({ ...nseRange, start: e.target.value, preset: 'custom' }, true)
          }
          className={`${ctrlClass} font-mono`}
        />
      </label>

      <label className="flex items-center gap-1 text-slate-500">
        <span>To</span>
        <input
          type="date"
          max={todayIso}
          value={nseRange.end}
          onChange={(e) =>
            onUpdateNseRange({ ...nseRange, end: e.target.value, preset: 'custom' }, true)
          }
          className={`${ctrlClass} font-mono`}
        />
      </label>

      <select
        value={nseRange.series}
        onChange={(e) => onUpdateNseRange({ ...nseRange, series: e.target.value }, true)}
        aria-label="NSE series"
        className={`${ctrlClass} font-mono`}
      >
        <option value="EQ">EQ</option>
        <option value="BE">BE</option>
        <option value="BZ">BZ</option>
        <option value="BL">BL</option>
        <option value="SM">SM</option>
        <option value="ST">ST</option>
      </select>

      <button
        type="button"
        onClick={onTriggerNseLoad}
        className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
          nsePending
            ? 'bg-blue-600 text-white hover:bg-blue-700'
            : 'border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700'
        }`}
      >
        {src === 'nse' && sym && !nsePending ? 'Reload' : 'Load'}
      </button>

      <span className="text-slate-500 dark:text-slate-400">
        {nseLoadingMsg ||
          (nsePending
            ? `Range changed — press Load${chunks > 1 ? ` (${chunks} requests)` : ''}.`
            : !sym && src === 'nse'
              ? 'Search an NSE stock (e.g. TCS) or open one from NSE → Constituents.'
              : '')}
      </span>
    </div>
  );
};

export const Toolbar: React.FC<ToolbarProps> = ({
  src,
  sym,
  tf,
  dataSource,
  settings,
  sessions,
  candles,
  showNseBar,
  nseRange,
  nsePending,
  nseLoadingMsg,
  variant = 'bar',
  onChangeTf,
  onUpdateSettings,
  onUpdateSessions,
  onUpdateNseRange,
  onTriggerNseLoad,
  onFitAll,
  onResetView,
  onToggleFullscreen,
  onExportPng,
  onMenuOpenChange,
  isFullscreen = false,
}) => {
  const isFloating = variant === 'floating';
  const [openMenu, setOpenMenu] = useState<'ind' | 'ana' | 'keys' | null>(null);
  const [showSrBasisHelp, setShowSrBasisHelp] = useState(false);
  const [indCat, setIndCat] = useState<PaneCategory>('all');
  const [indSearch, setIndSearch] = useState('');
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const toolbarRootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onMenuOpenChange?.(openMenu !== null || showSrBasisHelp);
  }, [openMenu, showSrBasisHelp, onMenuOpenChange]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Auto-collapse non-essential settings panels when mouse leaves toolbar
  useEffect(() => {
    const el = menuWrapRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleMouseLeave = () => {
      timer = setTimeout(() => {
        setOpenMenu(null);
        setShowSrBasisHelp(false);
      }, 1000);
    };
    const handleMouseEnter = () => {
      if (timer) clearTimeout(timer);
    };
    el.addEventListener('mouseleave', handleMouseLeave);
    el.addEventListener('mouseenter', handleMouseEnter);
    return () => {
      el.removeEventListener('mouseleave', handleMouseLeave);
      el.removeEventListener('mouseenter', handleMouseEnter);
      if (timer) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      setOpenMenu(null);
      setShowSrBasisHelp(false);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const tfs = src === 'nse' ? NSE_TFS : src === 'yf' ? NORMAL_TFS : TFS;

  const dataQuality = (() => {
    if (!candles.length) {
      return {
        badge: 'Data quality · no candles',
        detail: 'No candle series is currently available.',
        state: 'bad' as const,
      };
    }
    const last = candles[candles.length - 1];
    const stepMap: Record<string, number> = {
      '1s': 1e3,
      '1m': 6e4,
      '5m': 3e5,
      '15m': 9e5,
      '1h': 36e5,
      '4h': 144e5,
      '1d': 864e5,
      '1wk': 6048e5,
      '1w': 6048e5,
      '1M': 30 * 864e5,
    };
    const step = stepMap[tf] || 36e5;
    const sourceLabel =
      src === 'nse'
        ? 'NSE · MarketAPI2'
        : src === 'yf'
          ? 'Yahoo Finance'
          : dataSource === 'fut'
            ? 'Binance USD-M Futures (Auto)'
            : 'Binance Spot (Auto)';
    let gaps = 0;
    if (src === 'bn') {
      for (let i = 1; i < candles.length; i++) {
        if (candles[i].t - candles[i - 1].t > step * 1.8) gaps++;
      }
    }
    const stale = Date.now() - (last.t + step) > Math.max(step * 2, 36e5);
    const ageMin = Math.max(0, Math.round((Date.now() - last.t) / 6e4));
    const ageStr = ageMin >= 60 ? `${(ageMin / 60).toFixed(1)}h old` : `${ageMin}m old`;
    const timeStr = istStamp(last.t).slice(-5);
    const flags: string[] = [];
    if (gaps) flags.push(`${gaps} time gap${gaps === 1 ? '' : 's'}`);
    if (stale) flags.push('latest candle may be stale');
    if (!last.closed) flags.push('latest candle still forming');
    const state = stale || gaps ? 'warn' : !last.closed ? 'live' : 'ok';
    return {
      badge: `${timeStr} · ${ageStr}`,
      detail: `${sourceLabel} · ${candles.length} candles · latest bar ${istStamp(last.t)} · ${ageMin}m old${
        flags.length ? ' · ' + flags.join(' · ') : ' · no large gaps detected'
      }`,
      state,
    };
  })();

  const availablePanes = PANES.filter(
    (p) => p.id !== 'none' && (!('nseOnly' in p && p.nseOnly) || src === 'nse')
  );
  const activePanes: PaneId[] = (
    settings.panes && settings.panes.length
      ? settings.panes
      : settings.pane && settings.pane !== 'none'
        ? [settings.pane]
        : []
  ).filter((id) => availablePanes.some((p) => p.id === id));

  const setPanesList = (next: PaneId[]) => {
    const deduped = Array.from(new Set(next.filter((x) => x !== 'none'))).slice(0, 3);
    onUpdateSettings({
      panes: deduped,
      pane: deduped[0] || 'none',
    });
  };

  const togglePaneId = (id: PaneId) => {
    if (id === 'none') {
      setPanesList([]);
      return;
    }
    if (activePanes.includes(id)) {
      setPanesList(activePanes.filter((x) => x !== id));
    } else if (activePanes.length >= 3) {
      setPanesList([...activePanes.slice(1), id]);
    } else {
      setPanesList([...activePanes, id]);
    }
  };

  const filteredPanes = availablePanes.filter((p) => {
    if (indCat !== 'all' && p.cat !== indCat) return false;
    if (indSearch.trim()) {
      const q = indSearch.trim().toLowerCase();
      return p.l.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
    }
    return true;
  });

  const ctrlClass =
    'px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500 shrink-0';
  const groupShellClass = isFloating
    ? 'inline-flex items-center h-[26px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm shadow-md divide-x divide-slate-200/80 dark:divide-slate-800 shrink-0'
    : 'inline-flex items-center h-7 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-x divide-slate-200/80 dark:divide-slate-800 shrink-0';
  const segSelectClass = isFloating
    ? 'h-full px-1 sm:px-1.5 text-[11px] bg-transparent text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/80 focus:outline-none transition-colors cursor-pointer shrink-0'
    : 'h-full px-1.5 sm:px-2 text-xs bg-transparent text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/80 focus:outline-none transition-colors cursor-pointer shrink-0';
  const segBtnClass = isFloating
    ? 'inline-flex items-center gap-1 h-full px-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors cursor-pointer shrink-0 whitespace-nowrap'
    : 'inline-flex items-center gap-1 h-full px-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors cursor-pointer shrink-0 whitespace-nowrap';

  const showChartGroup = settings.controlGroups?.chart !== false;
  const showLayoutGroup = settings.controlGroups?.layout !== false;
  const showZoomGroup = settings.controlGroups?.zoom !== false;
  const showGroupNames = isFloating && settings.showGroupNames !== false;
  const hideGroup = (id: ChartControlGroupId) =>
    onUpdateSettings({
      controlGroups: {
        ...DEFAULT_CONTROL_GROUPS,
        ...settings.controlGroups,
        [id]: false,
      },
    });
  const renderGroupHeader = (id: ChartControlGroupId, label: string) =>
    showGroupNames ? (
      <div className="flex items-center gap-1 px-1 leading-none">
        <span className="text-[9.5px] font-medium text-slate-500 dark:text-slate-400 select-none whitespace-nowrap">
          {label}
        </span>
        <button
          type="button"
          onClick={() => hideGroup(id)}
          title={`Hide ${label} group`}
          aria-label={`Hide ${label} group`}
          className="opacity-0 group-hover/grp:opacity-100 focus-visible:opacity-100 text-slate-400 hover:text-rose-500 transition-opacity cursor-pointer"
        >
          <X className="w-2.5 h-2.5" />
        </button>
      </div>
    ) : null;

  if (isFloating && !showChartGroup && !showLayoutGroup && !showZoomGroup) {
    return null;
  }

  return (
    <div ref={toolbarRootRef} className={isFloating ? 'relative' : 'space-y-2'}>
      <div
        ref={menuWrapRef}
        className={
          isFloating
            ? 'flex flex-wrap items-end justify-end gap-1 relative z-20'
            : 'flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 td-card p-2 sm:px-3 sm:py-2 relative z-20'
        }
      >
        {/* Group 1: Chart & Studies (Timeframe, Chart Style, Indicators & Analysis) */}
        {showChartGroup && (
        <div
          className={isFloating ? 'group/grp flex flex-col items-start gap-0.5 shrink-0' : 'contents'}
          title="Group: Chart & Studies (Timeframe, Style, Indicators & Analysis)"
        >
        {renderGroupHeader('chart', 'Chart & Studies')}
        <div className={groupShellClass}>
          {settings.quickTfBar !== false && (() => {
            const quickCandidates = ['5m', '15m', '1h', '4h', '1d'].filter((x) =>
              (tfs as readonly string[]).includes(x)
            );
            if (!quickCandidates.length) return null;
            return (
              <div className="hidden xl:inline-flex items-center h-full px-0.5 gap-0.5 rounded-l-[7px]">
                {quickCandidates.map((qt) => {
                  const active = tf === qt;
                  return (
                    <button
                      key={qt}
                      type="button"
                      onClick={() => onChangeTf(qt)}
                      title={`Switch timeframe to ${qt}`}
                      className={`px-1.5 h-[20px] rounded text-[10.5px] font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {qt}
                    </button>
                  );
                })}
              </div>
            );
          })()}

          <select
            value={tf}
            onChange={(e) => onChangeTf(e.target.value)}
            aria-label="Timeframe"
            className={`${segSelectClass} ${
              settings.quickTfBar !== false ? 'xl:rounded-none rounded-l-[7px]' : 'rounded-l-[7px]'
            } font-mono font-semibold`}
          >
            {tfs.map((t) => (
              <option key={t} value={t} className="bg-white dark:bg-slate-900">
                {t}
              </option>
            ))}
          </select>

          <select
            value={settings.ctype}
            onChange={(e) =>
              onUpdateSettings({ ctype: e.target.value as ChartSettingsState['ctype'] })
            }
            aria-label="Chart style"
            className={segSelectClass}
          >
            <option value="candle" className="bg-white dark:bg-slate-900">Candles</option>
            <option value="ha" className="bg-white dark:bg-slate-900">Heikin Ashi</option>
            <option value="ohlc" className="bg-white dark:bg-slate-900">OHLC Bars</option>
            <option value="line" className="bg-white dark:bg-slate-900">Line</option>
            <option value="area" className="bg-white dark:bg-slate-900">Area</option>
          </select>

          {/* Unified Indicators Dropdown (Multi-Pane Studies, Overlays & Volume Profile) */}
          <div className="relative h-full shrink-0">
            {(() => {
              const activeNames = activePanes
                .map((id) => availablePanes.find((p) => p.id === id)?.l.replace(/\s*\(.*\)/, ''))
                .filter(Boolean);
              const overlayCount = [
                settings.ema,
                settings.ema9_200,
                settings.showSMA,
                settings.showHMA,
                settings.showVWMA,
                settings.bbOn,
                settings.showVWAP,
                settings.showVwapBands,
                settings.showPSAR,
                settings.showPivots,
                settings.showIchi,
                settings.showST,
                settings.showKC,
                settings.showDC,
                settings.vpOn && !settings.cleanChart,
              ].filter(Boolean).length;
              const summaryText = activeNames.length
                ? activeNames.length <= 1
                  ? activeNames[0]
                  : `${activeNames[0]} +${activeNames.length - 1}`
                : '';
              return (
                <button
                  type="button"
                  onClick={() => setOpenMenu(openMenu === 'ind' ? null : 'ind')}
                  className={`${segBtnClass} ${
                    openMenu === 'ind' || activePanes.length > 0 || overlayCount > 0
                      ? 'text-blue-600 dark:text-blue-400'
                      : ''
                  }`}
                >
                  <span>
                    <span className={isFloating ? 'hidden 2xl:inline' : ''}>Indicators</span>
                    {isFloating && <span className="2xl:hidden">Ind</span>}
                    {!isFloating && (
                      <span className="hidden md:inline">{summaryText ? ` · ${summaryText}` : ''}</span>
                    )}
                    {overlayCount > 0 || (isFloating && activePanes.length > 0)
                      ? ` (${overlayCount + (isFloating ? activePanes.length : 0)})`
                      : ''}
                  </span>
                  <ChevronDown className="w-3 h-3 opacity-70" />
                </button>
              );
            })()}

            {openMenu === 'ind' && (
              <div
                className={`fixed left-3 right-3 top-28 sm:top-auto sm:absolute sm:mt-1.5 sm:w-[430px] max-h-[75vh] overflow-y-auto td-card p-3 shadow-xl z-40 space-y-3 ${
                  isFloating ? 'sm:left-auto sm:right-0' : 'sm:right-auto sm:left-0'
                }`}
              >
                {/* Quick Indicator Presets */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Quick setups
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {[
                      {
                        l: 'RSI + MACD',
                        apply: () => setPanesList(['rsi', 'macd']),
                      },
                      {
                        l: 'Stoch RSI + MACD',
                        apply: () => setPanesList(['stochRsi', 'macd']),
                      },
                      {
                        l: 'RSI + Vol + VP',
                        apply: () =>
                          onUpdateSettings({
                            panes: ['rsi', 'vol'],
                            pane: 'rsi',
                            vpOn: true,
                            cleanChart: false,
                          }),
                      },
                      {
                        l: 'Trend Pro',
                        apply: () =>
                          onUpdateSettings({
                            panes: ['rsi', 'adx'],
                            pane: 'rsi',
                            ema: true,
                            showST: true,
                            showVWAP: true,
                            vpOn: true,
                            cleanChart: false,
                          }),
                      },
                    ].map((preset) => (
                      <button
                        key={preset.l}
                        type="button"
                        onClick={preset.apply}
                        className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-blue-600 hover:text-white text-[10px] font-medium text-slate-700 dark:text-slate-300 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {preset.l}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Lower Study Panes (Stack up to 3 simultaneously) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Lower studies ({activePanes.length}/3 active)
                    </span>
                    {activePanes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPanesList([])}
                        className="text-[10px] font-medium text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        Clear panes
                      </button>
                    )}
                  </div>

                  {/* Category Tabs + Search */}
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        ['all', 'All'],
                        ['momentum', 'Momentum'],
                        ['trend', 'Trend'],
                        ['volume', 'Volume'],
                        ['volatility', 'Volatility'],
                        ['stats', 'Stats'],
                      ] as const
                    ).map(([catId, catLabel]) => (
                      <button
                        key={catId}
                        type="button"
                        onClick={() => setIndCat(catId)}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          indCat === catId
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {catLabel}
                      </button>
                    ))}
                  </div>

                  <input
                    type="search"
                    value={indSearch}
                    onChange={(e) => setIndSearch(e.target.value)}
                    placeholder="Filter indicators (RSI, MACD, Stoch RSI, Squeeze, OBV…)"
                    className={`${ctrlClass} w-full`}
                  />

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 max-h-48 overflow-y-auto pr-0.5">
                    {filteredPanes.map((p) => {
                      const activeIdx = activePanes.indexOf(p.id);
                      const isActive = activeIdx !== -1;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => togglePaneId(p.id)}
                          title={
                            isActive
                              ? `Remove ${p.l} pane`
                              : activePanes.length >= 3
                                ? `Replace oldest pane with ${p.l}`
                                : `Add ${p.l} pane`
                          }
                          className={`px-2 py-1.5 rounded text-[11px] font-medium text-left flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-blue-600 text-white font-semibold'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                          }`}
                        >
                          <span className="truncate">{p.l}</span>
                          {isActive && (
                            <span className="font-mono text-[9px] opacity-85 shrink-0">
                              #{activeIdx + 1}
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {filteredPanes.length === 0 && (
                      <div className="col-span-3 py-3 text-center text-[11px] text-slate-400">
                        No indicators match “{indSearch}”.
                      </div>
                    )}
                  </div>
                </div>

                {/* Bottom Volume Underlay (10% Chart Height) & Volume Profile */}
                <div className="border-t border-slate-100 dark:border-slate-800 pt-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 pb-1">
                    <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={settings.volumeUnderlayOn !== false}
                        onChange={(e) => onUpdateSettings({ volumeUnderlayOn: e.target.checked })}
                        className="rounded border-slate-300 dark:border-slate-700 text-blue-600"
                      />
                      <span>Bottom Volume Underlay</span>
                    </label>
                    <span className="text-[10px] font-mono text-slate-400">10% bottom</span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={!settings.cleanChart && settings.vpOn}
                        onChange={(e) =>
                          onUpdateSettings({
                            vpOn: e.target.checked,
                            ...(e.target.checked ? { cleanChart: false } : {}),
                          })
                        }
                        className="rounded border-slate-300 dark:border-slate-700 text-blue-600"
                      />
                      <span>Volume Profile (POC · VAH · VAL)</span>
                    </label>
                    <span className="text-[10px] font-mono text-slate-400">70% VA</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-slate-400 shrink-0">Scope</span>
                      <select
                        value={settings.vpRange || 'visible'}
                        onChange={(e) =>
                          onUpdateSettings({
                            vpRange: e.target.value as VolumeProfileRange,
                            vpOn: true,
                            cleanChart: false,
                          })
                        }
                        aria-label="Volume profile scope"
                        className={`${ctrlClass} flex-1 py-0.5 text-[11px]`}
                      >
                        <option value="visible">Visible Range</option>
                        <option value="recent100">Last 100 Bars</option>
                        <option value="all">Full History</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-slate-400 shrink-0">Bars</span>
                      <select
                        value={settings.vpStyle || 'va'}
                        onChange={(e) =>
                          onUpdateSettings({
                            vpStyle: e.target.value as VolumeProfileStyle,
                            vpOn: true,
                            cleanChart: false,
                          })
                        }
                        aria-label="Volume profile style"
                        className={`${ctrlClass} flex-1 py-0.5 text-[11px]`}
                      >
                        <option value="va">Value Area</option>
                        <option value="delta">Buy / Sell Split</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Price Overlays */}
                <div className="border-t border-slate-100 dark:border-slate-800 pt-2.5">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Price overlays
                    </span>
                    <button
                      type="button"
                        onClick={() =>
                        onUpdateSettings({
                          ema: false,
                          ema9_200: false,
                          showSMA: false,
                          showHMA: false,
                          showVWMA: false,
                          showEmaRibbon: false,
                          showKama: false,
                          bbOn: false,
                          showVWAP: false,
                          showVwapBands: false,
                          showAvwap: false,
                          showPSAR: false,
                          showPivots: false,
                          showIchi: false,
                          showST: false,
                          showKC: false,
                          showDC: false,
                          showChandelier: false,
                          showLinReg: false,
                        })
                      }
                      className="text-[10px] font-medium text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      Clear overlays
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-xs">
                    {[
                      ['ema', 'EMA 20 & 50'],
                      ['ema9_200', 'EMA 9 & 200'],
                      ['showEmaRibbon', 'EMA Ribbon (21/55/100/200)'],
                      ['showSMA', 'SMA 20 / 50 / 200'],
                      ['showHMA', 'Hull MA (20)'],
                      ['showKama', 'Kaufman KAMA (10)'],
                      ['showVWMA', 'VWMA (20)'],
                      ['bbOn', 'Bollinger (20,2)'],
                      ['showVWAP', 'VWAP (IST day)'],
                      ['showVwapBands', 'VWAP ±1σ Bands'],
                      ['showAvwap', 'Anchored VWAP (Swing)'],
                      ['showPSAR', 'Parabolic SAR'],
                      ['showST', 'Supertrend (10,3)'],
                      ['showChandelier', 'Chandelier Exit (22,3)'],
                      ['showLinReg', 'LinReg Channel (50,2σ)'],
                      ['showIchi', 'Ichimoku Cloud'],
                      ['showKC', 'Keltner Channels'],
                      ['showDC', 'Donchian (20)'],
                      ['showPivots', 'Daily Pivots (P/R/S)'],
                    ].map(([key, label]) => (
                      <label key={key} className="flex items-center gap-1.5 cursor-pointer py-0.5">
                        <input
                          type="checkbox"
                          checked={!!settings[key as keyof ChartSettingsState]}
                          onChange={(e) => onUpdateSettings({ [key]: e.target.checked })}
                          className="rounded border-slate-300 dark:border-slate-700 text-blue-600"
                        />
                        <span className="text-slate-700 dark:text-slate-300 truncate">{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Analysis & Overlays Popover */}
          <div className="relative h-full shrink-0">
            {(() => {
              const refExtraCount = settings.refLevelsHidden
                ? 0
                : [
                    settings.todayOpenLevelsOn,
                    settings.weekLevelsOn,
                    settings.monthLevelsOn,
                    settings.htfCandleLevelsOn,
                    settings.prevDayLevelsOn,
                    settings.prevWeekLevelsOn,
                    settings.prevMonthLevelsOn,
                    settings.prevHtfLevelsOn,
                  ].filter(Boolean).length;
              const analysisActiveCount = (settings.cleanChart
                ? 0
                : [
                    settings.chartPatternsOn,
                    settings.swOn,
                    settings.srOn,
                    settings.majorVolLevelsOn,
                    settings.smcOn,
                    settings.rngOn,
                    settings.projOn,
                    settings.autoFibOn,
                    settings.divergencesOn,
                    settings.forecastOverlayOn,
                    settings.chartRegimeHudOn,
                    settings.volAnalysisOn,
                    settings.pvDivOn,
                    settings.sessionOn,
                    settings.openingRangeOn,
                  ].filter(Boolean).length) + refExtraCount;
              return (
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'ana' ? null : 'ana')}
              aria-expanded={openMenu === 'ana'}
              title="Analysis & Overlays menu (H/L levels, patterns, S/R, SMC, sessions)"
              className={`${segBtnClass} rounded-r-[7px] ${
                openMenu === 'ana'
                  ? 'text-blue-600 dark:text-blue-400'
                  : settings.cleanChart && refExtraCount === 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-blue-600 dark:text-blue-400'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3 opacity-80" />
              <span className="whitespace-nowrap">
                {settings.cleanChart
                  ? refExtraCount > 0
                    ? `Analysis (${refExtraCount})`
                    : 'Analysis · Off'
                  : analysisActiveCount > 0
                    ? `Analysis (${analysisActiveCount})`
                    : 'Analysis · On'}
              </span>
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>
              );
            })()}

            {openMenu === 'ana' && (
              <div
                className={`fixed left-3 right-3 top-28 sm:top-auto sm:absolute sm:mt-1.5 sm:w-[375px] max-h-[75vh] overflow-y-auto td-card p-3 shadow-xl z-40 space-y-3 text-xs ${
                  isFloating ? 'sm:left-auto sm:right-0' : 'sm:right-auto sm:left-0'
                }`}
              >
                {/* Chart Mode: Single Toggle Button */}
                <div className="space-y-1.5 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Chart analysis mode
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!settings.cleanChart}
                      onClick={() => onUpdateSettings({ cleanChart: !settings.cleanChart })}
                      className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        !settings.cleanChart
                          ? 'border-blue-500/40 bg-blue-600 text-white shadow-sm'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span>{!settings.cleanChart ? 'Analysis: ON' : 'Analysis: OFF (Clean)'}</span>
                      <span
                        className={`inline-block w-7 h-3.5 rounded-full p-0.5 transition-colors ${
                          !settings.cleanChart
                            ? 'bg-blue-400/60'
                            : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                      >
                        <span
                          className={`block w-2.5 h-2.5 rounded-full bg-white transition-transform ${
                            !settings.cleanChart ? 'translate-x-3.5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {settings.cleanChart
                      ? 'Clean full-width price chart active — overlays & analysis panels hidden.'
                      : 'Showing active chart overlays, pattern labels & analysis panels.'}
                  </p>
                </div>

                {/* High / Low & Open Reference Levels (works in both Clean & Analysis modes) */}
                <div className="space-y-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      High / Low &amp; Open Reference Levels
                    </span>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({ refLevelsHidden: !settings.refLevelsHidden })
                        }
                        title={
                          settings.refLevelsHidden
                            ? 'Show all enabled reference levels'
                            : 'Temporarily hide all reference levels without losing selections'
                        }
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer transition-colors ${
                          settings.refLevelsHidden
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {settings.refLevelsHidden ? 'Show' : 'Hide'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            refLevelsHidden: false,
                            dayLevelsOn: true,
                            todayOpenLevelsOn: true,
                            weekLevelsOn: true,
                            monthLevelsOn: true,
                            htfCandleLevelsOn: true,
                            prevDayLevelsOn: true,
                            prevWeekLevelsOn: true,
                            prevMonthLevelsOn: true,
                            prevHtfLevelsOn: true,
                          })
                        }
                        className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            dayLevelsOn: false,
                            todayOpenLevelsOn: false,
                            weekLevelsOn: false,
                            monthLevelsOn: false,
                            htfCandleLevelsOn: false,
                            prevDayLevelsOn: false,
                            prevWeekLevelsOn: false,
                            prevMonthLevelsOn: false,
                            prevHtfLevelsOn: false,
                          })
                        }
                        className="text-slate-500 hover:underline cursor-pointer"
                      >
                        Off
                      </button>
                    </div>
                  </div>

                  <div
                    className={`space-y-2 transition-opacity ${
                      settings.refLevelsHidden ? 'opacity-50' : 'opacity-100'
                    }`}
                  >
                    <div className="grid grid-cols-1 gap-1.5 text-[11px]">
                      <label className="flex items-start gap-2 cursor-pointer py-0.5">
                        <input
                          type="checkbox"
                          checked={settings.dayLevelsOn !== false}
                          onChange={(e) =>
                            onUpdateSettings({
                              dayLevelsOn: e.target.checked,
                              ...(e.target.checked ? { refLevelsHidden: false } : {}),
                            })
                          }
                          className="mt-0.5 accent-blue-600"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-100">
                            <span className="w-2 h-2 rounded-full bg-slate-900 dark:bg-slate-200 inline-block shrink-0" />
                            24h High / Low
                          </span>
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                            Rolling 24-hour high &amp; low horizontal reference lines with distance.
                          </span>
                        </span>
                      </label>

                      <label className="flex items-start gap-2 cursor-pointer py-0.5">
                        <input
                          type="checkbox"
                          checked={!!settings.todayOpenLevelsOn}
                          onChange={(e) =>
                            onUpdateSettings({
                              todayOpenLevelsOn: e.target.checked,
                              ...(e.target.checked ? { refLevelsHidden: false } : {}),
                            })
                          }
                          className="mt-0.5 accent-amber-600"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-100">
                            <span className="w-2 h-2 rounded-full bg-amber-500 inline-block shrink-0" />
                            <span>From Today Open (Open + High / Low)</span>
                            <span className="w-2 h-2 rounded-full bg-sky-500 inline-block shrink-0" />
                          </span>
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                            Today&apos;s session/UTC open line plus day high &amp; low since today open.
                          </span>
                        </span>
                      </label>

                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="flex items-start gap-2 cursor-pointer py-0.5">
                          <input
                            type="checkbox"
                            checked={!!settings.weekLevelsOn}
                            onChange={(e) =>
                              onUpdateSettings({
                                weekLevelsOn: e.target.checked,
                                ...(e.target.checked ? { refLevelsHidden: false } : {}),
                              })
                            }
                            className="mt-0.5 accent-indigo-600"
                          />
                          <span className="min-w-0">
                            <span className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-100">
                              <span className="w-2 h-2 rounded-full bg-indigo-500 inline-block shrink-0" />
                              Week H / L
                            </span>
                            <span className="block text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                              Current week H/L
                            </span>
                          </span>
                        </label>

                        <label className="flex items-start gap-2 cursor-pointer py-0.5">
                          <input
                            type="checkbox"
                            checked={!!settings.monthLevelsOn}
                            onChange={(e) =>
                              onUpdateSettings({
                                monthLevelsOn: e.target.checked,
                                ...(e.target.checked ? { refLevelsHidden: false } : {}),
                              })
                            }
                            className="mt-0.5 accent-purple-600"
                          />
                          <span className="min-w-0">
                            <span className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-100">
                              <span className="w-2 h-2 rounded-full bg-purple-500 inline-block shrink-0" />
                              Month H / L
                            </span>
                            <span className="block text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                              Current month H/L
                            </span>
                          </span>
                        </label>
                      </div>

                      <div className="flex items-center justify-between gap-2 py-0.5">
                        <label className="flex items-start gap-2 cursor-pointer min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={!!settings.htfCandleLevelsOn}
                            onChange={(e) =>
                              onUpdateSettings({
                                htfCandleLevelsOn: e.target.checked,
                                ...(e.target.checked ? { refLevelsHidden: false } : {}),
                              })
                            }
                            className="mt-0.5 accent-emerald-600"
                          />
                          <span className="min-w-0">
                            <span className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-100">
                              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block shrink-0" />
                              Larger TF Candle H / L
                            </span>
                            <span className="block text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                              Active higher-timeframe candle high &amp; low
                            </span>
                          </span>
                        </label>
                        <select
                          value={settings.htfCandleTf || 'auto'}
                          onChange={(e) =>
                            onUpdateSettings({
                              refLevelsHidden: false,
                              htfCandleLevelsOn: true,
                              htfCandleTf: e.target.value,
                            })
                          }
                          aria-label="Larger timeframe for candle high and low"
                          className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200 shrink-0 cursor-pointer"
                        >
                          <option value="auto">Auto</option>
                          {src !== 'nse' && <option value="15m">15m</option>}
                          {src !== 'nse' && <option value="30m">30m</option>}
                          {src !== 'nse' && <option value="1h">1h</option>}
                          {src !== 'nse' && <option value="4h">4h</option>}
                          <option value="1d">1D</option>
                          <option value="1w">1W</option>
                          <option value="1M">1M</option>
                        </select>
                      </div>
                    </div>

                    {/* Previous Period High / Low Levels */}
                    <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-slate-400">
                        <span className="font-semibold uppercase tracking-wider">
                          Previous Period H / L
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                refLevelsHidden: false,
                                prevDayLevelsOn: true,
                                prevWeekLevelsOn: true,
                                prevMonthLevelsOn: true,
                                prevHtfLevelsOn: true,
                              })
                            }
                            className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            Show all
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                prevDayLevelsOn: false,
                                prevWeekLevelsOn: false,
                                prevMonthLevelsOn: false,
                                prevHtfLevelsOn: false,
                              })
                            }
                            className="text-slate-500 hover:underline cursor-pointer"
                          >
                            Hide all
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                        <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                          <input
                            type="checkbox"
                            checked={!!settings.prevDayLevelsOn}
                            onChange={(e) =>
                              onUpdateSettings({
                                prevDayLevelsOn: e.target.checked,
                                ...(e.target.checked ? { refLevelsHidden: false } : {}),
                              })
                            }
                            className="accent-orange-500"
                          />
                          <span className="w-2 h-2 rounded-full bg-orange-500 inline-block shrink-0" />
                          <span className="text-slate-700 dark:text-slate-200 truncate">
                            Prev Day (PDH/L)
                          </span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                          <input
                            type="checkbox"
                            checked={!!settings.prevWeekLevelsOn}
                            onChange={(e) =>
                              onUpdateSettings({
                                prevWeekLevelsOn: e.target.checked,
                                ...(e.target.checked ? { refLevelsHidden: false } : {}),
                              })
                            }
                            className="accent-violet-500"
                          />
                          <span className="w-2 h-2 rounded-full bg-violet-500 inline-block shrink-0" />
                          <span className="text-slate-700 dark:text-slate-200 truncate">
                            Prev Week (PWH/L)
                          </span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                          <input
                            type="checkbox"
                            checked={!!settings.prevMonthLevelsOn}
                            onChange={(e) =>
                              onUpdateSettings({
                                prevMonthLevelsOn: e.target.checked,
                                ...(e.target.checked ? { refLevelsHidden: false } : {}),
                              })
                            }
                            className="accent-fuchsia-500"
                          />
                          <span className="w-2 h-2 rounded-full bg-fuchsia-500 inline-block shrink-0" />
                          <span className="text-slate-700 dark:text-slate-200 truncate">
                            Prev Month (PMH/L)
                          </span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                          <input
                            type="checkbox"
                            checked={!!settings.prevHtfLevelsOn}
                            onChange={(e) =>
                              onUpdateSettings({
                                prevHtfLevelsOn: e.target.checked,
                                ...(e.target.checked ? { refLevelsHidden: false } : {}),
                              })
                            }
                            className="accent-teal-500"
                          />
                          <span className="w-2 h-2 rounded-full bg-teal-500 inline-block shrink-0" />
                          <span className="text-slate-700 dark:text-slate-200 truncate">
                            Prev Larger TF
                          </span>
                        </label>
                      </div>
                    </div>

                    {/* Display & Hide Options for Reference Levels */}
                    <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 space-y-1">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Reference Display (Show / Hide)
                      </span>
                      <div className="grid grid-cols-1 gap-1 text-[11px]">
                        <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={settings.refOffscreenBadgesOn !== false}
                              onChange={(e) =>
                                onUpdateSettings({ refOffscreenBadgesOn: e.target.checked })
                              }
                              className="accent-blue-600"
                            />
                            <span className="text-slate-700 dark:text-slate-200">
                              Off-Screen Edge Badges (▲ / ▼)
                            </span>
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {settings.refOffscreenBadgesOn !== false ? 'Shown' : 'Hidden'}
                          </span>
                        </label>
                        <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={settings.refMidZoneOn !== false}
                              onChange={(e) =>
                                onUpdateSettings({ refMidZoneOn: e.target.checked })
                              }
                              className="accent-emerald-600"
                            />
                            <span className="text-slate-700 dark:text-slate-200">
                              50% Midpoint &amp; Larger TF Body Zone
                            </span>
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {settings.refMidZoneOn !== false ? 'Shown' : 'Hidden'}
                          </span>
                        </label>
                        <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={settings.refPctAndBiasOn !== false}
                              onChange={(e) =>
                                onUpdateSettings({ refPctAndBiasOn: e.target.checked })
                              }
                              className="accent-amber-600"
                            />
                            <span className="text-slate-700 dark:text-slate-200">
                              % Distance &amp; Today Open Bias Color
                            </span>
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {settings.refPctAndBiasOn !== false ? 'Shown' : 'Hidden'}
                          </span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Chart Overlays Checklist: Control exactly which analyses draw on the chart */}
                <div className="space-y-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Analysis On Chart (Checkboxes)
                    </span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            cleanChart: false,
                            chartPatternsOn: true,
                            swOn: true,
                            srOn: true,
                            majorVolLevelsOn: true,
                            smcOn: true,
                            vpOn: true,
                            rngOn: true,
                            projOn: true,
                            autoFibOn: true,
                            divergencesOn: true,
                            forecastOverlayOn: true,
                            chartRegimeHudOn: true,
                            volAnalysisOn: true,
                            pvDivOn: true,
                            sessionOn: true,
                            openingRangeOn: true,
                            ...(src === 'bn'
                              ? {
                                  liveImbalanceOn: true,
                                  recentTradesOn: true,
                                  whaleTrackingOn: true,
                                }
                              : {}),
                          })
                        }
                        className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            chartPatternsOn: false,
                            swOn: false,
                            srOn: false,
                            majorVolLevelsOn: false,
                            smcOn: false,
                            vpOn: false,
                            rngOn: false,
                            projOn: false,
                            autoFibOn: false,
                            divergencesOn: false,
                            forecastOverlayOn: false,
                            chartRegimeHudOn: false,
                            volAnalysisOn: false,
                            pvDivOn: false,
                            sessionOn: false,
                            openingRangeOn: false,
                            ...(src === 'bn'
                              ? {
                                  liveImbalanceOn: false,
                                  recentTradesOn: false,
                                  whaleTrackingOn: false,
                                }
                              : {}),
                          })
                        }
                        className="text-slate-500 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  {/* #1 Master Chart & Candlestick Patterns Checkbox */}
                  <div className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!settings.cleanChart && settings.chartPatternsOn}
                        onChange={(e) =>
                          onUpdateSettings({
                            cleanChart: false,
                            chartPatternsOn: e.target.checked,
                          })
                        }
                        className="mt-0.5 accent-blue-600"
                      />
                      <span className="min-w-0">
                        <span className="block font-semibold text-slate-800 dark:text-slate-100">
                          1. Chart &amp; Candlestick Patterns
                        </span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                          Uncheck to hide ALL candlestick &amp; chart pattern markers/labels from the chart.
                        </span>
                      </span>
                    </label>

                    <div
                      className={`pl-5 space-y-1.5 border-l border-slate-200 dark:border-slate-700 ${
                        !settings.chartPatternsOn || settings.cleanChart ? 'opacity-50' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={settings.cleanChart || !settings.chartPatternsOn}
                            checked={!settings.cleanChart && settings.chartPatternsOn && settings.patternLabelsOn}
                            onChange={(e) =>
                              onUpdateSettings({
                                cleanChart: false,
                                chartPatternsOn: true,
                                patternLabelsOn: e.target.checked,
                              })
                            }
                          />
                          <span>Text labels on candles</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={settings.cleanChart || !settings.chartPatternsOn}
                            checked={!settings.cleanChart && settings.chartPatternsOn && settings.keyOnly}
                            onChange={(e) =>
                              onUpdateSettings({
                                cleanChart: false,
                                chartPatternsOn: true,
                                keyOnly: e.target.checked,
                              })
                            }
                          />
                          <span>Key only</span>
                        </label>
                      </div>

                      <label className="flex items-center justify-between gap-3">
                        <span className="text-slate-500">Min score</span>
                        <input
                          type="range"
                          min={0}
                          max={90}
                          step={5}
                          disabled={settings.cleanChart || !settings.chartPatternsOn}
                          value={settings.minScore}
                          onChange={(e) =>
                            onUpdateSettings({ cleanChart: false, minScore: Number(e.target.value) })
                          }
                          className="flex-1 accent-blue-600"
                        />
                        <span className="font-mono font-semibold w-7 text-right tabular-nums">
                          {settings.minScore}
                        </span>
                      </label>

                      <div className="pt-0.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                          Pattern categories
                        </div>
                        <div className="grid grid-cols-1 gap-1">
                          {PATTERN_CATEGORIES.map((cat) => (
                            <label key={cat.id} className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={settings.cleanChart || !settings.chartPatternsOn}
                                checked={
                                  !settings.cleanChart &&
                                  settings.chartPatternsOn &&
                                  !!settings.patternCats[cat.id]
                                }
                                onChange={(e) =>
                                  onUpdateSettings({
                                    cleanChart: false,
                                    chartPatternsOn: true,
                                    patternCats: {
                                      ...settings.patternCats,
                                      [cat.id]: e.target.checked,
                                    },
                                  })
                                }
                              />
                              <span>{cat.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* #2 - #10 (and #11 - #13 for Binance Live Order Flow) */}
                  <div className="grid grid-cols-1 gap-1.5 pt-0.5">
                    {(
                      [
                        ['swOn', '2. Swing Highs / Lows (HH, HL, LH, LL)', 'Marks confirmed fractal swing pivots on price bars.'],
                        ['srOn', '3. Support & Resistance (Pivot S/R)', '7-bar fractal pivots clustered within ±0.4% (nearest 3 R & 3 S).'],
                        [
                          'majorVolLevelsOn',
                          '4. Major Volatility & Breakout Levels',
                          'Latest & sharp-impulse untested levels (tested & inside noise filtered out).',
                        ],
                        ['smcOn', '5. SMC / ICT (FVG, OB, BOS, Sweep)', 'Fair value gaps, order blocks, break of structure & sweeps.'],
                        ['vpOn', '6. Volume Profile + POC / VAH / VAL', 'Horizontal volume histogram with Value Area & Point of Control.'],
                        ['rngOn', '7. Visible High / Low Range', 'Highest high and lowest low across the currently visible window.'],
                        ['projOn', '8. ATR Projections', 'ATR-scaled upside and downside projection targets.'],
                        ['autoFibOn', '9. Auto Fibonacci (0.382–1.618)', 'Swing retracement & extension levels from active pivot structure.'],
                        ['divergencesOn', '10. RSI & MACD Divergences (Chart)', 'Bullish, bearish & hidden divergence markers anchored to price pivots.'],
                        ['forecastOverlayOn', '11. AI Forecast Trajectory & 1σ Cone', 'On-chart projected path, ±1σ cone & T1/T2/SL levels.'],
                        ['chartRegimeHudOn', '12. Live Chart Technical Strip (HUD)', 'Real-time 24-indicator consensus, regime, 4× HTF & 1σ move readout.'],
                        ['volAnalysisOn', '13. Volume Spikes, Absorption & HVN/LVN', 'Climax ≥1.8× RVOL candle callouts & High/Low Volume Node liquidity shelves.'],
                        ['pvDivOn', '14. Price–Volume Divergence Tracker', 'Tracks price vs OBV/CVD & volume exhaustion divergences on swing pivots.'],
                        ['sessionOn', '15. Session H / L', 'High and low levels for Asia, Europe, and US session windows.'],
                        ['openingRangeOn', '16. Opening Range (1h)', 'First-hour session opening range high and low markers.'],
                        ...(src === 'bn'
                          ? ([
                              [
                                'liveImbalanceOn',
                                `11. Live Orderbook Imbalance Chart (${sym})`,
                                'Real-time bid/ask depth pressure & imbalance ratio curve.',
                              ],
                              [
                                'recentTradesOn',
                                `12. Recent Trades Flow Analysis (${sym})`,
                                'Live aggressive buy vs sell tape volume delta stream.',
                              ],
                              [
                                'whaleTrackingOn',
                                `13. Whale Rolling Chart & On-Chart Labels (${sym})`,
                                'Rolling large-trade prints plotted on price chart & flow panel.',
                              ],
                            ] as const)
                          : []),
                      ] as const
                    ).map(([key, label, desc]) => (
                      <div key={key} className="space-y-1">
                        <label className="flex items-start gap-2 cursor-pointer py-0.5">
                          <input
                            type="checkbox"
                            checked={!settings.cleanChart && !!settings[key as keyof ChartSettingsState]}
                            onChange={(e) =>
                              onUpdateSettings({ cleanChart: false, [key]: e.target.checked })
                            }
                            className="mt-0.5 accent-blue-600"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="font-medium text-slate-800 dark:text-slate-100">
                                {label}
                              </span>
                              {key === 'srOn' && (
                                <button
                                  type="button"
                                  onClick={(ev) => {
                                    ev.preventDefault();
                                    ev.stopPropagation();
                                    setShowSrBasisHelp((v) => !v);
                                  }}
                                  className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                                >
                                  {showSrBasisHelp ? 'Hide basis' : 'Basis?'}
                                </button>
                              )}
                            </span>
                            <span className="block text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                              {desc}
                            </span>
                          </span>
                        </label>

                        {key === 'majorVolLevelsOn' && (
                          <div
                            className={`ml-5 pl-2.5 border-l border-slate-200 dark:border-slate-700 ${
                              settings.cleanChart || !settings.majorVolLevelsOn ? 'opacity-60' : ''
                            }`}
                          >
                            <label className="flex items-center gap-1.5 cursor-pointer py-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                              <input
                                type="checkbox"
                                disabled={settings.cleanChart}
                                checked={!settings.cleanChart && !!settings.majorVolHideText}
                                onChange={(e) =>
                                  onUpdateSettings({
                                    cleanChart: false,
                                    majorVolLevelsOn: true,
                                    majorVolHideText: e.target.checked,
                                  })
                                }
                                className="accent-blue-600"
                              />
                              <span>Hide extra text (line + value mark only)</span>
                            </label>
                          </div>
                        )}

                        {key === 'srOn' && showSrBasisHelp && (
                          <div className="ml-5 p-2 rounded-md border border-blue-500/25 bg-blue-50/60 dark:bg-blue-950/25 text-[10px] text-slate-600 dark:text-slate-300 space-y-1">
                            <div className="font-semibold text-blue-700 dark:text-blue-300">
                              {SR_BASIS_EXPLANATION.title}
                            </div>
                            <p className="leading-snug">{SR_BASIS_EXPLANATION.summary}</p>
                            <ul className="space-y-0.5 list-disc pl-3.5">
                              {SR_BASIS_EXPLANATION.steps.map((st) => (
                                <li key={st.label}>
                                  <span className="font-semibold">{st.label}:</span> {st.detail}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Global Market Sessions (X-Axis)
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Marks intraday open &amp; close spans along the time axis.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.sessionAxisOn !== false}
                      onClick={() =>
                        onUpdateSettings({ sessionAxisOn: settings.sessionAxisOn === false })
                      }
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        settings.sessionAxisOn !== false
                          ? 'border-blue-500/40 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {settings.sessionAxisOn !== false ? 'Visible' : 'Hidden'}
                    </button>
                  </div>

                  {settings.sessionAxisOn !== false && (
                    <div className="space-y-1.5 pl-2 border-l border-slate-200 dark:border-slate-700">
                      <label className="flex items-center justify-between gap-2 cursor-pointer text-[11px] text-slate-700 dark:text-slate-200">
                        <span>Open / Close Vertical Guides</span>
                        <input
                          type="checkbox"
                          checked={settings.sessionAxisLinesOn !== false}
                          onChange={(e) =>
                            onUpdateSettings({ sessionAxisLinesOn: e.target.checked })
                          }
                          className="accent-blue-600"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-1">
                        {GLOBAL_SESSIONS.map((gs) => {
                          const markets = settings.sessionAxisMarkets || DEFAULT_SESSION_AXIS_MARKETS;
                          const checked = markets[gs.id] ?? DEFAULT_SESSION_AXIS_MARKETS[gs.id];
                          return (
                            <label
                              key={gs.id}
                              className="flex items-center gap-1.5 cursor-pointer py-0.5 text-[11px] text-slate-700 dark:text-slate-300"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  onUpdateSettings({
                                    sessionAxisMarkets: {
                                      ...DEFAULT_SESSION_AXIS_MARKETS,
                                      ...settings.sessionAxisMarkets,
                                      [gs.id]: e.target.checked,
                                    },
                                  })
                                }
                                className="accent-blue-600"
                              />
                              <span className="truncate">
                                {gs.shortLabel} <span className="text-slate-400">{gs.openText}–{gs.closeText}</span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        High-Impact Macro Event Pins
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Pins FOMC, CPI, NFP &amp; rate decisions along the timeline.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.macroEventsOn !== false}
                      onClick={() =>
                        onUpdateSettings({ macroEventsOn: settings.macroEventsOn === false })
                      }
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        settings.macroEventsOn !== false
                          ? 'border-amber-500/40 bg-amber-500 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {settings.macroEventsOn !== false ? 'Visible' : 'Hidden'}
                    </button>
                  </div>
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        S/R &amp; Dual Breakout (BO1 / BO2)
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Marks 2 levels of breakout up/down with compact axis tags.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.keyLevelsOn !== false}
                      onClick={() =>
                        onUpdateSettings({ keyLevelsOn: settings.keyLevelsOn === false })
                      }
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        settings.keyLevelsOn !== false
                          ? 'border-emerald-500/40 bg-emerald-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {settings.keyLevelsOn !== false ? 'Visible' : 'Hidden'}
                    </button>
                  </div>
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      On-Chart Overlays (Cluster · LTF · HTF)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const anyOn =
                          settings.candleClusterOn !== false ||
                          settings.lowerTfZoomOn !== false ||
                          settings.higherTfCandleOn !== false;
                        onUpdateSettings({
                          candleClusterOn: !anyOn,
                          lowerTfZoomOn: !anyOn,
                          higherTfCandleOn: !anyOn,
                        });
                      }}
                      className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {settings.candleClusterOn !== false ||
                      settings.lowerTfZoomOn !== false ||
                      settings.higherTfCandleOn !== false
                        ? 'Hide all 3'
                        : 'Show all 3'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                        Candle Cluster (Sell × Buy)
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        10 discrete volume levels from Low to High with body box.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.candleClusterOn !== false}
                      onClick={() =>
                        onUpdateSettings({ candleClusterOn: settings.candleClusterOn === false })
                      }
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        settings.candleClusterOn !== false
                          ? 'border-emerald-500/40 bg-emerald-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {settings.candleClusterOn !== false ? 'Visible' : 'Hidden'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                        Live Price Zoom Line (LTF)
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Lower-timeframe zoomed line chart in blank chart space.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.lowerTfZoomOn !== false}
                      onClick={() =>
                        onUpdateSettings({ lowerTfZoomOn: settings.lowerTfZoomOn === false })
                      }
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        settings.lowerTfZoomOn !== false
                          ? 'border-emerald-500/40 bg-emerald-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {settings.lowerTfZoomOn !== false ? 'Visible' : 'Hidden'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                        Higher TF Forming Candle (HTF)
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Marks base bars &amp; displays combined forming candle in blank space.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.higherTfCandleOn !== false}
                      onClick={() =>
                        onUpdateSettings({ higherTfCandleOn: settings.higherTfCandleOn === false })
                      }
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        settings.higherTfCandleOn !== false
                          ? 'border-emerald-500/40 bg-emerald-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {settings.higherTfCandleOn !== false ? 'Visible' : 'Hidden'}
                    </button>
                  </div>
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    Session windows (IST)
                  </div>
                  <div className="space-y-1.5">
                    {sessions.map((s, idx) => (
                      <div key={s.name} className="grid grid-cols-[64px_1fr_1fr] items-center gap-1.5">
                        <span className="font-medium text-slate-600 dark:text-slate-300">
                          {s.name}
                        </span>
                        <input
                          type="time"
                          value={s.start}
                          onChange={(e) => {
                            const next = sessions.map((x, i) =>
                              i === idx ? { ...x, start: e.target.value } : x
                            );
                            onUpdateSessions(next);
                          }}
                          className={`${ctrlClass} font-mono`}
                        />
                        <input
                          type="time"
                          value={s.end}
                          onChange={(e) => {
                            const next = sessions.map((x, i) =>
                              i === idx ? { ...x, end: e.target.value } : x
                            );
                            onUpdateSessions(next);
                          }}
                          className={`${ctrlClass} font-mono`}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
        </div>
        )}

        {/* Group 2 & 3: Multi-Chart Layout + Zoom & View */}
        <div className={isFloating ? 'contents' : 'flex items-center gap-1.5 shrink-0'}>
          {showLayoutGroup && (
          <div
            className={isFloating ? 'group/grp flex flex-col items-start gap-0.5 shrink-0' : 'contents'}
            title="Group: Multi-Chart Layout"
          >
          {renderGroupHeader('layout', 'Multi-Chart')}
          <div
            role="group"
            aria-label="Multi-Chart Layout"
            className={`inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 shrink-0 ${
              isFloating
                ? 'h-[26px] bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm shadow-md'
                : 'h-7 bg-slate-50 dark:bg-slate-900'
            }`}
          >
            {(
              [
                { id: '1x1' as ChartLayoutMode, label: '1×1', title: 'Single primary chart', Icon: Square },
                { id: '2x1' as ChartLayoutMode, label: '2×1', title: 'Two-chart synchronized split', Icon: Columns2 },
                { id: '2x2' as ChartLayoutMode, label: '2×2', title: 'Four-chart synchronized grid', Icon: LayoutGrid },
              ] as const
            ).map(({ id, label, title, Icon }) => {
              const active = (settings.layoutMode || '1x1') === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={title}
                  aria-pressed={active}
                  onClick={() => onUpdateSettings({ layoutMode: id })}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10.5px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {!isFloating && <Icon className="w-3 h-3" />}
                  <span className="font-mono">{label}</span>
                </button>
              );
            })}
          </div>
          </div>
          )}

          {showZoomGroup && (
          <div
            className={isFloating ? 'group/grp flex flex-col items-start gap-0.5 shrink-0' : 'contents'}
            title="Group: Zoom & View (Fit, Reset, PNG, Fullscreen & Keys)"
          >
          {renderGroupHeader('zoom', 'Zoom & View')}
          <div className={groupShellClass}>
            <button
              type="button"
              onClick={onFitAll}
              className={`${segBtnClass} rounded-l-[7px] font-semibold`}
              title="Fit chart (F)"
            >
              Fit
            </button>
            <button
              type="button"
              onClick={onResetView}
              className={segBtnClass}
              title="Reset zoom (0)"
              aria-label="Reset zoom"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={onExportPng}
              className={segBtnClass}
              title="Export high-resolution PNG snapshot"
            >
              <Camera className="w-3 h-3" />
              <span className="hidden sm:inline">PNG</span>
            </button>
            <button
              type="button"
              onClick={onToggleFullscreen}
              className={`${segBtnClass} ${isFullscreen ? 'text-blue-600 dark:text-blue-400' : ''}`}
              title={isFullscreen ? 'Exit fullscreen (F / Esc)' : 'Fullscreen chart (F)'}
              aria-label={isFullscreen ? 'Exit fullscreen chart' : 'Fullscreen chart'}
              aria-pressed={isFullscreen}
            >
              {isFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            </button>
            <div className="relative h-full shrink-0">
              <button
                type="button"
                onClick={() => setOpenMenu(openMenu === 'keys' ? null : 'keys')}
                className={`${segBtnClass} rounded-r-[7px] ${
                  openMenu === 'keys' ? 'text-blue-600 dark:text-blue-400' : ''
                }`}
                title="Keyboard & chart shortcuts"
                aria-label="Keyboard shortcuts"
              >
                <Keyboard className="w-3 h-3" />
              </button>
            {openMenu === 'keys' && (
              <div className="fixed left-3 right-3 top-28 sm:top-auto sm:left-auto sm:right-0 sm:absolute sm:mt-1.5 sm:w-72 td-card p-3 shadow-lg z-40 text-xs space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 pb-1 border-b border-slate-100 dark:border-slate-800">
                  Keyboard &amp; Chart Shortcuts
                </div>
                <div className="grid grid-cols-[1fr_auto] gap-y-1.5 gap-x-3 text-[11px]">
                  {[
                    ['Focus symbol search', '/'],
                    ['Quick timeframes (5m–1d)', '1 2 3 5 6'],
                    ['Toggle Analysis On / Off', 'A'],
                    ['Toggle #4 Major Levels', '4'],
                    ['Toggle #4 Line + Value Only', 'M'],
                    ['Toggle Swing Highs/Lows', 'S'],
                    ['Key patterns only', 'K'],
                    ['Draw Fibonacci', 'Shift+Drag'],
                    ['Fit all / Reset zoom', '0 / R'],
                    ['Pan / Zoom candles', '← → / + -'],
                    ['Light / Dark theme', 'L'],
                    ['Toggle chart controls', 'H'],
                    ['Fullscreen chart', 'F'],
                  ].map(([label, keycap]) => (
                    <React.Fragment key={label}>
                      <span className="text-slate-600 dark:text-slate-300">{label}</span>
                      <kbd className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                        {keycap}
                      </kbd>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            )}
            </div>
          </div>
          </div>
          )}
        </div>
      </div>

      {/* NSE Date Range & Series manual fetch bar (rendered inline only in bar mode; floating mode uses standalone NseRangeBar above) */}
      {!isFloating && showNseBar && (
        <NseRangeBar
          src={src}
          sym={sym}
          nseRange={nseRange}
          nsePending={nsePending}
          nseLoadingMsg={nseLoadingMsg}
          onUpdateNseRange={onUpdateNseRange}
          onTriggerNseLoad={onTriggerNseLoad}
        />
      )}

    </div>
  );
};
