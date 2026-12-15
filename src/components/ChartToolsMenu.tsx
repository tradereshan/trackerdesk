import React, { useState } from 'react';
import {
  Activity,
  BarChart2,
  Bell,
  CalendarClock,
  Camera,
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  Eye,
  EyeOff,
  Flame,
  GitCompareArrows,
  Globe,
  Keyboard,
  Layers,
  LayoutGrid,
  Maximize2,
  Minimize2,
  PenTool,
  Play,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Square,
  Target,
  Timer,
  TrendingUp,
  Waves,
  Wrench,
} from 'lucide-react';
import {
  Candle,
  ChartLayoutMode,
  ForexCalendarEvent,
  SessionDef,
  SimPrefillTarget,
  SymbolSource,
} from '../types';
import { PANES, PaneCategory, PaneId } from '../utils/indicators';
import { PATTERN_CATEGORIES, SR_BASIS_EXPLANATION } from '../utils/patterns';
import { ASSETS, NORMAL_TFS, NSE_TFS, TFS, YF_NAMES } from '../services/symbols';
import {
  DEFAULT_SESSION_AXIS_MARKETS,
  getLiveGlobalSessions,
  isIntradayChart,
} from '../utils/marketSessions';
import { formatMacroCountdown } from '../services/macroCalendar';
import { resolveLowerZoomTf } from '../utils/lowerTfZoom';
import { resolveHigherCandleOverlayTf } from '../utils/higherTfCandle';
import { CHART_TIMEZONES, chartTzShortLabel } from '../utils/format';
import {
  ChartSettingsState,
  MAX_STUDY_PANES,
  VolumeProfileRange,
  VolumeProfileStyle,
} from './Toolbar';

export type ToolsMenuTab = 'analysis' | 'indicators' | 'chart' | 'tools';

export interface CompareOverlayConfig {
  sym: string;
  label: string;
  src: SymbolSource;
}

export interface ChartToolsMenuProps {
  sym: string;
  src: SymbolSource;
  tf: string;
  theme: 'slate' | 'paper';
  candles: Candle[];
  sessions: SessionDef[];
  settings: ChartSettingsState;
  onChangeTf?: (tf: string) => void;
  onUpdateSettings: (patch: Partial<ChartSettingsState>) => void;
  onUpdateSessions?: (sessions: SessionDef[]) => void;
  onClose: () => void;
  onHideControls?: () => void;
  onFitAll: () => void;
  onResetView: () => void;
  onExportPng: () => void;
  onToggleFullscreen: () => void;
  isFullscreen: boolean;
  autoScrollPaused: boolean;
  onJumpToLatest: () => void;
  onOpenClusterModal: () => void;
  upcomingMacroEvents: ForexCalendarEvent[];
  macroNowMs: number;
  simSnapPrice: number | null;
  onSimulateFromChart?: (prefill: SimPrefillTarget) => void;
  onSetPriceAlert: (targetPrice: number) => void;
  showDrawings: boolean;
  onToggleShowDrawings: () => void;
  drawingsCount: number;
  drawPanelOpen: boolean;
  onToggleDrawPanel: () => void;
  showTradeLines: boolean;
  onToggleTradeLines: (next: boolean) => void;
  replayCount: number | null;
  onReplayStart?: () => void;
  onReplayTogglePick?: (next?: boolean) => void;
  onReplayExit?: () => void;
  compareConfig: CompareOverlayConfig | null;
  onSetCompareConfig: (next: CompareOverlayConfig | null) => void;
}

export const ChartToolsMenu: React.FC<ChartToolsMenuProps> = ({
  sym,
  src,
  tf,
  theme,
  candles,
  sessions,
  settings,
  onChangeTf,
  onUpdateSettings,
  onUpdateSessions,
  onClose,
  onHideControls,
  onFitAll,
  onResetView,
  onExportPng,
  onToggleFullscreen,
  isFullscreen,
  autoScrollPaused,
  onJumpToLatest,
  onOpenClusterModal,
  upcomingMacroEvents,
  macroNowMs,
  simSnapPrice,
  onSimulateFromChart,
  onSetPriceAlert,
  showDrawings,
  onToggleShowDrawings,
  drawingsCount,
  drawPanelOpen,
  onToggleDrawPanel,
  showTradeLines,
  onToggleTradeLines,
  replayCount,
  onReplayStart,
  onReplayTogglePick,
  onReplayExit,
  compareConfig,
  onSetCompareConfig,
}) => {
  const [activeTab, setActiveTab] = useState<ToolsMenuTab>('analysis');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    // Analysis
    overlays: true,
    quickTrade: true,
    structure: false,
    refLevels: false,
    patterns: false,
    sessionsMacro: false,
    flow: false,
    // Indicators
    indPanes: true,
    indMovingAvgs: false,
    indBandsTrend: false,
    indVolume: false,
    // Chart
    chartTf: true,
    chartTz: false,
    chartYScale: true,
    chartStyle: false,
    chartLayout: false,
    chartView: false,
    chartToolsUi: false,
    chartKeys: false,
    // Draw & Sim
    drawAnnotations: true,
    drawSim: false,
    drawReplay: false,
    drawCompare: false,
  });
  const toggleGroup = (id: string) =>
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  const setTabGroupsExpanded = (keys: string[], expanded: boolean) =>
    setOpenGroups((prev) => {
      const next = { ...prev };
      keys.forEach((k) => {
        next[k] = expanded;
      });
      return next;
    });
  const isTabExpanded = (keys: string[]) => keys.every((k) => !!openGroups[k]);
  const [showSrBasisHelp, setShowSrBasisHelp] = useState(false);
  const [showMacroSchedule, setShowMacroSchedule] = useState(false);
  const [indCat, setIndCat] = useState<PaneCategory>('all');
  const [indSearch, setIndSearch] = useState('');
  const [compareInput, setCompareInput] = useState('');

  const tfs = src === 'nse' ? NSE_TFS : src === 'yf' ? NORMAL_TFS : TFS;
  const ctrlClass =
    'px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500 shrink-0';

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
    const deduped = Array.from(new Set(next.filter((x) => x !== 'none'))).slice(0, MAX_STUDY_PANES);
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
    } else if (activePanes.length >= MAX_STUDY_PANES) {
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

  const overlayCount = [
    settings.ema,
    settings.ema9_200,
    settings.showEmaRibbon,
    settings.showSMA,
    settings.showHMA,
    settings.showKama,
    settings.showVWMA,
    settings.bbOn,
    settings.showVWAP,
    settings.showVwapBands,
    settings.showAvwap,
    settings.showPSAR,
    settings.showPivots,
    settings.showIchi,
    settings.showST,
    settings.showChandelier,
    settings.showLinReg,
    settings.showKC,
    settings.showDC,
    settings.vpOn && !settings.cleanChart,
  ].filter(Boolean).length;

  const totalIndCount = activePanes.length + overlayCount;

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

  const analysisCount =
    (settings.cleanChart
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

  const toolsActiveCount = [
    drawPanelOpen,
    drawingsCount > 0 && showDrawings,
    compareConfig != null,
    replayCount != null,
  ].filter(Boolean).length;

  const hoverReveal = Boolean(settings.hoverRevealControls);
  const autoHide2s = Boolean(settings.autoHideControls2s);
  const liveClose = candles[candles.length - 1]?.c ?? 0;
  const activePrice = simSnapPrice ?? liveClose;
  const nextMacroEvent = upcomingMacroEvents[0] ?? null;

  const renderGroupCard = (
    id: string,
    title: string,
    subtitle: string,
    countLabel: string,
    isActiveBadge: boolean,
    IconComp: React.ComponentType<{ className?: string }>,
    iconColorClass: string,
    children: React.ReactNode,
    switchCtrl?: {
      enabled: boolean;
      onToggle: (next: boolean) => void;
    }
  ) => {
    const isOpen = !!openGroups[id];
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-2.5 py-2">
          <button
            type="button"
            onClick={() => toggleGroup(id)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer group"
          >
            {isOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200 shrink-0" />
            )}
            <IconComp className={`w-3.5 h-3.5 shrink-0 ${iconColorClass}`} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-[11.5px] text-slate-800 dark:text-slate-100 truncate">
                  {title}
                </span>
                <span
                  className={`font-mono text-[9.5px] px-1.5 py-0.2 rounded shrink-0 ${
                    isActiveBadge
                      ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400 font-semibold'
                      : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {countLabel}
                </span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                {subtitle}
              </div>
            </div>
          </button>

          {switchCtrl && (
            <button
              type="button"
              role="switch"
              aria-checked={switchCtrl.enabled}
              aria-label={`Toggle ${title}`}
              onClick={() => switchCtrl.onToggle(!switchCtrl.enabled)}
              title={switchCtrl.enabled ? `Disable ${title}` : `Enable ${title}`}
              className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                switchCtrl.enabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${
                  switchCtrl.enabled ? 'translate-x-3.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          )}
        </div>

        {isOpen && (
          <div className="px-2.5 pb-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/60 space-y-2">
            {children}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed left-3 right-3 top-14 sm:top-auto sm:left-auto sm:right-0 sm:absolute sm:mt-1.5 sm:w-[410px] max-h-[80vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl z-40 overflow-hidden text-xs">
      {/* Top Tab Bar inside Unified Tools Popover */}
      <div className="flex items-center gap-1 p-1.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 shrink-0">
        {(
          [
            {
              id: 'analysis' as ToolsMenuTab,
              label: 'Analysis',
              badge: settings.cleanChart && refExtraCount === 0 ? 'Off' : analysisCount || null,
              Icon: SlidersHorizontal,
            },
            {
              id: 'indicators' as ToolsMenuTab,
              label: 'Indicators',
              badge: totalIndCount || null,
              Icon: Activity,
            },
            {
              id: 'chart' as ToolsMenuTab,
              label: 'Chart',
              badge: tf.toUpperCase(),
              Icon: BarChart2,
            },
            {
              id: 'tools' as ToolsMenuTab,
              label: 'Draw & Sim',
              badge: toolsActiveCount || null,
              Icon: Wrench,
            },
          ] as const
        ).map(({ id, label, badge, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3 h-3 shrink-0" />
              <span>{label}</span>
              {badge != null && (
                <span
                  className={`font-mono text-[9.5px] px-1 rounded ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Scrollable Tab Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* ======================== TAB 1: ANALYSIS (REGROUPED) ======================== */}
        {activeTab === 'analysis' && (() => {
          // Group 1: Embedded Micro-Charts & Cluster
          const embCount = [
            settings.candleClusterOn !== false,
            settings.lowerTfZoomOn !== false,
            settings.higherTfCandleOn !== false,
          ].filter(Boolean).length;
          const embAllOn = embCount > 0;

          // Group 2: Levels, S/R, Quant & Market Structure
          const structFlags = [
            settings.keyLevelsOn !== false,
            !settings.cleanChart && settings.srOn,
            !settings.cleanChart && settings.majorVolLevelsOn,
            !settings.cleanChart && settings.swOn,
            !settings.cleanChart && settings.smcOn,
            !settings.cleanChart && settings.rngOn,
            !settings.cleanChart && settings.projOn,
            !settings.cleanChart && settings.autoFibOn,
            !settings.cleanChart && settings.divergencesOn,
            !settings.cleanChart && settings.forecastOverlayOn,
            !settings.cleanChart && settings.chartRegimeHudOn,
          ];
          const structCount = structFlags.filter(Boolean).length;
          const structAnyOn = structCount > 0;

          // Group 3: High/Low & Open Reference Levels
          const refCount = settings.refLevelsHidden
            ? 0
            : [
                settings.dayLevelsOn !== false,
                !!settings.todayOpenLevelsOn,
                !!settings.weekLevelsOn,
                !!settings.monthLevelsOn,
                !!settings.htfCandleLevelsOn,
                !!settings.prevDayLevelsOn,
                !!settings.prevWeekLevelsOn,
                !!settings.prevMonthLevelsOn,
                !!settings.prevHtfLevelsOn,
              ].filter(Boolean).length;
          const refVisible = !settings.refLevelsHidden && refCount > 0;

          // Group 4: Patterns
          const patternsActive = !settings.cleanChart && settings.chartPatternsOn;

          // Group 5: Sessions, Opening Range & Macro
          const sessMacroCount = [
            settings.sessionAxisOn !== false,
            settings.macroEventsOn !== false,
            !settings.cleanChart && settings.sessionOn,
            !settings.cleanChart && settings.openingRangeOn,
          ].filter(Boolean).length;
          const sessMacroAnyOn = sessMacroCount > 0;

          // Group 6: Volume Analysis, Profile & Live Order Flow
          const flowFlags = [
            !settings.cleanChart && settings.vpOn,
            !settings.cleanChart && settings.volAnalysisOn,
            !settings.cleanChart && settings.pvDivOn,
            ...(src === 'bn'
              ? [
                  !settings.cleanChart && settings.liveImbalanceOn,
                  !settings.cleanChart && settings.recentTradesOn,
                  !settings.cleanChart && settings.whaleTrackingOn,
                ]
              : []),
          ];
          const flowCount = flowFlags.filter(Boolean).length;
          const flowAnyOn = flowCount > 0;

          const anaGroupKeys = ['overlays', 'quickTrade', 'structure', 'refLevels', 'patterns', 'sessionsMacro', 'flow'];
          const allExpanded = isTabExpanded(anaGroupKeys);

          const renderAnaCard = (
            id: string,
            title: string,
            subtitle: string,
            countLabel: string,
            enabled: boolean,
            onToggleGroup: (next: boolean) => void,
            IconComp: React.ComponentType<{ className?: string }>,
            iconColorClass: string,
            children: React.ReactNode
          ) =>
            renderGroupCard(id, title, subtitle, countLabel, enabled, IconComp, iconColorClass, children, {
              enabled,
              onToggle: onToggleGroup,
            });

          return (
          <div className="space-y-2.5">
            {/* Master Mode & Quick Presets Header */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Master Analysis Switch
                  </div>
                  <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                    {settings.cleanChart
                      ? 'Clean mode: pattern/SMC studies hidden.'
                      : 'Active: technical studies & overlays shown.'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!settings.cleanChart}
                  onClick={() => onUpdateSettings({ cleanChart: !settings.cleanChart })}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
                    !settings.cleanChart
                      ? 'border-blue-500/40 bg-blue-600 text-white shadow-sm'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{!settings.cleanChart ? 'ON' : 'OFF'}</span>
                  <span
                    className={`inline-block w-6 h-3 rounded-full p-0.5 transition-colors ${
                      !settings.cleanChart ? 'bg-blue-400/60' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  >
                    <span
                      className={`block w-2 h-2 rounded-full bg-white transition-transform ${
                        !settings.cleanChart ? 'translate-x-3' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800 text-[10px]">
                <div className="flex items-center gap-1.5 font-medium">
                  <span className="text-slate-400">Presets:</span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        cleanChart: false,
                        keyLevelsOn: true,
                        candleClusterOn: true,
                        lowerTfZoomOn: true,
                        higherTfCandleOn: true,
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
                        sessionAxisOn: true,
                        macroEventsOn: true,
                        refLevelsHidden: false,
                        dayLevelsOn: true,
                      })
                    }
                    className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Enable All
                  </button>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        cleanChart: false,
                        keyLevelsOn: true,
                        srOn: true,
                        majorVolLevelsOn: true,
                        smcOn: true,
                        autoFibOn: true,
                        divergencesOn: true,
                        pvDivOn: true,
                        forecastOverlayOn: true,
                        chartRegimeHudOn: true,
                        candleClusterOn: true,
                        lowerTfZoomOn: true,
                        higherTfCandleOn: true,
                        chartPatternsOn: false,
                        swOn: false,
                        projOn: false,
                        rngOn: false,
                        sessionOn: false,
                        openingRangeOn: false,
                      })
                    }
                    className="text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    Quant Pro
                  </button>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        cleanChart: true,
                        keyLevelsOn: false,
                        candleClusterOn: false,
                        lowerTfZoomOn: false,
                        higherTfCandleOn: false,
                        refLevelsHidden: true,
                        sessionAxisOn: false,
                        macroEventsOn: false,
                      })
                    }
                    className="text-slate-500 hover:underline cursor-pointer"
                  >
                    Pure Clean
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setTabGroupsExpanded(anaGroupKeys, !allExpanded)}
                  className="text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 font-medium cursor-pointer shrink-0"
                >
                  {allExpanded ? 'Collapse all' : 'Expand all'}
                </button>
              </div>
            </div>

            {/* 1. Embedded Micro-Charts & Cluster */}
            {renderAnaCard(
              'overlays',
              'Micro-Charts & Cluster',
              '10L Cluster, LTF Live Zoom & HTF Forming Candle',
              `${embCount}/3`,
              embAllOn,
              (next) =>
                onUpdateSettings({
                  candleClusterOn: next,
                  lowerTfZoomOn: next,
                  higherTfCandleOn: next,
                }),
              BarChart2,
              'text-amber-500',
              <>
                <div className="flex items-center justify-between gap-2 py-0.5">
                  <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={settings.candleClusterOn !== false}
                      onChange={(e) => onUpdateSettings({ candleClusterOn: e.target.checked })}
                      className="accent-amber-500"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium text-slate-800 dark:text-slate-100">
                        Candle Cluster (10-Level Sell × Buy)
                      </span>
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                        10 discrete volume levels from Low to High with body box.
                      </span>
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenClusterModal();
                      onClose();
                    }}
                    className="px-2 py-0.5 rounded border border-amber-500/40 text-[10px] font-mono font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer shrink-0"
                  >
                    10L View
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 py-0.5">
                  <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={settings.lowerTfZoomOn !== false}
                      onChange={(e) => onUpdateSettings({ lowerTfZoomOn: e.target.checked })}
                      className="accent-cyan-500"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium text-slate-800 dark:text-slate-100">
                        Live Price Zoom Line (LTF)
                      </span>
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                        Lower-timeframe zoomed line chart in blank space.
                      </span>
                    </span>
                  </label>
                  {settings.lowerTfZoomOn !== false && src !== 'nse' && (
                    <select
                      value={settings.lowerTfZoomTf || 'auto'}
                      onChange={(e) => onUpdateSettings({ lowerTfZoomTf: e.target.value })}
                      aria-label="Zoom timeframe"
                      className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200 shrink-0"
                    >
                      <option value="auto">
                        Auto ({resolveLowerZoomTf(tf, 'auto', src) || '—'})
                      </option>
                      {src === 'bn' && <option value="1s">1s</option>}
                      <option value="1m">1m</option>
                      <option value="5m">5m</option>
                      <option value="15m">15m</option>
                      <option value="1h">1h</option>
                    </select>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 py-0.5">
                  <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={settings.higherTfCandleOn !== false}
                      onChange={(e) => onUpdateSettings({ higherTfCandleOn: e.target.checked })}
                      className="accent-violet-500"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium text-slate-800 dark:text-slate-100">
                        Higher TF Forming Candle (HTF)
                      </span>
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                        Marks base bars &amp; displays combined forming candle.
                      </span>
                    </span>
                  </label>
                  {settings.higherTfCandleOn !== false && (
                    <select
                      value={settings.higherTfCandleTf || 'auto'}
                      onChange={(e) => onUpdateSettings({ higherTfCandleTf: e.target.value })}
                      aria-label="HTF candle timeframe"
                      className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200 shrink-0"
                    >
                      <option value="auto">
                        Auto ({resolveHigherCandleOverlayTf(tf, 'auto', src) || '—'})
                      </option>
                      {src !== 'nse' && <option value="15m">15m</option>}
                      {src !== 'nse' && <option value="1h">1h</option>}
                      {src !== 'nse' && <option value="4h">4h</option>}
                      <option value="1d">1d</option>
                      <option value={src === 'bn' ? '1w' : '1wk'}>1w</option>
                      <option value="1M">1M</option>
                    </select>
                  )}
                </div>
              </>
            )}

            {/* Quick Trade & Chart Execution */}
            {renderAnaCard(
              'quickTrade',
              'Quick Trade & Chart Execution',
              '1-Click Buy/Sell with 150x BTC leverage & TP/SL assignment',
              settings.quickTradeOn !== false ? 'Active' : 'Off',
              settings.quickTradeOn !== false,
              (next) => onUpdateSettings({ quickTradeOn: next }),
              Target,
              'text-blue-500',
              <div className="space-y-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={settings.quickTradeOn !== false}
                      onChange={(e) => onUpdateSettings({ quickTradeOn: e.target.checked })}
                      className="accent-blue-600"
                    />
                    <span className="font-medium text-slate-800 dark:text-slate-100">
                      1-Click Chart Execution Widget
                    </span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={settings.quickTradeShowPnl !== false}
                      onChange={(e) => onUpdateSettings({ quickTradeShowPnl: e.target.checked })}
                      className="accent-blue-600"
                    />
                    <span>Live PnL Overlay</span>
                  </label>
                </div>

                {/* Default Lot Sizing */}
                <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Default Lot Sizing
                    </span>
                    <div className="flex items-center rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden text-[9.5px]">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ quickTradeLotMode: 'mult' })}
                        className={`px-2 py-0.5 font-medium cursor-pointer transition-colors ${
                          (settings.quickTradeLotMode || 'mult') === 'mult'
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        Multiplier
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ quickTradeLotMode: 'fixed' })}
                        className={`px-2 py-0.5 font-medium cursor-pointer transition-colors ${
                          settings.quickTradeLotMode === 'fixed'
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        Fixed Units
                      </button>
                    </div>
                  </div>

                  {(settings.quickTradeLotMode || 'mult') === 'mult' ? (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={settings.quickTradeLotMult || 1}
                        onChange={(e) => onUpdateSettings({ quickTradeLotMult: Number(e.target.value) })}
                        aria-label="Quick trade lot multiplier"
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] font-semibold"
                      >
                        <option value={0.5}>0.5× (Half Min Lot)</option>
                        <option value={1}>1× (Exchange Min Lot)</option>
                        <option value={2}>2×</option>
                        <option value={3}>3×</option>
                        <option value={5}>5×</option>
                        <option value={10}>10×</option>
                        <option value={20}>20×</option>
                        <option value={50}>50×</option>
                      </select>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step={0.001}
                        min={0.0001}
                        value={settings.quickTradeDefaultLot || 0.001}
                        onChange={(e) =>
                          onUpdateSettings({ quickTradeDefaultLot: Math.max(0.0001, Number(e.target.value) || 0.001) })
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                      />
                      <span className="text-[10px] text-slate-400 font-mono shrink-0">Units</span>
                    </div>
                  )}
                </div>

                {/* Default Leverage Selector */}
                <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Default Leverage (Max 1000×)
                    </span>
                    <span className="text-[9.5px] font-mono font-semibold text-blue-600 dark:text-blue-400">
                      BTC: 150×
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={settings.quickTradeLeverage || 150}
                      onChange={(e) => onUpdateSettings({ quickTradeLeverage: Number(e.target.value) })}
                      aria-label="Quick trade leverage"
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] font-semibold"
                    >
                      <option value={10}>10×</option>
                      <option value={20}>20×</option>
                      <option value={50}>50×</option>
                      <option value={75}>75×</option>
                      <option value={100}>100×</option>
                      <option value={125}>125×</option>
                      <option value={150}>150× (Recommended for BTC)</option>
                      <option value={200}>200×</option>
                      <option value={250}>250×</option>
                      <option value={500}>500×</option>
                      <option value={1000}>1000×</option>
                    </select>

                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-slate-400 shrink-0">Custom</span>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={settings.quickTradeLeverage || 150}
                        onChange={(e) =>
                          onUpdateSettings({
                            quickTradeLeverage: Math.min(1000, Math.max(1, Math.round(Number(e.target.value) || 150))),
                          })
                        }
                        className="w-full px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] font-semibold"
                      />
                    </div>
                  </div>
                </div>

                {/* TP / SL Assignment */}
                <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.quickTradeSlTpOn !== false}
                        onChange={(e) => onUpdateSettings({ quickTradeSlTpOn: e.target.checked })}
                        className="accent-blue-600"
                      />
                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                        Assign TP / SL on Execution
                      </span>
                    </label>
                  </div>

                  {settings.quickTradeSlTpOn !== false && (
                    <div className="grid grid-cols-2 gap-2 pl-4">
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-400">SL %</span>
                        <input
                          type="number"
                          step={0.1}
                          min={0.1}
                          max={20}
                          value={settings.quickTradeSlPct ?? 1.5}
                          onChange={(e) => onUpdateSettings({ quickTradeSlPct: Math.max(0.1, Number(e.target.value) || 1.5) })}
                          className="w-full px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-400">TP %</span>
                        <input
                          type="number"
                          step={0.1}
                          min={0.1}
                          max={50}
                          value={settings.quickTradeTpPct ?? 3.0}
                          onChange={(e) => onUpdateSettings({ quickTradeTpPct: Math.max(0.1, Number(e.target.value) || 3.0) })}
                          className="w-full px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 2. Key S/R, Breakouts, Quant Analysis & Structure */}
            {renderAnaCard(
              'structure',
              'Levels, S/R, Quant & Structure',
              'BO1/BO2, Auto-Fib, Divergences, Forecast Cone & Live HUD',
              `${structCount}/${structFlags.length}`,
              structAnyOn,
              (next) =>
                onUpdateSettings({
                  ...(next ? { cleanChart: false } : {}),
                  keyLevelsOn: next,
                  srOn: next,
                  majorVolLevelsOn: next,
                  swOn: next,
                  smcOn: next,
                  rngOn: next,
                  projOn: next,
                  autoFibOn: next,
                  divergencesOn: next,
                  forecastOverlayOn: next,
                  chartRegimeHudOn: next,
                }),
              Layers,
              'text-emerald-500',
              <div className="space-y-1.5">
                <label className="flex items-start gap-2 cursor-pointer py-0.5">
                  <input
                    type="checkbox"
                    checked={settings.keyLevelsOn !== false}
                    onChange={(e) => onUpdateSettings({ keyLevelsOn: e.target.checked })}
                    className="mt-0.5 accent-emerald-600"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-slate-800 dark:text-slate-100">
                      S/R &amp; Dual Breakout (BO1 / BO2)
                    </span>
                    <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                      Always-available next Support, Resistance &amp; 2 breakout lines.
                    </span>
                  </span>
                </label>

                {(
                  [
                    ['forecastOverlayOn', 'AI Forecast Trajectory & ±1σ Cone (On Chart)', 'Projects 16-engine predicted trajectory, 1σ cone & T1/T2/SL levels onto chart.'],
                    ['chartRegimeHudOn', 'Live Chart Technical Analysis HUD', 'Compact in-chart strip with 24-indicator consensus, ADX regime, 4× HTF & divergence alert.'],
                    ['divergencesOn', 'RSI & MACD Divergences on Chart', 'Detects regular & hidden bullish/bearish pivot divergences directly on price bars.'],
                    ['autoFibOn', 'Auto Fibonacci Retracement & Extensions', 'Dynamic swing High–Low 0.382 / 0.5 / 0.618 retracements & 1.272 / 1.618 targets.'],
                    ['srOn', 'Pivot Support & Resistance (S/R)', '7-bar fractal pivots clustered within ±0.4% (nearest 3 R & 3 S).'],
                    ['majorVolLevelsOn', 'Major Volatility & Breakout Levels', 'Latest & sharp-impulse untested levels (noise filtered).'],
                    ['swOn', 'Swing Highs / Lows (HH, HL, LH, LL)', 'Marks confirmed fractal swing pivots on price bars.'],
                    ['smcOn', 'SMC / ICT (FVG, OB, BOS, Sweep)', 'Fair value gaps, order blocks, break of structure & sweeps.'],
                    ['rngOn', 'Visible High / Low Range', 'Highest high and lowest low across the currently visible window.'],
                    ['projOn', 'ATR Projections', 'ATR-scaled upside and downside projection targets.'],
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
            )}

            {/* 3. High / Low & Open Reference Levels */}
            {renderAnaCard(
              'refLevels',
              'High / Low & Open Reference Levels',
              '24h, Today Open, Week/Month, Prev Period & Larger TF',
              settings.refLevelsHidden ? 'Hidden' : `${refCount}/9`,
              refVisible,
              (next) => {
                if (next && refCount === 0) {
                  onUpdateSettings({ refLevelsHidden: false, dayLevelsOn: true, todayOpenLevelsOn: true });
                } else {
                  onUpdateSettings({ refLevelsHidden: !next });
                }
              },
              SlidersHorizontal,
              'text-indigo-500',
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-semibold uppercase tracking-wider text-slate-400">
                    Current Period Levels
                  </span>
                  <div className="flex items-center gap-2">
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
                      className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer font-semibold"
                    >
                      All On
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
                      All Off
                    </button>
                  </div>
                </div>

                <div className={`space-y-2 ${settings.refLevelsHidden ? 'opacity-50' : ''}`}>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={settings.dayLevelsOn !== false}
                        onChange={(e) =>
                          onUpdateSettings({
                            dayLevelsOn: e.target.checked,
                            ...(e.target.checked ? { refLevelsHidden: false } : {}),
                          })
                        }
                        className="accent-blue-600"
                      />
                      <span className="w-2 h-2 rounded-full bg-slate-900 dark:bg-slate-200 shrink-0" />
                      <span className="text-slate-800 dark:text-slate-100 truncate">24h High / Low</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={!!settings.todayOpenLevelsOn}
                        onChange={(e) =>
                          onUpdateSettings({
                            todayOpenLevelsOn: e.target.checked,
                            ...(e.target.checked ? { refLevelsHidden: false } : {}),
                          })
                        }
                        className="accent-amber-600"
                      />
                      <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                      <span className="text-slate-800 dark:text-slate-100 truncate">Today Open + H/L</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={!!settings.weekLevelsOn}
                        onChange={(e) =>
                          onUpdateSettings({
                            weekLevelsOn: e.target.checked,
                            ...(e.target.checked ? { refLevelsHidden: false } : {}),
                          })
                        }
                        className="accent-indigo-600"
                      />
                      <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0" />
                      <span className="text-slate-800 dark:text-slate-100 truncate">Week H / L</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={!!settings.monthLevelsOn}
                        onChange={(e) =>
                          onUpdateSettings({
                            monthLevelsOn: e.target.checked,
                            ...(e.target.checked ? { refLevelsHidden: false } : {}),
                          })
                        }
                        className="accent-purple-600"
                      />
                      <span className="w-2 h-2 rounded-full bg-purple-500 shrink-0" />
                      <span className="text-slate-800 dark:text-slate-100 truncate">Month H / L</span>
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-2 py-0.5 text-[11px]">
                    <label className="flex items-center gap-1.5 cursor-pointer min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={!!settings.htfCandleLevelsOn}
                        onChange={(e) =>
                          onUpdateSettings({
                            htfCandleLevelsOn: e.target.checked,
                            ...(e.target.checked ? { refLevelsHidden: false } : {}),
                          })
                        }
                        className="accent-emerald-600"
                      />
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                      <span className="text-slate-800 dark:text-slate-100 truncate">
                        Larger TF Candle H / L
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
                      className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200 shrink-0 cursor-pointer"
                    >
                      <option value="auto">Auto</option>
                      {src !== 'nse' && <option value="15m">15m</option>}
                      {src !== 'nse' && <option value="1h">1h</option>}
                      {src !== 'nse' && <option value="4h">4h</option>}
                      <option value="1d">1D</option>
                      <option value="1w">1W</option>
                      <option value="1M">1M</option>
                    </select>
                  </div>

                  {/* Previous Period */}
                  <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Previous Period H / L
                    </span>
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
                        <span className="w-2 h-2 rounded-full bg-orange-500 shrink-0" />
                        <span className="text-slate-700 dark:text-slate-200 truncate">Prev Day (PDH/L)</span>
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
                        <span className="w-2 h-2 rounded-full bg-violet-500 shrink-0" />
                        <span className="text-slate-700 dark:text-slate-200 truncate">Prev Week (PWH/L)</span>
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
                        <span className="w-2 h-2 rounded-full bg-fuchsia-500 shrink-0" />
                        <span className="text-slate-700 dark:text-slate-200 truncate">Prev Month (PMH/L)</span>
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
                        <span className="w-2 h-2 rounded-full bg-teal-500 shrink-0" />
                        <span className="text-slate-700 dark:text-slate-200 truncate">Prev Larger TF</span>
                      </label>
                    </div>
                  </div>

                  {/* Display Flags */}
                  <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1 text-[11px]">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Reference Labels &amp; Zones
                    </span>
                    <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                      <span className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={settings.refOffscreenBadgesOn !== false}
                          onChange={(e) => onUpdateSettings({ refOffscreenBadgesOn: e.target.checked })}
                          className="accent-blue-600"
                        />
                        <span className="text-slate-700 dark:text-slate-200">Off-Screen Edge Badges (▲/▼)</span>
                      </span>
                    </label>
                    <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                      <span className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={settings.refMidZoneOn !== false}
                          onChange={(e) => onUpdateSettings({ refMidZoneOn: e.target.checked })}
                          className="accent-emerald-600"
                        />
                        <span className="text-slate-700 dark:text-slate-200">50% Midpoint &amp; Larger TF Body Zone</span>
                      </span>
                    </label>
                    <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                      <span className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={settings.refPctAndBiasOn !== false}
                          onChange={(e) => onUpdateSettings({ refPctAndBiasOn: e.target.checked })}
                          className="accent-amber-600"
                        />
                        <span className="text-slate-700 dark:text-slate-200">% Distance &amp; Today Open Bias Color</span>
                      </span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* 4. Candlestick & Chart Patterns */}
            {renderAnaCard(
              'patterns',
              'Candlestick & Chart Patterns',
              'Labels, Min Confidence Score & Pattern Categories',
              patternsActive ? 'On' : 'Off',
              patternsActive,
              (next) =>
                onUpdateSettings({
                  ...(next ? { cleanChart: false } : {}),
                  chartPatternsOn: next,
                }),
              CandlestickChart,
              'text-blue-500',
              <div className={`space-y-2 ${!patternsActive ? 'opacity-60' : ''}`}>
                <div className="flex items-center justify-between gap-2 text-[11px]">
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
                      className="accent-blue-600"
                    />
                    <span className="text-slate-700 dark:text-slate-200">Text labels on candles</span>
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
                      className="accent-blue-600"
                    />
                    <span className="text-slate-700 dark:text-slate-200">Key only</span>
                  </label>
                </div>

                <label className="flex items-center justify-between gap-3 text-[11px]">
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

                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                    Pattern categories
                  </div>
                  <div className="grid grid-cols-1 gap-1 text-[11px]">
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
                          className="accent-blue-600"
                        />
                        <span className="text-slate-700 dark:text-slate-200">{cat.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 5. Sessions, Opening Range & Macro Calendar */}
            {renderAnaCard(
              'sessionsMacro',
              'Sessions, Opening Range & Macro',
              'Global X-Axis Sessions, Macro Pins, Session H/L & IST Windows',
              `${sessMacroCount}/4`,
              sessMacroAnyOn,
              (next) =>
                onUpdateSettings({
                  ...(next ? { cleanChart: false } : {}),
                  sessionAxisOn: next,
                  macroEventsOn: next,
                  sessionOn: next,
                  openingRangeOn: next,
                }),
              Globe,
              'text-sky-500',
              <div className="space-y-2.5">
                {/* Global X-Axis Sessions */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={settings.sessionAxisOn !== false}
                        onChange={(e) => onUpdateSettings({ sessionAxisOn: e.target.checked })}
                        className="accent-blue-600"
                      />
                      <span>Global Market Sessions (X-Axis)</span>
                    </label>
                    {!isIntradayChart(tf, candles) && (
                      <span className="text-[9.5px] font-mono text-slate-400">Intraday only</span>
                    )}
                  </div>
                  {settings.sessionAxisOn !== false && (
                    <div className="pl-5 space-y-1 border-l border-slate-200 dark:border-slate-700">
                      <label className="flex items-center justify-between gap-2 cursor-pointer text-[11px] text-slate-700 dark:text-slate-200">
                        <span>Open / Close Vertical Guides</span>
                        <input
                          type="checkbox"
                          checked={settings.sessionAxisLinesOn !== false}
                          onChange={(e) => onUpdateSettings({ sessionAxisLinesOn: e.target.checked })}
                          className="accent-blue-600"
                        />
                      </label>
                      {getLiveGlobalSessions().map(({ spec, isOpen }) => {
                        const markets = settings.sessionAxisMarkets || DEFAULT_SESSION_AXIS_MARKETS;
                        const checked = markets[spec.id] ?? DEFAULT_SESSION_AXIS_MARKETS[spec.id];
                        const swatch = theme === 'slate' ? spec.colorDark : spec.colorLight;
                        return (
                          <label
                            key={spec.id}
                            className="flex items-center justify-between gap-2 py-0.5 cursor-pointer text-[11px] text-slate-700 dark:text-slate-300"
                          >
                            <span className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2 h-2 rounded-xs shrink-0"
                                style={{ backgroundColor: swatch }}
                              />
                              <span className="font-medium truncate">{spec.name}</span>
                              <span className="font-mono text-[9.5px] text-slate-400 shrink-0 tabular-nums">
                                {spec.openText}–{spec.closeText}
                              </span>
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              {isOpen && (
                                <span className="text-[9px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                                  OPEN
                                </span>
                              )}
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  onUpdateSettings({
                                    sessionAxisMarkets: {
                                      ...DEFAULT_SESSION_AXIS_MARKETS,
                                      ...settings.sessionAxisMarkets,
                                      [spec.id]: e.target.checked,
                                    },
                                  })
                                }
                                className="accent-blue-600"
                              />
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* High-Impact Macro Pins */}
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={settings.macroEventsOn !== false}
                        onChange={(e) => onUpdateSettings({ macroEventsOn: e.target.checked })}
                        className="accent-amber-500"
                      />
                      <CalendarClock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>High-Impact Macro Event Pins</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowMacroSchedule((v) => !v)}
                      className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
                    >
                      {showMacroSchedule ? 'Hide' : `List (${upcomingMacroEvents.length})`}
                    </button>
                  </div>
                  {nextMacroEvent && (
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 pl-5">
                      Next: {nextMacroEvent.country} · {nextMacroEvent.title} (
                      {formatMacroCountdown(nextMacroEvent.epoch, macroNowMs)})
                    </div>
                  )}
                  {showMacroSchedule && (
                    <div className="space-y-1 max-h-40 overflow-y-auto pt-1">
                      {upcomingMacroEvents.length > 0 ? (
                        upcomingMacroEvents.map((ev, idx) => {
                          const urgent = ev.epoch - macroNowMs <= 3600_000;
                          const stats = [
                            ev.forecast ? `Fcst ${ev.forecast}` : '',
                            ev.previous ? `Prev ${ev.previous}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ');
                          const timeStr = new Date(ev.epoch).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          });
                          return (
                            <div
                              key={`${ev.epoch}-${ev.country}-${idx}`}
                              className="rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-2 py-1 space-y-0.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                  <span className="font-mono text-[10px] text-amber-600 dark:text-amber-400 mr-1.5">
                                    {ev.country}
                                  </span>
                                  {ev.title}
                                </span>
                                <span
                                  className={`font-mono text-[10px] font-bold shrink-0 tabular-nums ${
                                    urgent ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {formatMacroCountdown(ev.epoch, macroNowMs)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                <span>{timeStr}</span>
                                {stats && <span className="truncate">{stats}</span>}
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="py-2 text-center text-[11px] text-slate-500 dark:text-slate-400">
                          No upcoming high-impact releases matched this week.
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Session H/L & Opening Range */}
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[11px]">
                  <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                    <input
                      type="checkbox"
                      checked={!settings.cleanChart && settings.sessionOn}
                      onChange={(e) =>
                        onUpdateSettings({ cleanChart: false, sessionOn: e.target.checked })
                      }
                      className="accent-blue-600"
                    />
                    <span className="text-slate-700 dark:text-slate-200">Session H / L</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer py-0.5">
                    <input
                      type="checkbox"
                      checked={!settings.cleanChart && settings.openingRangeOn}
                      onChange={(e) =>
                        onUpdateSettings({ cleanChart: false, openingRangeOn: e.target.checked })
                      }
                      className="accent-blue-600"
                    />
                    <span className="text-slate-700 dark:text-slate-200">Opening Range (1h)</span>
                  </label>
                </div>

                {/* IST Session Windows */}
                {onUpdateSessions && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                      Session windows (IST)
                    </div>
                    <div className="space-y-1.5">
                      {sessions.map((s, idx) => (
                        <div key={s.name} className="grid grid-cols-[60px_1fr_1fr] items-center gap-1.5">
                          <span className="font-medium text-slate-600 dark:text-slate-300">
                            {s.name}
                          </span>
                          <input
                            type="time"
                            value={s.start}
                            onChange={(e) =>
                              onUpdateSessions(
                                sessions.map((x, i) => (i === idx ? { ...x, start: e.target.value } : x))
                              )
                            }
                            className={`${ctrlClass} font-mono`}
                          />
                          <input
                            type="time"
                            value={s.end}
                            onChange={(e) =>
                              onUpdateSessions(
                                sessions.map((x, i) => (i === idx ? { ...x, end: e.target.value } : x))
                              )
                            }
                            className={`${ctrlClass} font-mono`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 6. Volume Analysis, Profile & Live Order Flow */}
            {renderAnaCard(
              'flow',
              src === 'bn' ? 'Volume Analysis, Profile & Flow' : 'Volume Analysis & Profile (HVN · POC)',
              src === 'bn'
                ? 'Climax/HVN Overlays, Volume Profile, Orderbook, Trades & Whales'
                : 'Climax/Absorption markers, HVN/LVN shelves & POC histogram',
              `${flowCount}/${flowFlags.length}`,
              flowAnyOn,
              (next) =>
                onUpdateSettings({
                  ...(next ? { cleanChart: false } : {}),
                  vpOn: next,
                  volAnalysisOn: next,
                  pvDivOn: next,
                  ...(src === 'bn'
                    ? {
                        liveImbalanceOn: next,
                        recentTradesOn: next,
                        whaleTrackingOn: next,
                      }
                    : {}),
                }),
              Flame,
              'text-orange-500',
              <div className="space-y-1.5 text-[11px]">
                <label className="flex items-start gap-2 cursor-pointer py-0.5">
                  <input
                    type="checkbox"
                    checked={!settings.cleanChart && !!settings.volAnalysisOn}
                    onChange={(e) => onUpdateSettings({ cleanChart: false, volAnalysisOn: e.target.checked })}
                    className="mt-0.5 accent-cyan-600"
                  />
                  <span>
                    <span className="block font-medium text-slate-800 dark:text-slate-100">
                      Volume Climax (RVOL ≥1.8×), Absorption &amp; HVN/LVN
                    </span>
                    <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                      Flags spike/absorption bars &amp; High/Low Volume liquidity shelves on chart.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer py-0.5">
                  <input
                    type="checkbox"
                    checked={!settings.cleanChart && !!settings.pvDivOn}
                    onChange={(e) => onUpdateSettings({ cleanChart: false, pvDivOn: e.target.checked })}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span>
                    <span className="block font-medium text-slate-800 dark:text-slate-100">
                      Price–Volume Divergence Tracker (OBV / CVD / Exhaustion)
                    </span>
                    <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                      Spots accumulation/distribution divergences &amp; shrinking-volume exhaustion pivots on chart.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer py-0.5">
                  <input
                    type="checkbox"
                    checked={!settings.cleanChart && settings.vpOn}
                    onChange={(e) => onUpdateSettings({ cleanChart: false, vpOn: e.target.checked })}
                    className="mt-0.5 accent-blue-600"
                  />
                  <span>
                    <span className="block font-medium text-slate-800 dark:text-slate-100">
                      Volume Profile + POC / VAH / VAL
                    </span>
                    <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                      Horizontal volume histogram &amp; 70% Value Area bounds.
                    </span>
                  </span>
                </label>

                {src === 'bn' && (
                  <>
                    <label className="flex items-start gap-2 cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={!settings.cleanChart && settings.liveImbalanceOn}
                        onChange={(e) =>
                          onUpdateSettings({ cleanChart: false, liveImbalanceOn: e.target.checked })
                        }
                        className="mt-0.5 accent-blue-600"
                      />
                      <span>
                        <span className="block font-medium text-slate-800 dark:text-slate-100">
                          Live Orderbook Imbalance Chart ({sym})
                        </span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                          Real-time bid/ask depth pressure &amp; imbalance ratio curve.
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={!settings.cleanChart && settings.recentTradesOn}
                        onChange={(e) =>
                          onUpdateSettings({ cleanChart: false, recentTradesOn: e.target.checked })
                        }
                        className="mt-0.5 accent-blue-600"
                      />
                      <span>
                        <span className="block font-medium text-slate-800 dark:text-slate-100">
                          Recent Trades Flow Analysis ({sym})
                        </span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                          Live aggressive buy vs sell tape volume delta stream.
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={!settings.cleanChart && settings.whaleTrackingOn}
                        onChange={(e) =>
                          onUpdateSettings({ cleanChart: false, whaleTrackingOn: e.target.checked })
                        }
                        className="mt-0.5 accent-blue-600"
                      />
                      <span>
                        <span className="block font-medium text-slate-800 dark:text-slate-100">
                          Whale Rolling Chart &amp; On-Chart Labels ({sym})
                        </span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                          Rolling large-trade prints plotted on price chart &amp; flow panel.
                        </span>
                      </span>
                    </label>
                  </>
                )}
              </div>
            )}
          </div>
          );
        })()}

        {/* ======================== TAB 2: INDICATORS (REGROUPED) ======================== */}
        {activeTab === 'indicators' && (() => {
          const indGroupKeys = ['indPanes', 'indMovingAvgs', 'indBandsTrend', 'indVolume'];
          const allIndExpanded = isTabExpanded(indGroupKeys);

          const maKeys = ['ema', 'ema9_200', 'showEmaRibbon', 'showSMA', 'showHMA', 'showKama', 'showVWMA'] as const;
          const maCount = maKeys.filter((k) => !!settings[k]).length;

          const bandKeys = [
            'bbOn',
            'showVWAP',
            'showVwapBands',
            'showAvwap',
            'showST',
            'showChandelier',
            'showLinReg',
            'showPSAR',
            'showIchi',
            'showKC',
            'showDC',
            'showPivots',
          ] as const;
          const bandCount = bandKeys.filter((k) => !!settings[k]).length;

          const volUnderlayOn = settings.volumeUnderlayOn !== false;
          const vpActive = !settings.cleanChart && settings.vpOn;
          const volAnaActive = !settings.cleanChart && !!settings.volAnalysisOn;
          const pvDivActive = !settings.cleanChart && !!settings.pvDivOn;
          const volCount =
            (volUnderlayOn ? 1 : 0) +
            (vpActive ? 1 : 0) +
            (volAnaActive ? 1 : 0) +
            (pvDivActive ? 1 : 0);

          const masterIndOn = activePanes.length > 0 || overlayCount > 0 || volUnderlayOn;

          const clearAllIndicators = () =>
            onUpdateSettings({
              panes: [],
              pane: 'none',
              ema: false,
              ema9_200: false,
              showEmaRibbon: false,
              showSMA: false,
              showHMA: false,
              showKama: false,
              showVWMA: false,
              bbOn: false,
              showVWAP: false,
              showVwapBands: false,
              showAvwap: false,
              showPSAR: false,
              showPivots: false,
              showIchi: false,
              showST: false,
              showChandelier: false,
              showLinReg: false,
              showKC: false,
              showDC: false,
              vpOn: false,
              volAnalysisOn: false,
              pvDivOn: false,
              volumeUnderlayOn: false,
            });

          return (
            <div className="space-y-2.5">
              {/* Master Indicators Header & Quick Presets */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Master Indicators Switch
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      {masterIndOn
                        ? `${activePanes.length} study pane${activePanes.length === 1 ? '' : 's'} · ${overlayCount} overlay${overlayCount === 1 ? '' : 's'}${volUnderlayOn ? ' · Vol' : ''}`
                        : 'All lower studies, overlays & volume disabled.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={masterIndOn}
                    onClick={() => {
                      if (masterIndOn) {
                        clearAllIndicators();
                      } else {
                        onUpdateSettings({
                          panes: ['rsi', 'macd'],
                          pane: 'rsi',
                          ema: true,
                          volumeUnderlayOn: true,
                        });
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
                      masterIndOn
                        ? 'border-blue-500/40 bg-blue-600 text-white shadow-sm'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <span>{masterIndOn ? 'ON' : 'OFF'}</span>
                    <span
                      className={`inline-block w-6 h-3 rounded-full p-0.5 transition-colors ${
                        masterIndOn ? 'bg-blue-400/60' : 'bg-slate-300 dark:bg-slate-600'
                      }`}
                    >
                      <span
                        className={`block w-2 h-2 rounded-full bg-white transition-transform ${
                          masterIndOn ? 'translate-x-3' : 'translate-x-0'
                        }`}
                      />
                    </span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800 text-[10px]">
                  <div className="flex flex-wrap items-center gap-1.5 font-medium">
                    <span className="text-slate-400">Presets:</span>
                    <button
                      type="button"
                      onClick={() => setPanesList(['rsi', 'macd'])}
                      className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      RSI + MACD
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          panes: ['rsi', 'adx'],
                          pane: 'rsi',
                          ema: true,
                          showST: true,
                          showVWAP: true,
                          vpOn: true,
                          cleanChart: false,
                        })
                      }
                      className="text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Trend Pro
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          panes: ['stochRsi', 'macd'],
                          pane: 'stochRsi',
                          bbOn: true,
                        })
                      }
                      className="text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                    >
                      Stoch + BB
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={clearAllIndicators}
                      className="text-slate-500 hover:text-rose-500 hover:underline cursor-pointer"
                    >
                      Clear All
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTabGroupsExpanded(indGroupKeys, !allIndExpanded)}
                    className="text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 font-medium cursor-pointer shrink-0"
                  >
                    {allIndExpanded ? 'Collapse all' : 'Expand all'}
                  </button>
                </div>
              </div>

              {/* 1. Lower Study Panes */}
              {renderGroupCard(
                'indPanes',
                'Lower Study Panes',
                'Momentum, Trend, Volume, Volatility & Stats oscillators',
                `${activePanes.length}/${MAX_STUDY_PANES}`,
                activePanes.length > 0,
                Activity,
                'text-blue-500',
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-slate-500 dark:text-slate-400">
                      Up to {MAX_STUDY_PANES} stacked panes below price
                    </span>
                    {activePanes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPanesList([])}
                        className="font-medium text-rose-500 hover:underline cursor-pointer"
                      >
                        Clear panes
                      </button>
                    )}
                  </div>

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
                        No indicators match &ldquo;{indSearch}&rdquo;.
                      </div>
                    )}
                  </div>
                </div>,
                {
                  enabled: activePanes.length > 0,
                  onToggle: (next) => setPanesList(next ? ['rsi', 'macd'] : []),
                }
              )}

              {/* 2. Moving Averages */}
              {renderGroupCard(
                'indMovingAvgs',
                'Moving Averages',
                'EMA Ribbon, SMA Ribbon, Kaufman KAMA, Hull MA & VWMA',
                `${maCount}/${maKeys.length}`,
                maCount > 0,
                TrendingUp,
                'text-emerald-500',
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  {[
                    ['ema', 'EMA 20 & 50'],
                    ['ema9_200', 'EMA 9 & 200'],
                    ['showEmaRibbon', 'EMA Ribbon (21/55/100/200)'],
                    ['showSMA', 'SMA 20 / 50 / 200'],
                    ['showHMA', 'Hull MA (20)'],
                    ['showKama', 'Kaufman KAMA (10)'],
                    ['showVWMA', 'VWMA (20)'],
                  ].map(([key, label]) => (
                    <label key={key} className="flex items-center gap-1.5 cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={!!settings[key as keyof ChartSettingsState]}
                        onChange={(e) => onUpdateSettings({ [key]: e.target.checked })}
                        className="accent-blue-600"
                      />
                      <span className="text-slate-700 dark:text-slate-200 truncate">{label}</span>
                    </label>
                  ))}
                </div>,
                {
                  enabled: maCount > 0,
                  onToggle: (next) =>
                    onUpdateSettings(
                      next
                        ? { ema: true, ema9_200: true }
                        : {
                            ema: false,
                            ema9_200: false,
                            showEmaRibbon: false,
                            showSMA: false,
                            showHMA: false,
                            showKama: false,
                            showVWMA: false,
                          }
                    ),
                }
              )}

              {/* 3. Bands, VWAP & Trend Overlays */}
              {renderGroupCard(
                'indBandsTrend',
                'Bands, VWAP & Trend Overlays',
                'Bollinger, VWAP, Supertrend, Chandelier, LinReg & Pivots',
                `${bandCount}/${bandKeys.length}`,
                bandCount > 0,
                Waves,
                'text-violet-500',
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  {[
                    ['bbOn', 'Bollinger (20,2)'],
                    ['showVWAP', 'VWAP (IST day)'],
                    ['showVwapBands', 'VWAP ±1σ Bands'],
                    ['showAvwap', 'Anchored VWAP (Swing)'],
                    ['showST', 'Supertrend (10,3)'],
                    ['showChandelier', 'Chandelier Exit (22,3)'],
                    ['showLinReg', 'LinReg Channel (50,2σ)'],
                    ['showPSAR', 'Parabolic SAR'],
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
                        className="accent-blue-600"
                      />
                      <span className="text-slate-700 dark:text-slate-200 truncate">{label}</span>
                    </label>
                  ))}
                </div>,
                {
                  enabled: bandCount > 0,
                  onToggle: (next) =>
                    onUpdateSettings(
                      next
                        ? { bbOn: true, showVWAP: true, showST: true }
                        : {
                            bbOn: false,
                            showVWAP: false,
                            showVwapBands: false,
                            showAvwap: false,
                            showST: false,
                            showChandelier: false,
                            showLinReg: false,
                            showPSAR: false,
                            showIchi: false,
                            showKC: false,
                            showDC: false,
                            showPivots: false,
                          }
                    ),
                }
              )}

              {/* 4. Volume Underlay, Spikes & Volume Profile */}
              {renderGroupCard(
                'indVolume',
                'Volume Underlay, Spikes & Profile',
                'Bottom volume, RVOL climax/HVN, Price-Vol Div & POC histogram',
                `${volCount}/4`,
                volCount > 0,
                BarChart2,
                'text-amber-500',
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-slate-800 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={volUnderlayOn}
                        onChange={(e) => onUpdateSettings({ volumeUnderlayOn: e.target.checked })}
                        className="accent-blue-600"
                      />
                      <span>Bottom Volume Underlay</span>
                    </label>
                    <span className="text-[10px] font-mono text-slate-400">10% bottom</span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-slate-800 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={volAnaActive}
                        onChange={(e) =>
                          onUpdateSettings({
                            volAnalysisOn: e.target.checked,
                            ...(e.target.checked ? { cleanChart: false } : {}),
                          })
                        }
                        className="accent-cyan-600"
                      />
                      <span>Vol Climax, Absorption &amp; HVN/LVN</span>
                    </label>
                    <span className="text-[10px] font-mono text-slate-400">≥1.8× RVOL</span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-slate-800 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={pvDivActive}
                        onChange={(e) =>
                          onUpdateSettings({
                            pvDivOn: e.target.checked,
                            ...(e.target.checked ? { cleanChart: false } : {}),
                          })
                        }
                        className="accent-amber-500"
                      />
                      <span>Price–Volume Divergence Overlay</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => togglePaneId('pvdiv')}
                      className={`text-[10px] font-mono px-1.5 py-0.2 rounded border cursor-pointer ${
                        activePanes.includes('pvdiv')
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400 font-semibold'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:border-amber-400'
                      }`}
                    >
                      {activePanes.includes('pvdiv') ? 'Pane ON' : '+Pane'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-slate-800 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={vpActive}
                        onChange={(e) =>
                          onUpdateSettings({
                            vpOn: e.target.checked,
                            ...(e.target.checked ? { cleanChart: false } : {}),
                          })
                        }
                        className="accent-blue-600"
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
                </div>,
                {
                  enabled: volCount > 0,
                  onToggle: (next) =>
                    onUpdateSettings(
                      next
                        ? { volumeUnderlayOn: true, vpOn: true, cleanChart: false }
                        : { volumeUnderlayOn: false, vpOn: false }
                    ),
                }
              )}
            </div>
          );
        })()}

        {/* ======================== TAB 3: CHART & VIEW (REGROUPED) ======================== */}
        {activeTab === 'chart' && (() => {
          const chartGroupKeys = [
            'chartTf',
            'chartTz',
            'chartYScale',
            'chartStyle',
            'chartLayout',
            'chartView',
            'chartToolsUi',
            'chartKeys',
          ];
          const allChartExpanded = isTabExpanded(chartGroupKeys);
          const layoutMode = settings.layoutMode || '1x1';
          const activeChartTz = settings.chartTz || 'Asia/Kolkata';
          const chartTzLabel = chartTzShortLabel(activeChartTz);
          const ctypeLabel =
            settings.ctype === 'candle'
              ? 'Candles'
              : settings.ctype === 'ha'
                ? 'Heikin Ashi'
                : settings.ctype === 'ohlc'
                  ? 'OHLC'
                  : settings.ctype === 'line'
                    ? 'Line'
                    : 'Area';
          const toolsUiAuto = hoverReveal || autoHide2s;

          return (
            <div className="space-y-2.5">
              {/* Chart Header & Quick Actions */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Chart &amp; Display Workspace
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      {tf.toUpperCase()} · {ctypeLabel} · {chartTzLabel} · {layoutMode} layout
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onResetView();
                      onClose();
                    }}
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10.5px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
                  >
                    Reset Zoom
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800 text-[10px]">
                  <div className="flex items-center gap-1.5 font-medium">
                    <span className="text-slate-400">Quick:</span>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ ctype: 'candle' })}
                      className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Candles
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ ctype: 'ha' })}
                      className="text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Heikin Ashi
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        onFitAll();
                        onClose();
                      }}
                      className="text-slate-500 hover:underline cursor-pointer"
                    >
                      Fit All
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTabGroupsExpanded(chartGroupKeys, !allChartExpanded)}
                    className="text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 font-medium cursor-pointer shrink-0"
                  >
                    {allChartExpanded ? 'Collapse all' : 'Expand all'}
                  </button>
                </div>
              </div>

              {/* 1. Timeframe */}
              {onChangeTf &&
                renderGroupCard(
                  'chartTf',
                  'Timeframe',
                  'Select bar interval for price & indicators',
                  tf.toUpperCase(),
                  true,
                  Clock,
                  'text-blue-500',
                  <div className="grid grid-cols-5 gap-1">
                    {tfs.map((t) => {
                      const active = tf === t;
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => onChangeTf(t)}
                          className={`py-1 rounded-lg font-mono text-[11px] font-semibold cursor-pointer border transition-colors ${
                            active
                              ? 'border-blue-500 bg-blue-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {t}
                        </button>
                      );
                    })}
                  </div>
                )}

              {/* 2. Chart Timezone */}
              {renderGroupCard(
                'chartTz',
                'Chart Timezone',
                'Axis & bar time zone (UTC aligns crypto 1h bars to :00)',
                chartTzLabel,
                activeChartTz !== 'Asia/Kolkata',
                Globe,
                'text-cyan-500',
                <div className="grid grid-cols-4 gap-1">
                  {CHART_TIMEZONES.map((tz) => {
                    const active = activeChartTz === tz.id;
                    return (
                      <button
                        key={tz.id}
                        type="button"
                        onClick={() => onUpdateSettings({ chartTz: tz.id })}
                        title={`${tz.label} (${tz.offsetHint})`}
                        className={`px-1.5 py-1 rounded-lg font-mono text-[10.5px] font-semibold cursor-pointer border transition-colors flex flex-col items-center leading-tight ${
                          active
                            ? 'border-blue-500 bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span>{tz.shortLabel}</span>
                        <span
                          className={`text-[9px] font-normal ${
                            active ? 'text-blue-100' : 'text-slate-400'
                          }`}
                        >
                          {tz.offsetHint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 2B. Vertical Scale, Grid Step & Candle Proportion */}
              {(() => {
                const refPx = liveClose > 0 ? liveClose : 1000;
                const stepPresets =
                  refPx >= 10000
                    ? [100, 500, 1000, 5000, 10000]
                    : refPx >= 500
                      ? [10, 25, 50, 100, 500]
                      : refPx >= 20
                        ? [0.5, 1, 2, 5, 10]
                        : [0.01, 0.05, 0.1, 0.5, 1];
                const spanPresets =
                  refPx >= 10000
                    ? [1000, 2500, 5000, 10000, 25000]
                    : refPx >= 500
                      ? [100, 250, 500, 1000, 2500]
                      : refPx >= 20
                        ? [5, 10, 25, 50, 100]
                        : [0.1, 0.25, 0.5, 1, 5];

                const fmtNum = (n: number) =>
                  n >= 1000 ? n.toLocaleString('en-US') : String(n);

                const activeStep = Number(settings.yAxisStep || 0);
                const activeSpan = Number(settings.yAxisSpan || 0);
                const yMode = settings.yAxisMode === 'log' ? 'log' : 'linear';
                const gridAligned = settings.yAxisGridOn !== false;
                const yCustomActive = yMode === 'log' || activeStep > 0 || activeSpan > 0;
                const badgeText =
                  activeStep > 0
                    ? `Step ${fmtNum(activeStep)}`
                    : activeSpan > 0
                      ? `Span ${fmtNum(activeSpan)}`
                      : yMode === 'log'
                        ? 'Log'
                        : 'Auto';

                return renderGroupCard(
                  'chartYScale',
                  'Vertical Scale & Grid Step',
                  'Match gridlines to exact price steps (e.g. 100 / 1,000 / 10,000) & lock height',
                  badgeText,
                  yCustomActive,
                  TrendingUp,
                  'text-indigo-500',
                  <div className="space-y-2.5 text-[11px]">
                    {/* Scale Mode: Linear vs Log */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                        Price Scale Mode
                      </span>
                      <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden font-mono text-[10.5px]">
                        <button
                          type="button"
                          onClick={() => onUpdateSettings({ yAxisMode: 'linear' })}
                          className={`px-2.5 py-0.5 font-semibold cursor-pointer transition-colors ${
                            yMode === 'linear'
                              ? 'bg-blue-600 text-white'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          Linear ($)
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateSettings({ yAxisMode: 'log' })}
                          className={`px-2.5 py-0.5 font-semibold cursor-pointer transition-colors ${
                            yMode === 'log'
                              ? 'bg-blue-600 text-white'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          Log (%)
                        </button>
                      </div>
                    </div>

                    {/* Exact Price Grid Step */}
                    <div className="space-y-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                          Axis &amp; Grid Step Interval
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {activeStep > 0 ? `Every ${fmtNum(activeStep)}` : 'Auto ticks'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          onClick={() => onUpdateSettings({ yAxisStep: 0 })}
                          className={`py-1 rounded-md border font-mono text-[10.5px] font-semibold cursor-pointer transition-colors ${
                            activeStep <= 0
                              ? 'border-blue-500 bg-blue-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          Auto
                        </button>
                        {stepPresets.map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => onUpdateSettings({ yAxisStep: st })}
                            className={`py-1 rounded-md border font-mono text-[10.5px] font-semibold cursor-pointer transition-colors ${
                              activeStep === st
                                ? 'border-blue-500 bg-blue-600 text-white'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {fmtNum(st)}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-slate-400 shrink-0">Custom Step</span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={activeStep > 0 ? activeStep : ''}
                          placeholder="Auto"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            onUpdateSettings({
                              yAxisStep: Number.isFinite(val) && val > 0 ? val : 0,
                            });
                          }}
                          className="w-full px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                        />
                      </div>
                    </div>

                    {/* Fixed Visible Height Span Lock */}
                    <div className="space-y-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                          Visible Vertical Range Lock
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {activeSpan > 0 ? `Min ${fmtNum(activeSpan)} span` : 'Auto Fit'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          onClick={() => onUpdateSettings({ yAxisSpan: 0 })}
                          className={`py-1 rounded-md border font-mono text-[10.5px] font-semibold cursor-pointer transition-colors ${
                            activeSpan <= 0
                              ? 'border-blue-500 bg-blue-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          Auto Fit
                        </button>
                        {spanPresets.map((sp) => (
                          <button
                            key={sp}
                            type="button"
                            onClick={() => onUpdateSettings({ yAxisSpan: sp })}
                            className={`py-1 rounded-md border font-mono text-[10.5px] font-semibold cursor-pointer transition-colors ${
                              activeSpan === sp
                                ? 'border-blue-500 bg-blue-600 text-white'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {fmtNum(sp)}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-slate-400 shrink-0">Min Height</span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={activeSpan > 0 ? activeSpan : ''}
                          placeholder="Auto"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            onUpdateSettings({
                              yAxisSpan: Number.isFinite(val) && val > 0 ? val : 0,
                            });
                          }}
                          className="w-full px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                        />
                        {activeSpan > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSettings({ yAxisSpan: Number((activeSpan * 0.75).toPrecision(4)) })
                              }
                              title="Tighten vertical range (taller candles)"
                              className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono text-[10px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                            >
                              -25%
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSettings({ yAxisSpan: Number((activeSpan * 1.5).toPrecision(4)) })
                              }
                              title="Widen vertical range (more headroom)"
                              className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono text-[10px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                            >
                              +50%
                            </button>
                          </>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                        Locks minimum visible price height so small candles don&apos;t stretch taller than large ones.
                      </p>
                    </div>

                    {/* Aligned Horizontal Gridlines Toggle */}
                    <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800">
                      <label className="flex items-center justify-between gap-2 cursor-pointer">
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          Sync horizontal gridlines to axis steps
                        </span>
                        <input
                          type="checkbox"
                          checked={gridAligned}
                          onChange={(e) => onUpdateSettings({ yAxisGridOn: e.target.checked })}
                          className="accent-blue-600"
                        />
                      </label>
                    </div>
                  </div>,
                  {
                    enabled: yCustomActive,
                    onToggle: (next) =>
                      onUpdateSettings(
                        next
                          ? { yAxisStep: stepPresets[2] || 1000, yAxisGridOn: true }
                          : { yAxisMode: 'linear', yAxisStep: 0, yAxisSpan: 0 }
                      ),
                  }
                );
              })()}

              {/* 3. Chart Style */}
              {renderGroupCard(
                'chartStyle',
                'Candle Type & Style',
                'Standard candles, Heikin Ashi smoothing, OHLC or Line',
                ctypeLabel,
                settings.ctype !== 'candle',
                CandlestickChart,
                'text-emerald-500',
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['candle', 'Candles'],
                      ['ha', 'Heikin Ashi'],
                      ['ohlc', 'OHLC Bars'],
                      ['line', 'Line'],
                      ['area', 'Area'],
                    ] as const
                  ).map(([val, label]) => {
                    const active = settings.ctype === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() =>
                          onUpdateSettings({ ctype: val as ChartSettingsState['ctype'] })
                        }
                        className={`px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer border transition-colors ${
                          active
                            ? 'border-blue-500 bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>,
                {
                  enabled: settings.ctype === 'ha',
                  onToggle: (next) => onUpdateSettings({ ctype: next ? 'ha' : 'candle' }),
                }
              )}

              {/* 3. Multi-Chart Layout Grid */}
              {renderGroupCard(
                'chartLayout',
                'Multi-Chart Layout Grid',
                'Switch between Single, 2×1 Split or 2×2 Grid view',
                layoutMode,
                layoutMode !== '1x1',
                LayoutGrid,
                'text-violet-500',
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: '1x1' as ChartLayoutMode, label: '1×1 Single', Icon: Square },
                      { id: '2x1' as ChartLayoutMode, label: '2×1 Split', Icon: Columns2 },
                      { id: '2x2' as ChartLayoutMode, label: '2×2 Grid', Icon: LayoutGrid },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const active = layoutMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          onUpdateSettings({ layoutMode: id });
                          if (id !== '1x1') onClose();
                        }}
                        className={`flex items-center justify-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer border transition-colors ${
                          active
                            ? 'border-blue-500 bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="w-3 h-3 shrink-0" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>,
                {
                  enabled: layoutMode !== '1x1',
                  onToggle: (next) => {
                    onUpdateSettings({ layoutMode: next ? '2x1' : '1x1' });
                    if (next) onClose();
                  },
                }
              )}

              {/* 4. Zoom, Export & Fullscreen */}
              {renderGroupCard(
                'chartView',
                'Zoom, Export & Fullscreen',
                'Fit candles, reset zoom, snapshot PNG or expand fullscreen',
                isFullscreen ? 'Full' : autoScrollPaused ? 'Paused' : 'Live',
                isFullscreen || autoScrollPaused,
                Maximize2,
                'text-amber-500',
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onFitAll();
                        onClose();
                      }}
                      className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5 text-blue-500" />
                      <span>Fit Chart</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onResetView();
                        onClose();
                      }}
                      className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                      <span>Reset Zoom</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onExportPng();
                        onClose();
                      }}
                      className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Export PNG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleFullscreen();
                        onClose();
                      }}
                      className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
                    >
                      {isFullscreen ? (
                        <Minimize2 className="w-3.5 h-3.5 text-blue-500" />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5 text-blue-500" />
                      )}
                      <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
                    </button>
                  </div>
                  {autoScrollPaused && (
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToLatest();
                        onClose();
                      }}
                      className="w-full px-2 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 font-semibold text-center cursor-pointer"
                    >
                      Jump to latest bar
                    </button>
                  )}
                </div>,
                {
                  enabled: isFullscreen,
                  onToggle: () => {
                    onToggleFullscreen();
                    onClose();
                  },
                }
              )}

              {/* 5. Tools Icon Behaviour */}
              {renderGroupCard(
                'chartToolsUi',
                'Tools Icon Behaviour',
                'Keep corner Tools button visible or auto-hide when idle',
                hoverReveal ? 'Hover' : autoHide2s ? '2s Auto' : 'Pinned',
                toolsUiAuto,
                Eye,
                'text-sky-500',
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        hoverRevealControls: !hoverReveal,
                        ...(hoverReveal ? {} : { autoHideControls2s: false }),
                      })
                    }
                    className={`flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg border text-[10.5px] font-medium cursor-pointer transition-colors ${
                      hoverReveal
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Eye className="w-3 h-3 shrink-0" />
                    <span>Hover</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        autoHideControls2s: !autoHide2s,
                        ...(autoHide2s ? {} : { hoverRevealControls: false }),
                      })
                    }
                    className={`flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg border text-[10.5px] font-medium cursor-pointer transition-colors ${
                      autoHide2s
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Timer className="w-3 h-3 shrink-0" />
                    <span>2s Auto</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onHideControls?.();
                    }}
                    title="Hide Tools icon (press H to toggle)"
                    className="flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[10.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                  >
                    <EyeOff className="w-3 h-3 shrink-0" />
                    <span>Hide (H)</span>
                  </button>
                </div>,
                {
                  enabled: toolsUiAuto,
                  onToggle: (next) =>
                    onUpdateSettings(
                      next
                        ? { autoHideControls2s: true, hoverRevealControls: false }
                        : { autoHideControls2s: false, hoverRevealControls: false }
                    ),
                }
              )}

              {/* 6. Keyboard & Chart Shortcuts */}
              {renderGroupCard(
                'chartKeys',
                'Keyboard & Chart Shortcuts',
                'Hotkeys for zoom, themes, levels & Fibonacci drag',
                '13 keys',
                false,
                Keyboard,
                'text-slate-500',
                <div className="grid grid-cols-[1fr_auto] gap-y-1 gap-x-3 text-[11px]">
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
                    ['Toggle chart tools', 'H'],
                    ['Fullscreen chart', 'F'],
                  ].map(([label, keycap]) => (
                    <React.Fragment key={label}>
                      <span className="text-slate-600 dark:text-slate-300">{label}</span>
                      <kbd className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                        {keycap}
                      </kbd>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* ======================== TAB 4: DRAW & SIM (REGROUPED) ======================== */}
        {activeTab === 'tools' && (() => {
          const drawGroupKeys = ['drawAnnotations', 'drawSim', 'drawReplay', 'drawCompare'];
          const allDrawExpanded = isTabExpanded(drawGroupKeys);
          const annotationsOn = showDrawings || showTradeLines || drawPanelOpen;

          return (
            <div className="space-y-2.5">
              {/* Top Header & Quick Reset */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Drawing, Replay &amp; Simulation
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      {toolsActiveCount > 0
                        ? `${toolsActiveCount} tool${toolsActiveCount === 1 ? '' : 's'} active on chart`
                        : 'Trendlines, bar replay, compare & trade simulator.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleDrawPanel();
                      onClose();
                    }}
                    className={`px-2 py-1 rounded-lg border text-[10.5px] font-semibold cursor-pointer shrink-0 transition-colors ${
                      drawPanelOpen
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {drawPanelOpen ? 'Hide Dock' : 'Draw Dock'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800 text-[10px]">
                  <div className="flex items-center gap-1.5 font-medium">
                    <span className="text-slate-400">Quick:</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!drawPanelOpen) onToggleDrawPanel();
                        onClose();
                      }}
                      className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Open Dock
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (compareConfig) onSetCompareConfig(null);
                        if (replayCount != null) onReplayExit?.();
                        if (showDrawings) onToggleShowDrawings();
                        if (drawPanelOpen) onToggleDrawPanel();
                      }}
                      className="text-slate-500 hover:text-rose-500 hover:underline cursor-pointer"
                    >
                      Clear Active
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTabGroupsExpanded(drawGroupKeys, !allDrawExpanded)}
                    className="text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 font-medium cursor-pointer shrink-0"
                  >
                    {allDrawExpanded ? 'Collapse all' : 'Expand all'}
                  </button>
                </div>
              </div>

              {/* 1. Drawings & Trade Lines */}
              {renderGroupCard(
                'drawAnnotations',
                'Drawings & Trade Lines',
                'Drawing toolbar dock, saved lines & active order markers',
                drawingsCount > 0 ? `${drawingsCount} drawn` : showDrawings ? 'On' : 'Off',
                annotationsOn,
                PenTool,
                'text-blue-500',
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onToggleDrawPanel();
                        onClose();
                      }}
                      className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                        drawPanelOpen
                          ? 'border-blue-500 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <PenTool className="w-3.5 h-3.5" />
                      <span>{drawPanelOpen ? 'Hide Dock' : 'Drawing Dock'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onToggleShowDrawings}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium cursor-pointer"
                    >
                      <span>{showDrawings ? 'Hide Drawings' : 'Show Drawings'}</span>
                      <span className="font-mono text-[10px] text-slate-400">{drawingsCount}</span>
                    </button>
                  </div>
                  <label className="flex items-center justify-between px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-[11px] text-slate-700 dark:text-slate-200">
                    <span>Trade &amp; Order Lines</span>
                    <input
                      type="checkbox"
                      checked={showTradeLines}
                      onChange={(e) => onToggleTradeLines(e.target.checked)}
                      className="accent-blue-600"
                    />
                  </label>
                </div>,
                {
                  enabled: annotationsOn,
                  onToggle: (next) => {
                    if (next) {
                      if (!showDrawings) onToggleShowDrawings();
                      onToggleTradeLines(true);
                    } else {
                      if (showDrawings) onToggleShowDrawings();
                      if (drawPanelOpen) onToggleDrawPanel();
                      onToggleTradeLines(false);
                    }
                  },
                }
              )}

              {/* 2. Trade Simulator & Price Alerts */}
              {candles.length > 0 &&
                onSimulateFromChart &&
                renderGroupCard(
                  'drawSim',
                  'Trade Simulator & Price Alerts',
                  'Send chart price to Entry, SL, TP or set live alert',
                  `${activePrice}`,
                  false,
                  Play,
                  'text-emerald-500',
                  <div className="grid grid-cols-1 gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onSimulateFromChart({
                          sym,
                          src,
                          entryPrice: activePrice,
                          mode: 'replace',
                        });
                        onClose();
                      }}
                      className="w-full flex items-center gap-1.5 text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>Simulate @ Entry ({activePrice})</span>
                    </button>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onSimulateFromChart({
                            sym,
                            src,
                            side: activePrice <= liveClose ? 'LONG' : 'SHORT',
                            stopLoss: activePrice,
                            mode: 'levels',
                          });
                          onClose();
                        }}
                        className="text-left px-2.5 py-1.5 rounded-lg border border-rose-500/20 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 font-medium cursor-pointer text-[11px]"
                      >
                        Set as Stop Loss
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSimulateFromChart({
                            sym,
                            src,
                            side: activePrice >= liveClose ? 'LONG' : 'SHORT',
                            takeProfit: activePrice,
                            mode: 'levels',
                          });
                          onClose();
                        }}
                        className="text-left px-2.5 py-1.5 rounded-lg border border-emerald-500/20 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400 font-medium cursor-pointer text-[11px]"
                      >
                        Set as Take Profit
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (activePrice > 0) {
                          onSetPriceAlert(activePrice);
                          onClose();
                        }
                      }}
                      className="w-full flex items-center gap-1.5 text-left px-2.5 py-1.5 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 text-amber-600 dark:text-amber-400 font-medium cursor-pointer"
                    >
                      <Bell className="w-3.5 h-3.5 shrink-0" />
                      <span>Set Price Alert ({activePrice})</span>
                    </button>
                  </div>
                )}

              {/* 3. Zero-Leakage Bar Replay */}
              {onReplayStart &&
                renderGroupCard(
                  'drawReplay',
                  'Zero-Leakage Bar Replay',
                  'Step bar-by-bar or cut chart history at any candle',
                  replayCount != null ? `${replayCount} bars` : 'Off',
                  replayCount != null,
                  Scissors,
                  'text-cyan-500',
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onReplayStart();
                          onClose();
                        }}
                        className="px-2 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium text-[11px] cursor-pointer"
                      >
                        {replayCount != null ? 'Reset Replay' : 'Start Replay'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onReplayTogglePick?.(true);
                          onClose();
                        }}
                        className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium text-[11px] cursor-pointer"
                      >
                        <Scissors className="w-3 h-3" />
                        <span>Cut on Chart</span>
                      </button>
                    </div>
                    {replayCount != null && onReplayExit && (
                      <button
                        type="button"
                        onClick={() => onReplayExit()}
                        className="w-full px-2 py-1 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-[11px] font-medium cursor-pointer"
                      >
                        Exit Bar Replay
                      </button>
                    )}
                  </div>,
                  {
                    enabled: replayCount != null,
                    onToggle: (next) => {
                      if (next) onReplayStart();
                      else onReplayExit?.();
                    },
                  }
                )}

              {/* 4. Compare Overlay */}
              {renderGroupCard(
                'drawCompare',
                'Compare Symbol Overlay',
                'Overlay normalized % return curve for another asset',
                compareConfig ? compareConfig.label : 'Off',
                compareConfig != null,
                GitCompareArrows,
                'text-purple-500',
                <div className="space-y-1.5">
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { sym: 'BTCUSDT', label: 'BTC', src: 'bn' as SymbolSource },
                        { sym: 'ETHUSDT', label: 'ETH', src: 'bn' as SymbolSource },
                        { sym: '^NSEI', label: 'NIFTY', src: 'yf' as SymbolSource },
                        { sym: '^GSPC', label: 'S&P', src: 'yf' as SymbolSource },
                        { sym: '^NDX', label: 'NDX', src: 'yf' as SymbolSource },
                        { sym: 'GC=F', label: 'GOLD', src: 'yf' as SymbolSource },
                      ] as const
                    ).map((preset) => {
                      const active = compareConfig?.sym === preset.sym;
                      return (
                        <button
                          key={preset.sym}
                          type="button"
                          onClick={() => {
                            onSetCompareConfig(active ? null : { ...preset });
                            onClose();
                          }}
                          className={`px-1.5 py-1 rounded-md text-[10px] font-mono font-medium cursor-pointer border transition-colors ${
                            active
                              ? 'border-purple-500 bg-purple-500/15 text-purple-600 dark:text-purple-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const raw = compareInput.trim().toUpperCase();
                      if (!raw) return;
                      const knownBn = ASSETS.find((a) => a.s === raw || a.l.toUpperCase() === raw);
                      if (knownBn) {
                        onSetCompareConfig({ sym: knownBn.s, label: knownBn.l, src: 'bn' });
                      } else if (YF_NAMES[`${raw}.NS`]) {
                        onSetCompareConfig({ sym: `${raw}.NS`, label: raw, src: 'yf' });
                      } else if (raw.endsWith('USDT')) {
                        onSetCompareConfig({ sym: raw, label: raw.replace(/USDT$/, ''), src: 'bn' });
                      } else {
                        onSetCompareConfig({ sym: raw, label: raw.replace(/^\^/, ''), src: 'yf' });
                      }
                      setCompareInput('');
                      onClose();
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={compareInput}
                      onChange={(e) => setCompareInput(e.target.value)}
                      placeholder="Ticker (e.g. SOL, AAPL, TCS.NS)"
                      className="min-w-0 flex-1 px-2 py-1 text-[11px] font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-purple-500"
                    />
                    <button
                      type="submit"
                      className="px-2 py-1 text-[11px] font-medium rounded-md bg-purple-600 text-white hover:bg-purple-700 cursor-pointer shrink-0"
                    >
                      Add
                    </button>
                  </form>
                </div>,
                {
                  enabled: compareConfig != null,
                  onToggle: (next) => {
                    if (next) {
                      onSetCompareConfig(
                        sym === 'BTCUSDT'
                          ? { sym: '^GSPC', label: 'S&P', src: 'yf' }
                          : { sym: 'BTCUSDT', label: 'BTC', src: 'bn' }
                      );
                    } else {
                      onSetCompareConfig(null);
                    }
                  },
                }
              )}
            </div>
          );
        })()}
      </div>
    </div>
  );
};
